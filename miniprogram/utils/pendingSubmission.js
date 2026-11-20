// Only the random request key and account identity are stored; no audio, lyrics or token.
const KEY = 'hum2_pending_submission_v1';
function get() {
  try {
    const value = wx.getStorageSync(KEY);
    return value && typeof value.key === 'string' && typeof value.userId === 'string' ? value : null;
  } catch (e) { return null; }
}
function remember(key, userId) {
  if (!key || !userId) return false;
  try {
    wx.setStorageSync(KEY, { key, userId, startedAt: Date.now() });
    const stored = get();
    return !!stored && stored.key === key && stored.userId === userId;
  } catch (e) { return false; }
}
function clear(key) {
  try {
    const stored = get();
    if (stored && stored.key === key) wx.removeStorageSync(KEY);
  } catch (e) { /* leave the recovery entry in place if storage is unavailable */ }
}
module.exports = { get, remember, clear };
