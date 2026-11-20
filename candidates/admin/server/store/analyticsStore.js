import { getDb } from './db.js';

const TYPES = new Set(['login_success', 'visit_start', 'visit_end', 'page_end', 'record_start', 'generate_accepted', 'result_seen', 'play_start', 'share_attempt', 'pay_attempt', 'pay_cancel', 'pay_error']);
const PAGES = new Set(['index', 'generating', 'detail', 'works', 'mine', 'share', 'mv', 'orders']);
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(value);
const clipDuration = value => Number.isFinite(Number(value)) ? Math.max(0, Math.min(14400, Math.floor(Number(value)))) : 0;
function db() {
  return getDb('analytics', { dir: process.env.ANALYTICS_STORE_DIR || 'data/analytics', migrate: d => {
    d.exec(`CREATE TABLE IF NOT EXISTS events (
      eventId TEXT PRIMARY KEY, userId TEXT NOT NULL, type TEXT NOT NULL, at TEXT NOT NULL,
      sessionId TEXT NOT NULL DEFAULT '', page TEXT NOT NULL DEFAULT '', durationSec INTEGER NOT NULL DEFAULT 0,
      jobId TEXT NOT NULL DEFAULT '', songIndex INTEGER, variant TEXT NOT NULL DEFAULT '',
      scene TEXT NOT NULL DEFAULT '', campaign TEXT NOT NULL DEFAULT '', sku TEXT NOT NULL DEFAULT '', remaining INTEGER, seq INTEGER
    ); CREATE INDEX IF NOT EXISTS idx_events_user ON events(userId,at); CREATE INDEX IF NOT EXISTS idx_events_at ON events(at); CREATE INDEX IF NOT EXISTS idx_events_job ON events(jobId,songIndex,type);`);
    const cols = new Set(d.prepare('PRAGMA table_info(events)').all().map(r => r.name));
    if (!cols.has('sku')) d.exec("ALTER TABLE events ADD COLUMN sku TEXT NOT NULL DEFAULT ''");
    if (!cols.has('remaining')) d.exec('ALTER TABLE events ADD COLUMN remaining INTEGER');
    if (!cols.has('seq')) d.exec('ALTER TABLE events ADD COLUMN seq INTEGER');
  }});
}

