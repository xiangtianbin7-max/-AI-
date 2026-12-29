/**
 * 生成参数（knobs）白名单与清洗。
 *
 * 为什么要有：网页端开放了更多创作选项（曲风、乐器、嗓音、排除元素、高级滑杆），
 * 这些值会原样拼进出歌提示词。客户端可以随便改请求体，所以服务端必须：
 *   - 只收认识的字段，其余丢弃；
 *   - 字符串去掉控制字符和容易干扰提示词结构的符号，并限制长度；
 *   - 数字限定范围，布尔值强制成布尔；
 *   - 乐器最多 4 个。
 * 小程序现有字段（style / structureMood / instruments / makeInstrumental）全部兼容。
 */

import { sanitizeChosen } from './styleTags.js';
import { FAMILY_IDS } from './recipes.js';
import { MOODS, TRACKS } from './recipePicker.js';

const STRIP =/[\u0000-\u001f\u007f<>{}[\]\\`|]/g;

function str(v, max) {
  if (typeof v !== 'string') return undefined;
  const s = v.replace(STRIP, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  return s || undefined;
}

function num(v, min, max) {
  const n = Number(v);
  if (v === null || v === undefined || v === '' || !Number.isFinite(n)) return undefined;
  return Math.max(min, Math.min(max, n));
}

const SLIDER_RANGE = {
  style_weight: [0, 1],
  weirdness_constraint: [0, 1],
  audio_weight: [0, 1],
  aug_creativity: [0, 4],
};

export const KNOB_LIMITS = Object.freeze({
  style: 80, rhythm: 40, vocal: 80, structureMood: 120, tags: 160, negativeTags: 120, title: 40,
  instrument: 40, instrumentsText: 120, instrumentsMax: 4,
});

export function sanitizeKnobs(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const key of ['style', 'rhythm', 'vocal', 'structureMood', 'tags', 'negativeTags', 'title']) {
    const v = str(raw[key], KNOB_LIMITS[key]);
    if (v) out[key] = v;
  }
  if (Array.isArray(raw.instruments)) {
    const list = raw.instruments.map((x) => str(x, KNOB_LIMITS.instrument)).filter(Boolean).slice(0, KNOB_LIMITS.instrumentsMax);
    if (list.length) out.instruments = list;
  } else {
    const v = str(raw.instruments, KNOB_LIMITS.instrumentsText);
    if (v) out.instruments = v;
  }
  const single = str(raw.instrument, KNOB_LIMITS.instrument);
  if (single && !out.instruments) out.instrument = single;
  // 旋钮刻度 id（小程序 2.0.4+ / 新网页包）：只认白名单里的值
  if (FAMILY_IDS.includes(raw.styleId)) out.styleId = raw.styleId;
  if (Object.hasOwn(MOODS, String(raw.moodId || ''))) out.moodId = raw.moodId;
  if (Object.hasOwn(TRACKS, String(raw.trackId || ''))) out.trackId = raw.trackId;
  // 带了刻度 id，就用后端那份英文提示词（两端不必各维护一套）。
  // 例外：网页高级选项（pro）里用户亲手选的情绪 / 乐器文字保留，只在没选时补上。
  const ownText = raw.pro === true;
  if (out.moodId && (!ownText || !out.structureMood)) {
    out.structureMood = [MOODS[out.moodId].tags, MOODS[out.moodId].arc].filter(Boolean).join(', ');
  }
  if (out.trackId && (!ownText || !(out.instruments || out.instrument))) {
    out.instruments = TRACKS[out.trackId].tags;
    delete out.instrument;
  }
  const dur = num(raw.durationSec, 60, 300);
  if (dur !== undefined) out.durationSec = Math.round(dur);
  if (raw.vocalGender === 'm' || raw.vocalGender === 'f') out.vocalGender = raw.vocalGender;
  if (raw.makeInstrumental !== undefined) out.makeInstrumental = raw.makeInstrumental === true || raw.makeInstrumental === 'true';
  // 用户亲手拧过的旋钮（style / mood / track）：只有这些维度会进出歌标签，见 styleTags.js
  const chosen = sanitizeChosen(raw.chosen);
  if (chosen) out.chosen = chosen;
  // 网页端专业面板开启时为 true（只用于统计高级选项使用率）
  if (raw.pro === true) out.pro = true;
  // 小程序录完立刻生成（本地分析还没回来）：让服务端按自己的分析补齐没拧过的旋钮
  if (raw.autoKnobs === true) out.autoKnobs = true;
  if (raw.sliders && typeof raw.sliders === 'object' && !Array.isArray(raw.sliders)) {
    const s = {};
    for (const [k, [lo, hi]] of Object.entries(SLIDER_RANGE)) {
      const v = num(raw.sliders[k], lo, hi);
      if (v !== undefined) s[k] = Math.round(v * 100) / 100;
    }
    if (Object.keys(s).length) out.sliders = s;
  }
  return out;
}

/** 是否用了网页端的高级选项（用来在后台统计高级选项的使用率） */
export function usesProKnobs(k) {
  // ⚠️ 不再用「instruments 是数组」判断：小程序配器旋钮本来就发数组，会把每次小程序创作都算成高级选项。
  return Boolean(k && (k.pro === true || k.vocalGender || k.vocal || k.negativeTags || k.sliders || k.rhythm || k.title));
}
