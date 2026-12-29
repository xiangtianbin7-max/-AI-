/// <reference types="vite/client" />
/**
 * 站点页脚 · ICP 备案号
 *
 * ⚠️ 合规硬要求：网站底部必须展示 ICP 备案号并链接到工信部备案系统。
 *    hum2.cn 已完成备案：苏ICP备2026073986号-3。
 *    默认直接展示真实备案号；如未来主体/备案发生变更，可用 VITE_ICP_NO 覆盖后重新构建。
 */
import type { FC } from 'react';

const DEFAULT_ICP_NO = '苏ICP备2026073986号-3';
const ICP_NO = String(import.meta.env.VITE_ICP_NO || DEFAULT_ICP_NO).trim();
const BEIAN_URL = 'https://beian.miit.gov.cn';

/** light：网页版浅色底上用深色字 */
export const IcpFooter: FC<{ light?: boolean }> = ({ light = false }) => {
  if (!ICP_NO) return null;
  return (
    <footer className={`w-full py-4 text-center text-[11px] leading-relaxed ${light ? 'text-[#4F4D49] bg-[#C7C5C0]' : 'text-[#8C939E]'}`}>
      <a href="/about/" className={light ? 'hover:text-[#1B1B1B] transition-colors' : 'hover:text-[#C3C9D1] transition-colors'}>关于哼两句成歌</a>
      <span className="mx-2">·</span>
      <a
        href={BEIAN_URL}
        target="_blank"
        rel="noreferrer noopener"
        className={light ? 'hover:text-[#1B1B1B] transition-colors' : 'hover:text-[#C3C9D1] transition-colors'}
      >
        {ICP_NO}
      </a>
    </footer>
  );
};
