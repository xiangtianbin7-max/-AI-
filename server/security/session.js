// 会话令牌：把「客户端自称身份」换成「服务端签发的凭证」。
//
// ⚠️ 为什么必须做：此前所有接口靠 `?deviceId=xxx` 识别用户，而 deviceId 是客户端随便填的
//    —— 改一个 query 字符串就能读别人的作品、花别人的额度。部署到公网即数据泄露事故。
//
// 设计选择：
//   · 自建 HMAC-SHA256 令牌，不引 JWT 依赖 —— 与 server/wxpay.js 的 APIv3 签名同一套风格，
//     整个项目「零第三方依赖」的约定保持一致。
//   · 令牌里只放 userId / deviceId / 过期时间，**不放权限**（现阶段没有角色体系）。
//   · optional / required 双模式：现有 H5 前端全部走 deviceId，直接强制令牌会全线 401，
//     所以默认 optional（有令牌用令牌，没有则降级到旧的 deviceId 行为），前端升级完再切 required。
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** 默认有效期 30 天 */
export const DEFAULT_TTL_SEC = 30 * 24 * 3600;
/** 令牌格式版本，便于将来整体轮换 */
const TOKEN_VERSION = 1;

/**
 * 未配置 SESSION_SECRET 时的兜底密钥。
 * ⚠️ 每次进程启动重新生成 —— 意味着重启后所有已签发令牌立即失效（用户需重新换票）。
 *    这在开发期可接受，但生产必须显式配置，否则重启即全员掉登录。
 */
let ephemeralSecret = null;
let warned = false;

function secret() {
  const configured = String(process.env.SESSION_SECRET || '').trim();
  if (configured) return configured;
  if (!ephemeralSecret) {
    ephemeralSecret = randomBytes(32).toString('hex');
    if (!warned) {
      warned = true;
      console.warn(
        '[session] 未配置 SESSION_SECRET，已生成临时密钥：进程重启后所有登录态失效。生产环境请在 .env 配置。',
      );
    }
  }
  return ephemeralSecret;
}

/** 是否显式配置了密钥（required 模式下必须为真，否则不假装安全） */
export function isConfigured() {
  return Boolean(String(process.env.SESSION_SECRET || '').trim());
}

/**
 * 鉴权模式：
 *   optional —— 有令牌按令牌，无令牌降级到 deviceId（仅开发兼容）
 *   required —— 无令牌直接 401（生产默认）
 *   off      —— 完全不做令牌（纯内调试用）
 */
export function authMode() {
  const prodDefault = String(process.env.NODE_ENV || '').toLowerCase() === 'production' ? 'required' : 'optional';
  const m = String(process.env.AUTH_MODE || prodDefault).trim().toLowerCase();
  return ['optional', 'required', 'off'].includes(m) ? m : prodDefault;
}

/**
 * 是否允许“只凭客户端 deviceId”签发会话。
 * required 模式默认禁止；仅本地/兼容期显式 ALLOW_DEVICE_SESSION=1 才开放。
 */
export function canIssueDeviceSession() {
  if (String(process.env.ALLOW_DEVICE_SESSION || '0') === '1') return true;
  return authMode() !== 'required';
}

