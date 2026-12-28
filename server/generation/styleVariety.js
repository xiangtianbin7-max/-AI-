// 风格多样性（2026-12-29）：同一大类里每次换一个具体子风格，让 10 首歌不再「味道相同」。
//
// 为什么在我们这边做、而不是全交给上游：
//   上游对同一请求只扩写一份编曲描述，两首 take 共用；跨请求的差异主要取决于我们给的风格标签。
//   声音分析又偏爱推荐 folk —— 不做处理，十首里八首都是「indie folk, acoustic」。
//
// 大类按「更具体的先匹配」排序：'electronic, synth pop' 要归电子、不能被 pop 抢走。
// 子风格的 BPM 已与 lengthModel 的快慢钳制对齐（带 folk/acoustic/ballad 字样的 ≤88，带 rock/rap/electronic 的 ≥115）。
//
// 规则：
//   - 用户亲手选过风格（chosen 里有 style）→ 原样尊重，不改；
//   - AI 推荐的风格 → 在同一大类的子风格池里随机挑一个（池子里只放听感相近、不会跑偏的近邻）；
//   - 子风格同时决定节奏倾向，给出一个与之相配的 BPM（再由 lengthModel 按曲风钳制、算歌词字数）。

const FAMILIES = [
  {
    id: 'edm',
    match: /electronic|synth|edm|电子/i,
    pool: [
      { tag: 'electronic, synth pop', bpm: [115, 126] },
      { tag: 'future bass, emotional', bpm: [140, 155] },
      { tag: 'synthwave, retro 80s', bpm: [96, 112] },
      { tag: 'deep house, groovy', bpm: [118, 124] },
      { tag: 'chillwave, hazy', bpm: [84, 98] },
    ],
  },
  {
    id: 'musicbox',
    match: /music ?box|八音盒/i,
    pool: [
      { tag: 'music box, gentle', bpm: [68, 82] },
      { tag: 'toy piano pop, playful', bpm: [100, 116] },
      { tag: 'celesta waltz, dreamy', bpm: [84, 96] },
      { tag: 'glockenspiel lullaby, soft', bpm: [64, 76] },
    ],
  },
  {
    id: 'guofeng',
    match: /guofeng|chinese traditional|国风|古风/i,
    pool: [
      { tag: 'chinese traditional fusion', bpm: [80, 96] },
      { tag: 'guofeng pop, guzheng', bpm: [88, 104] },
      { tag: 'chinese orchestral ballad, erhu', bpm: [66, 80] },
      { tag: 'guofeng electronic, pipa', bpm: [115, 126] },
      { tag: 'xianxia cinematic, dizi', bpm: [72, 88] },
    ],
  },
  {
    id: 'rap',
    match: /rap|hip ?hop|说唱/i,
    pool: [
      { tag: 'hip hop, rap', bpm: [116, 128] },
      { tag: 'boom bap, hip hop', bpm: [116, 124] },
      { tag: 'melodic rap, catchy hook', bpm: [118, 130] },
      { tag: 'trap, melodic hook', bpm: [130, 145] },
    ],
  },
  {
    id: 'jazz',
    match: /jazz|lounge|爵士/i,
    pool: [
      { tag: 'jazz, lounge', bpm: [80, 96] },
      { tag: 'bossa nova jazz', bpm: [100, 116] },
      { tag: 'swing jazz, big band', bpm: [120, 140] },
      { tag: 'neo soul, jazzy', bpm: [78, 92] },
      { tag: 'jazz pop, piano trio', bpm: [92, 108] },
    ],
  },
  {
    id: 'rock',
    match: /rock|摇滚/i,
    pool: [
      { tag: 'indie rock', bpm: [118, 138] },
      { tag: 'alternative rock, anthemic', bpm: [120, 140] },
      { tag: 'britpop', bpm: [116, 132] },
      { tag: 'pop punk, energetic', bpm: [140, 160] },
      { tag: 'post-rock, cinematic build', bpm: [115, 126] },
    ],
  },
  {
    id: 'folk',
    match: /folk|acoustic|民谣/i,
    pool: [
      { tag: 'indie folk, acoustic', bpm: [76, 88] },
      { tag: 'warm guitar pop, light percussion', bpm: [92, 108] },
      { tag: 'campus folk, nostalgic', bpm: [72, 86] },
      { tag: 'bossa nova, nylon guitar', bpm: [96, 112] },
      { tag: 'chamber folk, strings', bpm: [66, 80] },
      { tag: 'country, harmonica and banjo', bpm: [100, 118] },
      { tag: 'lo-fi acoustic, bedroom', bpm: [70, 84] },
    ],
  },
  {
    id: 'pop',
    match: /pop|流行/i,
    pool: [
      { tag: 'modern pop', bpm: [88, 104] },
      { tag: 'city pop, retro', bpm: [104, 118] },
      { tag: 'dream pop, airy', bpm: [80, 96] },
      { tag: 'pop rock, bright', bpm: [118, 136] },
      { tag: 'bedroom pop, intimate', bpm: [76, 92] },
      { tag: 'R&B pop, smooth', bpm: [84, 98] },
    ],
  },
];

