// Store only the task identity, so leaving a page never submits another paid generation.
const KEY = 'hum2_pending_creation_v1';

function get() {
  try {
    const value = wx.getStorageSync(KEY);
    return value && typeof value.jobId === 'string' ? value : null;
  } catch (e) { return null; }
}

function remember(jobId) {
  const old = get();
  const value = old && old.jobId === jobId ? old : { jobId, startedAt: Date.now() };
  try { wx.setStorageSync(KEY, value); } catch (e) { /* in-memory fallback remains available */ }
  return value;
}

function clear(jobId) {
  const value = get();
  if (value && value.jobId === jobId) {
    try { wx.removeStorageSync(KEY); } catch (e) { /* noop */ }
  }
}

module.exports = { get, remember, clear };
