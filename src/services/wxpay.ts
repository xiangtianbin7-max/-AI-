// 微信支付前端适配层 —— 在「H5 原型（无 wx）」与「微信小程序（有 wx）」之间平滑切换。
//
// 现状：项目仍是 H5 原型（用 WeChatSimulator 模拟微信外壳），没有真实小程序环境。
// 这个适配层的作用是：**骨架先写好**，等切到小程序 + 配好商户号后，`isMiniProgram()` 变 true，
// 真实支付链路自动生效；H5 阶段则优雅降级到「模拟支付演示」，不破坏现有走查。

/* eslint-disable @typescript-eslint/no-explicit-any */
function wx(): any {
  return typeof globalThis !== 'undefined' ? (globalThis as any).wx : undefined;
}

/** 是否运行在微信小程序环境（有 wx.requestPayment 能力） */
export function isMiniProgram(): boolean {
  const w = wx();
  return Boolean(w && typeof w.requestPayment === 'function');
}

/** 是否 iOS（苹果设备）—— 微信小程序在 iOS 端严禁虚拟商品支付，连购买入口都不能展示 */
export function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod/i.test(navigator.userAgent);
}

/** 小程序 wx.login 拿 code（后端用它换 openid）；H5 返回 null */
export function wxLoginCode(): Promise<string | null> {
  return new Promise((resolve) => {
    const w = wx();
    if (!w || typeof w.login !== 'function') return resolve(null);
    w.login({
      success: (res: { code?: string }) => resolve(res?.code || null),
      fail: () => resolve(null),
    });
  });
}

/**
 * 小程序 wx.requestPayment 拉起支付面板。
 * @returns true = 用户完成支付；false = 取消 / 失败 / 非小程序环境
 */
export function requestWxPayment(payParams: unknown): Promise<boolean> {
  return new Promise((resolve) => {
    const w = wx();
    if (!w || typeof w.requestPayment !== 'function') return resolve(false);
    w.requestPayment({
      ...(payParams as object),
      success: () => resolve(true),
      fail: () => resolve(false),
    });
  });
}
