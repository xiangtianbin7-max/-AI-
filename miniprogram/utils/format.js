/** 展示格式化：与网页版保持一致的口径 */

/** 秒 → mm:ss */
function mmss(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

/** 时间戳 → 相对时间（刚刚 / 3 分钟前 / 昨天 / 03-14） */
function fromNow(ts) {
  const t = Number(ts) || 0;
  if (!t) return '';
  const d = Date.now() - t;
  if (d < 60_000) return '刚刚';
  if (d < 3_600_000) return `${Math.floor(d / 60_000)} 分钟前`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)} 小时前`;
  if (d < 172_800_000) return '昨天';
  const dt = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}

/** 分 → ¥x.xx */
function yuan(fen) {
  return `¥${((Number(fen) || 0) / 100).toFixed(2)}`;
}

/** 生成随机幂等键：一次创作一个，重试复用，防止连点重复扣费 */
function idemKey() {
  return `mp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

module.exports = { mmss, fromNow, yuan, idemKey };
