// 声纹/声音敏感信息的单独同意状态。
//
// 这份状态与微信的 scope.record 权限是两回事：
//   1) 先由用户阅读并明确同意《声纹信息单独授权协议》；
//   2) 再由微信系统询问麦克风权限；
// 任一环节不同意，都不得开始录音或上传声音。

const STORAGE_KEY = 'hum2.voiceConsent.v1';
const AGREEMENT_VERSION = '2026-10-07';

function get() {
  try {
    const value = wx.getStorageSync(STORAGE_KEY);
    if (!value || typeof value !== 'object') return null;
    return value;
  } catch (e) {
    return null;
  }
}

function has() {
  const value = get();
  return !!(
    value &&
    value.agreed === true &&
    value.version === AGREEMENT_VERSION &&
    Number(value.agreedAt) > 0
  );
}

function grant() {
  const value = {
    agreed: true,
    version: AGREEMENT_VERSION,
    agreedAt: Date.now(),
  };
  wx.setStorageSync(STORAGE_KEY, value);
  return value;
}

function revoke() {
  try {
    wx.removeStorageSync(STORAGE_KEY);
  } catch (e) { /* 存储不可用时按未授权处理 */ }
}

module.exports = {
  STORAGE_KEY,
  AGREEMENT_VERSION,
  get,
  has,
  grant,
  revoke,
};
