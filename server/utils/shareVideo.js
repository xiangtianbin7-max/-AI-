// 9:16 分享短视频生成：真实高光音频 + 客户端渲染的竖版画面 + 可用时烧录同步歌词。
// 不调用视频生成模型，不消耗音乐创作额度；只使用本机 FFmpeg 做程序化合成。

import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { ffmpegExec, isFfmpegUsable } from './transcode.js';
import { fsToAudioPublic, publicAudioToFs } from './derive.js';

const MIN_VIDEO_BYTES = 32 * 1024;
const MAX_VIDEO_FRAMES = 72;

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

function parseVideoFrames(input = {}, clipDurationSec = 23) {
  if (input.videoFrames?.length > MAX_VIDEO_FRAMES) return null;
  const raw = Array.isArray(input.videoFrames) && input.videoFrames.length
    ? input.videoFrames
    : [{ dataUrl: input.posterDataUrl, durationSec: clipDurationSec }];
  const parsed = raw.map((frame) => ({
    image: parseImageDataUrl(frame?.dataUrl || ''),
    durationSec: Number(frame?.durationSec),
  }));
  if (parsed.some(({ image, durationSec }) => !image || image.buffer.length < 1024 ||
    !Number.isFinite(durationSec) || durationSec <= 0)) return null;
  const totalBytes = parsed.reduce((sum, frame) => sum + frame.image.buffer.length, 0);
  if (totalBytes > 20 * 1024 * 1024) return null;
  const suppliedDuration = parsed.reduce((sum, frame) => sum + frame.durationSec, 0);
  const scale = clipDurationSec / suppliedDuration;
  parsed.forEach((frame) => { frame.durationSec *= scale; });
  return parsed;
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
 *  variant?:'short'|'full',
 *  posterDataUrl?:string,
 *  videoFrames?:Array<{dataUrl:string,durationSec:number}>,
 *  lyricsComposited?:boolean,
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
  if (!audioPublicPath) return { ok: false, error: '音频尚未就绪' };

  const audioFs = publicAudioToFs(audioPublicPath);
  try {
    await access(audioFs);
  } catch {
    return { ok: false, error: '音频文件不存在' };
  }

  const full = input.variant === 'full';
  const requestedDuration = Number(input.clipDurationSec);
  if (full && (!Number.isFinite(requestedDuration) || requestedDuration <= 0 || requestedDuration > 900)) {
    return { ok: false, error: '完整歌曲时长无效' };
  }
  const clipDurationSec = full ? requestedDuration : Math.min(40, Math.max(5, requestedDuration || 23));
  const clipStartSec = Math.max(0, Number(input.clipStartSec) || 0);
  const frames = parseVideoFrames(input, clipDurationSec);
  if (!frames) return { ok: false, error: '竖版画面无效、数量过多或总体积过大，请重新选择照片' };
  const lyricsComposited = Boolean(input.lyricsComposited);
  const srt = lyricsComposited ? '' : buildSrt(input.chorusLineSpans || [], clipStartSec, clipDurationSec);

  const hash = createHash('sha1')
    .update(audioPublicPath)
    .update(full ? 'full-v1' : 'short-v2')
    .update(String(clipDurationSec))
    .update(srt)
    .update(String(lyricsComposited));
  for (const frame of frames) hash.update(frame.image.buffer).update(String(frame.durationSec));
  const key = hash.digest('hex')
    .slice(0, 12);

  const base = path.basename(audioFs, path.extname(audioFs));
  const outFs = path.join(path.dirname(audioFs), `${base}.share916-${key}.mp4`);
  const publicPath = fsToAudioPublic(outFs);

  if (await existsValid(outFs)) {
    return { ok: true, publicPath, durationSec: clipDurationSec, cached: true, lyricsBurned: lyricsComposited || Boolean(srt) };
  }

  const plainFs = outFs.replace(/\.mp4$/, '.plain.mp4');
  if (srt && await existsValid(plainFs)) {
    return { ok: true, publicPath: fsToAudioPublic(plainFs), durationSec: clipDurationSec, cached: true, lyricsBurned: false };
  }

  await mkdir(path.dirname(outFs), { recursive: true });
  const id = randomUUID();
  const frameFiles = frames.map((frame, index) =>
    path.join(path.dirname(audioFs), `.share-${id}-${index}.${frame.image.ext}`)
  );
  const concatFs = path.join(path.dirname(audioFs), `.share-${id}.concat.txt`);
  const srtFs = path.join(path.dirname(audioFs), `.share-${id}.srt`);
  const renderedFs = path.join(path.dirname(audioFs), `.share-${id}.mp4`);

  try {
    await Promise.all(frameFiles.map((file, index) => writeFile(file, frames[index].image.buffer)));
    const concatRows = [];
    for (let i = 0; i < frameFiles.length; i++) {
      concatRows.push(`file '${path.basename(frameFiles[i])}'`);
      concatRows.push(`duration ${frames[i].durationSec.toFixed(3)}`);
    }
    // concat demuxer 需要重复最后一帧，才能兑现最后一条 duration。
    concatRows.push(`file '${path.basename(frameFiles[frameFiles.length - 1])}'`);
    await writeFile(concatFs, concatRows.join('\n') + '\n', 'utf8');
    if (srt) await writeFile(srtFs, srt, 'utf8');

    const baseFilter = 'scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,setsar=1,fps=30' +
      (full ? ',tpad=stop_mode=clone:stop_duration=900' : '');

    const subtitleFilter = srt
      ? `,subtitles='${escapeFilterPath(srtFs)}':charenc=UTF-8:force_style='FontName=Noto Sans CJK SC,FontSize=30,PrimaryColour=&H00FFFFFF,OutlineColour=&H90000000,BorderStyle=1,Outline=2,Shadow=1,Alignment=2,MarginV=115'`
      : '';

    const encode = (filter) => ffmpegExec([
      '-y',
      '-f', 'concat',
      '-safe', '0',
      '-i', concatFs.split(path.sep).join('/'),
      '-i', audioFs,
      ...(full ? [] : ['-t', String(clipDurationSec)]),
      '-vf', filter,
      '-r', '30',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-threads', '2',
      '-crf', '23',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '160k',
      '-ar', '44100',
      '-ac', '2',
      '-shortest',
      // 隐式标识（《人工智能生成合成内容标识办法》第五条）：文件元数据写明 AI 生成合成
      '-metadata', 'comment=AIGC: AI 生成合成内容 · 哼两句成歌',
      '-metadata', 'description=AI-generated content (AIGC) by hum2song',
      '-movflags', '+faststart',
      renderedFs,
    ]);

    let resultFs = outFs;
    let lyricsBurned = lyricsComposited || Boolean(srt);
    try {
      await encode(baseFilter + subtitleFilter);
    } catch (e) {
      if (!srt) throw e;
      await encode(baseFilter);
      resultFs = plainFs;
      lyricsBurned = false;
    }

    if (!(await existsValid(renderedFs))) {
      return { ok: false, error: 'FFmpeg 未产出有效 MP4' };
    }
    try {
      await rename(renderedFs, resultFs);
    } catch (e) {
      if (!(await existsValid(resultFs))) throw e;
    }

    return {
      ok: true,
      publicPath: fsToAudioPublic(resultFs),
      durationSec: clipDurationSec,
      cached: false,
      lyricsBurned,
    };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  } finally {
    await Promise.all(frameFiles.map((file) => unlink(file).catch(() => {})));
    await unlink(concatFs).catch(() => {});
    await unlink(srtFs).catch(() => {});
    await unlink(renderedFs).catch(() => {});
  }
}

