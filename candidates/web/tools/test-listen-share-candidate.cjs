const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const presentation = {};
const job = { status: 'success', shareToken: 'share-1', songs: [
  { title: '第一首', coverUrl: '/covers/a.jpg', durationSec: 120, shortAvailable: true, short: { durationSec: 20 } },
  { title: '第二首', coverUrl: '/covers/b.jpg', durationSec: 130, shortAvailable: true, short: { durationSec: 22 } },
] };
const contextUtil = {
  presentation: (_job, side) => presentation[side] || {},
  savePresentation: (_job, side, patch) => { presentation[side] = { ...presentation[side], ...patch }; },
  lyricLines: () => [],
};
const api = {
  assetUrl: p => 'https://hum2.cn' + p,
  audioSrc: (id, side, variant, format) => `${id}/${side}/${variant}/${format}`,
  getTask: async () => ({ ok: true, data: job }),
  listWorks: async () => ({ ok: true, data: { works: [] } }),
  renameWork: async () => ({ ok: true }),
};
const coverModule = { exports: {} };
vm.runInNewContext(fs.readFileSync(path.join(root, 'miniprogram/utils/shareCover.js'), 'utf8'), {
  module: coverModule, require: name => name.includes('api') ? api : contextUtil,
});
const cover = coverModule.exports;
function pageHarness(name) {
  let definition;
  const events = {};
  const audio = { src: '', currentTime: 0, duration: 100, playCalls: 0,
    stop() { events.onStop?.(); }, pause() { events.onPause?.(); }, destroy() {}, seek(t) { this.currentTime = t; } };
  const util = { createInnerAudioContext(h) { Object.assign(events, h); return audio; }, play(a) { a.playCalls++; } };
  const modules = { 'api.js': api, 'format.js': { mmss: s => String(s), fromNow: () => '' }, 'audio.js': util,
    'workContext.js': contextUtil, 'shareCover.js': cover };
  const wx = { showToast() {}, showModal() {}, navigateTo() {}, switchTab() {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, `miniprogram/pages/${name}/${name}.js`), 'utf8'), {
    Page: p => { definition = p; }, require: n => modules[n.split('/').pop()], wx, console, setTimeout,
  });
  return { page: { ...definition, data: { ...definition.data }, setData(patch) { Object.assign(this.data, patch); } }, events, audio };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

(async () => {
  assert.equal(cover.resolve('j', 1, job.songs[1]), 'https://hum2.cn/covers/b.jpg');
  assert.equal(cover.resolve('j', 0, {}), '/assets/share-cover.png', 'missing song artwork uses a packaged image');
  presentation[1] = { coverPhotoUrl: 'wxfile://custom-b.jpg' };
  assert.equal(cover.resolve('j', 1, job.songs[1]), 'wxfile://custom-b.jpg');
  delete presentation[1];
  const detail = pageHarness('detail');
  detail.page.onLoad({ jobId: 'j', side: '1', variant: 'full' });
  await flush();
  assert.equal(detail.page.data.songIndex, 1);
  assert.equal(detail.page.data.moreOpen, false, 'extra tools start collapsed');
  detail.page.toggleMore();
  assert.equal(detail.page.data.moreOpen, true);
  detail.page.toggleMore();
  assert.equal(detail.page.data.variant, 'full');
  assert.match(detail.page.onShareAppMessage().path, /side=1&variant=full/);
  assert.equal(detail.page.onShareAppMessage().imageUrl, 'https://hum2.cn/covers/b.jpg');
  detail.page.selectSide({ currentTarget: { dataset: { index: 0 } } });
  assert.equal(detail.audio.playCalls, 1);
  assert.equal(detail.page.data.playing, false, 'a request to play is not yet successful playback');
  detail.events.onPlay();
  assert.equal(detail.page.data.playing, true);
  detail.page.seekAudio({ detail: { value: 10 } });
  assert.equal(detail.page.data.tapeAngle, 180);
  detail.page.onHide();
  assert.equal(detail.page.data.playing, false);

  const share = pageHarness('share');
  share.page.onLoad({ jobId: 'j', side: '1', variant: 'full' });
  await flush();
  assert.equal(share.page.data.shareReady, true);
  assert.equal(share.page.data.moreOpen, false);
  assert.equal(share.page.data.coverReady, false, 'share image must finish loading');
  share.page.onCoverError();
  assert.equal(share.page.data.coverPhotoUrl, cover.FALLBACK, 'unreachable artwork falls back to packaged image');
  share.page.onCoverLoad();
  assert.equal(share.page.data.coverReady, true);
  share.page.setData({ coverPhotoUrl: 'https://hum2.cn/covers/b.jpg' });
  share.page.toggleMore();
  assert.equal(share.page.data.moreOpen, true, 'advanced tools remain accessible');
  assert.equal(share.page.data.shareMode, 'full');
  assert.equal(share.page.onShareAppMessage().imageUrl, 'https://hum2.cn/covers/b.jpg');
  assert.match(share.page.onShareAppMessage().path, /side=1&variant=full/);
  share.page.setData({ posterPath: 'old-poster.png', posterSaved: true });
  share.page.pickPosterTheme({ currentTarget: { dataset: { theme: 'dark' } } });
  assert.equal(share.page.data.posterPath, '');
  presentation[1] = { coverPhotoUrl: 'wxfile://new-b.jpg' };
  share.page.onShow();
  assert.equal(share.page.onShareAppMessage().imageUrl, 'wxfile://new-b.jpg');
  share.page.pickShort();
  assert.match(share.page.onShareAppMessage().path, /side=1&variant=short/);
  assert.equal(share.page.data.downloadFormat, 'mp3');
  delete presentation[1];
  const originalToken = job.shareToken;
  job.shareToken = '';
  const unavailable = pageHarness('share');
  unavailable.page.onLoad({ jobId: 'j', side: '1' });
  await flush();
  assert.equal(unavailable.page.data.shareReady, false, 'do not claim a friend can listen without a share token');
  job.shareToken = originalToken;

  let component;
  vm.runInNewContext(fs.readFileSync(path.join(root, 'miniprogram/components/audio-export/audio-export.js'), 'utf8'), {
    Component: c => { component = c; },
    require: n => n.includes('api') ? api : n.includes('format') ? { mmss: s => String(s) } : {},
    wx: { showToast() {} },
  });
  const exportView = { ...component.methods, data: { ...component.data }, setData(patch) { Object.assign(this.data, patch); } };
  await exportView._load({ jobId: 'j', songIndex: 1 }, undefined);
  assert.equal(exportView.data.format, 'mp3');
  exportView.chooseFormat({ currentTarget: { dataset: { format: 'wav' } } });
  assert.equal(exportView.data.format, 'mp3', 'the mini-program export cannot select WAV');
  console.log('Listening and sharing behavior checks passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
