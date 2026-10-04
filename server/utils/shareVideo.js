// 9:16 分享短视频生成：真实高光音频 + 客户端渲染的竖版画面 + 可用时烧录同步歌词。
// 不调用视频生成模型，不消耗音乐创作额度；只使用本机 FFmpeg 做程序化合成。

import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { ffmpegExec, isFfmpegUsable } from './transcode.js';
import { fsToAudioPublic, publicAudioToFs } from './derive.js';

const MIN_VIDEO_BYTES = 32 * 1024;

async function existsValid(file) {
  try {
    const s = await stat(file);
    return s.isFile() && s.size >= MIN_VIDEO_BYTES;
  } catch {
    return false;
  }
}

function parseImageDataUrl(dataUrl = '') {
  const m = String(dataUrl).match(/^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\r\n]+)$/i);
  if (!m) return null;
  return {
    ext: m[1].toLowerCase() === 'png' ? 'png' : 'jpg',
    buffer: Buffer.from(m[2].replace(/\s+/g, ''), 'base64'),
  };
}

function srtTime(sec) {
  const ms = Math.max(0, Math.round(Number(sec || 0) * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':') + ',' + String(r).padStart(3, '0');
}

function buildSrt(lineSpans = [], clipStartSec = 0, clipDurationSec = 23) {
  const start = Number(clipStartSec) || 0;
  const end = start + (Number(clipDurationSec) || 23);
  const rows = (Array.isArray(lineSpans) ? lineSpans : [])
    .map((line) => ({
      text: String(line?.text || '').trim().replace(/\r?\n/g, ' '),
      start: Number(line?.start),
      end: Number(line?.end),
    }))
    .filter((line) =>
      line.text &&
      Number.isFinite(line.start) &&
      Number.isFinite(line.end) &&
      line.end > start &&
      line.start < end
    )
    .map((line) => ({
      text: line.text,
      start: Math.max(0, line.start - start),
      end: Math.min(Number(clipDurationSec) || 23, line.end - start),
    }))
    .filter((line) => line.end > line.start + 0.05);

  if (!rows.length) return '';
  return rows.map((line, idx) =>
    `${idx + 1}\n${srtTime(line.start)} --> ${srtTime(line.end)}\n${line.text}\n`
  ).join('\n');
}

function escapeFilterPath(p) {
  return String(p).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

/**
 * @param {{
 *  audioPublicPath:string,
 *  posterDataUrl?:string,
 *  clipStartSec?:number,
 *  clipDurationSec?:number,
 *  chorusLineSpans?:Array
 * }} input
 */
export async function renderShareVideo(input = {}) {
  if (!(await isFfmpegUsable())) {
    return { ok: false, error: 'ffmpeg 不可用，暂时无法生成分享视频' };
  }

  const audioPublicPath = String(input.audioPublicPath || '');
  if (!audioPublicPath) return { ok: false, error: '高光音频尚未就绪' };

  const audioFs = publicAudioToFs(audioPublicPath);
  try {
    await access(audioFs);
  } catch {
    return { ok: false, error: '高光音频文件不存在' };
  }

  const poster = parseImageDataUrl(input.posterDataUrl || '');
  if (!poster || poster.buffer.length < 1024 || poster.buffer.length > 12 * 1024 * 1024) {
    return { ok: false, error: '竖版画面无效或过大，请重新选择照片' };
  }

  const clipDurationSec = Math.min(40, Math.max(5, Number(input.clipDurationSec) || 23));
  const clipStartSec = Math.max(0, Number(input.clipStartSec) || 0);
  const srt = buildSrt(input.chorusLineSpans || [], clipStartSec, clipDurationSec);

  const key = createHash('sha1')
    .update(audioPublicPath)
    .update(poster.buffer)
    .update(String(clipDurationSec))
    .update(srt)
    .digest('hex')
    .slice(0, 12);

  const base = path.basename(audioFs, path.extname(audioFs));
  const outFs = path.join(path.dirname(audioFs), `${base}.share916-${key}.mp4`);
  const publicPath = fsToAudioPublic(outFs);

  if (await existsValid(outFs)) {
    return { ok: true, publicPath, durationSec: clipDurationSec, cached: true, lyricsBurned: Boolean(srt) };
  }

  await mkdir(path.dirname(outFs), { recursive: true });
  const id = randomUUID();
  const posterFs = path.join(path.dirname(audioFs), `.share-${id}.${poster.ext}`);
  const srtFs = path.join(path.dirname(audioFs), `.share-${id}.srt`);

  try {
    await writeFile(posterFs, poster.buffer);
    if (srt) await writeFile(srtFs, srt, 'utf8');

    const baseFilter =
      "scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280," +
      "zoompan=z='min(pzoom+0.00035,1.06)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=720x1280:fps=30";

    const subtitleFilter = srt
      ? `,subtitles='${escapeFilterPath(srtFs)}':force_style='FontName=Sans,FontSize=30,PrimaryColour=&H00FFFFFF,OutlineColour=&H90000000,BorderStyle=1,Outline=2,Shadow=1,Alignment=2,MarginV=115'`
      : '';

    const args = [
      '-y',
      '-loop', '1',
      '-i', posterFs,
      '-i', audioFs,
      '-t', String(clipDurationSec),
      '-vf', baseFilter + subtitleFilter,
      '-r', '30',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '23',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '160k',
      '-ar', '44100',
      '-ac', '2',
      '-shortest',
      '-movflags', '+faststart',
      outFs,
    ];

    try {
      await ffmpegExec(args);
    } catch (e) {
      // 某些 FFmpeg 构建没有 libass/subtitles；真实视频优先，歌词烧录失败则降级成画面+真实高光音频。
      if (!srt) throw e;
      await ffmpegExec([
        '-y',
        '-loop', '1',
        '-i', posterFs,
        '-i', audioFs,
        '-t', String(clipDurationSec),
        '-vf', baseFilter,
        '-r', '30',
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '23',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-b:a', '160k',
        '-ar', '44100',
        '-ac', '2',
        '-shortest',
        '-movflags', '+faststart',
        outFs,
      ]);
    }

    if (!(await existsValid(outFs))) {
      return { ok: false, error: 'FFmpeg 未产出有效 MP4' };
    }

    return {
      ok: true,
      publicPath,
      durationSec: clipDurationSec,
      cached: false,
      lyricsBurned: Boolean(srt),
    };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  } finally {
    await unlink(posterFs).catch(() => {});
    await unlink(srtFs).catch(() => {});
  }
}
