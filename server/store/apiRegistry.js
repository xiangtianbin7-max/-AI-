// API 注册表 —— 后台可查看、增删改、启停所有接口。
//
// 为什么需要它：
//   接口散落在 server.js 各处，没有一份"系统到底有哪些口子"的清单。
//   这导致：① 出安全事故时不知道该先关哪个口；② 前后端对接靠口头；
//   ③ 想临时下线某个高风险接口（比如内测充值）只能改代码重启。
//
// 能力边界（重要，避免误用）：
//   ✅ 能做的：登记/改名/改描述/分组、**启停某个已存在的路由**、登记自定义条目供后台查阅
//   ❌ 不能做的：**不动态注入可执行代码**。注册表只描述路由，不承载处理逻辑 ——
//      允许后台写任意 handler 等于把服务器权限交给浏览器，那是灾难级设计。
//      所以"新增一个能跑的接口"仍要改代码，注册表负责让它可管理、可观测、可一键关停。
//
// 路由发现：扫描 express 的 router stack，把真实挂载的路由同步进来（syncFromApp），
// 保证注册表不会和代码脱节 —— 代码里加了新接口，后台刷新就能看见。

import { readFileSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
// 版本前缀：路由已挂到 /api/v1/*，分组/鉴权推断要先剥掉版本号再比对
import { isVersioned, stripVersion, toVersioned } from '../apiVersion.js';

const DIR = process.env.API_REGISTRY_DIR || 'data';
const FILE = 'api-registry.json';

const writeLock = { chain: Promise.resolve() };

function fileAbs(dir) {
  return path.resolve(process.cwd(), dir || DIR, FILE);
}

async function readAll(dir) {
  try {
    const data = JSON.parse(await readFile(fileAbs(dir), 'utf8'));
    return Array.isArray(data?.apis) ? data : { apis: [] };
  } catch (e) {
    if (e?.code === 'ENOENT') return { apis: [] };
    console.warn('[apiRegistry] 读取失败，按空处理：', e?.method || '', e?.message || e);
    return { apis: [] };
  }
}

async function writeAll(dir, data) {
  const file = fileAbs(dir);
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  await rename(tmp, file);
}

function withLock(fn) {
  const next = writeLock.chain.then(fn, fn);
  writeLock.chain = next.catch(() => {});
  return next;
}

/** 路由唯一 id：`<METHOD> <path>` */
export function apiId(method, p) {
  return `${String(method || 'GET').toUpperCase()} ${normalizePath(p)}`;
}

export function normalizePath(p) {
  let s = String(p || '').trim();
  if (!s.startsWith('/')) s = `/${s}`;
  s = s.replace(/\/{2,}/g, '/');
  // 去掉结尾斜杠（根路径除外）
  if (s.length > 1 && s.endsWith('/')) s = s.slice(0, -1);
  return s;
}

/** 路径匹配：注册表里的 `/api/works/:id/star` 要能匹配实际的 `/api/works/w1/star` */
export function matchPath(pattern, actual) {
  const a = normalizePath(pattern).split('/').filter(Boolean);
  const b = normalizePath(actual).split('/').filter(Boolean);
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) continue;
    if (a[i] !== b[i]) return false;
  }
  return true;
}

// ───────────────────────── CRUD ─────────────────────────

export async function listApis(opts = {}) {
  const data = await readAll(opts.dir);
  const apis = [...data.apis];
  if (opts.group) return apis.filter((a) => a.group === opts.group);
  return apis.sort((x, y) => String(x.path).localeCompare(String(y.path)));
}

export async function getApi(id, opts = {}) {
  const data = await readAll(opts.dir);
  return data.apis.find((a) => a.id === id) || null;
}

/**
 * 新增条目。
 * ⚠️ 只是登记，不会真的挂载路由 —— 若同 method+path 的路由在代码里不存在，
 *    这个条目标记为 `mounted:false`，后台能看到"登记了但代码里没有"。
 */
export async function createApi(entry, opts = {}) {
  const method = String(entry?.method || 'GET').toUpperCase();
  const p = normalizePath(entry?.path);
  if (!p.startsWith('/')) return { ok: false, error: 'path 必须以 / 开头' };
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'ALL'].includes(method)) {
    return { ok: false, error: `不支持的 method：${method}` };
  }
  return withLock(async () => {
    const data = await readAll(opts.dir);
    const id = apiId(method, p);
    if (data.apis.some((a) => a.id === id)) return { ok: false, error: '该接口已存在' };
    const now = new Date().toISOString();
    const row = {
      id,
      method,
      path: p,
      name: String(entry?.name || '').slice(0, 80) || id,
      group: String(entry?.group || '自定义').slice(0, 40),
      description: String(entry?.description || '').slice(0, 500),
      auth: ['none', 'device', 'admin'].includes(entry?.auth) ? entry.auth : 'none',
      enabled: entry?.enabled === undefined ? true : Boolean(entry.enabled),
      builtin: false,
      mounted: Boolean(entry?.mounted),
      createdAt: now,
      updatedAt: now,
    };
    data.apis.push(row);
    await writeAll(opts.dir, data);
    return { ok: true, api: row };
  });
}

