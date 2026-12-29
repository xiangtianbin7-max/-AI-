// 按「听到了什么 + 旋钮方向」挑配方，再组装给上游的标签（2026-12-29）。
//
// 原则：相关性优先，变化其次。
//   1. 用户亲手拧过曲风 → 只在这个家族里挑；
//   2. 没拧过 → 按录音给每个配方打分：说唱就找说唱、强律动就找舞曲、能量高不出摇篮曲、
//      录音的 BPM 落在配方速度里加分、和场景对味加分、AI 推荐的家族加分；
//   3. 只在「分数接近最高分」的几套里随机，并避开这位用户最近用过的 —— 变化不再盖过相关性。
//
// 情绪 / 配器旋钮（各 8 档）：
//   用户亲手拧过 → 写进标签（情绪是制作手法，不只是形容词；配器替换配方的主奏音色，节奏组保留）；
//   AI 推荐的（没拧过）→ 只参与打分，不硬写进标签。

import { RECIPES, FAMILY_IDS, familyFromStyle } from './recipes.js';

// 情绪旋钮：给上游的制作手法 + 歌曲起伏 + 不要的东西 + 适合的能量
export const MOODS = {
  healing: { label: '治愈温暖', tags: 'warm and gentle, soft dynamics', arc: 'calm and gentle throughout', neg: 'aggressive, screaming', energy: ['low', 'mid'] },
  passionate: { label: '激昂澎湃', tags: 'driving energy, big build-up, anthemic', arc: 'builds into an explosive chorus', neg: '', energy: ['mid', 'high'] },
  romantic: { label: '浪漫唯美', tags: 'romantic, lush and tender', arc: 'soft verse into a warm chorus', neg: 'aggressive', energy: ['low', 'mid'] },
  nostalgic: { label: '复古怀旧', tags: 'nostalgic, vintage analog warmth', arc: '', neg: '', energy: ['low', 'mid', 'high'] },
  joyful: { label: '欢快雀跃', tags: 'joyful, bouncy and bright, catchy hook', arc: 'upbeat throughout', neg: 'melancholic, dark', energy: ['mid', 'high'] },
  sad: { label: '伤感心碎', tags: 'melancholic, heartbreak, minor key', arc: 'intimate verse into an aching chorus', neg: 'cheerful, upbeat, party', energy: ['low', 'mid'] },
  epic: { label: '史诗恢弘', tags: 'epic and cinematic, huge drums, soaring', arc: 'slow build into a massive climax', neg: 'lo-fi', energy: ['mid', 'high'] },
  dark: { label: '暗黑酷感', tags: 'dark and moody, minor key, heavy low end', arc: '', neg: 'cheerful, bright', energy: ['low', 'mid', 'high'] },
};

// 配器旋钮：替换配方的主奏音色；instrumental 时出纯伴奏
export const TRACKS = {
  band: { label: '丰满全乐队', tags: 'full live band, electric guitars and keys', families: ['rock', 'pop'] },
  guitar: { label: '原声木吉他', tags: 'acoustic guitar driven', families: ['folk'] },
  piano: { label: '深情钢琴', tags: 'piano driven with soft strings', families: ['pop', 'jazz'] },
  orchestral: { label: '管弦交响', tags: 'orchestral strings, brass and choir', families: ['musicbox', 'guofeng'] },
  electronic: { label: '电子合成器', tags: 'synthesizers, 808 bass, drum machine', families: ['edm', 'rap'] },
  chinese: { label: '东方民乐', tags: 'guzheng, dizi, pipa and chinese percussion', families: ['guofeng'] },
  toy: { label: '童趣小乐器', tags: 'ukulele, glockenspiel, toy piano and hand claps', families: ['musicbox'] },
  instrumental: { label: '纯伴奏器乐', tags: 'instrumental, no vocals', families: [], instrumental: true },
};

// 旧版客户端（小程序 2.0.3 / 网页旧包）只发文字，按关键词认回 id
const LEGACY_MOOD = [
  ['healing', /healing|comforting|calm and gentle/i],
  ['passionate', /passionate|intense|soaring climax/i],
  ['romantic', /romantic/i],
  ['nostalgic', /nostalgic|retro feel/i],
  ['joyful', /joyful|bouncy/i],
];
const LEGACY_TRACK = [
  ['instrumental', /cinematic instruments|pure instrumental/i],
  ['band', /full band|drums/i],
  ['guitar', /acoustic/i],
  ['piano', /piano/i],
];

export function moodIdOf(knobs = {}) {
  if (MOODS[knobs.moodId]) return knobs.moodId;
  const s = String(knobs.structureMood || '');
  return (LEGACY_MOOD.find(([, re]) => re.test(s)) || [''])[0];
}

export function trackIdOf(knobs = {}) {
  if (TRACKS[knobs.trackId]) return knobs.trackId;
  const ins = [].concat(knobs.instruments || knobs.instrument || []).join(', ');
  return (LEGACY_TRACK.find(([, re]) => re.test(ins)) || [''])[0];
}

