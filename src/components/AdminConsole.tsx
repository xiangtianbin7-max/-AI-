import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  Download,
  Globe2,
  LayoutDashboard,
  Laptop,
  Music2,
  Pause,
  Play,
  Receipt,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Smartphone,
  TriangleAlert,
} from 'lucide-react';

import { audioEngine } from '../services/audioEngine';
import {
  BackendHealth,
  buildDownloadUrl,
  downloadFile,
  fetchBackendHealth,
  fetchWxpayStatus,
  WxpayStatus,
} from '../services/api';
import { appStore } from '../services/store';
import { haptics } from '../services/haptics';
import { Order, SongWork } from '../types';

interface AdminConsoleProps {
  onSwitchToWeChat: () => void;
  onSwitchToWebStudio: () => void;
}

type Tab = 'dashboard' | 'works' | 'orders' | 'models' | 'domain';

const money = (fen: number) => `¥${(Math.max(0, fen || 0) / 100).toFixed(2)}`;
const mmss = (ms: number) => {
  const sec = Math.max(0, Math.round((ms || 0) / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
};

export const AdminConsole: React.FC<AdminConsoleProps> = ({
  onSwitchToWeChat,
  onSwitchToWebStudio,
}) => {
  const [activeTab, setActiveTab] = useState<Tab>('dashboard');
  const [works, setWorks] = useState<SongWork[]>(() => appStore.getWorks());
  const [orders, setOrders] = useState<Order[]>(() => appStore.getOrders());
  const [playingSongId, setPlayingSongId] = useState<string | null>(null);
  const [searchKeyword, setSearchKeyword] = useState('');
  const [health, setHealth] = useState<BackendHealth>({ ok: false });
  const [wxpay, setWxpay] = useState<WxpayStatus>({ configured: false, mchid: null, appid: null });
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthCheckedAt, setHealthCheckedAt] = useState<Date | null>(null);

  const refreshHealth = async () => {
    setHealthLoading(true);
    const [nextHealth, nextPay] = await Promise.all([
      fetchBackendHealth(5000),
      fetchWxpayStatus(),
    ]);
    setHealth(nextHealth);
    setWxpay(nextPay);
    setHealthCheckedAt(new Date());
    setHealthLoading(false);
  };

  useEffect(() => {
    const unsub = appStore.subscribe(() => {
      setWorks(appStore.getWorks());
      setOrders(appStore.getOrders());
    });
    void appStore.syncWorksFromServer().then(() => setWorks(appStore.getWorks()));
    void refreshHealth();
    return () => {
      unsub();
      audioEngine.stopPlayback();
    };
  }, []);

  const realWorks = useMemo(() => works.filter((w) => !w.isSimulated), [works]);
  const paidOrders = useMemo(() => orders.filter((o) => o.status === 'paid'), [orders]);
  const paidRevenueFen = useMemo(
    () => paidOrders.reduce((sum, order) => sum + Number(order.amountFen || 0), 0),
    [paidOrders]
  );
  const styleCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const work of realWorks) {
      const key = work.styleName || work.styleKey || '未分类';
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  }, [realWorks]);

  const filteredWorks = useMemo(() => {
    const q = searchKeyword.trim().toLowerCase();
    if (!q) return realWorks;
    return realWorks.filter((work) =>
      [work.title, work.styleName, work.inputDescription, ...(work.lyrics || [])]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [realWorks, searchKeyword]);

  const handleTogglePlay = (work: SongWork) => {
    haptics.buttonPress();
    if (playingSongId === work.id) {
      audioEngine.stopPlayback();
      setPlayingSongId(null);
      return;
    }
    setPlayingSongId(work.id);
    audioEngine.playSong(
      { audioUrl: work.audioUrl || undefined, styleKey: work.styleKey },
      Math.max(1, Math.round((work.durationMs || 180000) / 1000)),
      undefined,
      () => setPlayingSongId(null)
    );
  };

  const handleDownload = async (work: SongWork) => {
    haptics.buttonPress();
    const url = work.jobId
      ? buildDownloadUrl({
          jobId: work.jobId,
          index: work.songIndex || 0,
          kind: 'audio',
          variant: 'full',
          format: 'mp3',
        })
      : work.mp3Url || work.audioUrl;
    if (!url) return;
    await downloadFile(url, `${work.title || '哼两句成歌'}-完整版.mp3`);
  };

  const nav: Array<{ id: Tab; label: string; icon: React.ComponentType<{ className?: string }>; count?: number }> = [
    { id: 'dashboard', label: '真实运行概览', icon: LayoutDashboard },
    { id: 'works', label: '当前账号作品', icon: Music2, count: realWorks.length },
    { id: 'orders', label: '当前会话订单', icon: Receipt, count: orders.length },
    { id: 'models', label: '模型与流水线', icon: Cpu },
    { id: 'domain', label: '服务与部署', icon: Globe2 },
  ];

  const providerRows = [
    ['声音理解', 'Qwen Omni', health.models?.audio, health.providers?.qwen],
    ['歌词扩写', 'DeepSeek', health.models?.lyrics, health.providers?.deepseek],
    ['主出歌线路', 'Suno Agent', health.models?.suno, health.providers?.sunoAgent],
    ['备用出歌线路', 'Mureka', health.models?.mureka, health.providers?.mureka],
  ] as const;

  const currentHost = typeof window !== 'undefined' ? window.location.host : '';
  const isHttps = typeof window !== 'undefined' ? window.location.protocol === 'https:' : false;

  return (
    <div className="min-h-screen bg-[#0D0F11] text-[#E0E5EA] flex flex-col font-sans antialiased">
      <header className="h-16 bg-[#14171A] border-b border-[#25292E] px-4 lg:px-8 flex items-center justify-between z-30">
        <div className="flex items-center gap-3 min-w-0">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              health.ok
                ? 'bg-[#00FF88] shadow-[0_0_8px_#00FF88]'
                : 'bg-[#FF6B6B] shadow-[0_0_8px_#FF6B6B]'
            }`}
          />
          <div className="min-w-0">
            <h1 className="font-extrabold text-sm sm:text-base text-white tracking-tight truncate">
              hum2.cn 运营管理后台
            </h1>
            <p className="text-[10px] text-[#707986] font-mono truncate">
              {health.ok ? 'LIVE BACKEND · 真实后端已响应' : 'BACKEND OFFLINE / 未完成探活'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onSwitchToWebStudio}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1F2328] text-[#D2D8E0] text-xs font-semibold border border-[#30373F]"
          >
            <Laptop className="w-3.5 h-3.5 text-[#00FF88]" />
            <span className="hidden sm:inline">网页端</span>
          </button>
          <button
            onClick={onSwitchToWeChat}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1F2328] text-[#D2D8E0] text-xs font-semibold border border-[#30373F]"
          >
            <Smartphone className="w-3.5 h-3.5 text-[#FFA028]" />
            <span className="hidden sm:inline">小程序</span>
          </button>
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden">
        <aside className="w-56 shrink-0 bg-[#121417] border-r border-[#22262B] p-4 hidden md:flex flex-col justify-between">
          <div className="flex flex-col gap-1.5">
            <div className="text-[10px] font-mono font-bold text-[#626A76] px-3 py-1 uppercase tracking-wider">
              OBSERVABILITY
            </div>
            {nav.map((item) => {
              const Icon = item.icon;
              const on = item.id === activeTab;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold ${
                    on ? 'bg-[#00B894] text-[#0A0D0F]' : 'text-[#8E97A4] hover:bg-[#1A1E22]'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Icon className="w-4 h-4" />
                    {item.label}
                  </span>
                  {item.count !== undefined && <span className="font-mono text-[10px]">{item.count}</span>}
                </button>
              );
            })}
          </div>

          <div className="p-3 rounded-xl bg-[#171A1E] border border-[#25292F] text-[11px] space-y-2">
            <div className="flex items-center justify-between text-[#8E97A4]">
              <span>后端</span>
              <span className={health.ok ? 'text-[#00FF88]' : 'text-[#FF6B6B]'}>
                {health.ok ? '可用' : '不可达'}
              </span>
            </div>
            <div className="flex items-center justify-between text-[#8E97A4]">
              <span>FFmpeg</span>
              <span className={health.ffmpeg?.usable ? 'text-[#00FF88]' : 'text-[#FFA028]'}>
                {health.ffmpeg?.usable ? '可用' : '不可用/未知'}
              </span>
            </div>
            <div className="flex items-center justify-between text-[#8E97A4]">
              <span>微信支付</span>
              <span className={wxpay.configured ? 'text-[#00FF88]' : 'text-[#FFA028]'}>
                {wxpay.configured ? '已配置' : '未配置'}
              </span>
            </div>
            <button
              onClick={() => void refreshHealth()}
              disabled={healthLoading}
              className="w-full mt-1 py-1.5 rounded-lg bg-[#22272C] border border-[#30363D] text-[#C9D1D9] flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${healthLoading ? 'animate-spin' : ''}`} />
              刷新真实状态
            </button>
          </div>
        </aside>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 bg-[#0D0F11]">
          <div className="md:hidden flex gap-2 overflow-x-auto mb-5 pb-1">
            {nav.map((item) => (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`shrink-0 px-3 py-2 rounded-xl text-[11px] font-semibold border ${
                  activeTab === item.id
                    ? 'bg-[#00B894] text-black border-[#00B894]'
                    : 'bg-[#171A1E] text-[#9AA4B0] border-[#292F35]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {activeTab === 'dashboard' && (
            <div className="max-w-6xl space-y-6">
              <div className="flex items-end justify-between gap-4">
                <div>
                  <h2 className="text-lg font-bold text-white">真实运行概览</h2>
                  <p className="text-xs text-[#7A8390] mt-1">
                    只展示当前已同步数据与后端真实健康状态；未接入运营统计的指标不造数。
                  </p>
                </div>
                <span className="text-[10px] text-[#626A76] font-mono">
                  {healthCheckedAt ? `CHECKED ${healthCheckedAt.toLocaleTimeString()}` : 'NOT CHECKED'}
                </span>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <Metric label="当前账号真实作品" value={String(realWorks.length)} hint="来自服务端作品同步" />
                <Metric label="当前会话已支付订单" value={String(paidOrders.length)} hint="浏览器会话已知订单" />
                <Metric label="当前会话支付金额" value={money(paidRevenueFen)} hint="不冒充全站财务统计" />
                <Metric
                  label="后端流水线"
                  value={health.ok ? 'ONLINE' : 'OFFLINE'}
                  hint={health.ok ? 'health 接口实时返回' : '请检查 API 部署'}
                  good={health.ok}
                />
              </div>

              <section className="p-5 rounded-2xl bg-[#15181C] border border-[#252A30]">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-white uppercase font-mono tracking-wider">
                    CURRENT ACCOUNT · STYLE DISTRIBUTION
                  </h3>
                  <span className="text-[10px] text-[#6D7681]">按当前同步作品实时计算</span>
                </div>
                {styleCounts.length ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mt-4">
                    {styleCounts.map(([name, count]) => {
                      const pct = realWorks.length ? Math.round((count / realWorks.length) * 100) : 0;
                      return (
                        <div key={name} className="p-3 rounded-xl bg-[#1B1F24] border border-[#282E35]">
                          <div className="text-[11px] font-bold text-white truncate">{name}</div>
                          <div className="text-xl font-mono text-[#00FF88] mt-1">{pct}%</div>
                          <div className="h-1.5 rounded-full bg-[#0F1214] mt-2 overflow-hidden">
                            <div className="h-full bg-[#00B894]" style={{ width: `${pct}%` }} />
                          </div>
                          <div className="text-[9px] text-[#69727E] mt-1">{count} 首</div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="py-10 text-center text-xs text-[#68717C]">还没有真实作品数据。</div>
                )}
              </section>

              <section className="p-5 rounded-2xl bg-[#15181C] border border-[#252A30]">
                <h3 className="text-xs font-bold text-white font-mono">尚未接入的运营指标</h3>
                <p className="text-xs text-[#7A8390] mt-2 leading-6">
                  全站 DAU、首歌→二录率、首付转化率、渠道分享率需要服务端事件统计仓库。
                  当前后台不再用演示数字冒充真实业务数据；后续应以事件埋点/数仓接口补齐。
                </p>
              </section>
            </div>
          )}

          {activeTab === 'works' && (
            <div className="max-w-6xl space-y-5">
              <div>
                <h2 className="text-lg font-bold text-white">当前账号作品</h2>
                <p className="text-xs text-[#7A8390] mt-1">来源于 appStore 与服务端作品库同步，不含本地模拟作品。</p>
              </div>
              <div className="relative max-w-md">
                <Search className="w-4 h-4 text-[#6C7582] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={searchKeyword}
                  onChange={(e) => setSearchKeyword(e.target.value)}
                  placeholder="搜索歌名、风格、歌词、声音来源…"
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#171A1E] border border-[#2B3037] text-xs text-white outline-none"
                />
              </div>

              <div className="rounded-2xl bg-[#15181C] border border-[#252A30] overflow-x-auto">
                <table className="w-full min-w-[820px] text-left text-xs">
                  <thead className="bg-[#1B1F24] text-[#7A8390] font-mono text-[10px]">
                    <tr>
                      <th className="py-3 px-4">作品</th>
                      <th className="py-3 px-4">A/B</th>
                      <th className="py-3 px-4">曲风</th>
                      <th className="py-3 px-4">时长</th>
                      <th className="py-3 px-4">审核</th>
                      <th className="py-3 px-4">产物</th>
                      <th className="py-3 px-4 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#21262D]">
                    {filteredWorks.length === 0 ? (
                      <tr><td colSpan={7} className="py-10 text-center text-[#68717C]">没有匹配的真实作品。</td></tr>
                    ) : filteredWorks.map((work) => (
                      <tr key={work.id} className="hover:bg-[#1C2025]">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <button
                              onClick={() => handleTogglePlay(work)}
                              className={`w-8 h-8 rounded-full flex items-center justify-center ${
                                playingSongId === work.id ? 'bg-[#00FF88] text-black' : 'bg-[#242A30] text-white'
                              }`}
                            >
                              {playingSongId === work.id
                                ? <Pause className="w-3.5 h-3.5 fill-current" />
                                : <Play className="w-3.5 h-3.5 fill-current ml-0.5" />}
                            </button>
                            <div className="min-w-0">
                              <div className="font-bold text-white truncate max-w-[220px]">{work.title}</div>
                              <div className="text-[9px] text-[#6E7781] font-mono">JOB {work.jobId || work.taskId}</div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-[#00FF88] font-mono">{(work.songIndex || 0) === 0 ? 'A SIDE' : 'B SIDE'}</td>
                        <td className="py-3 px-4 text-[#B2BAC4]">{work.styleName}</td>
                        <td className="py-3 px-4 font-mono text-[#A4ACB8]">{mmss(work.durationMs)}</td>
                        <td className="py-3 px-4">
                          <StatusPill value={work.moderationStatus} />
                        </td>
                        <td className="py-3 px-4">
                          <span className="text-[#8E97A4]">{work.shortAudioUrl ? '完整版 + 高光' : '完整版'}</span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            onClick={() => void handleDownload(work)}
                            className="px-2.5 py-1.5 rounded-lg bg-[#23292F] text-[#D2D8E0] inline-flex items-center gap-1.5"
                          >
                            <Download className="w-3.5 h-3.5" />
                            下载 MP3
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'orders' && (
            <div className="max-w-6xl space-y-5">
              <div>
                <h2 className="text-lg font-bold text-white">当前会话订单</h2>
                <p className="text-xs text-[#7A8390] mt-1">
                  此页不是全站财务报表；只展示当前客户端已经拿到的真实订单对象。
                </p>
              </div>
              <div className="rounded-2xl bg-[#15181C] border border-[#252A30] overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-xs">
                  <thead className="bg-[#1B1F24] text-[#7A8390] font-mono text-[10px]">
                    <tr>
                      <th className="py-3 px-4">订单号</th>
                      <th className="py-3 px-4">SKU</th>
                      <th className="py-3 px-4">金额</th>
                      <th className="py-3 px-4">次数</th>
                      <th className="py-3 px-4">状态</th>
                      <th className="py-3 px-4 text-right">创建时间</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#21262D]">
                    {orders.length === 0 ? (
                      <tr><td colSpan={6} className="py-10 text-center text-[#68717C]">当前会话暂无订单。</td></tr>
                    ) : orders.map((order) => (
                      <tr key={order.id}>
                        <td className="py-3 px-4 text-white font-mono">{order.id}</td>
                        <td className="py-3 px-4 text-[#00FF88]">{order.sku}</td>
                        <td className="py-3 px-4 text-white">{money(order.amountFen)}</td>
                        <td className="py-3 px-4 text-[#FFA028]">+{order.credits}</td>
                        <td className="py-3 px-4"><OrderStatus status={order.status} /></td>
                        <td className="py-3 px-4 text-right text-[#7A8390]">{new Date(order.createdAt).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'models' && (
            <div className="max-w-4xl space-y-5">
              <div>
                <h2 className="text-lg font-bold text-white">模型与真实流水线</h2>
                <p className="text-xs text-[#7A8390] mt-1">
                  不提供浏览器端“假热更新参数”。模型版本和可用状态以服务器配置为准。
                </p>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                {providerRows.map(([label, provider, model, ready]) => (
                  <div key={label} className="p-4 rounded-2xl bg-[#15181C] border border-[#252A30]">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Server className="w-4 h-4 text-[#00FF88]" />
                        <span className="text-xs font-bold text-white">{label}</span>
                      </div>
                      <span className={`text-[10px] font-mono ${ready ? 'text-[#00FF88]' : 'text-[#FFA028]'}`}>
                        {ready ? 'CONFIGURED' : 'NOT CONFIGURED'}
                      </span>
                    </div>
                    <div className="mt-3 text-sm font-bold text-[#D9DEE4]">{provider}</div>
                    <div className="mt-1 text-[10px] font-mono text-[#79838E] break-all">{model || '服务器未返回模型名'}</div>
                  </div>
                ))}
              </div>

              <div className="p-5 rounded-2xl bg-[#15181C] border border-[#252A30]">
                <h3 className="text-xs font-bold text-white">真实时长与派生产物策略</h3>
                <div className="grid sm:grid-cols-3 gap-3 mt-4">
                  <InfoCard
                    label="完整歌"
                    value={health.duration?.full?.length === 2 ? `${health.duration.full[0]}–${health.duration.full[1]}s` : '150–210s'}
                  />
                  <InfoCard
                    label="高光分享版"
                    value={health.duration?.short?.length === 2 ? `${health.duration.short[0]}–${health.duration.short[1]}s` : '15–28s'}
                  />
                  <InfoCard label="视频合成" value={health.ffmpeg?.usable ? 'FFmpeg READY' : 'FFmpeg unavailable'} />
                </div>
                <p className="text-[10px] text-[#69727E] mt-4 leading-5">
                  高光与 9:16 分享视频均由完整歌派生，不额外发起一次音乐模型生成，也不额外扣音乐创作次数。
                </p>
              </div>
            </div>
          )}

          {activeTab === 'domain' && (
            <div className="max-w-3xl space-y-5">
              <div>
                <h2 className="text-lg font-bold text-white">服务与部署状态</h2>
                <p className="text-xs text-[#7A8390] mt-1">
                  页面只展示浏览器能验证或后端明确返回的事实，不推断 DNS、证书续期和云厂商状态。
                </p>
              </div>

              <div className="space-y-3">
                <ServiceRow
                  icon={<Globe2 className="w-4 h-4" />}
                  title="当前访问域名"
                  detail={currentHost || '未知'}
                  state={currentHost ? '已访问' : '未知'}
                  ok={Boolean(currentHost)}
                />
                <ServiceRow
                  icon={<ShieldCheck className="w-4 h-4" />}
                  title="当前页面 HTTPS"
                  detail={typeof window !== 'undefined' ? window.location.protocol : 'unknown'}
                  state={isHttps ? 'HTTPS' : '非 HTTPS'}
                  ok={isHttps}
                />
                <ServiceRow
                  icon={<Activity className="w-4 h-4" />}
                  title="后端健康接口"
                  detail="/api/v1/health"
                  state={health.ok ? '可用' : '不可达'}
                  ok={health.ok}
                />
                <ServiceRow
                  icon={<Cpu className="w-4 h-4" />}
                  title="FFmpeg"
                  detail={health.ffmpeg?.source || '服务器未返回来源'}
                  state={health.ffmpeg?.usable ? '可用' : '不可用/未知'}
                  ok={Boolean(health.ffmpeg?.usable)}
                />
                <ServiceRow
                  icon={<Receipt className="w-4 h-4" />}
                  title="微信支付"
                  detail={wxpay.mchid ? `MCH ${wxpay.mchid}` : '商户信息未公开或未配置'}
                  state={wxpay.configured ? '已配置' : '未配置'}
                  ok={wxpay.configured}
                />
              </div>

              <div className="p-4 rounded-2xl bg-[#15181C] border border-[#252A30] text-xs text-[#7F8994] leading-6">
                全站订单统计、用户统计、成本统计已经有服务端管理员接口，但不能把管理员密钥写进普通前端包。
                正式运营后台应放在受保护的管理域名并接管理员登录会话，再读取这些受保护接口。
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};

const Metric: React.FC<{ label: string; value: string; hint: string; good?: boolean }> = ({ label, value, hint, good }) => (
  <div className="p-4 rounded-2xl bg-[#15181C] border border-[#252A30]">
    <div className="text-xs text-[#8C95A2]">{label}</div>
    <div className={`text-2xl font-extrabold font-mono mt-3 ${good === false ? 'text-[#FF6B6B]' : 'text-white'}`}>{value}</div>
    <div className="text-[10px] text-[#68717C] mt-2">{hint}</div>
  </div>
);

const InfoCard: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="p-3 rounded-xl bg-[#1B1F24] border border-[#282E35]">
    <div className="text-[10px] text-[#78828D]">{label}</div>
    <div className="text-sm font-mono font-bold text-[#00FF88] mt-1">{value}</div>
  </div>
);

const StatusPill: React.FC<{ value: SongWork['moderationStatus'] }> = ({ value }) => {
  const config = value === 'approved'
    ? ['已通过', 'text-[#00FF88] bg-[#00FF88]/10']
    : value === 'rejected'
      ? ['已拒绝', 'text-[#FF6B6B] bg-[#FF6B6B]/10']
      : ['待处理', 'text-[#FFA028] bg-[#FFA028]/10'];
  return <span className={`px-2 py-1 rounded-full text-[10px] ${config[1]}`}>{config[0]}</span>;
};

const OrderStatus: React.FC<{ status: Order['status'] }> = ({ status }) => {
  const ok = status === 'paid';
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10px] ${
      ok ? 'bg-[#00FF88]/10 text-[#00FF88]' : 'bg-[#FFA028]/10 text-[#FFA028]'
    }`}>
      {ok ? <CheckCircle2 className="w-3 h-3" /> : <TriangleAlert className="w-3 h-3" />}
      {status}
    </span>
  );
};

const ServiceRow: React.FC<{
  icon: React.ReactNode;
  title: string;
  detail: string;
  state: string;
  ok: boolean;
}> = ({ icon, title, detail, state, ok }) => (
  <div className="p-4 rounded-2xl bg-[#15181C] border border-[#252A30] flex items-center justify-between gap-4">
    <div className="flex items-center gap-3 min-w-0">
      <span className={ok ? 'text-[#00FF88]' : 'text-[#FFA028]'}>{icon}</span>
      <div className="min-w-0">
        <div className="text-xs font-bold text-white">{title}</div>
        <div className="text-[10px] text-[#707986] font-mono truncate">{detail}</div>
      </div>
    </div>
    <span className={`text-[10px] font-mono shrink-0 ${ok ? 'text-[#00FF88]' : 'text-[#FFA028]'}`}>{state}</span>
  </div>
);
