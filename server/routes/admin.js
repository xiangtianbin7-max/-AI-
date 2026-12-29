// 后台管理接口（/api/v1/admin/*）—— 从 server.js 拆出来（2026-12-29 体检报告）。
// 每个接口第一步都是 requireAdmin：令牌只认请求头 X-Admin-Token。
// 依赖由 server.js 传进来，这个文件不直接 import 存储层，避免两处各开一份连接。

/* eslint-disable max-lines-per-function */
export function registerAdminRoutes(app, deps) {
  const {
    DEFAULT_RETENTION_DAYS,
    SWEEP_INTERVAL_HOURS,
    apiRegistryCacheClear,
    auditBalance,
    createApi,
    deleteAdSpend,
    describeStorage,
    getAssetStats,
    getAssetUsageByUser,
    getOrderStats,
    getRegistryStats,
    getUsageByUser,
    getUserStats,
    getWorkStats,
    listAdSpend,
    listApis,
    listEntries,
    listOrders,
    listUsers,
    logError,
    mergeUsers,
    reconcile,
    removeApi,
    reports,
    requireAdmin,
    runOrderReconcile,
    runSweep,
    runWorkSweep,
    setEnabled,
    statAudioDir,
    syncFromApp,
    transferAll,
    updateApi,
    upsertAdSpend,
    getLastSweep,
    getLastWorkSweep,
  } = deps;

  app.get('/api/v1/admin/audio/stat', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const stat = await statAudioDir();
    res.json({
      ...stat,
      totalMB: Number((stat.totalBytes / 1048576).toFixed(2)),
      byExtMB: Object.fromEntries(
        Object.entries(stat.byExt || {}).map(([k, v]) => [k, Number((v / 1048576).toFixed(2))]),
      ),
      lastSweep: getLastSweep(),
      config: { sweepIntervalHours: SWEEP_INTERVAL_HOURS },
    });
  });

  app.post('/api/v1/admin/audio/sweep', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const dryRun = String(req.query.dryRun || '') === '1';
    const result = await runSweep({ dryRun });
    res.json(result);
  });

  // ── 作品资产：统计与到期清理 ──
  app.get('/api/v1/admin/works/stat', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const s = await getWorkStats();
    const usage = await getUsageByUser();
    res.json({
      ...s,
      totalMB: Number(((s.totalBytes || 0) / 1048576).toFixed(2)),
      retentionDays: DEFAULT_RETENTION_DAYS,
      topUsers: usage.slice(0, 10).map((u) => ({ ...u, MB: Number((u.bytes / 1048576).toFixed(2)) })),
      lastWorkSweep: getLastWorkSweep(),
    });
  });

  app.post('/api/v1/admin/works/sweep', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const dryRun = String(req.query.dryRun || '') === '1';
    const result = await runWorkSweep({ dryRun });
    res.json(result);
  });

  // ── 存储桶：当前驱动与容量 ──
  app.get('/api/v1/admin/storage', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const info = describeStorage();
    const assets = await getAssetStats();
    res.json({
      ...info,
      assets: {
        ...assets,
        totalMB: Number(((assets.totalBytes || 0) / 1048576).toFixed(2)),
      },
      topUsers: (await getAssetUsageByUser()).slice(0, 10).map((u) => ({
        ...u,
        MB: Number((u.bytes / 1048576).toFixed(2)),
      })),
    });
  });

  // ── 用户：列表、统计、合并、流水 ──
  app.get('/api/v1/admin/users', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const limit = Number(req.query.limit) || 200;
    const users = await listUsers();
    res.json({ ok: true, total: users.length, users: users.slice(0, limit) });
  });

  app.get('/api/v1/admin/users/stat', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    res.json(await getUserStats());
  });

  /**
   * 合并账号（换设备/微信登录后发现是同一个人时用）。
   * ⚠️ 幂等由 userStore 保证，重复提交不会把额度搬两次。
   */
  app.post('/api/v1/admin/users/merge', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const { fromUserId, toUserId } = req.body || {};
    if (!fromUserId || !toUserId) return res.status(400).json({ error: 'fromUserId / toUserId 必填' });
    const r = await mergeUsers(String(fromUserId), String(toUserId), {
      migrate: async (from, to) => transferAll(from, to),
    });
    res.json(r);
  });

  app.get('/api/v1/admin/ledger', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const userId = String(req.query.userId || '');
    if (!userId) return res.status(400).json({ error: 'userId 必填' });
    const limit = Number(req.query.limit) || 200;
    res.json({
      ok: true,
      entries: listEntries(userId, { limit }),
      audit: auditBalance(userId),
    });
  });

  // ── 订单：列表、财务概览、超时清理 ──
  app.get('/api/v1/admin/orders', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const limit = Number(req.query.limit) || 200;
    const orders = await listOrders({ userId: req.query.userId, status: req.query.status, limit });
    res.json({ ok: true, total: orders.length, orders });
  });

  app.get('/api/v1/admin/orders/stat', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const s = await getOrderStats();
    res.json({ ...s, revenueYuan: Number((s.revenueFen / 100).toFixed(2)) });
  });

  // 后台按钮：先向微信核对，付了的补入账，没付的按原因关闭（和每 10 分钟的定时核对是同一段逻辑）
  app.post('/api/v1/admin/orders/sweep', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    res.json(await runOrderReconcile('admin'));
  });

  // ── 经营分析：总览 / 漏斗 / 渠道广告 / 首页体验 / 留存 / 习惯 / 用户 / 财务 ──
  // 口径说明见 docs/数据指标口径-20261225.md；报表只读，不修改任何业务数据。
  function analyticsRoute(path, build) {
    app.get(path, async (req, res) => {
      if (!requireAdmin(req, res)) return;
      try {
        res.json(await build(req));
      } catch (e) {
        logError(`[admin/analytics] ${path}`, e);
        res.status(500).json({ error: '报表生成失败，请稍后重试', detail: String(e?.message || e).slice(0, 200) });
      }
    });
  }
  const daysOf = (req) => Number(req.query.days) || 30;
  analyticsRoute('/api/v1/admin/analytics/overview', (req) => reports.overview({ days: daysOf(req) }));
  analyticsRoute('/api/v1/admin/analytics/funnel', (req) => reports.funnel({
    days: daysOf(req),
    channel: String(req.query.channel || ''),
    platform: String(req.query.platform || ''),
    cohort: req.query.cohort === 'active' ? 'active' : 'new',
  }));
  analyticsRoute('/api/v1/admin/analytics/channels', (req) => reports.channels({ days: daysOf(req) }));
  analyticsRoute('/api/v1/admin/analytics/home', (req) => reports.home({ days: daysOf(req) }));
  analyticsRoute('/api/v1/admin/analytics/retention', (req) => reports.retention({ weeks: Number(req.query.weeks) || 8 }));
  analyticsRoute('/api/v1/admin/analytics/habits', (req) => reports.habits({ days: daysOf(req) }));
  analyticsRoute('/api/v1/admin/analytics/quality', (req) => reports.quality({ days: daysOf(req) }));
  analyticsRoute('/api/v1/admin/analytics/viral', (req) => reports.viral({ days: daysOf(req) }));
  analyticsRoute('/api/v1/admin/analytics/finance', (req) => reports.finance({ days: daysOf(req) }));
  analyticsRoute('/api/v1/admin/analytics/web', (req) => reports.webFunnel({ days: daysOf(req) }));
  analyticsRoute('/api/v1/admin/analytics/users', (req) => reports.userList({
    q: String(req.query.q || '').slice(0, 60),
    platform: String(req.query.platform || ''),
    channel: String(req.query.channel || ''),
    segment: String(req.query.segment || ''),
    sort: String(req.query.sort || 'lastActive'),
    limit: Number(req.query.limit) || 50,
    offset: Number(req.query.offset) || 0,
    days: daysOf(req),
  }));
  analyticsRoute('/api/v1/admin/analytics/user/:id', (req) => reports.userDetail(String(req.params.id || '')));

  app.get('/api/v1/admin/analytics/ad-conversions.csv', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    try {
      const csv = await reports.adConversionsCsv({ days: daysOf(req) });
      res.set('Content-Disposition', `attachment; filename="ad-conversions-${new Date().toISOString().slice(0, 10)}.csv"`);
      res.type('text/csv; charset=utf-8').send(`﻿${csv}`);
    } catch (e) {
      logError('[admin/ad-conversions]', e);
      res.status(500).json({ error: '导出失败' });
    }
  });

  // 广告花费：投放平台的消耗由运营每天录入（以后接腾讯广告 Marketing API 可自动同步）
  app.get('/api/v1/admin/ads/spend', (req, res) => {
    if (!requireAdmin(req, res)) return;
    res.json({ ok: true, rows: listAdSpend({ fromDay: String(req.query.from || '0000-00-00'), toDay: String(req.query.to || '9999-99-99') }) });
  });
  app.post('/api/v1/admin/ads/spend', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const r = upsertAdSpend(req.body || {});
    if (!r.ok) return res.status(400).json(r);
    res.json(r);
  });
  app.post('/api/v1/admin/ads/spend/delete', (req, res) => {
    if (!requireAdmin(req, res)) return;
    res.json(deleteAdSpend(req.body?.id));
  });

  // ── 资产：容量统计与对账 ──
  app.get('/api/v1/admin/assets/stat', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const s = await getAssetStats();
    res.json({ ...s, totalMB: Number(((s.totalBytes || 0) / 1048576).toFixed(2)) });
  });

  /**
   * 资产对账：索引 vs 桶内实际对象。
   * 孤儿（桶有索引无）→ 可安全清理；幽灵（索引有桶无）→ 用户点播放会 404，必须报警。
   */
  app.get('/api/v1/admin/assets/reconcile', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const { listLocalObjects } = await import('../store/objectStore.js');
    res.json(await reconcile(async () => listLocalObjects()));
  });

  // ── API 注册表：增删改查 + 启停 + 从代码同步 ──
  app.get('/api/v1/admin/apis', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    res.json({ ok: true, apis: await listApis(), stats: await getRegistryStats() });
  });

  app.post('/api/v1/admin/apis', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const r = await createApi(req.body || {});
    res.status(r.ok ? 201 : 400).json(r);
  });

  app.post('/api/v1/admin/apis/update', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const { id, ...patch } = req.body || {};
    if (!id) return res.status(400).json({ error: 'id 必填' });
    res.json(await updateApi(String(id), patch));
  });

  app.post('/api/v1/admin/apis/delete', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const { id } = req.body || {};
    if (!id) return res.status(400).json({ error: 'id 必填' });
    res.json(await removeApi(String(id)));
  });

  app.post('/api/v1/admin/apis/enable', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const { id, enabled } = req.body || {};
    if (!id) return res.status(400).json({ error: 'id 必填' });
    const r = await setEnabled(String(id), enabled !== false);
    apiRegistryCacheClear();
    res.json(r);
  });

  app.post('/api/v1/admin/apis/sync', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    res.json(await syncFromApp(app));
  });
}
