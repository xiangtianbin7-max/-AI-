const api = require('./api.js');
function track(event, jobId) {
  if (!api.authRequest) return;
  const id = 'mp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);
  // No audio, transcript, nickname or contact data. A failed observation never blocks use.
  api.authRequest({ method: 'POST', path: '/events', data: { id, event, jobId: jobId || '', channel: 'mini' }, timeout: 5000 }).catch(() => {});
}
module.exports = { track };
