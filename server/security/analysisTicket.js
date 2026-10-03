// 声音预分析票据：录音结束后先做一次真实 Qwen 声音理解，生成时复用结果，避免重复调用。
//
// 票据同时绑定：用户 + 原始音频 SHA-256 + 分析结果 + 过期时间。
// 客户端可以看到分析结果，但无法伪造一个新的有效票据；生成接口只有在音频哈希一致时才复用。
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const VERSION = 1;
export const DEFAULT_TTL_SEC = 15 * 60;

let ephemeralSecret = '';
let warned = false;

function secret() {
  const configured = String(process.env.ANALYSIS_TICKET_SECRET || process.env.SESSION_SECRET || '').trim();
  if (configured) return configured;
  if (!ephemeralSecret) {
    ephemeralSecret = randomBytes(32).toString('hex');
    if (!warned) {
      warned = true;
      console.warn('[analysis-ticket] 未配置 ANALYSIS_TICKET_SECRET/SESSION_SECRET，已使用进程临时密钥；生产请显式配置。');
    }
  }
  return ephemeralSecret;
}

function b64url(input) {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function sign(body) {
  return b64url(createHmac('sha256', secret()).update(body).digest());
}

function safeEqual(a, b) {
  const aa = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (aa.length !== bb.length) return false;
  try { return timingSafeEqual(aa, bb); } catch { return false; }
}

export function audioDigest(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

export function issueAnalysisTicket({ analysis, audioBuffer, userId = '', ttlSec = DEFAULT_TTL_SEC } = {}) {
  if (!analysis || !audioBuffer) throw new Error('issueAnalysisTicket: analysis/audioBuffer 必填');
  const iat = Math.floor(Date.now() / 1000);
  const payload = {
    v: VERSION,
    uid: String(userId || '').slice(0, 120),
    ah: audioDigest(audioBuffer),
    iat,
    exp: iat + Math.max(60, Number(ttlSec) || DEFAULT_TTL_SEC),
    analysis,
  };
  const body = b64url(JSON.stringify(payload));
  return `${body}.${sign(body)}`;
}

export function verifyAnalysisTicket(token, { audioBuffer, userId = '', nowSec = Math.floor(Date.now() / 1000) } = {}) {
  const raw = String(token || '').trim();
  if (!raw) return { ok: false, reason: 'empty' };
  const dot = raw.indexOf('.');
  if (dot <= 0 || dot === raw.length - 1) return { ok: false, reason: 'malformed' };

  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!safeEqual(sig, sign(body))) return { ok: false, reason: 'bad_signature' };

  let payload;
  try {
    payload = JSON.parse(Buffer.from(body.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch {
    return { ok: false, reason: 'bad_payload' };
  }

  if (Number(payload?.v) !== VERSION) return { ok: false, reason: 'bad_version' };
  if (Number(payload?.exp) && nowSec > Number(payload.exp)) return { ok: false, reason: 'expired' };

  const uid = String(userId || '');
  if (uid && String(payload?.uid || '') && uid !== String(payload.uid)) return { ok: false, reason: 'wrong_user' };
  if (!audioBuffer || audioDigest(audioBuffer) !== String(payload?.ah || '')) return { ok: false, reason: 'audio_mismatch' };
  if (!payload?.analysis || typeof payload.analysis !== 'object') return { ok: false, reason: 'no_analysis' };

  return { ok: true, analysis: payload.analysis, exp: Number(payload.exp) || 0 };
}
