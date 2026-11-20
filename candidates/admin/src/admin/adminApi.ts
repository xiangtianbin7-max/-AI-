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
  nickname?: string;
  avatarUrl?: string;
  status?: string;
  createdAt?: string;
  deviceCount?: number;
  identityCount?: number;
  trialStatus?: string;
  paidBalance?: number;
  totalGenerated?: number;
  mergedFrom?: string | null;
  absorbedRoot?: string | null;
}

export interface DashboardSeries { date: string; newUsers: number; submitted: number; success: number; failed: number; paidOrders: number; paidFen: number }
export interface DashboardData { available: { users: boolean; orders: boolean; tasks: boolean }; series: DashboardSeries[]; tasks: { unreadable: number; retentionDays: number }; generatedAt: string }
export async function adminDashboard(): Promise<DashboardData> { return (await get('/api/v1/admin/dashboard')) as DashboardData; }
export interface AdminTask { jobId: string; userId: string; status: string; stage: string; errorCode: string; createdAt: string | number | null; updatedAt: string | number | null }
export async function adminTasks(): Promise<{ tasks: AdminTask[]; unreadable: number; retentionDays: number; source: string }> { return (await get('/api/v1/admin/tasks')) as never; }
export async function adminModelStatus(): Promise<{ routing: { primary: string; fallback: string }; providers: { name: string; model: string; configured: boolean; origin?: string }[]; stages?: {name:string; model:string; origin:string; configured:boolean; prompt:string}[]; notes?:string[] }> { return (await get('/api/v1/admin/model-status')) as never; }
export async function adminUserWorks(userId: string): Promise<{ works: { id: string; jobId: string; title: string; status: string; createdAt: string }[] }> { return (await get(`/api/v1/admin/user-works?userId=${encodeURIComponent(userId)}`)) as never; }
export interface ManagedWork { id:string; userId:string; nickname:string; jobId:string; songIndex:number; title:string; durationSec:number; createdAt:string; status:string; plays:number|null; shareAttempts:number|null }
export async function adminWorks(q: string, offset: number): Promise<{ total:number; analyticsAvailable:boolean; works:ManagedWork[] }> { return (await get(`/api/v1/admin/works?${new URLSearchParams({ q, offset:String(offset), limit:'50' })}`)) as never; }
export interface ActivityEvent { type: string; at: string; page: string; durationSec: number; jobId: string; songIndex: number | null; variant: string; scene: string; campaign: string; sku: string; remaining: number | null }
export interface UserDetailData {
  user: { userId: string; nickname?: string; createdAt?: string; lastSeenAt?: string };
  account: { remaining: number; paidBalance: number; trialAvailable: boolean; totalGenerated: number } | null;
  works: { id: string; jobId: string; songIndex: number; title: string; durationSec: number; shortDurationSec: number; createdAt: string; status: string }[];
  orders: { outTradeNo: string; status: string; amountFen: number; credits: number; credited: boolean; createdAt: string; paidAt: string }[];
  ledger: { id: string; type: string; delta: number; reason: string; at: string }[];
  analyticsEnabled: boolean; events: ActivityEvent[] | null; playTotals: Record<string, number> | null;
}
export async function adminUserDetail(userId: string): Promise<UserDetailData> { return (await get(`/api/v1/admin/user-detail?userId=${encodeURIComponent(userId)}`)) as never; }
export interface AnalyticsData { enabled: boolean; reason?: string; totalEvents?: number; earliestAt?: string | null; daily?: { day: string; users: number; visits: number; plays: number }[]; pages?: { page: string; visits: number; seconds: number }[]; sources?: { scene: string; campaign: string; visits: number; users: number }[]; actions?: { type: string; events: number; users: number }[]; cohorts?: { cohort: string; users: number; returned: number }[]; funnel?: { visits:number; records:number; accepted:number; results:number; plays:number; shares:number } | null; campaignSessions?: { scene:string; campaign:string; visits:number; accepted:number; payAttempts:number }[] | null }
export async function adminAnalytics(): Promise<AnalyticsData> { return (await get('/api/v1/admin/analytics')) as never; }

export async function adminListUsers(limit = 50, q = '', offset = 0): Promise<{ ok: boolean; total: number; users: AdminUser[] }> {
  const p = new URLSearchParams({ limit: String(limit), q, offset: String(offset) });
  return (await get(`/api/v1/admin/users?${p}`)) as never;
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
  userNickname?: string;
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
  offset?: number;
  q?: string;
  userId?: string;
  status?: string;
} = {}): Promise<{ ok: boolean; total: number; orders: AdminOrder[] }> {
  const q = new URLSearchParams();
  if (params.limit) q.set('limit', String(params.limit));
  if (params.offset) q.set('offset', String(params.offset));
  if (params.q) q.set('q', params.q);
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
  unavailable: string[];
}

export async function adminOverview(): Promise<OverviewData> {
  const names = ['用户', '订单', '存储', '作品', '音频'];
  const results = await Promise.allSettled([
    adminUserStats(), adminOrderStats(), adminStorage(), adminWorksStat(), adminAudioStat(),
  ]);
  const data = results.map((r) => r.status === 'fulfilled' ? r.value : {});
  return {
    users: data[0], orders: data[1], storage: data[2], works: data[3], audio: data[4],
    unavailable: names.filter((_, i) => results[i].status === 'rejected'),
  };
}
