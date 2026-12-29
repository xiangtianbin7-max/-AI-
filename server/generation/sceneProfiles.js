// 按「录到的是什么声音」定整首歌的样子（2026-12-29）。
//
// 用户反馈：做了五首都是一个调调。原因有两层：
//   1. 声音分析只能在 8 个大类里推荐，而且偏爱 folk；
//   2. 用户没拧旋钮时，发给上游的标签只有「曲风 + chinese + 嗓音 + 速度」，情绪、配器全留白，
//      上游就落回同一种中文流行味。
//
// 这里让声音分析多给两个判断 —— 场景（吼叫 / 朗诵 / 海浪 / 宝宝咿呀…）和能量（0–1），
// 再按场景给一整套「声音方案」：曲风 + 配器 + 情绪写进同一个标签，外加人声方向、速度区间、歌词方向。
// 每个场景有 3–5 套差别很大的方案，按能量加权随机挑一套，并避开这位用户最近用过的方案。
//
// 只在用户没亲手选风格时生效；用户选了风格 / 网页端填了节奏、嗓音，一律尊重。
// 标签里的曲风词与 lengthModel 的快慢钳制对齐：带 ballad/folk/acoustic/lullaby/slow 的 BPM ≤ 88，
// 带 rock/metal/punk/electronic/dance/hip hop/rap 的 ≥ 115（见 test-scene-profiles）。

/** 声音分析可选的场景 */
export const SCENES = [
  'shout', 'singing', 'recitation', 'speech', 'baby', 'laughter',
  'sea', 'nature', 'animal', 'city', 'rhythm', 'whisper', 'other',
];

// energy: 'high' 只在能量高时选，'low' 只在能量低时选，缺省两头都能选
const L = (id, label, tag, vocal, bpm, lyric, energy) => ({ id, label, tag, vocal, bpm, lyric, energy });

const LYRIC = {
  shout: '爆发、宣泄：主歌短促有力，副歌是可以跟着一起吼的口号句，多用短句和重复',
  party: '热烈、欢快：副歌重复、好记、能跟着一起唱，多用拟声词和感叹',
  poem: '诗意、婉约：意象流转、用词古雅含蓄，可化用朗诵里的原句，留白多、不堆砌',
  epic: '恢弘、辽阔：大海、天空、远方等宏大意象，副歌层层推高',
  kids: '儿歌：句子很短、重复多，多用拟声词（咿呀、啦啦、哒哒），简单可爱，小朋友能跟着唱',
  lullaby: '摇篮曲：轻声、温柔、安心，重复的抚慰句，像哄睡',
  story: '像讲故事：把录音里说的事写成有画面的小故事，口语自然、有生活气',
  playful: '俏皮、有趣：拟人化、带点幽默，节奏感强',
  night: '城市夜色：霓虹、车灯、街角，带点孤独和自由',
  groove: '律动感：短句、押韵密，跟着节拍走',
  nature: '自然、清新：风、山、林、鸟，安静而开阔',
};

