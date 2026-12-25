// 经营分析单测（零网络）：渠道识别、事件白名单与隐私裁剪、匿名事件补挂、报表口径、扫码登录票据。
// 运行：node tools/test-analytics.mjs

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let pass = 0, fail = 0;
const fails = [];
function ok(c, n, e = '') { if (c) { pass++; console.log(`  ✓ ${n}`); } else { fail++; fails.push(n); console.log(`  ✗ ${n} ${e ? '→ ' + e : ''}`); } }
function eq(a, b, n) { ok(JSON.stringify(a) === JSON.stringify(b), n, `期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`); }
function near(a, b, n, tol = 1e-9) { ok(Math.abs(a - b) <= tol, n, `期望 ${b}，实际 ${a}`); }
function section(t) { console.log(`\n${t}`); }

const tmp = mkdtempSync(path.join(tmpdir(), 'analytics-'));
process.env.ANALYTICS_STORE_DIR = path.join(tmp, 'analytics');

const C = await import('../server/analytics/channels.js');
const A = await import('../server/store/analyticsStore.js');
const R = await import('../server/analytics/reports.js');
const W = await import('../server/security/webLogin.js');
const { closeAll } = await import('../server/store/db.js');

section('一、渠道识别（场景值 + 广告参数 + 自有参数）');
eq(C.classifyMiniLaunch({ scene: 1007 }).channel, 'share_friend', '1007 单聊卡片 → 好友分享');
eq(C.classifyMiniLaunch({ scene: 1008 }).channel, 'share_group', '1008 群聊卡片 → 群聊分享');
eq(C.classifyMiniLaunch({ scene: 1154 }).channel, 'moments', '1154 朋友圈单页 → 朋友圈分享');
eq(C.classifyMiniLaunch({ scene: 1045 }).channel, 'ad_moments', '1045 → 朋友圈广告');
eq(C.classifyMiniLaunch({ scene: 1053 }).channel, 'search', '1053 搜索结果 → 微信搜索');
eq(C.classifyMiniLaunch({ scene: 1047 }).channel, 'qrcode', '1047 扫小程序码 → 扫码');
eq(C.classifyMiniLaunch({ scene: 1089 }).channel, 'recent', '1089 下拉最近使用 → 回访入口');
const ad = C.classifyMiniLaunch({ scene: 1000, query: { gdt_vid: 'wx0abc_123', weixinadinfo: '987654.trace.0' } });
eq(ad.channel, 'ad_other', '场景值不明但带 gdt_vid → 广告');
eq(ad.adClickId, 'wx0abc_123', '保留广告点击 ID');
eq(ad.campaign, 'ad:987654', 'weixinadinfo 首段作为广告 ID');
eq(C.classifyMiniLaunch({ scene: 1047, query: { ch: 'poster' } }).channel, 'qrcode', '海报码 ch=poster → 扫码');
eq(C.classifyMiniLaunch({ scene: 1000, query: { ch: '<script>' } }).channel, 'other', '未知 ch 参数不被采信');
eq(C.classifyWebVisit({ referrer: 'https://www.baidu.com/s?wd=x' }).channel, 'web_search', '网页：百度来源 → 搜索引擎');
eq(C.classifyWebVisit({ referrer: 'https://mp.weixin.qq.com/s/abc' }).channel, 'web_wechat', '网页：公众号文章 → 微信内打开');
eq(C.classifyWebVisit({ utm_source: 'xhs', utm_medium: 'cpc', utm_campaign: 'dec' }).channel, 'web_campaign', '网页：utm_medium=cpc → 投放链接');
eq(C.classifyWebVisit({}).channel, 'web_direct', '网页：无来源 → 直接访问');
const dup = [];
for (const [g, list] of Object.entries(C.__test.SCENE_GROUPS)) for (const s of list) {
  const owner = Object.entries(C.__test.SCENE_GROUPS).find(([k, l]) => k !== g && l.includes(s));
  if (owner) dup.push(s);
}
eq(dup, [], '同一场景值不会被归到两个分组');

