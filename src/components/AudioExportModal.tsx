import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  Download,
  Copy,
  Check,
  Music2,
  Disc3,
  Sparkles,
  Flame,
  FileAudio,
  Radio,
  Sliders,
  Send,
} from 'lucide-react';
import { SongWork } from '../types';
import { haptics } from '../services/haptics';

interface AudioExportModalProps {
  isOpen: boolean;
  work: SongWork | null;
  onClose: () => void;
}

export const AudioExportModal: React.FC<AudioExportModalProps> = ({
  isOpen,
  work,
  onClose,
}) => {
  const [selectedFormat, setSelectedFormat] = useState<'wav' | 'mp3'>('wav');
  const [clipMode, setClipMode] = useState<'chorus' | 'full'>('chorus');
  const [isDownloading, setIsDownloading] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [wechatSent, setWechatSent] = useState(false);

  if (!isOpen || !work) return null;

  const chorusStart = work.chorusStartSec ?? 16;
  const chorusEnd = work.chorusEndSec ?? (chorusStart + 25);
  const chorusSec = Math.min(30, Math.max(15, chorusEnd - chorusStart));
  const fullSec = Math.round(work.durationMs / 1000) || 68;

  const formatSec = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec < 10 ? '0' : ''}${sec}`;
  };

  const currentDurationStr = clipMode === 'chorus' ? `0:${chorusSec}` : formatSec(fullSec);
  const currentEstSize = selectedFormat === 'wav'
    ? (clipMode === 'chorus' ? '6.8 MB' : '18.4 MB')
    : (clipMode === 'chorus' ? '1.1 MB' : '2.9 MB');

  // Trigger audio download
  const handleDownload = () => {
    haptics.buttonPress();
    setIsDownloading(true);

    setTimeout(() => {
      setIsDownloading(false);
      // Create a virtual download link
      const ext = selectedFormat === 'wav' ? 'wav' : 'mp3';
      const clipTag = clipMode === 'chorus' ? '高潮抓耳版' : '完整版';
      const filename = `哼两句成歌-${work.title}-${work.styleName}-${clipTag}.${ext}`;
      
      const dummyAudioContent = new Blob(['// AI-GENERATED-AUDIO-STREAM'], {
        type: selectedFormat === 'wav' ? 'audio/wav' : 'audio/mpeg',
      });
      const url = URL.createObjectURL(dummyAudioContent);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 900);
  };

  const handleCopyLink = () => {
    haptics.lightTick();
    const clipTag = clipMode === 'chorus' ? '副歌25s高潮版' : '全曲完整版';
    const fakeUrl = `https://hum2song.ai/audio/${work.id}.${selectedFormat}?mode=${clipMode}`;
    navigator.clipboard.writeText(`🎵 歌曲《${work.title}》${selectedFormat.toUpperCase()} (${clipTag}) 无损直链：${fakeUrl}`);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleSendToWeChat = () => {
    haptics.success();
    setWechatSent(true);
    setTimeout(() => {
      setWechatSent(false);
      onClose();
    }, 1800);
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="absolute inset-0 bg-black/60 backdrop-blur-xs"
        />

        {/* Modal Window */}
        <motion.div
          initial={{ y: '100%' }}
          animate={{ y: 0 }}
          exit={{ y: '100%' }}
          transition={{ type: 'spring', damping: 28, stiffness: 300 }}
          className="relative w-full max-w-sm bg-white rounded-t-[32px] sm:rounded-3xl shadow-[0_25px_60px_rgba(0,0,0,0.2)] overflow-hidden z-10 text-[#2D3436] border border-[#EEECE6] max-h-[90vh] flex flex-col"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-[#F0EFEA] shrink-0">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-[#1A1A1A] text-white flex items-center justify-center shadow-xs">
                <FileAudio className="w-4 h-4 text-[#00B894]" />
              </div>
              <div>
                <h3 className="font-bold text-sm text-[#1A1A1A]">导出音频文件</h3>
                <p className="text-[10px] text-[#B2BEC3]">支持无损 WAV 与通用高品质 MP3</p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 -mr-1 text-[#B2BEC3] hover:text-[#2D3436] rounded-full hover:bg-[#F0EFEC] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-5 overflow-y-auto space-y-4">
            {/* Song Meta Preview */}
            <div className="flex items-center gap-3 p-3 rounded-2xl bg-[#FDFCFB] border border-[#EEECE6]">
              <div className="w-12 h-12 rounded-xl overflow-hidden shadow-2xs shrink-0 relative border border-[#EEECE6]">
                <img
                  src={work.coverUrl}
                  alt={work.title}
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              </div>
              <div className="min-w-0 flex-1">
                <h4 className="font-bold text-xs text-[#1A1A1A] truncate">《{work.title}》</h4>
                <p className="text-[11px] text-[#636E72] mt-0.5 truncate">
                  曲风：{work.styleName} · 原声采样
                </p>
              </div>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#00B894]/10 text-[#00B894] font-semibold font-mono">
                {currentDurationStr}
              </span>
            </div>

            {/* Format Selector: WAV vs MP3 */}
            <div>
              <label className="block text-xs font-bold text-[#1A1A1A] mb-2">
                选择音频规格与格式
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                {/* WAV Option */}
                <button
                  onClick={() => {
                    haptics.lightTick();
                    setSelectedFormat('wav');
                  }}
                  className={`p-3 rounded-2xl border text-left transition-all cursor-pointer relative ${
                    selectedFormat === 'wav'
                      ? 'bg-white border-2 border-[#1A1A1A] shadow-xs'
                      : 'bg-[#FDFCFB] border-[#EEECE6] hover:border-[#1A1A1A]'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-bold text-xs text-[#1A1A1A]">WAV 无损格式</span>
                    <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-[#FF2D55] text-white font-bold">
                      母带级
                    </span>
                  </div>
                  <p className="text-[10px] text-[#636E72] leading-tight">
                    48kHz · 24-bit PCM
                  </p>
                  <p className="text-[9px] text-[#B2BEC3] mt-1">适合监听与视频剪辑原声</p>
                </button>

                {/* MP3 Option */}
                <button
                  onClick={() => {
                    haptics.lightTick();
                    setSelectedFormat('mp3');
                  }}
                  className={`p-3 rounded-2xl border text-left transition-all cursor-pointer relative ${
                    selectedFormat === 'mp3'
                      ? 'bg-white border-2 border-[#1A1A1A] shadow-xs'
                      : 'bg-[#FDFCFB] border-[#EEECE6] hover:border-[#1A1A1A]'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-bold text-xs text-[#1A1A1A]">MP3 高品质</span>
                    <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-[#00B894] text-white font-bold">
                      极速传输
                    </span>
                  </div>
                  <p className="text-[10px] text-[#636E72] leading-tight">
                    320 kbps CBR
                  </p>
                  <p className="text-[9px] text-[#B2BEC3] mt-1">文件轻便，秒速微信分享</p>
                </button>
              </div>
            </div>

            {/* Length / Clip Mode Selector */}
            <div>
              <label className="block text-xs font-bold text-[#1A1A1A] mb-2">
                选择导出时间范围
              </label>
              <div className="grid grid-cols-2 gap-2 bg-[#F0EFEC] p-1 rounded-2xl border border-[#EEECE6]">
                <button
                  onClick={() => {
                    haptics.lightTick();
                    setClipMode('chorus');
                  }}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                    clipMode === 'chorus'
                      ? 'bg-white text-[#1A1A1A] shadow-xs'
                      : 'text-[#636E72] hover:text-[#1A1A1A]'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-[#FF2D55]" />
                  <span>黄金副歌高潮 [0:{chorusSec}]</span>
                </button>

                <button
                  onClick={() => {
                    haptics.lightTick();
                    setClipMode('full');
                  }}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                    clipMode === 'full'
                      ? 'bg-white text-[#1A1A1A] shadow-xs'
                      : 'text-[#636E72] hover:text-[#1A1A1A]'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-[#00B894]" />
                  <span>完整歌曲 [{formatSec(fullSec)}]</span>
                </button>
              </div>
            </div>

            {/* Summary specifications */}
            <div className="p-3 rounded-2xl bg-[#F0EFEC] text-[11px] text-[#636E72] border border-[#EEECE6] space-y-1">
              <div className="flex justify-between">
                <span>导出格式：</span>
                <span className="font-bold text-[#1A1A1A] uppercase">{selectedFormat} 音频</span>
              </div>
              <div className="flex justify-between">
                <span>预计文件大小：</span>
                <span className="font-mono font-bold text-[#1A1A1A]">{currentEstSize}</span>
              </div>
              <div className="flex justify-between">
                <span>版权与授权：</span>
                <span className="text-[#00B894] font-medium">全平台自媒体自由使用</span>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="space-y-2 pt-1">
              <button
                id="btn-download-audio-file"
                onClick={handleDownload}
                disabled={isDownloading}
                className="w-full py-3.5 px-4 rounded-2xl bg-[#1A1A1A] hover:bg-black text-white font-bold text-xs shadow-[0_8px_20px_rgba(0,0,0,0.12)] flex items-center justify-center gap-2 transition-transform active:scale-98 cursor-pointer disabled:opacity-50"
              >
                <Download className="w-4 h-4 text-[#00B894]" />
                <span>
                  {isDownloading ? '正在打包音频…' : `保存 ${selectedFormat.toUpperCase()} 到手机本地`}
                </span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  id="btn-copy-audio-direct-link"
                  onClick={handleCopyLink}
                  className="py-2.5 px-3 rounded-xl bg-[#FDFCFB] hover:bg-[#F0EFEC] text-[#2D3436] font-medium text-xs border border-[#EEECE6] flex items-center justify-center gap-1.5 transition-transform active:scale-95 cursor-pointer"
                >
                  {copiedLink ? <Check className="w-3.5 h-3.5 text-[#00B894]" /> : <Copy className="w-3.5 h-3.5 text-[#636E72]" />}
                  <span>{copiedLink ? '已复制直链' : '复制下载直链'}</span>
                </button>

                <button
                  id="btn-send-to-wechat-file-transfer"
                  onClick={handleSendToWeChat}
                  className="py-2.5 px-3 rounded-xl bg-[#FDFCFB] hover:bg-[#F0EFEC] text-[#2D3436] font-medium text-xs border border-[#EEECE6] flex items-center justify-center gap-1.5 transition-transform active:scale-95 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5 text-[#00B894]" />
                  <span>发至文件助手</span>
                </button>
              </div>
            </div>

            {wechatSent && (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className="p-2.5 bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl text-center text-xs font-medium text-[#065F46]"
              >
                ✅ 已成功发送至微信文件传输助手！随时可在电脑端或手机端查收音频文件。
              </motion.div>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
