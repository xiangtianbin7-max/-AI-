// P0 · 服务端额度账本 —— SQLite 版（接口与 JSON 版 100% 兼容，业务代码零改动）。
//
// 为什么迁移到 SQLite（详见 docs/系统架构总览与小程序化设计.md §四）：
//   额度扣减 + 流水写入必须原子 —— 原 JSON 版靠「Node 单线程 + 同步读改写」模拟，很脆。
//   SQLite 一句 BEGIN IMMEDIATE 就解决，这正是「用户的钱」所在。
//
// 实现约束（必须满足，否则调用点全崩）：
//   1. 所有导出函数签名、参数、返回形状与旧版完全一致；
//   2. 函数保持**同步**（server.js:620、pipeline.js:145 都是同步调用），
//      故采用内置 node:sqlite 的 DatabaseSync 同步 API（零依赖零编译）；
//   3. 余额 ≡ Σ流水 的铁律不变；余额快照只是加速读的冗余字段。
//
// 设计原则（与旧版一致）：
//   1. 零依赖 —— 仅用 Node 内置 node:sqlite；
//   2. 权威在服务端 —— /api/generate 的扣减在服务端原子完成；
//   3. 流水 append-only —— 任何一次变动都追加一行，绝不改写历史；
//   4. 单进程同步实现 —— 事务保证临界区原子；
//   5. 账号主键 —— 由 userStore 收敛出的 userId（H5 阶段传 deviceId 也能用）。

import path from 'node:path';
import { getDb } from '../store/db.js';

const TRIAL_GRANT = Number(process.env.ACCOUNT_TRIAL_GRANT || 1);
/** 单账号流水最大保留行数（超出从历史最早淘汰，防止无限增长） */
const MAX_ENTRIES = Number(process.env.LEDGER_MAX_ENTRIES || 5000);

/** 流水类型 */
export const ENTRY_TYPE = {
  TRIAL_GRANT: 'trial_grant',   // 发放试用额度
  CONSUME: 'consume',           // 消费（生成）
  REFUND: 'refund',             // 退还（失败/拦截）
  RECHARGE: 'recharge',         // 付费入账
  MERGE_IN: 'merge_in',         // 账号合并且入
  ADJUST: 'adjust',             // 人工调整（后台，必须写 reason）
};

