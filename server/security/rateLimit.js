// R3 · 风控与限流 —— 上游音乐生成按次计费（当前 SUNO 约 ¥0.40/请求），被刷就是纯亏损。
//
// 风险模型（两层）：
//   1. **速率型**：单个设备 / IP 在短窗口内高频提交 —— 脚本刷量、误触连点、环回重试。
//      用滑动窗口计数，超限直接 429（**在上游调用之前**拒绝，所以零成本）。
//   2. **聚合型**：同一出口 IP 下出现大量不同设备号 —— 工作室 / 代理池 / 多开。
//      这类单看速率看不出来（每台设备都很"规矩"），必须按 IP 聚合看**设备去重数**。
//
// 边界（必须说清）：
//   - 这一层是**反滥用**，不是**业务配额**。真正的「每人每天免费 N 首」需要
//     服务端额度账本（当前额度在客户端），属于下一阶段工作；本模块的每日上限
//     只是「异常高」的兜底天花板，正常用户碰不到。
//   - 阈值全部走环境变量，方便上线后按真实流量调；默认值偏宽松，宁松勿误杀。
//
// 存储：生产（NODE_ENV=production）默认存 SQLite（data/sqlite/risk.db），部署重启不清零；
//      其他环境默认内存。RISK_STORE=memory|sqlite 可强制指定。对外接口不变。

import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { getDb } from '../store/db.js';
import { pruneNdjson } from '../utils/retention.js';

const num = (v, d) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
};

export const RISK_CONFIG = {
  /** 单设备每 60s 最多提交几次（正常人 1–2 次） */
  devicePerMin: num(process.env.RISK_DEVICE_PER_MIN, 3),
  /** 单设备每日提交上限（异常天花板，非业务配额） */
  devicePerDay: num(process.env.RISK_DEVICE_PER_DAY, 20),
  /** 单 IP 每 60s 上限 */
  ipPerMin: num(process.env.RISK_IP_PER_MIN, 10),
  /** 单 IP 每日上限 */
  ipPerDay: num(process.env.RISK_IP_PER_DAY, 60),
  /** 单 IP 每日「不同设备数」告警阈值 */
  anomalyWarnDevices: num(process.env.RISK_ANOMALY_WARN_DEVICES, 8),
  /** 单 IP 每日「不同设备数」拒绝阈值（命中即拒，防多开/代理池） */
  anomalyBlockDevices: num(process.env.RISK_ANOMALY_BLOCK_DEVICES, 20),
  /** 便宜的只读/预检接口：单 IP 每分钟上限 */
  cheapPerMin: num(process.env.RISK_CHEAP_PER_MIN, 60),
  /** 举报接口：单 IP 每分钟上限（防刷举报） */
  reportPerMin: num(process.env.RISK_REPORT_PER_MIN, 6),
};

const DAY = 24 * 3600 * 1000;
const MIN = 60 * 1000;

const LOG_DIR = process.env.RISK_LOG_DIR || 'logs';
const LOG_FILE = process.env.RISK_LOG_FILE || 'risk.ndjson';

/** key -> number[]（命中时间戳，升序） */
const buckets = new Map();
/** ip -> Map<deviceId, firstSeenTs>（当日设备去重，用于聚合型风险） */
const ipDevices = new Map();

/** SQLite 存储（懒加载；打不开就退回内存并只告警一次，限流本身不能因此失效） */
let sql = null;
let sqlTried = false;
function store() {
  const mode = String(process.env.RISK_STORE || (process.env.NODE_ENV === 'production' ? 'sqlite' : 'memory')).toLowerCase();
  if (mode !== 'sqlite') return null;
  if (sqlTried) return sql;
  sqlTried = true;
  try {
    const d = getDb('risk', {
      migrate: (db) => {
        db.exec('CREATE TABLE IF NOT EXISTS hits (k TEXT NOT NULL, ts INTEGER NOT NULL)');
        db.exec('CREATE INDEX IF NOT EXISTS hits_k_ts ON hits(k, ts)');
        db.exec('CREATE INDEX IF NOT EXISTS hits_ts ON hits(ts)');
        db.exec('CREATE TABLE IF NOT EXISTS ip_devices (ip TEXT NOT NULL, dev TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (ip, dev))');
      },
    });
    sql = {
      count: d.prepare('SELECT COUNT(*) n FROM hits WHERE k=? AND ts>?'),
      first: d.prepare('SELECT MIN(ts) t FROM hits WHERE k=? AND ts>?'),
      insert: d.prepare('INSERT INTO hits(k, ts) VALUES (?, ?)'),
      dropHits: d.prepare('DELETE FROM hits WHERE ts<=?'),
      addDev: d.prepare('INSERT OR IGNORE INTO ip_devices(ip, dev, ts) VALUES (?, ?, ?)'),
      countDev: d.prepare('SELECT COUNT(*) n FROM ip_devices WHERE ip=? AND ts>?'),
      dropDev: d.prepare('DELETE FROM ip_devices WHERE ts<=?'),
      clear: () => { d.exec('DELETE FROM hits'); d.exec('DELETE FROM ip_devices'); },
    };
  } catch (e) {
    console.warn('[risk] SQLite 不可用，限流退回内存：', e?.message || e);
    sql = null;
  }
  return sql;
}

