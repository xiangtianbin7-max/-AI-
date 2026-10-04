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
} from 'lucide-react';
import { SongWork } from '../types';
import { appStore } from '../services/store';
import { audioEngine } from '../services/audioEngine';

interface WeChatShareModalProps {
  isOpen: boolean;
  work: SongWork | null;
  onClose: () => void;
  onOpenExportPoster: () => void;
  onOpenMVMaker?: (work: SongWork) => void;
  onOpenAudioExport?: (work: SongWork) => void;
}

export const WeChatShareModal: React.FC<WeChatShareModalProps> = ({
  isOpen,
  work,
  onClose,
  onOpenExportPoster,
  onOpenMVMaker,
  onOpenAudioExport,
}) => {
  // Mode selection: 'chorus' (default 25s Demo for rapid sharing) or 'full' (1:08 complete song)
  const [shareMode, setShareMode] = useState<'chorus' | 'full'>('chorus');
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sharedToast, setSharedToast] = useState(false);
  const [downloadToast, setDownloadToast] = useState(false);

  // Stop audio on modal unmount or close
  useEffect(() => {
    return () => {
      audioEngine.stopPlayback();
    };
  }, []);

  if (!isOpen || !work) return null;

  const fullSec = Math.round(work.durationMs / 1000) || 68;
  const chorusStart = work.chorusStartSec ?? 16;
  const chorusEnd = work.chorusEndSec ?? (chorusStart + 25);
  const chorusSec = Math.min(30, Math.max(15, chorusEnd - chorusStart));

  const formatSec = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec < 10 ? '0' : ''}${sec}`;
  };

  const handleTogglePlayPreview = () => {
    if (isPlayingPreview) {
      audioEngine.stopPlayback();
      setIsPlayingPreview(false);
    } else {
      setIsPlayingPreview(true);
      if (shareMode === 'chorus') {
        // Start from chorus start point and play for chorusSec
        audioEngine.playSong(
          work.styleKey,
          chorusSec,
          undefined,
          () => setIsPlayingPreview(false),
          chorusStart
        );
      } else {
        // Play full song from 0
        audioEngine.playSong(
          work.styleKey,
          fullSec,
          undefined,
          () => setIsPlayingPreview(false),
          0
        );
      }
    }
  };

  const handleSwitchMode = (mode: 'chorus' | 'full') => {
    setShareMode(mode);
    if (isPlayingPreview) {
      audioEngine.stopPlayback();
      setIsPlayingPreview(false);
    }
  };

  const handleCopyLink = () => {
    const isChorus = shareMode === 'chorus';
    const text = isChorus
      ? `🔥 听听我用AI制作的《${work.title}》高潮片段[0:${chorusSec}]！副歌一秒抓耳～`
      : `🎵 听听我用随手录的声音AI写成的完整歌曲《${work.title}》[${formatSec(fullSec)}]！点击试听专属旋律～`;
    navigator.clipboard.writeText(text);
    setCopied(true);
    appStore.incrementShareCount(work.id);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleShareToFriends = () => {
    appStore.incrementShareCount(work.id);
    setSharedToast(true);
    setTimeout(() => {
      setSharedToast(false);
      onClose();
    }, 1800);
  };

  const handleDownloadAudio = () => {
    if (onOpenAudioExport) {
      audioEngine.stopPlayback();
      setIsPlayingPreview(false);
      onClose();
      onOpenAudioExport(work);
      return;
    }
    setDownloadToast(true);
    setTimeout(() => {
      setDownloadToast(false);
    }, 2200);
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
                <h4 className="font-bold text-sm text-[#2D3436] truncate">{work.title}</h4>
                <p className="text-[11px] text-[#636E72] mt-0.5 flex items-center gap-1">
                  <Music2 className="w-3 h-3 text-[#00B894]" />
                  <span>{work.styleName}</span> · <span>来自“{work.inputDescription}”</span>
                </p>
              </div>
            </div>

            {/* Version Selection Strategy (高潮版 VS 完整版) */}
            <div className="mb-4">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#636E72] mb-1.5 px-0.5">
                <span>选择输出版本：</span>
                <span className="text-[#00B894] flex items-center gap-0.5 font-bold">
                  <Sparkles className="w-3 h-3" />
                  智能副歌标记定位
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {/* 1. Chorus Demo (高潮版 - 推荐) */}
                <button
                  onClick={() => handleSwitchMode('chorus')}
                  className={`p-3 rounded-2xl border text-left transition-all cursor-pointer relative ${
                    shareMode === 'chorus'
                      ? 'bg-[#F0FDF4] border-[#00B894] shadow-xs'
                      : 'bg-[#FDFCFB] border-[#EEECE6] hover:bg-[#F0EFEC]'
                  }`}
                >
                  {/* Recommended Badge */}
                  <span className="absolute -top-2 right-2 px-1.5 py-0.5 bg-[#FF2D55] text-white text-[9px] font-extrabold rounded-full shadow-2xs">
                    推荐分享
                  </span>
                  <div className="flex items-center gap-1.5 mb-1">
                    <Flame className={`w-3.5 h-3.5 ${shareMode === 'chorus' ? 'text-[#FF2D55]' : 'text-[#636E72]'}`} />
                    <span className="font-bold text-xs text-[#2D3436]">高潮版 Demo</span>
                  </div>
                  <div className="text-[11px] font-mono text-[#00B894] font-semibold">
                    0:{chorusSec < 10 ? '0' : ''}{chorusSec} (副歌精华)
                  </div>
                  <p className="text-[10px] text-[#839197] mt-1 leading-tight">
                    适合朋友圈/群聊快速体验
                  </p>
                </button>

                {/* 2. Full Short Song (完整版) */}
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
                    <span className="font-bold text-xs text-[#2D3436]">完整短歌</span>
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
                  {shareMode === 'chorus' ? `0:${chorusSec}` : formatSec(fullSec)}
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
                  {shareMode === 'chorus' ? '高潮卡片' : '完整卡片'}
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
                  {shareMode === 'chorus' ? 'MP3(高潮)' : 'MP3(完整)'}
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
                🎉 已发送至微信聊天！默认以【{shareMode === 'chorus' ? '25秒高潮版' : '完整版'}】分享。
              </motion.div>
            )}

            {downloadToast && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="mt-3 p-2.5 bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl text-center text-xs font-medium text-[#065F46]"
              >
                📥 已模拟下载【{shareMode === 'chorus' ? `高潮版 Demo (0:${chorusSec})` : `完整短歌 (${formatSec(fullSec)})`}】音频文件 (无损 MP3)！
              </motion.div>
            )}

            <div className="mt-3 pt-2.5 border-t border-[#F0EFEA] text-center">
              <p className="text-[11px] text-[#B2BEC3]">
                私密创作保障 · 自动截取高潮副歌 · 支持随时切换完整版
              </p>
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