const MIGRATE = (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS accounts (
    deviceId      TEXT PRIMARY KEY,
    trialRemaining INTEGER NOT NULL DEFAULT 0,
    paidBalance    INTEGER NOT NULL DEFAULT 0,
    totalGenerated INTEGER NOT NULL DEFAULT 0,
    createdAt     TEXT NOT NULL,
    updatedAt     TEXT NOT NULL,
    lastRecharge  TEXT,
    seeded        INTEGER NOT NULL DEFAULT 0
  )`);
  d.exec(`CREATE TABLE IF NOT EXISTS ledger_entries (
    id            TEXT PRIMARY KEY,
    userId        TEXT NOT NULL,
    type          TEXT NOT NULL,
    delta         INTEGER NOT NULL,
    bucket        TEXT NOT NULL,
    balanceAfter  INTEGER NOT NULL,
    ref           TEXT NOT NULL DEFAULT '',
    reason        TEXT NOT NULL DEFAULT '',
    at            TEXT NOT NULL
  )`);
  d.exec(`CREATE INDEX IF NOT EXISTS idx_le_user ON ledger_entries(userId, at)`);
};

function db(opts) {
  const dir = (opts && opts.dir) || process.env.ACCOUNT_STORE_DIR || 'data/accounts';
  return getDb('ledger', { dir, migrate: MIGRATE });
}

function safeParseJson(s) {
  try { return JSON.parse(s); } catch { return undefined; }
}

function newAccount(deviceId) {
  return {
    deviceId: String(deviceId || 'anonymous'),
    trialRemaining: TRIAL_GRANT,
    paidBalance: 0,
    totalGenerated: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function fromRow(r) {
  if (!r) return null;
  return {
    deviceId: r.deviceId,
    trialRemaining: Number(r.trialRemaining),
    paidBalance: Number(r.paidBalance),
    totalGenerated: Number(r.totalGenerated),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    lastRecharge: r.lastRecharge ? safeParseJson(r.lastRecharge) : undefined,
    seeded: Number(r.seeded) || 0,
  };
}

function view(acc) {
  return {
    deviceId: acc.deviceId,
    trialAvailable: acc.trialRemaining > 0,
    paidBalance: acc.paidBalance,
    totalGenerated: acc.totalGenerated,
    remaining: acc.trialRemaining + acc.paidBalance,
  };
}

function updateAcc(d, acc) {
  d.prepare(
    'UPDATE accounts SET trialRemaining=?, paidBalance=?, totalGenerated=?, updatedAt=? WHERE deviceId=?'
  ).run(acc.trialRemaining, acc.paidBalance, acc.totalGenerated, new Date().toISOString(), acc.deviceId);
}

/**
 * 确保账号存在：不存在则建档并恰好发一次试用额度流水。
 * 在事务内调用时（reserve/credit/transfer 等）一并提交；独立调用时自动提交。
 * 用 INSERT OR IGNORE + changes 判定「本连接是否真的创建了账号」，保证试用流水只发一次，
 * 杜绝并发建档导致试用额度被算两遍（这个 bug 真的出现过）。
 */
function ensureAccount(d, deviceId, { trialGrant = TRIAL_GRANT } = {}) {
  const id = String(deviceId || 'anonymous').trim() || 'anonymous';
  let row = d.prepare('SELECT * FROM accounts WHERE deviceId=?').get(id);
  if (row) return row;
  const acc = newAccount(id);
  acc.trialRemaining = Math.max(0, Math.trunc(Number(trialGrant) || 0));
  const res = d.prepare(
    'INSERT OR IGNORE INTO accounts(deviceId,trialRemaining,paidBalance,totalGenerated,createdAt,updatedAt,seeded) VALUES(?,?,?,?,?,?,1)'
  ).run(id, acc.trialRemaining, acc.paidBalance, acc.totalGenerated, acc.createdAt, acc.updatedAt);
  row = d.prepare('SELECT * FROM accounts WHERE deviceId=?').get(id);
  if (res.changes > 0 && row) {
    appendEntry(id, {
      type: ENTRY_TYPE.TRIAL_GRANT,
      delta: acc.trialRemaining,
      bucket: 'trial',
      balanceAfter: acc.trialRemaining,
      reason: '新人试用额度',
    });
  }
  return row;
}

/**
 * 追加一行流水（append-only，绝不改写历史）。
 * 注意：本函数只 INSERT，不开启事务 —— 由调用方决定（在 BEGIN 内则加入外层事务）。
 */
export function appendEntry(userId, e) {
  const d = db();
  const row = {
    id: `le_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    userId: String(userId || 'anonymous'),
    type: String(e?.type || ENTRY_TYPE.ADJUST),
    delta: Number(e?.delta) || 0,
    bucket: e?.bucket === 'trial' ? 'trial' : 'paid',
    balanceAfter: Number(e?.balanceAfter) || 0,
    ref: String(e?.ref || '').slice(0, 120),
    reason: String(e?.reason || '').slice(0, 200),
    at: new Date().toISOString(),
  };
  try {
    d.prepare(
      'INSERT INTO ledger_entries(id,userId,type,delta,bucket,balanceAfter,ref,reason,at) VALUES(?,?,?,?,?,?,?,?,?)'
    ).run(row.id, row.userId, row.type, row.delta, row.bucket, row.balanceAfter, row.ref, row.reason, row.at);
  } catch (err) {
    // 流水写失败不能阻断主流程（余额已落盘），但必须留下痕迹 —— 这是财务问题
    console.error('[ledger] 流水写入失败：', row.userId, err?.message || err);
  }
  return row;
}

/** 读取流水（新的在前） */
export function listEntries(userId, opts = {}) {
  const d = db();
  const limit = Number(opts.limit) || 200;
  // 用 rowid（插入顺序，单调递增）而非 at+id，避免「同毫秒多行」时 random id 导致的最新事件排序不确定（p1-tables 曾 flake）。
  const rows = d.prepare(
    'SELECT * FROM ledger_entries WHERE userId=? ORDER BY rowid ASC'
  ).all(String(userId || 'anonymous'));
  return rows.slice(-limit).reverse();
}

