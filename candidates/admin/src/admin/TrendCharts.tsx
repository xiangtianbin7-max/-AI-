import React from 'react';
import { adminDashboard, DashboardSeries } from './adminApi';
import { Panel, ErrorBox, Spinner, useApi } from './ui';

type Measure = { key: keyof DashboardSeries; label: string; color: string; money?: boolean };
function Bars({ title, note, rows, measures }: { title: string; note: string; rows: DashboardSeries[]; measures: Measure[] }) {
  const max = Math.max(1, ...rows.flatMap(r => measures.map(m => Number(r[m.key]) || 0)));
  return <Panel title={title} desc={note}>
    <div className="flex flex-wrap gap-4 text-xs mb-3">{measures.map(m => <span key={m.key} className="flex items-center gap-1"><span className="w-2 h-2 rounded-full" style={{ background: m.color }} />{m.label}</span>)}</div>
    <div className="flex items-end gap-2 h-36 border-b border-slate-200" role="img" aria-label={title}>
      {rows.map(r => <div className="flex-1 min-w-0 flex items-end justify-center gap-1 h-full" key={r.date}>{measures.map(m => {
        const n = Number(r[m.key]) || 0; const label = m.money ? `¥${(n / 100).toFixed(2)}` : String(n);
        return <div key={m.key} title={`${r.date} ${m.label} ${label}`} aria-label={`${r.date} ${m.label} ${label}`} style={{ height: `${Math.max(n ? 3 : 0, n / max * 100)}%`, background: m.color }} className="w-full max-w-5 rounded-t" />;
      })}</div>)}
    </div><div className="flex gap-2 mt-2 text-[10px] text-slate-500">{rows.map(r => <div key={r.date} className="flex-1 text-center">{r.date.slice(5)}</div>)}</div>
    <details className="mt-3 text-xs text-slate-500"><summary className="cursor-pointer">查看每日数字</summary><div className="mt-2 space-y-1">{rows.map(r => <div key={r.date}>{r.date} · {measures.map(m => `${m.label} ${m.money ? '¥' + (Number(r[m.key]) / 100).toFixed(2) : r[m.key]}`).join(' · ')}</div>)}</div></details>
  </Panel>;
}
function UserLine({ rows }: { rows: DashboardSeries[] }) {
  const max = Math.max(1, ...rows.map(r => r.newUsers));
  const points = rows.map((r, i) => ({ x: 25 + i * (550 / Math.max(1, rows.length - 1)), y: 125 - (r.newUsers / max) * 100, row: r }));
  return <Panel title="新增账号趋势" desc="按账号创建时间统计；不是每日活跃人数。">
    <svg viewBox="0 0 600 145" className="w-full h-36" role="img" aria-label="最近七天新增账号趋势"><line x1="25" y1="125" x2="575" y2="125" stroke="#cbd5e1" /><polyline fill="none" stroke="#6c89b7" strokeWidth="3" points={points.map(p => `${p.x},${p.y}`).join(' ')} />{points.map(p => <g key={p.row.date}><circle cx={p.x} cy={p.y} r="4" fill="#6c89b7"><title>{p.row.date} 新增账号 {p.row.newUsers}</title></circle></g>)}</svg>
    <div className="flex text-[10px] text-slate-500">{rows.map(r => <div key={r.date} className="flex-1 text-center">{r.date.slice(5)}</div>)}</div>
    <details className="mt-3 text-xs text-slate-500"><summary className="cursor-pointer">查看每日数字</summary><div className="mt-2 space-y-1">{rows.map(r => <div key={r.date}>{r.date} · 新增账号 {r.newUsers}</div>)}</div></details>
  </Panel>;
}
export function TrendCharts() {
  const { data, loading, error, reload } = useApi(adminDashboard, []);
  return <section className="space-y-4">
    <div><h2 className="font-semibold text-slate-800">最近 7 天的变化</h2><p className="text-xs text-slate-500 mt-1">按北京时间 · 图表可以展开查看每日数值</p></div>
    {loading && <Spinner text="正在读取趋势…" />}<ErrorBox error={error ? '趋势接口暂不可用：需要与对应服务器版本一起部署。' : null} onRetry={reload} />
    {data && <><div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      {data.available.tasks ? <Bars title="创作趋势" note="按提交日期分组，成功和失败为这些任务目前的状态；历史可能受快照保留期影响。" rows={data.series} measures={[{key:'submitted',label:'提交',color:'#94a3b8'},{key:'success',label:'成功',color:'#10b981'},{key:'failed',label:'失败或拦截',color:'#ef8e70'}]} /> : <Panel title="创作趋势"><p className="text-sm text-slate-500">任务快照暂不可用。</p></Panel>}
      {data.available.orders ? <Bars title="支付订单趋势" note="按本系统记录的支付时间统计；不等于微信侧对账结果。" rows={data.series} measures={[{key:'paidOrders',label:'已支付订单',color:'#4f8f83'}]} /> : <Panel title="支付订单趋势">订单数据暂不可用。</Panel>}
      {data.available.orders && <Bars title="支付金额趋势" note="按本系统已支付或已入账订单统计，退款与通道对账需另行核实。" rows={data.series} measures={[{key:'paidFen',label:'金额',color:'#dfaa64',money:true}]} />}
      {data.available.users ? <UserLine rows={data.series} /> : <Panel title="新增账号趋势">用户数据暂不可用。</Panel>}
    </div><p className="text-xs text-slate-500">任务快照保留策略约 {data.tasks.retentionDays || '未知'} 天；无法读取的快照 {data.tasks.unreadable} 条。使用行为请查看用户行为观察。更新于 {new Date(data.generatedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}</p></>}
  </section>;
}