const PROFILES = {
  shout: [
    L('metal', '重金属', 'heavy metal, distorted guitars, double kick drums, aggressive', 'powerful screaming vocal', [140, 168], LYRIC.shout, 'high'),
    L('hardrock', '硬摇滚', 'hard rock, explosive anthemic chorus, crunchy guitars', 'raw powerful vocal', [128, 146], LYRIC.shout),
    L('punk', '朋克', 'punk rock, fast and rebellious, gang vocals', 'shouted energetic vocal', [160, 180], LYRIC.shout, 'high'),
    L('disco', '燃爆迪斯科', 'disco dance, funky bass, four on the floor, euphoric strings', 'big soulful vocal', [118, 128], LYRIC.party),
    L('rapmetal', '说唱金属', 'nu metal rap, heavy riffs, aggressive drop', 'intense rap vocal', [120, 140], LYRIC.shout, 'high'),
  ],
  recitation: [
    L('poemguitar', '诗意吉他', 'slow acoustic ballad, solo nylon guitar, flowing, melancholic', 'gentle tender vocal', [62, 76], LYRIC.poem),
    L('poempiano', '钢琴抒情', 'slow neoclassical piano ballad, flowing strings, wistful', 'soft breathy vocal', [60, 72], LYRIC.poem),
    L('guqin', '古琴吟唱', 'slow ancient chinese art song, guqin and xiao flute, ethereal', 'ethereal airy vocal', [58, 72], LYRIC.poem),
    L('newage', '轻音乐', 'slow new age, soft pads, piano and cello, sorrowful and flowing', 'whispery soft vocal', [62, 76], LYRIC.poem),
  ],
  sea: [
    L('orchestral', '交响史诗', 'epic orchestral, cinematic, sweeping strings, choir, timpani', 'soaring operatic soprano vocal', [68, 84], LYRIC.epic),
    L('oceanambient', '海洋氛围', 'slow ethereal ambient, ocean atmosphere, harp and pads', 'angelic female vocal', [64, 78], LYRIC.epic, 'low'),
    L('postrock', '后摇', 'post-rock, crescendo, shimmering guitars, cinematic build', 'distant reverb vocal', [116, 128], LYRIC.epic),
    L('celticsea', '凯尔特', 'celtic folk, tin whistle, bodhran, sea shanty feel', 'warm choir vocal', [76, 88], LYRIC.epic),
  ],
  nature: [
    L('celtic', '凯尔特风', 'celtic folk, flute and harp, airy, pastoral', 'clear airy vocal', [76, 88], LYRIC.nature),
    L('naturenewage', '自然轻音乐', 'slow new age, piano and bamboo flute, birdsong atmosphere', 'soft airy vocal', [64, 78], LYRIC.nature, 'low'),
    L('world', '世界音乐', 'world music, ethnic percussion, kalimba, organic', 'earthy vocal', [96, 112], LYRIC.nature),
    L('orchestralnature', '田园交响', 'pastoral orchestral, woodwinds and strings, cinematic', 'soaring soprano vocal', [70, 86], LYRIC.epic),
  ],
  baby: [
    L('nursery', '欢快儿歌', "children's song, nursery rhyme, ukulele and glockenspiel, cheerful", 'cute kids choir vocal', [108, 124], LYRIC.kids),
    L('kidspop', '童趣流行', 'kids pop, bouncy, xylophone, hand claps, playful', 'bright cheerful kids vocal', [112, 126], LYRIC.kids),
    L('kidsmarch', '小小进行曲', 'playful children marching song, toy drums, brass, whistles', 'happy kids choir vocal', [104, 118], LYRIC.kids),
    L('lullaby', '摇篮曲', 'lullaby, music box and soft piano, gentle', 'soft tender female vocal', [62, 74], LYRIC.lullaby, 'low'),
  ],
  laughter: [
    L('partydisco', '派对迪斯科', 'disco dance, party groove, funky guitar, handclaps', 'joyful soulful vocal', [118, 128], LYRIC.party),
    L('ska', '斯卡', 'ska punk, upbeat brass section, offbeat guitar', 'cheerful shouted vocal', [150, 170], LYRIC.party, 'high'),
    L('citypop', '城市流行', 'city pop, retro funk, bright synths', 'smooth bright vocal', [104, 118], LYRIC.party),
    L('swing', '摇摆爵士', 'swing jazz, big band, playful horns', 'playful jazzy vocal', [120, 140], LYRIC.playful),
  ],
  animal: [
    L('novelty', '俏皮小品', 'quirky novelty pop, pizzicato strings, playful woodwinds', 'playful vocal', [104, 120], LYRIC.playful),
    L('animalkids', '动物儿歌', "children's song, playful, xylophone and ukulele", 'cute cheerful vocal', [108, 122], LYRIC.kids),
    L('jazzcat', '慵懒爵士', 'lazy lounge jazz, brushed drums, upright bass', 'sultry jazzy vocal', [80, 96], LYRIC.playful),
    L('bluegrass', '乡村蓝草', 'bluegrass, banjo and fiddle, foot stomping', 'twangy vocal', [116, 132], LYRIC.playful),
  ],
  city: [
    L('synthwave', '夜驰合成器', 'synthwave, night drive, retro synths, gated drums', 'cool reverb vocal', [96, 112], LYRIC.night),
    L('lofi', '低保真', 'lo-fi chill, vinyl crackle, mellow keys, laid-back beat', 'relaxed soft vocal', [76, 90], LYRIC.night, 'low'),
    L('dnb', '鼓打贝斯', 'drum and bass, energetic breakbeats, deep sub bass', 'urgent vocal', [170, 176], LYRIC.groove, 'high'),
    L('rnb', '都市节奏布鲁斯', 'urban R&B, smooth groove, warm keys', 'silky vocal', [84, 98], LYRIC.night),
  ],
  rhythm: [
    L('funk', '放克', 'funk, slap bass, horn section, tight groove', 'groovy soulful vocal', [100, 116], LYRIC.groove),
    L('afrobeat', '非洲节拍', 'afrobeat, layered percussion, bright guitars', 'chant vocal', [100, 114], LYRIC.groove),
    L('flamenco', '弗拉门戈', 'flamenco, passionate guitar, handclaps, cajon', 'passionate vocal', [110, 126], LYRIC.groove),
    L('stomp', '跺脚节奏', 'stomp and clap anthem, big drums, gang vocals', 'chanting group vocal', [116, 128], LYRIC.party),
  ],
  whisper: [
    L('whisperlullaby', '晚安曲', 'lullaby, soft piano and strings, gentle', 'whispery tender vocal', [60, 72], LYRIC.lullaby),
    L('dreampop', '梦幻流行', 'dream pop, airy, shimmering guitars, reverb', 'breathy dreamy vocal', [80, 94], LYRIC.story),
    L('bossawhisper', '低语波萨', 'bossa nova, nylon guitar, soft brushes', 'whispery intimate vocal', [96, 110], LYRIC.story),
  ],
};

