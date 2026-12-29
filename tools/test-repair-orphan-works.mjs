#!/usr/bin/env node
// 修复脚本 tools/repair-orphan-works.mjs 的夹具测试：预览不写、执行后四类作品各得其所。
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

const root = await mkdtemp(path.join(tmpdir(), 'hum2-repair-'));
const env = {
  ...process.env,
  WORK_STORE_DIR: path.join(root, 'works'),
  JOB_STORE_DIR: path.join(root, 'jobs'),
  AUDIO_STORE_DIR: path.join(root, 'audio'),
};
try {
  // 先用真 store 建表，再直接写行（模拟历史脏数据：非 ISO 时间、演示样例）
  process.env.WORK_STORE_DIR = env.WORK_STORE_DIR;
  const ws = await import('../server/store/workStore.js');
  await ws.upsertWork('seed', { id: 'seed', jobId: 'job_seed', title: 'seed' });
  (await import('../server/store/db.js')).closeAll();

  const a = (u, j, f) => `/audio/users/${u}/${j}/${f}`;
  const assets = (u, j, short) => JSON.stringify([
    { kind: 'full', format: 'mp3', bytes: 0, publicPath: a(u, j, 'full.mp3') },
    { kind: 'short', format: 'mp3', bytes: 0, publicPath: a(u, j, short) },
  ]);
  const db = new DatabaseSync(path.join(env.WORK_STORE_DIR, 'works.db'));
  db.prepare('DELETE FROM works').run(); // 建表用的种子行不参与
  const ins = db.prepare(`INSERT INTO works(userId,id,jobId,songIndex,title,lyrics,style,durationSec,shortDurationSec,shortStartSec,
    inputDescription,moderationStatus,coverUrl,provider,status,starred,createdAt,updatedAt,lastAccessAt,deletedAt,archivedAt,assetsJson)
    VALUES(?,?,?,?,?,'词','民谣',120,20,30,'','approved','','suno','ready',0,?,?,?,NULL,NULL,?)`);
  ins.run('u1', 'work-demo-1', '', 0, '海风', '2026-08-26 14:20', '2026-08-26 14:20', '2026-08-26 14:20', '[]');
  ins.run('u1', 'w_gone', 'job_gone', 0, '旧歌', '2026/10/02 22:33', '2026-12-27T08:28:29.425Z', '2026/10/02 22:33', assets('u0', 'job_gone', 's.mp3'));
  ins.run('u2', 'w_a', 'job_back', 0, '找回来', '2026-11-08T13:05:11.866Z', '2026-11-08T13:05:11.866Z', '2026-11-08T13:05:11.866Z', assets('u2', 'job_back', 'full.short-28.20-21.00.mp3'));
  ins.run('u2', 'w_b', 'job_back', 1, '找回来', '2026-11-08T13:05:11.866Z', '2026-11-08T13:05:11.866Z', '2026-11-08T13:05:11.866Z', assets('u2', 'job_back', 'full.short-31.20-22.00.mp3'));
  ins.run('u3', 'w_part', 'job_part', 0, '只剩片段', '2026-10-19T14:57:08.663Z', '2026-10-19T14:57:08.663Z', '2026-10-19T14:57:08.663Z', assets('u3', 'job_part', 'p.mp3'));
  db.close();

  for (const f of ['full.mp3', 'full.short-28.20-21.00.mp3', 'full.short-31.20-22.00.mp3']) {
    await mkdir(path.join(env.AUDIO_STORE_DIR, 'users/u2/job_back'), { recursive: true });
    await writeFile(path.join(env.AUDIO_STORE_DIR, 'users/u2/job_back', f), 'x');
  }
  await mkdir(path.join(env.AUDIO_STORE_DIR, 'users/u3/job_part'), { recursive: true });
  await writeFile(path.join(env.AUDIO_STORE_DIR, 'users/u3/job_part/p.mp3'), 'x');

  const script = path.resolve('tools/repair-orphan-works.mjs');
  const run = (...args) => execFileSync(process.execPath, [script, ...args], { env, cwd: root, encoding: 'utf8' });
  const rows = () => {
    const d = new DatabaseSync(path.join(env.WORK_STORE_DIR, 'works.db'), { readOnly: true });
    const r = Object.fromEntries(d.prepare('SELECT * FROM works').all().map((x) => [x.id, x]));
    d.close();
    return r;
  };

  const preview = run();
  ok('预览：报告演示样例 1 / 重建 2 / 清理 1 / 片段 1', /演示样例软删除：1/.test(preview) && /重建任务（恢复可打开）：2/.test(preview)
    && /标为已清理：1/.test(preview) && /只剩片段，未动：1/.test(preview), preview);
  ok('预览不写库', rows()['work-demo-1'].status === 'ready' && rows().w_gone.createdAt === '2026/10/02 22:33');

  run('--apply');
  const r = rows();
  ok('演示样例软删除', r['work-demo-1'].status === 'deleted' && Boolean(r['work-demo-1'].deletedAt));
  ok('任务和音频都没了 → 标为已清理', r.w_gone.status === 'archived' && r.w_gone.assetsJson === '[]');
  ok('旧时间串改成 ISO', r.w_gone.createdAt === '2026-10-02T14:33:00.000Z');
  ok('只剩片段的作品不动', r.w_part.status === 'ready');
  const job = JSON.parse(await readFile(path.join(env.JOB_STORE_DIR, 'job_back.json'), 'utf8'));
  ok('重建任务：属主、成功、两面', job.userId === 'u2' && job.status === 'success' && job.songs.length === 2);
  ok('重建任务：A/B 高潮片段各自对应', job.songs[0].short?.audioUrl?.endsWith('28.20-21.00.mp3') && job.songs[1].short?.audioUrl?.endsWith('31.20-22.00.mp3'));
  ok('重建任务：整首音频路径', job.songs[0].audioUrl === '/audio/users/u2/job_back/full.mp3');

  const again = run();
  ok('再跑一次没有可修的（幂等）', /重建任务（恢复可打开）：0/.test(again) && /标为已清理：0/.test(again) && /演示样例软删除：0/.test(again), again);
} finally {
  await rm(root, { recursive: true, force: true }).catch(() => {});
}

console.log(`\n结果：${pass}/${pass + fail} 通过${fail ? `，${fail} 失败` : ''}\n`);
process.exit(fail ? 1 : 0);
