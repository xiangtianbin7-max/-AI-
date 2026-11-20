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
  Users,
  ReceiptText,
  Database,
  Webhook,
  LogOut,
  Smartphone,
  ShieldAlert,
  Music2,
  BarChart3,
  Sparkles,
} from 'lucide-react';
import { getAdminToken, setAdminToken, validateAdminToken } from './adminApi';
import { Button, Input, Panel } from './ui';
import { OverviewPage } from './pages/Overview';
import { UsersPage } from './pages/Users';
import { OrdersPage } from './pages/Orders';
import { AssetsPage } from './pages/Assets';
import { ApisPage } from './pages/Apis';
import { TasksPage } from './pages/Tasks';
import { AnalysisPage } from './pages/Analysis';
import { ModelsPage } from './pages/Models';

export type AdminRoute = 'overview' | 'users' | 'tasks' | 'orders' | 'analysis' | 'models' | 'system' | 'assets' | 'apis';

const NAV: { key: AdminRoute; label: string; icon: React.FC<{ className?: string }>; desc: string }[] = [
  { key: 'overview', label: '经营总览', icon: LayoutDashboard, desc: '掌握使用、创作与订单变化' },
  { key: 'users', label: '用户管理', icon: Users, desc: '查找用户与额度记录' },
  { key: 'tasks', label: '创作与作品', icon: Music2, desc: '创作状态与失败排查' },
  { key: 'orders', label: '订单与额度', icon: ReceiptText, desc: '支付订单与入账状态' },
  { key: 'analysis', label: '运营分析', icon: BarChart3, desc: '观察趋势与用户使用过程' },
  { key: 'models', label: '模型与配置', icon: Sparkles, desc: '模型和提示词管理' },
  { key: 'system', label: '系统与安全', icon: Database, desc: '存储、资产与接口' },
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
  if (key === 'assets') return 'system';
  if (key === 'apis') return 'apis';
  return (NAV.find((n) => n.key === key)?.key as AdminRoute) || 'overview';
}

function go(sub: AdminRoute) {
  window.location.hash = `#/${sub}`;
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
      <div className="min-h-screen flex items-center justify-center bg-slate-900 p-4">
        <Panel className="w-full max-w-sm" title={<span className="flex items-center gap-2 text-slate-900"><ShieldAlert className="w-4 h-4 text-amber-500" />管理后台登录</span>}>
          <p className="text-xs text-[#636E72] mb-4">
            输入服务端 <code className="bg-slate-100 px-1 rounded">ADMIN_TOKEN</code> 进入。令牌仅存于本机浏览器，
            不会随代码提交。
          </p>
          <Input
            type="password"
            placeholder="ADMIN_TOKEN"
            value={input}
            autoFocus
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
          {loginError && <p role="alert" className="text-xs text-red-600 mt-3">{loginError}</p>}
          <Button tone="dark" className="w-full mt-3" onClick={submit} disabled={checking || !input.trim()}>
            {checking ? '正在验证…' : '进入后台'}
          </Button>
          <button
            onClick={() => (backToApp())}
            className="w-full text-center text-xs text-[#B2BEC3] mt-3 hover:text-[#636E72] cursor-pointer"
          >
            返回小程序
          </button>
        </Panel>
      </div>
    );
  }

  const active = NAV.find((n) => n.key === (route === 'apis' ? 'system' : route)) || NAV[0];

  return (
    <div className="min-h-screen flex bg-[#FDFCFB] text-[#2D3436]">
      {/* 侧边栏 */}
      <aside className="w-60 shrink-0 bg-slate-900 text-slate-200 flex flex-col sticky top-0 h-screen">
        <div className="px-5 py-5 border-b border-slate-800">
          <div className="text-sm font-semibold text-white flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-[#00B894] text-slate-900 grid place-items-center text-xs font-bold">
              哼
            </span>
            运营后台
          </div>
          <p className="text-[11px] text-slate-400 mt-1">哼两句成歌 · 管理控制台</p>
        </div>

        <nav className="flex-1 px-3 py-3 space-y-1 overflow-y-auto">
          {NAV.map((n) => {
            const Icon = n.icon;
            const isActive = n.key === active.key;
            return (
              <button
                key={n.key}
                onClick={() => go(n.key)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm transition-colors cursor-pointer ${
                  isActive ? 'bg-slate-800 text-white' : 'text-slate-300 hover:bg-slate-800/60'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span className="flex-1 text-left">{n.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="px-3 py-3 border-t border-slate-800 space-y-1">
          <button
            onClick={() => (backToApp())}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-slate-300 hover:bg-slate-800/60 cursor-pointer"
          >
            <Smartphone className="w-4 h-4" />
            返回小程序
          </button>
          <button
            onClick={() => {
              setAdminToken('');
              setAuthorized(false);
            }}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-slate-400 hover:bg-slate-800/60 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            退出登录
          </button>
        </div>
      </aside>

      {/* 内容区 */}
      <main className="flex-1 min-w-0">
        <header className="sticky top-0 z-10 bg-[#FDFCFB]/90 backdrop-blur border-b border-[#EEECE6] px-6 py-3.5 flex items-center justify-between">
          <div>
            <h1 className="text-base font-semibold text-[#2D3436]">{active.label}</h1>
            <p className="text-xs text-[#B2BEC3]">{active.desc}</p>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-[#B2BEC3]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#00B894]" />
            令牌已就绪
          </div>
        </header>

        <div className="p-6 max-w-6xl mx-auto">
          {route === 'overview' && <OverviewPage />}
          {route === 'users' && <UsersPage />}
          {route === 'tasks' && <TasksPage />}
          {route === 'orders' && <OrdersPage />}
          {route === 'analysis' && <AnalysisPage />}
          {route === 'models' && <ModelsPage />}
          {route === 'system' && <><div className="mb-4"><button onClick={() => go('apis')} className="text-sm text-emerald-700 underline">查看接口注册表 →</button></div><AssetsPage /></>}
          {route === 'apis' && <ApisPage />}
        </div>
      </main>
    </div>
  );
};
