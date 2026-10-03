/**
 * 剪贴板复制（带降级）。
 *
 * 为什么不能直接用 navigator.clipboard.writeText：
 *   它要求「安全上下文 + 文档处于聚焦状态」。在微信内置浏览器、被嵌 iframe、
 *   或者从后台切回来时都会直接抛 NotAllowedError，导致「复制文案」这类
 *   分享动作静默失败——而分享文案恰恰是这个产品的主链路之一。
 *
 * 降级策略（到第 2 级为止）：
 *   1) navigator.clipboard.writeText —— 标准异步 API
 *   2) document.execCommand('copy')  —— 微信 / 老 WebView 仍可用
 *   失败则返回 false，由调用方把文案摊在页面上让用户长按选中复制。
 *
 * ⚠️ 刻意不用 window.prompt 兜底：它是阻塞式模态框，会冻结整个页面
 *    （在无头环境和部分 WebView 里甚至永久卡死）。
 */
export async function copyText(text: string): Promise<boolean> {
  // 1) 标准异步剪贴板 API
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 落到下一级
  }

  // 2) 老式 execCommand：微信 / 部分 WebView 仍可用
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.left = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    const sel = document.getSelection();
    const prevRange = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    if (prevRange && sel) {
      sel.removeAllRanges();
      sel.addRange(prevRange);
    }
    if (ok) return true;
  } catch {
    // 交给调用方展示「手动复制」文案
  }

  return false;
}
