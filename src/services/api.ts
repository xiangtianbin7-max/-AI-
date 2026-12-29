/**
 * 后端 API 客户端
 *
 * 后端（server.js，默认 8787）承载三段式流水线：
 *   上传录音 → 声音理解(Qwen-Omni) → 歌词扩写(DeepSeek) → SUNO 出歌 → 转存音频
 *
 * 约定：
 *   - 默认走同源相对路径（开发/预览由 vite proxy 转发到 8787，详见 vite.config.ts）
 *   - 正式构建固定同源；仅开发模式允许用 window.__HUM2SONG_API_BASE__ / localStorage 覆盖
 *   - 正式构建任何真实生成失败都明确报错，不返回模拟作品
 */

import { AudioAnalysis, StylePrompt } from '../types';

/** 录音时长：允许 5–30s；8–15s 是最佳采样区间。 */
export const MIN_RECORD_SEC = 5;
export const MAX_RECORD_SEC = 30;
export const IDEAL_RECORD_MIN_SEC = 8;
export const IDEAL_RECORD_MAX_SEC = 15;

export interface BackendShortClip {
  ok?: boolean;
  /** 裁剪起点（秒，相对完整版） */
  startSec: number;
  /** 高光分享版裁剪时长（秒，默认 15–28；完整副歌边界优先） */
  durationSec: number;
  /** 短歌在线播放地址 */
  audioUrl?: string;
  /** 短歌 MP3 下载地址 */
  mp3Url?: string;
  mp3Error?: string;
  error?: string;
}

export interface BackendSong {
  index: number;
  taskId: string;
  status: 'pending' | 'processing' | 'success' | 'failed';
  title?: string;
  coverUrl?: string;
  duration?: number;
  customId?: string;
  /** 转存后的相对地址，如 /audio/job_xxx_0.m4a（完整版） */
  audioUrl?: string;
  /** ffmpeg 转出的真 MP3 相对地址（完整版） */
  mp3Url?: string;
  mp3Error?: string;
  mime?: string;
  stored?: boolean;
  remoteUrl?: string;
  error?: string;
  /** 高光分享版：本地从完整版按同步歌词/副歌定位裁出的短片段，不额外消费 */
  short?: BackendShortClip;
}

export interface BackendJob {
  jobId: string;
  status: 'processing' | 'pending' | 'success' | 'failed' | 'rejected';
  /** analyze | lyrics | submit | generating | done | rejected */
  stage: string;
  analysis?: AudioAnalysis;
  lyrics?: string;
  stylePrompt?: StylePrompt;
  sunoTaskIds?: string[];
  songs?: BackendSong[];
  audioUrl?: string;
  error?: string;
  /** 机器可读的错误码，如 INPUT_TEXT_BLOCKED / OUTPUT_LYRICS_BLOCKED */
  errorCode?: string;
  /** 内容安全结论（扁平字段，前端直接用，免去嵌套判空） */
  moderationStatus?: ModerationStatus;
  moderation?: { status?: ModerationStatus; reason?: string; checks?: unknown[] };
  /** 内容安全拦截明细（命中分类 / 命中词 / 追踪号 / 是否重试过） */
  safety?: {
    scene?: string;
    action?: string;
    categories?: string[];
    hits?: string[];
    provider?: string;
    traceId?: string;
    notes?: string[];
    retried?: boolean;
    retryPassed?: boolean;
    retryError?: string;
  };
}

export type ModerationStatus = 'approved' | 'pending' | 'rejected';

/**
 * R3 · 被限流时抛出的错误（带 errorCode 与建议等待秒数）。
 * 单独成类是为了让调用方能**区分**「限流」和「生成失败」——
 * 限流不该走到失败分支，更不该扣额度。
 */
export class RateLimitError extends Error {
  errorCode: string;
  retryAfterSec: number;
  constructor(message: string, errorCode = 'RATE_LIMITED', retryAfterSec = 0) {
    super(message);
    this.name = 'RateLimitError';
    this.errorCode = errorCode;
    this.retryAfterSec = retryAfterSec;
  }
}

/**
 * P0 · 服务端额度账本：创作额度不足时抛出的错误。
 * 权威余额在服务端（/api/generate 返回 402），前端改 localStorage 无法绕过。
 */
