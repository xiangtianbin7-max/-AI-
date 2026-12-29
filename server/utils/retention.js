// 记录保留期（2026-12-29 体检报告）：审计、举报、风控这些 NDJSON 原来只增不删，
// 读的时候还要整份读进内存。这里按时间把过期的行删掉，文件大小就有了上限。
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

/** 保留天数：环境变量优先，非正数或非法值用默认 */
export function retentionDays(name, fallback) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * 删掉 NDJSON 里 ts 早于 days 天前的行（解析不了的行保留，宁可多留不误删）。
 * @returns {{kept:number, removed:number}}
 */
export function pruneNdjson(file, days, now = Date.now()) {
  if (!file || !existsSync(file)) return { kept: 0, removed: 0 };
  const cutoff = now - days * 24 * 3600 * 1000;
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
  const keep = [];
  for (const l of lines) {
    let ts = NaN;
    try {
      ts = Date.parse(JSON.parse(l).ts);
    } catch { /* 坏行保留 */ }
    if (Number.isFinite(ts) && ts < cutoff) continue;
    keep.push(l);
  }
  const removed = lines.length - keep.length;
  if (removed > 0) {
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, keep.length ? keep.join('\n') + '\n' : '');
    renameSync(tmp, file);
  }
  return { kept: keep.length, removed };
}
