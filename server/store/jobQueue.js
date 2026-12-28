// S3 · 任务队列（SQLite）—— 让「谁来执行任务」可以脱离「谁接收请求」。
//
// 背景：任务状态原先只在**单个进程的内存 Map** 里，由此带来三个硬约束：
//   1. 只能单实例运行（cluster / 多副本会让任务表各存各的，一半用户查不到自己的单）；
//   2. API 进程顺手跑流水线 —— 一次发版重启就把正在生成的任务一起带走；
//   3. 上游轮询绑在客户端请求上 —— 用户关掉页面，任务就再也不会推进（歌其实已经生成好了）。
//
// 解法：队列 + 租约。API 只负责「入队」，worker 负责「领任务跑」。
// ⚠️ 核心正确性来自**原子 UPDATE**：多个 worker 同时来领任务时，
//    只有 `changes === 1` 的那个真的拿到了，其余自动去抢下一条 —— 不需要外部锁。
//
// 租约（lease）的意义：worker 执行期间持续心跳续租；进程崩了租约到期，
// 别的 worker 回收（reap）后重新入队 —— 任务不会因为执行者猝死而永久挂起。
//
// 两种任务：
//   kind='execute' —— 跑整条流水线（声音理解→写词→出歌），一次性；
//   kind='poll'    —— 问上游「歌好了没」，循环调度到出歌完成或放弃。

import { getDb } from './db.js';

const NAME = 'jobqueue';
const BASE_DIR = process.env.QUEUE_STORE_DIR || process.env.SQLITE_DIR || 'data/sqlite';

