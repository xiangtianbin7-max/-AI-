// 行为事件库：用户从哪里来、在首页停留多久、有没有看懂、试没试生成、分没分享、做没做 MV。
//
// 设计约束：
//   1. 只记「做了什么」，不记「内容」：不存音频、歌词、昵称、IP、手机号。props 只收白名单键，
//      值截断到 48 字符，统计用的短标识（cleanToken）之外一律丢弃。
//   2. 记录失败绝不影响主流程：所有写入都吞掉异常（旁路观测，与 costStore 同一原则）。
//   3. 时间按北京时间切日（day / hour 列），后台的「今天」「几点活跃」才对得上运营直觉。
//   4. 用户标识 uid：有登录令牌用 userId；没有（例如好友点开分享页、还没建会话）用 a:<设备匿名 ID>。
//      之后同一设备拿到令牌时，把这台设备之前的匿名事件补挂到 userId（linkAnon）。

import { getDb } from './db.js';
import { classifyMiniLaunch, classifyWebVisit, cleanToken } from '../analytics/channels.js';

const CN_OFFSET_MS = 8 * 3600 * 1000;
const MAX_DUR_MS = 30 * 60 * 1000;
const MAX_BATCH = 50;

/** 事件白名单：事件名 → 允许的 props 键。不在表里的事件直接丢弃。 */
export const EVENTS = {
  app_launch: ['scene', 'ch', 'gdt_vid', 'weixinadinfo', 'utm_source', 'utm_medium', 'utm_campaign', 'hasShareToken', 'path'],
  web_visit: ['utm_source', 'utm_medium', 'utm_campaign', 'gdt_vid', 'click_id', 'referrer', 'host', 'path'],
  page_view: ['page'],
  page_leave: ['page'],
  home_action: ['action'],
  record_start: ['page'],
  record_done: ['sec'],
  song_play: ['variant', 'page'],
  // 歌曲质量信号：听完整首 / 结果页「喜欢 · 一般」
  song_end: ['variant', 'page'],
  song_like: ['v', 'variant'],
  // 小程序运行时错误：只记错误类型和页面，绝不记内容
  client_error: ['kind', 'page'],
  // 「歌做好了」订阅消息授权结果
  notify_opt: ['v'],
  share_open: ['target', 'page'],
  mv_start: ['photos'],
  download: ['format', 'variant'],
  pay_open: ['sku'],
  // 付款失败：阶段 / 原因分类 / 微信原始错误码 / 支付方式 / 手机系统。不含订单号和用户信息
  pay_fail: ['phase', 'reason', 'code', 'mode', 'os'],
  profile_set: ['field'],
  survey_answer: ['q', 'a'],
  web_login: ['step'],
  homepage: ['action', 'src'],
  showcase: ['action', 'id'],
  pro_option: ['option', 'value'],
  // 以下只由服务端写（客户端上报同名事件会被拒绝，见 CLIENT_FORBIDDEN）
  generate_submit: ['jobId', 'bucket', 'platform', 'pro', 'ref'],
  generate_success: ['jobId', 'sec'],
  generate_fail: ['jobId'],
  share_view: ['jobId', 'ownerId', 'side'],
  mv_done: ['variant', 'cached'],
};

/** 只能由服务端产生的事件：客户端伪造这些会让漏斗数据失真 */
const CLIENT_FORBIDDEN = new Set(['generate_submit', 'generate_success', 'generate_fail', 'share_view', 'mv_done']);
const NUMERIC_PROPS = new Set(['scene', 'sec', 'photos', 'side']);
const BOOL_PROPS = new Set(['pro', 'hasShareToken', 'cached']);

