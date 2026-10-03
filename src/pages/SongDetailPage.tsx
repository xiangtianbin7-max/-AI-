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
  Download,
  FileText,
} from 'lucide-react';
import { audioEngine } from '../services/audioEngine';
import { appStore } from '../services/store';
import {
  FULL_SONG_DEFAULT_SEC,
  SHORT_MAX_SEC,
  SHORT_MIN_SEC,
  WAV_FULL_HINT,
  buildDownloadUrl,
  downloadFile,
  wavAllowedFor,
} from '../services/api';
import AiGeneratedBadge from '../components/AiGeneratedBadge';
import ContentSafetyNotice from '../components/ContentSafetyNotice';
import { PageRoute, SongWork } from '../types';

interface SongDetailPageProps {
  onNavigate: (route: PageRoute) => void;
  onOpenShareModal: () => void;
  onOpenExportPoster: () => void;
  onOpenPayModal: () => void;
  onOpenMVMaker?: () => void;
}

export const SongDetailPage: React.FC<SongDetailPageProps> = ({
  onNavigate,
  onOpenShareModal,
  onOpenExportPoster,
  onOpenPayModal,
  onOpenMVMaker,
}) => {
  const currentWork = appStore.getCurrentPlayingWork() || appStore.getWorks()[0];
  const [activePlayMode, setActivePlayMode] = useState<'short' | 'full'>('short'); // 默认播「短歌版」，先抓耳
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(75);
  const [activeTab, setActiveTab] = useState<'lyrics' | 'story'>('lyrics');
  const [showRegenerateConfirm, setShowRegenerateConfirm] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [downloadNote, setDownloadNote] = useState('');

  const { count: remainingCount, isTrialAvailable } = appStore.getRemainingGenerations();

  /** 完整版时长（3:00 左右） */
  const fullSec = currentWork ? Math.round(currentWork.durationMs / 1000) || FULL_SONG_DEFAULT_SEC : FULL_SONG_DEFAULT_SEC;
  /** 短歌版时长（60–90s）：优先用后端裁好的真实片段时长，且不超过整曲 */
  const shortSec = Math.min(
    fullSec,
    currentWork?.shortDurationMs
      ? Math.round(currentWork.shortDurationMs / 1000)
      : Math.min(SHORT_MAX_SEC, Math.max(SHORT_MIN_SEC, (currentWork?.chorusEndSec ?? 129) - (currentWork?.chorusStartSec ?? 54)))
  );

  const shortStart = currentWork?.shortStartSec ?? currentWork?.chorusStartSec ?? Math.round(fullSec * 0.3);
  /** 后端已经裁好的独立短歌文件；没有时才退到「在完整版里定位到副歌起播」 */
  const shortFileUrl = currentWork?.shortAudioUrl;

  /** 统一播放入口：short 模式播短歌片段，full 模式整曲播放 */
  const playWork = (mode: 'short' | 'full', seekOffset?: number) => {
    if (!currentWork) return;
    const isShort = mode === 'short';
    const browserWin = isShort ? shortSec : fullSec;

    // 短歌版优先直接播后端裁好的文件（起点即 0）
    const targetUrl = isShort && shortFileUrl ? shortFileUrl : currentWork.audioUrl;
    const seek = isShort ? (shortFileUrl ? 0 : shortStart) : 0;

    audioEngine.playSong(
      // 有真实 audioUrl 就播真歌；空（演示作品）才退到合成音
      { audioUrl: targetUrl, styleKey: currentWork.styleKey },
      browserWin,
      (curr, dur) => {
        setCurrentTime(curr);
        setDuration(dur);
      },
      () => {
        setIsPlaying(false);
        setCurrentTime(0);
      },
      typeof seekOffset === 'number' ? seekOffset : seek
    );
  };

  useEffect(() => {
    if (currentWork) {
      // 默认自动播短歌片段，第一时间抓耳
      const initialDur = activePlayMode === 'short' ? shortSec : fullSec;
      setDuration(initialDur);
      setCurrentTime(0);
      setIsPlaying(true);
      playWork(activePlayMode);
    }

    return () => {
      audioEngine.stopPlayback();
    };
  }, [currentWork, activePlayMode]);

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

  const handleTogglePlay = () => {
    if (isPlaying) {
      audioEngine.stopPlayback();
      setIsPlaying(false);
    } else {
      setIsPlaying(true);
      playWork(activePlayMode, currentTime);
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newTime = parseFloat(e.target.value);
    setCurrentTime(newTime);
    if (isPlaying) {
      playWork(activePlayMode, newTime);
    }
  };

  const handleConfirmRegenerate = () => {
    setShowRegenerateConfirm(false);
    if (remainingCount <= 0 && !isTrialAvailable) {
      onOpenPayModal();
      return;
    }
    const result = appStore.startGenerationTask(currentWork.styleKey, `重新生成 · 承接原声`, {
      style: currentWork.promptTags || currentWork.styleKey,
    });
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

  /**
   * 下载产物：MP3 / WAV（跟随当前版本）+ 完整歌词。
   * 音频由后端按需转码；不涉及额外生成消费。
   * ⚠️ R11：WAV 只对短歌版开放 —— 整曲 3 分钟约 30MB，移动端下载体验太差。
   */
  const wavEnabled = wavAllowedFor(activePlayMode === 'full' ? 'full' : 'short');

  const handleDownload = async (kind: 'mp3' | 'wav' | 'lyrics') => {
    if (!currentWork) return;
    if (currentWork.isSimulated || !currentWork.jobId) {
      setDownloadNote('演示作品没有真实音频文件可下载');
      window.setTimeout(() => setDownloadNote(''), 2400);
      return;
    }

    const variant = activePlayMode === 'full' ? 'full' : 'short';
    // 前端先拦一道：整曲 WAV 体积过大，直接引导用户改走 MP3 或切短歌版
    if (kind === 'wav' && !wavAllowedFor(variant)) {
      setDownloadNote(WAV_FULL_HINT);
      window.setTimeout(() => setDownloadNote(''), 3000);
      return;
    }

    const key = `${kind}:${variant}`;
    setDownloading(key);
    try {
      const url =
        kind === 'lyrics'
          ? buildDownloadUrl({ jobId: currentWork.jobId, index: currentWork.songIndex ?? 0, kind: 'lyrics' })
          : buildDownloadUrl({
              jobId: currentWork.jobId,
              index: currentWork.songIndex ?? 0,
              kind: 'audio',
              variant,
              format: kind,
            });
      const variantLabel = variant === 'short' ? '短歌版' : '完整版';
      const filename =
        kind === 'lyrics'
          ? `${currentWork.title}-歌词.txt`
          : `${currentWork.title}-${variantLabel}.${kind}`;
      const r = await downloadFile(url, filename);
      const what = kind === 'lyrics' ? '歌词' : kind.toUpperCase();
      setDownloadNote(
        r.ok ? `已下载 ${what}（${kind === 'lyrics' ? '完整歌词' : variantLabel}）` : `${what} 已在新标签页打开`
      );
    } catch {
      setDownloadNote('下载失败，请稍后重试');
    } finally {
      setDownloading(null);
      window.setTimeout(() => setDownloadNote(''), 2600);
    }
  };

  return (
    <div className="flex-1 flex flex-col justify-between p-5 pb-6">
      {/* Vinyl & Artwork Stage */}
      <div className="flex flex-col items-center pt-2">
        {/* Animated Vinyl Disc Container */}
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

        {/* Title, Badge & Meta */}
        <div className="text-center mt-3">
          <div className="inline-flex items-center gap-1 px-3 py-0.5 rounded-full bg-white text-[#636E72] text-[11px] font-medium border border-[#EEECE6] mb-1 shadow-2xs">
            <Music2 className="w-3 h-3 text-[#00B894]" />
            <span>{currentWork.styleName}</span>
            <span>·</span>
            <span>{currentWork.inputDescription}</span>
          </div>
          {currentWork.isSimulated && (
            <div className="mb-1.5 flex items-center justify-center">
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FFF6E5] text-[#8A5B00] text-[10px] font-medium border border-[#F0DCB0]">
                演示模式 · 后端未接入，本作品无真实音频（播放为合成音）
              </span>
            </div>
          )}
          <h2 className="text-xl font-light text-[#2D3436] tracking-tight">
            《<span className="font-semibold text-[#1A1A1A]">{currentWork.title}</span>》
          </h2>
          <p className="text-[11px] text-[#B2BEC3] mt-0.5">创作于 {currentWork.createdAt}</p>
          {/* ⚠️ 合规件：微信「深度合成 > AI创作」类目要求 AI 生成内容显著标注，勿删 */}
          <div className="mt-1.5 flex items-center justify-center">
            <AiGeneratedBadge size="md" />
          </div>
        </div>
      </div>

      {/* Audio Scrubber & Controls */}
      <div className="my-2 bg-white rounded-3xl p-4 border border-[#EEECE6] shadow-[0_20px_50px_rgba(0,0,0,0.02)]">
        {/* Version Switcher (短歌版 vs 完整版) */}
        <div className="grid grid-cols-2 gap-2 mb-3 bg-[#F0EFEC] p-1 rounded-2xl border border-[#EEECE6]">
          <button
            onClick={() => setActivePlayMode('short')}
            className={`py-1.5 px-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              activePlayMode === 'short'
                ? 'bg-white text-[#1A1A1A] shadow-xs'
                : 'text-[#636E72] hover:text-[#2D3436]'
            }`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF2D55]" />
            <span>短歌版 [{formatTime(shortSec)}]</span>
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
            <span>完整版 [{formatTime(fullSec)}]</span>
          </button>
        </div>

        {/* Timeline Slider */}
        <div className="flex items-center justify-between text-[11px] font-mono text-[#636E72] mb-1 px-1">
          <span>{formatTime(currentTime)}</span>
          <span className="flex items-center gap-1">
            {activePlayMode === 'short' ? (
              <span className="text-[10px] text-[#FF2D55] font-sans font-bold">短歌 · 便于传播</span>
            ) : (
              <span className="text-[10px] text-[#00B894] font-sans font-bold">完整歌 · 全曲</span>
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
              // 形如 [Verse] / [Chorus] / [Outro] 的段落标记单独渲染成小节标签
              const sectionOnly = /^\s*\[([^\]]+)\]\s*$/.exec(line);
              if (sectionOnly) {
                return (
                  <div
                    key={idx}
                    className="pt-1 text-[10px] font-semibold tracking-wide text-[#00B894] uppercase"
                  >
                    {sectionOnly[1]}
                  </div>
                );
              }
              const cleanText = line.replace(/\[[^\]]*\]/g, '').trim();
              const activeIdx = Math.min(
                Math.max(0, currentWork.lyrics.length - 1),
                Math.floor((currentTime / Math.max(1, duration)) * currentWork.lyrics.length)
              );
              return (
                <p
                  key={idx}
                  className={`transition-colors py-0.5 ${
                    idx === activeIdx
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
              {currentWork.analysisSummary && (
                <div className="mt-2.5 p-2.5 rounded-xl bg-[#F7FBF9] text-[11px] text-[#2D3436] border border-[#D7EFE3] leading-relaxed">
                  <span className="font-semibold text-[#00B894]">声音理解结果：</span>
                  {currentWork.analysisSummary}
                </div>
              )}
              {currentWork.promptTags && (
                <div className="mt-2 p-2.5 rounded-xl bg-[#F0EFEC] text-[11px] text-[#636E72] border border-[#EEECE6]">
                  <span className="font-semibold text-[#2D3436]">SUNO 风格标签：</span>
                  <span className="font-mono">{currentWork.promptTags}</span>
                </div>
              )}
              <div className="mt-2.5 p-2.5 rounded-xl bg-[#F0EFEC] text-[11px] text-[#636E72] border border-[#EEECE6]">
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
                  <span>制作专属 9:16 歌词短视频 MV</span>
                  <span className="px-1.5 py-0.2 bg-[#FF2D55] text-white text-[9px] rounded-full">高潮Demo</span>
                </div>
                <div className="text-[10px] text-[#A0AEC0]">用个人相册照片 · 署名微信昵称 · 毫秒合成</div>
              </div>
            </div>
            <span className="text-[10px] text-[#00B894] font-semibold">去制作 →</span>
          </button>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          {/* Share to Friend Card */}
          <button
            id="btn-share-song"
            onClick={onOpenShareModal}
            className="py-3 px-4 rounded-2xl bg-[#1A1A1A] hover:bg-black text-white font-medium text-xs shadow-[0_4px_16px_rgba(0,0,0,0.08)] flex items-center justify-center gap-1.5 transition-transform active:scale-95 cursor-pointer"
          >
            <Share2 className="w-4 h-4 text-[#00B894]" />
            <span>分享给微信好友</span>
          </button>

          {/* Export Story Poster / Video (P1) */}
          <button
            id="btn-export-story"
            onClick={onOpenExportPoster}
            className="py-3 px-4 rounded-2xl bg-[#F0EFEC] hover:bg-[#E0DED7] text-[#2D3436] font-medium text-xs border border-[#EEECE6] flex items-center justify-center gap-1.5 transition-transform active:scale-95 cursor-pointer"
          >
            <ImageIcon className="w-4 h-4 text-[#1A1A1A]" />
            <span>生成朋友圈物料</span>
          </button>
        </div>

        {/* Downloads: MP3 / WAV / 歌词（跟随当前版本切换） */}
        <div className="rounded-2xl border border-[#EEECE6] bg-[#FDFCFB] p-2.5">
          <div className="flex items-center justify-between px-0.5 mb-2">
            <span className="text-[11px] font-semibold text-[#2D3436]">下载</span>
            <span className="text-[10px] text-[#B2BEC3]">
              当前版本：{activePlayMode === 'short' ? `短歌版 ${formatTime(shortSec)}` : `完整版 ${formatTime(fullSec)}`}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <button
              id="btn-download-mp3"
              onClick={() => handleDownload('mp3')}
              disabled={downloading === `mp3:${activePlayMode}`}
              className="py-2.5 rounded-xl bg-[#1A1A1A] hover:bg-black text-white text-[11px] font-medium flex items-center justify-center gap-1.5 transition-transform active:scale-95 cursor-pointer disabled:opacity-60"
            >
              {downloading === `mp3:${activePlayMode}` ? (
                <Check className="w-3.5 h-3.5 text-[#00B894]" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>MP3</span>
            </button>
            <button
              id="btn-download-wav"
              onClick={() => handleDownload('wav')}
              disabled={!wavEnabled || downloading === `wav:${activePlayMode}`}
              title={wavEnabled ? '下载无损 WAV（短歌版）' : WAV_FULL_HINT}
              className={`py-2.5 rounded-xl text-[11px] font-medium border flex items-center justify-center gap-1.5 transition-transform active:scale-95 ${
                wavEnabled
                  ? 'bg-[#F0EFEC] hover:bg-[#E0DED7] text-[#2D3436] border-[#EEECE6] cursor-pointer disabled:opacity-60'
                  : 'bg-[#F7F6F3] text-[#C8CDD0] border-[#F0EFEA] cursor-not-allowed'
              }`}
            >
              {downloading === `wav:${activePlayMode}` ? (
                <Check className="w-3.5 h-3.5 text-[#00B894]" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>WAV</span>
            </button>
            <button
              id="btn-download-lyrics"
              onClick={() => handleDownload('lyrics')}
              disabled={downloading === 'lyrics:full'}
              className="py-2.5 rounded-xl bg-[#F0EFEC] hover:bg-[#E0DED7] text-[#2D3436] text-[11px] font-medium border border-[#EEECE6] flex items-center justify-center gap-1.5 transition-transform active:scale-95 cursor-pointer disabled:opacity-60"
            >
              {downloading === 'lyrics:full' ? (
                <Check className="w-3.5 h-3.5 text-[#00B894]" />
              ) : (
                <FileText className="w-3.5 h-3.5" />
              )}
              <span>歌词</span>
            </button>
          </div>
          {/* R11：整曲 WAV 约 30MB，移动端不友好 → 只给短歌版开放 */}
          {!wavEnabled && (
            <p className="mt-2 text-center text-[10px] text-[#B2BEC3] leading-relaxed">
              完整版约 30MB，WAV 仅对短歌版开放 · 切到短歌版即可下载无损
            </p>
          )}
          {downloadNote && (
            <p className="mt-2 text-center text-[10px] text-[#00B894] font-medium">{downloadNote}</p>
          )}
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

        {/* 内容安全：违法不良信息举报入口（深度合成类目硬要求，勿删） */}
        <ContentSafetyNotice
          workId={currentWork.id}
          jobId={currentWork.jobId}
          userId={appStore.getUser().id}
        />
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
