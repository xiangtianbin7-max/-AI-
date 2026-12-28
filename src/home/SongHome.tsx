/**
 * 公开的「我的歌曲主页」：hum2.cn/u/<短码>。
 * 多数人是在微信聊天里点开的，所以按手机竖屏来排；电脑上居中显示。
 * 每首歌旁标「AI 生成」（合规要求），每首都能举报；页底是小程序码，朋友长按就能自己做一首。
 */
import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, Flag, Disc3 } from 'lucide-react';
import {
  fetchPublicHomepage,
  notePlay,
  songAudioSrc,
  reportSong,
  REPORT_REASONS,
  type PublicHomepage,
  type PublicHomepageSong,
} from '../services/homepage';
import { track } from '../services/track';
import { IcpFooter } from '../components/IcpFooter';

function fmtDur(sec: number): string {
  if (!sec) return '';
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

const GRADS = [
  'linear-gradient(135deg,#2B3A55,#0F1720)',
  'linear-gradient(135deg,#3B2F2A,#121010)',
  'linear-gradient(135deg,#23403A,#0E1513)',
  'linear-gradient(135deg,#3A2E45,#120F16)',
];

export const SongHome: React.FC<{ code: string }> = ({ code }) => {
  const [page, setPage] = useState<PublicHomepage | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState('');
  const [progress, setProgress] = useState(0);
  const [reportFor, setReportFor] = useState<PublicHomepageSong | null>(null);
  const [reported, setReported] = useState<Record<string, boolean>>({});
  const [codeOk, setCodeOk] = useState(true);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const isWeChat = typeof navigator !== 'undefined' && /MicroMessenger/i.test(navigator.userAgent);

  useEffect(() => {
    // 个人主页不让搜索引擎收录
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    fetchPublicHomepage(code)
      .then((p) => {
        setPage(p);
        if (p) {
          document.title = `${p.title || (p.nickname ? `${p.nickname}的歌` : '我的歌')} · 哼两句成歌`;
          track('homepage', { action: 'view', src: isWeChat ? 'wechat' : 'browser' });
        }
      })
      .catch((e) => setError(e instanceof Error ? e.message : '主页暂时打不开'));
    return () => { meta.remove(); audioRef.current?.pause(); };
  }, [code, isWeChat]);

  const keyOf = (s: PublicHomepageSong) => s.workId;

  const toggle = (song: PublicHomepageSong) => {
    const key = keyOf(song);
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
    a.src = songAudioSrc(song);
    setProgress(0);
    void a.play().then(() => {
      setPlaying(key);
      notePlay(code, song.workId);
      track('homepage', { action: 'play', src: isWeChat ? 'wechat' : 'browser' });
    }).catch(() => setPlaying(''));
  };

  const sendReport = async (reason: string) => {
    if (!reportFor) return;
    const ok = await reportSong(code, reportFor.workId, reason);
    if (ok) {
      setReported((r) => ({ ...r, [keyOf(reportFor)]: true }));
      track('homepage', { action: 'report' });
    }
    setReportFor(null);
  };

  if (page === undefined && !error) {
    return <div className="min-h-screen bg-[#111315] flex items-center justify-center text-[#8C939E] text-sm">正在打开…</div>;
  }

  if (!page) {
    return (
      <div className="min-h-screen bg-[#111315] text-[#ECEFF1] flex flex-col items-center justify-center px-8 text-center">
        <p className="text-base font-semibold">{error || '这个主页没有公开，或已经关闭'}</p>
        <p className="mt-2 text-xs text-[#8C939E]">可以在微信里搜索「哼两句成歌」，哼 10 秒做一首自己的歌</p>
        <img src="/api/v1/miniprogram/code" alt="哼两句成歌小程序码" className="mt-6 w-40 h-40 rounded-2xl bg-white p-2" />
      </div>
    );
  }

  const heading = page.title || (page.nickname ? `${page.nickname}的歌` : '我的歌');

  return (
    <div className="min-h-screen bg-[#111315] text-[#ECEFF1] antialiased">
      <main className="mx-auto max-w-md px-4 pt-8 pb-10">
        <header className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#1E2226] border border-[#2C3238] flex items-center justify-center">
            <Disc3 className="w-6 h-6 text-[#00E57A]" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-bold truncate">{heading}</h1>
            <p className="text-xs text-[#8C939E]">{page.songs.length} 首 · 哼两句，AI 做成的歌</p>
          </div>
        </header>

        {page.songs.length === 0 && (
          <p className="mt-10 text-center text-sm text-[#8C939E]">这里暂时还没有歌</p>
        )}

        <ul className="mt-6 space-y-3">
          {page.songs.map((song, i) => {
            const key = keyOf(song);
            const on = playing === key;
            return (
              <li key={key} className="rounded-2xl bg-[#181B1E] border border-[#262A2E] overflow-hidden">
                <div className="flex gap-3 p-3">
                  <button
                    onClick={() => toggle(song)}
                    className="relative shrink-0 w-20 h-20 rounded-xl overflow-hidden cursor-pointer"
                    style={{ background: GRADS[i % GRADS.length] }}
                    aria-label={on ? `暂停 ${song.title}` : `播放 ${song.title}`}
                  >
                    {song.coverUrl && <img src={song.coverUrl} alt="" className="absolute inset-0 w-full h-full object-cover" />}
                    <span className="absolute inset-0 m-auto w-10 h-10 rounded-full bg-black/45 flex items-center justify-center">
                      {on ? <Pause className="w-5 h-5 text-white" /> : <Play className="w-5 h-5 text-white ml-0.5" />}
                    </span>
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="font-semibold text-[15px] truncate">{song.title}</p>
                      <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] text-[#C9D1D9] border border-[#3A4148]">AI 生成</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#8C939E]">
                      {[song.styleName, fmtDur(song.durationSec)].filter(Boolean).join(' · ')}
                    </p>
                    {song.lyricsPreview.length > 0 && (
                      <p className="mt-1.5 text-[12px] leading-5 text-[#A4ACB8] line-clamp-2">{song.lyricsPreview.join(' / ')}</p>
                    )}
                  </div>
                </div>
                <div className="h-0.5 bg-[#22272B]">
                  <div className="h-full bg-[#00E57A] transition-[width]" style={{ width: on ? `${progress}%` : '0%' }} />
                </div>
                <div className="flex justify-end px-3 py-1.5">
                  {reported[key] ? (
                    <span className="text-[11px] text-[#6C7582]">已收到举报，我们会尽快处理</span>
                  ) : (
                    <button onClick={() => setReportFor(song)} className="flex items-center gap-1 text-[11px] text-[#6C7582] hover:text-[#A4ACB8] cursor-pointer">
                      <Flag className="w-3 h-3" />举报
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        <section className="mt-8 rounded-2xl bg-[#ECEFF1] text-[#16181B] p-5 flex items-center gap-4">
          {codeOk ? (
            <img src="/api/v1/miniprogram/code" alt="哼两句成歌小程序码" className="w-24 h-24 shrink-0 rounded-xl bg-white" onError={() => setCodeOk(false)} onClick={() => track('homepage', { action: 'cta' })} />
          ) : (
            <div className="w-24 h-24 shrink-0 rounded-xl bg-white flex items-center justify-center text-center text-[11px] leading-4 text-[#4F4D49] px-2">微信搜索<br />哼两句成歌</div>
          )}
          <div>
            <p className="font-bold text-[15px]">我也哼两句</p>
            <p className="mt-1 text-xs leading-5 text-[#4F4D49]">
              {isWeChat ? '长按识别小程序码' : '用手机微信扫码'}，哼 10 秒，AI 把它变成一首完整的歌
            </p>
          </div>
        </section>

        <p className="mt-6 text-center text-[11px] leading-5 text-[#6C7582]">
          本页歌曲由 AI 根据作者的哼唱和文字生成 · 哼两句成歌 hum2.cn
        </p>
        <IcpFooter />
      </main>

      {reportFor && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center" onClick={() => setReportFor(null)}>
          <div className="w-full max-w-md bg-[#1B1E21] rounded-t-2xl sm:rounded-2xl p-4" onClick={(e) => e.stopPropagation()}>
            <p className="text-sm font-semibold">举报「{reportFor.title}」</p>
            <p className="mt-1 text-xs text-[#8C939E]">选一个原因，我们会尽快核实处理</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {REPORT_REASONS.map((r) => (
                <button key={r} onClick={() => void sendReport(r)} className="py-2.5 rounded-xl bg-[#262A2E] text-[13px] text-[#D2D8E0] hover:bg-[#2E343A] cursor-pointer">{r}</button>
              ))}
            </div>
            <button onClick={() => setReportFor(null)} className="mt-3 w-full py-2.5 text-[13px] text-[#8C939E] cursor-pointer">取消</button>
          </div>
        </div>
      )}
    </div>
  );
};

export default SongHome;