const MIGRATE = (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS events (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    ts        INTEGER NOT NULL,
    day       TEXT NOT NULL,
    hour      INTEGER NOT NULL,
    uid       TEXT NOT NULL,
    userId    TEXT NOT NULL DEFAULT '',
    anonId    TEXT NOT NULL DEFAULT '',
    sessionId TEXT NOT NULL DEFAULT '',
    platform  TEXT NOT NULL DEFAULT '',
    src       TEXT NOT NULL DEFAULT 'client',
    event     TEXT NOT NULL,
    page      TEXT NOT NULL DEFAULT '',
    durMs     INTEGER NOT NULL DEFAULT 0,
    props     TEXT NOT NULL DEFAULT '{}'
  )`);
  d.exec('CREATE INDEX IF NOT EXISTS ev_day_event ON events(day, event)');
  d.exec('CREATE INDEX IF NOT EXISTS ev_uid ON events(uid, ts)');
  d.exec('CREATE INDEX IF NOT EXISTS ev_anon ON events(anonId)');
  d.exec('CREATE INDEX IF NOT EXISTS ev_session ON events(sessionId)');
  d.exec('CREATE INDEX IF NOT EXISTS ev_event ON events(event)');
  // 首次触达归因：每个 uid 只记第一次进入的渠道（拉新归属），并另存最近一次渠道（回访分析）
  d.exec(`CREATE TABLE IF NOT EXISTS attribution (
    uid         TEXT PRIMARY KEY,
    firstTs     INTEGER NOT NULL,
    platform    TEXT NOT NULL DEFAULT '',
    channel     TEXT NOT NULL DEFAULT 'unknown',
    scene       INTEGER NOT NULL DEFAULT 0,
    campaign    TEXT NOT NULL DEFAULT '',
    adClickId   TEXT NOT NULL DEFAULT '',
    source      TEXT NOT NULL DEFAULT '',
    lastTs      INTEGER NOT NULL DEFAULT 0,
    lastChannel TEXT NOT NULL DEFAULT ''
  )`);
  d.exec('CREATE INDEX IF NOT EXISTS attr_channel ON attribution(channel)');
  // 广告花费：投放平台的消耗数据我们拿不到（除非接腾讯广告 Marketing API），先由运营每天录入
  d.exec(`CREATE TABLE IF NOT EXISTS ad_spend (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    day         TEXT NOT NULL,
    channel     TEXT NOT NULL,
    campaign    TEXT NOT NULL DEFAULT '',
    spendFen    INTEGER NOT NULL DEFAULT 0,
    impressions INTEGER NOT NULL DEFAULT 0,
    clicks      INTEGER NOT NULL DEFAULT 0,
    note        TEXT NOT NULL DEFAULT '',
    updatedAt   TEXT NOT NULL,
    UNIQUE(day, channel, campaign)
  )`);
  d.exec(`CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`);
};

function db(opts) {
  const dir = (opts && opts.dir) || process.env.ANALYTICS_STORE_DIR || 'data/analytics';
  return getDb('analytics', { dir, migrate: MIGRATE });
}

/** 北京时间的日期 YYYY-MM-DD 与小时 */
export function cnDay(ts) {
  return new Date(Number(ts) + CN_OFFSET_MS).toISOString().slice(0, 10);
}
export function cnHour(ts) {
  return new Date(Number(ts) + CN_OFFSET_MS).getUTCHours();
}

function sanitizeProps(event, raw) {
  const allowed = EVENTS[event] || [];
  const out = {};
  const src = raw && typeof raw === 'object' ? raw : {};
  for (const k of allowed) {
    if (!(k in src)) continue;
    const v = src[k];
    if (NUMERIC_PROPS.has(k)) {
      const n = Number(v);
      if (Number.isFinite(n)) out[k] = Math.max(0, Math.min(1e6, Math.round(n * 10) / 10));
    } else if (BOOL_PROPS.has(k)) {
      out[k] = Boolean(v);
    } else if (k === 'referrer') {
      // 只留来源域名，不留完整 URL（URL 里可能带别人的参数）
      try { out[k] = new URL(String(v)).hostname.slice(0, 64); } catch { /* drop */ }
    } else {
      const s = cleanToken(v, 48);
      if (s) out[k] = s;
    }
  }
  return out;
}

function getMetaRow(d, key) {
  const r = d.prepare('SELECT value FROM meta WHERE key=?').get(key);
  return r ? r.value : null;
}

export function getMeta(key, opts) {
  try { return getMetaRow(db(opts), key); } catch { return null; }
}

export function setMeta(key, value, opts) {
  db(opts).prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
}

/** 行为采集从哪天开始（之前注册的用户来源记为「采集前注册」） */
export function trackingStartedAt(opts) {
  const v = Number(getMeta('tracking_started_at', opts));
  return Number.isFinite(v) && v > 0 ? v : 0;
}

function insertEvent(d, row) {
  d.prepare(
    `INSERT INTO events(ts,day,hour,uid,userId,anonId,sessionId,platform,src,event,page,durMs,props)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    row.ts, cnDay(row.ts), cnHour(row.ts), row.uid, row.userId, row.anonId, row.sessionId,
    row.platform, row.src, row.event, row.page, row.durMs, JSON.stringify(row.props || {}),
  );
}

function touchAttribution(d, uid, ts, platform, cls) {
  const existing = d.prepare('SELECT uid FROM attribution WHERE uid=?').get(uid);
  if (!existing) {
    d.prepare(
      `INSERT INTO attribution(uid,firstTs,platform,channel,scene,campaign,adClickId,source,lastTs,lastChannel)
       VALUES(?,?,?,?,?,?,?,?,?,?)`,
    ).run(uid, ts, platform, cls.channel, cls.scene || 0, cls.campaign || '', cls.adClickId || '', cls.source || '', ts, cls.channel);
  } else {
    d.prepare('UPDATE attribution SET lastTs=?, lastChannel=? WHERE uid=? AND lastTs<=?').run(ts, cls.channel, uid, ts);
  }
}