// 哼唱 / 说话 / 其它：最常见，也最容易「一个味道」。用一个跨曲风的大池子，按能量挑。
const WIDE = [
  L('indiefolk', '独立民谣', 'indie folk, acoustic guitar, warm', '', [76, 88], LYRIC.story, 'low'),
  L('citypop2', '城市流行', 'city pop, retro funk, bright synths', '', [104, 118], LYRIC.story),
  L('bossa', '波萨诺瓦', 'bossa nova, nylon guitar, light percussion', '', [96, 112], LYRIC.story),
  L('britrock', '英伦摇滚', 'britpop rock, jangly guitars, anthemic', '', [118, 134], LYRIC.story),
  L('synthpop', '合成器流行', 'electronic synth pop, shiny synths, punchy drums', '', [115, 126], LYRIC.groove),
  L('jazzpop', '爵士流行', 'jazz pop, piano trio, swing feel', '', [92, 108], LYRIC.playful),
  L('guofengpop', '国风流行', 'guofeng pop, guzheng and dizi, modern beat', '', [88, 104], LYRIC.poem),
  L('rnbpop', 'R&B', 'R&B pop, smooth groove, warm keys', '', [84, 98], LYRIC.night),
  L('pianoballad', '钢琴抒情', 'slow piano ballad, strings, emotional', '', [64, 78], LYRIC.story, 'low'),
  L('discopop', '复古迪斯科', 'disco dance pop, funky bass, strings', '', [116, 126], LYRIC.party, 'high'),
  L('poprock', '流行摇滚', 'pop rock, bright guitars, big chorus', '', [120, 138], LYRIC.party, 'high'),
  L('rap', '旋律说唱', 'melodic hip hop rap, catchy hook, 808', '', [118, 132], LYRIC.groove),
  L('country', '乡村', 'country pop, harmonica and banjo', '', [100, 116], LYRIC.story),
  L('lofi2', '低保真', 'lo-fi chill, mellow keys, laid-back beat', '', [76, 90], LYRIC.night, 'low'),
];

