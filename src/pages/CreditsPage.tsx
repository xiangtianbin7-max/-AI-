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
import { isIos } from '../services/wxpay';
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
  // ⚠️ iOS 虚拟支付红线：iOS 端连「购买按钮 / 商品标价」都不能展示，整体隐藏付费 UI
  const iosBlocked = isIos();

  return (
    <div className="flex-1 flex flex-col p-5 pb-8 overflow-y-auto">
      {/* Top Credit Card Box */}
      <div className="relative overflow-hidden rounded-3xl bg-[#1A1A1A] text-white p-6 shadow-[0_20px_50px_rgba(0,0,0,0.15)] mb-5 border border-[#2D3436]">
        <div className="flex justify-between items-start">
          <div>
            <div className="flex items-center gap-1.5 text-xs text-[#B2BEC3] font-medium">
              <Sparkles className="w-3.5 h-3.5 text-[#00B894]" />
              <span>当前可用创作次数</span>
            </div>
            <div className="mt-2 flex items-baseline gap-1">
              <span className="text-4xl font-light tracking-tight text-white">{remainingCount}</span>
              <span className="text-xs text-[#B2BEC3]">次</span>
            </div>
          </div>

          <div className="text-right">
            <span className="text-[10px] px-2.5 py-1 rounded-full bg-white/10 text-[#FDFCFB] font-medium border border-white/10">
              {isTrialAvailable ? '包含首单免费 1 次' : '已累计创作 ' + creditAccount.totalGenerated + ' 首'}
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

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {ORDER_PACKAGES.map((pkg) => {
              const isSpotlight = pkg.isRecommended;
              const amountYuan = (pkg.amountFen / 100).toFixed(1);

            return (
              <motion.div
                key={pkg.sku}
                whileHover={{ scale: 1.01 }}
                className={`relative rounded-3xl p-4 transition-all border ${
                  isSpotlight
                    ? 'bg-white border-2 border-[#1A1A1A] shadow-[0_20px_50px_rgba(0,0,0,0.03)]'
                    : 'bg-white border-[#EEECE6] shadow-2xs hover:border-[#1A1A1A]'
                }`}
              >
                {/* Floating Tag */}
                {pkg.tag && (
                  <div className="absolute -top-2.5 right-4 px-2.5 py-0.5 rounded-full bg-[#1A1A1A] text-white text-[10px] font-medium shadow-xs">
                    {pkg.tag}
                  </div>
                )}

                <div className="flex items-center justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <h4 className="font-semibold text-sm text-[#2D3436]">{pkg.title}</h4>
                      <span className="text-xs px-2 py-0.5 rounded-full bg-[#F0EFEC] text-[#2D3436] font-medium border border-[#EEECE6]">
                        +{pkg.credits} 次
                      </span>
                    </div>
                    <p className="text-[11px] text-[#636E72] mt-1">
                      {pkg.unitPriceDesc} · 完整词曲编曲与母带导出
                    </p>
                  </div>

                    {/* Price & Buy Button */}
                    <div className="flex items-center gap-3">
                      {iosBlocked ? (
                        <span className="text-[11px] text-[#B2BEC3]">当前设备暂不支持购买</span>
                      ) : (
                        <>
                          <div className="text-right">
                            <div className="flex items-baseline gap-0.5 text-[#2D3436]">
                              <span className="text-xs font-semibold">¥</span>
                              <span className="text-2xl font-bold">{amountYuan}</span>
                            </div>
                          </div>

                          <button
                            id={`btn-buy-package-${pkg.sku}`}
                            onClick={() => onSelectPackageToPay(pkg)}
                            className="px-4 py-2.5 rounded-2xl text-xs font-medium transition-all shadow-xs active:scale-95 cursor-pointer flex items-center gap-1 bg-[#1A1A1A] hover:bg-black text-white"
                          >
                            <span>购买</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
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
                  <p className="font-medium text-[#2D3436]">{item.reason}</p>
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
