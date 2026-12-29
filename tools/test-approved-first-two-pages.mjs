import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';

const root = process.cwd();
const app = { globalData: { pendingJobId: '' } };
const storage = new Map();
let now = 1000000;
const pendingSource = fs.readFileSync('miniprogram/utils/pendingCreation.js', 'utf8');
const pendingModule = { exports: {} };
const wxBase = {
  getStorageSync: key => storage.get(key),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: key => storage.delete(key),
};
vm.runInNewContext(pendingSource, { module: pendingModule, wx: wxBase, Date: { now: () => now } });
const pending = pendingModule.exports;
const actualRequire = createRequire(import.meta.url);
let count = 0;
async function check(name, run) {
  storage.clear();
  app.globalData.pendingJobId = '';
  await run();
  count++;
  console.log('PASS ' + name);
}

function harness(page, api = {}) {
  const timers = new Map();
  let id = 0;
  let config;
  const navigation = [];
  const events = {};
  const audio = {
    src: '', currentTime: 0, duration: 0, playCalls: 0,
    stop() { events.onStop?.(); },
    pause() { events.onPause?.(); },
    destroy() {},
    seek(value) { this.currentTime = value; },
    onPlay(fn) { events.onPlay = fn; },
    onPause(fn) { events.onPause = fn; },
  };
  const wx = {
    ...wxBase,
    showToast() {}, showModal() {},
    redirectTo(opts) { navigation.push(opts.url); opts.success?.(); },
    navigateTo(opts) { navigation.push(opts.url); },
    switchTab(opts) { navigation.push(opts.url); },
    getRecorderManager() {
      return { onStart() {}, onStop() {}, onError() {}, start() {}, stop() {} };
    },
  };
  const fakeApi = { getAccount: async () => ({ ok: false }), listWorks: async () => ({ ok: true, data: [] }), getNotifyConfig: async () => ({ ok: false }), ...api };
  const moduleCache = new Map();
  function loadCommonJs(file) {
    if (moduleCache.has(file)) return moduleCache.get(file).exports;
    const module = { exports: {} }; moduleCache.set(file, module);
    vm.runInNewContext(fs.readFileSync(file,'utf8'), { ...ctx, module, exports:module.exports, require:name=>{
      if(name.endsWith('/api.js')||name==='./api.js') return fakeApi;
      return loadCommonJs(path.resolve(path.dirname(file),name));
    } }, {filename:file});
    return module.exports;
  }
  const ctx = {
    wx, getApp: () => app, Page: value => { config = value; },
    console,
    Date: class extends Date { static now() { return now; } },
    setTimeout: (fn, ms) => { timers.set(++id, { fn, ms, interval: false }); return id; },
    setInterval: (fn, ms) => { timers.set(++id, { fn, ms, interval: true }); return id; },
    clearTimeout: key => timers.delete(key),
    clearInterval: key => timers.delete(key),
    require: name => {
      if (name.endsWith('/api.js')) return fakeApi;
      if (name.endsWith('/pendingCreation.js')) return pending;
      if (name.endsWith('/audio.js')) return {
        createInnerAudioContext(handlers) { Object.assign(events, handlers); return audio; },
        play(ctx) { ctx.playCalls++; },
      };
      if (name.endsWith('/voiceConsent.js')) return { has: () => true };
      return loadCommonJs(path.resolve(root, 'miniprogram/pages', page, name));
    },
  };
  vm.runInNewContext(fs.readFileSync('miniprogram/pages/' + page + '/' + page + '.js', 'utf8'), ctx);
  const instance = {
    ...config, data: structuredClone(config.data),
    setData(patch) { Object.assign(this.data, patch); },
  };
  return { page: instance, events, audio, timers, navigation, wx };
}

const nextTurn = () => new Promise(resolve => setImmediate(resolve));
const sampleJob = {
  status: 'success', songs: [
    { title: 'A song', durationSec: 100, shortAvailable: true, short: { durationSec: 20 } },
    { title: 'B song', durationSec: 110, shortAvailable: true, short: { durationSec: 22 } },
  ],
};
const audioSrc = (job, side, variant, format, token) => [job, side, variant, format, token].join('/');

await check('pending task persists, retains its start time, and cannot clear a newer task', () => {
  const first = pending.remember('old');
  now += 5000;
  assert.equal(pending.remember('old').startedAt, first.startedAt);
  pending.remember('new');
  pending.clear('old');
  assert.equal(pending.get().jobId, 'new');
  pending.clear('new');
  assert.equal(pending.get(), null);
});