/**
 * 客户端批量上报。
 * @param {Array<{e:string,t?:number,p?:object,s?:string,pg?:string,d?:number}>} events
 * @param {{userId?:string, anonId?:string, platform?:'mp'|'web', now?:number}} ident
 */
export function recordClientEvents(events, ident = {}, opts = {}) {
  const list = Array.isArray(events) ? events.slice(0, MAX_BATCH) : [];
  const now = Number(ident.now) || Date.now();
  const userId = cleanToken(ident.userId, 80);
  const anonId = cleanToken(ident.anonId, 80);
  const platform = ident.platform === 'web' ? 'web' : 'mp';
  const uid = userId || (anonId ? `a:${anonId}` : '');
  if (!uid) return { ok: false, accepted: 0, dropped: list.length, reason: 'no_identity' };

  let accepted = 0;
  let dropped = 0;
  try {
    const d = db(opts);
    d.exec('BEGIN IMMEDIATE');
    try {
      if (!getMetaRow(d, 'tracking_started_at')) {
        d.prepare('INSERT OR IGNORE INTO meta(key,value) VALUES(?,?)').run('tracking_started_at', String(now));
      }
      for (const raw of list) {
        const event = String(raw?.e || '');
        if (!EVENTS[event] || CLIENT_FORBIDDEN.has(event)) { dropped++; continue; }
        let ts = Number(raw?.t);
        // 客户端时钟不可信：超出 [3 天前, 5 分钟后] 的一律按服务器时间
        if (!Number.isFinite(ts) || ts < now - 3 * 86400000 || ts > now + 300000) ts = now;
        let props = sanitizeProps(event, raw?.p);
        if (event === 'app_launch' || event === 'web_visit') {
          const cls = event === 'web_visit'
            ? classifyWebVisit(props)
            : classifyMiniLaunch({ scene: props.scene, query: props });
          props = {
            channel: cls.channel,
            ...(cls.scene ? { scene: cls.scene } : {}),
            ...(cls.campaign ? { campaign: cls.campaign } : {}),
            ...(cls.adClickId ? { adClickId: cls.adClickId } : {}),
            ...(props.hasShareToken ? { hasShareToken: true } : {}),
            ...(props.path ? { path: props.path } : {}),
          };
          touchAttribution(d, uid, ts, event === 'web_visit' ? 'web' : platform, cls);
        }
        const page = cleanToken(raw?.pg || props.page || '', 32);
        const durMs = event === 'page_leave' ? Math.max(0, Math.min(MAX_DUR_MS, Math.round(Number(raw?.d) || 0))) : 0;
        insertEvent(d, {
          ts, uid, userId, anonId, sessionId: cleanToken(raw?.s, 40), platform, src: 'client',
          event, page, durMs, props,
        });
        accepted++;
      }
      d.exec('COMMIT');
    } catch (e) {
      d.exec('ROLLBACK');
      throw e;
    }
  } catch (e) {
    return { ok: false, accepted: 0, dropped: list.length, reason: String(e?.message || e) };
  }
  if (userId && anonId) linkAnon(anonId, userId, opts);
  return { ok: true, accepted, dropped };
}

