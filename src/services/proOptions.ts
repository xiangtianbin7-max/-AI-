/**
 * 网页端「高级创作选项」：曲风、节奏、乐器、嗓音、情绪结构、时长、排除元素、风格贴合度。
 *
 * 只在网页端开放（手机端保持一键简单）。打开后，网页上发起的每次生成都会带上这些参数；
 * 关闭或「恢复默认」即回到和手机端一样的随机模式。
 * 所有可选值都是固定词表（中文给人看、英文给模型），不接受自由输入，避免把任意文字拼进提示词。
 * 服务端还会再做一次白名单清洗（server/generation/knobs.js）。
 */
import type { GenerationKnobs } from './api';
import { FULL_SONG_DEFAULT_SEC } from './api';

export interface Choice { id: string; label: string; value: string; hint?: string }

export const PRO_STYLES: Choice[] = [
  { id: 'pop', label: '流行', value: 'mandopop, catchy chorus' },
  { id: 'ballad', label: '抒情', value: 'emotional ballad' },
  { id: 'folk', label: '民谣', value: 'acoustic folk' },
  { id: 'rock', label: '摇滚', value: 'rock, driving drums' },
  { id: 'rnb', label: 'R&B', value: 'r&b, smooth groove' },
  { id: 'hiphop', label: '说唱', value: 'hip hop, rap' },
  { id: 'edm', label: '电子', value: 'electronic dance' },
  { id: 'citypop', label: 'City Pop', value: 'city pop, retro 80s' },
  { id: 'jazz', label: '爵士', value: 'jazz, swing' },
  { id: 'lofi', label: 'Lo-fi', value: 'lo-fi chill' },
  { id: 'guofeng', label: '国风', value: 'chinese traditional, pentatonic' },
  { id: 'country', label: '乡村', value: 'country' },
  { id: 'blues', label: '布鲁斯', value: 'blues' },
  { id: 'reggae', label: '雷鬼', value: 'reggae' },
  { id: 'punk', label: '朋克', value: 'pop punk' },
  { id: 'metal', label: '金属', value: 'metal, heavy guitars' },
  { id: 'orchestral', label: '管弦', value: 'cinematic orchestral' },
  { id: 'kids', label: '儿歌', value: "children's song, playful" },
];

export const PRO_RHYTHMS: Choice[] = [
  { id: 'slow', label: '慢', value: 'slow ballad 60 BPM', hint: '约 60 拍/分' },
  { id: 'mid', label: '中速', value: 'mid-tempo 90 BPM', hint: '约 90 拍/分' },
  { id: 'up', label: '轻快', value: 'upbeat 120 BPM', hint: '约 120 拍/分' },
  { id: 'fast', label: '快', value: 'fast 140 BPM', hint: '约 140 拍/分' },
];

export const PRO_INSTRUMENTS: Choice[] = [
  { id: 'acoustic', label: '木吉他', value: 'acoustic guitar' },
  { id: 'electric', label: '电吉他', value: 'electric guitar' },
  { id: 'piano', label: '钢琴', value: 'piano' },
  { id: 'strings', label: '弦乐', value: 'strings' },
  { id: 'synth', label: '合成器', value: 'synth pads' },
  { id: 'bass', label: '贝斯', value: 'bass guitar' },
  { id: 'drums', label: '鼓组', value: 'drum kit' },
  { id: 'ukulele', label: '尤克里里', value: 'ukulele' },
  { id: 'harmonica', label: '口琴', value: 'harmonica' },
  { id: 'sax', label: '萨克斯', value: 'saxophone' },
  { id: 'trumpet', label: '小号', value: 'trumpet' },
  { id: 'guzheng', label: '古筝', value: 'guzheng' },
  { id: 'erhu', label: '二胡', value: 'erhu' },
  { id: 'dizi', label: '笛子', value: 'dizi flute' },
  { id: 'pipa', label: '琵琶', value: 'pipa' },
];
export const MAX_INSTRUMENTS = 3;

export const PRO_VOICES: Choice[] = [
  { id: 'bright', label: '明亮', value: 'bright clear voice' },
  { id: 'warm', label: '温柔', value: 'warm soft voice' },
  { id: 'husky', label: '沙哑', value: 'husky smoky voice' },
  { id: 'airy', label: '气声', value: 'airy breathy voice' },
  { id: 'deep', label: '浑厚', value: 'deep rich voice' },
  { id: 'youthful', label: '少年感', value: 'youthful light voice' },
];

export const PRO_MOODS: Choice[] = [
  { id: 'build', label: '主歌平静，副歌爆发', value: 'calm verse building to a soaring chorus' },
  { id: 'classic', label: '主歌-副歌-桥段-尾声', value: 'verse / chorus / bridge / outro' },
  { id: 'climax', label: '慢慢推到高潮', value: 'slow build-up into an intense climax' },
  { id: 'steady', label: '一直很燃', value: 'steady and intense throughout' },
  { id: 'gentle', label: '从头到尾都很温柔', value: 'calm and gentle throughout, warm and comforting' },
];