export class InsufficientCreditsError extends Error {
  errorCode = 'INSUFFICIENT_CREDITS';
  remaining: number;
  constructor(message: string, remaining = 0) {
    super(message);
    this.name = 'InsufficientCreditsError';
    this.remaining = remaining;
  }
}

/**
 * S0 · 幂等命中「进行中」：同一把钥匙的上一单还在跑。
 * 不是失败 —— 调用方应拿 jobId 继续轮询，而不是重新提交（重新提交会再扣一次）。
 */
export class IdempotentInFlightError extends Error {
  errorCode = 'IDEMPOTENT_IN_FLIGHT';
  jobId: string;
  constructor(jobId = '') {
    super('同一请求正在处理中');
    this.name = 'IdempotentInFlightError';
    this.jobId = jobId;
  }
}

/** 服务端额度账本返回结构（/api/account） */
export interface ServerAccount {
  deviceId: string;
  trialAvailable: boolean;
  paidBalance: number;
  totalGenerated: number;
  remaining: number;
}

/** 额度相关文案（单一事实来源） */
export const CREDITS_COPY = {
  insufficient: '创作额度不足，请前往「创作额度」页购买',
};

/** 风控相关文案（单一事实来源） */
export const RATE_LIMIT_COPY = {
  title: '操作过于频繁',
  retryIn: (sec: number) => (sec > 0 ? `请 ${sec} 秒后再试` : '请稍后再试'),
  daily: '今日提交次数已达上限，请明天再试',
  anomaly: '当前网络环境异常，已暂时限制提交',
};

/**
 * R3 · 设备标识（风控按设备维度计频）。
 * 首次访问生成并落在 localStorage：换设备/清缓存会变成新设备号，属预期行为。
 */
export function deviceId(): string {
  const KEY = 'hum2song_device_id';
  try {
    let v = localStorage.getItem(KEY);
    if (!v) {
      const c = globalThis.crypto as Crypto | undefined;
      const rnd = c?.randomUUID ? c.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      v = `d_${rnd}`;
      localStorage.setItem(KEY, v);
    }
    return v;
  } catch {
    return 'd_unknown';
  }
}

/**
 * S0 · 会话令牌：把身份从「URL 里的 deviceId」换成「服务端签发的凭证」。
 *
 * ⚠️ 为什么：deviceId 是客户端随便填的字符串，改一下就能读别人的作品、花别人的额度。
 * 令牌由服务端 HMAC 签名，客户端造不出来；且放在 Authorization 头里，不会被 Nginx 日志记录。
 *
 * 生产 AUTH_MODE=required 时不允许 deviceId 匿名签票；网页版正式创作需要另接可信登录身份。
 */
const SESSION_TOKEN_KEY = 'hum2song_session_token';

