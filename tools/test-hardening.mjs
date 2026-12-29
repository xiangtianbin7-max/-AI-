// 体检报告第 4 步「之后慢慢做」的修复：
//   限流存数据库、成本按实际调用记且出歌前再查上限、记录保留期、
//   接口不回原文报错、举报只认登录身份、管理令牌常量时间比较、兜底异常处理。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'hum2-harden-'));
process.env.RISK_STORE = 'sqlite';
process.env.SQLITE_DIR = path.join(tmp, 'sqlite');
process.env.RISK_LOG_DIR = path.join(tmp, 'logs');

const { guardGenerate, peek, _resetForTest, getRiskInfo } = await import('../server/security/rateLimit.js');
const { pruneNdjson } = await import('../server/utils/retention.js');
const { recordClientEvents, recordServerEvent, pruneEvents } = await import('../server/store/analyticsStore.js');
const { closeAll } = await import('../server/store/db.js');

let passed = 0;
async function t(name, fn) {
  await fn();
  passed++;
  console.log(`✓ ${name}`);
}
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

try {
  await t('限流计数存进 SQLite', () => {
    _resetForTest();
    assert.equal(getRiskInfo().storage, 'sqlite:sliding-window');
    const who = { deviceId: 'dev-a', ip: '9.9.9.9' };
    for (let i = 0; i < 3; i++) assert.equal(guardGenerate(who).allowed, true);
    const fourth = guardGenerate(who);
    assert.equal(fourth.allowed, false);
    assert.equal(fourth.code, 'RATE_LIMITED');
    assert.ok(fourth.retryAfterSec > 0 && fourth.retryAfterSec <= 60);
  });

  await t('重启后计数还在（另起一个进程读同一个库）', () => {
    const code = `import { peek } from ${JSON.stringify(new URL('../server/security/rateLimit.js', import.meta.url).href)};
      console.log(peek('dev:dev-a|day', 24 * 3600 * 1000));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
      env: { ...process.env, RISK_STORE: 'sqlite', SQLITE_DIR: process.env.SQLITE_DIR },
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(Number(r.stdout.trim().split('\n').pop()), 3);
    assert.equal(peek('dev:dev-a|day', 24 * 3600 * 1000), 3);
  });

  await t('同一 IP 下设备太多会被拦（SQLite 版）', async () => {
    _resetForTest();
    const { _setConfig } = await import('../server/security/rateLimit.js');
    const old = _setConfig({ anomalyBlockDevices: 3, ipPerMin: 100, ipPerDay: 100 });
    try {
      assert.equal(guardGenerate({ deviceId: 'd1', ip: '8.8.8.8' }).allowed, true);
      assert.equal(guardGenerate({ deviceId: 'd2', ip: '8.8.8.8' }).allowed, true);
      const third = guardGenerate({ deviceId: 'd3', ip: '8.8.8.8' });
      assert.equal(third.code, 'RISK_ANOMALY');
    } finally {
      _setConfig(old);
      _resetForTest();
    }
  });

  await t('NDJSON 只留保留期内的行，坏行不误删', () => {
    const f = path.join(tmp, 'a.ndjson');
    const now = Date.parse('2026-12-29T00:00:00Z');
    writeFileSync(f, [
      JSON.stringify({ ts: '2026-01-01T00:00:00Z', k: 'old' }),
      JSON.stringify({ ts: '2026-12-20T00:00:00Z', k: 'new' }),
      'not json',
    ].join('\n') + '\n');
    const r = pruneNdjson(f, 180, now);
    assert.deepEqual(r, { kept: 2, removed: 1 });
    const left = readFileSync(f, 'utf8');
    assert.ok(left.includes('"new"') && left.includes('not json') && !left.includes('"old"'));
    assert.deepEqual(pruneNdjson(path.join(tmp, 'missing.ndjson'), 10), { kept: 0, removed: 0 });
  });

  await t('统计明细过期删除，分享成就和首访漏斗的事件永久保留', () => {
    const opts = { dir: path.join(tmp, 'analytics') };
    const r = recordClientEvents([{ e: 'page_leave', p: 'index', d: 5000 }, { e: 'page_view', p: 'index' }, { e: 'home_action', p: 'index' }], { anonId: 'anon1' }, opts);
    assert.ok(r.accepted >= 2, JSON.stringify(r));
    recordServerEvent('share_view', 'u1', { jobId: 'j1', ownerId: 'u2', side: 0 }, opts);
    const future = Date.now() + 400 * 24 * 3600 * 1000;
    const { removed } = pruneEvents(365, opts, future);
    assert.equal(removed, r.accepted - 1, '只删 page_leave / home_action，page_view 保留');
    assert.equal(pruneEvents(365, opts, future).removed, 0);
  });

  await t('写词按实际调用次数记成本', async () => {
    process.env.DEEPSEEK_BASE_URL = 'http://deepseek.test';
    process.env.DEEPSEEK_API_KEY = 'test';
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: '短' } }] }), { status: 200 });
    try {
      const { expandLyrics } = await import('../server/providers/lyrics.js');
      const stats = { calls: 0 };
      await expandLyrics({ analysis: {}, style: '流行', durationSec: 120, bpm: 90, stats });
      // 两版都太短 → 并行两版 + 快改 + 思考兜底 = 4 次
      assert.equal(stats.calls, 4);
    } finally {
      globalThis.fetch = realFetch;
    }
    const p = src('server/pipeline.js');
    assert.match(p, /TEXT_MODEL_COST_FEN \* Math\.max\(1, lyricStats\.calls\)/);
    assert.match(p, /TEXT_MODEL_COST_FEN \* Math\.max\(1, retryStats\.calls\)/);
  });

  await t('出歌前再查一次每日成本上限', () => {
    const p = src('server/pipeline.js');
    const i = p.indexOf('// 4) 提交出歌');
    assert.ok(i > 0);
    assert.match(p.slice(i, i + 400), /isOverDailyLimit\(\)[\s\S]*markCostLimited\(job\)/);
    assert.equal((p.match(/markCostLimited\(job\);/g) || []).length, 2);
    assert.doesNotMatch(p, /TEMP DEBUG/);
  });

  await t('用户接口出错不回原文；举报只认登录身份；令牌常量时间比较；兜底异常处理', () => {
    const s = src('server.js');
    const head = s.slice(0, s.indexOf('function requireAdmin(req, res) {'));
    assert.doesNotMatch(head, /res\.status\(5\d\d\)\.json\(\{[^}]*String\(e\?\.message \|\| e\)/);
    assert.ok((head.match(/publicError\(e, req\)/g) || []).length >= 20);
    const report = s.slice(s.indexOf("app.post('/api/v1/report'"), s.indexOf("app.post('/api/v1/report'") + 900);
    assert.doesNotMatch(report, /const \{[^}]*userId[^}]*\} = req\.body/);
    assert.match(report, /ident\.via === 'token' \? ident\.userId : ''/);
    assert.match(s, /timingSafeEqual\(createHash\('sha256'\)\.update\(got\)/);
    assert.match(s, /process\.on\('unhandledRejection'/);
    assert.match(s, /process\.on\('uncaughtException'/);
    assert.match(s, /runRetention/);
  });

  await t('健康检查不再公开中转站地址；Mureka 追加提交检查返回码', () => {
    assert.doesNotMatch(src('server/providers/suno.js'), /base: process\.env\.SUNO_AGENT_BASE_URL/);
    assert.doesNotMatch(src('server/providers/mureka.js'), /base: process\.env\.MUREKA_BASE_URL/);
    assert.match(src('server/providers/mureka.js'), /if \(!r2\.ok\) continue;/);
  });
} finally {
  closeAll();
  rmSync(tmp, { recursive: true, force: true });
}

console.log(`\n${passed} passed`);
