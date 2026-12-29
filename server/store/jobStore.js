// R2 · 任务持久化 —— 把内存任务表落盘，进程重启不再丢单。
//
// 为什么要做：任务表原先只在内存（`new Map()`）。进程一重启（发版、OOM、机器漂移），
// 所有进行中的任务凭空消失 —— 用户看到的是「一直在生成」，而后端已经查无此单；
// 更糟的是用户可能已经付了额度。这在按次计费的上游（¥0.36/次）上是实打实的钱。
//
// 设计取舍（为什么用 JSON 文件而不是 SQLite/Redis）：
//   1. 零依赖 —— 不引入 better-sqlite3 / redis 客户端，部署面不变；
//   2. 任务量小 —— 单机原型阶段每天几百单，每单一个几百字节的 JSON 完全够用；
//   3. 原子写 —— 先写 `.tmp` 再 `rename`（同分区 rename 是原子的），杜绝半截 JSON；
//   4. 可观测 —— 出问题时 `cat data/jobs/<jobId>.json` 就能看到全部现场。
// 后续量级上来（或要多实例）再换 Redis/DB，接口不变即可平移。
//
// 落盘策略：
//   - 关键状态（创建 / 落终态 / 拦截）→ 立即写；
//   - 进行中的任务 → 定时（默认 1s）增量写，避免高频写盘；
//   - 进程收到退出信号 → **同步** flush 一次，防止 SIGTERM 时丢最后一段进度。

import { mkdir, writeFile, rename, readdir, readFile, unlink } from 'node:fs/promises';
import { mkdirSync, writeFileSync, renameSync, readFileSync } from 'node:fs';
import path from 'node:path';

const DIR = process.env.JOB_STORE_DIR || 'data/jobs';
const RETENTION_DAYS = Number(process.env.JOB_RETENTION_DAYS || 7);
/** 成功任务的保留期：跟作品音频一致（WORK_RETENTION_DAYS 默认 60 天） */
const SUCCESS_RETENTION_DAYS = Number(
  process.env.JOB_SUCCESS_RETENTION_DAYS || process.env.WORK_RETENTION_DAYS || 60,
);
const MAX_JOBS = Number(process.env.JOB_STORE_MAX || 800);
/** 进行中任务的自动落盘间隔（毫秒） */
const AUTOSAVE_MS = Number(process.env.JOB_AUTOSAVE_MS || 1000);

/** 这些状态还需要继续推进，属于「活跃任务」，要定时落盘 + 重启后保留 */
export const ACTIVE_STATUSES = ['processing', 'pending'];

let dirAbs = path.resolve(process.cwd(), DIR);
let ready = false;

async function ensureDir() {
  if (ready) return dirAbs;
  dirAbs = path.resolve(process.cwd(), DIR);
  await mkdir(dirAbs, { recursive: true });
  ready = true;
  return dirAbs;
}

const fileNameFor = (jobId) => `${String(jobId).replace(/[^A-Za-z0-9_-]/g, '_')}.json`;
const fileFor = (jobId) => path.join(dirAbs, fileNameFor(jobId));
const payloadFileFor = (jobId) => path.join(dirAbs, fileNameFor(jobId).replace(/\.json$/, '.payload.json'));

/**
 * 落盘前裁剪：**不落**瞬时的大对象（原始音频 base64 / 转码中间态）。
 * 只保留「重放这条任务所需」的状态 —— 前端轮询、下载、审计都要靠它。
 */
function snapshot(job) {
  const { audioBase64, rawAudio, _persistedAt, ...rest } = job || {};
  return { ...rest, _persistedAt: Date.now(), _schema: 1 };
}

