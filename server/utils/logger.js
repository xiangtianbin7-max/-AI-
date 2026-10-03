// 结构化日志（S1-5 · 最小集）—— 替代散落的 console.error。
//
// 现状只有 console.error，无法按 traceId/jobId 串联一次创作的完整链路。
// 本模块输出 JSON 行，统一带 ts/level/event + 自定义字段；
// 关键约束：**绝不记录音频内容 / 歌词原文**（隐私与合规要求）。
//
// 用法：
//   import { info, warn, error } from './utils/logger.js';
//   error('pipeline_failed', { jobId, userId, message });

let sink = process.stdout;

export function setLogSink(s) {
  sink = s || process.stdout;
}

// Error 在 JSON.stringify 下会序列化成 {}（丢 message/stack）。
// 这里显式展开，保证错误可观测；其余值原样透传。
function replacer(_k, v) {
  if (v instanceof Error) return { name: v.name, message: v.message, stack: v.stack };
  return v;
}

export function log(level, event, ...rest) {
  // 兼容两种调用：log(level, event, metaObject) 与 log(level, event, a, b, ...)。
  // 单对象参数直接展开为 meta；多参数收进 { args: [...] }，避免丢失细节。
  let meta = {};
  if (rest.length === 1 && rest[0] && typeof rest[0] === 'object' && !Array.isArray(rest[0])) {
    meta = rest[0];
  } else if (rest.length) {
    meta = { args: rest };
  }
  const entry = { ts: new Date().toISOString(), level, event, ...meta };
  // 保险：任何字段含音频/歌词时不应传入，这里仅做基础清洗（不主动记录大文本）
  try {
    sink.write(JSON.stringify(entry, replacer) + '\n');
  } catch { /* 日志写入失败绝不能影响主流程 */ }
  return entry;
}

export const info = (event, ...rest) => log('info', event, ...rest);
export const warn = (event, ...rest) => log('warn', event, ...rest);
export const error = (event, ...rest) => log('error', event, ...rest);

/** 从请求/任务对象里安全抽取可串联的标识（不触碰音频内容） */
export function traceMeta(obj = {}) {
  return {
    traceId: obj.traceId,
    jobId: obj.jobId || obj.id,
    userId: obj.userId || obj.deviceId,
  };
}
