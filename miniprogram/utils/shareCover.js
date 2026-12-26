const api = require('./api.js');
const workContext = require('./workContext.js');
const FALLBACK = '/assets/share-cover.png';

// Preserve a user's local photo; only resolve server-relative asset paths against the API host.
function resolve(jobId, side, song, useLocalPhoto = true) {
  const saved = useLocalPhoto ? workContext.presentation(jobId, side) : {};
  const selected = saved.coverPhotoUrl || (song && song.coverUrl) || '';
  if (!selected) return FALLBACK;
  if (/^\/(audio|covers)\//.test(selected)) return api.assetUrl(selected);
  if (!saved.coverPhotoUrl && selected.startsWith('/')) return api.assetUrl(selected);
  return selected;
}

module.exports = { resolve, FALLBACK };
