// 上游成本埋点（S1-3）—— 让「真实毛利」可计算。
//
// 现状痛点：tools/calc-economics.mjs 只有估算值，因为**根本没记上游花了多少**。
// 本模块在每次上游成功调用后记录一行成本，字段：
//   { ts, provider, action, amountFen, jobId, userId, latencyMs, ok }
//
// 三个必须守住的边界（见 docs/系统架构总览与小程序化设计.md §五）：
//   1. 埋点失败绝不能阻断主流程（出歌/退款已经或即将发生，记成本只是旁路观测）；
//   2. 只重试查询，绝不重试提交 —— 这里只记录，不发起调用；
//   3. 金额用整数分，与 orders 表口径一致。

import { getDb } from './db.js';
import { error as logError } from '../utils/logger.js';

const DIR = process.env.COST_STORE_DIR || 'data/costs';
/** 日成本熔断阈值（元），默认 200。见 S1-4。 */
const DAILY_COST_LIMIT_FEN = Math.round((Number(process.env.DAILY_COST_LIMIT_CNY) || 200) * 100);

// —— 文本模型单价（分）：与 tools/calc-economics.mjs 的口径对齐 ——
// 当前预算口径：Qwen-Omni 声音理解约 ¥0.01/次，DeepSeek 写词约 ¥0.01/次，正常合计约 ¥0.02/次创作。
// 埋点按「每次真实调用」记录；安全重写、分析失败后重试等都会形成真实额外成本。
export const TEXT_MODEL_COST_FEN = 1;
// 歌词时间戳（仅 SUNO）：¥0.01/首，每次成功对齐记一次（与 SUNO_ALIGN_LYRICS 口径一致）。
export const ALIGN_COST_FEN = 1;

const MIGRATE = (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS costs (
    ts        TEXT NOT NULL,
    provider  TEXT NOT NULL DEFAULT '',
    action    TEXT NOT NULL,
    amountFen INTEGER NOT NULL DEFAULT 0,
    jobId     TEXT,
    userId    TEXT,
    latencyMs INTEGER,
    ok        INTEGER NOT NULL DEFAULT 1
  )`);
  d.exec(`CREATE INDEX IF NOT EXISTS idx_costs_day ON costs(substr(ts,1,10))`);
  d.exec(`CREATE INDEX IF NOT EXISTS idx_costs_job ON costs(jobId)`);
};

function db() {
  return getDb('costs', { dir: DIR, migrate: MIGRATE });
}

/**
 * 记录一笔上游成本（旁路观测，失败被吞，不影响主流程）。
 * @param {object} cost
 * @param {string} cost.provider  厂商（suno/mureka/qwen-omni/deepseek）
 * @param {string} cost.action    动作（song_submit/align/audio_understand/audio_preanalyze/lyrics）
 * @param {number} cost.amountFen  金额（分）
 * @param {string} [cost.jobId]
 * @param {string} [cost.userId]
 * @param {number} [cost.latencyMs]
 * @param {boolean} [cost.ok]
 */
export function recordCost(cost) {
  const d = db();
  const row = {
    ts: cost.ts || new Date().toISOString(),
    provider: String(cost.provider || ''),
    action: String(cost.action || 'unknown'),
    amountFen: Math.round(Number(cost.amountFen) || 0),
    jobId: cost.jobId ? String(cost.jobId) : null,
    userId: cost.userId ? String(cost.userId) : null,
    latencyMs: cost.latencyMs != null ? Math.round(Number(cost.latencyMs)) : null,
    ok: cost.ok === false ? 0 : 1,
  };
  try {
    d.prepare(
      'INSERT INTO costs(ts,provider,action,amountFen,jobId,userId,latencyMs,ok) VALUES(?,?,?,?,?,?,?,?)'
    ).run(row.ts, row.provider, row.action, row.amountFen, row.jobId, row.userId, row.latencyMs, row.ok);
  } catch (e) {
    // 成本埋点失败绝不能阻断主流程（出歌/退款已经或即将发生）
    logError('cost_store_write_failed', { message: String(e?.message || e) });
  }
}

/**
 * 当日（UTC 日期 YYYY-MM-DD）已花费（分），仅计 ok=1。
 * 用于日成本熔断与毛利统计。
 * @param {string} [date] YYYY-MM-DD，缺省取今天
 */
export function dailyCostFen(date) {
  const day = date || new Date().toISOString().slice(0, 10);
  const d = db();
  const row = d.prepare('SELECT COALESCE(SUM(amountFen),0) c FROM costs WHERE substr(ts,1,10)=? AND ok=1').get(day);
  return Number(row.c) || 0;
}

/** 当日成本是否已触顶（分） */
export function isOverDailyLimit(limitFen = DAILY_COST_LIMIT_FEN) {
  return dailyCostFen() >= limitFen;
}

export function getDailyLimitFen() {
  return DAILY_COST_LIMIT_FEN;
}

/** 当日成本快照（给 /api/health 与熔断响应用）：已花 / 上限 / 是否触顶 */
export function getDailyCostInfo(limitFen = DAILY_COST_LIMIT_FEN) {
  const usedFen = dailyCostFen();
  return {
    usedFen,
    limitFen,
    over: usedFen >= limitFen,
    usedYuan: (usedFen / 100).toFixed(2),
    limitYuan: (limitFen / 100).toFixed(2),
  };
}

/** 成本统计（对账/毛利）：按 provider+action 聚合 */
export function getCostStats({ from, to } = {}) {
  const d = db();
  const where = [];
  const params = [];
  if (from) { where.push('ts>=?'); params.push(from); }
  if (to) { where.push('ts<=?'); params.push(to); }
  const sql = `SELECT provider, action, SUM(amountFen) totalFen, COUNT(*) n
               FROM costs ${where.length ? 'WHERE ' + where.join(' AND ') + ' AND ok=1' : 'WHERE ok=1'}
               GROUP BY provider, action ORDER BY totalFen DESC`;
  const rows = d.prepare(sql).all(...params);
  let totalFen = 0;
  for (const r of rows) totalFen += Number(r.totalFen) || 0;
  return { rows, totalFen, from: from || null, to: to || null };
}

/** 测试清理用：清空 costs 表 */
export function _clearAllForTest() {
  try { db().exec('DELETE FROM costs'); } catch { /* ignore */ }
}

/** 后台经营报表：按北京时间每日上游成本（分），只计 ok=1 */
export function getDailyCostSeries({ fromDay = '0000-00-00', toDay = '9999-99-99' } = {}) {
  const d = db();
  return d
    .prepare(`SELECT date(ts, '+8 hours') day, SUM(amountFen) fen, COUNT(*) n FROM costs
              WHERE ok=1 AND date(ts, '+8 hours')>=? AND date(ts, '+8 hours')<=?
              GROUP BY day ORDER BY day`)
    .all(fromDay, toDay)
    .map((r) => ({ day: r.day, fen: Number(r.fen) || 0, n: Number(r.n) || 0 }));
}

/** 后台经营报表：每个用户累计上游成本（分） */
export function getCostByUser() {
  const d = db();
  return d
    .prepare("SELECT userId, SUM(amountFen) fen FROM costs WHERE ok=1 AND userId IS NOT NULL AND userId<>'' GROUP BY userId")
    .all()
    .map((r) => ({ userId: r.userId, fen: Number(r.fen) || 0 }));
}
