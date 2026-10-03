/**
 * API 版本前缀 —— 小程序「旧版本无法强制更新」的硬性要求。
 *
 * 为什么必须有版本前缀：
 *   微信小程序的旧版本无法强制用户更新。一旦接口做了不兼容变更，线上仍有一批
 *   旧客户端在跑，它们调的还是老路径。没有版本前缀就只能「永远不敢改接口」，
 *   或者「改了就把老用户改崩」。因此对外路径必须带版本：旧客户端钉死 /api/v1/*，
 *   未来的破坏性变更进 /api/v2/*，两版并存。
 *
 * 落地方式（重要，避免两套实现）：
 *   · 代码里**只注册一份**真实路由，挂在 `/api/v1/*`（当前版本）。
 *   · 未带版本的旧路径 `/api/*` 由本文件的 `versionAlias` 中间件**内部重写**到
 *     `/api/v1/*` —— 旧客户端零改动继续可用，且不会有两份 handler 各自漂移。
 *   · 未来要做 v2：注册真的 `/api/v2/*` 路由，并把 DEFAULT_VERSION 保持不变
 *     （旧客户端仍走 v1）；versionAlias 对已带版本的路径原样放行。
 *
 * ⚠️ 为什么用「重写」而不是「把每条路由注册两次」：
 *   注册两次会让 API 注册表里出现两套条目，后台「停用」时只停掉其中一个，
 *   另一个仍在服务 —— 这是安全闸门上的致命错觉。重写方案只有一个控制点。
 */

/** 未带版本的对外前缀（旧客户端在用，别名） */
export const API_PREFIX = '/api';
/** 当前默认版本 */
export const DEFAULT_VERSION = 'v1';
/** 当前版本前缀 */
export const VERSION_PREFIX = `${API_PREFIX}/${DEFAULT_VERSION}`; // /api/v1

const VERSIONED_RE = /^\/api\/v\d+(?=\/|$)/;

/** 路径是否已带版本号，如 /api/v1/works */
export function isVersioned(p) {
  return VERSIONED_RE.test(String(p || ''));
}

/** 取出版本号，如 /api/v1/works → 'v1'；未带版本返回 null */
export function versionOf(p) {
  const m = String(p || '').match(/^\/api\/(v\d+)(?=\/|$)/);
  return m ? m[1] : null;
}

/** 去掉版本号，如 /api/v1/works → /api/works（给分组/鉴权推断用） */
export function stripVersion(p) {
  const s = String(p || '');
  if (!isVersioned(s)) return s;
  const rest = s.slice(s.indexOf('/', 5)); // '/api/v1'.length === 7，但版本可能多位
  return `${API_PREFIX}${rest || ''}`;
}

/**
 * 补上版本前缀，如 /api/works → /api/v1/works。
 * 已带版本的原样返回；非 /api 开头的也原样返回（如 /audio）。
 */
export function toVersioned(p, version = DEFAULT_VERSION) {
  const s = String(p || '');
  if (isVersioned(s)) return s;
  if (!s.startsWith(API_PREFIX)) return s;
  const rest = s.slice(API_PREFIX.length); // '' 或 '/works'
  return `${API_PREFIX}/${version}${rest}`;
}

/**
 * 版本别名中间件：把未带版本的 `/api/*` 内部重写到 `/api/v1/*`。
 *
 * ⚠️ 必须挂在 `apiGate()` **之前** —— 否则闸门拿到的还是旧路径，
 *    而注册表里登记的是 /api/v1/*，停用就不会生效。
 * ⚠️ 只改 req.url（保留 query），不动 req.path 之外的任何状态。
 */
export function versionAlias(req, res, next) {
  const p = req.path || '';
  if (!p.startsWith(API_PREFIX)) return next();

  if (isVersioned(p)) {
    req.apiVersion = versionOf(p);
  } else {
    const target = toVersioned(p);
    const rest = (req.url || '').slice(p.length); // query 串（以 ? 开头）
    req.apiVersion = DEFAULT_VERSION;
    req.legacyApiPath = p;
    req.url = `${target}${rest}`;
  }
  // 便于排查：响应里能看出实际走的是哪个版本
  res.setHeader('X-Api-Version', req.apiVersion);
  return next();
}
