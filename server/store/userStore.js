// 用户体系 —— 让「同一个人换设备 / 换端 / 登录微信」都收敛到同一个 userId。
//
// SQLite 版（接口与 JSON 版 100% 兼容，业务代码零改动）。
// 严格模仿 server/account/ledger.js 的迁移范式：node:sqlite 同步 API（DatabaseSync）、
// 按 `name::dir` 缓存连接、JSON 列用 TEXT 存（JSON.stringify / JSON.parse）、日期用 ISO 字符串。
//
// 合并规则（⚠️ 这是最容易出事的地方）：合并必须幂等。重复执行同一次合并会把额度/作品搬两遍，
// 等于给自己开后门。所以目标用户上记录 mergedFrom，已合并过的来源直接跳过。

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { getDb } from './db.js';

const DIR = process.env.USER_STORE_DIR || 'data/users';

/** 一个账号最多挂多少台设备（防止账号共享/薅羊毛） */
export const MAX_DEVICES = Number(process.env.USER_MAX_DEVICES || 3);

const writeLock = { chain: Promise.resolve() };

function dirAbs(dir) {
  return path.resolve(process.cwd(), dir || DIR);
}

function safeId(id) {
  return String(id || '').replace(/[^A-Za-z0-9_\-.:]/g, '_').slice(0, 120) || 'anonymous';
}

function fileFor(userId, dir) {
  return path.join(dirAbs(dir), `${safeId(userId)}.json`);
}

function indexPath(dir) {
  return path.join(dirAbs(dir), 'index.json');
}

function db(opts) {
  const dir = (opts && opts.dir) || process.env.USER_STORE_DIR || 'data/users';
  return getDb('users', { dir, migrate: MIGRATE });
}

function safeParseJson(s) {
  try { return JSON.parse(s); } catch { return undefined; }
}

