const api = require('./api.js');
const context = require('./workContext.js');
function resolve(jobId, side, song, shareToken) {
  const saved = context.presentation(jobId, side);
  if (saved.coverPhotoUrl) return /^\/(audio|covers)\//.test(saved.coverPhotoUrl) ? api.assetUrl(saved.coverPhotoUrl) : saved.coverPhotoUrl;
  if (!song || !song.coverUrl) return '';
  // Same-domain image avoids third-party download-domain restrictions. Use a read-only
  // work capability, never the account session token, because WeChat fetches this URL.
  if (shareToken) return api.assetUrl('/api/v1/cover/' + encodeURIComponent(jobId) + '/' + side + '?shareToken=' + encodeURIComponent(shareToken));
  return song.coverUrl.startsWith('/') ? api.assetUrl(song.coverUrl) : song.coverUrl;
}
module.exports = { resolve };