export function getSessionToken(): string {
  try {
    return localStorage.getItem(SESSION_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setSessionToken(token: string): void {
  try {
    if (token) localStorage.setItem(SESSION_TOKEN_KEY, token);
    else localStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {
    /* 隐私模式下写不进就算了，退化到 deviceId 模式 */
  }
}

/** 给所有请求头套上令牌（没有令牌就原样返回，兼容 optional 模式） */
export function authHeaders(init: Record<string, string> = {}): Record<string, string> {
  const tk = getSessionToken();
  return tk ? { ...init, Authorization: `Bearer ${tk}` } : init;
}

/**
 * 开发/兼容模式可用 deviceId 换票；生产 required 会拒绝匿名换票。失败返回空串，由调用方显示真实不可用状态。
 * 调用时机：冷启动探测到后端可用之后。
 */
export async function ensureSession(): Promise<string> {
  const existing = getSessionToken();
  if (existing) return existing;
  // 正式网页不再新建匿名账号：要创作 / 购买先扫码登录（见 webLogin.ts）。只有本地开发仍用 deviceId 换票。
  if (!import.meta.env.DEV) return '';
  try {
    const t = withTimeout(8000);
    const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/session`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(
        import.meta.env.DEV
          ? { deviceId: deviceId() }
          : { channel: 'web' }
      ),
      signal: t.signal,
    });
    t.done();
    if (!res.ok) return '';
    const data = (await res.json()) as { token?: string };
    if (data?.token) {
      setSessionToken(data.token);
      return data.token;
    }
  } catch {
    /* 拿不到票就继续用 deviceId */
  }
  return '';
}

/** 举报原因（与后端 REPORT_REASONS 一致，改这里要同步改 server/safety/index.js） */
export const REPORT_REASONS = [
  '色情低俗',
  '暴力血腥',
  '赌博诈骗',
  '涉未成年人不良内容',
  '侮辱谩骂',
  '侵犯我的权益',
  '其他违规内容',
] as const;

/**
 * 内容安全相关文案 —— **单一事实来源**，禁止各页面硬编码。
 * 合规相关的措辞要能统一审查，散落在各页面就会改漏。
 */
export const SAFETY_COPY = {
  reportEntry: '举报',
  reportTitle: '举报违规内容',
  reportSubtitle: '我们将在 24 小时内处理，并视情况下架内容',
  reportPlaceholder: '补充说明（选填）',
  reportSubmitted: (ticketId: string) => `已受理，受理单号 ${ticketId}`,
  reportFailed: '提交失败，请稍后重试',
  rejectedTitle: '内容未通过安全检测',
  rejectedRefund: '本次不计入额度，可修改后重试',
};

/**
 * 提交举报。后端落 logs/reports.ndjson 并返回受理单号 —— 满足深度合成类目的
 * 「建立违法和不良信息处置机制」要求。
 */
export async function reportContent(params: {
  workId?: string;
  jobId?: string;
  reason: string;
  detail?: string;
  userId?: string;
  contact?: string;
}): Promise<{ ok: boolean; ticketId?: string; message: string }> {
  try {
    const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/report`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(params),
    });
    if (!res.ok) return { ok: false, message: SAFETY_COPY.reportFailed };
    const data = await res.json();
    return { ok: true, ticketId: data?.ticketId, message: SAFETY_COPY.reportSubmitted(String(data?.ticketId || '')) };
  } catch {
    return { ok: false, message: SAFETY_COPY.reportFailed };
  }
}

/** 提交前文本预检（可选）：把明显违规的输入挡在生成之前，省一轮调用 */
export async function precheckText(text: string): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/safety/check`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ text, scene: 'manual:precheck' }),
    });
    if (!res.ok) return { ok: true, message: '' };
    const data = await res.json();
    return { ok: data?.action !== 'block', message: String(data?.message || '') };
  } catch {
    // 预检失败不阻断：真正的把关在后端流水线里
    return { ok: true, message: '' };
  }
}

export interface GenerationKnobs {
  style?: string;
  rhythm?: string;
  vocal?: string;
  /** 单个描述（手机端）或多个乐器（网页端高级选项，最多 4 个） */
  instruments?: string | string[];
  structureMood?: string;
  durationSec?: number;
  tags?: string;
  title?: string;
  negativeTags?: string;
  vocalGender?: 'm' | 'f';
  /** true = 纯伴奏（无 AI 人声） */
  makeInstrumental?: boolean;
  /** 旋钮刻度 id：服务端按 id 挑配方（曲风 8 档、情绪 8 档、配器 8 档） */
  styleId?: string;
  moodId?: string;
  trackId?: string;
  /** 用户明确选过的维度（style / mood / track），只有这些进出歌标签 */
  chosen?: string[];
  /** 网页端专业面板已开启（统计用） */
  pro?: boolean;
  /** 网页端高级选项：风格贴合度 / 贴合原声，0–1 */
  sliders?: { style_weight?: number; audio_weight?: number };
}

/**
 * API 版本前缀 —— 客户端必须显式带版本。
 *
 * ⚠️ 为什么：小程序旧版本无法强制更新。没有版本前缀，将来任何不兼容变更都会
 *    直接把线上老客户端改崩。钉死 /api/v1 后，未来的破坏性变更进 /api/v2，
 *    老客户端继续调 v1 不受影响。
 *    后端仍保留未带版本的 /api/* 别名（内部重写到 v1），旧客户端零改动。
 */
export const API_VERSION_PREFIX = '/api/v1';

export function apiBase(): string {
  // 生产固定同源，避免 Session Token 被动态 API Base 带往非可信域名。
  if (!import.meta.env.DEV) return '';
  try {
    const g = (globalThis as unknown as { __HUM2SONG_API_BASE__?: string }).__HUM2SONG_API_BASE__;
    if (typeof g === 'string' && g) return g.replace(/\/+$/, '');
  } catch {
    /* ignore */
  }
  try {
    const ls = localStorage.getItem('hum2song_api_base');
    if (ls) return ls.replace(/\/+$/, '');
  } catch {
    /* ignore */
  }
  return '';
}

/** 把后端返回的相对音频地址补成可直接给 <audio> 用的地址 */
export function resolveAudioUrl(url?: string): string {
  if (!url) return '';
  if (/^https?:\/\//i.test(url) || url.startsWith('blob:') || url.startsWith('data:')) return url;
  return apiBase() + (url.startsWith('/') ? url : `/${url}`);
}

/** 时长策略（与后端 pipeline.js 保持一致） */
export const FULL_SONG_MIN_SEC = 150; // 2:30
export const FULL_SONG_MAX_SEC = 210; // 3:30
export const FULL_SONG_DEFAULT_SEC = 180; // 3:00
export const SHORT_MIN_SEC = 15;
export const SHORT_MAX_SEC = 28;

export type AudioDownloadFormat = 'mp3' | 'wav' | 'm4a';
export type AudioVariant = 'full' | 'short';

/**
 * R11：WAV 只对短歌版开放。
 * WAV 是未压缩 PCM —— 整曲 3 分钟约 30MB，移动端（尤其微信内）下载体验很差；
 * 高光分享版约 15–28s，WAV 体积显著下降；完整版一律给 MP3。
 * 后端 server.js 的 WAV_ALLOWED_VARIANTS 与此保持一致。
 */
export const WAV_VARIANTS: AudioVariant[] = ['short'];
export const wavAllowedFor = (variant: AudioVariant): boolean => WAV_VARIANTS.includes(variant);
export const WAV_FULL_HINT = '完整版约 30MB，WAV 仅对短歌版开放';

/**
 * 构造后端下载地址（走 /api/v1 版本前缀）。
 * 音频：/api/v1/download/:jobId/:index?kind=audio&variant=full|short&format=mp3|wav
 * 歌词：/api/v1/download/:jobId/:index?kind=lyrics
 */
export function buildDownloadUrl(params: {
  jobId: string;
  index: number;
  kind?: 'audio' | 'lyrics';
  variant?: AudioVariant;
  format?: AudioDownloadFormat;
}): string {
  const q = new URLSearchParams();
  q.set('kind', params.kind || 'audio');
  if ((params.kind || 'audio') === 'audio') {
    q.set('variant', params.variant || 'full');
    q.set('format', params.format || 'mp3');
  }
  return `${apiBase()}${API_VERSION_PREFIX}/download/${encodeURIComponent(params.jobId)}/${params.index}?${q.toString()}`;
}

/**
 * 触发受保护文件下载（fetch + Session → blob → a.click）。
 * 不用 window.open 兜底：新标签页无法携带 Bearer Token。
 */
export async function downloadFile(url: string, filename: string): Promise<{ ok: boolean; method: 'blob' | 'failed' }> {
  try {
    const res = await fetch(url, { headers: authHeaders() });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 4000);
    return { ok: true, method: 'blob' };
  } catch {
    return { ok: false, method: 'failed' };
  }
}

function withTimeout(ms: number): { signal: AbortSignal; done: () => void } {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  return { signal: ctl.signal, done: () => clearTimeout(timer) };
}

export interface BackendHealth {
  ok: boolean;
  providers?: Record<string, boolean>;
  models?: Record<string, string>;
  songModel?: Record<string, unknown>;
  safety?: Record<string, unknown>;
  persistence?: Record<string, unknown>;
  risk?: Record<string, unknown>;
  ffmpeg?: { usable?: boolean; source?: string };
  duration?: {
    full?: number[];
    fullDefault?: number;
    short?: number[];
    policy?: string;
    shortAnchor?: Record<string, unknown>;
    wavPolicy?: Record<string, unknown>;
  };
}

/** 后端健康与真实运行配置。只返回服务端公开的状态，不包含任何密钥。 */
export async function fetchBackendHealth(timeoutMs = 5000): Promise<BackendHealth> {
  const t = withTimeout(timeoutMs);
  try {
    const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/health`, { signal: t.signal });
    if (!res.ok) return { ok: false };
    const data = await res.json();
    return {
      ok: Boolean(data?.ok),
      providers: data?.providers,
      models: data?.models,
      songModel: data?.songModel,
      safety: data?.safety,
      persistence: data?.persistence,
      risk: data?.risk,
      ffmpeg: data?.ffmpeg,
      duration: data?.duration,
    };
  } catch {
    return { ok: false };
  } finally {
    t.done();
  }
}

