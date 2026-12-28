// 超时未付订单：先问微信这笔到底付没付，再决定入账还是关闭。
//
// 为什么不直接按时间关：用户付了款但回调丢了，直接关就成了「钱扣了、次数没到」。
// 先查单：微信说付了 → 入账（与回调、用户主动查单共用同一个幂等闸门，不会重复加次数）；
// 微信说没付 / 没有这笔 → 按原因关闭，后台「付款健康」就能分清卡在哪一步。
// 关闭后如果用户其实又付了（极少见），回调照样能把已关闭订单标成已付并入账（markPaid 不拒绝 closed）。

/** 关闭原因：写进订单 closeReason，后台按这些分组。文字给人看，key 给程序用。 */
export const CLOSE_REASONS = Object.freeze({
  no_wx_order: '付款面板没打开（微信侧没有这笔订单）',
  unpaid: '打开了付款面板但没付（超时）',
  user_cancel: '用户在微信侧取消',
  wx_closed: '微信侧已关闭',
  wx_failed: '微信侧支付失败',
  refunded: '已退款',
  query_failed: '向微信查询一直失败（超过 24 小时）',
  timeout: '超时未付（没有向微信核对）',
});

/** 旧版只按时间关闭，原因写的是「超过 N 分钟未支付」 */
const LEGACY_RE = /^超过 \d+ 分钟未支付$/;

export function closeReasonKey(text) {
  const t = String(text || '');
  if (!t) return '';
  for (const [k, v] of Object.entries(CLOSE_REASONS)) if (v === t) return k;
  if (LEGACY_RE.test(t)) return 'legacy';
  return 'other';
}

export const CLOSE_REASON_LABEL = Object.freeze({
  ...CLOSE_REASONS,
  legacy: '超时未付（旧记录，当时没向微信核对）',
  other: '其他',
});

/**
 * 处理一批超时的待支付订单。依赖全部注入，方便测试，也不在这里碰数据库或微信。
 *
 * @param {object} p
 * @param {Array}    p.pending  待支付订单（status=pending）
 * @param {Function} p.check    async (order) => {state:'paid'} | {state:'unpaid', reason} | {state:'unknown', error}
 *                              state=paid 时 check 自己已完成入账
 * @param {Function} p.close    async (order, reasonText) => {ok}
 * @param {number}   [p.now]
 * @param {number}   [p.ttlMin=30]        下单多久后才去核对
 * @param {number}   [p.giveUpHours=24]   一直查不到结果，多久后放弃并关闭
 * @param {number}   [p.max=30]           一次最多向微信查几笔，避免刷接口
 */
export async function reconcileStaleOrders({ pending, check, close, now = Date.now(), ttlMin = 30, giveUpHours = 24, max = 30 } = {}) {
  const out = { ok: true, scanned: 0, checked: 0, credited: 0, closed: 0, kept: 0, byReason: {}, errors: [] };
  const due = (pending || [])
    .filter((o) => {
      const t = Date.parse(o?.createdAt || '');
      return Number.isFinite(t) && now - t >= ttlMin * 60 * 1000;
    })
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  out.scanned = due.length;
  for (const order of due.slice(0, Math.max(0, max))) {
    out.checked++;
    let r;
    try {
      r = (await check(order)) || { state: 'unknown', error: 'no result' };
    } catch (e) {
      r = { state: 'unknown', error: String(e?.message || e) };
    }
    if (r.state === 'paid') {
      out.credited++;
      continue;
    }
    let key = r.state === 'unpaid' ? String(r.reason || 'timeout') : '';
    if (!key) {
      const age = now - Date.parse(order.createdAt);
      if (age < giveUpHours * 3600 * 1000) {
        out.kept++;
        if (out.errors.length < 5) out.errors.push(String(r.error || '').slice(0, 160));
        continue;
      }
      key = 'query_failed';
    }
    if (!CLOSE_REASONS[key]) key = 'timeout';
    const c = await close(order, CLOSE_REASONS[key]);
    if (c?.ok) {
      out.closed++;
      out.byReason[key] = (out.byReason[key] || 0) + 1;
    }
  }
  return out;
}

/** 微信虚拟支付 query_order 的 status → 本地结论 */
export function virtualStatusOutcome(status) {
  const s = Number(status);
  if ([2, 3, 4].includes(s)) return { paid: true };
  if (s === 0 || s === 1) return { paid: false, reason: 'unpaid' };
  if (s === 5) return { paid: false, reason: 'refunded' };
  if (s === 6) return { paid: false, reason: 'wx_closed' };
  if (s === 7) return { paid: false, reason: 'wx_failed' };
  if (s === 8) return { paid: false, reason: 'user_cancel' };
  return { paid: false, reason: '' };
}

/** 微信说「数据不存在」：这笔单从没到过微信（多半是付款面板没打开） */
export function isNoSuchWxOrder(err) {
  return /268490002|数据不存在/.test(String(err?.message || err || ''));
}

/** 微信支付（网页扫码）trade_state → 本地结论 */
export function nativeTradeOutcome(tradeState) {
  const s = String(tradeState || '');
  if (s === 'SUCCESS') return { paid: true };
  if (s === 'NOTPAY' || s === 'USERPAYING') return { paid: false, reason: 'unpaid' };
  if (s === 'CLOSED' || s === 'REVOKED') return { paid: false, reason: 'wx_closed' };
  if (s === 'PAYERROR') return { paid: false, reason: 'wx_failed' };
  if (s === 'REFUND') return { paid: false, reason: 'refunded' };
  return { paid: false, reason: '' };
}

/** 微信支付 v3 查单「订单不存在」 */
export function isNoSuchNativeOrder(err) {
  return /ORDER_NOT_EXIST|订单不存在/.test(String(err?.message || err || ''));
}
