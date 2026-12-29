// 音频转存：代理商的音频链接有时效（约 1 小时），必须在生成完成后立刻下载到本地，
// 否则用户过一会儿再点播放/下载就会 404（这对"作品库"是致命的）。
//
// 落盘位置：public/audio/，通过 http://<后端>/audio/<file> 对外提供。
//
// ⚠️ 实测坑：
//   1. 代理商字段名与内容不符 —— fileInfo.mp3Url 实测返回的是 .m4a 链接。
//      所以按文件头嗅探真实格式决定后缀，避免"后缀 .mp3、内容 m4a"导致 <audio> 播不了。
//   2. 代理给的通常是 m4a（AAC/MP4 容器）。
//
// ── 存储格式策略（v2.1）──
//   默认 **只存 MP3 一份**（AUDIO_MP3_ONLY=1，默认开）：
//     · 实测每次创作落 m4a + mp3 双份 = 15.5MB；只存 MP3(192k) 约 11.2MB，省 28%
//       若用 128k 则约 7.4MB，省 52%（音质对音乐偏薄，故默认 192k）
//     · MP3 全平台可播 / 可下载 / 可分享，不需要再留 m4a 做在线播放副本
//   ⚠️ 唯一前提：ffmpeg 可用。不可用时**自动降级**回「保留原格式 + 额外转 MP3」，
//      绝不因压缩策略导致用户拿不到音频（丢文件比占空间严重得多）。
//
//   未来的对象存储桶里也按此格式存 —— 一份 MP3 就是资产的全部。

import { toMp3 } from './transcode.js';
import { audioKey, objectUrl, putObject } from '../store/objectStore.js';

/** 是否只保留 MP3（删掉 m4a 母版） */
export function isMp3Only() {
  return String(process.env.AUDIO_MP3_ONLY ?? '1') !== '0';
}

/** 按文件头判断真实容器格式 */
export function sniffAudio(buf) {
  if (buf && buf.length > 12) {
    const at = (o, n) => buf.slice(o, o + n).toString('latin1');
    if (at(0, 4) === 'RIFF' && at(8, 4) === 'WAVE') return { ext: 'wav', mime: 'audio/wav' };
    if (at(4, 4) === 'ftyp') return { ext: 'm4a', mime: 'audio/mp4' };
    if (at(0, 3) === 'ID3') return { ext: 'mp3', mime: 'audio/mpeg' };
    if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return { ext: 'mp3', mime: 'audio/mpeg' };
    if (at(0, 4) === 'OggS') return { ext: 'ogg', mime: 'audio/ogg' };
    if (at(0, 4) === 'fLaC') return { ext: 'flac', mime: 'audio/flac' };
  }
  return { ext: 'mp3', mime: 'audio/mpeg' };
}

/**
 * 决定对象 key。
 * 给了 userId + jobId → 目录化 key（users/<userId>/<jobId>/<kind>.<ext>），
 * 这样能按用户统计占用、按用户批量清理、按前缀分片迁移。
 * 没给（老调用点 / 单测）→ 退回扁平文件名，**存量作品链接不会失效**。
 */
function resolveKey(fileBase, ext, opts) {
  const { userId, jobId, kind, side } = opts || {};
  if (userId && jobId) return audioKey({ userId, jobId, kind: kind || 'full', ext, side });
  return `${String(fileBase).replace(/[^A-Za-z0-9_\-]/g, '_').slice(0, 80)}.${ext}`;
}

/**
 * 下载远端音频并写入对象存储（本地盘 / COS 桶，由 ASSET_DRIVER 决定）。
 *
 * ⚠️ COS 驱动下本地盘不再有文件 —— 所以「转码」必须在上传前完成（转的是内存里的 buffer），
 *    不能依赖本地文件路径。这也是为什么统一走 putObject(key, buffer)。
 *
 * @param {string} remoteUrl
 * @param {string} fileBase 回退用的文件基名
 * @param {{userId?:string, jobId?:string, kind?:'full'|'short', side?:0|1}} [opts]  side：A 版 0 / B 版 1，决定文件名，两版绝不能共用
 * @returns {Promise<{ok:boolean, key?:string, publicPath?:string, bytes?:number, mime?:string,
 *                    mp3Path?:string, mp3Bytes?:number, mp3Error?:string, error?:string}>}
 */
