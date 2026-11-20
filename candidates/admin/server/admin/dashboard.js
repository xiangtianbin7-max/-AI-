import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { listUsers } from '../store/userStore.js';
import { listOrders } from '../store/orderStore.js';

// 日期按北京时间分组；不从有限条数的列表推算总数。
const dayOf = value => {
  if (!value) return '';
  const d = new Date(typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value);
  return Number.isNaN(d.getTime()) ? '' : new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10);
};
const daysEnding = (now, count) => Array.from({ length: count }, (_, i) => dayOf(now - (count - 1 - i) * 86400000));

// 只读取任务快照，排除 payload；不返回歌词、录音、敏感上游响应。
export async function readTaskSnapshots() {
  if (process.env.JOB_PERSIST === '0') throw new Error('任务持久化未开启');
  const dir = path.resolve(process.cwd(), process.env.JOB_STORE_DIR || 'data/jobs');
  let names;
  try { names = await readdir(dir); } catch (e) {
    if (e.code === 'ENOENT') throw new Error('任务快照目录不存在');
    throw e;
  }
  const files = names.filter(n => n.endsWith('.json') && !n.endsWith('.payload.json'));
  const tasks = []; let unreadable = 0;
  for (const name of files) {
    try {
      const j = JSON.parse(await readFile(path.join(dir, name), 'utf8'));
      if (!j.jobId) { unreadable++; continue; }
      tasks.push({ jobId: String(j.jobId), userId: String(j.userId || ''), status: String(j.status || 'unknown'), stage: String(j.stage || ''), errorCode: String(j.errorCode || ''), createdAt: j.createdAt || null, updatedAt: j.updatedAt || null });
    } catch { unreadable++; }
  }
  tasks.sort((a, b) => (Date.parse(b.createdAt) || Number(b.createdAt) || 0) - (Date.parse(a.createdAt) || Number(a.createdAt) || 0));
  return { tasks, unreadable, retentionDays: Number(process.env.JOB_RETENTION_DAYS || 7), source: '任务快照（可能因保留策略不完整）' };
}

export function aggregateDashboard(users, orders, taskResult, now = Date.now(), count = 7) {
  const dates = daysEnding(now, count);
  const series = dates.map(date => ({ date, newUsers: 0, submitted: 0, success: 0, failed: 0, paidOrders: 0, paidFen: 0 }));
  const byDate = new Map(series.map(x => [x.date, x]));
  for (const u of users) { const d = byDate.get(dayOf(u.createdAt)); if (d) d.newUsers++; }
  for (const o of orders) {
    if (!['paid', 'credited'].includes(o.status) || !o.paidAt) continue;
    const d = byDate.get(dayOf(o.paidAt)); if (d) { d.paidOrders++; d.paidFen += Number(o.amountFen) || 0; }
  }
  for (const j of taskResult.tasks) {
    const d = byDate.get(dayOf(j.createdAt)); if (!d) continue;
    d.submitted++; if (j.status === 'success') d.success++; else if (['failed', 'rejected'].includes(j.status)) d.failed++;
  }
  return series;
}

export async function dashboardData() {
  const result = await Promise.allSettled([listUsers(), listOrders(), readTaskSnapshots()]);
  const users = result[0].status === 'fulfilled' ? result[0].value : [];
  const orders = result[1].status === 'fulfilled' ? result[1].value : [];
  const tasks = result[2].status === 'fulfilled' ? result[2].value : { tasks: [], unreadable: 0, retentionDays: 0 };
  const available = { users: result[0].status === 'fulfilled', orders: result[1].status === 'fulfilled', tasks: result[2].status === 'fulfilled' };
  return { available, series: aggregateDashboard(users, orders, tasks), tasks: { unreadable: tasks.unreadable, retentionDays: tasks.retentionDays }, generatedAt: new Date().toISOString() };
}