export function styleFamilyOf(knobs = {}) {
  if (FAMILY_IDS.includes(knobs.styleId)) return knobs.styleId;
  return familyFromStyle(knobs.style);
}

export function energyBand(energy) {
  const e = Number(energy);
  if (!Number.isFinite(e)) return 'mid';
  if (e >= 0.68) return 'high';
  if (e <= 0.3) return 'low';
  return 'mid';
}

/** 把录音速度折算进配方速度区间（允许 ×2 / ÷2：半拍、倍拍是同一种律动）；放不进返回 null */
export function fitBpm(bpm, [lo, hi]) {
  const n = Number(bpm);
  if (!Number.isFinite(n) || n <= 0) return null;
  for (const c of [n, n * 2, n / 2]) {
    if (c >= lo - 4 && c <= hi + 4) return Math.round(Math.min(hi, Math.max(lo, c)));
  }
  return null;
}

/**
 * 给一个配方打分。
 * @param {object} r 配方
 * @param {object} ctx { delivery, groove, band, scene, recFamily, recBpm, bpmConf, moodId, trackId, recent }
 */
export function scoreRecipe(r, ctx) {
  let s = 0;
  const rap = ctx.delivery === 'rap';
  if (rap) s += r.form === 'rap' ? 6 : r.groove ? 0 : -4;
  // 唱、哼、朗诵不往说唱上带（朗诵配鼓点的情况，本地特征会先把 delivery 改成 rap）
  if (['sing', 'hum', 'recite'].includes(ctx.delivery) && r.form === 'rap') s -= 4;
  const strongGroove = ctx.groove === 'strong' || ctx.groove === 'dance';
  if (strongGroove) s += r.groove ? 4 : -3;
  if (ctx.groove === 'dance') s += ['edm', 'pop'].includes(r.family) && r.groove ? 3 : r.family === 'folk' ? -2 : 0; // 舞曲律动：电子 / 流行舞曲优先，不往民谣上带
  if (r.energy && r.energy !== ctx.band) s -= 6;
  if (ctx.band === 'high' && /no drums/.test(r.rhythm)) s -= 4;
  if (r.scenes.includes(ctx.scene)) s += 3;
  if (ctx.recFamily && r.family === ctx.recFamily) s += 2;
  if (ctx.bpmConf >= 0.35 && fitBpm(ctx.recBpm, r.bpm) != null) s += 2;
  const mood = MOODS[ctx.moodId];
  if (mood) {
    const recipeBand = r.energy || (r.groove ? 'high' : 'mid');
    if (!mood.energy.includes(recipeBand) && !(r.energy === '' && mood.energy.includes('mid'))) s -= 2;
  }
  const track = TRACKS[ctx.trackId];
  if (track && track.families.includes(r.family)) s += 1;
  if ((ctx.recent || []).includes(r.id)) s -= 3;
  return s;
}

/**
 * 挑配方。
 * @param {object} p
 * @param {object} p.analysis  声音分析（scene / energy / delivery / groove / features.bpm / recommendedStyle …）
 * @param {object} p.knobs     清洗后的旋钮（chosen / styleId / moodId / trackId / rhythm …）
 * @param {string[]} [p.recent] 这位用户最近用过的配方 id
 * @param {() => number} [p.rng]
 * @returns {object|null} 配方 + { bpmValue, band, scene, family, score, moodId, trackId, moodChosen, trackChosen }
 */
