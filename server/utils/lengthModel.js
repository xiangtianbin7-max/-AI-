// 时长控制模型（R9）
//
// 问题：SUNO 的出歌长度**基本由「歌词体量 ÷ 语速」决定**。语速又由 BPM 决定 ——
// 所以「一首 3 分钟的歌该写多少字」不是一个常数，而是随节奏走：
//   慢板抒情（60–80 BPM）字要少，给多了 SUNO 唱不完就砍段落；
//   中速流行（≈90 BPM）需要最多字，字少了直接掉到一分多钟。
//
// 本模块把「BPM → 词数预算 → 段落结构」这条链固化下来，供 lyrics.js 写进提示词、
// 供 pipeline.js 记录与回归观测。经验值来自实际跑歌观测（见 docs/PRD 第 6.3 节）：
//
//   慢板 民谣/抒情  60–80 BPM  ≤ 150 字        → 2:30–3:30
//   中速 普通流行   ≈ 90 BPM   约 280 字        → 约 3:00
//   中快 流行/摇滚  100–120 BPM 150–250 字      → 2:30–3:30

/** 整曲时长区间（秒）：2:30 – 3:30，默认 3:00 */
export const FULL_SONG_MIN_SEC = 150;
export const FULL_SONG_MAX_SEC = 210;
export const FULL_SONG_DEFAULT_SEC = 180;

/** 高光分享版：默认 15–28s；自然段完整性优先时允许小幅延长到 32s。 */
export const SHORT_MIN_SEC = 15;
export const SHORT_MAX_SEC = 28;
export const SHORT_NATURAL_MAX_SEC = 32;
/** 无结构信息时的动态目标：完整版的约 12.5%（180s ≈ 23s）。 */
export const SHORT_TARGET_RATIO = 0.125;
/** 短歌起点比例（只在拿不到歌词时间戳时的兜底启发式） */
export const SHORT_START_RATIO = 0.3;
/** 从副歌起点再往前切 1.5s，避免正好切在第一个字上、听感像被掐断 */
export const SHORT_LEAD_IN_SEC = 1.5;

/** 把用户/面板给的时长钳到 2:30–3:30 */
export function clampFullDuration(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return FULL_SONG_DEFAULT_SEC;
  return Math.min(FULL_SONG_MAX_SEC, Math.max(FULL_SONG_MIN_SEC, Math.round(n)));
}

/**
 * 由整曲时长推高光分享版的兜底时长。
 * 只负责“没有更好的自然段边界”时的目标窗口：
 * 150s ≈ 19s、180s ≈ 23s、210s ≈ 26s，统一钳在 15–28s。
 * 真正有同步歌词/副歌起止时，pipeline 会优先按完整副歌边界裁切。
 */
export function pickShortDuration(fullSec) {
  const total = Number(fullSec) > 0 ? Number(fullSec) : FULL_SONG_DEFAULT_SEC;
  const scaled = Math.round(total * SHORT_TARGET_RATIO);
  return Math.max(1, Math.min(SHORT_MAX_SEC, Math.max(SHORT_MIN_SEC, scaled), Math.round(total)));
}

// ---------------------------------------------------------------
// BPM → 语速档位 → 词数预算
// ---------------------------------------------------------------

/**
 * 三个语速档位。wordsAt180 是「目标时长 180s 时的字数预算区间」，其余时长按比例缩放。
 * hardCap 是绝对上限（超出这个数 SUNO 一定唱不完，结构会被砍）。
 */
export const TEMPO_TIERS = {
  slow: {
    id: 'slow',
    label: '慢板（民谣 / 抒情）',
    bpmRange: [60, 90],
    wordsAt180: [100, 150],
    hardCap: 150,
    note: '慢歌字要少、留白多；给多了会挤掉段落，变成结构残缺的赶工版',
    structureAt180: ['Verse', 'Chorus', 'Verse', 'Chorus'],
  },
  mid: {
    id: 'mid',
    label: '中速（普通流行）',
    bpmRange: [90, 115],
    wordsAt180: [220, 300],
    hardCap: 330,
    note: '中速需要最多字；字给少了会直接掉到一分多钟的残歌',
    structureAt180: ['Verse', 'Chorus', 'Verse', 'Chorus', 'Bridge', 'Chorus'],
  },
  upbeat: {
    id: 'upbeat',
    label: '中快（流行 / 摇滚）',
    bpmRange: [115, 150],
    wordsAt180: [150, 250],
    hardCap: 280,
    note: '快歌咬字密、单位时间能塞更多字，但仍要留副歌重复的空间',
    structureAt180: ['Verse', 'Chorus', 'Verse', 'Chorus', 'Bridge', 'Chorus'],
  },
};

