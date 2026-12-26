// 小程序付款失败：分类、给用户看的话、上报内容；服务端稳定版凭证。零网络。
// 运行：node tools/test-purchase-errors.mjs

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 项目是 ES 模块，小程序文件是 CommonJS：用最小的加载器按小程序的方式加载
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cache = new Map();
function mpRequire(file) {
  const abs = path.resolve(file);
  if (cache.has(abs)) return cache.get(abs).exports;
  const module = { exports: {} };
  cache.set(abs, module);
  const fn = new Function('require', 'module', 'exports', readFileSync(abs, 'utf8'));
  fn((rel) => mpRequire(path.resolve(path.dirname(abs), rel.endsWith('.js') ? rel : `${rel}.js`)), module, module.exports);
  return module.exports;
}

let pass = 0, fail = 0;
const fails = [];
function ok(c, n, e = '') { if (c) { pass++; console.log(`  ✓ ${n}`); } else { fail++; fails.push(n); console.log(`  ✗ ${n} ${e ? '→ ' + e : ''}`); } }
function eq(a, b, n) { ok(JSON.stringify(a) === JSON.stringify(b), n, `期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`); }
function section(t) { console.log(`\n${t}`); }

// —— 最小 wx 桩：只够 purchase.js 及其依赖加载和跑通 ——
let platform = 'ios';
let payFail = null; // 设置后 requestVirtualPayment 走 fail
const store = {};
const shown = [];
globalThis.wx = {
  getSystemInfoSync: () => ({ platform, system: platform === 'ios' ? 'iOS 18.2' : 'Android 15' }),
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'trial' } }),
  getStorageSync: (k) => store[k],
  setStorageSync: (k, v) => { store[k] = v; },
  removeStorageSync: (k) => { delete store[k]; },
  login: ({ success }) => success({ code: 'code_x' }),
  request: ({ fail: f }) => f && f({ errMsg: 'request:fail stub' }),
  requestVirtualPayment: (o) => (payFail ? o.fail(payFail) : o.success()),
  showToast: (o) => shown.push({ toast: o.title }),
  showModal: (o) => shown.push({ title: o.title, content: o.content }),
  canIUse: () => true,
};
globalThis.getApp = () => ({ globalData: {} });

const api = mpRequire(path.join(ROOT, 'miniprogram/utils/api.js'));
const tracker = mpRequire(path.join(ROOT, 'miniprogram/utils/track.js'));
const P = mpRequire(path.join(ROOT, 'miniprogram/utils/purchase.js'));
const tracked = [];
tracker.track = (event, props) => tracked.push({ event, props });
api.ensureSession = async () => ({ ok: true });
api.createVirtualPayOrder = async () => ({ ok: true, data: { outTradeNo: 'vp_test', payParams: { signData: '{}', paySig: 's', signature: 's' } } });
api.queryVirtualPayOrder = async () => ({ ok: true });
let remaining = 0;
api.getAccount = async () => ({ ok: true, data: { remaining, totalGenerated: 3 } });