await check('idle carousel cleans up and leaves recording/error/knob guidance intact', () => {
  const h = harness('index');
  h.page.onLoad();
  h.page.onShow();
  const hintTimer = [...h.timers.values()].find(t => t.ms === 4000);
  // 2026-12-25 首页改版：屏幕提示拆成 headline（主句）+ subline（轮换的灵感提示）
  const before = h.page.data.subline;
  hintTimer.fn();
  assert.notEqual(h.page.data.subline, before);
  h.page.setData({ recording: true, headline: '正在听…', subline: '至少 5 秒' });
  hintTimer.fn();
  assert.equal(h.page.data.headline, '正在听…');
  assert.equal(h.page.data.subline, '至少 5 秒');
  h.page.setData({ recording: false, tip: '权限错误' });
  const hint = h.page.data.subline;
  hintTimer.fn();
  assert.equal(h.page.data.subline, hint);
  h.page.onHide();
  // 页面自己的定时轮换都要停；埋点模块的一次性批量上报计时器不算
  assert.equal([...h.timers.values()].filter(t => t.interval).length, 0);
});

await check('intermittent poll failures do not become a false generation failure', async () => {
  const replies = [
    { ok: false }, { ok: true, data: { stage: 'generating', progress: 45 } },
    { ok: false }, { ok: true, data: { stage: 'storing', progress: 90 } },
  ];
  const h = harness('generating', { getTask: async () => replies.shift() });
  h.page.onLoad({ jobId: 'job' });
  h.page.onShow();
  await nextTurn();
  for (let i = 0; i < 3; i++) await h.page._poll();
  assert.equal(h.page.data.error, '');
  assert.equal(h.page.data.progress, 90);
});

await check('three consecutive network errors can retry the same job without generating again', async () => {
  let good = false;
  const ids = [];
  const h = harness('generating', {
    getTask: async id => { ids.push(id); return good ? { ok: true, data: { stage: 'poll', progress: 60 } } : { ok: false }; },
    generate: () => assert.fail('status retry must never submit a generation'),
  });
  h.page.onLoad({ jobId: 'same-job' });
  h.page.onShow();
  await nextTurn();
  await h.page._poll();
  await h.page._poll();
  assert.equal(h.page.data.recoverable, true);
  assert.equal(pending.get().jobId, 'same-job');
  good = true;
  h.page.retryStatus();
  await nextTurn();
  assert.equal(h.page.data.error, '');
  assert.equal(h.page.data.progress, 60);
  assert.ok(ids.every(id => id === 'same-job'));
});

await check('a late response after page hide never redirects or clears recovery', async () => {
  let resolve;
  const h = harness('generating', { getTask: () => new Promise(r => { resolve = r; }) });
  h.page.onLoad({ jobId: 'background' });
  h.page.onShow();
  h.page.onHide();
  resolve({ ok: true, data: sampleJob });
  await nextTurn();
  assert.equal(h.navigation.length, 0);
  assert.equal(pending.get().jobId, 'background');
  // 页面自己的定时轮换都要停；埋点模块的一次性批量上报计时器不算
  assert.equal([...h.timers.values()].filter(t => t.interval).length, 0);
});

await check('completion opens the unchanged 0.1.9 result route and clears only this pending task', async () => {
  const h = harness('generating', { getTask: async () => ({ ok: true, data: sampleJob }) });
  h.page.onLoad({ jobId: 'completed' });
  h.page.onShow();
  await nextTurn();
  assert.equal(h.navigation[0], '/pages/detail/detail?jobId=completed');
  assert.equal(h.page.data.done, true);
  assert.equal(pending.get(), null);
  // 页面自己的定时轮换都要停；埋点模块的一次性批量上报计时器不算
  assert.equal([...h.timers.values()].filter(t => t.interval).length, 0);
});

await check('long waits can keep checking the same task after the active polling budget', async () => {
  let requested;
  const h = harness('generating', { getTask: async id => { requested = id; return { ok: true, data: { stage: 'poll', progress: 60 } }; } });
  h.page.onLoad({ jobId: 'slow' });
  h.page.onShow();
  await nextTurn();
  h.page._polls = 149;
  await h.page._poll();
  assert.equal(h.page.data.recoverable, true);
  assert.equal(pending.get().jobId, 'slow');
  h.page.retryStatus();
  await nextTurn();
  assert.equal(requested, 'slow');
  assert.equal(h.page.data.error, '');
});

// 2026-12-25：等待页文案改为「通常 1–2 分钟」，因此到 120 秒才提示「比平时久一点」。
await check('120 seconds changes the wait message without declaring failure', () => {
  const h = harness('generating');
  h.page.onLoad({ jobId: 'timed' });
  now += 119000;
  h.page._updateElapsed();
  assert.equal(h.page.data.slow, false);
  now += 1000;
  h.page._updateElapsed();
  assert.equal(h.page.data.slow, true);
  assert.equal(h.page.data.error, '');
});

await check('failed navigation retains the completed task for a status-only retry', async () => {
  const h = harness('generating', { getTask: async () => ({ ok:true, data:sampleJob }) });
  h.wx.redirectTo = opts => opts.fail();
  h.page.onLoad({ jobId: 'ready-but-not-opened' });
  h.page.onShow();
  await nextTurn();
  assert.equal(h.page.data.recoverable, true);
  assert.equal(h.page.data.done, false);
  assert.equal(pending.get().jobId, 'ready-but-not-opened');
});

console.log(`Approved first two pages: ${count} behavior checks passed. No generation or payment calls.`);

