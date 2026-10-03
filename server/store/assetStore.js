// 资产表 —— 每个存进桶的对象登记一行，是容量统计与清理的**唯一依据**。
//
// SQLite 版（接口与 JSON 版 100% 兼容，业务代码零改动）。
// 严格模仿 server/account/ledger.js：node:sqlite 同步 API、JSON 列无、日期用 ISO 字符串。

import path from 'node:path';
import { getDb } from './db.js';

const DIR = process.env.ASSET_STORE_DIR || 'data/assets';
const INDEX = 'index.json';

const writeLock = { chain: Promise.resolve() };

function dirAbs(dir) {
  return path.resolve(process.cwd(), dir || DIR);
}
function indexPath(dir) {
  return path.join(dirAbs(dir), INDEX);
}

function db(opts) {
  const dir = (opts && opts.dir) || process.env.ASSET_STORE_DIR || 'data/assets';
  return getDb('assets', { dir, migrate: MIGRATE });
}

const MIGRATE = (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS assets (
    key        TEXT PRIMARY KEY,
    bytes      INTEGER NOT NULL DEFAULT 0,
    userId     TEXT NOT NULL DEFAULT '',
    workId     TEXT NOT NULL DEFAULT '',
    jobId      TEXT NOT NULL DEFAULT '',
    kind       TEXT NOT NULL DEFAULT 'full',
    driver     TEXT NOT NULL DEFAULT 'local',
    format     TEXT NOT NULL DEFAULT 'mp3',
    createdAt  TEXT NOT NULL
  )`);
};

function toAsset(row) {
  if (!row) return null;
  return {
    key: row.key,
    bytes: Number(row.bytes),
    userId: row.userId,
    workId: row.workId,
    jobId: row.jobId,
    kind: row.kind,
    format: row.format,
    driver: row.driver,
    createdAt: row.createdAt,
  };
}

function withLock(fn) {
  const next = writeLock.chain.then(fn, fn);
  writeLock.chain = next.catch(() => {});
  return next;
}

function readIndex() {
  // 兼容旧 __test 引用（SQLite 下不再有 JSON 索引文件，返回空壳）
  return { assets: [] };
}
function writeIndex() {
  // 兼容旧 __test 引用（SQLite 下无操作）
}

/**
 * 登记（幂等：同 key 重复登记只更新，不追加）。
 * @param {object} a {key, bytes, userId, workId, jobId, kind, driver, format}
 */
export async function register(a, opts = {}) {
  if (!a?.key) return { ok: false, error: 'key 必填' };
  return withLock(async () => {
    const d = db(opts);
    const row = {
      key: String(a.key).slice(0, 300),
      bytes: Math.max(0, Number(a.bytes) || 0),
      userId: String(a.userId || '').slice(0, 120),
      workId: String(a.workId || '').slice(0, 120),
      jobId: String(a.jobId || '').slice(0, 120),
      kind: a.kind === 'short' ? 'short' : 'full',
      format: String(a.format || 'mp3').slice(0, 8),
      driver: String(a.driver || 'local').slice(0, 16),
      createdAt: new Date().toISOString(),
    };
    const exist = d.prepare('SELECT 1 FROM assets WHERE key=?').get(row.key);
    const dedup = !!exist;
    d.prepare(
      `INSERT INTO assets(key,bytes,userId,workId,jobId,kind,driver,format,createdAt)
       VALUES(@key,@bytes,@userId,@workId,@jobId,@kind,@driver,@format,@createdAt)
       ON CONFLICT(key) DO UPDATE SET
         bytes=@bytes, userId=@userId, workId=@workId, jobId=@jobId,
         kind=@kind, driver=@driver, format=@format, createdAt=@createdAt`
    ).run(row);
    return { ok: true, asset: row, dedup };
  });
}

export async function unregister(key, opts = {}) {
  return withLock(async () => {
    const d = db(opts);
    const res = d.prepare('DELETE FROM assets WHERE key=?').run(key);
    return { ok: true, removed: res.changes };
  });
}

export async function getAsset(key, opts = {}) {
  return toAsset(db(opts).prepare('SELECT * FROM assets WHERE key=?').get(key));
}

export async function listByUser(userId, opts = {}) {
  return db(opts).prepare('SELECT * FROM assets WHERE userId=?').all(userId).map(toAsset);
}

export async function listByWork(workId, opts = {}) {
  return db(opts).prepare('SELECT * FROM assets WHERE workId=?').all(workId).map(toAsset);
}

/** 容量总览（后台仪表盘用） */
export async function getAssetStats(opts = {}) {
  const rows = db(opts).prepare('SELECT * FROM assets').all();
  const s = {
    ok: true,
    count: rows.length,
    totalBytes: 0,
    users: new Set(),
    byKind: { full: 0, short: 0 },
    byDriver: {},
    largest: [],
  };
  for (const a of rows) {
    s.totalBytes += a.bytes || 0;
    if (a.userId) s.users.add(a.userId);
    s.byKind[a.kind === 'short' ? 'short' : 'full']++;
    s.byDriver[a.driver] = (s.byDriver[a.driver] || 0) + 1;
  }
  s.users = s.users.size;
  s.largest = [...rows].sort((a, b) => b.bytes - a.bytes).slice(0, 10)
    .map((a) => ({ key: a.key, bytes: a.bytes, userId: a.userId }));
  return s;
}

/** 按用户聚合占用（找出占空间的大户） */
export async function getUsageByUser(opts = {}) {
  const rows = db(opts).prepare('SELECT * FROM assets').all();
  const map = new Map();
  for (const a of rows) {
    const cur = map.get(a.userId) || { userId: a.userId || '(未知)', count: 0, bytes: 0 };
    cur.count++;
    cur.bytes += a.bytes || 0;
    map.set(a.userId, cur);
  }
  return [...map.values()].sort((a, b) => b.bytes - a.bytes);
}

/**
 * 对账：把索引与桶内实际对象比对。
 * @param {() => Promise<Array<{key:string,bytes:number}>>} listObjects 列举桶内对象（local 用 listLocalObjects）
 * @returns 孤儿（桶有索引无）与幽灵（索引有桶无）
 */
export async function reconcile(listObjects, opts = {}) {
  const rows = db(opts).prepare('SELECT * FROM assets').all();
  const indexed = new Map(rows.map((a) => [a.key, a]));
  const actual = (await listObjects()) || [];
  const actualMap = new Map(actual.map((o) => [o.key, o]));

  const orphans = actual.filter((o) => !indexed.has(o.key)).map((o) => ({ key: o.key, bytes: o.bytes }));
  const ghosts = [...indexed.values()].filter((a) => !actualMap.has(a.key)).map((a) => ({ key: a.key, bytes: a.bytes, userId: a.userId }));

  return {
    ok: true,
    indexed: indexed.size,
    actual: actual.length,
    orphans,
    ghosts,
    orphanBytes: orphans.reduce((s, o) => s + (o.bytes || 0), 0),
  };
}

export const __test = { dirAbs, indexPath, readIndex, writeIndex };