section('二、事件白名单与隐私裁剪');
const now = Date.parse('2026-12-20T04:00:00Z'); // 北京时间 12:00
let r = A.recordClientEvents([
  { e: 'app_launch', t: now, s: 'S1', p: { scene: 1007, hasShareToken: false, nickname: '不该存' } },
  { e: 'page_view', t: now + 1000, s: 'S1', pg: 'index' },
  { e: 'home_action', t: now + 9000, s: 'S1', p: { action: 'record', lyrics: '不该存的歌词' } },
  { e: 'page_leave', t: now + 20000, s: 'S1', pg: 'index', d: 19000 },
  { e: 'generate_success', t: now, s: 'S1', p: { jobId: 'fake' } },
  { e: 'drop_table', t: now },
], { anonId: 'dev-1', platform: 'mp', now });
eq([r.accepted, r.dropped], [4, 2], '白名单内 4 条入库；服务端专属事件与未知事件被拒');
const tl = A.userTimeline('a:dev-1');
ok(tl.every((x) => !JSON.stringify(x.props).includes('不该存')), '非白名单字段（昵称、歌词）不会落库');
eq(tl.find((x) => x.event === 'app_launch').props.channel, 'share_friend', '启动事件在服务端归类出渠道');
eq(A.listAttribution()[0].uid, 'a:dev-1', '匿名设备先记下首次触达');
r = A.recordClientEvents([{ e: 'page_view', t: now - 10 * 86400000, pg: 'index' }], { anonId: 'dev-1', now });
ok(A.userTimeline('a:dev-1').some((x) => x.ts === now), '超出 3 天的客户端时间改用服务器时间');
eq(A.recordClientEvents([{ e: 'page_view' }], {}).reason, 'no_identity', '没有任何身份标识的上报被拒');

section('三、拿到登录令牌后，匿名事件与归因补挂到账号');
A.recordClientEvents([{ e: 'record_start', t: now + 30000, s: 'S1' }], { userId: 'u_1', anonId: 'dev-1', now });
eq(A.userTimeline('a:dev-1').length, 0, '匿名 uid 下不再有事件');
ok(A.userTimeline('u_1').length >= 5, '全部事件挂到 u_1');
eq(A.listAttribution().map((x) => x.uid), ['u_1'], '首次触达归因转给 u_1（保留最早渠道）');
eq(A.listAttribution()[0].channel, 'share_friend', '渠道仍是首次进入的好友分享');

section('四、服务端事件与广告花费');
ok(A.recordServerEvent('generate_submit', 'u_1', { jobId: 'j1', bucket: 'trial' }, { now: now + 60000 }), '服务端写生成事件');
ok(!A.recordServerEvent('not_an_event', 'u_1'), '服务端也只收白名单事件');
eq(A.upsertAdSpend({ day: '2026-12-20', channel: 'ad_moments', campaign: 'c1', spendFen: 10000, clicks: 50 }).ok, true, '录入广告花费');
A.upsertAdSpend({ day: '2026-12-20', channel: 'ad_moments', campaign: 'c1', spendFen: 12000, clicks: 60 });
eq(A.listAdSpend().length, 1, '同日同渠道同计划重复录入 = 覆盖，不重复累计');
eq(A.listAdSpend()[0].spendFen, 12000, '覆盖后的花费');
eq(A.upsertAdSpend({ day: '20261220', channel: 'x' }).ok, false, '日期格式校验');

