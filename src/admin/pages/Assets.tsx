/**
 * 资产运维页：作品生命周期清理、对象存储容量与对账、音频缓存清理。
 */
import React, { useState } from 'react';
import { RefreshCw, Database, HardDrive, Trash2, FileSearch, CheckCircle2 } from 'lucide-react';
import {
  adminWorksStat,
  adminWorksSweep,
  adminStorage,
  adminAssetsStat,
  adminAssetsReconcile,
  adminAudioStat,
  adminAudioSweep,
} from '../adminApi';
import {
  Badge,
  Button,
  ErrorBox,
  fmtBytes,
  fmtTime,
  Panel,
  Spinner,
  StatCard,
  Table,
  useApi,
} from '../ui';

export const AssetsPage: React.FC = () => {
  const works = useApi(adminWorksStat, []);
  const storage = useApi(adminStorage, []);
  const assets = useApi(adminAssetsStat, []);
  const audio = useApi(adminAudioStat, []);

  const [reconcile, setReconcile] = useState<Record<string, any> | null>(null);
  const [reconciling, setReconciling] = useState(false);

  const [sweepMsg, setSweepMsg] = useState<string | null>(null);
  const [sweeping, setSweeping] = useState(false);
  const runWorksSweep = async (dryRun: boolean) => {
    setSweeping(true);
    setSweepMsg(null);
    try {
      const r = (await adminWorksSweep(dryRun)) as any;
      setSweepMsg(`作品清理${dryRun ? '预演' : '执行'}：归档 ${r.archived ?? 0} · 回收 ${fmtBytes(r.freedBytes)} · ${r.ok ? 'OK' : r.error}`);
      works.reload();
    } catch (e: any) {
      setSweepMsg(e?.message || String(e));
    } finally {
      setSweeping(false);
    }
  };
  const runAudioSweep = async (dryRun: boolean) => {
    setSweeping(true);
    setSweepMsg(null);
    try {
      const r = (await adminAudioSweep(dryRun)) as any;
      setSweepMsg(`音频清理${dryRun ? '预演' : '执行'}：删除 ${r.deleted ?? 0} · 回收 ${fmtBytes(r.freedBytes)} · ${r.ok ? 'OK' : r.error}`);
      audio.reload();
    } catch (e: any) {
      setSweepMsg(e?.message || String(e));
    } finally {
      setSweeping(false);
    }
  };

  const doReconcile = async () => {
    setReconciling(true);
    setReconcile(null);
    try {
      const r = (await adminAssetsReconcile()) as any;
      setReconcile(r);
    } catch (e: any) {
      setReconcile({ error: e?.message || String(e) });
    } finally {
      setReconciling(false);
    }
  };

  const w = (works.data || {}) as Record<string, any>;
  const a = (audio.data || {}) as Record<string, any>;
  const ast = (assets.data || {}) as Record<string, any>;
  const st = (storage.data || {}) as Record<string, any>;

  const refreshAll = () => { works.reload(); storage.reload(); assets.reload(); audio.reload(); };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <p className="text-xs text-[#636E72]">资产与存储运维（作品 / 对象存储 / 音频缓存）</p>
        <Button tone="ghost" onClick={refreshAll}>
          <RefreshCw className="w-3.5 h-3.5 mr-1" />刷新全部
        </Button>
      </div>

      {sweepMsg && (
        <div className="bg-slate-50 border border-[#EEECE6] rounded-xl px-3 py-2 text-xs text-[#636E72]">{sweepMsg}</div>
      )}

      {/* 作品生命周期 */}
      <Panel
        title={
          <span className="flex items-center gap-1.5">
            <Database className="w-4 h-4 text-[#636E72]" />作品生命周期
          </span>
        }
        desc="未标星作品超保留期 → 删音频留元数据。标星作品永久保留。"
        right={
          <div className="flex gap-2">
            <Button tone="ghost" onClick={() => runWorksSweep(true)} disabled={sweeping}>预演</Button>
            <Button tone="red" onClick={() => runWorksSweep(false)} disabled={sweeping}>执行清理</Button>
          </div>
        }
      >
        {works.loading && <Spinner />}
        <ErrorBox error={works.error} onRetry={works.reload} />
        {w.works != null && (
          <>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
              <StatCard label="作品总数" value={w.works} />
              <StatCard label="可访问" value={w.ready} tone="mint" />
              <StatCard label="已归档" value={w.archived} />
              <StatCard label="已删除" value={w.deleted} />
              <StatCard label="标星" value={w.starred} tone="amber" />
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="bg-[#FDFCFB] rounded-xl p-3">
                <div className="text-[#B2BEC3]">占用空间</div>
                <div className="text-lg font-semibold">{fmtBytes(w.totalBytes)}</div>
              </div>
              <div className="bg-[#FDFCFB] rounded-xl p-3">
                <div className="text-[#B2BEC3]">保留期</div>
                <div className="text-lg font-semibold">{w.retentionDays ?? '—'} 天</div>
              </div>
            </div>
            {(w.topUsers as any[])?.length > 0 && (
              <div className="mt-4">
                <div className="text-xs text-[#636E72] mb-2">占用 Top 用户</div>
                <Table<Record<string, any>>
                  rowKey={(r) => r.userId}
                  columns={[
                    { key: 'userId', label: 'userId', render: (r) => <span className="font-mono">{r.userId}</span> },
                    { key: 'works', label: '作品数', render: (r) => r.works },
                    { key: 'MB', label: '占用', render: (r) => fmtBytes(r.bytes) },
                  ]}
                  rows={w.topUsers}
                />
              </div>
            )}
          </>
        )}
      </Panel>

      {/* 对象存储 */}
      <Panel
        title={
          <span className="flex items-center gap-1.5">
            <HardDrive className="w-4 h-4 text-[#636E72]" />对象存储与对账
          </span>
        }
        desc="资产索引 vs 桶内实际对象。孤儿可清理，幽灵（索引有桶无）必须报警。"
        right={
          <Button tone="ghost" onClick={doReconcile} disabled={reconciling}>
            <FileSearch className="w-3.5 h-3.5 mr-1" />{reconciling ? '对账中…' : '立即对账'}
          </Button>
        }
      >
        {storage.loading && <Spinner />}
        <ErrorBox error={storage.error} onRetry={storage.reload} />
        {st.driver != null && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
            <StatCard label="存储驱动" value={st.driver} sub={st.configured ? '已配置' : '未配置'} tone={st.configured ? 'neutral' : 'amber'} />
            <StatCard label="资产对象" value={(ast.count as number) ?? '—'} sub={`用户 ${ast.users ?? 0}`} />
            <StatCard label="资产占用" value={fmtBytes(ast.totalBytes)} />
            <StatCard label="资产接口" value={st.publicPrefix || '—'} />
          </div>
        )}
        {reconcile && (
          <div className={`rounded-xl p-3 text-xs ${reconcile.error ? 'bg-red-50 text-red-700' : 'bg-[#FDFCFB]'}`}>
            {reconcile.error ? (
              reconcile.error
            ) : (
              <div className="space-y-1">
                <div className="flex items-center gap-1 text-[#00B894] font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" />对账完成
                </div>
                <div>索引 {reconcile.indexed} · 实际 {reconcile.actual} · 孤儿 {reconcile.orphans?.length ?? 0} · 幽灵 {reconcile.ghosts?.length ?? 0}（{(reconcile.orphanBytes ?? 0) === 0 ? '0 MB' : fmtBytes(reconcile.orphanBytes)}）</div>
                {((reconcile.ghosts as any[])?.length ?? 0) > 0 && (
                  <div className="text-red-600">⚠️ 存在幽灵对象（索引有、桶无），用户播放会 404，需排查！</div>
                )}
                {((reconcile.orphans as any[])?.length ?? 0) > 0 && (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-[#636E72]">查看孤儿对象（{reconcile.orphans.length}）</summary>
                    <div className="mt-1 max-h-40 overflow-auto font-mono text-[#B2BEC3]">
                      {reconcile.orphans.map((o: any) => (
                        <div key={o.key}>{o.key} · {fmtBytes(o.bytes)}</div>
                      ))}
                    </div>
                  </details>
                )}
              </div>
            )}
          </div>
        )}
      </Panel>

      {/* 音频缓存 */}
      <Panel
        title={
          <span className="flex items-center gap-1.5">
            <Trash2 className="w-4 h-4 text-[#636E72]" />音频缓存清理
          </span>
        }
        desc="只清理可再生的按需产物（WAV 等）。删掉后点下载会自动重新生成，零损失。"
        right={
          <div className="flex gap-2">
            <Button tone="ghost" onClick={() => runAudioSweep(true)} disabled={sweeping}>预演</Button>
            <Button tone="red" onClick={() => runAudioSweep(false)} disabled={sweeping}>执行清理</Button>
          </div>
        }
      >
        {audio.loading && <Spinner />}
        <ErrorBox error={audio.error} onRetry={audio.reload} />
        {a.count != null && (
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <StatCard label="文件数" value={a.count} />
            <StatCard label="占用" value={fmtBytes(a.totalBytes)} />
            <StatCard label="上次清理" value={a.lastSweep?.ranAt ? fmtTime(a.lastSweep.ranAt) : '未执行'} />
          </div>
        )}
        {a.byExtMB && Object.keys(a.byExtMB).length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {Object.entries(a.byExtMB as Record<string, number>).map(([ext, mb]) => (
              <Badge key={ext} tone="slate">
                {ext}: {mb} MB
              </Badge>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
};
