/**
 * 增长与留存：每天来了多少新人（按平台）、累计曲线、新人第二天 / 第七天 / 第三十天还回不回来。
 */
import React, { useState } from 'react';
import { analytics, type DaySeries } from '../adminApi';
import { BarChart, ChartFrame, LineChart, SERIES, useDaysTable } from '../charts';
import { ErrorBox, Kpi, Panel, RangeTabs, Spinner, fmtPct, useApi } from '../ui';

const cellColor = (r: number) => {
  if (!r) return '#F6F6F4';
  const steps = ['#e3efff', '#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac'];
  return steps[Math.min(steps.length - 1, Math.floor(r * 10))];
};

export const GrowthPage: React.FC = () => {
  const [days, setDays] = useState(30);
  const ov = useApi(() => analytics.overview(days), [days]);
  const rt = useApi(() => analytics.retention(8), []);
  const series: DaySeries[] = ov.data?.series || [];
  const dayList = series.map((s) => s.day);
  const byPlatform = [
    { key: 'mp', label: '小程序', values: series.map((s) => s.newMp) },
    { key: 'web', label: '网页', values: series.map((s) => s.newWeb) },
    { key: 'other', label: '设备会话', values: series.map((s) => s.newOther) },
  ];
  const cum = [{ key: 'cum', label: '累计用户', values: series.map((s) => s.cumulativeUsers) }];
  const platTable = useDaysTable(dayList, byPlatform);
  const cumTable = useDaysTable(dayList, cum);
  const r = rt.data;

  return (
    <div className="space-y-4">
      <RangeTabs value={days} onChange={setDays} />
      {(ov.loading || rt.loading) && <Spinner />}
      <ErrorBox error={ov.error || rt.error} onRetry={() => { ov.reload(); rt.reload(); }} />
      {r && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Kpi label="次日留存" value={fmtPct(r.day1?.rate)} sub={`${r.day1?.back ?? 0} / ${r.day1?.base ?? 0} 人第二天又来了`} />
          <Kpi label="7 日留存" value={fmtPct(r.day7?.rate)} sub={`${r.day7?.back ?? 0} / ${r.day7?.base ?? 0} 人第 7 天来了`} />
          <Kpi label="30 日留存" value={fmtPct(r.day30?.rate)} sub={`${r.day30?.back ?? 0} / ${r.day30?.base ?? 0} 人第 30 天来了`} />
        </div>
      )}
      {ov.data && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <ChartFrame title="每日新增（按平台）" desc="网页匿名账号会因清缓存重复计数，判断真实增长请主要看小程序" legend={byPlatform.map((s, i) => ({ label: s.label, color: SERIES[i] }))} table={platTable}>
            <BarChart labels={dayList} series={byPlatform} stacked />
          </ChartFrame>
          <ChartFrame title="累计用户曲线" desc="曲线变平 = 增长放缓；下滑只会出现在账号合并之后" table={cumTable}>
            <LineChart days={dayList} series={cum} />
          </ChartFrame>
        </div>
      )}
      {r && (
        <Panel title="每周新用户留存" desc={r.note}>
          <div className="overflow-x-auto">
            <table className="adm-table w-full">
              <thead>
                <tr>
                  <th>注册周（周一起）</th>
                  <th className="num">新用户</th>
                  <th className="num">其中小程序</th>
                  {Array.from({ length: (r.cohorts?.length || 1) - 1 }, (_, i) => <th key={i} className="num">第 {i + 1} 周</th>)}
                </tr>
              </thead>
              <tbody>
                {(r.cohorts || []).map((c: { weekStart: string; size: number; mp: number; weeksAfter: { week: number; users: number; rate: number }[] }) => (
                  <tr key={c.weekStart}>
                    <td>{c.weekStart}</td>
                    <td className="num">{c.size}</td>
                    <td className="num">{c.mp}</td>
                    {c.weeksAfter.map((w) => (
                      <td key={w.week} className="num" title={`${w.users} 人`} style={{ background: cellColor(w.rate), color: w.rate >= 0.4 ? '#fff' : undefined }}>
                        {c.size ? fmtPct(w.rate, 0) : '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
};
