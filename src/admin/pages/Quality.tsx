/**
 * 歌曲质量与传播：歌好不好听（听完率、A/B 喜欢）、出歌快不快、好友有没有被带进来、小程序有没有报错。
 * 这些数据决定下一步该改歌、改速度，还是改分享。
 */
import React, { useMemo, useState } from 'react';
import { analytics } from '../adminApi';
import { ChartFrame, HBarList, LineChart, SERIES, useDaysTable, type Series } from '../charts';
import { ErrorBox, Kpi, Notice, Panel, RangeTabs, Spinner, fmtPct, useApi } from '../ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
const fmtSec = (v: number) => (v >= 60 ? `${Math.floor(v / 60)}分${Math.round(v % 60)}秒` : `${Math.round(v)}秒`);

export const QualityPage: React.FC = () => {
  const [days, setDays] = useState(30);
  const q = useApi(() => analytics.quality(days), [days]);
  const v = useApi(() => analytics.viral(days), [days]);
  const data: any = q.data;
  const vir: any = v.data;

  const dayList: string[] = data?.range?.list || [];
  const speedSeries: Series[] = useMemo(() => [
    { key: 'p50', label: '一般耗时（中位数）', values: (data?.speed?.daily || []).map((d: any) => d.p50) },
    { key: 'p90', label: '最慢的一成', values: (data?.speed?.daily || []).map((d: any) => d.p90) },
  ], [data]);
  const speedTable = useDaysTable(dayList, speedSeries, fmtSec);

  const virDays: string[] = vir?.range?.list || [];
  const viralSeries: Series[] = useMemo(() => [
    { key: 'shares', label: '分享次数', values: (vir?.daily || []).map((d: any) => d.shares) },
    { key: 'views', label: '好友打开', values: (vir?.daily || []).map((d: any) => d.views) },
    { key: 'refs', label: '好友也做了一首', values: (vir?.daily || []).map((d: any) => d.refs) },
  ], [vir]);
  const viralTable = useDaysTable(virDays, viralSeries);

  const errSeries: Series[] = useMemo(() => [
    { key: 'n', label: '报错次数', values: (data?.errors?.daily || []).map((d: any) => d.n) },
  ], [data]);
  const errTable = useDaysTable(dayList, errSeries);

  const paySeries: Series[] = useMemo(() => [
    { key: 'paid', label: '付成的订单', values: (data?.pay?.daily || []).map((d: any) => d.paid) },
    { key: 'fails', label: '付款失败', values: (data?.pay?.daily || []).map((d: any) => d.fails) },
  ], [data]);
  const payTable = useDaysTable(dayList, paySeries);

  const s = data?.songs || {};
  const sp = data?.speed || {};
  const nt = data?.notify || {};
  const py = data?.pay || {};
  const reasonLabel = (k: string) => (py.reasons || []).find((x: any) => x.key === k)?.label || k;

  return (
    <div className="space-y-4">
      <RangeTabs value={days} onChange={setDays} />
      {(q.loading || v.loading) && <Spinner />}
      <ErrorBox error={q.error || v.error} onRetry={() => { q.reload(); v.reload(); }} />
      {data && vir && (
        <>
          <Notice>听完、喜欢、报错、订阅消息和「从哪看到我们」从 2.0.0 起有数据；付款失败原因从 2.0.1 起有数据。</Notice>

          <h2 className="adm-h3 pt-1">付款卡在哪</h2>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            <Kpi label="点了购买" value={py.opens ?? 0} sub={`${py.openUsers ?? 0} 人`} hint={data.definitions?.pay} />
            <Kpi label="下单" value={py.ordersCreated ?? 0} sub="服务器建好的订单" />
            <Kpi label="付成" value={py.ordersPaid ?? 0} sub={`¥${((py.paidFen || 0) / 100).toFixed(1)} · 已到账`} />
            <Kpi label="付款失败" value={py.fails ?? 0} sub={`另有 ${py.cancels ?? 0} 次是自己关掉了付款面板`} />
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <ChartFrame title="每天付成和失败" desc="失败一直比付成多，就看右边是哪一类原因" legend={paySeries.map((x, i) => ({ label: x.label, color: SERIES[i] }))} table={payTable}>
              <LineChart days={dayList} series={paySeries} />
            </ChartFrame>
            <Panel title="失败原因" desc="原因 · 手机系统 · 微信错误码（2.0.1 起上报）">
              <HBarList items={(py.codes || []).map((x: any) => ({ label: `${reasonLabel(x.reason)} · ${x.os || '未知'}${x.code ? ` · 码 ${x.code}` : ''}`, value: x.n, sub: `${x.users} 人` }))} />
            </Panel>
          </div>

          <h2 className="adm-h3 pt-2">歌好不好听</h2>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            <Kpi label="作者听完率" value={fmtPct(s.ownerEndRate)} sub={`${s.ownerEnds ?? 0} / ${s.ownerPlays ?? 0} 次播放`} hint={data.definitions?.endRate} />
            <Kpi label="好友听完率" value={fmtPct(s.friendEndRate)} sub={`${s.friendEnds ?? 0} / ${s.friendPlays ?? 0} 次播放`} hint={data.definitions?.endRate} />
            <Kpi label="A 面被喜欢" value={s.likesA ?? 0} sub="结果页点「喜欢」" />
            <Kpi label="B 面被喜欢" value={s.likesB ?? 0} sub="两面差很多时，说明两首的差异方向有偏好" />
          </div>

          <h2 className="adm-h3 pt-2">出歌快不快、稳不稳</h2>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            <Kpi label="一般耗时" value={sp.samples ? fmtSec(sp.p50) : '—'} sub={`中位数 · ${sp.samples ?? 0} 次`} hint={data.definitions?.speed} />
            <Kpi label="最慢的一成" value={sp.samples ? fmtSec(sp.p90) : '—'} sub="十次里最慢那次大约要这么久" />
            <Kpi label="失败率" value={fmtPct(sp.failRate)} sub={`${sp.failed ?? 0} 次失败 · 失败自动退回次数`} />
            <Kpi label="「歌好了」通知" value={fmtPct(nt.acceptRate)} sub={`${nt.accept ?? 0} / ${nt.asked ?? 0} 人同意 · 已发 ${nt.sent ?? '—'} 条`} />
          </div>
          <ChartFrame title="每天的出歌耗时" desc="中位数和最慢的一成；最慢的一成突然变长，通常是上游音乐接口在排队" legend={[{ label: '一般耗时（中位数）', color: SERIES[0] }, { label: '最慢的一成', color: SERIES[1] }]} table={speedTable}>
            <LineChart days={dayList} series={speedSeries} format={fmtSec} />
          </ChartFrame>

          <h2 className="adm-h3 pt-2">分享带来了多少新创作者</h2>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            <Kpi label="分享的人" value={vir.sharers ?? 0} sub={`共分享 ${vir.shares ?? 0} 次`} />
            <Kpi label="好友打开" value={vir.shareViews ?? 0} sub={`平均每次分享 ${(vir.viewsPerShare || 0).toFixed(1)} 次打开 · ${vir.sharedSongs ?? 0} 首歌`} />
            <Kpi label="好友也做了一首" value={vir.refCreators ?? 0} sub="从别人的歌进来、7 天内做了第一首" hint={data.definitions?.viral} />
            <Kpi label="每个分享者带来" value={(vir.creatorsPerSharer || 0).toFixed(2)} sub="个新创作者；接近 1 时，分享能把广告效果放大一倍" />
          </div>
          <ChartFrame title="每天的分享链路" desc="分享 → 好友打开 → 好友也做了一首" legend={viralSeries.map((x, i) => ({ label: x.label, color: SERIES[i] }))} table={viralTable}>
            <LineChart days={virDays} series={viralSeries} />
          </ChartFrame>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <Panel title="被好友打开最多的歌" desc="打开次数 · 带来几位新创作者">
              <HBarList items={(vir.topSongs || []).map((t: any) => ({ label: t.jobId, value: t.views, sub: `${t.made} 位也做了` }))} />
            </Panel>
            <Panel title="从哪看到我们的" desc="第二次创作起，在等待页问一次，可跳过">
              <HBarList items={(data.source || []).map((x: any) => ({ label: x.label, value: x.users }))} />
            </Panel>
          </div>

          <h2 className="adm-h3 pt-2">小程序报错</h2>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <ChartFrame title="每天的报错次数" desc="只记错误类型和页面，不记内容；同一类错误每次打开最多记 5 次" table={errTable}>
              <LineChart days={dayList} series={errSeries} />
            </ChartFrame>
            <Panel title="报错最多的地方" desc="错误类型 · 页面">
              <HBarList items={(data.errors?.top || []).map((x: any) => ({ label: `${x.kind} · ${x.page || '未知页面'}`, value: x.n, sub: `${x.users} 人` }))} />
            </Panel>
          </div>
        </>
      )}
    </div>
  );
};