export async function storeAudio(remoteUrl, fileBase, opts = {}) {
  const urls = (Array.isArray(remoteUrl) ? remoteUrl : [remoteUrl]).filter(Boolean);
  if (!urls.length) return { ok: false, error: 'remoteUrl 为空' };
  try {
    const got = await downloadFirst(urls);
    if (!got.ok) return { ok: false, error: got.error };
    const { buf, url: sourceUrl } = got;
    const stored = await storeBuffer(buf, fileBase, opts);
    return stored.ok ? { ...stored, sourceUrl } : stored;
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

/**
 * 同时下载所有地址，第一个**完整**下到手（HTTP 2xx 且 ≥1KB）的赢，其余立刻中止。
 * 全部失败才算失败，错误信息按地址顺序拼在一起。单个地址最多等 DOWNLOAD_TIMEOUT_MS（默认 180 秒）。
 * @param {string[]} urls
 * @returns {Promise<{ok:true, buf:Buffer, url:string} | {ok:false, error:string}>}
 */
export async function downloadFirst(urls, { timeoutMs = Number(process.env.DOWNLOAD_TIMEOUT_MS || 180_000) } = {}) {
  const controllers = urls.map(() => new AbortController());
  const errors = new Array(urls.length).fill('');
  const timer = setTimeout(() => controllers.forEach((c) => c.abort()), timeoutMs);
  timer.unref?.();
  try {
    return await new Promise((resolve) => {
      let pending = urls.length;
      let settled = false;
      urls.forEach((url, i) => {
        (async () => {
          const res = await fetch(url, { redirect: 'follow', signal: controllers[i].signal });
          if (!res.ok) throw new Error(`下载失败 ${res.status}`);
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length < 1024) throw new Error(`下载内容过小（${buf.length}B），可能不是音频`);
          return buf;
        })().then(
          (buf) => {
            if (settled) return;
            settled = true;
            controllers.forEach((c, j) => { if (j !== i) c.abort(); });
            resolve({ ok: true, buf, url });
          },
          (e) => {
            errors[i] = e?.name === 'AbortError' && !settled ? `下载超时（${Math.round(timeoutMs / 1000)}s）` : String(e?.message || e);
            if (--pending === 0 && !settled) {
              settled = true;
              resolve({ ok: false, error: urls.length > 1 ? errors.map((m, j) => `#${j + 1} ${m}`).join('；') : errors[0] });
            }
          },
        );
      });
    });
  } finally {
    clearTimeout(timer);
  }
}

/** 已下载的音频 buffer → 按格式策略入库（MP3 直存 / 转 MP3 / 转码失败兜底原样存） */
async function storeBuffer(buf, fileBase, opts = {}) {
  try {
    const { ext, mime } = sniffAudio(buf);

    // 源本身就是 MP3 → 直接入库
    if (ext === 'mp3') {
      const key = resolveKey(fileBase, 'mp3', opts);
      const put = await putObject(key, buf, 'audio/mpeg');
      if (!put.ok) return { ok: false, error: put.error };
      return {
        ok: true,
        key,
        file: key,
        bytes: put.bytes,
        mime,
        publicPath: objectUrl(key),
        mp3Path: objectUrl(key),
        mp3Bytes: put.bytes,
        storedFormat: 'mp3',
        driver: put.driver,
      };
    }

    // 源是 m4a 等 → 先转 MP3；转成功就只留 MP3（删掉母版）
    const converted = await toMp3(buf, ext);
    if (converted.ok && converted.buffer) {
      const key = resolveKey(fileBase, 'mp3', opts);
      const put = await putObject(key, converted.buffer, 'audio/mpeg');
      if (!put.ok) return { ok: false, error: put.error };

      if (isMp3Only()) {
        return {
          ok: true,
          key,
          file: key,
          bytes: put.bytes,
          mime: 'audio/mpeg',
          publicPath: objectUrl(key),
          mp3Path: objectUrl(key),
          mp3Bytes: put.bytes,
          storedFormat: 'mp3-only',
          sourceFormat: ext,
          driver: put.driver,
        };
      }

      // 双份模式（AUDIO_MP3_ONLY=0）：母版也留着
      const masterKey = resolveKey(fileBase, ext, opts);
      const putMaster = await putObject(masterKey, buf, mime);
      return {
        ok: true,
        key: masterKey,
        file: masterKey,
        bytes: buf.length,
        mime,
        publicPath: putMaster.ok ? objectUrl(masterKey) : objectUrl(key),
        mp3Path: objectUrl(key),
        mp3Bytes: put.bytes,
        storedFormat: 'dual',
        driver: put.driver,
      };
    }

    // 转码失败（多半是 ffmpeg 不可用）→ 兜底：原样入库，绝不丢音频
    const key = resolveKey(fileBase, ext, opts);
    const put = await putObject(key, buf, mime);
    if (!put.ok) return { ok: false, error: put.error };
    return {
      ok: true,
      key,
      file: key,
      bytes: buf.length,
      mime,
      publicPath: objectUrl(key),
      storedFormat: `source-only:${ext}`,
      mp3Error: converted.error || '未知原因',
      driver: put.driver,
    };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}
