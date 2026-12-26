// 生成「模拟经营数据」，只用于本地查看后台页面效果。
//
// ⚠️ 安全护栏：
//   - 必须显式给 --dir <目录>，数据全部写进这个目录；拒绝写进项目的 data/（那是真实数据的默认位置）。
//   - NODE_ENV=production 时拒绝运行。
//   - 目标目录里如果已有不是本脚本生成的库，拒绝运行（防止把模拟数据混进真实数据）。
//   - 生成的数据带标记 meta.demo_data，后台会在页面顶部显示「模拟数据」提示；昵称一律以「模拟·」开头。
//
// 用法：node tools/seed-demo-analytics.mjs --dir <空目录或之前的演示目录>

import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const dirArg = args[args.indexOf('--dir') + 1];
if (!args.includes('--dir') || !dirArg) {
  console.error('用法：node tools/seed-demo-analytics.mjs --dir <演示数据目录>');
  process.exit(2);
}
if (String(process.env.NODE_ENV || '').toLowerCase() === 'production') {
  console.error('拒绝：NODE_ENV=production 时不生成模拟数据');
  process.exit(2);
}
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(dirArg);
if (root === path.join(repo, 'data') || root.startsWith(path.join(repo, 'data') + path.sep)) {
  console.error('拒绝：不能写进项目的 data/ 目录');
  process.exit(2);
}
mkdirSync(root, { recursive: true });
const sub = (n) => path.join(root, n);
process.env.USER_STORE_DIR = sub('users');
process.env.ORDER_STORE_DIR = sub('orders');
process.env.ACCOUNT_STORE_DIR = sub('accounts');
process.env.WORK_STORE_DIR = sub('works');
process.env.COST_STORE_DIR = sub('costs');
process.env.ANALYTICS_STORE_DIR = sub('analytics');

const { getDb, closeAll } = await import('../server/store/db.js');
const A = await import('../server/store/analyticsStore.js');
if (existsSync(path.join(sub('users'), 'users.db')) && !A.getMeta('demo_data')) {
  console.error('拒绝：目标目录里已有不是演示脚本生成的用户库');
  process.exit(2);
}
const { listUsers } = await import('../server/store/userStore.js');
const { listOrders } = await import('../server/store/orderStore.js');
const ledger = await import('../server/account/ledger.js');
const { listWorksLite } = await import('../server/store/workStore.js');
const cost = await import('../server/store/costStore.js');
await listUsers(); await listOrders(); ledger.listAccountsLite(); listWorksLite(); cost.getDailyCostSeries({});

const U = getDb('users', { dir: process.env.USER_STORE_DIR });
const O = getDb('orders', { dir: process.env.ORDER_STORE_DIR });
const L = getDb('ledger', { dir: process.env.ACCOUNT_STORE_DIR });
const Wk = getDb('works', { dir: process.env.WORK_STORE_DIR });
const AN = A.__test.db();
for (const [d, t] of [[U, 'users'], [U, 'user_index'], [O, 'orders'], [L, 'accounts'], [L, 'ledger_entries'], [Wk, 'works'], [AN, 'events'], [AN, 'attribution'], [AN, 'ad_spend'], [AN, 'meta']]) d.exec(`DELETE FROM ${t}`);
getDb('costs', { dir: process.env.COST_STORE_DIR }).exec('DELETE FROM costs');

// 可复现的随机数
let seed = 20261225;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const chance = (p) => rnd() < p;
const weighted = (pairs) => { const total = pairs.reduce((s, [, w]) => s + w, 0); let r = rnd() * total; for (const [v, w] of pairs) { if ((r -= w) <= 0) return v; } return pairs[0][0]; };

const DAY = 86400000;
const now = Date.now();
const startTs = now - 60 * DAY;
const trackingStart = now - 45 * DAY;
const iso = (t) => new Date(t).toISOString();
const NICK = ['阿青', '小林', '老周', '木木', '一一', '橙子', '阿杰', '小鹿', '晴天', '大海', '星星', '豆豆', '南风', '十七', '七七'];
const STYLES = ['流行', '民谣', '说唱', 'R&B', '摇滚', '国风', '电子', '爵士', '儿歌'];
const MINI_SCENES = [[1007, 24], [1008, 12], [1154, 5], [1045, 9], [1084, 4], [1053, 12], [1047, 7], [1035, 3], [1067, 3], [1001, 2], [1200, 3]];
const AD_SCENES = new Set([1045, 1084, 1067, 1200]);

