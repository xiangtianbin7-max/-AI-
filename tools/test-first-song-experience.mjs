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
  const fakeApi = { getAccount: async () => ({ ok: false }), listWorks: async () => ({ ok: true, data: [] }), ...api };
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
  const before = h.page.data.idleHint;
  hintTimer.fn();
  assert.notEqual(h.page.data.idleHint, before);
  h.page.setData({ recording: true, screenHint: '正在拾取声音…' });
  hintTimer.fn();
  assert.equal(h.page.data.screenHint, '正在拾取声音…');
  h.page.setData({ recording: false, tip: '权限错误' });
  const hint = h.page.data.idleHint;
  hintTimer.fn();
  assert.equal(h.page.data.idleHint, hint);
  h.page.onHide();
  assert.equal(h.timers.size, 0);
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
  assert.equal(h.timers.size, 0);
});

await check('completion opens the owner A/B listening flow and clears only this pending task', async () => {
  const h = harness('generating', { getTask: async () => ({ ok: true, data: sampleJob }) });
  h.page.onLoad({ jobId: 'completed' });
  h.page.onShow();
  await nextTurn();
  assert.match(h.navigation[0], /from=creation&autoplay=1/);
  assert.equal(h.page.data.done, true);
  assert.equal(pending.get(), null);
  assert.equal(h.timers.size, 0);
});

await check('creation autoplays one A/B highlight pair and waits for actual audio play events', async () => {
  const h = harness('detail', { getTask: async () => ({ ok: true, data: sampleJob }), audioSrc });
  h.page.onLoad({ jobId: 'pair', from: 'creation', autoplay: '1' });
  await nextTurn();
  assert.equal(h.audio.playCalls, 1);
  assert.equal(h.page.data.playing, false);
  assert.equal(h.page.data.loadingAudio, true);
  h.events.onPlay();
  assert.equal(h.page.data.playing, true);
  h.events.onEnded();
  assert.equal(h.page.data.songIndex, 1);
  assert.match(h.audio.src, /pair\/1\/short/);
  assert.equal(h.audio.playCalls, 2);
  h.events.onEnded();
  assert.equal(h.audio.playCalls, 2);
});

await check('manual pause cancels automatic A-to-B continuation', async () => {
  const h = harness('detail', { getTask: async () => ({ ok: true, data: sampleJob }), audioSrc });
  h.page.onLoad({ jobId: 'pair', from: 'creation', autoplay: '1' });
  await nextTurn();
  h.events.onPlay();
  h.page.togglePlay();
  h.events.onEnded();
  assert.equal(h.page.data.songIndex, 0);
  assert.equal(h.audio.playCalls, 1);
});

await check('tapping B plays B, and B share/export/star never bind to A', async () => {
  const h = harness('detail', {
    getTask: async () => ({ ok: true, data: sampleJob }), audioSrc,
    listWorks: async () => ({ ok: true, data: [
      { id: 'wa', jobId: 'pair', songIndex: 0 },
      { id: 'wb', jobId: 'pair', songIndex: 1 },
    ] }),
  });
  h.page.onLoad({ jobId: 'pair' });
  await nextTurn();
  assert.equal(h.audio.playCalls, 0);
  h.page.selectSide({ currentTarget: { dataset: { index: 1 } } });
  await nextTurn();
  assert.equal(h.audio.playCalls, 1);
  assert.match(h.audio.src, /pair\/1\/short/);
  assert.equal(h.page.data.workId, 'wb');
  assert.match(h.page.onShareAppMessage().path, /side=1/);
  h.page.goShare();
  assert.match(h.navigation[0], /workId=wb&side=1/);
});

await check('shared pages never autoplay or mutate owner-only features', async () => {
  let listed = 0;
  const h = harness('detail', {
    getTask: async () => ({ ok: true, data: { ...sampleJob, sharedReadOnly: true } }),
    listWorks: () => { listed++; return { ok: true, data: [] }; }, audioSrc,
  });
  h.page.onLoad({ jobId: 'share', side: '1', shareToken: 'token', from: 'creation', autoplay: '1' });
  await nextTurn();
  assert.equal(h.audio.playCalls, 0);
  assert.equal(h.page.data.songIndex, 1);
  assert.equal(listed, 0);
  h.page.goMv();
  h.page.goShare();
  assert.equal(h.navigation.length, 0);
});

await check('one-song partial results never pretend B exists or fall back from B to A', async () => {
  const h = harness('detail', { getTask: async () => ({ ok: true, data: { songs: [sampleJob.songs[0]] } }), audioSrc });
  h.page.onLoad({ jobId: 'partial' });
  await nextTurn();
  h.page.selectSide({ currentTarget: { dataset: { index: 1 } } });
  assert.equal(h.page.data.songIndex, 0);
  assert.equal(h.audio.playCalls, 0);
  const other = harness('detail', { getTask: async () => ({ ok: true, data: { songs: [sampleJob.songs[0]] } }), audioSrc });
  other.page.onLoad({ jobId: 'partial', side: '1' });
  await nextTurn();
  assert.match(other.page.data.error, /尚未就绪/);
});

await check('failed playback stays visibly stopped and offers a replay action', async () => {
  const h = harness('detail', { getTask: async () => ({ ok: true, data: sampleJob }), audioSrc });
  h.page.onLoad({ jobId: 'pair', from: 'creation', autoplay: '1' });
  await nextTurn();
  h.events.onError({ errMsg: 'mock playback failure' });
  assert.equal(h.page.data.playing, false);
  assert.equal(h.page.data.loadingAudio, false);
  assert.match(h.page.data.playError, /重试/);
  assert.equal(h.page.data.pairPreview, false);
});

await check('blocked autoplay returns to a clear manual play button', async () => {
  const h = harness('detail', { getTask: async () => ({ ok: true, data: sampleJob }), audioSrc });
  h.page.onLoad({ jobId: 'pair', from: 'creation', autoplay: '1' });
  await nextTurn();
  const timeout = [...h.timers.values()].find(t => t.ms === 4000);
  timeout.fn();
  assert.equal(h.page.data.loadingAudio, false);
  assert.match(h.page.data.playError, /点播放键/);
  assert.equal(h.page.data.pairPreview, false);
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

await check('hiding result page cancels auto sequence and preserves more/lyrics toggles', async () => {
  const h = harness('detail', { getTask: async () => ({ ok: true, data: sampleJob }), audioSrc });
  h.page.onLoad({ jobId: 'pair', from: 'creation', autoplay: '1' });
  await nextTurn();
  assert.equal(h.page.data.moreOpen, false);
  h.page.toggleMore();
  h.page.toggleLyrics();
  assert.equal(h.page.data.moreOpen, true);
  assert.equal(h.page.data.lyricsOpen, true);
  h.page.onHide();
  h.events.onPlay();
  h.events.onEnded();
  assert.equal(h.audio.playCalls, 1);
  assert.equal(h.page.data.playing, false);
});

console.log('First-song experience: ' + count + ' behavior checks passed. No live models/payments invoked.');