/** 服务端权威事件（生成、分享页被打开、MV 渲染）。失败只吞掉，不抛。 */
export function recordServerEvent(event, userId, props = {}, opts = {}) {
  try {
    if (!EVENTS[event]) return false;
    const uid = cleanToken(userId, 80) || 'server';
    const ts = Number(opts.now) || Date.now();
    insertEvent(db(opts), {
      ts, uid, userId: uid === 'server' ? '' : uid, anonId: '', sessionId: '', platform: cleanToken(props.platform, 8),
      src: 'server', event, page: '', durMs: 0, props: sanitizeProps(event, props),
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * 删掉 days 天前的明细事件。分享成就（share_view / generate_submit）和首次访问漏斗
 * （page_view / record_start / share_open）要看全时段，这些永远保留。
 */
export const KEEP_FOREVER_EVENTS = ['generate_submit', 'generate_success', 'generate_fail', 'share_view', 'mv_done', 'page_view', 'record_start', 'share_open'];
export function pruneEvents(days, opts = {}, now = Date.now()) {
  const keep = KEEP_FOREVER_EVENTS.map(() => '?').join(',');
  const r = db(opts).prepare(`DELETE FROM events WHERE ts < ? AND event NOT IN (${keep})`).run(now - days * 24 * 3600 * 1000, ...KEEP_FOREVER_EVENTS);
  return { removed: Number(r.changes || 0) };
}

/** 同一设备拿到登录令牌后，把它之前的匿名事件与首次触达归因挂到 userId 上 */
export function linkAnon(anonId, userId, opts = {}) {
  const a = cleanToken(anonId, 80);
  const u = cleanToken(userId, 80);
  if (!a || !u) return false;
  try {
    const d = db(opts);
    const anonUid = `a:${a}`;
    d.prepare("UPDATE events SET uid=?, userId=? WHERE anonId=? AND userId=''").run(u, u, a);
    const anonAttr = d.prepare('SELECT * FROM attribution WHERE uid=?').get(anonUid);
    if (anonAttr) {
      const mine = d.prepare('SELECT firstTs FROM attribution WHERE uid=?').get(u);
      if (!mine) d.prepare('UPDATE attribution SET uid=? WHERE uid=?').run(u, anonUid);
      else {
        if (Number(anonAttr.firstTs) < Number(mine.firstTs)) {
          d.prepare(
            'UPDATE attribution SET firstTs=?, platform=?, channel=?, scene=?, campaign=?, adClickId=?, source=? WHERE uid=?',
          ).run(anonAttr.firstTs, anonAttr.platform, anonAttr.channel, anonAttr.scene, anonAttr.campaign, anonAttr.adClickId, anonAttr.source, u);
        }
        d.prepare('DELETE FROM attribution WHERE uid=?').run(anonUid);
      }
    }
    return true;
  } catch {
    return false;
  }
}

// ───────────────────────── 查询（后台报表用） ─────────────────────────

export function listAttribution(opts = {}) {
  return db(opts).prepare('SELECT * FROM attribution').all().map((r) => ({
    uid: r.uid,
    firstTs: Number(r.firstTs),
    platform: r.platform,
    channel: r.channel,
    scene: Number(r.scene),
    campaign: r.campaign,
    adClickId: r.adClickId,
    source: r.source,
    lastTs: Number(r.lastTs),
    lastChannel: r.lastChannel,
  }));
}

/** 每天去重活跃 uid 数（有任意一条客户端事件即算活跃） */
export function dailyActiveUids({ fromDay, toDay }, opts = {}) {
  return db(opts)
    .prepare("SELECT day, uid FROM events WHERE day>=? AND day<=? AND src='client' AND uid NOT LIKE 'a:%' GROUP BY day, uid")
    .all(fromDay, toDay);
}

/** 每个 uid 在区间内做过哪些事件、各自第一次的时间 */
export function userEventFirsts({ fromDay, toDay, events }, opts = {}) {
  const names = (events || Object.keys(EVENTS)).filter((e) => EVENTS[e]);
  if (!names.length) return [];
  const ph = names.map(() => '?').join(',');
  return db(opts)
    .prepare(`SELECT uid, event, MIN(ts) firstTs, COUNT(*) n FROM events
              WHERE day>=? AND day<=? AND event IN (${ph}) GROUP BY uid, event`)
    .all(fromDay, toDay, ...names)
    .map((r) => ({ uid: r.uid, event: r.event, firstTs: Number(r.firstTs), n: Number(r.n) }));
}

/** 首页停留：每次离开首页记录的停留毫秒数 */
export function homeDwellSamples({ fromDay, toDay }, opts = {}) {
  return db(opts)
    .prepare("SELECT uid, durMs, ts FROM events WHERE day>=? AND day<=? AND event='page_leave' AND page='index' AND durMs>0")
    .all(fromDay, toDay)
    .map((r) => ({ uid: r.uid, durMs: Number(r.durMs), ts: Number(r.ts) }));
}

/** 每个会话：首页首次曝光时间、首个关键动作时间（用来算「多久才知道怎么用」） */
export function homeSessions({ fromDay, toDay }, opts = {}) {
  return db(opts)
    .prepare(`SELECT sessionId, uid,
                MIN(CASE WHEN event='page_view' AND page='index' THEN ts END) viewTs,
                MIN(CASE WHEN event IN ('home_action','record_start') THEN ts END) actionTs,
                MAX(CASE WHEN event='page_leave' AND page='index' THEN durMs END) maxDwell
              FROM events WHERE day>=? AND day<=? AND sessionId<>'' AND platform='mp'
              GROUP BY sessionId`)
    .all(fromDay, toDay)
    .filter((r) => r.viewTs != null)
    .map((r) => ({
      sessionId: r.sessionId,
      uid: r.uid,
      viewTs: Number(r.viewTs),
      actionTs: r.actionTs == null ? null : Number(r.actionTs),
      maxDwell: Number(r.maxDwell || 0),
    }));
}

/** 首页各类动作次数（看哪些元素被点、哪些被忽略） */
export function homeActionCounts({ fromDay, toDay }, opts = {}) {
  return db(opts)
    .prepare(`SELECT json_extract(props,'$.action') action, COUNT(*) n, COUNT(DISTINCT uid) users
              FROM events WHERE day>=? AND day<=? AND event='home_action' GROUP BY action ORDER BY n DESC`)
    .all(fromDay, toDay)
    .map((r) => ({ action: String(r.action || ''), n: Number(r.n), users: Number(r.users) }));
}

export function surveyCounts({ fromDay, toDay, q = 'home_clarity' }, opts = {}) {
  return db(opts)
    .prepare(`SELECT json_extract(props,'$.a') a, COUNT(DISTINCT uid) users FROM events
              WHERE day>=? AND day<=? AND event='survey_answer' AND json_extract(props,'$.q')=? GROUP BY a`)
    .all(fromDay, toDay, q)
    .map((r) => ({ answer: String(r.a || ''), users: Number(r.users) }));
}

/** 活跃时段：北京时间「星期 × 小时」的去重用户数 */
export function hourlyActivity({ fromDay, toDay }, opts = {}) {
  return db(opts)
    .prepare(`SELECT day, hour, COUNT(DISTINCT uid) users FROM events
              WHERE day>=? AND day<=? AND src='client' GROUP BY day, hour`)
    .all(fromDay, toDay)
    .map((r) => ({ day: r.day, hour: Number(r.hour), users: Number(r.users) }));
}

/** 分享明细：分享动作（按目标）与分享页被打开次数 */
export function shareStats({ fromDay, toDay }, opts = {}) {
  const d = db(opts);
  const byTarget = d
    .prepare(`SELECT json_extract(props,'$.target') target, COUNT(*) n, COUNT(DISTINCT uid) users
              FROM events WHERE day>=? AND day<=? AND event='share_open' GROUP BY target ORDER BY n DESC`)
    .all(fromDay, toDay)
    .map((r) => ({ target: String(r.target || ''), n: Number(r.n), users: Number(r.users) }));
  const views = d
    .prepare("SELECT COUNT(*) n FROM events WHERE day>=? AND day<=? AND event='share_view'")
    .get(fromDay, toDay);
  const landings = d
    .prepare(`SELECT COUNT(DISTINCT uid) users FROM events WHERE day>=? AND day<=? AND event='app_launch'
              AND json_extract(props,'$.hasShareToken')=1`)
    .get(fromDay, toDay);
  return { byTarget, shareViews: Number(views?.n || 0), shareLandingUsers: Number(landings?.users || 0) };
}

/**
 * 作者的成就感数据：每首歌被朋友打开了几次、几位朋友因为这首歌也做了一首。
 *   listens：share_view 由服务端在好友读取分享作品时写入（uid = 作者），同一 IP 30 分钟只记一次；
 *            旧事件没有 side，算在 A 面。键为 "jobId:side"。
 *   made：好友从分享页点「我也哼两句」后提交的生成（generate_submit.ref = 来源 jobId），
 *         按提交人去重、排除作者自己。键为 jobId。
 * 失败返回空结果，不影响作品页。
 */
export function shareReach(ownerId, opts = {}) {
  const out = { listens: {}, made: {} };
  try {
    const uid = cleanToken(ownerId, 80);
    if (!uid) return out;
    const d = db(opts);
    for (const r of d
      .prepare(`SELECT json_extract(props,'$.jobId') j, COALESCE(json_extract(props,'$.side'),0) s, COUNT(*) n
                FROM events WHERE uid=? AND event='share_view' GROUP BY j, s`)
      .all(uid)) {
      if (r.j) out.listens[`${r.j}:${Number(r.s) === 1 ? 1 : 0}`] = Number(r.n) || 0;
    }
    const mine = new Set(Object.keys(out.listens).map((k) => k.split(':')[0]));
    if (!mine.size) return out;
    for (const r of d
      .prepare(`SELECT json_extract(props,'$.ref') r, COUNT(DISTINCT uid) n FROM events
                WHERE event='generate_submit' AND json_extract(props,'$.ref') IS NOT NULL AND uid<>? GROUP BY r`)
      .all(uid)) {
      if (r.r && mine.has(String(r.r))) out.made[String(r.r)] = Number(r.n) || 0;
    }
  } catch { /* 统计旁路 */ }
  return out;
}

/** 单个用户的行为时间线（用户详情抽屉用） */
export function userTimeline(userId, { limit = 200 } = {}, opts = {}) {
  const u = cleanToken(userId, 80);
  if (!u) return [];
  return db(opts)
    .prepare('SELECT ts, event, page, durMs, props, platform, src FROM events WHERE uid=? ORDER BY ts DESC LIMIT ?')
    .all(u, Math.min(1000, Number(limit) || 200))
    .map((r) => ({
      ts: Number(r.ts),
      event: r.event,
      page: r.page,
      durMs: Number(r.durMs),
      props: safeJson(r.props),
      platform: r.platform,
      src: r.src,
    }));
}

/** 每个 uid 的事件总数与最近一次时间（用户列表「最近活跃」「行为次数」列） */
export function perUserActivity(opts = {}) {
  return db(opts)
    .prepare(`SELECT uid, COUNT(*) n, MAX(ts) lastTs,
                SUM(CASE WHEN event='share_open' THEN 1 ELSE 0 END) shares,
                SUM(CASE WHEN event='mv_done' THEN 1 ELSE 0 END) mvs,
                SUM(CASE WHEN event='download' THEN 1 ELSE 0 END) downloads,
                SUM(CASE WHEN event='page_leave' AND page='index' THEN durMs ELSE 0 END) homeMs
              FROM events WHERE uid NOT LIKE 'a:%' GROUP BY uid`)
    .all()
    .map((r) => ({
      uid: r.uid,
      n: Number(r.n),
      lastTs: Number(r.lastTs),
      shares: Number(r.shares),
      mvs: Number(r.mvs),
      downloads: Number(r.downloads),
      homeMs: Number(r.homeMs),
    }));
}

/** 广告转化明细：带点击 ID 的用户（可导出给投放平台做转化回传） */
export function adClickUsers(opts = {}) {
  return db(opts)
    .prepare("SELECT uid, firstTs, channel, campaign, adClickId FROM attribution WHERE adClickId<>'' ORDER BY firstTs DESC")
    .all()
    .map((r) => ({ uid: r.uid, firstTs: Number(r.firstTs), channel: r.channel, campaign: r.campaign, adClickId: r.adClickId }));
}

// ───────────────────────── 广告花费 ─────────────────────────

export function upsertAdSpend(row, opts = {}) {
  const day = String(row?.day || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { ok: false, error: '日期格式应为 YYYY-MM-DD' };
  const channel = cleanToken(row?.channel, 32);
  if (!channel) return { ok: false, error: '缺少渠道' };
  const campaign = cleanToken(row?.campaign, 48);
  const spendFen = Math.max(0, Math.round(Number(row?.spendFen) || 0));
  const impressions = Math.max(0, Math.round(Number(row?.impressions) || 0));
  const clicks = Math.max(0, Math.round(Number(row?.clicks) || 0));
  const note = String(row?.note || '').replace(/[\r\n]/g, ' ').slice(0, 80);
  db(opts)
    .prepare(
      `INSERT INTO ad_spend(day,channel,campaign,spendFen,impressions,clicks,note,updatedAt) VALUES(?,?,?,?,?,?,?,?)
       ON CONFLICT(day,channel,campaign) DO UPDATE SET spendFen=excluded.spendFen, impressions=excluded.impressions,
         clicks=excluded.clicks, note=excluded.note, updatedAt=excluded.updatedAt`,
    )
    .run(day, channel, campaign, spendFen, impressions, clicks, note, new Date().toISOString());
  return { ok: true };
}

export function listAdSpend({ fromDay = '0000-00-00', toDay = '9999-99-99' } = {}, opts = {}) {
  return db(opts)
    .prepare('SELECT * FROM ad_spend WHERE day>=? AND day<=? ORDER BY day DESC, channel')
    .all(fromDay, toDay)
    .map((r) => ({
      id: Number(r.id),
      day: r.day,
      channel: r.channel,
      campaign: r.campaign,
      spendFen: Number(r.spendFen),
      impressions: Number(r.impressions),
      clicks: Number(r.clicks),
      note: r.note,
      updatedAt: r.updatedAt,
    }));
}

export function deleteAdSpend(id, opts = {}) {
  const r = db(opts).prepare('DELETE FROM ad_spend WHERE id=?').run(Number(id) || 0);
  return { ok: Number(r.changes) > 0 };
}

export function eventCount(opts = {}) {
  const r = db(opts).prepare('SELECT COUNT(*) n, MIN(ts) firstTs, MAX(ts) lastTs FROM events').get();
  return { events: Number(r?.n || 0), firstTs: Number(r?.firstTs || 0), lastTs: Number(r?.lastTs || 0) };
}

function safeJson(s) {
  try { return JSON.parse(s); } catch { return {}; }
}

export const __test = { sanitizeProps, CLIENT_FORBIDDEN, db };

// ───────────────────────── 质量与传播（后台「歌曲质量与传播」看板） ─────────────────────────

/**
 * 歌曲质量 + 运行健康的原始计数。
 *   - 播放 / 听完：song_play / song_end，按页面分（detail=作者自己，detail_friend=好友）
 *   - 喜欢：song_like，按 A/B 面分
 *   - 出歌耗时：generate_success.sec（服务端写，提交到做好的秒数）
 *   - 订阅消息授权：notify_opt
 *   - 运行时错误：client_error，按类型 + 页面
 */
export function qualityStats({ fromDay, toDay }, opts = {}) {
  const d = db(opts);
  const byPage = (event) => d
    .prepare(`SELECT page, json_extract(props,'$.page') p, COUNT(*) n, COUNT(DISTINCT uid) users
              FROM events WHERE day>=? AND day<=? AND event=? GROUP BY page, p`)
    .all(fromDay, toDay, event)
    .map((r) => ({ page: String(r.p || r.page || ''), n: Number(r.n), users: Number(r.users) }));
  const likes = d
    .prepare(`SELECT json_extract(props,'$.variant') variant, json_extract(props,'$.v') v, COUNT(*) n
              FROM events WHERE day>=? AND day<=? AND event='song_like' GROUP BY variant, v`)
    .all(fromDay, toDay)
    .map((r) => ({ variant: String(r.variant || ''), v: String(r.v || ''), n: Number(r.n) }));
  const speed = d
    .prepare(`SELECT day, json_extract(props,'$.sec') sec FROM events
              WHERE day>=? AND day<=? AND event='generate_success' AND json_extract(props,'$.sec') IS NOT NULL`)
    .all(fromDay, toDay)
    .map((r) => ({ day: r.day, sec: Number(r.sec) }))
    .filter((r) => Number.isFinite(r.sec));
  const outcome = d
    .prepare(`SELECT day, event, COUNT(*) n FROM events WHERE day>=? AND day<=?
              AND event IN ('generate_submit','generate_success','generate_fail') GROUP BY day, event`)
    .all(fromDay, toDay)
    .map((r) => ({ day: r.day, event: r.event, n: Number(r.n) }));
  const notifyOpt = d
    .prepare(`SELECT json_extract(props,'$.v') v, COUNT(*) n FROM events
              WHERE day>=? AND day<=? AND event='notify_opt' GROUP BY v`)
    .all(fromDay, toDay)
    .map((r) => ({ v: String(r.v || ''), n: Number(r.n) }));
  const errors = d
    .prepare(`SELECT json_extract(props,'$.kind') kind, json_extract(props,'$.page') page, COUNT(*) n, COUNT(DISTINCT uid) users
              FROM events WHERE day>=? AND day<=? AND event='client_error' GROUP BY kind, page ORDER BY n DESC LIMIT 20`)
    .all(fromDay, toDay)
    .map((r) => ({ kind: String(r.kind || ''), page: String(r.page || ''), n: Number(r.n), users: Number(r.users) }));
  const errorDaily = d
    .prepare(`SELECT day, COUNT(*) n FROM events WHERE day>=? AND day<=? AND event='client_error' GROUP BY day`)
    .all(fromDay, toDay)
    .map((r) => ({ day: r.day, n: Number(r.n) }));
  return { plays: byPage('song_play'), ends: byPage('song_end'), likes, speed, outcome, notifyOpt, errors, errorDaily };
}

/**
 * 分享 → 好友收听 → 好友也做了一首。
 *   sharers：点过分享的人；shareViews：好友打开分享页的次数（同 IP 同一面 30 分钟去重）；
 *   refCreators：从别人的歌进来、7 天内做了自己第一首的人（generate_submit.ref）。
 */
export function viralStats({ fromDay, toDay }, opts = {}) {
  const d = db(opts);
  const one = (sql, ...args) => Number(d.prepare(sql).get(...args)?.n || 0);
  const sharers = one(`SELECT COUNT(DISTINCT uid) n FROM events WHERE day>=? AND day<=? AND event='share_open'`, fromDay, toDay);
  const shares = one(`SELECT COUNT(*) n FROM events WHERE day>=? AND day<=? AND event='share_open'`, fromDay, toDay);
  const shareViews = one(`SELECT COUNT(*) n FROM events WHERE day>=? AND day<=? AND event='share_view'`, fromDay, toDay);
  const sharedSongs = one(`SELECT COUNT(DISTINCT json_extract(props,'$.jobId')) n FROM events WHERE day>=? AND day<=? AND event='share_view'`, fromDay, toDay);
  const refCreators = one(`SELECT COUNT(DISTINCT uid) n FROM events WHERE day>=? AND day<=? AND event='generate_submit'
                           AND COALESCE(json_extract(props,'$.ref'),'') <> ''`, fromDay, toDay);
  const daily = d
    .prepare(`SELECT day,
                SUM(CASE WHEN event='share_open' THEN 1 ELSE 0 END) shares,
                SUM(CASE WHEN event='share_view' THEN 1 ELSE 0 END) views,
                SUM(CASE WHEN event='generate_submit' AND COALESCE(json_extract(props,'$.ref'),'') <> '' THEN 1 ELSE 0 END) refs
              FROM events WHERE day>=? AND day<=? AND event IN ('share_open','share_view','generate_submit') GROUP BY day`)
    .all(fromDay, toDay)
    .map((r) => ({ day: r.day, shares: Number(r.shares), views: Number(r.views), refs: Number(r.refs) }));
  const topSongs = d
    .prepare(`SELECT json_extract(props,'$.jobId') jobId, COUNT(*) views FROM events
              WHERE day>=? AND day<=? AND event='share_view' GROUP BY jobId ORDER BY views DESC LIMIT 10`)
    .all(fromDay, toDay)
    .map((r) => ({ jobId: String(r.jobId || ''), views: Number(r.views) }));
  const madeBy = new Map(d
    .prepare(`SELECT json_extract(props,'$.ref') ref, COUNT(DISTINCT uid) n FROM events
              WHERE day>=? AND day<=? AND event='generate_submit' AND COALESCE(json_extract(props,'$.ref'),'') <> '' GROUP BY ref`)
    .all(fromDay, toDay)
    .map((r) => [String(r.ref), Number(r.n)]));
  for (const s of topSongs) s.made = madeBy.get(s.jobId) || 0;
  return { sharers, shares, shareViews, sharedSongs, refCreators, daily, topSongs };
}

/**
 * 付款卡在哪：点了购买的人数 / 失败按原因、错误码、系统分组 / 每天失败数。
 * 只来自客户端 pay_open、pay_fail 事件；真正付成的笔数由订单库给出（见 reports.quality）。
 */
/**
 * 网页端漏斗计数（各步各自去重的人数，不是同一批人逐步追踪；网页量小，看趋势足够）。
 * 「在网页上生成」来自服务端 generate_submit.platform='web'，从 2026-12-28 版本起才有。
 */
export function webFunnelStats({ fromDay, toDay }, opts = {}) {
  const d = db(opts);
  const base = 'FROM events WHERE day>=? AND day<=?';
  const one = (sql) => Number(d.prepare(sql).get(fromDay, toDay)?.n || 0);
  const step = "json_extract(props,'$.step')";
  const action = "json_extract(props,'$.action')";
  return {
    visitors: one(`SELECT COUNT(DISTINCT uid) n ${base} AND event='web_visit'`),
    loginOpen: one(`SELECT COUNT(DISTINCT uid) n ${base} AND event='web_login' AND (${step} IN ('open','open_from_works','show_code') OR ${step} LIKE 'need_%')`),
    loginOk: one(`SELECT COUNT(DISTINCT uid) n ${base} AND event='web_login' AND ${step}='confirmed'`),
    generated: one(`SELECT COUNT(DISTINCT uid) n ${base} AND event='generate_submit' AND platform='web'`),
    generations: one(`SELECT COUNT(*) n ${base} AND event='generate_submit' AND platform='web'`),
    homepagePublishers: one(`SELECT COUNT(DISTINCT uid) n ${base} AND event='homepage' AND ${action}='publish'`),
    homepageViews: one(`SELECT COUNT(*) n ${base} AND event='homepage' AND ${action}='view'`),
    homepagePlays: one(`SELECT COUNT(*) n ${base} AND event='homepage' AND ${action}='play'`),
    homepageCta: one(`SELECT COUNT(*) n ${base} AND event='homepage' AND ${action}='cta'`),
    showcasePlays: one(`SELECT COUNT(*) n ${base} AND event='showcase' AND ${action}='play'`),
    showcaseListeners: one(`SELECT COUNT(DISTINCT uid) n ${base} AND event='showcase' AND ${action}='play'`),
  };
}

export function payFailStats({ fromDay, toDay }, opts = {}) {
  const d = db(opts);
  const opens = d
    .prepare(`SELECT COUNT(*) n, COUNT(DISTINCT uid) users FROM events WHERE day>=? AND day<=? AND event='pay_open'`)
    .get(fromDay, toDay);
  const rows = d
    .prepare(`SELECT json_extract(props,'$.phase') phase, json_extract(props,'$.reason') reason,
                     json_extract(props,'$.code') code, json_extract(props,'$.os') os,
                     COUNT(*) n, COUNT(DISTINCT uid) users
              FROM events WHERE day>=? AND day<=? AND event='pay_fail'
              GROUP BY phase, reason, code, os ORDER BY n DESC`)
    .all(fromDay, toDay)
    .map((r) => ({
      phase: String(r.phase || ''), reason: String(r.reason || 'other'), code: String(r.code || ''),
      os: String(r.os || ''), n: Number(r.n), users: Number(r.users),
    }));
  const daily = d
    .prepare(`SELECT day, COUNT(*) n FROM events WHERE day>=? AND day<=? AND event='pay_fail'
              AND COALESCE(json_extract(props,'$.reason'),'') <> 'cancel' GROUP BY day`)
    .all(fromDay, toDay)
    .map((r) => ({ day: String(r.day), n: Number(r.n) }));
  return { opens: Number(opens?.n || 0), openUsers: Number(opens?.users || 0), rows, daily };
}
