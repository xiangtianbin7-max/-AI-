// 订单表 —— 收款侧的唯一真值，财务对账与发票的依据。
//
// SQLite 版（接口与 JSON 版 100% 兼容，业务代码零改动）。
// 严格模仿 server/account/ledger.js：node:sqlite 同步 API、`credited` 用 INTEGER(0/1) 存、
// 读时转 boolean 保持原 `{..., credited:false}` 形状、JSON 列无、日期用 ISO 字符串。

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { getDb } from './db.js';

const DIR = process.env.ORDER_STORE_DIR || 'data/orders';

export const ORDER_STATUS = {
  PENDING: 'pending',
  PAID: 'paid',
  CREDITED: 'credited',
  FAILED: 'failed',
  CLOSED: 'closed',
};

/** 未支付订单多久自动关闭（分钟） */
const PENDING_TTL_MIN = Number(process.env.ORDER_PENDING_TTL_MIN || 30);

function dirAbs(dir) {
  return path.resolve(process.cwd(), dir || DIR);
}

function safeNo(no) {
  return String(no || '').replace(/[^A-Za-z0-9_\-.:]/g, '_').slice(0, 120);
}

function fileFor(outTradeNo, dir) {
  return path.join(dirAbs(dir), `${safeNo(outTradeNo)}.json`);
}

function db(opts) {
  const dir = (opts && opts.dir) || process.env.ORDER_STORE_DIR || 'data/orders';
  return getDb('orders', { dir, migrate: MIGRATE });
}

const MIGRATE = (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS orders (
    outTradeNo    TEXT PRIMARY KEY,
    userId        TEXT NOT NULL DEFAULT '',
    sku           TEXT NOT NULL DEFAULT '',
    amountFen     INTEGER NOT NULL DEFAULT 0,
    credits       INTEGER NOT NULL DEFAULT 0,
    channel       TEXT NOT NULL DEFAULT 'wxpay',
    status        TEXT NOT NULL DEFAULT 'pending',
    credited      INTEGER NOT NULL DEFAULT 0,
    transactionId TEXT NOT NULL DEFAULT '',
    createdAt     TEXT NOT NULL,
    updatedAt     TEXT NOT NULL,
    paidAt        TEXT NOT NULL DEFAULT '',
    closeReason   TEXT NOT NULL DEFAULT ''
  )`);
};

function toOrder(row) {
  if (!row) return null;
  return {
    outTradeNo: row.outTradeNo,
    userId: row.userId,
    sku: row.sku,
    amountFen: Number(row.amountFen),
    credits: Number(row.credits),
    channel: row.channel,
    status: row.status,
    credited: row.credited ? true : false,
    transactionId: row.transactionId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    paidAt: row.paidAt,
    ...(row.closeReason ? { closeReason: row.closeReason } : {}),
  };
}

/** 生成商户订单号：业务前缀 + 时间戳 + 随机，便于人工识别与排查 */
export function makeOutTradeNo(prefix = 'H2') {
  const ts = Date.now().toString(36).toUpperCase();
  const rnd = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  return `${prefix}${ts}${rnd}`.slice(0, 32);
}

/**
 * 创建订单（幂等：同 outTradeNo 已存在则直接返回）。
 */
export async function createOrder(o, opts = {}) {
  const outTradeNo = o.outTradeNo || makeOutTradeNo();
  const d = db(opts);
  const exist = d.prepare('SELECT * FROM orders WHERE outTradeNo=?').get(outTradeNo);
  if (exist) return { ok: true, order: toOrder(exist), dedup: true };

  const amountFen = Math.trunc(Number(o.amountFen) || 0);
  if (amountFen <= 0) return { ok: false, error: 'amountFen 必须为正整数（分）' };

  const now = new Date().toISOString();
  const order = {
    outTradeNo,
    userId: String(o.userId || ''),
    sku: String(o.sku || ''),
    amountFen,
    credits: Math.max(0, Math.trunc(Number(o.credits) || 0)),
    channel: String(o.channel || 'wxpay'),
    status: ORDER_STATUS.PENDING,
    createdAt: now,
    updatedAt: now,
    paidAt: '',
    transactionId: '',
    credited: false,
  };
  d.prepare(
    `INSERT INTO orders(outTradeNo,userId,sku,amountFen,credits,channel,status,credited,transactionId,createdAt,updatedAt,paidAt,closeReason)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    order.outTradeNo, order.userId, order.sku, order.amountFen, order.credits,
    order.channel, order.status, 0, '', order.createdAt, order.updatedAt, '', ''
  );
  return { ok: true, order };
}

export async function getOrder(outTradeNo, opts = {}) {
  return toOrder(db(opts).prepare('SELECT * FROM orders WHERE outTradeNo=?').get(outTradeNo));
}

/**
 * 标记已支付（微信回调验签通过后调用）。
 * ⚠️ 会校验金额 —— 回调里的金额与订单不符必须拒绝，这是最经典的支付漏洞。
 */
export async function markPaid(outTradeNo, { transactionId = '', amountFen } = {}, opts = {}) {
  const d = db(opts);
  const row = d.prepare('SELECT * FROM orders WHERE outTradeNo=?').get(outTradeNo);
  if (!row) return { ok: false, error: '订单不存在', code: 'ORDER_NOT_FOUND' };

  // 已支付 → 幂等返回成功（微信会重发回调）
  if (row.status === ORDER_STATUS.PAID || row.status === ORDER_STATUS.CREDITED) {
    return { ok: true, order: toOrder(row), dedup: true };
  }
  if (Number.isFinite(amountFen) && Math.trunc(amountFen) !== row.amountFen) {
    return { ok: false, error: `金额不符：订单 ${row.amountFen}分 vs 回调 ${amountFen}分`, code: 'AMOUNT_MISMATCH' };
  }
  const now = new Date().toISOString();
  d.prepare('UPDATE orders SET status=?, transactionId=?, paidAt=?, updatedAt=? WHERE outTradeNo=?')
    .run(ORDER_STATUS.PAID, String(transactionId || ''), now, now, outTradeNo);
  const updated = d.prepare('SELECT * FROM orders WHERE outTradeNo=?').get(outTradeNo);
  return { ok: true, order: toOrder(updated) };
}

