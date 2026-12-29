/**
 * R2 任务持久化 —— 零网络单测
 *
 * 覆盖：
 *   1. 原子写 + 回读一致性（含 transient 字段被裁掉）
 *   2. 清理策略：超期终态任务被删、活跃任务永不删、超上限按最旧淘汰
 *   3. **重启恢复语义**（R2 的核心）：
 *        - 已提交上游（有 sunoTaskIds）→ 保留为进行中，前端下次轮询可接着跑完；
 *        - 未提交上游 → 判中断，带 SERVER_RESTARTED，并声明「不扣额度」；
 *        - 损坏文件只跳过、不拖垮整次恢复。
 *
 * 做法：先把「上一次运行留下的」任务文件写进临时目录，再动态 import pipeline，
 *       观察它启动时的恢复行为 —— 这正是进程重启的真实路径。
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const DIR = 'data/__test_jobs__';
const ABS = path.resolve(process.cwd(), DIR);

process.env.JOB_STORE_DIR = DIR;
process.env.JOB_PERSIST = '1';
process.env.JOB_RETENTION_DAYS = '7';
process.env.JOB_STORE_MAX = '3';
process.env.JOB_AUTOSAVE_MS = '50';

let pass = 0;
let fail = 0;
const results = [];
function ok(name, cond, extra = '') {
  if (cond) {
    pass++;
    results.push(`  PASS  ${name}${extra ? '  →  ' + extra : ''}`);
  } else {
    fail++;
    results.push(`  FAIL  ${name}${extra ? '  →  ' + extra : ''}`);
  }
}

// 干净起步
await fsp.rm(ABS, { recursive: true, force: true });

const store = await import('../server/store/jobStore.js');

// ---------------------------------------------------------------
// 1) 原子写 + 回读
// ---------------------------------------------------------------
{
  const job = {
    jobId: 'job_round_trip',
    status: 'success',
    stage: 'done',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    lyrics: '月亮出来亮汪汪',
    songs: [{ index: 0, taskId: 't0', status: 'success', audioUrl: '/audio/a.m4a' }],
    audioBase64: 'AAAA'.repeat(5000), // 不应该被落盘
  };
  const w = await store.saveJob(job);
  ok('原子写-返回成功', w.ok === true, `bytes=${w.bytes}`);
  ok('原子写-临时文件已清理', !fs.existsSync(path.join(ABS, 'job_round_trip.json.tmp')));

  const { jobs, corrupt } = await store.loadJobs();
  const back = jobs.find((j) => j.jobId === 'job_round_trip');
  ok('回读-任务存在', Boolean(back));
  ok('回读-字段一致', back?.lyrics === '月亮出来亮汪汪' && back?.songs?.[0]?.audioUrl === '/audio/a.m4a');
  ok('回读-裁掉瞬时大字段 audioBase64', back?.audioBase64 === undefined);
  ok('回读-写入持久化元信息', typeof back?._persistedAt === 'number' && back?._schema === 1);
  ok('回读-无损坏文件', corrupt === 0, `corrupt=${corrupt}`);
}

// ---------------------------------------------------------------
// 2) 损坏文件只跳过
// ---------------------------------------------------------------
{
  await fsp.writeFile(path.join(ABS, 'job_broken.json'), '{ not-json', 'utf8');
  const { corrupt, jobs } = await store.loadJobs();
  ok('容错-损坏文件被跳过', corrupt === 1, `corrupt=${corrupt}`);
  ok('容错-其余任务仍可读', jobs.length >= 1, `jobs=${jobs.length}`);
  await fsp.unlink(path.join(ABS, 'job_broken.json'));
}

// ---------------------------------------------------------------
// 3) 清理策略
// ---------------------------------------------------------------
{
  const jobs = new Map();
  const old = Date.now() - 30 * 24 * 3600 * 1000; // 30 天前
  const mk = (id, status, updatedAt) => {
    const j = { jobId: id, status, stage: status === 'success' ? 'done' : 'analyze', createdAt: updatedAt, updatedAt };
    jobs.set(id, j);
    return j;
  };
  const ancient = Date.now() - 90 * 24 * 3600 * 1000; // 90 天前
  mk('job_old_terminal', 'failed', old);
  mk('job_new_terminal', 'success', Date.now());
  mk('job_active_old', 'processing', old); // 活跃任务再老也不能删
  mk('job_success_30d', 'success', old); // 作品音频保留 60 天：30 天的成功任务不能删
  mk('job_success_90d', 'success', ancient);
  mk('job_success_90d_live', 'success', ancient); // 还有作品引用（如标星）→ 再老也不删
  const pruned = await store.pruneJobs(jobs, { keepJobIds: new Set(['job_success_90d_live']) });
  ok('清理-删除超期失败任务', !jobs.has('job_old_terminal'));
  ok('清理-保留未超期终态任务', jobs.has('job_new_terminal'));
  ok('清理-活跃任务永不删除', jobs.has('job_active_old'));
  ok('清理-30 天的成功任务保留（作品还能打开）', jobs.has('job_success_30d'));
  ok('清理-超过 60 天且无作品引用的成功任务删除', !jobs.has('job_success_90d'));
  ok('清理-有作品引用的成功任务永不删除', jobs.has('job_success_90d_live'));
  ok('清理-返回删除条数', pruned.removed === 2, `removed=${pruned.removed}`);

  // 作品库读不出来（keepJobIds 缺省）：成功任务一律保留
  const jobs2 = new Map([['job_s', { jobId: 'job_s', status: 'success', createdAt: ancient, updatedAt: ancient }]]);
  await store.pruneJobs(jobs2);
  ok('清理-不知道作品引用时成功任务一律保留', jobs2.has('job_s'));
}

// ---------------------------------------------------------------
// 4) 重启恢复语义
// ---------------------------------------------------------------
{
  // 4a) 已提交上游（有钱花出去了）→ 必须能续跑
  const submitted = {
    jobId: 'job_resume_me',
    status: 'pending',
    stage: 'generating',
    createdAt: Date.now() - 60_000,
    updatedAt: Date.now() - 30_000,
    lyrics: '小河淌水清悠悠',
    songProvider: 'suno',
    sunoTaskIds: ['up_task_1', 'up_task_2'],
    songs: [
      { index: 0, taskId: 'up_task_1', status: 'pending' },
      { index: 1, taskId: 'up_task_2', status: 'pending' },
    ],
  };
  await store.saveJob(submitted);

  // 4b) 还没提交上游（只到写词阶段）→ 无法续跑，只能判中断
  const preSubmit = {
    jobId: 'job_interrupted',
    status: 'processing',
    stage: 'lyrics',
    createdAt: Date.now() - 90_000,
    updatedAt: Date.now() - 60_000,
  };
  await store.saveJob(preSubmit);

  // 4c) 已落终态的历史任务 → 原样恢复，前端仍能查到（作品库/下载要用）
  const finished = {
    jobId: 'job_finished',
    status: 'success',
    stage: 'done',
    createdAt: Date.now() - 3600_000,
    updatedAt: Date.now() - 3500_000,
    audioUrl: '/audio/job_finished_0.m4a',
  };
  await store.saveJob(finished);

  // —— 模拟进程重启：动态 import pipeline，它在模块加载时就会恢复 ——
  const pipeline = await import('../server/pipeline.js');

  const r = pipeline.peekJob('job_resume_me');
  ok('恢复-已提交上游的任务被读回内存', Boolean(r));
  ok('恢复-已提交上游的任务仍是进行中', r?.status === 'pending', `status=${r?.status}`);
  ok('恢复-已提交上游的任务保留 taskId（可续跑）', r?.sunoTaskIds?.length === 2);
  ok('恢复-标注了重启恢复来源', r?.restoredFrom === 'disk' && typeof r?.restoredAt === 'number');
  ok('恢复-写入可读的说明', (r?.notes || []).some((n) => /重启后已恢复/.test(n)), `notes=${JSON.stringify(r?.notes)}`);

  const i = pipeline.peekJob('job_interrupted');
  ok('恢复-未提交上游的任务被判中断', i?.status === 'failed', `status=${i?.status}`);
  ok('恢复-中断任务带 SERVER_RESTARTED', i?.errorCode === 'SERVER_RESTARTED', `code=${i?.errorCode}`);
  ok('恢复-中断任务 stage=interrupted', i?.stage === 'interrupted');
  ok('恢复-中断文案声明不扣额度', /不消耗创作额度/.test(i?.error || ''), i?.error);

  const f = pipeline.peekJob('job_finished');
  ok('恢复-历史终态任务仍可查到', f?.status === 'success' && f?.audioUrl === '/audio/job_finished_0.m4a');

  // 恢复结果要能经 /api/health 看到
  const info = pipeline.getPersistenceInfo();
  ok('健康信息-暴露持久化开关', info.enabled === true);
  ok('健康信息-统计续跑数量', info.restore?.resumed === 1, `resumed=${info.restore?.resumed}`);
  ok('健康信息-统计中断数量', info.restore?.interrupted === 1, `interrupted=${info.restore?.interrupted}`);
  ok('健康信息-统计内存任务数', info.inMemory >= 3, `inMemory=${info.inMemory}`);

  // 中断判定必须**落盘**，否则下次重启又是一笔糊涂账
  const { jobs: onDisk } = await store.loadJobs();
  const diskInterrupted = onDisk.find((j) => j.jobId === 'job_interrupted');
  ok('恢复-中断结论已回写落盘', diskInterrupted?.errorCode === 'SERVER_RESTARTED', `code=${diskInterrupted?.errorCode}`);
}

// ---------------------------------------------------------------
// 5) 自动落盘挂载
// ---------------------------------------------------------------
{
  const jobs = new Map();
  const handle = store.attachPersistence(jobs);
  ok('自动落盘-返回句柄', Boolean(handle?.timer) && typeof handle?.flush === 'function');
  // 重复挂载不应产生第二个定时器
  const again = store.attachPersistence(jobs);
  ok('自动落盘-幂等（不会挂两个定时器）', again === handle);

  // 活跃任务应被定时写入
  const live = { jobId: 'job_autosave', status: 'processing', stage: 'analyze', createdAt: Date.now(), updatedAt: Date.now() };
  await store.saveJob(live); // 先落一次，确保目录内有基线
  jobs.set('job_autosave', { ...live, progress: 55 });
  await new Promise((res) => setTimeout(res, 200));
  const { jobs: onDisk } = await store.loadJobs();
  const found = onDisk.find((j) => j.jobId === 'job_autosave');
  ok('自动落盘-活跃任务被定时写入', found?.progress === 55, `progress=${found?.progress}`);
}

console.log('=== R2 任务持久化单测 ===');
console.log(results.join('\n'));
console.log(`\n通过: ${pass}  失败: ${fail}  合计: ${pass + fail}`);

// 收尾：清掉临时目录，避免污染仓库
await fsp.rm(ABS, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
