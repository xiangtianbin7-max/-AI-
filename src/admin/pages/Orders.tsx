/**
 * 订单财务：营收、支付成功率、客单价、复购、上游成本与毛利、套餐构成、订单明细。
 * 修复：旧版「订单号」列读取了不存在的 id 字段，一直是空的；现在只显示商户单号。
 */
import React, { useState } from 'react';
import { RefreshCw, Eraser } from 'lucide-react';
import { adminListOrders, adminSweepStaleOrders, analytics, type AdminOrder } from '../adminApi';
import { BarChart, ChartFrame, LineChart, SERIES, useDaysTable } from '../charts';
import { Button, ErrorBox, Input, Kpi, Notice, Panel, RangeTabs, Select, Spinner, Table, fmtPct, fmtTime, fmtYuan, useApi } from '../ui';
import { ORDER_STATUS } from './Users';

const SKU_LABEL: Record<string, string> = { credits_7_tier1: '7 次创作包', credits_31_tier2: '31 次创作包' };
const PAY_CHANNEL: Record<string, string> = {
  wx_virtual_goods: '小程序（虚拟支付）', wx_native: '网页扫码', wxpay: '微信支付', virtualpay: '虚拟支付', h5: '网页支付',
};
const COST_LABEL: Record<string, string> = {
  song_submit: '出歌', lyrics: '写词', lyrics_safety_rewrite: '写词（安全重写）', audio_understand: '哼唱理解', audio_preanalyze: '哼唱预分析', align: '歌词对齐',
};

/* eslint-disable @typescript-eslint/no-explicit-any */

/** 付款健康：区间内每笔下单最后去了哪，配上小程序上报的失败原因，一眼看出卡在哪一步 */
const PayHealth: React.FC<{ h: any }> = ({ h }) => {
  if (!h) return null;
  const noWx = (h.closed || []).find((x: any) => x.key === 'no_wx_order');
  return (
    <Panel title="付款健康" desc={`区间内下单 ${h.created} 笔：到账 ${h.paid}，还在等 ${h.pending}，关闭 ${h.created - h.paid - h.pending}`}>
      {noWx && noWx.orders > 0 && (
        <Notice level="warning">{noWx.users} 人的 {noWx.orders} 笔订单没到微信：付款面板根本没打开。通常是登录状态过期或签名不对，看右侧小程序上报的错误码。</Notice>
      )}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 mt-3">
        <div>
          <div className="adm-meta mb-1.5">各支付方式</div>
          <Table rows={h.byChannel || []} rowKey={(r: any) => r.channel} emptyText="区间内没有下单" columns={[
            { key: 'channel', label: '方式', render: (r: any) => PAY_CHANNEL[r.channel] || r.channel },
            { key: 'created', label: '下单', num: true },
            { key: 'paid', label: '到账', num: true },
            { key: 'users', label: '下单人数', num: true },
            { key: 'payers', label: '付款人数', num: true },
          ]} />
        </div>
        <div>
          <div className="adm-meta mb-1.5">没付成的订单为什么关闭</div>
          <Table rows={h.closed || []} rowKey={(r: any) => r.key} emptyText="区间内没有关闭的订单" columns={[
            { key: 'label', label: '原因' },
            { key: 'orders', label: '笔数', num: true },
            { key: 'users', label: '人数', num: true },
          ]} />
        </div>
        <div>
          <div className="adm-meta mb-1.5">小程序上报的付款失败（2.0.1 起）</div>
          <Table rows={h.clientFails || []} rowKey={(r: any) => r.key} emptyText="区间内没有失败上报" columns={[
            { key: 'label', label: '原因' },
            { key: 'n', label: '次数', num: true },
            { key: 'codes', label: '错误码', render: (r: any) => <span className="font-mono">{r.codes}</span> },
            { key: 'os', label: '系统' },
          ]} />
        </div>
      </div>
    </Panel>
  );
};

