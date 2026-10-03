// 音频清理：只清「按需生成的中间/下载产物」，绝不动作品资产。
//
// 背景（实测）：用户点「下载 WAV」时，derive.js 的 ensureFormat 会把 WAV **落盘并永久缓存**
// 在 public/audio/。WAV 是无压缩 PCM，短歌一份就 11.54MB（是同曲目 MP3 的 8 倍），
// 而它只是下载瞬间用一次 —— 留着纯属浪费，且没有任何清理逻辑。
//
// 设计原则：
//   1. **只删「可再生的」**：WAV 可由 m4a 随时重新转出，删掉零损失。
//      作品的 m4a / mp3 属于用户资产，由资产生命周期 job 管理（P3），本模块**永不触碰**。
//   2. **按 mtime 而非 atime**：多数服务器挂载不带 atime（relatime），atime 不可靠。
//   3. dryRun 默认可用，实际删除必须显式开启 —— 防误删。
//
// ⚠️ 删之前必须确认：对应作品仍在（assets/works），否则用户点了「重新下载」会 404。
//    但 ensureFormat 会在源文件缺失时自动重新生成，所以即使误删也可自愈。

import { readdir, stat, unlink } from 'node:fs/promises';
import path from 'node:path';

const DIR = process.env.AUDIO_STORE_DIR || 'public/audio';

/** 可再生格式：删掉后可由源（m4a/mp3）重新转出，不损失任何用户数据 */
const REGENERABLE = new Set(['.wav']);

/** 受保护格式：用户作品资产，本模块永不删除 */
const PROTECTED = new Set(['.m4a', '.mp3', '.ogg', '.png', '.jpg', '.jpeg']);

export const DEFAULT_MAX_AGE_HOURS = Number(process.env.AUDIO_WAV_MAX_AGE_HOURS || 24);

function audioDirAbs(dir) {
  return path.resolve(process.cwd(), dir || DIR);
}

/**
 * 扫描并清理可再生的下载产物（当前仅 WAV）。
 *
 * @param {object} [opts]
 * @param {string}   [opts.dir]            目录，默认 public/audio
 * @param {number}   [opts.maxAgeHours]    超过多少小时未修改才清理，默认 24
 * @param {boolean}  [opts.dryRun]         只报告不删除，默认 false
 * @param {number}   [opts.now]            当前时间戳（测试注入用）
 * @returns {Promise<{ok:boolean, dir:string, scanned:number, deleted:number,
 *                    freedBytes:number, files:string[], skipped:number, error?:string}>}
 */
export async function sweepAudio(opts = {}) {
  const dir = audioDirAbs(opts.dir);
  const maxAgeHours = Number.isFinite(opts.maxAgeHours)
    ? opts.maxAgeHours
    : DEFAULT_MAX_AGE_HOURS;
  const dryRun = Boolean(opts.dryRun);
  const now = Number.isFinite(opts.now) ? opts.now : Date.now();
  const maxAgeMs = Math.max(0, maxAgeHours) * 3600 * 1000;

  const out = {
    ok: true,
    dir,
    scanned: 0,
    deleted: 0,
    freedBytes: 0,
    files: [],
    skipped: 0,
    dryRun,
  };

  let entries;
  try {
    entries = await readdir(dir);
  } catch (e) {
    // 目录不存在（还没生成过音频）不算错误
    if (e?.code === 'ENOENT') return out;
    out.ok = false;
    out.error = String(e?.message || e);
    return out;
  }

  for (const name of entries) {
    const ext = path.extname(name).toLowerCase();
    if (!REGENERABLE.has(ext)) continue; // 非可再生格式：跳过（含受保护的作品资产）

    out.scanned++;
    const full = path.join(dir, name);
    let st;
    try {
      st = await stat(full);
    } catch {
      out.skipped++;
      continue;
    }
    if (!st.isFile()) {
      out.skipped++;
      continue;
    }

    const age = now - st.mtimeMs;
    if (age < maxAgeMs) {
      out.skipped++; // 还很新，可能是用户正在下载
      continue;
    }

    out.files.push(name);
    out.freedBytes += st.size;
    if (!dryRun) {
      try {
        await unlink(full);
        out.deleted++;
      } catch (e) {
        out.ok = false;
        out.error = String(e?.message || e);
      }
    } else {
      out.deleted++;
    }
  }

  return out;
}

/** 统计目录占用（按扩展名分组），给容量预警用 */
export async function statAudioDir(opts = {}) {
  const dir = audioDirAbs(opts.dir);
  const result = { ok: true, dir, totalBytes: 0, count: 0, byExt: {} };
  let entries;
  try {
    entries = await readdir(dir);
  } catch (e) {
    if (e?.code === 'ENOENT') return result;
    result.ok = false;
    result.error = String(e?.message || e);
    return result;
  }
  for (const name of entries) {
    const full = path.join(dir, name);
    let st;
    try {
      st = await stat(full);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;
    const ext = path.extname(name).toLowerCase() || '(none)';
    result.totalBytes += st.size;
    result.count++;
    result.byExt[ext] = (result.byExt[ext] || 0) + st.size;
  }
  return result;
}

export const __test = { REGENERABLE, PROTECTED, audioDirAbs };
