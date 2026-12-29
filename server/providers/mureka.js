// 阶段4（备选）：Mureka（昆仑万维）出歌
//
// 真实接口契约（来自 platform.mureka.cn / platform.mureka.ai 官方文档）：
//   提交：POST /v1/song/generate
//         { lyrics, model, prompt | desc, title }
//         → { id, created_at, model, status:'preparing', trace_id }
//   查询：GET  /v1/song/query/{task_id}
//         → { id, status:'preparing'|'completed'|'failed', choices:[{url, duration, ...}], trace_id }
//   重置：POST /v1/song/reset/{task_id}
//   错误：HTTP >= 400，体形如 { error:{ message }, trace_id }
//         （401 = key 错；429 = 并发超限或余额耗尽；503 = 引擎过载可稍后重试）
//   鉴权：Authorization: Bearer <API_KEY>
//
// ⚠️ 与 SUNO 的三点关键差异（会直接影响产品表现，别忽略）：
//   1) **没有歌词时间戳接口** → R10 的"副歌精确落点"会退化为比例启发式，
//      高光切片会回退到约 30% 位置的比例启发式，因此只作为故障备用。
//   2) 每个请求显式 `n:1`，因此 **1 个 task = 1 首歌**；
//      需要 2 个独立任务时用 MUREKA_FANOUT=2 并发提交两次 —— ⚠️ 计费翻倍。
//   3) 计费按**实际交付的歌曲数**计，mureka-7.6 = ¥0.25/首。
//
// 主体资质：Mureka 由昆仑万维（境内主体）运营，可申请算法备案材料 —— 见
//   docs/上线决策备忘-AI音乐生成与技术备案路径.md

