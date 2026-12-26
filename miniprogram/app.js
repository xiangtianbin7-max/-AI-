const api = require('./utils/api.js');
const session = require('./utils/session.js');
const tracker = require('./utils/track.js');

/** 切后台超过 30 分钟再回来，算一次新的访问（会话） */
const SESSION_GAP_MS = 30 * 60 * 1000;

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

  onLaunch(options) {
    this._registerPrivacyAuthorization();
    // 先把 deviceId 落下来，后续所有请求都带它
    session.getDeviceId();
    if (options?.query?.shareToken) return;
    // 会话不阻塞首屏；正式功能请求会自行 await/401 重签。
    api
      .ensureSession()
      .then((r) => {
        this.globalData.wxLoginReady = !!(r && r.ok && r.data && r.data.userId);
        // 有了登录令牌再发第一批统计，事件能直接挂到账号上
        tracker.flush();
      })
      .catch(() => {});
  },

  // 每次进入前台都带场景值：第一次打开（或隔了 30 分钟再回来）记一次「访问」，用于渠道与活跃统计
  onShow(options) {
    const now = Date.now();
    const hiddenAt = this._hiddenAt || 0;
    if (!this._visitStarted || (hiddenAt && now - hiddenAt > SESSION_GAP_MS)) {
      this._visitStarted = true;
      tracker.newSession();
      tracker.launch(options);
    }
    this._hiddenAt = 0;
  },

  onHide() {
    this._hiddenAt = Date.now();
    tracker.flush();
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
    // ⚠️ 只记错误本身，绝不记音频 / 歌词内容。
    console.error('[mp] 运行时错误', err);
    this._reportError(err);
  },

  onUnhandledRejection(res) {
    const reason = res && res.reason;
    console.error('[mp] 未处理的 Promise 拒绝', reason);
    this._reportError(reason, 'Unhandled');
  },

  /**
   * 运行时错误上报到后台「运行健康」：只发错误类型（如 TypeError）和出错页面，
   * 不发错误全文（可能带歌名、歌词片段）。同类错误每次启动最多报 5 条。
   */
  _reportError(err, fallback) {
    try {
      const text = String((err && (err.stack || err.message)) || err || '');
      const m = text.match(/([A-Za-z]+Error)/);
      const kind = (m && m[1]) || fallback || 'Error';
      const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
      const page = (pages.length && pages[pages.length - 1].route) || '';
      this._errCount = this._errCount || {};
      const k = kind + '|' + page;
      this._errCount[k] = (this._errCount[k] || 0) + 1;
      if (this._errCount[k] > 5) return;
      tracker.track('client_error', { kind, page: page.replace(/^pages\//, '').replace(/\//g, '.') });
    } catch (e) { /* 上报失败不能再抛错 */ }
  },
});
