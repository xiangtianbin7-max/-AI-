// 「哼两句成歌」后端入口
// 启动：node server.js   （先 cp .env.example .env 并填好密钥）
import 'dotenv/config';
import express from 'express';
import { createMiniProgramCodeService, fetchMiniProgramCodeFor } from './server/miniprogramCode.js';
// 经营分析：行为事件采集 + 后台报表（详见 server/store/analyticsStore.js、server/analytics/reports.js）
import {
  recordClientEvents,
  recordServerEvent,
  upsertAdSpend,
  listAdSpend,
  deleteAdSpend,
  shareReach,
} from './server/store/analyticsStore.js';
// 海报上的「这首歌」小程序码：scene 只能放 32 字符，用短码映射到 jobId + A/B 面
import { shareCodeFor, resolveShareCode, isShareCode, isJobId } from './server/store/shareCodeStore.js';
import { getHomepage, getHomepageByCode, saveHomepage, isHomepageCode, MAX_PICKS } from './server/store/homepageStore.js';
import { loadShowcase } from './server/store/showcaseStore.js';
import * as reports from './server/analytics/reports.js';
import { sanitizeKnobs, usesProKnobs } from './server/generation/knobs.js';
// 网页扫码登录（手机作品同步到网页）：详见 server/security/webLogin.js
import {
  createTicket as createWebLoginTicket,
  confirmTicket as confirmWebLoginTicket,
  isValidTicket as isValidWebLoginTicket,
  markScanned as markWebLoginScanned,
  pollTicket as pollWebLoginTicket,
  sceneForTicket as webLoginScene,
} from './server/security/webLogin.js';
import { wechatAccessToken } from './server/safety/moderation.js';
import { songReadyTemplateId, subscribeSongReady, notifySongReady } from './server/notify/songReady.js';
import { unlink, readFile } from 'node:fs/promises';
import { createZipWriter } from './server/zipWriter.js';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { startPipeline, getJob, getTranscodeInfo, peekJob, getProviderInfo, getPersistenceInfo, recordSongMv } from './server/pipeline.js';
import { isFfmpegUsable, toWav16k } from './server/utils/transcode.js';
import { ensureFormat, mimeForFormat, publicAudioToFs } from './server/utils/derive.js';
import { renderShareVideo, saveShareSlides } from './server/utils/shareVideo.js';
// 音频清理：WAV 是「点下载时按需生成」的无压缩产物（短歌一份 11.5MB），
// 用完就该清。作品的 m4a/mp3 属于用户资产，本模块永不触碰。详见 server/utils/audioCleanup.js
import { sweepAudio, statAudioDir } from './server/utils/audioCleanup.js';
// P1 · 服务端作品库：作品此前只存浏览器 localStorage，清缓存/换设备就永久丢失。
// 落盘后用户换手机也能找回自己生成的歌。详见 server/store/workStore.js
import {
  DEFAULT_RETENTION_DAYS,
  getUsageByUser,
  getWork,
  getWorkStats,
  listWorkTitlesForJob,
  listWorks,
  removeWork,
  renameWork,
  setStar,
  sweepExpiredWorks,
  touchWork,
  upsertWork,
  upsertWorks,
  hasWork,
} from './server/store/workStore.js';
import { loadJobs } from './server/store/jobStore.js';
import { missingWorksFromJobs } from './server/store/jobWorkBackfill.js';
// R3：风控与限流 —— Suno 当前约 ¥0.40/请求（固定 A/B 两首），被刷即纯亏损。详见 server/security/rateLimit.js
import {
  clientIp,
  getRiskInfo,
  guardCheap,
  guardGenerate,
  guardReport,
  readRiskLog,
} from './server/security/rateLimit.js';
// S0 · 会话令牌：把「客户端自称 deviceId」换成「服务端签发的凭证」。
// 不引第三方依赖，与 wxpay 的 APIv3 签名同风格（详见 server/security/session.js）
import {
  describe as describeSession,
  issueToken,
  resolveRequestIdentity,
  verifyToken,
  canIssueDeviceSession,
  allowLegacyDeviceMigration,
} from './server/security/session.js';
import { issueAnalysisTicket, verifyAnalysisTicket } from './server/security/analysisTicket.js';
import {
  issueShareToken,
  verifyShareToken,
  shareTokenFromRequest,
} from './server/security/shareToken.js';
// S0 · 幂等键：连点两次 / 超时重试不该扣两次钱（详见 server/store/idempotencyStore.js）
import { abandon as abandonIdem, claim as claimIdem, finish as finishIdem, peek as peekIdem, stats as idemStats } from './server/store/idempotencyStore.js';
// S0 · 两阶段上传：音频先上传拿 audioId，生成请求体从几 MB 降到几十字节
import {
  deleteUpload,
  getUploadStats,
  readUpload,
  saveUpload,
  sweepUploads,
} from './server/store/uploadStore.js';
// 内容安全：深度合成类目硬要求「输入 + 输出双向检测」与「违法不良信息处置机制」
import {
  REPORT_REASONS,
  checkMedia,
  checkText,
  getSafetyInfo,
  readAudit,
  readReports,
  submitReport,
} from './server/safety/index.js';
// P0 · 服务端额度账本：权威余额在服务端，堵住「改 localStorage 白拿额度」（详见 server/account/ledger.js）
import { getAccount, reserveGeneration, creditPaid } from './server/account/ledger.js';
// 微信支付 APIv3：统一下单 + 回调验签入账（替代 /api/account/credit 的内测直通）
import {
  createJsapiOrder,
  createH5Order,
  createNativeOrder,
  handleNotify,
  isConfigured as isWxpayConfigured,
  getConfig as getWxpayConfig,
  settleOrderByQuery,
  listUserOrders as listWxpayUserOrders,
  exchangeJsCode,
  isLoginConfigured,
} from './server/wxpay.js';
import {
  VIRTUAL_PACKS,
  createVirtualPayParams,
  getVirtualPayConfig,
  isVirtualPayConfigured,
  notifyVirtualGoodsProvided,
  parseVirtualPayCallback,
  queryVirtualPayOrder,
  verifyVirtualPayCallbackSignature,
  virtualCallbackResponse,
  virtualProductIdForSku,
} from './server/virtualpay.js';
// 对象存储适配层：音频从本地盘迁到 COS 桶，业务代码零改动（详见 server/store/objectStore.js）
import { deleteObject, describe as describeStorage, publicPathToKey } from './server/store/objectStore.js';
// P1 · 用户体系：设备 → 账号收敛 + 换设备合并（详见 server/store/userStore.js）
import {
  bindIdentity,
  bindDevice,
  findByIdentity,
  getUser,
  getUserStats,
  listUsers,
  mergeUsers,
  resolveUserId,
  updateUser,
} from './server/store/userStore.js';
// P1 · 订单 / 资产 / 流水：财务对账与容量统计的地基
import {
  createOrder,
  getOrder,
  getOrderStats,
  listOrders,
  makeOutTradeNo,
  markCredited,
  markPaid,
  closeOrder,
} from './server/store/orderStore.js';
import {
  reconcileStaleOrders,
  virtualStatusOutcome,
  isNoSuchWxOrder,
  nativeTradeOutcome,
  isNoSuchNativeOrder,
} from './server/payments/orderReconcile.js';
import {
  getAssetStats,
  getUsageByUser as getAssetUsageByUser,
  listByWork as listAssetsByWork,
  reconcile,
  register as registerAsset,
  unregister as unregisterAsset,
} from './server/store/assetStore.js';
import { appendEntry, auditBalance, listEntries, transferAll } from './server/account/ledger.js';
// S1 · 上游成本埋点 + 日成本熔断（让"真实毛利"可计算，且上游失控不纯亏损）
import { isOverDailyLimit, getDailyLimitFen, recordCost, TEXT_MODEL_COST_FEN } from './server/store/costStore.js';
import { analyzeAudio } from './server/providers/audio.js';
// S1 · 结构化日志（替代散落的 console.error / console.warn）
import { error as logError, warn as logWarn, info as logInfo } from './server/utils/logger.js';
import { retentionDays } from './server/utils/retention.js';
// 后台 API 注册表：可增删改查、可一键启停接口
import {
  __clearGateCache as apiRegistryCacheClear,
  apiGate,
  createApi,
  getRegistryStats,
  listApis,
  removeApi,
  setEnabled,
  syncFromApp,
  updateApi,
} from './server/store/apiRegistry.js';
// API 版本前缀：真实路由挂 /api/v1/*，未带版本的旧 /api/* 由别名中间件重写过来
import { versionAlias } from './server/apiVersion.js';

