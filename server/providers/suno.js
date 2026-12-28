// 阶段4：SUNO（国内代理商 open.suno.cn）出歌
//
// 真实接口契约（来自 open.suno.cn 官方文档，已实测）：
//   提交：POST /api/v1/music/generate
//         - 灵感模式   { gpt_description_prompt, mv, make_instrumental }
//         - 自定义模式 { prompt(歌词), tags(风格), negative_tags, mv, title,
//                        make_instrumental, metadata:{create_mode:'custom', vocal_gender, control_sliders} }
//         返回 { code:200, data:{ task_ids:[t1, t2] } }  ← 固定 2 个，一次出两首歌
//   查询：GET /api/v1/music/task?id=xxx
//         data.status            : pending | processing | completed | failed
//         data.result.status     : 1 排队 / 2 生成中 / 3 完成 / 4 失败
//         data.result.fileInfo.mp3Url  ← 音频（⚠️ 仅 1 小时有效，必须转存）
//         data.result.fileInfo.cosUrl  ← 封面
//         data.result.fileInfo.duration← 时长（秒）
//         data.result.custom_id        ← Suno 歌曲唯一 ID（后续延长/翻唱用）
//         data.result.proxy_url        ← 本站临时签名代理地址（优先用）
//
// 鉴权：Authorization: Bearer <API_KEY>

/** 拼接 base 与 path，自动去掉重复的路径段（base 带/不带 /api/v1 都能用） */
export function joinUrl(base, path) {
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

function cfg() {
  const base = process.env.SUNO_AGENT_BASE_URL;
  const key = process.env.SUNO_AGENT_API_KEY;
  if (!base || !key) {
    throw new Error('SUNO 代理商未配置：请在 .env 设置 SUNO_AGENT_BASE_URL / SUNO_AGENT_API_KEY');
  }
  const headerName = process.env.SUNO_AUTH_HEADER || 'Authorization';
  const prefix = (process.env.SUNO_AUTH_PREFIX ?? 'Bearer').trim();
  const headers = { 'Content-Type': 'application/json' };
  headers[headerName] = prefix ? `${prefix} ${key}` : key;
  return { base: base.trim().replace(/\/+$/, ''), headers };
}

/**
 * 提交生成任务 → { taskIds: string[] }（代理商固定返回 2 个）
 * @param {{lyrics:string, styleTags:string, title?:string, negativeTags?:string,
 *          vocalGender?:'m'|'f', sliders?:{style_weight?:number,weirdness_constraint?:number,audio_weight?:number,aug_creativity?:number}}} p
 */
export async function submitSong({
  lyrics,
  styleTags,
  stylePrompt,
  title,
  negativeTags,
  vocalGender,
  sliders,
  makeInstrumental = false,
  durationSec,
} = {}) {
  const { base, headers } = cfg();
  const path = process.env.SUNO_SUBMIT_PATH || '/api/v1/music/generate';
  const mv = (process.env.SUNO_MODEL || 'chirp-hawk-wild').trim();

  const meta = { create_mode: 'custom' };
  if (vocalGender === 'm' || vocalGender === 'f') meta.vocal_gender = vocalGender;
  if (sliders && typeof sliders === 'object') {
    const cs = {};
    const allowed = ['style_weight', 'weirdness_constraint', 'audio_weight', 'aug_creativity'];
    for (const k of allowed) {
      const v = Number(sliders[k]);
      if (!Number.isFinite(v)) continue;
      cs[k] = k === 'aug_creativity'
        ? Math.max(0, Math.min(4, v))
        : Math.max(0, Math.min(1, v));
    }
    if (Object.keys(cs).length) {
      meta.control_sliders = cs;
      meta.can_control_sliders = Object.keys(cs);
    }
  }

  // V6_WILD 默认「差异优先」（2026-12-29 实测后上调）：
  //   上游对同一请求只扩写**一份**编曲描述、两首 take 共用 —— 能拉开 A/B 的只有这几个滑杆。
  //   creativity=4（苏诺之音「多样性」拉满：同批两首风格差异最大）；weirdness≈0.72 多留探索；
  //   style_weight≈0.4 让标签别把两首锁成同一套编曲。
  const envCreativity = Number(process.env.SUNO_AUG_CREATIVITY ?? 4);
  const envWeird = Number(process.env.SUNO_WEIRDNESS ?? 0.72);
  const envStyleWeight = Number(process.env.SUNO_STYLE_WEIGHT ?? 0.4);
  meta.control_sliders = { ...(meta.control_sliders || {}) };
  if (!Number.isFinite(Number(meta.control_sliders.aug_creativity)) && Number.isFinite(envCreativity)) {
    meta.control_sliders.aug_creativity = Math.max(0, Math.min(4, envCreativity));
  }
  if (!Number.isFinite(Number(meta.control_sliders.weirdness_constraint)) && Number.isFinite(envWeird)) {
    meta.control_sliders.weirdness_constraint = Math.max(0, Math.min(1, envWeird));
  }
  if (!Number.isFinite(Number(meta.control_sliders.style_weight)) && Number.isFinite(envStyleWeight)) {
    meta.control_sliders.style_weight = Math.max(0, Math.min(1, envStyleWeight));
  }
  if (Object.keys(meta.control_sliders).length) {
    meta.can_control_sliders = Object.keys(meta.control_sliders);
  }

  const payload = {
    // —— SUNO 自定义模式：歌词 + 风格标签 ——
    prompt: lyrics || '',
    tags: styleTags || stylePrompt || '',
    mv,
    title: title || '未命名旋律',
    make_instrumental: Boolean(makeInstrumental),
  };
  // 期望时长（秒，上游允许 10–360）：不传时上游常只出 1–2 分钟；实测传 180 → 两首都在 3:00 左右
  const dur = Number(durationSec);
  if (Number.isFinite(dur) && dur >= 10) payload.duration = Math.round(Math.min(360, dur));
  const neg = negativeTags ?? process.env.SUNO_NEGATIVE_TAGS;
  if (neg && String(neg).trim()) payload.negative_tags = String(neg).trim();
  if (Object.keys(meta).length > 1) payload.metadata = meta;

  const url = joinUrl(base, path);
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload) });
  const raw = await res.text();
  if (!res.ok) throw new Error(`SUNO 提交失败 ${res.status} @${url}: ${raw.slice(0, 400)}`);

  const data = safeJson(raw);
  const list = data?.data?.task_ids || data?.task_ids || data?.data?.taskIds || data?.taskIds;
  const ids = Array.isArray(list) ? list.filter(Boolean).map(String) : [];
  if (!ids.length) {
    const one = data?.data?.task_id || data?.task_id || data?.data?.id || data?.id;
    if (one) ids.push(String(one));
  }
  if (!ids.length) throw new Error(`SUNO 提交成功但未取到 task_id，原始返回：${raw.slice(0, 400)}`);
  // costFen：本次 HTTP 请求的实际成本（分）。当前口径：约 ¥0.40 / 请求，固定返回 2 首。
  const { pricePerRequestCNY } = describe();
  return { taskIds: ids, raw: data, submitted: payload, url, costFen: Math.round(pricePerRequestCNY * 100) };
}

