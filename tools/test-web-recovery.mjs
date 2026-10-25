import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import ts from 'typescript';
const source = ts.transpileModule(fs.readFileSync('src/services/store.ts', 'utf8').replaceAll('import.meta.env.DEV', 'false'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const task = { id: 'task_1', jobId: 'job_one', userId: 'browser', styleKey: 'folk', styleName: '民谣', status: 'generating', usedServerCredits: true, createdAt: new Date().toISOString() };
const song = { index: 1, status: 'success', audioUrl: '/audio/B.mp3', mp3Url: '/audio/B.mp3', title: 'B only', duration: 120, short: { audioUrl: '/audio/B.short.mp3', durationSec: 20, startSec: 30 } };
const flush = async () => { for (let n = 0; n < 12; n++)
    await new Promise(r => setImmediate(r)); };
function harness(savedTask, overrides = {}) {
    const data = new Map(savedTask ? [['hum2song_current_task_v3', JSON.stringify(savedTask)]] : []);
    let token = 'old-session', submits = 0, saves = [];
    const api = { ensureSession: async () => token, getSessionToken: () => token, setSessionToken: t => { token = t; }, deviceId: () => 'browser-device', probeBackend: async () => ({ ok: false }), fetchWorks: async () => [], saveWorks: async (works) => { saves.push(works); return true; }, fetchAccount: async () => ({ remaining: 3, trialAvailable: false, paidBalance: 3 }), pollJob: async () => ({ jobId: 'job_one', status: 'success', createdAt: Date.now(), songs: [{ status: 'failed' }, song] }), startGeneration: async () => { submits++; throw Error('Must never submit during recovery'); }, FULL_SONG_DEFAULT_SEC: 180, ...overrides };
    const module = { exports: {} };
    vm.runInNewContext(source, { module, exports: module.exports, console, setTimeout, clearTimeout, Date, Math, localStorage: { getItem: k => data.get(k) || null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) }, require: name => name === './api' ? api : name === './musicData' ? { INITIAL_DEMO_WORKS: [], MUSIC_STYLES: [{ id: 'folk', name: '民谣' }] } : { isMiniProgram: () => false, isIos: () => false } }, { filename: 'store.test.cjs' });
    return { store: module.exports.appStore, data, submits: () => submits, saves };
}
let checks = 0;
async function check(name, fn) { await fn(); checks++; console.log('PASS ' + name); }
await check('refresh resumes the existing job without resubmitting and preserves a B-only result', async () => {
    const h = harness(task);
    await flush();
    assert.equal(h.store.getCurrentTask().status, 'succeeded');
    assert.equal(h.submits(), 0);
    assert.equal(h.store.getWorks().length, 1);
    assert.equal(h.store.getWorks()[0].songIndex, 1);
    assert.equal(h.store.getWorks()[0].audioUrl, '/audio/B.mp3');
    h.store.generationRun = null;
    await h.store.resumePendingGeneration();
    assert.equal(h.store.getWorks().length, 1);
});
await check('a refresh before receiving a job ID does not leave an endless busy state', async () => {
    const h = harness({ ...task, jobId: undefined });
    await flush();
    assert.equal(h.store.getCurrentTask().status, 'failed');
    assert.equal(h.store.getCurrentTask().errorCode, 'SUBMISSION_INTERRUPTED');
    assert.equal(h.submits(), 0);
});
await check('switching to a confirmed WeChat account drops late responses from the previous account', async () => {
    let resolveOld;
    let calls = 0;
    const remote = { id: 'wx_work', userId: 'wx_owner', jobId: 'wx_job', songIndex: 1, title: 'WeChat B', status: 'ready', assets: [{ kind: 'full', publicPath: '/audio/wx_B.mp3' }], createdAt: new Date().toISOString() };
    const h = harness(null, { fetchWorks: () => ++calls === 1 ? new Promise(r => { resolveOld = r; }) : Promise.resolve([remote]) });
    await flush();
    await h.store.adoptRemoteSession('confirmed-session', 'wx_owner');
    resolveOld([{ ...remote, id: 'old_work', userId: 'browser', jobId: 'old_job' }]);
    await flush();
    assert.deepEqual(Array.from(h.store.getWorks(), w => w.id), ['wx_work']);
    assert.equal(h.store.getUser().id, 'wx_owner');
    assert.equal(h.saves.length, 0);
});
console.log(`Web recovery: ${checks} checks passed. No live generation or payment.`);