const app = express();
// 虚拟支付发货推送可能使用 XML。必须在 express.json 之前保留原始报文，
// 且只对 XML Content-Type 生效，不影响上传、JSON API 或静态资源。
app.use(
  express.raw({
    type: ['text/xml', 'application/xml'],
    limit: '256kb',
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);
// 微信支付回调验签需要「原始报文」：用 verify 把原始字节存到 req.rawBody，
// 既能正常解析 JSON，又不丢失验签用的原始串（签名是对原始字节算的）。
app.use(
  express.json({
    limit: '25mb', // 5–30s 音频转 base64 也远小于此
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

// 转存资产保持旧链接兼容，但明确作为“不可枚举的只读能力 URL”：
 // 不提供目录列表、不允许搜索引擎索引/归档；新 jobId 使用 crypto.randomUUID。
app.use(
  express.static('public', {
    maxAge: '1h',
    dotfiles: 'deny',
    index: false,
    setHeaders: (res, filePath) => {
      if (/[/\\]audio[/\\]/i.test(String(filePath || ''))) {
        res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
        res.setHeader('Cache-Control', 'private, max-age=3600');
      }
    },
  }),
);

// CORS：开发环境允许任意来源；生产默认只允许同源。
// 如确实有独立 Web 前端域名，显式设置 CORS_ORIGINS=https://a.example.com,https://b.example.com。
// 微信小程序的 wx.request 不依赖浏览器 CORS，因此生产无需为了小程序开放 "*"。
const IS_PROD = String(process.env.NODE_ENV || '').toLowerCase() === 'production';
const CORS_ORIGINS = new Set(
  String(process.env.CORS_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);
app.use((req, res, next) => {
  const origin = String(req.get('Origin') || '');
  if (!IS_PROD) {
    res.header('Access-Control-Allow-Origin', '*');
  } else if (origin && CORS_ORIGINS.has(origin)) {
    res.header('Access-Control-Allow-Origin', origin);
    res.header('Vary', 'Origin');
  }
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Admin-Token');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') {
    if (IS_PROD && origin && !CORS_ORIGINS.has(origin)) return res.sendStatus(403);
    return res.sendStatus(204);
  }
  next();
});

/**
 * 版本别名：把未带版本的 `/api/*` 内部重写到 `/api/v1/*`（旧客户端零改动）。
 * ⚠️ 必须在 apiGate 之前 —— 闸门比对的是注册表里的 /api/v1/*，
 *    先重写才能保证「后台停用 v1」对旧路径同样生效（单一控制点）。
 */
app.use(versionAlias);

// 接口开关闸门：后台停用的接口在这里被拦下（403 API_DISABLED）。
// ⚠️ 必须挂在所有路由**之前**；注册表里没登记的接口不受影响，新加代码不会被误伤。
app.use(apiGate());

/** 接口出错时给前端的话：原文（可能含内部路径、上游地址）只写进日志 */
function publicError(e, req) {
  logError('route_failed', { path: req?.path || '', message: String(e?.message || e) });
  return '服务器开小差了，请稍后重试';
}

/**
 * S0 · 请求身份：优先用令牌里的 userId，没有令牌才退回 deviceId（兼容现有 H5 前端）。
 *
 * ⚠️ 为什么要有令牌：deviceId 是客户端随便填的，改一个 query 字符串就能读别人的作品、
 * 花别人的额度。令牌是服务端 HMAC 签发的，客户端造不出来。
 * ⚠️ AUTH_MODE=required 时，令牌缺失或无效一律 401 —— **绝不悄悄降级**，否则等于没鉴权。
 * @returns {Promise<string|null>} userId；已写过响应时返回 null
 */
async function identityOf(req, res) {
  const ident = resolveRequestIdentity(req);

  if (ident.via === 'none') {
    res.status(401).json({
      error: '需要登录凭据',
      errorCode: 'UNAUTHORIZED',
      reason: ident.reason || 'missing_token',
    });
    return null;
  }

  // 令牌路径：userId 已由签名保证，不需要再查 deviceId
  if (ident.via === 'token') {
    if (ident.deviceId) void bindDevice(ident.userId, ident.deviceId).catch(() => {});
    return ident.userId;
  }

  // 降级路径（AUTH_MODE=optional）：沿用旧的 deviceId 行为
  const deviceId = String(ident.deviceId || req.body?.deviceId || req.query?.deviceId || '').trim();
  if (!deviceId) {
    res.status(400).json({ error: '缺少 deviceId' });
    return null;
  }
  const r = await resolveUserId(deviceId);
  if (!r.ok) {
    res.status(500).json({ error: r.error || '用户解析失败' });
    return null;
  }
  return r.userId;
}

/**
 * 把请求里的 deviceId 收敛成规范 userId。
 * 之后记账、存作品一律用 userId —— 这是「换设备不丢数据」的关键一步。
 */
async function userIdOf(req, res) {
  return identityOf(req, res);
}

// 下载允许的音频格式。⚠️ R11：WAV 只对短歌版开放
//   WAV 是未压缩 PCM，3 分钟约 30MB，移动端（尤其微信内）下载体验极差；
//   高光分享版通常 15–28s，WAV 体积明显更小。完整版一律给 MP3。
const AUDIO_FORMATS = ['mp3', 'wav', 'm4a'];
/** 允许下载 WAV 的版本 */
const WAV_ALLOWED_VARIANTS = ['short'];

app.get('/api/v1/health', async (req, res) => {
  const ffmpegOk = await isFfmpegUsable();
  res.json({
    ok: true,
    providers: {
      deepseek: Boolean(process.env.DEEPSEEK_API_KEY),
      qwen: Boolean(process.env.QWEN_API_KEY),
      sunoAgent: Boolean(process.env.SUNO_AGENT_BASE_URL && process.env.SUNO_AGENT_API_KEY),
      mureka: Boolean(process.env.MUREKA_API_KEY),
    },
    models: {
      lyrics: process.env.DEEPSEEK_MODEL || 'deepseek-v4.1-flash',
      audio: process.env.QWEN_OMNI_MODEL || 'qwen3.8-omni-flash',
      suno: process.env.SUNO_MODEL || 'chirp-hawk-wild',
      mureka: process.env.MUREKA_MODEL || 'mureka-7.6',
    },
    // 出歌模型路由：SONG_PROVIDER 决定主模型，SONG_PROVIDER_FALLBACK 决定兜底
    songModel: getProviderInfo(),
    payment: {
      wechat: { configured: isWxpayConfigured() },
    },
    storage: (() => {
      const s = describeStorage();
      return { driver: s.driver, configured: s.configured };
    })(),
    // 公共 health 只暴露能力状态；详细规则/目录/阈值只在 Admin 接口查看。
    safety: (() => {
      const s = getSafetyInfo();
      return {
        enabled: Boolean(s.enabled),
        provider: s.provider,
        wechatConfigured: Boolean(s.remote?.wechat?.configured),
      };
    })(),
    persistence: (() => {
      const p = getPersistenceInfo();
      return {
        enabled: Boolean(p.enabled),
        workerMode: p.worker?.mode || 'inline',
        runsJobs: Boolean(p.worker?.runsJobs),
      };
    })(),
    risk: { enabled: Boolean(getRiskInfo().enabled) },
    ffmpeg: { usable: ffmpegOk },
    duration: {
      full: [150, 210],
      fullDefault: 180,
      short: [15, 28],
      policy: 'per-call billing → always render a full-length song, then trim a short cut locally',
      // R9：时长靠「BPM → 歌词字数预算」控住（见 server/utils/lengthModel.js）
      lyricLengthModel: {
        slow: { bpm: '60–90', wordsAt180: [100, 150], hardCap: 150 },
        mid: { bpm: '90–115', wordsAt180: [220, 300], hardCap: 330 },
        upbeat: { bpm: '115–150', wordsAt180: [150, 250], hardCap: 280 },
        basis: '歌词体量 ÷ 语速 ≈ 成歌时长；语速由 BPM 决定',
      },
      // R10：短歌落点优先取歌词时间戳定位到的副歌（¥0.01/次），失败回退 30% 比例
      shortAnchor: {
        enabled: String(process.env.SUNO_ALIGN_LYRICS || '1') !== '0',
        endpoint: '/api/v1/music/aligned-lyrics',
        costPerSong: '¥0.01',
        fallback: 'first-chorus-that-fits → ratio 30%',
      },
      // R11：WAV 只给短歌版（整曲约 30MB，移动端体验差）
      wavPolicy: {
        allowedVariants: WAV_ALLOWED_VARIANTS,
        reason: '整曲 WAV 约 30MB；高光分享版通常 15–28s，体积明显更小',
      },
    },
  });
});

// 查代理商积分余额（免费接口，用来估成本 / 确认 key 有效）
app.get('/api/v1/points', async (req, res) => {
  // 只给后台看：这是我们在中转站的余额，公开会泄露成本、也会被拿来刷上游
  if (!requireAdmin(req, res)) return;
  try {
    const base = (process.env.SUNO_AGENT_BASE_URL || '').replace(/\/+$/, '');
    const key = process.env.SUNO_AGENT_API_KEY;
    if (!base || !key) return res.status(400).json({ error: 'SUNO 代理商未配置' });
    const r = await fetch(`${base}/api/v1/points/balance`, {
      signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${key}` },
    });
    res.json(await r.json());
  } catch (e) {
    res.status(500).json({ error: publicError(e, req) });
  }
});

// 内容安全 · 文本预检
// 前端可在提交生成前先跑一次，把明显违规的输入挡在门外（避免白跑一轮、白花一次调用）
app.post('/api/v1/safety/check', async (req, res) => {
  try {
    // R3：预检接口免费但可被刷，按 IP 轻量限流（阈值见 RISK_CHEAP_PER_MIN）
    const g = guardCheap(clientIp(req), { rule: 'precheck' });
    if (!g.allowed) {
      res.setHeader('Retry-After', String(g.retryAfterSec));
      return res.status(429).json({ error: g.message, errorCode: g.code, retryAfterSec: g.retryAfterSec });
    }
    const { text, scene } = req.body || {};
    if (typeof text !== 'string') return res.status(400).json({ error: 'text(string) 不能为空' });
    const result = await checkText(text, { scene: scene || 'manual:precheck' });
    // 命中阻断时给前端一个可直接展示的文案，避免各端各写一套
    res.json({
      ...result,
      message: result.action === 'block'
        ? `内容可能包含违规信息（${result.categories.join('、') || '不合规内容'}），请修改后再试`
        : '',
    });
  } catch (e) {
    res.status(500).json({ error: publicError(e, req) });
  }
});

// 内容安全 · 违法不良信息举报受理
// 深度合成类目要求「建立违法和不良信息处置机制」——这里提供可落库的受理入口与受理单号
app.post('/api/v1/report', (req, res) => {
  try {
    // R3：防「刷举报」把真实举报淹没
    const g = guardReport(clientIp(req));
    if (!g.allowed) {
      res.setHeader('Retry-After', String(g.retryAfterSec));
      return res.status(429).json({ error: g.message, errorCode: g.code, retryAfterSec: g.retryAfterSec });
    }
    const { workId, jobId, reason, detail, contact } = req.body || {};
    // 举报人只认登录凭据里的 userId；请求体里的 userId 谁都能填，不采信（匿名举报也受理）
    const ident = resolveRequestIdentity(req);
    const userId = ident.via === 'token' ? ident.userId : '';
    const picked = REPORT_REASONS.includes(String(reason)) ? String(reason) : REPORT_REASONS[REPORT_REASONS.length - 1];
    const result = submitReport({ workId, jobId, reason: picked, detail, userId, contact });
    res.status(201).json({ ...result, reason: picked, reasons: REPORT_REASONS });
  } catch (e) {
    res.status(500).json({ error: publicError(e, req) });
  }
});

// 内容安全 · 审计与举报留痕（排查/监管备查用）
// 生产可通过 CONTENT_SAFETY_EXPOSE_AUDIT=0 关闭，避免把运营数据暴露给公网
app.get('/api/v1/safety/audit', (req, res) => {
  if (String(process.env.CONTENT_SAFETY_EXPOSE_AUDIT ?? (IS_PROD ? '0' : '1')) === '0') {
    return res.status(404).json({ error: 'not found' });
  }
  const limit = Number(req.query.limit) || 50;
  res.json({ audit: readAudit(limit), reports: readReports(limit) });
});

// R3 · 风控留痕（谁在什么时候被限流/判定异常，排查刷量用）
app.get('/api/v1/risk/log', async (req, res) => {
  if (String(process.env.CONTENT_SAFETY_EXPOSE_AUDIT ?? (IS_PROD ? '0' : '1')) === '0') {
    return res.status(404).json({ error: 'not found' });
  }
  const limit = Number(req.query.limit) || 100;
  res.json({ config: getRiskInfo(), events: await readRiskLog(limit) });
});

// P0 · 服务端额度账本：查余额。前端以这里为准，不再信任 localStorage。
app.get('/api/v1/account', async (req, res) => {
  const owner = await userIdOf(req, res);
  if (!owner) return;
  res.json({ ...getAccount(owner), userId: owner });
});

// MV 署名资料。微信出于隐私规则不再允许后台静默读取昵称，用户需在小程序
// nickname 输入框点选一次；随后服务端保存，后续生成封面/MV自动沿用且无需重新登录。
app.get('/api/v1/profile', async (req, res) => {
  const owner = await userIdOf(req, res);
  if (!owner) return;
  const user = await getUser(owner);
  res.json({ ok: true, nickname: String(user?.nickname || ''), avatarUrl: String(user?.avatarUrl || '') });
});

app.patch('/api/v1/profile', async (req, res) => {
  const owner = await userIdOf(req, res);
  if (!owner) return;
  const nickname = String(req.body?.nickname || '')
    .replace(/^@+/, '')
    .replace(/[\r\n\t]/g, ' ')
    .trim()
    .slice(0, 24);
  if (!nickname) return res.status(400).json({ error: '昵称不能为空', errorCode: 'BAD_NICKNAME' });
  const result = await updateUser(owner, { nickname });
  if (!result.ok) return res.status(500).json({ error: result.error || '昵称保存失败' });
  res.json({ ok: true, nickname: result.user.nickname });
});

// ───────────────────────── 行为事件采集 ─────────────────────────
// 小程序与网页批量上报「做了什么」（进入渠道、页面停留、首页操作、分享、MV、下载…）。
// 不需要登录：好友点开分享页时还没有会话，也要能记下「分享带来的访问」。
// 只收白名单事件与白名单字段，见 analyticsStore.EVENTS；生成/分享页打开/MV 渲染只认服务端自己写的。
app.post('/api/v1/events', (req, res) => {
  const g = guardCheap(clientIp(req), { limit: 240, rule: 'events' });
  if (!g.allowed) {
    res.setHeader('Retry-After', String(g.retryAfterSec));
    return res.status(429).json({ error: g.message, errorCode: g.code, retryAfterSec: g.retryAfterSec });
  }
  const ident = resolveRequestIdentity(req);
  const userId = ident.via === 'token' ? ident.userId : '';
  const anonId = String(req.body?.anonId || ident.deviceId || '').trim().slice(0, 80);
  const platform = req.body?.platform === 'web' ? 'web' : 'mp';
  const r = recordClientEvents(req.body?.events, { userId, anonId, platform });
  // 上报失败不让客户端重试风暴：除了身份缺失，一律 200
  if (!r.ok && r.reason === 'no_identity') return res.status(400).json({ ok: false, error: '缺少 anonId', errorCode: 'BAD_REQUEST' });
  res.json({ ok: true, accepted: r.accepted, dropped: r.dropped });
});

// ───────────────────────── 网页扫码登录 ─────────────────────────
// 网页端用小程序扫码，拿到与手机同一个账号的会话 → 手机生成的歌在网页上也能看、能下载。
app.post('/api/v1/weblogin/ticket', cheapGuard('session'), (_req, res) => {
  const t = createWebLoginTicket();
  if (!t.ok) return res.status(503).json({ error: t.error, errorCode: 'WEBLOGIN_BUSY' });
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, ticket: t.ticket, pollSecret: t.pollSecret, expiresIn: t.expiresIn, qrcodeUrl: `/api/v1/weblogin/qrcode/${t.ticket}` });
});

app.get('/api/v1/weblogin/qrcode/:ticket', cheapGuard('session'), async (req, res) => {
  const ticket = String(req.params.ticket || '');
  if (!isValidWebLoginTicket(ticket)) return res.status(400).json({ error: '登录码无效', errorCode: 'BAD_TICKET' });
  try {
    const envVersion = ['release', 'trial', 'develop'].includes(process.env.WEBLOGIN_ENV_VERSION) ? process.env.WEBLOGIN_ENV_VERSION : 'release';
    const code = await fetchMiniProgramCodeFor({ getToken: wechatAccessToken, scene: webLoginScene(ticket), page: 'pages/weblogin/weblogin', envVersion });
    res.set('Cache-Control', 'no-store');
    res.type(code.contentType).send(code.bytes);
  } catch {
    res.set('Cache-Control', 'no-store');
    res.status(503).json({ error: '登录码暂时生成不了，请稍后刷新', errorCode: 'MINIPROGRAM_CODE_UNAVAILABLE' });
  }
});

app.post('/api/v1/weblogin/scan', async (req, res) => {
  const owner = await userIdOf(req, res);
  if (!owner) return;
  res.json(markWebLoginScanned(String(req.body?.ticket || '')));
});

app.post('/api/v1/weblogin/confirm', async (req, res) => {
  const owner = await userIdOf(req, res);
  if (!owner) return;
  const approve = req.body?.approve !== false;
  const r = confirmWebLoginTicket(String(req.body?.ticket || ''), owner, { approve });
  if (!r.ok) return res.status(r.status === 'expired' ? 410 : 409).json({ ...r, error: r.status === 'expired' ? '登录码已过期，请在电脑上刷新' : '这个登录码已经用过了' });
  res.json(r);
});

app.post('/api/v1/weblogin/poll', cheapGuard('weblogin-poll'), (req, res) => {
  res.set('Cache-Control', 'no-store');
  const r = pollWebLoginTicket(String(req.body?.ticket || ''), String(req.body?.pollSecret || ''));
  if (r.status === 'forbidden') return res.status(403).json({ ok: false, status: 'forbidden' });
  if (r.status === 'confirmed' && r.userId) {
    const token = issueToken({ userId: r.userId, deviceId: '' });
    return res.json({ ok: true, status: 'confirmed', token, userId: r.userId, expiresIn: describeSession().defaultTtlSec });
  }
  res.json({ ok: r.ok, status: r.status });
});

/**
 * 用户消费清单（账单）：每一笔额度变动都可追溯，ref 能跳回对应作品。
 * 这是投诉举证时最需要的一条链 —— 用户说"我明明还有次数"，得能拿出流水。
 */
app.get('/api/v1/account/entries', async (req, res) => {
  const owner = await userIdOf(req, res);
  if (!owner) return;
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  res.json({ ok: true, entries: listEntries(owner, { limit }), audit: auditBalance(owner) });
});

// 内测人工入账通道：正式环境默认关闭，避免客户端伪造充值。
// 只有显式设置 ALLOW_INTERNAL_CREDIT=1 时才开放，且套餐与真实支付保持同一白名单。
app.post('/api/v1/account/credit', async (req, res) => {
  if (String(process.env.ALLOW_INTERNAL_CREDIT || '0') !== '1') {
    return res.status(404).json({ error: '接口未开放', errorCode: 'NOT_AVAILABLE' });
  }
  const owner = await userIdOf(req, res);
  if (!owner) return;
  const { sku } = req.body || {};
  const PACKS = {
    credits_7_tier1: { credits: 7, amountFen: 1290 },
    credits_31_tier2: { credits: 31, amountFen: 3990 },
  };
  const pack = PACKS[sku];
  if (!pack) return res.status(400).json({ error: '未知套餐', errorCode: 'BAD_SKU' });

  const order = await createOrder({
    userId: owner,
    sku,
    amountFen: pack.amountFen,
    credits: pack.credits,
    channel: 'internal',
  });
  if (order.ok) {
    await markPaid(order.order.outTradeNo, { amountFen: order.order.amountFen });
    await markCredited(order.order.outTradeNo);
  }
  res.json(creditPaid(owner, pack.credits, sku, { ref: order.order?.outTradeNo || '' }));
});

// 历史兼容：旧版曾让 MV 额外扣 1 次。新版已明确“分享视频不扣创作次数”，
 // 因此生产环境默认关闭。只有自动化测试/数据修复场景显式 ALLOW_INTERNAL_CONSUME=1 才开放。
app.post('/api/v1/account/consume', async (req, res) => {
  if (String(process.env.ALLOW_INTERNAL_CONSUME || '0') !== '1') {
    return res.status(404).json({ error: '接口未开放', errorCode: 'NOT_AVAILABLE' });
  }
  const owner = await userIdOf(req, res);
  if (!owner) return;
  const r = reserveGeneration(owner, { ref: String(req.body?.ref || 'internal') });
  if (!r.ok) {
    return res.status(402).json({ error: '创作额度不足', errorCode: 'INSUFFICIENT_CREDITS', remaining: r.account.remaining });
  }
  res.json(r.account);
});

// 微信登录 · code 换 openid（小程序 wx.login → 后端 jscode2session）
// 这是额度账本主键 deviceId → openid 的前置步骤；未配置 appid/secret 时如实返回 503。
app.post('/api/v1/wx/login', async (req, res) => {
  try {
    if (!isLoginConfigured()) {
      return res.status(503).json({ error: '小程序 appid/secret 未配置，暂不可用', errorCode: 'WX_LOGIN_NOT_CONFIGURED' });
    }
    const { code } = req.body || {};
    if (!code) return res.status(400).json({ error: '缺少 code', errorCode: 'BAD_REQUEST' });
    const { openid } = await exchangeJsCode(code);
    res.json({ openid });
  } catch (e) {
    logError('[wx/login]', e);
    res.status(502).json({ error: publicError(e, req), errorCode: 'WX_LOGIN_FAILED' });
  }
});

// S0 · 会话令牌：用 deviceId（或小程序 code）换一张服务端签发的票。
//
// ⚠️ 为什么需要它：此前所有接口靠 `?deviceId=xxx` 认人，而 deviceId 是客户端随便填的字符串
//    —— 改一下就能读别人的作品、花别人的额度。令牌由服务端 HMAC 签名，客户端造不出来。
// 换到票之后，前端一律用 `Authorization: Bearer <token>`，身份不再出现在 URL 里
//    （顺带解决身份被 Nginx 访问日志明文记录的问题）。
const getMiniProgramCode = createMiniProgramCodeService({ getToken: wechatAccessToken });
app.get('/api/v1/miniprogram/code', async (_req, res) => {
  try {
    const code = await getMiniProgramCode();
    res.set('Cache-Control', 'public, max-age=86400');
    res.type(code.contentType).send(code.bytes);
  } catch {
    res.set('Cache-Control', 'no-store');
    res.status(503).json({ error: '小程序码暂不可用，请在微信中搜索哼两句成歌', errorCode: 'MINIPROGRAM_CODE_UNAVAILABLE' });
  }
});

// ── 歌曲小程序码：好友长按海报上的码，直接打开这首歌的分享页（pages/share/share?scene=s=<短码>）──
// 1) 作者取短码（只有作品主人能取）；2) 码图按短码生成并缓存；3) 好友打开时用短码换一张只读分享凭证。
// 短码只等于一条分享链接（只读、只能听这一首），不带任何账号权限。
const SHARE_CODE_ENV_VERSION = ['release', 'trial', 'develop'].includes(process.env.SHARE_CODE_ENV_VERSION)
  ? process.env.SHARE_CODE_ENV_VERSION
  : 'release';
const shareQrCache = new Map(); // code -> { bytes, contentType }，最多 300 张

// ── 「歌做好了」订阅消息 ──────────────────────────────────────────
// 模板 ID 由服务器 .env 决定；没配就返回空，客户端不弹授权。
app.get('/api/v1/notify/config', (req, res) => {
  res.json({ ok: true, songReadyTemplateId: songReadyTemplateId() });
});

app.post('/api/v1/notify/song-ready', cheapGuard('notify_sub'), async (req, res) => {
  try {
    const { jobId } = req.body || {};
    if (!isJobId(jobId)) return res.status(400).json({ error: '作品编号不对', errorCode: 'BAD_REQUEST' });
    const job = peekJob(String(jobId));
    if (!job) return res.status(404).json({ error: '作品不存在', errorCode: 'NOT_FOUND' });
    const ident = resolveRequestIdentity(req);
    if (!(ident.via === 'token' && job.userId && ident.userId === job.userId)) {
      return res.status(ident.via === 'token' ? 403 : 401).json({ error: '只能订阅自己的作品', errorCode: 'FORBIDDEN' });
    }
    const r = subscribeSongReady({ jobId: job.jobId, userId: job.userId });
    // 订阅时歌已经做好了（极快的情况）：立刻补发
    if (r.ok && job.status === 'success') void notifySongReady(job).catch(() => {});
    res.json({ ok: r.ok, reason: r.reason || '' });
  } catch (e) {
    logError('[notify/song-ready]', e);
    res.status(500).json({ error: '订阅失败', errorCode: 'NOTIFY_FAILED' });
  }
});

app.post('/api/v1/share/code', cheapGuard('share_code'), async (req, res) => {
  try {
    const { jobId, side } = req.body || {};
    if (!isJobId(jobId)) return res.status(400).json({ error: '作品编号不对', errorCode: 'BAD_REQUEST' });
    const job = peekJob(String(jobId));
    if (!job) return res.status(404).json({ error: '作品不存在', errorCode: 'NOT_FOUND' });
    const ident = resolveRequestIdentity(req);
    if (!(ident.via === 'token' && job.userId && ident.userId === job.userId)) {
      return res.status(ident.via === 'token' ? 403 : 401).json({ error: '只有作者能生成这首歌的小程序码', errorCode: 'FORBIDDEN' });
    }
    if (job.status !== 'success') return res.status(409).json({ error: '作品尚未完成', errorCode: 'SHARE_NOT_READY' });
    const code = shareCodeFor({ jobId: job.jobId, side: Number(side) === 1 ? 1 : 0 });
    res.json({ ok: true, code, qrPath: `/api/v1/share/qr/${code}` });
  } catch (e) {
    logError('[share/code]', e);
    res.status(500).json({ error: '暂时生成不了小程序码', errorCode: 'SHARE_CODE_FAILED' });
  }
});

app.get('/api/v1/share/qr/:code', cheapGuard('share_qr'), async (req, res) => {
  const code = String(req.params.code || '');
  try {
    if (!isShareCode(code) || !resolveShareCode(code)) {
      res.set('Cache-Control', 'no-store');
      return res.status(404).json({ error: '码不存在', errorCode: 'NOT_FOUND' });
    }
    let img = shareQrCache.get(code);
    if (!img) {
      img = await fetchMiniProgramCodeFor({
        getToken: wechatAccessToken,
        scene: `s=${code}`,
        page: 'pages/share/share',
        envVersion: SHARE_CODE_ENV_VERSION,
      });
      shareQrCache.set(code, img);
      if (shareQrCache.size > 300) shareQrCache.delete(shareQrCache.keys().next().value);
    }
    res.set('Cache-Control', 'public, max-age=604800');
    res.type(img.contentType).send(img.bytes);
  } catch {
    res.set('Cache-Control', 'no-store');
    res.status(503).json({ error: '小程序码暂不可用', errorCode: 'MINIPROGRAM_CODE_UNAVAILABLE' });
  }
});

app.get('/api/v1/share/resolve/:code', cheapGuard('share_resolve'), async (req, res) => {
  try {
    const hit = resolveShareCode(String(req.params.code || ''));
    if (!hit) return res.status(404).json({ error: '这首歌找不到了', errorCode: 'NOT_FOUND' });
    const job = peekJob(hit.jobId);
    if (!job) return res.status(404).json({ error: '这首歌找不到了', errorCode: 'NOT_FOUND' });
    if (job.status !== 'success') return res.status(409).json({ error: '作品尚未完成', errorCode: 'SHARE_NOT_READY' });
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, jobId: job.jobId, side: hit.side, shareToken: issueShareToken({ jobId: job.jobId }) });
  } catch (e) {
    logError('[share/resolve]', e);
    res.status(500).json({ error: '暂时打不开这首歌', errorCode: 'SHARE_RESOLVE_FAILED' });
  }
});

// 网页「先听再说」示例歌：不用登录，访客一进来就能听（内容在服务器 data/showcase/showcase.json）
app.get('/api/v1/showcase', cheapGuard('share_resolve'), async (req, res) => {
  res.set('Cache-Control', 'public, max-age=60');
  res.json({ ok: true, items: await loadShowcase() });
});

// ── 我的歌曲主页：hum2.cn/u/<短码>，作者自己挑歌公开，朋友打开就能听 ─────────────
// 默认关闭；只公开作者勾选、审核通过、确实属于作者的作品；不返回任何账号身份信息。
// 用作品库（保留 60 天、标星不过期）而不是生成任务记录（7 天清理），旧歌也能一直播放。
function homepageSongOfWork(work) {
  if (!work || work.status !== 'ready') return null;
  if ((work.moderationStatus || 'approved') !== 'approved') return null;
  const full = (work.assets || []).find((a) => a.kind === 'full' && a.publicPath);
  if (!full) return null;
  const lyrics = String(work.lyrics || '');
  return {
    workId: work.id,
    title: String(work.title || '未命名的歌').slice(0, 40),
    styleName: String(work.style || ''),
    durationSec: Math.round(Number(work.durationSec || 0)) || 0,
    coverUrl: String(work.coverUrl || ''),
    audioUrl: String(full.publicPath),
    lyricsPreview: lyrics.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !(l.startsWith('[') && l.endsWith(']'))).slice(0, 4),
    createdAt: work.createdAt || '',
  };
}

app.get('/api/v1/homepage', async (req, res) => {
  const owner = await userIdOf(req, res);
  if (!owner) return;
  const page = getHomepage(owner);
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, enabled: Boolean(page?.enabled), code: page?.code || '', title: page?.title || '', picks: page?.picks || [], maxPicks: MAX_PICKS });
});

app.post('/api/v1/homepage', cheapGuard('works'), async (req, res) => {
  try {
    const owner = await userIdOf(req, res);
    if (!owner) return;
    const body = req.body || {};
    let picks;
    if (Array.isArray(body.picks)) {
      // 只接受自己作品库里、能播放的歌
      const mine = new Map((await listWorks(owner)).map((w) => [w.id, w]));
      picks = body.picks.map(String).filter((id) => homepageSongOfWork(mine.get(id)));
    }
    if (body.enabled === true && Array.isArray(picks) && !picks.length) {
      return res.status(400).json({ error: '先选至少一首歌', errorCode: 'NO_PICKS' });
    }
    if (body.title !== undefined && String(body.title).trim()) {
      const safe = await checkText(String(body.title).slice(0, 40), { scene: 'homepage:title' });
      if (safe.action === 'block') return res.status(400).json({ error: '标题可能包含不合适的内容，请换一个', errorCode: 'TITLE_BLOCKED' });
    }
    const page = saveHomepage(owner, { enabled: body.enabled, title: body.title, picks });
    // 公开的歌刷新一次「最近访问」，作品库定期清理时不会被当成没人听的歌
    if (page.enabled) for (const id of page.picks) void touchWork(owner, id).catch(() => {});
    res.json({ ok: true, enabled: page.enabled, code: page.code, title: page.title, picks: page.picks, maxPicks: MAX_PICKS });
  } catch (e) {
    logError('[homepage/save]', e);
    res.status(500).json({ error: '主页暂时保存不了，请稍后再试', errorCode: 'HOMEPAGE_SAVE_FAILED' });
  }
});

app.get('/api/v1/u/:code', cheapGuard('share_resolve'), async (req, res) => {
  try {
    const code = String(req.params.code || '');
    const page = isHomepageCode(code) ? getHomepageByCode(code) : null;
    res.set('Cache-Control', 'no-store');
    if (!page || !page.enabled) return res.status(404).json({ error: '这个主页没有公开，或已经关闭', errorCode: 'NOT_FOUND' });
    const mine = new Map((await listWorks(page.userId)).map((w) => [w.id, w]));
    const songs = page.picks.map((id) => homepageSongOfWork(mine.get(id))).filter(Boolean);
    const user = await getUser(page.userId).catch(() => null);
    res.json({ ok: true, code, title: page.title, nickname: String(user?.nickname || '').slice(0, 12), songs });
  } catch (e) {
    logError('[homepage/public]', e);
    res.status(500).json({ error: '主页暂时打不开', errorCode: 'HOMEPAGE_FAILED' });
  }
});

// 朋友在主页上点播放：记一次 share_view（作者在小程序里看到的「朋友听了几次」会涨，同 IP 30 分钟只记一次），
// 并刷新这首歌的「最近访问」，有人听的歌不会被定期清理。
app.post('/api/v1/u/:code/play', cheapGuard('share_resolve'), async (req, res) => {
  try {
    const page = getHomepageByCode(String(req.params.code || ''));
    const workId = String(req.body?.workId || '');
    if (!page || !page.enabled || !page.picks.includes(workId)) return res.status(404).json({ ok: false });
    const work = (await listWorks(page.userId)).find((w) => w.id === workId);
    if (work?.jobId) {
      noteShareView({ headers: req.headers, socket: req.socket, query: { side: Number(work.songIndex) === 1 ? 1 : 0 } }, { jobId: work.jobId, userId: page.userId });
    }
    void touchWork(page.userId, workId).catch(() => {});
    res.json({ ok: true });
  } catch {
    res.json({ ok: false });
  }
});

/** 作者看自己的歌：朋友打开了几次（按 A/B 面）、几位朋友因此也做了一首 */
function reachForJob(job) {
  if (!job || !job.userId || job.status !== 'success') return null;
  const r = shareReach(job.userId);
  return {
    listens: [r.listens[`${job.jobId}:0`] || 0, r.listens[`${job.jobId}:1`] || 0],
    made: r.made[job.jobId] || 0,
  };
}

app.post('/api/v1/session', cheapGuard('session'), async (req, res) => {
  try {
    const { deviceId, code, channel } = req.body || {};
    let userId = '';
    const did = String(deviceId || '').trim();
    const ch = String(channel || '').trim().toLowerCase();

    // 小程序路径：code → openid → 已绑定的账号（没有就新建）
    if (code) {
      if (!isLoginConfigured()) {
        return res.status(503).json({ error: '小程序 appid/secret 未配置', errorCode: 'WX_LOGIN_NOT_CONFIGURED' });
      }
      const { openid } = await exchangeJsCode(String(code));
      if (!openid) return res.status(502).json({ error: 'openid 换取失败', errorCode: 'WX_LOGIN_FAILED' });

      let bound = await findByIdentity('openid', openid);
      if (!bound) {
        // 生产默认不信任客户端 deviceId 来认领历史账号。
        // 只有一次性迁移窗口显式开启时，才允许把旧匿名账号并入微信身份。
        if (did && allowLegacyDeviceMigration()) {
          const seed = await resolveUserId(did);
          if (seed.ok) {
            await bindIdentity(seed.userId, { openid });
            bound = await findByIdentity('openid', openid);
          }
        }
        if (!bound) {
          const fresh = await resolveUserId(`wx_${openid}`);
          if (fresh.ok) {
            await bindIdentity(fresh.userId, { openid });
            bound = await findByIdentity('openid', openid);
          }
        }
      }
      // findByIdentity() 的契约返回 userId 字符串，不是用户对象。
      // 旧写法读取 bound.userId 会把已经成功绑定的微信身份再次判成“未登录”，
      // 导致 /session 在 required 模式下错误返回 WECHAT_LOGIN_REQUIRED。
      userId = typeof bound === 'string' ? bound.trim() : String(bound?.userId || '').trim();
    }

    // 网页不再新建匿名账号（2026-12-27）：匿名账号没有次数、清缓存就丢，
    // 还会被搜索引擎和链接安全扫描反复创建。网页要创作或购买，先用手机微信扫码登录，
    // 和小程序是同一个账号（作品、次数、订单都一样）。
    if (!userId && ch === 'web') {
      return res.status(401).json({ error: '请用手机微信扫码登录后再创作', errorCode: 'WEB_LOGIN_REQUIRED' });
    }

    // 开发/兼容期才允许 deviceId 匿名签票。required 生产模式默认必须来自真实微信 code。
    if (!userId) {
      if (!canIssueDeviceSession()) {
        return res.status(401).json({
          error: '正式环境需要微信登录后建立会话',
          errorCode: 'WECHAT_LOGIN_REQUIRED',
        });
      }
      if (!did) return res.status(400).json({ error: '缺少 deviceId 或 code', errorCode: 'BAD_REQUEST' });
      if (did.length > 120) return res.status(400).json({ error: 'deviceId 过长', errorCode: 'BAD_REQUEST' });
      const r = await resolveUserId(did);
      if (!r.ok) return res.status(500).json({ error: r.error || '用户解析失败' });
      userId = r.userId;
    }

    if (did) void bindDevice(userId, did).catch(() => {});
    const token = issueToken({ userId, deviceId: did });
    res.json({ ok: true, token, userId, expiresIn: describeSession().defaultTtlSec });
  } catch (e) {
    logError('[session]', e);
    res.status(500).json({ error: publicError(e, req) });
  }
});

// S0 · 两阶段上传：音频单独上传，拿 audioId 再去生成。
// 相比 `POST /api/generate { audio: base64 }`：省 33% 上行流量，且能在上传阶段就拒掉超长音频
// —— 更早把不合格输入拦在花钱之前。请求体是原始字节，不用 multipart（零第三方依赖）。
app.post('/api/v1/upload', cheapGuard('session'), express.raw({ type: () => true, limit: '25mb' }), async (req, res) => {
  try {
    const bytes = Buffer.isBuffer(req.body) ? req.body : null;
    const mimeType = String(req.headers['content-type'] || req.query?.mimeType || 'audio/mpeg').split(';')[0].trim();
    const ident = resolveRequestIdentity(req);
    if (ident.via === 'none') {
      return res.status(401).json({ error: '需要登录凭据', errorCode: 'UNAUTHORIZED', reason: ident.reason || 'missing_token' });
    }
    const s = await saveUpload({
      bytes,
      mimeType,
      userId: ident.userId || '',
      deviceId: String(ident.deviceId || req.query?.deviceId || '').trim(),
    });
    if (!s.ok) return res.status(400).json({ error: s.error, errorCode: 'BAD_UPLOAD', reason: s.reason });
    res.status(201).json({ ok: true, audioId: s.audioId, bytes: s.bytes, mimeType });
  } catch (e) {
    logError('[upload]', e);
    res.status(500).json({ error: publicError(e, req) });
  }
});

// 录音完成后的真实声音预分析：给三个实体旋钮提供“AI推荐落点”。
//
// 这一步会真实调用一次 Qwen Omni，但返回一个绑定“用户 + 原始音频哈希”的服务端签名票据。
// 用户随后点“生成”时，/api/v1/generate 校验票据后直接复用分析结果，避免重复调用 Qwen。
// 失败时前端可以退回“随机灵感”，不影响正式生成链路。
app.post('/api/v1/audio/analyze', async (req, res) => {
  try {
    const gate = guardCheap(clientIp(req), {
      limit: Number(process.env.RISK_AUDIO_ANALYZE_PER_MIN) || 12,
      rule: 'audio-analyze',
    });
    if (!gate.allowed) {
      res.setHeader('Retry-After', String(gate.retryAfterSec));
      return res.status(429).json({
        error: gate.message,
        errorCode: gate.code,
        retryAfterSec: gate.retryAfterSec,
      });
    }

    if (isOverDailyLimit(getDailyLimitFen())) {
      return res.status(429).json({
        error: '今日上游成本已达安全上限，暂不进行声音预分析；仍可直接生成',
        errorCode: 'DAILY_COST_LIMIT_EXCEEDED',
      });
    }

    const { audio, audioId, mimeType, deviceId, userId } = req.body || {};
    if (!audio && !audioId) {
      return res.status(400).json({ error: 'audio(base64) 或 audioId 不能为空', errorCode: 'BAD_REQUEST' });
    }

    const ident = resolveRequestIdentity(req);
    if (ident.via === 'none') {
      return res.status(401).json({
        error: '需要登录凭据',
        errorCode: 'UNAUTHORIZED',
        reason: ident.reason || 'missing_token',
      });
    }

    let ownerId = '';
    if (ident.via === 'token') {
      ownerId = ident.userId;
    } else {
      const did = String(deviceId || userId || '').trim();
      const resolved = await resolveUserId(did);
      ownerId = resolved.ok ? resolved.userId : String(userId || deviceId || 'anonymous');
    }

    // 声音预分析每次都真实调用一次付费模型：只给还有创作次数的人用，并限制每人每天次数。
    // 没次数的账号（例如没登录过微信的访客）直接跳过，前端会退回「随机灵感」，不影响体验。
    if (!(Number(getAccount(ownerId)?.remaining) > 0)) {
      return res.status(402).json({ error: '还没有创作次数，先跳过声音预分析', errorCode: 'NO_CREDITS_FOR_ANALYZE' });
    }
    if (!takeAnalyzeQuota(ownerId)) {
      return res.status(429).json({ error: '今天的声音预分析次数用完了，仍可直接生成', errorCode: 'ANALYZE_DAILY_LIMIT' });
    }

    let buffer;
    let actualMime = mimeType || 'audio/webm';
    if (audioId && !audio) {
      const up = await readUpload(audioId);
      if (!up.ok) {
        return res.status(400).json({ error: up.error, errorCode: 'BAD_UPLOAD', reason: up.reason });
      }
      buffer = up.bytes;
      actualMime = up.meta?.mimeType || actualMime;
    } else {
      buffer = Buffer.from(String(audio), 'base64');
    }
    if (!buffer?.length) {
      return res.status(400).json({ error: '音频为空', errorCode: 'BAD_AUDIO' });
    }

    const inputMedia = await checkMedia({
      buffer,
      mimeType: actualMime,
      kind: 'audio',
      scene: 'input:audio:preflight',
    });
    if (inputMedia.action === 'block') {
      return res.status(400).json({
        error: '上传的音频未通过内容检测，请更换素材后重试',
        errorCode: 'INPUT_AUDIO_BLOCKED',
      });
    }

    const { buffer: wav, format } = await toWav16k(buffer, actualMime);
    const startedAt = Date.now();
    const analysis = await analyzeAudio({ base64: wav.toString('base64'), format });
    recordCost({
      provider: 'qwen-omni',
      action: 'audio_preanalyze',
      amountFen: TEXT_MODEL_COST_FEN,
      userId: ownerId,
      latencyMs: Date.now() - startedAt,
      ok: true,
    });

    const analysisTicket = issueAnalysisTicket({
      analysis,
      audioBuffer: buffer,
      userId: ownerId,
    });

    return res.json({
      ok: true,
      analysis,
      analysisTicket,
      moderationStatus: inputMedia.action === 'review' ? 'pending' : 'approved',
    });
  } catch (e) {
    logWarn('[audio/analyze]', e?.message || String(e));
    return res.status(502).json({
      error: '声音分析暂时不可用，可继续使用随机灵感或直接生成',
      errorCode: 'AUDIO_ANALYSIS_FAILED',
    });
  }
});

async function settleVirtualPurchase(order, { amountFen, transactionId = '' } = {}) {
  const paid = await markPaid(order.outTradeNo, {
    transactionId,
    amountFen: Number(amountFen),
  });
  if (!paid.ok) return paid;

  // creditPaid 以 outTradeNo 做原子幂等。即使“回调”和“主动查单”并发，
  // 或进程在入账后、订单标记前重启，也不会重复增加额度。
  creditPaid(order.userId, order.credits, order.sku, { ref: order.outTradeNo });
  const credited = await markCredited(order.outTradeNo);
  return { ok: credited.ok, order: credited.order || paid.order, dedup: paid.dedup || credited.dedup };
}

function sendVirtualCallbackResult(res, format, ok, message, status = ok ? 200 : 400) {
  const reply = virtualCallbackResponse(format, ok, message);
  return res.status(status).type(reply.type).send(reply.body);
}

// 微信配置发货推送 URL 时的明文 Token 校验。
app.get('/api/v1/virtualpay/notify', (req, res) => {
  const verified = verifyVirtualPayCallbackSignature({
    signature: req.query.signature,
    timestamp: req.query.timestamp,
    nonce: req.query.nonce,
  });
  if (!verified) return res.status(403).send('invalid signature');
  return res.status(200).send(String(req.query.echostr || 'success'));
});

// 微信虚拟支付 · 道具发货推送。只有服务端推送验签通过后才给额度，
// 前端 requestVirtualPayment success 只负责触发查单，绝不直接发货。
app.post('/api/v1/virtualpay/notify', async (req, res) => {
  let format = 'xml';
  try {
    const verified = verifyVirtualPayCallbackSignature({
      signature: req.query.signature,
      timestamp: req.query.timestamp,
      nonce: req.query.nonce,
    });
    if (!verified) return sendVirtualCallbackResult(res, format, false, 'invalid signature', 403);

    const raw = req.rawBody || (Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
    const notice = parseVirtualPayCallback(raw, req.body);
    format = notice.format;
    if (notice.event !== 'xpay_goods_deliver_notify') {
      return sendVirtualCallbackResult(res, format, false, 'unsupported event');
    }
    const config = getVirtualPayConfig();
    if (!Number.isFinite(notice.env) || notice.env !== config.env) {
      return sendVirtualCallbackResult(res, format, false, 'environment mismatch');
    }
    const order = await getOrder(notice.outTradeNo);
    if (!order || order.channel !== 'wx_virtual_goods') {
      return sendVirtualCallbackResult(res, format, false, 'order not found');
    }
    const user = await getUser(order.userId);
    const expectedOpenid = String(user?.identities?.openid || '');
    if (!expectedOpenid || expectedOpenid !== notice.openid) {
      return sendVirtualCallbackResult(res, format, false, 'openid mismatch');
    }
    if (virtualProductIdForSku(order.sku) !== notice.productId || notice.quantity !== 1) {
      return sendVirtualCallbackResult(res, format, false, 'goods mismatch');
    }
    if (notice.origPrice !== order.amountFen || notice.actualPrice !== order.amountFen) {
      return sendVirtualCallbackResult(res, format, false, 'amount mismatch');
    }

    const settled = await settleVirtualPurchase(order, {
      amountFen: notice.actualPrice,
      transactionId: notice.transactionId || notice.wxOrderId,
    });
    if (!settled.ok) {
      return sendVirtualCallbackResult(res, format, false, settled.error || 'credit failed');
    }
    return sendVirtualCallbackResult(res, format, true, 'success');
  } catch (e) {
    logError('[virtualpay/notify]', e);
    return sendVirtualCallbackResult(res, format, false, 'internal error', 500);
  }
});

// 微信小程序虚拟支付 · 能力状态。
// 默认关闭；只有道具、签名和发货回调全部联调完成后，服务器才设置
// WX_VIRTUAL_PAY_ENABLED=1，防止用户付款后不到账。
app.get('/api/v1/virtualpay/status', (req, res) => {
  res.json(getVirtualPayConfig());
});

// 微信小程序虚拟支付 · 创建道具直购订单并生成前端签名参数。
// code 必须由本次点击购买时重新调用 wx.login() 获取；session_key 只在服务器
// 内参与 HMAC，既不保存到订单，也不返回客户端。
app.post('/api/v1/virtualpay/order', async (req, res) => {
  try {
    if (!isVirtualPayConfigured()) {
      return res.status(503).json({
        error: '微信虚拟支付尚未完成配置或回调联调',
        errorCode: 'VIRTUAL_PAY_NOT_CONFIGURED',
      });
    }
    const ident = resolveRequestIdentity(req);
    if (ident.via !== 'token' || !ident.userId) {
      return res.status(401).json({ error: '请先完成微信登录', errorCode: 'UNAUTHORIZED' });
    }
    const sku = String(req.body?.sku || '').trim();
    const code = String(req.body?.code || '').trim();
    const pack = VIRTUAL_PACKS[sku];
    if (!pack) return res.status(400).json({ error: '未知套餐', errorCode: 'BAD_SKU' });
    if (!code) return res.status(400).json({ error: '缺少本次支付登录 code', errorCode: 'BAD_REQUEST' });

    const login = await exchangeJsCode(code);
    if (!login.sessionKey) {
      return res.status(409).json({ error: '微信登录态缺少 session_key，请重试', errorCode: 'WX_SESSION_KEY_MISSING' });
    }
    const user = await getUser(ident.userId);
    const boundOpenid = String(user?.identities?.openid || '').trim();
    if (!boundOpenid || boundOpenid !== String(login.openid || '').trim()) {
      return res.status(403).json({ error: '本次微信登录用户与当前账号不一致', errorCode: 'OPENID_MISMATCH' });
    }

    const outTradeNo = makeOutTradeNo('VP');
    const created = await createOrder({
      outTradeNo,
      userId: ident.userId,
      sku,
      amountFen: pack.amountFen,
      credits: pack.credits,
      channel: 'wx_virtual_goods',
    });
    if (!created.ok) {
      return res.status(500).json({ error: created.error || '创建虚拟支付订单失败', errorCode: 'ORDER_CREATE_FAILED' });
    }
    const signed = createVirtualPayParams({
      sku,
      sessionKey: login.sessionKey,
      outTradeNo,
      // attach 只放业务订单号，不放用户身份或任何密钥。
      attach: outTradeNo,
    });
    res.status(201).json(signed);
  } catch (e) {
    logError('[virtualpay/order]', e);
    res.status(502).json({ error: publicError(e, req), errorCode: 'VIRTUAL_PAY_ORDER_FAILED' });
  }
});

// 支付面板返回后主动查单。回调延迟/丢失时，只在微信明确返回“已支付”后
// 幂等入账，并主动通知平台已经发货，让用户无需退出或重新登录。

/**
 * 请求来自哪一端：小程序 wx.request 的 Referer 固定是 https://servicewechat.com/<appid>/…；
 * 浏览器请求带 Origin / Sec-Fetch-* / 网页 Referer。只用于统计（网页漏斗），不用于任何权限判断。
 */
function clientOf(req) {
  const ref = String(req.headers?.referer || '');
  if (/servicewechat\.com/i.test(ref)) return 'mp';
  if (req.headers?.origin || req.headers?.['sec-fetch-site'] || /^https?:\/\//i.test(ref)) return 'web';
  return '';
}

/**
 * 微信虚拟支付查单结果 → 入账。用户主动查单、定时核对超时订单共用这一段，校验完全一致：
 * 订单号与金额必须和本地一致才入账；入账后补发「已发货」通知（失败不影响入账，回调或下次核对会再补）。
 */
async function settleFromVirtualRemote(order, remote, tag = 'virtualpay/query') {
  if (String(remote?.order_id || '') !== order.outTradeNo || Number(remote?.order_fee) !== order.amountFen) {
    return { ok: false, error: '微信订单信息与本地订单不一致', errorCode: 'ORDER_MISMATCH' };
  }
  const settled = await settleVirtualPurchase(order, {
    amountFen: Number(remote.order_fee),
    transactionId: String(remote.wxpay_order_id || remote.wx_order_id || ''),
  });
  if (!settled.ok) return { ok: false, error: settled.error || '额度入账失败', errorCode: 'CREDIT_FAILED' };
  if (Number(remote.status) !== 4) {
    try {
      await notifyVirtualGoodsProvided({ outTradeNo: order.outTradeNo, wxOrderId: String(remote.wx_order_id || '') });
    } catch (e) {
      // 权益已安全入账；平台发货状态稍后可由回调重试/后台补偿，不让用户重复付款。
      logWarn(`[${tag}] notify_provide_goods 暂时失败`, e?.message || String(e));
    }
  }
  return { ok: true };
}

/**
 * 定时核对用：问微信这笔超时订单到底付没付。付了就入账（返回 paid），没付给出关闭原因。
 * 只读查询 + 与回调同一个幂等入账闸门，不会重复加次数。
 */
async function checkOrderWithWechat(order) {
  if (order.channel === 'wx_virtual_goods') {
    if (!isVirtualPayConfigured()) return { state: 'unpaid', reason: 'timeout' };
    const user = await getUser(order.userId).catch(() => null);
    const openid = String(user?.identities?.openid || '');
    if (!openid) return { state: 'unpaid', reason: 'timeout' };
    let result;
    try {
      result = await queryVirtualPayOrder({ openid, outTradeNo: order.outTradeNo });
    } catch (e) {
      if (isNoSuchWxOrder(e)) return { state: 'unpaid', reason: 'no_wx_order' };
      return { state: 'unknown', error: String(e?.message || e) };
    }
    const remote = result?.order || {};
    const verdict = virtualStatusOutcome(remote.status);
    if (!verdict.paid) return verdict.reason ? { state: 'unpaid', reason: verdict.reason } : { state: 'unknown', error: `status ${remote.status}` };
    const settled = await settleFromVirtualRemote(order, remote, 'order-reconcile');
    if (!settled.ok) return { state: 'unknown', error: settled.error };
    logWarn('[order-reconcile] 补入账：微信显示已付款但本地未到账', { outTradeNo: order.outTradeNo, userId: order.userId });
    return { state: 'paid' };
  }
  if (order.channel === 'wx_native') {
    if (!isWxpayConfigured()) return { state: 'unpaid', reason: 'timeout' };
    let r;
    try {
      r = await settleOrderByQuery(order.outTradeNo, order.userId);
    } catch (e) {
      if (isNoSuchNativeOrder(e)) return { state: 'unpaid', reason: 'no_wx_order' };
      return { state: 'unknown', error: String(e?.message || e) };
    }
    if (r.ok && r.paid) {
      await mirrorWxpayPaid(order.outTradeNo);
      logWarn('[order-reconcile] 补入账：网页扫码订单微信显示已付款', { outTradeNo: order.outTradeNo, userId: order.userId });
      return { state: 'paid' };
    }
    if (!r.ok) return { state: 'unknown', error: r.error || r.errorCode };
    const verdict = nativeTradeOutcome(r.tradeState);
    return verdict.reason ? { state: 'unpaid', reason: verdict.reason } : { state: 'unknown', error: `trade_state ${r.tradeState}` };
  }
  return { state: 'unpaid', reason: 'timeout' };
}

let reconcileRunning = false;
async function runOrderReconcile(tag = 'timer') {
  if (reconcileRunning) return { ok: false, error: '上一轮核对还没结束，请稍后再试' };
  reconcileRunning = true;
  try {
    const r = await reconcileStaleOrders({
      pending: await listOrders({ status: 'pending' }),
      check: checkOrderWithWechat,
      close: (o, reason) => closeOrder(o.outTradeNo, reason),
      ttlMin: Number(process.env.ORDER_PENDING_TTL_MIN || 30),
    });
    if (r.checked) console.log(`[order-reconcile] ${tag}：核对 ${r.checked} 笔，补入账 ${r.credited}，关闭 ${r.closed}，稍后再查 ${r.kept}`);
    return r;
  } catch (e) {
    logWarn('[order-reconcile] 失败', e?.message || String(e));
    return { ok: false, error: String(e?.message || e) };
  } finally {
    reconcileRunning = false;
  }
}

app.get('/api/v1/virtualpay/query/:outTradeNo', async (req, res) => {
  try {
    if (!isVirtualPayConfigured()) {
      return res.status(503).json({ error: '微信虚拟支付尚未启用', errorCode: 'VIRTUAL_PAY_NOT_CONFIGURED' });
    }
    const owner = await userIdOf(req, res);
    if (!owner) return;
    const outTradeNo = String(req.params.outTradeNo || '').trim();
    const order = await getOrder(outTradeNo);
    if (!order) return res.status(404).json({ error: '订单不存在', errorCode: 'ORDER_NOT_FOUND' });
    if (order.userId !== owner) return res.status(403).json({ error: '无权查询该订单', errorCode: 'FORBIDDEN' });
    if (order.channel !== 'wx_virtual_goods') {
      return res.status(409).json({ error: '订单类型不符', errorCode: 'ORDER_CHANNEL_MISMATCH' });
    }
    if (order.credited) {
      return res.json({ ok: true, paid: true, credited: true, credits: order.credits, outTradeNo });
    }

    const user = await getUser(owner);
    const openid = String(user?.identities?.openid || '');
    if (!openid) return res.status(409).json({ error: '当前账号未绑定微信身份', errorCode: 'OPENID_MISSING' });
    const result = await queryVirtualPayOrder({ openid, outTradeNo });
    const remote = result?.order || {};
    const status = Number(remote.status);
    if (![2, 3, 4].includes(status)) {
      return res.json({ ok: true, paid: false, credited: false, status, outTradeNo });
    }
    const settled = await settleFromVirtualRemote(order, remote);
    if (!settled.ok) return res.status(409).json({ error: settled.error, errorCode: settled.errorCode });
    return res.json({ ok: true, paid: true, credited: true, credits: order.credits, outTradeNo });
  } catch (e) {
    logError('[virtualpay/query]', e);
    return res.status(502).json({ error: publicError(e, req), errorCode: 'VIRTUAL_PAY_QUERY_FAILED' });
  }
});

// 微信支付 · 支付配置状态（前端据此判断「真实支付可用 / 未配置」）
app.get('/api/v1/wxpay/status', (req, res) => {
  res.json(getWxpayConfig());
});

// 微信支付 · 当前登录用户的订单中心（审核 path: pages/orders/orders）。
// 所有人信息只从服务端签发的会话中取得，禁止客户端传 userId 查别人的订单。
app.get('/api/v1/wxpay/orders', async (req, res) => {
  const owner = await userIdOf(req, res);
  if (!owner) return;
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 200);
  const ordinary = listWxpayUserOrders(owner, { limit });
  const virtual = (await listOrders({ userId: owner, limit }))
    .filter((order) => order.channel === 'wx_virtual_goods')
    .map((order) => ({
      outTradeNo: order.outTradeNo,
      sku: order.sku,
      credits: order.credits,
      amountFen: order.amountFen,
      status: order.credited ? 'credited' : order.status,
      createdAt: order.createdAt,
      paidAt: order.paidAt || '',
      channel: order.channel,
    }));
  const userOrders = [...ordinary, ...virtual]
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, limit);
  res.json({ ok: true, total: userOrders.length, orders: userOrders });
});

// 微信支付 · 统一下单（前端点购买后先调这里拿支付参数，再 wx.requestPayment）
// ⚠️ 未配置密钥时返回 503，如实暴露能力缺口，不假装能收钱。
app.post('/api/v1/wxpay/order', async (req, res) => {
  try {
    if (!isWxpayConfigured()) {
      return res.status(503).json({ error: '微信支付尚未配置（缺商户号/密钥），暂不可用', errorCode: 'WXPAY_NOT_CONFIGURED' });
    }

    // 小程序支付的 openid 不再由客户端明文上送：直接从已登录会话绑定的用户身份读取，
    // 避免客户端伪造 openid，也减少一次重复 wx.login / jscode2session。
    const ident = resolveRequestIdentity(req);
    if (ident.via !== 'token' || !ident.userId) {
      return res.status(401).json({ error: '请先完成微信登录', errorCode: 'UNAUTHORIZED' });
    }
    const { sku } = req.body || {};
    if (!sku) {
      return res.status(400).json({ error: '缺少 sku', errorCode: 'BAD_REQUEST' });
    }

    const user = await getUser(ident.userId);
    const openid = String(user?.identities?.openid || '').trim();
    if (!openid) {
      return res.status(409).json({
        error: '当前账号尚未绑定微信 openid，请重新进入小程序后再试',
        errorCode: 'WXPAY_OPENID_MISSING',
      });
    }

    const order = await createJsapiOrder({
      deviceId: ident.userId,
      sku: String(sku),
      openid,
    });
    res.status(201).json(order);
  } catch (e) {
    logError('[wxpay/order]', e);
    res.status(502).json({ error: publicError(e, req), errorCode: 'WXPAY_ORDER_FAILED' });
  }
});

// 微信支付 · H5 下单（MWEB）—— 网页端（非 iOS）点购买后拿 mwebUrl 跳转收银台
app.post('/api/v1/wxpay/h5order', async (req, res) => {
  try {
    if (!isWxpayConfigured()) {
      return res.status(503).json({ error: '微信支付尚未配置（缺商户号/密钥），暂不可用', errorCode: 'WXPAY_NOT_CONFIGURED' });
    }
    const ident = resolveRequestIdentity(req);
    if (ident.via !== 'token' || !ident.userId) {
      return res.status(401).json({ error: '请先建立登录会话后再支付', errorCode: 'UNAUTHORIZED' });
    }
    const { sku } = req.body || {};
    if (!sku) {
      return res.status(400).json({ error: '缺少 sku', errorCode: 'BAD_REQUEST' });
    }
    // 透传真实客户端公网 IP（H5 支付必填，依赖 Nginx 的 X-Forwarded-For）
    const clientIp = String(req.headers['x-forwarded-for'] || '')
      .split(',')[0].trim() || req.socket.remoteAddress || '127.0.0.1';
    const order = await createH5Order({ deviceId: ident.userId, sku, clientIp });
    res.status(201).json(order);
  } catch (e) {
    logError('[wxpay/h5order]', e);
    res.status(502).json({ error: publicError(e, req), errorCode: 'WXPAY_ORDER_FAILED' });
  }
});

/** 网页扫码支付付成后，把主订单表里那一笔标成已付、已到账（额度已由 wxpay.js 入账，这里只记账，幂等）。 */
async function mirrorWxpayPaid(outTradeNo) {
  if (!String(outTradeNo).startsWith('wxn_')) return;
  try {
    const order = await getOrder(outTradeNo);
    if (!order || order.credited) return;
    await markPaid(outTradeNo, { amountFen: order.amountFen });
    await markCredited(outTradeNo);
  } catch (e) {
    logError('[wxpay] 主订单表同步失败', e);
  }
}

// 微信支付 · Native 扫码下单 —— 电脑网页显示二维码，手机微信扫一扫付款。
// 只给扫码登录过的账号（绑定了微信）下单，额度和小程序同一个账号；没开通 Native 时返回 503，前端改为去小程序购买。
app.post('/api/v1/wxpay/nativeorder', async (req, res) => {
  try {
    if (!isWxpayConfigured()) {
      return res.status(503).json({ error: '微信支付尚未配置', errorCode: 'WXPAY_NOT_CONFIGURED' });
    }
    const ident = resolveRequestIdentity(req);
    if (ident.via !== 'token' || !ident.userId) {
      return res.status(401).json({ error: '请先用手机微信扫码登录', errorCode: 'WEB_LOGIN_REQUIRED' });
    }
    const user = await getUser(ident.userId);
    if (!String(user?.identities?.openid || '').trim()) {
      return res.status(401).json({ error: '请先用手机微信扫码登录，次数才能和小程序同步', errorCode: 'WEB_LOGIN_REQUIRED' });
    }
    const sku = String(req.body?.sku || '');
    if (!sku) return res.status(400).json({ error: '缺少 sku', errorCode: 'BAD_REQUEST' });
    const order = await createNativeOrder({ deviceId: ident.userId, sku });
    // 同步记一笔到主订单表，后台「订单财务 / 营收」才看得到网页扫码支付
    await createOrder({ outTradeNo: order.outTradeNo, userId: ident.userId, sku, amountFen: order.amountFen, credits: order.credits, channel: 'wx_native' })
      .catch((e) => logError('[wxpay/nativeorder] 主订单表记录失败', e));
    res.status(201).json(order);
  } catch (e) {
    logError('[wxpay/nativeorder]', e);
    res.status(503).json({ error: '扫码支付暂时不可用，请到小程序里购买', errorCode: 'WXPAY_NATIVE_UNAVAILABLE' });
  }
});

// 微信支付 · 主动查单（前端回跳后轮询兜底，防止回调丢失）
app.get('/api/v1/wxpay/query/:outTradeNo', async (req, res) => {
  try {
    const owner = await userIdOf(req, res);
    if (!owner) return;
    const result = await settleOrderByQuery(String(req.params.outTradeNo || ''), owner);
    if (result.ok && result.paid) await mirrorWxpayPaid(String(req.params.outTradeNo || ''));
    if (!result.ok) {
      const status = result.errorCode === 'FORBIDDEN' ? 403 : result.errorCode === 'ORDER_NOT_FOUND' ? 404 : 409;
      return res.status(status).json(result);
    }
    res.json({ outTradeNo: req.params.outTradeNo, ...result });
  } catch (e) {
    logError('[wxpay/query]', e);
    res.status(502).json({ error: publicError(e, req), errorCode: 'WXPAY_QUERY_FAILED' });
  }
});

// 微信支付 · 支付结果回调（微信支付服务器调用，验签 + 解密 + 幂等入账）
// 注意：验签用 req.rawBody（原始报文），成功必须回 200 + {"code":"SUCCESS"}，否则微信会重试。
app.post('/api/v1/wxpay/notify', async (req, res) => {
  try {
    const raw = req.rawBody ? req.rawBody.toString('utf8') : '';
    const result = await handleNotify(req.headers, raw);
    if (result.code === 'OK' && result.outTradeNo) await mirrorWxpayPaid(result.outTradeNo);
    if (result.code === 'OK') {
      res.status(200).json({ code: 'SUCCESS', message: result.reason });
    } else {
      logError('[wxpay/notify] 未入账：', result.reason);
      res.status(400).json({ code: 'FAIL', message: result.reason });
    }
  } catch (e) {
    logError('[wxpay/notify]', e);
    res.status(500).json({ code: 'FAIL', message: publicError(e, req) });
  }
});

// Read-only recovery: absence is not proof a timed-out submission never arrived.
app.get('/api/v1/generate/recovery', async (req, res) => {
  try {
    const ownerId = await userIdOf(req, res);
    if (!ownerId) return;
    const key = String(req.headers['idempotency-key'] || '').trim();
    if (!key || key.length > 200) return res.status(400).json({ error: '创作请求标识无效' });
    res.set('Cache-Control', 'no-store');
    const record = await peekIdem({ key, userId: ownerId, scope: 'generate' });
    const jobId = record?.state === 'done' ? String(record.body?.jobId || '') : '';
    const job = jobId ? peekJob(jobId) : null;
    if (job && job.userId === ownerId) return res.json({ status: 'found', jobId });
    return res.json({ status: record ? 'pending' : 'unknown' });
  } catch (e) {
    logError('[generate/recovery]', e);
    return res.status(503).json({ error: '暂时无法查询创作状态' });
  }
});

// 阶段1→4：上传音频 → 声音理解 → 歌词扩写 → 提交出歌
// 注意：**立刻返回 jobId**（202），流水线在服务端后台推进；前端拿 jobId 去 GET /api/task/:id 轮询。
// 这样前端不必挂一个几十秒的长请求，也能展示真实的阶段进度。
app.post('/api/v1/generate', async (req, res) => {
  // S0 · 幂等：客户端点「生成」时生成一把钥匙，重试/连点复用同一把。
  // ⚠️ 没有它，jobId 每次都是新的 → 账本幂等键防不住重复提交 → 连点两下会重复消耗一次上游生成成本。
  const idemKey = String(req.headers['idempotency-key'] || '').trim();
  /** @type {{key:string,userId:string}|null} */
  let idem = null;
  try {
    const { audio, mimeType, knobs: rawKnobs, deviceId, userId, audioId, analysisTicket, refJob } = req.body || {};
    // 生成参数只收白名单字段，字符串限长去符号（网页端高级选项会把这些值拼进出歌提示词）
    const knobs = sanitizeKnobs(rawKnobs);
    if (!audio && !audioId) {
      return res.status(400).json({ error: 'audio(base64) 或 audioId 不能为空', errorCode: 'BAD_REQUEST' });
    }

    // S0 · 身份：优先认令牌（deviceId 是客户端随便填的，令牌是服务端签的）
    const ident = resolveRequestIdentity(req);
    if (ident.via === 'none') {
      return res.status(401).json({
        error: '需要登录凭据',
        errorCode: 'UNAUTHORIZED',
        reason: ident.reason || 'missing_token',
      });
    }
    let ownerId = '';
    let devId = '';
    if (ident.via === 'token') {
      ownerId = ident.userId;
      devId = String(ident.deviceId || deviceId || '').trim();
    } else {
      // P1 · 设备 → 账号：之后记账与存作品一律用 userId（换设备/换手机不丢数据）。
      // deviceId 只是"这台设备是谁"的线索，userId 才是"这个人是谁"。
      devId = String(deviceId || userId || '').trim();
      const resolved = await resolveUserId(devId);
      ownerId = resolved.ok ? resolved.userId : String(userId || deviceId || 'anonymous');
    }

    // S0 · 幂等闸门：必须**早于风控与扣费**。
    // 命中 → 直接重放原响应：一次上游调用都不会发生，一分钱都不会再花。
    if (idemKey) {
      const c = await claimIdem({ key: idemKey, userId: ownerId, scope: 'generate' });
      if (c.ok) {
        idem = { key: idemKey, userId: ownerId };
        if (c.replay) {
          const rec = c.record;
          if (rec?.body) return res.status(rec.status || 202).json({ ...rec.body, replayed: true });
          return res.status(202).json({ jobId: rec?.jobId || '', replayed: true });
        }
        if (c.inFlight) {
          return res.status(409).json({
            error: '同一请求正在处理中',
            errorCode: 'IDEMPOTENT_IN_FLIGHT',
            retryable: true,
            jobId: c.record?.jobId || '',
          });
        }
      }
    }

    // 音频来源：audioId（两阶段上传，省 33% 上行）优先，base64 保留给现有前端与 e2e
    let audioBase64 = audio;
    let audioMime = mimeType;
    let consumedUpload = '';
    if (audioId && !audio) {
      const up = await readUpload(audioId);
      if (!up.ok) {
        if (idem) void abandonIdem(idem).catch(() => {});
        return res.status(400).json({ error: up.error, errorCode: 'BAD_UPLOAD', reason: up.reason });
      }
      audioBase64 = up.bytes.toString('base64');
      audioMime = up.meta?.mimeType || mimeType || 'audio/mpeg';
      consumedUpload = up.audioId;
    }
    if (!audioBase64) {
      if (idem) void abandonIdem(idem).catch(() => {});
      return res.status(400).json({ error: 'audio(base64) 不能为空', errorCode: 'BAD_REQUEST' });
    }

    // 录音结束时若已经做过真实声音预分析，就校验“用户 + 音频哈希 + HMAC”票据并复用。
    // 票据失效/不匹配时不报错：直接让 pipeline 正常再分析一次，保证生成可用性。
    let preAnalysis = null;
    if (analysisTicket) {
      const verified = verifyAnalysisTicket(analysisTicket, {
        audioBuffer: Buffer.from(String(audioBase64), 'base64'),
        userId: ownerId,
      });
      if (verified.ok) {
        preAnalysis = verified.analysis;
      } else {
        logWarn('analysis_ticket_rejected', { userId: ownerId, reason: verified.reason });
      }
    }

    // R3：风控闸门 —— **必须在 startPipeline 之前**。
    // 放在这里的意义：被限流的请求一次上游调用都不会发生，拒绝成本为 0。
    const ip = clientIp(req);
    const guard = guardGenerate({ deviceId: devId, userId: ownerId, ip });
    if (!guard.allowed) {
      if (idem) void abandonIdem(idem).catch(() => {});
      res.setHeader('Retry-After', String(guard.retryAfterSec));
      return res.status(429).json({
        error: guard.message,
        errorCode: guard.code,
        retryAfterSec: guard.retryAfterSec,
        rule: guard.rule,
        retryable: true,
      });
    }

    // jobId 先生成：扣减流水要带上它，才能和作品对上（「流水 → jobId → 作品」可追溯）
    const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    if (idem) await finishIdem(idem, { status: 202, body: { jobId } }).catch(() => {});

    // S1 · 日成本熔断：**必须在 reserveGeneration 之前**。
    // 达上限就拒生成 —— 此时还没扣额度（下面才扣），用户零损失；
    // 只挡花钱动作，不影响查询 / 退款 / 下载。
    const limitFen = getDailyLimitFen();
    if (isOverDailyLimit(limitFen)) {
      if (idem) void abandonIdem(idem).catch(() => {});
      logWarn('daily_cost_limit_exceeded', { userId: ownerId, limitYuan: (limitFen / 100).toFixed(2) });
      return res.status(429).json({
        error: `今日上游成本已达上限（¥${(limitFen / 100).toFixed(2)}），暂停生成，明日 0 点后自动恢复`,
        errorCode: 'DAILY_COST_LIMIT_EXCEEDED',
        retryable: false,
      });
    }

    // P0 · 额度闸门：**必须在 startPipeline 之前**原子扣减（与 R3 风控同一套「先拦在花钱之前」）。
    // 余额不足 → 402，一次上游调用都不会发生；用户改 localStorage 也改不出服务端余额。
    const rsv = reserveGeneration(ownerId, { ref: jobId });
    if (!rsv.ok) {
      if (idem) void abandonIdem(idem).catch(() => {});
      return res.status(402).json({
        error: '创作额度不足，请前往「创作额度」页购买',
        errorCode: 'INSUFFICIENT_CREDITS',
        remaining: rsv.account.remaining,
        retryable: false,
      });
    }
    // ref：好友从分享页点「我也哼两句」来的，记下来源歌曲，作者那边才能看到「几位朋友也做了一首」
    const ref = isJobId(refJob) && String(refJob) !== jobId ? String(refJob) : '';
    recordServerEvent('generate_submit', ownerId, { jobId, bucket: rsv.used, platform: ident.via === 'token' ? clientOf(req) : 'device', pro: usesProKnobs(knobs), ref });

    const job = startPipeline({
      audioBase64,
      mimeType: audioMime,
      knobs,
      preAnalysis,
      userId: ownerId,
      deviceId: devId,
      jobId,
      creditUsed: rsv.used,
    });
    // 上传的临时音频已转成 base64 进入流水线，可以删了（不把临时文件留在盘上）
    if (consumedUpload) void deleteUpload(consumedUpload).catch(() => {});

    const payload = {
      jobId: job.jobId,
      status: job.status,
      stage: job.stage,
      progress: job.progress,
      // 回显剩余频控额度，便于前端提前提示（不参与计费判断）
      risk: guard.usage || null,
      flagged: Boolean(guard.flagged),
      // P0：回显服务端余额，前端以它为准刷新展示
      account: rsv.account,
    };
    // 成功的响应存进幂等记录：下次同 key 提交直接重放，**绝不会开出第二单**
    if (idem) await finishIdem(idem, { status: 202, body: payload }).catch(() => {});
    res.status(202).json(payload);
  } catch (e) {
    // 失败就放弃占位：允许客户端重试（失败路径会退款，不会造成重复计费）
    if (idem) void abandonIdem(idem).catch(() => {});
    logError('[generate]', e);
    res.status(500).json({ error: publicError(e, req), retryable: true });
  }
});

function authorizeJobRead(req, job) {
  const ident = resolveRequestIdentity(req);
  if (ident.via === 'token' && job?.userId && ident.userId === job.userId) {
    return { ok: true, via: 'owner', userId: ident.userId };
  }
  const rawShare = shareTokenFromRequest(req);
  if (rawShare) {
    const v = verifyShareToken(rawShare, { jobId: job?.jobId });
    if (v.ok) return { ok: true, via: 'share', token: rawShare };
  }
  if (ident.via === 'token') return { ok: false, status: 403, errorCode: 'FORBIDDEN' };
  return { ok: false, status: 401, errorCode: 'UNAUTHORIZED' };
}

function sharedJobView(job, shareToken) {
  return {
    jobId: job.jobId,
    status: job.status,
    stage: job.stage,
    aiTitle: job.aiTitle || '',
    title: job.title || '',
    lyrics: job.lyrics || '',
    styleName: job.styleName || '',
    inputDescription: job.inputDescription || '',
    fullDuration: job.fullDuration || 0,
    createdAt: job.createdAt || '',
    updatedAt: job.updatedAt || '',
    moderationStatus: job.moderation?.status || job.moderationStatus || 'approved',
    sharedReadOnly: true,
    shareToken,
    songs: (job.songs || []).map((s, index) => ({
      index: Number(s.index ?? index) || 0,
      status: s.status,
      title: s.title || '',
      coverUrl: s.coverUrl || '',
      duration: Number(s.duration || 0) || 0,
      durationSec: Number(s.durationSec || s.duration || 0) || 0,
      styleName: s.styleName || '',
      lyrics: s.lyrics || '',
      shortAvailable: Boolean(s.short?.audioUrl),
      // 作者做过分享短视频：朋友页优先展示竖版视频 + 「听整首歌」照片轮播
      mv: s.mv?.videoUrl
        ? { videoUrl: s.mv.videoUrl, variant: s.mv.variant || 'short', durationSec: Number(s.mv.durationSec) || 0, slides: Array.isArray(s.mv.slides) ? s.mv.slides : [] }
        : null,
      short: s.short
        ? {
            durationSec: Number(s.short.durationSec || 0) || 0,
            startSec: Number(s.short.startSec || 0) || 0,
          }
        : null,
    })),
  };
}

function withSavedSongTitles(job, includeWorkId = false) {
  if (!job.userId || !job.songs?.length) return job;
  const works = listWorkTitlesForJob(job.userId, job.jobId);
  return {
    ...job,
    songs: job.songs.map((song, index) => {
      const work = works.find((item) => item.songIndex === index);
      if (!work) return song;
      return { ...song, title: work.title || song.title, ...(includeWorkId ? { workId: work.id } : {}) };
    }),
  };
}

// 分享页被好友打开：同一 IP 30 分钟内重复读取同一首只记一次（页面会重试/轮询）
const shareViewSeen = new Map();
function noteShareView(req, job) {
  try {
    const now = Date.now();
    const key = `${job.jobId}|${Number(req.query && req.query.side) === 1 ? 1 : 0}|${clientIp(req)}`;
    if (shareViewSeen.size > 5000) for (const [k, t] of shareViewSeen) if (now - t > 1800000) shareViewSeen.delete(k);
    const last = shareViewSeen.get(key);
    if (last && now - last < 1800000) return;
    shareViewSeen.set(key, now);
    const side = Number(req.query && req.query.side) === 1 ? 1 : 0;
    recordServerEvent('share_view', job.userId || '', { jobId: job.jobId, ownerId: job.userId || '', side });
  } catch { /* 统计旁路，不影响分享页 */ }
}

// 任务读取：owner 用 Session；好友用只读 Share Token。单独知道 jobId 不构成权限。
app.get('/api/v1/task/:id', async (req, res) => {
  try {
    const snapshot = peekJob(req.params.id);
    if (!snapshot) return res.status(404).json({ error: '这首歌已过保存期或不存在', errorCode: 'JOB_NOT_FOUND' });

    const access = authorizeJobRead(req, snapshot);
    if (!access.ok) {
      return res.status(access.status).json({ error: '无权读取该作品', errorCode: access.errorCode });
    }

    if (access.via === 'share') {
      noteShareView(req, snapshot);
      if (snapshot.status !== 'success') {
        return res.status(409).json({ error: '分享作品尚未完成', errorCode: 'SHARE_NOT_READY' });
      }
      return res.json(sharedJobView(withSavedSongTitles(snapshot), access.token));
    }

    const job = await getJob(req.params.id);
    if (!job) return res.status(404).json({ error: 'job not found' });
    return res.json({
      ...withSavedSongTitles(job, true),
      // owner 每次打开都获得一张新的只读分享凭证。
      shareToken: issueShareToken({ jobId: job.jobId }),
      sharedReadOnly: false,
      reach: reachForJob(job),
    });
  } catch (e) {
    res.status(500).json({ error: publicError(e, req) });
  }
});

// 下载产物：音频（完整版 / 短歌版，MP3 / WAV / M4A）或歌词
//   GET /api/download/:jobId/:index?kind=audio|lyrics&variant=full|short&format=mp3|wav|m4a
// 音频按需 ffmpeg 转换并落盘缓存；歌词直接以附件下发（.txt）。
// WAV 白名单见文件开头的 WAV_ALLOWED_VARIANTS（R11：只给短歌版）。

function contentDisposition(asciiName, utf8Name) {
  return `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(utf8Name)}`;
}

app.get('/api/v1/download/:jobId/:index', async (req, res) => {
  try {
    const job = peekJob(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'job not found' });

    const access = authorizeJobRead(req, job);
    if (!access.ok) {
      return res.status(access.status).json({ error: '无权下载该作品', errorCode: access.errorCode });
    }
    if (access.via === 'share' && job.status !== 'success') {
      return res.status(409).json({ error: '分享作品尚未完成', errorCode: 'SHARE_NOT_READY' });
    }

    const idx = Number(req.params.index) || 0;
    const song = (job.songs || [])[idx];
    if (!song) return res.status(404).json({ error: 'song not found' });

    const rawTitle = song.title || job.aiTitle || `未命名旋律-${idx + 1}`;
    const safeTitle = rawTitle.replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 60);

    // —— 歌词下载 ——
    if (String(req.query.kind || 'audio') === 'lyrics') {
      const text = String(job.lyrics || song.lyrics || '').trim();
      if (!text) return res.status(409).json({ error: '歌词尚未就绪' });
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', contentDisposition(`lyrics-${idx + 1}.txt`, `${safeTitle}-歌词.txt`));
      return res.send(text);
    }

    // —— 音频下载 ——
    const variant = String(req.query.variant) === 'short' ? 'short' : 'full';
    const format = AUDIO_FORMATS.includes(String(req.query.format))
      ? String(req.query.format)
      : 'mp3';

    // R11：整曲 WAV 体积过大（约 30MB），直接拒绝并给出可执行的替代路径
    if (format === 'wav' && !WAV_ALLOWED_VARIANTS.includes(variant)) {
      return res.status(409).json({
        error: 'WAV 仅对短歌版开放：完整版约 30MB，移动端下载体验不佳',
        hint: '完整版请下载 MP3；需要无损请切到短歌版下载 WAV',
        allowedWavVariants: WAV_ALLOWED_VARIANTS,
      });
    }

    const srcPublic = variant === 'short' ? song.short?.audioUrl || '' : song.audioUrl || '';
    if (!srcPublic) {
      return res.status(409).json({ error: variant === 'short' ? '短歌版尚未就绪' : '音频尚未就绪' });
    }

    const derived = await ensureFormat(srcPublic, format);
    if (!derived.ok) return res.status(500).json({ error: derived.error });

    const label = variant === 'short' ? '短歌版' : '完整版';
    const utf8Name = `${safeTitle}-${label}.${format}`;
    res.setHeader('Content-Type', mimeForFormat(format));
    res.setHeader('Content-Disposition', contentDisposition(`hum2song-${idx + 1}-${variant}.${format}`, utf8Name));
    return res.sendFile(publicAudioToFs(derived.publicPath));
  } catch (e) {
    logError('[download]', e);
    res.status(500).json({ error: publicError(e, req) });
  }
});

// 网页「打包下载」：把自己的作品（完整版 MP3 + 歌词）打成一个 ZIP。
//   GET /api/v1/works/archive.zip            全部可播放的作品
//   GET /api/v1/works/archive.zip?ids=a,b    只打包这几首
// 只认登录令牌（Authorization 头，网页用 fetch 拿 blob，令牌不进 URL）；只打包本人的歌；
// 同一账号同时只允许一个打包；单包上限 ARCHIVE_MAX_SONGS 首。
const ARCHIVE_MAX_SONGS = Number(process.env.ARCHIVE_MAX_SONGS || 60);
const archiveBusy = new Set();

app.get('/api/v1/works/archive.zip', async (req, res) => {
  const ident = resolveRequestIdentity(req);
  if (ident.via !== 'token') return res.status(401).json({ error: '请先扫码登录', errorCode: 'UNAUTHORIZED' });
  const owner = ident.userId;
  if (archiveBusy.has(owner)) return res.status(429).json({ error: '上一个打包还没完成，请稍候', errorCode: 'ARCHIVE_BUSY' });
  archiveBusy.add(owner);
  try {
    const wanted = new Set(String(req.query.ids || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 200));
    const works = (await listWorks(owner)).filter((w) => w.status === 'ready' && w.jobId && (!wanted.size || wanted.has(w.id)));
    const picks = [];
    for (const w of works) {
      const job = peekJob(w.jobId);
      if (!job || job.userId !== owner) continue;
      const idx = Number(w.songIndex) === 1 ? 1 : 0;
      const song = (job.songs || [])[idx];
      if (!song?.audioUrl) continue;
      picks.push({ w, job, song, idx });
      if (picks.length >= ARCHIVE_MAX_SONGS) break;
    }
    if (!picks.length) return res.status(404).json({ error: '没有可下载的歌（音频可能已过保存期）', errorCode: 'ARCHIVE_EMPTY' });

    const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', contentDisposition(`hum2song-${day}.zip`, `哼两句成歌-我的作品-${day}.zip`));
    const zip = createZipWriter(res);
    let aborted = false;
    req.on('close', () => { if (!res.writableFinished) aborted = true; });
    for (const { w, job, song, idx } of picks) {
      if (aborted) break;
      const date = String(w.createdAt || job.createdAt || '').slice(0, 10).replace(/-/g, '') || 'song';
      const title = String(w.title || song.title || job.aiTitle || '未命名').replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 40);
      const base = `${date}-${title}-${idx === 1 ? 'B' : 'A'}面`;
      const mtime = new Date(w.createdAt || job.createdAt || Date.now());
      try {
        const derived = await ensureFormat(song.audioUrl, 'mp3');
        if (derived.ok) await zip.add(`${base}.mp3`, await readFile(publicAudioToFs(derived.publicPath)), mtime);
      } catch (e) {
        if (res.destroyed) break;
        logWarn('[archive] 跳过一首：', w.id, e?.message || e);
      }
      const lyrics = String(song.lyrics || job.lyrics || (Array.isArray(w.lyrics) ? w.lyrics.join('\n') : w.lyrics || '')).trim();
      if (lyrics && !res.destroyed) await zip.add(`${base}-歌词.txt`, Buffer.from(`${w.title || title}\n\n${lyrics}\n`, 'utf8'), mtime);
    }
    if (!aborted && !res.destroyed) {
      await zip.finish();
      res.end();
    } else {
      res.destroy();
    }
  } catch (e) {
    logError('[archive]', e);
    if (!res.headersSent) res.status(500).json({ error: publicError(e, req) });
    else res.destroy();
  } finally {
    archiveBusy.delete(owner);
  }
});

// ───────────────────────── 9:16 分享短视频（程序化 FFmpeg，不扣创作次数） ─────────────────────────
// 前端把相册照片与同步歌词渲染成多张 9:16 时间片，服务端按各片时长与
// 当前 A/B 面的高光或完整音频合成为 H.264/AAC MP4；兼容旧版单张 posterDataUrl。
app.post('/api/v1/video/:jobId/:index', async (req, res) => {
  try {
    const owner = await userIdOf(req, res);
    if (!owner) return;

    const g = guardCheap(clientIp(req), { rule: 'share_video' });
    if (!g.allowed) {
      res.setHeader('Retry-After', String(g.retryAfterSec));
      return res.status(429).json({ error: g.message, errorCode: g.code, retryAfterSec: g.retryAfterSec });
    }

    const job = peekJob(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'job not found' });
    if (job.userId !== owner) {
      return res.status(403).json({ error: '无权生成该作品的分享视频', errorCode: 'FORBIDDEN' });
    }

    const idx = Math.max(0, Number(req.params.index) || 0);
    const song = (job.songs || [])[idx];
    if (!song) return res.status(404).json({ error: 'song not found' });
    const variant = req.body?.variant ?? 'short';
    if (variant !== 'short' && variant !== 'full') {
      return res.status(400).json({ error: '视频版本无效' });
    }
    const full = variant === 'full';
    const audioPublicPath = full ? song.audioUrl : song.short?.audioUrl;
    const durationSec = Number(full ? song.durationSec || song.duration || job.fullDuration : song.short?.durationSec);
    if (!audioPublicPath || (full && (!Number.isFinite(durationSec) || durationSec <= 0 || durationSec > 900))) {
      return res.status(409).json({
        error: full ? '完整音频或歌曲时长尚未就绪' : '高光音频尚未就绪，请稍后再试',
        errorCode: full ? 'FULL_AUDIO_NOT_READY' : 'HIGHLIGHT_NOT_READY',
      });
    }

    const posterDataUrl = String(req.body?.posterDataUrl || '');
    const videoFrames = Array.isArray(req.body?.videoFrames) ? req.body.videoFrames : [];
    const result = await renderShareVideo({
      audioPublicPath,
      variant,
      posterDataUrl,
      videoFrames,
      lyricsComposited: Boolean(req.body?.lyricsComposited),
      clipStartSec: full ? 0 : Number(song.short.startSec) || 0,
      clipDurationSec: durationSec || 23,
      chorusLineSpans: full ? song.lyricLineSpans || [] : song.short.chorusLineSpans || [],
    });

    if (!result.ok) {
      return res.status(500).json({ error: result.error || '分享视频生成失败', errorCode: 'VIDEO_RENDER_FAILED' });
    }

    recordServerEvent('mv_done', job.userId || '', { variant, cached: Boolean(result.cached) });
    // 记到这首歌上：朋友打开分享页看到的就是这段竖版视频；「听整首歌」轮播作者照片（干净照片，不带字）。
    // 记录失败不影响作者拿到视频。
    try {
      const slides = await saveShareSlides(song.audioUrl || audioPublicPath, Array.isArray(req.body?.slides) ? req.body.slides : []);
      recordSongMv(job.jobId, idx, { videoUrl: result.publicPath, variant, durationSec: result.durationSec, slides });
    } catch (e) {
      logWarn('share_mv_record_failed', { jobId: job.jobId, message: String(e?.message || e) });
    }
    return res.json({
      ok: true,
      videoUrl: result.publicPath,
      durationSec: result.durationSec,
      lyricsBurned: result.lyricsBurned,
      cached: result.cached,
      chargedCredits: 0,
    });
  } catch (e) {
    logError('[share-video]', e);
    return res.status(500).json({ error: publicError(e, req), errorCode: 'VIDEO_RENDER_FAILED' });
  }
});

// ───────────────────────── 作品库（P1）─────────────────────────
// 身份沿用账本的 deviceId（H5 阶段无微信身份）；接小程序后换成 openid。
// ⚠️ 与额度账本口径保持一致，避免"作品在 A 身份、额度在 B 身份"的割裂。
/**
 * 轻量接口的限流中间件（guardCheap 是判定函数，包一层变成 express 中间件）。
 * 作品接口免费但可被刷，不设闸会被拿来当免费网盘。
 */
/** 声音预分析每人每天上限（内存计数，按北京时间日期重置；重启清零可以接受）。 */
const analyzeQuota = new Map();
function takeAnalyzeQuota(userId) {
  const limit = Number(process.env.RISK_AUDIO_ANALYZE_PER_USER_DAY) || 30;
  const day = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const key = `${day}:${userId}`;
  const n = analyzeQuota.get(key) || 0;
  if (n >= limit) return false;
  if (analyzeQuota.size > 20000) analyzeQuota.clear();
  analyzeQuota.set(key, n + 1);
  return true;
}

function cheapGuard(rule) {
  return (req, res, next) => {
    const g = guardCheap(clientIp(req), { rule });
    if (!g.allowed) {
      res.setHeader('Retry-After', String(g.retryAfterSec));
      return res.status(429).json({ error: g.message, errorCode: g.code, retryAfterSec: g.retryAfterSec });
    }
    return next();
  };
}

/** 已完成「deviceId 名下旧作品 → 账号」迁移的设备，避免每次请求重复搬 */
const worksMigrated = new Set();

/**
 * 解析作品归属者：deviceId → 账号 userId。
 *
 * ⚠️ 这里有个真实的迁移风险：作品库此前**按 deviceId 存**，直接换成 userId 当主键，
 * 老用户会发现作品全没了 —— 那正是我们要修的问题本身。
 * 所以首次访问时把 deviceId 名下的作品并入账号（按 id 去重，幂等）。
 */
async function migrateLegacyWorks(id, userId) {
  if (userId === id || worksMigrated.has(id)) return;
  try {
    const legacy = await listWorks(id);
    if (legacy.length) {
      const current = await listWorks(userId);
      const seen = new Set(current.map((w) => w.id));
      const todo = legacy.filter((w) => !seen.has(w.id));
      if (todo.length) {
        await upsertWorks(userId, todo);
        console.log(`[works] 迁移 ${todo.length} 个历史作品：${id} → ${userId}`);
      }
    }
    worksMigrated.add(id);
  } catch (e) {
    // 迁移失败不能让接口挂掉 —— 下次请求会重试（幂等）
    logWarn('[works] 历史作品迁移失败，稍后重试：', id, e?.message || e);
  }
}

async function workOwner(req, res) {
  // S0：同样优先认令牌 —— 否则改 deviceId 就能读别人的作品
  const ident = resolveRequestIdentity(req);
  if (ident.via === 'none') {
    res.status(401).json({ error: '需要登录凭据', errorCode: 'UNAUTHORIZED', reason: ident.reason || 'missing_token' });
    return null;
  }
  if (ident.via === 'token') {
    if (ident.deviceId) await migrateLegacyWorks(ident.deviceId, ident.userId);
    return ident.userId;
  }

  const id = String(req.body?.deviceId || req.query?.deviceId || '').trim();
  if (!id) {
    res.status(400).json({ error: '缺少 deviceId' });
    return null;
  }
  if (id.length > 120) {
    res.status(400).json({ error: 'deviceId 过长' });
    return null;
  }
  const r = await resolveUserId(id);
  const userId = r.ok ? r.userId : id;
  await migrateLegacyWorks(id, userId);
  return userId;
}

app.get('/api/v1/works', cheapGuard('works'), async (req, res) => {
  const owner = await workOwner(req, res);
  if (!owner) return;
  try {
    let works = await listWorks(owner);
    // 小程序旧版漏掉了“生成成功后 POST /works”这一步。读取作品页时从服务端
    // 已落盘的成功任务幂等补齐，既修复以后生成的歌，也找回本次发布前已经生成的歌。
    try {
      const persisted = await loadJobs();
      const missing = missingWorksFromJobs(persisted.jobs, owner, works);
      if (missing.length) {
        await upsertWorks(owner, missing);
        works = await listWorks(owner);
        console.log(`[works] 从成功任务补回 ${missing.length} 首作品：${owner}`);
      }
    } catch (e) {
      // 补齐失败时仍返回现有作品；下一次打开本页会再次尝试。
      logWarn('[works] 成功任务补作品失败，稍后重试：', owner, e?.message || e);
    }
    // 成就感：每首歌朋友打开了几次、几位朋友也做了一首（统计失败时全是 0，不影响列表）
    const reach = shareReach(owner);
    works = works.map((w) => ({
      ...w,
      listens: reach.listens[`${w.jobId}:${Number(w.songIndex) === 1 ? 1 : 0}`] || 0,
      made: reach.made[w.jobId] || 0,
    }));
    res.json({ ok: true, works, count: works.length, retentionDays: DEFAULT_RETENTION_DAYS });
  } catch (e) {
    logError('[works/list]', e);
    res.status(500).json({ error: publicError(e, req) });
  }
});

// 客户端推上来的作品只收「打得开」的：演示样例、没有任务号的、任务已不存在的新作品一律不收。
// 否则网页端本地缓存里的旧歌 / 演示歌会混进小程序作品库，点进去就是 job not found。
// 已有的作品照常更新（改名、标星等元数据）。
function acceptableClientWork(owner, w) {
  if (!w || typeof w !== 'object' || !w.id) return false;
  if (String(w.id).startsWith('work-demo-')) return false;
  if (hasWork(owner, w.id)) return true;
  const jobId = String(w.jobId || '');
  return Boolean(jobId && peekJob(jobId));
}

app.post('/api/v1/works', cheapGuard('works'), async (req, res) => {
  const owner = await workOwner(req, res);
  if (!owner) return;
  try {
    const { work, works } = req.body || {};
    if (Array.isArray(works)) {
      const ok = works.filter((w) => acceptableClientWork(owner, w));
      const r = await upsertWorks(owner, ok);
      return res.json({ ...r, skipped: works.length - ok.length });
    }
    if (!work || typeof work !== 'object') {
      return res.status(400).json({ error: '需要 work 对象或 works 数组' });
    }
    if (!acceptableClientWork(owner, work)) {
      return res.status(409).json({ ok: false, error: '这首歌已不在服务器上，不再加入作品库', errorCode: 'WORK_JOB_MISSING' });
    }
    const r = await upsertWork(owner, { ...work, userId: owner });
    res.json(r);
  } catch (e) {
    logError('[works/save]', e);
    res.status(500).json({ error: publicError(e, req) });
  }
});

app.post('/api/v1/works/:id/star', cheapGuard('works'), async (req, res) => {
  const owner = await workOwner(req, res);
  if (!owner) return;
  try {
    const r = await setStar(owner, req.params.id, req.body?.starred !== false);
    if (!r.ok) return res.status(404).json(r);
    res.json(r);
  } catch (e) {
    logError('[works/star]', e);
    res.status(500).json({ error: publicError(e, req) });
  }
});

app.post('/api/v1/works/:id/touch', cheapGuard('works'), async (req, res) => {
  const owner = await workOwner(req, res);
  if (!owner) return;
  try {
    // 播放/打开时刷新「最近访问时间」—— 清理策略看的就是它，常听的歌不会被清掉
    const r = await touchWork(owner, req.params.id);
    res.json(r.ok ? { ok: true } : { ok: false });
  } catch (e) {
    res.status(500).json({ error: publicError(e, req) });
  }
});

// 改名（用户在分享/详情里把 AI 歌名改成自己喜欢的名字）
app.post('/api/v1/works/:id/rename', cheapGuard('works'), async (req, res) => {
  const owner = await workOwner(req, res);
  if (!owner) return;
  try {
    const r = await renameWork(owner, req.params.id, req.body?.title);
    if (!r.ok) return res.status(400).json(r);
    res.json(r);
  } catch (e) {
    logError('[works/rename]', e);
    res.status(500).json({ error: publicError(e, req) });
  }
});

app.delete('/api/v1/works/:id', cheapGuard('works'), async (req, res) => {
  const owner = await workOwner(req, res);
  if (!owner) return;
  try {
    const workId = String(req.params.id || '');
    const work = await getWork(owner, workId);
    if (!work) return res.status(404).json({ ok: false, error: '作品不存在' });

    // 用户主动“删除作品”应优先删除真实音频资产，而不是只把数据库行藏起来。
    // 先查资产索引；兼容旧数据时再从 work.assets 的 publicPath 推导对象 key。
    const indexed = (await listAssetsByWork(workId)).filter((a) => !a.userId || a.userId === owner);
    const keys = new Set(indexed.map((a) => a.key).filter(Boolean));
    for (const a of work.assets || []) {
      const raw = String(a?.publicPath || '');
      if (!raw) continue;
      try {
        const pathname = /^https?:\/\//i.test(raw) ? new URL(raw).pathname : raw;
        const key = publicPathToKey(pathname);
        if (key) keys.add(key);
      } catch { /* 非标准旧地址跳过，索引仍会覆盖主流数据 */ }
    }

    const failed = [];
    for (const key of keys) {
      const d = await deleteObject(key);
      if (!d.ok) {
        failed.push({ key, error: d.error || '删除失败' });
        continue;
      }
      await unregisterAsset(key);
    }
    if (failed.length) {
      logWarn('[works/delete] 资产删除未完成', { owner, workId, failed });
      return res.status(502).json({
        ok: false,
        error: '音频文件删除未完成，请稍后重试',
        errorCode: 'ASSET_DELETE_FAILED',
      });
    }

    // 音频确认删除后保留最小墓碑记录，防重复/便于审计；到期后由清理任务彻底抹除。
    const r = await removeWork(owner, workId, { force: false });
    if (!r.ok) return res.status(404).json(r);
    res.json({ ok: true, deletedAssets: keys.size });
  } catch (e) {
    logError('[works/delete]', e);
    res.status(500).json({ error: publicError(e, req) });
  }
});

// ───────────────────────── 运维：音频清理 ─────────────────────────
// 清理目标只有「可再生的按需产物」（当前是 WAV）：删掉后点下载会自动重新生成，零损失。
// 用户作品的 m4a / mp3 不在这里管 —— 它们归 P3 的资产生命周期 job（标星永久、未标星到期清理）。
const ADMIN_TOKEN = String(process.env.ADMIN_TOKEN || '').trim();
const SWEEP_INTERVAL_HOURS = Number(process.env.AUDIO_SWEEP_INTERVAL_HOURS || 6);

let lastSweep = { ranAt: null, result: null };

async function runSweep({ dryRun = false } = {}) {
  try {
    const result = await sweepAudio({ dryRun });
    lastSweep = { ranAt: new Date().toISOString(), result };
    if (result.deleted > 0 || !result.ok) {
      console.log(
        `[audio-sweep] ${dryRun ? '[dryRun] ' : ''}删除 ${result.deleted} 个文件，回收 ${(result.freedBytes / 1048576).toFixed(2)} MB${result.error ? ` · 错误：${result.error}` : ''}`,
      );
    }
    return result;
  } catch (e) {
    logError('[audio-sweep] 执行失败：', e?.message || e);
    return { ok: false, error: String(e?.message || e) };
  }
}

// 管理接口：未配 ADMIN_TOKEN 时直接禁用（不假装安全）
function requireAdmin(req, res) {
  res.set('Cache-Control', 'no-store');
  if (!ADMIN_TOKEN) {
    res.status(503).json({ error: '未配置 ADMIN_TOKEN，管理接口已禁用', hint: '在 .env 中设置 ADMIN_TOKEN 后重启' });
    return false;
  }
  // 管理令牌只接受请求头，禁止 query token，避免进入访问日志/浏览器历史。
  const got = String(req.get('X-Admin-Token') || '');
  // 常量时间比较：不让响应快慢泄露令牌前缀
  const sameToken = timingSafeEqual(createHash('sha256').update(got).digest(), createHash('sha256').update(ADMIN_TOKEN).digest());
  if (!sameToken) {
    res.status(401).json({ error: '管理令牌无效' });
    return false;
  }
  return true;
}

app.get('/api/v1/admin/audio/stat', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const stat = await statAudioDir();
  res.json({
    ...stat,
    totalMB: Number((stat.totalBytes / 1048576).toFixed(2)),
    byExtMB: Object.fromEntries(
      Object.entries(stat.byExt || {}).map(([k, v]) => [k, Number((v / 1048576).toFixed(2))]),
    ),
    lastSweep,
    config: { sweepIntervalHours: SWEEP_INTERVAL_HOURS },
  });
});

app.post('/api/v1/admin/audio/sweep', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const dryRun = String(req.query.dryRun || '') === '1';
  const result = await runSweep({ dryRun });
  res.json(result);
});

// ── 作品资产：统计与到期清理 ──
app.get('/api/v1/admin/works/stat', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const s = await getWorkStats();
  const usage = await getUsageByUser();
  res.json({
    ...s,
    totalMB: Number(((s.totalBytes || 0) / 1048576).toFixed(2)),
    retentionDays: DEFAULT_RETENTION_DAYS,
    topUsers: usage.slice(0, 10).map((u) => ({ ...u, MB: Number((u.bytes / 1048576).toFixed(2)) })),
    lastWorkSweep,
  });
});

app.post('/api/v1/admin/works/sweep', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const dryRun = String(req.query.dryRun || '') === '1';
  const result = await runWorkSweep({ dryRun });
  res.json(result);
});

// ── 存储桶：当前驱动与容量 ──
app.get('/api/v1/admin/storage', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const info = describeStorage();
  const assets = await getAssetStats();
  res.json({
    ...info,
    assets: {
      ...assets,
      totalMB: Number(((assets.totalBytes || 0) / 1048576).toFixed(2)),
    },
    topUsers: (await getAssetUsageByUser()).slice(0, 10).map((u) => ({
      ...u,
      MB: Number((u.bytes / 1048576).toFixed(2)),
    })),
  });
});

// ── 用户：列表、统计、合并、流水 ──
app.get('/api/v1/admin/users', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const limit = Number(req.query.limit) || 200;
  const users = await listUsers();
  res.json({ ok: true, total: users.length, users: users.slice(0, limit) });
});

app.get('/api/v1/admin/users/stat', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  res.json(await getUserStats());
});

/**
 * 合并账号（换设备/微信登录后发现是同一个人时用）。
 * ⚠️ 幂等由 userStore 保证，重复提交不会把额度搬两次。
 */
app.post('/api/v1/admin/users/merge', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const { fromUserId, toUserId } = req.body || {};
  if (!fromUserId || !toUserId) return res.status(400).json({ error: 'fromUserId / toUserId 必填' });
  const r = await mergeUsers(String(fromUserId), String(toUserId), {
    migrate: async (from, to) => transferAll(from, to),
  });
  res.json(r);
});

app.get('/api/v1/admin/ledger', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const userId = String(req.query.userId || '');
  if (!userId) return res.status(400).json({ error: 'userId 必填' });
  const limit = Number(req.query.limit) || 200;
  res.json({
    ok: true,
    entries: listEntries(userId, { limit }),
    audit: auditBalance(userId),
  });
});

// ── 订单：列表、财务概览、超时清理 ──
app.get('/api/v1/admin/orders', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const limit = Number(req.query.limit) || 200;
  const orders = await listOrders({ userId: req.query.userId, status: req.query.status, limit });
  res.json({ ok: true, total: orders.length, orders });
});

app.get('/api/v1/admin/orders/stat', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const s = await getOrderStats();
  res.json({ ...s, revenueYuan: Number((s.revenueFen / 100).toFixed(2)) });
});

// 后台按钮：先向微信核对，付了的补入账，没付的按原因关闭（和每 10 分钟的定时核对是同一段逻辑）
app.post('/api/v1/admin/orders/sweep', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  res.json(await runOrderReconcile('admin'));
});

// ── 经营分析：总览 / 漏斗 / 渠道广告 / 首页体验 / 留存 / 习惯 / 用户 / 财务 ──
// 口径说明见 docs/数据指标口径-20261225.md；报表只读，不修改任何业务数据。
function analyticsRoute(path, build) {
  app.get(path, async (req, res) => {
    if (!requireAdmin(req, res)) return;
    try {
      res.json(await build(req));
    } catch (e) {
      logError(`[admin/analytics] ${path}`, e);
      res.status(500).json({ error: '报表生成失败，请稍后重试', detail: String(e?.message || e).slice(0, 200) });
    }
  });
}
const daysOf = (req) => Number(req.query.days) || 30;
analyticsRoute('/api/v1/admin/analytics/overview', (req) => reports.overview({ days: daysOf(req) }));
analyticsRoute('/api/v1/admin/analytics/funnel', (req) => reports.funnel({
  days: daysOf(req),
  channel: String(req.query.channel || ''),
  platform: String(req.query.platform || ''),
  cohort: req.query.cohort === 'active' ? 'active' : 'new',
}));
analyticsRoute('/api/v1/admin/analytics/channels', (req) => reports.channels({ days: daysOf(req) }));
analyticsRoute('/api/v1/admin/analytics/home', (req) => reports.home({ days: daysOf(req) }));
analyticsRoute('/api/v1/admin/analytics/retention', (req) => reports.retention({ weeks: Number(req.query.weeks) || 8 }));
analyticsRoute('/api/v1/admin/analytics/habits', (req) => reports.habits({ days: daysOf(req) }));
analyticsRoute('/api/v1/admin/analytics/quality', (req) => reports.quality({ days: daysOf(req) }));
analyticsRoute('/api/v1/admin/analytics/viral', (req) => reports.viral({ days: daysOf(req) }));
analyticsRoute('/api/v1/admin/analytics/finance', (req) => reports.finance({ days: daysOf(req) }));
analyticsRoute('/api/v1/admin/analytics/web', (req) => reports.webFunnel({ days: daysOf(req) }));
analyticsRoute('/api/v1/admin/analytics/users', (req) => reports.userList({
  q: String(req.query.q || '').slice(0, 60),
  platform: String(req.query.platform || ''),
  channel: String(req.query.channel || ''),
  segment: String(req.query.segment || ''),
  sort: String(req.query.sort || 'lastActive'),
  limit: Number(req.query.limit) || 50,
  offset: Number(req.query.offset) || 0,
  days: daysOf(req),
}));
analyticsRoute('/api/v1/admin/analytics/user/:id', (req) => reports.userDetail(String(req.params.id || '')));

app.get('/api/v1/admin/analytics/ad-conversions.csv', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  try {
    const csv = await reports.adConversionsCsv({ days: daysOf(req) });
    res.set('Content-Disposition', `attachment; filename="ad-conversions-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.type('text/csv; charset=utf-8').send(`﻿${csv}`);
  } catch (e) {
    logError('[admin/ad-conversions]', e);
    res.status(500).json({ error: '导出失败' });
  }
});

// 广告花费：投放平台的消耗由运营每天录入（以后接腾讯广告 Marketing API 可自动同步）
app.get('/api/v1/admin/ads/spend', (req, res) => {
  if (!requireAdmin(req, res)) return;
  res.json({ ok: true, rows: listAdSpend({ fromDay: String(req.query.from || '0000-00-00'), toDay: String(req.query.to || '9999-99-99') }) });
});
app.post('/api/v1/admin/ads/spend', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const r = upsertAdSpend(req.body || {});
  if (!r.ok) return res.status(400).json(r);
  res.json(r);
});
app.post('/api/v1/admin/ads/spend/delete', (req, res) => {
  if (!requireAdmin(req, res)) return;
  res.json(deleteAdSpend(req.body?.id));
});

// ── 资产：容量统计与对账 ──
app.get('/api/v1/admin/assets/stat', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const s = await getAssetStats();
  res.json({ ...s, totalMB: Number(((s.totalBytes || 0) / 1048576).toFixed(2)) });
});

/**
 * 资产对账：索引 vs 桶内实际对象。
 * 孤儿（桶有索引无）→ 可安全清理；幽灵（索引有桶无）→ 用户点播放会 404，必须报警。
 */
app.get('/api/v1/admin/assets/reconcile', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const { listLocalObjects } = await import('./server/store/objectStore.js');
  res.json(await reconcile(async () => listLocalObjects()));
});

// ── API 注册表：增删改查 + 启停 + 从代码同步 ──
app.get('/api/v1/admin/apis', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  res.json({ ok: true, apis: await listApis(), stats: await getRegistryStats() });
});

app.post('/api/v1/admin/apis', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const r = await createApi(req.body || {});
  res.status(r.ok ? 201 : 400).json(r);
});

app.post('/api/v1/admin/apis/update', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const { id, ...patch } = req.body || {};
  if (!id) return res.status(400).json({ error: 'id 必填' });
  res.json(await updateApi(String(id), patch));
});

