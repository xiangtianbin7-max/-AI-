// 服务端作品库：让用户「换设备 / 清缓存 / 换手机」都能找回自己生成的歌。
//
// SQLite 版（接口与 JSON 版 100% 兼容，业务代码零改动）。
// 严格模仿 server/account/ledger.js：node:sqlite 同步 API、assets 数组用 JSON 列存、
// 日期用 ISO 字符串、保留 normalizeWork 字段兼容。每用户每作品一行（PK userId+id）。

import path from 'node:path';
import { getDb } from './db.js';

const DIR = process.env.WORK_STORE_DIR || 'data/works';
/** 未标星作品的保留期（天）。标星作品永久保留。 */
export const DEFAULT_RETENTION_DAYS = Number(process.env.WORK_RETENTION_DAYS || 60);
/** 软删除记录保留多久后彻底抹掉 */
const TOMBSTONE_DAYS = Number(process.env.WORK_TOMBSTONE_DAYS || 30);

export const WORK_STATUS = { READY: 'ready', ARCHIVED: 'archived', DELETED: 'deleted' };

/** 序列化写锁：同一个用户的并发写必须排队，否则后写的会覆盖先写的 */
const writeLocks = new Map();

function dirAbs(dir) {
  return path.resolve(process.cwd(), dir || DIR);
}

function fileFor(userId, dir) {
  return path.join(dirAbs(dir), `${safeId(userId)}.json`);
}

/** 文件名安全化：userId 可能来自客户端，绝不能让它拼出路径穿越 */
function safeId(id) {
  return String(id || '').replace(/[^A-Za-z0-9_\-.:]/g, '_').slice(0, 120) || 'anonymous';
}

function db(opts) {
  const dir = (opts && opts.dir) || process.env.WORK_STORE_DIR || 'data/works';
  return getDb('works', { dir, migrate: MIGRATE });
}

function safeParseJson(s) {
  try { return JSON.parse(s); } catch { return undefined; }
}