try {
  section('一、失败分类');
  eq(P.classifyPayError('requestVirtualPayment:fail cancel', -2), 'cancel', '用户取消');
  eq(P.classifyPayError('requestVirtualPayment:fail 暂不支持非中国大陆地区苹果账号支付。', -15009), 'region', '苹果账号地区');
  eq(P.classifyPayError('requestVirtualPayment:fail not support', 0), 'version', '版本不支持');
  eq(P.classifyPayError('requestVirtualPayment:fail invalid signature', -15005), 'sign', '签名问题');
  eq(P.classifyPayError('request:fail timeout', 0), 'network', '网络超时');
  eq(P.classifyPayError('requestVirtualPayment:fail', -15001), 'other', '其余归 other');

  section('二、给用户看的话：不出现英文报错，地区问题不再叠弹窗');
  eq(P.failureNotice({ ok: false, cancelled: true, reason: 'cancel' }), null, '取消不提示');
  eq(Object.keys(P.failureNotice({ ok: false, reason: 'region', phase: 'pay' })), ['toast'], '地区问题只给轻提示');
  const other = P.failureNotice({ ok: false, reason: 'other', phase: 'pay', message: 'requestVirtualPayment:fail xyz' });
  ok(other.title && !/[A-Za-z]{6,}/.test(other.title + other.content), '其他失败：标题和正文都是中文大白话', JSON.stringify(other));
  const ord = P.failureNotice({ ok: false, reason: 'other', phase: 'order', message: '套餐暂未开放' });
  eq(ord.content, '套餐暂未开放。请稍后再试一次。', '下单失败：可读的中文原因保留');
  const ordEn = P.failureNotice({ ok: false, reason: 'other', phase: 'order', message: 'VIRTUAL_PAY_ORDER_FAILED upstream' });
  eq(ordEn.content, '下单没有成功。请稍后再试一次。', '下单失败：英文报错换成中文');

  section('三、真正走一遍 buy()：失败会上报原因和错误码');
  payFail = { errMsg: 'requestVirtualPayment:fail 暂不支持非中国大陆地区苹果账号支付。', errCode: -15009 };
  const r1 = await P.buy('credits_7_tier1', { paymentMode: 'virtual', before: 0 });
  eq([r1.ok, r1.phase, r1.reason, r1.code], [false, 'pay', 'region', '-15009'], '地区失败的返回值');
  eq(tracked.at(-1), { event: 'pay_fail', props: { phase: 'pay', reason: 'region', code: '-15009', mode: 'virtual', os: 'ios' } }, '上报 pay_fail，带系统和错误码');
  shown.length = 0; P.showFailure(r1);
  eq(shown, [{ toast: '可换安卓手机或大陆账号的 iPhone 购买' }], '地区失败只出一条轻提示');

  platform = 'android';
  payFail = { errMsg: 'requestVirtualPayment:fail cancel', errCode: -2 };
  const r2 = await P.buy('credits_7_tier1', { paymentMode: 'virtual', before: 0 });
  ok(r2.cancelled && tracked.at(-1).props.reason === 'cancel' && tracked.at(-1).props.os === 'android', '取消也上报（单独计数），安卓标成 android');
  shown.length = 0; P.showFailure(r2); eq(shown.length, 0, '取消不弹任何东西');

  api.createVirtualPayOrder = async () => ({ ok: false, status: 0, errorCode: 'NETWORK_ERROR', error: '网络异常' });
  const r3 = await P.buy('credits_7_tier1', { paymentMode: 'virtual', before: 0 });
  eq([r3.phase, r3.reason, r3.code], ['order', 'network', 'NETWORK_ERROR'], '下单时断网：阶段 order、原因 network');

  api.createVirtualPayOrder = async () => { throw new Error('boom'); };
  const r4 = await P.buy('credits_7_tier1', { paymentMode: 'virtual', before: 0 });
  ok(r4.ok === false && r4.code === 'throw' && tracked.at(-1).event === 'pay_fail', '意外异常不会冒到页面上，也会上报');

  api.createVirtualPayOrder = async () => ({ ok: true, data: { outTradeNo: 'vp_ok', payParams: { signData: '{}', paySig: 's', signature: 's' } } });
  payFail = null; remaining = 7;
  const before = tracked.length;
  const r5 = await P.buy('credits_7_tier1', { paymentMode: 'virtual', before: 0 });
  ok(r5.ok && r5.credited && tracked.length === before, '付成：不上报失败，额度到账');

  section('三点五、登录凭证不匹配（-15005 / -15007）：重新登录、只重试一次');
  eq(P.classifyPayError('requestVirtualPayment:fail', -15005), 'sign', '-15005 归为签名');
  eq(P.classifyPayError('requestVirtualPayment:fail', -15007), 'sign', '-15007 归为签名');
  eq(P.classifyPayError('requestVirtualPayment:fail App Store top-up unsuccessful', 4), 'region', '苹果侧充值失败归为账号地区');
  let orders = 0, logins = 0, pays = 0;
  const origLogin = wx.login;
  wx.login = (o) => { logins++; o.success({ code: `code_${logins}` }); };
  api.createVirtualPayOrder = async () => { orders++; return { ok: true, data: { outTradeNo: `vp_${orders}`, payParams: { signData: '{}', paySig: 's', signature: 's' } } }; };
  wx.requestVirtualPayment = (o) => { pays++; return pays === 1 ? o.fail({ errMsg: 'requestVirtualPayment:fail', errCode: -15005 }) : o.success(); };
  remaining = 14; tracked.length = 0;
  const r6 = await P.buy('credits_7_tier1', { paymentMode: 'virtual', before: 7 });
  ok(r6.ok && r6.credited, '第一次签名错，自动重试后付成');
  eq([logins, orders, pays], [2, 2, 2], '重试时重新登录、重新下单');
  eq(tracked.map((x) => x.props.code), ['-15005:retry'], '第一次失败照样上报（标记为已重试）');
  pays = 0; orders = 0; logins = 0; tracked.length = 0;
  wx.requestVirtualPayment = (o) => { pays++; o.fail({ errMsg: 'requestVirtualPayment:fail', errCode: -15007 }); };
  const r7 = await P.buy('credits_7_tier1', { paymentMode: 'virtual', before: 7 });
  eq([r7.ok, r7.reason, pays, orders], [false, 'sign', 2, 2], '还失败就停，只重试一次');
  eq(tracked.map((x) => x.props.code), ['-15007:retry', '-15007'], '两次失败都上报');
  pays = 0; tracked.length = 0;
  wx.requestVirtualPayment = (o) => { pays++; o.fail({ errMsg: 'requestVirtualPayment:fail cancel', errCode: -2 }); };
  await P.buy('credits_7_tier1', { paymentMode: 'virtual', before: 7 });
  eq(pays, 1, '用户取消不重试');
  wx.login = origLogin;

  section('四、服务端改用稳定版凭证（与普通凭证隔离）');
  process.env.WX_APPID = 'wx_test'; process.env.WX_APP_SECRET = 'secret_test'; delete process.env.WX_ACCESS_TOKEN;
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return { json: async () => ({ access_token: 'TOKEN_STABLE', expires_in: 7200 }) }; };
  const { wechatAccessToken } = await import('../server/safety/moderation.js');
  eq(await wechatAccessToken(), 'TOKEN_STABLE', '拿到凭证');
  eq(calls[0] && calls[0].url, 'https://api.weixin.qq.com/cgi-bin/stable_token', '调用 stable_token');
  const body = JSON.parse((calls[0] && calls[0].init && calls[0].init.body) || '{}');
  eq([calls[0] && calls[0].init.method, body.grant_type, body.force_refresh], ['POST', 'client_credential', false], 'POST，且不强制刷新');
  ok(!String(calls[0] && calls[0].url).includes('secret'), '密钥不放在网址里');
  await wechatAccessToken();
  eq(calls.length, 1, '有效期内复用缓存');
} catch (e) {
  fail++; fails.push(String((e && e.stack) || e)); console.log('  ✗ 异常', e);
}

console.log(`\n${pass} 通过，${fail} 失败`);
if (fail) { console.log(fails.join('\n')); process.exit(1); }
process.exit(0);
