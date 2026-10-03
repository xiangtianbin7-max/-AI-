Page({
  data: {},

  clearAll() {
    wx.showModal({
      title: '确认清空',
      content: '将立即清空本机缓存、录音记录与个人作品（服务器上的分享链接不受影响）。此操作不可恢复。',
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