export const OrdersPage: React.FC = () => {
  const [days, setDays] = useState(30);
  const fin = useApi(() => analytics.finance(days), [days]);
  const [status, setStatus] = useState('');
  const [userId, setUserId] = useState('');
  const [uid, setUid] = useState('');
  const list = useApi(() => adminListOrders({ limit: 300, status, userId: uid }), [status, uid]);
  const [msg, setMsg] = useState('');
  const s = fin.data?.summary || {};
  const series: any[] = fin.data?.series || [];
  const dayList = series.map((x) => x.day);
  const yuan = (v: number) => `¥${(v / 100).toLocaleString('zh-CN', { maximumFractionDigits: 0 })}`;
  const rev = [{ key: 'rev', label: '营收', values: series.map((x) => x.revenueFen) }];
  const money = [
    { key: 'rev', label: '营收', values: series.map((x) => x.revenueFen) },
    { key: 'cost', label: '上游成本', values: series.map((x) => x.costFen) },
  ];
  const revTable = useDaysTable(dayList, rev, (v) => fmtYuan(v));
  const moneyTable = useDaysTable(dayList, money, (v) => fmtYuan(v));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <RangeTabs value={days} onChange={setDays} />
        <Button tone="ghost" onClick={() => { fin.reload(); list.reload(); }}><RefreshCw className="w-3.5 h-3.5" />刷新</Button>
      </div>
      {fin.loading && <Spinner />}
      <ErrorBox error={fin.error} onRetry={fin.reload} />
      {fin.data && (
        <>
          {s.uncreditedFen > 0 && <Notice level="serious">有 {fmtYuan(s.uncreditedFen)} 已付款但额度没到账，请在下方筛「已付款」逐笔核对并补发。</Notice>}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <Kpi label="营收" value={fmtYuan(s.revenueFen)} sub={`${s.paidOrders ?? 0} 笔已付款`} />
            <Kpi label="支付成功率" value={fmtPct(s.paySuccessRate)} sub={`${s.createdOrders ?? 0} 笔下单`} hint="已付款或已到账 / 区间内下单数" />
            <Kpi label="客单价" value={fmtYuan(s.avgOrderFen)} sub="营收 / 已付订单" />
            <Kpi label="付费人数" value={s.payers ?? 0} sub={`复购率 ${fmtPct(s.repeatPayerRate, 0)}`} hint="复购 = 累计付款 2 笔以上" />
            <Kpi label="上游成本" value={fmtYuan(s.costFen)} sub="按服务商实际调用记账" />
            <Kpi label="毛利" value={fmtYuan(s.grossFen)} sub={s.grossMargin != null ? `毛利率 ${fmtPct(s.grossMargin, 0)}` : '营收为 0'} />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <ChartFrame title="每日营收" desc="按付款时间（北京时间）" table={revTable}>
              <BarChart labels={dayList} series={rev} format={yuan} />
            </ChartFrame>
            <ChartFrame title="营收与上游成本" legend={money.map((m, i) => ({ label: m.label, color: SERIES[i] }))} table={moneyTable}>
              <LineChart days={dayList} series={money} format={yuan} />
            </ChartFrame>
          </div>

          <PayHealth h={fin.data.payHealth} />

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <Panel title="套餐构成">
              <Table rows={fin.data.bySku || []} rowKey={(r: any) => r.sku} emptyText="区间内没有已付订单" columns={[
                { key: 'sku', label: '套餐', render: (r: any) => SKU_LABEL[r.sku] || r.sku },
                { key: 'orders', label: '笔数', num: true },
                { key: 'revenueFen', label: '金额', num: true, render: (r: any) => fmtYuan(r.revenueFen) },
                { key: 'share', label: '占比', num: true, render: (r: any) => fmtPct(r.revenueFen / Math.max(1, s.revenueFen), 0) },
              ]} />
            </Panel>
            <Panel title="支付方式">
              <Table rows={fin.data.byPayChannel || []} rowKey={(r: any) => r.channel} emptyText="区间内没有已付订单" columns={[
                { key: 'channel', label: '方式', render: (r: any) => PAY_CHANNEL[r.channel] || r.channel },
                { key: 'orders', label: '笔数', num: true },
                { key: 'revenueFen', label: '金额', num: true, render: (r: any) => fmtYuan(r.revenueFen) },
              ]} />
            </Panel>
            <Panel title="上游成本构成">
              <Table rows={fin.data.costBreakdown || []} rowKey={(r: any) => `${r.provider}|${r.action}`} emptyText="区间内没有成本记录" columns={[
                { key: 'action', label: '用途', render: (r: any) => COST_LABEL[r.action] || r.action },
                { key: 'provider', label: '服务商' },
                { key: 'n', label: '次数', num: true },
                { key: 'fen', label: '金额', num: true, render: (r: any) => fmtYuan(r.fen) },
              ]} />
            </Panel>
          </div>
        </>
      )}

      <Panel
        title={`订单明细 · ${list.data?.total ?? 0} 笔`}
        desc="待支付超过 30 分钟的订单，系统每 10 分钟自动向微信核对：付了的补发次数，没付的按原因关闭。也可以手动核对一次。"
        right={
          <Button tone="ghost" onClick={async () => {
            if (!window.confirm('向微信核对所有超过 30 分钟仍未支付的订单？付了的会补发次数，没付的会关闭。')) return;
            try {
              const r = await adminSweepStaleOrders();
              setMsg(r.ok === false ? String(r.error || '核对失败') : `核对 ${String(r.checked ?? 0)} 笔：补发 ${String(r.credited ?? 0)}，关闭 ${String(r.closed ?? 0)}，稍后再查 ${String(r.kept ?? 0)}`);
              list.reload(); fin.reload();
            } catch (e) { setMsg((e as Error).message); }
          }}><Eraser className="w-3.5 h-3.5" />向微信核对超时订单</Button>
        }
        flush
      >
        <div className="flex items-center gap-2 flex-wrap px-5 pb-3">
          <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="状态">
            <option value="">全部状态</option>
            {Object.entries(ORDER_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setUid(userId.trim()); }}>
            <Input value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="按账号 ID 筛选" className="w-56" />
            <Button tone="ghost" type="submit">筛选</Button>
          </form>
          {msg && <span className="adm-meta">{msg}</span>}
        </div>
        <ErrorBox error={list.error} onRetry={list.reload} />
        {list.loading ? <Spinner /> : (
          <div className="px-2 pb-3">
            <Table rows={(list.data?.orders || []) as unknown as Record<string, unknown>[]} rowKey={(r) => String((r as AdminOrder).outTradeNo)} columns={[
              { key: 'outTradeNo', label: '商户单号', render: (r) => <span className="font-mono">{String(r.outTradeNo)}</span> },
              { key: 'userId', label: '账号', render: (r) => <span className="font-mono">…{String(r.userId || '').slice(-8)}</span> },
              { key: 'sku', label: '套餐', render: (r) => SKU_LABEL[String(r.sku)] || String(r.sku) },
              { key: 'status', label: '状态', render: (r) => <span className={r.status === 'credited' ? 'adm-tag adm-tag--ink' : 'adm-tag'}>{ORDER_STATUS[String(r.status)] || String(r.status)}</span> },
              { key: 'amountFen', label: '金额', num: true, render: (r) => fmtYuan(Number(r.amountFen)) },
              { key: 'credited', label: '额度到账', render: (r) => (r.credited ? '是' : r.status === 'paid' ? <span className="text-[#B42828]">否，需补发</span> : '—') },
              { key: 'channel', label: '方式', render: (r) => PAY_CHANNEL[String(r.channel)] || String(r.channel || '—') },
              { key: 'createdAt', label: '下单', render: (r) => fmtTime(String(r.createdAt)) },
              { key: 'paidAt', label: '付款', render: (r) => fmtTime(String(r.paidAt || '')) },
              { key: 'closeReason', label: '关闭原因', render: (r) => <span className="adm-meta">{String(r.closeReason || '')}</span> },
            ]} />
          </div>
        )}
      </Panel>
    </div>
  );
};
