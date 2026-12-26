/**
 * 管理后台共享 UI 原语（2026-12-25 重构）
 *
 * 设计语言：纸白底 + 白卡片 + 墨黑文字，界面不用彩色；彩色只给图表数据，状态色只给告警。
 * 字号四档（12 / 13 / 14 / 26），见 admin.css。旧页面（资产运维、接口注册表）沿用同名组件，自动换上新样式。
 */
import React, { useEffect, useRef, useState } from 'react';
import { AlertOctagon, AlertTriangle, Info, Loader2, ArrowUpRight, ArrowDownRight, X } from 'lucide-react';

type Tone = 'neutral' | 'mint' | 'red' | 'amber' | 'blue' | 'slate';

// 旧 tone 名保留兼容，但一律收敛成克制的中性标签；只有「严重」保留一点红
const toneClass: Record<Tone, string> = {
  neutral: 'adm-tag',
  mint: 'adm-tag',
  red: 'adm-tag text-[#B42828] bg-[#FBEDED]',
  amber: 'adm-tag text-[#8A6210] bg-[#FAF3E3]',
  blue: 'adm-tag adm-tag--line',
  slate: 'adm-tag adm-tag--ink',
};

export const Panel: React.FC<{
  title?: React.ReactNode;
  desc?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  flush?: boolean;
}> = ({ title, desc, right, children, className = '', flush = false }) => (
  <section className={`adm-panel ${className}`}>
    {(title || right) && (
      <header className="flex items-start justify-between gap-3 px-5 pt-4 pb-3">
        <div className="min-w-0">
          {title && <h3 className="adm-h3 flex items-center gap-2">{title}</h3>}
          {desc && <p className="adm-meta mt-0.5">{desc}</p>}
        </div>
        {right && <div className="shrink-0 flex items-center gap-2">{right}</div>}
      </header>
    )}
    <div className={flush ? '' : 'px-5 pb-5'}>{children}</div>
  </section>
);

/** 旧版统计卡（资产页等仍在用） */
export const StatCard: React.FC<{ label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: Tone }> = ({ label, value, sub, tone }) => (
  <div className="adm-panel px-4 py-3.5">
    <div className="adm-meta">{label}</div>
    <div className="adm-kpi mt-1.5">{value}</div>
    {sub && <div className={`adm-meta mt-1 ${tone === 'red' ? '!text-[#B42828]' : ''}`}>{sub}</div>}
  </div>
);