/** 执行租约时长（毫秒）。worker 崩了，多久之后别人可以接管它的任务。 */
const LEASE_MS = Number(process.env.JOB_LEASE_MS || 30_000);
/** 单次轮询租约：轮询很短，租约也要短，避免客户端长时间拿不到最新状态 */
const POLL_LEASE_MS = Number(process.env.JOB_POLL_LEASE_MS || 10_000);
/** 提交上游前的重跑上限：超过就判失败（此时还没花代理商的钱，只是文本模型） */
const MAX_EXECUTE_ATTEMPTS = Number(process.env.JOB_MAX_EXECUTE_ATTEMPTS || 2);
/** 轮询上限：每次间隔 JOB_POLL_INTERVAL_MS，默认 600 次 ≈ 30 分钟 */
const MAX_POLL_ATTEMPTS = Number(process.env.JOB_MAX_POLLS || 600);

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS job_queue (
      jobId      TEXT    NOT NULL,
      kind       TEXT    NOT NULL,          -- 'execute' | 'poll'
      phase      TEXT    NOT NULL,          -- 'queued' | 'running' | 'done'
      owner      TEXT,                      -- 持租者（worker id）
      leaseUntil INTEGER NOT NULL DEFAULT 0,
      nextAt     INTEGER NOT NULL DEFAULT 0,-- 最早可执行时间
      attempt    INTEGER NOT NULL DEFAULT 0,-- 已领取次数
      createdAt  INTEGER NOT NULL,
      updatedAt  INTEGER NOT NULL,
      lastError  TEXT,
      PRIMARY KEY (jobId, kind)
    );
    CREATE INDEX IF NOT EXISTS idx_queue_due ON job_queue(kind, phase, nextAt);
  `);
}

function dbOf(opts = {}) {
  const dir = opts.dir || BASE_DIR;
  const db = getDb(NAME, { dir, migrate });
  // 跨进程并发写时，短暂等待而不是直接抛 SQLITE_BUSY
  try { db.exec('PRAGMA busy_timeout=5000'); } catch { /* 老版本无此 pragma 也不影响正确性 */ }
  return db;
}

// ---------------------------------------------------------------
// 写操作
// ---------------------------------------------------------------

/** 入队一条「执行任务」。重复调用等价于重新调度（幂等）。 */
export function enqueueExecute(jobId, { delayMs = 0 } = {}, opts = {}) {
  if (!jobId) return { ok: false, error: 'jobId 缺失' };
  const db = dbOf(opts);
  const now = Date.now();
  db.prepare(
    `INSERT INTO job_queue (jobId, kind, phase, owner, leaseUntil, nextAt, attempt, createdAt, updatedAt, lastError)
     VALUES (?, 'execute', 'queued', NULL, 0, ?, 0, ?, ?, NULL)
     ON CONFLICT(jobId, kind) DO UPDATE SET
       phase='queued', owner=NULL, leaseUntil=0, nextAt=excluded.nextAt, updatedAt=excluded.updatedAt`
  ).run(jobId, now + Math.max(0, delayMs), now, now);
  return { ok: true };
}

/**
 * 原子领取一条到期的任务。
 *
 * 为什么不能先 SELECT 再 UPDATE：两个进程会选中同一条，然后都以为自己拿到了。
 * 这里用「条件 UPDATE + changes 判定」—— SQLite 只让一个写者成功，
 * 没抢到的（changes=0）自动重试下一条，天然互斥、无需外部分布式锁。
 *
 * @returns {null | {jobId:string, attempt:number, leaseUntil:number}}
 */
export function claimDue({ kind = 'execute', owner, leaseMs = LEASE_MS, maxTries = 5 } = {}, opts = {}) {
  const db = dbOf(opts);
  const now = Date.now();
  const until = now + Math.max(1000, leaseMs);

  for (let i = 0; i < maxTries; i++) {
    const row = db
      .prepare(`SELECT jobId, attempt FROM job_queue WHERE kind=? AND phase='queued' AND nextAt<=? ORDER BY nextAt ASC, rowid ASC LIMIT 1`)
      .get(kind, now);
    if (!row) return null;
    const stmt = db.prepare(
      `UPDATE job_queue SET phase='running', owner=?, leaseUntil=?, attempt=attempt+1, updatedAt=?
       WHERE jobId=? AND kind=? AND phase='queued' AND nextAt<=?`
    );
    const res = stmt.run(owner, until, now, row.jobId, kind, now);
    if (res.changes === 1) return { jobId: row.jobId, attempt: row.attempt + 1, leaseUntil: until };
    // 被别的 worker 抢走了 —— 换下一条
  }
  return null;
}

/**
 * 心跳续租。返回 owned=false 说明租约已被别人接管（本进程跑太慢/被判定已死），
 * 调用方应当**停止写回状态**，避免把别人的成果覆盖回去。
 */
export function heartbeat(jobId, kind, owner, { leaseMs = LEASE_MS } = {}, opts = {}) {
  const db = dbOf(opts);
  const now = Date.now();
  const res = db
    .prepare(`UPDATE job_queue SET leaseUntil=?, updatedAt=? WHERE jobId=? AND kind=? AND owner=? AND phase='running'`)
    .run(now + Math.max(1000, leaseMs), now, jobId, kind, owner);
  return { owned: res.changes === 1 };
}

/** 任务完成：租约释放，不再被领取。 */
export function complete(jobId, kind, opts = {}) {
  const db = dbOf(opts);
  const now = Date.now();
  const res = db
    .prepare(`UPDATE job_queue SET phase='done', owner=NULL, leaseUntil=0, updatedAt=? WHERE jobId=? AND kind=?`)
    .run(now, jobId, kind);
  return { ok: res.changes >= 1, changed: res.changes };
}

/**
 * 放回队列（失败了稍后重试）。
 * 超过 attempt 上限就不再重试 —— 否则一次坏任务会无限循环烧上游的钱。
 */
export function release(jobId, kind, { delayMs = 0, error = '', maxAttempts = Infinity } = {}, opts = {}) {
  const db = dbOf(opts);
  const now = Date.now();
  const row = db.prepare(`SELECT attempt FROM job_queue WHERE jobId=? AND kind=?`).get(jobId, kind);
  const attempt = row?.attempt || 0;
  if (attempt >= maxAttempts) {
    // ⚠️ 这里必须把「为什么不再重试」写进 lastError：否则运维看到一条 done 的行，
    //    分不清是任务正常完成，还是重试到上限被放弃 —— 后者需要人工介入。
    const detail = String(error || '').slice(0, 200);
    const reason = detail ? `${detail}（已达 attempt=${attempt} 上限，停止重试）` : `attempt=${attempt} 超过上限，放弃重试`;
    db.prepare(
      `UPDATE job_queue SET phase='done', owner=NULL, leaseUntil=0, updatedAt=?, lastError=? WHERE jobId=? AND kind=?`
    ).run(now, reason, jobId, kind);
    return { ok: true, requeued: false, attempt };
  }
  db.prepare(
    `UPDATE job_queue SET phase='queued', owner=NULL, leaseUntil=0, nextAt=?, updatedAt=?, lastError=? WHERE jobId=? AND kind=?`
  ).run(now + Math.max(0, delayMs), now, String(error || '').slice(0, 300) || null, jobId, kind);
  return { ok: true, requeued: true, attempt };
}

// ---------------------------------------------------------------
// 上游轮询任务（kind='poll'）
// ---------------------------------------------------------------

/**
 * 排一次轮询。job 提交上游后就交给它推进 —— 用户关掉页面也不影响出歌。
 * force=true 时即便已有轮询行也重置为「尽快执行」（客户端刚问过一次，希望马上更新）。
 */
export function schedulePoll(jobId, { delayMs = 0, force = false } = {}, opts = {}) {
  if (!jobId) return { ok: false, error: 'jobId 缺失' };
  const db = dbOf(opts);
  const now = Date.now();
  const nextAt = now + Math.max(0, delayMs);
  if (force) {
    db.prepare(
      `INSERT INTO job_queue (jobId, kind, phase, owner, leaseUntil, nextAt, attempt, createdAt, updatedAt, lastError)
       VALUES (?, 'poll', 'queued', NULL, 0, ?, 0, ?, ?, NULL)
       ON CONFLICT(jobId, kind) DO UPDATE SET nextAt=excluded.nextAt, updatedAt=excluded.updatedAt, lastError=NULL,
         -- 已收摊（done）的轮询被强制重排：重新开张、次数清零（如「已成功但 B 面没补齐」的任务需要接着问上游）
         attempt=CASE WHEN phase='done' THEN 0 ELSE attempt END,
         owner=CASE WHEN phase='done' THEN NULL ELSE owner END,
         leaseUntil=CASE WHEN phase='done' THEN 0 ELSE leaseUntil END,
         phase=CASE WHEN phase='done' THEN 'queued' ELSE phase END`
    ).run(jobId, nextAt, now, now);
  } else {
    db.prepare(
      `INSERT INTO job_queue (jobId, kind, phase, owner, leaseUntil, nextAt, attempt, createdAt, updatedAt, lastError)
       VALUES (?, 'poll', 'queued', NULL, 0, ?, 0, ?, ?, NULL)
       ON CONFLICT(jobId, kind) DO UPDATE SET
         nextAt=MIN(nextAt, excluded.nextAt), updatedAt=excluded.updatedAt`
    ).run(jobId, nextAt, now, now);
  }
  return { ok: true };
}

/**
 * 抢占一次轮询租约（单条 Atomic UPDATE）。
 * 允许接管**租约已过期**的运行中任务 —— 上一个持有者大概率已经死了。
 */
export function claimPoll(jobId, owner, { leaseMs = POLL_LEASE_MS } = {}, opts = {}) {
  const db = dbOf(opts);
  const now = Date.now();
  const res = db
    .prepare(
      `UPDATE job_queue SET phase='running', owner=?, leaseUntil=?, attempt=attempt+1, updatedAt=?
       WHERE jobId=? AND kind='poll' AND phase IN ('queued','running') AND nextAt<=?
         AND (owner IS NULL OR owner=? OR leaseUntil<?)`
    )
    .run(owner, now + Math.max(1000, leaseMs), now, jobId, now, owner, now);
  return { ok: res.changes === 1 };
}

/**
 * 轮询收尾：任务已落终态 / 超过轮询上限 → 收摊；否则续排下一次。
 * @param {boolean} terminal true=任务已终态（成功或失败）
 */
export function endPoll(jobId, { terminal = false, delayMs = 3000, error = '' } = {}, opts = {}) {
  const db = dbOf(opts);
  const now = Date.now();
  const row = db.prepare(`SELECT attempt FROM job_queue WHERE jobId=? AND kind='poll'`).get(jobId);
  const attempt = row?.attempt || 0;
  if (terminal || attempt >= MAX_POLL_ATTEMPTS) {
    const reason = terminal ? '任务已终态' : `轮询 ${attempt} 次仍未出歌，放弃（避免无限烧查询）`;
    db.prepare(
      `UPDATE job_queue SET phase='done', owner=NULL, leaseUntil=0, updatedAt=?, lastError=? WHERE jobId=? AND kind='poll'`
    ).run(now, String(error || '').slice(0, 200) || reason, jobId);
    return { ok: true, requeued: false, attempt };
  }
  db.prepare(
    `UPDATE job_queue SET phase='queued', owner=NULL, leaseUntil=0, nextAt=?, updatedAt=? WHERE jobId=? AND kind='poll'`
  ).run(now + Math.max(0, delayMs), now, jobId);
  return { ok: true, requeued: true, attempt };
}

// ---------------------------------------------------------------
// 运维与观测
// ---------------------------------------------------------------

/** 列出到期可调度的任务（轮询循环用；limit 防止一次拉爆） */
export function listDue({ kind = 'poll', limit = 20, now = Date.now() } = {}, opts = {}) {
  const db = dbOf(opts);
  return db
    .prepare(`SELECT jobId, phase, owner, leaseUntil, attempt FROM job_queue WHERE kind=? AND phase='queued' AND nextAt<=? ORDER BY nextAt ASC, rowid ASC LIMIT ?`)
    .all(kind, now, Math.max(1, limit))
    .map((r) => r.jobId);
}

/** 回收超时未续租的任务（持有人已崩）：running → queued，立即可被别人领取。 */
export function reapExpired({ kind = null, now = Date.now() } = {}, opts = {}) {
  const db = dbOf(opts);
  const res = kind
    ? db.prepare(`UPDATE job_queue SET phase='queued', owner=NULL, leaseUntil=0, nextAt=?, updatedAt=? WHERE kind=? AND phase='running' AND leaseUntil<?`)
        .run(now, now, kind, now)
    : db.prepare(`UPDATE job_queue SET phase='queued', owner=NULL, leaseUntil=0, nextAt=?, updatedAt=? WHERE phase='running' AND leaseUntil<?`)
        .run(now, now, now);
  return { requeued: res.changes };
}

export function getRow(jobId, kind, opts = {}) {
  const db = dbOf(opts);
  return db.prepare(`SELECT * FROM job_queue WHERE jobId=? AND kind=?`).get(jobId, kind) || null;
}

export function forgetJob(jobId, opts = {}) {
  const db = dbOf(opts);
  const res = db.prepare(`DELETE FROM job_queue WHERE jobId=?`).run(jobId);
  return { ok: true, removed: res.changes };
}

/** health 用：队列健康快照 */
export function stats(opts = {}) {
  const db = dbOf(opts);
  const rows = db.prepare(`SELECT kind, phase, COUNT(*) n FROM job_queue GROUP BY kind, phase`).all();
  const out = { total: 0, queued: 0, running: 0, done: 0, byKind: {} };
  for (const r of rows) {
    out.total += r.n;
    if (r.phase === 'queued') out.queued += r.n;
    if (r.phase === 'running') out.running += r.n;
    if (r.phase === 'done') out.done += r.n;
    out.byKind[r.kind] = { ...(out.byKind[r.kind] || {}), [r.phase]: r.n };
  }
  return {
    ...out,
    driver: 'sqlite',
    leaseMs: LEASE_MS,
    maxExecuteAttempts: MAX_EXECUTE_ATTEMPTS,
    maxPollAttempts: MAX_POLL_ATTEMPTS,
  };
}

/** 测试用：清空队列 */
export function resetForTest(opts = {}) {
  const db = dbOf(opts);
  db.exec('DELETE FROM job_queue');
  return { ok: true };
}
