// 「我的歌曲主页」：每个人可以把自己挑的几首歌放到一个公开页面 hum2.cn/u/<短码>，
// 发给朋友直接听，朋友也能一键去小程序自己做一首。
//
// 隐私边界：
//   - 默认关闭；只有作者在网页上点「公开」才生效，随时可以关掉（关掉后链接立刻失效）；
//   - 只公开作者亲手勾选的歌（最多 MAX_PICKS 首，存作品库的作品 id），不公开账号、手机号、openid 等任何身份信息；
//   - 用作品库（保留 60 天、标星不过期）而不是生成任务记录（7 天就清理），旧歌也能一直播放；
//   - 短码 10 位 base62 随机，等同于一条只读分享链接，不是账号凭证。

import { randomBytes } from 'node:crypto';
import { getDb } from './db.js';

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export const HOMEPAGE_CODE_LENGTH = 10;
export const MAX_PICKS = 30;
export const MAX_TITLE = 24;
const CODE_RE = new RegExp(`^[0-9A-Za-z]{${HOMEPAGE_CODE_LENGTH}}$`);
const WORK_ID_RE = /^[A-Za-z0-9_.:-]{1,120}$/;

const MIGRATE = (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS homepages (
    userId    TEXT PRIMARY KEY,
    code      TEXT NOT NULL UNIQUE,
    enabled   INTEGER NOT NULL DEFAULT 0,
    title     TEXT NOT NULL DEFAULT '',
    picksJson TEXT NOT NULL DEFAULT '[]',
    createdAt INTEGER NOT NULL,
    updatedAt INTEGER NOT NULL
  )`);
};

function db(opts) {
  const dir = (opts && opts.dir) || process.env.HOMEPAGE_STORE_DIR || undefined;
  return getDb('homepages', { dir, migrate: MIGRATE });
}

function randomCode() {
  let out = '';
  while (out.length < HOMEPAGE_CODE_LENGTH) {
    for (const b of randomBytes(16)) {
      if (b >= 248) continue; // 避免取模偏差
      out += ALPHABET[b % 62];
      if (out.length === HOMEPAGE_CODE_LENGTH) break;
    }
  }
  return out;
}

export function isHomepageCode(code) {
  return CODE_RE.test(String(code || ''));
}

/** 只留合法、去重的作品 id，最多 MAX_PICKS 首，保持作者给的顺序。 */
export function cleanPicks(picks) {
  const out = [];
  for (const p of Array.isArray(picks) ? picks : []) {
    const id = String(p || '');
    if (!WORK_ID_RE.test(id) || out.includes(id)) continue;
    out.push(id);
    if (out.length >= MAX_PICKS) break;
  }
  return out;
}

/** 标题只留一行普通文字，去掉尖括号等，最多 MAX_TITLE 个字。 */
export function cleanTitle(title) {
  return String(title || '')
    .replace(/[\u0000-\u001f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TITLE);
}

function view(row) {
  if (!row) return null;
  let picks = [];
  try { picks = cleanPicks(JSON.parse(row.picksJson || '[]')); } catch { picks = []; }
  return {
    userId: String(row.userId),
    code: String(row.code),
    enabled: Number(row.enabled) === 1,
    title: String(row.title || ''),
    picks,
    createdAt: Number(row.createdAt) || 0,
    updatedAt: Number(row.updatedAt) || 0,
  };
}

export function getHomepage(userId, opts = {}) {
  return view(db(opts).prepare('SELECT * FROM homepages WHERE userId=?').get(String(userId || '')));
}

export function getHomepageByCode(code, opts = {}) {
  if (!isHomepageCode(code)) return null;
  return view(db(opts).prepare('SELECT * FROM homepages WHERE code=?').get(String(code)));
}

/** 保存设置（没有就新建并分配短码）。picks 由调用方先校验归属，这里只做格式清洗。 */
export function saveHomepage(userId, { enabled, title, picks } = {}, opts = {}) {
  const uid = String(userId || '').trim();
  if (!uid) throw new Error('saveHomepage: userId required');
  const d = db(opts);
  const now = Date.now();
  const existing = d.prepare('SELECT * FROM homepages WHERE userId=?').get(uid);
  const next = {
    enabled: enabled === undefined ? Number(existing?.enabled) === 1 : Boolean(enabled),
    title: title === undefined ? String(existing?.title || '') : cleanTitle(title),
    picks: picks === undefined ? (existing ? view(existing).picks : []) : cleanPicks(picks),
  };
  if (existing) {
    d.prepare('UPDATE homepages SET enabled=?, title=?, picksJson=?, updatedAt=? WHERE userId=?')
      .run(next.enabled ? 1 : 0, next.title, JSON.stringify(next.picks), now, uid);
    return getHomepage(uid, opts);
  }
  for (let i = 0; i < 5; i++) {
    try {
      d.prepare('INSERT INTO homepages(userId, code, enabled, title, picksJson, createdAt, updatedAt) VALUES (?,?,?,?,?,?,?)')
        .run(uid, randomCode(), next.enabled ? 1 : 0, next.title, JSON.stringify(next.picks), now, now);
      return getHomepage(uid, opts);
    } catch (e) {
      const again = d.prepare('SELECT * FROM homepages WHERE userId=?').get(uid);
      if (again) return saveHomepage(uid, { enabled, title, picks }, opts);
    }
  }
  throw new Error('saveHomepage: could not allocate code');
}
