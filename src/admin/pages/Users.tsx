/**
 * 用户：谁（署名 / 账号）、从哪来、做了什么、花了多少钱；点一行看这个人的完整时间线。
 * 下方保留「合并账号」「额度流水」两个运维工具。
 */
import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, GitMerge, Search } from 'lucide-react';
import { adminMergeUsers, analytics, type AnalyticsUser } from '../adminApi';
import { Button, Drawer, ErrorBox, Field, Input, Notice, Panel, Select, Spinner, Table, fmtDur, fmtTime, fmtYuan, useApi } from '../ui';

const PLATFORM: Record<string, string> = { mp: '小程序', web: '网页', device: '设备会话' };
const EVENT_LABEL: Record<string, string> = {
  app_launch: '打开小程序', web_visit: '打开网页', page_view: '进入页面', page_leave: '离开页面', home_action: '首页操作',
  record_start: '开始录音', record_done: '录音结束', song_play: '播放歌曲', share_open: '点分享', mv_start: '开始做 MV',
  download: '下载', pay_open: '打开付费', profile_set: '填写署名', survey_answer: '回答问卷', web_login: '网页扫码登录',
  pro_option: '网页高级选项', generate_submit: '提交生成', generate_success: '生成成功', generate_fail: '生成失败',
  share_view: '分享页被打开', mv_done: 'MV 合成完成',
};
const PAGE_LABEL: Record<string, string> = { index: '首页', detail: '结果页', share: '分享页', share_friend: '好友分享页', detail_friend: '好友结果页' };

