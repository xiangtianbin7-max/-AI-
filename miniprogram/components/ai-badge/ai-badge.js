/**
 * AI 生成标注
 *
 * ⚠️ 合规硬要求：生成合成类内容必须显著标识。小程序端与网页版共用同一份文案，
 *    文案以网页版 src/components/AiGeneratedBadge.tsx 为唯一事实源 ——
 *    改文案时三端必须一起改，任何一端漏改都是同一个合规缺口。
 *    不要在这里写死别的措辞，也不要做成可配置的（可配置就等于可以被关掉）。
 */
const AI_GENERATED_TEXT = 'AI 生成 · 人工智能生成内容';
const AI_GENERATED_TEXT_SHORT = 'AI 生成';

Component({
  properties: {
    short: { type: Boolean, value: false },
    // 深色背景上用浅色样式：只换配色，保持同样显著，不提供隐藏
    dark: { type: Boolean, value: false },
  },
  data: {
    label: AI_GENERATED_TEXT,
  },
  lifetimes: {
    attached() {
      this.setData({
        label: this.properties.short ? AI_GENERATED_TEXT_SHORT : AI_GENERATED_TEXT,
      });
    },
  },
});
