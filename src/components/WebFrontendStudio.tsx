import React, { useState, useEffect, useRef } from 'react';
import {
  Mic,
  Play,
  Pause,
  Sparkles,
  Download,
  Share2,
  Music,
  Sliders,
  Layers,
  Volume2,
  RotateCcw,
  FileMusic,
  Check,
  ExternalLink,
  QrCode,
  Laptop,
  Radio,
  Disc3,
  Globe,
  Headphones,
  SlidersHorizontal,
  ChevronRight,
  ShieldCheck,
  Zap,
  Copy,
  Clock,
  Upload,
} from 'lucide-react';
import { appStore } from '../services/store';
import { audioEngine } from '../services/audioEngine';
import { haptics } from '../services/haptics';
import { MUSIC_STYLES, MOOD_PRESETS, TRACK_PRESETS, PRESET_SAMPLES } from '../services/musicData';
import { SongWork, PageRoute } from '../types';
import { RetroTapeWaveformVisualizer } from './RetroTapeWaveformVisualizer';
import { WorkstationHardware } from './WorkstationHardware';
import { AudioExportModal } from './AudioExportModal';
import { ProOptionsPanel } from './ProOptionsPanel';
import { WebLoginModal } from './WebLoginModal';
import { isLinkedToPhone, logoutWeb, NEED_LOGIN_EVENT } from '../services/webLogin';
import { HomepagePanel } from './HomepagePanel';
import { ShowcaseSection } from './ShowcaseSection';
import { pageEnter, pageLeave, webVisit, track } from '../services/track';

interface WebFrontendStudioProps {
  onSwitchToWeChat: () => void;
  onOpenPayModal?: (sku?: string) => void;
}

