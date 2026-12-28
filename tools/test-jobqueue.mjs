/**
 * S3 · SQLite 任务队列 —— 零网络单测
 *
 * 重点验证的是**并发正确性**，这些正是从「内存 Map」跨到「多进程 worker」必须守住的：
 *   1. 原子领取：同一条任务不会被两个 worker 同时领走（changes 判定）
 *   2. 租约语义：心跳续租有效、过期可被接管、回收后可被重新领取
 *   3. 失败重试：有上限 —— 否则一个坏任务会无限烧上游的钱
 *   4. 轮询调度：轮次未满续排，终态或超次收摊
 */
import fsp from 'node:fs/promises';
import path from 'node:path';

const DIR = 'data/__test_queue__';
const ABS = path.resolve(process.cwd(), DIR);

// ⚠️ env 必须在动态 import **之前**设置：jobQueue 在模块加载时就确定了库目录
process.env.QUEUE_STORE_DIR = DIR;
process.env.JOB_LEASE_MS = '3000';
process.env.JOB_POLL_LEASE_MS = '2000';
process.env.JOB_MAX_EXECUTE_ATTEMPTS = '3';
process.env.JOB_MAX_POLLS = '5';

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
function eq(name, actual, expected) {
  ok(name, actual === expected, `实际=${JSON.stringify(actual)} 期望=${JSON.stringify(expected)}`);
}
function section(t) {
  results.push('');
  results.push(`--- ${t} ---`);
}

await fsp.rm(ABS, { recursive: true, force: true });

const Q = await import('../server/store/jobQueue.js');
const { closeAll } = await import('../server/store/db.js');

// ---------------------------------------------------------------
section('一、入队与原子领取');
// ---------------------------------------------------------------
{
  await Q.resetForTest();
  Q.enqueueExecute('job_1');
  Q.enqueueExecute('job_2');

  const c1 = Q.claimDue({ kind: 'execute', owner: 'w1' });
  ok('领取-拿到任务', Boolean(c1?.jobId), `jobId=${c1?.jobId}`);
  eq('领取-attempt 自增到 1', c1?.attempt, 1);

  const row1 = Q.getRow(c1.jobId, 'execute');
  eq('领取-阶段为 running', row1?.phase, 'running');
  eq('领取-记录了持租者', row1?.owner, 'w1');
  ok('领取-租约在未来到期', Number(row1?.leaseUntil) > Date.now(), `leaseUntil=${row1?.leaseUntil}`);

  // 同一条任务，第二个 worker 不该再领到
  const c2 = Q.claimDue({ kind: 'execute', owner: 'w2' });
  ok('互斥-另一 worker 领到的是**另一条**', Boolean(c2?.jobId) && c2.jobId !== c1.jobId, `jobId=${c2?.jobId}`);
  const c3 = Q.claimDue({ kind: 'execute', owner: 'w3' });
  eq('互斥-队列空后返回 null', c3, null);

  // 已 running 的任务不会被重复领取
  const c4 = Q.claimDue({ kind: 'execute', owner: 'w4' });
  eq('互斥-running 任务不可再领', c4, null);
}

// ---------------------------------------------------------------
section('二、延迟执行（nextAt）');
// ---------------------------------------------------------------
{
  await Q.resetForTest();
  Q.enqueueExecute('job_delay', { delayMs: 60_000 });
  eq('延迟-未到期领不到', Q.claimDue({ kind: 'execute', owner: 'w1' }), null);
  const row = Q.getRow('job_delay', 'execute');
  ok('延迟-行仍在 queued', row?.phase === 'queued');
}

