// S3 · Worker —— 真正干活的人。
//
// 为什么要有它（从「任务卡在内存 Map」到「队列 + 独立执行者」）：
//   原先流水线由接收请求的 API 进程顺手跑，三个问题绕不开：
//     ① 发版重启 = 正在生成的歌一起带走（用户已经付过额度）；
//     ② 只能单实例 —— 一扩副本就有两本互不相认的任务表；
//     ③ 出歌进度绑在客户端轮询上 —— 用户关掉页面，歌就算生成好了也不会被转存，
//        代理商链接 1 小时失效，回来只剩一条死链。
//
// worker 与 API 通过 **SQLite 队列**（server/store/jobQueue.js）协作：
//   API    ：建单 → 存入参 → enqueueExecute(jobId)   ← 不碰模型、不碰上游
//   worker ：claim 一条任务 → 跑流水线 → complete    ← 唯一的执行者
//
// ⚠️ 两条铁律：
//   1. **绝不重跑已提交上游的任务** —— 上游按次计费，重跑一次就是再买一次。
//      executeJobById 里按 sunoTaskIds 判重，这里也再确认一次。
//   2. **租约丢了就闭嘴** —— 心跳发现被人接管，说明有别人在跑这条任务，
//      这时继续写回状态会把对方的成果覆盖成旧数据。
//
// 用法：
//   独立进程：node server/worker.js          （配 WORKER_MODE=external 启动 API）
//   进程内嵌：WORKER_MODE=inline（默认），server.js 会 import startWorker 内置启动。

import { randomUUID } from 'node:crypto';

const WORKER_ID = `worker_${process.pid}_${randomUUID().slice(0, 6)}`;

// ⚠️ 必须在 import pipeline **之前**打标记：pipeline 在模块加载时读这个环境变量来决定
//    「我该不该做重启恢复」。API 副本若也去恢复，会把 worker 正跑着的任务误判成被打断。
process.env.__H2S_WORKER = '1';

const cfg = {
  /** 领任务的间隔：队列空时也不至于忙转到 100% CPU */
  loopMs: Number(process.env.WORKER_LOOP_MS || 600),
  /** 上游轮询间隔（出歌通常几十秒到几分钟，不必秒级） */
  pollMs: Number(process.env.JOB_POLL_INTERVAL_MS || 2500),
  /** 同时跑几条流水线。默认 1：ffmpeg + 上游调用都很吃资源，且上游本身有并发配额 */
  concurrency: Number(process.env.WORKER_CONCURRENCY || 1),
  leaseMs: Number(process.env.JOB_LEASE_MS || 30_000),
  maxExecuteAttempts: Number(process.env.JOB_MAX_EXECUTE_ATTEMPTS || 2),
  /** 出队一批轮询任务的上限，避免任务堆积时一次性拉爆 */
  pollBatch: Number(process.env.WORKER_POLL_BATCH || 20),
};

const TERMINAL = ['success', 'failed', 'rejected'];

/**
 * 启动 worker。返回句柄（含 stop()），便于 server.js 内嵌模式优雅关闭。
 * @param {object} [opts] 覆盖默认配置（测试用）
 */
export async function startWorker(opts = {}) {
  const conf = { ...cfg, ...opts };
  const queue = await import('./store/jobQueue.js');
  const pipeline = await import('./pipeline.js');
  const { info, warn, error } = await import('./utils/logger.js');

  let running = false;
  let execTimer = null;
  let pollTimer = null;
  const inFlight = new Set();
  const owned = new Set(); // 本 worker 正持有的任务，停机时要放回去给别人

  // -------------------------------------------------------------
  // 执行循环
  // -------------------------------------------------------------
  async function tickExecute() {
    if (!running) return;
    try {
      // 先把「持有人已死」的任务回收 —— 单实例部署下这是唯一的自愈通道
      const reaped = queue.reapExpired();
      if (reaped.requeued) info('worker_reap', { workerId: WORKER_ID, requeued: reaped.requeued });

      while (running && inFlight.size < conf.concurrency) {
        const claim = queue.claimDue({ kind: 'execute', owner: WORKER_ID, leaseMs: conf.leaseMs });
        if (!claim) break;
        owned.add(claim.jobId);
        const p = runExecute(queue, pipeline, conf, WORKER_ID, claim).finally(() => {
          inFlight.delete(p);
          owned.delete(claim.jobId);
        });
        inFlight.add(p);
      }
    } catch (e) {
      error('worker_execute_loop_failed', { workerId: WORKER_ID, message: String(e?.message || e) });
    }
  }

  // -------------------------------------------------------------
  // 上游轮询循环：就算没人看，歌也要被转存好
  // -------------------------------------------------------------
  async function tickPoll() {
    if (!running) return;
    try {
      queue.reapExpired({ kind: 'poll' });
      const ids = queue.listDue({ kind: 'poll', limit: conf.pollBatch });
      await Promise.all(
        ids.map(async (jobId) => {
          // 只抢到租约的那个进程真的去问上游 —— 多副本下查询不会重复
          if (!queue.claimPoll(jobId, WORKER_ID).ok) return;
          try {
            const r = await pipeline.advanceUpstream(jobId);
            if (!r.job) {
              queue.complete(jobId, 'poll');
              return;
            }
            queue.endPoll(jobId, { terminal: r.terminal, delayMs: conf.pollMs });
          } catch (e) {
            warn('worker_poll_job_failed', { jobId, workerId: WORKER_ID, message: String(e?.message || e) });
            queue.endPoll(jobId, { terminal: false, delayMs: Math.min(conf.pollMs * 2, 30_000), error: String(e?.message || e) });
          }
        })
      );
    } catch (e) {
      error('worker_poll_loop_failed', { workerId: WORKER_ID, message: String(e?.message || e) });
    }
  }

  running = true;
  info('worker_started', { workerId: WORKER_ID, pid: process.pid, ...conf });

  execTimer = setInterval(() => { void tickExecute(); }, conf.loopMs);
  pollTimer = setInterval(() => { void tickPoll(); }, conf.pollMs);
  // ⚠️ 只有**进程内嵌**时才 unref（定时器不该拖住宿主页退出）。
  //    独立进程形态下 unref 等于自杀：进程里没有任何其它保活句柄（没有 HTTP server），
  //    循环刚起来事件循环就空了，worker 会静默退出 —— 表现为「任务永远卡在 queued」。
  if (!conf.keepAlive) {
    execTimer.unref?.();
    pollTimer.unref?.();
  }
  void tickExecute();

  // 2026-12-29：已宣布成功、但有一面还没补齐的任务（旧版本会就此停止轮询）—— 启动时接着问上游
  try {
    for (const jobId of pipeline.listJobsNeedingPoll?.() || []) {
      queue.schedulePoll(jobId, { delayMs: 0, force: true });
    }
  } catch (e) {
    warn('worker_resume_side_failed', { workerId: WORKER_ID, message: String(e?.message || e) });
  }

  function stop() {
    if (!running) return;
    running = false;
    if (execTimer) clearInterval(execTimer);
    if (pollTimer) clearInterval(pollTimer);
    // 手里没跑完的任务放回队列 —— 否则它们要等租约超时才能被接管
    for (const jobId of owned) {
      try {
        queue.release(jobId, 'execute', { delayMs: 0, error: 'worker 优雅停机，放回队列' });
      } catch { /* 收尾失败不影响退出 */ }
    }
    const releasedCount = owned.size;
    owned.clear();
    info('worker_stopped', { workerId: WORKER_ID, releasedCount });
  }

  return { workerId: WORKER_ID, config: conf, stop, untilIdle: () => Promise.allSettled(inFlight) };
}