const MIGRATE = (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS works (
    userId      TEXT NOT NULL,
    id          TEXT NOT NULL,
    jobId       TEXT NOT NULL DEFAULT '',
    songIndex   INTEGER NOT NULL DEFAULT 0,
    title       TEXT NOT NULL DEFAULT '',
    lyrics      TEXT NOT NULL DEFAULT '',
    style       TEXT NOT NULL DEFAULT '',
    durationSec REAL NOT NULL DEFAULT 0,
    shortDurationSec REAL NOT NULL DEFAULT 0,
    shortStartSec REAL NOT NULL DEFAULT 0,
    inputDescription TEXT NOT NULL DEFAULT '',
    moderationStatus TEXT NOT NULL DEFAULT 'approved',
    coverUrl    TEXT NOT NULL DEFAULT '',
    provider    TEXT NOT NULL DEFAULT '',
    status      TEXT NOT NULL DEFAULT 'ready',
    starred     INTEGER NOT NULL DEFAULT 0,
    createdAt   TEXT NOT NULL,
    updatedAt   TEXT NOT NULL,
    lastAccessAt TEXT NOT NULL DEFAULT '',
    deletedAt   TEXT,
    archivedAt  TEXT,
    assetsJson  TEXT NOT NULL DEFAULT '[]',
    PRIMARY KEY (userId, id)
  )`);

  // Existing databases need explicit forward migration; CREATE TABLE IF NOT EXISTS does not add columns.
  const cols = new Set(d.prepare('PRAGMA table_info(works)').all().map((row) => String(row.name)));
  const add = (name, ddl) => {
    if (!cols.has(name)) d.exec(`ALTER TABLE works ADD COLUMN ${name} ${ddl}`);
  };
  add('songIndex', "INTEGER NOT NULL DEFAULT 0");
  add('shortDurationSec', "REAL NOT NULL DEFAULT 0");
  add('shortStartSec', "REAL NOT NULL DEFAULT 0");
  add('inputDescription', "TEXT NOT NULL DEFAULT ''");
  add('moderationStatus', "TEXT NOT NULL DEFAULT 'approved'");
  d.exec('CREATE INDEX IF NOT EXISTS works_user_job_idx ON works (userId, jobId)');
};

function parseWork(row) {
  if (!row) return null;
  const w = {
    id: row.id,
    userId: row.userId,
    jobId: row.jobId,
    songIndex: Number(row.songIndex) || 0,
    title: row.title,
    lyrics: row.lyrics,
    style: row.style,
    durationSec: Number(row.durationSec) || 0,
    shortDurationSec: Number(row.shortDurationSec) || 0,
    shortStartSec: Number(row.shortStartSec) || 0,
    inputDescription: row.inputDescription || '',
    moderationStatus: row.moderationStatus || 'approved',
    coverUrl: row.coverUrl,
    provider: row.provider,
    assets: safeParseJson(row.assetsJson) || [],
    starred: row.starred ? true : false,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastAccessAt: row.lastAccessAt,
  };
  if (row.deletedAt) w.deletedAt = row.deletedAt;
  if (row.archivedAt) w.archivedAt = row.archivedAt;
  return w;
}

function workRowParams(w) {
  return {
    userId: w.userId,
    id: w.id,
    jobId: w.jobId || '',
    songIndex: Number(w.songIndex) || 0,
    title: w.title || '',
    lyrics: w.lyrics || '',
    style: w.style || '',
    durationSec: Number(w.durationSec) || 0,
    shortDurationSec: Number(w.shortDurationSec) || 0,
    shortStartSec: Number(w.shortStartSec) || 0,
    inputDescription: w.inputDescription || '',
    moderationStatus: ['approved', 'pending', 'rejected'].includes(w.moderationStatus) ? w.moderationStatus : 'approved',
    coverUrl: w.coverUrl || '',
    provider: w.provider || '',
    status: w.status || 'ready',
    starred: w.starred ? 1 : 0,
    createdAt: w.createdAt,
    updatedAt: w.updatedAt,
    lastAccessAt: w.lastAccessAt || '',
    deletedAt: w.deletedAt || null,
    archivedAt: w.archivedAt || null,
    assetsJson: JSON.stringify(w.assets || []),
  };
}

const WORK_COLS = 'userId,id,jobId,songIndex,title,lyrics,style,durationSec,shortDurationSec,shortStartSec,inputDescription,moderationStatus,coverUrl,provider,status,starred,createdAt,updatedAt,lastAccessAt,deletedAt,archivedAt,assetsJson';
const WORK_QS = '?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?';
const WORK_SET = `jobId=excluded.jobId,songIndex=excluded.songIndex,title=excluded.title,lyrics=excluded.lyrics,style=excluded.style,durationSec=excluded.durationSec,
  shortDurationSec=excluded.shortDurationSec,shortStartSec=excluded.shortStartSec,inputDescription=excluded.inputDescription,moderationStatus=excluded.moderationStatus,
  coverUrl=excluded.coverUrl,provider=excluded.provider,status=excluded.status,starred=excluded.starred,createdAt=excluded.createdAt,
  updatedAt=excluded.updatedAt,lastAccessAt=excluded.lastAccessAt,deletedAt=excluded.deletedAt,archivedAt=excluded.archivedAt,assetsJson=excluded.assetsJson`;

/**
 * 同一 userId 的写操作排队执行。
 * 做法：为每个用户维护一条 Promise 链 —— 新来的写操作等前一个写完再跑，
 * 跑完释放。这样并发的 upsert / setStar 不会互相覆盖。
 */
async function withLock(userId, fn) {
  const prev = writeLocks.get(userId) || Promise.resolve();
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  writeLocks.set(userId, gate);
  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (writeLocks.get(userId) === gate) writeLocks.delete(userId);
  }
}

// ───────────────────────── 对外 API ─────────────────────────

/** 列出用户作品（默认隐藏软删除的） */
export async function listWorks(userId, opts = {}) {
  const d = db(opts);
  const includeDeleted = Boolean(opts.includeDeleted);
  const rows = d.prepare('SELECT * FROM works WHERE userId=? ORDER BY createdAt DESC').all(userId);
  // 按真实时间排：早期版本存过「2026/10/02 22:33」这类本地时间串，按字符串排会排到最新作品前面
  return rows
    .map(parseWork)
    .filter((w) => includeDeleted || w.status !== WORK_STATUS.DELETED)
    .sort((a, b) => timeMs(b.createdAt) - timeMs(a.createdAt));
}

/** 还被「未清理作品」引用的任务（标星作品也是 ready）。任务清理据此保留详情页 / 分享页的数据。 */
export function liveWorkJobIds(opts = {}) {
  const rows = db(opts)
    .prepare(`SELECT DISTINCT jobId FROM works WHERE jobId != '' AND status = ?`)
    .all(WORK_STATUS.READY);
  return new Set(rows.map((r) => r.jobId));
}

/** 这个用户是否已有这条作品（含已清理 / 已删除） */
export function hasWork(userId, workId, opts = {}) {
  return Boolean(db(opts).prepare('SELECT 1 FROM works WHERE userId=? AND id=?').get(userId, String(workId)));
}

/**
 * 时间统一成 ISO 字符串。早期客户端存过没有时区的本地时间（「2026/10/02 22:33」「2026-08-26 14:20」），
 * 用户都在国内，按北京时间理解。认不出来返回 fallback。
 */
export function toIsoTime(value, fallback = '') {
  if (value == null || value === '') return fallback;
  const raw = String(value).trim();
  if (/^\d{10,13}$/.test(raw)) {
    const n = Number(raw);
    const d = new Date(raw.length === 10 ? n * 1000 : n);
    return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
  }
  const m = raw.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const [, y, mo, d, h = '0', mi = '0', se = '0'] = m;
    const t = Date.UTC(+y, +mo - 1, +d, +h - 8, +mi, +se);
    return Number.isFinite(t) ? new Date(t).toISOString() : fallback;
  }
  const t = Date.parse(raw);
  return Number.isFinite(t) ? new Date(t).toISOString() : fallback;
}

function timeMs(value) {
  const t = Date.parse(toIsoTime(value));
  return Number.isFinite(t) ? t : 0;
}

export function listWorkTitlesForJob(userId, jobId, opts = {}) {
  return db(opts).prepare(`SELECT id, songIndex, title FROM works
    WHERE userId=? AND jobId=? AND status != 'deleted' ORDER BY updatedAt DESC, id`).all(userId, jobId);
}

export async function getWork(userId, workId, opts = {}) {
  const works = await listWorks(userId, opts);
  return works.find((w) => w.id === workId) || null;
}

/**
 * 新增或更新一个作品（按 id 幂等）。
 * @returns {Promise<{ok:boolean, work?:object, error?:string}>}
 */
export async function upsertWork(userId, work, opts = {}) {
  if (!work?.id) return { ok: false, error: 'work.id 必填' };
  const d = db(opts);
  return withLock(
    userId,
    async () => {
      const existing = parseWork(d.prepare('SELECT * FROM works WHERE userId=? AND id=?').get(userId, work.id));
      const nowIso = new Date().toISOString();
      const normalized = normalizeWork(work, userId, existing, nowIso);
      const p = workRowParams(normalized);
      d.prepare(
        `INSERT INTO works(${WORK_COLS}) VALUES(${WORK_QS})
         ON CONFLICT(userId,id) DO UPDATE SET ${WORK_SET}`
      ).run(
        p.userId, p.id, p.jobId, p.songIndex, p.title, p.lyrics, p.style, p.durationSec,
        p.shortDurationSec, p.shortStartSec, p.inputDescription, p.moderationStatus, p.coverUrl,
        p.provider, p.status, p.starred, p.createdAt, p.updatedAt, p.lastAccessAt,
        p.deletedAt, p.archivedAt, p.assetsJson
      );
      return { ok: true, work: normalized };
    }
  );
}

/** 批量保存（前端首次同步本地历史作品时用） */
export async function upsertWorks(userId, works, opts = {}) {
  if (!Array.isArray(works)) return { ok: false, error: 'works 必须是数组' };
  const d = db(opts);
  return withLock(
    userId,
    async () => {
      const nowIso = new Date().toISOString();
      let added = 0;
      for (const w of works) {
        if (!w?.id) continue;
        const existing = parseWork(d.prepare('SELECT * FROM works WHERE userId=? AND id=?').get(userId, w.id));
        const normalized = normalizeWork(w, userId, existing, nowIso);
        const p = workRowParams(normalized);
        d.prepare(
          `INSERT INTO works(${WORK_COLS}) VALUES(${WORK_QS})
           ON CONFLICT(userId,id) DO UPDATE SET ${WORK_SET}`
        ).run(
          p.userId, p.id, p.jobId, p.songIndex, p.title, p.lyrics, p.style, p.durationSec,
          p.shortDurationSec, p.shortStartSec, p.inputDescription, p.moderationStatus, p.coverUrl,
          p.provider, p.status, p.starred, p.createdAt, p.updatedAt, p.lastAccessAt,
          p.deletedAt, p.archivedAt, p.assetsJson
        );
        if (!existing) added++;
      }
      const total = d.prepare('SELECT COUNT(*) AS c FROM works WHERE userId=?').get(userId).c;
      return { ok: true, added, total };
    }
  );
}

/** 标星 / 取消标星。标星的作品永不参与自动清理。 */
export async function setStar(userId, workId, starred, opts = {}) {
  const d = db(opts);
  return withLock(
    userId,
    async () => {
      const w = parseWork(d.prepare('SELECT * FROM works WHERE userId=? AND id=?').get(userId, workId));
      if (!w) return { ok: false, error: '作品不存在' };
      w.starred = Boolean(starred);
      w.updatedAt = new Date().toISOString();
      d.prepare('UPDATE works SET starred=?, updatedAt=? WHERE userId=? AND id=?')
        .run(w.starred ? 1 : 0, w.updatedAt, userId, workId);
      return { ok: true, work: w };
    }
  );
}

/** 软删除（可恢复）；force=true 时彻底抹除记录 */
export async function removeWork(userId, workId, opts = {}) {
  const d = db(opts);
  return withLock(
    userId,
    async () => {
      const w = parseWork(d.prepare('SELECT * FROM works WHERE userId=? AND id=?').get(userId, workId));
      if (!w) return { ok: false, error: '作品不存在' };
      if (opts.force) {
        d.prepare('DELETE FROM works WHERE userId=? AND id=?').run(userId, workId);
      } else {
        const nowIso = new Date().toISOString();
        d.prepare('UPDATE works SET status=?, deletedAt=?, updatedAt=? WHERE userId=? AND id=?')
          .run(WORK_STATUS.DELETED, nowIso, nowIso, userId, workId);
      }
      return { ok: true };
    }
  );
}

/** 改名：只更新 title（用户在分享时改歌名）。空标题拒绝。 */
export async function renameWork(userId, workId, title, opts = {}) {
  const clean = String(title == null ? '' : title).replace(/\s+/g, ' ').trim().slice(0, 30);
  if (!clean) return { ok: false, error: '歌名不能为空' };
  const d = db(opts);
  return withLock(
    userId,
    async () => {
      const w = parseWork(d.prepare('SELECT * FROM works WHERE userId=? AND id=?').get(userId, workId));
      if (!w) return { ok: false, error: '作品不存在' };
      w.title = clean;
      w.updatedAt = new Date().toISOString();
      d.prepare('UPDATE works SET title=?, updatedAt=? WHERE userId=? AND id=?')
        .run(w.title, w.updatedAt, userId, workId);
      return { ok: true, work: w };
    }
  );
}

/** 刷新「最近访问时间」—— 清理策略看的就是它 */
export async function touchWork(userId, workId, opts = {}) {
  const d = db(opts);
  return withLock(
    userId,
    async () => {
      const w = parseWork(d.prepare('SELECT * FROM works WHERE userId=? AND id=?').get(userId, workId));
      if (!w) return { ok: false, error: '作品不存在' };
      w.lastAccessAt = new Date().toISOString();
      d.prepare('UPDATE works SET lastAccessAt=? WHERE userId=? AND id=?')
        .run(w.lastAccessAt, userId, workId);
      return { ok: true };
    }
  );
}

/**
 * 清理到期作品：只删音频文件，保留元数据（status 置 archived）。
 * 标星作品豁免；已删除的墓碑超过 TOMBSTONE_DAYS 才真正抹掉。
 */
export async function sweepExpiredWorks(opts = {}) {
  const retentionDays = Number.isFinite(opts.retentionDays)
    ? opts.retentionDays
    : DEFAULT_RETENTION_DAYS;
  const now = Number.isFinite(opts.now) ? opts.now : Date.now();
  const dryRun = Boolean(opts.dryRun);
  const retentionMs = Math.max(0, retentionDays) * 86400 * 1000;
  const tombstoneMs = TOMBSTONE_DAYS * 86400 * 1000;

  const result = {
    ok: true,
    users: 0,
    scanned: 0,
    archived: 0,
    purged: 0,
    freedBytes: 0,
    files: [],
    dryRun,
    retentionDays,
  };

  const d = db(opts);
  const userRows = d.prepare('SELECT DISTINCT userId FROM works').all();

  for (const { userId } of userRows) {
    await withLock(
      userId,
      async () => {
        const rows = d.prepare('SELECT * FROM works WHERE userId=?').all(userId);
        result.users++;
        for (const row of rows) {
          result.scanned++;
          const w = parseWork(row);

          // 墓碑：软删除超过保留期 → 彻底抹掉
          if (w.status === WORK_STATUS.DELETED && w.deletedAt) {
            const age = now - Date.parse(w.deletedAt);
            if (Number.isFinite(age) && age >= tombstoneMs) {
              result.purged++;
              if (!dryRun) d.prepare('DELETE FROM works WHERE userId=? AND id=?').run(userId, w.id);
              continue;
            }
            continue;
          }

          if (w.status === WORK_STATUS.ARCHIVED) {
            continue;
          }

          // 标星豁免：用户明确想留的，永久保留
          if (w.starred) {
            continue;
          }

          const ref = Date.parse(w.lastAccessAt || w.createdAt || 0);
          const age = Number.isFinite(ref) ? now - ref : 0;
          if (age < retentionMs) {
            continue;
          }

          // 到期：删音频、留元数据
          for (const a of w.assets || []) {
            if (!a?.publicPath) continue;
            result.files.push(a.publicPath);
            result.freedBytes += Number(a.bytes) || 0;
            if (!dryRun && opts.removeFile) {
              try {
                await opts.removeFile(a.publicPath);
              } catch {
                /* 单个文件失败不影响整体 */
              }
            }
          }
          w.status = WORK_STATUS.ARCHIVED;
          w.archivedAt = new Date(now).toISOString();
          w.assets = [];
          w.updatedAt = new Date(now).toISOString();
          result.archived++;
          if (!dryRun) {
            d.prepare('UPDATE works SET status=?, archivedAt=?, assetsJson=?, updatedAt=? WHERE userId=? AND id=?')
              .run(WORK_STATUS.ARCHIVED, w.archivedAt, '[]', w.updatedAt, userId, w.id);
          }
        }
      }
    );
  }

  return result;
}

/** 汇总统计（给后台容量看板用） */
export async function getWorkStats(opts = {}) {
  const d = db(opts);
  const out = { ok: true, users: 0, works: 0, ready: 0, archived: 0, deleted: 0, starred: 0, totalBytes: 0 };
  const userRows = d.prepare('SELECT DISTINCT userId FROM works').all();
  out.users = userRows.length;
  const rows = d.prepare('SELECT * FROM works').all();
  for (const row of rows) {
    const w = parseWork(row);
    out.works++;
    if (w.status === WORK_STATUS.DELETED) out.deleted++;
    else if (w.status === WORK_STATUS.ARCHIVED) out.archived++;
    else out.ready++;
    if (w.starred) out.starred++;
    for (const a of w.assets || []) out.totalBytes += Number(a.bytes) || 0;
  }
  return out;
}

/** 当前占用（按 userId 聚合），给容量预警用 */
export async function getUsageByUser(opts = {}) {
  const d = db(opts);
  const rows = d.prepare('SELECT * FROM works').all();
  const map = new Map();
  for (const row of rows) {
    const w = parseWork(row);
    if (w.status !== WORK_STATUS.READY) continue;
    const cur = map.get(w.userId) || { userId: w.userId, works: 0, bytes: 0 };
    cur.works++;
    for (const a of w.assets || []) cur.bytes += Number(a.bytes) || 0;
    map.set(w.userId, cur);
  }
  return [...map.values()].sort((a, b) => b.bytes - a.bytes);
}

// ───────────────────────── 内部 ─────────────────────────

function normalizeWork(input, userId, existing, nowIso) {
  const createdAt = toIsoTime(input.createdAt) || toIsoTime(existing?.createdAt) || nowIso;
  return {
    id: String(input.id),
    userId: String(userId),
    jobId: input.jobId || existing?.jobId || '',
    songIndex: Number(input.songIndex ?? existing?.songIndex ?? 0) || 0,
    title: String(input.title || existing?.title || '未命名作品').slice(0, 120),
    lyrics: String(input.lyrics || existing?.lyrics || '').slice(0, 8000),
    style: input.style || existing?.style || '',
    durationSec: Number(input.durationSec ?? existing?.durationSec ?? 0) || 0,
    shortDurationSec: Number(input.shortDurationSec ?? existing?.shortDurationSec ?? 0) || 0,
    shortStartSec: Number(input.shortStartSec ?? existing?.shortStartSec ?? 0) || 0,
    inputDescription: String(input.inputDescription ?? existing?.inputDescription ?? '').slice(0, 500),
    moderationStatus: ['approved', 'pending', 'rejected'].includes(input.moderationStatus)
      ? input.moderationStatus
      : (existing?.moderationStatus || 'approved'),
    coverUrl: input.coverUrl || existing?.coverUrl || '',
    provider: input.provider || existing?.provider || '',
    // 资产只存元数据 + 路径，音频本体在 public/audio（未来在对象存储桶）
    assets: normalizeAssets(input.assets || existing?.assets),
    starred: input.starred !== undefined ? Boolean(input.starred) : Boolean(existing?.starred),
    status: input.status || existing?.status || WORK_STATUS.READY,
    createdAt,
    updatedAt: nowIso,
    lastAccessAt: toIsoTime(input.lastAccessAt) || toIsoTime(existing?.lastAccessAt) || createdAt,
    ...(existing?.deletedAt ? { deletedAt: existing.deletedAt } : {}),
    ...(existing?.archivedAt ? { archivedAt: existing.archivedAt } : {}),
  };
}

function normalizeAssets(assets) {
  if (!Array.isArray(assets)) return [];
  return assets
    .filter((a) => a && a.publicPath)
    .slice(0, 8)
    .map((a) => ({
      kind: a.kind === 'short' ? 'short' : 'full',
      format: String(a.format || 'mp3').slice(0, 8),
      bytes: Number(a.bytes) || 0,
      publicPath: String(a.publicPath).slice(0, 300),
    }));
}

export const __test = { dirAbs, fileFor, safeId, WORK_STATUS, TOMBSTONE_DAYS };

/** 后台报表：全部作品的轻量清单（不含歌词与资产明细） */
export function listWorksLite(opts = {}) {
  return db(opts)
    .prepare('SELECT userId, id, jobId, style, durationSec, status, starred, createdAt FROM works')
    .all()
    .map((r) => ({
      userId: r.userId,
      id: r.id,
      jobId: r.jobId,
      style: r.style || '',
      durationSec: Number(r.durationSec) || 0,
      status: r.status,
      starred: Boolean(r.starred),
      createdAt: r.createdAt,
    }));
}
