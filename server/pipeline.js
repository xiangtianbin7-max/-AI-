// 编排器：把「声音理解 → 歌词扩写 → 组装 SUNO 提示词 → 提交出歌 → 轮询 → 转存」串起来。
// 并维护内存任务表，供前端轮询。
//
// 实测对接的四个外部服务：
//   Qwen3.8-Omni-Flash（百炼） → 声音理解
//   deepseek-v4.1-flash（百炼）→ 歌词扩写
//   open.suno.cn               → 出歌（一次返回 2 个任务 → 2 首歌）
//   本地 public/audio          → 转存音频（代理商链接 1 小时失效）+ 转真 MP3
//
// 对外两种启动方式：
//   startPipeline(...)  —— **立即返回 jobId**，流水线在后台推进（前端用这个，配 GET /api/task/:id 轮询）
//   runPipeline(...)    —— 等待全流程结束后返回（测试脚本用）

import { randomUUID } from 'node:crypto';
import { analyzeAudio, guessGender } from './providers/audio.js';
import { composeMinimalTags, vocalTagFromAnalysis } from './generation/styleTags.js';
import { varyStyle, tempoTag, applyAnalysisDefaults } from './generation/styleVariety.js';
import { chooseLook, applyLook } from './generation/sceneProfiles.js';
import { pickRecipe, composeRecipeTags, MOODS } from './generation/recipePicker.js';
import { expandLyrics, splitLyricsTitle } from './providers/lyrics.js';
// 出歌模型不再直连某个厂商：统一走 provider 注册层，由 SONG_PROVIDER 决定用 SUNO 还是 Mureka。
// 轮询必须回到**提交时用的那个厂商**，所以 submitSong 返回的 provider 会记在 job 上。
import { submitSong, querySong, fetchAlignedLyrics, describeProviders } from './providers/index.js';
import { toWav16k, getFfmpegInfo } from './utils/transcode.js';
import { storeAudio } from './utils/store.js';
import { ensureTrimmed } from './utils/derive.js';
import { publicPathToKey } from './store/objectStore.js';
import { register as registerAsset } from './store/assetStore.js';
import {
  FULL_SONG_MIN_SEC,
  FULL_SONG_MAX_SEC,
  FULL_SONG_DEFAULT_SEC,
  SHORT_MIN_SEC,
  SHORT_MAX_SEC,
  SHORT_NATURAL_MAX_SEC,
  SHORT_START_RATIO,
  clampFullDuration,
  pickShortDuration,
  resolveTempo,
  parseBpm,
  buildLyricBrief,
  measureLyrics,
} from './utils/lengthModel.js';
import { locateChorus, pickShortStart, stripSectionTags } from './utils/sections.js';
// 内容安全（深度合成类目硬要求）：输入侧（音频 + ASR 文本）与输出侧（歌词 + 歌曲音频）双向检测。
// 详见 server/safety/index.js。命中 block → 立刻中断（**省下后续模型调用成本**）。
import { checkMedia, checkText } from './safety/index.js';
// R2：任务持久化 —— 内存任务表落盘，进程重启不丢单（详见 server/store/jobStore.js）
import {
  ACTIVE_STATUSES,
  attachPersistence,
  getStoreInfo,
  loadJobs,
  loadJobSync,
  pruneJobs,
  saveJob,
  saveJobSync,
  saveJobPayload,
  saveJobPayloadSync,
  loadJobPayload,
  removeJobPayload,
} from './store/jobStore.js';
// S3 · SQLite 任务队列：execution 与「谁来接请求」解耦 —— API 只入队，worker 负责跑。
import * as queue from './store/jobQueue.js';
// 清理落盘任务时要知道哪些任务还被作品引用（详情页 / 分享页靠它）
import { liveWorkJobIds } from './store/workStore.js';
// P0 · 服务端额度账本：终态退款（失败/拦截退还 1 次），权威余额在服务端。
import { refundGeneration } from './account/ledger.js';
// S1 · 上游成本埋点 + 日成本熔断：让"真实毛利"可计算，且上游失控不纯亏损。
import {
  recordCost,
  isOverDailyLimit,
  getDailyLimitFen,
  TEXT_MODEL_COST_FEN,
  ALIGN_COST_FEN,
} from './store/costStore.js';
// S1 · 结构化日志（替代散落的 console.error / console.warn）
import { error as logError, warn as logWarn } from './utils/logger.js';
import { publicJobError } from './utils/upstream.js';
// 经营分析：生成成功 / 失败只在这里（状态真正变化时）记一次
import { recordServerEvent } from './store/analyticsStore.js';
import { notifySongReady } from './notify/songReady.js';

// 向后兼容：时长常量原先定义在本模块，现在统一由 utils/lengthModel.js 提供
export {
  FULL_SONG_MIN_SEC,
  FULL_SONG_MAX_SEC,
  FULL_SONG_DEFAULT_SEC,
  SHORT_MIN_SEC,
  SHORT_MAX_SEC,
  SHORT_START_RATIO,
  clampFullDuration,
};

const jobs = new Map(); // jobId -> job

/** 这位用户最近 3 次用过的声音方案（新的在前），用来避免连着出同一种味道 */
export function recentLooksFor(owner, exceptJobId = '') {
  if (!owner) return [];
  return [...jobs.values()]
    .filter((j) => j.jobId !== exceptJobId && (j.userId === owner || j.deviceId === owner) && j.styleVariety?.look)
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
    .slice(0, 3)
    .map((j) => j.styleVariety.look);
}

/** 逗号分隔的标签串合并去重（大小写不敏感），空则返回 undefined */
export function mergeTagLists(...lists) {
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    for (const raw of String(list || '').split(',')) {
      const t = raw.trim();
      if (t && !seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); out.push(t); }
    }
  }
  return out.length ? out.join(', ').slice(0, 300) : undefined;
}

/** 终态：这些状态不会再被任何循环推进（结算过额度就不再动） */
const TERMINAL_STATUSES = ['success', 'failed', 'rejected'];

// ---------------------------------------------------------------
// A/B 两面的收尾（2026-12-29 修复「B 面没了」）
//
// 一次提交上游返回两首（A/B），通常前后脚完成。旧逻辑「有一首好了就宣布成功」并且宣布后不再轮询，
// 于是晚几秒完成的 B 面永远停在 processing —— 用户付一次钱只拿到一首。
// 现在：
//   ① 两首都好了才宣布成功（结果页 2.0.2 只读一次，两面要一起出现）；
//   ② B 比 A 晚超过 SIDE_GRACE_MS 才先放 A 给用户听，**之后继续轮询**，B 好了自动补进来；
//   ③ 单首从提交起超过 SONG_WAIT_MAX_MS 仍没出，判这一首失败，任务不再无限挂着。
// ---------------------------------------------------------------
const SIDE_GRACE_MS = Number(process.env.SONG_SIDE_GRACE_MS || 120_000);
const SONG_WAIT_MAX_MS = Number(process.env.SONG_WAIT_MAX_MS || 20 * 60_000);

/** 还有没做完的歌吗？（上游没出结果，或出了但本地还没转存/裁高光） */
export function hasPendingSongs(job) {
  return (job?.songs || []).some((s) => s.status !== 'failed' && !(s.status === 'success' && isLocallyDone(s)));
}

/** 任务彻底收尾了吗？成功且两面都有结论 / 失败 / 被拦截 —— 只有这时才停止轮询 */
export function isJobSettled(job) {
  if (!job) return true;
  if (job.status === 'failed' || job.status === 'rejected') return true;
  return job.status === 'success' && !hasPendingSongs(job);
}

/** 已宣布成功、但还有一面没补齐的任务（重启后要接着轮询；只看 72 小时内的） */
export function listJobsNeedingPoll(now = Date.now()) {
  const out = [];
  for (const job of jobs.values()) {
    if (job.status !== 'success' || !job.sunoTaskIds?.length) continue;
    if (now - Number(job.createdAt || 0) > 72 * 3600_000) continue;
    if (hasPendingSongs(job)) out.push(job.jobId);
  }
  return out;
}

// ---------------------------------------------------------------
// R2 · 任务持久化接入
//
// 原先任务表纯内存，进程一重启（发版 / OOM / 漂移）进行中的单子全丢，
// 而用户可能已经付了额度 —— 在按次计费的上游上是真金白银。
//
// 这里做三件事：
//   1. 启动时把落盘任务读回内存（老任务仍可被 /api/task/:id 查到、仍可下载）；
//   2. 处置「被重启打断」的任务：已提交上游的**继续等出歌**，未提交的**判中断并声明不扣额度**；
//   3. 挂上自动落盘：活跃任务每秒写、终态立即写、退出时同步 flush。
//
// JOB_PERSIST=0 可关闭（单测/一次性脚本用），默认开启。
// ---------------------------------------------------------------
// S3 · 部署形态：任务由谁执行
//
//   WORKER_MODE=inline   （默认）单进程一把梭：API 进程顺带跑流水线，与历史行为一致。
//   WORKER_MODE=external         API 与 worker 分进程：API 只负责入队与读状态，worker 进程负责跑。
//
// ⚠️ 恢复（restoreJobs）只能由**执行方**做。多副本场景下若每个 API 实例启动时都恢复一遍，
//    会在 worker 正跑着的时候把别人的任务误判成「被重启打断」—— 那就是拿中断判定去碾活人。
const WORKER_MODE = String(process.env.WORKER_MODE || 'inline').trim().toLowerCase();
const IS_WORKER = String(process.env.__H2S_WORKER || '') === '1';
const RUNS_JOBS = WORKER_MODE !== 'external' || IS_WORKER;
/**
 * 本地内存里的任务是否权威：
 *   执行方（inline 单进程 / worker 进程）→ 内存这份就是最新的，直接读；
 *   纯 API 副本                        → 任务是别人推进的，本地那份停在「刚创建」的快照上，
 *     必须回落盘文件读，否则用户永远卡在生成中。
 */