app.post('/api/v1/admin/apis/delete', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const { id } = req.body || {};
  if (!id) return res.status(400).json({ error: 'id 必填' });
  res.json(await removeApi(String(id)));
});

app.post('/api/v1/admin/apis/enable', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const { id, enabled } = req.body || {};
  if (!id) return res.status(400).json({ error: 'id 必填' });
  const r = await setEnabled(String(id), enabled !== false);
  apiRegistryCacheClear();
  res.json(r);
});

app.post('/api/v1/admin/apis/sync', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  res.json(await syncFromApp(app));
});

/**
 * 作品到期清理：未标星作品超过保留期 → 删音频、留元数据（用户仍看得到自己创作过什么）。
 * 标星作品永久保留。
 */
const WORK_SWEEP_INTERVAL_HOURS = Number(process.env.WORK_SWEEP_INTERVAL_HOURS || 24);
let lastWorkSweep = { ranAt: null, result: null };

async function runWorkSweep({ dryRun = false } = {}) {
  try {
    const result = await sweepExpiredWorks({
      dryRun,
      retentionDays: DEFAULT_RETENTION_DAYS,
      removeFile: async (publicPath) => {
        try {
          // ⚠️ 走对象存储层而不是直接 unlink 本地文件 ——
          //    COS 驱动下本地根本没有文件，unlink 会失败并让清理永远不生效。
          const key = publicPathToKey(publicPath);
          const r = await deleteObject(key);
          if (r.ok) await unregisterAsset(key);
          return r.ok;
        } catch (e) {
          logWarn('[work-sweep] 删除音频失败：', publicPath, e?.message || e);
          return false;
        }
      },
    });
    lastWorkSweep = { ranAt: new Date().toISOString(), result };
    if (result.archived > 0 || !result.ok) {
      console.log(
        `[work-sweep] ${dryRun ? '[dryRun] ' : ''}归档 ${result.archived} 个作品，回收 ${(result.freedBytes / 1048576).toFixed(2)} MB${result.error ? ` · 错误：${result.error}` : ''}`,
      );
    }
    return result;
  } catch (e) {
    logError('[work-sweep] 执行失败：', e?.message || e);
    return { ok: false, error: String(e?.message || e) };
  }
}

