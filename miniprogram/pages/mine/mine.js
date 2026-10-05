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
    payingSku: '',
    packages: [
      {
        sku: 'credits_7_tier1',
        title: '七次灵感包',
        credits: 7,
        price: '12.9',
        note: '7 次创作 · 每次交付 A/B 两首',
        unitPrice: '约 ¥1.84 / 次',
        tag: '适合先玩一阵',
      },
      {
        sku: 'credits_31_tier2',
        title: '灵感畅玩包',
        credits: 31,
        price: '39.9',
        note: '31 次创作 · 每次交付 A/B 两首',
        unitPrice: '约 ¥1.29 / 次',
        tag: '常玩更合适',
      },
    ],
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
        total: Number(acc.data.totalGenerated) || 0,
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
    wx.showLoading({ title: '准备微信支付' });

    try {
      const session = await api.ensureSession();
      if (!session.ok) {
        throw new Error(session.error || '微信登录失败');
      }

      const before = Number(this.data.remaining) || 0;
      const order = await api.createWxpayOrder(sku);
      if (!order.ok || !order.data || !order.data.payParams) {
        throw new Error(order.error || '创建支付订单失败');
      }

      wx.hideLoading();
      const pay = order.data.payParams;
      const paid = await new Promise((resolve) => {
        wx.requestPayment({
          timeStamp: pay.timeStamp,
          nonceStr: pay.nonceStr,
          package: pay.package,
          signType: pay.signType || 'RSA',
          paySign: pay.paySign,
          success: () => resolve(true),
          fail: (err) => {
            const msg = String((err && err.errMsg) || '');
            if (msg.indexOf('cancel') < 0) {
              wx.showToast({ title: '支付未完成', icon: 'none' });
            }
            resolve(false);
          },
        });
      });

      if (!paid) return;

      wx.showLoading({ title: '确认到账' });
      const credited = await this._waitForCredit(before, 8);
      wx.hideLoading();

      if (credited) {
        wx.showToast({ title: '已到账', icon: 'success' });
      } else {
        wx.showModal({
          title: '支付已完成',
          content: '微信已返回支付成功，额度可能因回调延迟稍后到账。请稍后重新打开本页查看。',
          showCancel: false,
        });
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

  async _waitForCredit(before, attempts) {
    const total = Math.max(1, Number(attempts) || 1);
    for (let i = 0; i < total; i++) {
      const acc = await api.getAccount();
      if (acc.ok && acc.data) {
        const remaining = Number(acc.data.remaining) || 0;
        if (remaining > before) {
          this.setData({
            remaining,
            total: Number(acc.data.totalGenerated) || this.data.total,
          });
          return true;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
    return false;
  },

  copyIcp() {
    if (!this.data.icp) return;
    wx.setClipboardData({ data: this.data.icp });
  },

  goPrivacy() {
    wx.navigateTo({ url: '/pages/privacy/privacy' });
  },
});
