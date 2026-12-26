const api = require('../../utils/api.js');
const purchase = require('../../utils/purchase.js');

/**
 * 虚拟支付未配置完成时，iOS 不展示旧版 JSAPI 购买入口；
 * 微信虚拟支付配置完成后，iOS 与其他设备统一展示原版套餐页面。
 * 支付流程本身在 utils/purchase.js（首页「次数用完」面板共用）。
 */
function canShowPurchase() {
  return !purchase.isIOS();
}

Page({
  data: {
    loading: true,
    remaining: 0,
    total: 0,
    trial: false,
    // 充值是否可展示：iOS 仅在微信虚拟支付配置完成后开启。
    canShowPurchase: false,
    wxpayReady: false,
    paymentMode: '',
    payingSku: '',
    packages: purchase.PACKAGES.slice(),
    // 额度变动明细（账单），对齐网页 CreditsPage 的 getLedger
    ledger: [],
    // 合规信息（提审与备案要求：页脚必须可查）
    icp: '苏ICP备2026073986号-1X',
    aiProviders: [
      '音乐生成：Suno V6-Wild（主线路）/ Mureka（备用线路）',
      '声音理解：Qwen Omni',
      '歌词扩写：DeepSeek',
    ],
  },

  onShow() {
    this.setData({ canShowPurchase: canShowPurchase() });
    this._load();
  },

  // 大标题滚出屏幕后，把标题放回导航栏
  onPageScroll(e) {
    const titled = e.scrollTop > 56;
    if (titled === this._navTitled) return;
    this._navTitled = titled;
    if (wx.setNavigationBarTitle) wx.setNavigationBarTitle({ title: titled ? '创作额度' : '' });
  },

  goCreate() {
    wx.switchTab({ url: '/pages/index/index' });
  },

  async _load() {
    this.setData({ loading: true });
    const [acc, payStatus, ledger] = await Promise.all([
      api.getAccount(),
      purchase.loadPayStatus(),
      api.getLedger(100),
    ]);
    if (acc.ok && acc.data) {
      const remaining = Number(acc.data.remaining) || 0;
      this.setData({
        remaining,
        total: Number(acc.data.totalGenerated) || 0,
        trial: Boolean(acc.data.trialAvailable),
      });
      if (remaining > 0 && wx.setTabBarBadge) {
        wx.setTabBarBadge({ index: 2, text: String(Math.min(99, remaining)) });
      } else if (wx.removeTabBarBadge) {
        wx.removeTabBarBadge({ index: 2 });
      }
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
      canShowPurchase: payStatus.canShowPurchase,
      wxpayReady: payStatus.wxpayReady,
      paymentMode: payStatus.paymentMode,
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

  async goBuy(e) {
    if (this.data.payingSku) return;
    if (!this.data.wxpayReady) {
      wx.showModal({
        title: '暂未开通',
        content: '支付通道还在配置中。内测期间额度由运营直接发放。',
        showCancel: false,
      });
      return;
    }

    const sku = String(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.sku || '');
    const pkg = this.data.packages.find((x) => x.sku === sku);
    if (!pkg) {
      wx.showToast({ title: '套餐不存在', icon: 'none' });
      return;
    }

    this.setData({ payingSku: sku });
    const before = Number(this.data.remaining) || 0;

    try {
      const r = await purchase.buy(sku, {
        paymentMode: this.data.paymentMode,
        before,
        onStage: (stage) => {
          if (stage === 'ordering') wx.showLoading({ title: '准备微信支付' });
          else if (stage === 'paying') wx.hideLoading();
          else if (stage === 'crediting') wx.showLoading({ title: '额度入账中' });
        },
      });
      wx.hideLoading();

      if (!r.ok) {
        if (r.cancelled) return;
        if (r.phase === 'pay') {
          wx.showModal({
            title: '支付未能发起',
            content: `${r.message}。请检查微信版本、网络和支付权限后重试。`,
            showCancel: false,
          });
        } else {
          wx.showModal({ title: '暂时无法支付', content: String(r.message || '支付失败'), showCancel: false });
        }
        return;
      }

      if (r.credited) {
        this.setData({ remaining: r.remaining, total: r.totalGenerated || this.data.total });
        wx.showModal({
          title: '充值成功，额度已到账',
          content: `已增加 ${pkg.credits} 次创作额度，现在就可以继续生成歌曲，无需退出或重新登录。`,
          confirmText: '立即创作',
          cancelText: '留在本页',
          success: (m) => { if (m.confirm) wx.switchTab({ url: '/pages/index/index' }); },
        });
      } else {
        wx.showModal({
          title: '支付已完成，正在确认',
          content: '本页会继续自动刷新额度，无需退出或重新登录。若微信回调稍有延迟，到账后即可直接创作。',
          showCancel: false,
        });
        this._watchCredit(before, r.outTradeNo, 30);
      }
      await this._load();
    } catch (err) {
      wx.hideLoading();
      wx.showModal({
        title: '暂时无法支付',
        content: String((err && err.message) || err || '支付失败'),
        showCancel: false,
      });
    } finally {
      this.setData({ payingSku: '' });
    }
  },

  _watchCredit(before, outTradeNo, remainingChecks) {
    if (this._creditTimer) clearTimeout(this._creditTimer);
    const left = Math.max(0, Number(remainingChecks) || 0);
    if (!left) return;
    this._creditTimer = setTimeout(async () => {
      const { credited } = await purchase.waitForCredit(before, outTradeNo, 1, this.data.paymentMode);
      if (credited) {
        this._creditTimer = null;
        await this._load();
        wx.showToast({ title: '额度已到账，可立即创作', icon: 'success' });
        return;
      }
      this._watchCredit(before, outTradeNo, left - 1);
    }, 2000);
  },

  onUnload() {
    if (this._creditTimer) clearTimeout(this._creditTimer);
    this._creditTimer = null;
  },

  copyIcp() {
    if (!this.data.icp) return;
    wx.setClipboardData({ data: this.data.icp });
  },

  goPrivacy() {
    wx.navigateTo({ url: '/pages/privacy/privacy' });
  },

  goOrders() {
    wx.navigateTo({ url: '/pages/orders/orders' });
  },
});