const LOCAL_AUTHORITATIVE = RUNS_JOBS;

const PERSIST_ENABLED = String(process.env.JOB_PERSIST ?? '1') !== '0';
const restoreReport = { persisted: 0, corrupt: 0, resumed: 0, interrupted: 0, loaded: 0, skippedNotRunner: 0, expired: 0 };

/**
 * 恢复的时间闸门：**太老的落盘任务不再续跑**。
 *
 * 为什么必须有：代理商的音频链接只有 ~1 小时有效。一条三天前提交、现在才恢复的任务，
 * 就算上游真的出完了歌，拿到的也是一条已经失效的 URL —— 转存必定失败，用户白等一场。
 * 更糟的是没有这道闸门时，每次重启都会把历史上所有未终态任务挨个「复活」一遍，
 * 重启越频繁、积压越多，恢复本身就能把进程拖垮（实测：无闸门时一次启动复活 154 条）。
 *
 * 过期任务的处置与「被重启打断」一致：判失败 + 明确退还额度，让用户重新生成，
 * 而不是挂着一个永远推不动的「生成中」。
 */
const RESUME_MAX_AGE_MS = Math.max(
  60_000,
  Number(process.env.JOB_RESUME_MAX_AGE_MS || 6 * 60 * 60 * 1000), // 默认 6 小时
);

/**
 * 把落盘任务读回内存并做一致性处置。
 * 关键判断：**有没有 sunoTaskIds**。
 *   有 → 上游已经有一张单在跑，前端下次轮询照样能接着查（getJob 是客户端驱动的），不算丢单；
 *   无 → 上游查无此单，只能判中断，并明确告诉用户「不扣额度」，避免客服纠纷。
 */
async function restoreJobs() {
  const { jobs: persisted, corrupt } = await loadJobs();
  restoreReport.corrupt = corrupt;
  restoreReport.persisted = persisted.length;
  const now = Date.now();

  for (const job of persisted) {
    if (!job?.jobId) continue;
    // 时间闸门：只认「上次更新距今在窗口内」的任务。updatedAt 缺失就退回 createdAt / 0（=极老，判过期）。
    const touched = Number(job?.updatedAt || job?.createdAt || 0);
    const ageMs = now - touched;
    const tooOld = !(touched > 0) || ageMs > RESUME_MAX_AGE_MS;

    if (ACTIVE_STATUSES.includes(job.status) && tooOld) {
      job.status = 'failed';
      job.stage = 'expired';
      job.errorCode = 'RESUME_EXPIRED';
      job.error = '本次生成已超过可恢复时限（上游音频链接已失效），本次不消耗创作额度，请重新生成';
      job.progress = 100;
      job.updatedAt = now;
      restoreReport.expired++;
      // 与「被重启打断」同一条退款口径：提交时扣过，这里退回去（幂等）
      settleJobCredits(job);
      await saveJob(job).catch(() => {});
      jobs.set(job.jobId, job);
      restoreReport.loaded++;
      continue;
    }

    if (ACTIVE_STATUSES.includes(job.status)) {
      if (job.sunoTaskIds?.length) {
        job.restoredAt = Date.now();
        job.restoredFrom = 'disk';
        job.notes = [...(Array.isArray(job.notes) ? job.notes : []), '服务重启后已恢复，继续等待上游出歌'];
        restoreReport.resumed++;
        } else {
          job.status = 'failed';
          job.stage = 'interrupted';
          job.errorCode = 'SERVER_RESTARTED';
          job.error = '服务重启导致本次生成中断，本次不消耗创作额度，请重新生成';
          job.progress = 100;
          job.updatedAt = Date.now();
          restoreReport.interrupted++;
          // P0 · 重启打断的任务：额度在提交时已扣，此处退还（幂等，靠 job.creditSettled 防重复）
          settleJobCredits(job);
        }
      // 必须 await：恢复结论（续跑 / 中断）要在「服务可用」之前落到盘上，
      // 否则下次重启读到的还是旧状态，中断任务会被反复重判。
      await saveJob(job).catch(() => {});
    }
    jobs.set(job.jobId, job);
    restoreReport.loaded++;
  }

  // 还有作品引用的成功任务不能删；作品库读不出来时传 undefined → 成功任务一律保留
  let keepJobIds;
  try { keepJobIds = liveWorkJobIds(); } catch (e) { logWarn('[R2] 读取作品引用失败，本次不清理成功任务：', e?.message || e); }
  await pruneJobs(jobs, { keepJobIds }).catch(() => {});
  if (restoreReport.persisted) {
    console.log(
      `[R2] 已恢复落盘任务 ${restoreReport.persisted} 条` +
        `（续跑 ${restoreReport.resumed} / 中断 ${restoreReport.interrupted} / ` +
        `过期退还 ${restoreReport.expired} / 损坏跳过 ${restoreReport.corrupt}）`,
    );
  }
}

if (PERSIST_ENABLED && RUNS_JOBS) {
  await restoreJobs();
  attachPersistence(jobs);
} else if (!RUNS_JOBS) {
  // 非执行方：不做任何「改写任务状态」的启动动作，也不挂载自动落盘 —— 它手里没有权威状态。
  restoreReport.skippedNotRunner = 1;
}

/**
 * P0 · 额度终态结算（幂等）：success 确认消耗（额度已在提交时扣过），
 * failed / rejected 退还 1 次。挂在 persist 里 —— 所有终态最终都会落盘，这里就是唯一收口点。
 */
function settleJobCredits(job) {
  if (!job.deviceId || job.creditSettled) return;
  if (!['success', 'failed', 'rejected'].includes(job.status)) return;
  job.creditSettled = true;
  if (job.status !== 'success') {
    try {
      refundGeneration(job.deviceId, job.creditUsed);
    } catch (e) {
      logError('credit_refund_failed', { jobId: job.jobId, deviceId: job.deviceId, message: String(e?.message || e) });
    }
  }
}

/** 落盘一个任务（失败不影响主流程 —— 持久化是增强，不是关键路径） */
function persist(job) {
  settleJobCredits(job);
  if (!PERSIST_ENABLED) return;
  saveJob(job).catch(() => {});
}

// ---------------------------------------------------------------
// 时长策略（2026-09 调整，R9+R10 落地）
//
// 代理商**按次计费、与时长无关** —— 所以没有理由只生成一首短歌。
// 一次生成就出一首**完整长度**的歌（2:30–3:30），再本地按同步歌词/副歌边界裁一段高光分享版（通常 15–28s；完整性优先时可小幅延长）。
//
// 两个关键控制点：
//   R9  时长怎么控住  —— 歌词字数预算由 (BPM, 目标时长) 决定，见 utils/lengthModel.js
//   R10 短歌从哪起切  —— 花 ¥0.01 拿歌词时间戳，精确落在副歌起点，见 utils/sections.js
// ---------------------------------------------------------------

/**
 * 由完整歌时长推高光分享窗口（**不含副歌信息时的兜底**）。
 * 默认目标 15–28s（180s ≈ 23s），起点取 30% 处，且保证不越界。
 * 能拿到歌词时间戳时仍优先走副歌/高潮自然边界。
 */
export function pickShortWindow(fullSec) {
  const total = Number(fullSec) > 0 ? Number(fullSec) : FULL_SONG_DEFAULT_SEC;
  const durationSec = pickShortDuration(total);
  const startSec = Math.max(0, Math.min(Math.round(total * SHORT_START_RATIO), Math.round(total) - durationSec));
  return { startSec, durationSec };
}

/**
 * 已经拿到同步歌词副歌起止时，优先按“完整副歌”生成自然窗口。
 * 规则：
 *   - 默认仍追求 15–28s；
 *   - 副歌本身略长时，为避免硬切最后一句，允许自然延长到 32s；
 *   - 前带最多 1.5s，后留约 0.8s 呼吸；
 *   - 找不到能完整装下的副歌时返回 null，交回原 R10 起点算法。
 */