export async function updateApi(id, patch, opts = {}) {
  return withLock(async () => {
    const data = await readAll(opts.dir);
    const i = data.apis.findIndex((a) => a.id === id);
    if (i < 0) return { ok: false, error: '接口不存在' };
    const cur = data.apis[i];
    const next = { ...cur };
    if (typeof patch.name === 'string') next.name = patch.name.slice(0, 80);
    if (typeof patch.group === 'string') next.group = patch.group.slice(0, 40);
    if (typeof patch.description === 'string') next.description = patch.description.slice(0, 500);
    if (['none', 'device', 'admin'].includes(patch.auth)) next.auth = patch.auth;
    if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled;
    // path / method 不允许改 —— 改了就等于换了个接口，应删了重建
    next.updatedAt = new Date().toISOString();
    data.apis[i] = next;
    await writeAll(opts.dir, data);
    return { ok: true, api: next };
  });
}

export async function removeApi(id, opts = {}) {
  return withLock(async () => {
    const data = await readAll(opts.dir);
    const i = data.apis.findIndex((a) => a.id === id);
    if (i < 0) return { ok: false, error: '接口不存在' };
    // ⚠️ 内置接口不允许删除 —— 删了注册表项但路由还在，会让人误以为接口没了（误导比没有更危险）
    if (data.apis[i].builtin) return { ok: false, error: '内置接口不可删除，可改为停用' };
    data.apis.splice(i, 1);
    await writeAll(opts.dir, data);
    return { ok: true };
  });
}

/** 启停（这是注册表最有用的能力：一键下线高风险接口，不用改代码重启） */
export async function setEnabled(id, enabled, opts = {}) {
  return updateApi(id, { enabled: Boolean(enabled) }, opts);
}

// ───────────────────────── 路由发现与同步 ─────────────────────────

/**
 * 扫描 express app 实际挂载的路由。
 * 依赖 express 内部结构 `app._router.stack`（无公开 API，但稳定且广泛使用）。
 * 拿不到就返回空数组 —— 注册表降级为纯手工维护，不影响服务。
 */
export function discoverRoutes(app) {
  const out = [];
  try {
    const stack = app?._router?.stack || [];
    for (const layer of stack) {
      if (!layer?.route) continue;
      const p = layer.route.path;
      const methods = Object.keys(layer.route.methods || {}).filter((m) => layer.route.methods[m]);
      for (const m of methods) out.push({ method: m.toUpperCase(), path: normalizePath(p) });
    }
  } catch (e) {
    console.warn('[apiRegistry] 路由发现失败：', e?.message || e);
  }
  return out;
}

/**
 * 把代码里真实存在的路由同步进注册表。
 * · 新发现的 → 登记为内置（默认启用）
 * · 已登记但代码里没有的 → 标记 mounted:false（提示已下线）
 * · 已存在 → 只更新 mounted 状态，不动人工改过的名称/描述/开关
 */
export async function syncFromApp(app, opts = {}) {
  const routes = discoverRoutes(app);
  if (!routes.length) return { ok: false, error: '未发现任何路由', added: 0 };
  return withLock(async () => {
    const data = await readAll(opts.dir);
    const byId = new Map(data.apis.map((a) => [a.id, a]));
    let added = 0;
    const now = new Date().toISOString();
    for (const r of routes) {
      const id = apiId(r.method, r.path);
      const exist = byId.get(id);
      if (exist) {
        exist.mounted = true;
        exist.updatedAt = now;
        continue;
      }
      const row = {
        id,
        method: r.method,
        path: r.path,
        name: id,
        group: guessGroup(r.path),
        description: '',
        auth: guessAuth(r.path),
        enabled: true,
        builtin: true,
        mounted: true,
        createdAt: now,
        updatedAt: now,
      };
      data.apis.push(row);
      byId.set(id, row);
      added++;
    }
    const live = new Set(routes.map((r) => apiId(r.method, r.path)));

    /**
     * 版本迁移（一次性，幂等）：路由已从 /api/* 改挂 /api/v1/*。
     * 旧的无版本内置条目若留着，会因代码不再注册而被标成「失联」——但它其实仍由
     * 版本别名提供服务，显示失联会误导运维；更糟的是会形成
     * 「后台停用 v1 后旧路径仍能访问」的不一致（闸门只认 /api/v1/*）。
     * 因此把**存在 v1 对应项**的旧内置条目移除；v1 条目由上面的发现逻辑登记。
     */
    const beforePrune = data.apis.length;
    data.apis = data.apis.filter((a) => {
      if (!a.builtin || isVersioned(a.path)) return true; // 自定义/已带版本的一律保留
      return !live.has(apiId(a.method, toVersioned(a.path)));
    });
    const migrated = beforePrune - data.apis.length;

    // 标记失联条目（代码里已删，但注册表还留着）
    let stale = 0;
    for (const a of data.apis) {
      if (a.builtin && !live.has(a.id) && a.mounted !== false) {
        a.mounted = false;
        a.updatedAt = now;
        stale++;
      }
    }
    await writeAll(opts.dir, data);
    return { ok: true, discovered: routes.length, added, stale, migrated };
  });
}

