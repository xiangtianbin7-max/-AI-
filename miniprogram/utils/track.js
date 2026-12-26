/**
 * 行为采集（经营分析用）
 *
 * 只记「做了什么」：从哪个入口进来、在首页停了多久、按没按录音键、有没有分享、做没做 MV。
 * 不记内容：不传音频、歌词、昵称、手机号。服务端还会再按白名单裁剪一遍（server/store/analyticsStore.js）。
 *
 * 发送策略：攒批（最多 20 条或 8 秒）一次 POST /api/v1/events；小程序切后台时立即发，
 * 发不出去的留在本地，下次打开再补发（最多保留 200 条，防止无限堆积）。
 * 任何失败都静默：统计永远不能影响用户正常使用。
 */

const api = require('./api.js');
const session = require('./session.js');

const QUEUE_KEY = 'hum2song_track_queue';
const MAX_QUEUE = 200;
const BATCH = 20;
const FLUSH_DELAY = 8000;

let queue = null;
let timer = null;
let flushing = false;
let sessionId = '';
const pageEnter = {};

function rid() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function loadQueue() {
  if (queue) return queue;
  try {
    const saved = wx.getStorageSync(QUEUE_KEY);
    queue = Array.isArray(saved) ? saved.slice(-MAX_QUEUE) : [];
  } catch (e) {
    queue = [];
  }
  return queue;
}

function persist() {
  try { wx.setStorageSync(QUEUE_KEY, (queue || []).slice(-MAX_QUEUE)); } catch (e) { /* 存储满了就放弃 */ }
}

/** 每次冷启动 / 从后台回来超过 30 分钟算一个新会话 */
function newSession() {
  sessionId = rid();
  return sessionId;
}

function currentSession() {
  return sessionId || newSession();
}

function track(event, props, extra) {
  try {
    const q = loadQueue();
    const item = { e: event, t: Date.now(), s: currentSession() };
    if (props && typeof props === 'object') item.p = props;
    if (extra && extra.page) item.pg = extra.page;
    if (extra && typeof extra.dur === 'number') item.d = Math.round(extra.dur);
    q.push(item);
    if (q.length > MAX_QUEUE) q.splice(0, q.length - MAX_QUEUE);
    if (q.length >= BATCH) flush();
    else schedule();
  } catch (e) { /* 统计不影响主流程 */ }
}

function schedule() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    flush();
  }, FLUSH_DELAY);
}

function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  const q = loadQueue();
  if (flushing || !q.length) { persist(); return; }
  flushing = true;
  const batch = q.splice(0, 50);
  persist();
  api.request({
    method: 'POST',
    path: '/events',
    data: { anonId: session.getDeviceId(), platform: 'mp', events: batch },
    timeout: 8000,
  }).then((r) => {
    flushing = false;
    // 网络失败 / 5xx：放回队首，下次再发；4xx（数据本身有问题）直接丢弃
    if (!r || (!r.ok && (r.status === 0 || r.status >= 500 || r.status === 429))) {
      loadQueue().unshift(...batch);
      persist();
      return;
    }
    if (loadQueue().length) schedule();
  }).catch(() => {
    flushing = false;
    loadQueue().unshift(...batch);
    persist();
  });
}

/** 启动 / 回到前台：记录入口（场景值 + 广告 / 自有参数） */
function launch(options) {
  const o = options || {};
  const q = o.query || {};
  const p = { scene: Number(o.scene) || 0, hasShareToken: !!q.shareToken, path: String(o.path || '').replace(/^pages\//, '').slice(0, 32) };
  ['ch', 'gdt_vid', 'weixinadinfo', 'utm_source', 'utm_medium', 'utm_campaign'].forEach((k) => {
    if (q[k]) p[k] = String(q[k]).slice(0, 64);
  });
  track('app_launch', p);
}

/** 页面停留：onShow 调 enter，onHide / onUnload 调 leave */
function enter(page) {
  pageEnter[page] = Date.now();
  track('page_view', { page }, { page });
}

function leave(page) {
  const t = pageEnter[page];
  if (!t) return;
  delete pageEnter[page];
  track('page_leave', { page }, { page, dur: Date.now() - t });
}

module.exports = { track, flush, launch, enter, leave, newSession };
