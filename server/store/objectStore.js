// 对象存储适配层 —— 让音频从「服务器本地盘」平滑迁到「腾讯云 COS 桶」，业务代码零改动。
//
// 为什么要这一层：
//   音频原先直接写 public/audio，通过 /audio/<文件名> 静态服务。这在单机内测能跑，但
//   ① 磁盘会满（1000 单/月 4.4 个月）；② 多实例部署时各实例盘不共享；③ 无法按用户归类清理。
//   对象存储按量付费、无限扩容、天然按 key 前缀归类，是正解。
//
// 核心抽象：**key 取代文件名**。
//   key = users/<userId>/<jobId>/<kind>.mp3
//   业务层只认 key，不关心它是本地磁盘上的相对路径还是 COS 里的对象键。
//   对外 URL 由 driver 决定：
//     · local → /audio/<key>            （express.static 直接服务，与旧数据完全兼容）
//     · cos   → https://<bucket>.cos.<region>.myqcloud.com/<key>（或 CDN 域名）
//
// ⚠️ 兼容性设计（关键）：
//   旧数据是 flat 命名（job_xxx_0.mp3，没有目录层级），key 就是它本身。
//   local 驱动把 key 当作「相对 AUDIO_STORE_DIR 的路径」，所以旧 key 解析到
//   public/audio/job_xxx_0.mp3 —— 与现在完全一致，**存量作品无需迁移、链接不会失效**。
//
// ⚠️ COS 驱动零第三方依赖：用 Node 内置 crypto 实现 COS 的 HMAC-SHA1 签名
//   （与 server/wxpay.js 的做法一致 —— 不引 SDK，部署面不变）。
//   未配置密钥时 describe().configured=false，调用方应如实暴露能力缺口，不要假装成功。

