import React, { useState, useEffect } from 'react';
import { IcpFooter } from './IcpFooter';
import {
  MoreHorizontal,
  CircleDot,
  ChevronLeft,
  Music,
  Compass,
  Sparkles,
  Smartphone,
  Maximize2,
  Shield,
  Layers,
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
  children: React.ReactNode;
}

const DESKTOP_NAV: { route: PageRoute; label: string; icon: typeof Music }[] = [
  { route: 'home', label: '成歌创作', icon: Music },
  { route: 'works', label: '我的作品', icon: Compass },
  { route: 'credits', label: '创作额度', icon: Sparkles },
  { route: 'privacy', label: '隐私与安全', icon: Shield },
];

export const WeChatSimulator: React.FC<WeChatSimulatorProps> = ({
  currentRoute,
  onNavigate,
  canGoBack,
  onBack,
  title,
  remainingCredits,
  children,
}) => {
  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(min-width: 1024px)').matches;
  });
  const [isFrameMode, setIsFrameMode] = useState<boolean>(true);
  const [isCapsuleMenuOpen, setIsCapsuleMenuOpen] = useState(false);
  const [capsuleToast, setCapsuleToast] = useState<string | null>(null);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = () => setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const showToast = (msg: string) => {
    setCapsuleToast(msg);
    setTimeout(() => setCapsuleToast(null), 2000);
  };

  const isTabVisible = ['home', 'works', 'credits'].includes(currentRoute);

  // ============================================================
  // 电脑端（lg 及以上）：侧边栏 + 宽内容区，替代手机真机框
  // ============================================================
  if (isDesktop) {
    const widthByRoute: Record<PageRoute, string> = {
      home: 'max-w-[540px]',
      song: 'max-w-2xl',
      'record-review': 'max-w-2xl',
      generating: 'max-w-2xl',
      'share-export': 'max-w-2xl',
      works: 'max-w-5xl',
      credits: 'max-w-5xl',
      privacy: 'max-w-4xl',
    };
    const contentWidth = widthByRoute[currentRoute] || 'max-w-2xl';

    return (
      <div className="min-h-screen bg-[#181B1C] text-[#2D3436] flex select-none font-sans">
        {/* 桌面侧边栏 */}
        <aside className="w-64 shrink-0 flex-col border-r border-[#262B2D] bg-[#141719] text-[#FDFCFB] hidden lg:flex">
          <div className="px-6 pt-8 pb-6 border-b border-[#262B2D]">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-[#00B894] flex items-center justify-center shadow-[0_8px_20px_rgba(0,184,148,0.35)]">
                <Music className="w-5 h-5 text-[#062018]" />
              </div>
              <div>
                <div className="font-semibold text-sm tracking-tight leading-tight">哼两句成歌</div>
                <div className="text-[10px] text-[#8A9096] mt-1">声音录制与 AI 音乐工坊</div>
              </div>
            </div>
          </div>

          <nav className="flex-1 px-3 py-5 space-y-1">
            {DESKTOP_NAV.map((item) => {
              const active = currentRoute === item.route;
              const Icon = item.icon;
              return (
                <button
                  key={item.route}
                  onClick={() => {
                    haptics.lightTick();
                    onNavigate(item.route);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#1E2426] text-[#FDFCFB] font-medium border border-[#2A3033]'
                      : 'text-[#9AA5A8] hover:text-[#FDFCFB] hover:bg-[#1A1F21]'
                  }`}
                >
                  <Icon className={`w-4 h-4 ${active ? 'text-[#00B894]' : ''}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="px-4 pb-6">
            <div className="rounded-2xl bg-[#1E2426] border border-[#2A3033] p-4">
              <div className="text-[10px] text-[#8A9096]">剩余创作次数</div>
              <div className="mt-1 flex items-baseline gap-1">
                <span className="text-3xl font-light text-[#00B894] tabular-nums">{remainingCredits}</span>
                <span className="text-xs text-[#8A9096]">次</span>
              </div>
            </div>
            <p className="text-[10px] text-[#6B767A] mt-4 leading-relaxed">
              歌曲与歌词均由 AI 生成，已按法规显著标识。
            </p>
            <div className="mt-3">
              <IcpFooter />
            </div>
          </div>
        </aside>

        {/* 桌面主内容区 */}
        <div className="flex-1 flex flex-col min-w-0 min-h-screen">
          <header className="h-14 shrink-0 flex items-center justify-between px-8 border-b border-[#262B2D] bg-[#181B1C]">
            <h1 className="text-sm font-semibold text-[#FDFCFB] tracking-tight">{title}</h1>
            <div className="flex items-center gap-2 text-xs text-[#8A9096]">
              <span>当前可用</span>
              <span className="px-2 py-0.5 rounded-full bg-[#1E2426] border border-[#2A3033] text-[#00B894] font-medium tabular-nums">
                {remainingCredits} 次
              </span>
            </div>
          </header>

          <main className="flex-1 overflow-y-auto bg-[#FDFCFB] flex flex-col">
            <div className={`flex-1 w-full mx-auto flex flex-col ${contentWidth} px-6 py-6`}>
              {children}
            </div>
          </main>
        </div>
      </div>
    );
  }

  // ============================================================
  // 手机 / 平板（lg 以下）：维持原微信真机框，行为不变
  // ============================================================
  return (
    <div className="min-h-screen bg-[#1E2325] text-[#2D3436] flex flex-col items-center justify-center p-0 sm:p-4 md:p-6 select-none font-sans">
      {/* Top Utility Switcher for Previewer */}
      <header className="w-full max-w-md hidden sm:flex items-center justify-between px-3 py-2 text-xs text-[#B2BEC3]">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-[#00B894] animate-pulse" />
          <span className="font-medium text-[#FDFCFB] tracking-tight">哼两句成歌</span>
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#2D3436] text-[#B2BEC3] border border-[#3E4649]">
            Clean Minimalism
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setIsFrameMode(!isFrameMode)}
            className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#2D3436] hover:bg-[#3E4649] text-[#FDFCFB] border border-[#3E4649] transition-colors cursor-pointer text-xs"
          >
            {isFrameMode ? (
              <>
                <Maximize2 className="w-3.5 h-3.5 text-[#B2BEC3]" />
                <span>铺满展示</span>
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

      {/* Main Container */}
      <main
        className={`relative w-full ${
          isFrameMode
            ? 'max-w-[410px] h-[100dvh] sm:h-[844px] sm:rounded-[44px] sm:border-[8px] sm:border-[#2D3436] sm:shadow-[0_30px_70px_rgba(0,0,0,0.4)]'
            : 'max-w-xl min-h-[100dvh] sm:min-h-[844px] sm:rounded-3xl sm:border border-[#3E4649]'
        } bg-[#FDFCFB] text-[#2D3436] overflow-hidden flex flex-col transition-all duration-300`}
      >
        {/* WeChat Navigation Bar */}
        <div className="relative w-full h-11 px-3.5 flex items-center justify-between bg-[#FDFCFB]/90 backdrop-blur-md border-b border-[#F0EFEA] shrink-0 z-30">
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

            {/* Tab 3: Credits */}
            <button
              id="tab-nav-credits"
              onClick={() => {
                haptics.lightTick();
                onNavigate('credits');
              }}
              className={`flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                currentRoute === 'credits' ? 'text-[#1A1A1A] font-semibold' : 'text-[#B2BEC3] hover:text-[#636E72]'
              }`}
            >
              <div className="relative">
                <Sparkles className="w-5 h-5" />
                {remainingCredits > 0 && (
                  <span className="absolute -top-1 -right-2 px-1.5 py-0.2 bg-[#00B894] text-white font-bold text-[9px] rounded-full leading-none">
                    {remainingCredits}
                  </span>
                )}
                {currentRoute === 'credits' && (
                  <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 bg-[#1A1A1A] rounded-full" />
                )}
              </div>
              <span className="text-[11px]">创作额度</span>
            </button>
          </footer>
        )}
      </main>

      {/* 站点页脚：ICP 备案号（合规硬要求）。未配置 VITE_ICP_NO 时组件返回 null，不渲染占位 */}
      <IcpFooter />
    </div>
  );
};
