// Integration regression, isolated data directory; never calls paid providers.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import net from 'node:net';
const holder = net.createServer();
holder.listen(0, '127.0.0.1');
await once(holder, 'listening');
const port = holder.address().port;
await new Promise((resolve) => holder.close(resolve));
const dir = await mkdtemp(path.join(tmpdir(), 'hum2-route-test-'));
const child = spawn(process.execPath, [new URL('../server.js', import.meta.url).pathname], {
  cwd: dir,
  env: { PATH: process.env.PATH, HOME: dir, NODE_ENV: 'production', PORT: String(port),
    AUTH_MODE: 'required', SESSION_SECRET: 'session-secret-for-test-only'.repeat(3),
    ADMIN_TOKEN: 'admin-secret-for-test-only', WORKER_MODE: 'external',
    WORK_SWEEP_ENABLED: '0', AUDIO_SWEEP_ENABLED: '0' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = '';
child.stdout.on('data', (data) => { logs += data; });
child.stderr.on('data', (data) => { logs += data; });
const base = `http://127.0.0.1:${port}`;
const request = (url, options = {}) => fetch(base + url, { ...options, signal: AbortSignal.timeout(4000) });
try {
  let ready = false;
  for (let i = 0; i < 50; i++) {
    try { if ((await request('/api/v1/health')).ok) { ready = true; break; } } catch {}
    if (child.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(ready, `Server did not start: ${logs.slice(-1200)}`);
  assert.equal((await request('/api/v1/admin/users/stat')).status, 401);
  assert.equal((await request('/api/v1/admin/users/stat?token=admin-secret-for-test-only')).status, 401);
  assert.equal((await request('/api/v1/admin/users/stat', { headers: { 'X-Admin-Token': 'admin-secret-for-test-only' } })).status, 200);
  assert.equal((await request('/api/v1/account/credit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"sku":"credits_7_tier1"}' })).status, 404);
  const session = (body) => request('/api/v1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await session({ deviceId: 'guess-existing-user' })).status, 401);
  // 网页不再新建匿名账号：要创作 / 购买先扫码登录
  const web = await session({ channel: 'web' });
  assert.equal(web.status, 401);
  assert.equal((await web.json()).errorCode, 'WEB_LOGIN_REQUIRED');
  assert.equal((await session({ channel: 'web', deviceId: 'web_guess' })).status, 401);
  // 付费的声音预分析：没有登录凭据直接拒绝
  assert.equal((await request('/api/v1/audio/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"audioId":"x"}' })).status, 401);
  // 扫码支付：商户没配置时如实 503，不假装能收钱
  assert.equal((await request('/api/v1/wxpay/nativeorder', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"sku":"credits_7_tier1"}' })).status, 503);
  assert.equal((await request('/api/v1/miniprogram/code')).status, 503);
  // Suno 中转站余额只给后台看
  assert.equal((await request('/api/v1/points')).status, 401);
  console.log('PASS web/admin API: authenticated admin, blocked query tokens and internal credit, no anonymous web accounts, paid analysis needs login, QR pay honest when unconfigured, safe code failure');
} finally {
  // 优雅停机：收到 SIGTERM 要自己退出，而且要早于 pm2 的 8 秒强杀
  const stopped = once(child, 'exit');
  const t0 = Date.now();
  child.kill('SIGTERM');
  if (child.exitCode === null) await stopped;
  if (process.platform !== 'win32') {
    assert.equal(child.signalCode, null, `进程被信号杀掉而不是自己退出：${logs.slice(-400)}`);
    assert.ok(Date.now() - t0 < 6000, `停机用了 ${Date.now() - t0} 毫秒`);
  }
  await rm(dir, { recursive: true, force: true });
}