/** 钝刀切干净：定期清掉过期的 key，避免长时间运行内存单调增长 */
let lastSweep = 0;
function sweep(now) {
  if (now - lastSweep < 5 * MIN) return;
  lastSweep = now;
  const db = store();
  if (db) {
    db.dropHits.run(now - DAY);
    db.dropDev.run(now - DAY);
    return;
  }
  for (const [k, arr] of buckets) {
    const keep = arr.filter((t) => now - t < DAY);
    if (keep.length) buckets.set(k, keep);
    else buckets.delete(k);
  }
  for (const [ip, m] of ipDevices) {
    for (const [dev, ts] of m) if (now - ts >= DAY) m.delete(dev);
    if (!m.size) ipDevices.delete(ip);
  }
}

/** 只读：当前窗口内已发生的次数（不消费） */
export function peek(key, windowMs, now = Date.now()) {
  const db = store();
  if (db) return Number(db.count.get(key, now - windowMs).n);
  const arr = buckets.get(key);
  if (!arr) return 0;
  return arr.filter((t) => now - t < windowMs).length;
}

/** 消费一次（写入时间戳） */
export function hit(key, now = Date.now()) {
  const db = store();
  if (db) {
    db.insert.run(key, now);
    return Number(db.count.get(key, now - DAY).n);
  }
  const arr = buckets.get(key) || [];
  arr.push(now);
  buckets.set(key, arr);
  return arr.length;
}

/** 窗口内最早一次命中的剩余等待时间（秒），用于 Retry-After */
function retryAfterSec(key, windowMs, now = Date.now()) {
  const db = store();
  if (db) {
    const t = db.first.get(key, now - windowMs).t;
    return t == null ? 0 : Math.max(1, Math.ceil((windowMs - (now - Number(t))) / 1000));
  }
  const arr = buckets.get(key) || [];
  const inWin = arr.filter((t) => now - t < windowMs).sort((a, b) => a - b);
  if (!inWin.length) return 0;
  return Math.max(1, Math.ceil((windowMs - (now - inWin[0])) / 1000));
}

