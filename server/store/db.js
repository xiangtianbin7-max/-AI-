// SQLite 基础层 —— 用 Node 内置 `node:sqlite`（DatabaseSync 同步 API）。
//
// 选型说明（替代架构文档原定的 better-sqlite3）：
//   - 本机 Node 22.22.2 已内置 node:sqlite，零依赖、零编译，与本项目
//     "纯 Node 零依赖"（wxpay.js / session.js / objectStore 全用 node:crypto）的工程原则一致；
//   - 同步 API 恰好满足 ledger 等模块的"同步函数接口不变"硬约束；
//   - 规避了 better-sqlite3 原生编译在本机（C 盘曾满、缺 build tools）的风险。
//
// 设计约定（保证"换实现不换接口"）：
//   - 每个 store 是一个独立的 .db 文件，位置 = dir 参数（= opts.dir 或 store 自己的环境变量）；
//     这样测试用临时目录隔离时，DB 落在临时目录内，closeAll() 后可被 rmSync 删除。
//   - 连接按 `name::dir` 缓存复用；事务在 store 内部用 BEGIN IMMEDIATE/COMMIT/ROLLBACK 管理。

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const conns = new Map(); // key: `${name}::${dir||'default'}` -> DatabaseSync

/**
 * 取得（或创建）一个 store 的 SQLite 连接。
 * @param {string} name  逻辑库名（如 'ledger' / 'users'），也用作文件名 <name>.db
 * @param {object} [opts]
 * @param {string} [opts.dir]   数据库目录；缺省回退到 SQLITE_DIR 环境变量或 data/sqlite
 * @param {function} [opts.migrate]  新建连接时回调 (db) 用于建表，幂等
 * @returns {DatabaseSync}
 */
export function getDb(name, opts = {}) {
  const dir = opts.dir;
  const key = `${name}::${dir || 'default'}`;
  const cached = conns.get(key);
  if (cached) return cached;

  const base = dir
    ? path.resolve(dir)
    : path.resolve(process.cwd(), process.env.SQLITE_DIR || 'data/sqlite');
  mkdirSync(base, { recursive: true });
  const fp = path.join(base, `${name}.db`);

  const db = new DatabaseSync(fp);
  db.exec('PRAGMA journal_mode=WAL');
  db.exec('PRAGMA synchronous=NORMAL');
  db.exec('PRAGMA foreign_keys=ON');
  if (typeof opts.migrate === 'function') opts.migrate(db);

  conns.set(key, db);
  return db;
}

/** 关闭单个连接（测试清理用） */
export function closeDb(name, dir) {
  const key = `${name}::${dir || 'default'}`;
  const db = conns.get(key);
  if (db) {
    try { db.close(); } catch { /* ignore */ }
    conns.delete(key);
  }
}

/** 关闭所有连接（进程退出前 / 测试清理前必须调用，否则 Windows 下文件锁会阻止 rmSync） */
export function closeAll() {
  for (const db of conns.values()) {
    try { db.close(); } catch { /* ignore */ }
  }
  conns.clear();
}

// 进程退出兜底关闭，避免句柄泄漏
process.on('exit', () => { try { closeAll(); } catch { /* ignore */ } });