const MIGRATE = (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS users (
    userId         TEXT PRIMARY KEY,
    nickname       TEXT NOT NULL DEFAULT '',
    avatarUrl      TEXT NOT NULL DEFAULT '',
    status         TEXT NOT NULL DEFAULT 'active',
    createdAt      TEXT NOT NULL,
    updatedAt      TEXT NOT NULL,
    lastSeenAt     TEXT NOT NULL,
    mergedInto     TEXT,
    mergedFromJson TEXT NOT NULL DEFAULT '[]',
    devicesJson    TEXT NOT NULL DEFAULT '[]',
    identitiesJson TEXT NOT NULL DEFAULT '{}'
  )`);
  d.exec(`CREATE TABLE IF NOT EXISTS user_index (
    kind    TEXT NOT NULL,
    key     TEXT NOT NULL,
    userId  TEXT NOT NULL,
    PRIMARY KEY (kind, key)
  )`);
};

function withLock(fn) {
  const next = writeLock.chain.then(fn, fn);
  writeLock.chain = next.catch(() => {});
  return next;
}

// ───────────────────────── 索引结构 ─────────────────────────
// {
//   devices:    { '<deviceId>': '<userId>' },
//   identities: { 'openid:<v>': '<userId>', 'unionid:<v>': '<userId>', 'phone:<v>': '<userId>' },
// }

const emptyIndex = () => ({ devices: {}, identities: {} });

function newUser(userId, seed = {}) {
  const now = new Date().toISOString();
  return {
    userId,
    nickname: String(seed.nickname || '').slice(0, 60),
    avatarUrl: String(seed.avatarUrl || '').slice(0, 500),
    devices: Array.isArray(seed.devices) ? seed.devices.slice(0, MAX_DEVICES) : [],
    identities: {
      openid: String(seed.openid || ''),
      unionid: String(seed.unionid || ''),
      phone: String(seed.phone || ''),
    },
    status: 'active',
    createdAt: now,
    updatedAt: now,
    lastSeenAt: now,
    /** 已合并进本账号的来源（userId / deviceId），用于幂等 */
    mergedFrom: [],
  };
}

function parseUser(row) {
  if (!row) return null;
  const u = {
    userId: row.userId,
    nickname: row.nickname,
    avatarUrl: row.avatarUrl,
    devices: safeParseJson(row.devicesJson) || [],
    identities: safeParseJson(row.identitiesJson) || { openid: '', unionid: '', phone: '' },
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastSeenAt: row.lastSeenAt,
    mergedFrom: safeParseJson(row.mergedFromJson) || [],
  };
  if (row.mergedInto) u.mergedInto = row.mergedInto;
  return u;
}

function loadUser(d, userId) {
  const row = d.prepare('SELECT * FROM users WHERE userId=?').get(userId);
  return row ? parseUser(row) : null;
}

function saveUser(d, u) {
  d.prepare(
    `INSERT INTO users(userId,nickname,avatarUrl,status,createdAt,updatedAt,lastSeenAt,mergedInto,mergedFromJson,devicesJson,identitiesJson)
     VALUES(@userId,@nickname,@avatarUrl,@status,@createdAt,@updatedAt,@lastSeenAt,@mergedInto,@mergedFromJson,@devicesJson,@identitiesJson)
     ON CONFLICT(userId) DO UPDATE SET
       nickname=@nickname, avatarUrl=@avatarUrl, status=@status, updatedAt=@updatedAt,
       lastSeenAt=@lastSeenAt, mergedInto=@mergedInto, mergedFromJson=@mergedFromJson,
       devicesJson=@devicesJson, identitiesJson=@identitiesJson`
  ).run({
    userId: u.userId,
    nickname: u.nickname,
    avatarUrl: u.avatarUrl,
    status: u.status,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
    lastSeenAt: u.lastSeenAt,
    mergedInto: u.mergedInto ?? null,
    mergedFromJson: JSON.stringify(u.mergedFrom || []),
    devicesJson: JSON.stringify(u.devices || []),
    identitiesJson: JSON.stringify(u.identities || {}),
  });
}

function setIndex(d, kind, key, userId) {
  d.prepare(`INSERT OR REPLACE INTO user_index(kind,key,userId) VALUES('${kind}',?,?)`).run(key, userId);
}

function getIndex(d, kind, key) {
  const row = d.prepare('SELECT userId FROM user_index WHERE kind=? AND key=?').get(kind, key);
  return row ? row.userId : null;
}

// ───────────────────────── 对外 API ─────────────────────────

/**
 * 由设备号解析出规范 userId（首次访问即建档）。
 * 这是所有业务入口的第一步 —— 之后一律用 userId 记账、存作品。
 */
export async function resolveUserId(deviceId, opts = {}) {
  const dev = String(deviceId || '').trim();
  if (!dev) return { ok: false, error: 'deviceId 必填', userId: '' };
  return withLock(async () => {
    const d = db(opts);
    const exist = getIndex(d, 'device', dev);
    if (exist) {
      const u = loadUser(d, exist) || newUser(exist);
      u.lastSeenAt = new Date().toISOString();
      saveUser(d, u);
      return { ok: true, userId: exist, created: false };
    }
    const userId = `u_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const user = newUser(userId, { devices: [dev] });
    saveUser(d, user);
    setIndex(d, 'device', dev, userId);
    return { ok: true, userId, created: true };
  });
}

export async function getUser(userId, opts = {}) {
  return loadUser(db(opts), userId);
}

export async function updateUser(userId, patch, opts = {}) {
  if (!userId) return { ok: false, error: 'userId 必填' };
  return withLock(async () => {
    const d = db(opts);
    const u = loadUser(d, userId) || newUser(userId);
    if (typeof patch.nickname === 'string') u.nickname = patch.nickname.slice(0, 60);
    if (typeof patch.avatarUrl === 'string') u.avatarUrl = patch.avatarUrl.slice(0, 500);
    if (patch.status === 'active' || patch.status === 'banned') u.status = patch.status;
    u.updatedAt = new Date().toISOString();
    saveUser(d, u);
    return { ok: true, user: u };
  });
}