import { createHash, createHmac } from 'node:crypto';
import { mkdir, access, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const DRIVERS = { LOCAL: 'local', COS: 'cos' };

// ⚠️ 这两个必须**惰性读取**，不能在模块加载时读死：
//    AUDIO_STORE_DIR 常在测试/运维中被中途改写（换临时目录、迁桶），
//    读死的话写操作仍会落到旧目录 —— 表现为"文件写了但找不到"。
function audioDir() {
  return process.env.AUDIO_STORE_DIR || 'public/audio';
}
function publicPrefix() {
  return process.env.ASSET_PUBLIC_PREFIX || '/audio';
}

/** 桶配置（COS 驱动） */
function cosCfg() {
  return {
    bucket: process.env.COS_BUCKET || '',
    region: process.env.COS_REGION || '',
    secretId: process.env.COS_SECRET_ID || '',
    secretKey: process.env.COS_SECRET_KEY || '',
    cdnDomain: process.env.COS_CDN_DOMAIN || '',
    signTtl: Number(process.env.COS_SIGN_TTL || 3600),
  };
}

/** 当前驱动：显式指定 > 有 COS 配置则 cos > local */
export function currentDriver() {
  const d = String(process.env.ASSET_DRIVER || '').toLowerCase();
  if (d === DRIVERS.COS) return DRIVERS.COS;
  if (d === DRIVERS.LOCAL) return DRIVERS.LOCAL;
  const c = cosCfg();
  return c.bucket && c.region && c.secretId && c.secretKey ? DRIVERS.COS : DRIVERS.LOCAL;
}

export function isCosConfigured() {
  const c = cosCfg();
  return Boolean(c.bucket && c.region && c.secretId && c.secretKey);
}

/** 给后台看的能力描述 */
export function describe() {
  const driver = currentDriver();
  const c = cosCfg();
  return {
    driver,
    configured: driver === DRIVERS.LOCAL ? true : isCosConfigured(),
    publicPrefix: publicPrefix(),
    localDir: driver === DRIVERS.LOCAL ? path.resolve(process.cwd(), audioDir()) : null,
    bucket: driver === DRIVERS.COS ? c.bucket : '',
    region: driver === DRIVERS.COS ? c.region : '',
    cdnDomain: driver === DRIVERS.COS ? c.cdnDomain : '',
    keyLayout: 'users/<userId>/<jobId>/<kind>.<ext>',
  };
}

// ───────────────────────── key 构造 ─────────────────────────

/** 文件名安全化：userId/jobId 可能来自客户端，绝不允许拼出路径穿越 */
export function safeSeg(s) {
  const t = String(s || '')
    .replace(/[^A-Za-z0-9_\-.:]/g, '_')
    .replace(/\.{2,}/g, '_')
    .slice(0, 80);
  return t || 'unknown';
}

/**
 * 音频对象 key。
 * 目录化是刚需：只有按 users/<userId>/ 前缀组织，才能「按用户统计占用 / 按用户批量清理 /
 * 迁移时按前缀切片」，否则几万个扁平文件根本没法运维。
 *
 * ⚠️ 每次生成有 A/B 两版，必须各存各的文件：side 0（A）→ full.mp3，side 1（B）→ full-b.mp3。
 * 以前两版共用 full.mp3，后完成的一版会覆盖先完成的，用户听到的 A/B 其实是同一首。
 * A 版保持 full.mp3 不变，已有作品的链接不受影响。
 */
export function audioKey({ userId, jobId, kind = 'full', ext = 'mp3', side = 0 } = {}) {
  const e = String(ext || 'mp3').replace(/[^a-z0-9]/gi, '').slice(0, 5) || 'mp3';
  const k = kind === 'short' ? 'short' : 'full';
  const s = Number(side) === 1 ? '-b' : '';
  return `users/${safeSeg(userId)}/${safeSeg(jobId)}/${k}${s}.${e.toLowerCase()}`;
}

/** 判断 key 是否安全（不含路径穿越 / 不以分隔符开头） */
export function isSafeKey(key) {
  const k = String(key || '');
  if (!k || k.startsWith('/') || k.startsWith('\\')) return false;
  if (k.includes('..')) return false;
  if (/^[a-zA-Z]:/.test(k)) return false;
  return true;
}

// ───────────────────────── 本地驱动 ─────────────────────────

function localDirAbs() {
  return path.resolve(process.cwd(), audioDir());
}

/** key → 本地绝对路径（含穿越校验，越界抛错） */
export function keyToFs(key) {
  if (!isSafeKey(key)) throw new Error(`非法对象 key：${String(key).slice(0, 80)}`);
  const abs = path.resolve(localDirAbs(), key);
  const root = localDirAbs();
  if (abs !== root && !abs.startsWith(root + path.sep)) {
    throw new Error(`对象 key 越界：${String(key).slice(0, 80)}`);
  }
  return abs;
}

/** 本地绝对路径 → 公开 URL 路径（/audio/<key>） */
export function fsToPublicPath(abs) {
  const rel = path.relative(localDirAbs(), path.resolve(abs)).split(path.sep).join('/');
  return `${publicPrefix()}/${rel}`;
}

/** /audio/<key> → key */
export function publicPathToKey(publicPath) {
  const s = String(publicPath || '');
  const i = s.indexOf(`${publicPrefix()}/`);
  return i >= 0 ? s.slice(i + publicPrefix().length + 1) : s.replace(/^\/+/, '');
}

// ───────────────────────── COS 驱动（零依赖签名）─────────────────────────

function sha1Hex(s) {
  return createHash('sha1').update(s, 'utf8').digest('hex');
}
function hmacSha1Hex(key, s) {
  return createHmac('sha1', key).update(s, 'utf8').digest('hex');
}
function enc(v) {
  return encodeURIComponent(String(v ?? '')).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}
/** COS 要求 key 以 / 开头且逐段编码（/ 保留） */
function cosPathname(key) {
  return `/${String(key).split('/').map(enc).join('/')}`;
}
function canonicalQuery(query) {
  return Object.keys(query || {})
    .sort()
    .map((k) => `${enc(k.toLowerCase())}=${enc(query[k])}`)
    .join('&');
}
function canonicalHeaders(headers, headerList) {
  return headerList
    .map((k) => `${enc(k.toLowerCase())}=${enc(headers[k])}`)
    .join('&');
}

/**
 * COS 请求签名（qSignAlgorithm=sha1）。
 * 导出供单测验证算法正确性 —— 签名错了 COS 会静默 403，很难现场排查。
 */
export function buildCosAuthorization({
  secretId,
  secretKey,
  method = 'GET',
  key = '',
  headers = {},
  query = {},
  signTtl = 3600,
  nowSec,
} = {}) {
  const now = Number.isFinite(nowSec) ? nowSec : Math.floor(Date.now() / 1000);
  const keyTime = `${now - 60};${now + signTtl}`;
  const headerList = Object.keys(headers)
    .map((k) => k.toLowerCase())
    .sort();
  const paramList = Object.keys(query || {})
    .map((k) => k.toLowerCase())
    .sort();

  const httpString = [
    String(method).toLowerCase(),
    cosPathname(key),
    canonicalQuery(query),
    canonicalHeaders(headers, headerList),
    '',
  ].join('\n');

  const stringToSign = ['sha1', keyTime, sha1Hex(httpString), ''].join('\n');
  const signature = hmacSha1Hex(secretKey, stringToSign);

  return {
    authorization:
      `q-sign-algorithm=sha1&q-ak=${secretId}&q-sign-time=${keyTime}` +
      `&q-key-time=${keyTime}&q-header-list=${headerList.join(';')}` +
      `&q-url-param-list=${paramList.join(';')}&q-signature=${signature}`,
    keyTime,
    stringToSign,
    httpString,
  };
}

function cosBaseUrl() {
  const c = cosCfg();
  return `https://${c.bucket}.cos.${c.region}.myqcloud.com`;
}

/** COS 对象公开 URL（配了 CDN 域名则用 CDN） */
export function cosObjectUrl(key, opts = {}) {
  const c = cosCfg();
  const host = c.cdnDomain ? `https://${c.cdnDomain.replace(/^https?:\/\//, '')}` : cosBaseUrl();
  const url = `${host}${cosPathname(key)}`;
  if (!opts.sign) return url;
  const { authorization } = buildCosAuthorization({
    secretId: c.secretId,
    secretKey: c.secretKey,
    method: 'GET',
    key,
    headers: { host: new URL(url).host },
    signTtl: c.signTtl,
  });
  return `${url}?sign=${encodeURIComponent(authorization)}`;
}

// ───────────────────────── 统一对外接口 ─────────────────────────

/** key → 可访问 URL（local 走同源静态，cos 走桶/CDN） */
export function objectUrl(key, opts = {}) {
  if (!isSafeKey(key)) return '';
  if (currentDriver() === DRIVERS.COS) return cosObjectUrl(key, opts);
  return `${publicPrefix()}/${key}`;
}

/**
 * 写入对象。
 * @returns {Promise<{ok:boolean, key:string, url?:string, bytes?:number, driver:string, error?:string}>}
 */
export async function putObject(key, buffer, contentType = 'audio/mpeg') {
  if (!isSafeKey(key)) return { ok: false, key, driver: currentDriver(), error: '非法 key' };
  const driver = currentDriver();
  const bytes = Buffer.isBuffer(buffer) ? buffer.length : Buffer.byteLength(buffer || '');

  if (driver === DRIVERS.LOCAL) {
    const abs = keyToFs(key);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, buffer);
    return { ok: true, key, url: objectUrl(key), bytes, driver };
  }

  // COS
  const c = cosCfg();
  if (!isCosConfigured()) {
    return { ok: false, key, driver, error: 'COS 未配置（缺 COS_BUCKET/REGION/SECRET_ID/SECRET_KEY）' };
  }
  const url = `${cosBaseUrl()}${cosPathname(key)}`;
  const host = new URL(url).host;
  const headers = { host, 'content-type': contentType, 'content-length': String(bytes) };
  const { authorization } = buildCosAuthorization({
    secretId: c.secretId,
    secretKey: c.secretKey,
    method: 'PUT',
    key,
    headers,
    signTtl: c.signTtl,
  });
  try {
    const res = await fetch(url, {
      method: 'PUT',
      headers: { ...headers, Authorization: authorization },
      body: buffer,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { ok: false, key, driver, error: `COS PUT 失败 ${res.status} ${txt.slice(0, 200)}` };
    }
    return { ok: true, key, url: objectUrl(key), bytes, driver };
  } catch (e) {
    return { ok: false, key, driver, error: String(e?.message || e) };
  }
}

/** 读取对象元信息（是否存在、多大） */
export async function headObject(key) {
  if (!isSafeKey(key)) return { exists: false, bytes: 0, driver: currentDriver() };
  const driver = currentDriver();
  if (driver === DRIVERS.LOCAL) {
    try {
      const st = await stat(keyToFs(key));
      return { exists: st.isFile(), bytes: st.size, driver };
    } catch {
      return { exists: false, bytes: 0, driver };
    }
  }
  const c = cosCfg();
  const url = `${cosBaseUrl()}${cosPathname(key)}`;
  const host = new URL(url).host;
  const { authorization } = buildCosAuthorization({
    secretId: c.secretId,
    secretKey: c.secretKey,
    method: 'HEAD',
    key,
    headers: { host },
    signTtl: c.signTtl,
  });
  try {
    const res = await fetch(url, { method: 'HEAD', headers: { host, Authorization: authorization } });
    return {
      exists: res.ok,
      bytes: Number(res.headers.get('content-length') || 0),
      driver,
    };
  } catch {
    return { exists: false, bytes: 0, driver };
  }
}

/** 删除对象；不存在也算成功（幂等，清理任务会重复调用） */
export async function deleteObject(key) {
  if (!isSafeKey(key)) return { ok: false, key, driver: currentDriver(), error: '非法 key' };
  const driver = currentDriver();
  if (driver === DRIVERS.LOCAL) {
    try {
      await unlink(keyToFs(key));
      return { ok: true, key, driver, deleted: true };
    } catch (e) {
      if (e?.code === 'ENOENT') return { ok: true, key, driver, deleted: false, missing: true };
      return { ok: false, key, driver, error: String(e?.message || e) };
    }
  }
  const c = cosCfg();
  const url = `${cosBaseUrl()}${cosPathname(key)}`;
  const host = new URL(url).host;
  const { authorization } = buildCosAuthorization({
    secretId: c.secretId,
    secretKey: c.secretKey,
    method: 'DELETE',
    key,
    headers: { host },
    signTtl: c.signTtl,
  });
  try {
    const res = await fetch(url, { method: 'DELETE', headers: { host, Authorization: authorization } });
    // 404 视为已删（幂等）
    if (!res.ok && res.status !== 404) {
      return { ok: false, key, driver, error: `COS DELETE 失败 ${res.status}` };
    }
    return { ok: true, key, driver, deleted: res.ok };
  } catch (e) {
    return { ok: false, key, driver, error: String(e?.message || e) };
  }
}

/** 本地驱动专用：列出桶内所有对象（容量统计 / 孤儿检测）。COS 驱动走资产索引，不列桶。 */
export async function listLocalObjects() {
  const root = localDirAbs();
  const out = [];
  const walk = async (rel) => {
    const { readdir } = await import('node:fs/promises');
    let entries;
    try {
      entries = await readdir(path.join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        await walk(childRel);
      } else if (e.isFile()) {
        try {
          const st = await stat(path.join(root, childRel));
          out.push({ key: childRel, bytes: st.size, mtimeMs: st.mtimeMs });
        } catch {
          /* 忽略读取失败项 */
        }
      }
    }
  };
  await walk('');
  return out;
}

/** 本地驱动专用：文件是否可访问 */
export async function localExists(key) {
  try {
    await access(keyToFs(key));
    return true;
  } catch {
    return false;
  }
}

export const __test = {
  audioDir,
  publicPrefix,
  localDirAbs,
  cosCfg,
  sha1Hex,
  hmacSha1Hex,
  cosPathname,
  canonicalQuery,
  canonicalHeaders,
};