/** 轻量探活，供普通页面判断是否接入真实后端。 */
export async function probeBackend(
  timeoutMs = 3000
): Promise<{ ok: boolean; providers?: Record<string, boolean>; models?: Record<string, string> }> {
  const health = await fetchBackendHealth(timeoutMs);
  return { ok: health.ok, providers: health.providers, models: health.models };
}

export interface ShareVideoResult {
  ok: boolean;
  videoUrl: string;
  durationSec: number;
  lyricsBurned: boolean;
  chargedCredits: number;
}

/** 程序化生成真实 9:16 MP4：不调用视频生成模型，也不扣音乐创作额度。 */
export async function renderShareVideo(params: {
  jobId: string;
  index: number;
  posterDataUrl: string;
}): Promise<ShareVideoResult> {
  await ensureSession();
  const res = await fetch(
    `${apiBase()}${API_VERSION_PREFIX}/video/${encodeURIComponent(params.jobId)}/${Math.max(0, params.index || 0)}`,
    {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ posterDataUrl: params.posterDataUrl }),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || `分享视频生成失败 HTTP ${res.status}`);
  }
  return {
    ok: true,
    videoUrl: resolveAudioUrl(data.videoUrl),
    durationSec: Number(data.durationSec) || 0,
    lyricsBurned: Boolean(data.lyricsBurned),
    chargedCredits: Number(data.chargedCredits) || 0,
  };
}