// 声音分析的旧推荐（8 个大类）在大池子里的偏好：同类方案权重加倍，但不独占
const FAMILY_HINT = {
  folk: ['indiefolk', 'bossa', 'country'],
  rock: ['britrock', 'poprock'],
  pop: ['citypop2', 'rnbpop', 'synthpop'],
  edm: ['synthpop', 'discopop'],
  jazz: ['jazzpop', 'bossa'],
  guofeng: ['guofengpop'],
  rap: ['rap'],
  musicbox: ['pianoballad'],
};

function poolFor(scene) {
  return PROFILES[scene] || WIDE;
}

function energyBand(energy) {
  const e = Number(energy);
  if (!Number.isFinite(e)) return 'mid';
  if (e >= 0.72) return 'high';
  if (e <= 0.3) return 'low';
  return 'mid';
}

/**
 * 挑一套声音方案。用户亲手选了风格时返回 null（交给 varyStyle 尊重用户）。
 * @param {object} p
 * @param {object} p.analysis   声音分析（scene / energy / recommendedStyle）
 * @param {object} p.knobs      清洗后的旋钮（chosen / rhythm / vocal）
 * @param {string[]} [p.recent] 这位用户最近几次用过的方案 id（避免连着重复）
 * @param {() => number} [p.rng]
 */
export function chooseLook({ analysis, knobs = {}, recent = [], rng = Math.random } = {}) {
  if (String(process.env.SCENE_PROFILES ?? '1') === '0') return null;
  if (new Set(knobs.chosen || []).has('style')) return null;
  const scene = SCENES.includes(analysis?.scene) ? analysis.scene : 'other';
  const band = energyBand(analysis?.energy);
  const all = poolFor(scene);
  // 能量过滤：高能量不出摇篮曲，低能量不出重金属；过滤空了就用全池
  let pool = all.filter((p) => !p.energy || p.energy === band);
  if (!pool.length) pool = all;
  // 避开最近用过的。中等能量时，本档全用过可以借用别档（轻柔 / 激烈都不算跑偏）；全被用过就不避
  const fresh = pool.filter((p) => !recent.includes(p.id));
  const freshAny = band === 'mid' ? all.filter((p) => !recent.includes(p.id)) : [];
  if (fresh.length) pool = fresh;
  else if (freshAny.length) pool = freshAny;
  const hint = new Set(PROFILES[scene] ? [] : FAMILY_HINT[analysis?.recommendedStyle] || []);
  const weights = pool.map((p) => (hint.has(p.id) ? 2 : 1));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  let pick = pool[pool.length - 1];
  for (let i = 0; i < pool.length; i++) {
    r -= weights[i];
    if (r < 0) { pick = pool[i]; break; }
  }
  const [lo, hi] = pick.bpm;
  const bpm = Math.round(lo + rng() * (hi - lo));
  return { ...pick, scene, band, bpmValue: bpm };
}

/**
 * 把方案落到旋钮上：曲风标签、节奏（用户填过就不动）、人声方向（用户 / 网页端填过就不动）、
 * 歌词方向；用户没选配器时一律唱出来（不再因为「自然声」推荐纯伴奏 —— 海浪也要配高音人声）。
 */
export function applyLook(knobs = {}, look) {
  if (!look) return knobs;
  const chosen = new Set(knobs.chosen || []);
  const out = { ...knobs, style: look.tag, lyricDirection: look.lyric };
  if (!String(knobs.rhythm || '').trim()) out.rhythm = `${look.bpmValue} BPM`;
  if (!knobs.vocal && look.vocal) out.vocal = look.vocal;
  if (!chosen.has('track')) out.makeInstrumental = false;
  // 没亲手选情绪：别让分析推荐的「治愈」情绪去写一首重金属的词，交给方案的歌词方向
  if (!chosen.has('mood')) delete out.structureMood;
  return out;
}

export { PROFILES, WIDE };