export const PRO_EXCLUDES: Choice[] = [
  { id: 'rap', label: '不要说唱段落', value: 'rap' },
  { id: 'scream', label: '不要嘶吼', value: 'screaming' },
  { id: 'autotune', label: '不要电音修音', value: 'autotune' },
  { id: 'english', label: '不要英文', value: 'english lyrics' },
  { id: 'heavy', label: '不要重鼓', value: 'heavy drums' },
];

export const PRO_DURATIONS = [150, 180, 210];

export interface ProOptions {
  enabled: boolean;
  style: string;
  rhythm: string;
  instruments: string[];
  vocalGender: '' | 'm' | 'f';
  voice: string;
  instrumental: boolean;
  mood: string;
  durationSec: number;
  excludes: string[];
  /** 风格贴合度 0–100：越高越贴所选曲风，越低越自由 */
  styleWeight: number;
  /** 贴合原声 0–100：越高越贴你哼的旋律 */
  audioWeight: number;
}

export const DEFAULT_PRO: ProOptions = {
  enabled: false, style: '', rhythm: '', instruments: [], vocalGender: '', voice: '', instrumental: false,
  mood: '', durationSec: FULL_SONG_DEFAULT_SEC, excludes: [], styleWeight: 50, audioWeight: 50,
};

const KEY = 'hum2song_pro_options';
let state: ProOptions = load();
const subs = new Set<() => void>();

function load(): ProOptions {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && typeof raw === 'object') return { ...DEFAULT_PRO, ...raw };
  } catch { /* ignore */ }
  return { ...DEFAULT_PRO };
}

export const proOptions = {
  get: (): ProOptions => state,
  set(patch: Partial<ProOptions>) {
    state = { ...state, ...patch };
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignore */ }
    subs.forEach((f) => f());
  },
  reset() { this.set({ ...DEFAULT_PRO, enabled: state.enabled }); },
  subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f); }; },
};

const valueOf = (list: Choice[], id: string) => list.find((c) => c.id === id)?.value;

/** 把高级选项叠加到某次生成的参数上；未开启时原样返回 */
export function applyProOptions(base: GenerationKnobs): GenerationKnobs {
  const p = state;
  if (!p.enabled) return base;
  const k: GenerationKnobs = { ...base, pro: true };
  // 告诉服务端哪些维度是用户明确选的：只有这些会进出歌标签（其余留白，让 A/B 两首保持差异）
  const chosen: string[] = [];
  if (valueOf(PRO_STYLES, p.style)) chosen.push('style');
  if (valueOf(PRO_MOODS, p.mood)) chosen.push('mood');
  if (p.instruments.length) chosen.push('track');
  if (chosen.length) k.chosen = chosen;
  const style = valueOf(PRO_STYLES, p.style);
  if (style) k.style = style;
  const rhythm = valueOf(PRO_RHYTHMS, p.rhythm);
  if (rhythm) k.rhythm = rhythm;
  const inst = p.instruments.map((id) => valueOf(PRO_INSTRUMENTS, id)).filter(Boolean) as string[];
  if (inst.length) k.instruments = inst;
  if (p.vocalGender) k.vocalGender = p.vocalGender;
  const voice = valueOf(PRO_VOICES, p.voice);
  if (voice) k.vocal = voice;
  const mood = valueOf(PRO_MOODS, p.mood);
  if (mood) k.structureMood = mood;
  if (p.instrumental) k.makeInstrumental = true;
  if (p.durationSec) k.durationSec = p.durationSec;
  const ex = p.excludes.map((id) => valueOf(PRO_EXCLUDES, id)).filter(Boolean);
  if (ex.length) k.negativeTags = ex.join(', ');
  if (p.styleWeight !== 50 || p.audioWeight !== 50) {
    k.sliders = { style_weight: p.styleWeight / 100, audio_weight: p.audioWeight / 100 };
  }
  return k;
}

/** 给人看的一句话摘要，例如「民谣 · 慢 · 木吉他+口琴 · 女声温柔」 */
export function summarizePro(p: ProOptions = state): string {
  if (!p.enabled) return '';
  const lab = (list: Choice[], id: string) => list.find((c) => c.id === id)?.label;
  const parts = [
    lab(PRO_STYLES, p.style),
    lab(PRO_RHYTHMS, p.rhythm),
    p.instruments.map((id) => lab(PRO_INSTRUMENTS, id)).filter(Boolean).join('+'),
    p.instrumental ? '纯伴奏' : [p.vocalGender === 'm' ? '男声' : p.vocalGender === 'f' ? '女声' : '', lab(PRO_VOICES, p.voice)].filter(Boolean).join(''),
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : '全部随机';
}
