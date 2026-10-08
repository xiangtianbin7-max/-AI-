import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  Upload,
  Play,
  Pause,
  Video,
  Sparkles,
  Music2,
  Share2,
  Download,
  Image as ImageIcon,
  Check,
  RotateCcw,
  Sliders,
  Monitor,
  Flame,
  CheckCircle2,
  RefreshCw,
  Film,
  User as UserIcon,
} from 'lucide-react';
import { SongWork, User } from '../types';
import { appStore } from '../services/store';
import { audioEngine } from '../services/audioEngine';
import { haptics } from '../services/haptics';
import { downloadFile, renderShareVideo } from '../services/api';

interface MVMakerModalProps {
  isOpen: boolean;
  work: SongWork | null;
  user: User;
  onClose: () => void;
  onOpenPayModal: () => void;
  onOpenShareModal: (work: SongWork) => void;
}

export const MVMakerModal: React.FC<MVMakerModalProps> = ({
  isOpen,
  work,
  user,
  onClose,
  onOpenPayModal,
  onOpenShareModal,
}) => {
  // MV Mode: 'custom_photo' (用户相册) or 'hardware_screen' (主界面复古录屏风格)
  const [mvMode, setMvMode] = useState<'custom_photo' | 'hardware_screen'>('custom_photo');
  // Photo source: User uploaded photo URL or default work cover
  const [uploadedPhotoUrl, setUploadedPhotoUrl] = useState<string | null>(null);
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [isRendering, setIsRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderSuccess, setRenderSuccess] = useState(false);
  const [renderError, setRenderError] = useState('');
  const [videoBlobUrl, setVideoBlobUrl] = useState<string | null>(null);
  const [downloadSuccessToast, setDownloadSuccessToast] = useState(false);

  // Hidden file input for uploading phone album photos
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewTimerRef = useRef<number | null>(null);

  const currentCover = uploadedPhotoUrl || work?.coverUrl || '';
  const chorusStart = work?.shortStartSec ?? work?.chorusStartSec ?? 0;
  const chorusEnd = work?.chorusEndSec ?? (chorusStart + 23);
  const chorusSec = work?.shortDurationMs
    ? Math.max(1, Math.round(work.shortDurationMs / 1000))
    : Math.min(32, Math.max(15, chorusEnd - chorusStart));

  // Reset state when opened or work changed
  useEffect(() => {
    if (isOpen) {
      setUploadedPhotoUrl(null);
      setIsPlayingPreview(false);
      setCurrentTime(0);
      setIsRendering(false);
      setRenderProgress(0);
      setRenderSuccess(false);
      setRenderError('');
      setVideoBlobUrl(null);
    } else {
      audioEngine.stopPlayback();
      setIsPlayingPreview(false);
      if (previewTimerRef.current) {
        clearInterval(previewTimerRef.current);
      }
    }
  }, [isOpen, work]);

  if (!isOpen || !work) return null;

  // Handle Photo selection from device album
  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const url = URL.createObjectURL(file);
      setUploadedPhotoUrl(url);
    }
  };

  // Toggle MV Audio & Lyrics Preview
  const handleTogglePlayPreview = () => {
    haptics.buttonPress();
    if (isPlayingPreview) {
      audioEngine.stopPlayback();
      setIsPlayingPreview(false);
      if (previewTimerRef.current) {
        clearInterval(previewTimerRef.current);
      }
    } else {
      setIsPlayingPreview(true);
      setCurrentTime(0);
      const hasDedicatedHighlight = Boolean(work.shortAudioUrl);
      audioEngine.playSong(
        {
          audioUrl: work.shortAudioUrl || work.audioUrl || undefined,
          styleKey: work.styleKey,
        },
        chorusSec,
        (curr) => setCurrentTime(curr),
        () => {
          setIsPlayingPreview(false);
          setCurrentTime(0);
        },
        hasDedicatedHighlight ? 0 : chorusStart
      );
    }
  };

  const loadImage = (src: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('图片读取失败'));
      img.src = src;
    });

  const drawCoverImage = (ctx: CanvasRenderingContext2D, img: HTMLImageElement, w: number, h: number) => {
    const ratio = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    const dw = img.naturalWidth * ratio;
    const dh = img.naturalHeight * ratio;
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
  };

  const buildPosterDataUrl = async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 1280;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('浏览器不支持 Canvas');

    const bg = ctx.createLinearGradient(0, 0, 0, canvas.height);
    bg.addColorStop(0, '#15181b');
    bg.addColorStop(0.55, '#263038');
    bg.addColorStop(1, '#08120e');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // 用户本地照片可以安全绘制；远程封面若没有 CORS 则宁可退化为品牌渐变，不伪造成功。
    if (uploadedPhotoUrl) {
      try {
        const img = await loadImage(uploadedPhotoUrl);
        drawCoverImage(ctx, img, canvas.width, canvas.height);
      } catch {
        // keep gradient
      }
    }

    const shade = ctx.createLinearGradient(0, 0, 0, canvas.height);
    shade.addColorStop(0, 'rgba(0,0,0,.38)');
    shade.addColorStop(0.55, 'rgba(0,0,0,.08)');
    shade.addColorStop(1, 'rgba(0,0,0,.78)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 30px sans-serif';
    ctx.fillText('@' + (user.nickname || '微信声音创作者'), 54, 78);

    ctx.fillStyle = '#55EFC4';
    ctx.font = '700 22px sans-serif';
    ctx.fillText('哼两句成歌 · 高光分享版', 54, 116);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 54px sans-serif';
    const title = String(work.title || '未命名').slice(0, 14);
    ctx.fillText('《' + title + '》', 54, 1035);

    ctx.fillStyle = 'rgba(255,255,255,.82)';
    ctx.font = '500 25px sans-serif';
    ctx.fillText((work.inputDescription || work.styleName || '来自一段真实声音').slice(0, 26), 54, 1084);

    ctx.fillStyle = '#55EFC4';
    ctx.font = '700 22px sans-serif';
    ctx.fillText(`${Math.round(chorusSec)}s · ${work.styleName || 'AI 定制'} · hum2.cn`, 54, 1130);

    ctx.fillStyle = 'rgba(255,255,255,.72)';
    ctx.font = '500 20px sans-serif';
    ctx.fillText('真实高光音频 · 程序化视频 · AI生成内容', 54, 1180);

    return canvas.toDataURL('image/jpeg', 0.9);
  };

  // 真实 9:16 MP4：客户端准备竖版画面，服务器 FFmpeg + 当前 A/B 面真实高光音频合成。
  // 不调用视频生成模型，不消耗音乐创作次数。
  const handleStartSynthesize = async () => {
    if (!work.jobId) {
      setRenderError('这是一条演示作品，没有真实后端任务，暂时不能生成 MP4。');
      return;
    }

    haptics.synthTrigger();
    if (isPlayingPreview) {
      audioEngine.stopPlayback();
      setIsPlayingPreview(false);
    }

    setRenderError('');
    setIsRendering(true);
    setRenderProgress(20);

    try {
      const posterDataUrl = await buildPosterDataUrl();
      setRenderProgress(45);
      const result = await renderShareVideo({
        jobId: work.jobId,
        index: work.songIndex || 0,
        posterDataUrl,
      });
      setRenderProgress(100);
      setVideoBlobUrl(result.videoUrl);
      setRenderSuccess(true);
      haptics.success();
    } catch (e) {
      setRenderProgress(0);
      setRenderError(e instanceof Error ? e.message : String(e));
      haptics.warning();
    } finally {
      setIsRendering(false);
    }
  };

  // Active lyric calculation based on preview time
  const lyricsList = work.lyrics.map((l) => l.replace(/\[\d{2}:\d{2}\.\d{2}\]/, '').trim());
  const activeLyricIndex = Math.min(
    lyricsList.length - 1,
    Math.floor((currentTime / Math.max(1, chorusSec)) * lyricsList.length)
  );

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
          className="absolute inset-0 bg-black/80 backdrop-blur-md"
        />

        {/* Modal Container */}
        <motion.div
          initial={{ y: '100%', opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: '100%', opacity: 0 }}
          transition={{ type: 'spring', damping: 26, stiffness: 280 }}
          className="relative w-full max-w-sm sm:max-w-md bg-[#181A1D] text-white rounded-t-3xl sm:rounded-3xl shadow-[0_25px_60px_rgba(0,0,0,0.5)] overflow-hidden z-10 border border-white/10 flex flex-col max-h-[92vh]"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-white/10 shrink-0">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-[#00B894] flex items-center justify-center text-white shadow-xs">
                <Video className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-bold text-sm text-white flex items-center gap-1.5">
                  创作专属 9:16 歌词短视频 MV
                </h3>
                <p className="text-[10px] text-[#A0AEC0]">
                  相册照片 · 真实高光音频 · 可用时烧录同步歌词 · FFmpeg 合成
                </p>
              </div>
            </div>
            <button
              onClick={() => {
                audioEngine.stopPlayback();
                setIsPlayingPreview(false);
                onClose();
              }}
              className="p-1.5 text-white/50 hover:text-white rounded-full hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Main Content Area */}
          <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
            {/* Mode Tabs */}
            <div className="grid grid-cols-2 gap-2 bg-[#23272C] p-1 rounded-2xl border border-white/5">
              <button
                onClick={() => {
                  haptics.lightTick();
                  setMvMode('custom_photo');
                }}
                className={`py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                  mvMode === 'custom_photo'
                    ? 'bg-[#00B894] text-white shadow-xs'
                    : 'text-white/60 hover:text-white'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>相册自选照片 (推荐)</span>
              </button>

              <button
                onClick={() => {
                  haptics.lightTick();
                  setMvMode('hardware_screen');
                }}
                className={`py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                  mvMode === 'hardware_screen'
                    ? 'bg-[#00B894] text-white shadow-xs'
                    : 'text-white/60 hover:text-white'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>复古录屏质感</span>
              </button>
            </div>

            {/* 9:16 Vertical Video Live Canvas Preview */}
            <div className="relative mx-auto w-52 sm:w-56 aspect-[9/16] rounded-2xl overflow-hidden shadow-2xl border-2 border-white/20 bg-black flex flex-col justify-between p-3 select-none">
              {/* Background Layer */}
              {mvMode === 'custom_photo' ? (
                <>
                  <div className="absolute inset-0">
                    <img
                      src={currentCover}
                      alt="MV Background"
                      className={`w-full h-full object-cover transition-transform duration-1000 ${
                        isPlayingPreview ? 'scale-108 animate-pulse' : 'scale-100'
                      }`}
                    />
                    {/* Subtle Cinematic Vignette Overlay: clear in the center to highlight subject, soft dark at bottom for lyric contrast */}
                    <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-transparent via-50% to-black/85" />
                  </div>

                  {/* Top Bar on 9:16 Video: WeChat Author & Song Name */}
                  <div className="relative z-10 flex items-center gap-2">
                    <div className="w-7 h-7 rounded-full overflow-hidden border border-white/40 shadow-xs shrink-0">
                      <img
                        src={user.avatarUrl}
                        alt={user.nickname}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 text-left">
                      <div className="text-[10px] font-bold text-white drop-shadow truncate flex items-center gap-1">
                        <span>@{user.nickname}</span>
                        <span className="text-[8px] px-1 bg-[#00B894] rounded text-white font-mono">原声MV</span>
                      </div>
                      <div className="text-[9px] text-white/80 drop-shadow truncate">
                        《{work.title}》· 高光分享版
                      </div>
                    </div>
                  </div>

                  {/* Lower 3/4 Screen Position: Dynamic Synchronized Lyrics (Transparent background, no frosted blur) */}
                  <div className="relative z-10 mt-auto mb-2 text-center px-2 py-1 bg-transparent space-y-1">
                    <div className="text-[10px] text-white/70 drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)] font-medium truncate">
                      {lyricsList[Math.max(0, activeLyricIndex - 1)] || '…'}
                    </div>
                    <div className="text-[13px] sm:text-sm font-extrabold text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.95)] tracking-wide bg-gradient-to-r from-[#FFFFFF] via-[#68D391] to-[#FFFFFF] bg-clip-text text-transparent transform scale-102 transition-all">
                      {lyricsList[activeLyricIndex] || work.title}
                    </div>
                    <div className="text-[10px] text-white/70 drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)] font-medium truncate">
                      {lyricsList[Math.min(lyricsList.length - 1, activeLyricIndex + 1)] || '…'}
                    </div>
                  </div>
                </>
              ) : (
                /* Hardware Workstation Vintage CRT Screen Layout */
                <div className="absolute inset-0 bg-[#E8E6DF] flex flex-col justify-between p-2.5 font-sans">
                  {/* Top Bar: WeChat Author & Song Header */}
                  <div className="relative z-10 flex items-center justify-between pb-1 border-b border-[#D5D2C7]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <div className="w-6 h-6 rounded-full overflow-hidden border border-[#2D3436]/30 shrink-0">
                        <img
                          src={user.avatarUrl}
                          alt={user.nickname}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="min-w-0 text-left">
                        <div className="text-[9px] font-bold text-[#1A1A1A] truncate flex items-center gap-1">
                          <span>@{user.nickname}</span>
                          <span className="text-[7px] px-1 bg-[#1A1A1A] text-white rounded font-mono">REC-MV</span>
                        </div>
                        <div className="text-[8px] text-[#636E72] truncate">
                          《{work.title}》
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 text-[8px] font-mono text-[#D63031] font-bold bg-[#FFD2D2]/60 px-1.5 py-0.5 rounded">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#D63031] animate-ping" />
                      <span>0:{chorusSec}</span>
                    </div>
                  </div>

                  {/* Upper Section: Retro CRT Pixel Green Screen with Professional Audio Info */}
                  <div className="my-1.5 bg-[#0C120C] rounded-xl p-2.5 border border-[#1E2E1E] shadow-[inset_0_2px_8px_rgba(0,0,0,0.8)] font-mono text-[#00B894] relative overflow-hidden flex flex-col justify-between shrink-0">
                    {/* Scanline CRT texture */}
                    <div className="absolute inset-0 bg-[linear-gradient(rgba(18,16,16,0)_50%,rgba(0,0,0,0.25)_50%)] bg-[length:100%_4px] pointer-events-none opacity-40" />

                    {/* Status Header */}
                    <div className="relative z-10 flex items-center justify-between text-[8px] border-b border-[#00B894]/20 pb-1">
                      <span className="flex items-center gap-1 font-bold tracking-wider">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#00B894] animate-pulse" />
                        AI·DSP WORKSTATION
                      </span>
                      <span className="text-[7px] text-[#00B894]/70">REAL AUDIO</span>
                    </div>

                    {/* Oscilloscope Waveform & Audio Spectrum */}
                    <div className="relative z-10 my-1.5 flex items-center justify-center gap-0.5 h-7">
                      {[25, 60, 95, 45, 80, 100, 70, 40, 85, 60, 90, 30, 75, 95, 50, 65, 40].map((h, i) => (
                        <div
                          key={i}
                          className="w-1 bg-[#00B894] rounded-xs transition-all duration-150 shadow-[0_0_4px_#00B894]"
                          style={{
                            height: isPlayingPreview ? `${Math.max(15, (h * (currentTime + 1.5)) % 100)}%` : `${h * 0.35}%`,
                            opacity: isPlayingPreview ? 0.95 : 0.45,
                          }}
                        />
                      ))}
                    </div>

                    {/* Professional Music Parameters Spec Panel */}
                    <div className="relative z-10 grid grid-cols-3 gap-1 text-[7.5px] bg-black/40 rounded p-1 border border-[#00B894]/20">
                      <div>
                        <span className="text-[#00B894]/60 block text-[6.5px]">STYLE:</span>
                        <span className="font-bold truncate block">{work.styleName}</span>
                      </div>
                      <div>
                        <span className="text-[#00B894]/60 block text-[6.5px]">CHORUS:</span>
                        <span className="font-bold text-[#55EFC4] block">0:{chorusSec}s</span>
                      </div>
                      <div>
                        <span className="text-[#00B894]/60 block text-[6.5px]">TRACK:</span>
                        <span className="font-bold truncate block">VOCAL+BAND</span>
                      </div>
                    </div>
                  </div>

                  {/* Lower Section: Spacious Hardware Console with Synchronized Lyrics */}
                  <div className="flex-1 bg-white rounded-xl p-2.5 border border-[#D5D2C7] shadow-xs flex flex-col justify-between text-center overflow-hidden">
                    <div className="text-[8px] font-bold text-[#839197] tracking-wider uppercase border-b border-[#F0EFEA] pb-0.5">
                      DYNAMIC CHORUS LYRICS · 专属高潮歌词
                    </div>

                    <div className="my-auto space-y-1 py-1">
                      {/* Previous Lyric */}
                      <p className="text-[9.5px] text-[#A0AEC0] truncate font-medium">
                        {lyricsList[Math.max(0, activeLyricIndex - 1)] || '…'}
                      </p>
                      {/* Active Current Lyric */}
                      <p className="text-xs font-black text-[#1A1A1A] leading-snug px-1 py-1 bg-[#F0FDF4] text-[#00B894] rounded-lg border border-[#BBF7D0] shadow-2xs">
                        {lyricsList[activeLyricIndex] || work.title}
                      </p>
                      {/* Next Lyric */}
                      <p className="text-[9.5px] text-[#A0AEC0] truncate font-medium">
                        {lyricsList[Math.min(lyricsList.length - 1, activeLyricIndex + 1)] || '…'}
                      </p>
                    </div>

                    <div className="text-[7.5px] text-[#B2BEC3] truncate">
                      动机灵感：{work.inputDescription}
                    </div>
                  </div>
                </div>
              )}

              {/* Bottom Section: Audio Scrubber & Badge */}
              <div className="relative z-10 text-left">
                {mvMode === 'custom_photo' ? (
                  <div className="flex items-center justify-between text-[8px] text-white/80 font-mono drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]">
                    <span>0:{currentTime < 10 ? '0' : ''}{Math.floor(currentTime)} / 0:{chorusSec}</span>
                    <span className="font-sans">🎵 哼两句成歌  hum2.cn</span>
                  </div>
                ) : (
                  <div className="mt-1 pt-1 border-t border-[#D5D2C7] flex items-center justify-between text-[7.5px] text-[#636E72] font-mono">
                    <span className="font-bold text-[#1A1A1A]">0:{currentTime < 10 ? '0' : ''}{Math.floor(currentTime)} / 0:{chorusSec}</span>
                    <span className="font-sans font-semibold text-[#00B894]">● 哼两句成歌  hum2.cn</span>
                  </div>
                )}
              </div>

              {/* Play Overlay Button on Video */}
              <button
                onClick={handleTogglePlayPreview}
                className={`absolute inset-0 m-auto w-11 h-11 rounded-full ${
                  mvMode === 'custom_photo'
                    ? 'bg-black/50 hover:bg-black/70 border-white/30 text-white'
                    : 'bg-[#1A1A1A]/80 hover:bg-[#1A1A1A] border-[#00B894]/60 text-white'
                } backdrop-blur-xs border flex items-center justify-center transition-all active:scale-95 cursor-pointer shadow-lg z-20`}
                title="预览 MV 动效与音频"
              >
                {isPlayingPreview ? (
                  <Pause className="w-5 h-5 fill-white" />
                ) : (
                  <Play className="w-5 h-5 fill-white ml-0.5" />
                )}
              </button>
            </div>

            {/* Custom Photo Upload Trigger & Replacement */}
            {mvMode === 'custom_photo' && (
              <div className="bg-[#23272C] p-3 rounded-2xl border border-white/5 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl overflow-hidden border border-white/20 shrink-0">
                    <img
                      src={currentCover}
                      alt="Cover"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div>
                    <h4 className="font-bold text-xs text-white">
                      {uploadedPhotoUrl ? '已上传手机相册照片' : '当前使用默认音乐封面'}
                    </h4>
                    <p className="text-[10px] text-[#A0AEC0]">
                      建议上传生活照、自拍、风景或宠物照片
                    </p>
                  </div>
                </div>

                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="py-1.5 px-3 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer border border-white/10"
                >
                  <Upload className="w-3.5 h-3.5 text-[#00B894]" />
                  <span>{uploadedPhotoUrl ? '重新选择' : '从相册选图'}</span>
                </button>
              </div>
            )}

            {renderError && (
              <div className="bg-[#4A1717]/70 p-3 rounded-2xl border border-[#FF5A67]/50 text-[11px] text-[#FFD8DC]">
                {renderError}
              </div>
            )}

                        {/* Rendering Progress Overlay */}
            {isRendering && (
              <div className="bg-[#23272C] p-4 rounded-2xl border border-[#00B894]/40 text-center space-y-2">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="flex items-center gap-1.5 text-[#00B894]">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    正在渲染 9:16 高清短视频 (MP4)…
                  </span>
                  <span className="font-mono text-white">{renderProgress}%</span>
                </div>
                <div className="w-full h-2 bg-black/50 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-[#00B894] to-[#55EFC4] transition-all duration-200"
                    style={{ width: `${renderProgress}%` }}
                  />
                </div>
                <p className="text-[10px] text-[#A0AEC0]">
                  正在把当前高光音频与竖版画面交给服务器 FFmpeg 合成；有同步歌词时间轴时自动烧录字幕。
                </p>
              </div>
            )}

            {/* Render Success State */}
            {renderSuccess && (
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="bg-[#064E3B]/60 p-3.5 rounded-2xl border border-[#00B894] text-center space-y-2"
              >
                <div className="flex items-center justify-center gap-1.5 text-[#55EFC4] font-bold text-xs">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>9:16 分享视频已真实生成</span>
                </div>
                <p className="text-[11px] text-white/90">
                  9:16 高清画质 · 真实高光音频 · 署名 @{user.nickname} 原创
                </p>
              </motion.div>
            )}
          </div>

          {/* Action Footer */}
          <div className="p-4 border-t border-white/10 bg-[#1E2227] shrink-0 space-y-2">
            {!renderSuccess ? (
              <div className="space-y-2">
                <button
                  id="btn-confirm-make-mv"
                  disabled={isRendering}
                  onClick={handleStartSynthesize}
                  className="w-full py-3 px-4 rounded-2xl bg-gradient-to-r from-[#00B894] to-[#00A884] hover:brightness-110 active:scale-98 text-white font-bold text-xs shadow-[0_4px_20px_rgba(0,184,148,0.4)] flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
                >
                  <Film className="w-4 h-4" />
                  <span>
                    {isRendering ? '正在合成短视频…' : '生成真实 9:16 分享短视频'}
                  </span>
                </button>

                <div className="flex items-center justify-between px-1 text-[10px] text-[#A0AEC0]">
                  <span>💡 不额外消耗音乐创作次数</span>
                  <button
                    onClick={onOpenPayModal}
                    className="text-[#00B894] font-bold hover:underline cursor-pointer"
                  >
                    分享视频为免费附加能力
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    id="btn-mv-download-video"
                    onClick={async () => {
                      if (!videoBlobUrl) return;
                      haptics.success();
                      await downloadFile(videoBlobUrl, `哼两句成歌-${work.title}-9x16分享视频.mp4`);
                      setDownloadSuccessToast(true);
                      setTimeout(() => setDownloadSuccessToast(false), 2800);
                    }}
                    className="py-3 px-3 rounded-2xl bg-white text-[#1A1A1A] font-bold text-xs shadow-md flex items-center justify-center gap-1.5 transition-transform active:scale-95 cursor-pointer"
                  >
                    <Download className="w-4 h-4 text-[#1A1A1A]" />
                    <span>{downloadSuccessToast ? '已下载' : '下载真实 MP4'}</span>
                  </button>

                  <button
                    id="btn-mv-share-wechat"
                    onClick={() => {
                      haptics.buttonPress();
                      onClose();
                      onOpenShareModal(work);
                    }}
                    className="py-3 px-3 rounded-2xl bg-[#00B894] hover:bg-[#00A884] text-white font-bold text-xs shadow-md flex items-center justify-center gap-1.5 transition-transform active:scale-95 cursor-pointer"
                  >
                    <Share2 className="w-4 h-4 text-white" />
                    <span>分享至朋友圈/视频号</span>
                  </button>
                </div>

                {downloadSuccessToast && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="p-2.5 bg-[#064E3B] text-[#55EFC4] rounded-xl text-center text-xs font-semibold border border-[#00B894]/40"
                  >
                    🎬 真实 MP4 已下载，可上传到朋友圈、视频号、抖音等平台。
                  </motion.div>
                )}
              </div>
            )}
          </div>

          {/* Hidden File Input */}
          <input
            type="file"
            ref={fileInputRef}
            onChange={handlePhotoSelect}
            accept="image/*"
            className="hidden"
          />
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