let users = 0, orders = 0, gens = 0;
for (let i = 0; i < 420; i++) {
  // 新增随时间缓慢上升，周末略多
  const f = Math.pow(rnd(), 0.75);
  let created = startTs + f * 60 * DAY;
  const wd = new Date(created + 8 * 3600e3).getUTCDay();
  if ((wd === 0 || wd === 6) && chance(0.2)) created = Math.min(now - 3600e3, created + DAY * 0.3);
  const hour = weighted([[8, 2], [12, 4], [13, 3], [19, 4], [20, 6], [21, 8], [22, 7], [23, 3], [1, 1], [10, 2], [16, 2]]);
  created = Math.floor(created / DAY) * DAY + ((hour - 8 + 24) % 24) * 3600e3 + rnd() * 3600e3;
  if (created > now - 600000) created = now - 600000 - rnd() * 3600e3;
  const platform = weighted([['mp', 72], ['web', 24], ['device', 4]]);
  const userId = `u_demo${String(i).padStart(4, '0')}`;
  const nickname = platform === 'mp' && chance(0.32) ? `模拟·${pick(NICK)}${i % 7}` : '';
  const devices = platform === 'mp' ? [`wx_demo_${i}`] : platform === 'web' ? [`web_demo_${i}`] : [`d_demo_${i}`];
  const identities = platform === 'mp' ? { openid: `demo-openid-${i}` } : {};
  const tracked = created >= trackingStart;

  // 行为画像
  const engaged = chance(platform === 'web' ? 0.35 : 0.68);
  const records = engaged && chance(0.82);
  let nGen = records ? weighted([[1, 52], [2, 20], [3, 10], [4, 6], [6, 6], [9, 4], [14, 2]]) : 0;
  const payer = nGen > 0 && chance(nGen >= 3 ? 0.28 : 0.06);
  if (payer && nGen < 2) nGen = 2;
  let last = created;

  const ev = [];
  const sid = `s${i}`;
  let scene = 0; let q = {};
  if (platform === 'mp') {
    scene = weighted(MINI_SCENES);
    if (AD_SCENES.has(scene)) q = { gdt_vid: `demo_click_${i}`, weixinadinfo: `${weighted([['880001', 2], ['880002', 1]])}.demo.0` };
    ev.push({ e: 'app_launch', t: created, s: sid, p: { scene, hasShareToken: scene === 1007 || scene === 1008 ? chance(0.4) : false, ...q } });
  } else if (platform === 'web') {
    const ref = weighted([['', 5], ['https://www.baidu.com/s?wd=demo', 3], ['https://mp.weixin.qq.com/s/demo', 2], ['https://www.xiaohongshu.com/demo', 1]]);
    ev.push({ e: 'web_visit', t: created, s: sid, p: { referrer: ref, host: 'hum2.example' } });
  }
  const dwell = engaged ? 6000 + rnd() * 70000 : 800 + rnd() * 9000;
  ev.push({ e: 'page_view', t: created + 400, s: sid, pg: 'index' });
  if (engaged) {
    const firstAct = created + 1500 + (chance(0.7) ? rnd() * 25000 : 25000 + rnd() * 90000);
    if (chance(0.45)) ev.push({ e: 'home_action', t: firstAct - 800, s: sid, p: { action: pick(['knob_style', 'knob_mood', 'knob_track']) } });
    if (records) {
      ev.push({ e: 'home_action', t: firstAct, s: sid, p: { action: 'record' } });
      ev.push({ e: 'record_start', t: firstAct + 300, s: sid, p: { page: 'index' } });
      ev.push({ e: 'record_done', t: firstAct + 12000, s: sid, p: { sec: 8 + rnd() * 20 } });
    }
  }
  ev.push({ e: 'page_leave', t: created + 400 + dwell, s: sid, pg: 'index', d: dwell });

  // 生成（额度流水）、作品、成本
  let trial = platform === 'web' ? 0 : 1;
  let paid = 0;
  let t = created + dwell + 30000;
  const orderTimes = [];
  let made = 0;
  for (let g = 0; g < nGen; g++) {
    if (g > 0) t += (chance(0.5) ? rnd() * 6 * 3600e3 : rnd() * 9 * DAY);
    if (t > now - 300000) break;
    let bucket = 'trial';
    if (trial > 0) trial--;
    else {
      if (paid <= 0) {
        if (!payer) break;
        const sku = chance(0.8) ? ['credits_7_tier1', 1290, 7] : ['credits_31_tier2', 3990, 31];
        const ot = t - 120000;
        orderTimes.push([ot, sku]);
        paid += sku[2];
      }
      paid--; bucket = 'paid';
    }
    const jobId = `job_demo_${i}_${g}`;
    const failed = chance(0.07);
    L.prepare('INSERT INTO ledger_entries VALUES(?,?,?,?,?,?,?,?,?)').run(`le_${i}_${g}`, userId, 'consume', -1, bucket, 0, jobId, '生成', iso(t));
    if (failed) L.prepare('INSERT INTO ledger_entries VALUES(?,?,?,?,?,?,?,?,?)').run(`le_${i}_${g}_r`, userId, 'refund', 1, bucket, 0, jobId, '失败退还', iso(t + 90000));
    gens++; made++;
    cost.recordCost({ ts: iso(t + 20000), provider: 'suno', action: 'song_submit', amountFen: 40, jobId, userId, ok: true });
    cost.recordCost({ ts: iso(t + 5000), provider: 'deepseek', action: 'lyrics', amountFen: 1, jobId, userId, ok: true });
    if (!failed) {
      const style = weighted(STYLES.map((s, k) => [s, 9 - k + (k === 1 ? 3 : 0)]));
      Wk.prepare(`INSERT INTO works(userId,id,jobId,songIndex,title,style,durationSec,status,starred,createdAt,updatedAt,lastAccessAt,assetsJson)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(userId, `w_${i}_${g}`, jobId, 0, '模拟作品', style, 150 + rnd() * 60, 'ready', chance(0.2) ? 1 : 0, iso(t + 100000), iso(t + 100000), iso(t + 100000), '[]');
    }
    if (tracked) {
      A.recordServerEvent('generate_submit', userId, { jobId, bucket }, { now: t });
      A.recordServerEvent(failed ? 'generate_fail' : 'generate_success', userId, { jobId }, { now: t + 95000 });
      if (!failed) {
        ev.push({ e: 'page_view', t: t + 100000, s: `${sid}g${g}`, pg: 'detail' });
        ev.push({ e: 'song_play', t: t + 102000, s: `${sid}g${g}`, p: { variant: 'full', page: 'detail' } });
        if (chance(0.38)) ev.push({ e: 'share_open', t: t + 160000, s: `${sid}g${g}`, p: { target: weighted([['friend', 6], ['timeline', 2], ['poster', 1], ['link', 1]]), page: 'detail' } });
        if (chance(0.14)) {
          ev.push({ e: 'mv_start', t: t + 200000, s: `${sid}g${g}`, p: { photos: 1 + Math.floor(rnd() * 6) } });
          A.recordServerEvent('mv_done', userId, { variant: 'short' }, { now: t + 260000 });
          if (chance(0.6)) ev.push({ e: 'share_open', t: t + 280000, s: `${sid}g${g}`, p: { target: 'video_album', page: 'mv' } });
        }
        if (chance(0.1)) ev.push({ e: 'download', t: t + 300000, s: `${sid}g${g}`, p: { format: 'mp3' } });
        if (g === 0 && chance(0.55)) ev.push({ e: 'survey_answer', t: t + 110000, s: `${sid}g${g}`, p: { q: 'home_clarity', a: weighted([['clear', 5], ['took_time', 3], ['confused', 1]]) } });
        if (nickname && g === 0) ev.push({ e: 'profile_set', t: t + 170000, s: `${sid}g${g}`, p: { field: 'nickname' } });
      }
    }
    last = Math.max(last, t + 300000);
  }
  // 回访（只有行为事件，没有生成）
  if (tracked && engaged) {
    let rt = created + DAY * (1 + rnd() * 3);
    while (rt < now && chance(nGen >= 3 ? 0.7 : 0.35)) {
      ev.push({ e: 'app_launch', t: rt, s: `${sid}r${rt}`, p: { scene: 1089 } });
      ev.push({ e: 'page_view', t: rt + 500, s: `${sid}r${rt}`, pg: 'index' });
      ev.push({ e: 'page_leave', t: rt + 15000, s: `${sid}r${rt}`, pg: 'index', d: 14500 });
      last = Math.max(last, rt + 15000);
      rt += DAY * (1 + rnd() * 6);
    }
  }

  for (const [ot, sku] of orderTimes) {
    const no = `H2DEMO${i}${Math.floor(ot / 1000)}`;
    O.prepare(`INSERT INTO orders(outTradeNo,userId,sku,amountFen,credits,channel,status,credited,transactionId,createdAt,updatedAt,paidAt,closeReason)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(no, userId, sku[0], sku[1], sku[2], 'virtualpay', 'credited', 1, `demo-tx-${i}`, iso(ot), iso(ot + 30000), iso(ot + 30000), '');
    orders++;
  }
  if (payer && chance(0.4)) {
    const ot = Math.min(now - 1800e3, last + DAY * rnd());
    O.prepare(`INSERT INTO orders(outTradeNo,userId,sku,amountFen,credits,channel,status,credited,transactionId,createdAt,updatedAt,paidAt,closeReason)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(`H2DEMOP${i}`, userId, 'credits_7_tier1', 1290, 7, 'virtualpay', chance(0.5) ? 'closed' : 'pending', 0, '', iso(ot), iso(ot), '', '');
  }
  if (tracked) {
    ev.sort((a, b) => a.t - b.t);
    // 按天分批上报，模拟真实客户端（服务端只接受 3 天内的客户端时间）
    const byDay = new Map();
    for (const e of ev) { const k = Math.floor(e.t / DAY); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(e); }
    for (const batch of byDay.values()) {
      for (let k = 0; k < batch.length; k += 50) {
        A.recordClientEvents(batch.slice(k, k + 50), { userId, anonId: devices[0], platform: platform === 'web' ? 'web' : 'mp', now: batch[batch.length - 1].t + 1000 });
      }
    }
  }
  U.prepare(`INSERT INTO users(userId,nickname,avatarUrl,status,createdAt,updatedAt,lastSeenAt,mergedInto,mergedFromJson,devicesJson,identitiesJson)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(userId, nickname, '', 'active', iso(created), iso(last), iso(last), null, '[]', JSON.stringify(devices), JSON.stringify(identities));
  L.prepare('INSERT INTO accounts VALUES(?,?,?,?,?,?,?,?)').run(userId, trial, paid, made, iso(created), iso(last), orderTimes.length ? iso(orderTimes[0][0]) : null, 1);
  users++;
}

// 广告花费：近 45 天朋友圈广告每天录入
for (let d = 44; d >= 0; d--) {
  const day = new Date(now - d * DAY + 8 * 3600e3).toISOString().slice(0, 10);
  A.upsertAdSpend({ day, channel: 'ad_moments', campaign: 'ad:880001', spendFen: Math.round(3000 + rnd() * 4000), impressions: Math.round(4000 + rnd() * 3000), clicks: Math.round(40 + rnd() * 50) });
  if (d % 3 === 0) A.upsertAdSpend({ day, channel: 'ad_moments', campaign: 'ad:880002', spendFen: Math.round(1500 + rnd() * 1500), impressions: Math.round(2000 + rnd() * 1000), clicks: Math.round(15 + rnd() * 20) });
}
A.setMeta('tracking_started_at', String(trackingStart));
A.setMeta('demo_data', '本地演示 · tools/seed-demo-analytics.mjs 生成');
closeAll();
console.log(`模拟数据已写入 ${root}：用户 ${users}、订单 ${orders}、生成 ${gens}`);
