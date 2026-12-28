/**
 * 转化漏斗：进入 → 看到首页 → 首页有操作 → 开始录音 → 提交生成 → 拿到歌曲 → 分享 → 制作 MV → 付费。
 * 可按人群（新用户 / 活跃用户）、平台、来源渠道筛选；下方按渠道拆开对比。
 */
import React, { useState } from 'react';
import { analytics, type FunnelStep } from '../adminApi';
import { FunnelBars } from '../charts';
import { ErrorBox, Notice, Panel, RangeTabs, Select, Spinner, fmtPct, useApi } from '../ui';

export const FunnelPage: React.FC = () => {
  const [days, setDays] = useState(30);
  const [cohort, setCohort] = useState('new');
  const [platform, setPlatform] = useState('');
  const [channel, setChannel] = useState('');
  const { data, loading, error, reload } = useApi(() => analytics.funnel({ days, cohort, platform, channel }), [days, cohort, platform, channel]);
  const steps: FunnelStep[] = data?.steps || [];
  const chans: { channel: string; label: string; paid: boolean; steps: { key: string; users: number }[] }[] = data?.channels || [];

  // 最大流失：相邻两步之间掉得最多的一步
  let worst: { from: string; to: string; lost: number; rate: number } | null = null;
  for (let i = 1; i < steps.length; i++) {
    const lost = steps[i - 1].users - steps[i].users;
    if (steps[i - 1].users > 0 && (!worst || lost > worst.lost)) worst = { from: steps[i - 1].label, to: steps[i].label, lost, rate: 1 - steps[i].ofPrev };
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <RangeTabs value={days} onChange={setDays} />
        <Select value={cohort} onChange={(e) => setCohort(e.target.value)} aria-label="人群">
          <option value="new">区间内新注册的人</option>
          <option value="active">区间内活跃的所有人</option>
        </Select>
        <Select value={platform} onChange={(e) => setPlatform(e.target.value)} aria-label="平台">
          <option value="">全部平台</option>
          <option value="mp">小程序</option>
          <option value="web">网页</option>
          <option value="device">设备会话</option>
        </Select>
        <Select value={channel} onChange={(e) => setChannel(e.target.value)} aria-label="来源">
          <option value="">全部来源</option>
          {chans.map((c) => <option key={c.channel} value={c.channel}>{c.label}</option>)}
        </Select>
      </div>
      {loading && <Spinner />}
      <ErrorBox error={error} onRetry={reload} />
      <WebFunnel days={days} />
      {data && (
        <>
          <Notice>{data.note}</Notice>
          <div className="grid grid-cols-1 xl:grid-cols-[1fr_20rem] gap-4">
            <Panel title="转化漏斗" desc={`${steps[0]?.users ?? 0} 人进入；条长 = 相对进入人数`}>
              <FunnelBars steps={steps} />
            </Panel>
            <Panel title="读图要点">
              <ul className="space-y-3 adm-body">
                <li>
                  <div className="adm-meta">进入 → 拿到歌曲</div>
                  <div className="adm-h3 mt-0.5">{fmtPct(steps.find((s) => s.key === 'success')?.ofFirst)}</div>
                </li>
                <li>
                  <div className="adm-meta">拿到歌曲后分享</div>
                  <div className="adm-h3 mt-0.5">{fmtPct(rate(steps, 'share', 'success'))}</div>
                </li>
                <li>
                  <div className="adm-meta">拿到歌曲后付费</div>
                  <div className="adm-h3 mt-0.5">{fmtPct(rate(steps, 'pay', 'success'))}</div>
                </li>
                {worst && worst.lost > 0 && (
                  <li className="pt-3 border-t border-[#EFEEEA]">
                    <div className="adm-meta">流失最多的一步</div>
                    <div className="adm-body mt-0.5">「{worst.from}」到「{worst.to}」少了 {worst.lost} 人（{fmtPct(worst.rate, 0)}）</div>
                  </li>
                )}
              </ul>
            </Panel>
          </div>
          <Panel title="按来源渠道对比" desc="每格 = 人数（占该渠道进入人数）；只看行为采集上线后的新用户才有意义" flush>
            <div className="overflow-x-auto px-2 pb-3">
              <table className="adm-table w-full">
                <thead>
                  <tr>
                    <th>来源</th>
                    {steps.map((s) => <th key={s.key} className="num">{s.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {chans.map((c) => (
                    <tr key={c.channel}>
                      <td className="whitespace-nowrap">{c.label}{c.paid && <span className="adm-tag adm-tag--line ml-1.5">广告</span>}</td>
                      {c.steps.map((s) => {
                        const base = c.steps[0].users || 0;
                        return (
                          <td key={s.key} className="num whitespace-nowrap">
                            {s.users}
                            {s.key !== 'enter' && base > 0 && <span className="adm-meta ml-1">{fmtPct(s.users / base, 0)}</span>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}
    </div>
  );
};

/** 网页端漏斗：网页登录的人在用户表里算小程序用户，上面的平台筛选看不到他们，所以单独按网页事件统计 */
const WebFunnel: React.FC<{ days: number }> = ({ days }) => {
  const { data, error, reload } = useApi(() => analytics.web(days), [days]);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return null;
  const steps: FunnelStep[] = data.steps || [];
  const x = data.extra || {};
  return (
    <div className="grid grid-cols-1 xl:grid-cols-[1fr_20rem] gap-4">
      <Panel title="网页端漏斗" desc={`${steps[0]?.users ?? 0} 人打开网页；${data.note}`}>
        <FunnelBars steps={steps} />
      </Panel>
      <Panel title="网页端明细">
        <ul className="space-y-3 adm-body">
          <li><div className="adm-meta">「先听再说」试听人数 / 次数</div><div className="adm-h3 mt-0.5">{x.showcaseListeners ?? 0} / {x.showcasePlays ?? 0}</div></li>
          <li><div className="adm-meta">网页上生成</div><div className="adm-h3 mt-0.5">{x.generations ?? 0} 首</div></li>
          <li><div className="adm-meta">网页扫码下单 / 到账</div><div className="adm-h3 mt-0.5">{x.nativeOrders ?? 0} / {x.nativePaid ?? 0} 笔</div></li>
          <li><div className="adm-meta">歌曲主页被打开 / 播放 / 点小程序码</div><div className="adm-h3 mt-0.5">{x.homepageViews ?? 0} / {x.homepagePlays ?? 0} / {x.homepageCta ?? 0}</div></li>
        </ul>
      </Panel>
    </div>
  );
};

function rate(steps: FunnelStep[], a: string, b: string) {
  const x = steps.find((s) => s.key === a)?.users || 0;
  const y = steps.find((s) => s.key === b)?.users || 0;
  return y ? x / y : 0;
}