/** 从请求里取客户端标识（多级代理时取 XFF 第一跳） */
export function clientIp(req) {
  const xff = String(req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  const raw = xff || req?.socket?.remoteAddress || req?.connection?.remoteAddress || 'unknown';
  // ::ffff:127.0.0.1 → 127.0.0.1
  return raw.replace(/^::ffff:/, '');
}

/** 设备标识：优先前端传的 deviceId，其次 userId，最后退化成 IP（并标注） */
export function deviceKey({ deviceId, userId, ip }) {
  if (deviceId) return `dev:${String(deviceId).slice(0, 64)}`;
  if (userId) return `user:${String(userId).slice(0, 64)}`;
  return `ip:${ip}`;
}

async function logRisk(entry) {
  try {
    const abs = path.resolve(process.cwd(), LOG_DIR);
    await mkdir(abs, { recursive: true });
    await appendFile(path.join(abs, LOG_FILE), JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n', 'utf8');
  } catch {
    /* 日志失败绝不影响主流程 */
  }
}

/** 记录「该 IP 下今天出现过哪些设备」，返回去重数 */
function trackDevice(ip, dev, now = Date.now()) {
  if (!ip || ip === 'unknown') return 0;
  const db = store();
  if (db) {
    db.addDev.run(ip, dev, now);
    return Number(db.countDev.get(ip, now - DAY).n);
  }
  let m = ipDevices.get(ip);
  if (!m) {
    m = new Map();
    ipDevices.set(ip, m);
  }
  if (!m.has(dev)) m.set(dev, now);
  return m.size;
}

function deny(code, message, retryAfter, rule) {
  return { allowed: false, code, message, retryAfterSec: retryAfter, rule, action: 'block' };
}
const allow = (extra = {}) => ({ allowed: true, code: 'OK', message: '', retryAfterSec: 0, action: 'pass', ...extra });

/**
 * 生成接口守卫（唯一真正花钱的入口）。
 *
 * 顺序：先**全部只读检查**，全部通过才**一起消费** ——
 * 避免"前一条规则消费了、后一条规则拒绝"，把用户的次数白白吃掉。
 *
 * @returns {{allowed:boolean, code:string, message:string, retryAfterSec:number, rule?:string,
 *            action:'pass'|'block'|'review', usage?:object}}
 */
export function guardGenerate({ deviceId, userId, ip }, now = Date.now()) {
  sweep(now);
  const dk = deviceKey({ deviceId, userId, ip });
  const ik = `ip:${ip}`;
  const c = RISK_CONFIG;

  // —— 聚合型风险：先看这个 IP 下面挂了多少台不同设备 ——
  const deviceCount = deviceId ? trackDevice(ip, String(deviceId), now) : 0;
  let anomaly = null;
  if (deviceCount >= c.anomalyBlockDevices) {
    anomaly = 'block';
  } else if (deviceCount >= c.anomalyWarnDevices) {
    anomaly = 'warn';
  }

  const checks = [
    { rule: 'device:min', key: `${dk}|min`, limit: c.devicePerMin, windowMs: MIN, msg: '提交过于频繁' },
    { rule: 'device:day', key: `${dk}|day`, limit: c.devicePerDay, windowMs: DAY, msg: '今日提交次数已达上限' },
    { rule: 'ip:min', key: `${ik}|min`, limit: c.ipPerMin, windowMs: MIN, msg: '当前网络提交过于频繁' },
    { rule: 'ip:day', key: `${ik}|day`, limit: c.ipPerDay, windowMs: DAY, msg: '当前网络今日提交次数已达上限' },
  ];

  // —— 第一轮：只读判定 ——
  for (const chk of checks) {
    if (peek(chk.key, chk.windowMs, now) >= chk.limit) {
      const retry = retryAfterSec(chk.key, chk.windowMs, now);
      logRisk({ kind: 'rate_limit', rule: chk.rule, deviceKey: dk, ip, deviceCount, limit: chk.limit, retryAfterSec: retry });
      return deny('RATE_LIMITED', `${chk.msg}，请 ${retry} 秒后再试`, retry, chk.rule);
    }
  }

  if (anomaly === 'block') {
    // 这个 IP 今天冒出来太多不同设备 —— 拒绝，并留痕
    const retry = 3600;
    logRisk({ kind: 'risk_anomaly_block', ip, deviceCount, threshold: c.anomalyBlockDevices, deviceKey: dk });
    return deny('RISK_ANOMALY', '当前网络环境异常，已暂时限制提交', retry, 'ip:anomaly');
  }

  // —— 第二轮：全部通过 → 一起消费 ——
  for (const chk of checks) hit(chk.key, now);
  if (anomaly === 'warn') {
    logRisk({ kind: 'risk_anomaly_warn', ip, deviceCount, threshold: c.anomalyWarnDevices, deviceKey: dk });
  }

  const usage = {
    deviceMin: peek(`${dk}|min`, MIN, now),
    deviceDay: peek(`${dk}|day`, DAY, now),
    deviceLimitMin: c.devicePerMin,
    deviceLimitDay: c.devicePerDay,
    ipDeviceCount: deviceCount,
  };
  return allow({ usage, flagged: Boolean(anomaly) });
}

/** 便宜接口（预检 / 健康检查等）的轻量限流：只按 IP */
export function guardCheap(ip, { limit = RISK_CONFIG.cheapPerMin, rule = 'cheap' } = {}, now = Date.now()) {
  sweep(now);
  const key = `ip:${ip}|${rule}|min`;
  if (peek(key, MIN, now) >= limit) {
    const retry = retryAfterSec(key, MIN, now);
    logRisk({ kind: 'rate_limit', rule: `${rule}:ip`, ip, limit, retryAfterSec: retry });
    return deny('RATE_LIMITED', `请求过于频繁，请 ${retry} 秒后再试`, retry, `${rule}:ip`);
  }
  hit(key, now);
  return allow();
}

/** 举报接口限流：防「刷举报」把真实举报淹没 */
export function guardReport(ip, now = Date.now()) {
  return guardCheap(ip, { limit: RISK_CONFIG.reportPerMin, rule: 'report' }, now);
}

/** 给 /api/health 用：如实暴露当前风控参数 */
export function getRiskInfo() {
  return {
    enabled: true,
    config: { ...RISK_CONFIG },
    storage: store() ? 'sqlite:sliding-window' : 'memory:sliding-window',
    note: '反滥用层；业务级每日免费额度需服务端额度账本（下一阶段）',
    log: path.join(LOG_DIR, LOG_FILE),
  };
}

/** 读风控留痕（排查用） */
export async function readRiskLog(limit = 100) {
  try {
    const { readFile } = await import('node:fs/promises');
    const raw = await readFile(path.resolve(process.cwd(), LOG_DIR, LOG_FILE), 'utf8');
    const lines = raw.split('\n').filter(Boolean);
    return lines.slice(-limit).map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return { raw: l };
      }
    });
  } catch {
    return [];
  }
}

/** 测试用：清空内存窗口 */
export function _resetForTest() {
  buckets.clear();
  ipDevices.clear();
  lastSweep = 0;
  store()?.clear();
}

/** 风控留痕只留最近 days 天 */
export function pruneRiskLog(days) {
  return pruneNdjson(path.resolve(process.cwd(), LOG_DIR, LOG_FILE), days);
}

/** 测试用：临时改阈值（验证不同规则时不重启进程） */
export function _setConfig(patch) {
  Object.assign(RISK_CONFIG, patch || {});
  return { ...RISK_CONFIG };
}
