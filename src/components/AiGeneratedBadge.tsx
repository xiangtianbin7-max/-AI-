import React from 'react';
import { Sparkles } from 'lucide-react';

/**
 * AI 生成内容标注（合规件，**不要删**）
 *
 * 依据：微信小程序「深度合成 > AI创作」类目要求 ——
 *   「所有人工智能生成合成内容，如：AI问答、AI换脸、AI绘画、AI创作类目等类型，
 *     需在AI生成内容显著位置进行标注，如：明确标注为"AI生成、人工智能生成"或同等含义字样。」
 *   https://fuwu.weixin.qq.com/community/develop/doc/00088e09d105e8caf5423bec961c09
 *
 * 因此凡是**展示 AI 产物**的地方（作品详情、结果页、分享弹层、导出的封面图、分享文案）
 * 都必须带上本标注。删掉任意一处，类目复审或版本审核都有被驳回的风险。
 */

/** 统一文案：一处修改，全局生效（含导出到图片/文案的场景） */
export const AI_GENERATED_TEXT = 'AI 生成 · 人工智能生成内容';
/** 简短形式：用于空间受限处（缩略图角标、分享文案前缀） */
export const AI_GENERATED_TEXT_SHORT = 'AI 生成';

/**
 * 品牌水印名（对外统一句柄）。
 * ⚠️ 与「AI 生成」合规标注是两回事：合规标注是法律强制、永远留在 AiGeneratedBadge；
 * 这里只是生成物（MV 封面 / 分享海报 / 分享文案）上的品牌落款，正式上线域名 hum2.cn。
 * 改品牌名只动这一行。
 */
export const BRAND = 'hum2.cn';

type Size = 'sm' | 'md';

const SIZES: Record<Size, { box: string; icon: string; text: string }> = {
  sm: { box: 'px-2 py-0.5 gap-1 text-[10px]', icon: 'w-2.5 h-2.5', text: 'font-medium' },
  md: { box: 'px-2.5 py-0.5 gap-1 text-[11px]', icon: 'w-3 h-3', text: 'font-semibold' },
};

interface Props {
  /** 尺寸档位，默认 md */
  size?: Size;
  /** 是否显示图标，默认显示 */
  withIcon?: boolean;
  /** 覆盖文案（默认用统一文案） */
  label?: string;
  className?: string;
  /** data 属性，供自动化走查断言 */
  testId?: string;
}

export default function AiGeneratedBadge({
  size = 'md',
  withIcon = true,
  label = AI_GENERATED_TEXT,
  className = '',
  testId = 'ai-generated-badge',
}: Props) {
  const s = SIZES[size];
  return (
    <span
      data-testid={testId}
      role="note"
      aria-label={AI_GENERATED_TEXT}
      className={`inline-flex items-center rounded-full bg-[#F1EEFF] text-[#5A4FCF] border border-[#DDD6FF] whitespace-nowrap ${s.box} ${className}`}
    >
      {withIcon && <Sparkles className={`${s.icon} shrink-0`} />}
      <span className={s.text}>{label}</span>
    </span>
  );
}