/** 查询单个任务 → 归一化为 { status, audioUrl, coverUrl, duration, customId, title } */
export async function querySong(taskId) {
  const { base, headers } = cfg();
  const tpl = process.env.SUNO_QUERY_PATH || '/api/v1/music/task?id={id}';
  const url = joinUrl(base, tpl.replace('{id}', encodeURIComponent(taskId)));

  const res = await fetch(url, { method: 'GET', headers });
  const raw = await res.text();
  if (!res.ok) throw new Error(`SUNO 查询失败 ${res.status} @${url}: ${raw.slice(0, 400)}`);

  const data = safeJson(raw);
  const node = data?.data ?? data;
  const result = node?.result ?? {};
  const fileInfo = result?.fileInfo || node?.fileInfo || {};

  const statusStr = String(node?.status ?? result?.status ?? '').toLowerCase();
  const statusNum = Number(typeof result?.status === 'number' ? result.status : NaN);

  let status = 'processing';
  if (statusStr.includes('complet') || statusNum === 3) status = 'success';
  else if (statusStr.includes('fail') || statusStr.includes('error') || statusNum === 4) status = 'failed';
  else if (statusStr.includes('pending') || statusStr.includes('queue') || statusNum === 1) status = 'pending';
  else if (statusStr.includes('process') || statusNum === 2) status = 'processing';

  // 音频地址来源（实测坑）：
  //   fileInfo.mp3Url 是真 MP3；proxy_url 是本站代理，实测可能指向 .m4a 源。
  //   因为我们会立刻转存到本地，1 小时时效不成问题，所以优先取真 MP3，proxy_url 作备选。
  const mp3 = fileInfo?.mp3Url || fileInfo?.mp3_url || '';
  const proxy = result?.proxy_url || node?.proxy_url || '';
  const others = [fileInfo?.wavUrl, fileInfo?.m4aUrl, fileInfo?.url].filter(Boolean);
  const audioUrl = mp3 || proxy || others[0] || '';
  const audioAlternates = [proxy, ...others].filter((u) => u && u !== audioUrl);
  if (!audioUrl && status === 'success') status = 'processing';

  // extend 是 JSON 字符串，里面常有 title / 封面 / 歌词等详情
  let ext = {};
  try {
    const e = result?.extend ?? node?.extend;
    if (typeof e === 'string' && e.trim()) ext = JSON.parse(e);
    else if (e && typeof e === 'object') ext = e;
  } catch { /* ignore */ }
  const extSong = Array.isArray(ext) ? (ext[0] || {}) : (ext?.data?.[0] || ext || {});

  return {
    status,
    taskId,
    audioUrl,
    audioAlternates,
    coverUrl: fileInfo?.cosUrl || fileInfo?.imageUrl || fileInfo?.image_url || extSong?.image_url || '',
    duration: Number(fileInfo?.duration || extSong?.duration || 0) || null,
    customId: result?.custom_id || node?.custom_id || extSong?.id || '',
    title: result?.title || node?.title || extSong?.title || '',
    failedReason: status === 'failed' ? (result?.msg || result?.message || node?.message || '') : '',
    rawStatus: node?.status ?? result?.status,
  };
}

