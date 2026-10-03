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
  const orders = useApi(() => adminListOrders({ userId: filterUserId || undefined, status: filterStatus || undefined }), [
    filterUserId,
    filterStatus,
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
        desc={`共 ${orders.data?.total ?? 0} 单`}
        right={
          <div className="flex gap-2">
            <Field label="">
              <Input
                className="w-40"
                value={filterUserId}
                onChange={(e) => setFilterUserId(e.target.value)}
                placeholder="按 userId 过滤"
              />
            </Field>
            <Field label="">
              <Select className="w-32" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
                <option value="">全部状态</option>
                <option value="pending">pending</option>
                <option value="paid">paid</option>
                <option value="credited">credited</option>
                <option value="closed">closed</option>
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
              { key: 'id', label: '订单号', render: (r) => <span className="font-mono">{r.id}</span> },
              { key: 'userId', label: 'userId', render: (r) => <span className="font-mono">{r.userId}</span> },
              { key: 'sku', label: 'SKU' },
              { key: 'status', label: '状态', render: (r) => <Badge tone={r.status === 'credited' ? 'mint' : r.status === 'closed' ? 'slate' : r.status === 'paid' ? 'blue' : 'amber'}>{r.status}</Badge> },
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
      </Panel>
    </div>
  );
};
