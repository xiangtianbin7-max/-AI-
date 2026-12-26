// 歌曲短码：海报上的小程序码只能带 32 个字符的 scene，放不下 jobId + 分享凭证，
// 所以给每首歌（jobId + A/B 面）发一个 10 位随机短码，scene 写 "s=<短码>"。
//
// 安全边界：短码等同于一条分享链接（只读、只能听这一首），不是账号凭证。
//   - 10 位 base62 随机（约 59 bit），配合接口限流，枚举不可行；
//   - 同一首歌重复生成返回同一个码，海报重存不会产生一堆新码；
//   - 只存 jobId / side / 时间，不存任何用户信息。

import { randomBytes } from 'node:crypto';
import { getDb } from './db.js';

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export const SHARE_CODE_LENGTH = 10;
const CODE_RE = new RegExp(`^[0-9A-Za-z]{${SHARE_CODE_LENGTH}}$`);
const JOB_RE = /^job_[A-Za-z0-9_]{4,64}$/;

const MIGRATE = (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS share_codes (
    code      TEXT PRIMARY KEY,
    jobId     TEXT NOT NULL,
    side      INTEGER NOT NULL DEFAULT 0,
    createdAt INTEGER NOT NULL,
    UNIQUE(jobId, side)
  )`);
};

function db(opts) {
  const dir = (opts && opts.dir) || process.env.SHARE_CODE_STORE_DIR || undefined;
  return getDb('sharecodes', { dir, migrate: MIGRATE });
}

function randomCode() {
  // 62 不整除 256：丢弃 >= 248 的字节，避免取模偏差
  let out = '';
  while (out.length < SHARE_CODE_LENGTH) {
    for (const b of randomBytes(16)) {
      if (b >= 248) continue;
      out += ALPHABET[b % 62];
      if (out.length === SHARE_CODE_LENGTH) break;
    }
  }
  return out;
}

export function isShareCode(code) {
  return CODE_RE.test(String(code || ''));
}

export function isJobId(jobId) {
  return JOB_RE.test(String(jobId || ''));
}

/** 取（没有就建）一首歌的短码。jobId 格式不对时抛错。 */
export function shareCodeFor({ jobId, side = 0 }, opts = {}) {
  const j = String(jobId || '');
  const s = Number(side) === 1 ? 1 : 0;
  if (!isJobId(j)) throw new Error('shareCodeFor: bad jobId');
  const d = db(opts);
  const existing = d.prepare('SELECT code FROM share_codes WHERE jobId=? AND side=?').get(j, s);
  if (existing) return String(existing.code);
  for (let i = 0; i < 5; i++) {
    const code = randomCode();
    try {
      d.prepare('INSERT INTO share_codes(code, jobId, side, createdAt) VALUES (?,?,?,?)').run(code, j, s, Date.now());
      return code;
    } catch (e) {
      // 并发下同一首歌可能刚被别的请求建好；码撞了就重抽
      const again = d.prepare('SELECT code FROM share_codes WHERE jobId=? AND side=?').get(j, s);
      if (again) return String(again.code);
    }
  }
  throw new Error('shareCodeFor: could not allocate');
}

/** 短码 → { jobId, side }；不存在或格式不对返回 null。 */
export function resolveShareCode(code, opts = {}) {
  if (!isShareCode(code)) return null;
  const row = db(opts).prepare('SELECT jobId, side FROM share_codes WHERE code=?').get(String(code));
  return row ? { jobId: String(row.jobId), side: Number(row.side) === 1 ? 1 : 0 } : null;
}
