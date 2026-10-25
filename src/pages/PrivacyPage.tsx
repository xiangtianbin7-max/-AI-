import React, { useState } from 'react';
import { ShieldCheck, Lock, Mic, Trash2, ArrowLeft, CheckCircle2, AlertTriangle } from 'lucide-react';
import { PageRoute } from '../types';

interface PrivacyPageProps {
  onNavigate: (route: PageRoute) => void;
}

export const PrivacyPage: React.FC<PrivacyPageProps> = ({ onNavigate }) => {
  const [cleared, setCleared] = useState(false);

  const handleClearAllLocalData = () => {
    localStorage.clear();
    setCleared(true);
    setTimeout(() => {
      window.location.reload();
    }, 1200);
  };

  return (
    <div className="flex-1 flex flex-col p-5 pb-8 overflow-y-auto">
      {/* Header */}
      <div className="flex items-center gap-2 pt-1 mb-4">
        <button
          onClick={() => onNavigate('home')}
          className="p-1.5 rounded-full hover:bg-[#F0EFEC] text-[#2D3436] cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div>
          <h2 className="text-base font-semibold text-[#2D3436]">隐私承诺与数据安全规范</h2>
          <p className="text-[11px] text-[#636E72]">哼两句成歌 · 保护每一次发声</p>
        </div>
      </div>

      {/* Main Privacy Cards */}
      <div className="space-y-3 text-xs text-[#636E72]">
        {/* Card 1: Mic & Voice Protection */}
        <div className="bg-white rounded-3xl p-5 border border-[#EEECE6] shadow-[0_20px_50px_rgba(0,0,0,0.02)] space-y-2">
          <h3 className="font-semibold text-sm text-[#2D3436] flex items-center gap-2">
            <Mic className="w-4 h-4 text-[#00B894]" />
            <span>麦克风与声音数据保护</span>
          </h3>
          <p className="leading-relaxed text-[#636E72]">
            • 麦克风权限仅在您<strong>主动按住或点击录音</strong>时调用，绝不在后台静默监听或搜集环境音。
          </p>
          <p className="leading-relaxed text-[#636E72]">
            • 您的录音片段仅用于本次 AI 音乐旋律提取与词曲创作，<strong>绝不用于未授权的大模型训练或第三方声音库兜售</strong>。
          </p>
        </div>

        {/* Card 2: Safe Content & Rights */}
        <div className="bg-white rounded-3xl p-5 border border-[#EEECE6] shadow-[0_20px_50px_rgba(0,0,0,0.02)] space-y-2">
          <h3 className="font-semibold text-sm text-[#2D3436] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#00B894]" />
            <span>作品归属与私密性保障</span>
          </h3>
          <p className="leading-relaxed text-[#636E72]">
            • <strong>默认仅自己可见</strong>：所有生成的歌曲默认保存在您的个人作品库中，只有在您主动点击微信分享后，持有有效分享链接的好友方可访问。
          </p>
          <p className="leading-relaxed text-[#636E72]">
            • <strong>无听觉水印</strong>：原始音频与生成的成品歌曲均不嵌入听觉水印，保留纯净音乐品质。
          </p>
        </div>

        {/* Card 3: Content Moderation & Prohibitions */}
        <div className="bg-white rounded-3xl p-5 border border-[#EEECE6] space-y-2">
          <h3 className="font-semibold text-sm text-[#2D3436]">使用统计与公开作品</h3>
          <p>为排查生成、播放和支付环节的问题，我们记录账号标识、事件时间、访问来源、作品标识与操作事件，行为明细保留不超过 180 天。统计事件不附带录音、歌词、昵称或联系方式。</p>
          <p>只有你主动同意公开的作品，才可由运营选入精选库。撤回公开会从精选库下架；此前已发出的分享链接仍按其原有效期生效。</p>
          <p>电脑扫码登录需要在小程序确认。确认后电脑可使用同一微信账号的作品与额度，请只确认你信任的设备。</p>
        </div>

        {/* Card 3: Content Moderation & Prohibitions */}
        <div className="bg-white rounded-3xl p-5 border border-[#EEECE6] shadow-[0_20px_50px_rgba(0,0,0,0.02)] space-y-2">
          <h3 className="font-semibold text-sm text-[#2D3436] flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#D97706]" />
            <span>内容合规与边界规范</span>
          </h3>
          <p className="leading-relaxed text-[#636E72]">
            • 严禁录制或生成包含违法违规、侵犯他人隐私、未经授权模仿公众人物名誉的声音内容。
          </p>
          <p className="leading-relaxed text-[#636E72]">
            • 系统配备多重文本与声学安全过滤机制，若触发风险拦截将自动终止并全额退还创作额度。
          </p>
        </div>

        {/* Card 4: One-Click Data Clear */}
        <div className="bg-white rounded-3xl p-5 border border-[#EEECE6] shadow-[0_20px_50px_rgba(0,0,0,0.02)] space-y-3">
          <h3 className="font-semibold text-sm text-[#2D3436] flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-[#E15B64]" />
            <span>彻底清理本地与缓存数据</span>
          </h3>
          <p className="leading-relaxed text-[#636E72]">
            您拥有完整的数据删除权。点击下方按钮将立即清空本地缓存、录音记录与个人作品。
          </p>

          <button
            onClick={handleClearAllLocalData}
            className="w-full py-2.5 px-4 rounded-2xl bg-[#F0EFEC] hover:bg-[#E0DED7] text-[#E15B64] font-medium text-xs border border-[#EEECE6] transition-colors cursor-pointer flex items-center justify-center gap-1.5"
          >
            {cleared ? <CheckCircle2 className="w-4 h-4" /> : <Trash2 className="w-4 h-4" />}
            <span>{cleared ? '数据已全部清理，即将重启应用...' : '一键清空本地缓存与作品'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
