const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const stored = new Map();
let storageFailure = false;
const wx = {
  getStorageSync: key => stored.get(key),
  setStorageSync: (key, value) => { if (storageFailure) throw Error('storage failure'); stored.set(key, value); },
  removeStorageSync: key => stored.delete(key),
  getFileSystemManager: () => ({ readFileSync: () => new ArrayBuffer(1) }),
  showModal() {}, showToast() {}, navigateTo: args => { navigations.push(args.url); }, switchTab() {},
};
let navigations = [], userId = 'owner-1', generationCalls = 0, queries = 0;
let response = { ok: false, status: 0 };
let lastGenerate = null;
let recovery = { ok: true, data: { status: 'unknown' } };
const app = { globalData: {} };
const session = { getUserId: () => userId, getToken: () => 'test-token' };
const api = {
  uploadAudio: async () => ({ ok: true, data: { audioId: 'audio-1' } }),
  generate: async (p) => { generationCalls++; lastGenerate = p; return response; },
  recoverGeneration: async () => { queries++; return recovery; },
  getAccount: async () => ({ ok: false }), ensureSession: async () => ({ ok: true }),
};
function loadModule(file) {
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, file), 'utf8'), { module, wx, Date });
  return module.exports;
}
const pendingSubmission = loadModule('miniprogram/utils/pendingSubmission.js');
const pendingCreation = loadModule('miniprogram/utils/pendingCreation.js');
function newPage() {
  let definition;
  const mods = { 'api.js': api, 'session.js': session, 'pendingSubmission.js': pendingSubmission,
    'pendingCreation.js': pendingCreation, 'format.js': { idemKey: () => 'same-key' },
    'audio.js': {}, 'voiceConsent.js': {},
    'track.js': { track() {}, enter() {}, leave() {} },
    'shareRef.js': { current: () => null, consume() {}, remember() {}, isReply: () => false },
    'purchase.js': {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'miniprogram/pages/index/index.js'), 'utf8'), {
    Page: v => { definition = v; }, getApp: () => app, require: n => mods[n.split('/').pop()], wx, console, setTimeout, setInterval, clearInterval,
  });
  return { ...definition, data: { ...definition.data }, setData(patch) { Object.assign(this.data, patch); } };
}

(async () => {
  let page = newPage();
  page.setData({ tempFilePath: 'take', audioId: 'audio-1' });
  storageFailure = true;
  await page.submit();
  assert.equal(generationCalls, 0, 'do not send a paid request without recording its recovery key');
  storageFailure = false;
  await page.submit();
  assert.equal(generationCalls, 1);
  assert.equal(pendingSubmission.get().key, 'same-key');
  assert.equal(page.data.pendingSubmission, true);
  page.retake();
  assert.equal(page.data.tempFilePath, 'take');

  page = newPage(); // app restart: no temporary audio or memory state
  await page.recoverSubmission();
  assert.equal(queries, 1);
  assert.equal(generationCalls, 1, 'recovery must never call generate again');
  assert.ok(pendingSubmission.get(), 'unknown is not proof a submission was rejected');
  userId = 'different-user';
  await page.recoverSubmission();
  assert.equal(queries, 1, 'a different account cannot query the saved request');
  userId = 'owner-1';
  recovery = { ok: true, data: { status: 'found', jobId: 'job-original' } };
  await page.recoverSubmission();
  assert.equal(pendingSubmission.get(), null);
  assert.equal(pendingCreation.get().jobId, 'job-original');
  assert.match(navigations[0], /job-original/);
  assert.equal(generationCalls, 1);

  page = newPage();
  page.setData({ tempFilePath: 'take', audioId: 'audio-1' });
  response = { ok: false, status: 402, errorCode: 'INSUFFICIENT_CREDITS', error: '额度不足' };
  await page.submit();
  assert.equal(pendingSubmission.get(), null, 'a definitive rejection can release the saved request');
  console.log('Mini-program recovery: restart, storage failure, account isolation and status-only checks passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
