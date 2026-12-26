/**
 * 分享回流（2026-12-26）：好友从别人的歌进来，记住「来源歌曲」7 天。
 * 好友自己做歌时把来源 jobId 带给服务端，作者在「我的作品」里能看到「几位朋友也做了一首」。
 * 只存 jobId 和时间，不存任何人的信息；不发奖励（微信规范不允许以奖励诱导分享）。
 */
const KEY = 'hum2_share_ref_v1';
const REPLY_KEY = 'hum2_reply_jobs_v1';
const TTL_MS = 7 * 24 * 3600 * 1000;
const SCENE_RE = /^s=([0-9A-Za-z]{10})$/;

/** 好友打开了某首歌（扫码或点卡片） */
function remember(jobId, side) {
  if (!jobId) return;
  try {
    wx.setStorageSync(KEY, { jobId: String(jobId), side: Number(side) === 1 ? 1 : 0, at: Date.now() });
  } catch (e) { /* 存不下就不统计 */ }
}

/** 7 天内最近一次听的别人的歌；没有返回 null */
function current() {
  try {
    const r = wx.getStorageSync(KEY);
    if (r && r.jobId && Date.now() - Number(r.at || 0) < TTL_MS) return r;
  } catch (e) { /* ignore */ }
  return null;
}

/** 做歌提交成功：来源只算一次，并记下「这首是回给朋友的」 */
function consume(newJobId) {
  const r = current();
  if (!r || !newJobId) return;
  try {
    wx.removeStorageSync(KEY);
    const map = wx.getStorageSync(REPLY_KEY) || {};
    map[String(newJobId)] = r.jobId;
    const keys = Object.keys(map);
    if (keys.length > 30) keys.slice(0, keys.length - 30).forEach((k) => { delete map[k]; });
    wx.setStorageSync(REPLY_KEY, map);
  } catch (e) { /* ignore */ }
}

/** 这首歌是不是听了朋友的歌之后做的（分享卡片换一句标题） */
function isReply(jobId) {
  try {
    const map = wx.getStorageSync(REPLY_KEY) || {};
    return Boolean(jobId && map[String(jobId)]);
  } catch (e) {
    return false;
  }
}

/** 海报小程序码进来：scene = "s=<10 位短码>" */
function parseScene(q) {
  const raw = q && q.scene ? decodeURIComponent(String(q.scene)) : '';
  const m = raw.match(SCENE_RE);
  return m ? m[1] : '';
}

module.exports = { remember, current, consume, isReply, parseScene };
