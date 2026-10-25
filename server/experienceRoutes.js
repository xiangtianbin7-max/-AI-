import { track, analytics, newSync, syncStatus, approveSync, consumeSync, publications, publication, feature, day, changes, auditChange } from './store/experienceStore.js';
import { getModelSettings, prepareModelSettings, commitModelSettings, musicDefaults, modelRouting } from './modelSettings.js';
import { getCostMetrics } from './store/costStore.js';
import { coverImage } from './utils/coverImage.js';
export function registerExperienceRoutes(app, deps) {
    const { identityOf, requireAdmin, getUser, listUsers, listOrders, loadJobs, getJob, peekJob, getWork, listWorks, issueToken, issueShareToken, getToken, ensureTrimmed, cheapGuard, authorizeJobRead } = deps;
    const wrap = fn => async (req, res) => { try {
        await fn(req, res);
    }
    catch (e) {
        res.status(e.status || 400).json({ error: e.publicMessage || '操作暂未完成，请稍后重试' });
    } };
    app.get('/api/v1/creative-config', (_req, res) => res.json({ music: { style_weight: 0.52, weirdness_constraint: 0.68, aug_creativity: 3, ...musicDefaults() }, slidersSupported: modelRouting().primary === 'suno' }));
    app.get('/api/v1/cover/:jobId/:index', cheapGuard('cover'), wrap(async (req, res) => {
        const job = peekJob(req.params.jobId);
        if (!job || !authorizeJobRead(req, job).ok)
            return res.status(404).json({ error: '作品不存在' });
        const index = Number(req.params.index), song = Number.isInteger(index) && job.songs?.[index];
        if (!song?.coverUrl)
            return res.status(404).json({ error: '作品暂无封面' });
        try {
            const image = await coverImage(song.coverUrl);
            res.set('Cache-Control', 'private, max-age=3600').type(image.type).send(image.bytes);
        }
        catch {
            res.status(503).json({ error: '封面暂时无法读取' });
        }
    }));
    app.post('/api/v1/events', cheapGuard('events'), wrap(async (req, res) => {
        const owner = await identityOf(req, res);
        if (!owner)
            return;
        const jobId = String(req.body?.jobId || '');
        if (jobId && jobId.length > 100)
            return res.status(400).json({ error: '作品标识不正确' });
        // Telemetry cannot read a work or change balances, so shared visits can be counted too.
        res.json({ ok: track({ ...req.body, userId: owner, jobId }) });
    }));
    app.post('/api/v1/sync', cheapGuard('sync'), wrap(async (req, res) => {
        if (process.env.MINIPROGRAM_SYNC_ENABLED !== '1')
            return res.status(503).json({ error: '扫码同步将在支持确认登录的小程序版本发布后开放' });
        const owner = await identityOf(req, res);
        if (!owner)
            return;
        const result = newSync(owner);
        res.set('Cache-Control', 'no-store').json(result);
    }));
    app.get('/api/v1/sync/:id/code', cheapGuard('sync-code'), wrap(async (req, res) => {
        const owner = await identityOf(req, res);
        if (!owner)
            return;
        if (syncStatus(req.params.id, owner).status !== 'pending')
            return res.status(410).json({ error: '二维码已过期，请刷新' });
        try {
            const token = await getToken();
            const r = await fetch(`https://api.weixin.qq.com/wxa/getwxacodeunlimit?access_token=${encodeURIComponent(token)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scene: `sy_${req.params.id}`, page: 'pages/index/index', check_path: true, env_version: 'release', width: 430 }), signal: AbortSignal.timeout(10000) });
            const bytes = Buffer.from(await r.arrayBuffer());
            if (!r.ok || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
                throw Error();
            res.set('Cache-Control', 'no-store').type('image/png').send(bytes);
        }
        catch {
            res.status(503).json({ error: '微信小程序码暂不可用，请稍后刷新' });
        }
    }));
    app.post('/api/v1/sync/:id/approve', cheapGuard('sync-approve'), wrap(async (req, res) => {
        const owner = await identityOf(req, res);
        if (!owner)
            return;
        const user = await getUser(owner);
        if (!user?.identities?.openid)
            return res.status(403).json({ error: '请在微信小程序内登录后确认' });
        if (!approveSync(req.params.id, owner))
            return res.status(410).json({ error: '二维码已过期或已确认，请刷新' });
        res.json({ ok: true });
    }));
    app.post('/api/v1/sync/:id/exchange', cheapGuard('sync-exchange'), wrap(async (req, res) => {
        const owner = await identityOf(req, res);
        if (!owner)
            return;
        const status = syncStatus(req.params.id, owner);
        if (status.status !== 'approved')
            return res.set('Cache-Control', 'no-store').json({ status: status.status });
        const userId = consumeSync(req.params.id, owner);
        if (!userId)
            return res.status(410).json({ error: '二维码已使用' });
        const token = issueToken({ userId, deviceId: '' });
        res.set('Cache-Control', 'no-store').json({ status: 'approved', userId, token });
    }));
    app.post('/api/v1/clips/:jobId/:index', cheapGuard('clip'), wrap(async (req, res) => {
        const owner = await identityOf(req, res);
        if (!owner)
            return;
        const snapshot = peekJob(req.params.jobId);
        if (!snapshot || snapshot.userId !== owner)
            return res.status(404).json({ error: '作品不存在' });
        const job = await getJob(req.params.jobId);
        if (!job || job.userId !== owner)
            return res.status(404).json({ error: '作品不存在' });
        const index = Number(req.params.index);
        const song = Number.isInteger(index) && job.songs?.[index];
        const start = Math.round(Number(req.body?.start) * 10) / 10;
        const duration = Math.round(Number(req.body?.duration) * 10) / 10;
        const max = Number(song?.duration) || Number(song?.durationSec) || Number(song?.durationMs) / 1000;
        if (!song || !Number.isFinite(start) || !Number.isFinite(duration) || start < 0 || duration < 5 || duration > 60 || (max && start + duration > max + 0.5))
            return res.status(400).json({ error: '请选择歌曲内 5–60 秒的片段' });
        const src = song.mp3Url || song.audioUrl;
        if (!src || !src.startsWith('/audio/'))
            return res.status(409).json({ error: '音频正在归档，请稍后重试' });
        const clip = await ensureTrimmed(src, start, duration, 'mp3');
        if (!clip.ok)
            return res.status(503).json({ error: '剪辑暂未完成，请稍后重试' });
        res.json({ ok: true, url: clip.publicPath, start, duration });
    }));
    app.post('/api/v1/works/:id/publication', wrap(async (req, res) => {
        const owner = await identityOf(req, res);
        if (!owner)
            return;
        const work = await getWork(owner, req.params.id);
        if (!work || work.status !== 'ready')
            return res.status(404).json({ error: '作品不存在' });
        publication(owner, work.id, req.body?.consent === true);
        res.json({ ok: true });
    }));
    app.get('/api/v1/featured', wrap(async (_req, res) => {
        const works = [];
        for (const p of publications(true)) {
            const w = await getWork(p.userId, p.workId);
            if (!w || w.status !== 'ready' || w.moderationStatus !== 'approved')
                continue;
            const full = w.assets?.find(a => a.kind === 'full' && a.format === 'mp3') || w.assets?.find(a => a.kind === 'full');
            if (!full?.publicPath || !w.jobId)
                continue;
            works.push({ id: w.id, title: w.title, styleName: w.style, coverUrl: w.coverUrl, audioUrl: full.publicPath, durationMs: w.durationSec * 1000, jobId: w.jobId, songIndex: w.songIndex, shareToken: issueShareToken({ jobId: w.jobId }), lyrics: [] });
        }
        res.json({ works });
    }));
    app.get('/api/v1/admin/operations', wrap(async (req, res) => {
        if (!requireAdmin(req, res))
            return;
        const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
        const events = analytics(days);
        const since = Date.now() - days * 86400000;
        const [users, orders, persist] = await Promise.all([listUsers(), listOrders(), loadJobs()]);
        const jobs = persist.jobs || [];
        const dateRows = new Map();
        for (let n = days - 1; n >= 0; n--) {
            const date = day(Date.now() - n * 86400000);
            dateRows.set(date, { date, registrations: 0, verified: 0, jobs: 0, songs: 0, failed: 0, paidFen: 0, payers: 0, users: 0, plays: 0, shares: 0 });
        }
        for (const u of users) {
            const r = dateRows.get(day(u.createdAt));
            if (r) {
                r.registrations++;
                if (u.identities?.openid)
                    r.verified++;
            }
        }
        for (const j of jobs) {
            if (!j.createdAt)
                continue;
            const r = dateRows.get(day(j.createdAt));
            if (r) {
                r.jobs++;
                if (j.status === 'success')
                    r.songs += (j.songs || []).filter(s => s.audioUrl || s.mp3Url).length;
                if (['failed', 'rejected'].includes(j.status))
                    r.failed++;
            }
        }
        for (const o of orders) {
            if (!o.paidAt || !['paid', 'credited'].includes(o.status))
                continue;
            const r = dateRows.get(day(o.paidAt));
            if (r) {
                r.paidFen += o.amountFen;
                r.payers++;
            }
        }
        for (const e of events.daily) {
            const r = dateRows.get(e.date);
            if (r)
                Object.assign(r, { users: e.users, plays: e.plays, shares: e.shares });
        }
        const payers = new Set(orders.filter(o => o.paidAt && new Date(o.paidAt).getTime() >= since && ['paid', 'credited'].includes(o.status)).map(o => o.userId));
        const oldest = jobs.map(j => Number(j.createdAt) || Date.parse(j.createdAt)).filter(Number.isFinite).sort((a, b) => a - b)[0];
        const daily = [...dateRows.values()].map(r => ({ ...r, ...(!events.collectedSince || r.date < day(events.collectedSince) ? { users: null, plays: null, shares: null } : {}), ...(!oldest || r.date < day(oldest) ? { jobs: null, songs: null, failed: null } : {}) }));
        const revisions = [...new Set(jobs.map(j => j.modelRevision).filter(x => x !== undefined))].map(revision => ({ revision, jobs: jobs.filter(j => j.modelRevision === revision).length, successful: jobs.filter(j => j.modelRevision === revision && j.status === 'success').length }));
        res.json({ days, timezone: 'Asia/Shanghai', ...events, daily, revisions, totalUsers: users.length, verifiedUsers: users.filter(u => u.identities?.openid).length, payingUsers: payers.size,
            pendingOrders: orders.filter(o => o.status === 'paid' && !o.credited).length,
            jobsCoverage: { count: jobs.length, oldest: oldest || null, note: '任务历史受原有保留策略限制；行为数据自采集上线起计，分享为发起分享，不等于接收成功。' },
            models: getCostMetrics({ from: new Date(since).toISOString() }), changes: changes() });
    }));
    app.get('/api/v1/admin/creations', wrap(async (req, res) => {
        if (!requireAdmin(req, res))
            return;
        const { jobs } = await loadJobs();
        const q = String(req.query.q || '').slice(0, 100);
        const consent = publications();
        const selected = jobs.filter(j => !q || j.userId?.includes(q) || j.jobId?.includes(q) || j.id?.includes(q)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 100);
        const results = [];
        for (const j of selected) {
            const works = await listWorks(j.userId);
            results.push({ jobId: j.jobId || j.id, userId: j.userId, status: j.status, stage: j.stage, createdAt: j.createdAt, errorCode: j.errorCode, provider: j.songProvider, modelRevision: j.modelRevision, songs: (j.songs || []).map((s, i) => ({ title: s.title || j.title || '未命名作品', index: i, audioUrl: s.mp3Url || s.audioUrl })), works: works.filter(w => w.jobId === (j.jobId || j.id)).map(w => ({ id: w.id, title: w.title, publication: consent.find(p => p.userId === j.userId && p.workId === w.id) || null })) });
        }
        const candidates = [];
        for (const p of consent.filter(p => p.consent)) {
            const w = await getWork(p.userId, p.workId);
            if (w && w.status === 'ready')
                candidates.push({ userId: p.userId, workId: p.workId, title: w.title, featured: !!p.featured, moderationStatus: w.moderationStatus });
        }
        res.json({ jobs: results, events: analytics(30).workEvents, candidates });
    }));
    app.post('/api/v1/admin/featured', wrap(async (req, res) => {
        if (!requireAdmin(req, res))
            return;
        const { userId, workId, enabled } = req.body || {};
        const w = await getWork(userId, workId);
        if (!w || w.moderationStatus !== 'approved' || !feature(userId, workId, enabled === true))
            return res.status(409).json({ error: '需要作品所有者同意公开，且内容审核通过' });
        auditChange('featured', `${workId}:${enabled === true}`);
        res.json({ ok: true });
    }));
    app.get('/api/v1/admin/models', wrap(async (req, res) => { if (requireAdmin(req, res))
        res.json(getModelSettings()); }));
    app.put('/api/v1/admin/models', wrap(async (req, res) => {
        if (!requireAdmin(req, res))
            return;
        let next;
        try {
            next = await prepareModelSettings(req.body || {});
        }
        catch (e) {
            return res.status(400).json({ error: e.message });
        }
        const { jobs } = await loadJobs();
        if (jobs.some(j => ['pending', 'processing'].includes(j.status)))
            return res.status(409).json({ error: '仍有生成任务进行中，请等待完成后再切换配置，避免影响已有任务' });
        res.json(commitModelSettings(next));
    }));
}
