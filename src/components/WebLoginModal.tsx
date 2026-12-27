/**
 * 网页扫码登录弹窗：显示小程序码，手机微信扫码并确认后，网页和手机变成同一个账号。
 */
import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, Smartphone, X, Check } from 'lucide-react';
import { createWebLoginTicket, pollWebLogin, type WebLoginTicket, type WebLoginStatus } from '../services/webLogin';
import { track } from '../services/track';

interface Props {
  open: boolean;
  onClose: () => void;
  /** 登录成功：调用方负责同步作品和额度 */
  onLinked: () => void | Promise<void>;
  /** 为什么弹出来：generate = 点了生成，buy = 点了购买；不传就是用户自己点的登录 */
  reason?: string;
}

const COPY: Record<WebLoginStatus | 'loading', { title: string; body: string }> = {
  loading: { title: '正在生成登录码', body: '' },
  pending: { title: '用手机微信扫一扫', body: '扫码后在小程序里点「确认登录」' },
  scanned: { title: '已扫码', body: '请在手机上点「确认登录」' },
  confirmed: { title: '已联通', body: '正在同步你在手机上做的歌…' },
  rejected: { title: '手机上取消了登录', body: '如需登录，请刷新登录码再扫一次' },
  expired: { title: '登录码已过期', body: '登录码 5 分钟有效，请刷新' },
  error: { title: '登录码暂时生成不了', body: '请稍后再试；也可以先在手机上用小程序创作' },
};

export const WebLoginModal: React.FC<Props> = ({ open, onClose, onLinked, reason }) => {
  const [ticket, setTicket] = useState<WebLoginTicket | null>(null);
  const [status, setStatus] = useState<WebLoginStatus | 'loading'>('loading');
  const [imgFailed, setImgFailed] = useState(false);
  const pollRef = useRef<number | undefined>(undefined);

  const stop = () => { if (pollRef.current) window.clearInterval(pollRef.current); pollRef.current = undefined; };

  const start = async () => {
    stop();
    setStatus('loading'); setImgFailed(false); setTicket(null);
    try {
      const t = await createWebLoginTicket();
      setTicket(t); setStatus('pending');
      track('web_login', { step: 'show_code' });
      pollRef.current = window.setInterval(async () => {
        try {
          const r = await pollWebLogin(t);
          if (r.status === 'pending') return;
          setStatus(r.status);
          if (r.status !== 'scanned') stop();
          if (r.status === 'confirmed') {
            track('web_login', { step: 'confirmed' });
            await onLinked();
            window.setTimeout(onClose, 900);
          }
        } catch { /* 网络抖动，下次再问 */ }
      }, 2000);
    } catch {
      setStatus('error');
    }
  };

  useEffect(() => {
    if (open) void start();
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const c = COPY[imgFailed ? 'error' : status];
  const showCode = ticket && !imgFailed && (status === 'pending' || status === 'scanned');

  return (
    <div className="fixed inset-0 z-[80] bg-black/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="web-login-title" onClick={onClose}>
      <div className="w-full max-w-sm rounded-2xl bg-[#181B1E] border border-[#2E3339] p-6 text-[#ECEFF1]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <div>
            <h3 id="web-login-title" className="text-[15px] font-semibold">{reason === 'generate' ? '扫码登录后就能生成' : reason === 'buy' ? '扫码登录后再购买' : '和手机账号联通'}</h3>
            <p className="text-[12px] text-[#8C939E] mt-1">{reason === 'buy' ? '次数记在你的微信账号上，网页和小程序通用，清缓存也不会丢' : reason === 'generate' ? '用手机微信扫一扫，和小程序是同一个账号：次数、作品都通用' : '联通后，手机上做的歌在这里也能听、能下载，额度也通用'}</p>
          </div>
          <button onClick={onClose} className="p-1 rounded-md text-[#8C939E] hover:text-white cursor-pointer" aria-label="关闭"><X className="w-4 h-4" /></button>
        </div>

        <div className="mt-5 mx-auto w-52 h-52 rounded-xl bg-white grid place-items-center overflow-hidden relative">
          {showCode && (
            <img src={ticket.qrcodeUrl} alt="小程序登录码" className={`w-full h-full object-contain ${status === 'scanned' ? 'opacity-20' : ''}`} onError={() => { setImgFailed(true); stop(); }} />
          )}
          {status === 'scanned' && !imgFailed && <Smartphone className="w-10 h-10 text-[#16181B] absolute" aria-hidden />}
          {status === 'confirmed' && <Check className="w-12 h-12 text-[#16181B]" aria-hidden />}
          {status === 'loading' && <RefreshCw className="w-6 h-6 text-[#8A9096] animate-spin" aria-hidden />}
          {(imgFailed || status === 'expired' || status === 'rejected' || status === 'error') && (
            <button onClick={() => void start()} className="flex flex-col items-center gap-2 text-[#16181B] text-[13px] cursor-pointer">
              <RefreshCw className="w-6 h-6" />刷新登录码
            </button>
          )}
        </div>

        <div className="mt-4 text-center" aria-live="polite">
          <p className="text-[14px] font-medium">{c.title}</p>
          {c.body && <p className="text-[12px] text-[#8C939E] mt-1">{c.body}</p>}
        </div>
        <p className="mt-5 pt-4 border-t border-[#2A2F35] text-[11px] leading-relaxed text-[#6C7582]">
          只用于登录这个网页，不会获取你的微信好友、手机号等信息。在公共电脑上用完请点「退出」。
        </p>
      </div>
    </div>
  );
};
