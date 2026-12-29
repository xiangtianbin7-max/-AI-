// 创作额度套餐：后端唯一事实来源（微信支付、虚拟支付、内测入账都读这里）。
// 改价只改这一处；前端展示的价格由 tools/test-packs-and-presets.mjs 在 CI 里核对，不一致会报错。
export const PACKS = Object.freeze({
  credits_7_tier1: Object.freeze({ credits: 7, amountFen: 1290 }),
  credits_31_tier2: Object.freeze({ credits: 31, amountFen: 3990 }),
});

export const PACK_SKUS = Object.freeze(Object.keys(PACKS));