export function pickRecipe({ analysis = {}, knobs = {}, recent = [], rng = Math.random } = {}) {
  if (String(process.env.STYLE_RECIPES ?? '1') === '0') return null;
  const chosen = new Set(knobs.chosen || []);
  const family = chosen.has('style') ? styleFamilyOf(knobs) : '';
  const moodId = moodIdOf(knobs) || (MOODS[analysis.recommendedMood] ? analysis.recommendedMood : '');
  const trackId = trackIdOf(knobs) || (TRACKS[analysis.recommendedTrack] ? analysis.recommendedTrack : '');
  const ctx = {
    delivery: analysis.delivery || '',
    groove: analysis.groove || '',
    band: energyBand(analysis.energy),
    scene: analysis.scene || 'other',
    recFamily: FAMILY_IDS.includes(analysis.recommendedStyle) ? analysis.recommendedStyle : '',
    recBpm: analysis.features?.bpm,
    bpmConf: Number(analysis.features?.bpmConfidence) || 0,
    moodId,
    trackId,
    recent,
  };
  const pool = family ? RECIPES.filter((r) => r.family === family) : RECIPES;
  if (!pool.length) return null;
  const scored = pool.map((r) => ({ r, s: scoreRecipe(r, ctx) }));
  const best = Math.max(...scored.map((x) => x.s));
  // 候选池：对口的做法里随机，保证每次都有惊喜（2026-12-29 用户：同一种录音要有四五个模板轮着出）。
  //   1. 只看不「明显不对口」的（比最高分低 7 分以内：能量、说唱、律动对得上）；
  //   2. 场景对味的够 POOL_MIN 套 → 只在场景对味里挑（分数在最高分 4 分以内，至少 POOL_MIN 套）；
  //      不够 → 场景对味的全要，再用同家族的补，最后按分数补到 POOL_MIN；
  //   3. 最多 POOL_MAX 套；权重拉平：最对口的大约是池里最后一名的 2–3 倍。
  const POOL_MIN = Number(process.env.STYLE_POOL_MIN || 5);
  const POOL_MAX = 10;
  let ranked = [...scored].sort((x, y) => y.s - x.s).filter((x) => x.s >= best - 7);
  // 认出是说唱：只在说唱做法里挑（老派 / 陷阱 / 旋律 / 国风 / 爵士说唱…）
  const rapOnly = ctx.delivery === 'rap' ? ranked.filter((x) => x.r.form === 'rap') : [];
  if (rapOnly.length >= POOL_MIN) ranked = rapOnly;
  const sceneHit = ranked.filter((x) => x.r.scenes.includes(ctx.scene));
  let top;
  if (sceneHit.length >= POOL_MIN) {
    const sceneBest = sceneHit[0].s;
    top = sceneHit.filter((x) => x.s >= sceneBest - 4);
    if (top.length < POOL_MIN) top = sceneHit.slice(0, POOL_MIN);
  } else {
    const fams = new Set(sceneHit.map((x) => x.r.family));
    const rest = ranked.filter((x) => !sceneHit.includes(x));
    top = [...sceneHit, ...rest.filter((x) => fams.has(x.r.family)), ...rest.filter((x) => !fams.has(x.r.family))].slice(0, POOL_MIN);
  }
  top = top.slice(0, POOL_MAX);
  const floor = Math.min(...top.map((x) => x.s));
  const weights = top.map((x) => 1 + 0.35 * (x.s - floor));
  const total = weights.reduce((a, b) => a + b, 0);
  let roll = rng() * total;
  let pick = top[top.length - 1];
  for (let i = 0; i < top.length; i++) {
    roll -= weights[i];
    if (roll < 0) { pick = top[i]; break; }
  }
  const r = pick.r;
  // 速度：录音节拍可信且放得进这个做法 → 跟着录音走（你录的 Disco 多快，歌就多快）
  const fitted = ctx.bpmConf >= 0.35 ? fitBpm(ctx.recBpm, r.bpm) : null;
  const [lo, hi] = r.bpm;
  const bpmValue = fitted ?? Math.round(lo + rng() * (hi - lo));
  return {
    ...r,
    bpmValue,
    bpmFromRecording: fitted != null,
    band: ctx.band,
    scene: ctx.scene,
    score: pick.s,
    moodId,
    trackId,
    moodChosen: chosen.has('mood') && Boolean(MOODS[moodId]),
    // 纯伴奏：亲手拧到才出；录到的本来就没有人声（海浪、乐器）时，AI 推荐的纯伴奏也照办
    trackChosen: Boolean(TRACKS[trackId]) && (chosen.has('track') || (trackId === 'instrumental' && Boolean(analysis.audioType) && analysis.audioType !== 'human_voice')),
  };
}

/**
 * 配方 → 给上游的标签。不再带 "chinese"：歌词是中文，上游自然唱中文（说唱配方自带 mandarin rap）。
 * 顺序 = 重要性：曲风 → 节奏组 → 主奏 → 情绪手法 → 速度 → 人声。
 * @returns {{tags:string, negativeTags:string, instrumental:boolean}}
 */
export function composeRecipeTags(recipe, { vocalGender = '', vocalTexture = '' } = {}) {
  const mood = recipe.moodChosen ? MOODS[recipe.moodId] : null;
  const track = recipe.trackChosen ? TRACKS[recipe.trackId] : null;
  const instrumental = Boolean(track?.instrumental);
  const color = track && !instrumental ? track.tags : recipe.color;
  const gender = vocalGender === 'm' ? 'male' : vocalGender === 'f' ? 'female' : '';
  const vocal = instrumental ? '' : addVoice(recipe.vocal, { gender, texture: vocalTexture });
  const parts = [
    recipe.genre,
    recipe.rhythm,
    color,
    mood?.tags,
    mood?.arc,
    `${recipe.bpmValue} BPM`,
    instrumental ? 'instrumental' : vocal,
  ].filter(Boolean);
  const neg = [recipe.neg, mood?.neg].filter(Boolean).join(', ');
  return { tags: parts.join(', '), negativeTags: dedupeList(neg), instrumental };
}

/** 在唱法里补性别与质感：'big soulful diva vocal' + female → 'big soulful diva female vocal' */
function addVoice(vocal, { gender, texture }) {
  let v = String(vocal || '');
  if (!v) return '';
  if (/kids|choir|group|gang/.test(v)) return v; // 童声 / 合唱 / 群喊不改
  if (texture && !v.includes(texture)) v = `${texture} ${v}`;
  if (gender && !/\b(male|female)\b/.test(v)) v = v.replace(/(rap )?vocal\b/, (m) => `${gender} ${m}`);
  return v;
}

function dedupeList(s) {
  const seen = new Set();
  return String(s || '').split(',').map((x) => x.trim()).filter((x) => x && !seen.has(x) && seen.add(x)).join(', ');
}
