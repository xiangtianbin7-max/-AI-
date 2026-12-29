// 音频转码工具
//
// 两个用途：
//   1) toWav16k   —— 把浏览器录的 webm/opus 统一转 16kHz 单声道 WAV，喂给声音理解模型
//   2) toMp3      —— 把代理商给的 m4a 转成真 MP3，供「下载 MP3」使用
//
// ffmpeg 二进制来源（按顺序探测）：
//   1. @ffmpeg-installer/ffmpeg  —— 二进制随 npm 包分发，国内可直连 npm 拿到（推荐）
//   2. ffmpeg-static             —— 需从 GitHub Releases 下载，国内常被 502
//   3. 系统 PATH 里的 ffmpeg
//   都没有 → 对应能力自动降级（WAV 透传 / 保留原容器不转 MP3），绝不抛错中断主流程。

import { spawn } from 'node:child_process';
import { writeFile, readFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

let ffmpegPath = null;
let ffmpegSource = 'none';

try {
  const mod = await import('@ffmpeg-installer/ffmpeg');
  const p = mod?.default?.path || mod?.path;
  if (p) {
    ffmpegPath = p;
    ffmpegSource = '@ffmpeg-installer/ffmpeg';
  }
} catch {
  /* 未安装，继续尝试下一个 */
}

if (!ffmpegPath) {
  try {
    const mod = await import('ffmpeg-static');
    const p = mod?.default;
    if (p) {
      ffmpegPath = p;
      ffmpegSource = 'ffmpeg-static';
    }
  } catch {
    /* 未安装，继续尝试下一个 */
  }
}

if (!ffmpegPath) {
  ffmpegSource = 'system';
  ffmpegPath = 'ffmpeg';
}

export function getFfmpegInfo() {
  return { available: ffmpegSource !== 'system' ? Boolean(ffmpegPath) : true, source: ffmpegSource, path: ffmpegPath };
}

/** ffmpeg 是否真的可执行（探测一次并缓存） */
let probeCache = null;
export async function isFfmpegUsable() {
  if (probeCache !== null) return probeCache;
  probeCache = await new Promise((resolve) => {
    if (!ffmpegPath) return resolve(false);
    let p;
    try {
      p = spawn(ffmpegPath, ['-version']);
    } catch {
      return resolve(false);
    }
    const timer = setTimeout(() => {
      try {
        p.kill();
      } catch {
        /* ignore */
      }
      resolve(false);
    }, 6000);
    p.on('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
  return probeCache;
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, args);
    let err = '';
    p.stderr.on('data', (d) => {
      err += d.toString();
    });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg 退出码 ${code}: ${err.slice(-400)}`));
    });
  });
}

/** 给其它工具（裁剪 / 转格式）复用的 ffmpeg 执行入口 */
export function ffmpegExec(args) {
  return runFfmpeg(args);
}

/**
 * 任意音频 → 16kHz 单声道 WAV
 * @returns {Promise<{buffer: Buffer, mimeType: string, format: string, transcoded: boolean}>}
 */
export async function toWav16k(buffer, mimeType = 'audio/webm') {
  const format = guessFormat(mimeType);
  // 已经是 wav 就没必要转（也避免 ffmpeg 拒绝 in-place 编辑）
  if (format === 'wav') {
    return { buffer, mimeType: mimeType || 'audio/wav', format: 'wav', transcoded: false };
  }
  if (!(await isFfmpegUsable())) {
    return { buffer, mimeType, format, transcoded: false };
  }
  const id = randomUUID();
  // ⚠️ 输入输出必须用不同文件名：同后缀时 ffmpeg 会拒绝 in-place 转换
  const inPath = path.join(tmpdir(), `${id}.src.${format}`);
  const outPath = path.join(tmpdir(), `${id}.out.wav`);
  try {
    await writeFile(inPath, buffer);
    await runFfmpeg(['-y', '-i', inPath, '-ac', '1', '-ar', '16000', '-f', 'wav', outPath]);
    const wav = await readFile(outPath);
    return { buffer: wav, mimeType: 'audio/wav', format: 'wav', transcoded: true };
  } catch (e) {
    console.warn('[transcode] WAV 转码失败，按原样透传：', e?.message || e);
    return { buffer, mimeType, format, transcoded: false };
  } finally {
    await unlink(inPath).catch(() => {});
    await unlink(outPath).catch(() => {});
  }
}

/**
 * 任意音频 → 真 MP3（128k CBR，带 ID3 头，各平台都能吃）
 * @returns {Promise<{ok: boolean, buffer?: Buffer, error?: string}>}
 */
/** MP3 编码速度档（0 最慢最细 – 9 最快），默认 7 */
export function mp3Level() {
  const n = Number(process.env.AUDIO_MP3_LEVEL ?? 7);
  return String(Number.isInteger(n) && n >= 0 && n <= 9 ? n : 7);
}

export async function toMp3(buffer, inExt = 'm4a', opts = {}) {
  if (String(inExt).toLowerCase() === 'mp3') {
    return { ok: true, buffer, alreadyMp3: true };
  }
  if (!(await isFfmpegUsable())) {
    return { ok: false, error: 'ffmpeg 不可用，未转 MP3' };
  }
  const bitrate = String(opts.bitrate || process.env.AUDIO_MP3_BITRATE || '192k');
  const id = randomUUID();
  const inPath = path.join(tmpdir(), `${id}.src.${inExt}`);
  const outPath = path.join(tmpdir(), `${id}.out.mp3`);
  try {
    await writeFile(inPath, buffer);
    await runFfmpeg([
      '-y',
      '-i', inPath,
      '-vn',
      '-c:a', 'libmp3lame',
      '-b:a', bitrate,
      // 编码速度档（LAME -q）：7 比默认快约一倍（两首并行 16.9 秒 → 8.5 秒，2026-12-29 服务器实测），码率不变；设 3 回到原来的慢档
      '-compression_level', mp3Level(),
      '-ar', '44100',
      '-ac', '2',
      '-id3v2_version', '3',
      outPath,
    ]);
    const mp3 = await readFile(outPath);
    if (mp3.length < 1024) return { ok: false, error: '转出的 MP3 过小' };
    return { ok: true, buffer: mp3 };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  } finally {
    await unlink(inPath).catch(() => {});
    await unlink(outPath).catch(() => {});
  }
}

function guessFormat(mimeType = '') {
  if (mimeType.includes('wav')) return 'wav';
  if (mimeType.includes('mpeg') || mimeType.includes('mp3')) return 'mp3';
  if (mimeType.includes('mp4') || mimeType.includes('aac') || mimeType.includes('m4a')) return 'm4a';
  if (mimeType.includes('ogg') || mimeType.includes('opus')) return 'ogg';
  return 'webm';
}
