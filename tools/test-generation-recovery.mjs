import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import net from 'node:net';

const parent = path.resolve(tmpdir());
const dir = await mkdtemp(path.join(parent, 'hum2-recovery-test-'));
if (path.dirname(dir) !== parent || !path.basename(dir).startsWith('hum2-recovery-test-')) throw Error('unsafe temporary path');
const holder = net.createServer();
holder.listen(0, '127.0.0.1');
await once(holder, 'listening');
const port = holder.address().port;
await new Promise(resolve => holder.close(resolve));
const secret = 'local-recovery-test-secret-only-'.repeat(3);
process.env.SESSION_SECRET = secret;
process.env.AUTH_MODE = 'required';
process.env.IDEMPOTENCY_DIR = path.join(dir, 'idem');
const { issueToken } = await import('../server/security/session.js');
const idem = await import('../server/store/idempotencyStore.js');
const child = spawn(process.execPath, [fileURLToPath(new URL('../server.js', import.meta.url))], {
  cwd: dir,
  env: { ...process.env, PORT: String(port), NODE_ENV: 'test', WORKER_MODE: 'external', JOB_PERSIST: '1',
    AUDIO_SWEEP_INTERVAL_HOURS: '0', WORK_SWEEP_INTERVAL_HOURS: '0' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = '';
child.stdout.on('data', data => { logs += data; });
child.stderr.on('data', data => { logs += data; });
const base = `http://127.0.0.1:${port}`;
const request = (url, options = {}) => fetch(base + url, { ...options, signal: AbortSignal.timeout(4000) });
const token = issueToken({ userId: 'owner-test', deviceId: 'device-test' });
const other = issueToken({ userId: 'other-test', deviceId: 'other-device' });
const headers = key => ({ Authorization: `Bearer ${token}`, 'Idempotency-Key': key, 'Content-Type': 'application/json' });
const body = JSON.stringify({ audio: Buffer.from('test audio').toString('base64'), mimeType: 'audio/mpeg' });
try {
  let ready = false;
  for (let i = 0; i < 60; i++) {
    try { if ((await request('/api/v1/health')).ok) { ready = true; break; } } catch {}
    if (child.exitCode !== null) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, `Local test server failed to start: ${logs.slice(-1000)}`);
  assert.equal((await request('/api/v1/generate/recovery', { headers: { 'Idempotency-Key': 'key' } })).status, 401);
  assert.equal((await (await request('/api/v1/generate/recovery', { headers: headers('absent') })).json()).status, 'unknown');

  const key = 'test-submission-key';
  const first = await request('/api/v1/generate', { method: 'POST', headers: headers(key), body });
  assert.equal(first.status, 202);
  const started = await first.json();
  assert.ok(started.jobId);
  const recovery = await (await request('/api/v1/generate/recovery', { headers: headers(key) })).json();
  assert.equal(recovery.status, 'found');
  assert.equal(recovery.jobId, started.jobId);
  const replay = await (await request('/api/v1/generate', { method: 'POST', headers: headers(key), body })).json();
  assert.equal(replay.jobId, started.jobId);
  assert.equal(replay.replayed, true);
  const account = await (await request('/api/v1/account', { headers: headers(key) })).json();
  assert.equal(account.remaining, 0, 'one trial credit is consumed only once');
  const foreign = await (await request('/api/v1/generate/recovery', { headers: { Authorization: `Bearer ${other}`, 'Idempotency-Key': key } })).json();
  assert.equal(foreign.status, 'unknown');
  await idem.claim({ key: 'in-flight', userId: 'owner-test', scope: 'generate' });
  const pending = await (await request('/api/v1/generate/recovery', { headers: headers('in-flight') })).json();
  assert.equal(pending.status, 'pending');
  const conflict = await request('/api/v1/generate', { method: 'POST', headers: headers('in-flight'), body });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).errorCode, 'IDEMPOTENT_IN_FLIGHT');
  console.log('Generation recovery: original task, no resubmission, identity isolation and in-flight checks passed.');
} finally {
  if (child.exitCode === null) {
    const stopped = once(child, 'exit');
    child.kill('SIGTERM');
    await stopped;
  }
  await rm(dir, { recursive: true, force: true });
}
