/**
 * 总览页：一次性拉取各模块 stat，给出关键运营指标与告警。
 */
import React from 'react';
import { AlertTriangle, RefreshCw, ArrowRight } from 'lucide-react';
import { adminOverview } from '../adminApi';
import { Button, ErrorBox, fmtBytes, fmtYuan, Panel, Spinner, StatCard, useApi } from '../ui';

export const OverviewPage: React.FC = () => {
  const { data, loading, error, reload } = useApi(adminOverview, []);

  const users = (data?.users || {}) as Record<string, any>;
  const orders = (data?.orders || {}) as Record<string, any>;
  const works = (data?.works || {}) as Record<string, any>;
  const storage = (data?.storage || {}) as Record<string, any>;
  const audio = (data?.audio || {}) as Record<string, any>;

  const uncredited = Number(orders.uncreditedFen || 0);
  const storageDriver = storage.driver || '—';
  const storageBytes = (storage.assets as Record<string, any>)?.totalBytes || 0;
  const audioBytes = Number(audio.totalBytes || 0);

  const alerts: string[] = [];
  if (uncredited > 0) alerts.push(`有 ¥${(uncredited / 100).toFixed(2)} 已付款但额度未入账，需人工跟进`);
  if (storageDriver === 'local') alerts.push('对象存储当前为 local 驱动（未接 COS），数据只在单机磁盘');

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <p className="text-xs text-[#636E72]">实时运营概览（数据来自服务端权威存储）</p>
        <Button tone="ghost" onClick={reload}>
          <RefreshCw className="w-3.5 h-3.5 mr-1" />
          刷新
        </Button>
      </div>

      {loading && <Spinner text="正在汇总各模块指标…" />}
      <ErrorBox error={error} onRetry={reload} />

      {!loading && data && (
        <>
          {alerts.length > 0 && (
            <div className="bg-amber-50 border border-amber-100 rounded-2xl p-4 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
              <div className="space-y-1 text-xs text-amber-800">
                {alerts.map((a, i) => (
                  <div key={i}>· {a}</div>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
            <StatCard label="用户总数" value={users.total ?? '—'} sub={`活跃 ${users.active ?? 0} · 封禁 ${users.banned ?? 0}`} />
            <StatCard label="已付营收" value={fmtYuan(orders.revenueFen)} sub={`付费人数 ${orders.payers ?? 0}`} tone="mint" />
            <StatCard
              label="未入账金额"
              value={fmtYuan(uncredited)}
              sub={uncredited > 0 ? '需跟进' : '正常'}
              tone={uncredited > 0 ? 'red' : 'neutral'}
            />
            <StatCard label="作品总数" value={works.works ?? '—'} sub={`标星 ${works.starred ?? 0} · 已归档 ${works.archived ?? 0}`} />
            <StatCard label="资产占用" value={fmtBytes(storageBytes)} sub={`对象 ${((storage.assets as any)?.count) ?? 0} 个`} />
            <StatCard label="音频缓存" value={fmtBytes(audioBytes)} sub={`文件 ${audio.count ?? 0} 个`} />
            <StatCard label="存储驱动" value={storageDriver} sub={storage.configured ? '已配置' : '未配置'} tone={storage.configured ? 'neutral' : 'amber'} />
            <StatCard label="今日待清理" value={works.ready ?? '—'} sub={`保留期 ${works.retentionDays ?? '—'} 天`} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Panel title="营收构成" desc="按 SKU 统计已付金额">
              <div className="space-y-2">
                {Object.keys((orders.bySku as Record<string, number>) || {}).length === 0 && (
                  <p className="text-xs text-[#B2BEC3]">暂无已付订单</p>
                )}
                {Object.entries((orders.bySku as Record<string, number>) || {}).map(([sku, fen]) => (
                  <div key={sku} className="flex items-center justify-between text-xs">
                    <span className="text-[#2D3436] font-mono">{sku}</span>
                    <span className="text-[#00B894] font-semibold">{fmtYuan(fen as number)}</span>
                  </div>
                ))}
              </div>
            </Panel>

            <Panel title="存储驱动详情" desc="对象存储当前配置">
              <dl className="text-xs space-y-1.5">
                <Row k="驱动" v={storage.driver} />
                <Row k="已配置" v={storage.configured ? '是' : '否'} />
                <Row k="公开前缀" v={storage.publicPrefix} />
                <Row k="本地目录" v={storage.localDir} />
                <Row k="COS Bucket" v={storage.bucket || '—'} />
                <Row k="Region" v={storage.region || '—'} />
                <Row k="CDN" v={storage.cdnDomain || '—'} />
                <Row k="Key 布局" v={storage.keyLayout} />
              </dl>
            </Panel>
          </div>

          <p className="text-xs text-[#B2BEC3] flex items-center gap-1">
            更多明细请使用左侧「用户 / 订单财务 / 资产运维 / 接口注册表」菜单
            <ArrowRight className="w-3 h-3" />
          </p>
        </>
      )}
    </div>
  );
};

function Row({ k, v }: { k: string; v?: unknown }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-[#B2BEC3] shrink-0">{k}</dt>
      <dd className="text-[#2D3436] text-right font-mono break-all">{String(v ?? '—')}</dd>
    </div>
  );
}
