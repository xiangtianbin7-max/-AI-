import React, { useState } from 'react';
import { adminTasks, adminListUsers, adminUserWorks, adminWorks, ManagedWork, AdminTask } from '../adminApi';
import { Button, ErrorBox, Input, Panel, Spinner, Table, fmtTime, useApi } from '../ui';

const names: Record<string, string> = { success: '成功', failed: '失败', rejected: '已拦截', processing: '生成中', pending: '等待中' };
export function TasksPage() {
  const tasks = useApi(adminTasks, []);
  const users = useApi(() => adminListUsers(200), []);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [workUser, setWorkUser] = useState('');
  const [workQuery, setWorkQuery] = useState('');
  const [allQuery, setAllQuery] = useState('');
  const [workOffset, setWorkOffset] = useState(0);
  const allWorks = useApi(() => adminWorks(allQuery, workOffset), [allQuery, workOffset]);
  const works = useApi(() => workQuery ? adminUserWorks(workQuery) : Promise.resolve(null), [workQuery]);
  const userNames = new Map((users.data?.users || []).map(u => [u.userId, u.nickname || `用户 ${u.userId.slice(-8)}`]));
  const filtered = (tasks.data?.tasks || []).filter(t => (!status || t.status === status) && `${t.jobId} ${t.userId} ${userNames.get(t.userId) || ''} ${t.errorCode}`.toLowerCase().includes(query.toLowerCase().trim()));
  return <div className="space-y-4">
    <div className="flex justify-between items-center"><p className="text-sm text-slate-500">查看创作任务、状态和已记录的错误；每次创作可能生成多首歌。</p><Button tone="ghost" onClick={() => { tasks.reload(); users.reload(); }}>刷新</Button></div>
    <Panel title="全部作品" desc={allWorks.data ? `符合条件 ${allWorks.data.total} 首 · 第 ${Math.floor(workOffset / 50) + 1} 页；分享是发起次数，不代表成功送达。` : '正在读取作品'} right={<Input placeholder="歌名、用户编号或任务号" value={allQuery} onChange={e => { setAllQuery(e.target.value); setWorkOffset(0); }} />}>
      {allWorks.loading && <Spinner />}<ErrorBox error={allWorks.error} onRetry={allWorks.reload} />
      {allWorks.data && <><p className="text-xs text-slate-500 mb-3">{allWorks.data.analyticsAvailable ? '起播和分享为启用统计后收到的记录，可能漏报。' : '起播和分享数据未启用或不可用，历史无法推算。'}</p><Table<ManagedWork & Record<string, any>> rowKey={w => `${w.userId}:${w.id}`} rows={allWorks.data.works} emptyText="没有符合条件的作品" columns={[
        {key:'title',label:'歌名'}, {key:'userId',label:'创作者',render:w => <a className="text-emerald-700 underline" title={w.userId} href={`#/users?user=${encodeURIComponent(w.userId)}`}>{w.nickname || `用户 ${w.userId.slice(-8)}`}</a>},
        {key:'songIndex',label:'版本',render:w => w.songIndex === 0 ? 'A 面' : w.songIndex === 1 ? 'B 面' : '其他'},
        {key:'createdAt',label:'创作时间',render:w => fmtTime(w.createdAt)}, {key:'durationSec',label:'时长',render:w => w.durationSec > 0 ? `${Math.floor(w.durationSec/60)}:${String(Math.floor(w.durationSec%60)).padStart(2,'0')}` : '未记录'},
        {key:'plays',label:'起播',render:w => w.plays ?? '未采集'}, {key:'shareAttempts',label:'发起分享',render:w => w.shareAttempts ?? '未采集'}, {key:'status',label:'状态'},
      ]} /><div className="flex justify-end gap-2 mt-4"><Button tone="ghost" disabled={workOffset === 0} onClick={() => setWorkOffset(Math.max(0,workOffset-50))}>上一页</Button><Button tone="ghost" disabled={workOffset+50 >= allWorks.data!.total} onClick={() => setWorkOffset(workOffset+50)}>下一页</Button></div></>}
    </Panel>
    <Panel title="创作任务" desc={`任务快照可能因保留策略不完整；用户名称匹配仅覆盖当前返回的用户。${tasks.data ? ` 无法读取 ${tasks.data.unreadable} 条。` : ''}`}>
      <div className="flex flex-wrap gap-2 mb-4"><Input placeholder="搜索任务、用户或错误代码" value={query} onChange={e => setQuery(e.target.value)} /><select className="border rounded-lg px-3 text-sm" value={status} onChange={e => setStatus(e.target.value)}><option value="">全部状态</option>{Object.entries(names).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      {tasks.loading && <Spinner />}<ErrorBox error={tasks.error} onRetry={tasks.reload} />
      {tasks.data && <Table<AdminTask & Record<string, any>> rowKey={t => t.jobId} rows={filtered} emptyText="没有符合条件的任务" columns={[
        {key:'createdAt',label:'提交时间',render:t => fmtTime(t.createdAt)},
        {key:'userId',label:'用户',render:t => t.userId ? <a className="text-emerald-700 underline" title={t.userId} href={`#/users?user=${encodeURIComponent(t.userId)}`}>{userNames.get(t.userId) || `用户 ${t.userId.slice(-8)}`}</a> : '未记录'},
        {key:'status',label:'状态',render:t => names[t.status] || t.status || '未知'},
        {key:'stage',label:'阶段',render:t => t.stage || '—'},
        {key:'errorCode',label:'错误代码',render:t => t.errorCode || '—'},
        {key:'jobId',label:'任务编号',render:t => <span className="font-mono text-xs break-all">{t.jobId}</span>},
      ]} />}
    </Panel>
    <Panel title="按用户查看作品" desc="输入完整用户编号，可在用户管理页面找到；作品试听和全局搜索尚未接入。">
      <div className="flex gap-2"><Input value={workUser} onChange={e => setWorkUser(e.target.value)} placeholder="完整用户编号" /><Button tone="dark" disabled={!workUser.trim()} onClick={() => setWorkQuery(workUser.trim())}>查询作品</Button></div>
      {workQuery && <div className="mt-4">{works.loading && <Spinner />}<ErrorBox error={works.error} onRetry={works.reload} />{works.data && <Table<{ id: string; jobId: string; title: string; status: string; createdAt: string }> rowKey={(w) => w.id} rows={works.data.works} emptyText="该用户没有可显示的作品" columns={[{key:'title',label:'歌名'}, {key:'status',label:'状态'}, {key:'createdAt',label:'创建时间',render:w => fmtTime(w.createdAt)}, {key:'jobId',label:'创作任务'}]} />}</div>}
    </Panel>
  </div>;
}
