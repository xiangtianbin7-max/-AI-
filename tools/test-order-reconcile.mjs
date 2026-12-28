// 超时未付订单核对 + 付款健康 + 网页漏斗（零网络，临时数据目录）。
// 核心保证：微信说付了就入账；没付按原因关闭；关闭后迟到的付款仍能入账；查不到结果先不关。
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const tmp = mkdtempSync(path.join(tmpdir(), 'hum2-reconcile-'));
process.env.ANALYTICS_STORE_DIR = path.join(tmp, 'analytics');
process.env.ORDER_STORE_DIR = path.join(tmp, 'orders');

const M = await import('../server/payments/orderReconcile.js');
const O = await import('../server/store/orderStore.js');
const A = await import('../server/store/analyticsStore.js');
const R = await import('../server/analytics/reports.js');
const { closeAll } = await import('../server/store/db.js');

let passed = 0;
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); passed++; };
const ok = (c, msg) => { assert.ok(c, msg); passed++; };

// ── 1. 微信状态 → 结论 ──
eq([2, 3, 4].map((s) => M.virtualStatusOutcome(s).paid), [true, true, true], '虚拟支付 2/3/4 = 已付');
eq(M.virtualStatusOutcome(1), { paid: false, reason: 'unpaid' }, '1 = 待支付');
eq(M.virtualStatusOutcome(8).reason, 'user_cancel', '8 = 用户取消');
eq(M.virtualStatusOutcome(6).reason, 'wx_closed', '6 = 微信已关闭');
eq(M.virtualStatusOutcome(99).reason, '', '不认识的状态不下结论');
ok(M.isNoSuchWxOrder(new Error('微信虚拟支付接口失败：268490002 数据不存在 rid: x')), '识别「数据不存在」');
ok(!M.isNoSuchWxOrder(new Error('微信虚拟支付接口失败：-1 system error')), '其他错误不当成没这笔');
eq(M.nativeTradeOutcome('SUCCESS'), { paid: true }, '扫码 SUCCESS = 已付');
eq(M.nativeTradeOutcome('NOTPAY').reason, 'unpaid', '扫码 NOTPAY = 没付');
ok(M.isNoSuchNativeOrder(new Error('微信支付接口 404: {"code":"ORDER_NOT_EXIST"}')), '扫码订单不存在');
eq(M.closeReasonKey(M.CLOSE_REASONS.no_wx_order), 'no_wx_order', '关闭原因文字 → key');
eq(M.closeReasonKey('超过 30 分钟未支付'), 'legacy', '旧版关闭原因归为 legacy');
eq(M.closeReasonKey(''), '', '没有原因');

// ── 2. 批量核对（假 check/close） ──
const NOW = Date.parse('2026-12-28T12:00:00Z');
const ago = (min) => new Date(NOW - min * 60000).toISOString();
const pending = [
  { outTradeNo: 'fresh', createdAt: ago(5) },
  { outTradeNo: 'paid', createdAt: ago(40) },
  { outTradeNo: 'nowx', createdAt: ago(50) },
  { outTradeNo: 'cancel', createdAt: ago(60) },
  { outTradeNo: 'flaky_young', createdAt: ago(70) },
  { outTradeNo: 'flaky_old', createdAt: ago(25 * 60) },
  { outTradeNo: 'throws', createdAt: ago(80) },
  { outTradeNo: 'badreason', createdAt: ago(90) },
];
const answers = {
  paid: { state: 'paid' },
  nowx: { state: 'unpaid', reason: 'no_wx_order' },
  cancel: { state: 'unpaid', reason: 'user_cancel' },
  flaky_young: { state: 'unknown', error: 'timeout' },
  flaky_old: { state: 'unknown', error: 'timeout' },
  badreason: { state: 'unpaid', reason: 'made_up' },
};
const checked = [];
const closed = {};
const r = await M.reconcileStaleOrders({
  pending,
  now: NOW,
  check: async (o) => { checked.push(o.outTradeNo); if (o.outTradeNo === 'throws') throw new Error('boom'); return answers[o.outTradeNo]; },
  close: async (o, reason) => { closed[o.outTradeNo] = reason; return { ok: true }; },
});
ok(!checked.includes('fresh'), '下单不到 30 分钟不去查');
eq([r.scanned, r.checked, r.credited], [7, 7, 1], '7 笔到期都查了，1 笔补入账');
ok(!('paid' in closed), '微信说付了：不关闭');
eq(closed.nowx, M.CLOSE_REASONS.no_wx_order, '微信没有这笔 → 按「付款面板没打开」关闭');
eq(closed.cancel, M.CLOSE_REASONS.user_cancel, '用户取消 → 按原因关闭');
ok(!('flaky_young' in closed) && !('throws' in closed), '查询失败且不到 24 小时：先不关，下次再查');
eq(closed.flaky_old, M.CLOSE_REASONS.query_failed, '一直查不到超过 24 小时 → 关闭并写明原因');
eq(closed.badreason, M.CLOSE_REASONS.timeout, '不认识的原因按超时处理');
eq(r.kept, 2, '2 笔留到下次');
const limited = await M.reconcileStaleOrders({ pending, now: NOW, max: 2, check: async () => ({ state: 'unpaid', reason: 'unpaid' }), close: async () => ({ ok: true }) });
eq(limited.checked, 2, '一次最多查 max 笔，避免刷微信接口');

