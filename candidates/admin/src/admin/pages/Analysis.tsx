import React from 'react';
import { TrendCharts } from '../TrendCharts';
import { adminAnalytics } from '../adminApi';
import { ErrorBox, Panel, Spinner, useApi } from '../ui';
const names: Record<string,string> = { login_success:'微信会话签发',visit_start:'进入小程序',visit_end:'离开小程序',page_end:'结束页面访问',record_start:'开始录音',generate_accepted:'收到创作任务号',result_seen:'收到创作完成状态',play_start:'实际开始播放',share_attempt:'发起分享',pay_attempt:'尝试购买',pay_cancel:'取消支付',pay_error:'支付流程异常' };
const pages: Record<string,string> = { index:'录音首页',generating:'生成中',detail:'试听页',works:'我的作品',mine:'额度页',share:'分享页',mv:'MV 制作',orders:'订单页' };
function seconds(n: number) { return `${Math.floor(n / 60)}分${String(n % 60).padStart(2,'0')}秒`; }
export function AnalysisPage() {
  const { data, loading, error, reload } = useApi(adminAnalytics, []);
  const rows = data?.daily || [];
  const max = Math.max(1, ...rows.map(r => Number(r.users) || 0));
  const today = new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit' }).format(new Date());
  const complete = rows.filter(r => r.day < today).slice(-14);
  const consecutive = complete.length === 14 && complete.every((r,i) => i === 0 || Date.parse(r.day) - Date.parse(complete[i-1].day) === 86400000) && Date.parse(today) - Date.parse(complete[13].day) === 86400000;
  const baseline = consecutive ? Math.round(complete.slice(-7).reduce((sum,r) => sum + Number(r.users), 0) / 7) : null;
  return <div className="space-y-5"><TrendCharts /><Panel title="用户行为与推广观察" desc="仅统计已成功收到的记录；从启用后开始，网络中断或系统终止可能漏记。">
    {loading && <Spinner />}<ErrorBox error={error} onRetry={reload} />
    {data && !data.enabled && <p className="text-sm text-slate-500">行为统计尚未启用；访问、停留、播放及推广来源不能从旧数据还原。</p>}
    {data?.enabled && <div className="space-y-5"><p className="text-xs text-slate-500">最早记录：{data.earliestAt || '暂无'} · 共 {data.totalEvents || 0} 条。按北京时间分组；人数是有记录的账户数，不等于所有真实用户。</p>
      <div><h3 className="text-sm font-semibold mb-2">每天有行为记录的用户</h3>{rows.length ? <div className="space-y-2">{rows.map(r => <div className="flex gap-3 items-center text-xs" key={r.day}><span className="w-20">{r.day}</span><div className="flex-1 bg-slate-100 rounded h-3"><div className="bg-emerald-500 h-3 rounded" style={{width: `${Number(r.users)/max*100}%`}} /></div><span className="w-28 text-right">{r.users} 人 · {r.visits} 次进入</span></div>)}</div> : <p className="text-sm text-slate-500">尚无行为记录。</p>}</div>
      <div><h3 className="text-sm font-semibold mb-2">首次创作过程观察 · 近 30 天</h3>{data.funnel ? <div className="space-y-2">{([['进入','visits'],['开始录音','records'],['收到任务号','accepted'],['收到完成状态','results'],['开始播放','plays'],['发起分享','shares']] as const).map(([label,key]) => <div className="flex gap-3 items-center text-xs" key={key}><span className="w-24">{label}</span><div className="flex-1 bg-slate-100 rounded h-3"><div className="bg-teal-600 h-3 rounded" style={{width:`${data.funnel!.visits ? data.funnel![key] / data.funnel!.visits * 100 : 0}%`}} /></div><span className="w-20 text-right">{data.funnel![key]} 次会话</span></div>)}</div> : <p className="text-xs text-slate-500">记录过多或暂不可用，无法计算。</p>}<p className="text-xs text-slate-500 mt-2">同一账户、同一前台会话内按顺序匹配，并用首次匹配到的任务串联结果、播放和分享；并非完整历史。漏报、换到其他会话或该次尝试失败后重新创作均可能低估，不能单凭此图判定流失原因。</p></div>
      <div className="grid lg:grid-cols-2 gap-4"><div><h3 className="text-sm font-semibold mb-2">用户操作</h3>{(data.actions || []).map(a => <p className="text-xs py-1" key={a.type}>{names[a.type] || a.type}：{a.events} 次 · {a.users} 个账户</p>)}<p className="text-xs text-slate-500 mt-2">开始播放表示收到播放回调；发起分享不代表成功送达。</p></div>
      <div><h3 className="text-sm font-semibold mb-2">页面停留</h3>{(data.pages || []).map(p => <p className="text-xs py-1" key={p.page}>{pages[p.page] || p.page}：{p.visits} 次离开记录 · 平均 {seconds(Math.round(p.seconds / Math.max(1,p.visits)))}</p>)}<p className="text-xs text-slate-500 mt-2">只统计成功上报的页面结束记录，不包括未能上报的停留。</p></div></div>
      <div><h3 className="text-sm font-semibold mb-2">入口与活动</h3>{(data.sources || []).map((s,i) => <p className="text-xs py-1" key={i}>微信场景 {s.scene || '未记录'} · 活动 {s.campaign || '未标记'}：{s.visits} 次进入 · {s.users} 个账户</p>)}<p className="text-xs text-slate-500 mt-2">活动标识只代表进入时携带的标签；尚未接入广告费用、渠道归因和投放转化，不能据此计算广告回报。</p></div>
      <div><h3 className="text-sm font-semibold mb-2">活动入口后的同次使用 · 近 30 天</h3>{data.campaignSessions ? data.campaignSessions.map((s,i) => <p className="text-xs py-1" key={i}>活动 {s.campaign || '未标记'} · 场景 {s.scene || '未记录'}：进入 {s.visits} 次 · 收到创作任务 {s.accepted} 次 · 尝试购买 {s.payAttempts} 次</p>) : <p className="text-xs text-slate-500">记录过多或暂不可用。</p>}<p className="text-xs text-slate-500 mt-2">仅匹配同一会话，不代表广告带来的因果效果；不包含其他渠道的费用、付款确认和后续回访。</p></div>
      <div><h3 className="text-sm font-semibold mb-2">次日回访观察</h3>{(data.cohorts || []).slice(0,7).map(c => <p className="text-xs py-1" key={c.cohort}>{c.cohort} 首次被记录的账户：{c.users} 个 · 次日再次进入 {c.returned} 个（{c.users ? Math.round(c.returned / c.users * 100) : 0}%）</p>)}<p className="text-xs text-slate-500 mt-2">按首次收到的进入记录分组，不等同于产品新用户；缺失上报会影响结果。</p></div>
      <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-700"><strong>明日使用量参考：</strong>{baseline == null ? '连续 14 个完整日期的数据不足，暂不预测。' : `近 7 个完整日平均每天观测到 ${baseline} 个账户，可作为明日的简单参考。`} 这是历史均值，不包含推广变化或漏报，不能保证实际结果。</div>
      <div className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">系统只提示可能需要关注的变化，不能仅凭停留或退出自动断言用户流失原因；需要结合反馈、失败记录和对照验证。</div>
    </div>}
  </Panel></div>;
}
