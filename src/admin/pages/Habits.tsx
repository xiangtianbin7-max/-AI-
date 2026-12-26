/**
 * 用户习惯：什么时候来、喜欢什么风格、做几首歌、隔多久再来、分成哪几类人。
 */
import React, { useState } from 'react';
import { analytics } from '../adminApi';
import { BarChart, ChartFrame, HBarList, HeatGrid } from '../charts';
import { ErrorBox, Kpi, Panel, RangeTabs, Spinner, Table, fmtPct, useApi } from '../ui';

const WEEK = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

/* eslint-disable @typescript-eslint/no-explicit-any */
export const HabitsPage: React.FC<{ onOpenSegment?: (seg: string) => void }> = ({ onOpenSegment }) => {
  const [days, setDays] = useState(30);
  const { data, loading, error, reload } = useApi(() => analytics.habits(days), [days]);
  const gb: { label: string; n: number }[] = data?.generationBuckets || [];

  return (
    <div className="space-y-4">
      <RangeTabs value={days} onChange={setDays} />
      {loading && <Spinner />}
      <ErrorBox error={error} onRetry={reload} />
      {data && (
        <>
          <Panel title="从数据里能直接看出来的">
            {data.insights?.length ? (
              <ul className="space-y-2">
                {data.insights.map((t: string) => <li key={t} className="adm-body leading-relaxed">· {t}</li>)}
              </ul>
            ) : <p className="adm-meta">数据还不够多，暂时看不出规律。</p>}
          </Panel>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Kpi label="重复创作率" value={fmtPct(data.repeatRate)} sub="生成过的人里，生成 2 次以上" />
            <Kpi label="第二首间隔" value={data.medianSecondGenHours ? `${data.medianSecondGenHours.toFixed(1)} 小时` : '—'} sub="第一次到第二次生成，中位数" />
            <Kpi label="注册到首次付费" value={data.medianDaysToFirstPay ? `${data.medianDaysToFirstPay.toFixed(1)} 天` : '—'} sub="中位数" />
          </div>

          <Panel title="什么时候来" desc={data.heatSource === 'events' ? '北京时间，每格 = 该时段活跃的人数（按天累加）' : '行为数据还没有，暂用生成时间代替（北京时间）'}>
            <HeatGrid grid={data.heat || []} rowLabels={WEEK} />
          </Panel>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <Panel title="风格偏好" desc="区间内作品的风格（取第一个风格词）">
              <HBarList items={(data.styles || []).map((s: any) => ({ label: s.style, value: s.n }))} />
            </Panel>
            <ChartFrame title="每人做了几首" desc="累计生成次数分布（全部用户）" table={{ head: ['生成次数', '人数'], rows: gb.map((b) => [b.label, b.n]) }}>
              <BarChart labels={gb.map((b) => b.label)} series={[{ key: 'n', label: '人数', values: gb.map((b) => b.n) }]} isDays={false} />
            </ChartFrame>
          </div>

          <Panel title="用户分群" desc="一个人可以同时属于几群；点「查看」到用户列表里看具体是谁" flush>
            <div className="px-2 pb-3">
              <Table rows={data.segments || []} rowKey={(r: any) => r.key} columns={[
                { key: 'label', label: '分群' },
                { key: 'desc', label: '怎么算', render: (r: any) => <span className="adm-meta">{r.desc}</span> },
                { key: 'users', label: '人数', num: true },
                { key: 'op', label: '', render: (r: any) => (r.users > 0 && onOpenSegment ? <button className="adm-body underline cursor-pointer" onClick={() => onOpenSegment(r.key)}>查看</button> : null) },
              ]} />
            </div>
          </Panel>
        </>
      )}
    </div>
  );
};