const PORT = Number(process.env.PORT || 8787);

// 生产环境的身份隔离是硬底线：宁可启动失败，也不能退回客户端自报 deviceId。
if (IS_PROD) {
  const sessionState = describeSession();
  const critical = [];
  if (!sessionState.configured) critical.push('SESSION_SECRET 未配置');
  if (sessionState.mode !== 'required') critical.push(`AUTH_MODE=${sessionState.mode}（必须 required）`);
  if (canIssueDeviceSession()) critical.push('ALLOW_DEVICE_SESSION 不得开启');
  if (allowLegacyDeviceMigration()) critical.push('ALLOW_LEGACY_DEVICE_MIGRATION 不得开启');
  if (String(process.env.ALLOW_INTERNAL_CREDIT || '0') === '1') critical.push('ALLOW_INTERNAL_CREDIT 不得开启');
  if (String(process.env.ALLOW_INTERNAL_CONSUME || '0') === '1') critical.push('ALLOW_INTERNAL_CONSUME 不得开启');
  if (critical.length) {
    throw new Error('[production security gate] ' + critical.join('；'));
  }
}

// ---------------------------------------------------------------
// S3 · Worker 接入
//
// WORKER_MODE=inline（默认）：本进程内起 worker 循环 —— 单机部署与历史行为一致，
//   好处是 API 进程不再亲自跑流水线：请求线程再也不会被几分钟的出歌流程拖住。
// WORKER_MODE=external：本进程只当 API（只入队 + 读状态），
//   流水线交给独立进程 `node server/worker.js`，于是**重启/发版不再打断正在生成的歌**，
//   API 也能按 CPU 扩多个副本（任务表不再长在每个进程的内存里）。
// ---------------------------------------------------------------
const WORKER_MODE = String(process.env.WORKER_MODE || 'inline').trim().toLowerCase();
let workerHandle = null;
if (WORKER_MODE !== 'external') {
  void import('./server/worker.js')
    .then((m) => m.startWorker())
    .then((h) => {
      workerHandle = h;
      console.log(`[worker] 进程内 worker 已启动: ${h.workerId}`);
    })
    .catch((e) => logError('[worker] 启动失败（流水线不会推进，请检查 queue 权限）：', e?.message || e));

}

