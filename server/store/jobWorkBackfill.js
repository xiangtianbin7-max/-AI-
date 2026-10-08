// 把已经成功的生成任务收口成“我的作品”。
// 小程序旧版没有在结果完成后 POST /works；服务端用确定性 ID 幂等补齐。

function isoTime(value) {
  const n = Number(value);
  const d = new Date(Number.isFinite(n) && n > 0 ? n : value || Date.now());
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function workId(jobId, songIndex) {
  return `work_${String(jobId || '').replace(/[^A-Za-z0-9_.:-]/g, '_')}_${songIndex}`;
}

export function workFromSuccessfulSong(job, song, songIndex) {
  const fullPath = String(song?.mp3Url || song?.audioUrl || '').trim();
  const shortPath = String(song?.short?.mp3Url || song?.short?.audioUrl || '').trim();
  const createdAt = isoTime(job?.createdAt);
  const styleTags = Array.isArray(job?.stylePrompt?.tags) ? job.stylePrompt.tags.join(' / ') : '';
  return {
    id: workId(job?.jobId, songIndex), jobId: String(job?.jobId || ''), songIndex,
    title: String(song?.title || job?.aiTitle || `专属歌曲 ${songIndex + 1}`),
    lyrics: String(song?.lyrics || job?.lyrics || ''),
    style: String(song?.styleName || job?.styleName || styleTags || 'AI 专属歌曲'),
    durationSec: Number(song?.durationSec || song?.duration || 0) || 0,
    shortDurationSec: Number(song?.short?.durationSec || 0) || 0,
    shortStartSec: Number(song?.short?.startSec || 0) || 0,
    inputDescription: String(job?.inputDescription || '灵感原声'),
    moderationStatus: job?.moderation?.status === 'pending' || job?.moderationStatus === 'pending' ? 'pending' : 'approved',
    coverUrl: String(song?.coverUrl || ''), provider: String(job?.songProvider || ''),
    assets: [
      ...(fullPath ? [{ kind: 'full', format: 'mp3', bytes: 0, publicPath: fullPath }] : []),
      ...(shortPath ? [{ kind: 'short', format: 'mp3', bytes: 0, publicPath: shortPath }] : []),
    ],
    starred: false, status: 'ready', createdAt,
    updatedAt: isoTime(job?.updatedAt || job?.createdAt), lastAccessAt: createdAt,
  };
}

export function missingWorksFromJobs(jobs, userId, existingWorks = []) {
  const owner = String(userId || '');
  const existingPairs = new Set((Array.isArray(existingWorks) ? existingWorks : [])
    .map((work) => `${String(work?.jobId || '')}:${Number(work?.songIndex) || 0}`));
  const additions = [];
  for (const job of Array.isArray(jobs) ? jobs : []) {
    if (!job || job.status !== 'success' || String(job.userId || '') !== owner || !job.jobId) continue;
    const songs = Array.isArray(job.songs) ? job.songs : [];
    songs.forEach((song, index) => {
      const songIndex = Number.isInteger(Number(song?.index)) ? Number(song.index) : index;
      const pair = `${job.jobId}:${songIndex}`;
      const hasAudio = Boolean(song?.audioUrl || song?.mp3Url || song?.short?.audioUrl || song?.short?.mp3Url);
      if (song?.status !== 'success' || !hasAudio || existingPairs.has(pair)) return;
      additions.push(workFromSuccessfulSong(job, song, songIndex));
      existingPairs.add(pair);
    });
  }
  return additions;
}