section('五、报表口径（注入内存数据）');
// 广告用户 u_2：朋友圈广告进入，生成两次（一次失败退款），付费 12.90
A.recordClientEvents([
  { e: 'app_launch', t: now, s: 'S2', p: { scene: 1045, gdt_vid: 'click-2' } },
  { e: 'page_view', t: now + 500, s: 'S2', pg: 'index' },
  { e: 'page_leave', t: now + 2500, s: 'S2', pg: 'index', d: 2000 },
  { e: 'share_open', t: now + 90000, s: 'S2', p: { target: 'friend' } },
  { e: 'survey_answer', t: now + 95000, s: 'S2', p: { q: 'home_clarity', a: 'took_time' } },
], { userId: 'u_2', anonId: 'dev-2', now });
const iso = (ms) => new Date(ms).toISOString();
const users = [
  { userId: 'u_old', status: 'active', createdAt: '2026-10-01T00:00:00Z', lastSeenAt: '2026-10-02T00:00:00Z', devices: ['web_x'], identities: {} },
  { userId: 'u_1', status: 'active', createdAt: iso(now), lastSeenAt: iso(now), devices: ['wx_o1'], identities: { openid: 'o1' }, nickname: '小明' },
  { userId: 'u_2', status: 'active', createdAt: iso(now), lastSeenAt: iso(now), devices: ['wx_o2'], identities: { openid: 'o2' } },
  { userId: 'u_m', status: 'merged', createdAt: iso(now), devices: [], identities: {} },
];
const orders = [
  { outTradeNo: 'o1', userId: 'u_2', sku: 'credits_7_tier1', amountFen: 1290, credits: 7, channel: 'virtualpay', status: 'credited', credited: true, createdAt: iso(now + 100000), updatedAt: iso(now + 110000), paidAt: iso(now + 110000) },
  { outTradeNo: 'o2', userId: 'u_1', sku: 'credits_7_tier1', amountFen: 1290, credits: 7, channel: 'virtualpay', status: 'pending', credited: false, createdAt: iso(now + 100000), updatedAt: iso(now + 100000), paidAt: '' },
];
const gen = [
  { userId: 'u_1', type: 'consume', delta: -1, bucket: 'trial', ref: 'j1', at: iso(now + 60000) },
  { userId: 'u_2', type: 'consume', delta: -1, bucket: 'trial', ref: 'j2', at: iso(now + 61000) },
  { userId: 'u_2', type: 'refund', delta: 1, bucket: 'trial', ref: 'j2', at: iso(now + 70000) },
  { userId: 'u_2', type: 'consume', delta: -1, bucket: 'trial', ref: 'j3', at: iso(now + 80000) },
];
const sources = {
  users: async () => users,
  orders: async () => orders,
  accounts: () => [{ userId: 'u_1', trialRemaining: 0, paidBalance: 0, totalGenerated: 1 }, { userId: 'u_2', trialRemaining: 0, paidBalance: 7, totalGenerated: 2 }],
  genEntries: ({ fromIso = '0000', toIso = '9999' } = {}) => gen.filter((e) => e.at >= fromIso && e.at <= toIso),
  ledgerOf: () => [],
  works: () => [{ userId: 'u_1', id: 'w1', style: '民谣, 吉他', createdAt: iso(now + 70000), status: 'ready' }],
  costDaily: () => [{ day: '2026-12-20', fen: 80 }],
  costByUser: () => [{ userId: 'u_2', fen: 80 }],
  costStats: () => ({ rows: [{ provider: 'suno', action: 'song_submit', totalFen: 80, n: 2 }], totalFen: 80 }),
  analytics: A,
};
// 采集开始时间在 u_old 注册之后 → u_old 记为「采集前注册」
const ov = await R.overview({ days: 7, toDay: '2026-12-20' }, sources);
eq(ov.kpis.newUsers.value, 2, '新增用户：区间内注册 2 人（合并掉的账号不算）');
eq(ov.kpis.generations.value, 3, '生成次数 = 扣费 3 次');
eq(ov.kpis.failedGenerations.value, 1, '失败退还 1 次');
eq(ov.kpis.revenueFen.value, 1290, '营收只算已付订单');
eq(ov.kpis.costFen.value, 80, '上游成本');
eq(ov.kpis.grossFen.value, 1210, '毛利 = 营收 − 成本');
eq(ov.kpis.payers.value, 1, '付费人数');
eq(ov.totals.platforms, { mp: 2, web: 1, device: 0 }, '平台拆分：微信登录 2、网页匿名 1');
eq(ov.totals.withNickname, 1, '填过昵称的用户数');
eq(ov.series.find((s) => s.day === '2026-12-20').newUsers, 2, '日序列：当天新增 2');

const fn = await R.funnel({ days: 7, toDay: '2026-12-20' }, sources);
const step = (k) => fn.steps.find((s) => s.key === k).users;
eq([step('enter'), step('home_view'), step('home_action'), step('record'), step('submit'), step('success'), step('share'), step('pay')], [2, 2, 1, 1, 2, 2, 1, 1], '漏斗各步人数');
near(fn.steps.find((s) => s.key === 'pay').ofFirst, 0.5, '付费占进入 50%');
const adRow = fn.channels.find((c) => c.channel === 'ad_moments');
ok(adRow && adRow.paid, '漏斗按渠道拆开，朋友圈广告标为付费渠道');