/** Blob → 纯 base64（不带 data URL 前缀） */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('读取录音失败'));
    reader.readAsDataURL(blob);
  });
}


export interface AudioAnalysisPreview {
  ok: boolean;
  analysis: AudioAnalysis;
  analysisTicket: string;
  moderationStatus?: ModerationStatus;
}

/**
 * 录音结束后的真实声音预分析。
 * 返回服务端签名票据；正式生成时带回票据即可复用这次 Qwen 结果，不重复调用。
 */
export async function analyzeRecording(params: {
  audioBlob: Blob;
  mimeType?: string;
  userId?: string;
}): Promise<AudioAnalysisPreview> {
  const audio = await blobToBase64(params.audioBlob);
  const t = withTimeout(30000);
  try {
    const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/audio/analyze`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        audio,
        mimeType: params.mimeType || params.audioBlob.type || 'audio/webm',
        deviceId: deviceId(),
        userId: params.userId,
      }),
      signal: t.signal,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}) as Record<string, unknown>);
      throw new Error(String((data as { error?: string })?.error || `声音分析失败 HTTP ${res.status}`));
    }
    return (await res.json()) as AudioAnalysisPreview;
  } finally {
    t.done();
  }
}

/**
 * 提交生成任务。
 * 后端会立刻返回 jobId（流水线在服务端异步推进），随后用 pollJob 轮询。
 */
export async function startGeneration(params: {
  audioBlob: Blob;
  mimeType?: string;
  knobs?: GenerationKnobs;
  /** R3：带上用户标识，后端据此做设备/IP 维度风控 */
  userId?: string;
  /**
   * S0 · 幂等键：同一次创作（含重试）必须复用同一把钥匙。
   * ⚠️ 没有它，后端每次都生成新 jobId → 连点两下就扣两次额度。
   */
  idempotencyKey?: string;
  /** 录音结束后的服务端签名分析票据；有效时后端复用声音理解结果 */
  analysisTicket?: string;
}): Promise<BackendJob> {
  const audio = await blobToBase64(params.audioBlob);
  const t = withTimeout(30000);
  try {
    const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/generate`, {
      method: 'POST',
      headers: authHeaders({
        'Content-Type': 'application/json',
        ...(params.idempotencyKey ? { 'Idempotency-Key': params.idempotencyKey } : {}),
      }),
      body: JSON.stringify({
        audio,
        mimeType: params.mimeType || params.audioBlob.type || 'audio/webm',
        knobs: params.knobs || {},
        // R3：设备号 + 用户号一起上送；后端优先用设备号做滑动窗口计数
        deviceId: deviceId(),
        userId: params.userId,
        analysisTicket: params.analysisTicket,
      }),
      signal: t.signal,
    });
    if (res.status === 429) {
      // 限流：单独抛，让调用方走「提示等待」而不是「生成失败」
      const data = await res.json().catch(() => ({}) as Record<string, unknown>);
      const code = String((data as { errorCode?: string })?.errorCode || 'RATE_LIMITED');
      const msg = String((data as { error?: string })?.error || RATE_LIMIT_COPY.title);
      const retry = Number((data as { retryAfterSec?: number })?.retryAfterSec) || 0;
      throw new RateLimitError(msg, code, retry);
    }
    if (res.status === 402) {
      // P0 · 额度不足：单独抛，调用方走「引导购买」而不是「生成失败」
      const data = await res.json().catch(() => ({}) as Record<string, unknown>);
      const msg = String((data as { error?: string })?.error || CREDITS_COPY.insufficient);
      const remaining = Number((data as { remaining?: number })?.remaining) || 0;
      throw new InsufficientCreditsError(msg, remaining);
    }
    if (res.status === 409) {
      // S0 · 幂等命中「进行中」：说明上一次提交还在跑，不该再开一单 —— 交给调用方去轮询原 job
      const data = await res.json().catch(() => ({}) as Record<string, unknown>);
      throw new IdempotentInFlightError(String((data as { jobId?: string })?.jobId || ''));
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`提交失败 HTTP ${res.status}${text ? ` - ${text.slice(0, 160)}` : ''}`);
    }
    return (await res.json()) as BackendJob;
  } finally {
    t.done();
  }
}