export function pickNaturalChorusWindow(fullSec, chorusSpans = [], chorusLineSpans = []) {
  const total = Number(fullSec) > 0 ? Number(fullSec) : FULL_SONG_DEFAULT_SEC;
  const spans = (Array.isArray(chorusSpans) ? chorusSpans : [])
    .map((sp, index) => ({
      index,
      sectionIndex: Number.isFinite(Number(sp?.sectionIndex)) ? Number(sp.sectionIndex) : index,
      start: Number(sp?.start),
      end: Number(sp?.end),
    }))
    .filter((sp) => Number.isFinite(sp.start) && Number.isFinite(sp.end) && sp.end > sp.start && sp.start >= 0 && sp.start < total);

  const normalizeWindow = ({ start, end, anchor, chorusIndex, lineRange = null }) => {
    const leadIn = Math.min(1.5, Math.max(0, start));
    const startSec = Math.max(0, start - leadIn);
    let endSec = Math.min(total, end + 0.8);
    let durationSec = Math.ceil(endSec - startSec);

    // 自然段本身不足 15s 时只向后补齐，不会截掉已经识别出的完整歌词。
    if (durationSec < SHORT_MIN_SEC) {
      endSec = Math.min(total, startSec + SHORT_MIN_SEC);
      durationSec = Math.ceil(endSec - startSec);
    }
    return {
      // 起点只向下取到 0.1s，避免“数学四舍五入”反而跨进第一个字。
      startSec: Math.floor(startSec * 10) / 10,
      durationSec,
      anchor,
      chorusIndex,
      lineRange,
    };
  };

  // 1) 最优：完整副歌本身就能落在目标范围；略长时可放宽到 32s。
  for (const sp of spans) {
    const w = normalizeWindow({
      start: sp.start,
      end: sp.end,
      anchor: 'chorus',
      chorusIndex: sp.index,
    });
    if (w.durationSec <= SHORT_NATURAL_MAX_SEC) {
      return {
        ...w,
        anchor: w.durationSec <= SHORT_MAX_SEC ? 'chorus' : 'chorus_complete',
      };
    }
  }

  // 2) 完整副歌太长：只在“完整歌词行”之间找 15–28s 的连续窗口。
  //    这一步就是为了避免为了卡 28s 把一句歌词从中间砍断。
  const lines = (Array.isArray(chorusLineSpans) ? chorusLineSpans : [])
    .map((line, index) => ({
      index,
      sectionIndex: Number(line?.sectionIndex),
      start: Number(line?.start),
      end: Number(line?.end),
    }))
    .filter((line) =>
      Number.isFinite(line.sectionIndex) &&
      Number.isFinite(line.start) &&
      Number.isFinite(line.end) &&
      line.end > line.start &&
      line.start >= 0 &&
      line.start < total
    );

  const candidates = [];
  const sectionIds = [...new Set(lines.map((line) => line.sectionIndex))];
  for (const sectionIndex of sectionIds) {
    const sectionLines = lines.filter((line) => line.sectionIndex === sectionIndex).sort((a, b) => a.start - b.start);
    for (let i = 0; i < sectionLines.length; i++) {
      for (let j = i; j < sectionLines.length; j++) {
        const raw = normalizeWindow({
          start: sectionLines[i].start,
          end: sectionLines[j].end,
          anchor: 'chorus_lines',
          chorusIndex: spans.findIndex((sp) => sp.sectionIndex === sectionIndex),
          lineRange: [i, j],
        });
        if (raw.durationSec >= SHORT_MIN_SEC && raw.durationSec <= SHORT_NATURAL_MAX_SEC) {
          candidates.push(raw);
        }
      }
    }
  }

  if (candidates.length) {
    // 优先严格落在 15–28s；同档里取最接近约 22s 的完整行组合。
    candidates.sort((a, b) => {
      const aPenalty = a.durationSec > SHORT_MAX_SEC ? 100 : 0;
      const bPenalty = b.durationSec > SHORT_MAX_SEC ? 100 : 0;
      return (aPenalty + Math.abs(a.durationSec - 22)) - (bPenalty + Math.abs(b.durationSec - 22));
    });
    return candidates[0];
  }

  return null;
}

/**
 * 从落盘的完整歌裁出短歌（在线播放用 m4a + 下载用 mp3）。
 *
 * 落点优先级（R10）：
 *   1. 歌词时间戳定位到的副歌起点（anchor='chorus'/'climax'）；
 *   2. 拿不到时间戳 → 比例启发式（anchor='ratio'）。
 * 起点有越界风险（上游时长字段可能与实际不符），越界则回退到从头裁。
 * 失败不影响主流程 —— 短歌拿不到时，前端仍可播完整版。
 *
 * @param {string} fullPublicPath 完整歌的公开路径
 * @param {number} fullSec 整曲时长
 * @param {{chorusStarts?:number[], chorusSpans?:Array, chorusLineSpans?:Array, claimed?:number}} [anchor] 副歌信息
 */
async function buildShortVariant(fullPublicPath, fullSec, anchor = {}) {
  const chorusStarts = Array.isArray(anchor.chorusStarts) ? anchor.chorusStarts : [];
  const chorusSpans = Array.isArray(anchor.chorusSpans) ? anchor.chorusSpans : [];
  const chorusLineSpans = Array.isArray(anchor.chorusLineSpans) ? anchor.chorusLineSpans : [];

  // R10 原理不变：有同步歌词就优先副歌；先尝试完整副歌，再按完整歌词行组合。
  // 只有完全拿不到自然边界时，才回退到定长窗口。
  const natural = pickNaturalChorusWindow(fullSec, chorusSpans, chorusLineSpans);
  const durationSec = natural?.durationSec ?? pickShortDuration(fullSec);
  const picked = natural ?? pickShortStart(fullSec, durationSec, chorusStarts);
  const startSec = picked ? picked.startSec : pickShortWindow(fullSec).startSec;
  const startAnchor = picked ? picked.anchor : 'ratio';

  // v2.1：只存 MP3 时源就是 MP3，裁出来的也直接用 MP3 —— 不再额外裁一份 m4a（省一半体积）。
  // 降级模式（ffmpeg 不可用，源是 m4a）才裁 m4a 用于播放、另转一份 MP3 用于下载。
  const srcIsMp3 = /\.mp3$/i.test(fullPublicPath);
  const playFmt = srcIsMp3 ? 'mp3' : 'm4a';

  let play = await ensureTrimmed(fullPublicPath, startSec, durationSec, playFmt);
  let usedStart = startSec;
  let usedAnchor = startAnchor;

  if (!play.ok && startSec > 0) {
    // 越界兜底：从头开始裁同样的时长
    const retry = await ensureTrimmed(fullPublicPath, 0, durationSec, playFmt);
    if (retry.ok) {
      play = retry;
      usedStart = 0;
      usedAnchor = 'head';
    }
  }
  if (!play.ok) {
    return { ok: false, error: play.error, startSec, durationSec, anchor: usedAnchor };
  }

  // 源已是 MP3 时，播放与下载共用同一份，不重复产出
  const mp3 = srcIsMp3 ? play : await ensureTrimmed(fullPublicPath, usedStart, durationSec, 'mp3');
  return {
    ok: true,
    startSec: usedStart,
    durationSec,
    /** 落点依据：chorus / chorus_complete / chorus_lines / climax / ratio / head —— 供前端展示与回归观测 */
    anchor: usedAnchor,
    anchorChorusIndex: picked?.chorusIndex ?? null,
    chorusStarts,
    chorusSpans: anchor.chorusSpans || [],
    chorusLineSpans: anchor.chorusLineSpans || [],
    audioUrl: play.publicPath,
    mp3Url: mp3.ok ? mp3.publicPath : '',
    mp3Error: mp3.ok ? undefined : mp3.error,
  };
}

/**
 * 花 ¥0.01 拿歌词时间戳，定位副歌起点（R10）。
 * **任何失败都只是回退到比例启发式**，绝不拖垮出歌主流程。
 * @returns {Promise<{chorusStarts:number[], chorusSpans:Array, chorusLineSpans:Array, ok:boolean, note:string}>}
 */
async function resolveChorusAnchor({ lyrics, customId, durationSec, provider, jobId, userId }) {
  if (String(process.env.SUNO_ALIGN_LYRICS || '1') === '0') {
    return { ok: false, chorusStarts: [], chorusSpans: [], chorusLineSpans: [], note: '已关闭（SUNO_ALIGN_LYRICS=0），走比例落点' };
  }
  if (!lyrics || !customId) {
    return { ok: false, chorusStarts: [], chorusSpans: [], chorusLineSpans: [], note: `缺少${!lyrics ? '歌词' : 'custom_id'}，走比例落点` };
  }

  // ⚠️ 发给代理商的必须是**去掉段落标签的纯歌词**：
  //    上游对齐的是「真正被唱出来的字」，把 [Verse]/[Chorus] 一起递上去会被当成要唱的文本。
  //    本地做结构定位时仍然用带标签的完整歌词（locateChorus 内部会剥标签后再对齐）。
  //    Mureka 无此能力，会返回 ok:false，这里自然回退到比例落点。
  const al = await fetchAlignedLyrics({ lyrics: stripSectionTags(lyrics), sunoId: customId }, provider);
  if (!al.ok) {
    return { ok: false, chorusStarts: [], chorusSpans: [], chorusLineSpans: [], note: `时间戳获取失败（${al.error}），走比例落点` };
  }

  // 埋点：歌词时间戳（仅 SUNO 支持）每次成功对齐记一笔 ¥0.01
  recordCost({ provider: 'suno', action: 'align', amountFen: ALIGN_COST_FEN, jobId: jobId || null, userId: userId || null, ok: true });

  const located = locateChorus(lyrics, al.alignment);
  if (!located.ok) {
    return { ok: false, chorusStarts: [], chorusSpans: [], chorusLineSpans: [], note: `副歌定位失败（${located.error}），走比例落点` };
  }

  return {
    ok: true,
    chorusStarts: located.chorusStarts,
    chorusSpans: located.chorusSpans,
    chorusLineSpans: located.chorusLineSpans,
    lyricLineSpans: located.lyricLineSpans,
    note: `副歌 ${located.chorusStarts.length} 处（${located.matched ? '精确' : '比例'}对齐，${located.alignedChars}/${located.chars} 字）`,
  };
}

