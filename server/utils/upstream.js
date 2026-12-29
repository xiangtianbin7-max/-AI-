// 上游调用的两条公共规矩（2026-12-29 体检报告）：
//   1. 每个上游请求都有超时 —— 一个卡住的请求不能把后面排队的用户一起堵住；
//   2. 上游的原始报错只写进服务器日志，给用户看的是一句能看懂的话（不暴露中转站地址和返回原文）。

/** 读一个毫秒数环境变量；没设、不是正数时用默认值 */
export function envMs(name, fallback) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** fetch 的超时信号：上游超过 ms 毫秒没答完（含读完返回内容）就放弃 */
export function timeoutSignal(name, fallback) {
  return AbortSignal.timeout(envMs(name, fallback));
}

const SLOW = /超时|timeout|timed out|aborted/i;

/**
 * 出歌失败时给用户看的话。失败的单都会退还创作额度（settleJobCredits），所以统一这样说。
 * 原文请调用方自己写进日志。
 */
export function publicJobError(raw) {
  const s = String(raw?.message ?? raw ?? '');
  if (SLOW.test(s)) return '创作服务这次响应太慢，本次不消耗创作额度，请稍后重试';
  return '创作服务暂时出了点问题，本次不消耗创作额度，请稍后重试';
}