/** P0 · 拉取服务端额度余额（权威来源，前端不再信任 localStorage） */
export async function fetchAccount(deviceIdValue?: string): Promise<ServerAccount> {
  const id = deviceIdValue || deviceId();
  const t = withTimeout(8000);
  try {
    const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/account?deviceId=${encodeURIComponent(id)}`, {
      headers: authHeaders(),
      signal: t.signal,
    });
    if (!res.ok) throw new Error(`查询额度失败 HTTP ${res.status}`);
    return (await res.json()) as ServerAccount;
  } finally {
    t.done();
  }
}

// ─────────────── P1 · 服务端作品库 ───────────────
// 作品此前只存浏览器 localStorage：清缓存 / 换设备 / 换手机，用户花钱生成的歌就永久没了。
// 落服务端后，换任何设备都能找回、还能继续播放。

export interface ServerWorkAsset {
  kind: 'full' | 'short';
  format: string;
  bytes: number;
  publicPath: string;
}

export interface ServerWork {
  id: string;
  userId: string;
  jobId: string;
  songIndex: number;
  title: string;
  lyrics: string;
  style: string;
  durationSec: number;
  shortDurationSec: number;
  shortStartSec: number;
  inputDescription: string;
  moderationStatus: 'approved' | 'pending' | 'rejected';
  coverUrl: string;
  provider: string;
  assets: ServerWorkAsset[];
  starred: boolean;
  status: 'ready' | 'archived' | 'deleted';
  createdAt: string;
  updatedAt: string;
  lastAccessAt: string;
  archivedAt?: string;
}

/** 拉取服务端作品列表。后端不可达时抛错，由调用方降级到本地。 */
export async function fetchWorks(deviceIdValue?: string): Promise<ServerWork[]> {
  const id = deviceIdValue || deviceId();
  const t = withTimeout(8000);
  try {
    const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/works?deviceId=${encodeURIComponent(id)}`, {
      headers: authHeaders(),
      signal: t.signal,
    });
    if (!res.ok) throw new Error(`拉取作品失败 HTTP ${res.status}`);
    const data = (await res.json()) as { ok: boolean; works: ServerWork[] };
    return data.works || [];
  } finally {
    t.done();
  }
}