// 面板旋钮可选的"随机空间"：用户没给旋钮值时从这些池里随机
export const POOLS = {
  style: ['jazz', 'pop', 'rock', 'R&B', 'folk', 'ballad', 'city pop', 'electronic'],
  rhythm: ['slow ballad 60 BPM', 'mid-tempo 90 BPM', 'upbeat 120 BPM', 'fast 140 BPM'],
  vocal: ['male bright voice', 'female smooth voice', 'husky smoky voice', 'airy falsetto'],
  instruments: ['acoustic guitar', 'piano', 'harmonica', 'strings', 'synth pads', 'ukulele'],
  structureMood: [
    'calm verse building to a soaring chorus',
    'verse / chorus / bridge / outro',
    'slow build-up into an intense climax',
    'steady and intense throughout',
  ],
};

function pick(pool, value) {
  if (Array.isArray(value)) return value.length ? value.map((v) => pick(pool, v)) : [randomOf(pool)];
  if (value && String(value).trim()) return value;
  return randomOf(pool);
}
function randomOf(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * 解析「节奏」旋钮 → 一个确定的节奏描述（如 'upbeat 120 BPM'）。
 *
 * 为什么要在**跑歌词之前**就定下来：歌词字数预算由 BPM 决定（R9），
 * 所以节奏必须先于歌词确定，并且后面组装风格提示词要复用同一个值，
 * 否则会出现「按 60 BPM 的预算写词、却用 140 BPM 出歌」的错配。
 */
export function resolveRhythm(value) {
  if (Array.isArray(value)) return value.length ? String(value[0]) : randomOf(POOLS.rhythm);
  if (value && String(value).trim()) return String(value).trim();
  return randomOf(POOLS.rhythm);
}

/**
 * 组装 SUNO 风格提示词。
 * 返回 text（给人看的五维描述）和 tags（给 SUNO 的紧凑标签串）。
 * knobs 来自前端面板；缺省项随机（首次生成的"随机模式"）。
 */
export function buildStylePrompt(analysis, knobs = {}) {
  const dims = {
    // 1 风格
    style: pick(POOLS.style, knobs.style),
    // 2 节奏 + 时长（完整歌，2:30–3:30）
    rhythm: pick(POOLS.rhythm, knobs.rhythm),
    durationSec: clampFullDuration(knobs.durationSec),
    // 3 嗓音（沿用阶段2的嗓音特征，闭环）
    vocal: knobs.vocal || analysis?.voiceDesc || randomOf(POOLS.vocal),
    // 4 配器
    instruments: pick(POOLS.instruments, knobs.instruments ?? (knobs.instrument ? [knobs.instrument] : null)),
    // 5 结构 + 情绪
    structureMood: pick(POOLS.structureMood, knobs.structureMood),
  };
  const text = [
    `${dims.style}`,
    `${dims.rhythm}`,
    'full-length complete song',
    `about ${dims.durationSec}s`,
    `vocals: ${dims.vocal}`,
    `instruments: ${[].concat(dims.instruments).join(', ')}`,
    `${dims.structureMood}`,
  ].join(', ');

  // SUNO tags 用短标签更稳（长句子会稀释风格权重）。
  // ⚠️ 但标签给得越"全"，同一次提交出的两首歌就越像 —— 模型被约束得太死、只剩细微差别。
  //    默认走「精简标签」：只留核心曲风 + 中文，把配器/节奏交回模型自由发挥 → 两条 take 差异更大。
  //    想回到旧行为（全标签）：设 SUNO_TAGS_MINIMAL=0。
  const minimalTags = String(process.env.SUNO_TAGS_MINIMAL ?? '1') !== '0';
  //    精简模式下仍要带上：用户亲手拧过的情绪/配器、网页端明确选的节奏/嗓音、录音里提炼的嗓音标签（让人声像你）。
  const tags = minimalTags
    ? composeMinimalTags({
        dims,
        knobs,
        vocalTag: vocalTagFromAnalysis(analysis, knobs.vocalGender || guessGender(analysis)),
        instrumental: Boolean(knobs.makeInstrumental),
      })
    : [
        dims.style,
        String(dims.rhythm).replace(/\s*BPM\s*/i, ' ').trim(),
        'chinese',
        [].concat(dims.instruments).slice(0, 2).join(' '),
      ]
        .filter(Boolean)
        .join(', ');

  return { dims, text, tags };
}

/**
 * 兜底歌名：模型没按 `TITLE:` 格式输出时，从歌词首句抠一个短名（去段落标签与标点）。
 * 保证**永远不把产品名当歌名**。
 */
function deriveTitleFromLyrics(lyrics) {
  const lines = String(lyrics || '').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw
      .replace(/\[[^\]]*\]/g, '')
      .replace(/[，,。.!！?？、;；:：""''《》【】\s]/g, '')
      .trim();
    if (line.length >= 2) return line.slice(0, 10);
  }
  return '未命名旋律';
}

/** 建任务（同步）+ 后台执行 */
/**
 * 提交一次生成。**立即返回 job**，流水线由 worker 推进（前端配 GET /api/task/:id 轮询）。
 *
 * 这里只做三件事：建单 → 存执行入参 → 入队。真正的执行在 [server/worker.js] 里：
 *   - 同一进程内起 worker（WORKER_MODE=inline，默认）→ 与历史体验一致；
 *   - 独立 worker 进程（WORKER_MODE=external）→ API 重启/扩副本都不打断正在生成的歌。
 *
 * ⚠️ 额度扣减在调用方（server.js）**入队之前**完成：队列是异步的，
 *    一旦入队成功，这次生成就"已经承诺"给用户了。
 */
export function startPipeline(params) {
  const job = createJob(params?.jobId);
  // P0 · 服务端额度账本：记录扣减主体与「用了试用还是付费」，供终态精确退款。
  job.deviceId = params?.deviceId || null;
  job.userId = params?.userId || null;
  job.creditUsed = params?.creditUsed || null;

  // S3 · 把可能几 MB 的音频入参**同步**落盘 —— worker 可能不在这个进程里。
  //     ⚠️ 必须先写完再入队：异步写会让极快的手 worker 抢在写完成前领到任务，
  //     那时它会判定「缺料」并把任务判失败（退款）—— 用户明明刚录的音。
  persist(job);
  if (!saveJobPayloadSync(job.jobId, buildPayload(params)).ok) {
    logWarn('job_payload_save_failed', { jobId: job.jobId, note: 'worker 将按缺料处理并退款' });
  }
  queue.enqueueExecute(job.jobId);
  return job;
}

function buildPayload(params) {
  return {
    audioBase64: params?.audioBase64 || '',
    mimeType: params?.mimeType || '',
    knobs: params?.knobs || {},
    preAnalysis: params?.preAnalysis || null,
    userId: params?.userId || null,
    deviceId: params?.deviceId || null,
    creditUsed: params?.creditUsed || null,
  };
}

/** 同步跑完（测试 / 一次性脚本用，不走队列） */
export async function runPipeline(params) {
  const job = createJob();
  await executePipeline(job, params);
  return job;
}

/**
 * worker 侧执行入口：按 jobId 取回任务 + 入参，跑完把状态写回。
 *
 * **恢复策略**（worker 重启 / 租约易主后再次领到同一任务时用）：
 *   - 已有 sunoTaskIds → 上游那笔钱已经花了，**绝不重跑**（重跑等于再买一次）；
 *     直接结束执行阶段，改由轮询把它推完；
 *   - 还没提交上游 → 可以重跑，但有次数上限（只损失一点文本模型费用）。
 *
 * @returns {Promise<{ok:boolean, skipped?:string, reason?:string, job?:object}>}
 */
export async function executeJobById(jobId) {
  const job = jobs.get(jobId) || (await loadJobFromDisk(jobId));
  if (!job) return { ok: false, reason: 'JOB_NOT_FOUND' };
  jobs.set(jobId, job); // 本进程接手：内存里放一份，后续读改写都在这份上

  if (job.sunoTaskIds?.length) {
    // 已经提交过上游 —— 再跑一次就是重复付费
    return { ok: true, skipped: 'ALREADY_SUBMITTED', job };
  }
  if (['success', 'failed', 'rejected'].includes(job.status)) {
    return { ok: true, skipped: 'ALREADY_TERMINAL', job };
  }

  const { payload } = await loadJobPayload(jobId);
  if (!payload?.audioBase64) {
    // 缺料（清理过 / 落盘失败）—— 判失败并退款，别让用户一直等
    job.status = 'failed';
    job.stage = 'failed';
    job.errorCode = 'JOB_PAYLOAD_LOST';
    job.error = '本次生成的原始音频已失效（无法重试），本次不消耗创作额度，请重新录制';
    job.progress = 100;
    job.updatedAt = Date.now();
    persist(job);
    return { ok: false, reason: 'PAYLOAD_MISSING', job };
  }

  await executePipeline(job, payload);
  return { ok: true, job };
}

/** 从落盘文件读回任务的异步版（jobStore 是跨进程的唯一真相来源） */
export async function loadJobFromDisk(jobId) {
  const { loadJob } = await import('./store/jobStore.js');
  return loadJob(jobId);
}

