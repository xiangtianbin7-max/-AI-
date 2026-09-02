/**
 * 「哼两句成歌」微信小程序主应用
 * 随便录点什么，AI 还你一首完整的歌。
 */

import React, { useState, useEffect } from 'react';
import { PageRoute, OrderPackage, SongWork } from './types';
import { appStore } from './services/store';
import { WeChatSimulator } from './components/WeChatSimulator';
import { WeChatPayModal } from './components/WeChatPayModal';
import { WeChatShareModal } from './components/WeChatShareModal';
import { MVMakerModal } from './components/MVMakerModal';

import { HomePage } from './pages/HomePage';
import { RecordReviewPage } from './pages/RecordReviewPage';
import { GeneratingPage } from './pages/GeneratingPage';
import { SongDetailPage } from './pages/SongDetailPage';
import { WorksPage } from './pages/WorksPage';
import { CreditsPage } from './pages/CreditsPage';
import { ShareExportPage } from './pages/ShareExportPage';
import { PrivacyPage } from './pages/PrivacyPage';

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
    const { order, pkg: packageObj } = appStore.createOrder(pkg.sku);
    setSelectedPkgToPay(packageObj);
    setIsPayModalOpen(true);
  };

  const handleOpenDefaultPay = () => {
    const defaultPkg = appStore.createOrder('credits_5_tier1');
    setSelectedPkgToPay(defaultPkg.pkg);
    setIsPayModalOpen(true);
  };

  const handlePaySuccess = async () => {
    const orders = appStore.getOrders();
    if (orders.length > 0) {
      await appStore.confirmPayment(orders[0].id);
    }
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
        return '创作额度与次数';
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

  return (
    <>
      <WeChatSimulator
        currentRoute={currentRoute}
        onNavigate={navigateTo}
        canGoBack={canGoBack}
        onBack={handleBack}
        title={getNavTitle(currentRoute)}
        remainingCredits={remainingCount}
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
          />
        )}
        {currentRoute === 'works' && (
          <WorksPage
            onNavigate={navigateTo}
            onOpenShareModal={(w) => handleOpenShare(w)}
            onOpenMVMaker={(w) => handleOpenMVMaker(w)}
          />
        )}
        {currentRoute === 'credits' && (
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

      {/* WeChat Pay Bottom Sheet Modal */}
      <WeChatPayModal
        isOpen={isPayModalOpen}
        pkg={selectedPkgToPay}
        onClose={() => setIsPayModalOpen(false)}
        onPaySuccess={handlePaySuccess}
      />

      {/* WeChat Share Bottom Sheet Modal */}
      <WeChatShareModal
        isOpen={isShareModalOpen}
        work={selectedWorkToShare}
        onClose={() => setIsShareModalOpen(false)}
        onOpenExportPoster={() => navigateTo('share-export')}
        onOpenMVMaker={(w) => handleOpenMVMaker(w)}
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
    </>
  );
}
