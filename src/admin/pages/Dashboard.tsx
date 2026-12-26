/**
 * 经营总览：一屏看清「来了多少人、留下多少人、做了多少歌、收了多少钱、花了多少钱」。
 */
import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { analytics, type DaySeries, type KpiValue } from '../adminApi';
import { BarChart, ChartFrame, HBarList, LineChart, SERIES, useDaysTable } from '../charts';
import { Button, ErrorBox, Kpi, Notice, Panel, RangeTabs, Spinner, fmtPct, fmtTime, fmtYuan, useApi } from '../ui';

const yuan = (fen: number) => `¥${(fen / 100).toLocaleString('zh-CN', { maximumFractionDigits: fen >= 100000 ? 0 : 2 })}`;

export const TrackingStrip: React.FC<{ tracking?: { startedAt: string; events: number; lastEventAt: string; demo: string } }> = ({ tracking }) => {
  if (!tracking) return null;
  return (
    <>
      {tracking.demo && (
        <Notice level="warning">
          当前显示的是<strong>模拟数据</strong>（{tracking.demo}），只用于本地演示页面效果，不是真实经营数据。
        </Notice>
      )}
      <p className="adm-meta">
        {tracking.startedAt
          ? `行为采集自 ${fmtTime(tracking.startedAt)} 起，共 ${tracking.events.toLocaleString('zh-CN')} 条事件，最近一条 ${fmtTime(tracking.lastEventAt)}。钱和生成次数来自订单与额度流水，不受采集时间影响。`
          : '行为采集还没有收到数据。钱和生成次数来自订单与额度流水，已经准确；来源、停留、首页操作、分享等要等新版小程序与网页上线后才开始累计。'}
      </p>
    </>
  );
};

