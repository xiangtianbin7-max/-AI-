const api = require('./utils/api.js');
const session = require('./utils/session.js');

App({
  globalData: {
    // 当前正在推进的创作（用于生成页与作品库之间的衔接）
    pendingJobId: '',
    // 微信登录是否可用；体验版联调允许设备会话兜底，正式版仍要求真实微信身份。
    wxLoginReady: false,
    // 微信隐私接口被调用时暂存 resolve；同一时刻可能有多个能力等待授权。
    privacyResolvers: [],
    privacyPageOpening: false,
  },

  onLaunch() {
    this._registerPrivacyAuthorization();
    // 先把 deviceId 落下来，后续所有请求都带它
    session.getDeviceId();
    // 会话不阻塞首屏；正式功能请求会自行 await/401 重签。
    api
      .ensureSession()
      .then((r) => {
        this.globalData.wxLoginReady = !!(r && r.ok && r.data && r.data.userId);
      })
      .catch(() => {});
  },

  onShow(options) {
    let scene = '';
    try { scene = decodeURIComponent(options && options.query && options.query.scene || ''); } catch (e) { return; }
    if (!/^sy_[a-f0-9]{24}$/.test(scene) || this._confirmingSync === scene) return;
    this._confirmingSync = scene;
    wx.showModal({
      title: '登录电脑网页版',
      content: '确认后，该电脑可以查看你的作品和创作额度，并使用你的账号。请仅确认你本人正在操作的电脑。',
      confirmText: '确认登录',
      success: async (r) => {
        if (!r.confirm) return;
        const login = await api.ensureSession();
        if (!login.ok) return wx.showToast({ title: '请先完成微信登录', icon: 'none' });
        const result = await api.authRequest({ method: 'POST', path: '/sync/' + scene.slice(3) + '/approve' });
        wx.showToast({ title: result.ok ? '已确认，请回电脑查看' : (result.error || '二维码已过期，请刷新'), icon: 'none' });
      },
      complete: () => { this._confirmingSync = ''; },
    });
  },

  _registerPrivacyAuthorization() {
    if (!wx.onNeedPrivacyAuthorization) return;
    wx.onNeedPrivacyAuthorization((resolve, eventInfo) => {
      this.globalData.privacyResolvers.push(resolve);
      this.globalData.privacyReferrer = String((eventInfo && eventInfo.referrer) || '');

      const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
      const top = pages[pages.length - 1];
      if (top && top.route === 'pages/privacy/privacy') {
        if (typeof top.enableAuthorizationMode === 'function') top.enableAuthorizationMode();
        return;
      }
      if (this.globalData.privacyPageOpening) return;
      this.globalData.privacyPageOpening = true;
      wx.navigateTo({
        url: '/pages/privacy/privacy?authorize=1',
        complete: () => { this.globalData.privacyPageOpening = false; },
        fail: () => { this.finishPrivacyAuthorization(false); },
      });
    });
  },

  /** 由隐私页的标准授权按钮调用，使等待中的录音/相册/相机能力继续或结束。 */
  finishPrivacyAuthorization(agreed, buttonId) {
    const pending = this.globalData.privacyResolvers.splice(0);
    for (const resolve of pending) {
      try {
        resolve(agreed
          ? { event: 'agree', buttonId: buttonId || 'privacy-agree-btn' }
          : { event: 'disagree' });
      } catch (e) { /* 某个已失效回调不影响其他等待能力 */ }
    }
  },

  onError(err) {
    // 小程序没有服务端日志采集，至少把崩溃留在控制台便于内测复盘。
    // ⚠️ 只记错误本身，绝不记音频 / 歌词内容。
    console.error('[mp] 运行时错误', err);
  },
});