/**
 * @param {string} [presetId] 预设 jobId。
 *   为什么需要它：额度扣减发生在 startPipeline **之前**（必须先扣再花钱），
 *   而流水要带上 jobId 才能和作品对上。所以由调用方先生成 jobId，再传进来，
 *   这样「流水 → jobId → 作品」整条链路可追溯。
 */
function createJob(presetId) {
  const jobId = presetId || `job_${randomUUID().replace(/-/g, '')}`;
  const job = {
    jobId,
    status: 'processing',
    stage: 'analyze',
    progress: 10,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    /**
     * 内容安全结论（前端读 moderationStatus；审计明细见 job.safety）。
     * pending  = 有检查项返回 review（放行但待复核）
     * approved = 双向检查全部通过
     * rejected = 命中 block，已中断并返还额度
     */
    moderation: { status: 'approved', checks: [] },
  };
  jobs.set(jobId, job);
  // ⚠️ 必须**同步**落盘：S3 之后 worker 可能立刻就来领这条任务，异步写的窗口期
  //    会让它读不到任务、也只能按「缺料」处理 —— 用户刚录的音就白等了。
  if (PERSIST_ENABLED) saveJobSync(job);
  return job;
}

/**
 * 内容安全拦截：中断流水线（不再调用任何模型 / 代理商）。
 * **拦截发生在写词之前时，代理商那次出歌成本一分钱都没花** —— 这既合规也省钱。
 */
function rejectJob(job, { code, message, check }) {
  job.status = 'rejected';
  job.stage = 'rejected';
  job.errorCode = code;
  job.error = message;
  job.progress = 100;
  // 合并而非覆盖：保留重试路径写下的 retried / retryPassed 等信息，便于复盘
  job.safety = {
    ...(job.safety || {}),
    scene: check?.scene || '',
    action: check?.action || 'block',
    categories: check?.categories || [],
    hits: check?.hits || [],
    provider: check?.provider || '',
    traceId: check?.traceId || '',
    notes: check?.notes || [],
  };
  job.moderation = { ...(job.moderation || {}), status: 'rejected', reason: message };
  job.moderationStatus = 'rejected';
  job.updatedAt = Date.now();
  persist(job); // R2：拦截是终态，立即落盘（这条记录要能事后备查）
}

/** 记录一次检查结论，并汇总 job.moderation.status */
function recordCheck(job, check) {
  if (!job.moderation) job.moderation = { status: 'pending', checks: [] };
  job.moderation.checks.push({
    scene: check.scene,
    action: check.action,
    provider: check.provider,
    categories: check.categories,
    hits: check.hits,
    traceId: check.traceId,
    latencyMs: check.latencyMs,
  });
  // review 是「粘性」的：只要有一项待复核，整体就停在 pending，后续 pass 不会把它抹回 approved
  if (check.action === 'review') job.moderation.status = 'pending';
}

