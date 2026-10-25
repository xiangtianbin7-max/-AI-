import { randomBytes } from 'node:crypto';
import { getDb } from './db.js';
export const EVENTS = new Set(['visit', 'record_valid', 'generate_submit', 'result_view', 'play_started', 'listen_10', 'share_intent', 'share_open', 'pay_view', 'pay_start']);
function db() {
    return getDb('experience', { migrate(d) {
            d.exec(`CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,userId TEXT NOT NULL,event TEXT NOT NULL,channel TEXT NOT NULL,jobId TEXT NOT NULL,ts INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS event_time ON events(ts);
      CREATE INDEX IF NOT EXISTS event_user ON events(userId,ts);
      CREATE TABLE IF NOT EXISTS sync_codes(id TEXT PRIMARY KEY,browserId TEXT NOT NULL,approvedUser TEXT,expires INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS publications(userId TEXT NOT NULL,workId TEXT NOT NULL,consent INTEGER NOT NULL DEFAULT 0,featured INTEGER NOT NULL DEFAULT 0,updatedAt TEXT NOT NULL,PRIMARY KEY(userId,workId));
      CREATE TABLE IF NOT EXISTS settings(id TEXT PRIMARY KEY,value TEXT NOT NULL,updatedAt TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS changes(id INTEGER PRIMARY KEY,action TEXT NOT NULL,detail TEXT NOT NULL,ts TEXT NOT NULL);`);
        } });
}
let cleanupAt = 0;
export function track({ id, userId, event, channel, jobId = '' }, now = Date.now()) {
    if (!EVENTS.has(event) || !userId || !/^[\w-]{8,100}$/.test(String(id)))
        return false;
    const d = db();
    // Bounded per account; telemetry is observational and never a billing authority.
    if (d.prepare('SELECT COUNT(*) n FROM events WHERE userId=? AND ts>?').get(userId, now - 60000).n >= 120)
        return false;
    d.prepare('INSERT OR IGNORE INTO events VALUES(?,?,?,?,?,?)').run(id, userId, event, channel === 'mini' ? 'mini' : 'web', String(jobId).slice(0, 100), now);
    if (now > cleanupAt) {
        d.prepare('DELETE FROM events WHERE ts<?').run(now - 180 * 86400000);
        d.prepare('DELETE FROM sync_codes WHERE expires<?').run(now - 60000);
        cleanupAt = now + 3600000;
    }
    return true;
}
export const day = (ts) => new Date(new Date(ts).getTime() + 8 * 3600000).toISOString().slice(0, 10);
export function analytics(days = 30, now = Date.now()) {
    const from = now - days * 86400000;
    const rows = db().prepare('SELECT userId,event,channel,jobId,ts FROM events WHERE ts>=? ORDER BY ts').all(from);
    const daily = new Map();
    const byEvent = new Map();
    const active = new Set();
    for (const r of rows) {
        const date = day(r.ts);
        const row = daily.get(date) || { date, users: new Set(), plays: 0, shares: 0, listens: 0 };
        row.users.add(r.userId);
        active.add(r.userId);
        if (r.event === 'play_started')
            row.plays++;
        if (r.event === 'listen_10')
            row.listens++;
        if (r.event === 'share_intent')
            row.shares++;
        daily.set(date, row);
        const users = byEvent.get(r.event) || new Set();
        users.add(r.userId);
        byEvent.set(r.event, users);
    }
    const cohorts = [];
    for (let n = days - 1; n >= 1; n--) {
        const date = day(now - n * 86400000);
        const next = day(now - (n - 1) * 86400000);
        const base = daily.get(date)?.users || new Set();
        const back = daily.get(next)?.users || new Set();
        const returned = [...base].filter(x => back.has(x)).length;
        cohorts.push({ date, active: base.size, returned, rate: base.size ? returned / base.size : null });
    }
    const first = db().prepare('SELECT MIN(ts) ts FROM events').get().ts;
    return { from: new Date(from).toISOString(), collectedSince: first ? new Date(first).toISOString() : null,
        activeUsers: active.size, todayActive: daily.get(day(now))?.users.size || 0,
        daily: [...daily.values()].map(x => ({ ...x, users: x.users.size })),
        funnel: ['visit', 'record_valid', 'generate_submit', 'result_view', 'play_started', 'listen_10', 'share_intent', 'pay_view', 'pay_start'].map(event => ({ event, users: byEvent.get(event)?.size || 0 })),
        retention: cohorts,
        workEvents: db().prepare(`SELECT jobId, SUM(event='play_started') plays,SUM(event='listen_10') listens,SUM(event='share_intent') shares,SUM(event='share_open') opens FROM events WHERE ts>=? AND jobId!='' GROUP BY jobId`).all(from),
    };
}
export function newSync(browserId, now = Date.now()) {
    const d = db();
    if (d.prepare('SELECT COUNT(*) n FROM sync_codes WHERE browserId=? AND expires>?').get(browserId, now).n >= 5)
        throw new Error('请稍候再刷新二维码');
    const id = randomBytes(12).toString('hex');
    const expires = now + 120000;
    d.prepare('INSERT INTO sync_codes(id,browserId,expires) VALUES(?,?,?)').run(id, browserId, expires);
    return { id, expires };
}
export function syncStatus(id, browserId, now = Date.now()) {
    const r = db().prepare('SELECT * FROM sync_codes WHERE id=? AND browserId=?').get(id, browserId);
    if (!r || r.expires <= now || r.used)
        return { status: 'expired' };
    return { status: r.approvedUser ? 'approved' : 'pending', userId: r.approvedUser || '' };
}
export function approveSync(id, userId, now = Date.now()) {
    const r = db().prepare('UPDATE sync_codes SET approvedUser=? WHERE id=? AND expires>? AND used=0 AND approvedUser IS NULL').run(userId, id, now);
    return Number(r.changes) === 1;
}
export function consumeSync(id, browserId, now = Date.now()) {
    const d = db();
    d.exec('BEGIN IMMEDIATE');
    try {
        const r = syncStatus(id, browserId, now);
        if (r.status !== 'approved') {
            d.exec('ROLLBACK');
            return null;
        }
        d.prepare('UPDATE sync_codes SET used=1 WHERE id=?').run(id);
        d.exec('COMMIT');
        return r.userId;
    }
    catch (e) {
        d.exec('ROLLBACK');
        throw e;
    }
}
export function publication(userId, workId, consent) {
    db().prepare(`INSERT INTO publications VALUES(?,?,?,0,?) ON CONFLICT(userId,workId) DO UPDATE SET consent=excluded.consent,featured=CASE WHEN excluded.consent=0 THEN 0 ELSE publications.featured END,updatedAt=excluded.updatedAt`).run(userId, workId, consent ? 1 : 0, new Date().toISOString());
}
export function publications(onlyFeatured = false) {
    return db().prepare(`SELECT * FROM publications ${onlyFeatured ? 'WHERE consent=1 AND featured=1' : ''} ORDER BY updatedAt DESC LIMIT 200`).all();
}
export function feature(userId, workId, on) {
    return Number(db().prepare('UPDATE publications SET featured=?,updatedAt=? WHERE userId=? AND workId=? AND consent=1').run(on ? 1 : 0, new Date().toISOString(), userId, workId).changes) === 1;
}
export function readSetting(id) {
    const r = db().prepare('SELECT value FROM settings WHERE id=?').get(id);
    return r ? JSON.parse(r.value) : null;
}
export function writeSetting(id, value) {
    db().prepare('INSERT INTO settings VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value,updatedAt=excluded.updatedAt').run(id, JSON.stringify(value), new Date().toISOString());
}
export function auditChange(action, detail) {
    db().prepare('INSERT INTO changes(action,detail,ts) VALUES(?,?,?)').run(action, String(detail).slice(0, 500), new Date().toISOString());
}
export function changes() { return db().prepare('SELECT * FROM changes ORDER BY id DESC LIMIT 50').all(); }
