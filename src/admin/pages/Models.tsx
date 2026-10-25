import React, { useEffect, useState } from 'react';
import { adminFetch } from '../adminApi';
import { Panel, Button, ErrorBox, Spinner, useApi } from '../ui';
const names: Record<string, string> = { suno: '音乐生成 / Suno', mureka: '音乐生成 / Mureka', audio: '声音理解 / Qwen 兼容接口', lyrics: '歌词创作 / DeepSeek 兼容接口' };
export function ModelsPage() {
    const { data, loading, error, reload } = useApi(() => adminFetch('/api/v1/admin/models') as Promise<any>, []);
    const usage = useApi(() => adminFetch('/api/v1/admin/operations?days=30') as Promise<any>, []);
    const [draft, setDraft] = useState<any>(null), [message, setMessage] = useState(''), [saving, setSaving] = useState(false);
    useEffect(() => { if (data)
        setDraft(structuredClone(data)); }, [data]);
    function change(id: string, key: string, value: string) { setDraft((d: any) => ({ ...d, providers: { ...d.providers, [id]: { ...d.providers[id], [key]: value } } })); }
    async function save() { setSaving(true); setMessage(''); try {
        const r = await adminFetch('/api/v1/admin/models', { method: 'PUT', body: JSON.stringify(draft) });
        setDraft(r);
        setMessage('已保存，新创作会使用此配置');
        reload();
    }
    catch (e) {
        setMessage((e as Error).message);
    }
    finally {
        setSaving(false);
    } }
    return <div className="space-y-5"><p className="text-xs text-slate-500">已实现的模型适配器、API 地址、密钥与追加提示。存在生成任务时禁止切换，保护正在生成的作品。新服务商需要先实现适配器。</p><ErrorBox error={error} onRetry={reload}/>{loading && <Spinner />}{message && <p role="status" className="text-sm p-4 bg-emerald-50 rounded-xl">{message}</p>}{draft && <>
    <Panel title="音乐模型路由" desc={`配置版本 ${draft.revision} · 提交与轮询保持同一厂商`}><div className="p-5 grid sm:grid-cols-2 gap-5">{['primary', 'fallback'].map(key => <label key={key} className="text-xs text-slate-600">{key === 'primary' ? '主模型' : '提交失败的备用模型'}<select value={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.value })} className="block w-full border rounded-lg p-2 mt-2">{key === 'fallback' && <option value="">关闭自动备用</option>}<option value="suno">Suno</option><option value="mureka">Mureka</option></select></label>)}</div></Panel>
    {Object.entries(draft.providers).map(([id, p]: any) => <Panel key={id} title={names[id]} desc={`${p.configured ? '已配置凭据' : '尚未配置完整凭据'} · ${p.keySource}`}><div className="p-5 space-y-4"><div className="grid sm:grid-cols-2 gap-4"><label className="text-xs">API 基础地址<input type="url" value={p.base} onChange={e => change(id, 'base', e.target.value)} className="block border rounded-lg p-2 w-full mt-2"/></label><label className="text-xs">模型 ID<input value={p.model} onChange={e => change(id, 'model', e.target.value)} className="block border rounded-lg p-2 w-full mt-2"/></label></div><label className="text-xs block">替换 API 密钥（留空保留，保存后不回显）<input type="password" autoComplete="new-password" value={p.key || ''} onChange={e => change(id, 'key', e.target.value)} className="block border rounded-lg p-2 w-full mt-2"/></label><label className="text-xs block">追加创作提示 · {p.prompt.length} / 2000 字<textarea rows={4} maxLength={2000} value={p.prompt} onChange={e => change(id, 'prompt', e.target.value)} className="block border rounded-lg p-3 w-full mt-2" placeholder="只补充创作偏好；基础格式与安全规则继续生效"/></label><p className="text-xs text-slate-400">能力：{draft.capabilities[id]?.join('、')}。修改地址需要服务器 MODEL_ALLOWED_HOSTS 授权；保存密钥需要服务器加密配置。</p></div></Panel>)}
    <Panel title="音乐控制默认强度" desc="用于 Suno；网页用户可为自己的下一次创作覆盖这些值。"><div className="p-5 grid md:grid-cols-3 gap-6">{[['style_weight', '风格强度', 1], ['weirdness_constraint', '变化度', 1], ['aug_creativity', '创意度', 4]].map(([key, label, max]: any) => <label key={key} className="text-xs">{label} · {draft.music[key]}<input className="w-full mt-3 accent-emerald-600" type="range" min={0} max={max} step={.01} value={draft.music[key]} onChange={e => setDraft({ ...draft, music: { ...draft.music, [key]: Number(e.target.value) } })}/></label>)}</div></Panel><div className="flex justify-end"><Button disabled={saving} onClick={() => void save()}>{saving ? '正在保存…' : '保存配置与提示词'}</Button></div>
    <Panel title="提示词配置版本使用统计" desc="仅覆盖当前保留的任务档案；新增任务记录配置版本，旧任务不推测补填。"><div className="p-5"><ErrorBox error={usage.error} onRetry={usage.reload}/><table className="w-full text-xs text-left"><thead><tr><th>配置版本</th><th>使用任务数</th><th>成功任务数</th></tr></thead><tbody>{(usage.data?.revisions||[]).map((r:any)=><tr key={r.revision} className="border-t h-9"><td>{r.revision}</td><td>{r.jobs}</td><td>{r.successful}</td></tr>)}</tbody></table>{!usage.data?.revisions?.length&&<p className="mt-4 text-xs text-slate-400">暂无带配置版本的任务记录</p>}</div></Panel>
  </>}</div>;
}
