/**
 * 短视频素材照片：用户可以在「生成中」等待时先从相册挑好，
 * 歌做好后在「做成短视频」页直接使用。
 *
 * ⚠️ 只保存微信给的本地临时路径，不上传、不进作品库；
 *    临时文件可能被微信清理，使用方需要用 wx.getImageInfo 校验后再用。
 */
const PREFIX = 'hum2_mv_photos_';
const MAX = 9;

function key(jobId) {
  return PREFIX + String(jobId || '');
}

function appData() {
  try {
    const app = typeof getApp === 'function' ? getApp() : null;
    return app && app.globalData ? app.globalData : null;
  } catch (e) {
    return null;
  }
}

function get(jobId) {
  if (!jobId) return [];
  const g = appData();
  if (g && g.mvPhotos && g.mvPhotos.jobId === jobId && Array.isArray(g.mvPhotos.paths)) {
    return g.mvPhotos.paths.slice(0, MAX);
  }
  try {
    const stored = wx.getStorageSync(key(jobId));
    return Array.isArray(stored) ? stored.filter(Boolean).slice(0, MAX) : [];
  } catch (e) {
    return [];
  }
}

function set(jobId, paths) {
  if (!jobId) return [];
  const list = (Array.isArray(paths) ? paths : []).filter(Boolean).slice(0, MAX);
  const g = appData();
  if (g) g.mvPhotos = { jobId, paths: list };
  try {
    if (list.length) wx.setStorageSync(key(jobId), list);
    else wx.removeStorageSync(key(jobId));
  } catch (e) { /* 内存里的一份仍可用 */ }
  return list;
}

module.exports = { get, set, MAX };
