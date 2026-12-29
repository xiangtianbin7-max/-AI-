// 体检报告 2026-12-29：后台接口拆到 server/routes/admin.js 之后，把所有 GET 后台接口（只读）调一遍：
// 没令牌一律 401，带令牌不能 5xx / 卡住。起一个隔离的临时后端，不碰真实数据。
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const holder = net.createServer().listen(0, '127.0.0.1');
await new Promise((r) => holder.once('listening', r));
const port = holder.address().port;
await new Promise((r) => holder.close(r));
const dir = mkdtempSync(path.join(os.tmpdir(), 'hum2-admin-smoke-'));
const TOKEN = 'admin-smoke-token-for-local-test';
const child = spawn(process.execPath, [path.join(repo, 'server.js')], {
  cwd: dir,
  env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_ENV: 'production', PORT: String(port), AUTH_MODE: 'required',
    SESSION_SECRET: 'session-secret-for-local-smoke'.repeat(3), ADMIN_TOKEN: TOKEN, WORKER_MODE: 'external',
    WORK_SWEEP_ENABLED: '0', AUDIO_SWEEP_ENABLED: '0' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = '';
child.stdout.on('data', (d) => { logs += d; });
child.stderr.on('data', (d) => { logs += d; });
const base = `http://127.0.0.1:${port}`;
const get = (u, h = {}) => fetch(base + u, { headers: h, signal: AbortSignal.timeout(15000) });
try {
  let ok = false;
  for (let i = 0; i < 80 && !ok; i++) {
    try { ok = (await get('/api/v1/health')).ok; } catch { await new Promise((r) => setTimeout(r, 150)); }
  }
  if (!ok) throw new Error('server did not start\n' + logs.slice(-1500));
  const src = readFileSync(path.join(repo, 'server/routes/admin.js'), 'utf8');
  const routes = [...src.matchAll(/app\.get\('([^']+)'/g)].map((m) => m[1]);
  const extra = [...src.matchAll(/analyticsRoute\('([^']+)'/g)].map((m) => m[1]);
  const all = [...routes, ...extra.map((p) => (p.startsWith('/api') ? p : `/api/v1/admin/analytics/${p.replace(/^\//, '')}`))];
  let bad = 0;
  for (const r of all) {
    const anon = await get(r);
    const res = await get(r, { 'X-Admin-Token': TOKEN });
    const flag = anon.status === 401 && res.status < 500 ? 'ok ' : 'BAD';
    if (flag === 'BAD') bad++;
    console.log(`${flag} ${anon.status}/${res.status} ${r}`);
  }
  console.log('points without token:', (await get('/api/v1/points')).status);
  if ((await get('/api/v1/points')).status !== 401) bad++;
  if (all.length < 20) bad++;
  console.log(bad ? `${bad} BAD` : `all ${all.length} admin GET routes OK`);
  if (bad) process.exitCode = 1;
} finally {
  child.kill();
  await new Promise((r) => child.once('exit', r));
  rmSync(dir, { recursive: true, force: true });
}
