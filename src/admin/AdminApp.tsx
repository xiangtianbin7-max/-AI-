/**
 * 管理后台外壳
 *
 * 路由：用 hash 子路径表示，例如 `#/admin`、`#/admin/users`。
 * 不在主 App 的微信模拟器内渲染 —— 这是桌面运维工具，套手机框反而不便。
 *
 * 鉴权：首次进入需输入 ADMIN_TOKEN（仅存 sessionStorage）。令牌错/未配置时，
 * 各页面会显示对应错误并提示重新输入。
 */
import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  TrendingUp,
  Filter,
  Megaphone,
  MousePointerClick,
  Clock3,
  Users,
  ReceiptText,
  Database,
  Webhook,
  LogOut,
  Smartphone,
  ShieldAlert,
  Activity,
} from 'lucide-react';
import { getAdminToken, setAdminToken, validateAdminToken } from './adminApi';
import { Button, Input, Panel } from './ui';
import { OverviewPage } from './pages/Dashboard';
import { GrowthPage } from './pages/Growth';
import { FunnelPage } from './pages/Funnel';
import { ChannelsPage } from './pages/Channels';
import { HomeUxPage } from './pages/HomeUx';
import { QualityPage } from './pages/Quality';
import { HabitsPage } from './pages/Habits';
import { UsersPage } from './pages/Users';
import { OrdersPage } from './pages/Orders';
import { AssetsPage } from './pages/Assets';
import { ApisPage } from './pages/Apis';

export type AdminRoute = 'overview' | 'growth' | 'funnel' | 'channels' | 'home' | 'quality' | 'habits' | 'users' | 'orders' | 'assets' | 'apis';

const NAV: { key: AdminRoute; label: string; icon: React.FC<{ className?: string }>; desc: string; group: string }[] = [
  { key: 'overview', label: '经营总览', icon: LayoutDashboard, desc: '用户、生成、营收、成本、毛利', group: '经营' },
  { key: 'growth', label: '增长与留存', icon: TrendingUp, desc: '每日新增、累计曲线、新人留存', group: '经营' },
  { key: 'orders', label: '订单财务', icon: ReceiptText, desc: '营收、支付、复购、成本构成、订单明细', group: '经营' },
  { key: 'funnel', label: '转化漏斗', icon: Filter, desc: '从进入到付费，每一步还剩多少人', group: '用户' },
  { key: 'channels', label: '渠道与广告', icon: Megaphone, desc: '来源、分享、广告花费与回本', group: '用户' },
  { key: 'home', label: '首页体验', icon: MousePointerClick, desc: '停留时长、看懂率、秒退、主动反馈', group: '用户' },
  { key: 'quality', label: '歌曲质量与传播', icon: Activity, desc: '听完率、出歌耗时、分享带来的新创作者、报错', group: '用户' },
  { key: 'habits', label: '用户习惯', icon: Clock3, desc: '活跃时段、风格偏好、创作频率、分群', group: '用户' },
  { key: 'users', label: '用户明细', icon: Users, desc: '署名、来源、行为、付费，逐人可查', group: '用户' },
  { key: 'assets', label: '资产运维', icon: Database, desc: '作品、存储、对账', group: '系统' },
  { key: 'apis', label: '接口注册表', icon: Webhook, desc: '可观测、启停、同步', group: '系统' },
];

/**
 * 后台是否作为**独立页面**运行（/admin.html），而不是嵌在小程序主包里（#/admin）。
 * 两者共用同一套组件，但「返回小程序」的落点不同：独立页要跳回站点根，嵌在主包里只需切 hash。
 */
