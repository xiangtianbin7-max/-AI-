import React from 'react';

export type MusicChoices = { genre: string; mood: string; rhythm: string; instruments: string[] };
export const EMPTY_MUSIC_CHOICES: MusicChoices = { genre: '', mood: '', rhythm: '', instruments: [] };

const genres = [
  ['流行', 'pop'], ['中国风', 'chinese traditional'], ['民谣', 'acoustic folk'],
  ['摇滚', 'rock'], ['轻爵士', 'jazz'], ['电子', 'electronic'],
  ['说唱', 'hip hop'], ['节奏蓝调', 'R&B'], ['拉丁', 'latin'], ['舞曲', 'dance pop'],
] as const;
const moods = [
  ['温暖治愈', 'warm and comforting'], ['浪漫抒情', 'romantic and lyrical'],
  ['开心明亮', 'bright and joyful'], ['怀旧', 'nostalgic'], ['安静舒缓', 'calm and gentle'],
  ['热烈有力', 'powerful and energetic'], ['梦幻神秘', 'dreamy and mysterious'], ['忧伤', 'melancholic'],
] as const;
const rhythms = [['舒缓', 'slow ballad 70 BPM'], ['中速', 'mid-tempo 95 BPM'], ['欢快', 'upbeat 120 BPM'], ['动感', 'fast 140 BPM']] as const;
const instruments = [
  ['吉他', 'guitar'], ['钢琴', 'piano'], ['架子鼓', 'drums'], ['贝斯', 'bass'],
  ['小提琴', 'violin'], ['大提琴', 'cello'], ['长笛', 'flute'], ['萨克斯', 'saxophone'],
  ['古琴', 'guqin'], ['二胡', 'erhu'], ['笛子', 'chinese bamboo flute'], ['琵琶', 'pipa'],
  ['音乐盒', 'music box'], ['合成器', 'synthesizer'],
] as const;

type Option = readonly [string, string];
export function MusicChoicesPanel({ choices, onChange }: { choices: MusicChoices; onChange: (v: MusicChoices) => void }) {
  const single = (field: 'genre' | 'mood' | 'rhythm', options: readonly Option[]) => (
    <div className="flex flex-wrap gap-2">
      {options.map(([label, value]) => <button type="button" key={value} aria-pressed={choices[field] === value}
        onClick={() => onChange({ ...choices, [field]: choices[field] === value ? '' : value })}
        className={`rounded-lg border px-3 py-2 text-xs ${choices[field] === value ? 'border-emerald-400 bg-emerald-400/15 text-emerald-300' : 'border-[#384049] text-[#c7cdd3] hover:border-emerald-400'}`}>
        {label}
      </button>)}
    </div>
  );
  return <details className="rounded-xl bg-[#1A1D20] border border-[#2B3036] p-4 text-white">
    <summary className="cursor-pointer font-semibold text-sm">自选音乐风格 <span className="text-xs font-normal text-[#aab2ba]">（可不选，自动创作）</span></summary>
    <p className="text-xs text-[#aab2ba] mt-3">挑喜欢的感觉就好；没选的部分由 AI 自动安排。</p>
    <div className="space-y-4 mt-4">
      <section><h3 className="text-sm mb-2">曲风 <span className="text-xs text-[#aab2ba]">选一个</span></h3>{single('genre', genres)}</section>
      <section><h3 className="text-sm mb-2">情绪与氛围 <span className="text-xs text-[#aab2ba]">选一个</span></h3>{single('mood', moods)}</section>
      <section><h3 className="text-sm mb-2">节奏 <span className="text-xs text-[#aab2ba]">选一个</span></h3>{single('rhythm', rhythms)}</section>
      <section><h3 className="text-sm mb-2">想听到的乐器 <span className="text-xs text-[#aab2ba]">最多选两种</span></h3>
        <div className="flex flex-wrap gap-2">{instruments.map(([label, value]) => {
          const selected = choices.instruments.includes(value);
          return <button type="button" key={value} aria-pressed={selected} disabled={!selected && choices.instruments.length >= 2}
            onClick={() => onChange({ ...choices, instruments: selected ? choices.instruments.filter(v => v !== value) : [...choices.instruments, value] })}
            className={`rounded-lg border px-3 py-2 text-xs disabled:opacity-40 ${selected ? 'border-emerald-400 bg-emerald-400/15 text-emerald-300' : 'border-[#384049] text-[#c7cdd3] hover:border-emerald-400'}`}>{label}</button>;
        })}</div>
      </section>
      <button type="button" className="text-xs text-[#aab2ba] underline" onClick={() => onChange({ ...EMPTY_MUSIC_CHOICES, instruments: [] })}>清除选择</button>
      <p className="text-xs text-[#aab2ba]">这些是给 AI 的创作方向，实际演奏和风格会有所变化。</p>
    </div>
  </details>;
}
