import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  Download,
  Copy,
  Check,
  Disc3,
  Sparkles,
  QrCode,
  Music2,
  Share2,
  Palette,
  Quote,
  ArrowLeft,
} from 'lucide-react';
import { appStore } from '../services/store';
import { copyText } from '../services/clipboard';
import { PageRoute } from '../types';
import { BRAND } from '../components/AiGeneratedBadge';

interface ShareExportPageProps {
  onNavigate: (route: PageRoute) => void;
}

export const ShareExportPage: React.FC<ShareExportPageProps> = ({ onNavigate }) => {
  const currentWork = appStore.getCurrentPlayingWork() || appStore.getWorks()[0];
  const [selectedTheme, setSelectedTheme] = useState<'warm' | 'dark' | 'emerald'>('warm');
  const [copiedCaption, setCopiedCaption] = useState(false);
  const [copyFallback, setCopyFallback] = useState('');
  const [savedSuccess, setSavedSuccess] = useState(false);

  if (!currentWork) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6">
        <p className="text-xs text-stone-500">未选择作品</p>
        <button
          onClick={() => onNavigate('works')}
          className="mt-3 px-4 py-2 bg-emerald-600 text-white rounded-xl text-xs"
        >
          返回作品库
        </button>
      </div>
    );
  }

  const highlightLyric = currentWork.lyrics[0]?.replace(/\[\d{2}:\d{2}\.\d{2}\]/, '').trim() ||
    '录下一声叹息 变成一抹诗意';

  const defaultCaption = `🎵 用我随手录的声音，AI 给写了一首专属新歌《${currentWork.title}》！\n\n“${highlightLyric}”\n\n风格：${currentWork.styleName} | ${BRAND}`;

  const handleCopyCaption = async () => {
    const ok = await copyText(defaultCaption);
    setCopiedCaption(ok);
    setCopyFallback(ok ? '' : defaultCaption);
    setTimeout(() => {
      setCopiedCaption(false);
    }, 2600);
  };

  const handleSaveToAlbum = () => {
    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 2500);
  };

  const themeClasses = {
    warm: 'bg-gradient-to-b from-amber-900/90 via-stone-900 to-black text-amber-50',
    dark: 'bg-gradient-to-b from-stone-800 via-stone-900 to-black text-stone-100',
    emerald: 'bg-gradient-to-b from-emerald-950 via-teal-950 to-stone-950 text-emerald-50',
  };

  return (
    <div className="flex-1 flex flex-col p-5 pb-8 overflow-y-auto">
      {/* Header */}
      <div className="flex items-center justify-between pt-1 mb-3">
        <div className="flex items-center gap-2">
          <button
            onClick={() => onNavigate('song')}
            className="p-1.5 rounded-full hover:bg-[#F0EFEC] text-[#2D3436] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h2 className="text-base font-semibold text-[#2D3436]">生成社交分享物料</h2>
            <p className="text-[11px] text-[#636E72]">竖版海报卡片 · 适合朋友圈与小红书</p>
          </div>
        </div>
      </div>

      {/* Vertical Poster Preview Canvas (9:16 aesthetic) */}
      <div className="relative mx-auto w-full max-w-[280px] aspect-[9/16] rounded-3xl overflow-hidden shadow-[0_20px_50px_rgba(0,0,0,0.15)] p-4 flex flex-col justify-between select-none border border-[#EEECE6]">
        {/* Background Image / Blur */}
        <img
          src={currentWork.coverUrl}
          alt={currentWork.title}
          className="absolute inset-0 w-full h-full object-cover scale-110 filter blur-xs"
          referrerPolicy="no-referrer"
        />
        <div className={`absolute inset-0 opacity-85 ${themeClasses[selectedTheme]}`} />

        {/* Top Branding in Poster */}
        <div className="relative z-10 flex items-center justify-between text-xs opacity-90">
          <div className="flex items-center gap-1.5 font-medium tracking-wider text-[11px]">
            <Music2 className="w-3.5 h-3.5 text-[#00B894]" />
            <span>{BRAND}</span>
          </div>
          <span className="text-[9px] px-2 py-0.5 rounded-full bg-white/20 backdrop-blur-md">
            {currentWork.styleName}
          </span>
        </div>

        {/* Center Disc & Quote */}
        <div className="relative z-10 flex flex-col items-center text-center my-auto px-2">
          <div className="w-28 h-28 rounded-full overflow-hidden border-2 border-white/40 shadow-xl mb-3">
            <img
              src={currentWork.coverUrl}
              alt={currentWork.title}
              className="w-full h-full object-cover"
              referrerPolicy="no-referrer"
            />
          </div>

          <h3 className="font-semibold text-base tracking-tight text-white drop-shadow-xs">
            《{currentWork.title}》
          </h3>
          <p className="text-[10px] text-white/70 mt-0.5">
            原声采样：{currentWork.inputDescription}
          </p>

          <div className="mt-4 p-2.5 rounded-2xl bg-white/10 backdrop-blur-md border border-white/15 w-full">
            <Quote className="w-3 h-3 text-[#00B894] mb-1 opacity-80" />
            <p className="text-xs font-medium text-white/95 leading-relaxed tracking-wide italic">
              “{highlightLyric}”
            </p>
          </div>
        </div>

        {/* Bottom QR & Subtle Watermark */}
        <div className="relative z-10 pt-2 border-t border-white/15 flex items-center justify-between">
          <div>
            <p className="text-[10px] font-semibold text-white">长按扫码 听完整歌曲</p>
            <p className="text-[8px] text-white/60">随便录点什么，AI还你一首歌</p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-white p-1 shadow-xs flex items-center justify-center">
            <QrCode className="w-7 h-7 text-[#1A1A1A]" />
          </div>
        </div>
      </div>

      {/* Theme Style Selector */}
      <div className="mt-4 flex items-center justify-center gap-3">
        <span className="text-xs font-medium text-[#636E72] flex items-center gap-1">
          <Palette className="w-3.5 h-3.5 text-[#1A1A1A]" />
          色调风格：
        </span>
        <div className="flex gap-2">
          {(['warm', 'dark', 'emerald'] as const).map((theme) => (
            <button
              key={theme}
              onClick={() => setSelectedTheme(theme)}
              className={`px-3 py-1 rounded-full text-xs font-medium transition-all cursor-pointer ${
                selectedTheme === theme
                  ? 'bg-[#1A1A1A] text-white shadow-xs'
                  : 'bg-[#F0EFEC] text-[#636E72] hover:bg-[#E0DED7]'
              }`}
            >
              {theme === 'warm' ? '暖阳复古' : theme === 'dark' ? '深邃黑胶' : '森林治愈'}
            </button>
          ))}
        </div>
      </div>

      {/* Action Buttons */}
      <div className="mt-5 space-y-2">
        <button
          id="btn-save-poster-album"
          onClick={handleSaveToAlbum}
          className="w-full py-3.5 px-4 rounded-2xl bg-[#1A1A1A] hover:bg-black active:scale-95 text-white font-medium text-xs shadow-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
        >
          {savedSuccess ? <Check className="w-4 h-4 text-[#00B894]" /> : <Download className="w-4 h-4" />}
          <span>{savedSuccess ? '已模拟保存至手机相册！' : '保存高清海报到相册'}</span>
        </button>

        <button
          id="btn-copy-social-caption"
          onClick={handleCopyCaption}
          className="w-full py-3 px-4 rounded-2xl bg-[#F0EFEC] hover:bg-[#E0DED7] text-[#2D3436] font-medium text-xs border border-[#EEECE6] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          {copiedCaption ? <Check className="w-4 h-4 text-[#00B894]" /> : <Copy className="w-4 h-4 text-[#1A1A1A]" />}
          <span>{copiedCaption ? '文案已复制到剪贴板！' : '一键复制朋友圈/小红书分享文案'}</span>
        </button>
      </div>

      {copyFallback && (
        <div className="mt-2 p-2.5 rounded-2xl bg-[#F0EFEC] border border-[#EEECE6]">
          <p className="text-[11px] font-medium text-[#2D3436] mb-1.5">
            自动复制受限，长按下方文案选中复制：
          </p>
          <textarea
            readOnly
            value={copyFallback}
            onFocus={(e) => e.currentTarget.select()}
            className="w-full h-20 text-[11px] leading-relaxed text-[#2D3436] bg-white rounded-lg p-2 border border-[#E0DED7] resize-none select-text"
          />
        </div>
      )}

      {/* Posting Guide Note */}
      <div className="mt-4 p-3 rounded-2xl bg-[#FDFCFB] border border-[#EEECE6] text-[11px] text-[#636E72] space-y-1">
        <p className="font-semibold text-[#2D3436]">💡 发布小指引：</p>
        <p>1. 点击上方保存海报至手机相册</p>
        <p>2. 打开微信朋友圈、小红书或视频号，选取刚保存的海报</p>
        <p>3. 粘贴已复制的文案即可发布分享</p>
      </div>
    </div>
  );
};
