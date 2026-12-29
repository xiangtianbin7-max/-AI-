// 风格配方库（2026-12-29）。
//
// 背景：用户录了一段激烈 Disco，声音分析听对了（「强烈的舞曲律动」、能量 0.8、推荐电子），
// 旧的场景方案却把它归成「唱歌」、在大池子里随机挑，发给上游的是
// "country pop, harmonica and banjo, chinese, mid-tempo 114 BPM" —— 软绵绵的乡村华语歌。
// 根因有三：随机压过了「听到了什么」；标签只有曲风名、没有鼓/贝斯/音色这些制作词；
// 每次都带 "chinese"，上游就往华语抒情那边靠。
//
// 配方 = 一种具体的音乐做法，而不是一个风格词：
//   genre   细分曲风（上游最认的词）
//   rhythm  节奏组：鼓、贝斯、律动 —— 决定这首歌「是什么」，固定写死
//   color   一件主奏音色 —— 只给一件，旋律和编曲细节留给上游，两首 take 才有差异
//   vocal   唱法（不含性别，性别按录音另补）
//   bpm     这个做法的常见速度
//   form    歌词写法：pop / rap / chant（舞曲口号）/ poetic（诗意）/ kids（儿歌）
//   energy  只在能量高 / 低时选（缺省两头都能）
//   groove  是不是靠律动吃饭的（舞曲、说唱、放克）
//   scenes  和哪些「录到的声音」最对味
//   neg     明确不要的东西（给上游的 negative tags）
//
// 家族（family）= 首页第一个旋钮「曲风」的 8 个刻度。旋钮只定方向，配方定做法。

const R = (family, id, label, genre, rhythm, color, vocal, bpm, form, opts = {}) => ({
  family, id, label, genre, rhythm, color, vocal, bpm, form,
  energy: opts.energy || '', groove: Boolean(opts.groove), scenes: opts.scenes || [], neg: opts.neg || '',
});

const NO_SOFT = 'ballad, acoustic, slow, soft piano';