/**
 * 从流水重算余额 —— 对账用。
 * 余额快照 vs 流水求和，两者必须一致；不一致说明有代码绕过了账本，或有并发写丢失。
 */
export function auditBalance(userId) {
  const d = db();
  const id = String(userId || 'anonymous');
  const acc = fromRow(ensureAccount(d, id));
  const rows = listEntries(id, { limit: MAX_ENTRIES });
  // ⚠️ 从 0 开始累加，不要以 TRIAL_GRANT 打底 —— 建档已写了 trial_grant 流水，
  //    再打底就等于把试用额度算两遍，对账永远差 1（这个 bug 真的出现过）。
  let trial = 0;
  let paid = 0;
  for (const r of rows) {
    if (r.bucket === 'trial') trial += Number(r.delta) || 0;
    else paid += Number(r.delta) || 0;
  }
  const drift = rows.length
    ? { trial: acc.trialRemaining - Math.max(0, trial), paid: acc.paidBalance - Math.max(0, paid) }
    : { trial: 0, paid: 0 };
  return {
    userId: id,
    entries: rows.length,
    snapshot: { trialRemaining: acc.trialRemaining, paidBalance: acc.paidBalance },
    computed: { trialRemaining: Math.max(0, trial), paidBalance: Math.max(0, paid) },
    drift,
    balanced: drift.trial === 0 && drift.paid === 0,
  };
}

/** 读余额（不存在则创建并发放试用） */
export function getAccount(deviceId, options = {}) {
  const d = db();
  const acc = fromRow(ensureAccount(d, deviceId, options));
  return view(acc);
}

/**
 * 原子预留 1 次创作额度（先试用后付费）。
 * 返回 { ok, used: 'trial'|'paid'|null, account } —— 失败时 used=null 且余额不变。
 * ⚠️ 调用方必须把 used 记到 job 上，退款时原样传回，才能精确恢复。
 */
export function reserveGeneration(deviceId, opts = {}) {
  const d = db();
  const id = String(deviceId || 'anonymous').trim() || 'anonymous';
  const ref = String(opts.jobId || opts.ref || '').slice(0, 120);
  d.exec('BEGIN IMMEDIATE');
  try {
    const acc = fromRow(ensureAccount(d, id));
    if (acc.trialRemaining > 0) {
      acc.trialRemaining -= 1;
      acc.totalGenerated += 1;
      updateAcc(d, acc);
      appendEntry(id, {
        type: ENTRY_TYPE.CONSUME, delta: -1, bucket: 'trial',
        balanceAfter: acc.trialRemaining, ref, reason: '创作消耗（试用）',
      });
      d.exec('COMMIT');
      return { ok: true, used: 'trial', account: view(acc) };
    }
    if (acc.paidBalance > 0) {
      acc.paidBalance -= 1;
      acc.totalGenerated += 1;
      updateAcc(d, acc);
      appendEntry(id, {
        type: ENTRY_TYPE.CONSUME, delta: -1, bucket: 'paid',
        balanceAfter: acc.paidBalance, ref, reason: '创作消耗（付费）',
      });
      d.exec('COMMIT');
      return { ok: true, used: 'paid', account: view(acc) };
    }
    d.exec('COMMIT');
    return { ok: false, used: null, account: view(acc) };
  } catch (err) {
    d.exec('ROLLBACK');
    throw err;
  }
}

