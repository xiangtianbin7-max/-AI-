Page({
  data: {
    authorizeMode: false,
    showFullPrivacy: false,
  },

  onLoad(options) {
    this.setData({ authorizeMode: String((options && options.authorize) || '') === '1' });
  },

  enableAuthorizationMode() {
    this.setData({ authorizeMode: true, showFullPrivacy: false });
  },

  toggleFullPrivacy() {
    this.setData({ showFullPrivacy: !this.data.showFullPrivacy });
  },

  agreePrivacy() {
    this._privacyResolved = true;
    const app = getApp();
    if (app && typeof app.finishPrivacyAuthorization === 'function') {
      app.finishPrivacyAuthorization(true, 'privacy-agree-btn');
    }
    wx.navigateBack({ fail: () => wx.reLaunch({ url: '/pages/index/index' }) });
  },

  disagreePrivacy() {
    this._privacyResolved = true;
    const app = getApp();
    if (app && typeof app.finishPrivacyAuthorization === 'function') {
      app.finishPrivacyAuthorization(false);
    }
    wx.navigateBack({ fail: () => wx.reLaunch({ url: '/pages/index/index' }) });
  },

  onUnload() {
    if (!this.data.authorizeMode || this._privacyResolved) return;
    const app = getApp();
    if (app && typeof app.finishPrivacyAuthorization === 'function') {
      app.finishPrivacyAuthorization(false);
    }
  },

  goWorks() {
    wx.switchTab({ url: '/pages/works/works' });
  },

  goVoiceConsent() {
    wx.navigateTo({ url: '/pages/voice-consent/voice-consent' });
  },

  clearAll() {
    wx.showModal({
      title: '确认清空',
      content: '将清空本机缓存、临时录音与登录状态。服务器作品不会在这里删除；如需删除，请到“我的作品”操作。',
      confirmText: '确认清空',
      confirmColor: '#FF6B6B',
      success: (r) => {
        if (!r.confirm) return;
        try {
          wx.clearStorageSync();
        } catch (e) { /* 某些基础库下可能被拒绝，忽略 */ }
        wx.showToast({ title: '已清空本地数据', icon: 'success' });
        setTimeout(() => {
          // 回到首页并重新初始化会话（deviceId/token 已随缓存清除，会自动重新签发）
          wx.reLaunch({ url: '/pages/index/index' });
        }, 1200);
      },
    });
  },
});
