// 出歌模型注册层（provider registry）
//
// 目的：把「用哪个大模型出歌」变成**一个环境变量**，主链路代码不再直接依赖某个厂商。
//   SONG_PROVIDER=suno | mureka          ← 主模型
//   SONG_PROVIDER_FALLBACK=mureka        ← 可选兜底（主模型提交失败时自动切）
//
// ⚠️ 关键设计约束：**提交与轮询必须落在同一个厂商**。
//    任务 ID 只在自己的厂商里有效，所以 submitSong 会把实际使用的 provider
//    一起返回，由调用方（pipeline）记在 job 上，轮询时按 job 上记的 provider 路由。
//    否则一旦中途切厂商，轮询会拿着 A 的 taskId 去问 B，必然查不到。

import * as suno from './suno.js';
import * as mureka from './mureka.js';
import { modelRouting } from '../modelSettings.js';

export const PROVIDERS = { suno, mureka };

export function resolveProviderName(explicit) {
  const n = String(explicit || modelRouting().primary || 'suno').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(PROVIDERS, n) ? n : 'suno';
}

/** 主模型名 / 兜底模型名（兜底为空表示不启用） */
export function getRouting() {
  const primary = resolveProviderName();
  const fbRaw = String(modelRouting().fallback || '').trim().toLowerCase();
  const fallback = fbRaw && fbRaw !== primary && Object.prototype.hasOwnProperty.call(PROVIDERS, fbRaw) ? fbRaw : '';
  return { primary, fallback };
}

/**
 * 提交出歌任务，主模型失败时按配置兜底。
 * @returns {Promise<{taskIds:string[], provider:string, usedFallback:boolean, primaryError?:string, raw:object, submitted:object}>}
 */
export async function submitSong(params = {}) {
  const { primary, fallback } = getRouting();
  try {
    const r = await PROVIDERS[primary].submitSong(params);
    return { ...r, provider: primary, usedFallback: false };
  } catch (e) {
    const primaryError = String(e?.message || e);
    if (!fallback) throw e;

    // 兜底只在**配置了且已具备凭据**时生效，避免用一个空配置的厂商覆盖真实错误
    const impl = PROVIDERS[fallback];
    if (typeof impl.isConfigured === 'function' && !impl.isConfigured()) {
      const err = new Error(`${primary} 提交失败，且兜底 ${fallback} 未配置凭据：${primaryError}`);
      err.primaryError = primaryError;
      throw err;
    }
    try {
      const r = await impl.submitSong(params);
      return { ...r, provider: fallback, usedFallback: true, primaryError };
    } catch (e2) {
      const err = new Error(
        `主模型 ${primary} 提交失败（${primaryError}）；兜底 ${fallback} 也失败（${String(e2?.message || e2)}）`
      );
      err.primaryError = primaryError;
      throw err;
    }
  }
}

/**
 * 查询任务。**provider 必须与提交时一致**（由 job 记录并传入）。
 * 未传时退化为当前主模型，仅为兼容旧调用。
 */
export async function querySong(taskId, providerName) {
  const name = resolveProviderName(providerName);
  return PROVIDERS[name].querySong(taskId);
}

/**
 * 歌词时间戳（R10 副歌落点）。provider 不支持时返回 ok:false，
 * 上层会自然回退到比例启发式，不会拖垮主流程。
 */
export async function fetchAlignedLyrics(params = {}, providerName) {
  const name = resolveProviderName(providerName);
  const impl = PROVIDERS[name];
  if (typeof impl.fetchAlignedLyrics !== 'function') {
    return { ok: false, alignment: [], error: `${name} 未实现歌词时间戳能力` };
  }
  return impl.fetchAlignedLyrics(params);
}

/** 供 /api/health 展示的路由与能力快照 */
export function describeProviders() {
  const out = {};
  for (const [name, impl] of Object.entries(PROVIDERS)) {
    out[name] = typeof impl.describe === 'function' ? impl.describe() : { name, configured: true };
  }
  return { routing: getRouting(), providers: out };
}
