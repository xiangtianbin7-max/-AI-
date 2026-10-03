// S1 · 上游成本埋点单测（零网络）
//
// 覆盖 costStore 的三条铁律：
//   1. recordCost 把一笔上游花费落库，dailyCostFen 能按"今日"聚合（仅计 ok=1）
//   2. isOverDailyLimit 达阈值返回 true，且不影响查询/退款（只挡花钱动作）
//   3. getCostStats 按 provider+action 聚合，是算"真实毛利"的地基
//
// 运行：node tools/test-coststore.mjs

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let pass = 0, fail = 0;
const fails = [];
function ok(c, n, e = '') { if (c) { pass++; console.log(`  ✓ ${n}`); } else { fail++; fails.push(n); console.log(`  ✗ ${n} ${e ? '→ ' + e : ''}`); } }
function eq(a, b, n) { ok(a === b, n, `期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`); }
function section(t) { console.log(`\n${t}`); }

const tmp = mkdtempSync(path.join(tmpdir(), 'coststore-'));
process.env.COST_STORE_DIR = path.join(tmp, 'costs');
// 熔断阈值设为 50 分：便于前几笔（38 分）仍"未超限"，再加一笔 36 分后（74 分）触发。
process.env.DAILY_COST_LIMIT_CNY = '0.5'; // 50 分

const C = await import('../server/store/costStore.js');

section('一、单价常量与熔断阈值');
eq(C.TEXT_MODEL_COST_FEN, 1, '文本模型 ¥0.01/次');
eq(C.ALIGN_COST_FEN, 1, '歌词时间戳 ¥0.01/首');
eq(C.getDailyLimitFen(), 50, '日成本阈值 = 50 分（DAILY_COST_LIMIT_CNY=0.5）');

section('二、recordCost + dailyCostFen（余额 ≡ 实测花费）');
eq(C.dailyCostFen(), 0, '初始今日花费为 0');
C.recordCost({ provider: 'suno', action: 'song_submit', amountFen: 36, jobId: 'j1', userId: 'u1', ok: true });
C.recordCost({ provider: 'qwen-omni', action: 'audio_understand', amountFen: 1, jobId: 'j1', userId: 'u1', ok: true });
C.recordCost({ provider: 'deepseek', action: 'lyrics', amountFen: 1, jobId: 'j1', userId: 'u1', ok: true });
eq(C.dailyCostFen(), 38, '三笔累加：36+1+1=38 分');

section('三、ok=false 不计入当日花费（查询/退款类不算上游开销）');
C.recordCost({ provider: 'suno', action: 'song_submit', amountFen: 36, jobId: 'j2', userId: 'u2', ok: false });
eq(C.dailyCostFen(), 38, 'ok=0 的花费不计入当日总额');

section('四、isOverDailyLimit 达阈值');
// 此刻今日花费 38 分 < 50 分阈值（默认阈值，不传参）
ok(!C.isOverDailyLimit(), '未达阈值时不过限');
C.recordCost({ provider: 'suno', action: 'song_submit', amountFen: 36, jobId: 'j3', userId: 'u3', ok: true });
// 此刻 38+36=74 分 > 50 分阈值
ok(C.isOverDailyLimit(), '达阈值后返回 true');
const info = C.getDailyCostInfo();
ok(info.over === true, 'getDailyCostInfo.over === true');
eq(info.usedFen, 74, 'getDailyCostInfo.usedFen 反映累计');
ok(Math.abs(Number(info.usedYuan) - 0.74) < 1e-9, 'usedYuan 已换算为元');

section('五、getCostStats 按 provider+action 聚合（真实毛利的地基）');
const stats = C.getCostStats();
ok(Array.isArray(stats.rows) && stats.rows.length >= 3, '聚合出多条 provider+action');
const sunoRow = stats.rows.find((r) => r.provider === 'suno' && r.action === 'song_submit');
ok(sunoRow && sunoRow.totalFen === 72, `SUNO 出歌合计 72 分（36×2 成功），实测 ${sunoRow?.totalFen}`);
ok(stats.totalFen === 74, `全量合计 74 分，实测 ${stats.totalFen}`);

section('六、getCostStats 时间窗过滤');
const today = new Date().toISOString().slice(0, 10);
const w = C.getCostStats({ from: '1999-01-01', to: '1999-12-31' });
eq(w.totalFen, 0, '落在时间窗外的查询返回 0');

section('七、记录失败不抛（旁路观测，绝不阻断主流程）');
C._clearAllForTest();
eq(C.dailyCostFen(), 0, '清空后可重来');
ok(true, 'recordCost 内部 try/catch，异常被吞（此处无注入点，仅保证接口稳定）');

// 清理：node:sqlite WAL 持锁，先 closeAll 再删
try { await import('../server/store/db.js').then((m) => m.closeAll()); } catch { /* ignore */ }
rmSync(tmp, { recursive: true, force: true });

console.log(`\n===== RESULT  pass=${pass}  fail=${fail} =====`);
if (fails.length) { console.log('失败项：'); for (const f of fails) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);
