/**
 * hum2.cn 网页版（2026-12-29 第三版，与小程序 2.0.3 同一套浅色铝机身材质）。
 * 和手机的区别：宽屏左右两栏一次看全；高级创作选项；作品库可搜索 / 筛选 / 看全歌词 /
 * 单首下载完整版、高光、歌词，或一键打包下载全部（ZIP）。
 * 左上角是小程序同款猫咪图标，像唱片一样缓缓旋转，让人记住「网站 = 小程序」。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play, Pause, Download, Check, QrCode, Search, ChevronDown, FileText, Scissors, Package, X, LogOut, Smartphone,
} from 'lucide-react';
import { appStore } from '../services/store';
import { SongWork } from '../types';
import { WorkstationHardware } from './WorkstationHardware';
import { ProOptionsPanel } from './ProOptionsPanel';
import { WebLoginModal } from './WebLoginModal';
import { isLinkedToPhone, logoutWeb, NEED_LOGIN_EVENT } from '../services/webLogin';
import { HomepagePanel } from './HomepagePanel';
import { ShowcaseSection } from './ShowcaseSection';
import { pageEnter, pageLeave, webVisit, track } from '../services/track';
import { apiBase, API_VERSION_PREFIX, authHeaders, buildDownloadUrl, downloadFile } from '../services/api';

interface WebFrontendStudioProps {
  onSwitchToWeChat: () => void;
  onOpenPayModal?: (sku?: string) => void;
}

type Nav = 'studio' | 'gallery' | 'pricing' | 'about';
const NAV: [Nav, string][] = [['studio', '工作台'], ['gallery', '我的作品'], ['pricing', '价格'], ['about', '说明']];

const fmt = (sec: number) => {
  const s = Math.max(0, Math.round(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const safeName = (s: string) => (s || '未命名').replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 40);
const sideOf = (w: SongWork) => (Number(w.songIndex) === 1 ? 'B' : 'A');
const dayOf = (w: SongWork) => {
  const d = new Date(w.createdAt);
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`;
};
const playable = (w: SongWork) => Boolean(w.audioUrl) && !w.archived && !w.isSimulated;

/** 下载：有任务号走服务端（带登录令牌，令牌不进 URL）；否则直接取音频地址 */
async function downloadWork(w: SongWork, what: 'full' | 'short' | 'lyrics'): Promise<boolean> {
  const base = `${safeName(w.title)}-${sideOf(w)}面`;
  if (what === 'lyrics') {
    if (w.jobId) {
      const r = await downloadFile(buildDownloadUrl({ jobId: w.jobId, index: Number(w.songIndex) || 0, kind: 'lyrics' }), `${base}-歌词.txt`);
      if (r.ok) return true;
    }
    const text = (w.lyrics || []).join('\n').trim();
    if (!text) return false;
    const url = URL.createObjectURL(new Blob([`${w.title}\n\n${text}\n`], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `${base}-歌词.txt`; a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  }
  const variant = what === 'short' ? 'short' : 'full';
  const label = what === 'short' ? '高光' : '完整版';
  if (w.jobId) {
    const r = await downloadFile(buildDownloadUrl({ jobId: w.jobId, index: Number(w.songIndex) || 0, variant, format: 'mp3' }), `${base}-${label}.mp3`);
    if (r.ok) return true;
  }
  const direct = what === 'short' ? (w.shortMp3Url || w.shortAudioUrl) : (w.mp3Url || w.audioUrl);
  if (!direct) return false;
  return (await downloadFile(direct, `${base}-${label}.mp3`)).ok;
}

export const WebFrontendStudio: React.FC<WebFrontendStudioProps> = ({ onSwitchToWeChat, onOpenPayModal }) => {
  const [nav, setNav] = useState<Nav>('studio');
  const [works, setWorks] = useState<SongWork[]>(() => appStore.getWorks());
  const [currentId, setCurrentId] = useState<string>(() => (appStore.getCurrentPlayingWork() || appStore.getWorks()[0])?.id || '');
  const [linked, setLinked] = useState(() => isLinkedToPhone());
  const [showLogin, setShowLogin] = useState(false);
  const [loginReason, setLoginReason] = useState('');
  const [showQr, setShowQr] = useState(false);
  const [codeFailed, setCodeFailed] = useState(false);
  const [toast, setToast] = useState('');

  // 网页版共用一个播放器：工作台右侧和作品库都用它
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingId, setPlayingId] = useState('');
  const [pos, setPos] = useState(0);
  const [dur, setDur] = useState(0);

  useEffect(() => { webVisit(); }, []);
  useEffect(() => {
    const prev = document.body.style.background;
    document.body.style.background = '#C7C5C0';
    return () => { document.body.style.background = prev; audioRef.current?.pause(); };
  }, []);
  useEffect(() => {
    const onNeed = (e: Event) => {
      const reason = String((e as CustomEvent).detail?.reason || '');
      setLoginReason(reason);
      setShowLogin(true);
      track('web_login', { step: `need_${reason || 'other'}` });
    };
    window.addEventListener(NEED_LOGIN_EVENT, onNeed);
    return () => window.removeEventListener(NEED_LOGIN_EVENT, onNeed);
  }, []);
  useEffect(() => {
    const page = `web_${nav}`;
    pageEnter(page);
    return () => pageLeave(page);
  }, [nav]);
  useEffect(() => appStore.subscribe(() => {
    setWorks(appStore.getWorks());
    const active = appStore.getCurrentPlayingWork();
    if (active) setCurrentId(active.id);
  }), []);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(''), 2600);
    return () => window.clearTimeout(t);
  }, [toast]);

  // 演示数据（小程序首次打开时的示例歌）不进网页版的播放器和作品库
  const realWorks = works.filter((w) => !w.isSimulated && !String(w.id).startsWith('work-demo-'));
  const current = realWorks.find((w) => w.id === currentId) || realWorks.find(playable) || null;

  const play = (w: SongWork) => {
    if (!playable(w)) return;
    if (!audioRef.current) {
      const a = new Audio();
      a.preload = 'none';
      a.addEventListener('timeupdate', () => setPos(a.currentTime));
      a.addEventListener('loadedmetadata', () => setDur(a.duration || 0));
      a.addEventListener('ended', () => { setPlayingId(''); setPos(0); });
      audioRef.current = a;
    }
    const a = audioRef.current;
    if (playingId === w.id) { a.pause(); setPlayingId(''); return; }
    if (a.dataset.id !== w.id) {
      a.src = w.audioUrl;
      a.dataset.id = w.id;
      setPos(0);
      setDur((w.durationMs || 0) / 1000);
    }
    setCurrentId(w.id);
    void a.play().then(() => { setPlayingId(w.id); track('web_library', { action: 'play' }); }).catch(() => setPlayingId(''));
  };
  const seek = (ratio: number) => {
    const a = audioRef.current;
    if (a && a.dataset.id === current?.id && dur) a.currentTime = Math.max(0, Math.min(dur, ratio * dur));
  };
  const download = async (w: SongWork, what: 'full' | 'short' | 'lyrics') => {
    if (!linked && w.jobId) { setLoginReason(''); setShowLogin(true); return; }
    track('web_library', { action: `download_${what}` });
    const ok = await downloadWork(w, what);
    if (!ok) setToast(what === 'lyrics' ? '这首歌还没有歌词' : '下载失败：音频可能已过保存期');
  };

  const handleLinked = async () => {
    setLinked(true);
    await appStore.syncWorksFromServer().catch(() => undefined);
    await appStore.refreshCredits().catch(() => null);
    if (!loginReason) setNav('gallery');
  };

  const { count: remainingCount } = appStore.getRemainingGenerations();

  return (
    <div className="v3-page min-h-screen flex flex-col font-sans antialiased">
      {/* ── 顶栏 ── */}
      <header className="sticky top-0 z-40 px-4 lg:px-8 pt-3">
        <div className="max-w-[1240px] mx-auto v3-slab rounded-[18px] h-16 px-3 sm:px-4 flex items-center gap-4">
          <button onClick={() => setNav('studio')} className="flex items-center gap-3 cursor-pointer select-none" aria-label="哼两句成歌 首页">
            <span className="relative w-11 h-11 rounded-full v3-well p-[3px] shrink-0">
              <img src="/brand/logo-160.png" alt="" width={38} height={38} className="v3-logo w-full h-full rounded-full object-cover" />
            </span>
            <span className="text-left leading-tight">
              <span className="block text-[17px] font-bold tracking-wide v3-ink">哼两句成歌</span>
              <span className="block text-[11px] font-mono v3-ink3">hum2.cn</span>
            </span>
          </button>

          <nav className="hidden md:flex items-center gap-1 ml-4 p-1 rounded-xl v3-well" aria-label="主导航">
            {NAV.map(([id, label]) => (
              <button
                key={id}
                onClick={() => setNav(id)}
                aria-current={nav === id ? 'page' : undefined}
                className={`h-8 px-4 rounded-lg text-[13px] cursor-pointer transition-colors ${nav === id ? 'v3-key font-semibold' : 'text-[#4F4D49] hover:text-[#1B1B1B]'}`}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            {linked && (
              <button onClick={() => setNav('pricing')} className="hidden sm:flex items-center gap-2 h-9 px-3 rounded-lg v3-mini text-[12px] cursor-pointer" title="剩余创作次数">
                <span className="v3-lws">剩余</span>
                <span className="v3-lw font-mono">{remainingCount} 次</span>
              </button>
            )}
            <button onClick={() => { setCodeFailed(false); setShowQr(true); }} className="h-9 px-3 rounded-lg v3-key text-[13px] flex items-center gap-1.5">
              <QrCode className="w-4 h-4 text-[#4F4D49]" /><span className="hidden sm:inline">小程序</span>
            </button>
            {linked ? (
              <button
                onClick={() => { logoutWeb(); setLinked(false); track('web_login', { step: 'logout' }); window.location.reload(); }}
                className="h-9 px-3 rounded-lg v3-key text-[13px] flex items-center gap-1.5"
                title="退出网页登录"
              >
                <LogOut className="w-4 h-4 text-[#4F4D49]" /><span className="hidden lg:inline">退出</span>
              </button>
            ) : (
              <button onClick={() => { setLoginReason(''); setShowLogin(true); track('web_login', { step: 'open' }); }} className="h-9 px-3.5 rounded-lg v3-key text-[13px] font-semibold flex items-center gap-1.5">
                <Smartphone className="w-4 h-4 text-[#4F4D49]" />扫码登录
              </button>
            )}
          </div>
        </div>
        {/* 窄屏导航 */}
        <nav className="md:hidden max-w-[1240px] mx-auto mt-2 p-1 rounded-xl v3-well flex" aria-label="主导航">
          {NAV.map(([id, label]) => (
            <button key={id} onClick={() => setNav(id)} className={`flex-1 h-8 rounded-lg text-[13px] cursor-pointer ${nav === id ? 'v3-key font-semibold' : 'text-[#4F4D49]'}`}>{label}</button>
          ))}
        </nav>
      </header>

      <main className="flex-1 w-full max-w-[1240px] mx-auto px-4 lg:px-8 py-6 flex flex-col gap-6">
        {/* ── 工作台 ── */}
        {nav === 'studio' && (
          <>
            {!linked && <ShowcaseSection onTry={() => document.getElementById('hum2-console')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />}
            <div id="hum2-console" className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start scroll-mt-24">
              <div className="lg:col-span-7">
                <WorkstationHardware onNavigate={() => {}} onOpenShareModal={(w) => setCurrentId(w.id)} onOpenPayModal={onOpenPayModal} />
              </div>
              <div className="lg:col-span-5 flex flex-col gap-5 lg:sticky lg:top-24">
                <NowPlaying
                  work={current}
                  playing={Boolean(current && playingId === current.id)}
                  pos={current && audioRef.current?.dataset.id === current.id ? pos : 0}
                  dur={current && audioRef.current?.dataset.id === current.id && dur ? dur : (current?.durationMs || 0) / 1000}
                  onPlay={() => current && play(current)}
                  onSeek={seek}
                  onDownload={(what) => current && void download(current, what)}
                  onLibrary={() => setNav('gallery')}
                  count={realWorks.filter(playable).length}
                />
                <ProOptionsPanel />
              </div>
            </div>
          </>
        )}

        {/* ── 我的作品 ── */}
        {nav === 'gallery' && (
          <Library
            works={works}
            linked={linked}
            playingId={playingId}
            onPlay={play}
            onDownload={download}
            onLogin={() => { setLoginReason(''); setShowLogin(true); track('web_login', { step: 'open_from_works' }); }}
            onToast={setToast}
          />
        )}

        {/* ── 价格 ── */}
        {nav === 'pricing' && (
          <div className="w-full max-w-3xl mx-auto flex flex-col gap-5 py-2">
            <div>
              <h2 className="text-xl font-bold v3-ink">创作次数</h2>
              <p className="mt-1 text-[13px] v3-ink3">每次生成 A、B 两首不同的歌。次数记在微信账号上，网页和小程序通用。第一次免费体验请在小程序里。</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <PriceCard name="7 次" price="12.9" per="约 ¥0.92 / 首" items={['可生成 7 次，共 14 首', '完整版与高光 MP3 下载', '网页和小程序通用']} onBuy={() => onOpenPayModal?.('credits_7_tier1')} />
              <PriceCard name="31 次" price="39.9" per="约 ¥0.64 / 首" items={['可生成 31 次，共 62 首', '完整版与高光 MP3 下载', '网页可一键打包下载全部']} primary onBuy={() => onOpenPayModal?.('credits_31_tier2')} />
            </div>
          </div>
        )}

        {/* ── 说明 ── */}
        {nav === 'about' && (
          <div className="w-full max-w-3xl mx-auto v3-slab p-6 sm:p-8 flex flex-col gap-5">
            <h2 className="text-xl font-bold v3-ink">哼 10 秒，得一首歌</h2>
            <Step n="1" title="按住录音">哼一段旋律、念一句诗、录一段海浪或孩子的笑声都可以，10 秒左右就够。</Step>
            <Step n="2" title="AI 听声音定风格">吼出来的会更像摇滚，朗诵会更像慢歌，海浪会更像交响。每次给你 A、B 两首不同的版本。</Step>
            <Step n="3" title="下载、分享">网页上可以看全歌词，下载完整版、高光片段，或把全部作品打包成一个文件。</Step>
            <div className="v3-groove" />
            <p className="text-[13px] leading-6 v3-ink2">用微信扫右上角「扫码登录」，网页和小程序就是同一个账号：作品和次数通用，手机上做的歌在这里也能下载。网页还有「高级创作选项」，可以自己指定曲风、节奏、乐器、嗓音、时长。</p>
            <button onClick={onSwitchToWeChat} className="self-start text-[13px] v3-ink3 underline underline-offset-4 hover:text-[#1B1B1B] cursor-pointer">切换到手机版界面</button>
          </div>
        )}
      </main>

      {/* 小程序码 */}
      {showQr && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4" role="dialog" aria-modal="true" onClick={() => setShowQr(false)}>
          <div className="w-full max-w-xs v3-slab p-6 flex flex-col items-center gap-4 text-center" onClick={(e) => e.stopPropagation()}>
            <img src="/brand/logo-160.png" alt="" className="w-12 h-12 rounded-full" />
            <div>
              <h3 className="text-[15px] font-bold v3-ink">微信扫码打开小程序</h3>
              <p className="mt-1 text-[12px] v3-ink3">和这个网站是同一个图标</p>
            </div>
            <div className="w-48 min-h-48 rounded-xl bg-white p-3 flex items-center justify-center v3-well">
              {codeFailed
                ? <p className="text-xs v3-ink2">小程序码暂不可用，请在微信里搜索「哼两句成歌」</p>
                : <img src="/api/v1/miniprogram/code" alt="哼两句成歌小程序码" className="w-full" onError={() => setCodeFailed(true)} />}
            </div>
            <button onClick={() => setShowQr(false)} className="w-full h-10 rounded-xl v3-key text-[13px]">关闭</button>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-[90] px-4 py-2.5 rounded-xl v3-mini text-[13px]" role="status">
          <span className="v3-lw">{toast}</span>
        </div>
      )}
      <WebLoginModal open={showLogin} reason={loginReason} onClose={() => setShowLogin(false)} onLinked={handleLinked} />
    </div>
  );
};

/* ───────────── 工作台右侧：正在播放 ───────────── */
const NowPlaying: React.FC<{
  work: SongWork | null; playing: boolean; pos: number; dur: number; count: number;
  onPlay: () => void; onSeek: (r: number) => void; onDownload: (what: 'full' | 'short' | 'lyrics') => void; onLibrary: () => void;
}> = ({ work, playing, pos, dur, count, onPlay, onSeek, onDownload, onLibrary }) => {
  const [showLyrics, setShowLyrics] = useState(false);
  const ok = Boolean(work && playable(work));
  return (
    <section className="v3-slab p-2" aria-label="正在播放">
      <div className="v3-well rounded-[14px] p-[3px]">
        <div className="v3-lcd rounded-[11px] p-4 min-h-[148px] flex flex-col">
          <div className="v3-lcd-dots" />
          <div className="relative flex items-center justify-between text-[10px] font-mono v3-lws border-b v3-lcd-line pb-1.5">
            <span>{playing ? '▶ PLAYING' : 'MONITOR'}</span>
            <span>{work ? `${sideOf(work)} SIDE` : ''}</span>
          </div>
          {work ? (
            <div className="relative mt-3 flex-1 flex flex-col">
              <p className="text-[17px] font-semibold v3-lw truncate">{work.title || '未命名的歌'}</p>
              <p className="mt-0.5 text-[12px] v3-lws truncate">{[work.styleName, dayOf(work)].filter(Boolean).join(' · ')}</p>
              <div className="mt-auto pt-4">
                <div
                  className="h-1.5 rounded-full bg-white/10 overflow-hidden cursor-pointer"
                  onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onSeek((e.clientX - r.left) / r.width); }}
                  role="slider" aria-label="播放进度" aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(pos)}
                >
                  <div className="h-full bg-[#62FFA6]" style={{ width: dur ? `${Math.min(100, (pos / dur) * 100)}%` : '0%' }} />
                </div>
                <div className="mt-1.5 flex justify-between text-[11px] font-mono">
                  <span className="v3-lg">{fmt(pos)}</span>
                  <span className="v3-lwd">{fmt(dur)}</span>
                </div>
              </div>
            </div>
          ) : (
            <p className="relative m-auto text-[13px] v3-lws text-center">左边按住录音，哼 10 秒<br />做好的歌会在这里播放</p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-4 gap-2 px-1 pt-2.5 pb-1">
        <KeyBtn disabled={!ok} onClick={onPlay} label={playing ? '暂停' : '播放'}>
          {playing ? <Pause className="w-4 h-4 fill-[#3C3A37] text-[#3C3A37]" /> : <Play className="w-4 h-4 fill-[#3C3A37] text-[#3C3A37] ml-0.5" />}
        </KeyBtn>
        <KeyBtn disabled={!ok} onClick={() => onDownload('full')} label="完整版"><Download className="w-4 h-4 text-[#3C3A37]" /></KeyBtn>
        <KeyBtn disabled={!ok || !(work?.shortAudioUrl || work?.jobId)} onClick={() => onDownload('short')} label="高光"><Scissors className="w-4 h-4 text-[#3C3A37]" /></KeyBtn>
        <KeyBtn disabled={!work?.lyrics?.length} onClick={() => setShowLyrics((v) => !v)} label="歌词" on={showLyrics}><FileText className="w-4 h-4 text-[#3C3A37]" /></KeyBtn>
      </div>
      {showLyrics && work && (
        <div className="mx-1 mt-2 mb-1 p-4 rounded-xl v3-well max-h-72 overflow-y-auto">
          <Lyrics lines={work.lyrics} />
          <button onClick={() => onDownload('lyrics')} className="mt-3 text-[12px] v3-ink2 underline underline-offset-4 cursor-pointer">下载歌词 .txt</button>
        </div>
      )}
      {count > 0 && (
        <button onClick={onLibrary} className="w-full mt-1 py-2 text-[12px] v3-ink3 hover:text-[#1B1B1B] cursor-pointer">全部作品 {count} 首 →</button>
      )}
    </section>
  );
};

const KeyBtn: React.FC<{ label: string; disabled?: boolean; on?: boolean; onClick: () => void; children: React.ReactNode }> = ({ label, disabled, on, onClick, children }) => (
  <button disabled={disabled} onClick={onClick} className="flex flex-col items-center gap-1.5 py-1 group disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed">
    <span className={`w-11 h-11 rounded-xl v3-key flex items-center justify-center ${on ? 'v3-key--down' : ''}`}>{children}</span>
    <span className="text-[12px] v3-ink2">{label}</span>
  </button>
);

const SECTIONS: Record<string, string> = { verse: '主歌', chorus: '副歌', 'pre-chorus': '导歌', prechorus: '导歌', bridge: '桥段', intro: '前奏', outro: '尾声', hook: '副歌' };
const sectionName = (t: string) => {
  const k = t.replace(/[[\]]/g, '').trim();
  return SECTIONS[k.toLowerCase().replace(/\s*\d+$/, '')] || k;
};

const Lyrics: React.FC<{ lines: string[] }> = ({ lines }) => (
  <div className="text-[13px] leading-7 text-[#3C3A37] whitespace-pre-wrap">
    {lines.map((l, i) => {
      const t = String(l || '').trim();
      if (/^\[.*\]$/.test(t)) return <p key={i} className="mt-2 first:mt-0 text-[11px] v3-ink3">{sectionName(t)}</p>;
      return <p key={i}>{t || ' '}</p>;
    })}
  </div>
);

/* ───────────── 作品库 ───────────── */
type Sort = 'new' | 'old' | 'long';
const Library: React.FC<{
  works: SongWork[]; linked: boolean; playingId: string;
  onPlay: (w: SongWork) => void; onDownload: (w: SongWork, what: 'full' | 'short' | 'lyrics') => Promise<void>;
  onLogin: () => void; onToast: (s: string) => void;
}> = ({ works, linked, playingId, onPlay, onDownload, onLogin, onToast }) => {
  const [q, setQ] = useState('');
  const [style, setStyle] = useState('');
  const [side, setSide] = useState<'' | 'A' | 'B'>('');
  const [sort, setSort] = useState<Sort>('new');
  const [open, setOpen] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [zipping, setZipping] = useState(false);

  const real = useMemo(() => works.filter((w) => !w.isSimulated && !String(w.id).startsWith('work-demo-')), [works]);
  const styles = useMemo(() => {
    const m = new Map<string, number>();
    real.forEach((w) => w.styleName && m.set(w.styleName, (m.get(w.styleName) || 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([s]) => s);
  }, [real]);
  const list = useMemo(() => {
    const kw = q.trim().toLowerCase();
    const r = real.filter((w) =>
      (!style || w.styleName === style) &&
      (!side || sideOf(w) === side) &&
      (!kw || `${w.title} ${w.styleName} ${(w.lyrics || []).join(' ')}`.toLowerCase().includes(kw)));
    const t = (w: SongWork) => new Date(w.createdAt).getTime() || 0;
    r.sort((a, b) => (sort === 'long' ? (b.durationMs || 0) - (a.durationMs || 0) : sort === 'old' ? t(a) - t(b) : t(b) - t(a)));
    return r;
  }, [real, q, style, side, sort]);

  const downloadable = real.filter((w) => playable(w) && w.jobId);
  const pickedList = downloadable.filter((w) => picked.has(w.id));
  const zipCount = pickedList.length || downloadable.length;

  const zip = async () => {
    if (!linked) { onLogin(); return; }
    if (!zipCount || zipping) return;
    setZipping(true);
    track('web_library', { action: 'zip', value: String(zipCount) });
    try {
      const ids = pickedList.map((w) => w.id).join(',');
      const res = await fetch(`${apiBase()}${API_VERSION_PREFIX}/works/archive.zip${ids ? `?ids=${encodeURIComponent(ids)}` : ''}`, { headers: authHeaders() });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const d = new Date();
      const a = document.createElement('a');
      a.href = url; a.download = `哼两句成歌-我的作品-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.zip`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 8000);
    } catch (e) {
      onToast(`打包失败：${(e as Error).message || '请稍后再试'}`);
    } finally {
      setZipping(false);
    }
  };
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-xl font-bold v3-ink">我的作品 <span className="ml-1 text-[14px] font-normal v3-ink3">{real.length} 首</span></h2>
          <p className="mt-1 text-[13px] v3-ink3">{linked ? '手机和网页上做的歌都在这里' : '扫码登录后，手机小程序里做的歌也会出现在这里'}</p>
        </div>
        {real.length > 0 && <button onClick={() => void zip()} disabled={linked && (!zipCount || zipping)} className="h-11 px-5 rounded-xl v3-cta text-[14px] font-semibold flex items-center gap-2">
          <Package className="w-4 h-4" />
          {!linked ? '登录后打包下载' : zipping ? '正在打包…' : pickedList.length ? `打包下载已选 ${pickedList.length} 首` : `打包下载全部 ${downloadable.length} 首`}
        </button>}
      </div>

      {!linked && (
        <div className="v3-slab p-4 flex items-center justify-between gap-4">
          <p className="text-[13px] v3-ink2">在手机上做过歌？微信扫码登录，作品和次数与手机同步，还能下载 MP3 和歌词。</p>
          <button onClick={onLogin} className="shrink-0 h-9 px-4 rounded-lg v3-key text-[13px] font-semibold">扫码登录</button>
        </div>
      )}

      {real.length > 0 && (
        <div className="v3-slab p-3 flex flex-wrap items-center gap-2.5">
          <label className="flex items-center gap-2 h-9 px-3 rounded-lg v3-well flex-1 min-w-[200px]">
            <Search className="w-4 h-4 v3-ink3" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜歌名、曲风或歌词" className="flex-1 bg-transparent outline-none text-[13px] v3-ink placeholder:text-[#8E8C87]" />
            {q && <button onClick={() => setQ('')} aria-label="清空" className="cursor-pointer"><X className="w-3.5 h-3.5 v3-ink3" /></button>}
          </label>
          <div className="flex items-center gap-1 p-1 rounded-lg v3-well">
            {(['', 'A', 'B'] as const).map((s) => (
              <button key={s || 'all'} onClick={() => setSide(s)} className={`h-7 px-3 rounded-md text-[12px] cursor-pointer ${side === s ? 'v3-key font-semibold' : 'v3-ink2'}`}>{s ? `${s} 面` : 'A/B'}</button>
            ))}
          </div>
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="h-9 px-2 rounded-lg v3-well text-[13px] v3-ink outline-none cursor-pointer" aria-label="排序">
            <option value="new">最新</option>
            <option value="old">最早</option>
            <option value="long">最长</option>
          </select>
          {styles.length > 1 && (
            <div className="w-full flex flex-wrap gap-1.5">
              <Chip on={!style} onClick={() => setStyle('')}>全部曲风</Chip>
              {styles.map((s) => <Chip key={s} on={style === s} onClick={() => setStyle(style === s ? '' : s)}>{s}</Chip>)}
            </div>
          )}
        </div>
      )}

      {real.length === 0 ? (
        <p className="py-16 text-center text-[14px] v3-ink3">还没有作品。去「工作台」按住录音哼 10 秒，或在手机小程序里做一首。</p>
      ) : list.length === 0 ? (
        <p className="py-10 text-center text-[14px] v3-ink3">没有符合条件的歌</p>
      ) : (
        <ul className="v3-slab p-1.5 flex flex-col">
          {list.map((w, i) => {
            const ok = playable(w);
            const on = playingId === w.id;
            const expanded = open === w.id;
            return (
              <li key={w.id} className={i ? 'border-t border-black/10' : ''}>
                <div className="flex items-center gap-3 px-2.5 py-2.5">
                  {linked && (
                    <button onClick={() => ok && w.jobId && toggle(w.id)} disabled={!ok || !w.jobId} aria-pressed={picked.has(w.id)} aria-label={`选择 ${w.title}`}
                      className={`w-5 h-5 shrink-0 rounded-md flex items-center justify-center cursor-pointer disabled:opacity-30 ${picked.has(w.id) ? 'bg-[#1B1B1B]' : 'v3-well'}`}>
                      {picked.has(w.id) && <Check className="w-3.5 h-3.5 text-white" />}
                    </button>
                  )}
                  <button onClick={() => onPlay(w)} disabled={!ok} aria-label={on ? '暂停' : `播放 ${w.title}`} className={`w-10 h-10 shrink-0 rounded-xl v3-key flex items-center justify-center ${on ? 'v3-key--down' : ''}`}>
                    {on ? <Pause className="w-4 h-4 fill-[#3C3A37] text-[#3C3A37]" /> : <Play className="w-4 h-4 fill-[#3C3A37] text-[#3C3A37] ml-0.5" />}
                  </button>
                  <button onClick={() => setOpen(expanded ? '' : w.id)} className="min-w-0 flex-1 text-left cursor-pointer">
                    <p className={`text-[14px] font-semibold truncate ${ok ? 'v3-ink' : 'v3-ink3'}`}>{w.title || '未命名的歌'}</p>
                    <p className="text-[12px] v3-ink3 truncate">
                      {[w.styleName, `${sideOf(w)} 面`, dayOf(w), w.durationMs ? fmt(w.durationMs / 1000) : ''].filter(Boolean).join(' · ')}
                      {!ok && ' · 音频已过保存期'}
                    </p>
                  </button>
                  <div className="hidden sm:flex items-center gap-1.5 shrink-0">
                    <RowBtn disabled={!ok} onClick={() => void onDownload(w, 'full')} title="下载完整版 MP3"><Download className="w-3.5 h-3.5" />完整版</RowBtn>
                    <RowBtn disabled={!ok || !(w.shortAudioUrl || w.jobId)} onClick={() => void onDownload(w, 'short')} title="下载高光片段 MP3"><Scissors className="w-3.5 h-3.5" />高光</RowBtn>
                    <RowBtn disabled={!w.lyrics?.length} onClick={() => void onDownload(w, 'lyrics')} title="下载歌词"><FileText className="w-3.5 h-3.5" />歌词</RowBtn>
                  </div>
                  <button onClick={() => setOpen(expanded ? '' : w.id)} aria-label={expanded ? '收起' : '展开歌词'} aria-expanded={expanded} className="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center hover:bg-black/5 cursor-pointer">
                    <ChevronDown className={`w-4 h-4 v3-ink3 transition-transform ${expanded ? 'rotate-180' : ''}`} />
                  </button>
                </div>
                {expanded && (
                  <div className="mx-2.5 mb-3 p-4 rounded-xl v3-well grid gap-4 sm:grid-cols-[1fr_auto]">
                    {w.lyrics?.length ? <Lyrics lines={w.lyrics} /> : <p className="text-[13px] v3-ink3">这首歌没有歌词</p>}
                    <div className="flex sm:flex-col gap-1.5 sm:hidden">
                      <RowBtn disabled={!ok} onClick={() => void onDownload(w, 'full')} title="下载完整版"><Download className="w-3.5 h-3.5" />完整版</RowBtn>
                      <RowBtn disabled={!ok} onClick={() => void onDownload(w, 'short')} title="下载高光"><Scissors className="w-3.5 h-3.5" />高光</RowBtn>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {linked && <HomepagePanel works={works} />}
    </div>
  );
};

const RowBtn: React.FC<{ disabled?: boolean; onClick: () => void; title: string; children: React.ReactNode }> = ({ disabled, onClick, title, children }) => (
  <button disabled={disabled} onClick={onClick} title={title} className="h-8 px-2.5 rounded-lg v3-key text-[12px] text-[#3C3A37] flex items-center gap-1">{children}</button>
);

const Chip: React.FC<{ on: boolean; onClick: () => void; children: React.ReactNode }> = ({ on, onClick, children }) => (
  <button onClick={onClick} aria-pressed={on} className={`h-7 px-3 rounded-md text-[12px] cursor-pointer ${on ? 'v3-key v3-key--down font-semibold' : 'v3-key text-[#3C3A37]'}`}>{children}</button>
);

const PriceCard: React.FC<{ name: string; price: string; per: string; items: string[]; primary?: boolean; onBuy: () => void }> = ({ name, price, per, items, primary, onBuy }) => (
  <div className="v3-slab p-6 flex flex-col gap-5">
    <div>
      <p className="text-[14px] font-semibold v3-ink2">{name}</p>
      <p className="mt-2 flex items-baseline gap-2"><span className="text-3xl font-bold v3-ink">¥{price}</span><span className="text-[12px] v3-ink3">{per}</span></p>
    </div>
    <ul className="flex flex-col gap-2 text-[13px] v3-ink2">
      {items.map((t) => <li key={t} className="flex items-center gap-2"><Check className="w-4 h-4 text-[#4F4D49]" />{t}</li>)}
    </ul>
    <button onClick={onBuy} className={`mt-auto h-11 rounded-xl text-[14px] font-semibold ${primary ? 'v3-cta' : 'v3-key'}`}>购买</button>
  </div>
);

const Step: React.FC<{ n: string; title: string; children: React.ReactNode }> = ({ n, title, children }) => (
  <div className="flex gap-4">
    <span className="w-8 h-8 shrink-0 rounded-lg v3-key flex items-center justify-center text-[13px] font-mono font-semibold">{n}</span>
    <div>
      <p className="text-[15px] font-semibold v3-ink">{title}</p>
      <p className="mt-0.5 text-[13px] leading-6 v3-ink2">{children}</p>
    </div>
  </div>
);
