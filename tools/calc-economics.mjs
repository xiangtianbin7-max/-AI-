// 经济账测算器：把「单次生成成本 → 套餐毛利 → 盈亏平衡 → 规模收益」算成一张表。
//
// 用法：node tools/calc-economics.mjs [> out.txt]
//
// ⚠️ 口径（全部来自实测，不要拍脑袋改）：
//   1 credit（1 次创作额度） = 1 次完整成歌 = 2 首完整歌 + 2 首短歌 + 全格式下载
//   SUNO：¥0.36 / 次（固定出 2 首，与时长无关）+ 歌词时间戳 ¥0.01 / 首
//   Mureka：¥0.25 / 首（fanout=1 出 1 首；要 2 首体验需 fanout=2 → 计费翻倍）
//   下载/转存/裁短歌/转 MP3：本地 ffmpeg，¥0

const CFG = {
  sunoPerCall: 0.36,      // 一次出歌调用（出 2 首）
  alignPerSong: 0.01,     // 歌词时间戳，每首一次
  textModelPerCall: 0.01, // Qwen-Omni 音频理解 + DeepSeek 写词，按 token 实测可忽略
  murekaPerSong: 0.25,
  failRate: 0.08,         // 失败率：失败也扣上游钱，按期望值放大成本
  payChannelRate: 0.006,  // 微信支付通道费 0.6%
  fixedMonthly: 500,      // 服务器+存储+域名+小程序认证等固定成本（元/月）
};

// 成本口径：每次创作的直接成本
function unitCost(provider) {
  if (provider === 'suno') {
    return CFG.sunoPerCall + CFG.alignPerSong * 2 + CFG.textModelPerCall; // 0.36 + 0.02 + 0.01
  }
  if (provider === 'mureka2') {
    return CFG.murekaPerSong * 2 + CFG.textModelPerCall; // 2 首体验
  }
  return CFG.murekaPerSong + CFG.textModelPerCall; // mureka1：只出 1 首
}

const PACKS = [
  { id: 'pkg-standard', name: '新人创作包', credits: 5, amountFen: 1290, oldAmountFen: 690, originalFen: 2580 },
  { id: 'pkg-value', name: '进阶灵感包', credits: 30, amountFen: 3990, oldAmountFen: 1990, originalFen: 7980 },
];

const yuan = (n) => `¥${n.toFixed(2)}`;
const pct = (n) => `${(n * 100).toFixed(1)}%`;

function packEcon(pack, provider, { failRate = CFG.failRate, consumedRate = 1 } = {}) {
  const c = unitCost(provider);
  const eCost = c * (1 + failRate);
  const revenue = pack.amountFen / 100;
  const listCost = pack.credits * eCost;         // 保守：按已购额度全额计提（未用掉的是负债）
  const realCost = pack.credits * consumedRate * eCost; // 现金视角：只算真跑掉的
  const channel = revenue * CFG.payChannelRate;
  const grossList = revenue - listCost - channel;
  const grossReal = revenue - realCost - channel;
  return { c, eCost, revenue, listCost, realCost, channel, grossList, grossReal, credits: pack.credits };
}

const out = [];
const log = (s = '') => out.push(s);

log('='.repeat(78));
log('一、单次创作的真实成本（1 credit = 1 次完整成歌 = 2 首完整歌 + 2 首短歌）');
log('='.repeat(78));
for (const [label, key] of [['SUNO（当前主模型）', 'suno'], ['Mureka V7.6 ×1 首', 'mureka1'], ['Mureka V7.6 ×2 首', 'mureka2']]) {
  const c = unitCost(key);
  log(`${label.padEnd(22)} 直接成本 ${yuan(c).padEnd(9)} 含 ${pct(CFG.failRate)} 失败损耗后期望成本 ${yuan(c * (1 + CFG.failRate))}`);
}
log();
log(`  SUNO 拆解：出歌 ${yuan(CFG.sunoPerCall)}（固定 2 首）+ 时间戳 ${yuan(CFG.alignPerSong)}×2 + 文本模型 ${yuan(CFG.textModelPerCall)}`);
log(`  折合「每首歌」：${yuan(unitCost('suno') / 2)} / 首（2 首完整歌，另送 2 首短歌）`);
log();

log('='.repeat(78));
log('二、涨价前后 · 套餐毛利对照（SUNO 路线）');
log('='.repeat(78));
log('套餐'.padEnd(14) + '档位'.padEnd(10) + '售价'.padEnd(10) + '单次价'.padEnd(11) + '整包毛利'.padEnd(11) + '毛利率'.padEnd(9) + '倍数');
log('-'.repeat(78));
const scale = [];
for (const p of PACKS) {
  const now = { ...p, amountFen: p.oldAmountFen };
  const nw = { ...p };
  const e1 = packEcon(now, 'suno');
  const e2 = packEcon(nw, 'suno');
  log(`${p.name}`.padEnd(14) + '现价'.padEnd(10) + yuan(e1.revenue).padEnd(10) + `${yuan(e1.revenue / p.credits)}/次`.padEnd(11) + yuan(e1.grossList).padEnd(11) + pct(e1.grossList / e1.revenue).padEnd(9));
  log(`${''}`.padEnd(14) + '新价'.padEnd(10) + yuan(e2.revenue).padEnd(10) + `${yuan(e2.revenue / p.credits)}/次`.padEnd(11) + yuan(e2.grossList).padEnd(11) + pct(e2.grossList / e2.revenue).padEnd(9) + `×${(e2.grossList / e1.grossList).toFixed(2)}`);
  scale.push({ name: p.name, old: e1, next: e2, p });
  log('-'.repeat(78));
}
log();