/** 跑一条任务：心跳续租 → 执行 → 按结果收尾 */
async function runExecute(queue, pipeline, conf, workerId, claim) {
  const jobId = claim.jobId;
  let leaseLost = false;
  const heartbeat = setInterval(() => {
    try {
      const hb = queue.heartbeat(jobId, 'execute', workerId, { leaseMs: conf.leaseMs });
      if (!hb.owned) leaseLost = true; // 被别人接管了 —— 下面收尾时必须闭嘴
    } catch { /* 心跳失败不该中断执行 */ }
  }, Math.max(1000, Math.floor(conf.leaseMs / 3)));

  try {
    const r = await pipeline.executeJobById(jobId);

    if (leaseLost) {
      // 别人已经接手（多半是本机太慢、租约被判过期）—— 此时写回去只会把对方的成果覆盖成旧状态
      return;
    }

    if (!r.ok) {
      if (r.reason === 'JOB_NOT_FOUND') {
        queue.complete(jobId, 'execute');
        return;
      }
      // PAYLOAD_MISSING：任务已判失败并退款，无需重试（重试也还是没原料）
      queue.complete(jobId, 'execute');
      return;
    }

    const job = r.job || {};
    // 已经提交过上游 / 已落终态 → 流水线被跳过，别重跑，交给轮询推进
    if (r.skipped) {
      queue.complete(jobId, 'execute');
      if (!TERMINAL.includes(job.status) && job.sunoTaskIds?.length) {
        queue.schedulePoll(jobId, { delayMs: 0, force: true });
      }
      return;
    }

    const terminal = TERMINAL.includes(job.status);
    queue.complete(jobId, 'execute');
    if (!terminal && job.sunoTaskIds?.length) {
      // 上游已接单 → 立刻排一次轮询，之后的节奏由轮询循环自己续排
      queue.schedulePoll(jobId, { delayMs: 0, force: true });
    }
  } catch (e) {
    // 未到重跑上限 → 放回队列稍后重试（退避递增，避免把上游错误反复放大）；
    // 到上限就撒手，并让队列把「为什么不重试」记进 lastError 供运维查看。
    queue.release(jobId, 'execute', {
      delayMs: Math.min(5000 * claim.attempt, 20_000),
      error: String(e?.message || e),
      maxAttempts: conf.maxExecuteAttempts,
    });
  } finally {
    clearInterval(heartbeat);
  }
}

// ---------------------------------------------------------------
// 直接执行本文件时自动启动：node server/worker.js
// ---------------------------------------------------------------
const invokedDirectly = (() => {
  const entry = process.argv[1] ? String(process.argv[1]).replace(/\\/g, '/') : '';
  return entry.endsWith('/server/worker.js') || entry.endsWith('server/worker.js');
})();

if (invokedDirectly) {
  // keepAlive=true：本进程的主业就是 worker，定时器要撑住事件循环
  const w = await startWorker({ keepAlive: true });
  let stopping = false;
  const shutdown = (sig) => {
    if (stopping) return;
    stopping = true;
    console.log(`[worker] 收到 ${sig}，等待在手任务收尾…`);
    w.stop();
    Promise.race([w.untilIdle(), new Promise((r) => setTimeout(r, 15_000))]).finally(() => process.exit(0));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
