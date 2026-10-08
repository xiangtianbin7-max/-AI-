const voiceConsent = require('../../utils/voiceConsent.js');

Page({
  data: {
    checked: false,
    alreadyAgreed: false,
    showDetails: false,
    version: voiceConsent.AGREEMENT_VERSION,
  },

  onShow() {
    const agreed = voiceConsent.has();
    this.setData({ alreadyAgreed: agreed, checked: agreed });
  },

  onCheck(e) {
    const values = (e && e.detail && e.detail.value) || [];
    this.setData({ checked: values.indexOf('agree') >= 0 });
  },

  toggleDetails() {
    this.setData({ showDetails: !this.data.showDetails });
  },

  agree() {
    if (!this.data.checked) {
      wx.showToast({ title: '请先勾选同意', icon: 'none' });
      return;
    }
    try {
      voiceConsent.grant();
    } catch (e) {
      wx.showModal({
        title: '授权状态保存失败',
        content: '请检查微信存储权限后重试。当前不会启动录音或上传声音。',
        showCancel: false,
      });
      return;
    }
    wx.showToast({ title: '已允许使用麦克风', icon: 'success' });
    setTimeout(() => {
      wx.navigateBack({ fail: () => wx.reLaunch({ url: '/pages/index/index' }) });
    }, 500);
  },

  revoke() {
    wx.showModal({
      title: '撤回声纹授权',
      content: '撤回后将无法继续录音创作。未使用的临时录音最迟在 6 小时内自动删除；已提交创作的原始录音在处理完成后立即删除。',
      confirmText: '确认撤回',
      confirmColor: '#E53935',
      success: (r) => {
        if (!r.confirm) return;
        voiceConsent.revoke();
        this.setData({ alreadyAgreed: false, checked: false });
        wx.showToast({ title: '已撤回授权', icon: 'success' });
      },
    });
  },

  disagree() {
    wx.navigateBack({ fail: () => wx.reLaunch({ url: '/pages/index/index' }) });
  },
});
