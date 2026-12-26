/**
 * 购买创作次数 —— 「创作额度」页和首页「次数用完」面板共用同一套支付流程。
 *
 * 流程：确认登录 → 下单（虚拟支付 / JSAPI）→ 拉起支付 → 主动查单并等额度到账。
 * 只负责支付本身，不弹任何界面文案；文案由调用方按场景决定。
 */
const api = require('./api.js');

const PACKAGES = [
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
];

function isIOS() {
  try {
    const si = wx.getSystemInfoSync();
    return /ios/i.test(si.platform || '') || /iOS/.test(si.system || '');
  } catch (e) {
    return false;
  }
}

/**
 * 支付通道状态。
 * iOS 只有微信虚拟支付配置完成后才能展示购买入口（平台规则）。
 * @returns {Promise<{canShowPurchase:boolean, wxpayReady:boolean, paymentMode:'virtual'|'jsapi'}>}
 */
async function loadPayStatus() {
  const [pay, virtualPay] = await Promise.all([
    api.request({ path: '/wxpay/status' }),
    api.request({ path: '/virtualpay/status' }),
  ]);
  const virtualReady = !!(virtualPay.ok && virtualPay.data && virtualPay.data.configured);
  const jsapiReady = !!(pay.ok && pay.data && pay.data.configured);
  return {
    canShowPurchase: virtualReady || !isIOS(),
    wxpayReady: virtualReady || jsapiReady,
    paymentMode: virtualReady ? 'virtual' : 'jsapi',
  };
}

function freshWxLoginCode() {
  return new Promise((resolve, reject) => {
    wx.login({
      success: (r) => (r && r.code ? resolve(r.code) : reject(new Error('未取得微信支付登录凭据'))),
      fail: () => reject(new Error('微信登录失败，请稍后重试')),
    });
  });
}

function requestVirtualPayment(pay) {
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
}

function requestJsapiPayment(pay) {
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
}

/**
 * 主动查单 + 读余额，直到余额超过 before。
 * @returns {Promise<{credited:boolean, remaining:number, totalGenerated:number}>}
 */
async function waitForCredit(before, outTradeNo, attempts, paymentMode) {
  const total = Math.max(1, Number(attempts) || 1);
  for (let i = 0; i < total; i++) {
    if (outTradeNo) {
      const queryOrder = paymentMode === 'virtual' ? api.queryVirtualPayOrder : api.queryWxpayOrder;
      if (queryOrder) await queryOrder(outTradeNo).catch(() => {});
    }
    const acc = await api.getAccount();
    if (acc.ok && acc.data) {
      const remaining = Number(acc.data.remaining) || 0;
      if (remaining > before) {
        return { credited: true, remaining, totalGenerated: Number(acc.data.totalGenerated) || 0 };
      }
    }
    if (i < total - 1) await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return { credited: false, remaining: before, totalGenerated: 0 };
}

/**
 * 买一个次数包。
 * @param {string} sku
 * @param {{paymentMode:'virtual'|'jsapi', before:number, onStage?:(stage:string)=>void}} opts
 *   onStage: 'ordering' | 'paying' | 'crediting'，调用方据此显示 loading
 * @returns {Promise<{ok:boolean, phase?:'order'|'pay', cancelled?:boolean, credited?:boolean, message?:string,
 *   outTradeNo?:string, remaining?:number, totalGenerated?:number, pkg?:object}>}
 */
async function buy(sku, opts = {}) {
  const pkg = PACKAGES.find((x) => x.sku === sku);
  if (!pkg) return { ok: false, message: '套餐不存在' };
  const stage = typeof opts.onStage === 'function' ? opts.onStage : () => {};
  const paymentMode = opts.paymentMode === 'virtual' ? 'virtual' : 'jsapi';
  const before = Number(opts.before) || 0;

  stage('ordering');
  const session = await api.ensureSession();
  if (!session.ok) return { ok: false, phase: 'order', message: session.error || '微信登录失败', pkg };

  let order;
  if (paymentMode === 'virtual') {
    const code = await freshWxLoginCode();
    order = await api.createVirtualPayOrder(sku, code);
  } else {
    order = await api.createWxpayOrder(sku);
  }
  if (!order.ok || !order.data || !order.data.payParams) {
    return { ok: false, phase: 'order', message: order.error || '创建支付订单失败', pkg };
  }

  stage('paying');
  const pay = order.data.payParams;
  const paid = paymentMode === 'virtual' ? await requestVirtualPayment(pay) : await requestJsapiPayment(pay);
  if (!paid.ok) return { ok: false, phase: 'pay', cancelled: !!paid.cancelled, message: paid.message, pkg };

  stage('crediting');
  // 支付成功后主动向微信查单；查到 SUCCESS 时服务端立即幂等入账，不只等异步回调。
  const outTradeNo = order.data.outTradeNo;
  const result = await waitForCredit(before, outTradeNo, 30, paymentMode);
  return { ok: true, credited: result.credited, remaining: result.remaining, totalGenerated: result.totalGenerated, outTradeNo, pkg };
}

module.exports = { PACKAGES, isIOS, loadPayStatus, buy, waitForCredit };
