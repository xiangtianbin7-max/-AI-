import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { queryWxpayOrder } from '../services/api';
import type { RechargeResult } from '../services/store';
import { motion, AnimatePresence } from 'motion/react';
import { CheckCircle2, ShieldCheck, X, ChevronRight, Fingerprint, Loader2 } from 'lucide-react';
import confetti from 'canvas-confetti';
import { OrderPackage } from '../types';

interface WeChatPayModalProps {
  isOpen: boolean;
  pkg: OrderPackage | null;
  onClose: () => void;
  /** 真实发起支付：小程序拉起 wx.requestPayment；网页返回扫码支付二维码，或要求先扫码登录 / 去小程序买。 */
  onConfirm: (pkg: OrderPackage) => Promise<RechargeResult>;
  /** 支付成功（已到账）后关闭弹窗 */
  onPaid: () => void;
}

export const WeChatPayModal: React.FC<WeChatPayModalProps> = ({
  isOpen,
  pkg,
  onClose,
  onConfirm,
  onPaid,
}) => {
  const [payState, setPayState] = useState<'confirm' | 'paying' | 'redirecting' | 'qr' | 'miniapp' | 'success'>('confirm');
  const [errorMsg, setErrorMsg] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [qrExpired, setQrExpired] = useState(false);
  const pollRef = useRef<number | null>(null);

  const stopPolling = () => {
    if (pollRef.current !== null) window.clearInterval(pollRef.current);
    pollRef.current = null;
  };
  // 关掉弹窗 / 卸载时停止查单，并回到确认页
  useEffect(() => {
    if (!isOpen) {
      stopPolling();
      setPayState('confirm');
      setQrDataUrl('');
      setQrExpired(false);
    }
    return stopPolling;
  }, [isOpen]);

  if (!isOpen || !pkg) return null;

  const celebrate = () => {
    setPayState('success');
    try {
      confetti({ particleCount: 80, spread: 70, origin: { y: 0.6 }, colors: ['#07c160', '#10b981', '#34d399', '#f59e0b'] });
    } catch {
      // ignore
    }
    setTimeout(() => {
      onPaid();
      setPayState('confirm');
    }, 1400);
  };

  /** 扫码支付：显示二维码，每 2.5 秒向服务端查一次单；30 分钟后二维码过期 */
  const showQr = async (codeUrl: string, outTradeNo: string) => {
    try {
      setQrDataUrl(await QRCode.toDataURL(codeUrl, { width: 440, margin: 1, errorCorrectionLevel: 'M' }));
    } catch {
      setPayState('miniapp');
      return;
    }
    setQrExpired(false);
    setPayState('qr');
    stopPolling();
    const startedAt = Date.now();
    pollRef.current = window.setInterval(async () => {
      if (Date.now() - startedAt > 30 * 60 * 1000) {
        stopPolling();
        setQrExpired(true);
        return;
      }
      try {
        const r = await queryWxpayOrder(outTradeNo);
        if (r.paid) {
          stopPolling();
          celebrate();
        }
      } catch {
        // 网络抖动：下一轮再查
      }
    }, 2500);
  };

  const handleStartPay = async () => {
    setErrorMsg('');
    setPayState('paying');
    let result: RechargeResult;
    let failureMessage = '';
    try {
      result = await onConfirm(pkg);
    } catch (e) {
      result = 'failed';
      failureMessage = e instanceof Error ? e.message : '支付发起失败';
    }
    if (typeof result === 'object' && result.kind === 'qr') {
      await showQr(result.codeUrl, result.outTradeNo);
    } else if (result === 'need_login') {
      // 网页先扫码登录：关掉付款框，登录框由页面打开
      setPayState('confirm');
      onClose();
    } else if (result === 'use_miniapp') {
      setPayState('miniapp');
    } else if (result === 'paid') {
      celebrate();
    } else if (result === 'redirected') {
      // 网页 H5 支付：正在跳转微信收银台，页面即将卸载，这里只展示过渡态
      setPayState('redirecting');
    } else {
      // 取消 / 失败：留在确认页，允许重试
      setPayState('confirm');
      setErrorMsg(failureMessage || '支付未完成，请重试');
    }
  };

  const amountYuan = (pkg.amountFen / 100).toFixed(2);

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => payState !== 'paying' && onClose()}
          className="absolute inset-0 bg-black/60 backdrop-blur-xs"
        />

        {/* WeChat Pay Dialog */}
        <motion.div
          initial={{ y: '100%' }}
          animate={{ y: 0 }}
          exit={{ y: '100%' }}
          transition={{ type: 'spring', damping: 26, stiffness: 280 }}
          className="relative w-full max-w-sm bg-white rounded-t-3xl sm:rounded-3xl shadow-[0_20px_50px_rgba(0,0,0,0.15)] overflow-hidden z-10 text-[#2D3436] border border-[#EEECE6]"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-5 pt-4 pb-2 border-b border-[#F0EFEA]">
            <button
              aria-label="关闭"
              onClick={onClose}
              disabled={payState === 'paying' || payState === 'redirecting'}
              className="p-1.5 -ml-1 text-[#B2BEC3] hover:text-[#2D3436] rounded-full hover:bg-[#F0EFEC] transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-1.5 font-medium text-sm text-[#2D3436]">
              <span className="w-2.5 h-2.5 rounded-full bg-[#1A1A1A] inline-block" />
              微信支付
            </div>
            <div className="w-6" />
          </div>

          <div className="p-6">
            {payState === 'confirm' && (
              <div className="flex flex-col items-center">
                <span className="text-xs text-[#636E72] font-medium tracking-wide">
                  哼两句成歌 · {pkg.title}
                </span>

                {/* Amount */}
                <div className="mt-3 flex items-baseline gap-1 text-[#2D3436]">
                  <span className="text-2xl font-light">¥</span>
                  <span className="text-4xl font-semibold tracking-tight">{amountYuan}</span>
                </div>

                <div className="mt-1 text-xs px-3 py-0.5 rounded-full bg-[#F0EFEC] text-[#2D3436] font-medium border border-[#EEECE6]">
                  获得 {pkg.credits} 次 AI 完整成歌创作额度
                </div>

                {/* Pay Details Card */}
                <div className="w-full mt-6 bg-[#FDFCFB] rounded-2xl p-4 space-y-3 text-xs border border-[#EEECE6]">
                  <div className="flex justify-between items-center text-[#636E72]">
                    <span>商品说明</span>
                    <span className="text-[#2D3436] font-medium">{pkg.credits} 次创作额度（长期有效）</span>
                  </div>
                  <div className="flex justify-between items-center text-[#636E72]">
                    <span>支付方式</span>
                    <div className="flex items-center gap-1 text-[#2D3436] font-medium">
                      <span>微信零钱 / 银行卡</span>
                      <ChevronRight className="w-3.5 h-3.5 text-[#B2BEC3]" />
                    </div>
                  </div>
                  <div className="flex justify-between items-center text-[#636E72]">
                    <span>服务保障</span>
                    <span className="text-[#00B894] font-medium flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      失败全额退额度
                    </span>
                  </div>
                </div>

                {/* Pay Action Button */}
                <button
                  id="btn-wechat-pay-submit"
                  onClick={handleStartPay}
                  className="w-full mt-6 py-3.5 px-6 rounded-2xl bg-[#1A1A1A] hover:bg-black active:scale-[0.98] text-white font-medium text-base shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Fingerprint className="w-5 h-5 opacity-90 text-[#00B894]" />
                  确认支付 ¥{amountYuan}
                </button>

                <p className="mt-3 text-[11px] text-[#B2BEC3] text-center">
                  微信安全支付 · 支付成功即时到账 · 幂等校验保障
                </p>
                {errorMsg && (
                  <p className="mt-2 text-[11px] text-[#FF2D55] text-center">{errorMsg}</p>
                )}
              </div>
            )}

            {payState === 'paying' && (
              <div className="py-10 flex flex-col items-center justify-center">
                <Loader2 className="w-12 h-12 text-[#1A1A1A] animate-spin" />
                <p className="mt-4 text-sm font-medium text-[#2D3436]">正在与微信支付安全连接...</p>
                <p className="mt-1 text-xs text-[#B2BEC3]">请稍候，正在验证订单幂等状态</p>
              </div>
            )}

            {payState === 'qr' && (
              <div className="flex flex-col items-center text-center">
                <span className="text-xs text-[#636E72] font-medium">哼两句成歌 · {pkg.title} · ¥{amountYuan}</span>
                <div className="relative mt-4 w-56 h-56 rounded-2xl border border-[#EEECE6] bg-white p-2">
                  {qrDataUrl && <img src={qrDataUrl} alt="微信扫码支付二维码" className={`w-full h-full ${qrExpired ? 'opacity-20' : ''}`} />}
                  {qrExpired && (
                    <button onClick={() => { setPayState('confirm'); setQrDataUrl(''); }} className="absolute inset-0 m-auto h-10 w-32 rounded-full bg-[#1A1A1A] text-white text-sm cursor-pointer">二维码已过期，重新获取</button>
                  )}
                </div>
                <p className="mt-4 text-sm font-medium text-[#2D3436]">打开手机微信，扫一扫付款</p>
                <p className="mt-1 text-xs text-[#636E72]">付完这里会自动到账，次数和小程序是同一个账号</p>
                <p className="mt-3 flex items-center gap-1.5 text-[11px] text-[#B2BEC3]"><Loader2 className="w-3 h-3 animate-spin" />正在等待付款</p>
              </div>
            )}

            {payState === 'miniapp' && (
              <div className="flex flex-col items-center text-center">
                <p className="text-sm font-medium text-[#2D3436]">请到小程序里购买</p>
                <div className="mt-4 w-48 h-48 rounded-2xl border border-[#EEECE6] bg-white p-2">
                  <img src="/api/v1/miniprogram/code" alt="哼两句成歌小程序码" className="w-full h-full object-contain" />
                </div>
                <p className="mt-4 text-xs text-[#636E72] leading-relaxed">用手机微信扫码打开小程序，在「我的 · 创作额度」里购买。<br />网页和小程序是同一个账号，买完刷新这个页面就能看到次数。</p>
                <p className="mt-2 text-[11px] text-[#B2BEC3]">扫不了码时，在微信里搜索「哼两句成歌」</p>
              </div>
            )}

            {payState === 'redirecting' && (
              <div className="py-10 flex flex-col items-center justify-center">
                <Loader2 className="w-12 h-12 text-[#1A1A1A] animate-spin" />
                <p className="mt-4 text-sm font-medium text-[#2D3436]">正在跳转微信支付...</p>
                <p className="mt-1 text-xs text-[#B2BEC3]">将在微信收银台完成支付，完成后自动返回</p>
              </div>
            )}

            {payState === 'success' && (
              <motion.div
                initial={{ scale: 0.9, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                className="py-8 flex flex-col items-center justify-center text-center"
              >
                <div className="w-14 h-14 rounded-full bg-[#F0EFEC] text-[#00B894] flex items-center justify-center mb-3">
                  <CheckCircle2 className="w-9 h-9" />
                </div>
                <h4 className="text-lg font-semibold text-[#2D3436]">支付成功</h4>
                <p className="mt-1 text-xs text-[#636E72]">已到账 {pkg.credits} 次创作额度，立即开启创作！</p>
              </motion.div>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
