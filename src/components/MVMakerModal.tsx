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
  Plus,
  Info,
  Star,
  Layers,
} from 'lucide-react';
import { SongWork, User } from '../types';
import AiGeneratedBadge, { AI_GENERATED_TEXT, BRAND } from './AiGeneratedBadge';
import { appStore } from '../services/store';
import { audioEngine } from '../services/audioEngine';
import { haptics } from '../services/haptics';

/** MV 最多 10 张照片（产品口径） */
const MAX_MV_PHOTOS = 10;
/** 封面导出尺寸：9:16 竖版 1080×1920 */
const COVER_W = 1080;
const COVER_H = 1920;
const DEFAULT_COVER =
  'https://images.unsplash.com/photo-1518495973542-4542c06a5843?w=600&auto=format&fit=crop&q=80';
const FONT_STACK = '"PingFang SC","Microsoft YaHei",system-ui,-apple-system,sans-serif';

interface MvPhoto {
  id: string;
  url: string;
  name: string;
}

/** 按 cover 规则把图片画进目标画布：短边撑满、长边溢出裁掉 —— 绝不露白 */
function drawCoverFit(ctx: CanvasRenderingContext2D, img: HTMLImageElement, w: number, h: number) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;
  const scale = Math.max(w / iw, h / ih); // cover：取较大的缩放比
  const dw = iw * scale;
  const dh = ih * scale;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed'));
    img.src = src;
  });
}

