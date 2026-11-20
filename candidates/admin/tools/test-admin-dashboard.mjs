import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { aggregateDashboard, readTaskSnapshots } from '../server/admin/dashboard.js';

const now = Date.parse('2026-11-12T04:00:00Z');
const data = aggregateDashboard(
  [{ createdAt: '2026-11-11T16:30:00Z' }],
  [{ status: 'credited', paidAt: '2026-11-11T17:00:00Z', amountFen: 1290 }, { status: 'pending', createdAt: '2026-11-12T01:00:00Z', amountFen: 500 }],
  { tasks: [{ createdAt: Date.parse('2026-11-11T18:00:00Z'), status: 'success' }, { createdAt: Date.parse('2026-11-11T18:00:00Z'), status: 'failed' }] }, now, 2,
);
assert.equal(data[1].date, '2026-11-12');
assert.deepEqual(data[1], { date: '2026-11-12', newUsers: 1, submitted: 2, success: 1, failed: 1, paidOrders: 1, paidFen: 1290 });

const dir = await mkdtemp(path.join(os.tmpdir(), 'hum2-admin-'));
assert.equal(path.dirname(path.resolve(dir)), path.resolve(os.tmpdir()));
try {
  process.env.JOB_STORE_DIR = dir;
  await writeFile(path.join(dir, 'j.json'), JSON.stringify({ jobId: 'j', userId: 'u', status: 'success', lyrics: 'private', audioBase64: 'private' }));
  await writeFile(path.join(dir, 'j.payload.json'), JSON.stringify({ audioBase64: 'private' }));
  await writeFile(path.join(dir, 'broken.json'), '{');
  const result = await readTaskSnapshots();
  assert.equal(result.tasks.length, 1);
  assert.equal(result.unreadable, 1);
  assert.equal('lyrics' in result.tasks[0], false);
  assert.equal('audioBase64' in result.tasks[0], false);
  process.env.JOB_PERSIST = '0';
  await assert.rejects(readTaskSnapshots());
} finally { await rm(dir, { recursive: true, force: true }); }
console.log('后台趋势：日期口径、订单状态、任务快照及隐私字段检查通过');
