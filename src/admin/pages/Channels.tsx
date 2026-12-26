/**
 * 渠道与广告：每个入口带来多少新人、多少人做了歌、分享、付费、花了多少广告费、获客成本与回本情况。
 * 广告花费目前由运营每天录入；带点击 ID 的转化可以导出 CSV，在腾讯广告后台做转化回传。
 */
import React, { useState } from 'react';
import { Download, Trash2 } from 'lucide-react';
import { analytics } from '../adminApi';
import { HBarList } from '../charts';
import { Button, ErrorBox, Field, Input, Kpi, Notice, Panel, RangeTabs, Select, Spinner, Table, fmtPct, fmtYuan, useApi } from '../ui';

const PAID_CHANNELS = ['ad_moments', 'ad_official', 'ad_channels', 'ad_search', 'ad_other', 'web_campaign'];
const SHARE_TARGET: Record<string, string> = {
  friend: '转发给好友 / 群', timeline: '分享到朋友圈', poster: '保存海报', link: '复制链接', file: '发送音频文件',
  video_album: 'MV 存相册', video_friend: 'MV 发好友',
};

/* eslint-disable @typescript-eslint/no-explicit-any */
export const ChannelsPage: React.FC = () => {
  const [days, setDays] = useState(30);
  const { data, loading, error, reload } = useApi(() => analytics.channels(days), [days]);
  const [form, setForm] = useState({ day: new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10), channel: 'ad_moments', campaign: '', spend: '', impressions: '', clicks: '', note: '' });
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const dict: Record<string, string> = data?.channelDict || {};
  const rows: any[] = data?.channels || [];

  const save = async () => {
    setSaving(true); setMsg('');
    try {
      await analytics.saveAdSpend({
        day: form.day, channel: form.channel, campaign: form.campaign.trim(),
        spendFen: Math.round(Number(form.spend || 0) * 100), impressions: Number(form.impressions || 0), clicks: Number(form.clicks || 0), note: form.note,
      });
      setMsg('已保存（同一天、同渠道、同计划再录一次会覆盖）');
      setForm((f) => ({ ...f, spend: '', impressions: '', clicks: '', note: '' }));
      reload();
    } catch (e) { setMsg((e as Error).message); } finally { setSaving(false); }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <RangeTabs value={days} onChange={setDays} />
        <Button tone="ghost" onClick={() => analytics.downloadConversions(days).catch((e) => setMsg(e.message))}>
          <Download className="w-3.5 h-3.5" />导出广告转化 CSV
        </Button>
      </div>
      {loading && <Spinner />}
      <ErrorBox error={error} onRetry={reload} />
      {data && (
        <>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            <Kpi label="广告点击进入" value={data.adClicks?.users ?? 0} sub="带广告点击 ID 的新用户" />
            <Kpi label="其中做了歌" value={data.adClicks?.activated ?? 0} sub={fmtPct((data.adClicks?.activated ?? 0) / Math.max(1, data.adClicks?.users ?? 0))} />
            <Kpi label="其中付费" value={data.adClicks?.paid ?? 0} sub={fmtPct((data.adClicks?.paid ?? 0) / Math.max(1, data.adClicks?.users ?? 0))} />
            <Kpi label="区间广告花费" value={fmtYuan(rows.reduce((s, r) => s + (r.spendFen || 0), 0))} sub="来自下方录入" />
          </div>

          <Panel title="各渠道表现" desc="新用户 = 区间内首次进入；后面各列是这些人到今天为止做过的事" flush>
            <div className="px-2 pb-3">
              <Table rows={rows} rowKey={(r) => r.channel} emptyText="区间内没有新用户" columns={[
                { key: 'label', label: '来源', render: (r) => <span className="whitespace-nowrap">{r.label}{r.paid && <span className="adm-tag adm-tag--line ml-1.5">广告</span>}</span> },
                { key: 'newUsers', label: '新用户', num: true },
                { key: 'homeAction', label: '首页有操作', num: true },
                { key: 'generated', label: '做了歌', num: true, render: (r) => <>{r.generated}<span className="adm-meta ml-1">{fmtPct(r.activationRate, 0)}</span></> },
                { key: 'shared', label: '分享', num: true },
                { key: 'mv', label: 'MV', num: true },
                { key: 'payers', label: '付费人数', num: true, render: (r) => <>{r.payers}<span className="adm-meta ml-1">{fmtPct(r.payRate, 1)}</span></> },
                { key: 'revenueFen', label: '营收', num: true, render: (r) => fmtYuan(r.revenueFen) },
                { key: 'spendFen', label: '花费', num: true, render: (r) => (r.spendFen ? fmtYuan(r.spendFen) : '—') },
                { key: 'cpaFen', label: '获客成本', num: true, render: (r) => (r.cpaFen != null ? fmtYuan(r.cpaFen) : '—') },
                { key: 'roi', label: '回本 ROI', num: true, render: (r) => (r.roi != null ? `${r.roi.toFixed(2)} 倍` : '—') },
              ]} />
            </div>
          </Panel>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <Panel title="新用户来自哪里" desc="首次进入的入口（场景值 / 网页来源）">
              <HBarList items={rows.filter((r) => r.newUsers > 0).map((r) => ({ label: r.label, value: r.newUsers }))} />
            </Panel>
            <Panel title="分享" desc="分享按钮被点击次数（按方式）与分享出去的歌被打开的次数">
              <div className="grid grid-cols-2 gap-3 mb-4">
                <div><div className="adm-meta">分享页被打开</div><div className="adm-h3 mt-0.5 tabular-nums">{data.shares?.shareViews ?? 0} 次</div></div>
                <div><div className="adm-meta">通过分享进来的人</div><div className="adm-h3 mt-0.5 tabular-nums">{data.shares?.shareLandingUsers ?? 0} 人</div></div>
              </div>
              <HBarList items={(data.shares?.byTarget || []).map((t: any) => ({ label: SHARE_TARGET[t.target] || t.target, value: t.n, sub: `${t.users} 人` }))} />
            </Panel>
          </div>

          <Panel title="广告计划" desc="按投放计划（广告 ID / utm_campaign）拆开；计划名来自广告链接参数">
            <Table rows={data.campaigns || []} rowKey={(r: any) => `${r.channel}|${r.campaign}`} emptyText="还没有广告带来的用户，也没有录入花费" columns={[
              { key: 'label', label: '渠道' },
              { key: 'campaign', label: '计划', render: (r: any) => <span className="font-mono">{r.campaign}</span> },
              { key: 'newUsers', label: '新用户', num: true },
              { key: 'generated', label: '做了歌', num: true },
              { key: 'payers', label: '付费', num: true },
              { key: 'revenueFen', label: '营收', num: true, render: (r: any) => fmtYuan(r.revenueFen) },
              { key: 'spendFen', label: '花费', num: true, render: (r: any) => fmtYuan(r.spendFen) },
              { key: 'cpaFen', label: '获客成本', num: true, render: (r: any) => (r.cpaFen != null ? fmtYuan(r.cpaFen) : '—') },
              { key: 'roi', label: 'ROI', num: true, render: (r: any) => (r.roi != null ? `${r.roi.toFixed(2)} 倍` : '—') },
            ]} />
          </Panel>

          <Panel title="录入广告花费" desc="从腾讯广告后台抄每天的消耗；接入腾讯广告 Marketing API 后可改为自动同步">
            <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-3 items-end">
              <Field label="日期"><Input type="date" value={form.day} onChange={(e) => setForm({ ...form, day: e.target.value })} /></Field>
              <Field label="渠道">
                <Select value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })}>
                  {PAID_CHANNELS.map((c) => <option key={c} value={c}>{dict[c] || c}</option>)}
                </Select>
              </Field>
              <Field label="计划（可空）"><Input value={form.campaign} placeholder="ad:123456" onChange={(e) => setForm({ ...form, campaign: e.target.value })} /></Field>
              <Field label="花费（元）"><Input inputMode="decimal" value={form.spend} onChange={(e) => setForm({ ...form, spend: e.target.value })} /></Field>
              <Field label="曝光"><Input inputMode="numeric" value={form.impressions} onChange={(e) => setForm({ ...form, impressions: e.target.value })} /></Field>
              <Field label="点击"><Input inputMode="numeric" value={form.clicks} onChange={(e) => setForm({ ...form, clicks: e.target.value })} /></Field>
              <Field label="备注"><Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
              <Button onClick={save} disabled={saving || !form.spend}>{saving ? '保存中…' : '保存'}</Button>
            </div>
            {msg && <p className="adm-meta mt-3">{msg}</p>}
            <div className="mt-4">
              <Table rows={data.spend || []} rowKey={(r: any) => String(r.id)} emptyText="区间内还没有录入花费" columns={[
                { key: 'day', label: '日期' },
                { key: 'channel', label: '渠道', render: (r: any) => dict[r.channel] || r.channel },
                { key: 'campaign', label: '计划', render: (r: any) => r.campaign || '—' },
                { key: 'spendFen', label: '花费', num: true, render: (r: any) => fmtYuan(r.spendFen) },
                { key: 'impressions', label: '曝光', num: true },
                { key: 'clicks', label: '点击', num: true },
                { key: 'ctr', label: '点击率', num: true, render: (r: any) => (r.impressions ? fmtPct(r.clicks / r.impressions, 2) : '—') },
                { key: 'note', label: '备注' },
                { key: 'op', label: '', render: (r: any) => (
                  <button className="adm-meta hover:text-[#B42828] cursor-pointer" aria-label="删除这条花费" onClick={async () => { if (window.confirm(`删除 ${r.day} 这条花费？`)) { await analytics.deleteAdSpend(r.id); reload(); } }}>
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                ) },
              ]} />
            </div>
          </Panel>
          <Notice>
            广告来源靠两样东西判断：微信的场景值（朋友圈广告 1045/1046/1084/1238、公众号广告 1067/1230、视频号广告 1200/1201/1228 等），
            以及广告落地参数 gdt_vid / weixinadinfo。投放时请在落地页路径里保留这两个参数，转化才能对上点击。
          </Notice>
        </>
      )}
    </div>
  );
};