/** 汉字逐字折行（中文没有词间空格，按字符宽度断行即可） */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const ch of text) {
    if (cur && ctx.measureText(cur + ch).width > maxWidth) {
      lines.push(cur);
      cur = ch;
    } else {
      cur += ch;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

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
  /** 舞台视图：「MV 预览」看轮播+歌词，「封面」看自动排版封面 */
  const [stageView, setStageView] = useState<'video' | 'cover'>('video');
  /** 用户相册照片集：1–10 张 */
  const [photos, setPhotos] = useState<MvPhoto[]>([]);
  /** 封面用哪张（默认第一张；可「设为封面」切换） */
  const [coverPhotoId, setCoverPhotoId] = useState<string | null>(null);
  const [limitHint, setLimitHint] = useState('');
  const [coverMsg, setCoverMsg] = useState('');
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [isRendering, setIsRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderSuccess, setRenderSuccess] = useState(false);

  // Hidden file input for uploading phone album photos
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewTimerRef = useRef<number | null>(null);
  const photosRef = useRef<MvPhoto[]>([]);

  const { count: remainingCount } = appStore.getRemainingGenerations();

  // 封面照片：优先用户指定，其次第一张，再退到作品默认封面
  const coverPhoto = photos.find((p) => p.id === coverPhotoId) || photos[0] || null;
  const coverPhotoUrl = coverPhoto?.url || work?.coverUrl || DEFAULT_COVER;

  /** MV 用的是「短歌版」（60–90s），与分享版口径一致 */
  const shortSec = work?.shortDurationMs
    ? Math.round(work.shortDurationMs / 1000)
    : Math.min(90, Math.max(60, (work?.chorusEndSec ?? 129) - (work?.chorusStartSec ?? 54)));
  const shortStart = work?.shortStartSec ?? work?.chorusStartSec ?? 54;
  /** 后端已裁好的独立短歌文件；没有时退到「在完整版里定位起播」 */
  const shortFileUrl = work?.shortAudioUrl;
  /** m:ss 展示（短歌版会超过 1 分钟，不能再用 0:xx 写法） */
  const fmtSec = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec < 10 ? '0' : ''}${sec}`;
  };

  // Reset state when opened or work changed
  useEffect(() => {
    if (isOpen) {
      setPhotos([]);
      photosRef.current = [];
      setCoverPhotoId(null);
      setLimitHint('');
      setCoverMsg('');
      setStageView('video');
      setIsPlayingPreview(false);
      setCurrentTime(0);
      setIsRendering(false);
      setRenderProgress(0);
      setRenderSuccess(false);
    } else {
      audioEngine.stopPlayback();
      setIsPlayingPreview(false);
      if (previewTimerRef.current) {
        clearInterval(previewTimerRef.current);
      }
      // 释放相册照片的 blob URL
      photosRef.current.forEach((p) => {
        if (p.url.startsWith('blob:')) URL.revokeObjectURL(p.url);
      });
      photosRef.current = [];
    }
  }, [isOpen, work]);

  if (!isOpen || !work) return null;

  // ===================== 相册照片（1–10 张） =====================

  /** 从相册追加照片；超过 10 张自动只取前 N 张并提示 */
  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    // FileList 不是标准 ArrayLike，Array.from 的推断会退化成 unknown[]，显式标注
    const picked = Array.from(e.target.files ?? []) as File[];
    e.target.value = ''; // 允许再次选择同一张
    if (!picked.length) return;

    const room = MAX_MV_PHOTOS - photosRef.current.length;
    if (room <= 0) {
      haptics.warning();
      setLimitHint(`最多 ${MAX_MV_PHOTOS} 张，已达上限，请先移除部分照片`);
      return;
    }
    const accepted = picked.slice(0, room);
    const next: MvPhoto[] = accepted.map((f, i) => ({
      id: `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`,
      url: URL.createObjectURL(f),
      name: f.name,
    }));
    const merged = [...photosRef.current, ...next].slice(0, MAX_MV_PHOTOS);
    photosRef.current = merged;
    setPhotos(merged);
    if (accepted.length < picked.length) {
      haptics.warning();
      setLimitHint(`最多 ${MAX_MV_PHOTOS} 张，本次仅保留前 ${accepted.length} 张`);
    } else {
      setLimitHint('');
    }
    haptics.lightTick();
  };

  const removePhoto = (id: string) => {
    haptics.lightTick();
    const target = photosRef.current.find((p) => p.id === id);
    if (target?.url.startsWith('blob:')) URL.revokeObjectURL(target.url);
    const merged = photosRef.current.filter((p) => p.id !== id);
    photosRef.current = merged;
    setPhotos(merged);
    setLimitHint('');
    if (coverPhotoId === id) setCoverPhotoId(merged[0]?.id ?? null);
  };

  const pickCover = (id: string) => {
    haptics.lightTick();
    setCoverPhotoId(id);
    setStageView('cover');
    setCoverMsg('');
  };

  // ===================== 预览播放 =====================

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
      // 播放短歌版（优先真实裁剪文件，其次在完整版里定位）
      audioEngine.playSong(
        {
          audioUrl: shortFileUrl || work.audioUrl,
          styleKey: work.styleKey,
        },
        shortSec,
        (curr) => setCurrentTime(curr),
        () => {
          setIsPlayingPreview(false);
          setCurrentTime(0);
        },
        shortFileUrl ? 0 : shortStart
      );
    }
  };

  // ===================== 视频合成（原型：本地模拟进度，零成本） =====================

  const handleStartSynthesize = () => {
    if (remainingCount <= 0) {
      haptics.warning();
      onOpenPayModal();
      return;
    }

    haptics.synthTrigger();

    if (isPlayingPreview) {
      audioEngine.stopPlayback();
      setIsPlayingPreview(false);
    }

    setIsRendering(true);
    setRenderProgress(10);

    let progress = 10;
    const interval = setInterval(() => {
      progress += Math.floor(Math.random() * 18) + 12;
      if (progress >= 100) {
        progress = 100;
        clearInterval(interval);
        setTimeout(() => {
          setIsRendering(false);
          setRenderSuccess(true);
          haptics.success();
          appStore.consumeOneCredit('制作专属 9:16 短视频 MV 消耗1次');
        }, 500);
      }
      setRenderProgress(progress);
    }, 280);
  };

  // ===================== 封面自动排版（照片 + 大字歌名 + 小字制作人） =====================

  /** 用 canvas 按 9:16 合成封面：与预览同一套排版规则，导出即所见
   *  注意：必须是普通函数而非 useCallback —— 本组件在下方有 `if (!isOpen) return null` 的提前返回，
   *  在其之后调用 Hook 会导致两次渲染的 Hook 数量不一致（React error #310）。 */
  const buildCoverDataUrl = async () => {
    if (!work) throw new Error('no work');
    const canvas = document.createElement('canvas');
    canvas.width = COVER_W;
    canvas.height = COVER_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d context');

    // 底色兜底（正常情况下会被照片完全盖满 → 不留白）
    ctx.fillStyle = '#0B0B0C';
    ctx.fillRect(0, 0, COVER_W, COVER_H);

    const img = await loadImage(coverPhotoUrl);
    drawCoverFit(ctx, img, COVER_W, COVER_H);

    // 上/下渐隐，保证白字可读
    const gTop = ctx.createLinearGradient(0, 0, 0, COVER_H * 0.22);
    gTop.addColorStop(0, 'rgba(0,0,0,0.55)');
    gTop.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gTop;
    ctx.fillRect(0, 0, COVER_W, COVER_H);

    const gBottom = ctx.createLinearGradient(0, COVER_H * 0.3, 0, COVER_H);
    gBottom.addColorStop(0, 'rgba(0,0,0,0)');
    gBottom.addColorStop(0.55, 'rgba(0,0,0,0.42)');
    gBottom.addColorStop(1, 'rgba(0,0,0,0.9)');
    ctx.fillStyle = gBottom;
    ctx.fillRect(0, 0, COVER_W, COVER_H);

    const pad = 76;
    ctx.textBaseline = 'top';

    // 要素①：顶部品牌水印（只有音符 + 域名，与预览排版严格一致）
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.font = `600 30px ${FONT_STACK}`;
    ctx.fillText(`♪ ${BRAND}`, pad, 84);

    // 要素②：大字歌曲名
    const titleSize = 104;
    const lineH = Math.round(titleSize * 1.16);
    const producerSize = 42;
    const metaSize = 30;
    const gapTP = 30;
    const gapPM = 16;
    const lines = wrapText(ctx, work.title, COVER_W - pad * 2).slice(0, 3);
    const blockH = lines.length * lineH + gapTP + producerSize + gapPM + metaSize;
    let y = COVER_H - pad - blockH;

    ctx.font = `900 ${titleSize}px ${FONT_STACK}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.shadowColor = 'rgba(0,0,0,0.85)';
    ctx.shadowBlur = 28;
    ctx.shadowOffsetY = 6;
    for (const ln of lines) {
      ctx.fillText(ln, pad, y);
      y += lineH;
    }
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    // 要素③：小字「制作人 · @微信昵称」（署名用真实微信昵称）
    y += gapTP;
    ctx.font = `700 ${producerSize}px ${FONT_STACK}`;
    ctx.fillStyle = 'rgba(255,255,255,0.96)';
    ctx.fillText(`制作人 · @${user.nickname || '微信用户'}`, pad, y);
    y += producerSize + gapPM;

    // ⚠️ 合规件：导出的封面图会外流到朋友圈/小红书，必须自带 AI 生成标注。
    //    依据微信「深度合成 > AI创作」类目要求（显著位置标注"AI生成/人工智能生成"），
    //    这里烤进图片右下角，保证脱离小程序后仍可识别。文案与 AiGeneratedBadge 一致。
    y += metaSize + gapPM;
    ctx.font = `600 ${metaSize}px ${FONT_STACK}`;
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.fillText(AI_GENERATED_TEXT, pad, y);

    return canvas.toDataURL('image/png');
  };

  const handleSaveCover = async () => {
    haptics.buttonPress();
    try {
      const dataUrl = await buildCoverDataUrl();
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `${work.title}-9x16封面.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setCoverMsg('已生成 1080×1920 高清封面并保存到相册');
    } catch {
      // 跨域图片会污染画布，取不到 dataURL → 提示长按预览图保存
      setCoverMsg('封面已自动排版完成；若相册未出现，可长按上方封面图保存');
    }
  };

  // ===================== 预览用的活动元素 =====================

  const lyricsList = work.lyrics.map((l) => l.replace(/\[\d{2}:\d{2}\.\d{2}\]/, '').trim());
  const activeLyricIndex = Math.min(
    lyricsList.length - 1,
    Math.floor((currentTime / Math.max(1, shortSec)) * lyricsList.length)
  );

  /** 轮播：把短歌时长均分给每张照片（播放时随时间推进，暂停时停在第一张） */
  const activePhotoIdx =
    photos.length > 0
      ? Math.min(photos.length - 1, Math.floor((currentTime / Math.max(1, shortSec)) * photos.length))
      : -1;
  const stagePhotoUrl = activePhotoIdx >= 0 ? photos[activePhotoIdx].url : DEFAULT_COVER;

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
                  制作专属 9:16 歌词短视频 MV
                </h3>
                <p className="text-[10px] text-[#A0AEC0]">
                  相册照片撑满画面 · 自动排版封面 · 署名微信昵称
                </p>
              </div>
            </div>
            <button
              aria-label="关闭"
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
                id="btn-mv-mode-photo"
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
                id="btn-mv-mode-hardware"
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

            {/* Stage Switcher: MV 预览 / 封面 */}
            <div className="flex items-center justify-center gap-1.5">
              <button
                id="mv-stage-video"
                onClick={() => {
                  haptics.lightTick();
                  setStageView('video');
                }}
                className={`px-3 py-1.5 rounded-full text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1 ${
                  stageView === 'video'
                    ? 'bg-white/15 text-white border border-white/25'
                    : 'text-white/50 hover:text-white/80 border border-transparent'
                }`}
              >
                <Play className="w-3 h-3" />
                <span>MV 预览</span>
              </button>
              <button
                id="mv-stage-cover"
                onClick={() => {
                  haptics.lightTick();
                  setStageView('cover');
                }}
                className={`px-3 py-1.5 rounded-full text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1 ${
                  stageView === 'cover'
                    ? 'bg-white/15 text-white border border-white/25'
                    : 'text-white/50 hover:text-white/80 border border-transparent'
                }`}
              >
                <Layers className="w-3 h-3" />
                <span>封面设计</span>
              </button>
            </div>

            {/* 9:16 Vertical Stage */}
            <div
              id="mv-stage"
              className="relative mx-auto w-52 sm:w-56 aspect-[9/16] rounded-2xl overflow-hidden shadow-2xl border-2 border-white/20 bg-black flex flex-col justify-between p-3 select-none"
            >
              {stageView === 'cover' ? (
                /* ============ 封面自动排版：照片 + 大字歌名 + 小字制作人 ============ */
                <div id="mv-cover" className="absolute inset-0">
                  <img
                    id="mv-cover-photo"
                    src={coverPhotoUrl}
                    alt="封面照片"
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-b from-black/55 via-black/20 to-black/85" />

                  {/* 顶部品牌：只留音符 + 域名（去掉 AI ORIGINAL，用户反馈多余） */}
                  <div className="absolute top-2.5 left-3 flex items-center gap-1 text-[7.5px] font-mono tracking-[0.18em] text-white/75">
                    <Music2 className="w-2.5 h-2.5" />
                    <span>{BRAND}</span>
                  </div>

                  {/* 底部：大字歌名 + 小字制作人 */}
                  <div className="absolute inset-x-0 bottom-0 px-3.5 pb-4 text-left">
                    <div
                      id="mv-cover-title"
                      className="text-[21px] leading-[1.12] font-black text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.95)]"
                    >
                      {work.title}
                    </div>
                    <div
                      id="mv-cover-producer"
                      className="mt-2 text-[10px] font-bold text-white/95 drop-shadow"
                    >
                      制作人 · @{user.nickname || '微信用户'}
                    </div>
                    {/* 原来这里还有一行「风格 · hum2.cn AI 独家合成」，与顶部品牌重复，已删 */}
                    {/* ⚠️ 合规件：预览与导出共用同一套排版，标注必须同屏可见 */}
                    <div className="mt-1">
                      <AiGeneratedBadge size="sm" testId="mv-cover-ai-badge" />
                    </div>
                  </div>
                </div>
              ) : mvMode === 'custom_photo' ? (
                <>
                  <div className="absolute inset-0">
                    <img
                      id="mv-stage-photo"
                      data-active-photo={activePhotoIdx}
                      src={stagePhotoUrl}
                      alt="MV Background"
                      className={`w-full h-full object-cover transition-transform duration-1000 ${
                        isPlayingPreview ? 'scale-108 animate-pulse' : 'scale-100'
                      }`}
                    />
                    {/* Subtle Cinematic Vignette Overlay */}
                    <div className="absolute inset-0 bg-gradient-to-b from-black/60 via-black/30 to-black/85" />
                    {/* 轮播进度点：几张照片、当前第几张 */}
                    {photos.length > 1 && (
                      <div className="absolute top-2 right-2 flex items-center gap-1">
                        {photos.map((p, i) => (
                          <span
                            key={p.id}
                            className={`h-1 rounded-full transition-all ${
                              i === activePhotoIdx ? 'w-3 bg-white' : 'w-1 bg-white/45'
                            }`}
                          />
                        ))}
                      </div>
                    )}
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
                        <span className="text-[8px] px-1 bg-[#00B894] rounded text-white font-mono">
                          原声MV
                        </span>
                      </div>
                      <div className="text-[9px] text-white/80 drop-shadow truncate">
                        《{work.title}》· 短歌版
                      </div>
                    </div>
                  </div>

                  {/* 歌词区：贴画面下方约 3/4 处（bottom 14%），把画面中心让给人物/主体，
                      不要再用 my-auto 垂直居中 —— 居中会正好压住构图中心 */}
                  <div
                    id="mv-lyric-block"
                    className="absolute inset-x-0 bottom-[14%] z-10 text-center px-3 space-y-1.5"
                  >
                    <div className="text-[11px] text-white/60 drop-shadow font-medium truncate">
                      {lyricsList[Math.max(0, activeLyricIndex - 1)] || '…'}
                    </div>
                    <div className="text-sm font-extrabold text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.8)] tracking-wide bg-gradient-to-r from-[#FFFFFF] via-[#68D391] to-[#FFFFFF] bg-clip-text text-transparent transform scale-105 transition-all">
                      {lyricsList[activeLyricIndex] || work.title}
                    </div>
                    <div className="text-[11px] text-white/60 drop-shadow font-medium truncate">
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
                          <span className="text-[7px] px-1 bg-[#1A1A1A] text-white rounded font-mono">
                            REC-MV
                          </span>
                        </div>
                        <div className="text-[8px] text-[#636E72] truncate">《{work.title}》</div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 text-[8px] font-mono text-[#D63031] font-bold bg-[#FFD2D2]/60 px-1.5 py-0.5 rounded">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#D63031] animate-ping" />
                      <span>{fmtSec(shortSec)}</span>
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
                      <span className="text-[7px] text-[#00B894]/70">24-BIT 48kHz</span>
                    </div>

                    {/* Oscilloscope Waveform & Audio Spectrum */}
                    <div className="relative z-10 my-1.5 flex items-center justify-center gap-0.5 h-7">
                      {[25, 60, 95, 45, 80, 100, 70, 40, 85, 60, 90, 30, 75, 95, 50, 65, 40].map((h, i) => (
                        <div
                          key={i}
                          className="w-1 bg-[#00B894] rounded-xs transition-all duration-150 shadow-[0_0_4px_#00B894]"
                          style={{
                            height: isPlayingPreview
                              ? `${Math.max(15, (h * (currentTime + 1.5)) % 100)}%`
                              : `${h * 0.35}%`,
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
                        <span className="font-bold text-[#55EFC4] block">{fmtSec(shortSec)}</span>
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

              {/* Bottom Section: Audio Scrubber & Badge (视频视图才有)
                  ⚠️ mt-auto 必须加在**这个 flex item（本层容器）**上，不能加它内部的元素：
                     复古模式的内容层是 absolute inset-0 不占位，本层就成了唯一流内元素，
                     只靠父级 justify-between 会把它顶到画面顶部（再被内容层盖住 = 完全看不见）。 */}
              {stageView === 'video' && (
                <div className="relative z-10 mt-auto space-y-1 text-left">
                  {mvMode === 'custom_photo' ? (
                    <>
                      {/* 极简播放进度条：一条细线（原来是 14 根假音频柱，视觉上像一串虚线，已弃用）
                          —— 进度取自真实播放时间，和音频严格同步 */}
                      <div
                        id="mv-progress-bar"
                        className="relative h-[3px] w-full rounded-full bg-white/25 overflow-hidden"
                      >
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#55EFC4] to-[#00B894]"
                          style={{
                            width: `${Math.min(100, Math.max(0, (currentTime / Math.max(1, shortSec)) * 100))}%`,
                          }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[8px] text-white/75 font-mono">
                        <span>
                          {fmtSec(currentTime)} / {fmtSec(shortSec)}
                        </span>
                        <span className="font-sans">
                          {photos.length > 1
                            ? `第 ${Math.max(1, activePhotoIdx + 1)}/${photos.length} 张`
                            : `🎵 ${BRAND} AI 独家合成`}
                        </span>
                      </div>
                    </>
                  ) : (
                    <div
                      id="mv-crt-status"
                      className="relative z-10 mt-auto flex items-center justify-between text-[7.5px] text-[#636E72] font-mono"
                    >
                      {/* ⚠️ 必须有 relative + z-10 + mt-auto：
                          上层 CRT 画面是 absolute inset-0，本行是容器内**唯一**参与 flex 布局的元素，
                          若不给 z-10 会被整层盖住、又会被 justify-between 顶到画面最上方，结果完全看不见 */}
                      <span className="font-bold text-[#1A1A1A]">
                        {fmtSec(currentTime)} / {fmtSec(shortSec)}
                      </span>
                      <span className="font-sans font-semibold text-[#00B894]">● {BRAND} · 独家录屏MV</span>
                    </div>
                  )}
                </div>
              )}

              {/* Play Overlay Button on Video (封面视图不播放) */}
              {stageView === 'video' && (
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
              )}
            </div>

            {/* 封面导出（封面视图下显示） */}
            {stageView === 'cover' && (
              <div className="space-y-2">
                <button
                  id="btn-mv-save-cover"
                  onClick={handleSaveCover}
                  className="w-full py-2.5 px-4 rounded-2xl bg-white text-[#1A1A1A] font-bold text-xs shadow-md flex items-center justify-center gap-1.5 transition-transform active:scale-95 cursor-pointer"
                >
                  <Download className="w-4 h-4 text-[#1A1A1A]" />
                  <span>保存 9:16 封面（1080×1920）</span>
                </button>
                {coverMsg && (
                  <p id="mv-cover-msg" className="text-[10px] text-[#55EFC4] text-center">
                    {coverMsg}
                  </p>
                )}
                <p className="text-[10px] text-[#A0AEC0] text-center leading-relaxed">
                  封面要素：顶部 <span className="text-white/80">♪ hum2.cn</span> · 大字歌曲名 ·{' '}
                  <span className="text-white/80">制作人 @{user.nickname || '微信用户'}</span>
                  <br />
                  在下方照片上点「设为封面」可切换封面照片
                </p>
              </div>
            )}

            {/* 相册照片（1–10 张） */}
            {mvMode === 'custom_photo' && (
              <div className="bg-[#23272C] p-3 rounded-2xl border border-white/5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ImageIcon className="w-4 h-4 text-[#00B894] shrink-0" />
                    <span className="text-xs font-bold text-white">相册照片</span>
                    <span id="mv-photo-counter" className="text-[10px] font-mono text-[#00B894]">
                      {photos.length}/{MAX_MV_PHOTOS}
                    </span>
                  </div>
                  <button
                    id="btn-mv-add-photos"
                    disabled={photos.length >= MAX_MV_PHOTOS}
                    onClick={() => fileInputRef.current?.click()}
                    className="py-1.5 px-3 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer border border-white/10"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#00B894]" />
                    <span>{photos.length ? '继续添加' : '从相册选图'}</span>
                  </button>
                </div>

                {photos.length === 0 ? (
                  <button
                    id="mv-photo-empty"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full py-6 rounded-xl border-2 border-dashed border-white/15 hover:border-[#00B894]/60 text-[#A0AEC0] hover:text-white text-xs font-semibold flex flex-col items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Plus className="w-5 h-5" />
                    <span>点击选择 1–10 张照片</span>
                  </button>
                ) : (
                  <div id="mv-photo-grid" className="grid grid-cols-5 gap-1.5">
                    {photos.map((p, i) => {
                      const isCover = coverPhoto?.id === p.id;
                      return (
                        <div
                          key={p.id}
                          className={`relative aspect-[3/4] rounded-lg overflow-hidden border ${
                            isCover ? 'border-[#00B894] border-2' : 'border-white/10'
                          }`}
                        >
                          <img src={p.url} alt={`照片${i + 1}`} className="w-full h-full object-cover" />
                          <button
                            aria-label={`移除第${i + 1}张照片`}
                            onClick={(e) => {
                              e.stopPropagation();
                              removePhoto(p.id);
                            }}
                            className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/70 hover:bg-black text-white flex items-center justify-center cursor-pointer"
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                          <button
                            id={`mv-cover-pick-${i}`}
                            data-cover={isCover ? '1' : '0'}
                            onClick={() => pickCover(p.id)}
                            className={`absolute inset-x-0 bottom-0 py-0.5 text-[8px] font-bold flex items-center justify-center gap-0.5 cursor-pointer ${
                              isCover ? 'bg-[#00B894] text-white' : 'bg-black/65 text-white/80 hover:text-white'
                            }`}
                          >
                            {isCover ? (
                              <>
                                <Star className="w-2.5 h-2.5" />
                                <span>封面</span>
                              </>
                            ) : (
                              <span>设为封面</span>
                            )}
                          </button>
                        </div>
                      );
                    })}
                    {photos.length < MAX_MV_PHOTOS && (
                      <button
                        id="mv-photo-add-tile"
                        aria-label="继续添加照片"
                        onClick={() => fileInputRef.current?.click()}
                        className="aspect-[3/4] rounded-lg border border-dashed border-white/20 hover:border-[#00B894]/60 text-white/50 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                )}

                <p id="mv-hint-nofill" className="text-[10px] text-[#A0AEC0] flex items-start gap-1.5 leading-relaxed">
                  <Info className="w-3 h-3 mt-0.5 shrink-0 text-[#00B894]" />
                  <span>
                    建议用<span className="text-white/85 font-semibold">竖版照片</span>；横版会自动放大裁切，
                    <span className="text-white/85 font-semibold">画面撑满不留白</span>。最多 {MAX_MV_PHOTOS} 张，按顺序轮播。
                  </span>
                </p>
                {limitHint && (
                  <p id="mv-limit-hint" className="text-[10px] text-[#FFB86B] flex items-center gap-1">
                    <Flame className="w-3 h-3 shrink-0" />
                    <span>{limitHint}</span>
                  </p>
                )}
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
                  正在将 {photos.length > 1 ? `${photos.length} 张相册画面` : '相册画面'}
                  、微缩放动效与卡拉OK歌词合成中，无需等待云端排队…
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
                  <span>专属 MV 视频已合成完毕！</span>
                </div>
                <p className="text-[11px] text-white/90">
                  9:16 高清画质 · {fmtSec(shortSec)} 短歌版
                  {photos.length > 1 ? ` · ${photos.length} 张照片轮播` : ''} · 署名 @
                  {user.nickname || '微信用户'} 原创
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
                  <span>{isRendering ? '正在合成短视频…' : '立即合成 9:16 专属短视频 MV'}</span>
                </button>

                <div className="flex items-center justify-between px-1 text-[10px] text-[#A0AEC0]">
                  <span>💡 消耗 1 次制作机会（剩余 {remainingCount} 次）</span>
                  <button
                    onClick={onOpenPayModal}
                    className="text-[#00B894] font-bold hover:underline cursor-pointer"
                  >
                    获取更多次数 →
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  id="btn-mv-download-video"
                  onClick={() => {
                    haptics.buttonPress();
                    alert('🎬 已保存 9:16 高清短视频 MV 到手机相册！');
                  }}
                  className="py-3 px-3 rounded-2xl bg-white text-[#1A1A1A] font-bold text-xs shadow-md flex items-center justify-center gap-1.5 transition-transform active:scale-95 cursor-pointer"
                >
                  <Download className="w-4 h-4 text-[#1A1A1A]" />
                  <span>保存到相册</span>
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
                  <span>分享至视频号/朋友圈</span>
                </button>
              </div>
            )}
          </div>

          {/* Hidden File Input（支持一次多选） */}
          <input
            id="mv-file-input"
            type="file"
            ref={fileInputRef}
            onChange={handlePhotoSelect}
            accept="image/*"
            multiple
            className="hidden"
          />
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