/** 从任意文本里抠出 BPM 数字，如 "mid-tempo 90 BPM" → 90 */
export function parseBpm(text) {
  const m = String(text ?? '').match(/(\d{2,3})\s*bpm/i);
  return m ? Number(m[1]) : null;
}

const SLOW_HINT = /ballad|folk|acoustic|lullaby|slow|民谣|抒情|慢歌|蓝调|blues/i;
const FAST_HINT = /rock|metal|punk|electronic|edm|dance|hip.?hop|rap|摇滚|电子|说唱|朋克/i;

/**
 * 解析语速：优先取显式 BPM，其次从风格文字里抠，最后按风格给默认值。
 * 风格用来修正极端值（民谣不会真的 140 BPM，摇滚也不该 70 BPM）。
 * @returns {{bpm:number, tier:object, source:'bpm'|'style'|'default'|'clamped'}}
 */
export function resolveTempo({ bpm, style, trust = false } = {}) {
  const text = `${style ?? ''}`;
  // 速度来自配方（已按做法定好，如老派说唱 90 BPM、慢摇 Phonk 130 BPM）：不再按风格字眼钳制
  if (trust && Number.isFinite(Number(bpm)) && Number(bpm) > 0) {
    const n = Math.round(Number(bpm));
    const tier = n < TEMPO_TIERS.mid.bpmRange[0] ? TEMPO_TIERS.slow : n < TEMPO_TIERS.upbeat.bpmRange[0] ? TEMPO_TIERS.mid : TEMPO_TIERS.upbeat;
    return { bpm: n, tier, source: 'recipe' };
  }
  let n = Number.isFinite(Number(bpm)) && bpm !== null && bpm !== '' ? Number(bpm) : parseBpm(style);
  let source = n != null ? (Number.isFinite(Number(bpm)) && bpm !== null && bpm !== '' ? 'bpm' : 'style') : 'default';

  if (n == null) {
    n = SLOW_HINT.test(text) ? 75 : FAST_HINT.test(text) ? 122 : 98;
  } else {
    const slowish = SLOW_HINT.test(text);
    const fastish = FAST_HINT.test(text);
    const before = n;
    if (slowish) n = Math.min(n, 88);
    if (fastish) n = Math.max(n, 115);
    if (n !== before) source = 'clamped';
  }

  const tier = n < TEMPO_TIERS.mid.bpmRange[0] ? TEMPO_TIERS.slow : n < TEMPO_TIERS.upbeat.bpmRange[0] ? TEMPO_TIERS.mid : TEMPO_TIERS.upbeat;
  return { bpm: Math.round(n), tier, source };
}

/**
 * 词数预算：按 (时长 / 180s) 线性缩放档位基准，再钳到档位区间与硬上限。
 * @returns {{min:number, max:number, target:number, tier:object, bpm:number, durationSec:number, structure:string[]}}
 */
export function wordBudget({ bpm, style, durationSec, form = '', trustBpm = false } = {}) {
  const duration = clampFullDuration(durationSec);
  const { bpm: resolvedBpm, tier, source } = resolveTempo({ bpm, style, trust: trustBpm });
  const fm = LYRIC_FORMS[form] || null;
  const ratio = duration / FULL_SONG_DEFAULT_SEC;

  const k = fm ? fm.words : 1;
  let [lo, hi] = tier.wordsAt180.map((v) => Math.round(v * ratio * k));
  lo = Math.max(40, lo);
  hi = Math.min(fm?.hardCap || Math.round(tier.hardCap * k), Math.max(lo + 20, hi));

  const target = Math.round((lo + hi) / 2);
  const structure = fm?.structure ? formStructure(fm, duration) : structureFor(tier, duration);

  return { min: lo, max: hi, target, tier, bpm: resolvedBpm, bpmSource: source, durationSec: duration, structure };
}