/** 标记已入账（额度到账后）。入账失败时可重试，不会重复入账（由 credited 闸门拦住）。 */
export async function markCredited(outTradeNo, opts = {}) {
  const d = db(opts);
  const row = d.prepare('SELECT * FROM orders WHERE outTradeNo=?').get(outTradeNo);
  if (!row) return { ok: false, error: '订单不存在' };
  if (row.credited) return { ok: true, order: toOrder(row), dedup: true };
  const now = new Date().toISOString();
  d.prepare('UPDATE orders SET credited=1, status=?, updatedAt=? WHERE outTradeNo=?')
    .run(ORDER_STATUS.CREDITED, now, outTradeNo);
  const updated = d.prepare('SELECT * FROM orders WHERE outTradeNo=?').get(outTradeNo);
  return { ok: true, order: toOrder(updated) };
}

export async function closeOrder(outTradeNo, reason = '', opts = {}) {
  const d = db(opts);
  const row = d.prepare('SELECT * FROM orders WHERE outTradeNo=?').get(outTradeNo);
  if (!row) return { ok: false, error: '订单不存在' };
  if (row.status === ORDER_STATUS.CREDITED) return { ok: false, error: '已入账的订单不能关闭' };
  const now = new Date().toISOString();
  const closeReason = String(reason || '').slice(0, 200);
  d.prepare('UPDATE orders SET status=?, closeReason=?, updatedAt=? WHERE outTradeNo=?')
    .run(ORDER_STATUS.CLOSED, closeReason, now, outTradeNo);
  const updated = d.prepare('SELECT * FROM orders WHERE outTradeNo=?').get(outTradeNo);
  return { ok: true, order: toOrder(updated) };
}

/** 列出订单（可按用户/状态过滤） */
export async function listOrders(opts = {}) {
  const d = db(opts);
  let rows;
  if (opts.userId && opts.status) {
    rows = d.prepare('SELECT * FROM orders WHERE userId=? AND status=? ORDER BY createdAt DESC').all(opts.userId, opts.status);
  } else if (opts.userId) {
    rows = d.prepare('SELECT * FROM orders WHERE userId=? ORDER BY createdAt DESC').all(opts.userId);
  } else if (opts.status) {
    rows = d.prepare('SELECT * FROM orders WHERE status=? ORDER BY createdAt DESC').all(opts.status);
  } else {
    rows = d.prepare('SELECT * FROM orders ORDER BY createdAt DESC').all();
  }
  const out = rows.map(toOrder);
  return typeof opts.limit === 'number' ? out.slice(0, opts.limit) : out;
}

/** 财务概览（后台仪表盘 / 对账用） */
export async function getOrderStats(opts = {}) {
  const all = await listOrders(opts);
  const s = {
    ok: true,
    total: all.length,
    pending: 0,
    paid: 0,
    credited: 0,
    closed: 0,
    /** 已收金额（分）—— 只统计真正付了钱的 */
    revenueFen: 0,
    /** 未入账金额（分）—— 付了钱但额度没到账，必须人工跟进 */
    uncreditedFen: 0,
    bySku: {},
    payers: new Set(),
  };
  for (const o of all) {
    if (o.status === ORDER_STATUS.PENDING) s.pending++;
    else if (o.status === ORDER_STATUS.PAID) s.paid++;
    else if (o.status === ORDER_STATUS.CREDITED) s.credited++;
    else s.closed++;

    const paidMoney = o.status === ORDER_STATUS.PAID || o.status === ORDER_STATUS.CREDITED;
    if (paidMoney) {
      s.revenueFen += o.amountFen;
      s.payers.add(o.userId);
      if (!o.credited) s.uncreditedFen += o.amountFen;
    }
    s.bySku[o.sku] = (s.bySku[o.sku] || 0) + (paidMoney ? o.amountFen : 0);
  }
  s.payers = s.payers.size;
  return s;
}

/** 关闭超时未支付的订单（定时清理，避免 pending 堆积） */
export async function sweepStaleOrders(opts = {}) {
  const ttl = Number.isFinite(opts.ttlMin) ? opts.ttlMin : PENDING_TTL_MIN;
  const now = Number.isFinite(opts.now) ? opts.now : Date.now();
  const all = await listOrders({ ...opts, status: ORDER_STATUS.PENDING });
  let closed = 0;
  for (const o of all) {
    const t = Date.parse(o.createdAt || 0);
    if (!Number.isFinite(t) || now - t < ttl * 60 * 1000) continue;
    const r = await closeOrder(o.outTradeNo, `超过 ${ttl} 分钟未支付`, opts);
    if (r.ok) closed++;
  }
  return { ok: true, scanned: all.length, closed, ttlMin: ttl };
}

/** 测试用：物理删除订单 */
export async function _deleteOrder(outTradeNo, opts = {}) {
  const d = db(opts);
  const res = d.prepare('DELETE FROM orders WHERE outTradeNo=?').run(outTradeNo);
  return res.changes > 0;
}

export const __test = { dirAbs, fileFor, safeNo };
