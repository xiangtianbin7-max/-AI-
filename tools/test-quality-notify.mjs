// 出歌标签 / 「歌做好了」订阅消息 / 质量与传播报表 单测（零网络）。
// 运行：node tools/test-quality-notify.mjs

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let pass = 0, fail = 0;
const fails = [];
function ok(c, n, e = '') { if (c) { pass++; console.log(`  ✓ ${n}`); } else { fail++; fails.push(n); console.log(`  ✗ ${n} ${e ? '→ ' + e : ''}`); } }
function eq(a, b, n) { ok(JSON.stringify(a) === JSON.stringify(b), n, `期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`); }
function section(t) { console.log(`\n${t}`); }

const tmp = mkdtempSync(path.join(tmpdir(), 'quality-'));
process.env.ANALYTICS_STORE_DIR = path.join(tmp, 'analytics');
process.env.NOTIFY_STORE_DIR = path.join(tmp, 'notify');
process.env.USER_STORE_DIR = path.join(tmp, 'users');
delete process.env.SONG_READY_TEMPLATE_ID;

const T = await import('../server/generation/styleTags.js');
const { buildStylePrompt } = await import('../server/pipeline.js');
const N = await import('../server/notify/songReady.js');
const A = await import('../server/store/analyticsStore.js');
const R = await import('../server/analytics/reports.js');
const { closeAll } = await import('../server/store/db.js');

