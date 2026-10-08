// Work identity must survive every entry point. A/B share the jobId, not the songIndex.
function normalizeWork(w, fmt) {
  const side = Number(w.songIndex == null ? 0 : w.songIndex);
  const durationSec = Number(w.durationSec || (w.durationMs ? w.durationMs / 1000 : w.duration)) || 0;
  return {
    ...w,
    id: String(w.id || ''),
    jobId: String(w.jobId || w.backendJobId || ''),
    songIndex: Number.isInteger(side) && side >= 0 ? side : -1,
    title: w.title || '未命名',
    styleName: w.styleName || w.style || 'AI 专属歌曲',
    durationSec,
    durationText: fmt.mmss(durationSec),
    createdText: fmt.fromNow(w.createdAt || w.updatedAt),
    inputDescription: w.inputDescription || '灵感原声',
    coverUrl: w.coverUrl || '',
    starred: Boolean(w.starred || w.isLiked),
    archived: Boolean(w.archived || w.status === 'archived'),
  };
}

function route(page, work) {
  return '/pages/' + page + '/' + page + '?jobId=' + encodeURIComponent(work.jobId) +
    '&side=' + work.songIndex + '&workId=' + encodeURIComponent(work.id || '');
}

function lyricLines(song, job) {
  const raw = song && song.lyrics || job && job.lyrics || '';
  const rows = Array.isArray(raw) ? raw : String(raw).split('\n');
  return rows.map((line) => String(line).replace(/^\s*\[[^\]]*\]\s*/, '').trim()).filter(Boolean);
}

function presentation(jobId, side) {
  try { return wx.getStorageSync('hum2_presentation_' + jobId + '_' + side) || {}; }
  catch (e) { return {}; }
}

function savePresentation(jobId, side, patch) {
  try { wx.setStorageSync('hum2_presentation_' + jobId + '_' + side, { ...presentation(jobId, side), ...patch }); }
  catch (e) { /* Current page stays usable if storage is unavailable. */ }
}

module.exports = { normalizeWork, route, lyricLines, presentation, savePresentation };
