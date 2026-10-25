import React, { useState } from 'react';
import { adminFetch } from '../adminApi';
import { Panel, Button, ErrorBox, Spinner, useApi } from '../ui';
export function CreationsPage() {
    const [query, setQuery] = useState(''), [q, setQ] = useState(''), [message, setMessage] = useState('');
    const { data, loading, error, reload } = useApi(() => adminFetch(`/api/v1/admin/creations?q=${encodeURIComponent(q)}`) as Promise<any>, [q]);
    async function feature(userId: string, workId: string, enabled: boolean) { try {
        await adminFetch('/api/v1/admin/featured', { method: 'POST', body: JSON.stringify({ userId, workId, enabled }) });
        setMessage(enabled ? '已选入精选作品' : '已从精选下架');
        reload();
    }
    catch (e) {
        setMessage((e as Error).message);
    } }
    return <div className="space-y-5"><div className="flex gap-3"><input aria-label="用户或任务查询" value={query} onChange={e => setQuery(e.target.value)} placeholder="用户 ID / 任务 ID" className="border rounded-xl px-4 py-2 flex-1 min-w-0"/><Button onClick={() => { setQ(query.trim()); reload(); }}>查询</Button></div><p className="text-xs text-slate-500">最近 100 个可读任务。行为统计近 30 天；公开精选需要作者授权。音频仅供管理审核。</p>{message && <p role="status" className="text-sm text-emerald-700">{message}</p>}<ErrorBox error={error} onRetry={reload}/>{loading && <Spinner />}
    {!!data?.candidates?.length && <Panel title="已授权公开的作品" desc="作品记录仍存在时，即使生成任务已过历史保留期，也可在这里管理精选。"><div className="p-5 space-y-3">{data.candidates.map((w: any) => <div className="flex items-center justify-between gap-4 text-sm" key={w.userId + w.workId}><span>{w.title}<small className="block text-slate-400">{w.userId} · {w.moderationStatus}</small></span><Button disabled={w.moderationStatus !== 'approved'} onClick={() => void feature(w.userId, w.workId, !w.featured)}>{w.featured ? '从精选下架' : '选入精选'}</Button></div>)}</div></Panel>}
    {(data?.jobs || []).map((j: any) => { const stats = data.events?.find((e: any) => e.jobId === j.jobId); return <Panel key={j.jobId} title={<span>{j.status} · {j.provider || '模型待记录'}</span>} desc={`${j.jobId} · ${j.userId}`}><div className="p-5 space-y-4"><p className="text-xs text-slate-500">创建于 {new Date(j.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })} · 起播 {stats?.plays || 0} · 听满 10 秒 {stats?.listens || 0} · 分享动作 {stats?.shares || 0} · 分享打开 {stats?.opens || 0}</p><div className="grid md:grid-cols-2 gap-5">{j.songs.map((s: any) => <div key={s.index} className="border rounded-xl p-4"><b className="text-sm">{s.index === 0 ? 'A 面' : 'B 面'} · {s.title}</b>{s.audioUrl && <audio src={s.audioUrl} controls preload="none" className="w-full h-10 mt-3"/>}</div>)}</div>{j.errorCode && <p className="text-xs text-red-600">错误代码：{j.errorCode}</p>}<div className="flex flex-wrap gap-3">{j.works.map((w: any) => <div key={w.id} className="text-xs border rounded-lg p-3"><span>{w.title} · {w.publication?.consent ? '作者已同意公开' : '尚未授权公开'}</span><Button disabled={!w.publication?.consent} className="ml-3" onClick={() => void feature(j.userId, w.id, !w.publication?.featured)}>{w.publication?.featured ? '从精选下架' : '选入精选'}</Button></div>)}</div></div></Panel>; })}
    {data && !data.jobs?.length && <p className="text-sm text-slate-400 p-10 text-center">没有找到任务记录。旧任务可能已按既有策略清理，作品资产请到用户和资产运维中查看。</p>}
  </div>;
}