/** 原子写：`.tmp` → `rename`（同分区原子，避免读到半截文件） */
export async function saveJob(job) {
  if (!job?.jobId) return { ok: false, error: 'jobId 缺失' };
  try {
    await ensureDir();
    const body = JSON.stringify(snapshot(job));
    const tmp = fileFor(job.jobId) + '.tmp';
    await writeFile(tmp, body, 'utf8');
    await rename(tmp, fileFor(job.jobId));
    return { ok: true, bytes: Buffer.byteLength(body) };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

/** 退出钩子用：同步 flush，保证 SIGTERM/SIGINT 时最后一段进度不丢 */
export function saveJobSync(job) {
  try {
    mkdirSync(dirAbs, { recursive: true });
    const body = JSON.stringify(snapshot(job));
    const tmp = fileFor(job.jobId) + '.tmp';
    writeFileSync(tmp, body, 'utf8');
    renameSync(tmp, fileFor(job.jobId));
    return true;
  } catch {
    return false;
  }
}

/** 读取全部落盘任务（损坏的单条只跳过，不让整个恢复失败） */
export async function loadJobs() {
  await ensureDir();
  let names = [];
  try {
    names = (await readdir(dirAbs)).filter((n) => n.endsWith('.json'));
  } catch {
    return { jobs: [], corrupt: 0, total: 0 };
  }
  const out = [];
  let corrupt = 0;
  for (const n of names) {
    try {
      const raw = await readFile(path.join(dirAbs, n), 'utf8');
      const job = JSON.parse(raw);
      if (job?.jobId) out.push(job);
      else corrupt++;
    } catch {
      corrupt++;
    }
  }
  return { jobs: out, corrupt, total: names.length };
}

/**
 * 读单条落盘任务。
 * S3 · 意义：多进程形态下（API 与 worker 分开部署），另一个进程推进的结果只能从这里读回来 ——
 * 内存 Map 是进程私有的，跨进程看不见。
 */
export async function loadJob(jobId) {
  await ensureDir();
  try {
    const job = JSON.parse(await readFile(fileFor(jobId), 'utf8'));
    return job?.jobId === jobId ? job : null;
  } catch {
    return null;
  }
}

/** 同步版（给 peekJob 这类必须保持同步签名的读取用） */
export function loadJobSync(jobId) {
  ensureDirSync();
  try {
    const job = JSON.parse(readFileSync(fileFor(jobId), 'utf8'));
    return job?.jobId === jobId ? job : null;
  } catch {
    return null;
  }
}

function ensureDirSync() {
  try { mkdirSync(dirAbs, { recursive: true }); } catch { /* 目录已存在同理 */ }
  return dirAbs;
}

export async function removeJob(jobId) {
  // 入参文件可能随清理一起失效 —— 一并删，避免留下几 MB 的孤儿音频 base64
  await removeJobPayload(jobId);
  try {
    await unlink(fileFor(jobId));
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------
// S3 · 执行入参（payload）
//
// 为什么单独存一个文件而不是塞进 job 快照：
//   1. 入参里的 audioBase64 是**几 MB 的大块**（十几秒录音），塞进快照会让每次
//      落盘都重写一遍大文件，连查个状态都要跟着抖；
//   2. 快照是给「前端轮询 / 下载 / 审计」读的，入参是给「执行者」读的 —— 生命周期不同：
//      出歌提交成功之后，这份入参就再也没用了，立刻删掉。
//   有了它，任务即使被排到**另一个进程**去跑，也能拿到原始音频 —— 这是 worker 拆分的前提。
// ---------------------------------------------------------------

export async function saveJobPayload(jobId, payload) {
  if (!jobId) return { ok: false, error: 'jobId 缺失' };
  try {
    await ensureDir();
    const body = JSON.stringify(payload || {});
    const tmp = payloadFileFor(jobId) + '.tmp';
    await writeFile(tmp, body, 'utf8');
    await rename(tmp, payloadFileFor(jobId)); // 原子替换，杜绝半截文件
    return { ok: true, bytes: Buffer.byteLength(body) };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

/** 同步版（入队前必须写完，否则 worker 抢跑时会判「缺料」） */
export function saveJobPayloadSync(jobId, payload) {
  if (!jobId) return { ok: false, error: 'jobId 缺失' };
  try {
    ensureDirSync();
    const body = JSON.stringify(payload || {});
    const tmp = payloadFileFor(jobId) + '.tmp';
    writeFileSync(tmp, body, 'utf8');
    renameSync(tmp, payloadFileFor(jobId));
    return { ok: true, bytes: Buffer.byteLength(body) };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

export async function loadJobPayload(jobId) {
  await ensureDir();
  try {
    return { ok: true, payload: JSON.parse(await readFile(payloadFileFor(jobId), 'utf8')) };
  } catch {
    return { ok: false, payload: null };
  }
}

/** 执行完成后立即删除：几 MB 的音频 base64 不该长期躺在盘上 */
export async function removeJobPayload(jobId) {
  try {
    await unlink(payloadFileFor(jobId));
    return true;
  } catch {
    return false;
  }
}

/**
 * 清理陈旧落盘文件：超期或超过条数上限时删除**已落终态**的任务。
 * 活跃任务永不清理 —— 删了就等于丢单。
 *
 * 成功任务是作品详情页 / 好友分享页的数据来源（歌词、A/B 两面、高潮片段），
 * 音频文件按作品保留 60 天（标星永久）。所以：
 * - keepJobIds：还有「未清理作品」引用的任务，一律不删（含标星作品）；
 * - 传不进 keepJobIds（作品库读不出来）时，成功任务一律不删 —— 宁可多占几 KB，也不能让歌打不开；
 * - 其余成功任务按 SUCCESS_RETENTION_DAYS（默认 60 天，与作品一致）清理；
 * - 失败 / 拦截等终态仍按 RETENTION_DAYS（默认 7 天）清理。
 */
export async function pruneJobs(jobs, { now = Date.now(), keepJobIds } = {}) {
  await ensureDir();
  const day = 24 * 3600 * 1000;
  const keep = keepJobIds instanceof Set ? keepJobIds : null;
  const terminal = [];
  for (const job of jobs.values()) {
    if (ACTIVE_STATUSES.includes(job.status)) continue;
    if (job.status === 'success' && (!keep || keep.has(job.jobId))) continue;
    terminal.push(job);
  }
  const dead = [];
  for (const job of terminal) {
    const ts = Number(job.updatedAt || job.createdAt || 0);
    const limit = (job.status === 'success' ? SUCCESS_RETENTION_DAYS : RETENTION_DAYS) * day;
    if (ts && now - ts > limit) dead.push(job);
  }
  // 条数上限：优先删最老的终态任务
  const survivors = terminal.filter((j) => !dead.includes(j));
  if (survivors.length > MAX_JOBS) {
    survivors.sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
    dead.push(...survivors.slice(MAX_JOBS));
  }
  let removed = 0;
  for (const job of dead) {
    // 文件可能本就不存在（任务只在内存里）—— 那也算「清掉了」，不应漏计
    await removeJob(job.jobId);
    jobs.delete(job.jobId);
    removed++;
  }
  return { removed, retentionDays: RETENTION_DAYS, successRetentionDays: SUCCESS_RETENTION_DAYS, maxJobs: MAX_JOBS };
}

/**
 * 给任务表挂上「自动落盘」：活跃任务定时写、终态立即写、退出时同步 flush。
 *
 * 幂等**按任务表**判定（WeakSet/WeakMap）而非全局单例 —— 这样测试可以给
 * 自己的临时任务表独立挂一份，不会误取到生产任务表的句柄。
 *
 * @param {Map<string, object>} jobs 内存任务表
 */
const attachedMaps = new WeakSet();
const handles = new WeakMap();

export function attachPersistence(jobs) {
  if (attachedMaps.has(jobs)) return handles.get(jobs);
  attachedMaps.add(jobs);

  const timer = setInterval(() => {
    for (const job of jobs.values()) {
      if (ACTIVE_STATUSES.includes(job.status)) saveJob(job).catch(() => {});
    }
  }, AUTOSAVE_MS);
  // 定时器不该拖住进程退出
  if (typeof timer.unref === 'function') timer.unref();

  const flush = () => {
    for (const job of jobs.values()) {
      if (ACTIVE_STATUSES.includes(job.status)) saveJobSync(job);
    }
  };
  process.on('SIGINT', flush);
  process.on('SIGTERM', flush);
  process.on('beforeExit', flush);

  const handle = { timer, flush };
  handles.set(jobs, handle);
  return handle;
}

/** 测试/运维用：把统计信息暴露给 /api/health */
export function getStoreInfo(jobs) {
  let active = 0;
  let terminal = 0;
  for (const job of jobs.values()) {
    if (ACTIVE_STATUSES.includes(job.status)) active++;
    else terminal++;
  }
  return {
    dir: DIR,
    inMemory: jobs.size,
    active,
    terminal,
    retentionDays: RETENTION_DAYS,
    maxJobs: MAX_JOBS,
    autosaveMs: AUTOSAVE_MS,
    atomicWrite: true,
  };
}