/**
 * 朋友打开分享页「听整首歌」时轮播的作者照片（干净的 9:16 照片，不带歌词字）。
 * 存在完整版音频同目录：<base>.slides-<hash>-<i>.jpg；同一组照片只存一份。
 * @param {string} audioPublicPath 这首歌完整版音频的公开路径（决定落在哪个用户/作品目录）
 * @param {string[]} slides dataURL（jpeg/png），最多 9 张，每张 ≤1.5MB
 * @returns {Promise<string[]>} 公开路径；任何一张不合法就整组放弃（返回 []）
 */
export async function saveShareSlides(audioPublicPath, slides = []) {
  if (!audioPublicPath || !Array.isArray(slides) || !slides.length) return [];
  const images = slides.slice(0, 9).map((d) => parseImageDataUrl(d));
  if (images.some((img) => !img || img.buffer.length < 1024 || img.buffer.length > 1.5 * 1024 * 1024)) return [];
  const audioFs = publicAudioToFs(audioPublicPath);
  const dir = path.dirname(audioFs);
  const base = path.basename(audioFs, path.extname(audioFs));
  const hash = createHash('sha1');
  for (const img of images) hash.update(img.buffer);
  const key = hash.digest('hex').slice(0, 10);
  await mkdir(dir, { recursive: true });
  const out = [];
  for (let i = 0; i < images.length; i++) {
    const file = path.join(dir, `${base}.slides-${key}-${i}.${images[i].ext}`);
    try { await access(file); } catch { await writeFile(file, images[i].buffer); }
    out.push(fsToAudioPublic(file));
  }
  return out;
}
