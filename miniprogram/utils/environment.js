// 手机开发版、体验版、正式版都走真实 HTTPS；只有工具本地开发走 loopback。
function envVersion() {
  try {
    return wx.getAccountInfoSync().miniProgram.envVersion || 'release';
  } catch (e) {
    return 'release';
  }
}

function isLocalDevelopment() {
  if (envVersion() !== 'develop') return false;
  try {
    const info = typeof wx.getDeviceInfo === 'function'
      ? wx.getDeviceInfo()
      : wx.getSystemInfoSync();
    return info.platform === 'devtools';
  } catch (e) {
    return false;
  }
}

function baseUrl() {
  return isLocalDevelopment() ? 'http://127.0.0.1:8787' : 'https://hum2.cn';
}

function allowAnonymousDeviceSession() {
  const version = envVersion();
  // 开发版/体验版允许设备会话兜底，保证真机联调不中断；正式版仍必须走微信登录。
  return isLocalDevelopment() || version === 'develop' || version === 'trial';
}

module.exports = { baseUrl, allowAnonymousDeviceSession };