try {
  section('一、嗓音标签：从录音分析里提炼，让成歌的人声像你');
  eq(T.vocalTagFromAnalysis({ audioType: 'human_voice', voiceDesc: '男声，略带沙哑的烟嗓，醇厚' }, 'm'), 'raspy warm deep male vocal', '沙哑 + 醇厚男声');
  eq(T.vocalTagFromAnalysis({ audioType: 'human_voice', voiceDesc: '女声，明亮清澈' }, 'f'), 'bright clear female vocal', '明亮清澈女声');
  eq(T.vocalTagFromAnalysis({ audioType: 'human_voice', voiceDesc: '说话声' }, ''), '', '既无质感词又无性别 → 不给');
  eq(T.vocalTagFromAnalysis({ audioType: 'nature', voiceDesc: '沙哑' }, 'm'), '', '不是人声 → 不给');
  eq(T.shortMood('warm, healing, intimate, emotionally gentle'), 'warm, healing', '情绪只取前两个词');
  eq(T.shortInstruments(['drums', 'bass', 'guitar', 'keys']), 'full band', '四件套 → full band');
  eq(T.shortInstruments(['piano', 'soft strings']), 'piano, soft strings', '两件照写');

  section('二、精简标签：只有亲手拧过的旋钮进标签（A/B 两首保持差异）');
  const voice = { audioType: 'human_voice', voiceDesc: '男声，沙哑' };
  const base = { style: 'rock', structureMood: 'warm, healing, intimate', instruments: ['drums', 'bass', 'guitar', 'keys'] };
  eq(buildStylePrompt(voice, base).tags, 'rock, chinese, raspy male vocal', '没拧旋钮：曲风 + 中文 + 嗓音');
  eq(buildStylePrompt(voice, { ...base, chosen: ['mood'] }).tags, 'rock, chinese, warm, healing, raspy male vocal', '拧了情绪：带上情绪');
  eq(buildStylePrompt(voice, { ...base, chosen: ['mood', 'track'] }).tags, 'rock, chinese, warm, healing, full band, raspy male vocal', '拧了情绪和配器：都带上');
  eq(buildStylePrompt(voice, { ...base, chosen: ['track'], makeInstrumental: true, instruments: ['cinematic instruments'] }).tags,
    'rock, chinese, cinematic instruments', '纯伴奏：带配器、不带嗓音');
  eq(buildStylePrompt(voice, { ...base, vocal: 'airy falsetto' }).tags, 'rock, chinese, airy falsetto', '网页端明确选的嗓音优先于录音分析');

  section('三、「歌做好了」订阅消息');
  eq(N.subscribeSongReady({ jobId: 'job_test_0001', userId: 'u1' }), { ok: false, reason: 'disabled' }, '没配模板 → 不记订阅');
  eq(N.parseFieldMap('thing1=title,time2=time,bad=x,phrase3=status'), [['thing1', 'title'], ['time2', 'time'], ['phrase3', 'status']], '字段映射只认合法字段和已知内容');
  const data = N.buildMessageData({ title: '这是一首名字特别特别特别特别长的歌啊啊啊啊' }, [['thing1', 'title'], ['phrase3', 'status'], ['time2', 'time']], Date.parse('2026-12-26T04:05:00Z'));
  ok([...data.thing1.value].length === 20, 'thing 字段截到 20 字');
  eq(data.phrase3.value, '已完成', 'phrase 字段');
  eq(data.time2.value, '2026-12-26 12:05', '时间按北京时间');

  process.env.SONG_READY_TEMPLATE_ID = 'TMPL_TEST';
  eq(N.subscribeSongReady({ jobId: 'job_test_0001', userId: 'u1' }), { ok: true }, '配了模板 → 记下订阅');
  const sent = [];
  const fakeOpts = {
    getUser: async (id) => (id === 'u1' ? { identities: { openid: 'oOPENID' } } : null),
    getToken: async () => 'TOKEN',
    fetchImpl: async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return { json: async () => ({ errcode: 0 }) }; },
  };
  eq((await N.notifySongReady({ jobId: 'job_test_0001', status: 'running' }, fakeOpts)).reason, 'skip', '没做好不发');
  const r1 = await N.notifySongReady({ jobId: 'job_test_0001', status: 'success', aiTitle: '堵车的晚上' }, fakeOpts);
  ok(r1.ok && sent.length === 1, '做好了发一条');
  eq(sent[0] && sent[0].body.touser, 'oOPENID', '发给作者本人的 openid');
  eq(sent[0] && sent[0].body.page, 'pages/detail/detail?jobId=job_test_0001', '点开直接到这首歌');
  eq(sent[0] && sent[0].body.data.thing1.value, '堵车的晚上', '歌名填进模板');
  const r2 = await N.notifySongReady({ jobId: 'job_test_0001', status: 'success' }, fakeOpts);
  ok(!r2.ok && sent.length === 1, '同一首歌不会发第二条');
  eq((await N.notifySongReady({ jobId: 'job_test_0002', status: 'success' }, fakeOpts)).reason, 'not-subscribed', '没订阅的歌不发');
  N.subscribeSongReady({ jobId: 'job_test_0003', userId: 'u_noid' });
  const r3 = await N.notifySongReady({ jobId: 'job_test_0003', status: 'success' }, fakeOpts);
  ok(!r3.ok && sent.length === 1, '找不到 openid 时不发、不抛错');
  eq(N.songReadyStats(), { subs: 2, sent: 1 }, '订阅数 / 成功数');

  section('四、质量与传播报表');
  const day = R.cnDayOf(Date.now());
  const ev = (e, p, pg = '') => ({ e, t: Date.now(), s: 's1', p, pg });
  A.recordClientEvents([
    ev('song_play', { variant: 'full', page: 'detail' }), ev('song_play', { variant: 'full', page: 'detail' }),
    ev('song_end', { variant: 'A', page: 'detail' }),
    ev('song_play', { variant: 'full', page: 'detail_friend' }), ev('song_end', { variant: 'B', page: 'detail_friend' }),
    ev('song_like', { v: 'like', variant: 'B' }), ev('song_like', { v: 'like', variant: 'B' }), ev('song_like', { v: 'unlike', variant: 'B' }),
    ev('notify_opt', { v: 'accept' }), ev('notify_opt', { v: 'reject' }),
    ev('client_error', { kind: 'TypeError', page: 'index.index' }),
    ev('client_error', { kind: 'Hack<script>', page: 'x' }),
    ev('survey_answer', { q: 'source', a: 'douyin', page: 'generating' }),
    ev('share_open', { target: 'friend', page: 'detail' }),
  ], { userId: 'u1', platform: 'mp' });
  A.recordServerEvent('generate_success', 'u1', { jobId: 'job_a', sec: 80 });
  A.recordServerEvent('generate_success', 'u1', { jobId: 'job_b', sec: 120 });
  A.recordServerEvent('generate_fail', 'u1', { jobId: 'job_c' });
  A.recordServerEvent('share_view', '', { jobId: 'job_a', ownerId: 'u1', side: 0 });
  A.recordServerEvent('share_view', '', { jobId: 'job_a', ownerId: 'u1', side: 1 });
  A.recordServerEvent('generate_submit', 'u2', { jobId: 'job_d', ref: 'job_a' });
  A.recordServerEvent('generate_submit', 'u3', { jobId: 'job_e', ref: '' });

  A.recordClientEvents([
    ev('pay_open', { sku: 'credits_7_tier1' }), ev('pay_open', { sku: 'credits_7_tier1' }), ev('pay_open', { sku: 'credits_31_tier2' }),
    ev('pay_fail', { phase: 'pay', reason: 'region', code: '-15009', mode: 'virtual', os: 'ios' }),
    ev('pay_fail', { phase: 'pay', reason: 'cancel', code: '-2', mode: 'virtual', os: 'android' }),
  ], { userId: 'u1', platform: 'mp' });
  const nowIso = new Date().toISOString();
  const sources = {
    analytics: A,
    orders: async () => [
      { status: 'credited', credited: true, amountFen: 1290, createdAt: nowIso, paidAt: nowIso },
      { status: 'pending', credited: false, amountFen: 1290, createdAt: nowIso, paidAt: '' },
      { status: 'closed', credited: false, amountFen: 3990, createdAt: '2020-01-01T00:00:00.000Z', paidAt: '' },
    ],
  };
  const q = await R.quality({ days: 7 }, sources);
  eq([q.songs.ownerPlays, q.songs.ownerEnds], [2, 1], '作者播放 2 次、听完 1 次');
  eq(q.songs.ownerEndRate, 0.5, '作者听完率 50%');
  eq(q.songs.friendEndRate, 1, '好友听完率 100%');
  eq([q.songs.likesA, q.songs.likesB], [0, 1], '喜欢扣掉取消（B 面 2 喜欢 1 取消 = 1）');
  eq([q.speed.samples, q.speed.p50, q.speed.p90], [2, 100, 120], '出歌耗时中位数 / 最慢一成');
  ok(Math.abs(q.speed.failRate - 1 / 3) < 1e-9, '失败率 = 失败 ÷（成功 + 失败）');
  eq([q.notify.asked, q.notify.accept], [2, 1], '订阅授权 2 次问、1 次同意');
  eq(q.errors.top.map((x) => x.kind).sort(), ['Hackscript', 'TypeError'], '错误类型被清洗成短标识');
  eq(q.source, [{ key: 'douyin', label: '抖音', users: 1 }], '来源问题按中文显示');
  ok(q.speed.daily.find((x) => x.day === day)?.n === 2, '每日耗时按北京时间归日');

  eq([q.pay.opens, q.pay.ordersCreated, q.pay.ordersPaid, q.pay.paidFen], [3, 2, 1, 1290], '点购买 3 次 / 区间内下单 2 笔 / 付成 1 笔 ¥12.9');
  eq([q.pay.fails, q.pay.cancels], [1, 1], '失败不含取消，取消单独计数');
  eq(q.pay.reasons.map((x) => x.label).sort(), ['自己关了付款面板', '苹果账号不是大陆地区'].sort(), '失败原因用中文显示');
  ok(q.pay.codes.some((x) => x.code === '-15009' && x.os === 'ios'), '保留微信错误码和手机系统');
  ok(q.pay.daily.find((x) => x.day === day)?.fails === 1 && q.pay.daily.find((x) => x.day === day)?.paid === 1, '每天：失败 1（不含取消）、付成 1');

  const v = await R.viral({ days: 7 }, sources);
  eq([v.sharers, v.shares, v.shareViews, v.sharedSongs, v.refCreators], [1, 1, 2, 1, 1], '分享人 / 次数 / 好友打开 / 歌数 / 带来的新创作者');
  eq(v.creatorsPerSharer, 1, '每个分享者带来 1 个新创作者');
  eq(v.topSongs, [{ jobId: 'job_a', views: 2, made: 1 }], '被打开最多的歌和它带来的人');
} catch (e) {
  fail++;
  fails.push(String(e && e.stack || e));
  console.log('  ✗ 异常', e);
} finally {
  try { closeAll && closeAll(); } catch { /* ignore */ }
  try { rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows 句柄未释放时忽略 */ }
}

console.log(`\n${pass} 通过，${fail} 失败`);
if (fail) { console.log(fails.join('\n')); process.exit(1); }
