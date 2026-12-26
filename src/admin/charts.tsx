/**
 * 后台图表：纯 SVG，不引第三方图表库。
 *
 * 规则（与 dataviz 规范一致）：
 *   - 颜色按「这个系列是谁」固定分配，不按名次轮换；最多 3 个系列，超过就合并或拆图。
 *   - 一张图只有一根纵轴；单位不同的两个量拆成两张图。
 *   - 细线 2px、柱子顶端 4px 圆角、相邻柱子留 2px 空隙；网格和坐标轴退到背景里。
 *   - 每张图都有悬停提示；每张图都能切换成表格（颜色对比度不足 3:1 的系列靠表格与文字补足）。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';

export const SERIES = ['#257de0', '#f47230', '#00b894'] as const;
const GRID = '#EDEDEA';
const AXIS_TEXT = '#9AA0A6';
const INK = '#16181B';
const SEQ = ['#cce3fd', '#b6d5f8', '#9dc8f7', '#84b9f3', '#6aabf1', '#519ced', '#338ced', '#257de0', '#2370cd', '#1b64be', '#1757ac', '#0f4a96', '#0e3d7e'];

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => setW(Math.floor(entries[0].contentRect.width)));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** 刻度取 1 / 2 / 5 × 10^k 的整数步长，避免出现 6.3、18.8 这种刻度 */
function niceScale(v: number, n = 4): { max: number; ticks: number[] } {
  if (!(v > 0)) return { max: 4, ticks: [0, 1, 2, 3, 4] };
  const raw = v / n;
  const exp = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / exp;
  const step = Math.max(1, (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * exp);
  const max = Math.ceil(v / step) * step;
  const out: number[] = [];
  for (let t = 0; t <= max + 1e-9; t += step) out.push(t);
  return { max, ticks: out };
}

/** 线尾标签：按 y 排序后逐个下推，保证相邻标签至少隔 minGap 像素 */
function spreadLabels(ys: number[], minGap: number, top: number, bottom: number): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < order.length; k++) if (order[k].y - order[k - 1].y < minGap) order[k].y = order[k - 1].y + minGap;
  const overflow = order.length ? order[order.length - 1].y - bottom : 0;
  if (overflow > 0) for (const o of order) o.y = Math.max(top, o.y - overflow);
  const out = new Array(ys.length);
  for (const o of order) out[o.i] = o.y;
  return out;
}

export function fmtNum(v: number): string {
  if (!Number.isFinite(v)) return '—';
  if (Math.abs(v) >= 10000) return `${(v / 10000).toFixed(v >= 100000 ? 0 : 1)}万`;
  if (Number.isInteger(v)) return v.toLocaleString('zh-CN');
  return v.toFixed(1);
}

const shortDay = (d: string) => d.slice(5).replace('-', '/');

export interface Series {
  key: string;
  label: string;
  values: number[];
}

/** 图 / 表切换的外框 */
export const ChartFrame: React.FC<{
  title: string;
  desc?: React.ReactNode;
  legend?: { label: string; color: string }[];
  table: { head: string[]; rows: (string | number)[][] };
  children: React.ReactNode;
  right?: React.ReactNode;
}> = ({ title, desc, legend, table, children, right }) => {
  const [mode, setMode] = useState<'chart' | 'table'>('chart');
  return (
    <section className="adm-panel">
      <header className="flex items-start justify-between gap-3 px-5 pt-4 pb-3">
        <div className="min-w-0">
          <h3 className="adm-h3">{title}</h3>
          {desc && <p className="adm-meta mt-0.5">{desc}</p>}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {right}
          <div className="adm-seg" role="tablist" aria-label="显示方式">
            <button role="tab" aria-selected={mode === 'chart'} className={mode === 'chart' ? 'on' : ''} onClick={() => setMode('chart')}>图</button>
            <button role="tab" aria-selected={mode === 'table'} className={mode === 'table' ? 'on' : ''} onClick={() => setMode('table')}>表</button>
          </div>
        </div>
      </header>
      {legend && legend.length > 1 && mode === 'chart' && (
        <div className="flex flex-wrap gap-4 px-5 pb-1">
          {legend.map((l) => (
            <span key={l.label} className="inline-flex items-center gap-1.5 adm-meta text-[#5F656B]">
              <span className="w-2.5 h-2.5 rounded-sm" style={{ background: l.color }} />
              {l.label}
            </span>
          ))}
        </div>
      )}
      <div className="px-5 pb-4">
        {mode === 'chart' ? children : <DataTable head={table.head} rows={table.rows} />}
      </div>
    </section>
  );
};

