// 歌曲文件走 CDN（media.hum2.cn）：服务器只做鉴权，鉴权通过后 302 跳到带时效签名的 CDN 地址，
// 文件本身由 CDN 节点发给用户，不再占服务器 5 Mbps 的出口带宽。
//
// 签名用腾讯云 CDN「TypeA 鉴权」：
//   https://media.hum2.cn/audio/x.mp3?sign=<timestamp>-<rand>-0-<md5>
//   md5 = md5("/audio/x.mp3-<timestamp>-<rand>-0-<密钥>")
// 有效时长在 CDN 控制台的鉴权配置里设（timestamp + 有效时长 之后链接失效）。
//
// 开关（都在 .env，缺一不开，默认关）：
//   MEDIA_CDN_ENABLED=1
//   MEDIA_CDN_BASE=https://media.hum2.cn
//   MEDIA_CDN_KEY=<与 CDN 控制台 TypeA 主密钥一致>
//   MEDIA_CDN_SIGN_PARAM=sign（可选，默认 sign）
import { createHash, randomBytes } from 'node:crypto';

export function mediaCdnConfig(env = process.env) {
  const base = String(env.MEDIA_CDN_BASE || '').trim().replace(/\/+$/, '');
  const key = String(env.MEDIA_CDN_KEY || '').trim();
  const param = /^[A-Za-z0-9_]{1,30}$/.test(String(env.MEDIA_CDN_SIGN_PARAM || '')) ? env.MEDIA_CDN_SIGN_PARAM : 'sign';
  const on = String(env.MEDIA_CDN_ENABLED || '') === '1' && /^https:\/\/[a-z0-9.-]+$/i.test(base) && key.length >= 6;
  return { on, base, key, param };
}

/** 只认 /audio/ 下的普通路径（users/<用户>/<作品>/full.mp3 这类）；其它路径一律不走 CDN */
function safeAudioPath(publicPath) {
  const p = String(publicPath || '');
  if (!/^\/audio\/[A-Za-z0-9._/-]+$/.test(p) || p.includes('..') || p.includes('//')) return '';
  return p;
}

export function signMediaPath(path, key, { now = Date.now(), rand = randomBytes(8).toString('hex') } = {}) {
  const ts = Math.floor(now / 1000);
  const md5 = createHash('md5').update(`${path}-${ts}-${rand}-0-${key}`).digest('hex');
  return `${ts}-${rand}-0-${md5}`;
}

/** 返回签名后的 CDN 地址；没开或路径不合规时返回空串（调用方照旧由服务器直接发文件） */
export function signedMediaUrl(publicPath, { env = process.env, now, rand } = {}) {
  const cfg = mediaCdnConfig(env);
  const path = safeAudioPath(publicPath);
  if (!cfg.on || !path) return '';
  return `${cfg.base}${path}?${cfg.param}=${signMediaPath(path, cfg.key, { now, rand })}`;
}

/**
 * 这次请求能不能用跳转：浏览器 fetch()（网页「下载」按钮，Sec-Fetch-Mode: cors）不跳，
 * 免得跨域；<audio>、小程序 InnerAudioContext / wx.downloadFile 都跟随 302。
 * ?direct=1 可强制由服务器直接发。
 */
export function mayRedirectToCdn(req) {
  if (String(req.query?.direct || '') === '1') return false;
  const mode = String(req.headers?.['sec-fetch-mode'] || '').toLowerCase();
  return mode !== 'cors';
}
