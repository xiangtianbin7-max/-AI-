/**
 * 管理后台共享 UI 原语
 *
 * 设计语言：左侧深色 slate 侧边栏 + 右侧浅色内容区（瓷白 #FDFCFB），
 * 圆角卡片 + 薄荷绿(#00B894)/墨黑(#1A1A1A)点缀。与小程序端的「干净极简」体系呼应，
 * 但作为桌面运维工具独立成一套，不套进微信模拟器手机框。
 */
import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';

type Tone = 'neutral' | 'mint' | 'red' | 'amber' | 'blue' | 'slate';

const toneClass: Record<Tone, string> = {
  neutral: 'bg-slate-100 text-slate-600',
  mint: 'bg-emerald-50 text-emerald-700',
  red: 'bg-red-50 text-red-700',
  amber: 'bg-amber-50 text-amber-700',
  blue: 'bg-sky-50 text-sky-700',
  slate: 'bg-slate-800 text-slate-100',
};

export const Panel: React.FC<{
  title?: React.ReactNode;
  desc?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}> = ({ title, desc, right, children, className = '' }) => (
  <section className={`bg-white rounded-2xl border border-[#EEECE6] shadow-[0_20px_50px_rgba(0,0,0,0.03)] ${className}`}>
    {(title || right) && (
      <header className="flex items-center justify-between px-5 py-4 border-b border-[#F0EFEA]">
        <div>
          {title && <h3 className="text-sm font-semibold text-[#2D3436]">{title}</h3>}
          {desc && <p className="text-xs text-[#636E72] mt-0.5">{desc}</p>}
        </div>
        {right}
      </header>
    )}
    <div className="p-5">{children}</div>
  </section>
);

export const StatCard: React.FC<{
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: Tone;
}> = ({ label, value, sub, tone = 'neutral' }) => (
  <div className="bg-white rounded-2xl border border-[#EEECE6] p-4 shadow-[0_20px_50px_rgba(0,0,0,0.02)]">
    <div className="text-xs text-[#636E72]">{label}</div>
    <div className="mt-1 text-2xl font-semibold text-[#2D3436] tracking-tight">{value}</div>
    {sub && <div className={`mt-1 text-xs ${tone === 'red' ? 'text-red-600' : 'text-[#B2BEC3]'}`}>{sub}</div>}
  </div>
);

export const Badge: React.FC<{ tone?: Tone; children: React.ReactNode; title?: string }> = ({
  tone = 'neutral',
  children,
  title,
}) => (
  <span
    title={title}
    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium ${toneClass[tone]}`}
  >
    {children}
  </span>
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
  const tones: Record<string, string> = {
    dark: 'bg-[#1A1A1A] hover:bg-black text-white',
    mint: 'bg-[#00B894] hover:bg-[#00a884] text-white',
    red: 'bg-red-600 hover:bg-red-700 text-white',
    amber: 'bg-amber-500 hover:bg-amber-600 text-white',
    ghost: 'bg-white border border-[#EEECE6] text-[#2D3436] hover:border-[#1A1A1A]',
  };
  return (
    <button
      type={type}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`px-3.5 py-2 rounded-xl text-xs font-medium transition-all active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${tones[tone]} ${className}`}
    >
      {children}
    </button>
  );
};

export const Field: React.FC<{ label: string; children: React.ReactNode; hint?: React.ReactNode }> = ({
  label,
  children,
  hint,
}) => (
  <label className="flex flex-col gap-1">
    <span className="text-xs text-[#636E72] font-medium">{label}</span>
    {children}
    {hint && <span className="text-[11px] text-[#B2BEC3]">{hint}</span>}
  </label>
);

export const Input: React.FC<React.InputHTMLAttributes<HTMLInputElement>> = (props) => (
  <input
    {...props}
    className={`px-3 py-2 rounded-xl border border-[#EEECE6] bg-white text-sm text-[#2D3436] outline-none focus:border-[#1A1A1A] placeholder:text-[#B2BEC3] ${
      props.className || ''
    }`}
  />
);

export const Select: React.FC<React.SelectHTMLAttributes<HTMLSelectElement>> = (props) => (
  <select
    {...props}
    className={`px-3 py-2 rounded-xl border border-[#EEECE6] bg-white text-sm text-[#2D3436] outline-none focus:border-[#1A1A1A] ${
      props.className || ''
    }`}
  />
);

export interface Column<T> {
  key: string;
  label: string;
  render?: (row: T) => React.ReactNode;
  className?: string;
}

export function Table<T extends Record<string, unknown>>({
  columns,
  rows,
  rowKey,
  emptyText = '暂无数据',
}: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T, i: number) => string;
  emptyText?: string;
}) {
  if (!rows.length) {
    return <div className="text-center text-xs text-[#B2BEC3] py-8">{emptyText}</div>;
  }
  return (
    <div className="overflow-x-auto -mx-1">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-[#B2BEC3] text-left">
            {columns.map((c) => (
              <th key={c.key} className={`px-3 py-2 font-medium whitespace-nowrap ${c.className || ''}`}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={rowKey(row, i)} className="border-t border-[#F0EFEA] hover:bg-[#FDFCFB]">
              {columns.map((c) => (
                <td key={c.key} className={`px-3 py-2 text-[#2D3436] align-top ${c.className || ''}`}>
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
  <div className="flex items-center gap-2 text-[#B2BEC3] text-sm py-10 justify-center">
    <Loader2 className="w-4 h-4 animate-spin" />
    <span>{text}</span>
  </div>
);

export const ErrorBox: React.FC<{ error: string | null; onRetry?: () => void }> = ({ error, onRetry }) => {
  if (!error) return null;
  return (
    <div className="flex items-center justify-between gap-3 bg-red-50 border border-red-100 text-red-700 rounded-xl px-4 py-3 text-xs">
      <span className="flex-1">{error}</span>
      {onRetry && (
        <button onClick={onRetry} className="underline font-medium shrink-0 cursor-pointer">
          重试
        </button>
      )}
    </div>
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
  const [state, setState] = useState<{ data: T | null; loading: boolean; error: string | null }>({
    data: null,
    loading: true,
    error: null,
  });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fnRef
      .current()
      .then((d) => {
        if (active) setState({ data: d, loading: false, error: null });
      })
      .catch((e: unknown) => {
        if (active)
          setState({ data: null, loading: false, error: (e as Error)?.message || String(e) });
      });
    return () => {
      active = false;
    };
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
  return `¥${(fen / 100).toFixed(2)}`;
}

/** 时间戳转本地可读 */
export function fmtTime(s: string | number | undefined | null): string {
  if (!s) return '—';
  const d = new Date(typeof s === 'number' ? s : s);
  if (isNaN(d.getTime())) return String(s);
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}
