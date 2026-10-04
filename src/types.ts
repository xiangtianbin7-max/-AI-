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
  sampleType?: string;
  avgVolume?: number;
  peakVolume?: number;
  status: 'ready' | 'expired';
  createdAt: string;
}

export interface SongWork {
  id: string;
  userId: string;
  taskId: string;
  title: string;
  styleName: string;
  styleKey: string;
  coverUrl: string;
  audioUrl: string;
  durationMs: number;
  chorusStartSec?: number;
  chorusEndSec?: number;
  lyrics: string[];
  story: string;
  inputDescription: string;
  createdAt: string;
  isLiked?: boolean;
  sharesCount: number;
  moderationStatus: 'approved' | 'rejected' | 'pending';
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
}

export interface OrderPackage {
  id: string;
  sku: string;
  title: string;
  credits: number;
  amountFen: number; // in cents (1290 = ¥12.9)
  originalAmountFen?: number;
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
}

export interface ApiRouteConfig {
  id: string;
  name: string;
  category: 'ai_music' | 'audio_asr' | 'payment' | 'storage' | 'custom';
  provider: string;
  endpointUrl: string;
  apiKey: string;
  secondaryKey?: string;
  status: 'active' | 'standby' | 'disabled';
  priority: number;
  latencyMs: number;
  weightPercent: number;
  isDefault: boolean;
  notes?: string;
  updatedAt: string;
}
