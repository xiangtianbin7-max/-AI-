import { MusicStyle, PresetSample, SongWork } from '../types';

export const MUSIC_STYLES: MusicStyle[] = [
  {
    id: 'rock',
    name: '热血摇滚',
    enName: 'ROCK',
    description: '激情电吉他与澎湃重鼓点，释放内心情绪',
    color: 'from-red-500/20 to-orange-500/10',
    iconName: 'Flame',
    bpm: 132,
    scale: 'E Minor',
    sunoTag: 'rock, electric guitar, driving drums',
  },
  {
    id: 'guofeng',
    name: '东方国风',
    enName: 'GUOFENG',
    description: '古筝琵琶与五声音阶，诗意典雅悠远',
    color: 'from-amber-500/20 to-yellow-500/10',
    iconName: 'Scroll',
    bpm: 82,
    scale: 'D Yu / Chinese Pentatonic',
    sunoTag: 'chinese traditional, guzheng, pentatonic',
  },
  {
    id: 'rap',
    name: '律动说唱',
    enName: 'RAP / HIP-HOP',
    description: '重低音808与切分节奏，随性押韵流动',
    color: 'from-purple-500/20 to-indigo-500/10',
    iconName: 'Zap',
    bpm: 95,
    scale: 'F Minor',
    sunoTag: 'hip hop, rap, 808 bass',
  },
  {
    id: 'folk',
    name: '温暖民谣',
    enName: 'FOLK',
    description: '原木吉他与清澈旋律，娓娓道来的日常故事',
    color: 'from-amber-500/20 to-orange-500/10',
    iconName: 'Guitar',
    bpm: 88,
    scale: 'C Major',
    sunoTag: 'acoustic folk, warm guitar',
  },
  {
    id: 'pop',
    name: '阳光流行',
    enName: 'POP',
    description: '抓耳副歌与明亮声线，活力欢快的小确幸',
    color: 'from-emerald-500/20 to-teal-500/10',
    iconName: 'Sun',
    bpm: 116,
    scale: 'G Major',
    sunoTag: 'pop, catchy chorus',
  },
  {
    id: 'jazz',
    name: '松弛爵士',
    enName: 'JAZZ / LO-FI',
    description: '复古电钢琴与慵懒蓝调和弦，深夜治愈',
    color: 'from-blue-500/20 to-cyan-500/10',
    iconName: 'Coffee',
    bpm: 76,
    scale: 'D Minor 7',
    sunoTag: 'jazz, lo-fi, smoky',
  },
  {
    id: 'musicbox',
    name: '治愈八音盒',
    enName: 'MUSIC BOX',
    description: '清脆纯真的叮咚音符，童真与温馨安眠',
    color: 'from-pink-500/20 to-rose-500/10',
    iconName: 'Sparkles',
    bpm: 104,
    scale: 'C Major',
    sunoTag: 'music box, lullaby, gentle',
  },
  {
    id: 'edm',
    name: '未来电子',
    enName: 'EDM / SYNTH',
    description: '梦幻合成器音浪与高能节拍，极具空间感',
    color: 'from-teal-500/20 to-emerald-500/10',
    iconName: 'Activity',
    bpm: 128,
    scale: 'A Minor',
    sunoTag: 'edm, synth, energetic',
  },
];

export interface MoodPreset {
  id: string;
  name: string;
  enName: string;
  desc: string;
  /** 映射到 SUNO 五维提示词第 5 维「结构 + 情绪」 */
  sunoMood?: string;
}

