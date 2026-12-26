/**
 * 送给 SUNO 的风格标签（tags）。
 *
 * 两个目标互相拉扯：
 *   1. 用户明确拧过的旋钮、网页端明确填过的选项，必须真的传到出歌模型 —— 否则「配器：丰满全乐队」等于没选；
 *   2. 同一次请求出的两首歌要有差异 —— 标签给得越全，两首越像（见 pipeline.buildStylePrompt 注释）。
 *
 * 规则：
 *   - 曲风 + 中文：永远带；
 *   - 嗓音：从录音分析里提炼一个短标签（如 "raspy male vocal"），让成歌的人声「像你」—— 两首共享同一副嗓子是合理的；
 *   - 情绪 / 配器 / 节奏：只有用户明确选了才带；AI 自动推荐的保持留白，把差异空间留给两首 take。
 */

const TEXTURE_RULES = [
  [/沙哑|烟嗓|嘶哑|粗粝|颗粒/, 'raspy'],
  [/气声|气息感|轻柔气/, 'breathy'],
  [/醇厚|浑厚|低沉|磁性/, 'warm deep'],
  [/明亮|清亮|嘹亮/, 'bright'],
  [/清澈|干净|通透/, 'clear'],
  [/温柔|柔和|轻柔|细腻/, 'soft'],
  [/高亢|有力|爆发|激昂/, 'powerful'],
  [/稚嫩|童声|奶声/, 'youthful'],
];

const GENDER_WORD = { m: 'male', f: 'female' };

/**
 * 从录音分析提炼嗓音标签。只在确实是人声时给；最多两个质感词 + 性别。
 * @param {object} analysis 阶段2输出（voiceDesc / audioType）
 * @param {string} gender 'm' | 'f' | ''
 * @returns {string} 例如 "raspy warm deep male vocal"；无法判断时 ''
 */
export function vocalTagFromAnalysis(analysis, gender = '') {
  if (!analysis || analysis.audioType !== 'human_voice') return '';
  const desc = String(analysis.voiceDesc || '');
  if (!desc.trim()) return '';
  const textures = [];
  for (const [re, word] of TEXTURE_RULES) {
    if (re.test(desc) && !textures.includes(word)) textures.push(word);
    if (textures.length >= 2) break;
  }
  const g = GENDER_WORD[gender] || '';
  if (!textures.length && !g) return '';
  return [...textures, g, 'vocal'].filter(Boolean).join(' ');
}

/** "warm, healing, intimate, emotionally gentle" → "warm, healing"：只取前两个情绪词，避免长句稀释曲风 */
export function shortMood(structureMood) {
  const parts = String(structureMood || '').split(',').map((s) => s.trim()).filter(Boolean);
  return parts.slice(0, 2).join(', ');
}

/** ['drums','bass','guitar','keys'] → 'full band'；其余取前两件 */
export function shortInstruments(list) {
  const arr = [].concat(list || []).map((s) => String(s || '').trim()).filter(Boolean);
  if (!arr.length) return '';
  if (arr.length >= 4) return 'full band';
  return arr.slice(0, 2).join(', ');
}

const CHOSEN_KEYS = new Set(['style', 'mood', 'track']);

/** 客户端上报的「用户亲手拧过的旋钮」，只认 style / mood / track */
export function sanitizeChosen(raw) {
  if (!Array.isArray(raw)) return undefined;
  const out = [...new Set(raw.map((x) => String(x || '').trim()).filter((x) => CHOSEN_KEYS.has(x)))];
  return out.length ? out : undefined;
}

/**
 * 组装精简标签。
 * @param {object} p
 * @param {object} p.dims       buildStylePrompt 算好的五维（style / rhythm / instruments / structureMood）
 * @param {object} p.knobs      清洗后的 knobs（含 chosen、vocal、rhythm、instruments 等）
 * @param {string} p.vocalTag   嗓音标签（可空）
 * @param {boolean} p.instrumental 纯伴奏时不带嗓音
 */
export function composeMinimalTags({ dims, knobs = {}, vocalTag = '', instrumental = false }) {
  const chosen = new Set(knobs.chosen || []);
  const tags = [dims.style, 'chinese'];
  if (chosen.has('mood') && knobs.structureMood) tags.push(shortMood(knobs.structureMood));
  if (chosen.has('track')) {
    const ins = shortInstruments(knobs.instruments ?? (knobs.instrument ? [knobs.instrument] : []));
    if (ins) tags.push(ins);
  }
  if (knobs.rhythm) tags.push(String(dims.rhythm).replace(/\s*BPM\s*/i, ' BPM').trim());
  const vocal = knobs.vocal || vocalTag;
  if (vocal && !instrumental) tags.push(vocal);
  return tags.filter(Boolean).join(', ');
}
