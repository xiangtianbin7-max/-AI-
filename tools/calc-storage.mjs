/**
 * 存储容量 / 成本 / 预警测算器
 *
 * 数据口径全部来自实测（public/audio 下真实产物），不是拍脑袋：
 *   完整歌 m4a 2.57MB + mp3 2.28MB
 *   短歌   m4a 1.46MB + mp3 1.44MB
 *   → 每次创作（2 首完整 + 2 首短歌）= 15.50 MB
 *
 * 用法：node tools/calc-storage.mjs
 * 改顶部 CFG 即可重算全部数字。
 */

const log = (...a) => console.log(...a);
const mb = (x) => `${x.toFixed(1)} MB`;
const gb = (x) => `${x.toFixed(2)} GB`;
const tb = (x) => `${x.toFixed(2)} TB`;
const money = (x) => `¥${x.toFixed(2)}`;

// ───────────────────────── 配置 ─────────────────────────
const CFG = {
  // 单次创作产出的音频体积（MB），实测
  perSongFullM4a: 2.57,
  perSongFullMp3: 2.28,
  perSongShortM4a: 1.46,
  perSongShortMp3: 1.44,
  songsPerCreation: 2, // SUNO 一次出 2 首

  // 用户活跃度：每单（次创作）对应多少订单
  ordersPerMonth: [30, 300, 1000, 5000, 20000],

  // 服务器：腾讯云轻量 2C4G / 60GB SSD
  diskTotalGB: 60,
  diskReservedGB: 12, // 系统 + 应用 + 日志 + node_modules + dist

  // 对象存储单价（腾讯云 COS 大陆，元/GB/月）
  cosStandard: 0.118,
  cosInfrequent: 0.065, // 低频（30 天最短存储期）
  cosArchive: 0.033, // 归档
  // 本地 SSD 按云硬盘计价（轻量自带不计，扩容时参考）
  diskPerGBMonth: 0.35,

  // 生命周期策略（天）
  hotDays: 30, // 热：本地/标准
  warmDays: 180, // 温：低频
  // 冷：>180 天 → 归档或清理

  // 预警阈值（占可用容量百分比）
  warnLevel: 0.7,
  criticalLevel: 0.85,

  // v2.1 存储格式策略：只存 MP3（删掉 m4a 母版），码率 192k
  // 上面的 m4a/mp3 体积是「双份 128k」时代的实测值；MP3 only 按下式折算
  mp3Only: true,
  mp3BitrateK: 192,
  legacyMp3BitrateK: 128,

  // 标星（收藏）比例：标星作品永久保留
  starRate: 0.1,

  // 按需生成的下载格式（WAV 等）保留时长（小时），超时清理
  ephemeralMaxAgeHours: 24,
};

// ─────────────────────── 每次创作体积 ───────────────────────
const perSongMB =
  CFG.perSongFullM4a + CFG.perSongFullMp3 + CFG.perSongShortM4a + CFG.perSongShortMp3;
const perCreationMB = perSongMB * CFG.songsPerCreation;
const usableGB = CFG.diskTotalGB - CFG.diskReservedGB;

log('');
log('════════════════ 存储容量与成本测算 ════════════════');
log('');
log('一、单位产出（实测）');
log(`  单首完整歌      ${mb(CFG.perSongFullM4a + CFG.perSongFullMp3)}  (m4a ${CFG.perSongFullM4a} + mp3 ${CFG.perSongFullMp3})`);
log(`  单首短歌        ${mb(CFG.perSongShortM4a + CFG.perSongShortMp3)}  (m4a ${CFG.perSongShortM4a} + mp3 ${CFG.perSongShortMp3})`);
log(`  每次创作（2 首）${mb(perCreationMB)}   ← 旧口径：m4a + mp3 双份`);
log('');

// v2.1：只存 MP3（192k）后的实际口径
const ratio = CFG.mp3BitrateK / CFG.legacyMp3BitrateK;
const mp3OnlyPerSong = (CFG.perSongFullMp3 + CFG.perSongShortMp3) * ratio;
const mp3OnlyPerCreation = mp3OnlyPerSong * CFG.songsPerCreation;
log(`  ── 现行策略：只存 MP3 ${CFG.mp3BitrateK}k（v2.1 已落地，AUDIO_MP3_ONLY=1）──`);
log(`  单首            ${mb(mp3OnlyPerSong)}  （完整 ${mb(CFG.perSongFullMp3 * ratio)} + 短歌 ${mb(CFG.perSongShortMp3 * ratio)}，不再保留 m4a 母版）`);
log(`  每次创作（2 首）${mb(mp3OnlyPerCreation)}   省 ${((1 - mp3OnlyPerCreation / perCreationMB) * 100).toFixed(0)}%`);
log(`  若降到 128k     ${mb((CFG.perSongFullMp3 + CFG.perSongShortMp3) * CFG.songsPerCreation)}   省 ${((1 - (CFG.perSongFullMp3 + CFG.perSongShortMp3) / perSongMB) * 100).toFixed(0)}%（音乐偏薄，未采用）`);
log('');
log(`  ⚠️ 前提：ffmpeg 可用。不可用时自动降级回「保留原格式」，此时单位体积回到 ${mb(perCreationMB)}。`);
log('');