export const DataTable: React.FC<{ head: string[]; rows: (string | number)[][] }> = ({ head, rows }) => (
  <div className="max-h-80 overflow-auto">
    <table className="w-full adm-table">
      <thead>
        <tr>{head.map((h) => <th key={h}>{h}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>{r.map((c, j) => <td key={j} className={j > 0 ? 'num' : ''}>{typeof c === 'number' ? fmtNum(c) : c}</td>)}</tr>
        ))}
      </tbody>
    </table>
  </div>
);

interface TipState { x: number; y: number; lines: { label: string; value: string; color?: string }[]; title: string }

const Tooltip: React.FC<{ tip: TipState | null; width: number }> = ({ tip, width }) => {
  if (!tip) return null;
  const left = Math.min(Math.max(tip.x + 12, 0), Math.max(0, width - 180));
  return (
    <div className="adm-tip" style={{ left, top: Math.max(0, tip.y - 10) }}>
      <div className="adm-tip__t">{tip.title}</div>
      {tip.lines.map((l) => (
        <div key={l.label} className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5">
            {l.color && <span className="w-2 h-2 rounded-sm" style={{ background: l.color }} />}
            {l.label}
          </span>
          <span className="tabular-nums font-medium">{l.value}</span>
        </div>
      ))}
    </div>
  );
};