async function executePipeline(job, { audioBase64, mimeType, knobs = {}, preAnalysis = null }) {
  try {
    // S1 · 日成本熔断（在「花钱」之前）：上游只重试查询、绝不重试提交，
    //    这里把"今日已花的上游钱"先盘一遍 —— 达上限就拒生成。
    //    只挡花钱动作（声音理解/写词/出歌/时间戳），不影响查询/退款/下载。
    if (isOverDailyLimit()) {
      job.status = 'failed';
      job.stage = 'cost_limited';
      job.errorCode = 'DAILY_COST_LIMIT_EXCEEDED';
      job.error = `今日上游成本已达上限（¥${(getDailyLimitFen() / 100).toFixed(2)}），暂停生成，明日 0 点后自动恢复`;
      job.progress = 100;
      job.updatedAt = Date.now();
      persist(job);
      return;
    }

    // 0) 统一转码（webm/opus → 16k 单声道 wav）
    const buffer = Buffer.from(audioBase64, 'base64');

    // 0.5) 输入侧 · 媒体检测
    //     对**用户原始上传**做（不是转码后的 wav）：明显非法（空文件 / 体积异常）直接拦掉。
    const inputMedia = await checkMedia({ buffer, mimeType, kind: 'audio', scene: 'input:audio' });
    recordCheck(job, inputMedia);
    if (inputMedia.action === 'block') {
      rejectJob(job, {
        code: 'INPUT_AUDIO_BLOCKED',
        message: '上传的音频未通过内容安全检测，请更换素材后重试',
        check: inputMedia,
      });
      return;
    }

    const { buffer: wav, mimeType: wavMime, format, transcoded } = await toWav16k(buffer, mimeType);
    job.transcoded = transcoded;
    job.stage = 'analyze';
    job.progress = 20;
    job.updatedAt = Date.now();

    // 1) 声音理解（Qwen-Omni）。
    //    录音结束后如果前端已经拿到“服务端签名的预分析票据”，generate 接口会校验音频哈希后
    //    把可信 preAnalysis 传进来，这里直接复用，避免同一段声音再花一次 Qwen 调用。
    let analysis = preAnalysis && typeof preAnalysis === 'object' ? preAnalysis : null;
    if (analysis) {
      job.analysisReused = true;
      job.analysisSource = 'preflight';
    } else {
      const tAnalyze = Date.now();
      analysis = await analyzeAudio({ base64: wav.toString('base64'), format });
      recordCost({
        provider: 'qwen-omni',
        action: 'audio_understand',
        amountFen: TEXT_MODEL_COST_FEN,
        jobId: job.jobId,
        userId: job.userId,
        latencyMs: Date.now() - tAnalyze,
        ok: true,
      });
      job.analysisSource = 'pipeline';
      job.timings = { ...(job.timings || {}), analyzeMs: Date.now() - tAnalyze };
    }
    job.analysis = analysis;

    // 1.5) 输入侧 · 文本检测
    //      「用户输入」在这条链路里有两种形态：哼唱音频本身，以及**从音频识别出的词句**（ASR）。
    //      ASR 文本会被当成种子喂给写词模型 → 属于必须检测的输入内容；用户标题（knobs.title）同理。
    //      任一命中 block 就地中断 —— **一次代理商调用都不会发生**（既合规也省钱）。
    const inputText = [knobs.title, analysis?.asrText].filter((s) => s && String(s).trim()).join('\n');
    if (inputText) {
      const inputTextCheck = await checkText(inputText, { scene: 'input:text' });
      recordCheck(job, inputTextCheck);
      if (inputTextCheck.action === 'block') {
        rejectJob(job, {
          code: 'INPUT_TEXT_BLOCKED',
          message: `输入内容未通过安全检测（${inputTextCheck.categories.join('、') || '违规内容'}），请修改后重试`,
          check: inputTextCheck,
        });
        return;
      }
    }

    // 2) 先定节奏（BPM），再由 BPM 推词数预算，最后才写歌词（R9）
    //    顺序不能反：歌词篇幅取决于语速，而语速取决于 BPM。
    //    先补旋钮（小程序录完立刻生成时由这次分析补齐），再在同一大类里换个具体子风格（10 首别一个味道），
    //    子风格自带相配的速度；用户亲手选的风格 / 网页端选的节奏一律尊重。
    knobs = applyAnalysisDefaults(knobs, analysis);
    // 风格配方（2026-12-29）：按「听到了什么 + 旋钮方向」挑一套具体做法（曲风 + 节奏组 + 主奏 + 唱法 + 速度 + 词形），
    // 相关性优先、变化其次；避开这位用户最近用过的配方。网页端高级选项 / 自定义标签仍走原来的路径。
    const recent = recentLooksFor(job.userId || job.deviceId, job.jobId);
    const recipe = !knobs.pro && !knobs.tags ? pickRecipe({ analysis, knobs, recent }) : null;
    let recipeTags = null;
    const look = recipe ? null : chooseLook({ analysis, knobs, recent });
    let variety;
    if (recipe) {
      const humanVoice = analysis?.audioType === 'human_voice';
      const texture = vocalTagFromAnalysis(analysis, '').replace(/\s*vocal$/, '');
      recipeTags = composeRecipeTags(recipe, {
        vocalGender: humanVoice ? knobs.vocalGender || guessGender(analysis) : knobs.vocalGender || '',
        vocalTexture: humanVoice ? texture : '',
      });
      knobs = {
        ...knobs,
        style: recipe.genre,
        rhythm: `${recipe.bpmValue} BPM`,
        // 只有亲手拧到「纯伴奏」才出纯伴奏；没拧过一律唱出来
        makeInstrumental: recipeTags.instrumental,
      };
      variety = {
        style: recipe.genre, rhythm: knobs.rhythm, varied: true, family: recipe.family, look: recipe.id, label: recipe.label,
        energy: recipe.band, form: recipe.form, score: recipe.score, bpmFromRecording: recipe.bpmFromRecording,
        moodId: recipe.moodId, trackId: recipe.trackId, moodChosen: recipe.moodChosen, trackChosen: recipe.trackChosen,
        delivery: analysis?.delivery || '', groove: analysis?.groove || '',
      };
      job.styleName = recipe.label;
    } else if (look) {
      knobs = applyLook(knobs, look);
      if (look.vocal && !String(look.vocal).match(/kids|choir|group/)) {
        const g = { m: 'male', f: 'female' }[knobs.vocalGender || guessGender(analysis)];
        if (g && knobs.vocal === look.vocal && !/male|female/.test(look.vocal)) knobs.vocal = look.vocal.replace(/ vocal$/, ` ${g} vocal`);
      }
      variety = { style: look.tag, rhythm: knobs.rhythm, varied: true, family: look.scene, look: look.id, label: look.label, energy: look.band };
      job.styleName = look.label;
    } else {
      variety = varyStyle({ style: knobs.style, chosen: knobs.chosen, rhythm: knobs.rhythm });
      if (variety.style) knobs = { ...knobs, style: variety.style };
    }
    job.styleVariety = variety;
    const rhythm = variety.rhythm || resolveRhythm(knobs.rhythm);
    const tempo = resolveTempo({ bpm: parseBpm(rhythm), style: knobs.style, trust: Boolean(recipe) });
    const targetSec = clampFullDuration(knobs.durationSec);
    job.targetDurationSec = targetSec;
    job.tempo = { bpm: tempo.bpm, tier: tempo.tier.id, tierLabel: tempo.tier.label, source: tempo.source, rhythm };

    const lyricForm = recipe?.form || '';
    const brief = buildLyricBrief({ bpm: tempo.bpm, style: knobs.style, durationSec: targetSec, form: lyricForm, trustBpm: Boolean(recipe) });
    // 写词用的风格 / 情绪说明：配方给人能看懂的名字（如「燃爆迪斯科（nu-disco）」），情绪取旋钮（拧过的或 AI 推荐的）
    const lyricStyle = recipe ? `${recipe.label}（${recipe.genre}）` : knobs.style || '';
    const lyricMood = recipe ? MOODS[recipe.moodId]?.label || '' : knobs.structureMood || '';
    job.lyricBrief = { min: brief.min, max: brief.max, target: brief.target, structure: brief.structure, bpm: brief.bpm, tier: brief.tier.id };

    job.stage = 'lyrics';
    job.progress = 45;
    job.updatedAt = Date.now();
    // 歌词篇幅必须跟着目标时长走：想要 3 分钟的歌，就得给够段落（多段主歌/副歌）
    const tLyrics = Date.now();
    let lyrics = await expandLyrics({
      analysis,
      style: lyricStyle,
      mood: lyricMood,
      direction: knobs.lyricDirection || '',
      durationSec: targetSec,
      bpm: tempo.bpm,
      form: lyricForm,
      trustBpm: Boolean(recipe),
    });
    job.timings = { ...(job.timings || {}), lyricsMs: Date.now() - tLyrics };
    // 埋点：写词模型（DeepSeek）每次真实调用记一笔
    recordCost({
      provider: 'deepseek',
      action: 'lyrics',
      amountFen: TEXT_MODEL_COST_FEN,
      jobId: job.jobId,
      userId: job.userId,
      latencyMs: Date.now() - tLyrics,
      ok: true,
    });

    // 2.5) 输出侧 · 歌词检测
    //    命中 block 时不立刻判死：先让写词模型**避开命中表述重写一次**（代价仅一次文本调用），
    //    仍不合格才中断并返还额度 —— 避免因个别用词把用户已付费的一次生成直接作废。
    //    action=review（如自伤自残、辱骂类）一律放行，只标记待复核。
    let lyricsCheck = await checkText(lyrics, { scene: 'output:lyrics' });
    if (lyricsCheck.action === 'block') {
      const avoidTerms = lyricsCheck.hits || [];
      job.safety = { ...(job.safety || {}), retried: true, firstHits: avoidTerms, firstTraceId: lyricsCheck.traceId };
      try {
        const retryLyrics = await expandLyrics({
          analysis,
          style: lyricStyle,
          mood: lyricMood,
          direction: knobs.lyricDirection || '',
          durationSec: targetSec,
          bpm: tempo.bpm,
          form: lyricForm,
          trustBpm: Boolean(recipe),
          avoidTerms,
        });
        const retryCheck = await checkText(retryLyrics, { scene: 'output:lyrics:retry' });
        if (retryCheck.action !== 'block') {
          lyrics = retryLyrics;
          lyricsCheck = retryCheck;
          job.safety.retryPassed = true;
          // 埋点：安全重写是一次额外的真实 LLM 调用，单独记一笔
          recordCost({
            provider: 'deepseek',
            action: 'lyrics_retry',
            amountFen: TEXT_MODEL_COST_FEN,
            jobId: job.jobId,
            userId: job.userId,
            ok: true,
          });
        } else {
          lyricsCheck = retryCheck;
          job.safety.retryPassed = false;
        }
      } catch (e) {
        job.safety.retryError = String(e?.message || e);
      }
    }
    recordCheck(job, lyricsCheck);
    if (lyricsCheck.action === 'block') {
      rejectJob(job, {
        code: 'OUTPUT_LYRICS_BLOCKED',
        message: '生成的歌词未通过内容安全检测（已自动重写一次仍不合格），本次不消耗额度',
        check: lyricsCheck,
      });
      return;
    }

    // 2.6) 拆出「AI 歌名」与歌词正文。
    //   ⚠️ 上面的内容安全检测是对**整段（含首行歌名）**做的，合规强度不变；这里只做拆分。
    //   歌名优先用模型给的；没有则从首句兜底；再没有才用中性名 —— **绝不用产品名当歌名**。
    const { title: aiTitle, lyrics: lyricBody } = splitLyricsTitle(lyrics);
    job.aiTitle = aiTitle || deriveTitleFromLyrics(lyricBody);
    job.lyrics = lyricBody;
    // 实测字数是否落在预算区间 —— R9 的回归观测项
    job.lyricsStats = measureLyrics(lyricBody, brief);

    // 3) 组装 SUNO 提示词（复用上面已定的节奏，保证词曲同速）
    //    ⚠️ 给上游的是**钳制后**的速度（与写词预算同一个 BPM）：以前把原始抽到的 'fast 140 BPM' 发出去，
    //    歌词却按 88 BPM 慢歌的字数写，词曲错配 → 歌短、节奏怪。
    const stylePrompt = buildStylePrompt(analysis, { ...knobs, rhythm: tempoTag(tempo.bpm, tempo.tier.id) });
    if (recipeTags) stylePrompt.tags = recipeTags.tags;
    job.stylePrompt = stylePrompt;
    // 不要的元素：网页端用户填的 + 配方 / 情绪自带的 + 服务器默认（SUNO_NEGATIVE_TAGS），合并去重
    const negativeTags = recipeTags
      ? mergeTagLists(knobs.negativeTags, recipeTags.negativeTags, process.env.SUNO_NEGATIVE_TAGS)
      : knobs.negativeTags;
    if (negativeTags) job.negativeTags = negativeTags;

    // 4) 提交出歌（代理商返回 2 个任务 / 2 首歌）
    job.stage = 'submit';
    job.progress = 60;
    job.updatedAt = Date.now();
    const tSubmit = Date.now();
    const { taskIds, provider: songProvider, usedFallback, costFen } = await submitSong({
      lyrics: job.lyrics,
      styleTags: knobs.tags || stylePrompt.tags,
      stylePrompt: stylePrompt.text,
      title: knobs.title || job.aiTitle,
      negativeTags,
      vocalGender: knobs.vocalGender || guessGender(analysis),
      sliders: knobs.sliders,
      makeInstrumental: Boolean(knobs.makeInstrumental),
      // 期望时长：不传时上游常只给 1–2 分钟（2026-12 实测 65–119 秒）
      durationSec: targetSec,
    });
    // 埋点：出歌是单次创作里最大的一笔上游开销（SUNO 当前按约 ¥0.40/请求（2首）、Mureka 按配置的单首价×N），
    //    用厂商返回的 costFen（实际花费分），按 job 归集，是算真实毛利的主依据。
    recordCost({
      provider: songProvider,
      action: 'song_submit',
      amountFen: typeof costFen === 'number' ? costFen : 0,
      jobId: job.jobId,
      userId: job.userId,
      latencyMs: Date.now() - tSubmit,
      ok: true,
    });

    job.status = 'pending';
    job.stage = 'generating';
    job.progress = 72;
    job.mimeType = wavMime;
    // ⚠️ 必须记下**实际出歌的厂商**：轮询要用同一个厂商，否则拿 A 的 taskId 问 B 必然查不到
    job.songProvider = songProvider;
    job.songProviderFallback = Boolean(usedFallback);
    job.sunoTaskIds = taskIds;
    job.timings = { ...(job.timings || {}), submittedAt: Date.now() };
    // 每首歌带上下发给 SUNO 的同一个 AI 歌名（用户可分享时再改）；SUNO 若回传自命名则以其为准
    job.songs = taskIds.map((id, i) => ({ index: i, taskId: id, status: 'pending', title: job.aiTitle || '' }));
    job.updatedAt = Date.now();
    // R2：这是**最关键的落盘点** —— 上游已经有单在跑（钱已经花了）。
    // 这条记录必须立刻落盘，否则重启后无法凭 taskId 接着查，等于白花一次调用。
    persist(job);
    // S3：上游已经接单，原始音频入参再也不会用到 —— 几 MB 的 base64 立刻删掉。
    void removeJobPayload(job.jobId).catch(() => {});
  } catch (e) {
    // 原文（可能含中转站地址和上游返回）只进日志；用户看到的是一句能看懂的话
    logError('pipeline_failed', { jobId: job.jobId, message: String(e?.message || e) });
    job.status = 'failed';
    job.error = publicJobError(e);
    job.stage = 'failed';
    job.updatedAt = Date.now();
    persist(job);
    // 走到这里说明「一次都没提交成功」，入参已无用留
    void removeJobPayload(job.jobId).catch(() => {});
  }
}

