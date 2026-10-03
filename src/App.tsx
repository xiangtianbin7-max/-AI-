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

const ALL_ROUTES: PageRoute[] = [
  'home',
  'record-review',
  'generating',
  'song',
  'works',
  'credits',
  'share-export',
  'privacy',
];

/**
 * 路由深链：`#/song`、`#/works`、`#/song?modal=share,mv` 等。
 * 用途一（对外）：海报二维码 / 分享链接扫码直达作品页——ShareExportPage 上
 *                「长按扫码 听完整歌曲」承诺的就是这个能力。
 * 用途二（对内）：QA 冒烟测试可以直接对每个页面/弹窗取快照，不必手点。
 */
function parseDeepLink(): { route: PageRoute; modals: string[] } {
  if (typeof window === 'undefined') return { route: 'home', modals: [] };
  const raw = window.location.hash.replace(/^#\/?/, '');
  if (!raw) return { route: 'home', modals: [] };
  const [pathPart, queryPart] = raw.split('?');
  const path = (pathPart || '').replace(/\/+$/, '');
  const route = (ALL_ROUTES as string[]).includes(path) ? (path as PageRoute) : 'home';
  const modals = (new URLSearchParams(queryPart || '').get('modal') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return { route, modals };
}

export default function App() {
  const initial = parseDeepLink();
  const [currentRoute, setCurrentRoute] = useState<PageRoute>(initial.route);
  const [routeHistory, setRouteHistory] = useState<PageRoute[]>([initial.route]);

  // Modals state
  const [isPayModalOpen, setIsPayModalOpen] = useState(initial.modals.includes('pay'));
  const [selectedPkgToPay, setSelectedPkgToPay] = useState<OrderPackage | null>(null);
  const [isShareModalOpen, setIsShareModalOpen] = useState(initial.modals.includes('share'));
  const [selectedWorkToShare, setSelectedWorkToShare] = useState<SongWork | null>(null);
  const [isMVMakerModalOpen, setIsMVMakerModalOpen] = useState(initial.modals.includes('mv'));
  const [selectedWorkForMV, setSelectedWorkForMV] = useState<SongWork | null>(null);

  // Store Sync
  const [, setTick] = useState(0);

  useEffect(() => {
    const unsubscribe = appStore.subscribe(() => {
      setTick((t) => t + 1);
    });
    return unsubscribe;
  }, []);

  // 深链初始化：弹窗需要一条作品才能渲染，这里从作品库里取第一首兜底
  useEffect(() => {
    const link = parseDeepLink();
    const fallbackWork = appStore.getWorks()[0];
    if (link.modals.includes('share') && fallbackWork && !selectedWorkToShare) {
      setSelectedWorkToShare(fallbackWork);
    }
    if (link.modals.includes('mv') && fallbackWork && !selectedWorkForMV) {
      setSelectedWorkForMV(fallbackWork);
    }
    if (link.modals.includes('pay') && !selectedPkgToPay) {
      // 与「点任意充值入口」走同一条路径，保证弹窗里的套餐/价格是真实的
      setSelectedPkgToPay(appStore.createOrder('credits_5_tier1').pkg);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 监听 hash 变化（扫码/外链跳转、以及 QA 脚本切换页面）
  useEffect(() => {
    const onHashChange = () => {
      const link = parseDeepLink();
      setCurrentRoute(link.route);
      setRouteHistory((prev) => (prev[prev.length - 1] === link.route ? prev : [...prev, link.route]));

      // 弹窗必须带一条作品才能渲染，这里补上目标作品
      const targetWork = appStore.getCurrentPlayingWork() || appStore.getWorks()[0] || null;
      if (link.modals.includes('share')) setSelectedWorkToShare(targetWork);
      if (link.modals.includes('mv')) setSelectedWorkForMV(targetWork);
      if (link.modals.includes('pay')) setSelectedPkgToPay(appStore.createOrder('credits_5_tier1').pkg);

      setIsShareModalOpen(link.modals.includes('share'));
      setIsMVMakerModalOpen(link.modals.includes('mv'));
      setIsPayModalOpen(link.modals.includes('pay'));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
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

  const handlePayConfirm = async (pkg: OrderPackage) => {
    return appStore.startRecharge(pkg.sku);
  };

  const handlePayPaid = () => {
    setIsPayModalOpen(false);
  };

  // H5 支付回跳：微信收银台跳回站点后，兜底确认支付结果并刷新余额
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('wxpay_back')) {
      appStore.checkReturnedPayment().catch(() => {});
    }
  }, []);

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
        onConfirm={handlePayConfirm}
        onPaid={handlePayPaid}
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

      {/* S2 · 运营后台入口（极低调，仅供运维/QA 发现）。
          后台已拆为独立构建产物 admin.html —— 这里只是跳转，不再把后台代码打进用户包。
          ⚠️ z-index 必须 < 50：所有弹层（分享/MV/支付）都是 fixed z-50，
             本入口若也用 z-50，会排在弹层之后形成「最后一个最高层固定元素」，
             既在弹层打开时破坏观感，也会让依赖该启发式的自动化走查（clickInTop）全部找错元素。 */}
      <a
        href="/admin.html"
        data-qa-chrome="admin-entry"
        className="fixed bottom-2 right-2 z-30 text-[10px] text-[#B2BEC3] hover:text-[#636E72] opacity-40 hover:opacity-100 transition-opacity underline-offset-2 hover:underline"
      >
        运营后台
      </a>
    </>
  );
}
