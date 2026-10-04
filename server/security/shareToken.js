// 分享只读凭证：允许持有链接的人读取指定 job 的成品，但不能获得账号权限。
// Share token 可以出现在分享 URL 中，因此必须：最小权限、绑定 jobId、带过期时间、不可伪造。
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const DEFAULT_SHARE_TTL_SEC = Number(process.env.SHARE_TOKEN_TTL_SEC || 90 * 24 * 3600);
const VERSION = 1;
let ephemeral = '';

function secret() {
  const configured = String(process.env.SHARE_TOKEN_SECRET || process.env.SESSION_SECRET || '').trim();
  if (configured) return configured;
  if (!ephemeral) ephemeral = randomBytes(32).toString('hex');
  return ephemeral;
}

function b64url(v) {
  return Buffer.from(v).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function sign(body) {
  return createHmac('sha256', secret()).update('share:' + body).digest('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  if (x.length !== y.length) return false;
  try { return timingSafeEqual(x, y); } catch { return false; }
}

export function issueShareToken({ jobId, ttlSec = DEFAULT_SHARE_TTL_SEC } = {}) {
  const j = String(jobId || '').trim();
  if (!j) throw new Error('issueShareToken: jobId 不能为空');
  const iat = Math.floor(Date.now() / 1000);
  const payload = {
    j,
    iat,
    exp: iat + Math.max(300, Number(ttlSec) || DEFAULT_SHARE_TTL_SEC),
    v: VERSION,
  };
  const body = b64url(JSON.stringify(payload));
  return `${body}.${sign(body)}`;
}

export function verifyShareToken(token, { jobId, nowSec = Math.floor(Date.now() / 1000) } = {}) {
  const raw = String(token || '').trim();
  if (!raw) return { ok: false, reason: 'empty' };
  const dot = raw.indexOf('.');
  if (dot <= 0 || dot === raw.length - 1) return { ok: false, reason: 'malformed' };
  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!safeEqual(sig, sign(body))) return { ok: false, reason: 'bad_signature' };

  let p;
  try { p = JSON.parse(Buffer.from(body, 'base64').toString('utf8')); }
  catch { return { ok: false, reason: 'malformed_payload' }; }

  if (!p || Number(p.v) !== VERSION || !p.j) return { ok: false, reason: 'bad_payload' };
  if (Number(p.exp) && nowSec > Number(p.exp)) return { ok: false, reason: 'expired' };
  if (jobId && String(p.j) !== String(jobId)) return { ok: false, reason: 'wrong_job' };
  return { ok: true, jobId: String(p.j), iat: Number(p.iat) || 0, exp: Number(p.exp) || 0 };
}

/** Share token 是“能力链接”，允许放 query；它不是账号 Session Token。 */
export function shareTokenFromRequest(req) {
  const h = req?.headers?.['x-share-token'];
  if (h) return String(h).trim();
  return String(req?.query?.shareToken || '').trim();
}

export const __test = { b64url, sign, secret };