/** 当前 ffmpeg 能力（给 /api/health 用） */
export function getTranscodeInfo() {
  return getFfmpegInfo();
}

/** 当前出歌模型路由与各厂商能力（给 /api/health 用） */
export function getProviderInfo() {
  return describeProviders();
}

/** R2：任务持久化层状态（给 /api/health 用） */
export function getPersistenceInfo() {
  return {
    enabled: PERSIST_ENABLED,
    ...getStoreInfo(jobs),
    restore: { ...restoreReport },
    // S3：任务执行者的部署形态 —— API 与 worker 是否同进程
    worker: {
      mode: WORKER_MODE,
      runsJobs: RUNS_JOBS,
      queue: queue.stats(),
    },
    resumeOnRestart: '已提交上游的任务重启后可凭 taskId 继续查询；未提交的判中断并声明不扣额度',
  };
}

/**
 * 只读快照 —— **不发任何上游请求**（下载等纯读取场景用，避免副作用）。
 *
 * S3：多进程形态下要看执行方是谁 ——
 *   本机就是执行方（inline / worker 进程）→ 内存里那份是最新；
 *   本机只是 API 副本 → 任务是**别的进程**推进的，必须回落盘文件读，
 *     否则本地那份永远停在「刚创建」的快照上，用户会一直卡在生成中。
 */
export function peekJob(jobId) {
  const local = jobs.get(jobId);
  if (local && LOCAL_AUTHORITATIVE) return local;
  const disk = loadJobSync(jobId);
  return disk || local || null;
}

/**
 * 作者做好分享短视频后记到这首歌上：朋友打开分享页时直接看竖版视频，
 * 「听整首歌」时轮播作者的照片。只保留最新一次（作者重做会覆盖）。
 */
export function recordSongMv(jobId, index, mv) {
  const job = jobs.get(jobId) || loadJobSync(jobId);
  const song = job?.songs?.[index];
  if (!song || !mv?.videoUrl) return false;
  song.mv = {
    videoUrl: String(mv.videoUrl),
    variant: mv.variant === 'full' ? 'full' : 'short',
    durationSec: Number(mv.durationSec) || 0,
    slides: Array.isArray(mv.slides) ? mv.slides.slice(0, 9).map(String) : [],
    updatedAt: Date.now(),
  };
  jobs.set(jobId, job);
  persist(job);
  return true;
}

/**
 * 前端轮询：只返回当前状态。
 *
 * ⚠️ S3 起**不再在请求里顺手查上游** —— 上游推进统一由 worker 承担：
 *   ① 用户关掉页面 / 断网，歌照样会被转存好（原先他再回来可能只剩一条过期链接）；
 *   ② API 副本可以随意扩缩，不会因为"谁被轮询到谁就得干活"而出现重复转存。
 */
export async function getJob(jobId) {
  const job = peekJob(jobId);
  if (!job) return null;
  // 幂等轻量 updatedAt 由 worker 负责；这里只保证前端拿到的是结构化好的状态
  job.moderationStatus = job.moderation?.status || 'approved';
  // 超过补拉时限（72 小时，上游链接早已失效）还没补齐的那一面：明确判失败，前端不再显示「还在制作」
  if (job.status === 'success' && hasPendingSongs(job) && Date.now() - Number(job.createdAt || 0) > 72 * 3600_000) {
    for (const s of job.songs || []) {
      if (s.status !== 'success' && s.status !== 'failed') {
        s.status = 'failed';
        s.error = s.error || '超过补拉时限';
      }
    }
    persist(job);
  }
  // 已成功但还有一面没补齐的，照样催一下 worker（B 面后到时用户刷新就能看到）
  if (isJobSettled(job) || !job.sunoTaskIds?.length) {
    return job;
  }
  // 「有人在等」是最高优先级的信号：催 worker 立刻去问一次上游。
  // **不在这里自己查** —— 查询次数由 claimPoll 保证全局只有一个人做（详情见 worker 轮询注释）。
  try {
    queue.schedulePoll(jobId, { delayMs: 0, force: true });
  } catch { /* 催一下失败无所谓，worker 的定时轮询仍在推进 */ }
  // TEMP DEBUG —— 定位 e2e 偶发 "status=success 但没有短歌"
  if (job.status === 'success') {
    const withShort = (job.songs || []).filter((s) => s.short?.audioUrl).length;
    if (withShort === 0) {
      logWarn('debug_success_without_short', {
        jobId,
        inMap: jobs.has(jobId),
        authoritative: LOCAL_AUTHORITATIVE,
        inMemory: (job.songs || []).map((s) => ({ t: s.taskId, st: s.status, short: Boolean(s.short?.audioUrl) })),
        onDisk: (loadJobSync(jobId)?.songs || []).map((s) => ({ t: s.taskId, st: s.status, short: Boolean(s.short?.audioUrl) })),
      });
    }
  }
  return job;
}

/**
 * 推进一次上游：**查询任务 → 成功就转存落盘 → 裁高光分享版 → 输出侧安全检测**。
 *
 * 这是 worker 轮询循环的主体，用 jobId 调用即可 —— 任务状态从权威来源读回，
 * 改完立即落盘，别的进程下一次读就能看到最新进展。
 *
 * @returns {Promise<{job: object|null, advanced: boolean, terminal: boolean}>}
 */
/**
 * 这首歌的「本地产物」齐了吗？（转存 + 短歌 + 输出侧检测）
 *
 * ⚠️ 这是 S3 之后才暴露出来的一个真实竞态的收口点：
 *    上游说"做好了"≠ 我们已经把它变成用户能用的东西。从前轮询串在单次请求里，
 *    没人会在「MP3 还在下载、短歌还在裁剪」的中途来读状态；拆出 worker 之后，
 *    第二次轮询会跳过这些已 success 的歌，**径直宣布任务成功** ——
 *    用户看到的就是一首「成功但没有短歌、还没有稳定音频地址」的歌。
 *    现在：只要本地产物没齐，就不许宣成功；而且下一次轮询会补做（自愈）。
 */
function isLocallyDone(s) {
  // ⚠️ 这里绝不能把 `s.stored` 算进来：stored 只代表「完整版已落盘」，
  //    短歌裁剪还在后面 —— 拿它当完成标记，会让第一批歌一转存完就被宣布成功。
  if (s?.localDone) return true;
  // 兼容旧任务（还没有 localDone 标记的）：用既有产物推断
  return Boolean(s?.short?.ok || s?.short?.audioUrl || s?.storeError);
}

/**
 * 两面出歌后的收尾判定（纯逻辑、无网络，单测直接调）：超时判失败 / 两面齐了宣布成功 / B 晚太久先放 A / 全失败。
 * @returns {string} 判定前的 job.status（调用方据此决定要不要记 generate_success 事件）
 */
export function applySideOutcome(job, now = Date.now()) {
  const songs = job.songs || [];
  // 单首超时：上游迟迟不出的那一首判失败（另一首照常给用户），任务不再无限挂着轮询。
  // 放在本轮查询**之后**：哪怕超时了，也先给上游最后一次机会（重启后补拉 B 面就靠这一次）。
  if (now - (Number(job.createdAt) || now) > SONG_WAIT_MAX_MS) {
    for (const s of songs) {
      // 只在本轮确实问到了上游（不是网络抖动）时才判超时，免得一次查询失败就丢掉一面
      if (s.status !== 'success' && s.status !== 'failed' && now - Number(s.lastQueryAt || 0) < 60_000) {
        s.status = 'failed';
        s.error = s.error || '上游超时未出歌';
      }
    }
  }
  // 「好了」= 上游完成 + 本地转存/裁高光都做完；上游说做好了但本地还在加工的不算数 ——
  // 标记成功会让用户拿到一首「没有短歌、没有稳定音频地址」的半成品。
  const ready = songs.filter((s) => s.status === 'success' && isLocallyDone(s));
  const pending = songs.filter((s) => s.status !== 'failed' && !(s.status === 'success' && isLocallyDone(s)));
  if (ready.length && !job.firstReadyAt) job.firstReadyAt = now;
  if (job.status !== 'success') job.progress = Math.min(97, 72 + ready.length * 12);
  const statusBefore = job.status;
  // 两面一起出；B 晚太久才先放 A（之后继续轮询，B 好了自动补上）
  const releaseNow = ready.length > 0 && (pending.length === 0 || now - job.firstReadyAt >= SIDE_GRACE_MS);

  if (job.status !== 'success' && releaseNow) {
    job.status = 'success';
    job.audioUrl = ready[0]?.audioUrl || '';
    job.stage = 'done';
    job.progress = 100;
    if (pending.length) job.sidePendingAtRelease = pending.map((s) => s.index);
  } else if (job.status !== 'success' && songs.length && songs.every((s) => s.status === 'failed')) {
    job.status = 'failed';
    const rawSongErrors = songs.map((s) => s.error).filter(Boolean).join(' | ');
    if (rawSongErrors) logError('songs_failed', { jobId: job.jobId, message: rawSongErrors });
    job.error = publicJobError(rawSongErrors);
    job.stage = 'failed';
  }
  return statusBefore;
}