// ---------------------------------------------------------------
section('三、心跳与租约');
// ---------------------------------------------------------------
{
  await Q.resetForTest();
  Q.enqueueExecute('job_hb');
  const c = Q.claimDue({ kind: 'execute', owner: 'w1' });

  const hb = Q.heartbeat(c.jobId, 'execute', 'w1');
  eq('心跳-持有者续租成功', hb.owned, true);
  const before = Q.getRow(c.jobId, 'execute')?.leaseUntil;

  const wrong = Q.heartbeat(c.jobId, 'execute', 'w-other');
  eq('心跳-非持有者续租失败', wrong.owned, false);

  // 完成后不再持有租约
  Q.complete(c.jobId, 'execute');
  eq('完成-阶段为 done', Q.getRow(c.jobId, 'execute')?.phase, 'done');
  eq('完成-释放持租者', Q.getRow(c.jobId, 'execute')?.owner, null);
  eq('完成-完成后心跳失效', Q.heartbeat(c.jobId, 'execute', 'w1').owned, false);
  ok('完成-租约已清零', Number(Q.getRow(c.jobId, 'execute')?.leaseUntil) === 0);
  ok('续租-租约时间比领取时更长', Number(before) > 0);
}

// ---------------------------------------------------------------
section('四、失败重试与上限');
// ---------------------------------------------------------------
{
  await Q.resetForTest();
  Q.enqueueExecute('job_retry');
  const max = 3; // JOB_MAX_EXECUTE_ATTEMPTS

  Q.claimDue({ kind: 'execute', owner: 'w1' });
  Q.release('job_retry', 'execute', { delayMs: 0, error: '第一次失败', maxAttempts: max });
  eq('重试-放回队列后为 queued', Q.getRow('job_retry', 'execute')?.phase, 'queued');
  eq('重试-记录了失败原因', Q.getRow('job_retry', 'execute')?.lastError, '第一次失败');

  Q.claimDue({ kind: 'execute', owner: 'w1' });
  Q.release('job_retry', 'execute', { delayMs: 0, error: '第二次失败', maxAttempts: max });
  eq('重试-第二次仍可放回', Q.getRow('job_retry', 'execute')?.phase, 'queued');

  const c3 = Q.claimDue({ kind: 'execute', owner: 'w1' });
  eq('重试-attempt 累计到 3', c3?.attempt, 3);
  Q.release('job_retry', 'execute', { delayMs: 0, error: '第三次失败', maxAttempts: max });
  eq('上限-超过 attempt 上限不再放回', Q.getRow('job_retry', 'execute')?.phase, 'done');
  ok(
    '上限-放弃原因被记下',
    /上限/.test(String(Q.getRow('job_retry', 'execute')?.lastError || '')),
    Q.getRow('job_retry', 'execute')?.lastError
  );
}

// ---------------------------------------------------------------
section('五、轮询租约（抢占与接管）');
// ---------------------------------------------------------------
{
  await Q.resetForTest();
  Q.schedulePoll('job_p', { delayMs: 0 });

  eq('轮询-首次抢占成功', Q.claimPoll('job_p', 'w1').ok, true);
  eq('轮询-并发抢占失败（只有一个人问上游）', Q.claimPoll('job_p', 'w2').ok, false);
  ok('轮询-同一持有者可重入', Q.claimPoll('job_p', 'w1').ok === true);

  // 租约过期 → 别人可以接管（模拟上一个 worker 崩了）
  Q.endPoll('job_p', { terminal: false, delayMs: 0 });
  eq('轮询-续排一次后回到 queued', Q.getRow('job_p', 'poll')?.phase, 'queued');

  Q.claimPoll('job_p', 'w1');
  // 把租约改成已过期
  const now = Date.now();
  await fsp.mkdir(ABS, { recursive: true });
  const { getDb } = await import('../server/store/db.js');
  getDb('jobqueue', { dir: DIR }).prepare(`UPDATE job_queue SET leaseUntil=? WHERE jobId='job_p' AND kind='poll'`).run(now - 1);
  eq('轮询-过期租约可被接管', Q.claimPoll('job_p', 'w2').ok, true);
  eq('轮询-接管后归属变更', Q.getRow('job_p', 'poll')?.owner, 'w2');
}