log('='.repeat(78));
log('三、提价的安全边际：转化率最多能掉多少，总收入仍不低于提价前');
log('='.repeat(78));
for (const s of scale) {
  const ratio = s.next.grossList / s.old.grossList;
  const breakEvenDrop = 1 - 1 / ratio;
  log(`${s.name}：毛利涨 ${ratio.toFixed(2)} 倍 → 只要付费转化率跌幅 < ${pct(breakEvenDrop)}，净利仍高于提价前`);
  log(`    （即：原先 100 个付费用户，提价后只要还能留住 ${Math.ceil(100 / ratio)} 个，就不亏）`);
}
log();

log('='.repeat(78));
log('四、单次毛利对比（钱到底赚在哪一层）');
log('='.repeat(78));
log('套餐'.padEnd(14) + '单次售价'.padEnd(12) + '单次成本'.padEnd(12) + '单次毛利'.padEnd(12) + '毛利率');
log('-'.repeat(78));
for (const s of scale) {
  const cost = unitCost('suno') * (1 + CFG.failRate);
  log(`${s.name}`.padEnd(14) + `${yuan(s.next.revenue / s.p.credits)}`.padEnd(12) + `${yuan(cost)}`.padEnd(12) + `${yuan(s.next.revenue / s.p.credits - cost)}`.padEnd(12) + pct(1 - cost / (s.next.revenue / s.p.credits)));
}
log();

log('='.repeat(78));
log('五、最容易看走眼的一项：额度沉淀（用户买了不一定用完）');
log('='.repeat(78));
log('消耗率'.padEnd(10) + '新人包实付成本'.padEnd(18) + '新人包毛利'.padEnd(14) + '进阶包实付成本'.padEnd(18) + '进阶包毛利');
log('-'.repeat(78));
for (const rate of [1.0, 0.7, 0.5, 0.3]) {
  const a = packEcon(PACKS[0], 'suno', { consumedRate: rate });
  const b = packEcon(PACKS[1], 'suno', { consumedRate: rate });
  log(`${pct(rate)}`.padEnd(10) + yuan(a.realCost).padEnd(18) + yuan(a.grossReal).padEnd(14) + yuan(b.realCost).padEnd(18) + yuan(b.grossReal));
}
log('  ⚠️ 未消耗的额度不是利润，是「服务负债」—— 用户随时可以回来兑付，届时按当时成本结算。');
log();

log('='.repeat(78));
log('六、不同月度规模下的收益（混合结构：70% 新人包 + 30% 进阶包）');
log('='.repeat(78));
const mixOld = 0.7 * scale[0].old.grossList + 0.3 * scale[1].old.grossList;
const mixNew = 0.7 * scale[0].next.grossList + 0.3 * scale[1].next.grossList;
log(`加权单包毛利：现价 ${yuan(mixOld)} / 新价 ${yuan(mixNew)}；固定成本按 ${yuan(CFG.fixedMonthly)}/月计`);
log();
log('月订单数'.padEnd(12) + '现价月毛利'.padEnd(14) + '新价月毛利'.padEnd(14) + '新价减固定成本'.padEnd(16) + '年化（新价）');
log('-'.repeat(78));
for (const orders of [100, 500, 1000, 3000, 5000, 10000, 30000]) {
  const gOld = orders * mixOld;
  const gNew = orders * mixNew;
  log(`${orders}`.padEnd(12) + yuan(gOld).padEnd(14) + yuan(gNew).padEnd(14) + yuan(gNew - CFG.fixedMonthly).padEnd(16) + yuan(gNew * 12));
}
log();
const beOld = CFG.fixedMonthly / mixOld;
const beNew = CFG.fixedMonthly / mixNew;
log(`盈亏平衡（覆盖固定成本）：现价需 ${beOld.toFixed(0)} 单/月，新价需 ${beNew.toFixed(0)} 单/月`);
log();

log('='.repeat(78));
log('七、真正决定生死的一项：获客成本（CAC）');
log('='.repeat(78));
log('加权单包毛利（新价）= ' + yuan(mixNew) + ' / 付费用户');
log();
log('CAC（元/付费用户）'.padEnd(20) + '现价净利/单'.padEnd(16) + '新价净利/单'.padEnd(16) + '结论');
log('-'.repeat(78));
for (const cac of [0, 5, 10, 15, 20, 30, 50]) {
  const nOld = mixOld - cac;
  const nNew = mixNew - cac;
  const verdict = nNew > 0 ? (nOld > 0 ? '两者均盈利' : '提价后才成立') : '仍亏损';
  log(`${cac}`.padEnd(20) + yuan(nOld).padEnd(16) + yuan(nNew).padEnd(16) + verdict);
}
log(`  → 新价下 CAC 打平线 = ${yuan(mixNew)}；建议实际 CAC 控制在 ${yuan(mixNew * 0.6)} 以内才留得住利润。`);
log();

