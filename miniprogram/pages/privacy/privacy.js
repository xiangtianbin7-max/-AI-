Page({
  data: {},

  goWorks() {
    wx.switchTab({ url: '/pages/works/works' });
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
