/**
 * 购买创作次数 —— 「创作额度」页和首页「次数用完」面板共用同一套支付流程。
 *
 * 流程：确认登录 → 下单（虚拟支付 / JSAPI）→ 拉起支付 → 主动查单并等额度到账。
 * 只负责支付本身，不弹任何界面文案；文案由调用方按场景决定（见 failureNotice）。
 * 每次失败都会上报 pay_fail（阶段 / 原因分类 / 微信错误码），后台据此看清钱卡在哪一步。
 */
const api = require('./api.js');
const tracker = require('./track.js');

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

/**
 * 把微信支付失败归成几类，后台据此统计；原始 errCode 原样带上，方便对照微信文档。
 * cancel 用户自己关了面板 · region 苹果账号非大陆地区 · version 微信太旧
 * sign 签名或登录态不匹配 · network 网络 · other 其余
 */
function classifyPayError(msg, code) {
  const m = String(msg || '');
  if (/cancel/i.test(m) || code === -2) return 'cancel';
  // -15005 用户态签名错误 / -15007 session_key 过期：重新 wx.login 再下单一次即可
  if (code === -15005 || code === -15007) return 'sign';
  // 苹果侧充值失败（多为 App Store 账号不是大陆地区）
  if (/大陆|地区|region|App Store/i.test(m)) return 'region';
  if (/not support|不支持|版本|version/i.test(m)) return 'version';
  if (/sign|签名|session|登录/i.test(m)) return 'sign';
  if (/network|timeout|网络|超时/i.test(m)) return 'network';
  return 'other';
}

function payFailure(err) {
  const msg = String((err && err.errMsg) || '');
  const code = Number(err && err.errCode);
  const reason = classifyPayError(msg, code);
  return {
    ok: false,
    cancelled: reason === 'cancel',
    reason,
    code: Number.isFinite(code) ? String(code) : '',
    message: msg || '支付面板未能打开',
  };
}

function osName() {
  try {
    const si = wx.getSystemInfoSync();
    const p = String(si.platform || '').toLowerCase();
    if (p === 'ios' || p === 'android' || p === 'devtools') return p;
    return /ios/i.test(si.system || '') ? 'ios' : 'other';
  } catch (e) {
    return 'other';
  }
}

function reportFailure(r, paymentMode) {
  try {
    tracker.track('pay_fail', {
      phase: r.phase || 'pay',
      reason: r.reason || 'other',
      code: String(r.code || '').slice(0, 16),
      mode: paymentMode,
      os: osName(),
    });
  } catch (e) { /* 上报失败不影响支付提示 */ }
}

/**
 * 支付失败后给用户看什么：一句大白话，不出现英文报错和错误码。
 * 苹果账号地区问题微信已经自己弹过提示，这里只补一句怎么办，用轻提示不再叠一个弹窗。
 * @returns {null | {toast?:string, title?:string, content?:string}}
 */
function failureNotice(r) {
  if (!r || r.ok || r.cancelled) return null;
  if (r.reason === 'region') return { toast: '可换安卓手机或大陆账号的 iPhone 购买' };
  if (r.reason === 'version') return { title: '微信版本太旧', content: '请把微信升级到最新版本后再购买。' };
  if (r.reason === 'network') return { title: '网络不太好', content: '请检查网络后再点一次购买。' };
  if (r.phase === 'order') {
    const m = String(r.message || '');
    const readable = /[一-龥]/.test(m) && !/[A-Za-z]{6,}/.test(m) ? m : '下单没有成功';
    return { title: '暂时无法下单', content: `${readable}。请稍后再试一次。` };
  }
  return { title: '支付没能打开', content: '请稍后再点一次购买；还不行的话，退出小程序重新进入，或换一部手机购买。' };
}

function showFailure(r) {
  const n = failureNotice(r);
  if (!n) return;
  if (n.toast) wx.showToast({ title: n.toast, icon: 'none', duration: 3500 });
  else wx.showModal({ title: n.title, content: n.content, showCancel: false });
}