log('='.repeat(78));
log('八、成本口径敏感性：换成 Mureka 会怎样（合规备案要求）');
log('='.repeat(78));
log('套餐'.padEnd(14) + 'SUNO 毛利'.padEnd(14) + 'Mureka×2首 毛利'.padEnd(20) + '差额');
log('-'.repeat(78));
for (const p of PACKS) {
  const a = packEcon(p, 'suno');
  const b = packEcon(p, 'mureka2');
  log(`${p.name}`.padEnd(14) + yuan(a.grossList).padEnd(14) + yuan(b.grossList).padEnd(20) + `${yuan(b.grossList - a.grossList)} （${pct((b.grossList - a.grossList) / a.grossList)}）`);
}
log('  → Mureka 单首价更低（¥0.25 vs SUNO 折合 ¥0.18/首），但「2 首体验」要 fanout=2 → 计费翻倍，反而更贵。');
log('    备案走 Mureka 时，要么接受只出 1 首，要么接受成本上升。');
log();

log('='.repeat(78));
log('九、未计入本表的变量（都是真金白银，别忘）');
log('='.repeat(78));
[
  '· 增值税：小规模纳税人月销 10 万内免征；超了按 1%（2027 年前优惠）或 6% 计税 —— 会直接侵蚀 1–6 个点毛利',
  '· 内容安全：本地词库 ¥0；微信 msgSecCheck 免费（有频次上限）；阿里云内容安全按量（若启用）',
  '· 退款：本项目失败退的是「额度」不是「现金」——不产生现金流出，但已提交上游的钱不退',
  '· 被刷/黑产：R3 已挡在 startPipeline 之前（零成本拦截），但真设备+真付款的薅羊毛挡不住，需服务端额度账本',
  '· 时间戳接口若改按次全量对齐，成本再加 ¥0.02/次（当前已计入）',
].forEach((x) => log(x));
log();

log('='.repeat(78));
log('十、存储与流量（数量级估算，规模化后才会显现）');
log('='.repeat(78));
{
  const perCallMB = 2 * 3 + 2 * 3 + 1.5 * 2 + 12 * 2; // 2完整歌m4a+mp3、2短歌mp3+wav(约12MB)
  const storageCNYPerGB = 0.12;   // 对象存储
  const cdnCNYPerGB = 0.20;       // CDN 下行
  const downloadsPerCall = 3;     // 平均每次创作产生的下载次数（含 WAV）
  log(`单次创作产出体积约 ${perCallMB.toFixed(0)} MB（完整歌 m4a+mp3、短歌 mp3+wav）`);
  log('月订单数'.padEnd(12) + '月新增存储'.padEnd(14) + '累计1年存储'.padEnd(16) + '月存储费'.padEnd(12) + '月CDN费'.padEnd(12) + '合计/月');
  log('-'.repeat(78));
  for (const orders of [1000, 5000, 20000]) {
    const addGB = (orders * perCallMB) / 1024;
    const yearGB = addGB * 12;
    const stor = yearGB * storageCNYPerGB;
    const cdn = (orders * downloadsPerCall * 8) / 1024 * cdnCNYPerGB; // 平均8MB/次下载
    log(`${orders}`.padEnd(12) + `${addGB.toFixed(0)} GB`.padEnd(14) + `${yearGB.toFixed(0)} GB`.padEnd(16) + yuan(stor).padEnd(12) + yuan(cdn).padEnd(12) + yuan(stor + cdn));
  }
  log('  → 相对 ¥16.87/单的毛利，这部分可忽略（<1%）；真正的成本杠杆仍是 API 次数与获客。');
}
log();

log('='.repeat(78));
log('结论速览');
log('='.repeat(78));
log(`1. 单次创作直接成本 ${yuan(unitCost('suno'))}（折合 ${yuan(unitCost('suno') / 2)}/首），成本占新售价比例：`);
for (const p of PACKS) log(`     ${p.name}：${pct(unitCost('suno') * (1 + CFG.failRate) / (p.amountFen / 100 / p.credits))}`);
log(`2. 新价下加权毛利率约 ${pct(mixNew / (0.7 * (PACKS[0].amountFen / 100) + 0.3 * (PACKS[1].amountFen / 100)))}（扣通道费后）`);
log(`3. 固定成本极低，${beNew.toFixed(0)} 单/月即打平；1000 单/月 → 月毛利 ${yuan(1000 * mixNew)}`);
const dropNotes = scale.map((s) => {
  const ratio = s.next.grossList / s.old.grossList;
  return `${s.name}可承受 ${pct(1 - 1 / ratio)} 跌幅`;
});
log(`4. 提价的最大不确定性不是成本，是转化率：${dropNotes.join('、')}`);
log(`5. 决定生死的是 CAC：新价下 CAC 上限 ${yuan(mixNew)}；投流超过这个数，涨价也救不回来`);

console.log(out.join('\n'));