/** 现行策略下的单位体积：只存 MP3 时用折算值，否则用双份实测值（后续所有测算都基于它） */
const unitMB = CFG.mp3Only ? mp3OnlyPerCreation : perCreationMB;

log(`二、增长测算（本机 ${CFG.diskTotalGB}GB SSD，可用 ${usableGB}GB）`);
log('');
log('  月订单量 │ 当月新增 │ 累计 3 月 │ 累计 12 月 │ 本机撑到何时');
log('  ─────────┼──────────┼───────────┼────────────┼─────────────────');
for (const n of CFG.ordersPerMonth) {
  const m1 = (n * unitMB) / 1024;
  const m3 = m1 * 3;
  const m12 = m1 * 12;
  const monthsToFull = usableGB / m1;
  const when =
    monthsToFull >= 12
      ? `${monthsToFull.toFixed(0)} 个月后`
      : monthsToFull >= 1
        ? `${monthsToFull.toFixed(1)} 个月后 ⚠️`
        : `${(monthsToFull * 30).toFixed(0)} 天内 🔴`;
  log(
    `  ${String(n).padStart(8)} │ ${gb(m1).padStart(8)} │ ${gb(m3).padStart(9)} │ ${gb(m12).padStart(10)} │ ${when}`,
  );
}
log('');

// ─────────────────── 优化：能省多少 ───────────────────
log('三、压缩动作盘点（前两项 v2.1 已落地）');
log('');
const kb128 = (CFG.perSongFullMp3 + CFG.perSongShortMp3) * CFG.songsPerCreation;
const shortByRange = CFG.perSongFullMp3 * ratio * CFG.songsPerCreation; // 短歌用播放区间，不裁文件

log(`  ✅① 清理按需生成的 .wav      → 实测一次回收 11.54MB（占当时总量 39%）`);
log(`  ✅② 只存 MP3，删掉 m4a 母版   → ${mb(perCreationMB)} → ${mb(mp3OnlyPerCreation)}  省 ${((1 - mp3OnlyPerCreation / perCreationMB) * 100).toFixed(0)}%`);
log(`  ⬜③ 码率 192k → 128k         → ${mb(mp3OnlyPerCreation)} → ${mb(kb128)}  再省 ${((1 - kb128 / mp3OnlyPerCreation) * 100).toFixed(0)}%（音乐偏薄，未采用）`);
log(`  ⬜④ 短歌改用「播放区间」不裁文件 → ${mb(mp3OnlyPerCreation)} → ${mb(shortByRange)}  再省 ${((1 - shortByRange / mp3OnlyPerCreation) * 100).toFixed(0)}%（短歌无法单独下载，未采用）`);
log('');
log(`  ⚠️ ③④合计还能再省 ${((1 - shortByRange / perCreationMB) * 100).toFixed(0)}%（相对最初），但都要牺牲体验。`);
log(`     真到扛不住那天再开 —— 现在先把对象存储接上，成本才是数量级的下降。`);
log('');

// ─────────────────── 生命周期与成本 ───────────────────
const STEADY = 1000; // 以 1000 单/月为稳态样本
const steadyGB = (STEADY * unitMB) / 1024;

log(`四、稳态 ${STEADY} 单/月 下的分层存储成本（对象存储）`);
log('');
const hot = steadyGB * (CFG.hotDays / 30);
const warm = steadyGB * ((CFG.warmDays - CFG.hotDays) / 30);
const cold = steadyGB * ((365 - CFG.warmDays) / 30);
const costHot = hot * CFG.cosStandard;
const costWarm = warm * CFG.cosInfrequent;
const costCold = cold * CFG.cosArchive;
const totalYearGB = hot + warm + cold;
const costYear = costHot + costWarm + costCold;

log('  层级      │ 保留期      │ 稳态容量   │ 单价(元/GB/月) │ 月成本');
log('  ──────────┼─────────────┼────────────┼────────────────┼─────────');
log(`  热（标准）│ 0–${CFG.hotDays} 天     │ ${gb(hot).padStart(10)} │ ${CFG.cosStandard.toFixed(3).padStart(14)} │ ${money(costHot)}`);
log(`  温（低频）│ ${CFG.hotDays}–${CFG.warmDays} 天   │ ${gb(warm).padStart(10)} │ ${CFG.cosInfrequent.toFixed(3).padStart(14)} │ ${money(costWarm)}`);
log(`  冷（归档）│ ${CFG.warmDays}–365 天  │ ${gb(cold).padStart(10)} │ ${CFG.cosArchive.toFixed(3).padStart(14)} │ ${money(costCold)}`);
log('  ──────────┼─────────────┼────────────┼────────────────┼─────────');
log(`  合计      │ 保留 1 年    │ ${gb(totalYearGB).padStart(10)} │                │ ${money(costYear)}`);
log('');
log(`  → 一年后稳态容量 ${gb(totalYearGB)}，月存储成本 ${money(costYear)}。`);
log(`  → 对比单次创作毛利 ¥2.16（新人包）：存储成本占比 ${((costYear / STEADY / 2.16) * 100).toFixed(2)}%，可忽略。`);
log(`  → 但对比「本地 SSD」：${gb(totalYearGB)} 远超本机 ${usableGB}GB 可用容量 → 必须迁对象存储。`);
log('');

