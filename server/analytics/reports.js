// 后台经营报表：把「行为事件」与已有的权威数据（用户、订单、额度流水、作品、上游成本）拼成可读的指标。
//
// 口径原则（与 docs/数据指标口径-20261225.md 一致）：
//   - 钱只认订单表（status=paid/credited）；生成次数只认额度流水（consume/refund）——客户端上报的事件不参与记账口径。
//   - 行为类指标（停留、首页互动、分享按钮、渠道）只能从采集开始那天起算；之前注册的用户来源记为「采集前注册」。
//   - 日期一律按北京时间切。
//
// 所有数据源通过 sources 注入，测试可以换成内存数据。

import * as A from '../store/analyticsStore.js';
import { CHANNELS, channelLabel, isPaidChannel } from './channels.js';
import { closeReasonKey, CLOSE_REASON_LABEL } from '../payments/orderReconcile.js';

const DAY_MS = 86400000;
const CN_OFFSET_MS = 8 * 3600 * 1000;

// ───────────────────────── 数据源（默认读真实存储） ─────────────────────────

export async function defaultSources() {
  const [{ listUsers }, { listOrders }, ledger, { listWorksLite }, cost] = await Promise.all([
    import('../store/userStore.js'),
    import('../store/orderStore.js'),
    import('../account/ledger.js'),
    import('../store/workStore.js'),
    import('../store/costStore.js'),
  ]);
  return {
    users: () => listUsers(),
    orders: () => listOrders(),
    accounts: () => ledger.listAccountsLite(),
    genEntries: (r) => ledger.listGenerationEntries(r),
    ledgerOf: (userId) => ledger.listEntries(userId, { limit: 100 }),
    works: () => listWorksLite(),
    costDaily: (r) => cost.getDailyCostSeries(r),
    costByUser: () => cost.getCostByUser(),
    costStats: (r) => cost.getCostStats(r),
    analytics: A,
  };
}

// ───────────────────────── 时间工具 ─────────────────────────

export function cnDayOf(tsOrIso) {
  const t = typeof tsOrIso === 'number' ? tsOrIso : Date.parse(tsOrIso || '');
  if (!Number.isFinite(t)) return '';
  return new Date(t + CN_OFFSET_MS).toISOString().slice(0, 10);
}

function dayAdd(day, n) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