// ── 3. 真实订单库：关闭后迟到的付款仍能入账 ──
const c = await O.createOrder({ outTradeNo: 'vp_late_1', userId: 'u_a', sku: 'credits_7_tier1', amountFen: 1290, credits: 7, channel: 'wx_virtual_goods' });
ok(c.ok, '建单');
eq((await O.closeOrder('vp_late_1', M.CLOSE_REASONS.unpaid)).order.closeReason, M.CLOSE_REASONS.unpaid, '关闭并记录原因');
const late = await O.markPaid('vp_late_1', { amountFen: 1290, transactionId: 't1' });
eq([late.ok, late.order.status], [true, 'paid'], '已关闭的订单收到付款回调仍标为已付（不吞用户的钱）');
eq((await O.markPaid('vp_late_1', { amountFen: 1 })).dedup, true, '重复回调幂等');
await O.markCredited('vp_late_1');
eq((await O.closeOrder('vp_late_1', 'x')).ok, false, '已到账的订单不能被关闭');

// ── 4. 付款健康（财务报表） ──
await O.createOrder({ outTradeNo: 'vp_nowx_1', userId: 'u_b', sku: 'credits_7_tier1', amountFen: 1290, credits: 7, channel: 'wx_virtual_goods' });
await O.closeOrder('vp_nowx_1', M.CLOSE_REASONS.no_wx_order);
await O.createOrder({ outTradeNo: 'vp_nowx_2', userId: 'u_b', sku: 'credits_7_tier1', amountFen: 1290, credits: 7, channel: 'wx_virtual_goods' });
await O.closeOrder('vp_nowx_2', M.CLOSE_REASONS.no_wx_order);
await O.createOrder({ outTradeNo: 'wxn_web_1', userId: 'u_c', sku: 'credits_31_tier2', amountFen: 3990, credits: 31, channel: 'wx_native' });
await O.createOrder({ outTradeNo: 'vp_wait_1', userId: 'u_d', sku: 'credits_7_tier1', amountFen: 1290, credits: 7, channel: 'wx_virtual_goods' });
const t = Date.now();
A.recordClientEvents([{ e: 'pay_open', t, p: { sku: 'credits_7_tier1' } }, { e: 'pay_fail', t, p: { phase: 'pay', reason: 'sign', code: '-15005', mode: 'virtual', os: 'ios' } }], { userId: 'u_b', now: t });
const sources = {
  users: async () => [], orders: async () => O.listOrders(), accounts: async () => [], works: async () => [],
  genEntries: () => [], costDaily: () => [], costStats: () => ({ rows: [] }), analytics: A,
};
const fi = await R.finance({ days: 7 }, sources);
const h = fi.payHealth;
eq([h.created, h.paid, h.pending], [5, 1, 2], '付款健康：下单 5、到账 1、还在等 2');
const nowx = h.closed.find((x) => x.key === 'no_wx_order');
eq([nowx.orders, nowx.users], [2, 1], '「付款面板没打开」2 笔 1 人');
eq(h.byChannel.find((x) => x.channel === 'wx_native').created, 1, '按支付方式拆开：网页扫码 1 笔');
eq(h.clientFails[0].key, 'sign', '小程序上报的失败原因');
eq(h.clientFails[0].codes, '-15005', '带错误码');

// ── 5. 网页漏斗 ──
A.recordClientEvents([{ e: 'web_visit', t, p: {} }], { anonId: 'anon1', platform: 'web', now: t });
A.recordClientEvents([{ e: 'web_visit', t, p: {} }, { e: 'web_login', t, p: { step: 'open' } }], { anonId: 'anon2', platform: 'web', now: t });
A.recordClientEvents([{ e: 'web_login', t, p: { step: 'confirmed' } }, { e: 'homepage', t, p: { action: 'publish' } }], { userId: 'u_c', anonId: 'anon2', platform: 'web', now: t });
A.recordClientEvents([{ e: 'homepage', t, p: { action: 'view' } }, { e: 'homepage', t, p: { action: 'play' } }], { anonId: 'friend1', platform: 'web', now: t });
A.recordServerEvent('generate_submit', 'u_c', { jobId: 'job_web_1', bucket: 'paid', platform: 'web' });
A.recordServerEvent('generate_submit', 'u_b', { jobId: 'job_mp_1', bucket: 'paid', platform: 'mp' });
await O.markPaid('wxn_web_1', { amountFen: 3990 });
await O.markCredited('wxn_web_1');
const wf = await R.webFunnel({ days: 7 }, sources);
const s = Object.fromEntries(wf.steps.map((x) => [x.key, x.users]));
eq([s.visit, s.login_open, s.login_ok, s.generate, s.pay, s.homepage], [2, 1, 1, 1, 1, 1], '网页漏斗各步人数（小程序上的生成不算）');
eq([wf.extra.nativeOrders, wf.extra.nativePaid, wf.extra.nativeFen], [1, 1, 3990], '网页扫码下单 / 到账 / 金额');
eq([wf.extra.homepageViews, wf.extra.homepagePlays], [1, 1], '歌曲主页被打开 / 播放');

closeAll();
try { rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows 句柄延迟释放 */ }
console.log(`PASS order reconcile + pay health + web funnel: ${passed} checks`);