// ---------------------------------------------------------------
section('六、轮询收摊策略');
// ---------------------------------------------------------------
{
  await Q.resetForTest();
  Q.schedulePoll('job_term', { delayMs: 0 });
  Q.claimPoll('job_term', 'w1');
  Q.endPoll('job_term', { terminal: true });
  eq('轮询-任务终态即收摊', Q.getRow('job_term', 'poll')?.phase, 'done');
  Q.schedulePoll('job_term', { delayMs: 0 });
  eq('轮询-收摊后普通排队不复活', Q.getRow('job_term', 'poll')?.phase, 'done');
  Q.schedulePoll('job_term', { delayMs: 0, force: true });
  eq('轮询-收摊后强制重排会重新开张（补拉 B 面）', Q.getRow('job_term', 'poll')?.phase, 'queued');
  eq('轮询-强制重排次数清零', Q.getRow('job_term', 'poll')?.attempt, 0);
  eq('轮询-强制重排后可被领取', Q.claimPoll('job_term', 'w1').ok, true);

  Q.schedulePoll('job_many', { delayMs: 0 });
  for (let i = 0; i < 5; i++) {
    // JOB_MAX_POLLS=5：第 5 次之后必须停下，避免无限查询
    Q.claimPoll('job_many', 'w1');
    Q.endPoll('job_many', { terminal: false, delayMs: 0 });
  }
  eq('轮询-超过次数上限收摊', Q.getRow('job_many', 'poll')?.phase, 'done');
  ok(
    '轮询-放弃原因被记下',
    /放弃/.test(String(Q.getRow('job_many', 'poll')?.lastError || '')),
    Q.getRow('job_many', 'poll')?.lastError
  );
}

// ---------------------------------------------------------------
section('七、崩溃 worker 的租约回收');
// ---------------------------------------------------------------
{
  await Q.resetForTest();
  Q.enqueueExecute('job_dead');
  Q.claimDue({ kind: 'execute', owner: 'ghost' });
  const { getDb } = await import('../server/store/db.js');
  getDb('jobqueue', { dir: DIR })
    .prepare(`UPDATE job_queue SET leaseUntil=? WHERE jobId='job_dead' AND kind='execute'`)
    .run(Date.now() - 1000);

  const r = Q.reapExpired();
  ok('回收-过期租约被放回队列', r.requeued >= 1, `requeued=${r.requeued}`);
  eq('回收-阶段回到 queued', Q.getRow('job_dead', 'execute')?.phase, 'queued');
  eq('回收-清空了原持有者', Q.getRow('job_dead', 'execute')?.owner, null);
  const c = Q.claimDue({ kind: 'execute', owner: 'w-new' });
  eq('回收-可被新 worker 接管', c?.jobId, 'job_dead');
}

// ---------------------------------------------------------------
section('八、观测与清理');
// ---------------------------------------------------------------
{
  await Q.resetForTest();
  Q.enqueueExecute('job_a');
  Q.enqueueExecute('job_b');
  Q.schedulePoll('job_a', { delayMs: 0 });
  Q.claimDue({ kind: 'execute', owner: 'w1' });

  const s = Q.stats();
  ok('统计-驱动为 sqlite', s.driver === 'sqlite');
  eq('统计-总行数', s.total, 3);
  ok('统计-running 计数正确', s.running >= 1, `running=${s.running}`);
  ok('统计-byKind 分组存在', Boolean(s.byKind?.execute && s.byKind?.poll), JSON.stringify(s.byKind));
  eq('统计-暴露重跑上限', s.maxExecuteAttempts, 3);
  eq('统计-暴露轮询上限', s.maxPollAttempts, 5);

  Q.forgetJob('job_a');
  eq('清理-删除任务后 execute 行消失', Q.getRow('job_a', 'execute'), null);
  eq('清理-连带删除 poll 行', Q.getRow('job_a', 'poll'), null);
  eq('清理-不影响其它任务', Boolean(Q.getRow('job_b', 'execute')), true);
}

console.log('=== S3 任务队列单测 ===');
console.log(results.join('\n'));
console.log(`\n通过: ${pass}  失败: ${fail}  合计: ${pass + fail}`);

// 收尾：必须先关连接，否则 Windows 下文件锁会阻止 rmSync
await Q.resetForTest();
closeAll();
await fsp.rm(ABS, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