/** 折线图（按天）：十字准线 + 悬停提示；≤3 条线，线尾直接标注名称 */
export const LineChart: React.FC<{
  days: string[];
  series: Series[];
  height?: number;
  format?: (v: number) => string;
}> = ({ days, series, height = 220, format = fmtNum }) => {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const padL = 44, padR = series.length > 1 ? 64 : 16, padT = 12, padB = 26;
  const w = Math.max(0, width - padL - padR);
  const h = height - padT - padB;
  const scale = niceScale(Math.max(0, ...series.flatMap((s) => s.values)));
  const max = scale.max;
  const x = (i: number) => padL + (days.length <= 1 ? w / 2 : (i / (days.length - 1)) * w);
  const y = (v: number) => padT + h - (v / max) * h;
  const step = Math.max(1, Math.ceil(days.length / Math.max(2, Math.floor(w / 64))));
  const tip: TipState | null = hover == null ? null : {
    x: x(hover), y: padT, title: days[hover],
    lines: series.map((s, si) => ({ label: s.label, value: format(s.values[hover] || 0), color: SERIES[si] })),
  };
  return (
    <div ref={ref} className="relative select-none" style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={series.map((s) => s.label).join('、')}
          onMouseLeave={() => setHover(null)}
          onMouseMove={(e) => {
            const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const px = e.clientX - r.left;
            const i = days.length <= 1 ? 0 : Math.round(((px - padL) / w) * (days.length - 1));
            setHover(Math.max(0, Math.min(days.length - 1, i)));
          }}>
          {scale.ticks.map((t) => (
            <g key={t}>
              <line x1={padL} x2={padL + w} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth={1} />
              <text x={padL - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill={AXIS_TEXT}>{format(t)}</text>
            </g>
          ))}
          {days.map((d, i) => (i % step === 0 || i === days.length - 1) && (
            <text key={d} x={x(i)} y={height - 8} textAnchor="middle" fontSize={11} fill={AXIS_TEXT}>{shortDay(d)}</text>
          ))}
          {series.map((s, si) => {
            const path = s.values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v || 0).toFixed(1)}`).join('');
            return <path key={s.key} d={path} fill="none" stroke={SERIES[si]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />;
          })}
          {series.length > 1 && days.length > 0 && (() => {
            const last = days.length - 1;
            const ys = spreadLabels(series.map((s) => y(s.values[last] || 0) + 4), 13, padT + 8, padT + h + 4);
            return series.map((s, si) => <text key={s.key} x={x(last) + 8} y={ys[si]} fontSize={11} fill="#5F656B">{s.label}</text>);
          })()}
          {hover != null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={padT} y2={padT + h} stroke="#C9CBCD" strokeWidth={1} />
              {series.map((s, si) => (
                <circle key={s.key} cx={x(hover)} cy={y(s.values[hover] || 0)} r={4} fill={SERIES[si]} stroke="#fff" strokeWidth={2} />
              ))}
            </g>
          )}
        </svg>
      )}
      <Tooltip tip={tip} width={width} />
    </div>
  );
};

/** 柱状图（按天或按类别）。stacked=true 时多系列堆叠，段与段之间留 2px 空隙 */
export const BarChart: React.FC<{
  labels: string[];
  series: Series[];
  height?: number;
  stacked?: boolean;
  format?: (v: number) => string;
  isDays?: boolean;
}> = ({ labels, series, height = 220, stacked = false, format = fmtNum, isDays = true }) => {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const padL = 44, padR = 12, padT = 12, padB = 26;
  const w = Math.max(0, width - padL - padR);
  const h = height - padT - padB;
  const totals = labels.map((_, i) => (stacked ? series.reduce((s, x) => s + (x.values[i] || 0), 0) : Math.max(0, ...series.map((x) => x.values[i] || 0))));
  const scale = niceScale(Math.max(0, ...totals));
  const max = scale.max;
  const band = labels.length ? w / labels.length : 0;
  const barW = Math.max(2, Math.min(36, band - 2));
  const y = (v: number) => padT + h - (v / max) * h;
  const step = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(w / 64))));
  const tip: TipState | null = hover == null ? null : {
    x: padL + band * hover + band / 2, y: padT, title: labels[hover],
    lines: [
      ...series.map((s, si) => ({ label: s.label, value: format(s.values[hover] || 0), color: SERIES[si] })),
      ...(stacked && series.length > 1 ? [{ label: '合计', value: format(totals[hover]) }] : []),
    ],
  };
  return (
    <div ref={ref} className="relative select-none" style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={series.map((s) => s.label).join('、')} onMouseLeave={() => setHover(null)}>
          {scale.ticks.map((t) => (
            <g key={t}>
              <line x1={padL} x2={padL + w} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth={1} />
              <text x={padL - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill={AXIS_TEXT}>{format(t)}</text>
            </g>
          ))}
          {labels.map((l, i) => {
            const cx = padL + band * i + band / 2;
            let acc = 0;
            const segs = stacked ? series : [series[0]];
            return (
              <g key={l} onMouseEnter={() => setHover(i)}>
                <rect x={padL + band * i} y={padT} width={band} height={h} fill={hover === i ? '#F3F3F0' : 'transparent'} />
                {segs.map((s, si) => {
                  const v = s.values[i] || 0;
                  if (v <= 0) return null;
                  const y0 = y(acc);
                  acc += v;
                  const y1 = y(acc);
                  const top = si === segs.length - 1 || segs.slice(si + 1).every((x) => !(x.values[i] > 0));
                  const gap = si > 0 ? 2 : 0;
                  const hh = Math.max(1, y0 - y1 - gap);
                  return <Bar key={s.key} x={cx - barW / 2} y={y1} w={barW} h={hh} r={top ? Math.min(4, barW / 2) : 0} fill={SERIES[stacked ? si : 0]} />;
                })}
                {(i % step === 0 || i === labels.length - 1) && (
                  <text x={cx} y={height - 8} textAnchor="middle" fontSize={11} fill={AXIS_TEXT}>{isDays ? shortDay(l) : l}</text>
                )}
              </g>
            );
          })}
          <line x1={padL} x2={padL + w} y1={padT + h} y2={padT + h} stroke="#D5D6D3" strokeWidth={1} />
        </svg>
      )}
      <Tooltip tip={tip} width={width} />
    </div>
  );
};

/** 顶端圆角、底部平直的柱子 */
const Bar: React.FC<{ x: number; y: number; w: number; h: number; r: number; fill: string }> = ({ x, y, w, h, r, fill }) => {
  if (r <= 0 || h < r) return <rect x={x} y={y} width={w} height={h} fill={fill} />;
  const d = `M${x},${y + h} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x + w - r},${y} Q${x + w},${y} ${x + w},${y + r} L${x + w},${y + h} Z`;
  return <path d={d} fill={fill} />;
};

/** 横向条形（排名 / 漏斗 / 分布）：名称在左、条在中、数值在右，悬停显示占比 */
export const HBarList: React.FC<{
  items: { label: string; value: number; sub?: string; hint?: string }[];
  format?: (v: number) => string;
  max?: number;
  color?: string;
}> = ({ items, format = fmtNum, max, color = SERIES[0] }) => {
  const m = max ?? Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <p className="adm-meta py-6 text-center">暂无数据</p>;
  return (
    <ul className="space-y-2.5">
      {items.map((it) => (
        <li key={it.label} className="grid grid-cols-[7.5rem_1fr_auto] items-center gap-3 group" title={it.hint}>
          <span className="adm-body truncate">{it.label}</span>
          <span className="h-3 rounded-[3px] bg-[#F1F1EE] overflow-hidden">
            <span className="block h-full rounded-r-[4px]" style={{ width: `${Math.max(it.value > 0 ? 1.5 : 0, (it.value / m) * 100)}%`, background: color }} />
          </span>
          <span className="adm-body tabular-nums text-right min-w-[4.5rem]">
            {format(it.value)}
            {it.sub && <span className="adm-meta ml-1.5">{it.sub}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
};

/** 星期 × 小时热力图：单色由浅到深 */
export const HeatGrid: React.FC<{ grid: number[][]; rowLabels: string[] }> = ({ grid, rowLabels }) => {
  const [tip, setTip] = useState<{ r: number; c: number } | null>(null);
  const max = Math.max(1, ...grid.flat());
  const color = (v: number) => (v <= 0 ? '#F4F4F1' : SEQ[Math.min(SEQ.length - 1, Math.floor((v / max) * (SEQ.length - 1)))]);
  return (
    <div className="relative overflow-x-auto">
      <table className="border-separate" style={{ borderSpacing: 2 }}>
        <thead>
          <tr>
            <th />
            {Array.from({ length: 24 }, (_, h) => (
              <th key={h} className="adm-meta font-normal w-6 text-center">{h % 3 === 0 ? h : ''}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.map((row, r) => (
            <tr key={r}>
              <td className="adm-meta pr-2 whitespace-nowrap">{rowLabels[r]}</td>
              {row.map((v, c) => (
                <td key={c} onMouseEnter={() => setTip({ r, c })} onMouseLeave={() => setTip(null)}
                  className="w-6 h-6 rounded-[3px] cursor-default" style={{ background: color(v), outline: tip && tip.r === r && tip.c === c ? `2px solid ${INK}` : 'none' }}
                  aria-label={`${rowLabels[r]} ${c}点 ${v}`} />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex items-center justify-between mt-2">
        <span className="adm-meta">{tip ? `${rowLabels[tip.r]} ${tip.c}:00–${tip.c + 1}:00 · ${fmtNum(grid[tip.r][tip.c])}` : '把鼠标移到格子上看数值'}</span>
        <span className="inline-flex items-center gap-1 adm-meta">
          少
          {[0, 3, 6, 9, 12].map((i) => <span key={i} className="w-3 h-3 rounded-[2px]" style={{ background: SEQ[i] }} />)}
          多
        </span>
      </div>
    </div>
  );
};

/** 漏斗：每一步一根横条，右侧显示人数、占进入比例、相对上一步的转化 */
export const FunnelBars: React.FC<{
  steps: { key: string; label: string; users: number; ofFirst: number; ofPrev: number }[];
}> = ({ steps }) => {
  const first = Math.max(1, steps[0]?.users || 0);
  return (
    <ol className="space-y-1">
      {steps.map((s, i) => (
        <li key={s.key} className="grid grid-cols-[6.5rem_1fr_9rem] items-center gap-3 py-1">
          <span className="adm-body">{s.label}</span>
          <span className="relative h-7 rounded-[3px] bg-[#F1F1EE] overflow-hidden">
            <span className="absolute inset-y-0 left-0 rounded-r-[4px]" style={{ width: `${(s.users / first) * 100}%`, background: SERIES[0] }} />
            <span className="absolute inset-y-0 left-2 flex items-center adm-body font-medium tabular-nums" style={{ color: s.users / first > 0.18 ? '#fff' : INK }}>
              {fmtNum(s.users)}
            </span>
          </span>
          <span className="adm-meta tabular-nums text-right">
            占进入 {(s.ofFirst * 100).toFixed(1)}%
            {i > 0 && <span className="block">较上一步 {(s.ofPrev * 100).toFixed(0)}%</span>}
          </span>
        </li>
      ))}
    </ol>
  );
};

export function useDaysTable(days: string[], series: Series[], format: (v: number) => string = fmtNum) {
  return useMemo(() => ({
    head: ['日期', ...series.map((s) => s.label)],
    rows: days.map((d, i) => [d, ...series.map((s) => format(s.values[i] || 0))]),
  }), [days, series, format]);
}
