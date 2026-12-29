/**
 * 网页端「高级创作选项」面板：曲风、节奏、乐器、嗓音、情绪结构、时长、排除元素、两个贴合度滑杆。
 * 打开后，网页上发起的生成都带这些参数；关闭即回到和手机端一样的随机模式。
 */
import React, { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import {
  proOptions, summarizePro, type Choice, type ProOptions,
  PRO_STYLES, PRO_RHYTHMS, PRO_INSTRUMENTS, PRO_VOICES, PRO_MOODS, PRO_EXCLUDES, PRO_DURATIONS, MAX_INSTRUMENTS,
} from '../services/proOptions';
import { track } from '../services/track';

const fmtDur = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export const ProOptionsPanel: React.FC = () => {
  const [p, setP] = useState<ProOptions>(proOptions.get());
  useEffect(() => proOptions.subscribe(() => setP(proOptions.get())), []);
  const set = (patch: Partial<ProOptions>, option: string, value: string | number | boolean) => {
    proOptions.set(patch);
    track('pro_option', { option, value: String(value) });
  };

  return (
    <section className="rounded-[20px] v3-slab p-5 v3-ink" aria-labelledby="pro-title">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h4 id="pro-title" className="text-[14px] font-semibold v3-ink">高级创作选项 <span className="ml-1 text-[11px] font-normal v3-ink3">网页专属</span></h4>
          <p className="text-[12px] v3-ink3 mt-1">{p.enabled ? `本次按你的选择生成：${summarizePro(p)}` : '关闭时 AI 听你录的声音来定风格'}</p>
        </div>
        <button
          role="switch"
          aria-checked={p.enabled}
          aria-label="使用高级创作选项"
          onClick={() => set({ enabled: !p.enabled }, 'enabled', !p.enabled)}
          className={`relative shrink-0 w-10 h-6 rounded-full transition-colors cursor-pointer ${p.enabled ? 'bg-[#FF6A2E]' : 'v3-well'}`}
        >
          <span className={`absolute top-0.5 w-5 h-5 rounded-full transition-all ${p.enabled ? 'left-[18px] bg-white shadow' : 'left-0.5 bg-[#F4F3F0] shadow'}`} />
        </button>
      </div>

      {p.enabled && (
        <div className="mt-4 space-y-4">
          <Group label="曲风">
            <Chips list={PRO_STYLES} value={p.style} onPick={(id) => set({ style: id === p.style ? '' : id }, 'style', id)} />
          </Group>
          <Group label="节奏">
            <Chips list={PRO_RHYTHMS} value={p.rhythm} onPick={(id) => set({ rhythm: id === p.rhythm ? '' : id }, 'rhythm', id)} />
          </Group>
          <Group label="乐器" note={`最多选 ${MAX_INSTRUMENTS} 个，不选由 AI 搭配`}>
            <Chips
              list={PRO_INSTRUMENTS}
              multi={p.instruments}
              onPick={(id) => {
                const has = p.instruments.includes(id);
                if (!has && p.instruments.length >= MAX_INSTRUMENTS) return;
                set({ instruments: has ? p.instruments.filter((x) => x !== id) : [...p.instruments, id] }, 'instrument', id);
              }}
            />
          </Group>
          <Group label="嗓音">
            <div className="flex flex-wrap gap-1.5 mb-2">
              {([['', '自动'], ['f', '女声'], ['m', '男声']] as const).map(([v, l]) => (
                <Chip key={l} on={!p.instrumental && p.vocalGender === v} disabled={p.instrumental} onClick={() => set({ vocalGender: v }, 'vocal_gender', v || 'auto')}>{l}</Chip>
              ))}
              <Chip on={p.instrumental} onClick={() => set({ instrumental: !p.instrumental }, 'instrumental', !p.instrumental)}>纯伴奏（无人声）</Chip>
            </div>
            {!p.instrumental && <Chips list={PRO_VOICES} value={p.voice} onPick={(id) => set({ voice: id === p.voice ? '' : id }, 'voice', id)} />}
          </Group>
          <Group label="情绪与结构">
            <Chips list={PRO_MOODS} value={p.mood} onPick={(id) => set({ mood: id === p.mood ? '' : id }, 'mood', id)} />
          </Group>
          <Group label="时长">
            <div className="flex flex-wrap gap-1.5">
              {PRO_DURATIONS.map((d) => <Chip key={d} on={p.durationSec === d} onClick={() => set({ durationSec: d }, 'duration', d)}>约 {fmtDur(d)}</Chip>)}
            </div>
          </Group>
          <Group label="不想要的元素">
            <Chips
              list={PRO_EXCLUDES}
              multi={p.excludes}
              onPick={(id) => set({ excludes: p.excludes.includes(id) ? p.excludes.filter((x) => x !== id) : [...p.excludes, id] }, 'exclude', id)}
            />
          </Group>
          <Slider label="风格贴合度" left="更自由" right="更贴曲风" value={p.styleWeight} onChange={(v) => proOptions.set({ styleWeight: v })} onCommit={(v) => track('pro_option', { option: 'style_weight', value: String(v) })} />
          <Slider label="贴合你的哼唱" left="更多改编" right="更像原调" value={p.audioWeight} onChange={(v) => proOptions.set({ audioWeight: v })} onCommit={(v) => track('pro_option', { option: 'audio_weight', value: String(v) })} />
          <div className="flex items-center justify-between pt-3 border-t border-black/10">
            <p className="text-[11px] v3-ink3">每次生成仍按 1 次额度计算；AI 会尽量按选择来，但不保证每项都完全体现。</p>
            <button onClick={() => { proOptions.reset(); track('pro_option', { option: 'reset', value: '1' }); }} className="shrink-0 ml-3 flex items-center gap-1 text-[12px] v3-ink2 hover:text-[#1B1B1B] cursor-pointer">
              <RotateCcw className="w-3.5 h-3.5" />恢复默认
            </button>
          </div>
        </div>
      )}
    </section>
  );
};

const Group: React.FC<{ label: string; note?: string; children: React.ReactNode }> = ({ label, note, children }) => (
  <div>
    <div className="flex items-baseline gap-2 mb-1.5">
      <span className="text-[12px] font-medium v3-ink">{label}</span>
      {note && <span className="text-[11px] v3-ink3">{note}</span>}
    </div>
    {children}
  </div>
);

const Chip: React.FC<{ on: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode; title?: string }> = ({ on, disabled, onClick, children, title }) => (
  <button
    type="button"
    disabled={disabled}
    title={title}
    aria-pressed={on}
    onClick={onClick}
    className={`h-7 px-2.5 rounded-md text-[12px] border transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
      on ? 'v3-key v3-key--down font-semibold border-transparent' : 'v3-key border-transparent text-[#3C3A37]'
    }`}
  >
    {children}
  </button>
);

const Chips: React.FC<{ list: Choice[]; value?: string; multi?: string[]; onPick: (id: string) => void }> = ({ list, value, multi, onPick }) => (
  <div className="flex flex-wrap gap-1.5">
    {list.map((c) => <Chip key={c.id} on={multi ? multi.includes(c.id) : value === c.id} title={c.hint} onClick={() => onPick(c.id)}>{c.label}</Chip>)}
  </div>
);

// 拖动时只改值，松手才记一次埋点，避免拖一下记十条
const Slider: React.FC<{ label: string; left: string; right: string; value: number; onChange: (v: number) => void; onCommit: (v: number) => void }> = ({ label, left, right, value, onChange, onCommit }) => (
  <label className="block">
    <span className="text-[12px] font-medium v3-ink">{label}</span>
    <input type="range" min={0} max={100} step={10} value={value} onChange={(e) => onChange(Number(e.target.value))} onPointerUp={(e) => onCommit(Number((e.target as HTMLInputElement).value))} onKeyUp={(e) => onCommit(Number((e.target as HTMLInputElement).value))} className="w-full mt-1.5 accent-[#3C3A37] cursor-pointer" />
    <span className="flex justify-between text-[11px] v3-ink3"><span>{left}</span><span>{right}</span></span>
  </label>
);