const ch = await R.channels({ days: 7, toDay: '2026-12-20' }, sources);
const adc = ch.channels.find((c) => c.channel === 'ad_moments');
eq([adc.newUsers, adc.payers, adc.revenueFen, adc.spendFen], [1, 1, 1290, 12000], '渠道表：广告拉新 1、付费 1、营收 12.90、花费 120');
eq(adc.cpaFen, 12000, '获客成本 = 花费 / 新用户');
near(adc.roi, 1290 / 12000, 'ROI = 营收 / 花费');
eq(ch.adClicks.users, 1, '带点击 ID 的广告用户');
const csv = await R.adConversionsCsv({ days: 7, toDay: '2026-12-20' }, sources);
ok(csv.includes('click-2,ad:') || csv.includes('click-2,'), '转化回传 CSV 含点击 ID');
ok(csv.includes('PURCHASE'), '转化回传 CSV 含付费动作');

const hm = await R.home({ days: 7, toDay: '2026-12-20' }, sources);
eq(hm.dwell.samples, 2, '首页停留样本 2 个');
eq(hm.dwell.buckets.find((b) => b.key === 'lt3').n, 1, '3 秒内离开 1 次');
near(hm.firstVisit.understoodRate, 0.5, '看懂率（60 秒内有操作）= 1/2');
near(hm.firstVisit.quickBounceRate, 0.5, '秒退率 = 1/2');
eq(hm.survey.answers.find((a) => a.key === 'took_time').users, 1, '问卷：琢磨了一会儿 1 人');

const hb = await R.habits({ days: 7, toDay: '2026-12-20' }, sources);
eq(hb.styles[0].style, '民谣', '风格偏好取首个风格词');
ok(hb.heat.flat().some((v) => v > 0), '星期×小时热力有数据');
ok(hb.insights.length > 0, '自动洞察有内容');

const ul = await R.userList({ sort: 'paid' }, sources);
eq(ul.users[0].userId, 'u_2', '用户列表按付费排序');
eq(ul.users[0].channel, 'ad_moments', '用户列表显示拉新渠道');
eq(ul.users.find((u) => u.userId === 'u_old').channel, 'legacy', '采集前注册的用户来源记为 legacy');
eq(ul.users.find((u) => u.userId === 'u_1').nickname, '小明', '用户列表显示昵称');
ok(!JSON.stringify(ul).includes('wx_o1'), '用户列表不暴露设备号（其中含 openid）');
const ud = await R.userDetail('u_2', sources);
ok(ud.ok && ud.timeline.length > 0 && ud.orders.length === 1, '用户详情含时间线与订单');

const fi = await R.finance({ days: 7, toDay: '2026-12-20' }, sources);
eq([fi.summary.revenueFen, fi.summary.paidOrders, fi.summary.createdOrders], [1290, 1, 2], '财务：营收、已付单数、下单数');
near(fi.summary.paySuccessRate, 0.5, '支付成功率 = 已付 / 下单');
eq(fi.summary.grossFen, 1210, '财务毛利');

const rt = await R.retention({ weeks: 4, toDay: '2026-12-21' }, sources);
ok(rt.cohorts.length === 4 && rt.cohorts.some((c) => c.size === 2), '周留存分组');

section('六、网页扫码登录票据');
W._resetForTest();
const t = W.createTicket({ now });
ok(t.ok && W.isValidTicket(t.ticket), '生成 16 位票据');
eq(W.ticketFromScene(W.sceneForTicket(t.ticket)), t.ticket, 'scene 往返解析');
ok(W.sceneForTicket(t.ticket).length <= 32, 'scene 不超过微信 32 字符上限');
eq(W.pollTicket(t.ticket, 'wrong', { now }).status, 'forbidden', '没有 pollSecret 领不到');
eq(W.pollTicket(t.ticket, t.pollSecret, { now }).status, 'pending', '未扫码 → pending');
eq(W.markScanned(t.ticket, { now }).status, 'scanned', '扫码后 → scanned');
eq(W.confirmTicket(t.ticket, 'u_1', { now }).status, 'confirmed', '手机确认');
const claimed = W.pollTicket(t.ticket, t.pollSecret, { now });
eq([claimed.status, claimed.userId], ['confirmed', 'u_1'], '网页领取到同一账号');
eq(W.pollTicket(t.ticket, t.pollSecret, { now }).status, 'expired', '一次性：领过即作废');
const t2 = W.createTicket({ now });
eq(W.pollTicket(t2.ticket, t2.pollSecret, { now: now + 6 * 60000 }).status, 'expired', '5 分钟过期');

closeAll();
try { rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows 句柄延迟释放 */ }
console.log(`\n${pass} 通过，${fail} 失败`);
if (fail) { console.log('失败项：', fails); process.exit(1); }
