import React from 'react';
import { adminModelStatus } from '../adminApi';
import { ErrorBox, Panel, Spinner, useApi } from '../ui';
export function ModelsPage() {
  const { data, loading, error, reload } = useApi(adminModelStatus, []);
  return <div className="space-y-4"><Panel title="音乐生成模型" desc="只显示当前服务的配置状态；已配置不代表实时调用成功。">
    {loading && <Spinner />}<ErrorBox error={error} onRetry={reload} />
    {data && <><p className="text-sm text-slate-600 mb-4">主模型：{data.routing.primary} · 备用模型：{data.routing.fallback || '未启用'}</p><div className="grid md:grid-cols-2 gap-3">{data.providers.map(p => <div className="rounded-xl bg-slate-50 p-4" key={p.name}><strong>{p.name}</strong><p className="text-sm mt-2">模型：{p.model || '未提供'}</p><p className="text-sm mt-1">接口主机：{p.origin || '未配置或不可显示'}</p><p className="text-sm text-slate-500 mt-1">{p.configured ? '已配置' : '未配置'}</p></div>)}</div></>}
  </Panel>{data?.stages?.map(s => <Panel key={s.name} title={s.name} desc="当前代码中的基础提示词；动态部分会在每次创作时加入。"><p className="text-sm">模型：{s.model} · {s.configured ? '已配置' : '未配置'} · 接口主机：{s.origin || '未配置或不可显示'}</p><details className="mt-3"><summary className="text-sm text-emerald-700 cursor-pointer">查看基础提示词</summary><pre className="mt-3 text-xs whitespace-pre-wrap bg-slate-50 rounded-xl p-4">{s.prompt}</pre></details></Panel>)}<Panel title="参数关系与配置修改"><ul className="text-sm text-slate-600 leading-7 list-disc pl-5">{(data?.notes || ['模型状态暂不可用']).map(n => <li key={n}>{n}</li>)}</ul><p className="text-xs text-slate-500 mt-3">只显示接口主机，不显示可能包含凭据的路径、参数或密钥。模型切换、提示词版本与回滚仍需完成设计和验证。</p></Panel></div>;
}
