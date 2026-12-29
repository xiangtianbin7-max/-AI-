/**
 * 「哼两句成歌」微信小程序主应用
 * 随便录点什么，AI 还你一首完整的歌。
 */

import React, { useState, useEffect } from 'react';
import { PageRoute, OrderPackage, SongWork } from './types';
import { appStore, ORDER_PACKAGES, type RechargeResult } from './services/store';
import { haptics } from './services/haptics';
import { Smartphone, Laptop, Shield } from 'lucide-react';
import { WeChatSimulator } from './components/WeChatSimulator';
import { WeChatPayModal } from './components/WeChatPayModal';
import { WeChatShareModal } from './components/WeChatShareModal';
import { MVMakerModal } from './components/MVMakerModal';
import { AudioExportModal } from './components/AudioExportModal';
import { WebFrontendStudio } from './components/WebFrontendStudio';
import { ShowcaseSection } from './components/ShowcaseSection';
import { IcpFooter } from './components/IcpFooter';

import { HomePage } from './pages/HomePage';
import { RecordReviewPage } from './pages/RecordReviewPage';
import { GeneratingPage } from './pages/GeneratingPage';
import { SongDetailPage } from './pages/SongDetailPage';
import { WorksPage } from './pages/WorksPage';
import { CreditsPage } from './pages/CreditsPage';
import { ShareExportPage } from './pages/ShareExportPage';
import { PrivacyPage } from './pages/PrivacyPage';
import { isLinkedToPhone } from './services/webLogin';

/**
 * 打开 hum2.cn 时先显示哪种界面：
 *   电脑宽屏（≥1024px、鼠标操作）→ 完整网页版；手机 / 平板 / 微信内 → 手机版界面。
 *   ?view=phone / ?view=web 可强制指定（方便分享链接和排查）。
 */
function initialDisplayMode(): 'wechat' | 'web_studio' {
  if (typeof window === 'undefined') return 'wechat';
  const view = new URLSearchParams(window.location.search).get('view');
  if (view === 'phone') return 'wechat';
  if (view === 'web') return 'web_studio';
  if (/MicroMessenger/i.test(navigator.userAgent)) return 'wechat';
  const wide = window.matchMedia?.('(min-width: 1024px) and (pointer: fine)').matches;
  return wide ? 'web_studio' : 'wechat';
}