/** 同一进程内，同一任务同时在跑的推进只允许一个 —— 重活（下载+ffmpeg）不该做两遍 */
const advancing = new Set();

export async function advanceUpstream(jobId) {
  if (advancing.has(jobId)) {
    const cur = jobs.get(jobId) || (await loadJobFromDisk(jobId));
    return { job: cur, advanced: false, terminal: cur ? isJobSettled(cur) : true };
  }
  advancing.add(jobId);
  try {
    return await doAdvanceUpstream(jobId);
  } finally {
    advancing.delete(jobId);
  }
}

async function doAdvanceUpstream(jobId) {
  const job = jobs.get(jobId) || (await loadJobFromDisk(jobId));
  if (!job) return { job: null, advanced: false, terminal: true };
  // 本进程接手：后续读改写都落在内存这份上，最后一次性回写
  jobs.set(jobId, job);

  // ⚠️ 「成功」不等于收尾：先放给用户听的 A 面之外，B 面可能还在上游做 —— 要接着问
  if (isJobSettled(job)) {
    return { job, advanced: false, terminal: true };
  }
  if (!job.sunoTaskIds?.length) {
    // 还在提交前的阶段 —— 执行阶段由 worker 的 execute 循环负责，这里不插手
    return { job, advanced: false, terminal: false };
  }

  await Promise.all(
    (job.songs || []).map(async (s) => {
      // ⚠️ 「成功过」不等于「产物齐了」：本地产物缺失时要重做（崩溃/被抢占后自愈），
      //    只在这里用 status 做跳过条件，绝不要在下面的终态判定里用。
      if (s.status === 'failed') return;
      if (s.status === 'success' && isLocallyDone(s)) return;
      try {
        const q = await querySong(s.taskId, job.songProvider);
        s.lastQueryAt = Date.now();
        s.status = q.status;
        s.rawStatus = q.rawStatus;
        // AI 歌名优先（用户可在分享时改）；只有我们没歌名时才采用 SUNO 回传的
        if (q.title && !s.title) s.title = q.title;
        if (q.coverUrl) s.coverUrl = q.coverUrl;
        if (q.duration) s.duration = q.duration;
        if (q.customId) s.customId = q.customId;
        if (q.failedReason) {
          logWarn('song_failed_upstream', { jobId: job.jobId, index: s.index, message: String(q.failedReason) });
          s.error = '这一首没有生成出来';
        }

        if (q.status === 'success' && q.audioUrl) {
          s.remoteUrl = q.audioUrl;
          if (!s.upstreamDoneAt) s.upstreamDoneAt = Date.now();
          // 歌词时间戳只要「歌词 + custom_id」，不依赖本地文件 —— 和下载/转码/上传同时跑，
          // 省掉以前排在转存之后的那段等待（2026-12-29：上游 45 秒出歌，本地加工曾再要约 30 秒）。
          const fullSec = s.duration || job.targetDurationSec;
          const anchorPromise = resolveChorusAnchor({
            lyrics: job.lyrics,
            customId: s.customId,
            durationSec: fullSec,
            provider: job.songProvider,
            jobId: job.jobId,
            userId: job.userId,
          }).catch((e) => ({ ok: false, chorusStarts: [], chorusSpans: [], chorusLineSpans: [], note: `时间戳异常（${String(e?.message || e)}），走比例落点` }));
          // ⚠️ 转存：代理商链接有时效，立刻拉到本地，给前端一个长期可用的地址。
          // 所有地址（mp3Url / proxy_url …）同时下载、谁先完整到手用谁（2026-12-29 实测：
          // 主地址只有 43–83 KB/s，一首要 35–70 秒；proxy_url 560–690 KB/s，4–5 秒，内容逐字节相同）。
          const candidates = [q.audioUrl, ...(q.audioAlternates || [])].filter(Boolean);
          // 传 userId + jobId → 对象 key 目录化为 users/<userId>/<jobId>/full.mp3（B 版 full-b.mp3），
          // 这样才能按用户统计占用、按用户清理、按前缀迁桶。side 必传：A/B 两版各存一个文件，不能互相覆盖。
          const saved = await storeAudio(candidates, `${jobId}_${s.index}`, {
            userId: job.userId,
            jobId,
            kind: 'full',
            side: s.index,
          });
          if (saved.ok && saved.sourceUrl) s.sourceUrl = saved.sourceUrl;
          if (saved.ok) {
            s.audioUrl = saved.publicPath;
            s.mime = saved.mime;
            s.stored = true;
            if (saved.key) s.assetKey = saved.key;
            if (saved.mp3Path) s.mp3Url = saved.mp3Path;
            if (saved.mp3Error) s.mp3Error = saved.mp3Error;

            // 登记资产（容量统计与清理的唯一依据）。失败不阻断出歌 ——
            // 少登记一条只是统计偏差，出不了歌是事故。
            try {
              await registerAsset({
                key: saved.key,
                bytes: saved.bytes,
                userId: job.userId || '',
                workId: '',
                jobId,
                kind: 'full',
                format: 'mp3',
                driver: saved.driver,
              });
            } catch (e) {
              logWarn('asset_register_failed', { jobId, kind: 'full', message: e?.message || String(e) });
            }

            // 高光分享版：
            //   ① R10 —— 花 ¥0.01 拿歌词时间戳，把落点从「猜 30%」改成「精确落在副歌」；
            //   ② 本地 ffmpeg 按同步歌词/副歌边界裁 15–28s 高光（完整性优先可略长），**裁剪本身不产生任何额外消费**。
            // 时间戳拿不到（未配置/超时/解析失败）就回退比例落点，不影响出歌主流程。
            const anchorInfo = await anchorPromise;
            s.chorusAnchor = { ok: anchorInfo.ok, note: anchorInfo.note, starts: anchorInfo.chorusStarts };
            if (anchorInfo.lyricLineSpans?.length) s.lyricLineSpans = anchorInfo.lyricLineSpans;
            s.short = await buildShortVariant(saved.publicPath, fullSec, anchorInfo);
            // 本地产物齐了：此处是唯一的「这首歌已经可用」标记点，
            // 终态判定与下次轮询的跳过都以此为准（详见 isLocallyDone 注释）
            s.localDone = true;
            s.localDoneAt = Date.now();
            // 短歌也是资产，一并登记（它占的空间和完整版是两份，不记就会低估容量）
            if (s.short?.ok && s.short.publicPath) {
              try {
                await registerAsset({
                  key: publicPathToKey(s.short.publicPath),
                  bytes: 0,
                  userId: job.userId || '',
                  workId: '',
                  jobId,
                  kind: 'short',
                  format: 'mp3',
                });
              } catch (e) {
                logWarn('asset_register_failed', { jobId, kind: 'short', message: e?.message || String(e) });
              }
            }

            // 输出侧 · 歌曲音频检测
            //   这里只做本地基础校验（体积/可读性）——远端语音审核（微信 mediaCheckAsync / 阿里云语音）
            //   需可公网抓取的音频 URL 与回调地址，属小程序阶段接入项，能力缺口见 /api/health 的 safety 段。
            try {
              // ⚠️ 用落盘时记录的字节数，不再 statSync 本地文件 ——
              //    COS 驱动下本地根本没有这个文件，statSync 会直接抛错。
              const outBytes = saved.bytes || 0;
              const outMedia = await checkMedia({ bytes: outBytes, mimeType: saved.mime, kind: 'audio', scene: 'output:audio' });
              recordCheck(job, outMedia);
              s.moderation = { action: outMedia.action, provider: outMedia.provider, traceId: outMedia.traceId, notes: outMedia.notes };
            } catch (e) {
              s.moderation = { action: 'pass', provider: 'local', notes: [`输出音频校验跳过：${String(e?.message || e)}`] };
            }
          } else {
            s.audioUrl = q.audioUrl; // 转存失败就先用临时链接（有效期内可播）
            s.storeError = saved.error;
            // 失败也要承认「处理过了」：否则每次轮询都会重下一次锅到一个永远失败的地址
            s.localDone = true;
          }
        }
      } catch (e) {
        logWarn('song_poll_failed', { jobId: job.jobId, index: s.index, message: String(e?.message || e) });
        s.error = '查询出歌进度失败';
      }
    })
  );

  const statusBefore = applySideOutcome(job, Date.now());
  if (job.status !== statusBefore && (job.status === 'success' || job.status === 'failed')) {
    recordServerEvent(job.status === 'success' ? 'generate_success' : 'generate_fail', job.userId || '', {
      jobId: job.jobId,
      // 从提交到做好的秒数：后台「出歌耗时」图的数据来源
      sec: job.createdAt ? Math.max(0, Math.round((Date.now() - Number(job.createdAt)) / 1000)) : undefined,
    });
    // 用户点「生成」时同意过订阅：歌好了发一条（没配模板 / 没订阅则什么都不做）
    if (job.status === 'success') void notifySongReady(job).catch(() => {});
  }
  // 扁平化一份给前端直接用（前端不做嵌套判空）
  job.moderationStatus = job.moderation?.status || 'approved';
  job.updatedAt = Date.now();
  // R2：一次轮询往往会推进「转存 + 裁高光分享版 + 输出检测」，落一次盘把这段进度固化下来
  persist(job);

  const terminal = isJobSettled(job);
  if (terminal) void removeJobPayload(jobId).catch(() => {}); // 终态：入参彻底无用
  return { job, advanced: true, terminal };
}