export const OverviewPage: React.FC = () => {
  const [days, setDays] = useState(30);
  const { data, loading, error, reload } = useApi(() => analytics.overview(days), [days]);
  const series: DaySeries[] = data?.series || [];
  const dayList = series.map((s) => s.day);
  const k = (data?.kpis || {}) as Record<string, KpiValue>;

  const growth = [
    { key: 'newUsers', label: '新增用户', values: series.map((s) => s.newUsers) },
    { key: 'active', label: '活跃用户', values: series.map((s) => s.active) },
  ];
  const money = [
    { key: 'revenue', label: '营收', values: series.map((s) => s.revenueFen) },
    { key: 'cost', label: '上游成本', values: series.map((s) => s.costFen) },
  ];
  const gens = [{ key: 'gen', label: '生成次数', values: series.map((s) => s.generations) }];
  const cumulative = [{ key: 'cum', label: '累计用户', values: series.map((s) => s.cumulativeUsers) }];
  const growthTable = useDaysTable(dayList, growth);
  const moneyTable = useDaysTable(dayList, money, (v) => fmtYuan(v));
  const genTable = useDaysTable(dayList, gens);
  const cumTable = useDaysTable(dayList, cumulative);

  const totals = data?.totals;
  const pf = totals?.platforms || { mp: 0, web: 0, device: 0 };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <RangeTabs value={days} onChange={setDays} />
        <Button tone="ghost" onClick={reload}><RefreshCw className="w-3.5 h-3.5" />刷新</Button>
      </div>
      {loading && <Spinner text="正在汇总经营数据…" />}
      <ErrorBox error={error} onRetry={reload} />
      {!loading && data && (
        <>
          <TrackingStrip tracking={data.tracking} />
          {(data.alerts || []).map((a: { level: string; text: string }, i: number) => (
            <Notice key={i} level={a.level === 'serious' ? 'serious' : a.level === 'warning' ? 'warning' : 'info'}>{a.text}</Notice>
          ))}

          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <Kpi label="新增用户" value={k.newUsers?.value ?? 0} change={k.newUsers?.change} sub="较上一周期" />
            <Kpi label="活跃用户" value={k.activeUsers?.value ?? 0} change={k.activeUsers?.change} sub={`日活 ${data.pulse?.dau ?? 0}`} />
            <Kpi label="生成次数" value={k.generations?.value ?? 0} change={k.generations?.change} sub={`免费 ${k.trialGenerations?.value ?? 0} · 失败 ${k.failedGenerations?.value ?? 0}`} />
            <Kpi label="营收" value={yuan(k.revenueFen?.value ?? 0)} change={k.revenueFen?.change} sub={`${k.payers?.value ?? 0} 人付费`} />
            <Kpi label="上游成本" value={yuan(k.costFen?.value ?? 0)} change={k.costFen?.change} sub="写词 + 出歌 + 分析" />
            <Kpi label="毛利" value={yuan(k.grossFen?.value ?? 0)} change={k.grossFen?.change} sub={k.revenueFen?.value ? `毛利率 ${fmtPct((k.grossFen?.value ?? 0) / k.revenueFen.value, 0)}` : '营收为 0'} />
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <Kpi label="周活跃 WAU" value={data.pulse?.wau ?? 0} sub="近 7 天" />
            <Kpi label="月活跃 MAU" value={data.pulse?.mau ?? 0} sub="近 30 天" />
            <Kpi label="付费率" value={fmtPct(k.payRate?.value)} change={k.payRate?.change} sub="付费人数 / 活跃" />
            <Kpi label="ARPU" value={fmtYuan(k.arpuFen?.value)} change={k.arpuFen?.change} sub="营收 / 活跃用户" />
            <Kpi label="ARPPU" value={fmtYuan(k.arppuFen?.value)} change={k.arppuFen?.change} sub="营收 / 付费用户" />
            <Kpi label="订单数" value={k.orders?.value ?? 0} change={k.orders?.change} sub="已付款" />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <ChartFrame title="用户增长" desc="每天新注册的人和当天活跃的人" legend={growth.map((s, i) => ({ label: s.label, color: SERIES[i] }))} table={growthTable}>
              <LineChart days={dayList} series={growth} />
            </ChartFrame>
            <ChartFrame title="营收与上游成本" desc="同一单位（元），两条线的差就是毛利" legend={money.map((s, i) => ({ label: s.label, color: SERIES[i] }))} table={moneyTable}>
              <LineChart days={dayList} series={money} format={yuan} />
            </ChartFrame>
            <ChartFrame title="每日生成次数" desc="以额度扣费为准，含失败后退还的次数" table={genTable}>
              <BarChart labels={dayList} series={gens} />
            </ChartFrame>
            <ChartFrame title="累计用户" desc="不含已合并的重复账号" table={cumTable}>
              <LineChart days={dayList} series={cumulative} />
            </ChartFrame>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <Panel title="用户构成" desc={`全部 ${totals?.users ?? 0} 个账号；网页每清一次浏览器缓存就会多一个匿名账号`}>
              <HBarList items={[
                { label: '小程序（微信登录）', value: pf.mp },
                { label: '网页（匿名）', value: pf.web },
                { label: '设备会话（未登录）', value: pf.device },
              ]} />
              <div className="grid grid-cols-3 gap-3 mt-5 pt-4 border-t border-[#EFEEEA]">
                <div><div className="adm-meta">生成过歌</div><div className="adm-h3 mt-0.5 tabular-nums">{totals?.everGenerated ?? 0} 人</div></div>
                <div><div className="adm-meta">付过费</div><div className="adm-h3 mt-0.5 tabular-nums">{totals?.everPaid ?? 0} 人</div></div>
                <div><div className="adm-meta">累计营收</div><div className="adm-h3 mt-0.5 tabular-nums">{fmtYuan(totals?.revenueFen)}</div></div>
              </div>
            </Panel>
            <Panel title="昵称覆盖" desc="微信从 2022 年起不允许后台静默读取昵称，只能由用户自己署名">
              <div className="flex items-end gap-3">
                <span className="adm-kpi">{totals?.withNickname ?? 0}</span>
                <span className="adm-body pb-1">人填写了署名（占 {fmtPct((totals?.withNickname ?? 0) / Math.max(1, totals?.users ?? 0))}）</span>
              </div>
              <p className="adm-meta mt-3 leading-relaxed">
                署名入口在分享页和 MV 制作页（微信「使用微信昵称」一键填入）。没有署名的用户在列表里显示为「未署名」+ 账号尾号。
                想提高覆盖率，可以把署名放到第一次分享前：分享卡片会显示「某某的歌」，用户有动力填。
              </p>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
};
