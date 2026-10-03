/**
 * 身份与会话
 *
 * ⚠️ 设计与网页版 H5 完全一致（同一套接入层），只有「拿 code 的方式」不同：
 *    H5         → 没有 wx.login，退化成纯 deviceId 匿名会话
 *    小程序      → wx.login() 取 code，后端换成 openid，进而认出「同一个人」
 *
 * 为什么不能只靠 deviceId：它只是客户端生成的一串随机字符，谁都能改，
 * 改一下就能读别人的作品、花别人的额度。所以身份以服务端签发的 token 为准，
 * token 放在 Authorization 头里 —— 顺带避免身份被网关访问日志明文记录。
 */

const DEVICE_KEY = 'hum2song_device_id';
const TOKEN_KEY = 'hum2song_session_token';
const USER_KEY = 'hum2song_user_id';

function randomId() {
  // 不用 crypto（小程序无），够随机即可：时间戳 + 长随机串
  return `d_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

function getDeviceId() {
  let id = wx.getStorageSync(DEVICE_KEY);
  if (!id) {
    id = randomId();
    wx.setStorageSync(DEVICE_KEY, id);
  }
  return id;
}

function getToken() {
  return wx.getStorageSync(TOKEN_KEY) || '';
}

function setSession(token, userId) {
  if (token) wx.setStorageSync(TOKEN_KEY, token);
  if (userId) wx.setStorageSync(USER_KEY, userId);
}

function getUserId() {
  return wx.getStorageSync(USER_KEY) || '';
}

function clearSession() {
  wx.removeStorageSync(TOKEN_KEY);
  wx.removeStorageSync(USER_KEY);
}

module.exports = {
  getDeviceId,
  getToken,
  getUserId,
  setSession,
  clearSession,
};
