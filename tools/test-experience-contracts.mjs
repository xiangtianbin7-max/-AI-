import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import express from 'express';
const dir = mkdtempSync(path.join(tmpdir(), 'hum2-experience-'));
process.env.SQLITE_DIR = dir;
process.env.COST_STORE_DIR = path.join(dir, 'costs');
process.env.SESSION_SECRET = 'isolated-test-session-secret';
process.env.MODEL_CONFIG_SECRET = 'isolated-model-secret';
process.env.AUTH_MODE = 'required';
process.env.MINIPROGRAM_SYNC_ENABLED = '1';
const store = await import('../server/store/experienceStore.js');
const models = await import('../server/modelSettings.js');
const { closeAll } = await import('../server/store/db.js');
const { issueToken, verifyToken, resolveRequestIdentity } = await import('../server/security/session.js');
const { issueShareToken, verifyShareToken } = await import('../server/security/shareToken.js');
const { registerExperienceRoutes } = await import('../server/experienceRoutes.js');
let checks = 0;
async function check(name, fn) { await fn(); console.log('PASS ' + name); checks++; }
const now = Date.now();
const jobs = [{ jobId: 'job_owner', userId: 'wx_owner', status: 'success', createdAt: now, songProvider: 'suno', songs: [{ title: 'A', audioUrl: '/audio/A.mp3', duration: 100, coverUrl: 'https://cover.example/A.png' }, { title: 'B', mp3Url: '/audio/B.mp3', duration: 120, coverUrl: 'https://cover.example/B.png' }] }];
const works = [{ userId: 'wx_owner', id: 'work_B', jobId: 'job_owner', songIndex: 1, title: 'B', status: 'ready', moderationStatus: 'approved', durationSec: 120, assets: [{ kind: 'full', format: 'mp3', publicPath: '/audio/B.mp3' }] }];
let trims = [];
const identityOf = async (req, res) => { const id = resolveRequestIdentity(req); if (id.via !== 'token') {
    res.status(401).json({ error: '登录凭据无效' });
    return null;
} return id.userId; };
const app = express();
app.use(express.json());
registerExperienceRoutes(app, {
    identityOf, requireAdmin(req, res) { if (req.get('X-Admin-Token') === 'test-admin')
        return true; res.status(401).json({ error: '无管理权限' }); return false; },
    getUser: async (id) => ({ userId: id, identities: { openid: id.startsWith('wx_') ? 'verified-openid' : '' } }),
    listUsers: async () => [{ userId: 'wx_owner', identities: { openid: 'verified' }, createdAt: new Date(now).toISOString() }, { userId: 'browser', identities: {}, createdAt: new Date(now).toISOString() }],
    listOrders: async () => [{ userId: 'wx_owner', status: 'credited', credited: true, amountFen: 1290, paidAt: new Date(now).toISOString() }, { userId: 'browser', status: 'pending', amountFen: 3990, paidAt: '' }],
    loadJobs: async () => ({ jobs }), getJob: async (id) => jobs.find(j => j.jobId === id), peekJob: id => jobs.find(j => j.jobId === id),
    getWork: async (uid, id) => works.find(w => w.userId === uid && w.id === id), listWorks: async (uid) => works.filter(w => w.userId === uid),
    issueToken, issueShareToken, getToken: async () => { throw Error('No live WeChat call in tests'); },
    ensureTrimmed: async (...args) => { trims.push(args); return { ok: true, publicPath: '/audio/B.clip.mp3' }; }, cheapGuard: () => ((req, res, next) => next()),
    authorizeJobRead(req, job) { const id = resolveRequestIdentity(req); return { ok: id.userId === job.userId || verifyShareToken(req.query.shareToken, { jobId: job.jobId }).ok }; },
});
const server = app.listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;
async function request(route, { user = 'browser', admin = false, body, method } = {}) {
    const r = await fetch(base + '/api/v1' + route, { method: method || (body ? 'POST' : 'GET'), headers: { ...(user ? { Authorization: 'Bearer ' + issueToken({ userId: user }) } : {}), ...(admin ? { 'X-Admin-Token': 'test-admin' } : {}), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, data: await r.json() };
}
try {
    await check('sync nonce belongs to the requesting browser and is one-use with a 2-minute expiry', () => {
        const s = store.newSync('b1', now);
        assert.equal(s.id.length, 24);
        assert.equal(s.expires - now, 120000);
        assert.equal(store.syncStatus(s.id, 'b2', now).status, 'expired');
        assert.equal(store.consumeSync(s.id, 'b1', now), null);
        assert.equal(store.approveSync(s.id, 'wx_owner', now), true);
        assert.equal(store.approveSync(s.id, 'other', now), false);
        assert.equal(store.consumeSync(s.id, 'b2', now), null);
        assert.equal(store.consumeSync(s.id, 'b1', now), 'wx_owner');
        assert.equal(store.consumeSync(s.id, 'b1', now), null);
        const expired = store.newSync('b1', now);
        assert.equal(store.approveSync(expired.id, 'wx_owner', now + 120001), false);
    });
    await check('QR exchange returns a signed WeChat account session only after confirmation', async () => {
        const s = await request('/sync', { body: {} });
        assert.equal(s.status, 200);
        assert.equal((await request(`/sync/${s.data.id}/approve`, { body: {}, user: 'browser' })).status, 403);
        assert.equal((await request(`/sync/${s.data.id}/exchange`, { method: 'POST', user: 'browser' })).data.status, 'pending');
        assert.equal((await request(`/sync/${s.data.id}/approve`, { body: {}, user: 'wx_owner' })).status, 200);
        assert.equal((await request(`/sync/${s.data.id}/exchange`, { method: 'POST', user: 'other-browser' })).data.status, 'expired');
        const exchanged = await request(`/sync/${s.data.id}/exchange`, { method: 'POST' });
        assert.equal(verifyToken(exchanged.data.token).userId, 'wx_owner');
        assert.equal((await request(`/sync/${s.data.id}/exchange`, { method: 'POST' })).data.status, 'expired');
    });
    await check('disabled sync and unavailable official code report real unavailability', async () => {
        process.env.MINIPROGRAM_SYNC_ENABLED = '0';
        assert.equal((await request('/sync', { body: {} })).status, 503);
        process.env.MINIPROGRAM_SYNC_ENABLED = '1';
        const s = await request('/sync', { body: {}, user: 'code-browser' });
        assert.equal((await request(`/sync/${s.data.id}/code`, { user: 'code-browser' })).status, 503);
    });
    await check('events deduplicate IDs, ignore forged user IDs, and reject unknown events', async () => {
        const body = { id: 'event_test_001', event: 'play_started', channel: 'mini', jobId: 'job_owner', userId: 'forged' };
        await request('/events', { user: 'wx_owner', body });
        await request('/events', { user: 'wx_owner', body });
        assert.equal(store.analytics(30).workEvents.find(x => x.jobId === 'job_owner').plays, 1);
        assert.equal((await request('/events', { body: { id: 'event_unknown_001', event: 'credit_paid' } })).data.ok, false);
        assert.equal((await request('/events', { user: '', body })).status, 401);
    });
    await check('share cover reads require ownership or a work-scoped share token', async () => {
        assert.equal((await request('/cover/job_owner/1', { user: 'other' })).status, 404);
        assert.equal((await request('/cover/job_owner/99', { user: 'wx_owner' })).status, 404);
    });
    await check('clip export binds B to B, checks ownership and enforces time bounds', async () => {
        assert.equal((await request('/clips/job_owner/1', { user: 'other', body: { start: 5, duration: 20 } })).status, 404);
        assert.equal((await request('/clips/job_owner/1', { user: 'wx_owner', body: { start: 115, duration: 20 } })).status, 400);
        assert.equal((await request('/clips/job_owner/1', { user: 'wx_owner', body: { start: -1, duration: 20 } })).status, 400);
        assert.equal((await request('/clips/job_owner/1', { user: 'wx_owner', body: { start: 0, duration: 90 } })).status, 400);
        const result = await request('/clips/job_owner/1', { user: 'wx_owner', body: { start: 5, duration: 20 } });
        assert.equal(result.status, 200);
        assert.deepEqual(trims, [['/audio/B.mp3', 5, 20, 'mp3']]);
    });
    await check('featured music requires author consent and admin curation; revocation removes it', async () => {
        assert.equal((await request('/featured')).data.works.length, 0);
        assert.equal((await request('/admin/featured', { admin: true, body: { userId: 'wx_owner', workId: 'work_B', enabled: true } })).status, 409);
        await request('/works/work_B/publication', { user: 'wx_owner', body: { consent: true } });
        assert.equal((await request('/admin/featured', { body: { userId: 'wx_owner', workId: 'work_B', enabled: true } })).status, 401);
        await request('/admin/featured', { admin: true, body: { userId: 'wx_owner', workId: 'work_B', enabled: true } });
        const featured = (await request('/featured')).data.works;
        assert.equal(featured.length, 1);
        assert.equal(featured[0].songIndex, 1);
        assert.equal(verifyShareToken(featured[0].shareToken, { jobId: 'job_owner' }).ok, true);
        assert.equal('userId' in featured[0], false);
        await request('/works/work_B/publication', { user: 'wx_owner', body: { consent: false } });
        assert.equal((await request('/featured')).data.works.length, 0);
    });
    await check('operations separates anonymous accounts, verified accounts and actual paid revenue', async () => {
        assert.equal((await request('/admin/operations')).status, 401);
        const data = (await request('/admin/operations', { admin: true })).data;
        assert.equal(data.totalUsers, 2);
        assert.equal(data.verifiedUsers, 1);
        assert.equal(data.payingUsers, 1);
        assert.equal(data.daily.reduce((n, r) => n + r.paidFen, 0), 1290);
        assert.equal(data.daily.at(-1).songs, 2);
        assert.equal(data.daily[0].users, null);
        assert.equal(data.daily[0].jobs, null);
    });
    await check('model configuration encrypts keys and never returns them; revisions prevent stale writes', async () => {
        const draft = { ...models.getModelSettings(), primary: 'suno', fallback: '', providers: { suno: { base: '', model: 'test-model', prompt: '温暖的原声编曲', key: 'test-secret-never-return' } }, music: { style_weight: .4, weirdness_constraint: .6, aug_creativity: 2 } };
        const prepared = await models.prepareModelSettings(draft);
        models.commitModelSettings(prepared);
        assert.equal(models.modelConfig('suno').key, 'test-secret-never-return');
        assert.equal(JSON.stringify(models.getModelSettings()).includes('test-secret-never-return'), false);
        assert.equal(JSON.stringify(store.readSetting('models')).includes('test-secret-never-return'), false);
        await assert.rejects(() => models.prepareModelSettings(draft), /配置已变化/);
        assert.throws(() => models.commitModelSettings(prepared), /配置已变化/);
    });
    await check('model endpoints enforce HTTPS, authorized hosts and public addresses', async () => {
        const draft = models.getModelSettings();
        draft.providers = { suno: { base: 'http://127.0.0.1', model: 'test', prompt: '' } };
        await assert.rejects(() => models.prepareModelSettings(draft), /HTTPS/);
        draft.providers.suno.base = 'https://new.example';
        await assert.rejects(() => models.prepareModelSettings(draft), /MODEL_ALLOWED_HOSTS/);
        process.env.MODEL_ALLOWED_HOSTS = 'new.example';
        await assert.rejects(() => models.prepareModelSettings(draft, { resolveHost: async () => [{ address: '127.0.0.1' }] }), /内部网络/);
        await assert.doesNotReject(() => models.prepareModelSettings(draft, { resolveHost: async () => [{ address: '1.1.1.1' },{address:'2606:4700:4700::1111'}] }));
        await assert.rejects(() => models.prepareModelSettings(draft, { resolveHost: async () => [{ address: '::1' }] }), /内部网络/);
    });
    await check('model changes cannot interrupt an active generation', async () => {
        jobs.push({ jobId: 'active', userId: 'wx_owner', status: 'processing', createdAt: now });
        const draft = models.getModelSettings();
        draft.providers = {};
        assert.equal((await request('/admin/models', { admin: true, method: 'PUT', body: draft })).status, 409);
        jobs.pop();
    });
    await check('direct share uses default A/B covers and edited covers have priority', () => {
        const saved = new Map();
        const context = { presentation: (job, side) => saved.get(job + '_' + side) || {} };
        const module = { exports: {} };
        vm.runInNewContext(readFileSync('miniprogram/utils/shareCover.js', 'utf8'), { module, require: name => name === './api.js' ? { assetUrl: p => 'https://hum2.cn' + p } : context });
        const cover = module.exports;
        assert.equal(cover.resolve('job_owner', 1, jobs[0].songs[1], 'read-token'), 'https://hum2.cn/api/v1/cover/job_owner/1?shareToken=read-token');
        saved.set('job_owner_1', { coverPhotoUrl: 'wxfile://edited-cover.jpg' });
        assert.equal(cover.resolve('job_owner', 1, jobs[0].songs[1], 'read-token'), 'wxfile://edited-cover.jpg');
        assert.match(cover.resolve('job_owner', 0, jobs[0].songs[0], 'read-token'), /\/0\?/);
        for (const page of ['detail', 'share', 'mv'])
            assert.match(readFileSync(`miniprogram/pages/${page}/${page}.js`, 'utf8'), /imageUrl:/);
    });
    await check('mini program download URLs always use MP3, including legacy WAV callers', () => {
        const source = readFileSync('miniprogram/utils/api.js', 'utf8'), module = { exports: {} };
        vm.runInNewContext(source, { module, wx: {}, require: name => name === './session.js' ? {} : { baseUrl: () => 'https://hum2.cn', allowAnonymousDeviceSession: () => false } });
        assert.match(module.exports.audioSrc('job_owner', 1, 'short', 'wav', 'read-token'), /format=mp3/);
    });
    console.log(`Experience contracts: ${checks} checks passed. No live models, payments or WeChat API calls.`);
}
finally {
    await new Promise(r => server.close(r));
    closeAll();
    rmSync(dir, { recursive: true, force: true });
}
