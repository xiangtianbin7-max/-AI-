import React, { useState } from 'react';
import {
  MoreHorizontal,
  CircleDot,
  ChevronLeft,
  Music,
  Compass,
  Sparkles,
  User,
  Smartphone,
  Maximize2,
  Shield,
  Layers,
  HelpCircle,
  Share2,
  FileCode2,
  Laptop,
  Globe,
} from 'lucide-react';
import { PageRoute } from '../types';
import { haptics } from '../services/haptics';

interface WeChatSimulatorProps {
  currentRoute: PageRoute;
  onNavigate: (route: PageRoute) => void;
  canGoBack: boolean;
  onBack: () => void;
  title: string;
  remainingCredits: number;
  onOpenCodeHandoff?: () => void;
  onOpenWebStudio?: () => void;
  onOpenAdminConsole?: () => void;
  children: React.ReactNode;
}

export const WeChatSimulator: React.FC<WeChatSimulatorProps> = ({
  currentRoute,
  onNavigate,
  canGoBack,
  onBack,
  title,
  remainingCredits,
  onOpenCodeHandoff,
  onOpenWebStudio,
  onOpenAdminConsole,
  children,
}) => {
  const [isFrameMode, setIsFrameMode] = useState<boolean>(true);
  const [isCapsuleMenuOpen, setIsCapsuleMenuOpen] = useState(false);
  const [capsuleToast, setCapsuleToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setCapsuleToast(msg);
    setTimeout(() => setCapsuleToast(null), 2000);
  };

  const isTabVisible = ['home', 'works', 'mine', 'credits'].includes(currentRoute);

  return (
    <div className="min-h-screen bg-[#1E2325] text-[#2D3436] flex flex-col items-center justify-center p-0 sm:p-4 md:p-6 select-none font-sans">
      {/* Top Utility Switcher for Previewer */}
      <header className="w-full max-w-md hidden sm:flex items-center justify-between px-3 py-2 text-xs text-[#B2BEC3]">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-[#00B894] animate-pulse" />
          <span className="font-medium text-[#FDFCFB] tracking-tight">哼两句成歌</span>
          {onOpenCodeHandoff && (
            <button
              onClick={() => {
                haptics.buttonPress();
                onOpenCodeHandoff();
              }}
              className="text-[10px] px-2 py-0.5 rounded-full bg-[#00FF66]/20 text-[#00FF66] hover:bg-[#00FF66]/30 border border-[#00FF66]/40 cursor-pointer font-mono flex items-center gap-1 transition-colors"
            >
              <FileCode2 className="w-3 h-3" />
              <span>小程序原生工程</span>
            </button>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {onOpenWebStudio && (
            <button
              onClick={() => {
                haptics.buttonPress();
                onOpenWebStudio();
              }}
              className="text-[10px] px-2 py-0.5 rounded-full bg-[#1F2327] hover:bg-[#282E34] text-[#A5AFBC] hover:text-white border border-[#323942] cursor-pointer flex items-center gap-1 transition-colors"
              title="切换为 hum2.cn 桌面网页版"
            >
              <Laptop className="w-3 h-3 text-[#00FF88]" />
              <span>网页版</span>
            </button>
          )}
          {onOpenAdminConsole && (
            <button
              onClick={() => {
                haptics.buttonPress();
                onOpenAdminConsole();
              }}
              className="text-[10px] px-2 py-0.5 rounded-full bg-[#1F2327] hover:bg-[#282E34] text-[#A5AFBC] hover:text-white border border-[#323942] cursor-pointer flex items-center gap-1 transition-colors"
              title="切换为 hum2.cn 运营管理后台"
            >
              <Shield className="w-3 h-3 text-[#FFA028]" />
              <span>后台</span>
            </button>
          )}
          <button
            onClick={() => setIsFrameMode(!isFrameMode)}
            className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#2D3436] hover:bg-[#3E4649] text-[#FDFCFB] border border-[#3E4649] transition-colors cursor-pointer text-xs"
          >
            {isFrameMode ? (
              <>
                <Maximize2 className="w-3.5 h-3.5 text-[#B2BEC3]" />
                <span>铺满</span>
              </>
            ) : (
              <>
                <Smartphone className="w-3.5 h-3.5 text-[#00B894]" />
                <span>真机框</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* Main Container: Fully adaptive to viewport */}
      <main
        className={`relative w-full ${
          isFrameMode
            ? 'max-w-[420px] h-[100dvh] sm:h-[844px] sm:rounded-[36px] sm:border-[6px] sm:border-[#2D3436] sm:shadow-[0_25px_60px_rgba(0,0,0,0.35)]'
            : 'max-w-xl min-h-[100dvh] sm:h-[844px] sm:rounded-3xl sm:border border-[#3E4649]'
        } bg-[#FDFCFB] text-[#2D3436] overflow-hidden flex flex-col transition-all duration-300`}
      >
        {/* WeChat Navigation Bar (True WeChat Mini Program Title & Capsule) */}
        <div className="relative w-full h-11 px-3.5 flex items-center justify-between bg-[#FDFCFB]/95 backdrop-blur-md border-b border-[#F0EFEA] shrink-0 z-30">
          <div className="flex items-center gap-1 min-w-16">
            {canGoBack ? (
              <button
                id="btn-nav-back"
                onClick={() => {
                  haptics.lightTick();
                  onBack();
                }}
                className="flex items-center text-[#2D3436] hover:text-[#1A1A1A] active:opacity-60 -ml-1 p-1 cursor-pointer transition-colors"
              >
                <ChevronLeft className="w-5 h-5" />
                <span className="text-xs font-medium -ml-0.5">返回</span>
              </button>
            ) : (
              <button
                onClick={() => {
                  haptics.lightTick();
                  onNavigate('privacy');
                }}
                className="text-[#636E72] hover:text-[#2D3436] p-1 flex items-center gap-1 cursor-pointer transition-colors"
                title="隐私说明"
              >
                <Shield className="w-4 h-4 text-[#636E72]" />
              </button>
            )}
          </div>

          {/* Nav Title */}
          <div className="flex-1 text-center font-semibold text-sm text-[#2D3436] tracking-tight truncate px-2">
            {title}
          </div>

          {/* WeChat Capsule Button (胶囊按钮: ··· ⭕) */}
          <div className="relative min-w-16 flex justify-end">
            <div className="flex items-center bg-white/90 border border-[#E0DED7] rounded-full px-2 py-0.5 gap-1.5 shadow-[0_2px_8px_rgba(0,0,0,0.03)]">
              <button
                id="btn-capsule-more"
                onClick={() => setIsCapsuleMenuOpen(!isCapsuleMenuOpen)}
                className="text-[#2D3436] hover:text-[#1A1A1A] active:opacity-60 p-0.5 cursor-pointer"
                title="小程序选项"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
              <div className="w-px h-3 bg-[#E0DED7]" />
              <button
                id="btn-capsule-close"
                onClick={() => showToast('已最小化')}
                className="text-[#2D3436] hover:text-[#1A1A1A] active:opacity-60 p-0.5 cursor-pointer"
                title="关闭/最小化"
              >
                <CircleDot className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Capsule Popup Menu */}
            {isCapsuleMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setIsCapsuleMenuOpen(false)}
                />
                <div className="absolute top-8 right-0 w-44 bg-white/95 backdrop-blur-md rounded-2xl shadow-[0_15px_40px_rgba(0,0,0,0.08)] border border-[#EEECE6] p-1.5 z-50 text-xs text-[#2D3436] space-y-1">
                  <button
                    onClick={() => {
                      setIsCapsuleMenuOpen(false);
                      onNavigate('privacy');
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-[#F0EFEC] text-left cursor-pointer transition-colors"
                  >
                    <Shield className="w-4 h-4 text-[#00B894]" />
                    <span>关于与隐私承诺</span>
                  </button>
                  <button
                    onClick={() => {
                      setIsCapsuleMenuOpen(false);
                      onNavigate('credits');
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-[#F0EFEC] text-left cursor-pointer transition-colors"
                  >
                    <Sparkles className="w-4 h-4 text-[#1A1A1A]" />
                    <span>创作额度与次数</span>
                  </button>
                  <div className="w-full h-px bg-[#F0EFEA] my-1" />
                  <button
                    onClick={() => {
                      setIsCapsuleMenuOpen(false);
                      showToast('已添加到桌面');
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-[#F0EFEC] text-left cursor-pointer text-[#636E72] transition-colors"
                  >
                    <Layers className="w-4 h-4" />
                    <span>添加到桌面</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Global Toast for WeChat Simulator */}
        {capsuleToast && (
          <div className="absolute top-24 left-1/2 -translate-x-1/2 z-50 bg-[#1A1A1A] text-white text-xs px-4 py-2 rounded-full shadow-lg backdrop-blur-md animate-fade-in">
            {capsuleToast}
          </div>
        )}

        {/* Scrollable Viewport Content */}
        <div className="flex-1 overflow-y-auto overscroll-contain flex flex-col relative bg-[#FDFCFB]">
          {children}
        </div>

        {/* WeChat Bottom Tab Bar (When in main tabs) */}
        {isTabVisible && (
          <footer className="h-14 bg-[#FDFCFB]/95 backdrop-blur-md border-t border-[#F0EFEA] px-6 flex items-center justify-around shrink-0 z-30">
            {/* Tab 1: Home / Record */}
            <button
              id="tab-nav-home"
              onClick={() => {
                haptics.lightTick();
                onNavigate('home');
              }}
              className={`flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                currentRoute === 'home' ? 'text-[#1A1A1A] font-semibold' : 'text-[#B2BEC3] hover:text-[#636E72]'
              }`}
            >
              <div className="relative">
                <Music className="w-5 h-5" />
                {currentRoute === 'home' && (
                  <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 bg-[#1A1A1A] rounded-full" />
                )}
              </div>
              <span className="text-[11px]">成歌</span>
            </button>

            {/* Tab 2: Works */}
            <button
              id="tab-nav-works"
              onClick={() => {
                haptics.lightTick();
                onNavigate('works');
              }}
              className={`flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                currentRoute === 'works' ? 'text-[#1A1A1A] font-semibold' : 'text-[#B2BEC3] hover:text-[#636E72]'
              }`}
            >
              <div className="relative">
                <Compass className="w-5 h-5" />
                {currentRoute === 'works' && (
                  <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 bg-[#1A1A1A] rounded-full" />
                )}
              </div>
              <span className="text-[11px]">我的作品</span>
            </button>

            {/* Tab 3: 创作额度 (Credits) */}
            <button
              id="tab-nav-mine"
              onClick={() => {
                haptics.lightTick();
                onNavigate('credits');
              }}
              className={`flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                currentRoute === 'credits' || currentRoute === 'mine'
                  ? 'text-[#1A1A1A] font-semibold'
                  : 'text-[#B2BEC3] hover:text-[#636E72]'
              }`}
            >
              <div className="relative">
                <Sparkles className="w-5 h-5" />
                {remainingCredits > 0 && (
                  <span className="absolute -top-1 -right-2 px-1.5 py-0.2 bg-[#00B894] text-white font-bold text-[9px] rounded-full leading-none">
                    {remainingCredits}
                  </span>
                )}
                {(currentRoute === 'credits' || currentRoute === 'mine') && (
                  <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 bg-[#1A1A1A] rounded-full" />
                )}
              </div>
              <span className="text-[11px]">创作额度</span>
            </button>
          </footer>
        )}
      </main>
    </div>
  );
};
