/**
 * 「先听再说」：没登录的访客在工作台上方先听几首哼出来的歌，知道这是什么再决定要不要试。
 * 内容由服务器 /api/v1/showcase 提供（作者本人同意公开的歌）；有原声的，先听原声再听成歌。
 * 每首标「AI 生成」（合规要求）。
 */
import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, Mic, ArrowDown } from 'lucide-react';
import { track } from '../services/track';

interface ShowcaseItem {
  id: string;
  title: string;
  kind: 'full' | 'clip';
  songUrl: string;
  songSec: number;
  humUrl?: string;
  humSec?: number;
  lyricsPreview: string[];
}

const fmt = (sec: number) => {
  if (!sec) return '';
  if (sec < 60) return `${Math.round(sec)} 秒`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
};

/** layout=grid：网页工作台上方横排；layout=side：手机视图左侧竖排（宽屏才显示） */
export const ShowcaseSection: React.FC<{ onTry?: () => void; layout?: 'grid' | 'side' }> = ({ onTry, layout = 'grid' }) => {
  const side = layout === 'side';
  const [items, setItems] = useState<ShowcaseItem[]>([]);
  const [playing, setPlaying] = useState('');
  const [progress, setProgress] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    fetch('/api/v1/showcase')
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((d) => setItems(Array.isArray(d.items) ? d.items : []))
      .catch(() => setItems([]));
    return () => audioRef.current?.pause();
  }, []);

  if (!items.length) return null;

  const play = (it: ShowcaseItem, part: 'hum' | 'song') => {
    const key = `${it.id}:${part}`;
    if (!audioRef.current) {
      const a = new Audio();
      a.preload = 'none';
      a.addEventListener('timeupdate', () => setProgress(a.duration ? (a.currentTime / a.duration) * 100 : 0));
      a.addEventListener('ended', () => { setPlaying(''); setProgress(0); });
      audioRef.current = a;
    }
    const a = audioRef.current;
    if (playing === key) {
      a.pause();
      setPlaying('');
      return;
    }
    a.src = part === 'hum' ? String(it.humUrl) : it.songUrl;
    setProgress(0);
    void a.play().then(() => {
      setPlaying(key);
      track('showcase', { action: 'play', id: it.id, part });
    }).catch(() => setPlaying(''));
  };

  return (
    <section className={side ? 'p-4 rounded-2xl bg-[#181B1E] border border-[#2E3339]' : 'mb-6 p-5 rounded-2xl bg-[#181B1E] border border-[#2E3339]'}>
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-base font-bold text-white">先听听：哼两句，AI 做成的歌</h2>
          <p className="mt-1 text-xs text-[#8C939E]">{side ? '下面是我们自己哼的几段做出来的歌。右边就能试：按住录音哼 10 秒。' : '下面是我们自己哼的几段做出来的歌。你也可以对着麦克风哼 10 秒，做一首自己的。'}</p>
        </div>
        {onTry && <button
          onClick={() => { track('showcase', { action: 'try' }); onTry(); }}
          className="shrink-0 flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white text-[#16181B] text-xs font-semibold cursor-pointer"
        >
          自己哼一段试试<ArrowDown className="w-3.5 h-3.5" />
        </button>}
      </div>

      <div className={side ? 'mt-3 grid grid-cols-1 gap-2.5' : 'mt-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3'}>
        {items.map((it) => {
          const songOn = playing === `${it.id}:song`;
          const humOn = playing === `${it.id}:hum`;
          return (
            <div key={it.id} className="rounded-xl bg-[#111315] border border-[#262A2E] p-3.5 flex flex-col">
              <div className="flex items-center gap-2">
                <p className="font-semibold text-sm text-white truncate">{it.title}</p>
                <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] text-[#C9D1D9] border border-[#3A4148]">AI 生成</span>
              </div>
              {it.lyricsPreview.length > 0 && (
                <p className="mt-1.5 text-[12px] leading-5 text-[#A4ACB8] line-clamp-2">{it.lyricsPreview.join(' / ')}</p>
              )}
              <div className="mt-auto pt-3 flex flex-col gap-2">
                {it.humUrl && (
                  <button onClick={() => play(it, 'hum')} className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-[#2E3339] text-left text-[12px] text-[#C3C9D1] hover:bg-[#1E2226] cursor-pointer">
                    {humOn ? <Pause className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                    <span>先听原声哼唱{it.humSec ? ` · ${fmt(it.humSec)}` : ''}</span>
                  </button>
                )}
                <button onClick={() => play(it, 'song')} className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#22272C] text-left text-[12px] text-white hover:bg-[#2A3036] cursor-pointer">
                  {songOn ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{it.humUrl ? '再听做成的歌' : '听这首歌'} · {it.kind === 'clip' ? `高光片段 ${fmt(it.songSec)}` : `完整版 ${fmt(it.songSec)}`}</span>
                </button>
                <div className="h-0.5 rounded bg-[#22272B] overflow-hidden">
                  <div className="h-full bg-[#00E57A]" style={{ width: songOn || humOn ? `${progress}%` : '0%' }} />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
