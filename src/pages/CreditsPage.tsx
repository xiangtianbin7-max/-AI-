import React from 'react';
import { motion } from 'motion/react';
import {
  Sparkles,
  ShieldCheck,
  Zap,
  CheckCircle2,
  Clock,
  HelpCircle,
  CreditCard,
  Ban,
  ArrowRight,
} from 'lucide-react';
import { appStore, ORDER_PACKAGES } from '../services/store';
import { OrderPackage, PageRoute } from '../types';

interface CreditsPageProps {
  onNavigate: (route: PageRoute) => void;
  onSelectPackageToPay: (pkg: OrderPackage) => void;
}

export const CreditsPage: React.FC<CreditsPageProps> = ({
  onNavigate,
  onSelectPackageToPay,
}) => {
  const creditAccount = appStore.getCreditAccount();
  const ledger = appStore.getLedger();
  const { count: remainingCount, isTrialAvailable } = appStore.getRemainingGenerations();

  return (
    <div className="flex-1 flex flex-col p-5 pb-8 overflow-y-auto">
      {/* Top Credit Card Box */}
      <div className="relative overflow-hidden rounded-3xl bg-[#1A1A1A] text-white p-6 shadow-[0_20px_50px_rgba(0,0,0,0.15)] mb-5 border border-[#2D3436]">
        <div className="flex justify-between items-start">
          <div>
            <div className="flex items-center gap-1.5 text-xs text-[#B2BEC3] font-medium">
              <Sparkles className="w-3.5 h-3.5 text-[#00B894]" />
              <span>首次免费</span>
            </div>
            <div className="mt-2 flex items-baseline gap-1">
              <span className="text-4xl font-light tracking-tight text-white">{remainingCount}</span>
              <span className="text-xs text-[#B2BEC3]">次</span>
            </div>
          </div>

          <div className="text-right">
            <span className="text-[10px] px-2.5 py-1 rounded-full bg-white/10 text-[#FDFCFB] font-medium border border-white/10">
              {isTrialAvailable ? '包含首次免费 1 次' : '已累计创作 ' + creditAccount.totalGenerated + ' 首'}
            </span>
          </div>
        </div>

        {/* Benefits bar */}
        <div className="mt-5 pt-4 border-t border-white/10 grid grid-cols-3 gap-2 text-[10px] text-[#B2BEC3] text-center">
          <div className="flex flex-col items-center gap-1">
            <Clock className="w-3.5 h-3.5 text-[#00B894]" />
            <span>次数永久有效</span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-[#00B894]" />
            <span>失败自动退回</span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <Ban className="w-3.5 h-3.5 text-[#00B894]" />
            <span>无任何广告打扰</span>
          </div>
        </div>
      </div>

      {/* Package Selection Section */}
      <div className="mb-5">
        <div className="flex items-center justify-between mb-3 px-1">
          <h3 className="font-semibold text-sm text-[#2D3436] flex items-center gap-1.5">
            <Zap className="w-4 h-4 text-[#00B894]" />
            按需选择次数包（无强制订阅）
          </h3>
          <span className="text-[11px] text-[#B2BEC3]">支持微信支付</span>
        </div>

        <div className="space-y-3.5">
          {ORDER_PACKAGES.map((pkg) => {
            const isSpotlight = pkg.isRecommended;
            const amountYuan = (pkg.amountFen / 100).toFixed(1);
            const originalYuan = pkg.originalAmountFen
              ? (pkg.originalAmountFen / 100).toFixed(1)
              : undefined;

            return (
              <motion.div
                key={pkg.sku}
                whileHover={{ scale: 1.01 }}
                className={`relative rounded-3xl p-4.5 transition-all border ${
                  isSpotlight
                    ? 'bg-white border-2 border-[#1A1A1A] shadow-[0_16px_36px_rgba(0,0,0,0.06)]'
                    : 'bg-white border-[#EEECE6] shadow-2xs hover:border-[#1A1A1A]'
                }`}
              >
                {/* Floating Tag */}
                {pkg.tag && (
                  <div className="absolute -top-2.5 right-4 px-2.5 py-0.5 rounded-full bg-[#1A1A1A] text-white text-[10px] font-medium shadow-xs">
                    {pkg.tag}
                  </div>
                )}

                {/* Top Section: Title & Price & Buy */}
                <div className="flex items-start justify-between">
                  <div>
                    <h4 className="font-bold text-base text-[#1A1A1A]">{pkg.title}</h4>
                    <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                      <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-[#F0EFEC] text-[#2D3436] font-semibold border border-[#EEECE6]">
                        {pkg.credits}次创作
                      </span>
                      <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-[#E6FBF2] text-[#00B894] font-semibold border border-[#B6F0D8]">
                        每次A/B两首
                      </span>
                    </div>
                  </div>

                  {/* Price & Buy Button */}
                  <div className="flex flex-col items-end gap-1.5">
                    <div className="flex items-baseline gap-0.5 text-[#1A1A1A]">
                      <span className="text-xs font-semibold">¥</span>
                      <span className="text-2xl font-bold tracking-tight">{amountYuan}</span>
                      {originalYuan && (
                        <span className="text-[10px] text-[#B2BEC3] line-through ml-1">
                          ¥{originalYuan}
                        </span>
                      )}
                    </div>

                    <button
                      id={`btn-buy-package-${pkg.sku}`}
                      onClick={() => onSelectPackageToPay(pkg)}
                      className="px-4 py-1.5 rounded-2xl text-xs font-semibold transition-all shadow-xs active:scale-95 cursor-pointer flex items-center gap-1 bg-[#1A1A1A] hover:bg-black text-white"
                    >
                      <span>购买</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Bottom Highlight: 最多：X首完整歌曲。 */}
                <div className="mt-3.5 pt-2.5 border-t border-[#F0EFEA] flex items-center justify-between text-xs">
                  <div className="flex items-center gap-1 text-[#2D3436]">
                    <span className="text-[#636E72] font-medium">最多：</span>
                    <span className="font-bold text-[#1A1A1A] tracking-wide text-xs sm:text-sm">
                      {pkg.maxSongs || pkg.credits * 2}首完整歌曲。
                    </span>
                  </div>
                  <span className="text-[10px] text-[#A0AEC0]">母带级导出 · 永久有效</span>
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>

      {/* Assurance Commitments */}
      <div className="bg-white rounded-3xl p-5 border border-[#EEECE6] shadow-[0_20px_50px_rgba(0,0,0,0.02)] mb-5">
        <h4 className="font-semibold text-xs text-[#2D3436] mb-2.5 flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-[#00B894]" />
          平台体验与资金安全承诺
        </h4>
        <div className="space-y-2 text-xs text-[#636E72]">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-[#00B894] mt-0.5 shrink-0" />
            <span>
              <strong className="text-[#2D3436]">生成失败全额秒退</strong>：若网络中断、AI 生成异常或审核未通过，预占额度自动退回。
            </span>
          </div>
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-[#00B894] mt-0.5 shrink-0" />
            <span>
              <strong className="text-[#2D3436]">纯净无广告</strong>：绝不为了赠送次数插入任何开屏或激励视频广告。
            </span>
          </div>
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-[#00B894] mt-0.5 shrink-0" />
            <span>
              <strong className="text-[#2D3436]">永久有效</strong>：购买的次数不过期，随心随时创作。
            </span>
          </div>
        </div>
      </div>

      {/* Credit Ledger History */}
      <div className="bg-white rounded-3xl p-5 border border-[#EEECE6] shadow-[0_20px_50px_rgba(0,0,0,0.02)]">
        <h4 className="font-semibold text-xs text-[#2D3436] mb-3 flex items-center gap-1.5">
          <CreditCard className="w-4 h-4 text-[#636E72]" />
          额度变动明细记录
        </h4>

        {ledger.length === 0 ? (
          <p className="text-xs text-[#B2BEC3] text-center py-3">暂无明细</p>
        ) : (
          <div className="space-y-2.5 max-h-40 overflow-y-auto pr-1">
            {ledger.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between text-xs py-1.5 border-b border-[#F0EFEA] last:border-0"
              >
                <div>
                  <p className="font-medium text-[#2D3436]">
                    {item.type === 'trial_grant' ? '新人注册赠送首次免费体验' : item.reason}
                  </p>
                  <p className="text-[10px] text-[#B2BEC3] mt-0.5">
                    {new Date(item.createdAt).toLocaleDateString('zh-CN', {
                      month: '2-digit',
                      day: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </p>
                </div>
                <span
                  className={`font-semibold font-mono text-sm ${
                    item.amount > 0 ? 'text-[#00B894]' : 'text-[#2D3436]'
                  }`}
                >
                  {item.amount > 0 ? `+${item.amount}` : item.amount} 次
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