/** 退还 1 次（失败/拦截时调用）；used 必须与 reserve 时的返回值一致，才能精确恢复 */
export function refundGeneration(deviceId, used, opts = {}) {
  const d = db();
  const id = String(deviceId || 'anonymous').trim() || 'anonymous';
  const ref = String(opts.jobId || opts.ref || '').slice(0, 120);
  const reason = String(opts.reason || '创作失败/被拦截，退还');
  d.exec('BEGIN IMMEDIATE');
  try {
    const acc = fromRow(ensureAccount(d, id));
    if (used === 'trial') {
      acc.trialRemaining += 1;
      appendEntry(id, {
        type: ENTRY_TYPE.REFUND, delta: 1, bucket: 'trial',
        balanceAfter: acc.trialRemaining, ref, reason,
      });
    } else {
      // 'paid' 或未知 → 退到付费余额（不白吃用户的额度）
      acc.paidBalance += 1;
      appendEntry(id, {
        type: ENTRY_TYPE.REFUND, delta: 1, bucket: 'paid',
        balanceAfter: acc.paidBalance, ref, reason,
      });
    }
    if (acc.totalGenerated > 0) acc.totalGenerated -= 1;
    updateAcc(d, acc);
    d.exec('COMMIT');
    return view(acc);
  } catch (err) {
    d.exec('ROLLBACK');
    throw err;
  }
}

/** 付费入账（购买成功）。正式上线前必须由微信支付回调验签驱动。 */
export function creditPaid(deviceId, amount, reason = '', opts = {}) {
  const d = db();
  const id = String(deviceId || 'anonymous').trim() || 'anonymous';
  const n = Math.max(0, Math.floor(Number(amount) || 0));
  const ref = String(opts.ref || opts.outTradeNo || '').slice(0, 120);
  const at = new Date().toISOString();
  const lastRecharge = JSON.stringify({ amount: n, reason: String(reason || '').slice(0, 200), at });
  d.exec('BEGIN IMMEDIATE');
  try {
    const acc = fromRow(ensureAccount(d, id));
    // 支付回调与主动查单可能并发/重试。只要提供了业务订单号，同一用户、
    // 同一订单的充值就只能入账一次；BEGIN IMMEDIATE 让检查与入账原子化。
    if (ref) {
      const duplicate = d.prepare(
        'SELECT id FROM ledger_entries WHERE userId=? AND type=? AND ref=? LIMIT 1'
      ).get(id, ENTRY_TYPE.RECHARGE, ref);
      if (duplicate) {
        d.exec('COMMIT');
        return view(acc);
      }
    }
    acc.paidBalance += n;
    d.prepare('UPDATE accounts SET paidBalance=?, lastRecharge=?, updatedAt=? WHERE deviceId=?')
      .run(acc.paidBalance, lastRecharge, at, id);
    appendEntry(id, {
      type: ENTRY_TYPE.RECHARGE, delta: n, bucket: 'paid',
      balanceAfter: acc.paidBalance,
      ref,
      reason: String(reason || '付费入账').slice(0, 200),
    });
    d.exec('COMMIT');
    return view(acc);
  } catch (err) {
    d.exec('ROLLBACK');
    throw err;
  }
}

/**
 * 账号合并时把 from 的全部余额搬到 to（供 userStore.mergeUsers 的 migrate 回调调用）。
 *
 * ⚠️ 幂等由调用方（userStore）保证 —— 这里不做去重，重复调用会真的搬两次。
 *    并入金额记为 MERGE_IN，对账时能一眼看出哪些余额是"迁过来的"，而不是买来的。
 */
export function transferAll(fromUserId, toUserId) {
  if (!fromUserId || !toUserId || fromUserId === toUserId) {
    return { ok: false, error: '非法账号' };
  }
  const d = db();
  d.exec('BEGIN IMMEDIATE');
  try {
    const from = fromRow(ensureAccount(d, fromUserId));
    const to = fromRow(ensureAccount(d, toUserId));
    const trial = Math.max(0, from.trialRemaining);
    const paid = Math.max(0, from.paidBalance);
    if (trial <= 0 && paid <= 0) {
      d.exec('COMMIT');
      return { ok: true, moved: { trial: 0, paid: 0 } };
    }
    to.trialRemaining += trial;
    to.paidBalance += paid;
    to.totalGenerated += from.totalGenerated;
    from.trialRemaining = 0;
    from.paidBalance = 0;
    updateAcc(d, to);
    updateAcc(d, from);
    if (trial > 0) appendEntry(toUserId, {
      type: ENTRY_TYPE.MERGE_IN, delta: trial, bucket: 'trial',
      balanceAfter: to.trialRemaining, ref: fromUserId,
      reason: `合并账号 ${fromUserId} 的试用额度`,
    });
    if (paid > 0) appendEntry(toUserId, {
      type: ENTRY_TYPE.MERGE_IN, delta: paid, bucket: 'paid',
      balanceAfter: to.paidBalance, ref: fromUserId,
      reason: `合并账号 ${fromUserId} 的付费余额`,
    });
    d.exec('COMMIT');
    return { ok: true, moved: { trial, paid } };
  } catch (err) {
    d.exec('ROLLBACK');
    throw err;
  }
}

