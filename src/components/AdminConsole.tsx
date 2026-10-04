import React, { useState, useEffect } from 'react';
import {
  LayoutDashboard,
  Music2,
  Receipt,
  Cpu,
  Globe2,
  TrendingUp,
  Users,
  DollarSign,
  Play,
  Pause,
  Download,
  Trash2,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Search,
  Filter,
  ArrowUpRight,
  Shield,
  Sliders,
  ChevronRight,
  Sparkles,
  Smartphone,
  Laptop,
  Check,
  Server,
} from 'lucide-react';
import { appStore } from '../services/store';
import { audioEngine } from '../services/audioEngine';
import { haptics } from '../services/haptics';
import { SongWork, Order } from '../types';

interface AdminConsoleProps {
  onSwitchToWeChat: () => void;
  onSwitchToWebStudio: () => void;
}

export const AdminConsole: React.FC<AdminConsoleProps> = ({
  onSwitchToWeChat,
  onSwitchToWebStudio,
}) => {
  const [activeTab, setActiveTab] = useState<'dashboard' | 'works' | 'orders' | 'models' | 'domain'>('dashboard');
  const [works, setWorks] = useState<SongWork[]>(() => appStore.getWorks());
  const [orders, setOrders] = useState<Order[]>(() => appStore.getOrders());
  const [playingSongId, setPlayingSongId] = useState<string | null>(null);
  const [searchKeyword, setSearchKeyword] = useState('');
  const [selectedStyleFilter, setSelectedStyleFilter] = useState('all');

  // AI Model Tuning State
  const [modelSettings, setModelSettings] = useState({
    temperature: 0.72,
    pitchTolerance: 82,
    accompanimentDensity: 90,
    bassEnergyBoost: 6,
    defaultDurationSec: 45,
    autoTuneEnabled: true,
  });
  const [savedSettingsSuccess, setSavedSettingsSuccess] = useState(false);

  useEffect(() => {
    const unsub = appStore.subscribe(() => {
      setWorks(appStore.getWorks());
      setOrders(appStore.getOrders());
    });
    return unsub;
  }, []);

  const handleTogglePlay = (work: SongWork) => {
    haptics.buttonPress();
    if (playingSongId === work.id) {
      audioEngine.stopPlayback();
      setPlayingSongId(null);
    } else {
      setPlayingSongId(work.id);
      audioEngine.playSong(work.styleKey, 30, undefined, () => {
        setPlayingSongId(null);
      });
    }
  };

  const handleSaveSettings = () => {
    haptics.buttonPress();
    setSavedSettingsSuccess(true);
    setTimeout(() => setSavedSettingsSuccess(false), 2500);
  };

  // Filtered Works
  const filteredWorks = works.filter((w) => {
    const matchKeyword =
      !searchKeyword ||
      w.title.toLowerCase().includes(searchKeyword.toLowerCase()) ||
      (w.lyrics && w.lyrics.some((l) => l.toLowerCase().includes(searchKeyword.toLowerCase())));
    const matchStyle = selectedStyleFilter === 'all' || w.styleKey === selectedStyleFilter;
    return matchKeyword && matchStyle;
  });

  return (
    <div className="min-h-screen bg-[#0D0F11] text-[#E0E5EA] flex flex-col font-sans select-none antialiased">
      {/* 1. TOP ADMIN GLOBAL HEADER */}
      <header className="h-16 bg-[#14171A] border-b border-[#25292E] px-4 lg:px-8 flex items-center justify-between z-30">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#00FF88] shadow-[0_0_8px_#00FF88]" />
            <h1 className="font-extrabold text-sm sm:text-base text-white tracking-tight">
              hum2.cn 运营管理后台
            </h1>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#282E35] text-[#00FF88] border border-[#00FF88]/30">
              PROD · v3.2
            </span>
          </div>
          <span className="hidden md:inline text-xs text-[#707986] font-mono">
            | DOMAIN: hum2.cn (已解析)
          </span>
        </div>

        {/* Quick View Mode Switchers */}
        <div className="flex items-center gap-2">
          <button
            onClick={onSwitchToWebStudio}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1F2328] hover:bg-[#282E35] text-[#D2D8E0] hover:text-white text-xs font-semibold border border-[#30373F] transition-colors cursor-pointer"
            title="查看 hum2.cn 网页端工作台"
          >
            <Laptop className="w-3.5 h-3.5 text-[#00FF88]" />
            <span>返回网页端</span>
          </button>

          <button
            onClick={onSwitchToWeChat}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1F2328] hover:bg-[#282E35] text-[#D2D8E0] hover:text-white text-xs font-semibold border border-[#30373F] transition-colors cursor-pointer"
            title="查看微信小程序真机预览"
          >
            <Smartphone className="w-3.5 h-3.5 text-[#FFA028]" />
            <span>小程序模式</span>
          </button>
        </div>
      </header>

      {/* 2. MAIN LAYOUT: SIDEBAR + CONTENT BODY */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left Navigation Sidebar */}
        <aside className="w-56 shrink-0 bg-[#121417] border-r border-[#22262B] p-4 flex flex-col justify-between hidden md:flex">
          <div className="flex flex-col gap-1.5">
            <div className="text-[10px] font-mono font-bold text-[#626A76] px-3 py-1 uppercase tracking-wider">
              中台控制面板
            </div>
            {[
              { id: 'dashboard', label: '运营数据大盘', icon: LayoutDashboard },
              { id: 'works', label: '音乐作品与审核', icon: Music2, count: works.length },
              { id: 'orders', label: '充值与订单流水', icon: Receipt, count: orders.length },
              { id: 'models', label: 'AI 模型与曲风微调', icon: Cpu },
              { id: 'domain', label: 'hum2.cn 域名与服务', icon: Globe2 },
            ].map((nav) => {
              const Icon = nav.icon;
              const isActive = activeTab === nav.id;
              return (
                <button
                  key={nav.id}
                  onClick={() => {
                    haptics.lightTick();
                    setActiveTab(nav.id as any);
                  }}
                  className={`flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                    isActive
                      ? 'bg-[#00B894] text-[#0A0D0F] shadow-sm font-bold'
                      : 'text-[#8E97A4] hover:text-white hover:bg-[#1A1E22]'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Icon className="w-4 h-4" />
                    <span>{nav.label}</span>
                  </div>
                  {nav.count !== undefined && (
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.2 rounded-md ${
                        isActive ? 'bg-[#082218] text-[#00FF88]' : 'bg-[#20252A] text-[#8E97A4]'
                      }`}
                    >
                      {nav.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Infrastructure Health Indicator */}
          <div className="p-3 rounded-xl bg-[#171A1E] border border-[#25292F] flex flex-col gap-1.5 text-[11px]">
            <div className="flex items-center justify-between text-[#8E97A4]">
              <span>服务状态</span>
              <span className="text-[#00FF88] font-bold">100% 运行</span>
            </div>
            <div className="flex items-center justify-between text-[#8E97A4]">
              <span>API 延迟</span>
              <span className="font-mono text-white">1.35s</span>
            </div>
            <div className="flex items-center justify-between text-[#8E97A4]">
              <span>SSL 域名</span>
              <span className="font-mono text-[#00FF88]">hum2.cn</span>
            </div>
          </div>
        </aside>

        {/* Right Content Area */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 bg-[#0D0F11]">
          {/* TAB 1: DASHBOARD & METRICS */}
          {activeTab === 'dashboard' && (
            <div className="flex flex-col gap-6 max-w-6xl">
              <div>
                <h2 className="text-lg font-bold text-white">运营数据概览 · hum2.cn</h2>
                <p className="text-xs text-[#7A8390] font-mono mt-0.5">
                  REAL-TIME ANALYTICS · 实时歌曲创作与收入指标
                </p>
              </div>

              {/* 4 Metric Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-4 rounded-2xl bg-[#15181C] border border-[#252A30] flex flex-col justify-between gap-3">
                  <div className="flex items-center justify-between text-[#8C95A2]">
                    <span className="text-xs font-semibold">今日成歌量</span>
                    <Music2 className="w-4 h-4 text-[#00FF88]" />
                  </div>
                  <div>
                    <span className="text-2xl font-extrabold text-white font-mono">1,286</span>
                    <span className="text-[10px] text-[#00FF88] ml-2 font-mono">↑ 18.4%</span>
                  </div>
                  <span className="text-[10px] text-[#6A727E]">累计成歌 34,812 首</span>
                </div>

                <div className="p-4 rounded-2xl bg-[#15181C] border border-[#252A30] flex flex-col justify-between gap-3">
                  <div className="flex items-center justify-between text-[#8C95A2]">
                    <span className="text-xs font-semibold">微信支付流水</span>
                    <DollarSign className="w-4 h-4 text-[#FFA028]" />
                  </div>
                  <div>
                    <span className="text-2xl font-extrabold text-white font-mono">¥14,290</span>
                    <span className="text-[10px] text-[#00FF88] ml-2 font-mono">↑ 24.1%</span>
                  </div>
                  <span className="text-[10px] text-[#6A727E]">近30天累计流水</span>
                </div>

                <div className="p-4 rounded-2xl bg-[#15181C] border border-[#252A30] flex flex-col justify-between gap-3">
                  <div className="flex items-center justify-between text-[#8C95A2]">
                    <span className="text-xs font-semibold">注册创作者</span>
                    <Users className="w-4 h-4 text-[#00F0FF]" />
                  </div>
                  <div>
                    <span className="text-2xl font-extrabold text-white font-mono">4,120</span>
                    <span className="text-[10px] text-[#00FF88] ml-2 font-mono">新客 +156</span>
                  </div>
                  <span className="text-[10px] text-[#6A727E]">小程序与 Web 同步账户</span>
                </div>

                <div className="p-4 rounded-2xl bg-[#15181C] border border-[#252A30] flex flex-col justify-between gap-3">
                  <div className="flex items-center justify-between text-[#8C95A2]">
                    <span className="text-xs font-semibold">首次免费转化率</span>
                    <TrendingUp className="w-4 h-4 text-[#A55EEA]" />
                  </div>
                  <div>
                    <span className="text-2xl font-extrabold text-[#00FF88] font-mono">34.8%</span>
                    <span className="text-[10px] text-[#8C95A2] ml-2 font-mono">付费次单</span>
                  </div>
                  <span className="text-[10px] text-[#6A727E]">行业平均约为 12%</span>
                </div>
              </div>

              {/* Style Breakdown Distribution Chart */}
              <div className="p-5 rounded-2xl bg-[#15181C] border border-[#252A30] flex flex-col gap-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-white uppercase font-mono tracking-wider">
                    各曲风创作偏好占比 (STYLE PREFERENCES)
                  </h3>
                  <span className="text-[10px] text-[#7A8390] font-mono">过去 7 天统计</span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
                  {[
                    { name: '流行 POP', percent: 38, count: '488首', color: '#00FF88' },
                    { name: '摇滚 ROCK', percent: 22, count: '282首', color: '#FF3366' },
                    { name: '国风 CHINESE', percent: 18, count: '231首', color: '#FFA028' },
                    { name: '说唱 RAP', percent: 11, count: '141首', color: '#00F0FF' },
                    { name: '电子 EDM', percent: 7, count: '90首', color: '#A55EEA' },
                    { name: '八音盒 BOX', percent: 4, count: '54首', color: '#FFD32A' },
                  ].map((item) => (
                    <div key={item.name} className="p-3 rounded-xl bg-[#1B1F24] border border-[#282E35] flex flex-col gap-1.5">
                      <span className="text-[11px] font-bold text-white">{item.name}</span>
                      <span className="text-lg font-extrabold font-mono" style={{ color: item.color }}>
                        {item.percent}%
                      </span>
                      <div className="w-full bg-[#111315] h-1.5 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${item.percent}%`, backgroundColor: item.color }}
                        />
                      </div>
                      <span className="text-[9px] text-[#6C7582] font-mono mt-0.5">{item.count}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: WORKS MODERATION & LIBRARY */}
          {activeTab === 'works' && (
            <div className="flex flex-col gap-5 max-w-6xl">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-white">用户音乐作品与审核管理</h2>
                  <p className="text-xs text-[#7A8390] font-mono mt-0.5">
                    ALL WORKS GENERATED ON HUM2.CN & WECHAT MINI PROGRAM
                  </p>
                </div>
                <div className="flex items-center gap-2 w-full sm:w-auto">
                  {/* Search Input */}
                  <div className="relative flex-1 sm:w-60">
                    <Search className="w-3.5 h-3.5 text-[#6C7582] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="搜索歌名、歌词…"
                      value={searchKeyword}
                      onChange={(e) => setSearchKeyword(e.target.value)}
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-[#1A1E22] border border-[#2B3037] text-xs text-white placeholder-[#626A76] focus:outline-none focus:border-[#00FF88]"
                    />
                  </div>
                </div>
              </div>

              {/* Works Table */}
              <div className="rounded-2xl bg-[#15181C] border border-[#252A30] overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#1B1F24] border-b border-[#282E35] text-[#7A8390] font-mono text-[10px]">
                    <tr>
                      <th className="py-3 px-4">歌曲名称与动机</th>
                      <th className="py-3 px-4">曲风与氛围</th>
                      <th className="py-3 px-4">创作者</th>
                      <th className="py-3 px-4">时长</th>
                      <th className="py-3 px-4">审核状态</th>
                      <th className="py-3 px-4 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#21262D]">
                    {filteredWorks.map((work) => {
                      const isThisPlaying = playingSongId === work.id;
                      return (
                        <tr key={work.id} className="hover:bg-[#1C2025] transition-colors">
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2.5">
                              <button
                                onClick={() => handleTogglePlay(work)}
                                className={`w-8 h-8 rounded-full flex items-center justify-center transition-all cursor-pointer shrink-0 ${
                                  isThisPlaying
                                    ? 'bg-[#00FF88] text-black shadow-[0_0_10px_#00FF88]'
                                    : 'bg-[#22282F] text-white hover:bg-[#2C333D]'
                                }`}
                              >
                                {isThisPlaying ? (
                                  <Pause className="w-3.5 h-3.5 fill-current" />
                                ) : (
                                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                                )}
                              </button>
                              <div>
                                <p className="font-bold text-white">{work.title}</p>
                                <p className="text-[10px] text-[#7A8390] font-mono">ID: {work.id}</p>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <span className="px-2 py-0.5 rounded-md bg-[#22282F] text-[#00FF88] font-mono font-bold text-[10px]">
                              {work.styleName}
                            </span>
                            <span className="text-[#8E97A4] ml-1.5">{work.moodName}</span>
                          </td>
                          <td className="py-3 px-4 font-mono text-[#A4ACB8]">
                            {work.userId === 'usr_demo' ? '系统演示样例' : '微信声音创作者'}
                          </td>
                          <td className="py-3 px-4 font-mono text-[#A4ACB8]">
                            {Math.round((work.durationMs || 45000) / 1000)}s
                          </td>
                          <td className="py-3 px-4">
                            <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-[#00FF66]/10 text-[#00FF66] border border-[#00FF66]/30">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>已通过审核</span>
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              onClick={() => alert(`已导出歌曲《${work.title}》的无损工程包！`)}
                              className="px-2.5 py-1 rounded-lg bg-[#22282F] hover:bg-[#2C333D] text-[#D2D8E0] hover:text-white font-mono text-[10px] cursor-pointer mr-1"
                            >
                              下载WAV
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: ORDERS & REVENUE */}
          {activeTab === 'orders' && (
            <div className="flex flex-col gap-5 max-w-6xl">
              <div>
                <h2 className="text-lg font-bold text-white">微信支付流水与充值记录</h2>
                <p className="text-xs text-[#7A8390] font-mono mt-0.5">
                  TRANSACTION LEDGER · 商户号流水自动校验
                </p>
              </div>

              <div className="rounded-2xl bg-[#15181C] border border-[#252A30] overflow-hidden">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="bg-[#1B1F24] border-b border-[#282E35] text-[#7A8390] text-[10px]">
                    <tr>
                      <th className="py-3 px-4">订单号</th>
                      <th className="py-3 px-4">充值方案</th>
                      <th className="py-3 px-4">支付金额</th>
                      <th className="py-3 px-4">充值额度</th>
                      <th className="py-3 px-4">支付渠道</th>
                      <th className="py-3 px-4">状态</th>
                      <th className="py-3 px-4 text-right">时间</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#21262D]">
                    {orders.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-xs text-[#6C7582]">
                          暂无充值流水。可通过前端模拟一笔微信支付订单。
                        </td>
                      </tr>
                    ) : (
                      orders.map((ord) => (
                        <tr key={ord.id} className="hover:bg-[#1C2025]">
                          <td className="py-3 px-4 text-white font-bold">{ord.id}</td>
                          <td className="py-3 px-4 text-[#00FF88]">{ord.packageTitle}</td>
                          <td className="py-3 px-4 text-white font-bold">
                            ¥{(ord.amountFen / 100).toFixed(2)}
                          </td>
                          <td className="py-3 px-4 text-[#FFA028]">+{ord.creditsAdded} 首</td>
                          <td className="py-3 px-4 text-[#A4ACB8]">微信支付 (JSAPI)</td>
                          <td className="py-3 px-4">
                            <span className="px-2 py-0.5 rounded-full text-[10px] bg-[#00FF66]/15 text-[#00FF66]">
                              {ord.status === 'paid' ? '支付成功' : '待处理'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right text-[#7A8390]">
                            {new Date(ord.createdAt).toLocaleTimeString()}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: AI MODEL HYPERPARAMETERS */}
          {activeTab === 'models' && (
            <div className="flex flex-col gap-6 max-w-3xl">
              <div>
                <h2 className="text-lg font-bold text-white">AI 音乐模型与提示词微调</h2>
                <p className="text-xs text-[#7A8390] font-mono mt-0.5">
                  LLM PROMPT TUNING & AUDIO HARMONIC HEURISTICS
                </p>
              </div>

              <div className="p-6 rounded-2xl bg-[#15181C] border border-[#252A30] flex flex-col gap-5">
                {/* Temperature */}
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-white">旋律创造力温度 (Temperature)</span>
                    <span className="font-mono text-[#00FF88]">{modelSettings.temperature}</span>
                  </div>
                  <input
                    type="range"
                    min="0.2"
                    max="1.2"
                    step="0.02"
                    value={modelSettings.temperature}
                    onChange={(e) => setModelSettings({ ...modelSettings, temperature: parseFloat(e.target.value) })}
                    className="w-full accent-[#00B894] cursor-pointer"
                  />
                  <p className="text-[10px] text-[#6A727E]">较低值和声规范严谨，较高值旋律跳跃自由。</p>
                </div>

                {/* Pitch Tolerance */}
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-white">音准量化容差与智能修音 (Auto-tune)</span>
                    <span className="font-mono text-[#00FF88]">{modelSettings.pitchTolerance}%</span>
                  </div>
                  <input
                    type="range"
                    min="50"
                    max="100"
                    value={modelSettings.pitchTolerance}
                    onChange={(e) => setModelSettings({ ...modelSettings, pitchTolerance: parseInt(e.target.value, 10) })}
                    className="w-full accent-[#00B894] cursor-pointer"
                  />
                  <p className="text-[10px] text-[#6A727E]">纠正走音和跑调，提取清晰动机音程。</p>
                </div>

                {/* Accompaniment Density */}
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-white">配器织体编排丰满度 (Density)</span>
                    <span className="font-mono text-[#00FF88]">{modelSettings.accompanimentDensity}%</span>
                  </div>
                  <input
                    type="range"
                    min="40"
                    max="100"
                    value={modelSettings.accompanimentDensity}
                    onChange={(e) => setModelSettings({ ...modelSettings, accompanimentDensity: parseInt(e.target.value, 10) })}
                    className="w-full accent-[#00B894] cursor-pointer"
                  />
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-[#252A30]">
                  {savedSettingsSuccess ? (
                    <span className="text-xs text-[#00FF88] flex items-center gap-1 font-bold">
                      <Check className="w-4 h-4" />
                      <span>配置已热更新并部署生效！</span>
                    </span>
                  ) : (
                    <span className="text-xs text-[#6A727E]">热更新无需重启后台服务</span>
                  )}
                  <button
                    onClick={handleSaveSettings}
                    className="px-5 py-2 rounded-xl bg-[#00B894] hover:bg-[#00FF88] text-[#0A0D0F] font-bold text-xs cursor-pointer transition-all active:scale-95"
                  >
                    保存并应用参数
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: DOMAIN & SYSTEM CONFIG */}
          {activeTab === 'domain' && (
            <div className="flex flex-col gap-6 max-w-3xl">
              <div>
                <h2 className="text-lg font-bold text-white">hum2.cn 域名与云基础设施配置</h2>
                <p className="text-xs text-[#7A8390] font-mono mt-0.5">
                  DOMAIN RESOLUTION, SSL CERTIFICATE & WECHAT API BINDING
                </p>
              </div>

              <div className="p-6 rounded-2xl bg-[#15181C] border border-[#252A30] flex flex-col gap-4 text-xs">
                <div className="flex items-center justify-between p-3 rounded-xl bg-[#1C2025] border border-[#282E35]">
                  <div className="flex items-center gap-2">
                    <Globe2 className="w-4 h-4 text-[#00FF88]" />
                    <div>
                      <span className="font-bold text-white">主域名配置</span>
                      <p className="text-[10px] text-[#7A8390] font-mono">hum2.cn / www.hum2.cn</p>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#00FF66]/15 text-[#00FF66] border border-[#00FF66]/30">
                    解析生效中
                  </span>
                </div>

                <div className="flex items-center justify-between p-3 rounded-xl bg-[#1C2025] border border-[#282E35]">
                  <div className="flex items-center gap-2">
                    <Shield className="w-4 h-4 text-[#00FF88]" />
                    <div>
                      <span className="font-bold text-white">SSL 证书与 HTTPS</span>
                      <p className="text-[10px] text-[#7A8390] font-mono">TLS 1.3 · Let's Encrypt 自动续签</p>
                    </div>
                  </div>
                  <span className="text-[10px] font-mono text-[#00FF88]">剩余 286 天</span>
                </div>

                <div className="flex items-center justify-between p-3 rounded-xl bg-[#1C2025] border border-[#282E35]">
                  <div className="flex items-center gap-2">
                    <Server className="w-4 h-4 text-[#FFA028]" />
                    <div>
                      <span className="font-bold text-white">微信小程序业务域名绑定</span>
                      <p className="text-[10px] text-[#7A8390] font-mono">已加入小程序 request 合法域名白名单</p>
                    </div>
                  </div>
                  <span className="text-[10px] font-mono text-[#00FF88]">已连通</span>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