// ─────────────────── 预警规则 ───────────────────
log('五、容量预警规则（建议值）');
log('');
log(`  可用容量基准：${usableGB}GB（本机 60GB − 预留 ${CFG.diskReservedGB}GB）`);
log(`  ① 警告线 ${(CFG.warnLevel * 100).toFixed(0)}%  = ${(usableGB * CFG.warnLevel).toFixed(1)}GB  → 通知管理员，触发「清理 >180 天未访问作品」`);
log(`  ② 严重线 ${(CFG.criticalLevel * 100).toFixed(0)}% = ${(usableGB * CFG.criticalLevel).toFixed(1)}GB → 强制只保留 90 天内作品，暂停新作品落本地盘`);
log('');
const dailyGrowth = steadyGB / 30;
log(`  稳态 ${STEADY} 单/月 = 日增 ${gb(dailyGrowth)}`);
const daysToWarn = (usableGB * CFG.warnLevel) / dailyGrowth;
const daysToCrit = (usableGB * CFG.criticalLevel) / dailyGrowth;
log(`  → 从空盘起：${daysToWarn.toFixed(0)} 天触警告，${daysToCrit.toFixed(0)} 天触严重`);
log(`  → 结论：本机盘只能当「热层（≤30 天）」，${((usableGB / hot) * 30).toFixed(0)} 天内必须完成对象存储迁移。`);
log('');

// ─────────────────── 结论 ───────────────────
// ─────────────────── 保留期决策 ───────────────────
log('六、保留期决策：未标星作品该留多久');
log('');
log('  规则：未标星作品保留 T 天后清理；标星（收藏）作品永久保留。');
log(`  假设标星率 ${(CFG.starRate * 100).toFixed(0)}%，永久部分按 1 年累计计算。`);
log('');
log('  保留期 │ 未标星存量 │ 标星存量 │ 合计容量 │ 占本机可用 │ 对象存储月成本');
log('  ───────┼────────────┼──────────┼──────────┼────────────┼───────────────');
for (const T of [30, 60, 90, 180]) {
  const steadyMonthly = (STEADY * unitMB) / 1024;
  const unstarred = steadyMonthly * (T / 30) * (1 - CFG.starRate);
  const starred = steadyMonthly * 12 * CFG.starRate;
  const total = unstarred + starred;
  const pct = (total / usableGB) * 100;
  const cost = total * CFG.cosStandard;
  const flag = pct > 100 ? ' 🔴 爆' : pct > 85 ? ' ⚠️ 临界' : pct > 70 ? ' ⚠️ 警告' : ' ✅';
  log(
    `  ${String(T).padStart(5)} 天 │ ${gb(unstarred).padStart(10)} │ ${gb(starred).padStart(8)} │ ${gb(total).padStart(8)} │ ${pct.toFixed(0).padStart(9)}% │ ${money(cost).padStart(8)}${flag}`,
  );
}
log('');
log(`  结论：`);
{
  const at60 = steadyGB * 2 * (1 - CFG.starRate) + steadyGB * 12 * CFG.starRate;
  log(`  · 本机盘（${usableGB}GB 可用）：60 天保留期占 ${((at60 / usableGB) * 100).toFixed(0)}%${at60 / usableGB > 0.85 ? ' → 未迁对象存储前先按 30 天' : ' → 可直接跑 60 天'}`);
}
log(`  · 迁对象存储后：60 天是最优平衡点（成本仅为毛利的千分之几，体验足够）`);
log(`  · 90 天以上：容量线性翻倍，收益递减——${CFG.starRate * 100}% 的标星作品已覆盖真正想留的用户`);
log('');

log('七、结论速览');
log('');
log(`  1. 每次创作 ${mb(unitMB)}，${STEADY} 单/月 = ${gb(steadyGB)}/月 → 本机 ${usableGB}GB 仅够 ${(usableGB / steadyGB).toFixed(1)} 个月`);
log(`  2. 已落地两项（清 WAV + 只存 MP3）：${mb(perCreationMB)} → ${mb(unitMB)}，省 ${((1 - unitMB / perCreationMB) * 100).toFixed(0)}%；再压到 ${mb(shortByRange)} 要牺牲下载体验`);
log(`  3. 对象存储是正解：1 年 ${gb(totalYearGB)} 仅 ${money(costYear)}/月，相对毛利可忽略`);
log(`  4. 预警必须做成「日增速率预测」而非「当前占用」——按当前占用告警，等发现时已来不及迁移`);
log(`  5. 元数据与音频分离：作品记录永久保留（极小），音频分层降级（极大）`);
log('');