/** 核心指标卡：数值 + 与上一周期对比 */
export const Kpi: React.FC<{
  label: string;
  value: React.ReactNode;
  change?: number | null;
  sub?: React.ReactNode;
  hint?: string;
  invert?: boolean; // 成本类：涨了不是好事（只影响箭头旁的文字，不用颜色）
}> = ({ label, value, change, sub, hint }) => (
  <div className="adm-panel px-4 py-3.5 min-w-0" title={hint}>
    <div className="adm-meta truncate">{label}</div>
    <div className="adm-kpi mt-1.5 truncate">{value}</div>
    <div className="adm-meta mt-1 flex items-center gap-1.5 min-h-[18px]">
      {change != null && Number.isFinite(change) && (
        <span className="inline-flex items-center text-[#5F656B]">
          {change >= 0 ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
          {Math.abs(change * 100).toFixed(change !== 0 && Math.abs(change) < 0.1 ? 1 : 0)}%
        </span>
      )}
      {change === null && <span className="text-[#5F656B]">新增</span>}
      {sub && <span className="truncate">{sub}</span>}
    </div>
  </div>
);

export const Badge: React.FC<{ tone?: Tone; children: React.ReactNode; title?: string }> = ({ tone = 'neutral', children, title }) => (
  <span title={title} className={toneClass[tone]}>{children}</span>
);

export const Button: React.FC<{
  children: React.ReactNode;
  onClick?: () => void;
  tone?: 'dark' | 'mint' | 'red' | 'ghost' | 'amber';
  disabled?: boolean;
  type?: 'button' | 'submit';
  className?: string;
  title?: string;
}> = ({ children, onClick, tone = 'dark', disabled, type = 'button', className = '', title }) => {
  const cls = tone === 'red' ? 'adm-btn--danger' : tone === 'dark' ? 'adm-btn--dark' : 'adm-btn--ghost';
  return (
    <button type={type} title={title} disabled={disabled} onClick={onClick} className={`adm-btn ${cls} ${className}`}>
      {children}
    </button>
  );
};

export const Field: React.FC<{ label: string; children: React.ReactNode; hint?: React.ReactNode }> = ({ label, children, hint }) => (
  <label className="flex flex-col gap-1">
    <span className="adm-meta !text-[#5F656B]">{label}</span>
    {children}
    {hint && <span className="adm-meta">{hint}</span>}
  </label>
);

export const Input: React.FC<React.InputHTMLAttributes<HTMLInputElement>> = (props) => (
  <input {...props} className={`adm-input ${props.className || ''}`} />
);

export const Select: React.FC<React.SelectHTMLAttributes<HTMLSelectElement>> = (props) => (
  <select {...props} className={`adm-select ${props.className || ''}`} />
);

export interface Column<T> {
  key: string;
  label: string;
  render?: (row: T) => React.ReactNode;
  className?: string;
  num?: boolean;
}

export function Table<T extends Record<string, unknown>>({
  columns,
  rows,
  rowKey,
  emptyText = '暂无数据',
  onRowClick,
}: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T, i: number) => string;
  emptyText?: string;
  onRowClick?: (row: T) => void;
}) {
  if (!rows.length) return <div className="text-center adm-meta py-8">{emptyText}</div>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full adm-table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={`${c.num ? 'num' : ''} ${c.className || ''}`}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={rowKey(row, i)} className={onRowClick ? 'clickable' : ''} onClick={onRowClick ? () => onRowClick(row) : undefined}>
              {columns.map((c) => (
                <td key={c.key} className={`${c.num ? 'num' : ''} ${c.className || ''}`}>
                  {c.render ? c.render(row) : String(row[c.key] ?? '')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const Spinner: React.FC<{ text?: string }> = ({ text = '加载中…' }) => (
  <div className="flex items-center gap-2 adm-meta py-10 justify-center">
    <Loader2 className="w-4 h-4 animate-spin" />
    <span>{text}</span>
  </div>
);

export const ErrorBox: React.FC<{ error: string | null; onRetry?: () => void }> = ({ error, onRetry }) => {
  if (!error) return null;
  return (
    <Notice level="serious" action={onRetry ? <button onClick={onRetry} className="underline cursor-pointer">重试</button> : undefined}>
      {error}
    </Notice>
  );
};

/** 告警 / 提示条：状态色一定配图标 + 文字 */
export const Notice: React.FC<{ level?: 'info' | 'warning' | 'serious'; children: React.ReactNode; action?: React.ReactNode }> = ({ level = 'info', children, action }) => {
  const Icon = level === 'serious' ? AlertOctagon : level === 'warning' ? AlertTriangle : Info;
  const color = level === 'serious' ? 'text-[#B42828]' : level === 'warning' ? 'text-[#8A6210]' : 'text-[#5F656B]';
  const label = level === 'serious' ? '需处理' : level === 'warning' ? '注意' : '说明';
  return (
    <div className="adm-panel flex items-start gap-2.5 px-4 py-3">
      <Icon className={`w-4 h-4 mt-px shrink-0 ${color}`} aria-hidden />
      <span className={`adm-body font-medium shrink-0 ${color}`}>{label}</span>
      <span className="adm-body flex-1">{children}</span>
      {action && <span className="adm-meta shrink-0">{action}</span>}
    </div>
  );
};

/** 时间范围切换 */
export const RangeTabs: React.FC<{ value: number; onChange: (v: number) => void; options?: number[] }> = ({ value, onChange, options = [7, 30, 90] }) => (
  <div className="adm-seg" role="tablist" aria-label="时间范围">
    {options.map((d) => (
      <button key={d} role="tab" aria-selected={value === d} className={value === d ? 'on' : ''} onClick={() => onChange(d)}>
        近 {d} 天
      </button>
    ))}
  </div>
);

export const Drawer: React.FC<{ open: boolean; onClose: () => void; title: React.ReactNode; children: React.ReactNode }> = ({ open, onClose, title, children }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <>
      <div className="adm-drawer-mask" onClick={onClose} />
      <aside className="adm-drawer" role="dialog" aria-modal="true">
        <header className="sticky top-0 bg-white flex items-center justify-between px-6 py-4 border-b border-[#EFEEEA] z-10">
          <div className="adm-h3">{title}</div>
          <button onClick={onClose} className="adm-btn adm-btn--ghost !h-8 !px-2" aria-label="关闭"><X className="w-4 h-4" /></button>
        </header>
        <div className="px-6 py-5 space-y-5">{children}</div>
      </aside>
    </>
  );
};

/**
 * 数据请求 Hook：带 loading/error/reload。deps 变化或 reload 触发重新拉取。
 * 用 ref 持有最新 fn，避免 fn 每次渲染都变导致无限重拉。
 */
export function useApi<T>(fn: () => Promise<T>, deps: unknown[] = []): {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
} {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const [state, setState] = useState<{ data: T | null; loading: boolean; error: string | null }>({ data: null, loading: true, error: null });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fnRef
      .current()
      .then((d) => { if (active) setState({ data: d, loading: false, error: null }); })
      .catch((e: unknown) => { if (active) setState({ data: null, loading: false, error: (e as Error)?.message || String(e) }); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  return { ...state, reload: () => setTick((t) => t + 1) };
}

/** 把字节数转成友好 MB/GB */
export function fmtBytes(n: number | undefined | null): string {
  if (n == null || isNaN(n)) return '—';
  const mb = n / 1048576;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

/** 分转元 */
export function fmtYuan(fen: number | undefined | null): string {
  if (fen == null || isNaN(fen)) return '—';
  return `¥${(fen / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** 比例转百分比 */
export function fmtPct(v: number | undefined | null, digits = 1): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(digits)}%`;
}

/** 毫秒转「x 秒 / x 分 y 秒」 */
export function fmtDur(ms: number | undefined | null): string {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return '—';
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)} 秒`;
  const m = Math.floor(s / 60);
  return `${m} 分 ${Math.round(s - m * 60)} 秒`;
}

/** 时间戳转本地可读 */
export function fmtTime(s: string | number | undefined | null): string {
  if (!s) return '—';
  const d = new Date(typeof s === 'number' ? s : s);
  if (isNaN(d.getTime())) return String(s);
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function fmtDate(s: string | number | undefined | null): string {
  if (!s) return '—';
  const d = new Date(typeof s === 'number' ? s : s);
  if (isNaN(d.getTime())) return String(s);
  return d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
}
