// 基础行为观察：不记录音频、歌词、照片、输入内容或分享凭证。
// 本地只在内存维护计时；断网/后台挂起可能丢事件，统计不是完整日志。
const api = require('./api.js');
let sessionId = '';
let foregroundAt = 0;
let sequence = 0;
function id(prefix) { return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`; }
function send(type, extra = {}) {
  if (!sessionId) return;
  const payload = { eventId: id('ev'), sessionId, seq: ++sequence, type, ...extra };
  api.authRequest({ method: 'POST', path: '/analytics/event', data: payload, timeout: 5000 }).catch(() => {});
}
function visitStart(options) {
  if (foregroundAt) return;
  sessionId = id('session'); sequence = 0; foregroundAt = Date.now();
  const scene = String((options && options.scene) || '');
  const query = (options && options.query) || {};
  const campaign = String(query.campaign || '');
  send('visit_start', { scene: /^\d{1,8}$/.test(scene) ? scene : '', campaign: /^[a-zA-Z0-9_-]{1,48}$/.test(campaign) ? campaign : '' });
}
function visitEnd() {
  if (!foregroundAt) return;
  send('visit_end', { durationSec: Math.max(0, Math.floor((Date.now() - foregroundAt) / 1000)) });
  foregroundAt = 0;
}
function pageShow(page, instance) { if (!instance._analyticsPageAt) instance._analyticsPageAt = Date.now(); }
function pageHide(page, instance) {
  if (!instance._analyticsPageAt) return;
  send('page_end', { page, durationSec: Math.max(0, Math.floor((Date.now() - instance._analyticsPageAt) / 1000)) });
  instance._analyticsPageAt = 0;
}
module.exports = { visitStart, visitEnd, pageShow, pageHide, send };