function requestVirtualPayment(pay) {
  return new Promise((resolve) => {
    if (typeof wx.requestVirtualPayment !== 'function') {
      resolve({ ok: false, reason: 'version', code: 'no_api', message: '当前微信版本不支持虚拟支付，请升级微信后重试' });
      return;
    }
    wx.requestVirtualPayment({
      signData: String(pay.signData || ''),
      paySig: String(pay.paySig || ''),
      signature: String(pay.signature || ''),
      mode: 'short_series_goods',
      success: () => resolve({ ok: true }),
      fail: (err) => resolve(payFailure(err)),
    });
  });
}

function requestJsapiPayment(pay) {
  return new Promise((resolve) => {
    if (!wx.canIUse || !wx.canIUse('requestPayment')) {
      resolve({ ok: false, reason: 'version', code: 'no_api', message: '当前微信版本不支持小程序支付，请升级微信后重试' });
      return;
    }
    wx.requestPayment({
      timeStamp: pay.timeStamp,
      nonceStr: pay.nonceStr,
      package: pay.package,
      signType: pay.signType || 'RSA',
      paySign: pay.paySign,
      success: () => resolve({ ok: true }),
      fail: (err) => resolve(payFailure(err)),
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
  const paymentMode = opts.paymentMode === 'virtual' ? 'virtual' : 'jsapi';
  let r;
  try {
    r = await buyOnce(pkg, paymentMode, opts);
  } catch (err) {
    const m = String((err && err.message) || err || '');
    r = { ok: false, phase: 'order', reason: classifyPayError(m), code: 'throw', message: m || '支付失败', pkg };
  }
  if (!r.ok) reportFailure(r, paymentMode);
  return r;
}

/** 下单 + 拉起支付面板。虚拟支付每次都用新的 wx.login code，让签名用的 session_key 是最新的。 */
async function orderAndPay(pkg, paymentMode, stage) {
  const sku = pkg.sku;
  let order;
  if (paymentMode === 'virtual') {
    const code = await freshWxLoginCode();
    order = await api.createVirtualPayOrder(sku, code);
  } else {
    order = await api.createWxpayOrder(sku);
  }
  if (!order.ok || !order.data || !order.data.payParams) {
    const status = Number(order && order.status) || 0;
    return {
      ok: false,
      phase: 'order',
      reason: status === 0 ? 'network' : 'other',
      code: String((order && order.errorCode) || status || ''),
      message: order.error || '创建支付订单失败',
      pkg,
    };
  }
  stage('paying');
  const pay = order.data.payParams;
  const paid = paymentMode === 'virtual' ? await requestVirtualPayment(pay) : await requestJsapiPayment(pay);
  if (!paid.ok) {
    return { ok: false, phase: 'pay', cancelled: !!paid.cancelled, reason: paid.reason, code: paid.code, message: paid.message, pkg };
  }
  return { ok: true, order };
}

async function buyOnce(pkg, paymentMode, opts) {
  const stage = typeof opts.onStage === 'function' ? opts.onStage : () => {};
  const before = Number(opts.before) || 0;

  stage('ordering');
  const session = await api.ensureSession();
  if (!session.ok) {
    return { ok: false, phase: 'order', reason: 'sign', code: 'session', message: session.error || '微信登录失败', pkg };
  }

  let attempt = await orderAndPay(pkg, paymentMode, stage);
  // 登录凭证不匹配（-15005 / -15007）时：先把这次失败记下，再重新登录、重新下单，只重试一次
  if (!attempt.ok && attempt.phase === 'pay' && attempt.reason === 'sign' && paymentMode === 'virtual') {
    reportFailure(Object.assign({}, attempt, { code: `${attempt.code || ''}:retry` }), paymentMode);
    attempt = await orderAndPay(pkg, paymentMode, stage);
  }
  if (!attempt.ok) return attempt;
  const order = attempt.order;

  stage('crediting');
  // 支付成功后主动向微信查单；查到 SUCCESS 时服务端立即幂等入账，不只等异步回调。
  const outTradeNo = order.data.outTradeNo;
  const result = await waitForCredit(before, outTradeNo, 30, paymentMode);
  return { ok: true, credited: result.credited, remaining: result.remaining, totalGenerated: result.totalGenerated, outTradeNo, pkg };
}

module.exports = { PACKAGES, isIOS, loadPayStatus, buy, waitForCredit, failureNotice, showFailure, classifyPayError };