/**
 * 歌词写法（配方决定）对篇幅与结构的影响：
 *   rap   说唱一拍好几个字 → 字数约 1.5 倍，副歌叫 [Hook]；
 *   chant 舞曲口号式 → 字少、重复多，留 [Drop] 给鼓点和合成器；
 *   kids  儿歌 → 句子短、重复多；
 *   poetic / pop → 与原来一致。
 */
export const LYRIC_FORMS = {
  rap: { words: 1.5, hardCap: 480, structure: ['Verse', 'Hook', 'Verse', 'Hook', 'Bridge', 'Hook'], short: ['Verse', 'Hook', 'Verse', 'Hook'] },
  chant: { words: 0.8, structure: ['Verse', 'Chorus', 'Drop', 'Verse', 'Chorus', 'Drop'], short: ['Verse', 'Chorus', 'Drop', 'Chorus'] },
  kids: { words: 0.8 },
  poetic: { words: 1 },
  pop: { words: 1 },
};

function formStructure(fm, durationSec) {
  return [...(durationSec <= 150 && fm.short ? fm.short : fm.structure)];
}

/** 只有 2:30 左右时用的精简结构：拿掉 Bridge 与尾副歌，避免段落被压得太赶 */
const SHORT_STRUCTURE = ['Verse', 'Chorus', 'Verse', 'Chorus'];

/** 结构随时长自适应：太短就别塞 Bridge，够长就再加一个 Outro */
function structureFor(tier, durationSec) {
  if (durationSec <= 150) return [...SHORT_STRUCTURE];
  const base = [...tier.structureAt180];
  if (durationSec >= 200 && !base.includes('Outro')) base.push('Outro');
  return base;
}

/**
 * 统计歌词正文的字数与段落，并对照词数预算 —— R9 的回归观测项。
 * 用纯函数而不是往字符串上挂属性（字符串是原始值，挂属性会抛错）。
 *
 * @param {string} lyrics 带 [段落] 标签的歌词
 * @param {{min:number,max:number,target?:number,bpm?:number,durationSec?:number}} [budget]
 * @returns {{chars:number, sections:string[], budget:object|null, inBudget:boolean|null, bpm?:number, durationSec?:number}}
 */
export function measureLyrics(lyrics, budget) {
  const raw = String(lyrics || '');
  const body = raw.replace(/^\s*\[[^\]]*\]\s*$/gm, '');
  const chars = (body.match(/[\p{Script=Han}\p{L}\p{N}]/gu) || []).length;
  const sections = [...raw.matchAll(/^\s*\[([^\]]+)\]\s*$/gm)].map((m) => m[1].trim());

  const hasBudget = Number.isFinite(budget?.min) && Number.isFinite(budget?.max);
  return {
    chars,
    sections,
    budget: hasBudget ? { min: budget.min, max: budget.max, target: budget.target ?? null } : null,
    inBudget: hasBudget ? chars >= budget.min && chars <= budget.max : null,
    ...(budget?.bpm != null ? { bpm: budget.bpm } : {}),
    ...(budget?.durationSec != null ? { durationSec: budget.durationSec } : {}),
  };
}

/** mm:ss */
export function mmss(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * 生成给 LLM 的「篇幅说明书」（中文，结构化），由 lyrics.js 拼进提示词。
 */
export function buildLyricBrief({ bpm, style, durationSec, form = '', trustBpm = false } = {}) {
  const b = wordBudget({ bpm, style, durationSec, form, trustBpm });
  const lines = [
    `- 目标成歌时长：约 ${b.durationSec} 秒（${mmss(b.durationSec)}），允许 2:30–3:30`,
    `- 歌曲语速：约 ${b.bpm} BPM · ${b.tier.label}`,
    `- 歌词字数预算：**${b.min}–${b.max} 字**（中文字符计，含虚词；目标是 ${b.target} 字左右）`,
    `  · 超出 ${b.max} 字 → SUNO 唱不完，会砍段落，出来是结构残缺的赶工版`,
    `  · 少于 ${b.min} 字 → 只会生成一分多钟的残歌`,
    `  · 节奏提示：${b.tier.note}`,
    `- 段落结构（严格按此顺序，标签独占一行）：${b.structure.map((s) => `[${s}]`).join(' + ')}`,
  ];
  return { ...b, text: lines.join('\n') };
}
