// 当前商业口径测算器（2026-10-04）
//
// 1 credit = 1 次创作 = 1 次 SUNO V6_WILD 请求
//            = A/B 两首完整歌 + 每首各自的高光分享版。
// 高光版由本地 ffmpeg 裁切，不额外调用音乐模型。
//
// 默认成本口径可用环境变量覆盖，便于拿到真实合同价后直接重算：
//   SUNO_PRICE_PER_REQUEST_CNY=0.40
//   MUREKA_PRICE_PER_SONG_CNY=0.25
//
// 用法：node tools/calc-economics.mjs

const num = (v, d) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : d;
};

const CFG = {
  sunoPerRequest: num(process.env.SUNO_PRICE_PER_REQUEST_CNY, 0.40),
  alignPerSong: num(process.env.SUNO_ALIGN_PRICE_PER_SONG_CNY, 0.01),
  qwenPerAnalysis: num(process.env.QWEN_AUDIO_ANALYSIS_COST_CNY, 0.01),
  deepseekPerLyrics: num(process.env.DEEPSEEK_LYRICS_COST_CNY, 0.01),
  murekaPerSong: num(process.env.MUREKA_PRICE_PER_SONG_CNY, 0.25),
  failureOverhead: num(process.env.ECON_FAILURE_OVERHEAD, 0.08),
  payChannelRate: num(process.env.ECON_PAY_CHANNEL_RATE, 0.006),
  fixedMonthly: num(process.env.ECON_FIXED_MONTHLY_CNY, 500),
};

const PACKS = [
  { id: 'pkg-standard', name: '七次灵感包', credits: 7, amountFen: 1290 },
  { id: 'pkg-value', name: '灵感畅玩包', credits: 31, amountFen: 3990 },
];

function unitCost(provider = 'suno') {
  const text = CFG.qwenPerAnalysis + CFG.deepseekPerLyrics;
  if (provider === 'suno') {
    return CFG.sunoPerRequest + CFG.alignPerSong * 2 + text;
  }
  if (provider === 'mureka2') {
    return CFG.murekaPerSong * 2 + text;
  }
  return CFG.murekaPerSong + text;
}

function packEconomics(pack, provider = 'suno', consumedRate = 1) {
  const revenue = pack.amountFen / 100;
  const expectedUnitCost = unitCost(provider) * (1 + CFG.failureOverhead);
  const reservedCost = pack.credits * expectedUnitCost;
  const realizedCost = reservedCost * consumedRate;
  const channel = revenue * CFG.payChannelRate;
  const reservedGross = revenue - reservedCost - channel;
  const realizedGross = revenue - realizedCost - channel;
  return {
    revenue,
    expectedUnitCost,
    reservedCost,
    realizedCost,
    channel,
    reservedGross,
    realizedGross,
    margin: reservedGross / revenue,
  };
}

const yuan = (n) => '¥' + n.toFixed(2);
const pct = (n) => (n * 100).toFixed(1) + '%';
const line = '='.repeat(78);

console.log(line);
console.log('哼两句成歌 · 当前单位经济模型');
console.log(line);
console.log('SUNO V6_WILD：' + yuan(CFG.sunoPerRequest) + '/请求 → A/B 两首');
console.log('同步歌词：' + yuan(CFG.alignPerSong) + ' × 2 首');
console.log('声音理解 + 写词：' + yuan(CFG.qwenPerAnalysis) + ' + ' + yuan(CFG.deepseekPerLyrics));
console.log('单次创作直接成本：' + yuan(unitCost('suno')));
console.log('含 ' + pct(CFG.failureOverhead) + ' 失败/额外处理缓冲：' + yuan(unitCost('suno') * (1 + CFG.failureOverhead)));
console.log();

console.log(line);
console.log('套餐毛利（按所有已售额度最终全部被使用的保守口径）');
console.log(line);
for (const p of PACKS) {
  const e = packEconomics(p);
  console.log(
    p.name.padEnd(12) + ' ' + yuan(e.revenue).padEnd(8) + ' / ' + String(p.credits).padStart(2) + ' 次  ' +
    '平均 ' + yuan(e.revenue / p.credits) + '/次  ' +
    '成本 ' + yuan(e.reservedCost) + '  毛利 ' + yuan(e.reservedGross) + '  毛利率 ' + pct(e.margin)
  );
}
console.log();

console.log(line);
console.log('额度消耗率敏感性（未使用额度仍是服务负债，不当作永久利润）');
console.log(line);
for (const rate of [1, 0.7, 0.5, 0.3]) {
  const a = packEconomics(PACKS[0], 'suno', rate);
  const b = packEconomics(PACKS[1], 'suno', rate);
  console.log(
    '消耗率 ' + pct(rate).padEnd(7) + ' 七次包现金毛利 ' + yuan(a.realizedGross).padEnd(9) +
    ' 畅玩包现金毛利 ' + yuan(b.realizedGross)
  );
}
console.log();

console.log(line);
console.log('冷备用成本对比');
console.log(line);
console.log('SUNO A/B 两首：' + yuan(unitCost('suno')) + '/次创作');
console.log('Mureka ×1 首：' + yuan(unitCost('mureka1')) + '/次创作');
console.log('Mureka ×2 首：' + yuan(unitCost('mureka2')) + '/次创作');
console.log('说明：Mureka 默认只做故障兜底；合同价变化时用环境变量覆盖后再算。');
console.log();

const mixGross =
  0.7 * packEconomics(PACKS[0]).reservedGross +
  0.3 * packEconomics(PACKS[1]).reservedGross;
const breakEvenOrders = CFG.fixedMonthly / mixGross;

console.log(line);
console.log('规模参考（假设订单结构：70% 七次包 / 30% 畅玩包）');
console.log(line);
console.log('加权单订单毛利：' + yuan(mixGross));
console.log('固定成本：' + yuan(CFG.fixedMonthly) + '/月');
console.log('覆盖固定成本约需：' + Math.ceil(breakEvenOrders) + ' 单/月');
for (const orders of [100, 500, 1000, 3000, 10000]) {
  const gross = orders * mixGross;
  console.log(
    String(orders).padStart(6) + ' 单/月 → 毛利 ' + yuan(gross) +
    '；扣固定成本 ' + yuan(gross - CFG.fixedMonthly)
  );
}
console.log();

console.log(line);
console.log('必须上线后用真实数据替换的变量');
console.log(line);
[
  'Suno / Mureka 实际合同价与失败是否计费',
  'A/B 两首的歌词时间戳是否都需要调用',
  '真实失败率、条件重试率和 V6_WILD 差异不足重试率',
  '对象存储与 CDN 下行成本',
  '微信支付通道费与税费',
  '首作免费带来的获客成本、首付转化率、复购率',
].forEach((x) => console.log('· ' + x));