export const WebFrontendStudio: React.FC<WebFrontendStudioProps> = ({
  onSwitchToWeChat,
  onOpenPayModal,
}) => {
  const [activeNav, setActiveNav] = useState<'studio' | 'gallery' | 'pricing' | 'developer'>('studio');
  const [currentWork, setCurrentWork] = useState<SongWork | null>(() => {
    return appStore.getCurrentPlayingWork() || appStore.getWorks()[0] || null;
  });
  const [works, setWorks] = useState<SongWork[]>(() => appStore.getWorks());
  const [user, setUser] = useState(() => appStore.getUser());
  const [creditAccount, setCreditAccount] = useState(() => appStore.getCreditAccount());
  const [isPlaying, setIsPlaying] = useState(false);
  const [playProgress, setPlayProgress] = useState(0);
  const [songDuration, setSongDuration] = useState(45);
  const [showQrModal, setShowQrModal] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [codeFailed, setCodeFailed] = useState(false);
  const [showLogin, setShowLogin] = useState(false);
  const [loginReason, setLoginReason] = useState('');
  const [linked, setLinked] = useState(() => isLinkedToPhone());

  // 行为采集：记一次来源，并按标签页记停留时长
  useEffect(() => { webVisit(); }, []);
  // 访客点了生成 / 购买：打开扫码登录框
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
    const page = `web_${activeNav}`;
    pageEnter(page);
    return () => pageLeave(page);
  }, [activeNav]);

  const handleLinked = async () => {
    setLinked(true);
    await appStore.syncWorksFromServer().catch(() => undefined);
    await appStore.refreshCredits().catch(() => null);
    // 为了生成 / 购买才登录的：留在当前页，录好的声音还在，接着点生成或购买就行
    if (!loginReason) setActiveNav('gallery');
  };

  useEffect(() => {
    const unsub = appStore.subscribe(() => {
      setWorks(appStore.getWorks());
      setUser(appStore.getUser());
      setCreditAccount(appStore.getCreditAccount());
      const active = appStore.getCurrentPlayingWork();
      if (active) setCurrentWork(active);
    });
    return unsub;
  }, []);

  const handleTogglePlayCurrentWork = () => {
    if (!currentWork?.audioUrl) return;
    haptics.buttonPress();
    if (isPlaying) {
      audioEngine.stopPlayback();
      setIsPlaying(false);
    } else {
      setIsPlaying(true);
      audioEngine.playSong(
        { audioUrl: currentWork.audioUrl, styleKey: currentWork.styleKey },
        Math.round((currentWork.durationMs || 45000) / 1000),
        (cur, dur) => {
          setPlayProgress(cur);
          setSongDuration(dur);
        },
        () => {
          setIsPlaying(false);
          setPlayProgress(0);
        },
        playProgress
      );
    }
  };

  const { count: remainingCount, isTrialAvailable } = appStore.getRemainingGenerations();

  return (
    <div className="min-h-screen bg-[#111315] text-[#ECEFF1] flex flex-col font-sans select-none antialiased">
      {/* 1. TOP GLOBAL WEB NAVIGATION BAR (hum2.cn Branding & Status) */}
      <header className="sticky top-0 z-50 h-16 bg-[#181B1E]/95 backdrop-blur-md border-b border-[#262A2E] px-4 lg:px-8 flex items-center justify-between shadow-md">
        {/* Brand Logo & Domain Badge */}
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2.5 cursor-pointer" onClick={() => setActiveNav('studio')}>
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-[#00B894] to-[#00FF88] flex items-center justify-center shadow-[0_0_15px_rgba(0,184,148,0.4)]">
              <Disc3 className="w-5 h-5 text-[#0A0D0F] animate-spin" style={{ animationDuration: '6s' }} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-base tracking-tight text-white">哼两句成歌</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-[#00FF66]/15 text-[#00FF66] border border-[#00FF66]/30">
                  hum2.cn
                </span>
              </div>
              <p className="text-[10px] text-[#8C939E] font-mono tracking-wider">AI MOTIF MUSIC WORKSTATION</p>
            </div>
          </div>

          {/* Desktop Nav Items */}
          <nav className="hidden md:flex items-center gap-1 ml-6 border-l border-[#2E3339] pl-6">
            <button
              onClick={() => setActiveNav('studio')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeNav === 'studio'
                  ? 'bg-[#2A2F35] text-white shadow-xs'
                  : 'text-[#8C939E] hover:text-white hover:bg-[#202428]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>音乐工作台</span>
            </button>
            <button
              onClick={() => setActiveNav('gallery')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeNav === 'gallery'
                  ? 'bg-[#2A2F35] text-white shadow-xs'
                  : 'text-[#8C939E] hover:text-white hover:bg-[#202428]'
              }`}
            >
              <Music className="w-3.5 h-3.5" />
              <span>我的作品</span>
            </button>
            <button
              onClick={() => setActiveNav('pricing')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeNav === 'pricing'
                  ? 'bg-[#2A2F35] text-white shadow-xs'
                  : 'text-[#8C939E] hover:text-white hover:bg-[#202428]'
              }`}
            >
              <Zap className="w-3.5 h-3.5 text-[#FFA028]" />
              <span>算力与定价</span>
            </button>
            <button
              onClick={() => setActiveNav('developer')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeNav === 'developer'
                  ? 'bg-[#2A2F35] text-white shadow-xs'
                  : 'text-[#8C939E] hover:text-white hover:bg-[#202428]'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>使用说明</span>
            </button>
          </nav>
        </div>

        {/* Right Corner: Quota Status, WeChat QR & Admin Entrance */}
        <div className="flex items-center gap-3">
          {/* Generation Quota Badge：只给扫码登录过的人看（访客没有次数，网页不送免费次数） */}
          {linked && <div
            onClick={() => onOpenPayModal?.('credits_7_tier1')}
            className="hidden sm:flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#202428] border border-[#32383F] text-xs cursor-pointer hover:border-[#00FF88]/50 transition-colors"
            title="点击查看创作额度"
          >
            <span className="w-2 h-2 rounded-full bg-[#00FF66] animate-pulse" />
            <span className="text-[#A4ACB8] text-[11px]">创作额度:</span>
            <span className="font-mono font-bold text-[#00FF66]">
              {`${remainingCount} 次`}
            </span>
          </div>}

          {/* 扫码登录：和手机账号联通（作品、额度通用） */}
          {linked ? (
            <div className="flex items-center gap-2 text-xs text-[#A4ACB8]">
              <span className="hidden sm:inline">已和手机账号联通</span>
              <button
                onClick={() => { logoutWeb(); setLinked(false); track('web_login', { step: 'logout' }); window.location.reload(); }}
                className="px-2.5 py-1.5 rounded-lg border border-[#353D46] hover:bg-[#242A30] cursor-pointer"
              >
                退出
              </button>
            </div>
          ) : (
            <button
              onClick={() => { setLoginReason(''); setShowLogin(true); track('web_login', { step: 'open' }); }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-[#16181B] text-xs font-semibold hover:bg-[#E6E7E8] transition-colors cursor-pointer"
            >
              <Laptop className="w-3.5 h-3.5" />
              <span>手机扫码登录</span>
            </button>
          )}

          {/* Sync to WeChat Mini Program QR Button */}
          <button
            onClick={() => { setCodeFailed(false); setShowQrModal(true); }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#242A30] hover:bg-[#2E353D] text-[#D2D8E0] text-xs font-medium border border-[#353D46] transition-colors cursor-pointer"
            title="打开微信小程序"
          >
            <QrCode className="w-3.5 h-3.5 text-[#00FF88]" />
            <span className="hidden sm:inline">打开小程序</span>
          </button>

        </div>
      </header>

      {/* 2. MAIN WEB CONTENT AREA */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 flex flex-col gap-6">
        {/* SUB-VIEW 1: AI STUDIO WORKSTATION (Left: Hardware / Right: Mixer & Stems) */}
        {/* 没登录的访客：先听几首哼出来的歌，再决定要不要试 */}
        {activeNav === 'studio' && !linked && (
          <ShowcaseSection onTry={() => document.getElementById('hum2-console')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />
        )}
        {activeNav === 'studio' && (
          <div id="hum2-console" className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start scroll-mt-4">
            {/* Left Column (Cols 1-7): Physical Workstation Machine */}
            <div className="lg:col-span-7 flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#00FF88] shadow-[0_0_8px_#00FF88]" />
                  <h2 className="text-sm font-bold tracking-wider text-white uppercase font-mono">
                    HUM2 STUDIO CONSOLE · 硬件工作台
                  </h2>
                </div>
                <span className="text-[11px] font-mono text-[#8C939E]">
                  AI 成歌 · 每次生成 A/B 两个版本
                </span>
              </div>

              {/* Hardware Container with Dark Machined Border */}
              <div className="w-full rounded-2xl overflow-hidden shadow-2xl border border-[#2D333A] bg-[#1E2226]">
                <WorkstationHardware
                  onNavigate={() => {}}
                  onOpenShareModal={(w) => setCurrentWork(w)}
                  onOpenPayModal={onOpenPayModal}
                />
              </div>

              {/* Quick Preset Motifs Bar */}
              <div className="p-4 rounded-xl bg-[#1A1D20] border border-[#2B3036] flex flex-col gap-2">
                <div className="flex items-center justify-between text-xs text-[#8C939E]">
                  <span className="font-semibold flex items-center gap-1 text-[#D2D8E0]">
                    <Sparkles className="w-3.5 h-3.5 text-[#FFA028]" />
                    <span>快速测试灵感动机（无需录音即可一键体验）</span>
                  </span>
                  <span className="font-mono text-[10px]">6 组精选声音样本</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {PRESET_SAMPLES.map((sample) => (
                    <button
                      key={sample.id}
                      onClick={() => {
                        haptics.buttonPress();
                        audioEngine.playSong(sample.sampleAudioTone || 'pop', 20);
                      }}
                      className="p-2 rounded-lg bg-[#22262B] hover:bg-[#2A3037] border border-[#323840] hover:border-[#00FF88]/50 text-left transition-all cursor-pointer flex flex-col group"
                    >
                      <span className="text-xs font-bold text-white group-hover:text-[#00FF88] transition-colors">
                        {sample.name}
                      </span>
                      <span className="text-[10px] text-[#8C939E] font-mono truncate">{sample.description}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Right Column (Cols 8-12): Multi-Stem Mixer, Audio Player & Lossless Export */}
            <div className="lg:col-span-5 flex flex-col gap-5">
              {/* Studio Master Monitor Player */}
              <div className="p-5 rounded-2xl bg-[#181B1E] border border-[#2E3339] shadow-lg flex flex-col gap-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Headphones className="w-4 h-4 text-[#00FF88]" />
                    <span className="text-xs font-bold text-white tracking-wider font-mono">
                      MASTER MONITOR · 监听器
                    </span>
                  </div>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#00FF88]/15 text-[#00FF88] font-mono font-bold">
                    {isPlaying ? 'PLAYING' : 'STANDBY'}
                  </span>
                </div>

                {/* Cassette Waveform Visualizer */}
                <div className="w-full">
                  <RetroTapeWaveformVisualizer
                    isPlaying={isPlaying}
                    currentTime={playProgress}
                    duration={songDuration}
                    onTogglePlay={handleTogglePlayCurrentWork}
                    styleName={currentWork?.styleName || '流行'}
                    songTitle={currentWork?.title || '专属歌曲'}
                  />
                </div>

                {/* Player Metadata & Controls */}
                <div className="flex items-center justify-between pt-2 border-t border-[#2A2F35]">
                  <div>
                    <h3 className="text-sm font-extrabold text-white">
                      {currentWork ? currentWork.title : '等待创作或选择曲目'}
                    </h3>
                    <p className="text-[11px] text-[#8C939E] font-mono mt-0.5">
                      {currentWork ? `${currentWork.styleName} · ${currentWork.moodName || '专属氛围'}` : 'hum2.cn 官方工作台'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      disabled={!currentWork?.audioUrl}
                      onClick={handleTogglePlayCurrentWork}
                      className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#00B894] to-[#00FF88] hover:brightness-110 text-[#0A0D0F] font-bold text-xs flex items-center gap-1.5 shadow-[0_0_15px_rgba(0,184,148,0.4)] cursor-pointer transition-all active:scale-95"
                    >
                      {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
                      <span>{isPlaying ? '暂停' : '监听播放'}</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="p-5 rounded-2xl bg-[#181B1E] border border-[#2E3339] flex flex-col gap-4">
                <h4 className="text-sm font-bold text-white">作品音频</h4>
                <p className="text-xs text-[#8C939E]">下载完整版或高光片段，格式以实际生成文件为准。</p>
                <button disabled={!currentWork?.audioUrl} onClick={() => setShowExport(true)}
                  className="px-4 py-2 rounded-xl bg-[#00B894] text-black text-xs font-bold disabled:opacity-40">
                  下载音频
                </button>
              </div>

              <ProOptionsPanel />
            </div>
          </div>
        )}

        {/* SUB-VIEW 2: GALLERY / WORKS SHOWCASE */}
        {activeNav === 'gallery' && (
          <div className="flex flex-col gap-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-extrabold text-white">我的作品</h2>
                <p className="text-xs text-[#8C939E] mt-0.5">
                  {linked ? '手机和网页上做的歌都在这里，可以试听、下载' : '扫码登录后，手机小程序里做的歌也会出现在这里'}
                </p>
              </div>
              <span className="text-xs font-mono text-[#00FF88] px-3 py-1 rounded-full bg-[#00FF88]/10 border border-[#00FF88]/30">
                共 {works.length} 首创作
              </span>
            </div>

            {!linked && (
              <div className="p-4 rounded-2xl border border-dashed border-[#353B42] flex items-center justify-between gap-4">
                <p className="text-[13px] text-[#C3C9D1]">在手机上做过歌？用微信扫码登录，作品、额度和手机同步，还能下载 MP3。</p>
                <button onClick={() => { setShowLogin(true); track('web_login', { step: 'open_from_works' }); }} className="shrink-0 px-3 py-1.5 rounded-lg bg-white text-[#16181B] text-xs font-semibold cursor-pointer">
                  手机扫码登录
                </button>
              </div>
            )}
            {linked && <HomepagePanel works={works} />}
            {works.length === 0 && <p className="text-[13px] text-[#8C939E] py-10 text-center">还没有作品。去「音乐工作台」录一段，或在手机小程序里做一首。</p>}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {works.map((work) => (
                <div
                  key={work.id}
                  className="p-4 rounded-2xl bg-[#181B1E] border border-[#2E3339] hover:border-[#00FF88]/50 transition-all flex flex-col justify-between gap-4 group"
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-[#252A30] text-[#00FF88] font-bold">
                        {work.styleName}
                      </span>
                      <h3 className="text-sm font-extrabold text-white mt-1.5 group-hover:text-[#00FF88] transition-colors">
                        {work.title}
                      </h3>
                      <p className="text-[11px] text-[#8C939E] line-clamp-2 mt-1">
                        {work.lyrics ? work.lyrics.join(' / ') : '专属旋律哼唱成歌'}
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        haptics.buttonPress();
                        setCurrentWork(work);
                        setActiveNav('studio');
                        audioEngine.stopPlayback();
                        setIsPlaying(false);
                        setPlayProgress(0);
                      }}
                      className="w-10 h-10 rounded-full bg-[#242A30] hover:bg-[#00FF88] hover:text-[#0A0D0F] text-white flex items-center justify-center transition-all cursor-pointer shadow-sm group-hover:scale-105 shrink-0"
                    >
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#6C7582] pt-2 border-t border-[#262B30]">
                    <span>{new Date(work.createdAt).toLocaleDateString()} · {Math.round((work.durationMs || 45000) / 1000)} 秒</span>
                    <button
                      disabled={!work.audioUrl}
                      onClick={() => { setCurrentWork(work); setShowExport(true); }}
                      className="flex items-center gap-1 px-2 py-1 rounded-md border border-[#353B42] text-[#C3C9D1] hover:border-[#5A626B] disabled:opacity-35 cursor-pointer"
                      aria-label={`下载 ${work.title}`}
                    >
                      <Download className="w-3.5 h-3.5" />下载
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* SUB-VIEW 3: PRICING & CREDITS */}
        {activeNav === 'pricing' && (
          <div className="flex flex-col gap-6 max-w-4xl mx-auto w-full py-4">
            <div className="text-center">
              <h2 className="text-2xl font-extrabold text-white">创作者算力方案 · 极速成歌</h2>
              <p className="text-xs text-[#8C939E] mt-1 font-mono">
                透明定价 · 无隐藏费用 · 首次免费体验请使用微信小程序
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-4">
              <div className="p-6 rounded-2xl bg-[#181B1E] border border-[#2E3339] flex flex-col justify-between gap-6">
                <div>
                  <span className="text-[10px] font-mono px-2.5 py-0.5 rounded-full bg-[#252A30] text-[#A4ACB8] font-bold">
                    轻度尝鲜
                  </span>
                  <h3 className="text-lg font-bold text-white mt-2">7次灵感包</h3>
                  <div className="flex items-baseline gap-1 mt-3">
                    <span className="text-2xl font-extrabold text-white">¥12.9</span>
                  </div>
                  <ul className="flex flex-col gap-2 mt-4 text-xs text-[#A4ACB8]">
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-[#00FF88]" />
                      <span>可生成 7 次（每次 A/B 双版本共 14 首）</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-[#00FF88]" />
                      <span>完整版与高光 MP3 下载</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-[#00FF88]" />
                      <span>同一浏览器中保存和查看作品</span>
                    </li>
                  </ul>
                </div>
                <button
                  onClick={() => onOpenPayModal?.('credits_7_tier1')}
                  className="w-full py-2.5 rounded-xl bg-[#282E35] hover:bg-[#323A42] text-white font-bold text-xs transition-colors cursor-pointer border border-[#3A434D]"
                >
                  立即充值
                </button>
              </div>

              <div className="p-6 rounded-2xl bg-[#1A1F24] border-2 border-[#00FF88]/50 shadow-[0_0_25px_rgba(0,184,148,0.2)] flex flex-col justify-between gap-6 relative">
                <span className="absolute -top-3 right-4 px-3 py-0.5 rounded-full text-[10px] font-bold bg-[#00FF88] text-[#0A0D0F]">
                  强烈推荐 · 每首仅需 ¥0.64
                </span>
                <div>
                  <span className="text-[10px] font-mono px-2.5 py-0.5 rounded-full bg-[#00FF88]/20 text-[#00FF88] font-bold">
                    畅玩方案
                  </span>
                  <h3 className="text-lg font-bold text-white mt-2">31次灵感畅玩包</h3>
                  <div className="flex items-baseline gap-1 mt-3">
                    <span className="text-2xl font-extrabold text-[#00FF88]">¥39.9</span>
                  </div>
                  <ul className="flex flex-col gap-2 mt-4 text-xs text-[#D2D8E0]">
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-[#00FF88]" />
                      <span>可生成 31 次（每次 A/B 双版本共 62 首）</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-[#00FF88]" />
                      <span>完整版与高光 MP3 下载</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-[#00FF88]" />
                      <span>高光片段可按需导出 WAV</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-[#00FF88]" />
                      <span>终身云端工程归档与极速算力通道</span>
                    </li>
                  </ul>
                </div>
                <button
                  onClick={() => onOpenPayModal?.('credits_31_tier2')}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#00B894] to-[#00FF88] hover:brightness-110 text-[#0A0D0F] font-extrabold text-xs transition-all shadow-md cursor-pointer active:scale-98"
                >
                  微信支付开通 · ¥39.9
                </button>
              </div>
            </div>
          </div>
        )}

        {activeNav === 'developer' && (
          <div className="p-6 rounded-2xl bg-[#181B1E] text-sm text-[#A4ACB8]">
            <h2 className="text-base font-bold text-white mb-3">关于哼两句成歌</h2>
            <p>录下你的灵感，生成 A/B 两个歌曲版本，并下载或分享高光片段。</p>
            <p className="mt-3">用微信扫右上角「手机扫码登录」，网页和小程序就是同一个账号：作品、额度通用，手机上做的歌可以在网页下载。</p>
            <p className="mt-3">网页端多了「高级创作选项」：可以指定曲风、节奏、乐器、男声女声和音色、情绪结构、时长，以及不想要的元素。</p>
          </div>
        )}
      </main>

      {/* 3. SYNC QR MODAL */}
      {showQrModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl bg-[#1A1D20] border border-[#2D3339] p-6 flex flex-col items-center gap-4 text-center">
            <h3 className="text-base font-bold text-white">微信小程序：哼两句成歌</h3>
            <p className="text-xs text-[#8C939E]">
              用微信扫一扫打开小程序。想让网页和手机共用账号，请用右上角「手机扫码登录」。
            </p>
            <div className="w-48 min-h-48 rounded-xl bg-white p-3 flex items-center justify-center">
              {codeFailed ? <p className="text-xs text-gray-700">小程序码暂不可用，请在微信中搜索“哼两句成歌”。</p>
                : <img src="/api/v1/miniprogram/code" alt="哼两句成歌官方小程序码" className="w-full" onError={() => setCodeFailed(true)} />}
            </div>
            <div className="w-full flex items-center justify-between text-xs text-[#A4ACB8] px-2 pt-2 border-t border-[#262A2E]">
              <span>域名：hum2.cn</span>
              {import.meta.env.DEV && <button
                onClick={onSwitchToWeChat}
                className="text-[#00FF88] font-bold hover:underline cursor-pointer"
              >
                立即切换为小程序预览 &gt;
              </button>}
            </div>
            <button
              onClick={() => setShowQrModal(false)}
              className="w-full py-2 rounded-xl bg-[#282E35] text-white text-xs font-semibold hover:bg-[#303740] cursor-pointer"
            >
              关闭
            </button>
          </div>
        </div>
      )}
      <AudioExportModal isOpen={showExport} work={currentWork} onClose={() => setShowExport(false)} />
      <WebLoginModal open={showLogin} reason={loginReason} onClose={() => setShowLogin(false)} onLinked={handleLinked} />
    </div>
  );
};
