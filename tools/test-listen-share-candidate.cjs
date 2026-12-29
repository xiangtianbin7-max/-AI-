const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const presentation = {};
const job = { status: 'success', shareToken: 'share-1', songs: [
  { title: '第一首', coverUrl: '/covers/a.jpg', durationSec: 120, shortAvailable: true, short: { durationSec: 20 } },
  { title: '第二首', workId: 'b-work', coverUrl: '/covers/b.jpg', audioUrl: '/audio/b.mp3', durationSec: 130, shortAvailable: true, short: { durationSec: 22, startSec: 52 } },
] };
const contextUtil = {
  presentation: (_job, side) => presentation[side] || {},
  savePresentation: (_job, side, patch) => { presentation[side] = { ...presentation[side], ...patch }; },
  lyricLines: () => [],
};
const renames = [];
let renameOk = true;
const api = {
  assetUrl: p => 'https://hum2.cn' + p,
  audioSrc: (id, side, variant, format) => `${id}/${side}/${variant}/${format}`,
  getTask: async () => ({ ok: true, data: job }),
  listWorks: async () => ({ ok: true, data: { works: [] } }),
  renameWork: async (id, title) => {
    renames.push([id, title]);
    return { ok: renameOk };
  },
};
const coverModule = { exports: {} };
vm.runInNewContext(fs.readFileSync(path.join(root, 'miniprogram/utils/shareCover.js'), 'utf8'), {
  module: coverModule, require: name => name.includes('api') ? api : contextUtil,
});
const cover = coverModule.exports;
const coverArtModule = { exports: {} };
vm.runInNewContext(fs.readFileSync(path.join(root, 'miniprogram/utils/coverArt.js'), 'utf8'), {
  module: coverArtModule, require: name => name.includes('api') ? api : contextUtil, Math,
});
function pageHarness(name) {
  let definition;
  const events = {};
  const audio = { src: '', currentTime: 0, duration: 100, playCalls: 0,
    stop() { events.onStop?.(); }, pause() { events.onPause?.(); }, destroy() {}, seek(t) { this.currentTime = t; } };
  const util = { createInnerAudioContext(h) { Object.assign(events, h); return audio; }, play(a) { a.playCalls++; } };
  const modules = { 'api.js': api, 'format.js': { mmss: s => String(s), fromNow: () => '' }, 'audio.js': util,
    'workContext.js': contextUtil, 'shareCover.js': cover, 'coverArt.js': coverArtModule.exports,
    'mvPhotos.js': { get: () => [], set() {}, MAX: 9 },
    'track.js': new Proxy({}, { get: () => () => {} }), 'shareRef.js': { remember() {}, current: () => '', consume: () => '', isReply: () => false, parseScene: () => '' } };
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
  assert.equal(detail.page.data.lyricsOpen, false, 'full lyrics start collapsed');
  detail.page.toggleLyrics();
  assert.equal(detail.page.data.lyricsOpen, true);
  detail.page.toggleLyrics();
  assert.equal(detail.page.data.variant, 'full');
  assert.match(detail.page.onShareAppMessage().path, /side=1&variant=full/);
  assert.equal(detail.page.onShareAppMessage().imageUrl, 'https://hum2.cn/covers/b.jpg');
  detail.page.selectSide({ currentTarget: { dataset: { index: 0 } } });
  assert.equal(detail.audio.playCalls, 1);
  assert.equal(detail.page.data.playing, false, 'a request to play is not yet successful playback');
  detail.events.onPlay();
  assert.equal(detail.page.data.playing, true);
  detail.page.seekAudio({ detail: { value: 10 } });
  assert.equal(detail.page.data.currentTimeSec, 10);
  detail.page.selectSide({ currentTarget: { dataset: { index: 1 } } });
  assert.equal(detail.page.data.variant, 'full', 'switching sides keeps the full song');
  assert.equal(detail.audio.currentTime, 52, 'switching sides starts at the climax inside the full song');
  assert.equal(Math.round(detail.page.data.chorusLeft), 40, 'the climax band sits at 52s of 130s');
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
  share.page.onCoverLoad();
  assert.equal(share.page.onShareAppMessage().imageUrl, 'wxfile://new-b.jpg');
  share.page.pickShort();
  assert.match(share.audio.src, /1\/short/);
  assert.match(share.page.onShareAppMessage().path, /side=1&variant=full&shareToken=share-1/);
  assert.match(share.page.onShareTimeline().query, /side=1&variant=full&shareToken=share-1/);
  share.page.setData({ editingTitle: true, titleDraft: 'B 面的新名字' });
  renameOk = false;
  await share.page.commitTitle();
  assert.equal(share.page.data.displayTitle, '第二首', 'failed rename must preserve the saved title');
  assert.equal(share.page.data.editingTitle, true);
  renameOk = true;
  await share.page.commitTitle();
  assert.deepEqual(renames.at(-1), ['b-work', 'B 面的新名字']);
  assert.equal(share.page.onShareAppMessage().title, '《B 面的新名字》');
  const recipient = pageHarness('share');
  recipient.page.onLoad({ jobId: 'j', side: '1', variant: 'short', shareToken: 'share-1' });
  await flush();
  assert.equal(recipient.page.data.recipient, true);
  assert.match(recipient.audio.src, /1\/full/);
  assert.equal(recipient.page.data.coverPhotoUrl, 'https://hum2.cn/covers/b.jpg', 'recipient must not use the viewer’s local photo');
  assert.equal(share.page.data.downloadFormat, 'mp3');
  delete presentation[1];
  const originalToken = job.shareToken;
  job.shareToken = '';
  const unavailable = pageHarness('share');
  unavailable.page.onLoad({ jobId: 'j', side: '1' });
  await flush();
  assert.equal(unavailable.page.data.shareReady, false, 'do not claim a friend can listen without a share token');
  job.shareToken = originalToken;

  const mv = pageHarness('mv');
  mv.page.onLoad({ jobId: 'j', side: '1' });
  await flush();
  assert.equal(mv.page.data.variant, 'short', 'short video defaults to the climax clip');
  assert.equal(mv.page.data.tpl, 'pure', 'the first video uses the default template');
  assert.equal(mv.page.data.durationSec, 22);
  mv.page.chooseVideoVariant({ currentTarget: { dataset: { variant: 'full' } } });
  assert.equal(mv.page.data.durationSec, 130);
  assert.match(mv.audio.src, /1\/full/);
  mv.page.setData({ photos: [{ id: 'a', url: 'first' }, { id: 'b', url: 'second' }] });
  let drawn = null;
  mv.page._canvas = async () => ({ width: 0, height: 0, getContext: () => ({ scale() {} }) });
  mv.page._loadImage = async (_canvas, url) => url;
  mv.page._drawFrame = (_ctx, frame) => { drawn = frame; };
  mv.page._export = async () => drawn.img + (drawn.blendImg ? '>' + drawn.blendImg : '');
  const frames = await mv.page._buildVideoFrames();
  const paths = frames.map((frame) => frame.path);
  assert.equal(paths[0], 'first');
  assert.equal(paths.at(-1), 'second');
  assert.ok(paths.includes('first>second'), 'photo changes cross-fade');
  assert.ok(frames.length <= 72, 'the server accepts at most 72 frames');
  assert.ok(Math.abs(frames.reduce((sum, frame) => sum + frame.durationSec, 0) - 130) < 1e-6);
  mv.page.chooseTemplate({ currentTarget: { dataset: { id: 'pop' } } });
  assert.equal(mv.page.data.tpl, 'pop');

  const priorDuration = job.songs[1].short.durationSec;
  delete job.songs[1].short.durationSec;
  const unknownShare = pageHarness('share');
  unknownShare.page.onLoad({ jobId:'j', side:'1' });
  await flush();
  assert.equal(unknownShare.page.data.shortSecText, '时长待获取');
  const unknownMv = pageHarness('mv');
  unknownMv.page.onLoad({ jobId:'j', side:'1' });
  await flush();
  assert.equal(unknownMv.page.data.durationSec, 0);
  assert.equal(unknownMv.page.data.durSecText, '时长待获取');
  await assert.rejects(() => unknownMv.page._buildVideoFrames(), /未获取到歌曲时长/);
  unknownMv.audio.duration = 37;
  // 没有照片时点画面会打开相册，所以先放一张照片再试听
  unknownMv.page.setData({ photos: [{ id: 'a', url: 'first' }] });
  unknownMv.page.togglePlay();
  unknownMv.events.onTimeUpdate();
  assert.equal(unknownMv.page.data.durationSec, 37);
  assert.equal(unknownMv.page.data.durSecText, '0:37');
  job.songs[1].short.durationSec = priorDuration;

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