export const RECIPES = [
  // ── 未来电子 edm ──────────────────────────────────────────────
  R('edm', 'nudisco', '燃爆迪斯科', 'nu-disco, dance',
    'four-on-the-floor kick, funky slap bass, disco hi-hats, handclaps', 'disco strings and vocoder hook',
    'big soulful diva vocal', [118, 126], 'chant', { groove: true, scenes: ['rhythm', 'laughter', 'shout', 'singing'], neg: NO_SOFT }),
  R('edm', 'phonk', '巴西 Phonk', 'brazilian phonk, funk',
    'distorted 808 bass, cowbell melody, hard trap drums', 'chopped vocal samples',
    'aggressive chant vocal', [128, 140], 'chant', { energy: 'high', groove: true, scenes: ['shout', 'rhythm', 'city'], neg: NO_SOFT }),
  R('edm', 'house', '浩室', 'deep house, dance',
    'four-on-the-floor kick, rolling bassline, offbeat hi-hats, sidechain pump', 'warm piano chords',
    'smooth airy vocal', [120, 126], 'chant', { groove: true, scenes: ['city', 'rhythm', 'singing'], neg: NO_SOFT }),
  R('edm', 'futurebass', '未来贝斯', 'future bass, edm',
    'punchy trap drums, wobbly supersaw chords, big drop', 'bright vocal chops',
    'emotional bright vocal', [140, 156], 'chant', { scenes: ['singing', 'laughter'], neg: 'acoustic, folk' }),
  R('edm', 'synthwave', '夜驰合成器', 'synthwave, retro 80s',
    'gated reverb drums, pulsing arpeggiated bass', 'neon lead synth',
    'cool reverb vocal', [96, 112], 'pop', { scenes: ['city', 'speech'], neg: 'acoustic, folk' }),
  R('edm', 'dnb', '鼓打贝斯', 'drum and bass, liquid',
    'fast breakbeats, deep sub bass', 'atmospheric pads',
    'urgent soulful vocal', [170, 176], 'chant', { energy: 'high', groove: true, scenes: ['city', 'rhythm'], neg: NO_SOFT }),

  // ── 律动说唱 rap ──────────────────────────────────────────────
  R('rap', 'trap', '陷阱说唱', 'trap, hip hop',
    'booming 808 bass, rapid hi-hat rolls, hard snare', 'dark bell melody',
    'confident mandarin rap vocal', [136, 150], 'rap', { groove: true, scenes: ['speech', 'shout', 'rhythm', 'city'], neg: NO_SOFT }),
  R('rap', 'boombap', '老派说唱', 'boom bap, old school hip hop',
    'dusty drum break, punchy kick and snare, upright bass', 'vinyl jazz sample',
    'laid-back mandarin rap vocal', [86, 96], 'rap', { groove: true, scenes: ['speech', 'recitation'], neg: 'ballad, edm' }),
  R('rap', 'melodicrap', '旋律说唱', 'melodic rap, hip hop',
    '808 bass, bouncy trap drums', 'emotional guitar loop',
    'melodic mandarin rap vocal', [130, 145], 'rap', { groove: true, scenes: ['singing', 'speech'], neg: 'ballad' }),
  R('rap', 'drill', '钻头说唱', 'drill, hip hop',
    'sliding 808 bass, skippy drill hi-hats, syncopated snare', 'dark strings',
    'gritty mandarin rap vocal', [140, 146], 'rap', { energy: 'high', groove: true, scenes: ['shout', 'city'], neg: NO_SOFT }),
  R('rap', 'guofengrap', '国风说唱', 'chinese trap, hip hop',
    '808 bass, trap drums', 'guzheng and dizi hook',
    'mandarin rap vocal with sung hook', [130, 145], 'rap', { groove: true, scenes: ['recitation', 'speech'], neg: 'ballad' }),
  R('rap', 'jazzrap', '爵士说唱', 'jazz rap, lo-fi hip hop',
    'swing drum loop, warm upright bass', 'muted trumpet sample',
    'relaxed mandarin rap vocal', [84, 94], 'rap', { groove: true, scenes: ['speech', 'whisper'], neg: 'edm, metal' }),

  // ── 阳光流行 pop ──────────────────────────────────────────────
  R('pop', 'dancepop', '劲歌热舞', 'k-pop style dance pop',
    'punchy dance drums, synth bass, snaps', 'shiny synth hook',
    'bright energetic vocal with group chants', [118, 128], 'chant', { groove: true, scenes: ['singing', 'laughter', 'rhythm', 'shout'], neg: NO_SOFT }),
  R('pop', 'softpop', '舒缓流行', 'soft pop, warm acoustic pop',
    'brushed drums, warm round bass', 'electric piano and gentle strings',
    'warm intimate vocal', [72, 88], 'pop', { energy: 'low', scenes: ['recitation', 'whisper', 'singing'], neg: 'edm, metal, rap' }),
  R('pop', 'citypop', '城市流行', 'city pop, retro funk',
    'tight funk drums, slap bass', 'electric piano and bright synths',
    'smooth breezy vocal', [104, 118], 'pop', { groove: true, scenes: ['city', 'singing', 'laughter'], neg: 'metal, folk' }),
  R('pop', 'rnb', '都市 R&B', 'contemporary r&b',
    'laid-back trap drums, warm 808 bass', 'silky electric piano',
    'silky falsetto vocal with runs', [84, 96], 'pop', { groove: true, scenes: ['singing', 'whisper', 'city'], neg: 'rock, folk' }),
  R('pop', 'bedroompop', '卧室流行', 'bedroom pop, indie pop',
    'soft drum machine, round bass', 'chorus-drenched guitar',
    'intimate breathy vocal', [80, 94], 'pop', { energy: 'low', scenes: ['whisper', 'speech', 'singing'], neg: 'metal, edm drop' }),
  R('pop', 'poprock', '流行摇滚', 'pop rock, anthemic',
    'driving live drums, bass guitar', 'bright electric guitars',
    'powerful bright vocal', [120, 138], 'pop', { energy: 'high', scenes: ['shout', 'laughter', 'singing'], neg: 'ballad' }),
  R('pop', 'ostpop', '影视主题曲', 'cinematic pop, film soundtrack',
    'big cinematic drums, deep bass swells', 'soaring strings',
    'emotional powerful vocal', [70, 84], 'pop', { scenes: ['sea', 'nature', 'singing', 'recitation'], neg: 'edm, rap' }),

  // ── 热血摇滚 rock ─────────────────────────────────────────────
  R('rock', 'bandrock', '乐队摇滚', 'indie rock, live band',
    'energetic live drums, overdriven bass', 'jangly electric guitars',
    'raw passionate vocal', [124, 140], 'pop', { scenes: ['shout', 'singing', 'speech'], neg: 'edm, ballad' }),
  R('rock', 'poppunk', '流行朋克', 'pop punk',
    'fast punk drums, palm-muted power chords', 'gang vocal shouts',
    'shouted energetic vocal', [160, 180], 'chant', { energy: 'high', scenes: ['shout', 'laughter'], neg: NO_SOFT }),
  R('rock', 'metal', '重金属', 'heavy metal',
    'double kick drums, chugging distorted riffs', 'screaming guitar solo',
    'powerful gritty vocal', [140, 168], 'chant', { energy: 'high', scenes: ['shout'], neg: NO_SOFT }),
  R('rock', 'jrock', '热血动漫摇滚', 'j-rock, anime opening',
    'fast tight drums, driving bass', 'shredding guitar lead',
    'soaring high vocal', [170, 186], 'pop', { energy: 'high', scenes: ['shout', 'singing'], neg: 'ballad, acoustic' }),
  R('rock', 'postrock', '后摇', 'post-rock, crescendo',
    'building tom drums, swelling bass', 'shimmering delay guitars',
    'distant reverb vocal', [116, 128], 'pop', { scenes: ['sea', 'nature'], neg: 'edm, rap' }),
  R('rock', 'ska', '斯卡', 'ska punk',
    'upbeat ska drums, walking bass', 'offbeat guitar and brass section',
    'cheerful shouted vocal', [150, 170], 'chant', { energy: 'high', groove: true, scenes: ['laughter', 'rhythm'], neg: NO_SOFT }),

  // ── 温暖民谣 folk ─────────────────────────────────────────────
  R('folk', 'indiefolk', '独立民谣', 'indie folk',
    'brushed drums, warm upright bass', 'fingerpicked acoustic guitar',
    'warm natural vocal', [76, 88], 'pop', { energy: 'low', scenes: ['speech', 'singing', 'recitation'], neg: 'edm, metal' }),
  R('folk', 'folkrock', '民谣摇滚', 'folk rock, stomp',
    'stomping kick and claps, driving bass', 'strummed acoustic guitar and banjo',
    'hearty group vocal', [112, 126], 'chant', { groove: true, scenes: ['laughter', 'rhythm', 'singing'], neg: 'edm' }),
  R('folk', 'bossa', '波萨诺瓦', 'bossa nova',
    'soft brush percussion, gentle bass', 'nylon guitar',
    'whispery intimate vocal', [96, 112], 'pop', { scenes: ['whisper', 'speech', 'sea'], neg: 'metal, edm' }),
  R('folk', 'country', '乡村', 'country pop',
    'train-beat drums, bass guitar', 'banjo and fiddle',
    'twangy warm vocal', [100, 116], 'pop', { scenes: ['animal', 'nature'], neg: 'edm' }),
  R('folk', 'celtic', '凯尔特', 'celtic folk',
    'bodhran drum, upright bass', 'tin whistle and harp',
    'clear airy vocal', [76, 92], 'poetic', { scenes: ['sea', 'nature'], neg: 'edm, rap' }),
  R('folk', 'poemguitar', '诗意吉他', 'slow acoustic ballad',
    'no drums, soft bass notes', 'solo nylon guitar',
    'gentle tender vocal', [62, 76], 'poetic', { energy: 'low', scenes: ['recitation', 'whisper'], neg: 'drums, edm' }),

  // ── 东方国风 guofeng ──────────────────────────────────────────
  R('guofeng', 'xinzhongshi', '新中式 R&B', 'chinese r&b, new chinese style',
    'laid-back r&b drums, warm sub bass', 'guzheng and pipa',
    'smooth airy vocal', [80, 92], 'poetic', { scenes: ['recitation', 'singing', 'whisper'], neg: 'metal' }),
  R('guofeng', 'guofengedm', '国风电子', 'chinese electronic, festival edm',
    'four-on-the-floor kick, big synth drop', 'dizi and erhu lead',
    'powerful ethereal vocal', [124, 132], 'chant', { energy: 'high', groove: true, scenes: ['shout', 'rhythm'], neg: NO_SOFT }),
  R('guofeng', 'guqin', '古琴吟唱', 'ancient chinese art song',
    'sparse frame drum, low drone', 'guqin and xiao flute',
    'ethereal airy vocal', [58, 72], 'poetic', { energy: 'low', scenes: ['recitation', 'whisper', 'nature'], neg: 'drums kit, edm' }),
  R('guofeng', 'xianxia', '仙侠史诗', 'xianxia cinematic, chinese orchestral',
    'thunderous taiko drums, deep strings', 'erhu and suona',
    'soaring operatic vocal', [72, 88], 'poetic', { scenes: ['sea', 'nature', 'recitation'], neg: 'rap' }),
  R('guofeng', 'guofengpop', '国风流行', 'guofeng pop',
    'modern pop drums, bass guitar', 'guzheng and dizi',
    'clear sweet vocal', [88, 104], 'poetic', { scenes: ['singing', 'speech', 'recitation'], neg: 'metal' }),
  R('guofeng', 'jiangnan', '江南小调', 'chinese folk song, jiangnan xiaodiao',
    'gentle woodblock and frame drum, soft plucked bass', 'erhu, pipa and bamboo flute',
    'sweet tender folk vocal', [70, 86], 'poetic', { scenes: ['recitation', 'singing', 'nature'], neg: 'edm, metal, rap' }),

  // ── 松弛爵士 jazz ─────────────────────────────────────────────
  R('jazz', 'lounge', '慵懒爵士', 'lounge jazz',
    'brushed drums, walking upright bass', 'smoky saxophone',
    'sultry jazzy vocal', [80, 96], 'pop', { scenes: ['whisper', 'animal', 'city'], neg: 'edm, metal' }),
  R('jazz', 'swing', '摇摆爵士', 'swing jazz, big band',
    'swinging ride cymbal, walking bass', 'punchy horn section',
    'playful jazzy vocal', [130, 160], 'chant', { groove: true, scenes: ['laughter', 'rhythm', 'animal'], neg: 'ballad' }),
  R('jazz', 'neosoul', '新灵魂乐', 'neo soul',
    'lazy behind-the-beat drums, round bass', 'rhodes piano',
    'soulful velvet vocal', [78, 92], 'pop', { groove: true, scenes: ['singing', 'whisper'], neg: 'metal' }),
  R('jazz', 'funk', '放克', 'funk',
    'tight funk drums, slap bass', 'horn stabs and wah guitar',
    'groovy soulful vocal', [100, 116], 'chant', { groove: true, scenes: ['rhythm', 'laughter'], neg: NO_SOFT }),
  R('jazz', 'lofi', '低保真', 'lo-fi hip hop, chill',
    'dusty laid-back beat, mellow bass', 'jazzy keys with vinyl crackle',
    'relaxed soft vocal', [72, 88], 'pop', { energy: 'low', scenes: ['city', 'whisper', 'speech'], neg: 'metal, edm drop' }),

  // ── 治愈八音盒 musicbox ───────────────────────────────────────
  R('musicbox', 'nursery', '欢快儿歌', "children's song, nursery rhyme",
    'bouncy light percussion, hand claps', 'ukulele and glockenspiel',
    'cute kids choir vocal', [108, 124], 'kids', { scenes: ['baby', 'animal', 'laughter'], neg: 'dark, metal' }),
  R('musicbox', 'kidsmarch', '小小进行曲', 'playful children marching song',
    'toy drums, tuba bass', 'brass and whistles',
    'happy kids choir vocal', [104, 118], 'kids', { scenes: ['baby', 'laughter'], neg: 'dark, metal' }),
  R('musicbox', 'lullaby', '摇篮曲', 'lullaby',
    'no drums', 'music box and soft piano',
    'soft tender vocal', [62, 74], 'kids', { energy: 'low', scenes: ['baby', 'whisper'], neg: 'drums, edm, metal' }),
  R('musicbox', 'toypiano', '玩具钢琴', 'toy piano pop, whimsical',
    'light shaker, pizzicato bass', 'toy piano and celesta',
    'sweet playful vocal', [100, 116], 'pop', { scenes: ['animal', 'baby', 'singing'], neg: 'metal' }),
  R('musicbox', 'dreamambient', '梦境氛围', 'dreamy ambient pop',
    'slow soft pulse, sub swells', 'music box and harp',
    'angelic breathy vocal', [64, 78], 'poetic', { energy: 'low', scenes: ['sea', 'nature', 'whisper'], neg: 'drums kit, metal' }),
  R('musicbox', 'flowpiano', '流淌钢琴', 'new age, flowing piano song',
    'light soft pulse, gentle shaker', 'flowing piano arpeggios and cello',
    'airy soft vocal', [66, 80], 'poetic', { scenes: ['recitation', 'sea', 'nature', 'whisper'], neg: 'metal, rap, edm' }),
  R('musicbox', 'orchestral', '交响史诗', 'epic orchestral',
    'timpani and taiko, deep low strings', 'sweeping strings and choir',
    'soaring operatic soprano vocal', [68, 84], 'poetic', { scenes: ['sea', 'nature'], neg: 'edm, rap' }),
];

export const FAMILY_IDS = ['rock', 'guofeng', 'rap', 'folk', 'pop', 'jazz', 'musicbox', 'edm'];

/** 小程序 / 网页旧版本发来的曲风文字 → 家族 id（新版直接发 styleId） */
const FAMILY_MATCH = [
  ['edm', /electronic|synth|edm|disco|house|电子/i],
  ['musicbox', /music ?box|八音盒|children|kids|lullaby/i],
  ['guofeng', /guofeng|chinese traditional|国风|古风/i],
  ['rap', /rap|hip ?hop|trap|说唱/i],
  ['jazz', /jazz|lounge|funk|爵士/i],
  ['rock', /rock|punk|metal|摇滚/i],
  ['folk', /folk|acoustic|country|民谣/i],
  ['pop', /pop|r&b|流行/i],
];

export function familyFromStyle(style) {
  const s = String(style || '');
  if (FAMILY_IDS.includes(s)) return s;
  const hit = FAMILY_MATCH.find(([, re]) => re.test(s));
  return hit ? hit[0] : '';
}

export function recipeById(id) {
  return RECIPES.find((r) => r.id === id) || null;
}
