/**
 * 接口注册表页：查看全部路由、启停（一键下线高风险接口）、从代码同步、增删改。
 */
import React, { useState } from 'react';
import { RefreshCw, Webhook, Plus, Pencil, Trash2, Power, RotateCw } from 'lucide-react';
import {
  adminListApis,
  adminSetApiEnabled,
  adminUpdateApi,
  adminDeleteApi,
  adminCreateApi,
  adminSyncApis,
  ApiEntry,
  ApiRegistryStats,
} from '../adminApi';
import { Badge, Button, ErrorBox, Field, fmtTime, Input, Panel, Spinner, Table, useApi } from '../ui';

const METHOD_TONE: Record<string, 'mint' | 'blue' | 'amber' | 'red' | 'neutral'> = {
  GET: 'mint',
  POST: 'blue',
  PUT: 'amber',
  PATCH: 'amber',
  DELETE: 'red',
};

export const ApisPage: React.FC = () => {
  const apis = useApi(adminListApis, []);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<{ name: string; group: string; description: string }>({
    name: '',
    group: '',
    description: '',
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState<{ method: string; path: string; name: string; group: string; description: string }>({
    method: 'GET',
    path: '',
    name: '',
    group: '自定义',
    description: '',
  });

  const flash = (t: string) => {
    setToast(t);
    setTimeout(() => setToast(null), 2500);
  };

  const toggleEnabled = async (api: ApiEntry) => {
    setBusy(api.id);
    try {
      const r = (await adminSetApiEnabled(api.id, !api.enabled)) as any;
      if (r?.ok) {
        flash(`${api.id} 已${api.enabled ? '停用' : '启用'}`);
        apis.reload();
      } else flash(r?.error || '操作失败');
    } catch (e: any) {
      flash(e?.message || String(e));
    } finally {
      setBusy(null);
    }
  };

  const removeApi = async (api: ApiEntry) => {
    if (!confirm(`确认删除登记项「${api.id}」？（仅移除登记，不影响代码里真实路由）`)) return;
    setBusy(api.id);
    try {
      const r = (await adminDeleteApi(api.id)) as any;
      flash(r?.ok ? '已删除' : r?.error || '删除失败');
      apis.reload();
    } catch (e: any) {
      flash(e?.message || String(e));
    } finally {
      setBusy(null);
    }
  };

  const startEdit = (api: ApiEntry) => {
    setEditingId(api.id);
    setEditForm({ name: api.name, group: api.group, description: (api.description as string) || '' });
  };

  const saveEdit = async (id: string) => {
    setBusy(id);
    try {
      const r = (await adminUpdateApi(id, editForm)) as any;
      if (r?.ok) {
        flash('已保存');
        setEditingId(null);
        apis.reload();
      } else flash(r?.error || '保存失败');
    } catch (e: any) {
      flash(e?.message || String(e));
    } finally {
      setBusy(null);
    }
  };

  const doSync = async () => {
    setBusy('__sync__');
    try {
      const r = (await adminSyncApis()) as any;
      flash(r?.ok ? `同步完成：新增 ${r.added}，失联 ${r.stale}` : r?.error || '同步失败');
      apis.reload();
    } catch (e: any) {
      flash(e?.message || String(e));
    } finally {
      setBusy(null);
    }
  };

  const doCreate = async () => {
    if (!createForm.path.trim()) return;
    setBusy('__create__');
    try {
      const r = (await adminCreateApi(createForm)) as any;
      if (r?.ok) {
        flash('已登记');
        setShowCreate(false);
        setCreateForm({ method: 'GET', path: '', name: '', group: '自定义', description: '' });
        apis.reload();
      } else flash(r?.error || '登记失败');
    } catch (e: any) {
      flash(e?.message || String(e));
    } finally {
      setBusy(null);
    }
  };

  const stats = (apis.data?.stats || {}) as ApiRegistryStats;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <p className="text-xs text-[#636E72]">API 注册表（可观测 / 启停 / 从代码同步）</p>
        <div className="flex gap-2">
          <Button tone="ghost" onClick={doSync} disabled={busy === '__sync__'}>
            <RotateCw className="w-3.5 h-3.5 mr-1" />从代码同步
          </Button>
          <Button tone="ghost" onClick={() => setShowCreate((v) => !v)}>
            <Plus className="w-3.5 h-3.5 mr-1" />新建登记
          </Button>
          <Button tone="ghost" onClick={apis.reload}>
            <RefreshCw className="w-3.5 h-3.5 mr-1" />刷新
          </Button>
        </div>
      </div>

      {toast && (
        <div className="bg-[#1A1A1A] text-white text-xs rounded-xl px-3 py-2 inline-block">{toast}</div>
      )}

      {apis.loading && <Spinner />}
      <ErrorBox error={apis.error} onRetry={apis.reload} />
      {stats.total != null && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <StatCardX label="接口总数" value={stats.total} />
          <StatCardX label="启用" value={stats.enabled} tone="mint" />
          <StatCardX label="停用" value={stats.disabled} tone="red" />
          <StatCardX label="内置" value={stats.builtin} />
          <StatCardX label="失联" value={stats.unmounted} tone={stats.unmounted ? 'amber' : 'neutral'} />
        </div>
      )}

      {showCreate && (
        <Panel title="新建登记项" desc="只是登记，不会真的挂载路由。同 method+path 的路由需在代码里真实存在才会 mounted。">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Field label="Method">
              <select
                className="px-3 py-2 rounded-xl border border-[#EEECE6] bg-white text-sm outline-none focus:border-[#1A1A1A]"
                value={createForm.method}
                onChange={(e) => setCreateForm({ ...createForm, method: e.target.value })}
              >
                {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </Field>
            <Field label="Path（以 / 开头）">
              <Input value={createForm.path} onChange={(e) => setCreateForm({ ...createForm, path: e.target.value })} placeholder="/api/v1/xxx" />
            </Field>
            <Field label="名称">
              <Input value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} placeholder="可选，默认取 id" />
            </Field>
            <Field label="分组">
              <Input value={createForm.group} onChange={(e) => setCreateForm({ ...createForm, group: e.target.value })} />
            </Field>
            <Field label="描述" className="md:col-span-2">
              <Input value={createForm.description} onChange={(e) => setCreateForm({ ...createForm, description: e.target.value })} />
            </Field>
          </div>
          <div className="mt-3">
            <Button tone="dark" onClick={doCreate} disabled={busy === '__create__' || !createForm.path.trim()}>
              登记
            </Button>
          </div>
        </Panel>
      )}

      <Panel
        title={
          <span className="flex items-center gap-1.5">
            <Webhook className="w-4 h-4 text-[#636E72]" />接口清单
          </span>
        }
        desc={`共 ${apis.data?.apis?.length ?? 0} 条`}
      >
        <Table<ApiEntry & Record<string, any>>
          rowKey={(r) => r.id}
          columns={[
            { key: 'method', label: '方法', render: (r) => <Badge tone={METHOD_TONE[r.method] || 'neutral'}>{r.method}</Badge> },
            { key: 'path', label: '路径', render: (r) => <span className="font-mono">{r.path}</span> },
            {
              key: 'name',
              label: '名称 / 分组',
              render: (r) =>
                editingId === r.id ? (
                  <div className="space-y-1">
                    <Input
                      className="w-48"
                      value={editForm.name}
                      onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                    />
                    <Input
                      className="w-32"
                      value={editForm.group}
                      onChange={(e) => setEditForm({ ...editForm, group: e.target.value })}
                    />
                  </div>
                ) : (
                  <div>
                    <div className="font-medium">{r.name}</div>
                    <div className="text-[11px] text-[#B2BEC3]">{r.group}</div>
                  </div>
                ),
            },
            { key: 'auth', label: '鉴权', render: (r) => <Badge tone={r.auth === 'admin' ? 'red' : r.auth === 'device' ? 'blue' : 'neutral'}>{r.auth}</Badge> },
            {
              key: 'status',
              label: '状态',
              render: (r) =>
                !r.mounted ? (
                  <Badge tone="amber">失联</Badge>
                ) : r.enabled === false ? (
                  <Badge tone="red">停用</Badge>
                ) : (
                  <Badge tone="mint">启用</Badge>
                ),
            },
            {
              key: 'ops',
              label: '操作',
              render: (r) => (
                <div className="flex gap-1.5">
                  {editingId === r.id ? (
                    <Button tone="mint" onClick={() => saveEdit(r.id)} disabled={busy === r.id}>保存</Button>
                  ) : (
                    <Button tone="ghost" onClick={() => startEdit(r)} title="编辑">
                      <Pencil className="w-3.5 h-3.5" />
                    </Button>
                  )}
                  <Button tone={r.enabled === false ? 'mint' : 'amber'} onClick={() => toggleEnabled(r)} disabled={busy === r.id} title="启停">
                    <Power className="w-3.5 h-3.5" />
                  </Button>
                  {!r.builtin && (
                    <Button tone="red" onClick={() => removeApi(r)} disabled={busy === r.id} title="删除登记">
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              ),
            },
            { key: 'updatedAt', label: '更新', render: (r) => fmtTime(r.updatedAt) },
          ]}
          rows={apis.data?.apis || []}
          emptyText="暂无接口登记（点「从代码同步」拉取）"
        />
      </Panel>
    </div>
  );
};

function StatCardX({ label, value, tone = 'neutral' }: { label: string; value: number; tone?: 'neutral' | 'mint' | 'red' | 'amber' }) {
  const toneText = tone === 'mint' ? 'text-[#00B894]' : tone === 'red' ? 'text-red-600' : tone === 'amber' ? 'text-amber-600' : 'text-[#2D3436]';
  return (
    <div className="bg-white rounded-2xl border border-[#EEECE6] p-3 shadow-[0_20px_50px_rgba(0,0,0,0.02)]">
      <div className="text-xs text-[#636E72]">{label}</div>
      <div className={`mt-0.5 text-xl font-semibold ${toneText}`}>{value}</div>
    </div>
  );
}
