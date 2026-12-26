// 「歌做好了」订阅消息
//
// 为什么：出歌要 1–2 分钟，用户在车上、在忙，很容易切走；切走的人不知道歌好了，就再也不回来。
// 微信订阅消息是一次性授权：用户点「生成」时同意一次，这首歌做好时我们发一条，不能多发。
//
// 配置（服务器 .env）：
//   SONG_READY_TEMPLATE_ID=<在公众平台「订阅消息」里选好的模板 ID>（不填 = 整个功能关闭，客户端也不弹授权）
//   SONG_READY_FIELDS=thing1=title,time2=time,thing3=tip
//       左边是模板里的字段名，右边是我们填的内容：title 歌名 / time 完成时间 / tip 一句提示 / status 「已完成」
//   SONG_READY_STATE=formal | trial | developer（跳转到哪个版本，默认 formal）
//
// 隐私：只存 jobId / userId / 时间；发送时现查 openid，不落库。

import { getDb } from '../store/db.js';
import { getUser } from '../store/userStore.js';
import { wechatAccessToken } from '../safety/moderation.js';
import { warn as logWarn } from '../utils/logger.js';

const MIGRATE = (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS song_ready_subs (
    jobId     TEXT PRIMARY KEY,
    userId    TEXT NOT NULL,
    createdAt INTEGER NOT NULL,
    sentAt    INTEGER,
    result    TEXT
  )`);
};

function db(opts) {
  const dir = (opts && opts.dir) || process.env.NOTIFY_STORE_DIR || undefined;
  return getDb('notify', { dir, migrate: MIGRATE });
}

export function songReadyTemplateId() {
  return String(process.env.SONG_READY_TEMPLATE_ID || '').trim();
}

/** 用户点「生成」时同意了订阅：记下这首歌 */
export function subscribeSongReady({ jobId, userId }, opts = {}) {
  if (!songReadyTemplateId() && !opts.force) return { ok: false, reason: 'disabled' };
  if (!jobId || !userId) return { ok: false, reason: 'missing' };
  db(opts)
    .prepare('INSERT OR IGNORE INTO song_ready_subs(jobId,userId,createdAt) VALUES(?,?,?)')
    .run(String(jobId), String(userId), Date.now());
  return { ok: true };
}

const DEFAULT_FIELDS = 'thing1=title,time2=time,thing3=tip';

/** "thing1=title,time2=time" → [['thing1','title'],['time2','time']] */
export function parseFieldMap(raw) {
  return String(raw || DEFAULT_FIELDS)
    .split(',')
    .map((p) => p.split('=').map((s) => s.trim()))
    .filter(([k, v]) => /^[a-z_]+\d+$/i.test(k || '') && ['title', 'time', 'tip', 'status'].includes(v || ''));
}

function cnTime(ts) {
  const d = new Date(ts + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/** 按微信字段类型截断：thing ≤20 字，phrase ≤5 字 */
function fit(key, value) {
  const s = String(value || '');
  if (/^thing/i.test(key)) return [...s].slice(0, 20).join('');
  if (/^phrase/i.test(key)) return [...s].slice(0, 5).join('');
  return s;
}

/** 组装模板数据（导出给测试） */
export function buildMessageData(job, fieldMap, now = Date.now()) {
  const values = {
    title: job.title || job.aiTitle || '你的新歌',
    time: cnTime(now),
    tip: '两首都做好了，点开听听',
    status: '已完成',
  };
  const data = {};
  for (const [key, src] of fieldMap) data[key] = { value: fit(key, values[src]) };
  return data;
}

/**
 * 这首歌做好了：如果用户订阅过，就发一条。每首歌最多一条（sentAt 防重）。
 * 失败只记日志，不影响出歌主流程。
 */
export async function notifySongReady(job, opts = {}) {
  const templateId = songReadyTemplateId();
  if (!templateId || !job || job.status !== 'success') return { ok: false, reason: 'skip' };
  const d = db(opts);
  const row = d.prepare('SELECT * FROM song_ready_subs WHERE jobId = ?').get(String(job.jobId));
  if (!row || row.sentAt) return { ok: false, reason: row ? 'sent' : 'not-subscribed' };
  // 先占位再发，避免两个轮询同时发两条
  const claimed = d.prepare('UPDATE song_ready_subs SET sentAt = ? WHERE jobId = ? AND sentAt IS NULL').run(Date.now(), row.jobId);
  if (!claimed.changes) return { ok: false, reason: 'sent' };

  try {
    const user = await (opts.getUser || getUser)(row.userId);
    const openid = user && user.identities && user.identities.openid;
    if (!openid) throw new Error('no-openid');
    const token = await (opts.getToken || wechatAccessToken)();
    const body = {
      touser: openid,
      template_id: templateId,
      page: `pages/detail/detail?jobId=${encodeURIComponent(row.jobId)}`,
      miniprogram_state: process.env.SONG_READY_STATE || 'formal',
      lang: 'zh_CN',
      data: buildMessageData(job, parseFieldMap(process.env.SONG_READY_FIELDS)),
    };
    const res = await (opts.fetchImpl || fetch)(
      `https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=${encodeURIComponent(token)}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    );
    const json = await res.json().catch(() => ({}));
    const result = json && json.errcode ? `err:${json.errcode}` : 'ok';
    d.prepare('UPDATE song_ready_subs SET result = ? WHERE jobId = ?').run(result, row.jobId);
    if (result !== 'ok') logWarn('song_ready_notify_failed', { jobId: row.jobId, errcode: json.errcode });
    return { ok: result === 'ok', result };
  } catch (e) {
    d.prepare('UPDATE song_ready_subs SET result = ? WHERE jobId = ?').run(`err:${String(e && e.message || e).slice(0, 40)}`, row.jobId);
    logWarn('song_ready_notify_failed', { jobId: row.jobId, error: String(e && e.message || e) });
    return { ok: false, reason: 'error' };
  }
}

/** 后台统计：订阅数 / 发送成功数 */
export function songReadyStats({ fromTs = 0, toTs = Date.now() } = {}, opts = {}) {
  const r = db(opts)
    .prepare(`SELECT COUNT(*) AS subs, SUM(CASE WHEN result = 'ok' THEN 1 ELSE 0 END) AS sent
              FROM song_ready_subs WHERE createdAt BETWEEN ? AND ?`)
    .get(fromTs, toTs);
  return { subs: r.subs || 0, sent: r.sent || 0 };
}