/** 保存（幂等，按 id 覆盖）单个作品 */
export async function saveWork(work: Partial<ServerWork> & { id: string }): Promise<boolean> {
  const t = withTimeout(8000);
  try {
    const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/works`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ deviceId: deviceId(), work }),
      signal: t.signal,
    });
    return res.ok;
  } catch {
    return false; // 同步失败不能影响本地使用体验
  } finally {
    t.done();
  }
}

/** 批量保存（首次把本地历史作品搬到服务端时用） */
export async function saveWorks(works: Array<Partial<ServerWork> & { id: string }>): Promise<boolean> {
  if (works.length === 0) return true;
  const t = withTimeout(10000);
  try {
    const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/works`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ deviceId: deviceId(), works }),
      signal: t.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    t.done();
  }
}

/** 标星 / 取消标星。标星的作品永不被自动清理。 */
export async function setWorkStar(workId: string, starred: boolean): Promise<boolean> {
  const t = withTimeout(8000);
  try {
    const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/works/${encodeURIComponent(workId)}/star`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ deviceId: deviceId(), starred }),
      signal: t.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    t.done();
  }
}

/** 播放/打开时刷新「最近访问时间」—— 常听的歌不会被清理 */
export async function touchWork(workId: string): Promise<void> {
  try {
    await fetch(`${apiBase()}${API_VERSION_PREFIX}/works/${encodeURIComponent(workId)}/touch`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ deviceId: deviceId() }),
    });
  } catch {
    /* 静默：刷新访问时间失败不影响播放 */
  }
}

/** 改名：把 AI 歌名改成用户自己喜欢的名字 */
export async function renameWorkRemote(workId: string, title: string): Promise<boolean> {
  const t = withTimeout(8000);
  try {
    const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/works/${encodeURIComponent(workId)}/rename`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ deviceId: deviceId(), title }),
      signal: t.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    t.done();
  }
}

/** 删除服务端作品 */
export async function deleteWorkRemote(workId: string): Promise<boolean> {
  const t = withTimeout(8000);
  try {
    const res = await fetch(
      `${apiBase()}${API_VERSION_PREFIX}/works/${encodeURIComponent(workId)}`,
      { method: 'DELETE', headers: authHeaders(), signal: t.signal },
    );
    return res.ok;
  } catch {
    return false;
  } finally {
    t.done();
  }
}

// ---------------- 微信支付（真实链路） ----------------

export interface WxpayStatus {
  configured: boolean;
  mchid: string | null;
  appid: string | null;
}

export interface WxpayOrderResult {
  outTradeNo: string;
  credits: number;
  amountFen: number;
  payParams: {
    timeStamp: string;
    nonceStr: string;
    package: string;
    signType: string;
    paySign: string;
  };
}

/** 查询微信支付是否已配置。未配置时前端必须禁用购买，不做模拟入账。 */
export async function fetchWxpayStatus(): Promise<WxpayStatus> {
  const t = withTimeout(6000);
  try {
    const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/wxpay/status`, { signal: t.signal });
    if (!res.ok) return { configured: false, mchid: null, appid: null };
    return (await res.json()) as WxpayStatus;
  } catch {
    return { configured: false, mchid: null, appid: null };
  } finally {
    t.done();
  }
}

/** 微信支付 · 统一下单 */
export async function createWxpayOrder(params: {
  sku: string;
}): Promise<WxpayOrderResult> {
  const t = withTimeout(15000);
  try {
    const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/wxpay/order`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(params),
      signal: t.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`下单失败 HTTP ${res.status}${text ? ` - ${text.slice(0, 160)}` : ''}`);
    }
    return (await res.json()) as WxpayOrderResult;
  } finally {
    t.done();
  }
}

