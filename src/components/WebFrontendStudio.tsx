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

interface WebFrontendStudioProps {
  onSwitchToWeChat: () => void;
  onSwitchToAdmin: () => void;
  onOpenPayModal?: () => void;
}

export const WebFrontendStudio: React.FC<WebFrontendStudioProps> = ({
  onSwitchToWeChat,
  onSwitchToAdmin,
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
  const [copiedLink, setCopiedLink] = useState(false);

  // Studio Stem Mixer Sliders (0 to 100)
  const [stemVolumes, setStemVolumes] = useState({
    vocal: 85,
    synth: 80,
    bass: 90,
    drums: 88,
    reverb: 40,
  });
  const [stemMutes, setStemMutes] = useState({
    vocal: false,
    synth: false,
    bass: false,
    drums: false,
    reverb: false,
  });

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
    if (!currentWork) return;
    haptics.buttonPress();
    if (isPlaying) {
      audioEngine.stopPlayback();
      setIsPlaying(false);
    } else {
      setIsPlaying(true);
      audioEngine.playSong(
        currentWork.styleKey,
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

  const handleCopyShareLink = () => {
    haptics.lightTick();
    navigator.clipboard?.writeText?.('https://hum2.cn/song/' + (currentWork?.id || 'demo'));
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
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
              <span>精选作品库</span>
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
              <span>API与部署</span>
            </button>
          </nav>
        </div>

        {/* Right Corner: Quota Status, WeChat QR & Admin Entrance */}
        <div className="flex items-center gap-3">
          {/* Generation Quota Badge */}
          <div
            onClick={onOpenPayModal}
            className="hidden sm:flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#202428] border border-[#32383F] text-xs cursor-pointer hover:border-[#00FF88]/50 transition-colors"
            title="点击查看创作额度"
          >
            <span className="w-2 h-2 rounded-full bg-[#00FF66] animate-pulse" />
            <span className="text-[#A4ACB8] text-[11px]">创作额度:</span>
            <span className="font-mono font-bold text-[#00FF66]">
              {isTrialAvailable ? '首次免费' : `${remainingCount} 首`}
            </span>
          </div>

          {/* Sync to WeChat Mini Program QR Button */}
          <button
            onClick={() => setShowQrModal(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#242A30] hover:bg-[#2E353D] text-[#D2D8E0] text-xs font-medium border border-[#353D46] transition-colors cursor-pointer"
            title="在微信小程序中打开并同步作品"
          >
            <QrCode className="w-3.5 h-3.5 text-[#00FF88]" />
            <span className="hidden sm:inline">手机小程序同步</span>
          </button>

          {/* Switch to Admin Console */}
          <button
            onClick={onSwitchToAdmin}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#2E3339] hover:bg-[#383E46] text-[#A8B2C0] hover:text-white text-xs font-mono transition-colors cursor-pointer border border-[#3C444E]"
            title="进入 hum2.cn 运营后台"
          >
            <span>后台管理</span>
            <ChevronRight className="w-3 h-3" />
          </button>
        </div>
      </header>

      {/* 2. MAIN WEB CONTENT AREA */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 flex flex-col gap-6">
        {/* SUB-VIEW 1: AI STUDIO WORKSTATION (Left: Hardware / Right: Mixer & Stems) */}
        {activeNav === 'studio' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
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
                  ENGINE: GEMINI 2.5 PRO · 48kHz STEREO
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
                    {isPlaying ? 'PLAYING · 48kHz' : 'STANDBY'}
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
                      onClick={handleCopyShareLink}
                      className="p-2 rounded-lg bg-[#252A30] hover:bg-[#30373F] text-[#C5CCD6] hover:text-white transition-colors cursor-pointer border border-[#38414B]"
                      title="复制分享链接"
                    >
                      {copiedLink ? <Check className="w-4 h-4 text-[#00FF88]" /> : <Copy className="w-4 h-4" />}
                    </button>
                    <button
                      onClick={handleTogglePlayCurrentWork}
                      className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#00B894] to-[#00FF88] hover:brightness-110 text-[#0A0D0F] font-bold text-xs flex items-center gap-1.5 shadow-[0_0_15px_rgba(0,184,148,0.4)] cursor-pointer transition-all active:scale-95"
                    >
                      {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
                      <span>{isPlaying ? '暂停' : '监听播放'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* 5-Stem Multi-Track Mixer Console */}
              <div className="p-5 rounded-2xl bg-[#181B1E] border border-[#2E3339] shadow-lg flex flex-col gap-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-[#FFA028]" />
                    <span className="text-xs font-bold text-white tracking-wider font-mono">
                      5-STEM MIXER · 分轨调音台
                    </span>
                  </div>
                  <button
                    onClick={() => {
                      haptics.lightTick();
                      setStemVolumes({ vocal: 85, synth: 80, bass: 90, drums: 88, reverb: 40 });
                      setStemMutes({ vocal: false, synth: false, bass: false, drums: false, reverb: false });
                    }}
                    className="text-[10px] text-[#8C939E] hover:text-white font-mono cursor-pointer flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>重置推子</span>
                  </button>
                </div>

                {/* Stems Sliders */}
                <div className="flex flex-col gap-3">
                  {[
                    { key: 'vocal', label: '主旋律人声', en: 'LEAD VOCAL', color: '#00FF88' },
                    { key: 'synth', label: '和弦与合成器', en: 'SYNTH & CHORDS', color: '#00F0FF' },
                    { key: 'bass', label: '低音与808贝斯', en: 'SUB & 808 BASS', color: '#FF3366' },
                    { key: 'drums', label: '鼓组律动节奏', en: 'DRUM KIT & BEAT', color: '#FFA028' },
                    { key: 'reverb', label: '母带声场混响', en: 'SPACE REVERB', color: '#A55EEA' },
                  ].map((stem) => {
                    const k = stem.key as keyof typeof stemVolumes;
                    const isMuted = stemMutes[k];
                    return (
                      <div key={stem.key} className="flex items-center gap-3 p-2 rounded-xl bg-[#202428] border border-[#2E3339]">
                        <button
                          onClick={() => {
                            haptics.lightTick();
                            setStemMutes((prev) => ({ ...prev, [k]: !prev[k] }));
                          }}
                          className={`w-7 h-7 rounded-lg text-[10px] font-mono font-bold transition-all cursor-pointer flex items-center justify-center border ${
                            isMuted
                              ? 'bg-[#FF3344] text-white border-[#FF3344]'
                              : 'bg-[#2B3036] text-[#A0A8B4] border-[#384048] hover:text-white'
                          }`}
                          title={isMuted ? '取消静音' : '静音该分轨'}
                        >
                          M
                        </button>
                        <div className="w-24 shrink-0">
                          <p className="text-xs font-bold text-white truncate leading-tight">{stem.label}</p>
                          <p className="text-[8px] font-mono text-[#7D8592] uppercase">{stem.en}</p>
                        </div>
                        {/* Range Slider */}
                        <div className="flex-1 flex items-center gap-2">
                          <input
                            type="range"
                            min="0"
                            max="100"
                            disabled={isMuted}
                            value={isMuted ? 0 : stemVolumes[k]}
                            onChange={(e) => {
                              const val = parseInt(e.target.value, 10);
                              setStemVolumes((prev) => ({ ...prev, [k]: val }));
                            }}
                            className="w-full h-1.5 bg-[#121416] rounded-lg appearance-none cursor-pointer accent-[#00B894]"
                          />
                          <span className="w-8 text-right font-mono text-xs text-[#00FF88] font-bold">
                            {isMuted ? '0%' : `${stemVolumes[k]}%`}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Lossless Export & Stems Package Hub */}
              <div className="p-4 rounded-xl bg-[#181B1E] border border-[#2E3339] flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-white">母带级音质打包导出</h4>
                  <p className="text-[10px] text-[#8C939E] font-mono">48kHz / 24-bit 无损 WAV · 独立分轨工程包</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      haptics.buttonPress();
                      alert('已打包下载 48kHz 无损 WAV 音频文件！');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#252A30] hover:bg-[#2F363F] text-xs font-semibold text-white border border-[#38414B] transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-[#00FF88]" />
                    <span>下载 WAV</span>
                  </button>
                  <button
                    onClick={() => {
                      haptics.buttonPress();
                      alert('已打包下载 5 轨独立音频 Stem 工程包！');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#252A30] hover:bg-[#2F363F] text-xs font-semibold text-[#FFA028] border border-[#FFA028]/40 transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>分轨包</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* SUB-VIEW 2: GALLERY / WORKS SHOWCASE */}
        {activeNav === 'gallery' && (
          <div className="flex flex-col gap-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-extrabold text-white">精选创作作品库</h2>
                <p className="text-xs text-[#8C939E] font-mono mt-0.5">
                  HUM2.CN COMMUNITY RELEASES · 哼两句成歌优秀作品精选
                </p>
              </div>
              <span className="text-xs font-mono text-[#00FF88] px-3 py-1 rounded-full bg-[#00FF88]/10 border border-[#00FF88]/30">
                共 {works.length} 首创作
              </span>
            </div>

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
                        audioEngine.playSong(work.styleKey, 45);
                      }}
                      className="w-10 h-10 rounded-full bg-[#242A30] hover:bg-[#00FF88] hover:text-[#0A0D0F] text-white flex items-center justify-center transition-all cursor-pointer shadow-sm group-hover:scale-105 shrink-0"
                    >
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-mono text-[#6C7582] pt-2 border-t border-[#262B30]">
                    <span>{new Date(work.createdAt).toLocaleDateString()}</span>
                    <span>时长: {Math.round((work.durationMs || 45000) / 1000)}秒</span>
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
                透明定价 · 无隐藏费用 · 首次免费体验 · 支持微信支付与商户结算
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
                    <span className="text-xs text-[#6C7582] line-through font-mono">¥28.0</span>
                  </div>
                  <ul className="flex flex-col gap-2 mt-4 text-xs text-[#A4ACB8]">
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-[#00FF88]" />
                      <span>可生成 7 次（每次 A/B 双版本共 14 首）</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-[#00FF88]" />
                      <span>48kHz 高保真 MP3 下载</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-[#00FF88]" />
                      <span>手机小程序与 hum2.cn 网页端云同步</span>
                    </li>
                  </ul>
                </div>
                <button
                  onClick={onOpenPayModal}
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
                    <span className="text-xs text-[#6C7582] line-through font-mono">¥88.0</span>
                  </div>
                  <ul className="flex flex-col gap-2 mt-4 text-xs text-[#D2D8E0]">
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-[#00FF88]" />
                      <span>可生成 31 次（每次 A/B 双版本共 62 首）</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-[#00FF88]" />
                      <span>24-bit 无损 WAV 母带下载权限</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-[#00FF88]" />
                      <span>5 轨独立分轨包（Vocal/Synth/Bass/Drums/Reverb）</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-[#00FF88]" />
                      <span>终身云端工程归档与极速算力通道</span>
                    </li>
                  </ul>
                </div>
                <button
                  onClick={onOpenPayModal}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#00B894] to-[#00FF88] hover:brightness-110 text-[#0A0D0F] font-extrabold text-xs transition-all shadow-md cursor-pointer active:scale-98"
                >
                  微信支付开通 · ¥39.9
                </button>
              </div>
            </div>
          </div>
        )}

        {/* SUB-VIEW 4: DEVELOPER & DOMAIN CONFIG */}
        {activeNav === 'developer' && (
          <div className="max-w-3xl mx-auto w-full p-6 rounded-2xl bg-[#181B1E] border border-[#2E3339] flex flex-col gap-5">
            <div>
              <h2 className="text-base font-bold text-white">hum2.cn 域名与开放 API</h2>
              <p className="text-xs text-[#8C939E] font-mono mt-0.5">
                DOMAIN: hum2.cn · HTTPS / SSL ENABLED · NODE.JS + REACT SPA
              </p>
            </div>

            <div className="p-4 rounded-xl bg-[#202428] border border-[#2D333A] font-mono text-xs text-[#A4ACB8] flex flex-col gap-2">
              <div className="flex items-center justify-between text-[11px] text-[#00FF88]">
                <span>POST https://api.hum2.cn/v1/generate-song</span>
                <span>STATUS: 200 OK</span>
              </div>
              <pre className="text-[11px] text-[#E2E6EC] overflow-x-auto p-2 bg-[#141618] rounded-md">
{`curl -X POST https://api.hum2.cn/v1/generate-song \\
  -H "Authorization: Bearer HUM2_LIVE_KEY" \\
  -F "audio=@vocal_motif.webm" \\
  -F "style=rock" \\
  -F "mood=energetic"`}
              </pre>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-[#262B30]">
              <span className="text-xs text-[#8C939E]">了解更多后台管理权限</span>
              <button
                onClick={onSwitchToAdmin}
                className="px-4 py-2 rounded-xl bg-[#00B894] text-[#0A0D0F] text-xs font-bold flex items-center gap-1.5 cursor-pointer hover:bg-[#00FF88]"
              >
                <span>进入运营管理后台</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </main>

      {/* 3. SYNC QR MODAL */}
      {showQrModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl bg-[#1A1D20] border border-[#2D3339] p-6 flex flex-col items-center gap-4 text-center">
            <h3 className="text-base font-bold text-white">手机微信扫码使用</h3>
            <p className="text-xs text-[#8C939E]">
              随时随地哼两句，自动同步到 hum2.cn 网页端工程库
            </p>
            <div className="w-48 h-48 rounded-xl bg-white p-3 flex flex-col items-center justify-center shadow-lg">
              <QrCode className="w-36 h-36 text-black" />
              <span className="text-[9px] font-mono text-[#666] mt-1 font-bold">微信小程序：哼两句成歌</span>
            </div>
            <div className="w-full flex items-center justify-between text-xs text-[#A4ACB8] px-2 pt-2 border-t border-[#262A2E]">
              <span>域名：hum2.cn</span>
              <button
                onClick={onSwitchToWeChat}
                className="text-[#00FF88] font-bold hover:underline cursor-pointer"
              >
                立即切换为小程序预览 &gt;
              </button>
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
    </div>
  );
};