const httpServer = app.listen(PORT, () => {
  console.log(`[哼两句成歌] 后端已启动: http://127.0.0.1:${PORT}`);
  if (WORKER_MODE === 'external') {
    console.log('[worker] API 以 external 模式运行：流水线由独立 worker 进程负责（node server/worker.js）');
  }

  // 启动时把代码里真实存在的路由同步进 API 注册表 —— 后台刷新就能看到全部接口，
  // 不会和代码脱节（新增接口自动出现，删除的标记为失联）。
  syncFromApp(app)
    .then((r) => {
      if (r.ok) console.log(`[api-registry] 同步 ${r.discovered} 个路由，新增 ${r.added}，失联 ${r.stale}`);
      else logWarn(`[api-registry] 同步跳过：${r.error}`);
    })
    .catch((e) => logWarn('[api-registry] 同步失败：', e?.message || e));

  // 超时未付订单：每 10 分钟向微信核对一次（付了补入账，没付按原因关闭）。ORDER_RECONCILE_MINUTES=0 关闭。
  const RECONCILE_MIN = Number(process.env.ORDER_RECONCILE_MINUTES ?? 10);
  if (RECONCILE_MIN > 0) {
    const first = setTimeout(() => void runOrderReconcile('startup'), 60 * 1000);
    first.unref?.();
    const t = setInterval(() => void runOrderReconcile('timer'), RECONCILE_MIN * 60 * 1000);
    t.unref?.();
    console.log(`[order-reconcile] 已启用，每 ${RECONCILE_MIN} 分钟核对一次超时未付订单`);
  }

  // 启动先跑一次（清历史残留），之后定时清。定时器 unref，不阻止进程退出。
  runSweep().then(() => {
    runWorkSweep().then(() => {
      if (WORK_SWEEP_INTERVAL_HOURS > 0) {
        const t = setInterval(() => runWorkSweep(), WORK_SWEEP_INTERVAL_HOURS * 3600 * 1000);
        t.unref?.();
        console.log(`[work-sweep] 已启用，每 ${WORK_SWEEP_INTERVAL_HOURS} 小时清理一次到期作品（保留期 ${DEFAULT_RETENTION_DAYS} 天，标星豁免）`);
      } else {
        console.log('[work-sweep] 已禁用（WORK_SWEEP_INTERVAL_HOURS=0）');
      }
    });
    if (SWEEP_INTERVAL_HOURS > 0) {
      const timer = setInterval(() => runSweep(), SWEEP_INTERVAL_HOURS * 3600 * 1000);
      timer.unref?.();
      console.log(`[audio-sweep] 已启用，每 ${SWEEP_INTERVAL_HOURS} 小时清理一次过期 WAV`);
    } else {
      console.log('[audio-sweep] 已禁用（AUDIO_SWEEP_INTERVAL_HOURS=0）');
    }
  });

  // 记录保留期：审计 180 天、举报 3 年、风控 90 天、统计明细 365 天（全时段统计要用的事件永久保留）
  const runRetention = async () => {
    try {
      const { pruneSafetyLogs } = await import('./server/safety/index.js');
      const { pruneRiskLog } = await import('./server/security/rateLimit.js');
      const { pruneEvents } = await import('./server/store/analyticsStore.js');
      const safety = pruneSafetyLogs({ auditDays: retentionDays('SAFETY_AUDIT_RETENTION_DAYS', 180), reportDays: retentionDays('REPORT_RETENTION_DAYS', 1095) });
      const risk = pruneRiskLog(retentionDays('RISK_LOG_RETENTION_DAYS', 90));
      const events = pruneEvents(retentionDays('ANALYTICS_RETENTION_DAYS', 365));
      const removed = safety.audit.removed + safety.reports.removed + risk.removed + events.removed;
      if (removed) console.log(`[retention] 清理过期记录 ${removed} 条（审计 ${safety.audit.removed}、举报 ${safety.reports.removed}、风控 ${risk.removed}、统计 ${events.removed}）`);
    } catch (e) {
      logWarn('[retention] 执行失败：', e?.message || e);
    }
  };
  void runRetention();
  const retentionTimer = setInterval(runRetention, 24 * 3600 * 1000);
  retentionTimer.unref?.();

  // 上传了却没生成的录音：超过 UPLOAD_TTL_HOURS（默认 6 小时）就删。这是用户原声，不能一直留着。
  const UPLOAD_SWEEP_MIN = Number(process.env.UPLOAD_SWEEP_MINUTES ?? 60);
  if (UPLOAD_SWEEP_MIN > 0) {
    const runUploadSweep = () => sweepUploads()
      .then((r) => { if (r.removed) console.log(`[upload-sweep] 删除 ${r.removed} 个过期上传录音，回收 ${(r.bytes / 1048576).toFixed(2)} MB`); })
      .catch((e) => logWarn('[upload-sweep] 执行失败：', e?.message || e));
    void runUploadSweep();
    const t = setInterval(runUploadSweep, UPLOAD_SWEEP_MIN * 60 * 1000);
    t.unref?.();
    console.log(`[upload-sweep] 已启用，每 ${UPLOAD_SWEEP_MIN} 分钟清理一次未使用的上传录音`);
  }
});

// 优雅停机：pm2 reload 先发 SIGTERM，8 秒后还没退就强杀。
// 这里停 worker（手里的任务放回队列）、不再接新连接、关掉空闲连接，最多等 5 秒就退出。
process.on('unhandledRejection', (e) => logError('unhandled_rejection', { message: String(e?.message || e), stack: e?.stack }));
process.on('uncaughtException', (e) => {
  logError('uncaught_exception', { message: String(e?.message || e), stack: e?.stack });
  process.exit(1);
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[shutdown] 收到 ${signal}，开始优雅停机`);
  try { workerHandle?.stop(); } catch { /* ignore */ }
  const force = setTimeout(() => process.exit(0), Number(process.env.SHUTDOWN_GRACE_MS || 5000));
  force.unref?.();
  httpServer.close(() => process.exit(0));
  httpServer.closeIdleConnections?.();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