export default function App() {
  const [currentRoute, setCurrentRoute] = useState<PageRoute>('home');
  const [routeHistory, setRouteHistory] = useState<PageRoute[]>(['home']);

  // Modals state
  const [isPayModalOpen, setIsPayModalOpen] = useState(false);
  const [selectedPkgToPay, setSelectedPkgToPay] = useState<OrderPackage | null>(null);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [selectedWorkToShare, setSelectedWorkToShare] = useState<SongWork | null>(null);
  const [isMVMakerModalOpen, setIsMVMakerModalOpen] = useState(false);
  const [selectedWorkForMV, setSelectedWorkForMV] = useState<SongWork | null>(null);
  const [isAudioExportModalOpen, setIsAudioExportModalOpen] = useState(false);
  const [selectedWorkForAudioExport, setSelectedWorkForAudioExport] = useState<SongWork | null>(null);

  // Multi-Platform Display Mode: 'wechat' (微信小程序) | 'web_studio' (hum2.cn 网页端) | 'admin_console' (hum2.cn 后台管理)
  const [displayMode, setDisplayMode] = useState<'wechat' | 'web_studio'>(initialDisplayMode);

  // Store Sync
  const [, setTick] = useState(0);

  useEffect(() => {
    const unsubscribe = appStore.subscribe(() => {
      setTick((t) => t + 1);
    });
    return unsubscribe;
  }, []);

  const navigateTo = (newRoute: PageRoute) => {
    if (newRoute === currentRoute) return;
    setRouteHistory((prev) => [...prev, newRoute]);
    setCurrentRoute(newRoute);
  };

  const handleBack = () => {
    if (routeHistory.length > 1) {
      const newHistory = [...routeHistory];
      newHistory.pop();
      const prevRoute = newHistory[newHistory.length - 1];
      setRouteHistory(newHistory);
      setCurrentRoute(prevRoute);
    } else {
      setCurrentRoute('home');
    }
  };

  // Pay Modal Triggers
  const handleOpenPayForPackage = (pkg: OrderPackage) => {
    setSelectedPkgToPay(pkg);
    setIsPayModalOpen(true);
  };

  const handleOpenDefaultPay = () => {
    const defaultPkg = ORDER_PACKAGES.find((p) => p.sku === 'credits_7_tier1') || ORDER_PACKAGES[0];
    setSelectedPkgToPay(defaultPkg);
    setIsPayModalOpen(true);
  };

  const handleConfirmPayment = async (pkg: OrderPackage): Promise<RechargeResult> => {
    return appStore.startRecharge(pkg.sku);
  };

  const handlePaid = async () => {
    await appStore.refreshCredits();
    setIsPayModalOpen(false);
  };

  // Share Modal Triggers
  const handleOpenShare = (work?: SongWork) => {
    const targetWork = work || appStore.getCurrentPlayingWork() || appStore.getWorks()[0];
    if (targetWork) {
      setSelectedWorkToShare(targetWork);
      setIsShareModalOpen(true);
    }
  };

  // MV Maker Modal Triggers
  const handleOpenMVMaker = (work?: SongWork) => {
    const targetWork = work || appStore.getCurrentPlayingWork() || appStore.getWorks()[0];
    if (targetWork) {
      setSelectedWorkForMV(targetWork);
      setIsMVMakerModalOpen(true);
    }
  };

  // Audio Export Modal Triggers (WAV & MP3)
  const handleOpenAudioExport = (work?: SongWork) => {
    const targetWork = work || appStore.getCurrentPlayingWork() || appStore.getWorks()[0];
    if (targetWork) {
      setSelectedWorkForAudioExport(targetWork);
      setIsAudioExportModalOpen(true);
    }
  };

  // Dynamic Navigation Titles
  const getNavTitle = (route: PageRoute): string => {
    switch (route) {
      case 'home':
        return '哼两句成歌';
      case 'record-review':
        return '确认声音片段';
      case 'generating':
        return 'AI 音乐工坊';
      case 'song':
        return '专属歌曲';
      case 'works':
        return '我的作品库';
      case 'credits':
      case 'mine':
        return '创作额度';
      case 'share-export':
        return '生成分享物料';
      case 'privacy':
        return '隐私与安全保障';
      default:
        return '哼两句成歌';
    }
  };

  const { count: remainingCount } = appStore.getRemainingGenerations();
  const canGoBack = !['home'].includes(currentRoute) && routeHistory.length > 1;
  const showDevModeSwitcher = import.meta.env.DEV;

  return (
    <>
      {/* Design/dev switcher only; production users never see admin/web debug controls. */}
      {showDevModeSwitcher && (
      <div className="fixed top-2.5 right-3.5 z-50 flex items-center gap-1 bg-[#16181B]/90 backdrop-blur-md p-1 rounded-2xl border border-[#30353C] shadow-2xl">
        <button
          onClick={() => {
            haptics.lightTick();
            setDisplayMode('wechat');
          }}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
            displayMode === 'wechat'
              ? 'bg-[#00B894] text-[#0A0D0F] shadow-sm font-bold'
              : 'text-[#A4ACB8] hover:text-white hover:bg-[#22272E]'
          }`}
          title="微信小程序真机模拟视图"
        >
          <Smartphone className="w-3.5 h-3.5" />
          <span>小程序版</span>
        </button>

        <button
          onClick={() => {
            haptics.lightTick();
            setDisplayMode('web_studio');
          }}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
            displayMode === 'web_studio'
              ? 'bg-[#00B894] text-[#0A0D0F] shadow-sm font-bold'
              : 'text-[#A4ACB8] hover:text-white hover:bg-[#22272E]'
          }`}
          title="hum2.cn 官方桌面网页端"
        >
          <Laptop className="w-3.5 h-3.5" />
          <span>hum2.cn 网页版</span>
        </button>

        <button
          onClick={() => {
            haptics.lightTick();
            window.location.href = '/admin.html';
          }}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
            false
              ? 'bg-[#00B894] text-[#0A0D0F] shadow-sm font-bold'
              : 'text-[#A4ACB8] hover:text-white hover:bg-[#22272E]'
          }`}
          title="hum2.cn 运营管理后台"
        >
          <Shield className="w-3.5 h-3.5" />
          <span>运营后台</span>
        </button>
      </div>
      )}

      {/* 1. hum2.cn DESKTOP WEB STUDIO */}
      {displayMode === 'web_studio' && (
        <WebFrontendStudio
          onSwitchToWeChat={() => setDisplayMode('wechat')}
          onOpenPayModal={(sku) => {
            const pkg = ORDER_PACKAGES.find((p) => p.sku === sku) || ORDER_PACKAGES[0];
            handleOpenPayForPackage(pkg);
          }}
        />
      )}

      {/* 3. WECHAT MINI PROGRAM SIMULATOR (移动端真机视图) */}
      {/* 宽屏电脑上：手机视图左边先放几首哼出来的歌（没登录的访客才显示；手机上不显示） */}
      {displayMode === 'wechat' && !isLinkedToPhone() && (
        <aside className="hidden xl:block fixed left-6 top-1/2 -translate-y-1/2 w-[320px] max-h-[90vh] overflow-y-auto z-20">
          <ShowcaseSection layout="side" />
        </aside>
      )}
      {displayMode === 'wechat' && (
        <WeChatSimulator
          currentRoute={currentRoute}
          onNavigate={navigateTo}
          canGoBack={canGoBack}
          onBack={handleBack}
          title={getNavTitle(currentRoute)}
          remainingCredits={remainingCount}
          onOpenWebStudio={() => setDisplayMode('web_studio')}
          onOpenAdminConsole={import.meta.env.DEV ? () => { window.location.href = '/admin.html'; } : undefined}
        >
          {currentRoute === 'home' && (
            <HomePage
              onNavigate={navigateTo}
              onOpenShareModal={(w) => handleOpenShare(w)}
              onOpenExportPoster={() => navigateTo('share-export')}
              onOpenPayModal={handleOpenDefaultPay}
            />
          )}
          {currentRoute === 'record-review' && (
            <RecordReviewPage
              onNavigate={navigateTo}
              onOpenPayModal={handleOpenDefaultPay}
            />
          )}
          {currentRoute === 'generating' && <GeneratingPage onNavigate={navigateTo} />}
          {currentRoute === 'song' && (
            <SongDetailPage
              onNavigate={navigateTo}
              onOpenShareModal={() => handleOpenShare()}
              onOpenExportPoster={() => navigateTo('share-export')}
              onOpenPayModal={handleOpenDefaultPay}
              onOpenMVMaker={() => handleOpenMVMaker()}
              onOpenAudioExport={() => handleOpenAudioExport()}
            />
          )}
          {currentRoute === 'works' && (
            <WorksPage
              onNavigate={navigateTo}
              onOpenShareModal={(w) => handleOpenShare(w)}
              onOpenMVMaker={(w) => handleOpenMVMaker(w)}
              onOpenAudioExport={(w) => handleOpenAudioExport(w)}
            />
          )}
          {(currentRoute === 'credits' || currentRoute === 'mine') && (
            <CreditsPage
              onNavigate={navigateTo}
              onSelectPackageToPay={handleOpenPayForPackage}
            />
          )}
          {currentRoute === 'share-export' && (
            <ShareExportPage onNavigate={navigateTo} />
          )}
          {currentRoute === 'privacy' && <PrivacyPage onNavigate={navigateTo} />}
        </WeChatSimulator>
      )}

      {/* WeChat Pay Bottom Sheet Modal */}
      <WeChatPayModal
        isOpen={isPayModalOpen}
        pkg={selectedPkgToPay}
        onClose={() => setIsPayModalOpen(false)}
        onConfirm={handleConfirmPayment}
        onPaid={handlePaid}
      />

      {/* 页脚：ICP 备案号（网站必须展示）+ 介绍页链接 */}
      <IcpFooter light={displayMode === 'web_studio'} />

      {/* WeChat Share Bottom Sheet Modal */}
      <WeChatShareModal
        isOpen={isShareModalOpen}
        work={selectedWorkToShare}
        onClose={() => setIsShareModalOpen(false)}
        onOpenExportPoster={() => navigateTo('share-export')}
        onOpenMVMaker={(w) => handleOpenMVMaker(w)}
        onOpenAudioExport={(w) => handleOpenAudioExport(w)}
      />

      {/* 9:16 Short Video MV Maker Modal (User Photo + Lyrics Sync) */}
      <MVMakerModal
        isOpen={isMVMakerModalOpen}
        work={selectedWorkForMV}
        user={appStore.getUser()}
        onClose={() => setIsMVMakerModalOpen(false)}
        onOpenPayModal={handleOpenDefaultPay}
        onOpenShareModal={(w) => handleOpenShare(w)}
      />

      {/* High-Quality Audio Export Modal (Lossless WAV & MP3) */}
      <AudioExportModal
        isOpen={isAudioExportModalOpen}
        work={selectedWorkForAudioExport}
        onClose={() => setIsAudioExportModalOpen(false)}
      />
    </>
  );
}
