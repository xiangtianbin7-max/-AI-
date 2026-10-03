/// <reference types="vite/client" />
/**
 * 站点页脚 · ICP 备案号
 *
 * ⚠️ 合规硬要求：网站底部必须展示 ICP 备案号并链接到工信部备案系统。
 *    备案号由环境注入（VITE_ICP_NO）—— 没拿到号之前**不渲染任何占位**，
 *    因为一个写着「备案号待补充」的页脚比没有页脚更像在规避，也没法通过检查。
 *
 * 拿到号之后：在 .env 里设 VITE_ICP_NO=粤ICP备2026xxxxxx号 重新构建即可。
 */
import type { FC } from 'react';

const ICP_NO = String(import.meta.env.VITE_ICP_NO || '').trim();
const BEIAN_URL = 'https://beian.miit.gov.cn';

export const IcpFooter: FC = () => {
  if (!ICP_NO) return null;
  return (
    <footer className="w-full py-4 text-center text-[11px] text-[#B2BEC3] leading-relaxed">
      <a
        href={BEIAN_URL}
        target="_blank"
        rel="noreferrer noopener"
        className="hover:text-[#636E72] transition-colors"
      >
        {ICP_NO}
      </a>
    </footer>
  );
};