const STANDALONE =
  typeof window !== 'undefined' && /(^|\/)admin\.html($|\?|#)/.test(window.location.pathname || '');

function currentSubRoute(): AdminRoute {
  if (typeof window === 'undefined') return 'overview';
  // 兼容两种宿主：独立页 `#/users`，主包内嵌 `#/admin/users`
  const raw = window.location.hash.replace(/^#/, '').replace(/^\/?admin\/?/, '').replace(/^\//, '');
  const key = raw.split('?')[0] || 'overview';
  return (NAV.find((n) => n.key === key)?.key as AdminRoute) || 'overview';
}

function go(sub: AdminRoute, query = '') {
  window.location.hash = `#/${sub}${query ? `?${query}` : ''}`;
}

/** 回到用户端：独立构建跳站点根，主包内嵌切回首页 hash。 */
function backToApp() {
  if (STANDALONE) window.location.href = '/';
  else window.location.hash = '#/home';
}

export const AdminApp: React.FC = () => {
  const [authorized, setAuthorized] = useState(false);
  const [checking, setChecking] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [input, setInput] = useState('');
  const [route, setRoute] = useState<AdminRoute>(() => currentSubRoute());

  useEffect(() => {
    let active = true;
    const saved = getAdminToken();
    if (saved) {
      setChecking(true);
      validateAdminToken(saved).then(() => {
        if (active) setAuthorized(true);
      }).catch(() => {
        if (active) { setAdminToken(''); setLoginError('登录已失效，请重新输入管理令牌。'); }
      }).finally(() => { if (active) setChecking(false); });
    }
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const onHash = () => setRoute(currentSubRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // 令牌未设置 → 登录闸
  if (!authorized) {
    const submit = async () => {
      const t = input.trim();
      if (!t || checking) return;
      setChecking(true);
      setLoginError('');
      try {
        await validateAdminToken(t);
        setAdminToken(t);
        setAuthorized(true);
        setInput('');
      } catch (e) {
        setLoginError(e instanceof Error ? e.message : '后台暂时无法连接。');
      } finally { setChecking(false); }
    };
    return (
      <div className="adm-root min-h-screen flex items-center justify-center p-4">
        <Panel className="w-full max-w-sm" title={<span className="flex items-center gap-2"><ShieldAlert className="w-4 h-4" />管理后台登录</span>}>
          <p className="adm-meta mb-4">
            输入服务端 <code className="bg-[#F1F1EE] px-1 rounded">ADMIN_TOKEN</code> 进入。令牌只存在这个浏览器标签页里，关闭即失效。
          </p>
          <Input
            type="password"
            placeholder="ADMIN_TOKEN"
            value={input}
            autoFocus
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
          {loginError && <p role="alert" className="adm-meta !text-[#B42828] mt-3">{loginError}</p>}
          <Button tone="dark" className="w-full mt-3" onClick={submit} disabled={checking || !input.trim()}>
            {checking ? '正在验证…' : '进入后台'}
          </Button>
          <button
            onClick={() => (backToApp())}
            className="w-full text-center adm-meta mt-3 hover:text-[#16181B] cursor-pointer"
          >
            返回小程序
          </button>
        </Panel>
      </div>
    );
  }

  const active = NAV.find((n) => n.key === route) || NAV[0];

  let lastGroup = '';
  return (
    <div className="adm-root min-h-screen flex">
      <aside className="w-56 shrink-0 bg-[#121314] flex flex-col sticky top-0 h-screen">
        <div className="px-5 py-5 border-b border-[#232527]">
          <div className="flex items-center gap-2.5">
            <span className="w-7 h-7 rounded-md bg-white text-[#121314] grid place-items-center text-[13px] font-semibold">哼</span>
            <span className="text-[14px] font-semibold text-white">运营后台</span>
          </div>
          <p className="text-[12px] text-[#7A7F85] mt-1.5">哼两句成歌</p>
        </div>
        <nav className="flex-1 px-2 pb-3 overflow-y-auto">
          {NAV.map((n) => {
            const Icon = n.icon;
            const header = n.group !== lastGroup ? n.group : '';
            lastGroup = n.group;
            return (
              <React.Fragment key={n.key}>
                {header && <div className="adm-nav-group">{header}</div>}
                <button onClick={() => go(n.key)} className={`adm-nav-item ${n.key === active.key ? 'on' : ''}`} aria-current={n.key === active.key ? 'page' : undefined}>
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="flex-1 text-left">{n.label}</span>
                </button>
              </React.Fragment>
            );
          })}
        </nav>
        <div className="px-2 py-3 border-t border-[#232527] space-y-0.5">
          <button onClick={() => backToApp()} className="adm-nav-item"><Smartphone className="w-4 h-4" />返回用户端</button>
          <button onClick={() => { setAdminToken(''); setAuthorized(false); }} className="adm-nav-item"><LogOut className="w-4 h-4" />退出登录</button>
        </div>
      </aside>

      <main className="flex-1 min-w-0">
        <header className="sticky top-0 z-10 bg-[#F6F6F4]/92 backdrop-blur border-b border-[#E6E5E0] px-7 py-3.5">
          <h1 className="adm-h1">{active.label}</h1>
          <p className="adm-meta mt-0.5">{active.desc}</p>
        </header>
        <div className="px-7 py-5 max-w-[1320px]">
          {route === 'overview' && <OverviewPage />}
          {route === 'growth' && <GrowthPage />}
          {route === 'funnel' && <FunnelPage />}
          {route === 'channels' && <ChannelsPage />}
          {route === 'home' && <HomeUxPage />}
          {route === 'quality' && <QualityPage />}
          {route === 'habits' && <HabitsPage onOpenSegment={(seg) => go('users', `segment=${seg}`)} />}
          {route === 'users' && <UsersPage />}
          {route === 'orders' && <OrdersPage />}
          {route === 'assets' && <AssetsPage />}
          {route === 'apis' && <ApisPage />}
        </div>
      </main>
    </div>
  );
};
