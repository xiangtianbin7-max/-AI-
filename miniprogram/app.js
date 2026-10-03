const api = require('./utils/api.js');
const session = require('./utils/session.js');

App({
  globalData: {
    // 当前正在推进的创作（用于生成页与作品库之间的衔接）
    pendingJobId: '',
    // 微信登录是否可用（后端未配 appid/secret 时为 false，功能退化为匿名但仍可用）
    wxLoginReady: false,
  },

  onLaunch() {
    // 先把 deviceId 落下来，后续所有请求都带它
    session.getDeviceId();
    // 会话不阻塞首屏：页面自己会 await，拿不到票也能匿名用（后端 AUTH_MODE=optional）
    api
      .ensureSession()
      .then((r) => {
        this.globalData.wxLoginReady = !!(r && r.ok && r.data && r.data.userId);
      })
      .catch(() => {});
  },

  onError(err) {
    // 小程序没有服务端日志采集，至少把崩溃留在控制台便于内测复盘。
    // ⚠️ 只记错误本身，绝不记音频 / 歌词内容。
    console.error('[mp] 运行时错误', err);
  },
});
