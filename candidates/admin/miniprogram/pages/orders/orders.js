const api = require('../../utils/api.js');
const analytics = require('../../utils/analytics.js');

const PACKAGE_NAMES = {
  credits_7_tier1: '七次灵感包',
  credits_31_tier2: '灵感畅玩包',
};

function formatAt(value) {
  if (!value) return '';
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return '';
  const p = (n) => (n < 10 ? '0' + n : String(n));
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function present(order) {
  const status = String(order.status || 'pending');
  return {
    outTradeNo: String(order.outTradeNo || ''),
    packageName: PACKAGE_NAMES[order.sku] || '创作额度包',
    credits: Math.max(0, Number(order.credits) || 0),
    amount: (Math.max(0, Number(order.amountFen) || 0) / 100).toFixed(2),
    status,
    statusText: status === 'credited' ? '已支付 · 已到账' : '待支付或确认中',
    createdText: formatAt(order.createdAt),
    paidText: formatAt(order.paidAt),
  };
}

Page({
  data: {
    loading: true,
    error: '',
    orders: [],
  },

  onShow() { analytics.pageShow('orders', this); },
  onHide() { analytics.pageHide('orders', this); },
  onUnload() { analytics.pageHide('orders', this); },
  onLoad() {
    this._load();
  },

  async onPullDownRefresh() {
    await this._load();
    if (wx.stopPullDownRefresh) wx.stopPullDownRefresh();
  },

  async _load() {
    this.setData({ loading: true, error: '' });
    const result = await api.getWxpayOrders(100);
    if (!result.ok) {
      this.setData({ loading: false, error: result.error || '订单加载失败，请下拉重试' });
      return;
    }
    const rows = (result.data && result.data.orders) || [];
    this.setData({ loading: false, orders: rows.map(present) });
  },

  copyOrderNo(e) {
    const value = String(e.currentTarget.dataset.no || '');
    if (!value) return;
    wx.setClipboardData({ data: value });
  },

  goCredits() {
    wx.switchTab({ url: '/pages/mine/mine' });
  },
});