function readHashFilter(): string {
  const m = /[?&]segment=([a-z_]+)/.exec(window.location.hash);
  return m ? m[1] : '';
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export const UsersPage: React.FC = () => {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [platform, setPlatform] = useState('');
  const [channel, setChannel] = useState('');
  const [segment, setSegment] = useState(readHashFilter);
  const [sort, setSort] = useState('lastActive');
  const [offset, setOffset] = useState(0);
  const [openId, setOpenId] = useState('');
  const limit = 50;
  const { data, loading, error, reload } = useApi(
    () => analytics.users({ q: query, platform, channel, segment, sort, limit, offset }),
    [query, platform, channel, segment, sort, offset],
  );
  useEffect(() => { setOffset(0); }, [query, platform, channel, segment, sort]);
  useEffect(() => {
    const onHash = () => setSegment(readHashFilter());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const segLabels = data?.segmentLabels || {};
  const channels = Array.from(new Map((data?.users || []).map((u) => [u.channel, u.channelLabel])).entries());

  return (
    <div className="space-y-4">
      <Notice>
        昵称只有用户在小程序里主动「署名」后才有（微信规定不能在后台静默读取昵称和头像）；没署名的显示为「未署名」加账号尾号。
        账号 ID 是系统内部编号，不是微信号。
      </Notice>
      <div className="flex items-center gap-2 flex-wrap">
        <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }}>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜署名或账号 ID" className="w-56" />
          <Button tone="ghost" type="submit"><Search className="w-3.5 h-3.5" />搜索</Button>
        </form>
        <Select value={platform} onChange={(e) => setPlatform(e.target.value)} aria-label="平台">
          <option value="">全部平台</option>
          <option value="mp">小程序</option>
          <option value="web">网页</option>
          <option value="device">设备会话</option>
        </Select>
        <Select value={channel} onChange={(e) => setChannel(e.target.value)} aria-label="来源">
          <option value="">全部来源</option>
          {channels.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Select value={segment} onChange={(e) => setSegment(e.target.value)} aria-label="分群">
          <option value="">全部分群</option>
          {Object.entries(segLabels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="排序">
          <option value="lastActive">最近活跃在前</option>
          <option value="created">最新注册在前</option>
          <option value="generations">生成最多在前</option>
          <option value="paid">付费最多在前</option>
          <option value="shares">分享最多在前</option>
        </Select>
      </div>

      <ErrorBox error={error} onRetry={reload} />
      <Panel
        title={`用户列表 · ${data?.total ?? 0} 人`}
        right={data && data.total > limit ? (
          <div className="flex items-center gap-2 adm-meta">
            <button className="adm-btn adm-btn--ghost !h-7 !px-2" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))} aria-label="上一页"><ChevronLeft className="w-3.5 h-3.5" /></button>
            {offset + 1}–{Math.min(offset + limit, data.total)}
            <button className="adm-btn adm-btn--ghost !h-7 !px-2" disabled={offset + limit >= data.total} onClick={() => setOffset(offset + limit)} aria-label="下一页"><ChevronRight className="w-3.5 h-3.5" /></button>
          </div>
        ) : undefined}
        flush
      >
        {loading ? <Spinner /> : (
          <div className="px-2 pb-3">
            <Table rows={(data?.users || []) as unknown as Record<string, unknown>[]} rowKey={(r) => String(r.userId)} onRowClick={(r) => setOpenId(String(r.userId))} columns={[
              { key: 'who', label: '用户', render: (r) => <Who u={r as unknown as AnalyticsUser} /> },
              { key: 'platform', label: '平台', render: (r) => PLATFORM[String(r.platform)] || '—' },
              { key: 'channelLabel', label: '来源' },
              { key: 'createdAt', label: '注册', render: (r) => fmtTime(String(r.createdAt)) },
              { key: 'lastActiveAt', label: '最近活跃', render: (r) => fmtTime(String(r.lastActiveAt)) },
              { key: 'generations', label: '生成', num: true },
              { key: 'balance', label: '余额', num: true, render: (r) => `${r.trialRemaining}+${r.paidBalance}` },
              { key: 'paidFen', label: '付费', num: true, render: (r) => (Number(r.paidFen) ? fmtYuan(Number(r.paidFen)) : '—') },
              { key: 'shares', label: '分享', num: true },
              { key: 'mvs', label: 'MV', num: true },
              { key: 'segments', label: '分群', render: (r) => <span className="flex flex-wrap gap-1">{(r.segments as string[]).map((s) => <span key={s} className="adm-tag">{segLabels[s] || s}</span>)}</span> },
            ]} />
            <p className="adm-meta px-3 pt-2">余额 = 免费次数 + 付费次数。点任意一行查看这个人的完整记录。</p>
          </div>
        )}
      </Panel>

      <UserDrawer userId={openId} onClose={() => setOpenId('')} />
      <MergeTool onDone={reload} />
    </div>
  );
};

const Who: React.FC<{ u: AnalyticsUser }> = ({ u }) => (
  <span className="flex items-center gap-2 min-w-0">
    <span className="w-6 h-6 rounded-full bg-[#EDEDEA] grid place-items-center adm-meta shrink-0 overflow-hidden">
      {u.avatarUrl ? <img src={u.avatarUrl} alt="" className="w-full h-full object-cover" /> : (u.nickname || '·').slice(0, 1)}
    </span>
    <span className="min-w-0">
      <span className="block truncate max-w-[10rem]">{u.nickname || <span className="text-[#8A9096]">未署名</span>}</span>
      <span className="block adm-meta font-mono">…{u.userId.slice(-8)}</span>
    </span>
  </span>
);

const UserDrawer: React.FC<{ userId: string; onClose: () => void }> = ({ userId, onClose }) => {
  const { data, loading, error } = useApi(() => (userId ? analytics.user(userId) : Promise.resolve(null)), [userId]);
  const u = data?.user;
  const f = data?.facts || {};
  return (
    <Drawer open={Boolean(userId)} onClose={onClose} title={u ? (u.nickname || '未署名用户') : '用户详情'}>
      {loading && <Spinner />}
      <ErrorBox error={error} />
      {u && (
        <>
          <dl className="grid grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-3">
            <Item k="账号 ID" v={<span className="font-mono break-all">{u.userId}</span>} />
            <Item k="平台" v={u.platformLabel} />
            <Item k="来源" v={u.channelLabel} />
            <Item k="注册" v={fmtTime(u.createdAt)} />
            <Item k="最近活跃" v={fmtTime(f.lastActiveTs || u.lastSeenAt)} />
            <Item k="微信登录" v={u.hasWechat ? '是' : '否'} />
            <Item k="生成" v={`${f.generations ?? 0} 次`} />
            <Item k="余额" v={`免费 ${f.trialRemaining ?? 0} · 付费 ${f.paidBalance ?? 0}`} />
            <Item k="付费" v={`${fmtYuan(f.paidFen)}（${f.paidOrders ?? 0} 单）`} />
            <Item k="作品" v={`${f.works ?? 0} 首`} />
            <Item k="分享 / MV / 下载" v={`${f.shares ?? 0} / ${f.mvs ?? 0} / ${f.downloads ?? 0}`} />
            <Item k="首页累计停留" v={fmtDur(f.homeMs)} />
            <Item k="上游成本" v={fmtYuan(f.costFen)} />
            {data.attribution?.campaign && <Item k="广告计划" v={data.attribution.campaign} />}
            {data.attribution?.scene ? <Item k="首次场景值" v={data.attribution.scene} /> : null}
          </dl>

          <section>
            <h4 className="adm-h3 mb-2">行为时间线</h4>
            {data.timeline?.length ? (
              <ol className="border-l border-[#E6E5E0] ml-1.5 space-y-2.5">
                {data.timeline.map((e: any, i: number) => (
                  <li key={i} className="pl-4 relative">
                    <span className="absolute -left-[4px] top-1.5 w-[7px] h-[7px] rounded-full bg-[#16181B]" />
                    <div className="adm-body">
                      {EVENT_LABEL[e.event] || e.event}
                      {e.page && <span className="adm-meta ml-1.5">{PAGE_LABEL[e.page] || e.page}</span>}
                      {e.durMs > 0 && <span className="adm-meta ml-1.5">停留 {fmtDur(e.durMs)}</span>}
                      {e.props?.channel && <span className="adm-meta ml-1.5">{e.props.channel}</span>}
                      {e.props?.action && <span className="adm-meta ml-1.5">{e.props.action}</span>}
                      {e.props?.target && <span className="adm-meta ml-1.5">{e.props.target}</span>}
                      {e.props?.answer && <span className="adm-meta ml-1.5">「{e.props.answer}」</span>}
                    </div>
                    <div className="adm-meta">{fmtTime(e.ts)}{e.src === 'server' ? ' · 服务器记录' : ''}</div>
                  </li>
                ))}
              </ol>
            ) : <p className="adm-meta">没有行为记录（可能是采集上线前的用户）。</p>}
          </section>

          <section>
            <h4 className="adm-h3 mb-2">订单</h4>
            <Table rows={data.orders || []} rowKey={(r: any) => r.outTradeNo} emptyText="没有订单" columns={[
              { key: 'outTradeNo', label: '商户单号', render: (r: any) => <span className="font-mono">{r.outTradeNo}</span> },
              { key: 'sku', label: '套餐' },
              { key: 'status', label: '状态', render: (r: any) => ORDER_STATUS[r.status] || r.status },
              { key: 'amountFen', label: '金额', num: true, render: (r: any) => fmtYuan(r.amountFen) },
              { key: 'createdAt', label: '下单', render: (r: any) => fmtTime(r.createdAt) },
            ]} />
          </section>

          <section>
            <h4 className="adm-h3 mb-2">额度流水</h4>
            <Table rows={data.ledger || []} rowKey={(r: any, i) => r.id || String(i)} emptyText="没有流水" columns={[
              { key: 'type', label: '类型', render: (r: any) => LEDGER_TYPE[r.type] || r.type },
              { key: 'delta', label: '变动', num: true, render: (r: any) => (r.delta > 0 ? `+${r.delta}` : r.delta) },
              { key: 'bucket', label: '额度', render: (r: any) => (r.bucket === 'trial' ? '免费' : '付费') },
              { key: 'reason', label: '说明' },
              { key: 'at', label: '时间', render: (r: any) => fmtTime(r.at) },
            ]} />
          </section>
        </>
      )}
    </Drawer>
  );
};

export const ORDER_STATUS: Record<string, string> = { pending: '待支付', paid: '已付款', credited: '已到账', closed: '已关闭' };
const LEDGER_TYPE: Record<string, string> = { trial_grant: '发放免费次数', consume: '生成扣次', refund: '失败退还', recharge: '付费入账', merge_in: '合并转入', adjust: '人工调整' };

const Item: React.FC<{ k: string; v: React.ReactNode }> = ({ k, v }) => (
  <div className="min-w-0"><dt className="adm-meta">{k}</dt><dd className="adm-body mt-0.5">{v}</dd></div>
);

const MergeTool: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  return (
    <Panel title={<><GitMerge className="w-4 h-4" />合并账号</>} desc="同一个人换设备或先用网页后登录微信时用；重复提交不会把额度搬两次">
      <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 items-end">
        <Field label="被合并的账号（fromUserId）"><Input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="u_..." /></Field>
        <Field label="保留的账号（toUserId）"><Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="u_..." /></Field>
        <Button disabled={busy || !from.trim() || !to.trim()} onClick={async () => {
          if (!window.confirm(`把 ${from} 的额度和身份并入 ${to}？`)) return;
          setBusy(true); setMsg('');
          try {
            const r = await adminMergeUsers(from.trim(), to.trim());
            setMsg(r.skipped ? `已跳过：${String(r.reason || '')}` : '合并完成');
            onDone();
          } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
        }}>{busy ? '合并中…' : '执行合并'}</Button>
      </div>
      {msg && <p className="adm-meta mt-3">{msg}</p>}
    </Panel>
  );
};
