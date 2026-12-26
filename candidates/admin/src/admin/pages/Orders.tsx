/**
 * 订单财务页：订单统计、筛选列表、超时订单清理。
 */
import React, { useState } from 'react';
import { RefreshCw, ReceiptText, AlertOctagon } from 'lucide-react';
import { adminOrderStats, adminListOrders, adminSweepStaleOrders, AdminOrder } from '../adminApi';
import {
  Badge,
  Button,
  ErrorBox,
  Field,
  fmtTime,
  fmtYuan,
  Input,
  Panel,
  Select,
  Spinner,
  StatCard,
  Table,
  useApi,
} from '../ui';

export const OrdersPage: React.FC = () => {
  const stats = useApi(adminOrderStats, []);
  const [filterUserId, setFilterUserId] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [offset, setOffset] = useState(0);
  const orders = useApi(() => adminListOrders({ q: filterUserId || undefined, status: filterStatus || undefined, limit: 50, offset }), [
    filterUserId,
    filterStatus,
    offset,
  ]);

  const [sweepResult, setSweepResult] = useState<Record<string, any> | null>(null);
  const [sweeping, setSweeping] = useState(false);

  const doSweep = async (dryRun: boolean) => {
    setSweeping(true);
    setSweepResult(null);
    try {
      const r = (await adminSweepStaleOrders()) as any;
      // sweepStaleOrders 不接受 dryRun（后端直接关），这里仅展示结果
      setSweepResult({ dryRun, ...r });
      orders.reload();
    } catch (e: any) {
      setSweepResult({ error: e?.message || String(e) });
    } finally {
      setSweeping(false);
    }
  };

  const s = (stats.data || {}) as Record<string, any>;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <p className="text-xs text-[#636E72]">充值订单与营收（SQLite · orders 表，整数分记账）</p>
        <Button tone="ghost" onClick={() => { stats.reload(); orders.reload(); }}>
          <RefreshCw className="w-3.5 h-3.5 mr-1" />刷新
        </Button>
      </div>

      {stats.loading && <Spinner />}
      <ErrorBox error={stats.error} onRetry={stats.reload} />
      {s.total != null && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <StatCard label="订单总数" value={s.total} />
          <StatCard label="待支付" value={s.pending ?? 0} tone={s.pending ? 'amber' : 'neutral'} />
          <StatCard label="已支付" value={s.paid ?? 0} />
          <StatCard label="已入账" value={s.credited ?? 0} tone="mint" />
          <StatCard label="已付营收" value={fmtYuan(s.revenueFen)} tone="mint" />
          <StatCard label="未入账" value={fmtYuan(s.uncreditedFen)} tone={(s.uncreditedFen ?? 0) > 0 ? 'red' : 'neutral'} />
        </div>
      )}

      <Panel
        title={
          <span className="flex items-center gap-1.5">
            <AlertOctagon className="w-4 h-4 text-[#636E72]" />超时订单清理
          </span>
        }
        desc="关闭超时未支付的 pending 订单，避免堆积。后端直接执行（无 dryRun）。"
      >
        <div className="flex items-center gap-3">
          <Button tone="amber" onClick={() => doSweep(false)} disabled={sweeping}>
            {sweeping ? '执行中…' : '清理超时订单'}
          </Button>
          {sweepResult && (
            <span className="text-xs text-[#636E72]">
              {sweepResult.error ? (
                <span className="text-red-600">{sweepResult.error}</span>
              ) : (
                <>已关闭 {sweepResult.closed ?? 0} 单{sweepResult.skipped != null ? ` · 跳过 ${sweepResult.skipped}` : ''}</>
              )}
            </span>
          )}
        </div>
      </Panel>

      <Panel
        title={
          <span className="flex items-center gap-1.5">
            <ReceiptText className="w-4 h-4 text-[#636E72]" />订单列表
          </span>
        }
        desc={orders.data ? `符合条件 ${orders.data.total} 单 · 第 ${Math.floor(offset / 50) + 1} 页` : '正在读取订单'}
        right={
          <div className="flex gap-2">
            <Field label="">
              <Input
                className="w-40"
                value={filterUserId}
                onChange={(e) => { setFilterUserId(e.target.value); setOffset(0); }}
                placeholder="昵称、用户或订单号"
              />
            </Field>
            <Field label="">
              <Select className="w-32" value={filterStatus} onChange={(e) => { setFilterStatus(e.target.value); setOffset(0); }}>
                <option value="">全部状态</option>
                <option value="pending">待支付</option>
                <option value="paid">已支付</option>
                <option value="credited">已入账</option>
                <option value="closed">已关闭</option>
              </Select>
            </Field>
          </div>
        }
      >
        {orders.loading && <Spinner />}
        <ErrorBox error={orders.error} onRetry={orders.reload} />
        {orders.data && (
          <Table<AdminOrder & Record<string, any>>
            rowKey={(r, i) => r.id || String(i)}
            columns={[
              { key: 'userId', label: '用户', render: (r) => r.userId ? <a className="text-emerald-700 underline" title={r.userId} href={`#/users?user=${encodeURIComponent(r.userId)}`}>{r.userNickname || `用户 ${r.userId.slice(-8)}`}</a> : '未记录' },
              { key: 'sku', label: 'SKU' },
              { key: 'status', label: '状态', render: (r) => <Badge tone={r.status === 'credited' ? 'mint' : r.status === 'closed' ? 'slate' : r.status === 'paid' ? 'blue' : 'amber'}>{({ pending: '待支付', paid: '已支付', credited: '已入账', closed: '已关闭' } as Record<string, string>)[r.status || ''] || r.status || '未知'}</Badge> },
              { key: 'amountFen', label: '金额', render: (r) => fmtYuan(r.amountFen) },
              { key: 'credited', label: '已入账', render: (r) => <Badge tone={r.credited ? 'mint' : 'neutral'}>{r.credited ? '是' : '否'}</Badge> },
              { key: 'outTradeNo', label: '商户单号', render: (r) => <span className="font-mono text-[#636E72]">{r.outTradeNo || '—'}</span> },
              { key: 'createdAt', label: '创建', render: (r) => fmtTime(r.createdAt) },
              { key: 'paidAt', label: '支付', render: (r) => fmtTime(r.paidAt) },
            ]}
            rows={orders.data.orders || []}
            emptyText="暂无订单"
          />
        )}
        {orders.data && <div className="flex justify-end gap-2 mt-4"><Button tone="ghost" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>上一页</Button><Button tone="ghost" disabled={offset + 50 >= orders.data.total} onClick={() => setOffset(offset + 50)}>下一页</Button></div>}
      </Panel>
    </div>
  );
};