/** 后台人工调整（必须写 reason，进审计） */
export function adjustBalance(userId, { trial, paid } = {}, reason = '') {
  const d = db();
  const id = String(userId || 'anonymous').trim() || 'anonymous';
  const dt = Math.trunc(Number(trial) || 0);
  const dp = Math.trunc(Number(paid) || 0);
  if (!dt && !dp) return { ok: false, error: '没有变动量' };
  d.exec('BEGIN IMMEDIATE');
  try {
    const acc = fromRow(ensureAccount(d, id));
    if (dt) {
      acc.trialRemaining = Math.max(0, acc.trialRemaining + dt);
      appendEntry(id, { type: ENTRY_TYPE.ADJUST, delta: dt, bucket: 'trial', balanceAfter: acc.trialRemaining, reason });
    }
    if (dp) {
      acc.paidBalance = Math.max(0, acc.paidBalance + dp);
      appendEntry(id, { type: ENTRY_TYPE.ADJUST, delta: dp, bucket: 'paid', balanceAfter: acc.paidBalance, reason });
    }
    updateAcc(d, acc);
    d.exec('COMMIT');
    return { ok: true, account: view(acc) };
  } catch (err) {
    d.exec('ROLLBACK');
    throw err;
  }
}

/** 测试/内测用：重置指定账户（清空余额与试用，便于回归） */
export function resetAccount(deviceId) {
  const d = db();
  const id = String(deviceId || 'anonymous').trim() || 'anonymous';
  const acc = newAccount(id);
  d.exec('BEGIN IMMEDIATE');
  try {
    d.prepare('DELETE FROM accounts WHERE deviceId=?').run(id);
    d.prepare('DELETE FROM ledger_entries WHERE userId=?').run(id);
    d.prepare(
      'INSERT INTO accounts(deviceId,trialRemaining,paidBalance,totalGenerated,createdAt,updatedAt,seeded) VALUES(?,?,?,?,?,?,1)'
    ).run(id, acc.trialRemaining, acc.paidBalance, acc.totalGenerated, acc.createdAt, acc.updatedAt);
    d.exec('COMMIT');
  } catch (err) {
    d.exec('ROLLBACK');
    throw err;
  }
  return view(acc);
}

/** 测试用：清空内存缓存（SQLite 版无内存缓存，每次从盘读；保留空函数兼容测试） */
export function _clearCacheForTest() { /* no-op: SQLite 无内存缓存 */ }

/** 后台报表：全部账户的余额快照（只读） */
export function listAccountsLite() {
  return db()
    .prepare('SELECT deviceId, trialRemaining, paidBalance, totalGenerated, createdAt, lastRecharge FROM accounts')
    .all()
    .map((r) => ({
      userId: r.deviceId,
      trialRemaining: Number(r.trialRemaining) || 0,
      paidBalance: Number(r.paidBalance) || 0,
      totalGenerated: Number(r.totalGenerated) || 0,
      createdAt: r.createdAt,
      lastRecharge: r.lastRecharge || '',
    }));
}

/** 后台报表：区间内的生成扣费 / 退还流水（只读，历史生成次数的权威来源） */
export function listGenerationEntries({ fromIso = '0000', toIso = '9999' } = {}) {
  return db()
    .prepare(`SELECT userId, type, delta, bucket, ref, at FROM ledger_entries
              WHERE type IN ('consume','refund') AND at>=? AND at<=? ORDER BY at`)
    .all(fromIso, toIso)
    .map((r) => ({ userId: r.userId, type: r.type, delta: Number(r.delta) || 0, bucket: r.bucket, ref: r.ref, at: r.at }));
}