function dayDiff(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/** 区间：截至 toDay（含）往前 days 天 */
export function makeRange({ days = 30, toDay, now = Date.now() } = {}) {
  const n = Math.max(1, Math.min(366, Math.round(Number(days) || 30)));
  const end = toDay && /^\d{4}-\d{2}-\d{2}$/.test(toDay) ? toDay : cnDayOf(now);
  const start = dayAdd(end, -(n - 1));
  const list = [];
  for (let i = 0; i < n; i++) list.push(dayAdd(start, i));
  return { fromDay: start, toDay: end, days: n, list };
}

function prevRange(r) {
  return makeRange({ days: r.days, toDay: dayAdd(r.fromDay, -1) });
}

function inRange(day, r) {
  return day >= r.fromDay && day <= r.toDay;
}

/** 北京时间某天 00:00 对应的 ISO（UTC） */
function cnDayStartIso(day) {
  return new Date(Date.parse(`${day}T00:00:00Z`) - CN_OFFSET_MS).toISOString();
}

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function quantile(arr, q) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

function rate(a, b) {
  return b > 0 ? a / b : 0;
}

function pctChange(cur, prev) {
  if (!prev) return cur ? null : 0;
  return (cur - prev) / prev;
}

// ───────────────────────── 用户基础画像 ─────────────────────────

/** 用户的平台：微信登录的小程序用户 / 网页匿名 / 设备会话（体验版或旧版本） */
export function platformOf(u) {
  if (u?.identities?.openid || u?.identities?.unionid) return 'mp';
  const devs = Array.isArray(u?.devices) ? u.devices : [];
  const keys = devs.map((d) => String(typeof d === 'string' ? d : d?.deviceId || d?.id || ''));
  if (keys.some((k) => k.startsWith('wx_'))) return 'mp';
  if (keys.some((k) => k.startsWith('web_'))) return 'web';
  return 'device';
}

export const PLATFORM_LABEL = { mp: '小程序（微信登录）', web: '网页（匿名）', device: '设备会话（未登录）' };

const isPaidOrder = (o) => o.status === 'paid' || o.status === 'credited';
const orderPaidDay = (o) => cnDayOf(o.paidAt || o.updatedAt || o.createdAt);

/**
 * 一次性载入并建索引，供各报表复用（同一请求内只读一次库）。
 */
export async function loadContext(sources, r) {
  const S = sources || (await defaultSources());
  const [usersRaw, orders, accounts, works] = await Promise.all([S.users(), S.orders(), S.accounts(), S.works()]);
  const users = usersRaw.filter((u) => u.status !== 'merged');
  const trackingStart = S.analytics.trackingStartedAt();
  const attribution = new Map(S.analytics.listAttribution().map((a) => [a.uid, a]));
  const accountBy = new Map(accounts.map((a) => [a.userId, a]));
  const ordersBy = new Map();
  for (const o of orders) {
    if (!ordersBy.has(o.userId)) ordersBy.set(o.userId, []);
    ordersBy.get(o.userId).push(o);
  }
  const worksBy = new Map();
  for (const w of works) {
    if (!worksBy.has(w.userId)) worksBy.set(w.userId, []);
    worksBy.get(w.userId).push(w);
  }
  const userById = new Map(users.map((u) => [u.userId, u]));
  const ctx = { S, users, userById, orders, accounts, works, accountBy, ordersBy, worksBy, attribution, trackingStart };
  ctx.channelOf = (u) => channelOfUser(ctx, u);
  return ctx;
}

/** 用户的拉新渠道：有首次触达记录用记录；采集开始前注册的记「采集前注册」；其余「未记录」 */
function channelOfUser(ctx, u) {
  const a = ctx.attribution.get(u.userId);
  const created = Date.parse(u.createdAt || '');
  if (ctx.trackingStart && Number.isFinite(created) && created < ctx.trackingStart - 60000) return 'legacy';
  if (a) return a.channel || 'unknown';
  if (!ctx.trackingStart) return 'legacy';
  return 'unknown';
}

/** 活跃日：行为事件 ∪ 生成扣费 ∪ 下单。返回 Map<day, Set<uid>> */
function activeDays(ctx, r, genEntries) {
  const map = new Map();
  const add = (day, uid) => {
    if (!day || !uid || !inRange(day, r)) return;
    if (!map.has(day)) map.set(day, new Set());
    map.get(day).add(uid);
  };
  for (const row of ctx.S.analytics.dailyActiveUids(r)) add(row.day, row.uid);
  for (const e of genEntries) if (e.type === 'consume') add(cnDayOf(e.at), e.userId);
  for (const o of ctx.orders) add(cnDayOf(o.createdAt), o.userId);
  return map;
}

function genEntriesFor(ctx, r) {
  return ctx.S.genEntries({ fromIso: cnDayStartIso(r.fromDay), toIso: cnDayStartIso(dayAdd(r.toDay, 1)) });
}

// ───────────────────────── 1. 经营总览 ─────────────────────────

export async function overview({ days = 30, toDay, now } = {}, sources) {
  const r = makeRange({ days, toDay, now });
  const p = prevRange(r);
  const wide = { fromDay: p.fromDay, toDay: r.toDay };
  const ctx = await loadContext(sources, r);
  const gen = genEntriesFor(ctx, wide);
  const act = activeDays(ctx, wide, gen);
  const costDaily = new Map(ctx.S.costDaily(wide).map((x) => [x.day, x.fen]));

  const series = r.list.map((day) => ({
    day,
    newUsers: 0,
    newMp: 0,
    newWeb: 0,
    newOther: 0,
    active: act.get(day)?.size || 0,
    generations: 0,
    trialGenerations: 0,
    failed: 0,
    revenueFen: 0,
    costFen: costDaily.get(day) || 0,
    payers: 0,
  }));
  const idx = new Map(series.map((s, i) => [s.day, i]));

  const sum = (range) => {
    const out = { newUsers: 0, active: new Set(), generations: 0, trialGenerations: 0, failed: 0, revenueFen: 0, costFen: 0, payers: new Set(), orders: 0 };
    for (const u of ctx.users) if (inRange(cnDayOf(u.createdAt), range)) out.newUsers++;
    for (const [day, set] of act) if (inRange(day, range)) for (const uid of set) out.active.add(uid);
    for (const e of gen) {
      if (!inRange(cnDayOf(e.at), range)) continue;
      if (e.type === 'consume') { out.generations++; if (e.bucket === 'trial') out.trialGenerations++; }
      if (e.type === 'refund') out.failed++;
    }
    for (const o of ctx.orders) {
      if (!isPaidOrder(o) || !inRange(orderPaidDay(o), range)) continue;
      out.revenueFen += o.amountFen;
      out.payers.add(o.userId);
      out.orders++;
    }
    for (const [day, fen] of costDaily) if (inRange(day, range)) out.costFen += fen;
    return out;
  };

  for (const u of ctx.users) {
    const i = idx.get(cnDayOf(u.createdAt));
    if (i == null) continue;
    series[i].newUsers++;
    const pf = platformOf(u);
    if (pf === 'mp') series[i].newMp++;
    else if (pf === 'web') series[i].newWeb++;
    else series[i].newOther++;
  }
  for (const e of gen) {
    const i = idx.get(cnDayOf(e.at));
    if (i == null) continue;
    if (e.type === 'consume') { series[i].generations++; if (e.bucket === 'trial') series[i].trialGenerations++; }
    if (e.type === 'refund') series[i].failed++;
  }
  const payersByDay = new Map();
  for (const o of ctx.orders) {
    if (!isPaidOrder(o)) continue;
    const day = orderPaidDay(o);
    const i = idx.get(day);
    if (i == null) continue;
    series[i].revenueFen += o.amountFen;
    if (!payersByDay.has(day)) payersByDay.set(day, new Set());
    payersByDay.get(day).add(o.userId);
  }
  for (const s of series) s.payers = payersByDay.get(s.day)?.size || 0;

  // 累计用户曲线（区间起点之前的存量 + 每日新增）
  let base = ctx.users.filter((u) => cnDayOf(u.createdAt) < r.fromDay).length;
  for (const s of series) { base += s.newUsers; s.cumulativeUsers = base; }

  const cur = sum(r);
  const prev = sum(p);
  const kpi = (curV, prevV) => ({ value: curV, prev: prevV, change: pctChange(curV, prevV) });
  const activeN = cur.active.size;
  const payersN = cur.payers.size;

  const today = r.toDay;
  const recentActive = (n) => {
    const s = new Set();
    for (let i = 0; i < n; i++) for (const uid of act.get(dayAdd(today, -i)) || []) s.add(uid);
    return s.size;
  };

  const platforms = { mp: 0, web: 0, device: 0 };
  for (const u of ctx.users) platforms[platformOf(u)]++;
  const withNickname = ctx.users.filter((u) => String(u.nickname || '').trim()).length;
  const everPaid = new Set(ctx.orders.filter(isPaidOrder).map((o) => o.userId)).size;
  const everGenerated = ctx.accounts.filter((a) => a.totalGenerated > 0).length;

  const alerts = [];
  const uncredited = ctx.orders.filter((o) => o.status === 'paid' && !o.credited);
  if (uncredited.length) {
    alerts.push({ level: 'serious', text: `${uncredited.length} 笔已付款订单额度未到账，合计 ¥${(uncredited.reduce((s, o) => s + o.amountFen, 0) / 100).toFixed(2)}，需要人工补发` });
  }
  const stalePending = ctx.orders.filter((o) => o.status === 'pending' && Date.now() - Date.parse(o.createdAt) > 30 * 60000);
  if (stalePending.length) alerts.push({ level: 'warning', text: `${stalePending.length} 笔订单超过 30 分钟仍未支付，暂时查不到微信结果；系统每 10 分钟自动重试，也可在「订单财务」手动核对` });
  if (platforms.web > platforms.mp * 3 && platforms.web > 100) {
    alerts.push({ level: 'info', text: `旧的网页匿名账号 ${platforms.web} 个（2026-12-27 前打开网页就会新建，多数是搜索引擎、链接安全扫描和只看一眼的访客，合计只做过 1 首歌，没有费用风险）。现在网页要扫码登录才能创作，不再新建；看真实人数请以小程序用户和活跃用户为准` });
  }
  if (!ctx.trackingStart) alerts.push({ level: 'info', text: '行为采集还没有收到第一条数据：上线新版小程序与网页后，来源、停留、首页互动、分享等指标才会开始累计' });

  return {
    ok: true,
    range: { fromDay: r.fromDay, toDay: r.toDay, days: r.days, prevFromDay: p.fromDay, prevToDay: p.toDay },
    kpis: {
      newUsers: kpi(cur.newUsers, prev.newUsers),
      activeUsers: kpi(activeN, prev.active.size),
      generations: kpi(cur.generations, prev.generations),
      trialGenerations: kpi(cur.trialGenerations, prev.trialGenerations),
      failedGenerations: kpi(cur.failed, prev.failed),
      payers: kpi(payersN, prev.payers.size),
      orders: kpi(cur.orders, prev.orders),
      revenueFen: kpi(cur.revenueFen, prev.revenueFen),
      costFen: kpi(cur.costFen, prev.costFen),
      grossFen: kpi(cur.revenueFen - cur.costFen, prev.revenueFen - prev.costFen),
      arpuFen: kpi(Math.round(rate(cur.revenueFen, activeN)), Math.round(rate(prev.revenueFen, prev.active.size))),
      arppuFen: kpi(Math.round(rate(cur.revenueFen, payersN)), Math.round(rate(prev.revenueFen, prev.payers.size))),
      payRate: kpi(rate(payersN, activeN), rate(prev.payers.size, prev.active.size)),
    },
    pulse: { dau: recentActive(1), wau: recentActive(7), mau: recentActive(30) },
    totals: {
      users: ctx.users.length,
      platforms,
      withNickname,
      everGenerated,
      everPaid,
      revenueFen: ctx.orders.filter(isPaidOrder).reduce((s, o) => s + o.amountFen, 0),
    },
    series,
    alerts,
    tracking: trackingInfo(ctx),
  };
}

function trackingInfo(ctx) {
  const c = ctx.S.analytics.eventCount();
  return {
    startedAt: ctx.trackingStart ? new Date(ctx.trackingStart).toISOString() : '',
    events: c.events,
    lastEventAt: c.lastTs ? new Date(c.lastTs).toISOString() : '',
    demo: ctx.S.analytics.getMeta('demo_data') || '',
  };
}

// ───────────────────────── 2. 转化漏斗 ─────────────────────────

export const FUNNEL_STEPS = [
  { key: 'enter', label: '进入' },
  { key: 'home_view', label: '看到首页' },
  { key: 'home_action', label: '首页有操作' },
  { key: 'record', label: '开始录音' },
  { key: 'submit', label: '提交生成' },
  { key: 'success', label: '拿到歌曲' },
  { key: 'share', label: '分享' },
  { key: 'mv', label: '制作 MV' },
  { key: 'pay', label: '付费' },
];

/** 每个 uid 做过哪些步骤（区间内） */
function stepsByUid(ctx, r, gen) {
  const steps = new Map();
  const mark = (uid, key) => {
    if (!uid) return;
    if (!steps.has(uid)) steps.set(uid, new Set());
    steps.get(uid).add(key);
  };
  const ev = ctx.S.analytics.userEventFirsts({
    ...r,
    events: ['page_view', 'home_action', 'record_start', 'generate_submit', 'generate_success', 'share_open', 'mv_start', 'mv_done', 'pay_open'],
  });
  for (const e of ev) {
    if (e.event === 'page_view') mark(e.uid, 'home_view');
    if (e.event === 'home_action') { mark(e.uid, 'home_action'); }
    if (e.event === 'record_start') { mark(e.uid, 'record'); mark(e.uid, 'home_action'); }
    if (e.event === 'generate_submit') mark(e.uid, 'submit');
    if (e.event === 'generate_success') mark(e.uid, 'success');
    if (e.event === 'share_open') mark(e.uid, 'share');
    if (e.event === 'mv_done' || e.event === 'mv_start') mark(e.uid, 'mv');
  }
  // 权威数据补齐：扣费即「提交生成」，扣费后没退还即「拿到歌曲」（历史用户也能算）
  const refunded = new Set(gen.filter((e) => e.type === 'refund').map((e) => `${e.userId}|${e.ref}`));
  for (const e of gen) {
    if (e.type !== 'consume') continue;
    mark(e.userId, 'submit');
    if (!refunded.has(`${e.userId}|${e.ref}`)) mark(e.userId, 'success');
  }
  for (const o of ctx.orders) if (isPaidOrder(o) && inRange(orderPaidDay(o), r)) mark(o.userId, 'pay');
  return steps;
}

export async function funnel({ days = 30, toDay, now, channel = '', platform = '', cohort = 'new' } = {}, sources) {
  const r = makeRange({ days, toDay, now });
  const ctx = await loadContext(sources, r);
  const gen = genEntriesFor(ctx, r);
  const steps = stepsByUid(ctx, r, gen);

  // 人群：new = 区间内新注册；active = 区间内有任何行为的人
  let people;
  if (cohort === 'active') {
    const act = activeDays(ctx, r, gen);
    const set = new Set();
    for (const s of act.values()) for (const uid of s) set.add(uid);
    people = [...set].map((uid) => ctx.userById.get(uid)).filter(Boolean);
  } else {
    people = ctx.users.filter((u) => inRange(cnDayOf(u.createdAt), r));
  }
  if (platform) people = people.filter((u) => platformOf(u) === platform);
  if (channel) people = people.filter((u) => ctx.channelOf(u) === channel);

  const tracked = people.filter((u) => ctx.attribution.has(u.userId) || steps.get(u.userId)?.has('home_view'));
  const count = (list, key) => (key === 'enter' ? list.length : list.filter((u) => steps.get(u.userId)?.has(key)).length);
  const build = (list) => {
    const out = FUNNEL_STEPS.map((s) => ({ ...s, users: count(list, s.key) }));
    const first = out[0].users;
    out.forEach((s, i) => {
      s.ofFirst = rate(s.users, first);
      s.ofPrev = i === 0 ? 1 : rate(s.users, out[i - 1].users);
    });
    return out;
  };

  // 按渠道拆开（只看有采集数据的新用户，否则渠道全是「采集前注册」没有意义）
  const byChannel = new Map();
  for (const u of people) {
    const ch = ctx.channelOf(u);
    if (!byChannel.has(ch)) byChannel.set(ch, []);
    byChannel.get(ch).push(u);
  }
  const channels = [...byChannel.entries()]
    .map(([ch, list]) => ({ channel: ch, label: channelLabel(ch), paid: isPaidChannel(ch), steps: build(list).map((s) => ({ key: s.key, users: s.users })) }))
    .sort((a, b) => b.steps[0].users - a.steps[0].users);

  return {
    ok: true,
    range: { fromDay: r.fromDay, toDay: r.toDay, days: r.days },
    cohort,
    filters: { channel, platform },
    steps: build(people),
    trackedSteps: build(tracked),
    trackedUsers: tracked.length,
    channels,
    note: '「看到首页」「首页有操作」「开始录音」「分享」只能从行为采集开始后统计；「提交生成」「拿到歌曲」「付费」来自额度流水与订单，历史用户也准确。',
  };
}

// ───────────────────────── 3. 渠道与广告 ─────────────────────────

export async function channels({ days = 30, toDay, now } = {}, sources) {
  const r = makeRange({ days, toDay, now });
  const ctx = await loadContext(sources, r);
  const gen = genEntriesFor(ctx, { fromDay: r.fromDay, toDay: cnDayOf(Date.now()) });
  const steps = stepsByUid(ctx, { fromDay: r.fromDay, toDay: cnDayOf(Date.now()) }, gen);
  const spend = ctx.S.analytics.listAdSpend(r);

  const rows = new Map();
  const row = (ch) => {
    if (!rows.has(ch)) {
      rows.set(ch, { channel: ch, label: channelLabel(ch), paid: isPaidChannel(ch), newUsers: 0, homeAction: 0, generated: 0, shared: 0, mv: 0, payers: 0, revenueFen: 0, spendFen: 0, impressions: 0, clicks: 0 });
    }
    return rows.get(ch);
  };
  for (const u of ctx.users) {
    if (!inRange(cnDayOf(u.createdAt), r)) continue;
    const x = row(ctx.channelOf(u));
    const s = steps.get(u.userId) || new Set();
    x.newUsers++;
    if (s.has('home_action')) x.homeAction++;
    if (s.has('success')) x.generated++;
    if (s.has('share')) x.shared++;
    if (s.has('mv')) x.mv++;
    const paid = (ctx.ordersBy.get(u.userId) || []).filter(isPaidOrder);
    if (paid.length) { x.payers++; x.revenueFen += paid.reduce((t, o) => t + o.amountFen, 0); }
  }
  for (const s of spend) {
    const x = row(s.channel);
    x.spendFen += s.spendFen;
    x.impressions += s.impressions;
    x.clicks += s.clicks;
  }
  const list = [...rows.values()].map((x) => ({
    ...x,
    activationRate: rate(x.generated, x.newUsers),
    shareRate: rate(x.shared, x.generated),
    payRate: rate(x.payers, x.newUsers),
    cpaFen: x.spendFen && x.newUsers ? Math.round(x.spendFen / x.newUsers) : null,
    costPerActivatedFen: x.spendFen && x.generated ? Math.round(x.spendFen / x.generated) : null,
    roi: x.spendFen ? x.revenueFen / x.spendFen : null,
    ctr: x.impressions ? x.clicks / x.impressions : null,
  })).sort((a, b) => b.newUsers - a.newUsers);

  // 广告计划（campaign）粒度
  const camp = new Map();
  for (const u of ctx.users) {
    if (!inRange(cnDayOf(u.createdAt), r)) continue;
    const a = ctx.attribution.get(u.userId);
    if (!a || !isPaidChannel(a.channel)) continue;
    const key = `${a.channel}|${a.campaign || '（未标记）'}`;
    if (!camp.has(key)) camp.set(key, { channel: a.channel, label: channelLabel(a.channel), campaign: a.campaign || '（未标记）', newUsers: 0, generated: 0, payers: 0, revenueFen: 0, spendFen: 0 });
    const c = camp.get(key);
    c.newUsers++;
    if (steps.get(u.userId)?.has('success')) c.generated++;
    const paid = (ctx.ordersBy.get(u.userId) || []).filter(isPaidOrder);
    if (paid.length) { c.payers++; c.revenueFen += paid.reduce((t, o) => t + o.amountFen, 0); }
  }
  for (const s of spend) {
    const key = `${s.channel}|${s.campaign || '（未标记）'}`;
    if (!camp.has(key)) camp.set(key, { channel: s.channel, label: channelLabel(s.channel), campaign: s.campaign || '（未标记）', newUsers: 0, generated: 0, payers: 0, revenueFen: 0, spendFen: 0 });
    camp.get(key).spendFen += s.spendFen;
  }
  const campaigns = [...camp.values()].map((c) => ({
    ...c,
    cpaFen: c.spendFen && c.newUsers ? Math.round(c.spendFen / c.newUsers) : null,
    roi: c.spendFen ? c.revenueFen / c.spendFen : null,
  })).sort((a, b) => b.spendFen - a.spendFen || b.newUsers - a.newUsers);

  const clickUsers = ctx.S.analytics.adClickUsers().filter((x) => inRange(cnDayOf(x.firstTs), r));
  const shares = ctx.S.analytics.shareStats(r);

  return {
    ok: true,
    range: { fromDay: r.fromDay, toDay: r.toDay, days: r.days },
    channels: list,
    campaigns,
    spend,
    adClicks: {
      users: clickUsers.length,
      activated: clickUsers.filter((x) => steps.get(x.uid)?.has('success')).length,
      paid: clickUsers.filter((x) => (ctx.ordersBy.get(x.uid) || []).some(isPaidOrder)).length,
    },
    shares,
    channelDict: Object.fromEntries(Object.entries(CHANNELS).map(([k, v]) => [k, v.label])),
  };
}

/** 广告转化回传素材：点击 ID + 转化动作 + 时间（CSV，可在投放平台手动上传或日后接 API 自动回传） */
export async function adConversionsCsv({ days = 30, toDay, now } = {}, sources) {
  const r = makeRange({ days, toDay, now });
  const ctx = await loadContext(sources, r);
  const gen = ctx.S.genEntries({ fromIso: cnDayStartIso(r.fromDay), toIso: '9999' });
  const firstGen = new Map();
  for (const e of gen) if (e.type === 'consume' && !firstGen.has(e.userId)) firstGen.set(e.userId, e.at);
  const lines = ['click_id,campaign,action,action_time'];
  for (const c of ctx.S.analytics.adClickUsers()) {
    if (!inRange(cnDayOf(c.firstTs), r)) continue;
    lines.push(`${c.adClickId},${c.campaign},ACTIVATE,${new Date(c.firstTs).toISOString()}`);
    if (firstGen.has(c.uid)) lines.push(`${c.adClickId},${c.campaign},REGISTER,${firstGen.get(c.uid)}`);
    for (const o of (ctx.ordersBy.get(c.uid) || []).filter(isPaidOrder)) {
      lines.push(`${c.adClickId},${c.campaign},PURCHASE,${o.paidAt || o.updatedAt}`);
    }
  }
  return lines.join('\n');
}

// ───────────────────────── 4. 首页体验 ─────────────────────────

export const DWELL_BUCKETS = [
  { key: 'lt3', label: '3 秒内', max: 3000 },
  { key: 'lt10', label: '3–10 秒', max: 10000 },
  { key: 'lt30', label: '10–30 秒', max: 30000 },
  { key: 'lt60', label: '30–60 秒', max: 60000 },
  { key: 'lt180', label: '1–3 分钟', max: 180000 },
  { key: 'gte180', label: '3 分钟以上', max: Infinity },
];

const ACTION_LABEL = {
  record: '按下录音键',
  demo_play: '试听示例',
  knob_style: '拨风格旋钮',
  knob_mood: '拨情绪旋钮',
  knob_track: '切换示例',
  recover: '找回上次创作',
  works: '去看作品',
  resume: '继续上次生成',
  privacy: '查看隐私说明',
};

const TARGET_LABEL = {
  friend: '转发好友 / 群', timeline: '朋友圈', poster: '海报', link: '复制链接', file: '音频文件', video_album: 'MV 存相册', video_friend: 'MV 发好友',
};

/** 用户时间线：把渠道、首页操作、分享方式、问卷答案换成中文，后台直接显示 */
function labelTimelineEvent(e) {
  const p = { ...(e.props || {}) };
  if (p.channel) p.channel = channelLabel(p.channel);
  if (p.action) p.action = ACTION_LABEL[p.action] || p.action;
  if (p.target) p.target = TARGET_LABEL[p.target] || p.target;
  if (p.a && SURVEY_LABEL[p.a]) p.answer = SURVEY_LABEL[p.a];
  return { ...e, props: p };
}

const SURVEY_LABEL = { clear: '一看就懂', took_time: '琢磨了一会儿', confused: '没看懂' };

export async function home({ days = 30, toDay, now } = {}, sources) {
  const r = makeRange({ days, toDay, now });
  const S = sources || (await defaultSources());
  const dwell = S.analytics.homeDwellSamples(r);
  const sessions = S.analytics.homeSessions(r);
  const actions = S.analytics.homeActionCounts(r);
  const survey = S.analytics.surveyCounts({ ...r, q: 'home_clarity' });

  // 每次首页停留合并到会话：一个会话里多次进出首页，取累计
  const buckets = DWELL_BUCKETS.map((b) => ({ key: b.key, label: b.label, n: 0 }));
  const durs = dwell.map((x) => x.durMs);
  for (const d of durs) {
    const i = DWELL_BUCKETS.findIndex((b) => d < b.max);
    buckets[i < 0 ? buckets.length - 1 : i].n++;
  }

  // 首个会话 = 每个 uid 最早的那个会话（新用户第一次打开）
  const firstSessionOf = new Map();
  for (const s of sessions) {
    const cur = firstSessionOf.get(s.uid);
    if (!cur || s.viewTs < cur.viewTs) firstSessionOf.set(s.uid, s);
  }
  const firsts = [...firstSessionOf.values()];
  const summarize = (list) => {
    const acted = list.filter((s) => s.actionTs != null);
    const within60 = acted.filter((s) => s.actionTs - s.viewTs <= 60000);
    const quickBounce = list.filter((s) => s.actionTs == null && s.maxDwell > 0 && s.maxDwell < 10000);
    const ttfa = acted.map((s) => Math.max(0, s.actionTs - s.viewTs));
    return {
      sessions: list.length,
      actedRate: rate(acted.length, list.length),
      understoodRate: rate(within60.length, list.length),
      quickBounceRate: rate(quickBounce.length, list.length),
      medianTimeToActionMs: median(ttfa),
      p75TimeToActionMs: quantile(ttfa, 0.75),
    };
  };

  const surveyTotal = survey.reduce((s, x) => s + x.users, 0);
  return {
    ok: true,
    range: { fromDay: r.fromDay, toDay: r.toDay, days: r.days },
    dwell: {
      samples: durs.length,
      medianMs: median(durs),
      p75Ms: quantile(durs, 0.75),
      buckets,
    },
    firstVisit: summarize(firsts),
    allVisits: summarize(sessions),
    actions: actions.map((a) => ({ ...a, label: ACTION_LABEL[a.action] || a.action })),
    survey: {
      total: surveyTotal,
      answers: ['clear', 'took_time', 'confused'].map((k) => {
        const users = survey.find((x) => x.answer === k)?.users || 0;
        return { key: k, label: SURVEY_LABEL[k], users, share: rate(users, surveyTotal) };
      }),
    },
    definitions: {
      understoodRate: '看懂率（行为）= 首页出现后 60 秒内做出关键操作（按录音键、试听示例、拨旋钮等）的会话占比',
      quickBounceRate: '秒退率 = 首页停留不到 10 秒、没做任何操作就离开的会话占比',
      survey: '主动反馈 = 用户第一次拿到歌曲后，结果页底部一次性小问卷「第一次打开时，知道怎么用吗？」',
    },
  };
}

// ───────────────────────── 5. 增长与留存 ─────────────────────────

export async function retention({ weeks = 8, toDay, now } = {}, sources) {
  const nWeeks = Math.max(2, Math.min(26, Math.round(Number(weeks) || 8)));
  const end = toDay || cnDayOf(now || Date.now());
  // 周一为一周开始
  const endDate = new Date(`${end}T00:00:00Z`);
  const weekday = (endDate.getUTCDay() + 6) % 7;
  const thisMonday = dayAdd(end, -weekday);
  const firstMonday = dayAdd(thisMonday, -(nWeeks - 1) * 7);
  const r = { fromDay: firstMonday, toDay: end };
  const ctx = await loadContext(sources, r);
  const gen = genEntriesFor(ctx, r);
  const act = activeDays(ctx, r, gen);
  const activeByUid = new Map();
  for (const [day, set] of act) for (const uid of set) {
    if (!activeByUid.has(uid)) activeByUid.set(uid, new Set());
    activeByUid.get(uid).add(day);
  }

  const cohorts = [];
  for (let w = 0; w < nWeeks; w++) {
    const wStart = dayAdd(firstMonday, w * 7);
    const wEnd = dayAdd(wStart, 6);
    const members = ctx.users.filter((u) => {
      const d = cnDayOf(u.createdAt);
      return d >= wStart && d <= wEnd;
    });
    const weeksAfter = [];
    for (let k = 1; k < nWeeks - w; k++) {
      const s = dayAdd(wStart, k * 7);
      const e = dayAdd(s, 6);
      const back = members.filter((u) => [...(activeByUid.get(u.userId) || [])].some((d) => d >= s && d <= e)).length;
      weeksAfter.push({ week: k, users: back, rate: rate(back, members.length) });
    }
    cohorts.push({ weekStart: wStart, size: members.length, mp: members.filter((u) => platformOf(u) === 'mp').length, weeksAfter });
  }

  // 日留存：次日 / 7 日 / 30 日（在第 N 天有活跃）
  const dayRet = (n) => {
    let base = 0;
    let back = 0;
    for (const u of ctx.users) {
      const d0 = cnDayOf(u.createdAt);
      if (!d0 || d0 < r.fromDay || dayAdd(d0, n) > end) continue;
      base++;
      if (activeByUid.get(u.userId)?.has(dayAdd(d0, n))) back++;
    }
    return { base, back, rate: rate(back, base) };
  };

  return {
    ok: true,
    range: { fromDay: r.fromDay, toDay: end, weeks: nWeeks },
    cohorts,
    day1: dayRet(1),
    day7: dayRet(7),
    day30: dayRet(30),
    note: '活跃 = 当天有行为事件、生成扣费或下单。行为采集上线前只有生成和下单两种记录，那段时间的留存会偏低。',
  };
}

// ───────────────────────── 6. 用户习惯 ─────────────────────────

export const SEGMENTS = {
  browse_only: { label: '只看没录', desc: '看过首页，从没按下录音键' },
  recorded_no_gen: { label: '录了没生成', desc: '录过音，但没提交生成' },
  trial_churn: { label: '试用后流失', desc: '用过免费生成，没付费，14 天没再来' },
  active_creator: { label: '活跃创作者', desc: '区间内生成 3 次以上' },
  sharer: { label: '爱分享', desc: '区间内分享 2 次以上' },
  payer: { label: '付费用户', desc: '有过成功付款' },
  sleeping_payer: { label: '沉睡付费用户', desc: '付过费，但 14 天没来' },
};

function segmentsOf(u, info) {
  const tags = [];
  const idleDays = info.lastActiveTs ? (Date.now() - info.lastActiveTs) / DAY_MS : Infinity;
  if (info.homeViewed && !info.recorded && !info.generations) tags.push('browse_only');
  if (info.recorded && !info.generations) tags.push('recorded_no_gen');
  if (info.generations > 0 && !info.paidFen && idleDays > 14) tags.push('trial_churn');
  if (info.rangeGenerations >= 3) tags.push('active_creator');
  if (info.rangeShares >= 2) tags.push('sharer');
  if (info.paidFen > 0) tags.push('payer');
  if (info.paidFen > 0 && idleDays > 14) tags.push('sleeping_payer');
  return tags;
}

/** 每个用户的行为汇总（用户列表与习惯分析共用） */
async function userFacts(ctx, r) {
  const gen = genEntriesFor(ctx, r);
  const genAll = ctx.S.genEntries({});
  const rangeGen = new Map();
  for (const e of gen) if (e.type === 'consume') rangeGen.set(e.userId, (rangeGen.get(e.userId) || 0) + 1);
  const firstGenAt = new Map();
  const secondGenAt = new Map();
  for (const e of genAll) {
    if (e.type !== 'consume') continue;
    if (!firstGenAt.has(e.userId)) firstGenAt.set(e.userId, e.at);
    else if (!secondGenAt.has(e.userId)) secondGenAt.set(e.userId, e.at);
  }
  const activity = new Map(ctx.S.analytics.perUserActivity().map((a) => [a.uid, a]));
  const ev = ctx.S.analytics.userEventFirsts({ fromDay: '0000-00-00', toDay: '9999-99-99', events: ['page_view', 'record_start', 'share_open'] });
  const evBy = new Map();
  for (const e of ev) {
    if (!evBy.has(e.uid)) evBy.set(e.uid, {});
    evBy.get(e.uid)[e.event] = e;
  }
  const rangeShares = new Map(
    ctx.S.analytics.userEventFirsts({ ...r, events: ['share_open'] }).map((e) => [e.uid, e.n]),
  );
  const costBy = new Map(ctx.S.costByUser().map((c) => [c.userId, c.fen]));

  const facts = new Map();
  for (const u of ctx.users) {
    const acc = ctx.accountBy.get(u.userId);
    const orders = ctx.ordersBy.get(u.userId) || [];
    const paid = orders.filter(isPaidOrder);
    const a = activity.get(u.userId);
    const evs = evBy.get(u.userId) || {};
    const lastSeen = Date.parse(u.lastSeenAt || '') || 0;
    const info = {
      generations: acc?.totalGenerated || 0,
      rangeGenerations: rangeGen.get(u.userId) || 0,
      trialRemaining: acc?.trialRemaining || 0,
      paidBalance: acc?.paidBalance || 0,
      paidFen: paid.reduce((s, o) => s + o.amountFen, 0),
      paidOrders: paid.length,
      orders: orders.length,
      works: (ctx.worksBy.get(u.userId) || []).filter((w) => w.status !== 'deleted').length,
      shares: a?.shares || 0,
      rangeShares: rangeShares.get(u.userId) || 0,
      mvs: a?.mvs || 0,
      downloads: a?.downloads || 0,
      homeMs: a?.homeMs || 0,
      events: a?.n || 0,
      homeViewed: Boolean(evs.page_view),
      recorded: Boolean(evs.record_start),
      firstGenAt: firstGenAt.get(u.userId) || '',
      secondGenAt: secondGenAt.get(u.userId) || '',
      firstPaidAt: paid.map((o) => o.paidAt || o.updatedAt).sort()[0] || '',
      lastActiveTs: Math.max(lastSeen, a?.lastTs || 0),
      costFen: costBy.get(u.userId) || 0,
    };
    info.segments = segmentsOf(u, info);
    facts.set(u.userId, info);
  }
  return facts;
}

export async function habits({ days = 30, toDay, now } = {}, sources) {
  const r = makeRange({ days, toDay, now });
  const ctx = await loadContext(sources, r);
  const facts = await userFacts(ctx, r);
  const gen = genEntriesFor(ctx, r);

  // 星期 × 小时热力：行为事件为主；采集前用生成扣费时间补
  const heat = Array.from({ length: 7 }, () => Array(24).fill(0));
  const hourly = ctx.S.analytics.hourlyActivity(r);
  if (hourly.length) {
    for (const h of hourly) heat[(new Date(`${h.day}T00:00:00Z`).getUTCDay() + 6) % 7][h.hour] += h.users;
  } else {
    for (const e of gen) {
      if (e.type !== 'consume') continue;
      const t = Date.parse(e.at) + CN_OFFSET_MS;
      const dt = new Date(t);
      heat[(dt.getUTCDay() + 6) % 7][dt.getUTCHours()] += 1;
    }
  }

  // 风格偏好（作品风格字段，取逗号前第一个词归类）
  const styleCount = new Map();
  for (const w of ctx.works) {
    if (!inRange(cnDayOf(w.createdAt), r)) continue;
    const s = String(w.style || '').split(/[,，/、|]/)[0].trim().slice(0, 16) || '未标注';
    styleCount.set(s, (styleCount.get(s) || 0) + 1);
  }
  const styles = [...styleCount.entries()].map(([style, n]) => ({ style, n })).sort((a, b) => b.n - a.n);
  const topStyles = styles.slice(0, 8);
  const otherN = styles.slice(8).reduce((s, x) => s + x.n, 0);
  if (otherN) topStyles.push({ style: '其他', n: otherN });

  // 人均生成次数分布（累计）
  const genBuckets = [
    { label: '0 次', min: 0, max: 0 },
    { label: '1 次', min: 1, max: 1 },
    { label: '2 次', min: 2, max: 2 },
    { label: '3–5 次', min: 3, max: 5 },
    { label: '6–10 次', min: 6, max: 10 },
    { label: '11 次以上', min: 11, max: Infinity },
  ].map((b) => ({ label: b.label, n: [...facts.values()].filter((f) => f.generations >= b.min && f.generations <= b.max).length }));

  // 第一次到第二次生成的间隔
  const gaps = [];
  const toPay = [];
  for (const [uid, f] of facts) {
    if (f.firstGenAt && f.secondGenAt) gaps.push((Date.parse(f.secondGenAt) - Date.parse(f.firstGenAt)) / 3600000);
    const u = ctx.userById.get(uid);
    if (f.firstPaidAt && u) toPay.push((Date.parse(f.firstPaidAt) - Date.parse(u.createdAt)) / DAY_MS);
  }

  const segCount = Object.fromEntries(Object.keys(SEGMENTS).map((k) => [k, 0]));
  for (const f of facts.values()) for (const t of f.segments) segCount[t]++;

  const generated = [...facts.values()].filter((f) => f.generations > 0);
  const paidUsers = generated.filter((f) => f.paidFen > 0);
  const repeat = generated.filter((f) => f.generations >= 2);

  // 自动洞察：只陈述数据里能直接看出来的事实
  const insights = [];
  let peak = { d: 0, h: 0, v: 0 };
  heat.forEach((row, d) => row.forEach((v, h) => { if (v > peak.v) peak = { d, h, v }; }));
  if (peak.v > 0) insights.push(`最活跃的时段是星期${'一二三四五六日'[peak.d]} ${peak.h}:00–${peak.h + 1}:00。`);
  if (generated.length) insights.push(`生成过歌的 ${generated.length} 人里，${(rate(repeat.length, generated.length) * 100).toFixed(0)}% 生成了 2 次以上，${(rate(paidUsers.length, generated.length) * 100).toFixed(1)}% 付过费。`);
  if (gaps.length) insights.push(`第一次到第二次生成，中位间隔 ${median(gaps).toFixed(1)} 小时。`);
  if (toPay.length) insights.push(`从注册到第一次付费，中位用时 ${median(toPay).toFixed(1)} 天。`);
  if (topStyles.length && topStyles[0].style !== '未标注') insights.push(`区间内最常见的风格是「${topStyles[0].style}」，占 ${(rate(topStyles[0].n, styles.reduce((s, x) => s + x.n, 0)) * 100).toFixed(0)}%。`);
  if (segCount.recorded_no_gen > 0) insights.push(`${segCount.recorded_no_gen} 人录了音却没提交生成：可以重点看录音后到提交前这一步。`);

  return {
    ok: true,
    range: { fromDay: r.fromDay, toDay: r.toDay, days: r.days },
    heat,
    heatSource: hourly.length ? 'events' : 'generations',
    styles: topStyles,
    generationBuckets: genBuckets,
    medianSecondGenHours: median(gaps),
    medianDaysToFirstPay: median(toPay),
    repeatRate: rate(repeat.length, generated.length),
    segments: Object.entries(SEGMENTS).map(([key, v]) => ({ key, ...v, users: segCount[key] })),
    insights,
  };
}

// ───────────────────────── 7. 用户列表与详情 ─────────────────────────

export async function userList({ q = '', platform = '', channel = '', segment = '', sort = 'lastActive', limit = 50, offset = 0, days = 30 } = {}, sources) {
  const r = makeRange({ days });
  const ctx = await loadContext(sources, r);
  const facts = await userFacts(ctx, r);
  const needle = String(q || '').trim().toLowerCase();
  let rows = ctx.users.map((u) => {
    const f = facts.get(u.userId);
    const ch = ctx.channelOf(u);
    return {
      userId: u.userId,
      nickname: String(u.nickname || ''),
      avatarUrl: String(u.avatarUrl || ''),
      status: u.status,
      platform: platformOf(u),
      channel: ch,
      channelLabel: channelLabel(ch),
      createdAt: u.createdAt,
      lastActiveAt: f.lastActiveTs ? new Date(f.lastActiveTs).toISOString() : u.lastSeenAt,
      devices: Array.isArray(u.devices) ? u.devices.length : 0,
      ...f,
    };
  });
  if (needle) rows = rows.filter((x) => x.userId.toLowerCase().includes(needle) || x.nickname.toLowerCase().includes(needle));
  if (platform) rows = rows.filter((x) => x.platform === platform);
  if (channel) rows = rows.filter((x) => x.channel === channel);
  if (segment) rows = rows.filter((x) => x.segments.includes(segment));
  const sorters = {
    lastActive: (a, b) => (b.lastActiveTs || 0) - (a.lastActiveTs || 0),
    created: (a, b) => String(b.createdAt).localeCompare(String(a.createdAt)),
    generations: (a, b) => b.generations - a.generations,
    paid: (a, b) => b.paidFen - a.paidFen,
    shares: (a, b) => b.shares - a.shares,
  };
  rows.sort(sorters[sort] || sorters.lastActive);
  const total = rows.length;
  const lim = Math.max(1, Math.min(500, Number(limit) || 50));
  const off = Math.max(0, Number(offset) || 0);
  return {
    ok: true,
    total,
    offset: off,
    limit: lim,
    users: rows.slice(off, off + lim),
    platformLabels: PLATFORM_LABEL,
    segmentLabels: Object.fromEntries(Object.entries(SEGMENTS).map(([k, v]) => [k, v.label])),
  };
}

export async function userDetail(userId, sources) {
  const ctx = await loadContext(sources, makeRange({ days: 30 }));
  const u = ctx.userById.get(userId) || (await ctx.S.users()).find((x) => x.userId === userId);
  if (!u) return { ok: false, error: '用户不存在' };
  const facts = (await userFacts(ctx, makeRange({ days: 30 }))).get(u.userId) || {};
  const ch = ctx.channelOf(u);
  return {
    ok: true,
    user: {
      userId: u.userId,
      nickname: u.nickname || '',
      avatarUrl: u.avatarUrl || '',
      status: u.status,
      platform: platformOf(u),
      platformLabel: PLATFORM_LABEL[platformOf(u)],
      channel: ch,
      channelLabel: channelLabel(ch),
      createdAt: u.createdAt,
      lastSeenAt: u.lastSeenAt,
      devices: Array.isArray(u.devices) ? u.devices.length : 0,
      hasWechat: Boolean(u.identities?.openid),
      mergedFrom: u.mergedFrom || [],
    },
    attribution: ctx.attribution.get(u.userId) || null,
    facts,
    orders: (ctx.ordersBy.get(u.userId) || []).slice(0, 50),
    works: (ctx.worksBy.get(u.userId) || []).slice(0, 50),
    ledger: ctx.S.ledgerOf(u.userId),
    timeline: ctx.S.analytics.userTimeline(u.userId, { limit: 150 }).map(labelTimelineEvent),
  };
}

// ───────────────────────── 8. 订单财务 ─────────────────────────

export async function finance({ days = 30, toDay, now } = {}, sources) {
  const r = makeRange({ days, toDay, now });
  const ctx = await loadContext(sources, r);
  const costDaily = new Map(ctx.S.costDaily(r).map((x) => [x.day, x.fen]));
  const series = r.list.map((day) => ({ day, revenueFen: 0, paidOrders: 0, createdOrders: 0, closedOrders: 0, costFen: costDaily.get(day) || 0 }));
  const idx = new Map(series.map((s, i) => [s.day, i]));
  const bySku = new Map();
  const byChannel = new Map();
  const paidCountBy = new Map();
  let created = 0;
  let paidN = 0;
  let revenue = 0;
  for (const o of ctx.orders) {
    const cd = cnDayOf(o.createdAt);
    if (inRange(cd, r)) {
      created++;
      const i = idx.get(cd);
      series[i].createdOrders++;
      if (o.status === 'closed') series[i].closedOrders++;
    }
    if (isPaidOrder(o)) paidCountBy.set(o.userId, (paidCountBy.get(o.userId) || 0) + 1);
    if (!isPaidOrder(o)) continue;
    const pd = orderPaidDay(o);
    if (!inRange(pd, r)) continue;
    paidN++;
    revenue += o.amountFen;
    const i = idx.get(pd);
    series[i].revenueFen += o.amountFen;
    series[i].paidOrders++;
    const sk = bySku.get(o.sku) || { sku: o.sku, orders: 0, revenueFen: 0, credits: 0 };
    sk.orders++; sk.revenueFen += o.amountFen; sk.credits += o.credits || 0;
    bySku.set(o.sku, sk);
    const pc = byChannel.get(o.channel) || { channel: o.channel, orders: 0, revenueFen: 0 };
    pc.orders++; pc.revenueFen += o.amountFen;
    byChannel.set(o.channel, pc);
  }
  const costFen = [...costDaily.values()].reduce((s, v) => s + v, 0);
  const payers = new Set(ctx.orders.filter((o) => isPaidOrder(o) && inRange(orderPaidDay(o), r)).map((o) => o.userId));
  const repeatPayers = [...payers].filter((uid) => (paidCountBy.get(uid) || 0) >= 2).length;
  const statusCount = { pending: 0, paid: 0, credited: 0, closed: 0 };
  for (const o of ctx.orders) if (inRange(cnDayOf(o.createdAt), r)) statusCount[o.status] = (statusCount[o.status] || 0) + 1;
  const costBreakdown = ctx.S.costStats({ from: cnDayStartIso(r.fromDay), to: cnDayStartIso(dayAdd(r.toDay, 1)) });
  const payIntents = ctx.S.analytics.userEventFirsts({ ...r, events: ['pay_open'] }).length;

  // 付款健康：区间内每笔下单最后去了哪 —— 到账 / 还在等 / 按原因关闭；再配上小程序上报的失败原因
  const createdIn = ctx.orders.filter((o) => inRange(cnDayOf(o.createdAt), r));
  const closedBy = new Map();
  for (const o of createdIn) {
    if (o.status !== 'closed') continue;
    const key = closeReasonKey(o.closeReason) || 'other';
    const g = closedBy.get(key) || { key, label: CLOSE_REASON_LABEL[key] || key, orders: 0, users: new Set() };
    g.orders++;
    g.users.add(o.userId);
    closedBy.set(key, g);
  }
  const chanOf = new Map();
  for (const o of createdIn) {
    const c = chanOf.get(o.channel) || { channel: o.channel, created: 0, paid: 0, users: new Set(), payers: new Set() };
    c.created++;
    c.users.add(o.userId);
    if (isPaidOrder(o)) { c.paid++; c.payers.add(o.userId); }
    chanOf.set(o.channel, c);
  }
  const pf = ctx.S.analytics.payFailStats ? ctx.S.analytics.payFailStats(r) : { rows: [] };
  const clientBy = new Map();
  for (const x of pf.rows) {
    const k = x.reason || 'other';
    const g = clientBy.get(k) || { key: k, label: PAY_REASON_LABEL[k] || k, n: 0, codes: new Set(), os: new Set() };
    g.n += x.n;
    if (x.code) g.codes.add(x.code);
    if (x.os) g.os.add(x.os);
    clientBy.set(k, g);
  }
  const payHealth = {
    created: createdIn.length,
    paid: createdIn.filter(isPaidOrder).length,
    pending: createdIn.filter((o) => o.status === 'pending').length,
    closed: [...closedBy.values()].map((g) => ({ key: g.key, label: g.label, orders: g.orders, users: g.users.size })).sort((a, b) => b.orders - a.orders),
    byChannel: [...chanOf.values()].map((c) => ({ channel: c.channel, created: c.created, paid: c.paid, users: c.users.size, payers: c.payers.size })),
    clientFails: [...clientBy.values()].map((g) => ({ key: g.key, label: g.label, n: g.n, codes: [...g.codes].slice(0, 6).join(' '), os: [...g.os].join(' ') })).sort((a, b) => b.n - a.n),
  };

  return {
    ok: true,
    range: { fromDay: r.fromDay, toDay: r.toDay, days: r.days },
    summary: {
      revenueFen: revenue,
      paidOrders: paidN,
      createdOrders: created,
      paySuccessRate: rate(statusCount.paid + statusCount.credited, created),
      avgOrderFen: Math.round(rate(revenue, paidN)),
      payers: payers.size,
      repeatPayerRate: rate(repeatPayers, payers.size),
      costFen,
      grossFen: revenue - costFen,
      grossMargin: revenue ? (revenue - costFen) / revenue : null,
      uncreditedFen: ctx.orders.filter((o) => o.status === 'paid' && !o.credited).reduce((s, o) => s + o.amountFen, 0),
      payIntentUsers: payIntents,
      statusCount,
    },
    series,
    bySku: [...bySku.values()].sort((a, b) => b.revenueFen - a.revenueFen),
    byPayChannel: [...byChannel.values()],
    costBreakdown: costBreakdown.rows.map((x) => ({ provider: x.provider, action: x.action, fen: Number(x.totalFen) || 0, n: Number(x.n) || 0 })),
    payHealth,
  };
}

// ───────────────────────── 网页端漏斗 ─────────────────────────

/**
 * 网页端：打开网页 → 点扫码登录 → 登录成功 → 在网页上生成 → 在网页上付款 → 公开歌曲主页。
 * 各步是各自去重的人数（网页量小，看趋势和卡点足够）；付款只认订单表的网页扫码订单（wx_native）。
 */
export async function webFunnel({ days = 30, toDay, now } = {}, sources) {
  const r = makeRange({ days, toDay, now });
  const S = sources || (await defaultSources());
  const w = S.analytics.webFunnelStats ? S.analytics.webFunnelStats(r) : {};
  let orders = [];
  try { orders = (await S.orders()) || []; } catch { orders = []; }
  const native = orders.filter((o) => o.channel === 'wx_native' && inRange(cnDayOf(o.createdAt), r));
  const nativePaid = native.filter(isPaidOrder);
  const steps = [
    { key: 'visit', label: '打开网页', users: w.visitors || 0 },
    { key: 'login_open', label: '点了扫码登录', users: w.loginOpen || 0 },
    { key: 'login_ok', label: '扫码登录成功', users: w.loginOk || 0 },
    { key: 'generate', label: '在网页上生成', users: w.generated || 0 },
    { key: 'pay', label: '在网页上付款', users: new Set(nativePaid.map((o) => o.userId)).size },
    { key: 'homepage', label: '公开歌曲主页', users: w.homepagePublishers || 0 },
  ];
  const first = steps[0].users;
  steps.forEach((s, i) => {
    s.ofFirst = rate(s.users, first);
    s.ofPrev = i === 0 ? 1 : rate(s.users, steps[i - 1].users);
  });
  return {
    ok: true,
    range: { fromDay: r.fromDay, toDay: r.toDay, days: r.days },
    steps,
    extra: {
      generations: w.generations || 0,
      nativeOrders: native.length,
      nativePaid: nativePaid.length,
      nativeFen: nativePaid.reduce((s, o) => s + (Number(o.amountFen) || 0), 0),
      homepageViews: w.homepageViews || 0,
      homepagePlays: w.homepagePlays || 0,
      homepageCta: w.homepageCta || 0,
      showcasePlays: w.showcasePlays || 0,
      showcaseListeners: w.showcaseListeners || 0,
    },
    note: '各步是各自去重的人数，不是同一批人逐步追踪。「在网页上生成」从 2026-12-28 起才区分网页和小程序，之前的网页生成不计入。',
  };
}

// ───────────────────────── 歌曲质量与传播 ─────────────────────────

const SOURCE_LABEL = { douyin: '抖音', xhs: '小红书', channels: '视频号', friend: '朋友', other: '其他', dismissed: '跳过' };

/**
 * 歌曲质量（听完率、A/B 喜欢）+ 出歌速度与成功率 + 订阅消息 + 运行时错误 + 「从哪看到我们」。
 * 行为类数据只能从新版小程序上线后开始有。
 */
const PAY_REASON_LABEL = {
  cancel: '自己关了付款面板',
  region: '苹果账号不是大陆地区',
  version: '微信版本太旧',
  sign: '签名 / 登录状态不对',
  network: '网络问题',
  other: '其他',
};

export async function quality({ days = 30, toDay, now } = {}, sources) {
  const r = makeRange({ days, toDay, now });
  const S = sources || (await defaultSources());
  const q = S.analytics.qualityStats(r);
  const sum = (list, page) => list.filter((x) => x.page === page).reduce((a, x) => a + x.n, 0);
  const ownerPlays = sum(q.plays, 'detail');
  const ownerEnds = sum(q.ends, 'detail');
  const friendPlays = sum(q.plays, 'detail_friend');
  const friendEnds = sum(q.ends, 'detail_friend');
  const likeOf = (side) => q.likes.filter((x) => x.variant === side).reduce((a, x) => a + (x.v === 'like' ? x.n : -x.n), 0);

  const secs = q.speed.map((x) => x.sec);
  const speedDaily = r.list.map((day) => {
    const v = q.speed.filter((x) => x.day === day).map((x) => x.sec);
    return { day, p50: v.length ? median(v) : 0, p90: v.length ? quantile(v, 0.9) : 0, n: v.length };
  });
  const out = (event) => q.outcome.filter((x) => x.event === event).reduce((a, x) => a + x.n, 0);
  const success = out('generate_success');
  const failed = out('generate_fail');

  const accept = q.notifyOpt.filter((x) => x.v === 'accept').reduce((a, x) => a + x.n, 0);
  const asked = q.notifyOpt.reduce((a, x) => a + x.n, 0);
  let notifySent = null;
  try {
    const { songReadyStats } = await import('../notify/songReady.js');
    const from = Date.parse(cnDayStartIso(r.fromDay));
    notifySent = songReadyStats({ fromTs: from, toTs: from + r.days * DAY_MS }).sent;
  } catch { notifySent = null; }

  const source = S.analytics.surveyCounts({ ...r, q: 'source' })
    .map((x) => ({ key: x.answer, label: SOURCE_LABEL[x.answer] || x.answer, users: x.users }))
    .sort((a, b) => b.users - a.users);

  // 付款卡在哪：客户端失败上报 + 订单库里真实的下单 / 到账
  const pf = S.analytics.payFailStats ? S.analytics.payFailStats(r) : { opens: 0, openUsers: 0, rows: [], daily: [] };
  let orders = [];
  try { orders = (await S.orders()) || []; } catch { orders = []; }
  const inRange = orders.filter((o) => { const d = cnDayOf(o.createdAt); return d >= r.fromDay && d <= r.toDay; });
  const paidOrders = inRange.filter((o) => o.credited || o.status === 'credited' || o.status === 'paid');
  const byReason = {};
  for (const x of pf.rows) byReason[x.reason] = (byReason[x.reason] || 0) + x.n;
  const pay = {
    opens: pf.opens, openUsers: pf.openUsers,
    ordersCreated: inRange.length, ordersPaid: paidOrders.length,
    paidFen: paidOrders.reduce((a, o) => a + (Number(o.amountFen) || 0), 0),
    fails: pf.rows.filter((x) => x.reason !== 'cancel').reduce((a, x) => a + x.n, 0),
    cancels: byReason.cancel || 0,
    reasons: Object.entries(byReason).map(([key, n]) => ({ key, label: PAY_REASON_LABEL[key] || key, n })).sort((a, b) => b.n - a.n),
    codes: pf.rows.slice(0, 15),
    daily: r.list.map((day) => ({
      day,
      fails: (pf.daily.find((x) => x.day === day) || {}).n || 0,
      paid: paidOrders.filter((o) => cnDayOf(o.paidAt || o.createdAt) === day).length,
    })),
  };

  return {
    range: r,
    pay,
    songs: {
      ownerPlays, ownerEnds, ownerEndRate: rate(ownerEnds, ownerPlays),
      friendPlays, friendEnds, friendEndRate: rate(friendEnds, friendPlays),
      likesA: Math.max(0, likeOf('A')), likesB: Math.max(0, likeOf('B')),
    },
    speed: {
      samples: secs.length, p50: median(secs), p90: quantile(secs, 0.9),
      success, failed, failRate: rate(failed, success + failed),
      daily: speedDaily,
    },
    notify: { asked, accept, acceptRate: rate(accept, asked), sent: notifySent },
    errors: { top: q.errors, daily: r.list.map((day) => ({ day, n: (q.errorDaily.find((x) => x.day === day) || {}).n || 0 })) },
    source,
    definitions: {
      endRate: '听完率 = 完整版播放到最后的次数 ÷ 点播放的次数（高潮片段不算）',
      speed: '出歌耗时 = 从提交到两首都做好（含转存和剪高潮）的秒数',
      viral: '带来的新创作者 = 从别人分享的歌进来、7 天内做了自己第一首的人',
      pay: '点购买 = 点了套餐的次数；付成 = 订单库里已到账的订单；失败原因来自 2.0.1 起的小程序上报',
    },
  };
}

/** 分享 → 好友收听 → 好友也做了一首 */
export async function viral({ days = 30, toDay, now } = {}, sources) {
  const r = makeRange({ days, toDay, now });
  const S = sources || (await defaultSources());
  const v = S.analytics.viralStats(r);
  const byDay = new Map(v.daily.map((x) => [x.day, x]));
  return {
    range: r,
    sharers: v.sharers,
    shares: v.shares,
    shareViews: v.shareViews,
    sharedSongs: v.sharedSongs,
    refCreators: v.refCreators,
    viewsPerShare: rate(v.shareViews, v.shares),
    creatorsPerSharer: rate(v.refCreators, v.sharers),
    daily: r.list.map((day) => ({ day, shares: byDay.get(day)?.shares || 0, views: byDay.get(day)?.views || 0, refs: byDay.get(day)?.refs || 0 })),
    topSongs: v.topSongs,
  };
}

export const __test = { makeRange, platformOf, segmentsOf, median, quantile, dayAdd, dayDiff, cnDayStartIso };
