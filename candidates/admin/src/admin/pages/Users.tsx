/**
 * 用户页：用户统计、列表、账号合并、账本查询。
 */
import React, { useState } from 'react';
import { RefreshCw, Users2, UserCheck, GitMerge, BookOpen } from 'lucide-react';
import {
  adminListUsers,
  adminUserStats,
  adminMergeUsers,
  adminLedger,
  AdminUser,
  LedgerEntry,
} from '../adminApi';
import {
  Badge,
  Button,
  ErrorBox,
  Field,
  fmtTime,
  Input,
  Panel,
  Spinner,
  StatCard,
  Table,
  useApi,
} from '../ui';
import { UserDetail } from '../UserDetail';

export const UsersPage: React.FC = () => {
  const stats = useApi(adminUserStats, []);
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [detailId, setDetailId] = useState(() => new URLSearchParams(window.location.hash.split('?')[1] || '').get('user') || '');
  const users = useApi(() => adminListUsers(50, search, offset), [search, offset]);

  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [mergeMsg, setMergeMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [merging, setMerging] = useState(false);

  const [ledgerUserId, setLedgerUserId] = useState('');
  const ledger = useApi(() => (ledgerUserId ? adminLedger(ledgerUserId) : Promise.resolve(null)), [ledgerUserId]);

  const doMerge = async () => {
    if (!fromId.trim() || !toId.trim()) return;
    setMerging(true);
    setMergeMsg(null);
    try {
      const r = (await adminMergeUsers(fromId.trim(), toId.trim())) as any;
      setMergeMsg({ ok: Boolean(r?.ok), text: r?.ok ? `已合并 ${fromId} → ${toId}` : r?.error || '合并失败' });
      if (r?.ok) {
        setFromId('');
        setToId('');
        users.reload();
      }
    } catch (e: any) {
      setMergeMsg({ ok: false, text: e?.message || String(e) });
    } finally {
      setMerging(false);
    }
  };

  const s = (stats.data || {}) as Record<string, any>;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between">
        <p className="text-xs text-[#636E72]">账号体系（SQLite · users 表）</p>
        <div className="flex gap-2">
          <Button tone="ghost" onClick={() => { stats.reload(); users.reload(); }}>
            <RefreshCw className="w-3.5 h-3.5 mr-1" />刷新
          </Button>
        </div>
      </div>

      {stats.loading && <Spinner />}
      <ErrorBox error={stats.error} onRetry={stats.reload} />
      {s.total != null && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <StatCard label="用户总数" value={s.total} sub={`最大设备数 ${s.maxDevices ?? '—'}`} />
          <StatCard label="正常账号" value={s.active ?? '—'} sub="账号状态，并非活跃人数" tone="mint" />
          <StatCard label="已封禁" value={s.banned ?? 0} sub="status=banned" tone={s.banned ? 'red' : 'neutral'} />
          <StatCard label="已合并" value={s.merged ?? 0} sub={`绑定身份 ${s.withIdentity ?? 0} · 匿名 ${s.anonymous ?? 0}`} />
        </div>
      )}

      {detailId && <div className="order-1"><UserDetail id={detailId} onClose={() => setDetailId('')} /></div>}

      <Panel
        className="order-3"
        title={
          <span className="flex items-center gap-1.5">
            <GitMerge className="w-4 h-4 text-[#636E72]" />合并账号
          </span>
        }
        desc="换设备 / 微信登录后发现是同一个人时用。幂等，重复提交不会搬两次额度。"
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
          <Field label="源用户 fromUserId">
            <Input value={fromId} onChange={(e) => setFromId(e.target.value)} placeholder="被合并的账号" />
          </Field>
          <Field label="目标用户 toUserId">
            <Input value={toId} onChange={(e) => setToId(e.target.value)} placeholder="保留的账号" />
          </Field>
          <Button tone="dark" onClick={doMerge} disabled={merging || !fromId || !toId}>
            {merging ? '合并中…' : '执行合并'}
          </Button>
        </div>
        {mergeMsg && (
          <div className={`mt-3 text-xs rounded-xl px-3 py-2 ${mergeMsg.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
            {mergeMsg.text}
          </div>
        )}
      </Panel>

      <Panel
        className="order-2"
        title={
          <span className="flex items-center gap-1.5">
            <BookOpen className="w-4 h-4 text-[#636E72]" />账本查询
          </span>
        }
        desc="按 userId 查额度流水 + 余额审计（余额 ≡ Σ流水）。"
        right={
          <Button tone="ghost" onClick={() => setLedgerUserId('')}>
            清空
          </Button>
        }
      >
        <div className="flex gap-2 items-end mb-3">
          <Field label="userId">
            <Input value={ledgerUserId} onChange={(e) => setLedgerUserId(e.target.value)} placeholder="输入 userId 查询" />
          </Field>
        </div>
        {ledgerUserId && (
          <>
            {ledger.loading && <Spinner />}
            <ErrorBox error={ledger.error} onRetry={ledger.reload} />
            {ledger.data && (
              <>
                <div className="mb-3 flex flex-wrap gap-2">
                  <Badge tone="slate">余额审计</Badge>
                  {Object.entries((ledger.data.audit as Record<string, any>) || {}).map(([k, v]) => (
                    <Badge key={k} tone="neutral">
                      {k}: {String(v)}
                    </Badge>
                  ))}
                </div>
                <Table<LedgerEntry & Record<string, any>>
                  rowKey={(_, i) => String(i)}
                  columns={[
                    { key: 'type', label: '类型', render: (r) => <Badge tone="blue">{r.type}</Badge> },
                    { key: 'amount', label: '变动', render: (r) => <span className={Number(r.amount) > 0 ? 'text-[#00B894] font-semibold' : 'text-[#2D3436]'}>{r.amount}</span> },
                    { key: 'reason', label: '原因' },
                    { key: 'taskId', label: 'taskId', render: (r) => <span className="font-mono text-[#636E72]">{r.taskId || '—'}</span> },
                    { key: 'orderId', label: 'orderId', render: (r) => <span className="font-mono text-[#636E72]">{r.orderId || '—'}</span> },
                    { key: 'createdAt', label: '时间', render: (r) => fmtTime(r.createdAt) },
                  ]}
                  rows={ledger.data.entries || []}
                  emptyText="该用户暂无流水"
                />
              </>
            )}
          </>
        )}
      </Panel>

      <Panel
        className="order-1"
        title={
          <span className="flex items-center gap-1.5">
            <Users2 className="w-4 h-4 text-[#636E72]" />用户列表
          </span>
        }
        desc={users.data ? `符合条件 ${users.data.total} 个 · 第 ${Math.floor(offset / 50) + 1} 页` : '正在读取用户'}
        right={<Input value={search} onChange={(e) => { setSearch(e.target.value); setOffset(0); }} placeholder="搜索昵称或用户编号" />}
      >
        {users.loading && <Spinner />}
        <ErrorBox error={users.error} onRetry={users.reload} />
        {users.data && (
          <Table<AdminUser & Record<string, any>>
            rowKey={(r) => r.userId}
            columns={[
              { key: 'userId', label: '用户', render: (r) => <div className="flex items-center gap-2"><span className="w-9 h-9 shrink-0 rounded-full bg-emerald-100 text-emerald-700 grid place-items-center overflow-hidden relative"><span>♪</span>{r.avatarUrl && /^https?:\/\//i.test(r.avatarUrl) && <img src={r.avatarUrl} referrerPolicy="no-referrer" alt="" className="absolute inset-0 w-full h-full object-cover" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}</span><span><strong>{r.nickname || `用户 ${r.userId.slice(-8)}`}</strong><span className="block font-mono text-[11px] text-slate-400" title={r.userId}>{r.userId}</span></span></div> },
              { key: 'status', label: '状态', render: (r) => <Badge tone={r.status === 'banned' ? 'red' : 'mint'}>{({ active: '正常', banned: '已封禁', merged: '已合并' } as Record<string, string>)[r.status || ''] || r.status || '未知'}</Badge> },
              { key: 'deviceCount', label: '设备数', render: (r) => <span><UserCheck className="w-3 h-3 inline mr-1 text-[#636E72]" />{r.deviceCount ?? 0}</span> },
              { key: 'identityCount', label: '身份数', render: (r) => <span><UserCheck className="w-3 h-3 inline mr-1 text-[#636E72]" />{r.identityCount ?? 0}</span> },
              { key: 'paidBalance', label: '付费余额', render: (r) => <span className="font-semibold">{r.paidBalance ?? '—'}</span> },
              { key: 'totalGenerated', label: '累计生成', render: (r) => r.totalGenerated ?? '—' },
              { key: 'mergedFrom', label: '合并自', render: (r) => r.mergedFrom ? <span className="font-mono text-[#B2BEC3]">{r.mergedFrom}</span> : '—' },
              { key: 'createdAt', label: '创建于', render: (r) => fmtTime(r.createdAt) },
              { key: 'detail', label: '操作', render: (r) => <button className="text-emerald-700 underline" onClick={() => setDetailId(r.userId)}>查看详情</button> },
            ]}
            rows={users.data.users || []}
            emptyText="暂无用户"
          />
        )}
        {users.data && <div className="flex justify-end gap-2 mt-4"><Button tone="ghost" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>上一页</Button><Button tone="ghost" disabled={offset + 50 >= users.data.total} onClick={() => setOffset(offset + 50)}>下一页</Button></div>}
      </Panel>
    </div>
  );
};
