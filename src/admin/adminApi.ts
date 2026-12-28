/**
 * 管理后台 API 客户端
 *
 * 全部 admin 接口都挂在 `/api/v1/admin/*` 下（旧的无版本 `/api/v1/admin/*` 由后端别名重写过来），
 * 鉴权方式（见 server.js requireAdmin）：
 *   - 仅请求头 `X-Admin-Token` 携带令牌；绝不放 URL query。
 * 未配置 ADMIN_TOKEN 时后端返回 503「管理接口已禁用」；令牌错误返回 401。
 *
 * ⚠️ 令牌只存在 sessionStorage，绝不写进 URL/源码/日志；关闭浏览器会话后自动失效。
 *    带时效的运维账号体系（当前 ADMIN_TOKEN 是单静态串，属 MVP 简化）。
 */

const TOKEN_KEY = 'hum2song_admin_token';

export function getAdminToken(): string {
  try {
    const current = sessionStorage.getItem(TOKEN_KEY);
    if (current) return current;
    // 一次性迁移旧版持久化 token，并立即从 localStorage 删除。
    const legacy = localStorage.getItem(TOKEN_KEY) || '';
    if (legacy) {
      sessionStorage.setItem(TOKEN_KEY, legacy);
      localStorage.removeItem(TOKEN_KEY);
    }
    return legacy;
  } catch {
    return '';
  }
}

export function setAdminToken(t: string): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
    if (t) sessionStorage.setItem(TOKEN_KEY, t.trim());
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* 隐私模式写不进忽略 */
  }
}

