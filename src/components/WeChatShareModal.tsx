import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  Send,
  Image as ImageIcon,
  Copy,
  Check,
  Music2,
  Share2,
  Disc3,
  Play,
  Pause,
  Download,
  Flame,
  Clock,
  Sparkles,
  Video,
  FileText,
  Pencil,
} from 'lucide-react';
import { SongWork } from '../types';
import AiGeneratedBadge, { AI_GENERATED_TEXT_SHORT } from './AiGeneratedBadge';
import { appStore } from '../services/store';
import { audioEngine } from '../services/audioEngine';
import { copyText } from '../services/clipboard';
import {
  FULL_SONG_DEFAULT_SEC,
  SHORT_MAX_SEC,
  SHORT_MIN_SEC,
  WAV_FULL_HINT,
  buildDownloadUrl,
  downloadFile,
  wavAllowedFor,
} from '../services/api';

interface WeChatShareModalProps {
  isOpen: boolean;
  work: SongWork | null;
  onClose: () => void;
  onOpenExportPoster: () => void;
  onOpenMVMaker?: (work: SongWork) => void;
}

export const WeChatShareModal: React.FC<WeChatShareModalProps> = ({
  isOpen,
  work,
  onClose,
  onOpenExportPoster,
  onOpenMVMaker,
}) => {
  // 分享版本：'short' = 短歌版（60–90s，便于传播）｜'full' = 完整版（≈3 分钟）
  const [shareMode, setShareMode] = useState<'short' | 'full'>('short');
  const [downloadFormat, setDownloadFormat] = useState<'mp3' | 'wav'>('mp3');
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sharedToast, setSharedToast] = useState(false);
  const [downloadToast, setDownloadToast] = useState(false);
  const [downloadHint, setDownloadHint] = useState('');
  const [copyFallback, setCopyFallback] = useState('');

  // 歌名：默认用后端 AI 起的名字，用户可当场改成自己喜欢的
  const [titleDraft, setTitleDraft] = useState(work?.title || '');
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  useEffect(() => {
    setTitleDraft(work?.title || '');
    setIsEditingTitle(false);
  }, [work?.id, isOpen]);
  /** 当前生效的歌名（编辑中/已改则用草稿，否则用作品真实标题） */
  const displayTitle = (titleDraft || work?.title || '').trim();
  const commitTitle = () => {
    if (!work) return;
    const clean = titleDraft.replace(/\s+/g, ' ').trim().slice(0, 20);
    if (!clean || clean === work.title) {
      setTitleDraft(work.title || '');
      setIsEditingTitle(false);
      return;
    }
    setTitleDraft(clean);
    setIsEditingTitle(false);
    appStore.renameWork(work.id, clean);
  };

  /** R11：WAV 只对短歌版开放（整曲约 30MB）—— 一旦切到完整版就自动把格式退回 MP3 */
  const wavAllowed = wavAllowedFor(shareMode);
  useEffect(() => {
    if (!wavAllowed && downloadFormat === 'wav') setDownloadFormat('mp3');
  }, [wavAllowed, downloadFormat]);

  // Stop audio on modal unmount or close
  useEffect(() => {
    return () => {
      audioEngine.stopPlayback();
    };
  }, []);

  if (!isOpen || !work) return null;

  const fullSec = Math.round(work.durationMs / 1000) || FULL_SONG_DEFAULT_SEC;
  /** 短歌版时长：优先用后端裁好的真实片段时长，且不超过整曲 */
  const shortSec = Math.min(
    fullSec,
    work.shortDurationMs
      ? Math.round(work.shortDurationMs / 1000)
      : Math.min(
          SHORT_MAX_SEC,
          Math.max(SHORT_MIN_SEC, (work.chorusEndSec ?? 129) - (work.chorusStartSec ?? 54))
        )
  );
  const shortStart = work.shortStartSec ?? work.chorusStartSec ?? Math.round(fullSec * 0.3);
  /** 后端已裁好的独立短歌文件；没有时退到「在完整版里定位到副歌起播」 */
  const shortFileUrl = work.shortAudioUrl;

  /** 该作品是否有真实音频可下载（演示作品没有） */
  const canDownload = Boolean(work.jobId) && !work.isSimulated;

  const formatSec = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec < 10 ? '0' : ''}${sec}`;
  };

  const handleTogglePlayPreview = () => {
    if (isPlayingPreview) {
      audioEngine.stopPlayback();
      setIsPlayingPreview(false);
      return;
    }
    setIsPlayingPreview(true);
    if (shareMode === 'short') {
      const targetUrl = shortFileUrl || work.audioUrl;
      const seek = shortFileUrl ? 0 : shortStart;
      audioEngine.playSong(
        { audioUrl: targetUrl, styleKey: work.styleKey },
        shortSec,
        undefined,
        () => setIsPlayingPreview(false),
        seek
      );
    } else {
      audioEngine.playSong(
        { audioUrl: work.audioUrl, styleKey: work.styleKey },
        fullSec,
        undefined,
        () => setIsPlayingPreview(false),
        0
      );
    }
  };

  const handleSwitchMode = (mode: 'short' | 'full') => {
    setShareMode(mode);
    if (isPlayingPreview) {
      audioEngine.stopPlayback();
      setIsPlayingPreview(false);
    }
  };

  const handleCopyLink = async () => {
    const isShort = shareMode === 'short';
    // ⚠️ 合规件：分享文案会脱离小程序外流（微信/小红书），必须自带 AI 生成标注
    const aiTag = `（${AI_GENERATED_TEXT_SHORT}）`;
    const text = isShort
      ? `🔥 听听我用AI制作的《${displayTitle}》短歌版[${formatSec(shortSec)}]！副歌一秒抓耳～${aiTag}`
      : `🎵 听听我用随手录的声音AI写成的完整歌曲《${displayTitle}》[${formatSec(fullSec)}]！点击试听专属旋律～${aiTag}`;
    const ok = await copyText(text);
    setCopied(ok);
    setCopyFallback(ok ? '' : text);
    appStore.incrementShareCount(work.id);
    setTimeout(() => {
      setCopied(false);
    }, 2600);
  };

  const handleShareToFriends = () => {
    appStore.incrementShareCount(work.id);
    setSharedToast(true);
    setTimeout(() => {
      setSharedToast(false);
      onClose();
    }, 1800);
  };

  /** 下载音频：走后端 /api/download（按需转 MP3 / WAV），跟随当前分享版本 */
  const handleDownloadAudio = async () => {
    const variantLabel = shareMode === 'short' ? '短歌版' : '完整版';
    // R11：整曲 WAV 约 30MB，前端先拦一道并引导改走 MP3
    if (downloadFormat === 'wav' && !wavAllowed) {
      setDownloadFormat('mp3');
      setDownloadHint(`${WAV_FULL_HINT}，已为你切回 MP3`);
      setDownloadToast(true);
      setTimeout(() => setDownloadToast(false), 2400);
      return;
    }
    if (!canDownload || !work.jobId) {
      setDownloadHint('演示作品没有真实音频文件可下载');
    } else {
      const url = buildDownloadUrl({
        jobId: work.jobId,
        index: work.songIndex ?? 0,
        kind: 'audio',
        variant: shareMode,
        format: downloadFormat,
      });
      const r = await downloadFile(url, `${displayTitle || 'hum2song'}-${variantLabel}.${downloadFormat}`);
      setDownloadHint(
        r.ok
          ? `已下载 ${variantLabel} ${downloadFormat.toUpperCase()}`
          : `${variantLabel} 已在新标签页打开，可右键另存`
      );
    }
    setDownloadToast(true);
    setTimeout(() => setDownloadToast(false), 2200);
  };

  /** 下载完整歌词（.txt） */
  const handleDownloadLyrics = async () => {
    if (!canDownload || !work.jobId) {
      setDownloadHint('演示作品没有歌词文件可下载');
    } else {
      const url = buildDownloadUrl({
        jobId: work.jobId,
        index: work.songIndex ?? 0,
        kind: 'lyrics',
      });
      const r = await downloadFile(url, `${displayTitle || 'hum2song'}-歌词.txt`);
      setDownloadHint(r.ok ? '已下载完整歌词' : '歌词已在新标签页打开');
    }
    setDownloadToast(true);
    setTimeout(() => setDownloadToast(false), 2200);
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => {
            audioEngine.stopPlayback();
            setIsPlayingPreview(false);
            onClose();
          }}
          className="absolute inset-0 bg-black/60 backdrop-blur-xs"
        />

        {/* Modal Container */}
        <motion.div
          initial={{ y: '100%' }}
          animate={{ y: 0 }}
          exit={{ y: '100%' }}
          transition={{ type: 'spring', damping: 26, stiffness: 280 }}
          className="relative w-full max-w-sm bg-white rounded-t-3xl sm:rounded-3xl shadow-[0_20px_50px_rgba(0,0,0,0.15)] overflow-hidden z-10 text-[#2D3436] border border-[#EEECE6]"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-5 pt-4 pb-2 border-b border-[#F0EFEA]">
            <h3 className="font-bold text-sm text-[#2D3436] flex items-center gap-1.5">
              <Share2 className="w-4 h-4 text-[#00B894]" />
              分享与下载这首歌
            </h3>
            <button
              aria-label="关闭"
              onClick={() => {
                audioEngine.stopPlayback();
                setIsPlayingPreview(false);
                onClose();
              }}
              className="p-1.5 text-[#B2BEC3] hover:text-[#2D3436] rounded-full hover:bg-[#F0EFEC] transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="p-5">
            {/* Song Mini Preview Card */}
            <div className="flex items-center gap-3 p-3 rounded-2xl bg-[#FDFCFB] border border-[#EEECE6] mb-3">
              <div className="relative w-13 h-13 rounded-xl overflow-hidden shrink-0 shadow-2xs">
                <img
                  src={work.coverUrl}
                  alt={work.title}
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
                <div className="absolute inset-0 bg-black/20 flex items-center justify-center">
                  <Disc3 className="w-6 h-6 text-white/90 animate-spin-slow" />
                </div>
              </div>
              <div className="flex-1 min-w-0">
                {isEditingTitle ? (
                  <div className="flex items-center gap-1">
                    <input
                      id="input-share-title"
                      autoFocus
                      value={titleDraft}
                      maxLength={20}
                      placeholder="给这首歌起个名字"
                      onChange={(e) => setTitleDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitTitle();
                        if (e.key === 'Escape') {
                          setTitleDraft(work.title || '');
                          setIsEditingTitle(false);
                        }
                      }}
                      className="min-w-0 flex-1 text-sm font-bold text-[#2D3436] bg-white border border-[#00B894] rounded-md px-1.5 py-0.5 outline-none"
                    />
                    <button
                      onClick={commitTitle}
                      className="shrink-0 p-1 rounded-md bg-[#00B894] text-white cursor-pointer active:scale-95 transition-transform"
                      title="保存歌名"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1 min-w-0">
                    <h4 className="font-bold text-sm text-[#2D3436] truncate">{displayTitle}</h4>
                    <button
                      id="btn-share-edit-title"
                      onClick={() => setIsEditingTitle(true)}
                      className="shrink-0 p-0.5 text-[#B2BEC3] hover:text-[#00B894] cursor-pointer transition-colors"
                      title="修改歌名"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                  </div>
                )}
                <p className="text-[11px] text-[#636E72] mt-0.5 flex items-center gap-1">
                  <Music2 className="w-3 h-3 text-[#00B894]" />
                  <span>{work.styleName}</span> · <span>来自“{work.inputDescription}”</span>
                </p>
                {/* ⚠️ 合规件：分享页是外人最先看到的一屏，标注必须显著 */}
                <div className="mt-1">
                  <AiGeneratedBadge size="sm" testId="share-ai-badge" />
                </div>
              </div>
            </div>

            {/* Version Selection Strategy (短歌版 VS 完整版) */}
            <div className="mb-4">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#636E72] mb-1.5 px-0.5">
                <span>选择输出版本：</span>
                <span className="text-[#00B894] flex items-center gap-0.5 font-bold">
                  <Sparkles className="w-3 h-3" />
                  短歌由完整歌本地裁剪，不额外消耗
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {/* 1. Short cut (短歌版 - 推荐分享) */}
                <button
                  onClick={() => handleSwitchMode('short')}
                  className={`p-3 rounded-2xl border text-left transition-all cursor-pointer relative ${
                    shareMode === 'short'
                      ? 'bg-[#F0FDF4] border-[#00B894] shadow-xs'
                      : 'bg-[#FDFCFB] border-[#EEECE6] hover:bg-[#F0EFEC]'
                  }`}
                >
                  {/* Recommended Badge */}
                  <span className="absolute -top-2 right-2 px-1.5 py-0.5 bg-[#FF2D55] text-white text-[9px] font-extrabold rounded-full shadow-2xs">
                    推荐分享
                  </span>
                  <div className="flex items-center gap-1.5 mb-1">
                    <Flame className={`w-3.5 h-3.5 ${shareMode === 'short' ? 'text-[#FF2D55]' : 'text-[#636E72]'}`} />
                    <span className="font-bold text-xs text-[#2D3436]">短歌版</span>
                  </div>
                  <div className="text-[11px] font-mono text-[#00B894] font-semibold">
                    {formatSec(shortSec)} (副歌精华)
                  </div>
                  <p className="text-[10px] text-[#839197] mt-1 leading-tight">
                    适合朋友圈/群聊快速体验
                  </p>
                </button>

                {/* 2. Full song (完整版) */}
                <button
                  onClick={() => handleSwitchMode('full')}
                  className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                    shareMode === 'full'
                      ? 'bg-[#F0FDF4] border-[#00B894] shadow-xs'
                      : 'bg-[#FDFCFB] border-[#EEECE6] hover:bg-[#F0EFEC]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 mb-1">
                    <Clock className={`w-3.5 h-3.5 ${shareMode === 'full' ? 'text-[#00B894]' : 'text-[#636E72]'}`} />
                    <span className="font-bold text-xs text-[#2D3436]">完整版</span>
                  </div>
                  <div className="text-[11px] font-mono text-[#2D3436] font-semibold">
                    {formatSec(fullSec)} (全曲结构)
                  </div>
                  <p className="text-[10px] text-[#839197] mt-1 leading-tight">
                    个人独享、收藏与商用
                  </p>
                </button>
              </div>

              {/* In-modal Audition Quick Player */}
              <div className="mt-2.5 flex items-center justify-between px-3 py-2 rounded-xl bg-[#F0EFEC] border border-[#EEECE6]">
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleTogglePlayPreview}
                    className="w-7 h-7 rounded-full bg-[#1A1A1A] text-white flex items-center justify-center shadow-xs cursor-pointer active:scale-90 transition-transform"
                    title="试听所选版本"
                  >
                    {isPlayingPreview ? (
                      <Pause className="w-3.5 h-3.5 fill-white" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                    )}
                  </button>
                  <span className="text-xs font-medium text-[#2D3436]">
                    {isPlayingPreview ? '正在试听所选版本…' : '试听所选版本音频'}
                  </span>
                </div>
                <span className="text-[11px] font-mono text-[#636E72] font-semibold">
                  {shareMode === 'short' ? formatSec(shortSec) : formatSec(fullSec)}
                </span>
              </div>
            </div>

            {/* Exclusive Feature: 9:16 Custom Photo MV Maker Promo Banner */}
            {onOpenMVMaker && (
              <div className="mb-4">
                <button
                  id="btn-share-modal-open-mv"
                  onClick={() => {
                    audioEngine.stopPlayback();
                    setIsPlayingPreview(false);
                    onClose();
                    onOpenMVMaker(work);
                  }}
                  className="w-full p-3 rounded-2xl bg-gradient-to-r from-[#1A1A1A] to-[#2E3440] text-white flex items-center justify-between shadow-xs hover:shadow-md transition-all cursor-pointer group border border-white/10"
                >
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-[#00B894] text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform">
                      <Video className="w-4 h-4" />
                    </div>
                    <div className="text-left">
                      <div className="text-xs font-bold flex items-center gap-1.5">
                        <span>进阶：制作 9:16 专属歌词 MV</span>
                        <span className="px-1.5 py-0.2 bg-[#FF2D55] text-white text-[9px] rounded-full">相册自选</span>
                      </div>
                      <p className="text-[10px] text-[#A0AEC0] mt-0.5">
                        自选相册照片 · 动效歌词 · 署名微信昵称
                      </p>
                    </div>
                  </div>
                  <span className="text-xs text-[#00B894] font-bold">去制作 →</span>
                </button>
              </div>
            )}

            {/* Download options: format toggle + lyrics */}
            <div className="mb-3 p-3 rounded-2xl bg-[#FDFCFB] border border-[#EEECE6]">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-semibold text-[#636E72]">
                  音频下载格式
                </span>
                <div className="flex gap-1.5">
                  {(['mp3', 'wav'] as const).map((fmt) => {
                    // R11：WAV 只对短歌版开放，完整版下置灰
                    const disabled = fmt === 'wav' && !wavAllowed;
                    return (
                      <button
                        key={fmt}
                        id={`btn-share-format-${fmt}`}
                        onClick={() => {
                          if (!disabled) setDownloadFormat(fmt);
                        }}
                        disabled={disabled}
                        title={disabled ? WAV_FULL_HINT : `下载 ${fmt.toUpperCase()}`}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                          disabled
                            ? 'bg-[#F7F6F3] text-[#C8CDD0] cursor-not-allowed'
                            : downloadFormat === fmt
                              ? 'bg-[#1A1A1A] text-white cursor-pointer'
                              : 'bg-[#F0EFEC] text-[#636E72] hover:bg-[#E0DED7] cursor-pointer'
                        }`}
                      >
                        {fmt.toUpperCase()}
                      </button>
                    );
                  })}
                </div>
              </div>
              {!wavAllowed && (
                <p className="mb-2 text-[10px] text-[#B2BEC3] leading-relaxed">
                  完整版约 30MB，WAV 仅对短歌版开放 · 切到短歌版即可下载无损
                </p>
              )}
              <button
                id="btn-share-download-lyrics"
                onClick={handleDownloadLyrics}
                className="w-full py-2 rounded-xl bg-[#F0EFEC] hover:bg-[#E0DED7] text-[#2D3436] text-[11px] font-medium border border-[#EEECE6] flex items-center justify-center gap-1.5 transition-transform active:scale-95 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>下载完整歌词（.txt）</span>
              </button>
            </div>

            {/* Share Targets Grid */}
            <div className="grid grid-cols-4 gap-2">
              {/* 1. Share to WeChat Friends */}
              <button
                id="btn-share-wechat-friend"
                onClick={handleShareToFriends}
                className="flex flex-col items-center justify-center p-2.5 rounded-2xl bg-[#FDFCFB] hover:bg-[#F0EFEC] border border-[#EEECE6] hover:border-[#1A1A1A] active:scale-95 transition-all cursor-pointer group"
              >
                <div className="w-10 h-10 rounded-full bg-[#1A1A1A] text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform">
                  <Send className="w-4 h-4 ml-0.5 text-[#00B894]" />
                </div>
                <span className="mt-1.5 text-[11px] font-bold text-[#2D3436]">微信好友</span>
                <span className="text-[9px] text-[#B2BEC3]">
                  {shareMode === 'short' ? '短歌卡片' : '完整卡片'}
                </span>
              </button>

              {/* 2. Export Video / Poster */}
              <button
                id="btn-share-export-poster"
                onClick={() => {
                  audioEngine.stopPlayback();
                  setIsPlayingPreview(false);
                  onClose();
                  onOpenExportPoster();
                }}
                className="flex flex-col items-center justify-center p-2.5 rounded-2xl bg-[#FDFCFB] hover:bg-[#F0EFEC] border border-[#EEECE6] hover:border-[#1A1A1A] active:scale-95 transition-all cursor-pointer group"
              >
                <div className="w-10 h-10 rounded-full bg-[#1A1A1A] text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform">
                  <ImageIcon className="w-4 h-4 text-white" />
                </div>
                <span className="mt-1.5 text-[11px] font-bold text-[#2D3436]">朋友圈海报</span>
                <span className="text-[9px] text-[#B2BEC3]">9:16 精美图</span>
              </button>

              {/* 3. Direct Download Audio File */}
              <button
                id="btn-share-download-audio"
                onClick={handleDownloadAudio}
                className="flex flex-col items-center justify-center p-2.5 rounded-2xl bg-[#FDFCFB] hover:bg-[#F0EFEC] border border-[#EEECE6] hover:border-[#1A1A1A] active:scale-95 transition-all cursor-pointer group"
              >
                <div className="w-10 h-10 rounded-full bg-[#F0EFEC] text-[#2D3436] flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform border border-[#EEECE6]">
                  {downloadToast ? <Check className="w-4 h-4 text-[#00B894]" /> : <Download className="w-4 h-4 text-[#2D3436]" />}
                </div>
                <span className="mt-1.5 text-[11px] font-bold text-[#2D3436]">
                  {downloadToast ? '已下载' : '下载音频'}
                </span>
                <span className="text-[9px] text-[#B2BEC3]">
                  {downloadFormat.toUpperCase()}({shareMode === 'short' ? '短歌' : '完整'})
                </span>
              </button>

              {/* 4. Copy Link */}
              <button
                id="btn-share-copy-link"
                onClick={handleCopyLink}
                className="flex flex-col items-center justify-center p-2.5 rounded-2xl bg-[#FDFCFB] hover:bg-[#F0EFEC] border border-[#EEECE6] hover:border-[#1A1A1A] active:scale-95 transition-all cursor-pointer group"
              >
                <div className="w-10 h-10 rounded-full bg-[#F0EFEC] text-[#2D3436] flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform border border-[#EEECE6]">
                  {copied ? <Check className="w-4 h-4 text-[#00B894]" /> : <Copy className="w-4 h-4" />}
                </div>
                <span className="mt-1.5 text-[11px] font-bold text-[#2D3436]">
                  {copied ? '已复制' : '复制口令'}
                </span>
                <span className="text-[9px] text-[#B2BEC3]">文案链接</span>
              </button>
            </div>

            {sharedToast && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="mt-3 p-2.5 bg-[#F0EFEC] border border-[#EEECE6] rounded-xl text-center text-xs font-medium text-[#2D3436]"
              >
                🎉 已发送至微信聊天！默认以【{shareMode === 'short' ? `短歌版 ${formatSec(shortSec)}` : `完整版 ${formatSec(fullSec)}`}】分享。
              </motion.div>
            )}

            {downloadToast && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="mt-3 p-2.5 bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl text-center text-xs font-medium text-[#065F46]"
              >
                📥 {downloadHint || `已下载【${shareMode === 'short' ? `短歌版 (${formatSec(shortSec)})` : `完整版 (${formatSec(fullSec)})`}】${downloadFormat.toUpperCase()} 音频文件`}
              </motion.div>
            )}

            {copyFallback && (
              <div className="mt-3 p-2.5 bg-[#F0EFEC] border border-[#EEECE6] rounded-xl">
                <p className="text-[11px] font-medium text-[#2D3436] mb-1.5">
                  自动复制受限，长按下方文案选中复制：
                </p>
                <textarea
                  readOnly
                  value={copyFallback}
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full h-16 text-[11px] leading-relaxed text-[#2D3436] bg-white rounded-lg p-2 border border-[#E0DED7] resize-none select-text"
                />
              </div>
            )}

            <div className="mt-3 pt-2.5 border-t border-[#F0EFEA] text-center">
              <p className="text-[11px] text-[#B2BEC3]">
                私密创作保障 · 一次生成即含完整版与短歌版 · MP3 / 歌词全版本可下 · WAV 限短歌版
              </p>
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
