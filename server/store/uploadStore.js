// 两阶段上传：音频先单独上传拿 audioId，再拿 audioId 去生成。
//
// 为什么改掉 `POST /api/generate { audio: base64 }`：
//   · base64 比原始字节**大 33%** —— 用户侧是手机流量，服务端是 JSON 解析开销
//   · 上传阶段就能校验时长/大小，**更早把不合格的输入拦在花钱之前**
//   · 生成接口的请求体从几 MB 降到几十字节，配合幂等键更安全
//
// ⚠️ 刻意用 raw binary 而不是 multipart：整个项目零第三方依赖（COS 签名、微信支付验签都是
//    自己写），没必要为一个文件字段引入 multipart 解析器。小程序端 wx.request 可直接发 ArrayBuffer。
//
// 落盘：data/uploads/<audioId>.bin + 同名 .json 元数据，原子写。
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** 5–15s 录音即便是 WAV 也远小于此；留足余量但不接受无上限 */
export const DEFAULT_MAX_BYTES = 20 * 1024 * 1024;
/** 上传后 6 小时未使用即清理（一次创作几分钟内就会消费掉） */
export const DEFAULT_TTL_SEC = 6 * 3600;

function dirAbs(dir) {
  return path.resolve(process.cwd(), dir || process.env.UPLOAD_DIR || 'data/uploads');
}

function safeId(id) {
  return String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
}

function maxBytes() {
  const n = Number(process.env.UPLOAD_MAX_BYTES);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_MAX_BYTES;
}

function ttlSec() {
  const h = Number(process.env.UPLOAD_TTL_HOURS);
  return Number.isFinite(h) && h > 0 ? Math.floor(h * 3600) : DEFAULT_TTL_SEC;
}

function fileFor(audioId, dir, ext = 'bin') {
  return path.join(dirAbs(dir), `${safeId(audioId)}.${ext}`);
}

async function writeJson(file, data) {
  const abs = path.resolve(file);
  await mkdir(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.tmp`;
  await writeFile(tmp, JSON.stringify(data), 'utf8');
  await rename(tmp, abs);
}

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * 保存上传的音频。
 * @param {object} o
 * @param {Buffer|Uint8Array} o.bytes    原始音频字节
 * @param {string} [o.mimeType]
 * @param {string} [o.userId]
 * @returns {Promise<{ok:boolean, audioId?:string, bytes?:number, error?:string, reason?:string}>}
 */
export async function saveUpload({ bytes, mimeType = 'audio/mpeg', userId = '', deviceId = '' } = {}, opts = {}) {
  const buf = Buffer.isBuffer(bytes) ? bytes : bytes instanceof Uint8Array ? Buffer.from(bytes) : null;
  if (!buf) return { ok: false, error: '需要二进制音频内容', reason: 'not_buffer' };
  if (buf.length === 0) return { ok: false, error: '音频内容为空', reason: 'empty' };
  if (buf.length > maxBytes()) {
    return { ok: false, error: `音频过大（上限 ${Math.floor(maxBytes() / 1024 / 1024)}MB）`, reason: 'too_large' };
  }

  const audioId = `up_${Date.now()}_${randomBytes(4).toString('hex')}`;
  const dir = dirAbs(opts.dir);
  await mkdir(dir, { recursive: true });
  try {
    const bin = fileFor(audioId, opts.dir, 'bin');
    const tmp = `${bin}.tmp`;
    await writeFile(tmp, buf);
    await rename(tmp, bin);
    await writeJson(fileFor(audioId, opts.dir, 'json'), {
      audioId,
      bytes: buf.length,
      mimeType: String(mimeType || 'audio/mpeg').slice(0, 80),
      userId: String(userId || ''),
      deviceId: String(deviceId || '').slice(0, 120),
      createdAt: Date.now(),
    });
  } catch (e) {
    return { ok: false, error: String(e?.message || e), reason: 'write_failed' };
  }
  return { ok: true, audioId, bytes: buf.length };
}

/** 读取已上传音频（生成阶段用）。返回 Buffer。 */
export async function readUpload(audioId, opts = {}) {
  const id = safeId(audioId);
  if (!id) return { ok: false, error: 'audioId 无效', reason: 'bad_id' };
  const meta = await readJson(fileFor(id, opts.dir, 'json'));
  try {
    const bytes = await readFile(fileFor(id, opts.dir, 'bin'));
    return { ok: true, audioId: id, bytes, meta: meta || { bytes: bytes.length } };
  } catch {
    return { ok: false, error: '上传已过期或不存在，请重新录音', reason: 'not_found' };
  }
}

export async function deleteUpload(audioId, opts = {}) {
  const id = safeId(audioId);
  if (!id) return { ok: false };
  await rm(fileFor(id, opts.dir, 'bin'), { force: true });
  await rm(fileFor(id, opts.dir, 'json'), { force: true });
  return { ok: true };
}

/** 清理过期上传（正常会被消费后删除，这里是兜底） */
export async function sweepUploads({ now = Date.now(), maxAgeSec = ttlSec(), dryRun = false } = {}, opts = {}) {
  const dir = dirAbs(opts.dir);
  await mkdir(dir, { recursive: true });
  const { readdir } = await import('node:fs/promises');
  let files = [];
  try {
    files = await readdir(dir);
  } catch {
    return { ok: true, removed: 0, bytes: 0 };
  }
  let removed = 0;
  let freed = 0;
  for (const f of files) {
    if (!f.endsWith('.bin')) continue;
    const id = f.replace(/\.bin$/, '');
    const meta = await readJson(fileFor(id, opts.dir, 'json'));
    const age = now - Number(meta?.createdAt || 0);
    const size = Number(meta?.bytes || 0);
    const stale = !meta || age > maxAgeSec * 1000;
    if (!stale) continue;
    removed++;
    freed += size;
    if (!dryRun) await deleteUpload(id, opts);
  }
  return { ok: true, removed, bytes: freed, dryRun };
}

export async function getUploadStats(opts = {}) {
  const dir = dirAbs(opts.dir);
  const { readdir } = await import('node:fs/promises');
  let files = [];
  try {
    files = await readdir(dir);
  } catch {
    return { count: 0, bytes: 0, maxBytes: maxBytes(), ttlSec: ttlSec() };
  }
  let count = 0;
  let total = 0;
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    const meta = await readJson(path.join(dir, f));
    if (!meta) continue;
    count++;
    total += Number(meta.bytes || 0);
  }
  return { count, bytes: total, maxBytes: maxBytes(), ttlSec: ttlSec() };
}

export const __test = { dirAbs, safeId, fileFor, maxBytes, ttlSec };
