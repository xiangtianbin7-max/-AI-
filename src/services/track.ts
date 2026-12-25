/**
 * 网页端行为采集：与小程序 utils/track.js 同一套事件，上报到 POST /api/v1/events。
 *
 * - 只记「做了什么」：进入哪个页面、停多久、点了什么，不记录录音、歌词等内容。
 * - 来源：utm_* 参数、广告点击 ID（gdt_vid / click_id）、来源域名（只留域名，不留完整网址）。
 * - 攒一批再发（20 条或 8 秒），页面隐藏时用 sendBeacon 补发；失败放回队列，最多留 200 条。
 * - 生成成功、分享页被打开等关键事件由服务端记录，客户端上报不了，避免数据被刷。
 */
import { apiBase, authHeaders, deviceId, API_VERSION_PREFIX } from './api';

type Props = Record<string, string | number | boolean | undefined>;
interface Ev { e: string; t: number; s: string; pg?: string; d?: number; p?: Props }

const QUEUE_KEY = 'hum2song_web_track_queue';
const SESSION_KEY = 'hum2song_web_session';
const SESSION_GAP = 30 * 60 * 1000;
const MAX_QUEUE = 200;

let queue: Ev[] = loadQueue();
let timer: number | undefined;
const pageStart = new Map<string, number>();

function loadQueue(): Ev[] {
  try { const q = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]'); return Array.isArray(q) ? q.slice(-MAX_QUEUE) : []; } catch { return []; }
}
function saveQueue() {
  try { localStorage.setItem(QUEUE_KEY, JSON.stringify(queue.slice(-MAX_QUEUE))); } catch { /* ignore */ }
}

/** 会话：30 分钟没有动静就算新的一次访问 */
function sessionId(): string {
  const now = Date.now();
  try {
    const raw = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
    if (raw && now - raw.last < SESSION_GAP) {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ id: raw.id, last: now }));
      return raw.id;
    }
  } catch { /* ignore */ }
  const id = `w${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  try { sessionStorage.setItem(SESSION_KEY, JSON.stringify({ id, last: now })); } catch { /* ignore */ }
  return id;
}

export function track(event: string, props?: Props, extra?: { page?: string; durMs?: number }) {
  const ev: Ev = { e: event, t: Date.now(), s: sessionId() };
  if (props) ev.p = props;
  if (extra?.page) ev.pg = extra.page;
  if (extra?.durMs) ev.d = Math.round(extra.durMs);
  queue.push(ev);
  if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
  saveQueue();
  if (queue.length >= 20) void flush();
  else if (!timer) timer = window.setTimeout(() => { timer = undefined; void flush(); }, 8000);
}

export async function flush(useBeacon = false): Promise<void> {
  if (!queue.length) return;
  const batch = queue.slice(0, 50);
  const body = JSON.stringify({ anonId: deviceId(), platform: 'web', events: batch });
  const url = `${apiBase()}${API_VERSION_PREFIX}/events`;
  queue = queue.slice(batch.length);
  saveQueue();
  try {
    // sendBeacon 带不了 Authorization 头，只在页面关闭时用；服务端会按 anonId 归到匿名访客，登录后自动关联
    if (useBeacon && navigator.sendBeacon && navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }))) return;
    const res = await fetch(url, { method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }), body, keepalive: true });
    if (res.status >= 500 || res.status === 429) throw new Error(String(res.status));
  } catch {
    queue = [...batch, ...queue].slice(-MAX_QUEUE);
    saveQueue();
  }
}

export function pageEnter(page: string) {
  pageStart.set(page, Date.now());
  track('page_view', undefined, { page });
}

export function pageLeave(page: string) {
  const t0 = pageStart.get(page);
  if (!t0) return;
  pageStart.delete(page);
  track('page_leave', undefined, { page, durMs: Date.now() - t0 });
}

let visited = false;
/** 每次打开网页记一次来源（utm、广告点击 ID、来源域名） */
export function webVisit() {
  if (visited || typeof window === 'undefined') return;
  visited = true;
  const q = new URLSearchParams(window.location.search);
  const props: Props = {
    utm_source: q.get('utm_source') || undefined,
    utm_medium: q.get('utm_medium') || undefined,
    utm_campaign: q.get('utm_campaign') || undefined,
    gdt_vid: q.get('gdt_vid') || q.get('qz_gdt') || undefined,
    click_id: q.get('click_id') || q.get('clickid') || undefined,
    referrer: document.referrer && !document.referrer.startsWith(window.location.origin) ? document.referrer : undefined,
    host: window.location.host,
    path: window.location.pathname,
  };
  track('web_visit', props);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      for (const p of Array.from(pageStart.keys())) pageLeave(p);
      void flush(true);
    }
  });
}
