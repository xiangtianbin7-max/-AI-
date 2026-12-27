/**
 * 网页扫码登录：电脑上显示小程序码 → 手机微信扫码 → 小程序里点「确认登录」→ 网页拿到同一个账号的令牌。
 * 登录后网页和手机是同一个账号：作品、额度、订单都一样，手机上做的歌可以在网页下载。
 */
import { apiBase, API_VERSION_PREFIX, setSessionToken, getSessionToken } from './api';

export type WebLoginStatus = 'pending' | 'scanned' | 'confirmed' | 'rejected' | 'expired' | 'error';

export interface WebLoginTicket { ticket: string; pollSecret: string; expiresIn: number; qrcodeUrl: string }

const LINKED_KEY = 'hum2song_web_linked';

export async function createWebLoginTicket(): Promise<WebLoginTicket> {
  const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/weblogin/ticket`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ticket) throw new Error(data.error || '登录码暂时生成不了，请稍后再试');
  return { ticket: data.ticket, pollSecret: data.pollSecret, expiresIn: data.expiresIn, qrcodeUrl: `${apiBase()}${data.qrcodeUrl}` };
}

export async function pollWebLogin(t: WebLoginTicket): Promise<{ status: WebLoginStatus; userId?: string }> {
  const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/weblogin/poll`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket: t.ticket, pollSecret: t.pollSecret }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 403) return { status: 'error' };
  if (data.status === 'confirmed' && data.token) {
    setSessionToken(data.token);
    try { localStorage.setItem(LINKED_KEY, JSON.stringify({ at: Date.now() })); } catch { /* ignore */ }
    return { status: 'confirmed', userId: data.userId };
  }
  const s = String(data.status || '');
  if (s === 'scanned' || s === 'pending' || s === 'rejected' || s === 'expired') return { status: s };
  return { status: res.ok ? 'pending' : 'error' };
}

/** 请网页打开扫码登录框（创作 / 购买前没登录时调用）。WebFrontendStudio 监听这个事件。 */
export const NEED_LOGIN_EVENT = 'hum2:need-login';
export function requestWebLogin(reason: string) {
  try { window.dispatchEvent(new CustomEvent(NEED_LOGIN_EVENT, { detail: { reason } })); } catch { /* ignore */ }
}

/**
 * 网页启动时调用：旧版网页给每个浏览器发过匿名令牌（没有次数、清缓存就丢）。
 * 没扫码联通过的旧令牌直接丢掉，回到访客状态；本地开发不处理。
 */
export function dropAnonymousWebToken(): void {
  if (import.meta.env.DEV) return;
  try {
    if (getSessionToken() && !localStorage.getItem(LINKED_KEY)) setSessionToken('');
  } catch { /* ignore */ }
}

/** 这个浏览器是否已经通过扫码和手机账号联通 */
export function isLinkedToPhone(): boolean {
  try { return Boolean(localStorage.getItem(LINKED_KEY)) && Boolean(getSessionToken()); } catch { return false; }
}

/** 退出网页登录：清掉令牌，回到匿名访客（手机上的账号不受影响） */
export function logoutWeb() {
  setSessionToken('');
  try { localStorage.removeItem(LINKED_KEY); } catch { /* ignore */ }
}