/**
 * 绑定设备到账号。超过 MAX_DEVICES 时拒绝 —— 防账号共享。
 * @returns {Promise<{ok:boolean, reason?:string, user?:object}>}
 */
export async function bindDevice(userId, deviceId, opts = {}) {
  const dev = String(deviceId || '').trim();
  if (!userId || !dev) return { ok: false, reason: 'userId/deviceId 必填' };
  return withLock(async () => {
    const d = db(opts);
    const owner = getIndex(d, 'device', dev);
    const u = loadUser(d, userId) || newUser(userId);

    // 该设备已绑到本账号 → 幂等成功
    if (owner && owner === userId) {
      if (!u.devices.includes(dev)) u.devices.push(dev);
      u.updatedAt = new Date().toISOString();
      saveUser(d, u);
      return { ok: true, user: u, reason: 'already-bound' };
    }
    // 该设备已绑到别的账号 → 归属冲突，需走 merge，不能静默抢
    if (owner && owner !== userId) {
      return { ok: false, reason: 'device-owned-by-other', ownerId: owner };
    }
    if (u.devices.length >= MAX_DEVICES) {
      return { ok: false, reason: 'device-limit', limit: MAX_DEVICES };
    }
    u.devices.push(dev);
    u.updatedAt = new Date().toISOString();
    saveUser(d, u);
    setIndex(d, 'device', dev, userId);
    return { ok: true, user: u };
  });
}

/**
 * 绑定身份凭据（openid / unionid / phone）。
 * 若该凭据已属于别的账号 → 返回 conflict，由调用方决定是否 merge（绝不静默覆盖）。
 */
export async function bindIdentity(userId, identity, opts = {}) {
  const { openid, unionid, phone } = identity || {};
  if (!userId) return { ok: false, reason: 'userId 必填' };
  const pairs = [];
  if (openid) pairs.push(['openid', String(openid)]);
  if (unionid) pairs.push(['unionid', String(unionid)]);
  if (phone) pairs.push(['phone', String(phone)]);
  if (!pairs.length) return { ok: false, reason: '至少要有一个身份凭据' };

  return withLock(async () => {
    const d = db(opts);
    const u = loadUser(d, userId) || newUser(userId);

    for (const [kind, val] of pairs) {
      const owner = getIndex(d, 'identity', `${kind}:${val}`);
      if (owner && owner !== userId) {
        return { ok: false, reason: 'identity-owned-by-other', kind, ownerId: owner };
      }
    }
    for (const [kind, val] of pairs) {
      setIndex(d, 'identity', `${kind}:${val}`, userId);
      u.identities[kind] = val;
      if (kind === 'openid') setIndex(d, 'device', `openid:${val}`, userId);
    }
    u.updatedAt = new Date().toISOString();
    saveUser(d, u);
    return { ok: true, user: u };
  });
}

/**
 * 顺着 mergedInto 链追溯一个账号最终并入了谁。
 * 用于识别「Q 并入了 P，P 又并入了 u1」这种链式关系 —— 只比对直接来源会漏判，
 * 漏判的后果是同一份额度被搬两次（余额翻倍 = 免费充值后门）。
 */
async function absorbedRoot(userId, opts, left = 8) {
  let cur = userId;
  const seen = new Set();
  const d = db(opts);
  while (left-- > 0 && cur && !seen.has(cur)) {
    seen.add(cur);
    const u = loadUser(d, cur);
    if (!u || u.status !== 'merged' || !u.mergedInto) break;
    cur = u.mergedInto;
  }
  return cur;
}

/** 按身份凭据查账号（wx.login 后用它找人） */
export async function findByIdentity(kind, value, opts = {}) {
  if (!value) return null;
  const d = db(opts);
  return getIndex(d, 'identity', `${kind}:${String(value)}`);
}