// ---------------------------------------------------------------
// 歌词时间戳（¥0.01/次 = 1 积分）—— 用于把短歌落点**精确对到副歌**
//
//   POST /api/v1/music/aligned-lyrics   { lyrics, suno_id }
//     → { code:200, data:{ task_id, status:'pending' } }
//   GET  /api/v1/music/task?id=<task_id>  （轮询，3~5s）
//     → 完成后 JSON.parse(result.extend).alignment = [{ word, start_s, end_s }]
//
// 注意：suno_id 必须是**已完成歌曲的 custom_id**（不是纯数字的 task_id）。
// ---------------------------------------------------------------

/** 提交歌词对齐请求 → taskId */
export async function submitAlignedLyrics({ lyrics, sunoId } = {}) {
  const { base, headers } = cfg();
  const text = String(lyrics || '').trim();
  const id = String(sunoId || '').trim();
  if (!text) throw new Error('aligned-lyrics 需要歌词内容');
  if (!id) throw new Error('aligned-lyrics 需要已完成歌曲的 suno_id(custom_id)');

  const path = process.env.SUNO_ALIGN_PATH || '/api/v1/music/aligned-lyrics';
  const url = joinUrl(base, path);
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ lyrics: text, suno_id: id }),
  });
  const raw = await res.text();
  if (!res.ok) throw new Error(`歌词时间戳提交失败 ${res.status} @${url}: ${raw.slice(0, 300)}`);

  const data = safeJson(raw);
  const taskId =
    data?.data?.task_id ?? data?.data?.taskId ?? data?.data?.id ??
    data?.task_id ?? data?.taskId ?? data?.id ?? null;

  const codeNum = Number(data?.code);
  if (Number.isFinite(codeNum) && codeNum !== 200) {
    throw new Error(`歌词时间戳提交被拒 code=${codeNum}: ${String(data?.message || raw).slice(0, 200)}`);
  }
  if (!taskId) {
    // 有的实现是同步直接返回 alignment，不返回 task_id
    const direct = extractAlignment(data);
    if (direct.length) return { taskId: null, alignment: direct, raw: data };
    throw new Error(`歌词时间戳提交成功但未取到 task_id：${raw.slice(0, 300)}`);
  }
  return { taskId: String(taskId), alignment: [], raw: data };
}

