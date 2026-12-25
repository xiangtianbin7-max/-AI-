/**
 * 首页体验：用户在首页停多久、多久才知道该按哪里、有多少人秒退、主动反馈「看没看懂」。
 */
import React, { useState } from 'react';
import { analytics } from '../adminApi';
import { BarChart, ChartFrame, HBarList } from '../charts';
import { ErrorBox, Kpi, Panel, RangeTabs, Spinner, fmtDur, fmtPct, useApi } from '../ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
export const HomeUxPage: React.FC = () => {
  const [days, setDays] = useState(30);
  const { data, loading, error, reload } = useApi(() => analytics.home(days), [days]);
  const fv = data?.firstVisit || {};
  const buckets: { key: string; label: string; n: number }[] = data?.dwell?.buckets || [];
  const dwellSeries = [{ key: 'n', label: '次数', values: buckets.map((b) => b.n) }];

  return (
    <div className="space-y-4">
      <RangeTabs value={days} onChange={setDays} />
      {loading && <Spinner />}
      <ErrorBox error={error} onRetry={reload} />
      {data && (
        <>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            <Kpi label="首页停留（中位数）" value={fmtDur(data.dwell?.medianMs)} sub={`${data.dwell?.samples ?? 0} 次离开首页 · 75% 在 ${fmtDur(data.dwell?.p75Ms)} 内`} />
            <Kpi label="看懂率（行为）" value={fmtPct(fv.understoodRate)} sub={`第一次打开，60 秒内做出操作 · ${fv.sessions ?? 0} 人`} hint={data.definitions?.understoodRate} />
            <Kpi label="秒退率" value={fmtPct(fv.quickBounceRate)} sub="第一次打开，不到 10 秒没操作就走" hint={data.definitions?.quickBounceRate} />
            <Kpi label="第一次操作用时" value={fmtDur(fv.medianTimeToActionMs)} sub={`中位数；75% 在 ${fmtDur(fv.p75TimeToActionMs)} 内`} />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <ChartFrame title="首页停留时长分布" desc="每次离开首页时记录停留了多久（含切到后台）" table={{ head: ['停留', '次数'], rows: buckets.map((b) => [b.label, b.n]) }}>
              <BarChart labels={buckets.map((b) => b.label)} series={dwellSeries} isDays={false} />
            </ChartFrame>
            <Panel title="主动反馈：第一次打开，知道该怎么用吗？" desc={`共 ${data.survey?.total ?? 0} 人回答 · 用户第一次拿到歌后在结果页底部问一次`}>
              <HBarList items={(data.survey?.answers || []).map((a: any) => ({ label: a.label, value: a.users, sub: fmtPct(a.share, 0) }))} />
              <p className="adm-meta mt-4 leading-relaxed">行为看懂率反映「会不会用」，主动反馈反映「觉不觉得好懂」。两者差得多时（例如行为上都会用，但很多人选「琢磨了一会儿」），说明首页能用但不够直观。</p>
            </Panel>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <Panel title="首页上被点得最多的地方" desc="次数 · 人数；没出现在这里的元素说明几乎没人碰">
              <HBarList items={(data.actions || []).map((a: any) => ({ label: a.label, value: a.n, sub: `${a.users} 人` }))} />
            </Panel>
            <Panel title="全部访问（含老用户）">
              <dl className="grid grid-cols-2 gap-4">
                <div><dt className="adm-meta">访问次数</dt><dd className="adm-h3 mt-0.5 tabular-nums">{data.allVisits?.sessions ?? 0}</dd></div>
                <div><dt className="adm-meta">有操作的访问</dt><dd className="adm-h3 mt-0.5 tabular-nums">{fmtPct(data.allVisits?.actedRate)}</dd></div>
                <div><dt className="adm-meta">60 秒内有操作</dt><dd className="adm-h3 mt-0.5 tabular-nums">{fmtPct(data.allVisits?.understoodRate)}</dd></div>
                <div><dt className="adm-meta">秒退</dt><dd className="adm-h3 mt-0.5 tabular-nums">{fmtPct(data.allVisits?.quickBounceRate)}</dd></div>
              </dl>
              <div className="mt-5 pt-4 border-t border-[#EFEEEA] space-y-1.5">
                {Object.values(data.definitions || {}).map((d: any) => <p key={d} className="adm-meta">{d}</p>)}
              </div>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
};
