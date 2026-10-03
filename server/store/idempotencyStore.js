// 幂等键存储：让「重试」和「连点」不产生第二次扣费。
//
// ⚠️ 为什么必须做：/api/generate 每次都生成新的 jobId，而额度账本的幂等键就是 jobId，
//    所以它防不住重复提交 —— 用户手抖两下、网络超时自动重试，就是两次 ¥0.36。
//    真正的幂等必须由**客户端带上来**的 Idempotency-Key 兜住。
//
// 语义（刻意做窄，只做最必要的三件事）：
//   claim   —— 占位。首次调用拿到 fresh=true；命中已完成的 → 重放，绝不二次扣费；
//              命中进行中的 → 告知前端去轮询原 job，而不是再开一单。
//   finish  —— 只在 2xx 时调用，把响应体存下来供重放。
//   abandon —— 失败时**删除**记录，允许客户端重试（失败路径会退款，不会重复计费）。
//
// 落盘：data/idempotency/<hash>.json，hash = sha1(userId|scope|key)，原子写。
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** 默认保留 24 小时：足够覆盖一次重试，又不至于无限膨胀 */
export const DEFAULT_TTL_SEC = 24 * 3600;
export const STATE = { IN_FLIGHT: 'in_flight', DONE: 'done' };

function dirAbs(dir) {
  return path.resolve(process.cwd(), dir || process.env.IDEMPOTENCY_DIR || 'data/idempotency');
}

function hashOf(userId, scope, key) {
  return createHash('sha1').update(`${String(userId)}|${String(scope)}|${String(key)}`).digest('hex');
}

function fileFor(userId, scope, key, dir) {
  return path.join(dirAbs(dir), `${hashOf(userId, scope, key)}.json`);
}

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

async function writeJson(file, data) {
  const abs = path.resolve(file);
  await mkdir(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.tmp`;
  await writeFile(tmp, JSON.stringify(data), 'utf8');
  await rename(tmp, abs);
}

/** 串行化：同一个 key 的并发 claim 必须排队，否则两个请求都会拿到 fresh=true */
let chain = Promise.resolve();
function withLock(fn) {
  const run = chain.then(fn, fn);
  chain = run.then(
    () => null,
    () => null,
  );
  return run;
}

function ttlSec() {
  const hours = Number(process.env.IDEMPOTENCY_TTL_HOURS);
  return Number.isFinite(hours) && hours > 0 ? Math.floor(hours * 3600) : DEFAULT_TTL_SEC;
}

/**
 * 占位。
 * @param {object} o
 * @param {string} o.key     客户端生成的 Idempotency-Key
 * @param {string} o.userId  ⚠️ 必须带 userId：同一把钥匙不能跨用户复用
 * @param {string} [o.scope] 作用域（默认 generate）
 * @returns {Promise<{ok:boolean, fresh?:boolean, replay?:boolean, inFlight?:boolean, record?:object, error?:string}>}
 */
export async function claim({ key, userId, scope = 'generate' } = {}, opts = {}) {
  const k = String(key || '').trim();
  const u = String(userId || '').trim();
  if (!k) return { ok: false, error: 'missing_key' };
  if (!u) return { ok: false, error: 'missing_user' };
  if (k.length > 200) return { ok: false, error: 'key_too_long' };

  const file = fileFor(u, scope, k, opts.dir);
  const now = Date.now();

  return withLock(async () => {
    const existing = await readJson(file);
    if (existing && now - Number(existing.createdAt || 0) < ttlSec() * 1000) {
      if (existing.state === STATE.DONE) {
        return { ok: true, fresh: false, replay: true, record: existing };
      }
      return { ok: true, fresh: false, inFlight: true, record: existing };
    }
    // 过期记录直接覆盖（等价于新的一次创作）
    const rec = {
      hash: hashOf(u, scope, k),
      scope,
      userId: u,
      state: STATE.IN_FLIGHT,
      createdAt: now,
      updatedAt: now,
      jobId: String(opts.jobId || ''),
      status: null,
      body: null,
    };
    await writeJson(file, rec);
    return { ok: true, fresh: true, record: rec };
  });
}

/**
 * 记录成功响应（供后续重放）。⚠️ 只在 2xx 时调用。
 * @param {object} body 会被原样返回给客户端的响应体
 */
export async function finish({ key, userId, scope = 'generate' } = {}, { status = 200, body = null } = {}, opts = {}) {
  const file = fileFor(String(userId), scope, String(key), opts.dir);
  return withLock(async () => {
    const rec = await readJson(file);
    if (!rec) return { ok: false, error: 'no_record' };
    rec.state = STATE.DONE;
    rec.status = status;
    rec.body = body;
    rec.updatedAt = Date.now();
    await writeJson(file, rec);
    return { ok: true, record: rec };
  });
}

/**
 * 放弃这次占位（失败 / 被拒）。删除记录 → 客户端重试会真正重新执行。
 * ⚠️ 失败路径会退款，所以这里不会造成重复计费；反过来若保留记录，
 *    用户一旦遇到偶发 500 就永远无法重试，体验更差。
 */
export async function abandon({ key, userId, scope = 'generate' } = {}, opts = {}) {
  const file = fileFor(String(userId), scope, String(key), opts.dir);
  return withLock(async () => {
    try {
      await rm(file, { force: true });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });
}

export async function peek({ key, userId, scope = 'generate' } = {}, opts = {}) {
  return readJson(fileFor(String(userId), scope, String(key), opts.dir));
}

/** 清理过期占位（正常情况会走 finish/abandon，这里是兜底防膨胀） */
export async function sweep({ now = Date.now(), maxAgeSec = ttlSec() } = {}, opts = {}) {
  const dir = dirAbs(opts.dir);
  await mkdir(dir, { recursive: true });
  const { readdir } = await import('node:fs/promises');
  let files = [];
  try {
    files = await readdir(dir);
  } catch {
    return { ok: true, removed: 0 };
  }
  let removed = 0;
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    const rec = await readJson(path.join(dir, f));
    if (!rec || now - Number(rec.createdAt || 0) > maxAgeSec * 1000) {
      await rm(path.join(dir, f), { force: true });
      removed++;
    }
  }
  return { ok: true, removed };
}

export async function stats(opts = {}) {
  const dir = dirAbs(opts.dir);
  const { readdir } = await import('node:fs/promises');
  let files = [];
  try {
    files = await readdir(dir);
  } catch {
    return { total: 0, done: 0, inFlight: 0 };
  }
  let done = 0;
  let inFlight = 0;
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    const rec = await readJson(path.join(dir, f));
    if (!rec) continue;
    if (rec.state === STATE.DONE) done++;
    else inFlight++;
  }
  return { total: done + inFlight, done, inFlight };
}

export const __test = { dirAbs, hashOf, fileFor, ttlSec };
