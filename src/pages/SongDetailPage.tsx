import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import {
  Play,
  Pause,
  Share2,
  Sparkles,
  RotateCw,
  Heart,
  Image as ImageIcon,
  Clock,
  Music2,
  Disc3,
  Quote,
  ShieldCheck,
  Check,
  Video,
  Radio,
  Disc,
} from 'lucide-react';
import { audioEngine } from '../services/audioEngine';
import { appStore } from '../services/store';
import { PageRoute, SongWork } from '../types';
import { RetroTapeWaveformVisualizer } from '../components/RetroTapeWaveformVisualizer';
import { haptics } from '../services/haptics';

interface SongDetailPageProps {
  onNavigate: (route: PageRoute) => void;
  onOpenShareModal: () => void;
  onOpenExportPoster: () => void;
  onOpenPayModal: () => void;
  onOpenMVMaker?: () => void;
  onOpenAudioExport?: () => void;
}

export const SongDetailPage: React.FC<SongDetailPageProps> = ({
  onNavigate,
  onOpenShareModal,
  onOpenExportPoster,
  onOpenPayModal,
  onOpenMVMaker,
  onOpenAudioExport,
}) => {
  const currentWork = appStore.getCurrentPlayingWork() || appStore.getWorks()[0];
  const pairWorks = currentWork
    ? appStore.getWorks().filter((w) => w.taskId === currentWork.taskId).slice(0, 2)
    : [];
  const activeSideIndex = currentWork ? Math.max(0, pairWorks.findIndex((w) => w.id === currentWork.id)) : 0;
  const [activePlayMode, setActivePlayMode] = useState<'chorus' | 'full'>('chorus'); // 新版 UX：首次优先听高光
  const [stageVisualMode, setStageVisualMode] = useState<'tape' | 'vinyl'>('tape'); // Retro tape canvas visualizer vs classic vinyl
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(23);
  const [activeTab, setActiveTab] = useState<'lyrics' | 'story'>('lyrics');
  const [showRegenerateConfirm, setShowRegenerateConfirm] = useState(false);

  const { count: remainingCount, isTrialAvailable } = appStore.getRemainingGenerations();

  const fullSec = currentWork ? Math.round(currentWork.durationMs / 1000) || 180 : 180;
  const chorusStart = currentWork?.shortStartSec ?? currentWork?.chorusStartSec ?? 0;
  const chorusEnd = currentWork?.chorusEndSec ?? (chorusStart + 23);
  const chorusSec = currentWork?.shortDurationMs
    ? Math.max(1, Math.round(currentWork.shortDurationMs / 1000))
    : Math.min(32, Math.max(15, chorusEnd - chorusStart));

  useEffect(() => {
    if (!currentWork) return;

    const isHighlight = activePlayMode === 'chorus';
    const targetDuration = isHighlight ? chorusSec : fullSec;
    const target = {
      audioUrl: isHighlight
        ? (currentWork.shortAudioUrl || currentWork.audioUrl || undefined)
        : (currentWork.audioUrl || undefined),
      styleKey: currentWork.styleKey,
    };
    const seekOffset = isHighlight && !currentWork.shortAudioUrl ? chorusStart : 0;

    setDuration(targetDuration);
    setCurrentTime(0);
    setIsPlaying(true);

    audioEngine.playSong(
      target,
      targetDuration,
      (curr, dur) => {
        setCurrentTime(curr);
        if (dur > 0) setDuration(dur);
      },
      () => {
        setIsPlaying(false);
        setCurrentTime(0);
      },
      seekOffset
    );

    return () => audioEngine.stopPlayback();
  }, [currentWork?.id, activePlayMode]);

  if (!currentWork) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
        <Disc3 className="w-12 h-12 text-stone-400 mb-3" />
        <h3 className="font-bold text-stone-800">未找到歌曲作品</h3>
        <button
          onClick={() => onNavigate('home')}
          className="mt-4 px-5 py-2.5 bg-emerald-600 text-white rounded-2xl text-xs font-semibold"
        >
          返回首页创作
        </button>
      </div>
    );
  }

  const playCurrent = (fromRelativeSec = 0) => {
    const isHighlight = activePlayMode === 'chorus';
    const total = isHighlight ? chorusSec : fullSec;
    const target = {
      audioUrl: isHighlight
        ? (currentWork.shortAudioUrl || currentWork.audioUrl || undefined)
        : (currentWork.audioUrl || undefined),
      styleKey: currentWork.styleKey,
    };
    const baseSeek = isHighlight && !currentWork.shortAudioUrl ? chorusStart : 0;
    const remaining = Math.max(1, total - fromRelativeSec);

    setIsPlaying(true);
    audioEngine.playSong(
      target,
      remaining,
      (curr) => setCurrentTime(Math.min(total, fromRelativeSec + curr)),
      () => {
        setIsPlaying(false);
        setCurrentTime(0);
      },
      baseSeek + fromRelativeSec
    );
  };

  const handleTogglePlay = () => {
    if (isPlaying) {
      audioEngine.pausePlayback();
      setIsPlaying(false);
      return;
    }
    if (audioEngine.hasPausedPlayback()) {
      audioEngine.resumePlayback();
      setIsPlaying(true);
      return;
    }
    playCurrent(currentTime);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newTime = parseFloat(e.target.value);
    setCurrentTime(newTime);
    if (isPlaying) {
      audioEngine.stopPlayback();
      playCurrent(newTime);
    }
  };

  const handleSelectSide = (work: SongWork) => {
    if (work.id === currentWork.id) return;
    audioEngine.stopPlayback();
    setIsPlaying(false);
    setCurrentTime(0);
    appStore.setCurrentPlayingWork(work);
    haptics.knobTick();
  };

  const handleConfirmRegenerate = () => {
    setShowRegenerateConfirm(false);
    if (remainingCount <= 0 && !isTrialAvailable) {
      onOpenPayModal();
      return;
    }
    const result = appStore.startGenerationTask(
      currentWork.styleKey,
      `重新生成 · 承接原声`
    );
    if (result.success) {
      onNavigate('generating');
    } else {
      onOpenPayModal();
    }
  };

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  };

  return (
    <div className="flex-1 flex flex-col justify-between p-5 pb-6">
      {/* Visualizer & Stage Container */}
      <div className="flex flex-col items-center pt-1">
        {pairWorks.length > 1 && (
          <div className="w-full mb-3 rounded-3xl bg-white border border-[#EEECE6] p-2 shadow-[0_12px_30px_rgba(0,0,0,0.04)]">
            <div className="px-2 pb-2 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold text-[#1A1A1A]">同一个声音，两种音乐答案</p>
                <p className="text-[10px] text-[#A0A7AD] mt-0.5">一次创作同时交付 A / B 两首</p>
              </div>
              <span className="text-[9px] font-mono text-[#00B894]">V6-WILD · DUAL</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {pairWorks.map((work, index) => (
                <button
                  key={work.id}
                  onClick={() => handleSelectSide(work)}
                  className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                    activeSideIndex === index
                      ? 'bg-[#1A1A1A] border-[#1A1A1A] text-white shadow-sm'
                      : 'bg-[#F7F6F2] border-[#E8E5DE] text-[#2D3436]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className={`text-[10px] font-mono font-bold ${activeSideIndex === index ? 'text-[#55EFC4]' : 'text-[#636E72]'}`}>
                      {index === 0 ? 'A SIDE' : 'B SIDE'}
                    </span>
                    <span className="text-[9px] opacity-60">{formatTime(Math.round(work.durationMs / 1000) || 180)}</span>
                  </div>
                  <p className="mt-1 text-xs font-bold truncate">{work.title || (index === 0 ? 'A 面' : 'B 面')}</p>
                  <p className="mt-0.5 text-[9px] opacity-60">点击切换这一面</p>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Stage View Switcher */}
        <div className="flex items-center gap-1 mb-2 bg-[#F0EFEC] p-1 rounded-2xl border border-[#EEECE6] shadow-2xs">
          <button
            id="btn-stage-tape-visual"
            onClick={() => {
              haptics.lightTick();
              setStageVisualMode('tape');
            }}
            className={`px-3 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              stageVisualMode === 'tape'
                ? 'bg-white text-[#1A1A1A] shadow-xs'
                : 'text-[#636E72] hover:text-[#2D3436]'
            }`}
          >
            <Radio className="w-3.5 h-3.5 text-[#00B894]" />
            <span>磁带机·波形震动</span>
          </button>

          <button
            id="btn-stage-vinyl-visual"
            onClick={() => {
              haptics.lightTick();
              setStageVisualMode('vinyl');
            }}
            className={`px-3 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              stageVisualMode === 'vinyl'
                ? 'bg-white text-[#1A1A1A] shadow-xs'
                : 'text-[#636E72] hover:text-[#2D3436]'
            }`}
          >
            <Disc className="w-3.5 h-3.5 text-[#1A1A1A]" />
            <span>经典黑胶唱盘</span>
          </button>
        </div>

        {/* Visual Stage Area */}
        {stageVisualMode === 'tape' ? (
          <div className="w-full my-1">
            <RetroTapeWaveformVisualizer
              isPlaying={isPlaying}
              currentTime={currentTime}
              duration={duration}
              onTogglePlay={handleTogglePlay}
              styleName={currentWork.styleName}
              songTitle={currentWork.title}
            />
          </div>
        ) : (
          /* Animated Vinyl Disc Container */
          <div className="relative w-48 h-48 my-2 flex items-center justify-center">
            {/* Black Vinyl Grooves */}
            <motion.div
              animate={{ rotate: isPlaying ? 360 : 0 }}
              transition={{ repeat: Infinity, duration: 16, ease: 'linear' }}
              className="absolute inset-0 rounded-full bg-[#1A1A1A] p-2 shadow-[0_15px_35px_rgba(0,0,0,0.15)] flex items-center justify-center border border-[#EEECE6]"
            >
              {/* Vinyl record concentric grooves */}
              <div className="w-full h-full rounded-full border border-[#2D3436]/60 p-2.5 flex items-center justify-center">
                <div className="w-full h-full rounded-full border border-[#3E4649]/40 p-2.5 flex items-center justify-center">
                  {/* Album Cover inside */}
                  <div className="w-24 h-24 rounded-full overflow-hidden shadow-inner relative border border-[#EEECE6]">
                    <img
                      src={currentWork.coverUrl}
                      alt={currentWork.title}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                    <div className="absolute inset-0 bg-black/10 flex items-center justify-center">
                      <div className="w-4 h-4 rounded-full bg-[#1A1A1A] border border-white/80" />
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        )}

        {/* Title, Badge & Meta */}
        <div className="text-center mt-2.5">
          <div className="inline-flex items-center gap-1 px-3 py-0.5 rounded-full bg-white text-[#636E72] text-[11px] font-medium border border-[#EEECE6] mb-1 shadow-2xs">
            <Music2 className="w-3 h-3 text-[#00B894]" />
            <span>{currentWork.styleName}</span>
            <span>·</span>
            <span>{currentWork.inputDescription}</span>
          </div>
          <h2 className="text-xl font-light text-[#2D3436] tracking-tight">
            《<span className="font-semibold text-[#1A1A1A]">{currentWork.title}</span>》
          </h2>
          <p className="text-[11px] text-[#B2BEC3] mt-0.5">创作于 {currentWork.createdAt}</p>
        </div>
      </div>

      {/* Audio Scrubber & Controls */}
      <div className="my-2 bg-white rounded-3xl p-4 border border-[#EEECE6] shadow-[0_20px_50px_rgba(0,0,0,0.02)]">
        {/* Version Switcher (高潮片段 vs 播放完整版) */}
        <div className="grid grid-cols-2 gap-2 mb-3 bg-[#F0EFEC] p-1 rounded-2xl border border-[#EEECE6]">
          <button
            onClick={() => setActivePlayMode('chorus')}
            className={`py-1.5 px-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              activePlayMode === 'chorus'
                ? 'bg-white text-[#1A1A1A] shadow-xs'
                : 'text-[#636E72] hover:text-[#2D3436]'
            }`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF2D55]" />
            <span>高光分享版 [{formatTime(chorusSec)}]</span>
          </button>

          <button
            onClick={() => setActivePlayMode('full')}
            className={`py-1.5 px-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              activePlayMode === 'full'
                ? 'bg-white text-[#1A1A1A] shadow-xs'
                : 'text-[#636E72] hover:text-[#2D3436]'
            }`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[#00B894]" />
            <span>播放完整版 [{formatTime(fullSec)}]</span>
          </button>
        </div>

        {/* Timeline Slider */}
        <div className="flex items-center justify-between text-[11px] font-mono text-[#636E72] mb-1 px-1">
          <span>{formatTime(currentTime)}</span>
          <span className="flex items-center gap-1">
            {activePlayMode === 'chorus' ? (
              <span className="text-[10px] text-[#FF2D55] font-sans font-bold">高光分享版</span>
            ) : (
              <span className="text-[10px] text-[#00B894] font-sans font-bold">完整歌曲</span>
            )}
            {formatTime(duration)}
          </span>
        </div>
        <input
          type="range"
          min="0"
          max={duration}
          step="0.5"
          value={currentTime}
          onChange={handleSeek}
          className="w-full h-1.5 bg-[#E0DED7] rounded-lg appearance-none cursor-pointer accent-[#1A1A1A]"
        />

        {/* Playback Button Bar */}
        <div className="flex items-center justify-between mt-3 px-3">
          {/* Like Button */}
          <button
            id="btn-like-song"
            onClick={() => appStore.toggleLikeWork(currentWork.id)}
            className={`p-2.5 rounded-full transition-transform active:scale-90 cursor-pointer ${
              currentWork.isLiked ? 'text-[#E15B64] bg-[#F0EFEC]' : 'text-[#B2BEC3] hover:text-[#636E72]'
            }`}
            title="收藏"
          >
            <Heart className={`w-5 h-5 ${currentWork.isLiked ? 'fill-current' : ''}`} />
          </button>

          {/* Master Play / Pause */}
          <button
            id="btn-main-play-pause"
            onClick={handleTogglePlay}
            className="w-14 h-14 rounded-full bg-[#1A1A1A] hover:bg-black text-white flex items-center justify-center shadow-[0_10px_25px_rgba(0,0,0,0.15)] transition-transform active:scale-95 cursor-pointer"
          >
            {isPlaying ? (
              <Pause className="w-6 h-6 fill-current" />
            ) : (
              <Play className="w-6 h-6 fill-current ml-0.5" />
            )}
          </button>

          {/* Re-generate another version ("再来一版") */}
          <button
            id="btn-regenerate-version"
            onClick={() => setShowRegenerateConfirm(true)}
            className="p-2.5 rounded-full text-[#636E72] hover:text-[#1A1A1A] transition-transform active:scale-90 cursor-pointer hover:bg-[#F0EFEC]"
            title="再来一版"
          >
            <RotateCw className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Lyrics & Story Tabs */}
      <div className="bg-white rounded-3xl p-4 border border-[#EEECE6] shadow-[0_20px_50px_rgba(0,0,0,0.02)] mb-3 flex-1 flex flex-col min-h-36">
        <div className="flex items-center gap-4 border-b border-[#F0EFEA] pb-2 mb-2 text-xs font-semibold">
          <button
            onClick={() => setActiveTab('lyrics')}
            className={`pb-1 cursor-pointer transition-colors ${
              activeTab === 'lyrics'
                ? 'text-[#1A1A1A] border-b-2 border-[#1A1A1A] font-bold'
                : 'text-[#B2BEC3] hover:text-[#636E72]'
            }`}
          >
            AI 专属歌词
          </button>
          <button
            onClick={() => setActiveTab('story')}
            className={`pb-1 cursor-pointer transition-colors ${
              activeTab === 'story'
                ? 'text-[#1A1A1A] border-b-2 border-[#1A1A1A] font-bold'
                : 'text-[#B2BEC3] hover:text-[#636E72]'
            }`}
          >
            创作理念与背景
          </button>
        </div>

        <div className="overflow-y-auto max-h-32 pr-1 space-y-1.5 text-xs">
          {activeTab === 'lyrics' ? (
            currentWork.lyrics.map((line, idx) => {
              const cleanText = line.replace(/\[\d{2}:\d{2}\.\d{2}\]/, '').trim();
              return (
                <p
                  key={idx}
                  className={`transition-colors py-0.5 ${
                    idx === Math.floor((currentTime / duration) * currentWork.lyrics.length)
                      ? 'text-[#1A1A1A] font-semibold scale-[1.01]'
                      : 'text-[#636E72]'
                  }`}
                >
                  {cleanText}
                </p>
              );
            })
          ) : (
            <div className="text-[#636E72] leading-relaxed text-xs">
              <Quote className="w-4 h-4 text-[#00B894] mb-1" />
              <p>{currentWork.story}</p>
              <div className="mt-3 p-2.5 rounded-xl bg-[#F0EFEC] text-[11px] text-[#636E72] border border-[#EEECE6]">
                🌱 创作提示：声音样本仅经由本次 AI 模型合成，原始音频不含任何听觉水印，版权属于创作者。
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Action Footer Buttons */}
      <div className="space-y-2">
        {/* Highlight Action: Make Exclusive 9:16 MV */}
        {onOpenMVMaker && (
          <button
            id="btn-detail-make-mv"
            onClick={onOpenMVMaker}
            className="w-full py-3 px-4 rounded-2xl bg-gradient-to-r from-[#1A1A1A] via-[#2A2E33] to-[#1A1A1A] hover:bg-black text-white font-bold text-xs shadow-[0_6px_20px_rgba(0,0,0,0.12)] flex items-center justify-between transition-transform active:scale-98 cursor-pointer border border-white/10"
          >
            <div className="flex items-center gap-2">
              <div className="w-6 h-6 rounded-lg bg-[#00B894] flex items-center justify-center text-white shadow-xs">
                <Video className="w-3.5 h-3.5" />
              </div>
              <div className="text-left">
                <div className="font-bold text-xs flex items-center gap-1.5">
                  <span>制作专属 9:16 歌词短视频</span>
                  <span className="px-1.5 py-0.2 bg-[#FF2D55] text-white text-[9px] rounded-full">高光版</span>
                </div>
                <div className="text-[10px] text-[#A0AEC0]">用个人相册照片 · 高光音频 · 同步歌词 · 程序化生成</div>
              </div>
            </div>
            <span className="text-[10px] text-[#00B894] font-semibold">去制作 →</span>
          </button>
        )}

        <div className="grid grid-cols-3 gap-2">
          {/* Share to Friend Card */}
          <button
            id="btn-share-song"
            onClick={onOpenShareModal}
            className="py-2.5 px-2 rounded-2xl bg-[#1A1A1A] hover:bg-black text-white font-medium text-[11px] shadow-[0_4px_16px_rgba(0,0,0,0.08)] flex flex-col items-center justify-center gap-1 transition-transform active:scale-95 cursor-pointer"
          >
            <Share2 className="w-4 h-4 text-[#00B894]" />
            <span>微信好友</span>
          </button>

          {/* Export Story Poster */}
          <button
            id="btn-export-story"
            onClick={onOpenExportPoster}
            className="py-2.5 px-2 rounded-2xl bg-[#F0EFEC] hover:bg-[#E0DED7] text-[#2D3436] font-medium text-[11px] border border-[#EEECE6] flex flex-col items-center justify-center gap-1 transition-transform active:scale-95 cursor-pointer"
          >
            <ImageIcon className="w-4 h-4 text-[#1A1A1A]" />
            <span>朋友圈海报</span>
          </button>

          {/* Download Audio (WAV & MP3) */}
          <button
            id="btn-export-audio-format"
            onClick={onOpenAudioExport || onOpenShareModal}
            className="py-2.5 px-2 rounded-2xl bg-[#F0EFEC] hover:bg-[#E0DED7] text-[#2D3436] font-medium text-[11px] border border-[#EEECE6] flex flex-col items-center justify-center gap-1 transition-transform active:scale-95 cursor-pointer"
          >
            <Disc3 className="w-4 h-4 text-[#00B894]" />
            <span>下载音频文件</span>
          </button>
        </div>

        {/* Quota balance indicator */}
        <div className="flex items-center justify-between px-2 pt-1 text-[11px] text-[#636E72]">
          <span>剩余可用创作：{remainingCount} 次</span>
          <button
            onClick={() => onNavigate('credits')}
            className="text-[#1A1A1A] font-medium hover:underline cursor-pointer"
          >
            获取更多次数 &gt;
          </button>
        </div>
      </div>

      {/* "再来一版" Quota Confirmation Dialog */}
      {showRegenerateConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="bg-white rounded-3xl p-6 max-w-xs w-full shadow-2xl text-[#2D3436] border border-[#EEECE6]"
          >
            <div className="w-12 h-12 rounded-full bg-[#F0EFEC] text-[#1A1A1A] flex items-center justify-center mx-auto mb-3">
              <RotateCw className="w-6 h-6" />
            </div>
            <h3 className="font-semibold text-base text-center text-[#2D3436]">生成新版本？</h3>
            <p className="text-xs text-[#636E72] text-center mt-2 leading-relaxed">
              将基于同一段录音为您重新谱写一版全新编曲与旋律。
            </p>

            <div className="my-4 p-3 rounded-2xl bg-[#FDFCFB] text-xs border border-[#EEECE6] space-y-1">
              <div className="flex justify-between text-[#636E72]">
                <span>扣减额度</span>
                <span className="font-semibold text-[#2D3436]">1 次</span>
              </div>
              <div className="flex justify-between text-[#636E72]">
                <span>当前剩余</span>
                <span className="font-semibold text-[#2D3436]">{remainingCount} 次</span>
              </div>
            </div>

            <div className="flex gap-2">
              <button
                onClick={() => setShowRegenerateConfirm(false)}
                className="flex-1 py-2.5 rounded-xl bg-[#F0EFEC] text-[#636E72] text-xs font-medium cursor-pointer"
              >
                取消
              </button>
              <button
                id="btn-confirm-regenerate"
                onClick={handleConfirmRegenerate}
                className="flex-1 py-2.5 rounded-xl bg-[#1A1A1A] hover:bg-black text-white text-xs font-medium shadow-sm cursor-pointer"
              >
                确认生成
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
};
