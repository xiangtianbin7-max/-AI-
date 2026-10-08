/**
 * Types and interfaces for 「哼两句成歌」微信小程序
 */

export type GenerationTaskStatus =
  | 'created'
  | 'validating'
  | 'queued'
  | 'generating'
  | 'post_processing'
  | 'succeeded'
  | 'rejected'
  | 'failed'
  | 'cancelled';

export interface User {
  id: string;
  nickname: string;
  avatarUrl: string;
  openidHash: string;
  status: 'active' | 'frozen';
  createdAt: string;
}

export interface CreditAccount {
  userId: string;
  trialStatus: 'available' | 'reserved' | 'consumed' | 'blocked';
  trialReservedTaskId?: string;
  paidBalance: number;
  totalGenerated: number;
  updatedAt: string;
}

export interface CreditLedgerItem {
  id: string;
  userId: string;
  type: 'trial_grant' | 'trial_consume' | 'trial_refund' | 'paid_recharge' | 'paid_consume' | 'paid_refund';
  amount: number;
  taskId?: string;
  orderId?: string;
  reason: string;
  createdAt: string;
}

export interface UploadRecord {
  id: string;
  userId: string;
  objectKey: string;
  durationMs: number;
  audioBlobUrl?: string;
  /** 原始录音 Blob（仅内存持有，不上 localStorage），上传后端用 */
  audioBlob?: Blob;
  /** 录音真实 mimeType，如 audio/webm;codecs=opus / audio/mp4 */
  mimeType?: string;
  /** 录音结束后的真实声音预分析；只存在内存，不写 localStorage */
  analysis?: AudioAnalysis;
  /** 服务端签名的分析票据；生成时校验音频哈希后复用，避免重复调用声音理解模型 */
  analysisTicket?: string;
  sampleType?: string;
  status: 'ready' | 'expired';
  createdAt: string;
}

/** 阶段2「声音理解」模型的结构化输出 */
export interface AudioAnalysis {
  /** human_voice | nature | music | noise | silence | unknown */
  audioType: string;
  language?: string;
  voiceDesc?: string;
  rhythmDesc?: string;
  asrText?: string;
  /** AI 为首页三个实体旋钮给出的首选落点 */
  recommendedStyle?: 'rock' | 'guofeng' | 'rap' | 'folk' | 'pop' | 'jazz' | 'musicbox' | 'edm' | '';
  recommendedMood?: 'healing' | 'passionate' | 'romantic' | 'nostalgic' | 'joyful' | '';
  recommendedTrack?: 'band' | 'guitar' | 'piano' | 'instrumental' | '';
  recommendationReason?: string;
  confidence?: number;
  raw?: string;
}

/** SUNO 五维风格提示词（阶段4 组装结果） */
export interface StylePrompt {
  dims?: Record<string, unknown>;
  text: string;
  tags: string;
}

export interface SongWork {
  id: string;
  userId: string;
  taskId: string;
  title: string;
  styleName: string;
  styleKey: string;
  coverUrl: string;
  /** 真实可播音频地址（完整版，后端转存后的 /audio/xxx.m4a） */
  audioUrl: string;
  /** 完整版的真 MP3 地址（后端用 ffmpeg 转出，供「下载 MP3」用）；转码不可用时为空 */
  mp3Url?: string;
  /** 完整版时长（后端 2:30–3:30，均由 SUNO 实际产出决定） */
  durationMs: number;
  /** 高光分享版在线播放地址：本地按同步歌词/副歌自然边界从完整版裁出，通常 15–28s */
  shortAudioUrl?: string;
  /** 短歌版真 MP3 地址（下载用） */
  shortMp3Url?: string;
  /** 短歌版时长 */
  shortDurationMs?: number;
  /** 短歌片段的起点（秒，相对完整版） */
  shortStartSec?: number;
  /** 后端编排任务号 + 曲序，用于拼下载地址 */
  jobId?: string;
  songIndex?: number;
  /** 兼容旧字段：高潮片段起点（无短歌版时用作播放窗口） */
  chorusStartSec?: number;
  chorusEndSec?: number;
  lyrics: string[];
  story: string;
  inputDescription: string;
  createdAt: string;
  isLiked?: boolean;
  sharesCount: number;
  moderationStatus: 'approved' | 'rejected' | 'pending';
  /** true = 后端不可达时由本地降级模拟产生，音频为合成音 */
  isSimulated?: boolean;
  /** SUNO 侧使用的风格标签串，便于复用 / 排查 */
  promptTags?: string;
  /** 阶段2 声音理解的摘要（展示在作品详情） */
  analysisSummary?: string;
  /** 代理商原始直链（1 小时有效，仅调试用） */
  remoteUrl?: string;
  /**
   * 音频已被定期清理（未标星且超过保留期）。
   * 作品记录仍然保留 —— 用户能看到"我创作过这首歌"，只是不能再播放。
   */
  archived?: boolean;
}

export interface GenerationTask {
  id: string;
  userId: string;
  uploadId: string;
  styleKey: string;
  styleName: string;
  status: GenerationTaskStatus;
  progressPercent: number;
  statusMessage: string;
  idempotencyKey: string;
  errorCode?: string;
  errorMessage?: string;
  resultWorkId?: string;
  createdAt: string;
  updatedAt: string;
  /** 后端编排任务号（/api/generate 返回的 jobId），降级模拟时为空 */
  jobId?: string;
  /** 后端流水线阶段：analyze | lyrics | submit | generating | done */
  stage?: string;
  /** true = 后端不可达，已回退到本地模拟生成 */
  isSimulated?: boolean;
  /** P0 · true = 本次额度由服务端扣减/退还（权威在服务端），本地账本不动 */
  usedServerCredits?: boolean;
}

export interface OrderPackage {
  id: string;
  sku: string;
  title: string;
  credits: number;
  amountFen: number; // in cents (1290 = ¥12.9)
  tag?: string;
  isRecommended?: boolean;
  unitPriceDesc: string;
  maxSongs?: number;
  notes?: string;
}

export interface Order {
  id: string;
  userId: string;
  sku: string;
  amountFen: number;
  credits: number;
  status: 'created' | 'paying' | 'paid' | 'failed' | 'cancelled';
  wechatTransactionId?: string;
  idempotencyKey: string;
  createdAt: string;
}

export interface ShareToken {
  id: string;
  workId: string;
  token: string;
  status: 'active' | 'revoked';
  expiresAt: string;
}

export type PageRoute =
  | 'home'
  | 'record-review'
  | 'generating'
  | 'song'
  | 'works'
  | 'credits'
  | 'share-export'
  | 'privacy'
  | 'mine';

export interface PresetSample {
  id: string;
  name: string;
  category: string;
  duration: number; // seconds
  tag: string;
  audioWaveSeed: number;
  description: string;
  sampleAudioTone: string;
}

export interface MusicStyle {
  id: string;
  name: string;
  enName: string;
  description: string;
  color: string;
  iconName: string;
  bpm: number;
  scale: string;
  /** 传给 SUNO 的风格标签（英文，比 enName 更贴合 SUNO 的 tags 语汇） */
  sunoTag?: string;
}


/**
 * 运营后台仅展示线路元数据。密钥永远不进入浏览器包。
 */
export interface ApiRouteConfig {
  id: string;
  name: string;
  category: 'ai_music' | 'audio_asr' | 'payment' | 'storage' | 'custom';
  provider: string;
  status: 'active' | 'standby' | 'disabled' | 'unknown';
  priority: number;
  latencyMs?: number;
  weightPercent?: number;
  isDefault?: boolean;
  notes?: string;
  updatedAt?: string;
}