/** 与 suno.js 保持同一套 joinUrl 语义，避免两处 base 拼接行为不一致 */
import { timeoutSignal } from '../utils/upstream.js';
function joinUrl(base, path) {
  const b = String(base || '').trim().replace(/\/+$/, '');
  let p = String(path || '').trim();
  if (/^https?:\/\//i.test(p)) return p;
  if (!p.startsWith('/')) p = '/' + p;

  const bSeg = b.split('/').filter(Boolean);
  const pSeg = p.split('/').filter(Boolean);

  let overlap = 0;
  const max = Math.min(bSeg.length, pSeg.length);
  for (let k = max; k > 0; k--) {
    const tail = bSeg.slice(bSeg.length - k).join('/').toLowerCase();
    const head = pSeg.slice(0, k).join('/').toLowerCase();
    if (tail === head) { overlap = k; break; }
  }
  return b + '/' + pSeg.slice(overlap).join('/');
}

function normalizeModelId(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'mureka-7.6';
  const k = s.toLowerCase().replace(/\s+/g, '');
  const aliases = {
    'v7.6': 'mureka-7.6',
    '7.6': 'mureka-7.6',
    'mureka7.6': 'mureka-7.6',
    'v8': 'mureka-8',
    '8': 'mureka-8',
    'mureka8': 'mureka-8',
    'v9': 'mureka-9',
    '9': 'mureka-9',
    'mureka9': 'mureka-9',
    'v9.5': 'mureka-9.5',
    '9.5': 'mureka-9.5',
    'mureka9.5': 'mureka-9.5',
    'o2': 'mureka-o2',
  };
  return aliases[k] || k;
}

/** 是否已配置 Mureka（主链路可据此决定要不要走兜底） */
export function isConfigured() {
  return Boolean(process.env.MUREKA_API_KEY);
}

function cfg() {
  const base = process.env.MUREKA_BASE_URL || 'https://api.mureka.cn';
  const key = process.env.MUREKA_API_KEY;
  if (!key) {
    throw new Error('Mureka 未配置：请在 .env 设置 MUREKA_API_KEY（国内站为 platform.mureka.cn 申请的 key）');
  }
  const headerName = process.env.MUREKA_AUTH_HEADER || 'Authorization';
  const prefix = (process.env.MUREKA_AUTH_PREFIX ?? 'Bearer').trim();
  const headers = { 'Content-Type': 'application/json' };
  headers[headerName] = prefix ? `${prefix} ${key}` : key;
  return { base: String(base).trim().replace(/\/+$/, ''), headers };
}

/**
 * 提交生成任务。
 * @param {{lyrics:string, styleTags?:string, stylePrompt?:string, title?:string,
 *          negativeTags?:string, vocalGender?:'m'|'f', sliders?:object, makeInstrumental?:boolean}} p
 * @returns {Promise<{taskIds:string[], provider:'mureka', raw:object, submitted:object}>}
 */
export async function submitSong({
  lyrics,
  styleTags,
  stylePrompt,
  title,
  negativeTags,
  makeInstrumental = false,
} = {}) {
  const { base, headers } = cfg();
  const path = process.env.MUREKA_SUBMIT_PATH || '/v1/song/generate';
  const url = joinUrl(base, path);
  const model = normalizeModelId(process.env.MUREKA_MODEL || 'mureka-7.6');

  // Mureka 用 prompt/desc 描述风格；把我们的风格标签拼成一句短语最稳。
  const styleText = [styleTags, stylePrompt].filter(Boolean).join(', ').trim();
  const body = {
    lyrics: String(lyrics || ''),
    model,
    // 官方默认 n=2。我们显式固定 n=1，让“一个 task = 一首歌”，
    // 再由 fanout=2 精确构成 A/B 两首，避免请求数与歌曲数叠乘失控。
    n: 1,
    prompt: styleText || 'pop, warm vocal',
  };
  if (title) body.title = String(title);
  if (negativeTags && String(negativeTags).trim()) {
    // Mureka 无独立 negative_tags 字段，退化为附加在描述尾部
    body.prompt = `${body.prompt}, avoid: ${String(negativeTags).trim()}`;
  }
  if (makeInstrumental) {
    // 纯音乐走独立端点；此处降级为提示词约束，避免改变主链路调用形状
    body.prompt = `${body.prompt}, instrumental only, no vocals`;
  }

  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: timeoutSignal('SUNO_SUBMIT_TIMEOUT_MS', 60_000) });
  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(`Mureka 提交失败 ${res.status} @${url}: ${rawText.slice(0, 400)}`);
  }

  const data = safeJson(rawText);
  const id = data?.id ?? data?.data?.id ?? data?.task_id ?? data?.data?.task_id;
  if (!id) {
    throw new Error(`Mureka 提交成功但未取到 task id，原始返回：${rawText.slice(0, 400)}`);
  }

  // MUREKA_FANOUT>1 时并发多次提交，凑出与 SUNO 一致的"N 首歌"体验；⚠️ 计费 ×N
  const fanout = Math.max(1, Math.min(3, Number(process.env.MUREKA_FANOUT) || 2));
  const taskIds = [String(id)];
  for (let i = 1; i < fanout; i++) {
    try {
      const r2 = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: timeoutSignal('SUNO_SUBMIT_TIMEOUT_MS', 60_000) });
      const t2 = await r2.text();
      const d2 = safeJson(t2);
      const id2 = d2?.id ?? d2?.data?.id ?? d2?.task_id;
      if (id2) taskIds.push(String(id2));
    } catch { /* 追加提交失败不影响主任务 */ }
  }

  // costFen：本次提交的实际成本（分）。Mureka 每首一次独立 HTTP 提交，故 = pricePerSongCNY×100 × 实际提交数(taskIds.length)
  const { pricePerSongCNY } = describe();
  return { taskIds, provider: 'mureka', raw: data, submitted: body, costFen: Math.round(pricePerSongCNY * 100) * taskIds.length };
}

/** 查询单个任务 → 归一化为与 suno.js 完全一致的形状 */
export async function querySong(taskId) {
  const { base, headers } = cfg();
  const tpl = process.env.MUREKA_QUERY_PATH || '/v1/song/query/{id}';
  const url = joinUrl(base, tpl.replace('{id}', encodeURIComponent(taskId)));

  const res = await fetch(url, { method: 'GET', headers, signal: timeoutSignal('SUNO_QUERY_TIMEOUT_MS', 20_000) });
  const rawText = await res.text();
  if (!res.ok) throw new Error(`Mureka 查询失败 ${res.status} @${url}: ${rawText.slice(0, 400)}`);

  const data = safeJson(rawText);
  const node = data?.data ?? data;

  const statusStr = String(node?.status ?? '').toLowerCase();
  let status = 'processing';
  if (statusStr.includes('complet') || statusStr.includes('success') || statusStr.includes('succeed')) status = 'success';
  else if (statusStr.includes('fail') || statusStr.includes('error')) status = 'failed';
  else if (statusStr.includes('prepar') || statusStr.includes('queue') || statusStr.includes('pending')) status = 'pending';

  // 交付物可能在 choices / songs / data 下，字段名也各家不一 —— 全部兜一遍
  const choices = pickArray(node, ['choices', 'songs', 'tracks', 'data']);
  const first = choices[0] || {};

  const audioUrl = first.url || first.mp3_url || first.audio_url || first.file_url ||
    node?.url || node?.mp3_url || '';
  const coverUrl = first.cover_url || first.image_url || first.cover || node?.cover_url || '';
  const duration = Number(first.duration || node?.duration || 0) || null;

  if (!audioUrl && status === 'success') status = 'processing';

  return {
    status,
    taskId,
    audioUrl,
    audioAlternates: choices.slice(1).map((c) => c?.url || c?.mp3_url).filter(Boolean),
    coverUrl,
    duration,
    // Mureka 的稳定歌曲 ID（用于后续 extend / 时间戳类能力）
    customId: first.id || node?.song_id || node?.id || '',
    title: first.title || node?.title || '',
    failedReason: status === 'failed' ? (node?.error?.message || node?.message || '') : '',
    rawStatus: node?.status,
    // 附带多首候选（choices>1 时前端可做 AB 选择）
    variants: choices.length,
  };
}

