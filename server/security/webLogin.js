// 网页扫码登录：让手机上的作品在电脑网页上也能看到、能下载。
//
// 流程（与常见「扫码登录」一致）：
//   1. 网页 POST /weblogin/ticket 拿到 ticket + pollSecret（pollSecret 只在这个浏览器里，不进二维码）
//   2. 网页展示小程序码（scene = "l=<ticket>"，打开 pages/weblogin/weblogin）
//   3. 用户用微信扫码 → 小程序页面 POST /weblogin/scan（已扫码） → 点「确认登录」 POST /weblogin/confirm
//   4. 网页轮询 POST /weblogin/poll（必须带 pollSecret）→ confirmed 时领取一次性会话令牌
//
// 安全要点：
//   - 二维码里只有 ticket；别人拍到二维码也领不走令牌（缺 pollSecret）。
//   - 令牌只能领取一次（claimed 后再 poll 返回 expired）。
//   - 5 分钟过期；内存存储，服务重启即全部失效（宁可让用户重扫，也不落盘令牌相关数据）。

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const TTL_MS = 5 * 60 * 1000;
const MAX_TICKETS = 5000;
const tickets = new Map();

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

function randomId(len) {
  const bytes = randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i++) s += ALPHABET[bytes[i] % ALPHABET.length];
  return s;
}

function hash(s) {
  return createHash('sha256').update(String(s)).digest();
}

function sweep(now) {
  for (const [k, t] of tickets) if (t.expiresAt <= now || t.status === 'claimed') tickets.delete(k);
}

export function isValidTicket(ticket) {
  return /^[A-Za-z0-9]{16}$/.test(String(ticket || ''));
}

/** 小程序码 scene：最长 32 字符，这里固定为 "l=" + 16 位 */
export function sceneForTicket(ticket) {
  return `l=${ticket}`;
}

export function ticketFromScene(scene) {
  const raw = decodeURIComponent(String(scene || ''));
  const m = /^l=([A-Za-z0-9]{16})$/.exec(raw);
  return m ? m[1] : '';
}

export function createTicket({ now = Date.now() } = {}) {
  sweep(now);
  if (tickets.size >= MAX_TICKETS) return { ok: false, error: '登录请求过多，请稍后再试' };
  const ticket = randomId(16);
  const pollSecret = randomId(32);
  tickets.set(ticket, { status: 'pending', secretHash: hash(pollSecret), userId: '', createdAt: now, expiresAt: now + TTL_MS });
  return { ok: true, ticket, pollSecret, expiresIn: Math.round(TTL_MS / 1000) };
}

function live(ticket, now) {
  const t = tickets.get(String(ticket || ''));
  if (!t) return null;
  if (t.expiresAt <= now) {
    tickets.delete(ticket);
    return null;
  }
  return t;
}

export function markScanned(ticket, { now = Date.now() } = {}) {
  const t = live(ticket, now);
  if (!t) return { ok: false, status: 'expired' };
  if (t.status === 'pending') t.status = 'scanned';
  return { ok: true, status: t.status };
}

export function confirmTicket(ticket, userId, { approve = true, now = Date.now() } = {}) {
  const t = live(ticket, now);
  if (!t) return { ok: false, status: 'expired' };
  if (t.status === 'confirmed' || t.status === 'claimed') return { ok: false, status: t.status };
  if (!approve) {
    t.status = 'rejected';
    return { ok: true, status: 'rejected' };
  }
  if (!userId) return { ok: false, status: t.status, error: '缺少账号' };
  t.status = 'confirmed';
  t.userId = String(userId);
  return { ok: true, status: 'confirmed' };
}

/**
 * 网页轮询。confirmed 时返回 userId 并把票作废（一次性）。
 * @returns {{ok:boolean,status:string,userId?:string}}
 */
export function pollTicket(ticket, pollSecret, { now = Date.now() } = {}) {
  const t = live(ticket, now);
  if (!t) return { ok: false, status: 'expired' };
  const got = hash(pollSecret || '');
  if (got.length !== t.secretHash.length || !timingSafeEqual(got, t.secretHash)) {
    return { ok: false, status: 'forbidden' };
  }
  if (t.status === 'confirmed') {
    t.status = 'claimed';
    const userId = t.userId;
    tickets.delete(ticket);
    return { ok: true, status: 'confirmed', userId };
  }
  return { ok: true, status: t.status };
}

export function _resetForTest() {
  tickets.clear();
}
