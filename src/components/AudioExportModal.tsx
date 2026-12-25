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
import { buildDownloadUrl, downloadFile, wavAllowedFor } from '../services/api';
import { track } from '../services/track';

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

  const chorusStart = work.shortStartSec ?? work.chorusStartSec ?? 0;
  const chorusEnd = work.chorusEndSec ?? (chorusStart + 23);
  const chorusSec = work.shortDurationMs
    ? Math.max(1, Math.round(work.shortDurationMs / 1000))
    : Math.min(32, Math.max(15, chorusEnd - chorusStart));
  const fullSec = Math.round(work.durationMs / 1000) || 180;

  const formatSec = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec < 10 ? '0' : ''}${sec}`;
  };

  const variant = clipMode === 'chorus' ? 'short' : 'full';
  const effectiveFormat: 'wav' | 'mp3' = selectedFormat === 'wav' && !wavAllowedFor(variant) ? 'mp3' : selectedFormat;
  const currentDurationStr = clipMode === 'chorus' ? formatSec(chorusSec) : formatSec(fullSec);
  const currentEstSize = '以服务器实际文件为准';

  const realDownloadUrl = () => {
    if (!work.jobId && effectiveFormat === 'mp3') {
      return clipMode === 'chorus'
        ? (work.shortMp3Url || work.shortAudioUrl || '')
        : (work.mp3Url || work.audioUrl || '');
    }
    if (!work.jobId) return '';
    return buildDownloadUrl({
      jobId: work.jobId,
      index: work.songIndex || 0,
      kind: 'audio',
      variant,
      format: effectiveFormat,
    });
  };

  const handleDownload = async () => {
    haptics.buttonPress();
    const url = realDownloadUrl();
    if (!url) return;
    setIsDownloading(true);
    try {
      const clipTag = clipMode === 'chorus' ? '高光分享版' : '完整版';
      const filename = `哼两句成歌-${work.title}-${clipTag}.${effectiveFormat}`;
      const r = await downloadFile(url, filename);
      if (r.ok) track('download', { format: effectiveFormat, variant: clipMode === 'chorus' ? 'short' : 'full' });
    } finally {
      setIsDownloading(false);
    }
  };

  const handleCopyLink = async () => {
    haptics.lightTick();
    const url = realDownloadUrl();
    if (!url) return;
    await navigator.clipboard.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  // Web 端不伪造“已发送文件助手”。真正文件转发在原生小程序用 wx.shareFileMessage 完成。
  const handleSendToWeChat = async () => {
    haptics.lightTick();
    const url = realDownloadUrl();
    if (!url) return;
    await navigator.clipboard.writeText(url);
    setWechatSent(true);
    setTimeout(() => setWechatSent(false), 2200);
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
                    服务器生成 WAV 文件
                  </p>
                  <p className="text-[9px] text-[#B2BEC3] mt-1">仅高光分享版开放，避免完整歌曲文件过大</p>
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
                    高兼容 MP3
                  </p>
                  <p className="text-[9px] text-[#B2BEC3] mt-1">完整版与高光版均可下载</p>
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
                  <span>高光分享版 [{formatSec(chorusSec)}]</span>
                </button>

                <button
                  onClick={() => {
                    haptics.lightTick();
                    setClipMode('full');
                    if (selectedFormat === 'wav') setSelectedFormat('mp3');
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
                <span className="font-bold text-[#1A1A1A] uppercase">{effectiveFormat} 音频</span>
              </div>
              <div className="flex justify-between">
                <span>预计文件大小：</span>
                <span className="font-mono font-bold text-[#1A1A1A]">{currentEstSize}</span>
              </div>
              <div className="flex justify-between">
                <span>版权与授权：</span>
                <span className="text-[#00B894] font-medium">授权范围以生成模型与平台条款为准</span>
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
                  {isDownloading ? '正在打包音频…' : `保存 ${effectiveFormat.toUpperCase()} 到本地`}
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
                  <span>复制微信发送链接</span>
                </button>
              </div>
            </div>

            {wechatSent && (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className="p-2.5 bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl text-center text-xs font-medium text-[#065F46]"
              >
                ✅ 已复制真实下载链接；原生微信小程序可直接调用文件转发。
              </motion.div>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
