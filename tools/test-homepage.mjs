// 「我的歌曲主页」回归：独立临时数据目录，不调用任何付费服务。
// 覆盖：默认不公开、只能公开自己的歌、公开后朋友能听、审核没过/别人的歌不出现、
//      关闭后链接立刻失效、不返回账号身份信息、标题清洗。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const SECRET = 'session-secret-for-homepage-test'.repeat(2);
const dir = await mkdtemp(path.join(tmpdir(), 'hum2-homepage-test-'));
process.env.SESSION_SECRET = SECRET;
process.env.WORK_STORE_DIR = path.join(dir, 'data', 'works');
process.env.HOMEPAGE_STORE_DIR = path.join(dir, 'data', 'homepage-unit');

const { issueToken } = await import('../server/security/session.js');
const { upsertWork } = await import('../server/store/workStore.js');
const store = await import('../server/store/homepageStore.js');

let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); passed++; };

// ── 1. 存储层 ──
eq(store.cleanPicks(['w1', 'w1', 'bad id!', '', 'w2']), ['w1', 'w2'], '作品 id 去重、去掉非法字符');
eq(store.cleanPicks(Array.from({ length: 40 }, (_, i) => `w${i}`)).length, store.MAX_PICKS, '最多 30 首');
eq(store.cleanTitle('  <b>我的   夏天</b>\n'), 'b我的 夏天/b', '标题去掉尖括号、换行，合并空格');
ok(store.cleanTitle('一'.repeat(40)).length === store.MAX_TITLE, '标题最多 24 字');
ok(store.getHomepage('u_none') === null, '没设置过就是空');
const a = store.saveHomepage('u_unit', { enabled: false, picks: ['w1'] });
ok(store.isHomepageCode(a.code) && a.enabled === false, '第一次保存分配 10 位短码，默认不公开');
const b = store.saveHomepage('u_unit', { enabled: true });
eq([b.code, b.picks, b.enabled], [a.code, ['w1'], true], '再次保存短码不变、没传的字段保留');
ok(store.getHomepageByCode(a.code)?.userId === 'u_unit', '短码能找到主页');
ok(store.getHomepageByCode('../../etc') === null, '格式不对的短码直接返回空');

// ── 2. 接口：起一个真实服务 ──
const OWNER = 'u_owner_test';
const OTHER = 'u_other_test';
const work = (id, extra = {}) => ({
  id, jobId: `job_${id}_abcd`, songIndex: 0, title: `歌 ${id}`, lyrics: '[Verse]\n第一句\n第二句\n第三句\n第四句\n第五句',
  style: '民谣', durationSec: 150, coverUrl: '', status: 'ready', moderationStatus: 'approved', createdAt: new Date().toISOString(),
  assets: [{ kind: 'full', format: 'mp3', bytes: 1, publicPath: `/audio/${id}.mp3` }], ...extra,
});
await upsertWork(OWNER, work('mine1'));
await upsertWork(OWNER, work('mine2'));
await upsertWork(OWNER, work('pending1', { moderationStatus: 'pending' }));
await upsertWork(OWNER, work('noaudio', { assets: [] }));
await upsertWork(OTHER, work('theirs'));

const holder = net.createServer();
holder.listen(0, '127.0.0.1');
await once(holder, 'listening');
const port = holder.address().port;
await new Promise((resolve) => holder.close(resolve));
const child = spawn(process.execPath, [fileURLToPath(new URL('../server.js', import.meta.url))], {
  cwd: dir,
  env: {
    PATH: process.env.PATH, HOME: dir, NODE_ENV: 'production', PORT: String(port), AUTH_MODE: 'required',
    SESSION_SECRET: SECRET, ADMIN_TOKEN: 'admin-secret-for-test-only', WORKER_MODE: 'external',
    WORK_SWEEP_ENABLED: '0', AUDIO_SWEEP_ENABLED: '0', WORK_STORE_DIR: path.join(dir, 'data', 'works'),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = '';
child.stdout.on('data', (d) => { logs += d; });
child.stderr.on('data', (d) => { logs += d; });
const base = `http://127.0.0.1:${port}`;
const req = (url, { token, body, method } = {}) => fetch(base + url, {
  method: method || (body ? 'POST' : 'GET'),
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: body ? JSON.stringify(body) : undefined,
  signal: AbortSignal.timeout(5000),
});

try {
  let ready = false;
  for (let i = 0; i < 60; i++) {
    try { if ((await req('/api/v1/health')).ok) { ready = true; break; } } catch {}
    if (child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(ready, `server did not start: ${logs.slice(-1500)}`);
  const owner = issueToken({ userId: OWNER });

  eq((await req('/api/v1/homepage')).status, 401, '没登录不能看设置');
  const empty = await (await req('/api/v1/homepage', { token: owner })).json();
  eq([empty.enabled, empty.code, empty.picks], [false, '', []], '默认不公开、没有短码');

  const noPick = await req('/api/v1/homepage', { token: owner, body: { enabled: true, picks: ['theirs'] } });
  eq(noPick.status, 400, '只选了别人的歌：拒绝公开');

  const saved = await (await req('/api/v1/homepage', { token: owner, body: { enabled: true, title: '我的夏天', picks: ['mine2', 'theirs', 'pending1', 'noaudio', 'mine1'] } })).json();
  eq(saved.picks, ['mine2', 'mine1'], '只留自己的、审核通过、有音频的歌，顺序不变');
  ok(saved.enabled && store.isHomepageCode(saved.code), '公开后有短码');

  const pub = await req(`/api/v1/u/${saved.code}`);
  eq(pub.status, 200, '朋友不登录也能打开');
  const page = await pub.json();
  eq(page.songs.map((s) => s.workId), ['mine2', 'mine1'], '公开页按作者的顺序列歌');
  eq(page.title, '我的夏天', '标题');
  eq(page.songs[0].audioUrl, '/audio/mine2.mp3', '直接给作品库里的音频地址，不依赖 7 天就清理的任务记录');
  eq(page.songs[0].lyricsPreview, ['第一句', '第二句', '第三句', '第四句'], '歌词预览去掉段落标记，只给 4 行');
  const text = JSON.stringify(page);
  ok(!text.includes(OWNER) && !text.includes('openid') && !text.includes('userId'), '公开页不带任何账号身份信息');

  eq((await req(`/api/v1/u/${saved.code}/play`, { body: { workId: 'mine1' } })).status, 200, '朋友点播放能记一次');
  eq((await req(`/api/v1/u/${saved.code}/play`, { body: { workId: 'theirs' } })).status, 404, '不在主页上的歌不能记');

  const other = issueToken({ userId: OTHER });
  const otherPage = await (await req('/api/v1/homepage', { token: other })).json();
  ok(otherPage.code !== saved.code && otherPage.enabled === false, '每个人的主页互相独立');

  await req('/api/v1/homepage', { token: owner, body: { enabled: false } });
  eq((await req(`/api/v1/u/${saved.code}`)).status, 404, '关闭后链接立刻失效');
  eq((await req('/api/v1/u/AAAAAAAAAA')).status, 404, '不存在的短码 404');
  eq((await req('/api/v1/u/..%2F..%2Fetc')).status, 404, '乱写的短码 404');

  console.log(`PASS homepage: ${passed} checks`);
} finally {
  const stopped = once(child, 'exit');
  child.kill('SIGTERM');
  if (child.exitCode === null) await stopped;
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}