/**
 * Mureka **不提供歌词时间戳接口** → 一律返回 ok:false，让上层回退到比例启发式。
 * 保留 MUREKA_ALIGN_LYRICS=1 时的 best-effort 解析（若某天 choices 里带回
 * lyrics_sections 的起止秒，可零改动接入），但默认关闭，避免误判。
 */
export async function fetchAlignedLyrics({ lyrics, sunoId } = {}) {
  if (String(process.env.MUREKA_ALIGN_LYRICS || '0') === '0') {
    return {
      ok: false,
      alignment: [],
      error: 'Mureka 未提供歌词时间戳接口，高光落点走比例启发式',
    };
  }
  try {
    const q = await querySong(sunoId);
    const list = normalizeAlignment(extractAlignment(q));
    if (!list.length) return { ok: false, alignment: [], error: 'Mureka 返回体中没有可用的时间戳字段' };
    return { ok: true, alignment: list, polls: 0 };
  } catch (e) {
    return { ok: false, alignment: [], error: String(e?.message || e) };
  }
}

/** 从任意形状里抠出候选歌曲数组 */
function pickArray(node, keys) {
  for (const k of keys) {
    const v = node?.[k];
    if (Array.isArray(v) && v.length) return v.filter((x) => x && typeof x === 'object');
  }
  return [];
}

/** 从任意形状里尽力抠出 alignment（复用与 SUNO 相同的字段候选集） */
function extractAlignment(node) {
  const seen = new Set();
  const stack = [node];
  while (stack.length) {
    const cur = stack.pop();
    if (!cur || typeof cur !== 'object' || seen.has(cur)) continue;
    seen.add(cur);

    for (const key of ['alignment', 'aligned_lyrics', 'lyrics_sections', 'timecodes', 'words']) {
      const v = cur[key];
      if (Array.isArray(v) && v.length && typeof v[0] === 'object') return v;
    }
    for (const key of ['choices', 'extend', 'result', 'data', 'songs']) {
      const v = cur[key];
      if (typeof v === 'string' && v.trim().startsWith('{')) {
        try { stack.push(JSON.parse(v)); } catch { /* ignore */ }
      } else if (v && typeof v === 'object') {
        stack.push(v);
      }
    }
  }
  return [];
}

function normalizeAlignment(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const word = String(it.word ?? it.text ?? it.lyric ?? '').trim();
    const start = Number(it.start_s ?? it.start ?? it.startS ?? it.start_time ?? NaN);
    const end = Number(it.end_s ?? it.end ?? it.endS ?? it.end_time ?? NaN);
    if (!word || !Number.isFinite(start)) continue;
    out.push({ word, start, end: Number.isFinite(end) ? end : start });
  }
  return out;
}

function safeJson(text) {
  try { return JSON.parse(text); } catch { return { _raw: text }; }
}

/** 给 /api/health 用的能力声明 */
export function describe() {
  return {
    name: 'mureka',
    vendor: '昆仑万维（境内主体，可申请算法备案材料）',
    base: process.env.MUREKA_BASE_URL || 'https://api.mureka.cn',
    model: normalizeModelId(process.env.MUREKA_MODEL || 'mureka-7.6'),
    pricePerSongCNY: 0.25,
    supportsAlignedLyrics: false,
    configured: isConfigured(),
    fanout: Math.max(1, Math.min(3, Number(process.env.MUREKA_FANOUT) || 2)),
  };
}