/**
 * 分组/鉴权推断：先剥掉版本前缀再比对 ——
 * 否则 `/api/v1/works` 会因为不匹配 `/api/works` 全被归到「其他」，后台分组就废了。
 */
export function guessGroup(p) {
  const s = stripVersion(p);
  if (s.startsWith('/api/admin')) return '运维管理';
  if (s.startsWith('/api/works')) return '作品';
  if (s.startsWith('/api/account')) return '账户额度';
  if (s.startsWith('/api/wxpay') || s.startsWith('/api/wx/')) return '支付登录';
  if (s.startsWith('/api/safety') || s.startsWith('/api/report')) return '内容安全';
  if (s.startsWith('/api/generate') || s.startsWith('/api/job')) return '生成';
  if (s.startsWith('/audio')) return '静态资源';
  return '其他';
}

export function guessAuth(p) {
  const s = stripVersion(p);
  if (s.startsWith('/api/admin')) return 'admin';
  if (s.startsWith('/api/')) return 'device';
  return 'none';
}

// ───────────────────────── 运行时开关 ─────────────────────────

/**
 * 全局闸门：被停用的接口直接拒绝。
 * 挂载在所有路由之前即可（`app.use(apiGate())`）。
 *
 * ⚠️ 注册表是"空则不拦"设计 —— 没登记的接口不受影响，保证新加代码不会被误伤。
 */
export function apiGate(opts = {}) {
  return (req, res, next) => {
    let data;
    try {
      // 同步读：闸门在热路径上，不能每次 await 磁盘 IO
      data = readRegistrySync(opts.dir);
    } catch {
      return next();
    }
    const p = normalizePath(req.path || req.url || '');
    const method = String(req.method || 'GET').toUpperCase();
    for (const a of data.apis) {
      if (a.enabled !== false) continue;
      if (a.method !== method && a.method !== 'ALL') continue;
      if (!matchPath(a.path, p)) continue;
      return res.status(403).json({
        ok: false,
        error: '该接口已被管理员停用',
        errorCode: 'API_DISABLED',
        apiId: a.id,
      });
    }
    next();
  };
}

let syncCache = { at: 0, dir: null, data: { apis: [] } };

/** 闸门用的同步读 + 短缓存（避免每个请求都读盘） */
function readRegistrySync(dir) {
  const now = Date.now();
  if (syncCache.dir === (dir || null) && now - syncCache.at < 2000) return syncCache.data;
  let data = { apis: [] };
  try {
    data = JSON.parse(readFileSync(fileAbs(dir), 'utf8'));
    if (!Array.isArray(data?.apis)) data = { apis: [] };
  } catch {
    data = { apis: [] };
  }
  syncCache = { at: now, dir: dir || null, data };
  return data;
}

/** 清空闸门缓存（测试用 / 管理员改完开关后立即生效用） */
export function __clearGateCache() {
  syncCache = { at: 0, dir: null, data: { apis: [] } };
}

/** 后台概览 */
export async function getRegistryStats(opts = {}) {
  const apis = await listApis(opts);
  return {
    ok: true,
    total: apis.length,
    enabled: apis.filter((a) => a.enabled !== false).length,
    disabled: apis.filter((a) => a.enabled === false).length,
    builtin: apis.filter((a) => a.builtin).length,
    custom: apis.filter((a) => !a.builtin).length,
    unmounted: apis.filter((a) => a.mounted === false).length,
    byGroup: apis.reduce((m, a) => {
      m[a.group || '其他'] = (m[a.group || '其他'] || 0) + 1;
      return m;
    }, {}),
  };
}

export const __test = { fileAbs, normalizePath, matchPath, guessGroup, guessAuth };