/** 识别风格属于哪个大类；不认识返回 null */
export function familyOf(style) {
  const s = String(style || '');
  if (!s.trim()) return null;
  return FAMILIES.find((f) => f.match.test(s)) || null;
}

/**
 * 给本次生成定一个具体风格 + 相配的节奏。
 * @param {object} p
 * @param {string} p.style 前端传来的风格（如 'indie folk, acoustic'）
 * @param {string[]} [p.chosen] 用户亲手拧过的维度
 * @param {string} [p.rhythm] 用户明确选的节奏（网页端）；有则不覆盖
 * @param {() => number} [p.rng]
 * @returns {{style: string, rhythm: string, varied: boolean, family: string}}
 */
export function varyStyle({ style, chosen = [], rhythm = '', rng = Math.random } = {}) {
  const fam = familyOf(style);
  const userPickedStyle = new Set(chosen || []).has('style');
  const hasRhythm = Boolean(Array.isArray(rhythm) ? rhythm.length : String(rhythm || '').trim());
  if (!fam || String(process.env.STYLE_VARIETY ?? '1') === '0') {
    return { style: style || '', rhythm: hasRhythm ? rhythm : '', varied: false, family: fam?.id || '' };
  }
  // 用户选了风格：风格不动；没选节奏时仍在这个大类的常见速度里取一个（不再从全局池瞎抽 140 BPM）
  const pool = fam.pool;
  const entry = userPickedStyle
    ? pool.find((p) => p.tag === style) || pool[0]
    : pool[Math.floor(rng() * pool.length) % pool.length];
  const [lo, hi] = entry.bpm;
  const bpm = Math.round(lo + rng() * (hi - lo));
  return {
    style: userPickedStyle ? style : entry.tag,
    rhythm: hasRhythm ? rhythm : `${bpm} BPM`,
    varied: !userPickedStyle && entry.tag !== style,
    family: fam.id,
  };
}

/** 与 lengthModel 钳制后的速度一致的节奏标签（给上游；词曲必须同速） */
export function tempoTag(bpm, tierId = '') {
  const word = tierId === 'slow' ? 'slow' : tierId === 'upbeat' ? 'upbeat' : 'mid-tempo';
  return `${word} ${Math.round(Number(bpm) || 90)} BPM`;
}

// 与小程序首页旋钮一致的预设（小程序在分析完成前就点了生成时，由服务端用自己的分析补上）
const STYLE_BY_ID = {
  rock: 'rock',
  guofeng: 'chinese traditional fusion',
  rap: 'hip hop, rap',
  folk: 'indie folk, acoustic',
  pop: 'modern pop',
  jazz: 'jazz, lounge',
  musicbox: 'music box, gentle',
  edm: 'electronic, synth pop',
};
const MOOD_BY_ID = {
  healing: 'warm, healing, intimate, emotionally gentle',
  passionate: 'passionate, energetic, building to a strong climax',
  romantic: 'romantic, cinematic, tender and lyrical',
  nostalgic: 'nostalgic, warm vintage feeling, memorable chorus',
  joyful: 'joyful, playful, bright and catchy',
};
const TRACK_BY_ID = {
  band: { instruments: ['drums', 'bass', 'guitar', 'keys'], instrumental: false },
  guitar: { instruments: ['acoustic guitar'], instrumental: false },
  piano: { instruments: ['piano', 'soft strings'], instrumental: false },
  instrumental: { instruments: ['cinematic instruments'], instrumental: true },
};

/**
 * knobs.autoKnobs=true（小程序录完立刻点生成、本地分析还没回来）：
 * 用户没亲手拧过的维度，按服务端这次的声音分析补齐 —— 与「等分析完再点」得到的旋钮完全一致。
 */
export function applyAnalysisDefaults(knobs = {}, analysis = null) {
  if (!knobs.autoKnobs || !analysis) return knobs;
  const chosen = new Set(knobs.chosen || []);
  const out = { ...knobs };
  if (!chosen.has('style') && STYLE_BY_ID[analysis.recommendedStyle]) out.style = STYLE_BY_ID[analysis.recommendedStyle];
  if (!chosen.has('mood') && MOOD_BY_ID[analysis.recommendedMood]) out.structureMood = MOOD_BY_ID[analysis.recommendedMood];
  if (!chosen.has('track') && TRACK_BY_ID[analysis.recommendedTrack]) {
    out.instruments = TRACK_BY_ID[analysis.recommendedTrack].instruments;
    out.makeInstrumental = TRACK_BY_ID[analysis.recommendedTrack].instrumental;
  }
  return out;
}

export { FAMILIES };