/** 旧匿名 deviceId 账号是否允许在首次微信登录时并入 openid 账号。生产默认关闭。 */
export function allowLegacyDeviceMigration() {
  return String(process.env.ALLOW_LEGACY_DEVICE_MIGRATION || '0') === '1';
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function sign(body) {
  return createHmac('sha256', secret()).update(body).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  try {
    return timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

/**
 * 签发令牌。
 * @param {object} o
 * @param {string} o.userId   必填：真正的账号主键
 * @param {string} [o.deviceId]
 * @param {number} [o.ttlSec]
 * @returns {string} `base64url(payload).signature`
 */
export function issueToken({ userId, deviceId = '', ttlSec = DEFAULT_TTL_SEC } = {}) {
  const uid = String(userId || '').trim();
  if (!uid) throw new Error('issueToken: userId 不能为空');
  const iat = Math.floor(Date.now() / 1000);
  const payload = {
    uid,
    dev: String(deviceId || '').slice(0, 120),
    iat,
    exp: iat + Math.max(60, Number(ttlSec) || DEFAULT_TTL_SEC),
    v: TOKEN_VERSION,
  };
  const body = b64url(JSON.stringify(payload));
  return `${body}.${sign(body)}`;
}

/**
 * 校验令牌。
 * @returns {{ok:true, userId:string, deviceId:string, iat:number, exp:number} | {ok:false, reason:string}}
 */
export function verifyToken(token, { nowSec = Math.floor(Date.now() / 1000) } = {}) {
  const raw = String(token || '').trim();
  if (!raw) return { ok: false, reason: 'empty' };
  const dot = raw.indexOf('.');
  if (dot <= 0 || dot === raw.length - 1) return { ok: false, reason: 'malformed' };

  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!safeEqual(sig, sign(body))) return { ok: false, reason: 'bad_signature' };

  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64').toString('utf8'));
  } catch {
    return { ok: false, reason: 'malformed_payload' };
  }
  if (!payload || typeof payload !== 'object') return { ok: false, reason: 'malformed_payload' };
  if (Number(payload.v) !== TOKEN_VERSION) return { ok: false, reason: 'bad_version' };
  if (!payload.uid) return { ok: false, reason: 'no_subject' };
  if (Number(payload.exp) && nowSec > Number(payload.exp)) return { ok: false, reason: 'expired' };

  return {
    ok: true,
    userId: String(payload.uid),
    deviceId: String(payload.dev || ''),
    iat: Number(payload.iat) || 0,
    exp: Number(payload.exp) || 0,
  };
}

/**
 * 从请求里取令牌：优先 Authorization: Bearer，其次 x-session-token。
 * ⚠️ 刻意**不支持** query 传令牌 —— URL 会被 Nginx / CDN 访问日志明文记录。
 */
export function tokenFromRequest(req) {
  const auth = String(req?.headers?.authorization || req?.headers?.Authorization || '').trim();
  if (auth) {
    const m = auth.match(/^Bearer\s+(.+)$/i);
    if (m) return m[1].trim();
  }
  const alt = req?.headers?.['x-session-token'];
  return alt ? String(alt).trim() : '';
}

/**
 * 解析请求身份。
 * @returns {{mode:string, via:'token'|'device'|'none', userId:string, deviceId:string, tokenOk:boolean, reason?:string}}
 */
export function resolveRequestIdentity(req) {
  const mode = authMode();
  const deviceId = String(req?.body?.deviceId || req?.query?.deviceId || '').trim();
  const token = mode === 'off' ? '' : tokenFromRequest(req);

  if (token) {
    const v = verifyToken(token);
    if (v.ok) return { mode, via: 'token', userId: v.userId, deviceId: v.deviceId || deviceId, tokenOk: true };
    // 令牌无效：required 模式下必须拒绝（不能悄悄降级，否则等于没鉴权）
    if (mode === 'required') return { mode, via: 'none', userId: '', deviceId, tokenOk: false, reason: v.reason };
    return { mode, via: 'device', userId: '', deviceId, tokenOk: false, reason: v.reason };
  }

  if (mode === 'required') return { mode, via: 'none', userId: '', deviceId, tokenOk: false, reason: 'missing_token' };
  return { mode, via: 'device', userId: '', deviceId, tokenOk: false };
}

/** 供 /api/health 等暴露能力状态 */
export function describe() {
  return {
    mode: authMode(),
    configured: isConfigured(),
    defaultTtlSec: DEFAULT_TTL_SEC,
    version: TOKEN_VERSION,
    deviceSessionAllowed: canIssueDeviceSession(),
    legacyDeviceMigrationAllowed: allowLegacyDeviceMigration(),
  };
}

export const __test = { b64url, sign, secret };
