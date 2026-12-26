/**
 * 总览页：一次性拉取各模块 stat，给出关键运营指标与告警。
 */
import React from 'react';
import { AlertTriangle, RefreshCw, ArrowRight } from 'lucide-react';
import { adminOverview, adminAnalytics } from '../adminApi';
import { Button, ErrorBox, fmtBytes, fmtYuan, Panel, Spinner, StatCard, useApi } from '../ui';
import { TrendCharts } from '../TrendCharts';

export const OverviewPage: React.FC = () => {
  const { data, loading, error, reload } = useApi(adminOverview, []);
  const activity = useApi(adminAnalytics, []);

  const users = (data?.users || {}) as Record<string, any>;
  const orders = (data?.orders || {}) as Record<string, any>;
  const works = (data?.works || {}) as Record<string, any>;
  const storage = (data?.storage || {}) as Record<string, any>;
  const audio = (data?.audio || {}) as Record<string, any>;
  const unavailable = data?.unavailable || [];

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
        <Button tone="ghost" onClick={() => { reload(); activity.reload(); }}>
          <RefreshCw className="w-3.5 h-3.5 mr-1" />
          刷新
        </Button>
      </div>

      {loading && <Spinner text="正在汇总各模块指标…" />}
      <ErrorBox error={error} onRetry={reload} />

      {!loading && data && (
        <>
          {unavailable.length > 0 && (
            <div role="alert" className="bg-amber-50 border border-amber-100 rounded-2xl p-4 text-xs text-amber-800">
              {unavailable.join('、')}数据暂时不可用，请刷新后重试。无法读取的指标显示为“—”。
            </div>
          )}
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
            <StatCard label="用户总数" value={users.total ?? '—'} sub={unavailable.includes('用户') ? '数据不可用' : `正常账号 ${users.active ?? '—'} · 封禁 ${users.banned ?? '—'}`} />
            <StatCard label="已付营收" value={unavailable.includes('订单') ? '—' : fmtYuan(orders.revenueFen)} sub={unavailable.includes('订单') ? '数据不可用' : `付费人数 ${orders.payers ?? 0}`} tone="mint" />
            <StatCard
              label="未入账金额"
              value={unavailable.includes('订单') ? '—' : fmtYuan(uncredited)}
              sub={unavailable.includes('订单') ? '数据不可用' : uncredited > 0 ? '需跟进' : '正常'}
              tone={uncredited > 0 ? 'red' : 'neutral'}
            />
            <StatCard label="作品总数" value={works.works ?? '—'} sub={unavailable.includes('作品') ? '数据不可用' : `标星 ${works.starred ?? 0} · 已归档 ${works.archived ?? 0}`} />
            <StatCard label="资产占用" value={unavailable.includes('存储') ? '—' : fmtBytes(storageBytes)} sub={unavailable.includes('存储') ? '数据不可用' : `对象 ${((storage.assets as any)?.count) ?? 0} 个`} />
            <StatCard label="音频缓存" value={unavailable.includes('音频') ? '—' : fmtBytes(audioBytes)} sub={unavailable.includes('音频') ? '数据不可用' : `文件 ${audio.count ?? 0} 个`} />
            <StatCard label="存储驱动" value={storageDriver} sub={unavailable.includes('存储') ? '数据不可用' : storage.configured ? '已配置' : '未配置'} tone={storage.configured ? 'neutral' : 'amber'} />
            <StatCard label="可用作品" value={works.ready ?? '—'} sub={`保留期 ${works.retentionDays ?? '—'} 天`} />
          </div>

          <Panel title="用户使用观察" desc="仅统计已收到的行为记录；断网或小程序被关闭时可能遗漏。">
            {activity.loading && <Spinner text="正在读取用户行为…" />}
            <ErrorBox error={activity.error} onRetry={activity.reload} />
            {activity.data && !activity.data.enabled && <p className="text-sm text-slate-500">行为统计尚未启用；停留、试听、分享和推广来源无法从旧数据推算。</p>}
            {activity.data?.enabled && <div className="grid grid-cols-2 md:grid-cols-4 gap-3">{[['visit_start','进入小程序'],['record_start','开始录音'],['play_start','实际起播'],['pay_attempt','尝试购买']].map(([key,label]) => { const found = activity.data?.actions?.find(x => x.type === key); return <StatCard key={key} label={label} value={found?.users ?? 0} sub="有记录的账户数" />; })}</div>}
          </Panel>
          <TrendCharts />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Panel title="营收构成" desc="按 SKU 统计已付金额">
              <div className="space-y-2">
                {unavailable.includes('订单') ? <p className="text-xs text-amber-700">订单数据暂时不可用</p> : Object.keys((orders.bySku as Record<string, number>) || {}).length === 0 && (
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
                <Row k="已配置" v={unavailable.includes('存储') ? '—' : storage.configured ? '是' : '否'} />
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