/** 从任意形状的返回体里尽力抠出 alignment 数组（各实现字段名不一） */
export function extractAlignment(node) {
  const seen = new Set();
  const stack = [node];
  while (stack.length) {
    const cur = stack.pop();
    if (!cur || typeof cur !== 'object' || seen.has(cur)) continue;
    seen.add(cur);

    for (const key of ['alignment', 'aligned_lyrics', 'alignedLyrics', 'timecodes', 'words', 'lyrics_alignment']) {
      const v = cur[key];
      if (Array.isArray(v) && v.length && typeof v[0] === 'object') return v;
    }
    // extend 常是 JSON 字符串，里面还有一层
    for (const key of ['extend', 'extended', 'result', 'data']) {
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

/**
 * 拿歌词时间戳（提交 + 轮询）。
 * **失败一律不抛**，返回 { ok:false, error } —— 短歌落点拿不到只是回退到启发式，不该拖垮主流程。
 * @param {{lyrics:string, sunoId:string, timeoutMs?:number, intervalMs?:number}} p
 * @returns {Promise<{ok:boolean, alignment:Array<{word:string,start:number,end:number}>, error?:string, polls?:number}>}
 */
export async function fetchAlignedLyrics({ lyrics, sunoId, timeoutMs = 45000, intervalMs = 3000 } = {}) {
  if (String(process.env.SUNO_ALIGN_LYRICS || '1') === '0') {
    return { ok: false, alignment: [], error: '已被 SUNO_ALIGN_LYRICS=0 关闭' };
  }
  try {
    const submitted = await submitAlignedLyrics({ lyrics, sunoId });
    let list = normalizeAlignment(submitted.alignment);
    if (list.length) return { ok: true, alignment: list, polls: 0 };

    const deadline = Date.now() + Math.max(3000, Number(timeoutMs) || 45000);
    const wait = Math.max(1000, Number(intervalMs) || 3000);
    let polls = 0;

    while (Date.now() < deadline) {
      await sleep(wait);
      polls++;
      const { base, headers } = cfg();
      const tpl = process.env.SUNO_QUERY_PATH || '/api/v1/music/task?id={id}';
      const url = joinUrl(base, tpl.replace('{id}', encodeURIComponent(submitted.taskId)));
      const res = await fetch(url, { method: 'GET', headers });
      const raw = await res.text();
      if (!res.ok) continue;

      const data = safeJson(raw);
      const node = data?.data ?? data;
      const statusStr = String(node?.status ?? node?.result?.status ?? '').toLowerCase();
      if (statusStr.includes('fail') || statusStr.includes('error')) {
        return { ok: false, alignment: [], error: `对齐任务失败：${String(node?.message || '').slice(0, 160)}`, polls };
      }
      const found = normalizeAlignment(extractAlignment(data));
      if (found.length) return { ok: true, alignment: found, polls };
      if (statusStr.includes('complet')) {
        return { ok: false, alignment: [], error: '对齐任务已完成但未解析出 alignment', polls };
      }
    }
    return { ok: false, alignment: [], error: `对齐任务轮询超时（${polls} 次）`, polls };
  } catch (e) {
    return { ok: false, alignment: [], error: String(e?.message || e) };
  }
}

/** 归一化：[{word, start_s, end_s}] → [{word, start, end}]，丢掉无效项 */
function normalizeAlignment(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const word = String(it.word ?? it.text ?? it.word_text ?? '').trim();
    const start = Number(it.start_s ?? it.start ?? it.startS ?? it.start_time ?? NaN);
    const end = Number(it.end_s ?? it.end ?? it.endS ?? it.end_time ?? NaN);
    if (!word) continue;
    if (!Number.isFinite(start)) continue;
    out.push({ word, start, end: Number.isFinite(end) ? end : start });
  }
  return out;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function safeJson(text) {
  try { return JSON.parse(text); } catch { return { _raw: text }; }
}

/** 是否已配置代理商凭据（provider 注册层据此判断兜底是否可用） */
export function isConfigured() {
  return Boolean(process.env.SUNO_AGENT_BASE_URL && process.env.SUNO_AGENT_API_KEY);
}

/** 给 /api/health 用的能力声明 */
export function describe() {
  return {
    name: 'suno',
    vendor: '境内代理商（open.suno.cn）',
    base: process.env.SUNO_AGENT_BASE_URL || '',
    model: process.env.SUNO_MODEL || 'chirp-hawk-wild',
    pricePerRequestCNY: 0.40,
    pricePerSongCNY: 0.20,
    pricePerAlignCNY: 0.01,
    supportsAlignedLyrics: true,
    configured: isConfigured(),
    fanout: 2, // 一次提交固定返回 2 个任务
  };
}