export const MOOD_PRESETS: MoodPreset[] = [
  { id: 'healing', name: '治愈温暖', enName: 'HEALING', desc: '舒缓抚平焦躁，如春风拂面' , sunoMood: 'calm and gentle throughout, warm and comforting'},
  { id: 'passionate', name: '激昂澎湃', enName: 'PASSION', desc: '充满力量与冲劲，高潮爆发' , sunoMood: 'slow build-up into an intense soaring climax'},
  { id: 'romantic', name: '浪漫唯美', enName: 'ROMANTIC', desc: '轻甜细腻，诉说温柔心事' , sunoMood: 'soft intimate verse into a warm romantic chorus'},
  { id: 'nostalgic', name: '复古怀旧', enName: 'NOSTALGIA', desc: '岁月留痕，带有一丝胶片质感' , sunoMood: 'verse / chorus / bridge / outro, nostalgic retro feel'},
  { id: 'joyful', name: '欢快雀跃', enName: 'JOYFUL', desc: '脚步轻快，随时随地想跳舞' , sunoMood: 'upbeat and joyful throughout, bouncy'},
  { id: 'sad', name: '伤感心碎', enName: 'SAD', desc: '小调与留白，越听越想哭', sunoMood: 'melancholic, heartbreak, minor key' },
  { id: 'epic', name: '史诗恢弘', enName: 'EPIC', desc: '大鼓与合唱，像电影高潮', sunoMood: 'epic, cinematic, soaring' },
  { id: 'dark', name: '暗黑酷感', enName: 'DARK', desc: '低频压迫，冷到发酷', sunoMood: 'dark, moody, heavy low end' },
];

export interface TrackPreset {
  id: string;
  name: string;
  enName: string;
  desc: string;
  /** 映射到 SUNO 五维提示词第 4 维「配器」 */
  sunoInstrument?: string;
}

export const TRACK_PRESETS: TrackPreset[] = [
  { id: 'band', name: '丰满全乐队', enName: 'FULL BAND', desc: '主唱+和声+贝斯鼓组全套编曲' , sunoInstrument: 'full band: drums, bass, guitars'},
  { id: 'guitar', name: '原声木吉他', enName: 'ACOUSTIC', desc: '不插电纯粹木吉他扫弦伴奏' , sunoInstrument: 'acoustic guitar'},
  { id: 'piano', name: '深情钢琴伴奏', enName: 'PIANO SOLO', desc: '黑白键流淌的唯美古典质感' , sunoInstrument: 'piano'},
  { id: 'orchestral', name: '管弦交响', enName: 'ORCHESTRA', desc: '弦乐、铜管与合唱铺满', sunoInstrument: 'orchestral strings, brass and choir' },
  { id: 'electronic', name: '电子合成器', enName: 'SYNTH', desc: '合成器、808 低音与鼓机', sunoInstrument: 'synthesizers, 808 bass, drum machine' },
  { id: 'chinese', name: '东方民乐', enName: 'CHINESE', desc: '古筝、笛子、琵琶', sunoInstrument: 'guzheng, dizi, pipa' },
  { id: 'toy', name: '童趣小乐器', enName: 'TOY', desc: '尤克里里、钟琴、玩具钢琴', sunoInstrument: 'ukulele, glockenspiel, toy piano' },
  { id: 'instrumental', name: '纯伴奏器乐', enName: 'INSTRUMENT', desc: '无AI人声，纯粹乐器演奏版' , sunoInstrument: 'pure instrumental arrangement'},
];

export const IDLE_DIALOGUES = [
  '想到“这句必须做成歌”，按住录音键试一试',
  '旅行到了海边 “把这里的声音留下来”',
  '哼两句调子、说句情话，AI 自动谱曲',
  '录下窗外雨声、猫咪呼噜，还你一首专属歌',
  '无论跑调还是随口唠叨，都是独一无二的旋律',
];

export const PRESET_SAMPLES: PresetSample[] = [
  {
    id: 'sample-hum',
    name: '一段随口哼唱',
    category: '个人创作',
    tag: '哼唱旋律',
    duration: 8,
    audioWaveSeed: 42,
    description: '“啦啦啦~ 随心哼出的一段欢快小调”',
    sampleAudioTone: 'folk',
  },
  {
    id: 'sample-rain',
    name: '海边浪花与雨声',
    category: '自然环境',
    tag: '海边灵感',
    duration: 12,
    audioWaveSeed: 88,
    description: '“海风拂过、浪花拍打沙滩的声音”',
    sampleAudioTone: 'jazz',
  },
  {
    id: 'sample-cat',
    name: '小猫满足的呼噜声',
    category: '萌宠声音',
    tag: '治愈陪伴',
    duration: 6,
    audioWaveSeed: 105,
    description: '“午后阳光里小猫舒服的呼噜声”',
    sampleAudioTone: 'musicbox',
  },
  {
    id: 'sample-cheer',
    name: '热血喊麦念白',
    category: '激情说唱',
    tag: '律动念白',
    duration: 7,
    audioWaveSeed: 120,
    description: '“出发！奔向山海，无畏前行！”',
    sampleAudioTone: 'rock',
  },
];