// Only a small, explicitly enumerated set of fields is accepted; no lyrics, raw audio, photos or query strings.
export function recordEvent(userId, raw, now = new Date()) {
  if (!validId(userId) || !raw || !validId(raw.eventId) || !TYPES.has(raw.type) || !validId(raw.sessionId)) return { ok: false };
  const page = PAGES.has(raw.page) ? raw.page : '';
  if (raw.type === 'page_end' && !page) return { ok: false };
  const scene = /^\d{1,8}$/.test(String(raw.scene || '')) ? String(raw.scene) : '';
  const campaign = /^[a-zA-Z0-9_-]{1,48}$/.test(String(raw.campaign || '')) ? String(raw.campaign) : '';
  const jobId = validId(raw.jobId) ? raw.jobId : '';
  const songIndex = raw.songIndex === 0 || raw.songIndex === 1 ? raw.songIndex : null;
  const variant = ['full', 'short'].includes(raw.variant) ? raw.variant : '';
  const sku = /^[a-zA-Z0-9_-]{1,64}$/.test(String(raw.sku || '')) ? String(raw.sku) : '';
  const remaining = Number.isInteger(raw.remaining) && raw.remaining >= 0 && raw.remaining <= 100000 ? raw.remaining : null;
  const seq = Number.isInteger(raw.seq) && raw.seq > 0 && raw.seq <= 100000 ? raw.seq : null;
  const result = db().prepare('INSERT OR IGNORE INTO events(eventId,userId,type,at,sessionId,page,durationSec,jobId,songIndex,variant,scene,campaign,sku,remaining,seq) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(raw.eventId, userId, raw.type, now.toISOString(), raw.sessionId, page, clipDuration(raw.durationSec), jobId, songIndex, variant, scene, campaign, sku, remaining, seq);
  return { ok: true, duplicate: result.changes === 0 };
}

export function listEventsForUser(userId, limit = 200) {
  return db().prepare('SELECT eventId,type,at,sessionId,page,durationSec,jobId,songIndex,variant,scene,campaign,sku,remaining FROM events WHERE userId=? ORDER BY at DESC, rowid DESC LIMIT ?')
    .all(userId, Math.max(1, Math.min(500, Number(limit) || 200)));
}

export function getActionCountsForJobs(jobIds, type = 'play_start') {
  if (!['play_start','share_attempt'].includes(type)) throw new Error('不支持的统计类型');
  const ids = [...new Set(jobIds.filter(validId))];
  const totals = {};
  for (let i = 0; i < ids.length; i += 300) {
    const chunk = ids.slice(i, i + 300);
    const placeholders = chunk.map(() => '?').join(',');
    const rows = db().prepare(`SELECT jobId,songIndex,COUNT(*) AS plays FROM events WHERE type=? AND jobId IN (${placeholders}) AND songIndex IS NOT NULL GROUP BY jobId,songIndex`).all(type,...chunk);
    for (const row of rows) totals[`${row.jobId}:${row.songIndex}`] = Number(row.plays);
  }
  return totals;
}
export function getPlayCountsForJobs(jobIds) { return getActionCountsForJobs(jobIds, 'play_start'); }

// 只把同一账户、同一前台会话中按客户端顺序发生的动作连起来；后三步必须属于同一创作。
// 缺少序号、开始事件或任务标识的记录不猜补。分享只是发起，不是成功送达。
function groupedSessions(events) {
  const sessions = new Map();
  for (const e of events) {
    if (!e.userId || !e.sessionId || !Number.isInteger(e.seq) || e.seq < 1) continue;
    const key = `${e.userId}\u0000${e.sessionId}`;
    if (!sessions.has(key)) sessions.set(key, []);
    sessions.get(key).push(e);
  }
  return sessions;
}
export function summarizeCreationFunnel(events) {
  const sessions = groupedSessions(events);
  const counts = { visits:0, records:0, accepted:0, results:0, plays:0, shares:0 };
  for (const list of sessions.values()) {
    list.sort((a,b) => a.seq - b.seq);
    const start = list.find(e => e.type === 'visit_start');
    if (!start) continue;
    counts.visits++;
    const record = list.find(e => e.seq > start.seq && e.type === 'record_start');
    if (!record) continue; counts.records++;
    const gen = list.find(e => e.seq > record.seq && e.type === 'generate_accepted' && e.jobId);
    if (!gen) continue; counts.accepted++;
    const result = list.find(e => e.seq > gen.seq && e.type === 'result_seen' && e.jobId === gen.jobId);
    if (!result) continue; counts.results++;
    const play = list.find(e => e.seq > result.seq && e.type === 'play_start' && e.jobId === gen.jobId);
    if (!play) continue; counts.plays++;
    const share = list.find(e => e.seq > play.seq && e.type === 'share_attempt' && e.jobId === gen.jobId);
    if (share) counts.shares++;
  }
  return counts;
}
export function summarizeCampaignSessions(events) {
  const sources = new Map();
  for (const list of groupedSessions(events).values()) {
    list.sort((a,b) => a.seq-b.seq);
    const start = list.find(e => e.type === 'visit_start');
    if (!start) continue;
    const campaign = start.campaign || ''; const scene = start.scene || '';
    const key = `${scene}\u0000${campaign}`;
    if (!sources.has(key)) sources.set(key, { scene, campaign, visits:0, accepted:0, payAttempts:0 });
    const item = sources.get(key); item.visits++;
    if (list.some(e => e.seq > start.seq && e.type === 'generate_accepted')) item.accepted++;
    if (list.some(e => e.seq > start.seq && e.type === 'pay_attempt')) item.payAttempts++;
  }
  return [...sources.values()].sort((a,b) => b.visits-a.visits).slice(0,30);
}

export function getAnalyticsSummary() {
  const d = db();
  const funnelRows = d.prepare("SELECT userId,sessionId,seq,type,jobId,scene,campaign FROM events WHERE at >= datetime('now','-30 days') AND type IN ('visit_start','record_start','generate_accepted','result_seen','play_start','share_attempt','pay_attempt') LIMIT 100001").all();
  return {
    totalEvents: Number(d.prepare('SELECT COUNT(*) AS n FROM events').get().n),
    funnel: funnelRows.length > 100000 ? null : summarizeCreationFunnel(funnelRows),
    campaignSessions: funnelRows.length > 100000 ? null : summarizeCampaignSessions(funnelRows),
    earliestAt: d.prepare('SELECT MIN(at) AS at FROM events').get().at,
    daily: d.prepare("SELECT date(at, '+8 hours') AS day, COUNT(DISTINCT userId) AS users, SUM(CASE WHEN type='visit_start' THEN 1 ELSE 0 END) AS visits, SUM(CASE WHEN type='play_start' THEN 1 ELSE 0 END) AS plays FROM events WHERE at >= datetime('now','-30 days') GROUP BY date(at,'+8 hours') ORDER BY day").all(),
    pages: d.prepare("SELECT page,COUNT(*) AS visits,SUM(durationSec) AS seconds FROM events WHERE type='page_end' AND page<>'' GROUP BY page ORDER BY visits DESC").all(),
    actions: d.prepare("SELECT type,COUNT(*) AS events,COUNT(DISTINCT userId) AS users FROM events GROUP BY type ORDER BY events DESC").all(),
    sources: d.prepare("SELECT scene,campaign,COUNT(*) AS visits,COUNT(DISTINCT userId) AS users FROM events WHERE type='visit_start' GROUP BY scene,campaign ORDER BY visits DESC LIMIT 30").all(),
    cohorts: d.prepare(`WITH first_seen AS (
      SELECT userId, MIN(date(at,'+8 hours')) AS cohort FROM events WHERE type='visit_start' GROUP BY userId
    ) SELECT f.cohort, COUNT(*) AS users,
      SUM(CASE WHEN EXISTS (SELECT 1 FROM events e WHERE e.userId=f.userId AND e.type='visit_start' AND date(e.at,'+8 hours')=date(f.cohort,'+1 day')) THEN 1 ELSE 0 END) AS returned
      FROM first_seen f WHERE f.cohort < date('now','+8 hours') GROUP BY f.cohort ORDER BY f.cohort DESC LIMIT 30`).all(),
  };
}