/**
 * 合并两个账号：把 from 的设备、身份、mergedFrom 并入 to，随后 from 作废。
 *
 * ⚠️ 幂等是关键 —— 重复合并会导致额度/作品被搬两次。
 *   这里在 to.mergedFrom 里登记 from.userId，已登记的直接跳过。
 *
 * @param {string} fromUserId 被合并（作废）的账号
 * @param {string} toUserId   保留的账号
 * @param {(from:string,to:string)=>Promise<*>} [opts.migrate] 迁移数据（额度/作品）的回调
 */
export async function mergeUsers(fromUserId, toUserId, opts = {}) {
  if (!fromUserId || !toUserId) return { ok: false, reason: '两个 userId 都必填' };
  if (fromUserId === toUserId) return { ok: true, skipped: true, reason: 'same-user' };

  return withLock(async () => {
    const d = db(opts);
    const to = loadUser(d, toUserId) || newUser(toUserId);
    const from = loadUser(d, fromUserId) || newUser(fromUserId);

    // 幂等闸门（双重判定，缺一不可）：
    //   ① 直接合并过 —— from 已在 to 的来源清单里
    //   ② 链式合并过 —— from 顺着 mergedInto 最终落到了 to（或 to 已吸收的某个账号）
    const root = await absorbedRoot(fromUserId, opts);
    const already =
      (to.mergedFrom || []).includes(fromUserId) ||
      (root !== fromUserId && (root === toUserId || (to.mergedFrom || []).includes(root)));
    if (already) {
      return { ok: true, skipped: true, reason: 'already-merged', user: to };
    }

    // 1) 迁移业务数据（额度 / 作品）—— 只有这一步真正花钱，必须等它成功再改索引
    let migrated = null;
    if (typeof opts.migrate === 'function') {
      try {
        migrated = await opts.migrate(fromUserId, toUserId);
      } catch (e) {
        return { ok: false, reason: `数据迁移失败，已中止合并：${String(e?.message || e)}` };
      }
    }

    // 2) 设备改指到 to
    for (const dev of from.devices || []) {
      setIndex(d, 'device', dev, toUserId);
      if (!to.devices.includes(dev)) to.devices.push(dev);
    }
    // 3) 身份改指到 to（unionid 优先保留 to 自己已有的）
    for (const kind of ['openid', 'unionid', 'phone']) {
      const v = from.identities?.[kind];
      if (!v) continue;
      setIndex(d, 'identity', `${kind}:${v}`, toUserId);
      if (!to.identities[kind]) to.identities[kind] = v;
    }
    // 4) 登记幂等标记，并把 from 的来源一并继承（链式合并也不会重复搬）
    to.mergedFrom = Array.from(new Set([...(to.mergedFrom || []), fromUserId, ...(from.mergedFrom || [])]));
    to.updatedAt = new Date().toISOString();

    saveUser(d, to);

    // 5) from 作废：保留记录但标记 merged（不物理删除，便于追溯与回滚）
    from.status = 'merged';
    from.mergedInto = toUserId;
    from.devices = [];
    from.updatedAt = new Date().toISOString();
    saveUser(d, from);

    return { ok: true, user: to, migrated };
  });
}

/** 列出所有用户（后台用户管理用） */
export async function listUsers(opts = {}) {
  const d = db(opts);
  const rows = d.prepare('SELECT * FROM users ORDER BY createdAt DESC').all();
  return rows.map(parseUser);
}

/** 后台概览统计 */
export async function getUserStats(opts = {}) {
  const users = await listUsers(opts);
  return {
    ok: true,
    total: users.length,
    active: users.filter((u) => u.status === 'active').length,
    banned: users.filter((u) => u.status === 'banned').length,
    merged: users.filter((u) => u.status === 'merged').length,
    withIdentity: users.filter((u) => u.identities?.openid || u.identities?.phone).length,
    anonymous: users.filter((u) => !u.identities?.openid && !u.identities?.phone).length,
    maxDevices: MAX_DEVICES,
  };
}

export const __test = { dirAbs, fileFor, indexPath, safeId, newUser, emptyIndex };
