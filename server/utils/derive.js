// 派生音频工具：**裁剪短歌** 与 **按需转格式**（MP3 / WAV）
//
// 为什么需要它：
//   代理商按「次」计费，与时长无关 —— 所以一次生成就该拿一首**完整长度**的歌（~3 分钟），
//   再本地用 ffmpeg 裁出一段 60–90s 的短歌用于传播。**裁剪不额外花钱**。
//
// 产物按对象 key 组织（目录化），通过 /audio/<key> 服务：
//   完整版：users/<userId>/<jobId>/full.mp3
//   短歌版：users/<userId>/<jobId>/short-<start>-<dur>.mp3
// ⚠️ 旧数据是 flat 命名（job_xxx_0.mp3），key 就是文件名本身 —— 两种形态都能解析，存量链接不失效。
//
// 结果**落盘缓存**：同一 (源文件, 格式/区间) 只转一次，重复请求直接命中已有文件。

import { mkdir, access, stat } from 'node:fs/promises';
import path from 'node:path';

import { ffmpegExec, isFfmpegUsable, mp3Level } from './transcode.js';
import { keyToFs, publicPathToKey, fsToPublicPath } from '../store/objectStore.js';

const AUDIO_DIR = process.env.AUDIO_STORE_DIR || 'public/audio';
/** 小于这个字节数就认为没转出有效音频（裁剪越界时会得到空文件） */
const MIN_VALID_BYTES = 2048;

function audioDirAbs() {
  return path.resolve(process.cwd(), AUDIO_DIR);
}

/**
 * 把 /audio/<key> 这样的公开路径映射到磁盘绝对路径。
 *
 * ⚠️ 这里以前用 basename() —— 那会把 users/u1/j1/full.mp3 压成 full.mp3，
 * 一旦 key 目录化就会串到别的作品上。现在改成「去前缀 + 越界校验」：
 * 目录化的新 key 与扁平的旧 key 都能正确解析。
 */
export function publicAudioToFs(publicPath) {
  const key = publicPathToKey(publicPath);
  try {
    return keyToFs(key);
  } catch {
    // 兜底：非法 key 退回旧行为（仅取文件名），保证存量数据不会因为一条坏记录而全挂
    return path.join(audioDirAbs(), path.basename(String(publicPath || '')));
  }
}

/** 磁盘绝对路径 → /audio/<key> */
export function fsToAudioPublic(absFs) {
  try {
    return fsToPublicPath(absFs);
  } catch {
    return `/audio/${path.basename(String(absFs || ''))}`;
  }
}

async function fileExists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/** 文件存在且大小有效 */
async function hasValidFile(p) {
  try {
    const st = await stat(p);
    return st.isFile() && st.size >= MIN_VALID_BYTES;
  } catch {
    return false;
  }
}

/** 各目标格式的编码参数 */
function codecArgs(format) {
  switch (String(format).toLowerCase()) {
    case 'wav':
      return ['-c:a', 'pcm_s16le'];
    case 'm4a':
      return ['-c:a', 'aac', '-b:a', '192k'];
    case 'mp3':
    default:
      return ['-c:a', 'libmp3lame', '-b:a', '192k', '-compression_level', mp3Level(), '-id3v2_version', '3'];
  }
}

const MIME = { mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg' };
export function mimeForFormat(format) {
  return MIME[String(format).toLowerCase()] || 'application/octet-stream';
}

/**
 * 把公开路径对应的音频转成目标格式（带缓存）。
 * @param {string} srcPublicPath 形如 /audio/job_x_0.m4a
 * @param {'mp3'|'wav'|'m4a'} format
 * @param {{suffix?: string}} [opts] suffix 用于区分裁剪版本，如 'short'
 * @returns {Promise<{ok:boolean, publicPath?:string, file?:string, cached?:boolean, error?:string}>}
 */
export async function ensureFormat(srcPublicPath, format, opts = {}) {
  const fmt = String(format).toLowerCase();
  const srcFs = publicAudioToFs(srcPublicPath);
  if (!(await fileExists(srcFs))) return { ok: false, error: `源文件不存在：${srcPublicPath}` };

  const base = path.basename(srcFs, path.extname(srcFs));
  const suffix = opts.suffix ? `.${opts.suffix}` : '';
  const outName = `${base}${suffix}.${fmt}`;
  // 派生文件与源文件同目录 —— 目录化 key 下必须如此，否则会写回根目录串味
  const outFs = path.join(path.dirname(srcFs), outName);
  const publicPath = fsToAudioPublic(outFs);

  // 源本身就是目标格式 → 直接复用
  if (path.extname(srcFs).slice(1).toLowerCase() === fmt && !suffix) {
    return { ok: true, publicPath: srcPublicPath, file: path.basename(srcFs), cached: true };
  }
  if (await hasValidFile(outFs)) return { ok: true, publicPath, file: outName, cached: true };

  if (!(await isFfmpegUsable())) return { ok: false, error: 'ffmpeg 不可用，无法转换格式' };

  await mkdir(path.dirname(outFs), { recursive: true });
  try {
    await ffmpegExec(['-y', '-i', srcFs, '-vn', ...codecArgs(fmt), outFs]);
    if (!(await hasValidFile(outFs))) return { ok: false, error: 'ffmpeg 未产出有效音频' };
    return { ok: true, publicPath, file: outName, cached: false };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

/**
 * 从完整歌里裁一段（用于短歌传播版）。
 * @param {string} srcPublicPath 完整歌的公开路径
 * @param {number} startSec 起点（秒）
 * @param {number} durationSec 时长（秒）
 * @param {'m4a'|'mp3'|'wav'} format 输出容器（在线播放用 m4a，下载用 mp3）
 * @returns {Promise<{ok:boolean, publicPath?:string, file?:string, cached?:boolean, error?:string}>}
 */
export async function ensureTrimmed(srcPublicPath, startSec, durationSec, format = 'm4a') {
  const fmt = String(format).toLowerCase();
  const srcFs = publicAudioToFs(srcPublicPath);
  if (!(await fileExists(srcFs))) return { ok: false, error: `源文件不存在：${srcPublicPath}` };

  const base = path.basename(srcFs, path.extname(srcFs));
  const start = Math.max(0, Number(startSec) || 0).toFixed(2);
  const dur = Math.max(1, Number(durationSec) || 75).toFixed(2);
  // 起点与时长写进文件名 → 同参数的裁剪天然命中缓存
  const outName = `${base}.short-${start}-${dur}.${fmt}`;
  // 与源文件同目录（目录化 key 下的正确落点）
  const outFs = path.join(path.dirname(srcFs), outName);
  const publicPath = fsToAudioPublic(outFs);

  if (await hasValidFile(outFs)) return { ok: true, publicPath, file: outName, cached: true };
  if (!(await isFfmpegUsable())) return { ok: false, error: 'ffmpeg 不可用，无法裁剪' };

  await mkdir(path.dirname(outFs), { recursive: true });
  try {
    // -ss 放在 -i 之前 → 输入侧快速定位，几乎瞬时
    await ffmpegExec(['-y', '-ss', start, '-i', srcFs, '-t', dur, '-vn', ...codecArgs(fmt), outFs]);
    if (!(await hasValidFile(outFs))) {
      return { ok: false, error: '裁剪区间超出音频长度，未产出有效音频' };
    }
    return { ok: true, publicPath, file: outName, cached: false };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}
