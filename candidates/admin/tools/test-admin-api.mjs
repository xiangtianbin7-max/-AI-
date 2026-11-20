import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { updateUser } from '../server/store/userStore.js';
import { createOrder } from '../server/store/orderStore.js';
import { upsertWork } from '../server/store/workStore.js';
import { closeAll } from '../server/store/db.js';
import { issueToken } from '../server/security/session.js';

const dir = await mkdtemp(path.join(os.tmpdir(), 'hum2-admin-api-'));
assert.equal(path.dirname(path.resolve(dir)), path.resolve(os.tmpdir()));
const server = fileURLToPath(new URL('../server.js', import.meta.url));
const port = 18789;
const token = 'local-test-token-only';
const sessionSecret = 'fixture-session-secret-only';
process.env.SESSION_SECRET = sessionSecret;
await updateUser('u_example_12345678', { nickname: '测试用户' }, { dir: path.join(dir, 'data', 'users') });
await createOrder({ outTradeNo:'ORDER_TEST_001', userId:'u_example_12345678', amountFen:1290, credits:7 }, { dir:path.join(dir,'data','orders') });
await upsertWork('u_example_12345678', { id:'work_1', title:'测试歌曲', jobId:'job_1', songIndex:0, durationSec:185 }, { dir:path.join(dir,'data','works') });
closeAll();
const child = spawn(process.execPath, [server], { cwd: dir, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, PORT: String(port), ADMIN_TOKEN: token, SESSION_SECRET: sessionSecret, ANALYTICS_ENABLED: '1', WORKER_MODE: 'external', NODE_ENV: 'development', JOB_PERSIST: '0', ASSET_DRIVER: 'local' }, stdio: 'ignore' });
const base = `http://127.0.0.1:${port}`;
const request = (endpoint, authenticated = true) => fetch(base + endpoint, { headers: authenticated ? { 'X-Admin-Token': token } : {}, signal: AbortSignal.timeout(3000) });
try {
  let ready = false;
  for (let i = 0; i < 50; i++) {
    try { const response = await request('/api/v1/admin/model-status'); if (response.ok) { ready = true; break; } } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  assert.ok(ready, '隔离测试服务未启动');
  assert.equal((await request('/api/v1/admin/dashboard', false)).status, 401);
  const dashboard = await (await request('/api/v1/admin/dashboard')).json();
  assert.equal(dashboard.series.length, 7);
  assert.equal(dashboard.available.tasks, false);
  assert.equal((await request('/api/v1/admin/tasks')).status, 503);
  assert.equal((await request('/api/v1/admin/user-works')).status, 400);
  const models = await (await request('/api/v1/admin/model-status')).json();
  assert.ok(models.routing.primary);
  assert.ok(models.providers.every(p => !('base' in p) && !('apiKey' in p)));
  const users = await (await request('/api/v1/admin/users?q=%E6%B5%8B%E8%AF%95')).json();
  assert.equal(users.total, 1);
  assert.equal(users.users[0].nickname, '测试用户');
  assert.equal(users.users[0].userId, 'u_example_12345678');
  assert.equal('identities' in users.users[0], false);
  const orders = await (await request('/api/v1/admin/orders?q=%E6%B5%8B%E8%AF%95&limit=1')).json();
  assert.equal(orders.total, 1);
  assert.equal(orders.orders[0].outTradeNo, 'ORDER_TEST_001');
  assert.equal((await (await request('/api/v1/admin/orders?q=ORDER_TEST_001&offset=1')).json()).orders.length, 0);
  const event = { eventId:'test_1',sessionId:'session_1',type:'play_start',jobId:'job_1',songIndex:0,variant:'full',userId:'spoof_user' };
  const post = headers => fetch(base + '/api/v1/analytics/event', { method:'POST', headers:{ 'Content-Type':'application/json',...headers }, body:JSON.stringify(event) });
  assert.equal((await post({})).status, 401);
  const bearer = issueToken({ userId:'u_example_12345678' });
  assert.equal((await post({ Authorization:`Bearer ${bearer}` })).status, 200);
  const forgedLogin = await fetch(base + '/api/v1/analytics/event', { method:'POST', headers:{ 'Content-Type':'application/json', Authorization:`Bearer ${bearer}` }, body:JSON.stringify({ ...event, eventId:'forged_login', type:'login_success' }) });
  assert.equal(forgedLogin.status, 400);
  const detail = await (await request('/api/v1/admin/user-detail?userId=u_example_12345678')).json();
  assert.equal(detail.user.nickname, '测试用户');
  assert.equal(detail.account, null);
  assert.equal(detail.events[0].type, 'play_start');
  const workList = await (await request('/api/v1/admin/works?q=%E6%B5%8B%E8%AF%95')).json();
  assert.equal(workList.total, 1);
  assert.equal(workList.works[0].title, '测试歌曲');
  assert.equal(workList.works[0].plays, 1);
  assert.equal((await request('/api/v1/admin/user-detail?userId=spoof_user')).status, 404);
  console.log('后台 API：鉴权、缺失数据、用户搜索、模型状态通过隔离检查');
} finally {
  if (child.exitCode === null) { child.kill(); await new Promise(r => child.once('exit', r)); }
  await rm(dir, { recursive: true, force: true });
}