export const INITIAL_DEMO_WORKS: SongWork[] = [
  {
    id: 'work-demo-1',
    userId: 'user-demo-me',
    taskId: 'task-demo-1',
    title: '海风吹过的八月',
    styleName: '热血摇滚',
    styleKey: 'rock',
    coverUrl: 'https://images.unsplash.com/photo-1518495973542-4542c06a5843?w=600&auto=format&fit=crop&q=80',
    audioUrl: '',
    durationMs: 182000,
    chorusStartSec: 54,
    chorusEndSec: 129,
    lyrics: [
      '[00:00.00] 录音里的呼吸 变成了汹涌回响',
      '[00:14.00] 这一句必须做成歌 留在心房',
      '[00:28.00] 电吉他划破长夜 奔向自由方向',
      '[00:42.00] 属于你的声音 就是最强乐章',
      '[00:54.00] （副歌）把海边的浪花 写进青春的诗行',
      '[01:09.00] 每一个音符 都在为你呐喊欢唱',
      '[01:24.00] 乘风破浪 追逐无尽的晴朗',
      '[01:39.00] 随风回荡 是你永恒的光芒',
      '[01:56.00] 间奏之后 鼓点重新点燃',
      '[02:10.00] 所有沉默 都在此刻绽放',
      '[02:24.00] 把海边的浪花 写进青春的诗行',
      '[02:39.00] 每一个音符 都在为你呐喊欢唱',
      '[02:54.00] 光芒不散 余音还在回荡',
    ],
    story: '由您在海边录制的声音提取动机，注入热血摇滚能量，电吉他与重鼓点交织出自由之声。',
    inputDescription: '海浪原声 · 6秒',
    createdAt: '2026-08-26 14:20',
    isLiked: true,
    sharesCount: 5,
    moderationStatus: 'approved',
  },
  {
    id: 'work-demo-2',
    userId: 'user-demo-me',
    taskId: 'task-demo-2',
    title: '雨滴敲打青石板',
    styleName: '东方国风',
    styleKey: 'guofeng',
    coverUrl: 'https://images.unsplash.com/photo-1519692933481-e162a57d6721?w=600&auto=format&fit=crop&q=80',
    audioUrl: '',
    durationMs: 178000,
    chorusStartSec: 54,
    chorusEndSec: 129,
    lyrics: [
      '[00:00.00] 雨落江南檐下 古筝清音流转',
      '[00:16.00] 随口哼唱的小调 染了墨色微澜',
      '[00:32.00] 琵琶声声慢 诉说岁月悠缓',
      '[00:48.00] 青石板上 谁把旧事轻弹',
      '[01:02.00] （副歌）这一刻的声音 留作一生清欢',
      '[01:18.00] 烟雨朦胧处 墨香染了红笺',
      '[01:34.00] 弦音虽已远 余韵长留心间',
      '[01:52.00] 桥段 风过竹林 竹叶沙沙作响',
      '[02:08.00] 才懂等待 也是一种温柔',
      '[02:24.00] 这一刻的声音 留作一生清欢',
      '[02:40.00] 弦音虽已远 余韵长留心间',
    ],
    story: '捕捉雨天环境音，融入东方五声调式与古筝琵琶编曲，清幽典雅。',
    inputDescription: '环境录音 · 10秒',
    createdAt: '2026-08-25 18:30',
    isLiked: false,
    sharesCount: 2,
    moderationStatus: 'approved',
  },
];
