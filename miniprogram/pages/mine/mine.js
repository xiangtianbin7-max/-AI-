const api = require('../../utils/api.js');

/**
 * ⚠️ iOS 虚拟支付是「一票否决」级红线：
 *    在 iOS 上连购买按钮、连价格都不能展示 —— 不是「不能支付」，是「不能出现」。
 *    所以这里不是灰掉按钮，而是整个充值区块不渲染。
 *    安卓/开发者工具上照常展示。
 */
function isIOS() {
  try {
    const si = wx.getSystemInfoSync();
    return /ios/i.test(si.platform || '') || /iOS/.test(si.system || '');
  } catch (e) {
    return false;
  }
}

Page({
  data: {
    loading: true,
    remaining: 0,
    total: 0,
    // 充值是否可展示：iOS 上必须为 false（不渲染，而不是禁用）
    canShowPurchase: false,
    wxpayReady: false,
    // 额度变动明细（账单），对齐网页 CreditsPage 的 getLedger
    ledger: [],
    // 合规信息（提审与备案要求：页脚必须可查）
    icp: '',
    aiProviders: [
      '词曲生成：昆仑万维 Mureka（网信算备 110108604314601240075）',
      '声音理解：通义千问 Qwen-Omni（网信算备 330110507206401230035）',
      '歌词创作：DeepSeek（网信算备 110108970550101240011）',
    ],
  },

  onShow() {
    this.setData({ canShowPurchase: !isIOS() });
    this._load();
  },

  async _load() {
    this.setData({ loading: true });
    const [acc, pay, ledger] = await Promise.all([
      api.getAccount(),
      api.request({ path: '/wxpay/status' }),
      api.getLedger(100),
    ]);
    if (acc.ok && acc.data) {
      this.setData({
        remaining: Number(acc.data.remaining) || 0,
        total: Number(acc.data.total) || 0,
      });
    }
    const entries = (ledger.ok && ledger.data && ledger.data.entries) || [];
    const fmtEntries = entries.map((e) => ({
      id: e.id,
      reason: e.reason || '额度变动',
      amount: Number(e.delta) || 0,
      createdText: this._fmtAt(e.at),
    }));
    this.setData({
      ledger: fmtEntries,
      wxpayReady: !!(pay.ok && pay.data && pay.data.configured),
      loading: false,
    });
  },

  _fmtAt(at) {
    if (!at) return '';
    try {
      const d = new Date(at);
      const p = (n) => (n < 10 ? '0' + n : '' + n);
      return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    } catch (e) {
      return '';
    }
  },

  goBuy() {
    // 真机支付需要后端 /api/v1/wxpay/order 返回 prepay 参数再调 wx.requestPayment。
    // 内测阶段后端可能未配置商户号，这里如实告知，不假装能付。
    if (!this.data.wxpayReady) {
      wx.showModal({
        title: '暂未开通',
        content: '支付通道还在配置中。内测期间额度由运营直接发放。',
        showCancel: false,
      });
      return;
    }
    wx.showToast({ title: '支付链路待联调', icon: 'none' });
  },

  copyIcp() {
    if (!this.data.icp) return;
    wx.setClipboardData({ data: this.data.icp });
  },

  goPrivacy() {
    wx.navigateTo({ url: '/pages/privacy/privacy' });
  },
});