/** 微信登录 code 换 openid（小程序 wx.login → 后端 jscode2session） */
export async function exchangeOpenid(code: string): Promise<string | null> {
  const t = withTimeout(8000);
  try {
    const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/wx/login`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ code }),
      signal: t.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { openid?: string };
    return data.openid || null;
  } catch {
    return null;
  } finally {
    t.done();
  }
}

/** H5 支付下单（MWEB）—— 返回 mwebUrl，前端直接跳转微信收银台 */
export interface WxpayH5OrderResult {
  outTradeNo: string;
  credits: number;
  amountFen: number;
  mwebUrl: string;
}

export async function createWxpayH5Order(params: {
  sku: string;
}): Promise<WxpayH5OrderResult> {
  const t = withTimeout(15000);
  try {
    const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/wxpay/h5order`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(params),
      signal: t.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`H5 下单失败 HTTP ${res.status}${text ? ` - ${text.slice(0, 160)}` : ''}`);
    }
    return (await res.json()) as WxpayH5OrderResult;
  } finally {
    t.done();
  }
}

/** Native 扫码支付下单 —— 电脑网页显示二维码，手机微信扫一扫付款 */
export interface WxpayNativeOrderResult {
  outTradeNo: string;
  credits: number;
  amountFen: number;
  codeUrl: string;
}

/** 返回 null 表示商户还不能用扫码支付（或下单失败），调用方改为引导去小程序购买；status 401 表示需要先扫码登录 */
export async function createWxpayNativeOrder(params: { sku: string }): Promise<{ ok: true; order: WxpayNativeOrderResult } | { ok: false; status: number; error: string }> {
  const t = withTimeout(15000);
  try {
    const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/wxpay/nativeorder`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(params),
      signal: t.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.codeUrl) return { ok: false, status: res.status, error: String(data.error || `HTTP ${res.status}`) };
    return { ok: true, order: data as WxpayNativeOrderResult };
  } catch (e) {
    return { ok: false, status: 0, error: e instanceof Error ? e.message : String(e) };
  } finally {
    t.done();
  }
}

/** 主动查单（H5 回跳后轮询兜底） */
export async function queryWxpayOrder(outTradeNo: string): Promise<{ outTradeNo: string; tradeState: string; paid: boolean }> {
  const t = withTimeout(8000);
  try {
    const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/wxpay/query/${encodeURIComponent(outTradeNo)}`, {
      headers: authHeaders(),
      signal: t.signal,
    });
    if (!res.ok) return { outTradeNo, tradeState: '', paid: false };
    return (await res.json()) as { outTradeNo: string; tradeState: string; paid: boolean };
  } catch {
    return { outTradeNo, tradeState: '', paid: false };
  } finally {
    t.done();
  }
}

/** 轮询任务状态。后端每被问一次就顺带查一次 SUNO，并在完成时立刻转存音频。 */
export async function pollJob(jobId: string, timeoutMs = 15000): Promise<BackendJob> {
  const t = withTimeout(timeoutMs);
  try {
    const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/task/${encodeURIComponent(jobId)}`, {
      headers: authHeaders(),
      signal: t.signal,
    });
    if (!res.ok) throw new Error(`查询任务失败 HTTP ${res.status}`);
    return (await res.json()) as BackendJob;
  } finally {
    t.done();
  }
}

/** 后端流水线「阶段」→ 前端任务状态 / 文案 / 进度 */
export function mapStageToTask(stage: string | undefined): {
  status: 'validating' | 'queued' | 'generating' | 'post_processing';
  progress: number;
  message: string;
} {
  switch (stage) {
    case 'analyze':
      return { status: 'validating', progress: 18, message: '正在理解这段声音：嗓音、韵律与内容…' };
    case 'lyrics':
      return { status: 'queued', progress: 42, message: '正在把听到的动机扩写为歌词…' };
    case 'submit':
      return { status: 'generating', progress: 58, message: '正在匹配曲风并提交编曲任务…' };
    case 'generating':
      return { status: 'post_processing', progress: 78, message: '正在编曲与人声合成，稍候即可听到…' };
    case 'done':
      return { status: 'post_processing', progress: 96, message: '正在收尾与转存音频…' };
    default:
      return { status: 'validating', progress: 10, message: '正在接入 AI 音乐工坊…' };
  }
}
