import React from 'react';
import { adminUserDetail } from './adminApi';
import { Button, ErrorBox, Panel, Spinner, fmtTime, fmtYuan, useApi } from './ui';
const pages: Record<string,string> = { index:'录音首页',generating:'生成中',detail:'试听页',works:'我的作品',mine:'额度页',share:'分享页',mv:'MV 制作',orders:'订单页' };
const actions: Record<string,string> = { login_success:'微信会话签发',visit_start:'进入小程序',visit_end:'离开小程序',page_end:'离开页面',record_start:'开始录音',generate_accepted:'收到创作任务号',result_seen:'收到创作完成状态',play_start:'开始播放',share_attempt:'发起分享',pay_attempt:'尝试购买',pay_cancel:'取消支付',pay_error:'支付流程异常（需核实状态）' };
function sec(v: number) { if (!v || v < 0) return '未记录'; const m = Math.floor(v / 60); return `${m}:${String(Math.floor(v % 60)).padStart(2,'0')}`; }
export function UserDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, loading, error, reload } = useApi(() => adminUserDetail(id), [id]);
  const events = data?.events || [];
  return <Panel title={data?.user.nickname || `用户 ${id.slice(-8)}`} desc={`用户编号：${id}`} right={<Button tone="ghost" onClick={onClose}>关闭详情</Button>}>
    {loading && <Spinner />}<ErrorBox error={error} onRetry={reload} />
    {data && <div className="space-y-5 text-sm">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{[
        ['剩余创作次数', data.account?.remaining ?? '未记录'], ['其中付费次数', data.account?.paidBalance ?? '未记录'],
        ['当前作品数', data.works.length], ['已入账订单', data.orders.filter(o => o.credited).length],
      ].map(([label,value]) => <div key={String(label)} className="bg-slate-50 rounded-xl p-3"><div className="text-slate-500 text-xs">{label}</div><div className="text-lg font-semibold mt-1">{value}</div></div>)}</div>
      <p className="text-xs text-slate-500">账号建立：{fmtTime(data.user.createdAt)} · 账号表最近记录：{fmtTime(data.user.lastSeenAt)} · 最近收到的行为：{data.events?.length ? fmtTime(data.events[0].at) : '暂无'}。账号表时间未必是最后一次使用；作品数量为当前保留记录，不能等同于历史创作总量。</p>
      {data.events && <p className="text-xs text-slate-600">最近 {events.length} 条行为中：微信会话签发 {events.filter(e => e.type === 'login_success').length} 次 · 进入小程序 {events.filter(e => e.type === 'visit_start').length} 次 · 已收到的前台停留合计 {sec(events.filter(e => e.type === 'visit_end').reduce((n,e) => n + e.durationSec, 0))} · 实际开始播放 {events.filter(e => e.type === 'play_start').length} 次。仅统计收到的记录；自动续期也可能签发会话。</p>}
      <section><h3 className="font-semibold mb-2">歌曲作品</h3>{data.works.length === 0 ? <p className="text-slate-500">暂无作品记录</p> : <div className="space-y-2">{data.works.map(w => {
        const plays = events.filter(e => e.type === 'play_start' && e.jobId === w.jobId && e.songIndex === w.songIndex).length;
        return <div className="bg-slate-50 rounded-xl p-3" key={w.id}><strong>{w.title || '未命名'}</strong> · {w.songIndex === 0 ? 'A 面' : w.songIndex === 1 ? 'B 面' : `第 ${w.songIndex + 1} 首`}<p className="text-xs text-slate-500 mt-1">创作时间 {fmtTime(w.createdAt)} · 完整版 {sec(w.durationSec)} · 高光 {sec(w.shortDurationSec)} · 已观察到的总起播 {data.playTotals ? `${data.playTotals[`${w.jobId}:${w.songIndex}`] || 0} 次` : '未采集'} · 本用户最近记录 {data.events ? `${plays} 次` : '未采集'}</p></div>;
      })}</div>}</section>
      <section><h3 className="font-semibold mb-2">订单与额度变化</h3><p className="text-xs text-slate-500 mb-2">订单 {data.orders.length} 笔；入账 {data.orders.filter(o => o.credited).length} 笔。创建订单并不等于已经付款。</p>{data.orders.slice(0,10).map(o => <p className="text-xs py-1" key={o.outTradeNo}>{fmtTime(o.createdAt)} · {fmtYuan(o.amountFen)} · {o.credited ? '已入账' : o.status} · {o.credits} 次 · {o.outTradeNo}</p>)}{data.ledger.slice(0,10).map(e => <p className="text-xs text-slate-500 py-1" key={e.id}>{fmtTime(e.at)} · 额度 {e.delta > 0 ? '+' : ''}{e.delta} · {e.reason || e.type}</p>)}</section>
      <section><h3 className="font-semibold mb-2">最近使用记录</h3>{!data.events ? <p className="text-slate-500">{data.analyticsEnabled ? '行为数据暂时无法读取' : '行为统计尚未启用，历史使用时长与试听次数不可推算。'}</p> : <><p className="text-xs text-slate-500 mb-2">最多显示最近 200 条；断网或小程序被系统终止时可能遗漏。进入次数不是微信登录次数；发起分享不代表成功送达。</p>{events.length === 0 ? <p className="text-slate-500">尚无记录</p> : <div className="max-h-80 overflow-auto space-y-1">{events.map((e,i) => <div key={`${e.at}-${i}`} className="text-xs border-b border-slate-100 py-2">{fmtTime(e.at)} · {actions[e.type] || e.type}{e.page ? ` · ${pages[e.page] || e.page}` : ''}{e.durationSec ? ` · ${sec(e.durationSec)}` : ''}{e.remaining != null ? ` · 当时余量 ${e.remaining} 次` : ''}{e.sku ? ` · 套餐 ${e.sku}` : ''}{e.scene ? ` · 入口场景 ${e.scene}` : ''}{e.campaign ? ` · 活动 ${e.campaign}` : ''}</div>)}</div>}</>}</section>
    </div>}
  </Panel>;
}