/** 同源解析，与 src/services/api.ts 的 apiBase 保持一致 */
function adminBase(): string {
  // 正式后台只允许同源 API，防止管理令牌被动态 API Base 带到第三方域名。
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

export interface AdminError extends Error {
  status?: number;
  data?: unknown;
}

/** Validate the candidate on the server before displaying any admin pages. */
export async function validateAdminToken(candidate: string): Promise<void> {
  const response = await fetch(`${adminBase()}/api/v1/admin/users/stat`, {
    headers: { 'X-Admin-Token': candidate },
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    throw new Error(response.status === 401 ? '管理令牌无效，请重新输入。'
      : response.status === 503 ? '管理后台尚未配置，请检查服务器设置。'
      : '后台暂时无法连接，请稍后重试。');
  }
}

/** 统一请求：自动带令牌 + JSON + 错误归一化 */
export async function adminFetch(path: string, opts: RequestInit = {}): Promise<unknown> {
  const base = adminBase();
  const headers = new Headers(opts.headers);
  const tk = getAdminToken();
  if (tk) headers.set('X-Admin-Token', tk);
  if (opts.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const res = await fetch(`${base}${path}`, { ...opts, headers });
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* 某些端点可能返回非 JSON */
  }
  if (!res.ok) {
    const msg = (data as { error?: string })?.error || `HTTP ${res.status}`;
    const err = new Error(msg) as AdminError;
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

const get = (p: string) => adminFetch(p, { method: 'GET' });
const post = (p: string, body?: unknown) =>
  adminFetch(p, { method: 'POST', body: body ? JSON.stringify(body) : undefined });

// ───────────────────── 用户 ─────────────────────

export interface AdminUser {
  userId: string;
  createdAt?: string;
  deviceCount?: number;
  identityCount?: number;
  trialStatus?: string;
  paidBalance?: number;
  totalGenerated?: number;
  mergedFrom?: string | null;
  absorbedRoot?: string | null;
}

export async function adminListUsers(limit = 200): Promise<{ ok: boolean; total: number; users: AdminUser[] }> {
  return (await get(`/api/v1/admin/users?limit=${limit}`)) as never;
}

export async function adminUserStats(): Promise<Record<string, unknown>> {
  return (await get('/api/v1/admin/users/stat')) as never;
}

export async function adminMergeUsers(fromUserId: string, toUserId: string): Promise<Record<string, unknown>> {
  return (await post('/api/v1/admin/users/merge', { fromUserId, toUserId })) as never;
}

export interface LedgerEntry {
  id?: string;
  type?: string;
  amount?: number;
  reason?: string;
  taskId?: string;
  orderId?: string;
  createdAt?: string;
}

export async function adminLedger(
  userId: string,
  limit = 200,
): Promise<{ ok: boolean; entries: LedgerEntry[]; audit: Record<string, unknown> }> {
  return (await get(`/api/v1/admin/ledger?userId=${encodeURIComponent(userId)}&limit=${limit}`)) as never;
}

// ───────────────────── 订单 / 财务 ─────────────────────

export interface AdminOrder {
  id?: string;
  userId?: string;
  sku?: string;
  status?: string;
  amountFen?: number;
  credited?: boolean;
  outTradeNo?: string;
  createdAt?: string;
  paidAt?: string;
}

export async function adminListOrders(params: {
  limit?: number;
  userId?: string;
  status?: string;
} = {}): Promise<{ ok: boolean; total: number; orders: AdminOrder[] }> {
  const q = new URLSearchParams();
  if (params.limit) q.set('limit', String(params.limit));
  if (params.userId) q.set('userId', params.userId);
  if (params.status) q.set('status', params.status);
  return (await get(`/api/v1/admin/orders?${q.toString()}`)) as never;
}

export async function adminOrderStats(): Promise<Record<string, unknown>> {
  return (await get('/api/v1/admin/orders/stat')) as never;
}

export async function adminSweepStaleOrders(): Promise<Record<string, unknown>> {
  return (await post('/api/v1/admin/orders/sweep')) as never;
}

// ───────────────────── 作品 / 存储 / 资产 / 音频 ─────────────────────

export async function adminWorksStat(): Promise<Record<string, unknown>> {
  return (await get('/api/v1/admin/works/stat')) as never;
}

export async function adminWorksSweep(dryRun = true): Promise<Record<string, unknown>> {
  return (await post(`/api/v1/admin/works/sweep?dryRun=${dryRun ? '1' : '0'}`)) as never;
}

export async function adminStorage(): Promise<Record<string, unknown>> {
  return (await get('/api/v1/admin/storage')) as never;
}

export async function adminAssetsStat(): Promise<Record<string, unknown>> {
  return (await get('/api/v1/admin/assets/stat')) as never;
}

export async function adminAssetsReconcile(): Promise<Record<string, unknown>> {
  return (await get('/api/v1/admin/assets/reconcile')) as never;
}

export async function adminAudioStat(): Promise<Record<string, unknown>> {
  return (await get('/api/v1/admin/audio/stat')) as never;
}

export async function adminAudioSweep(dryRun = true): Promise<Record<string, unknown>> {
  return (await post(`/api/v1/admin/audio/sweep?dryRun=${dryRun ? '1' : '0'}`)) as never;
}

// ───────────────────── API 注册表 ─────────────────────

export interface ApiEntry {
  id: string;
  method: string;
  path: string;
  name: string;
  group: string;
  description?: string;
  auth: 'none' | 'device' | 'admin';
  enabled: boolean;
  builtin: boolean;
  mounted: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface ApiRegistryStats {
  total: number;
  enabled: number;
  disabled: number;
  builtin: number;
  custom: number;
  unmounted: number;
  byGroup: Record<string, number>;
}

export async function adminListApis(): Promise<{ ok: boolean; apis: ApiEntry[]; stats: ApiRegistryStats }> {
  return (await get('/api/v1/admin/apis')) as never;
}

export async function adminCreateApi(entry: Partial<ApiEntry>): Promise<Record<string, unknown>> {
  return (await post('/api/v1/admin/apis', entry)) as never;
}

export async function adminUpdateApi(id: string, patch: Partial<ApiEntry>): Promise<Record<string, unknown>> {
  return (await post('/api/v1/admin/apis/update', { id, ...patch })) as never;
}

export async function adminDeleteApi(id: string): Promise<Record<string, unknown>> {
  return (await post('/api/v1/admin/apis/delete', { id })) as never;
}

export async function adminSetApiEnabled(id: string, enabled: boolean): Promise<Record<string, unknown>> {
  return (await post('/api/v1/admin/apis/enable', { id, enabled })) as never;
}

export async function adminSyncApis(): Promise<Record<string, unknown>> {
  return (await post('/api/v1/admin/apis/sync')) as never;
}

// ───────────────────── 总览聚合（前端一次性拉多个 stat） ─────────────────────

export interface OverviewData {
  users: Record<string, unknown>;
  orders: Record<string, unknown>;
  storage: Record<string, unknown>;
  works: Record<string, unknown>;
  audio: Record<string, unknown>;
}

export async function adminOverview(): Promise<OverviewData> {
  const [users, orders, storage, works, audio] = await Promise.all([
    adminUserStats().catch(() => ({})),
    adminOrderStats().catch(() => ({})),
    adminStorage().catch(() => ({})),
    adminWorksStat().catch(() => ({})),
    adminAudioStat().catch(() => ({})),
  ]);
  return { users, orders, storage, works, audio };
}

// ───────────────────── 经营分析（2026-12-25） ─────────────────────
// 口径见 docs/数据指标口径-20261225.md；返回结构由 server/analytics/reports.js 定义。

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Report = Record<string, any>;

export interface KpiValue { value: number; prev: number; change: number | null }

export interface DaySeries {
  day: string;
  newUsers: number;
  newMp: number;
  newWeb: number;
  newOther: number;
  active: number;
  generations: number;
  trialGenerations: number;
  failed: number;
  revenueFen: number;
  costFen: number;
  payers: number;
  cumulativeUsers: number;
}

export interface FunnelStep { key: string; label: string; users: number; ofFirst: number; ofPrev: number }

export interface AnalyticsUser {
  userId: string;
  nickname: string;
  avatarUrl: string;
  status: string;
  platform: 'mp' | 'web' | 'device';
  channel: string;
  channelLabel: string;
  createdAt: string;
  lastActiveAt: string;
  generations: number;
  trialRemaining: number;
  paidBalance: number;
  paidFen: number;
  paidOrders: number;
  shares: number;
  mvs: number;
  downloads: number;
  works: number;
  homeMs: number;
  costFen: number;
  segments: string[];
}

const qs = (o: Record<string, string | number | undefined>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== '') q.set(k, String(v));
  return q.toString();
};

export const analytics = {
  overview: (days: number) => get(`/api/v1/admin/analytics/overview?${qs({ days })}`) as Promise<Report>,
  funnel: (p: { days: number; channel?: string; platform?: string; cohort?: string }) => get(`/api/v1/admin/analytics/funnel?${qs(p)}`) as Promise<Report>,
  channels: (days: number) => get(`/api/v1/admin/analytics/channels?${qs({ days })}`) as Promise<Report>,
  home: (days: number) => get(`/api/v1/admin/analytics/home?${qs({ days })}`) as Promise<Report>,
  retention: (weeks: number) => get(`/api/v1/admin/analytics/retention?${qs({ weeks })}`) as Promise<Report>,
  quality: (days: number) => get('/api/v1/admin/analytics/quality?' + qs({ days })) as Promise<Report>,
  viral: (days: number) => get('/api/v1/admin/analytics/viral?' + qs({ days })) as Promise<Report>,
  habits: (days: number) => get(`/api/v1/admin/analytics/habits?${qs({ days })}`) as Promise<Report>,
  finance: (days: number) => get(`/api/v1/admin/analytics/finance?${qs({ days })}`) as Promise<Report>,
  web: (days: number) => get(`/api/v1/admin/analytics/web?${qs({ days })}`) as Promise<Report>,
  users: (p: { q?: string; platform?: string; channel?: string; segment?: string; sort?: string; limit?: number; offset?: number }) =>
    get(`/api/v1/admin/analytics/users?${qs(p)}`) as Promise<{ ok: boolean; total: number; offset: number; limit: number; users: AnalyticsUser[]; platformLabels: Record<string, string>; segmentLabels: Record<string, string> }>,
  user: (id: string) => get(`/api/v1/admin/analytics/user/${encodeURIComponent(id)}`) as Promise<Report>,
  adSpend: () => get('/api/v1/admin/ads/spend') as Promise<{ ok: boolean; rows: Report[] }>,
  saveAdSpend: (row: Report) => post('/api/v1/admin/ads/spend', row) as Promise<Report>,
  deleteAdSpend: (id: number) => post('/api/v1/admin/ads/spend/delete', { id }) as Promise<Report>,
  /** 导出广告转化 CSV（带令牌请求头，再转成文件下载，令牌不进 URL） */
  async downloadConversions(days: number): Promise<void> {
    const headers = new Headers();
    const tk = getAdminToken();
    if (tk) headers.set('X-Admin-Token', tk);
    const res = await fetch(`${adminBase()}/api/v1/admin/analytics/ad-conversions.csv?${qs({ days })}`, { headers });
    if (!res.ok) throw new Error(`导出失败（HTTP ${res.status}）`);
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `广告转化-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  },
};
