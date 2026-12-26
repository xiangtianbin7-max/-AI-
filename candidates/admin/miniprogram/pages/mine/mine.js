const api = require('../../utils/api.js');
const analytics = require('../../utils/analytics.js');

/**
 * 虚拟支付未配置完成时，iOS 不展示旧版 JSAPI 购买入口；
 * 微信虚拟支付配置完成后，iOS 与其他设备统一展示原版套餐页面。
 */
function isIOS() {
  try {
    const si = wx.getSystemInfoSync();
    return /ios/i.test(si.platform || '') || /iOS/.test(si.system || '');
  } catch (e) {
    return false;
  }
}

function canShowPurchase() {
  return !isIOS();
}

Page({
  data: {
    loading: true,
    remaining: 0,
    total: 0,
    // 充值是否可展示：iOS 仅在微信虚拟支付配置完成后开启。
    canShowPurchase: false,
    wxpayReady: false,
    paymentMode: '',
    payingSku: '',
    packages: [
      {
        sku: 'credits_7_tier1',
        title: '七次灵感包',
        credits: 7,
        price: '12.9',
        originalPrice: '20.0',
        note: '7 次创作 · 每次交付 A/B 两首',
        unitPrice: '约 ¥1.84 / 次',
        maxSongs: 14,
        tag: '',
      },
      {
        sku: 'credits_31_tier2',
        title: '灵感畅玩包',
        credits: 31,
        price: '39.9',
        originalPrice: '58.0',
        note: '31 次创作 · 每次交付 A/B 两首',
        unitPrice: '约 ¥1.29 / 次',
        maxSongs: 62,
        tag: '强烈推荐 · 每次A/B两首',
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
    analytics.pageShow('mine', this);
    this.setData({ canShowPurchase: canShowPurchase() });
    this._load();
  },

  onHide() { analytics.pageHide('mine', this); },

  async _load() {
    this._analyticsRemaining = null;
    this.setData({ loading: true });
    const [acc, pay, virtualPay, ledger] = await Promise.all([
      api.getAccount(),
      api.request({ path: '/wxpay/status' }),
      api.request({ path: '/virtualpay/status' }),
      api.getLedger(100),
    ]);
    if (acc.ok && acc.data) {
      const observed = Number(acc.data.remaining);
      this._analyticsRemaining = acc.data.remaining != null && Number.isInteger(observed) && observed >= 0 ? observed : null;
      const remaining = Number(acc.data.remaining) || 0;
      this.setData({
        remaining,
        total: Number(acc.data.totalGenerated) || 0,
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
    const virtualReady = !!(virtualPay.ok && virtualPay.data && virtualPay.data.configured);
    const jsapiReady = !!(pay.ok && pay.data && pay.data.configured);
    this.setData({
      ledger: fmtEntries,
      canShowPurchase: virtualReady || !isIOS(),
      wxpayReady: virtualReady || jsapiReady,
      paymentMode: virtualReady ? 'virtual' : 'jsapi',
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
    analytics.send('pay_attempt', { page: 'mine', sku, remaining: this._analyticsRemaining == null ? undefined : this._analyticsRemaining });
    wx.showLoading({ title: '准备微信支付' });

    try {
      const session = await api.ensureSession();
      if (!session.ok) {
        throw new Error(session.error || '微信登录失败');
      }

      const before = Number(this.data.remaining) || 0;
      const useVirtualPay = this.data.paymentMode === 'virtual';
      let order;
      if (useVirtualPay) {
        const code = await this._freshWxLoginCode();
        order = await api.createVirtualPayOrder(sku, code);
      } else {
        order = await api.createWxpayOrder(sku);
      }
      if (!order.ok || !order.data || !order.data.payParams) {
        throw new Error(order.error || '创建支付订单失败');
      }

      wx.hideLoading();
      const pay = order.data.payParams;
      const paid = useVirtualPay
        ? await this._requestVirtualPayment(pay)
        : await this._requestJsapiPayment(pay);

      if (!paid.ok) {
        analytics.send(paid.cancelled ? 'pay_cancel' : 'pay_error', { page: 'mine', sku });
        if (!paid.cancelled) {
          wx.showModal({
            title: '支付未能发起',
            content: `${paid.message}。请检查微信版本、网络和支付权限后重试。`,
            showCancel: false,
          });
        }
        return;
      }

      wx.showLoading({ title: '额度入账中' });
      // 支付成功后主动向微信查单；查到 SUCCESS 时服务端立即幂等入账，
      // 不再只等异步回调，也不要求用户退出或重新登录。
      const queryOrderNo = order.data.outTradeNo;
      const credited = await this._waitForCredit(before, queryOrderNo, 30);
      wx.hideLoading();

      if (credited) {
        wx.showModal({
          title: '充值成功，额度已到账',
          content: `已增加 ${pkg.credits} 次创作额度，现在就可以继续生成歌曲，无需退出或重新登录。`,
          confirmText: '立即创作',
          cancelText: '留在本页',
          success: (r) => { if (r.confirm) wx.switchTab({ url: '/pages/index/index' }); },
        });
      } else {
        wx.showModal({
          title: '支付已完成，正在确认',
          content: '本页会继续自动刷新额度，无需退出或重新登录。若微信回调稍有延迟，到账后即可直接创作。',
          showCancel: false,
        });
        this._watchCredit(before, queryOrderNo, 30);
      }
      await this._load();
    } catch (err) {
      analytics.send('pay_error', { page: 'mine', sku });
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

  _freshWxLoginCode() {
    return new Promise((resolve, reject) => {
      wx.login({
        success: (r) => r && r.code ? resolve(r.code) : reject(new Error('未取得微信支付登录凭据')),
        fail: () => reject(new Error('微信登录失败，请稍后重试')),
      });
    });
  },

  _requestVirtualPayment(pay) {
    return new Promise((resolve) => {
      if (typeof wx.requestVirtualPayment !== 'function') {
        resolve({ ok: false, message: '当前微信版本不支持虚拟支付，请升级微信后重试' });
        return;
      }
      wx.requestVirtualPayment({
        signData: String(pay.signData || ''),
        paySig: String(pay.paySig || ''),
        signature: String(pay.signature || ''),
        mode: 'short_series_goods',
        success: () => resolve({ ok: true }),
        fail: (err) => {
          const msg = String((err && err.errMsg) || '');
          resolve({
            ok: false,
            cancelled: msg.indexOf('cancel') >= 0,
            message: msg || `虚拟支付面板未能打开（${Number(err && err.errCode) || 0}）`,
          });
        },
      });
    });
  },

  _requestJsapiPayment(pay) {
    return new Promise((resolve) => {
      if (!wx.canIUse || !wx.canIUse('requestPayment')) {
        resolve({ ok: false, message: '当前微信版本不支持小程序支付，请升级微信后重试' });
        return;
      }
      wx.requestPayment({
        timeStamp: pay.timeStamp,
        nonceStr: pay.nonceStr,
        package: pay.package,
        signType: pay.signType || 'RSA',
        paySign: pay.paySign,
        success: () => resolve({ ok: true }),
        fail: (err) => {
          const msg = String((err && err.errMsg) || '');
          resolve({
            ok: false,
            cancelled: msg.indexOf('cancel') >= 0,
            message: msg || '微信支付面板未能打开',
          });
        },
      });
    });
  },

  async _waitForCredit(before, outTradeNo, attempts) {
    const total = Math.max(1, Number(attempts) || 1);
    for (let i = 0; i < total; i++) {
      if (outTradeNo) {
        const queryOrder = this.data.paymentMode === 'virtual'
          ? api.queryVirtualPayOrder
          : api.queryWxpayOrder;
        if (queryOrder) await queryOrder(outTradeNo).catch(() => {});
      }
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
      if (i < total - 1) await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    return false;
  },

  _watchCredit(before, outTradeNo, remainingChecks) {
    if (this._creditTimer) clearTimeout(this._creditTimer);
    const left = Math.max(0, Number(remainingChecks) || 0);
    if (!left) return;
    this._creditTimer = setTimeout(async () => {
      const credited = await this._waitForCredit(before, outTradeNo, 1);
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
