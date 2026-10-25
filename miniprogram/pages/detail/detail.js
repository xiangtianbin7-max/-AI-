const api = require('../../utils/api.js');
const fmt = require('../../utils/format.js');
const audioUtil = require('../../utils/audio.js');
const workContext = require('../../utils/workContext.js');
const telemetry = require('../../utils/telemetry.js');
const shareCover = require('../../utils/shareCover.js');

Page({
  data: {
    jobId: '',
    workId: '',
    title: '未命名',
    styleName: 'AI 专属作品',
    inputDescription: '这段声音',
    playing: false,
    loading: true,
    loadingAudio: false,
    playError: '',
    moreOpen: false,
    lyricsOpen: false,
    pairPreview: false,
    reelAngle: 0,
    highlightDurationText: '0:23',
    highlightDurationSec: 23,
    fullDurationSec: 180,
    activeDurationSec: 180,
    currentTimeSec: 0,
    currentTimeText: '00:00',
    tapeLeftSize: 64,
    tapeRightSize: 42,

    // 一次创作交付 A/B 两首；songIndex 0=A 面，1=B 面。
    songs: [],
    songCount: 0,
    songIndex: 0,
    sideLabel: 'A SIDE',

    // 当前播完整版还是高光分享版
    variant: 'full',
    hasShort: false,
    lyricLines: [],
    durationText: '',
    createdText: '',
    error: '',
    starred: false,
    sharedReadOnly: false,

    editingTitle: false,
    titleDraft: '',
  },

  onLoad(q) {
    this._visible = true;
    this._unloaded = false;
    const jobId = (q && q.jobId) || '';
    if (!jobId) {
      this.setData({ error: '缺少作品标识' });
      return;
    }
    const requestedSide = Math.max(0, Number(q && q.side) || 0);
    this._requestedSide = requestedSide;
    this.shareToken = String((q && q.shareToken) || '');
    this._autoPlayPending = Boolean(q && q.from === 'creation' && q.autoplay === '1' && !this.shareToken);
    this.setData({ jobId });
    telemetry.track('result_view', jobId);
    if (this.shareToken) telemetry.track('share_open', jobId);

    this.audio = audioUtil.createInnerAudioContext({
      onEnded: () => this._onAudioEnded(),
      onStop: () => { if (!this._unloaded) this.setData({ playing: false, loadingAudio: false }); },
      onCanplay: () => this._syncAudioProgress(),
      onTimeUpdate: () => this._syncAudioProgress(),
      onError: (e) => {
        this._clearPlayWait();
        if (this._unloaded) return;
        this._previewPair = false;
        this.setData({ playing: false, loadingAudio: false, pairPreview: false, playError: '暂时没有播放成功，点播放键重试' });
        console.error('[mp] 播放失败', e && e.errMsg);
      },
    });
    if (this.audio.onPlay) this.audio.onPlay(() => {
      this._clearPlayWait();
      if (!this._visible) {
        if (this.audio) this.audio.pause();
        return;
      }
      if (!this._unloaded) {
        this._listenMark = Date.now();
        telemetry.track('play_started', this.data.jobId);
        this.setData({ playing: true, loadingAudio: false, playError: '' });
      }
    });
    if (this.audio.onPause) this.audio.onPause(() => {
      if (!this._unloaded) this.setData({ playing: false, loadingAudio: false });
    });
    this._load();
  },

  onUnload() {
    this._clearPlayWait();
    this._unloaded = true;
    this._visible = false;
    this._autoPlayPending = false;
    this._previewPair = false;
    if (this.audio) {
      this.audio.stop();
      this.audio.destroy();
      this.audio = null;
    }
  },

  onShow() {
    this._visible = true;
    this.setData({ shareCoverUrl: shareCover.resolve(this.data.jobId,this.data.songIndex,this.data.songs[this.data.songIndex],this.shareToken) });
  },

  onHide() {
    this._clearPlayWait();
    this._visible = false;
    this._autoPlayPending = false;
    this._previewPair = false;
    if (this.audio) this.audio.pause();
    this.setData({ playing: false, loadingAudio: false, pairPreview: false });
  },

  // 微信好友/群：分享当前正在听的 A 面或 B 面，落地仍回这个作品页。
  onShareAppMessage() {
    telemetry.track('share_intent', this.data.jobId);
    const source = this.data.inputDescription && this.data.inputDescription !== '这段声音'
      ? this.data.inputDescription
      : '刚才随手录的声音';
    return {
      title: '我把' + source + '做成了两首歌 · 听听' + (this.data.songIndex === 0 ? 'A面' : 'B面'),
      imageUrl: shareCover.resolve(this.data.jobId,this.data.songIndex,this.data.songs[this.data.songIndex],this.shareToken),
      path:
        '/pages/detail/detail?jobId=' + encodeURIComponent(this.data.jobId) +
        '&side=' + this.data.songIndex +
        (this.shareToken ? '&shareToken=' + encodeURIComponent(this.shareToken) : ''),
    };
  },

  async _load() {
    const r = await api.getTask(this.data.jobId, this.shareToken);
    if (this._unloaded) return;
    if (!r.ok) {
      this.setData({ loading: false, error: r.error || '加载失败' });
      return;
    }

    const job = r.data || {};
    const songs = Array.isArray(job.songs) ? job.songs : [];
    if (!songs.length) {
      this.setData({ loading: false, error: '作品还没有准备好' });
      return;
    }

    this._job = job;
    this.shareToken = String(job.shareToken || this.shareToken || '');
    const songIndex = this._requestedSide || 0;
    if (!Number.isInteger(songIndex) || !songs[songIndex]) {
      this.setData({ loading: false, error: '所选 A/B 面尚未就绪，请稍后重试' });
      return;
    }
    const lyricLines = workContext.lyricLines(songs[songIndex], job);
    this.setData({
      songs,
      songCount: songs.length,
      inputDescription: job.inputDescription || job.prompt || '这段声音',
      lyricLines,
      createdText: fmt.fromNow(job.createdAt || job.updatedAt),
      sharedReadOnly: Boolean(job.sharedReadOnly),
      error: '',
      loading: false,
    });
    this._applySong(songIndex, 'short');
    this._matchWork();
    // Only the newly completed, owner-side creation flow tries autoplay.
    // Shared links and the works library always keep explicit user control.
    if (this._autoPlayPending && this._visible && !this.data.sharedReadOnly) {
      this._autoPlayPending = false;
      this._previewPair = songIndex === 0 && this.data.hasShort &&
        Boolean(songs[1] && (songs[1].shortAvailable || (songs[1].short && songs[1].short.audioUrl)));
      this.setData({ pairPreview: this._previewPair });
      this._playCurrent();
    }
  },

  retryLoad() {
    this.setData({ loading: true, error: '' });
    this._load();
  },

  _playCurrent() {
    if (!this.audio || !this._visible) return;
    this._clearPlayWait();
    this.setData({ loadingAudio: true, playError: '' });
    this._playWaitTimer = setTimeout(() => {
      if (this._unloaded || !this._visible || this.data.playing) return;
      this._previewPair = false;
      this.setData({ loadingAudio: false, pairPreview: false, playError: '点播放键，听听这首歌' });
    }, 4000);
    try { audioUtil.play(this.audio); }
    catch (e) {
      this._clearPlayWait();
      this._previewPair = false;
      this.setData({ playing: false, loadingAudio: false, pairPreview: false, playError: '点播放键，听听这首歌' });
    }
  },

  _clearPlayWait() {
    if (this._playWaitTimer) clearTimeout(this._playWaitTimer);
    this._playWaitTimer = null;
  },

  _onAudioEnded() {
    this._clearPlayWait();
    if (this._unloaded) return;
    this.setData({ playing: false, loadingAudio: false });
    if (this._previewPair && this._visible && this.data.songIndex === 0 && this.data.variant === 'short' && this.data.songs[1]) {
      this._previewPair = false;
      this._applySong(1, 'short');
      this._matchWork();
      this.setData({ pairPreview: false });
      this._playCurrent();
    } else {
      this._previewPair = false;
      this.setData({ pairPreview: false });
    }
  },

  toggleMore() { this.setData({ moreOpen: !this.data.moreOpen }); },
  toggleLyrics() { this.setData({ lyricsOpen: !this.data.lyricsOpen }); },

  _applySong(index, variant) {
    const songs = this.data.songs || [];
    const job = this._job || {};
    const i = Math.min(Math.max(0, Number(index) || 0), Math.max(0, songs.length - 1));
    const song = songs[i] || {};
    const hasShort = Boolean(song.shortAvailable || (song.short && song.short.audioUrl));
    const nextVariant = variant === 'short' && hasShort ? 'short' : 'full';
    const title = song.title || job.aiTitle || job.title || '未命名';
    const fullDurationSec = Math.max(1, Number(song.durationSec || song.duration || job.fullDuration || 180));
    const highlightDurationSec = Math.max(
      1,
      Number((song.short && song.short.durationSec) || Math.max(15, Math.min(32, fullDurationSec * 0.125))),
    );

    this.setData({
      songIndex: i,
      sideLabel: i === 0 ? 'A SIDE' : 'B SIDE',
      title,
      styleName: song.styleName || job.styleName || job.style || 'AI 专属作品',
      titleDraft: '',
      editingTitle: false,
      variant: nextVariant,
      hasShort,
      durationText: fmt.mmss(fullDurationSec),
      highlightDurationText: fmt.mmss(highlightDurationSec),
      fullDurationSec,
      highlightDurationSec,
      activeDurationSec: nextVariant === 'short' ? highlightDurationSec : fullDurationSec,
      currentTimeSec: 0,
      currentTimeText: '00:00',
      tapeLeftSize: 64,
      tapeRightSize: 42,
      playing: false,
      loadingAudio: false,
      playError: '',
      workId: '',
      starred: false,
      lyricLines: workContext.lyricLines(song, job),
    });
    this._setSrc(nextVariant);
  },

  selectSide(e) {
    const index = Number(e.currentTarget.dataset.index) || 0;
    this._previewPair = false;
    this.setData({ pairPreview: false });
    if (!this.data.songs[index]) {
      wx.showToast({ title: '所选 A/B 面尚未就绪', icon: 'none' });
      return;
    }
    if (index === this.data.songIndex) {
      this.togglePlay();
      return;
    }
    if (this.audio) this.audio.stop();
    this._applySong(index, 'short');
    this._matchWork();
    this._playCurrent();
  },

  async _matchWork() {
    if (this.data.sharedReadOnly) return;
    const side = this.data.songIndex;
    const jobId = this.data.jobId;
    const r = await api.listWorks();
    if (this._unloaded || !r.ok || side !== this.data.songIndex || jobId !== this.data.jobId) return;
    const raw = (r.data && (r.data.works || r.data)) || [];
    const works = Array.isArray(raw) ? raw : [];
    const exact = works.find(
      (w) => w.jobId === this.data.jobId && Number(w.songIndex || 0) === Number(this.data.songIndex || 0),
    );
    // Never bind B to A's work id: starring/renaming would mutate the wrong song.
    const hit = exact;
    if (hit) this.setData({ workId: hit.id, starred: Boolean(hit.starred) });
  },

  _setSrc(variant) {
    if (!this.audio) return;
    this._clearPlayWait();
    const songs = this.data.songs || [];
    const song = songs[this.data.songIndex] || {};
    const hasShort = Boolean(song.shortAvailable || (song.short && song.short.audioUrl));
    const safeVariant = variant === 'short' && hasShort ? 'short' : 'full';
    this._heard = 0; this._heardTracked = false; this._lastAudioTime = 0; this._listenMark = Date.now();
    this.setData({
      variant: safeVariant,
      playing: false,
      activeDurationSec: safeVariant === 'short' ? this.data.highlightDurationSec : this.data.fullDurationSec,
      currentTimeSec: 0,
      currentTimeText: '00:00',
      reelAngle: 0,
    });
    this.audio.src = api.audioSrc(this.data.jobId, this.data.songIndex, safeVariant, 'mp3', this.shareToken);
  },

  _syncAudioProgress() {
    if (!this.audio) return;
    const current = Math.max(0, Number(this.audio.currentTime) || 0);
    const now = Date.now();
    const moved = current - (this._lastAudioTime || 0);
    if (this.data.playing && moved > 0 && moved < 3) this._heard = (this._heard || 0) + Math.min(moved, Math.max(0, (now - (this._listenMark || now)) / 1000));
    this._lastAudioTime = current; this._listenMark = now;
    if (this._heard >= 10 && !this._heardTracked) { this._heardTracked = true; telemetry.track('listen_10', this.data.jobId); }
    const reported = Math.max(0, Number(this.audio.duration) || 0);
    const fallback = this.data.variant === 'short' ? this.data.highlightDurationSec : this.data.fullDurationSec;
    const duration = reported || fallback || 1;
    const tapeProgress = Math.min(1, Math.max(0, current / duration));
    this.setData({
      currentTimeSec: current,
      currentTimeText: fmt.mmss(current),
      activeDurationSec: duration,
      // 真磁带的供带盘逐渐变小、收带盘逐渐变大。
      tapeLeftSize: Math.round(Math.sqrt(64 * 64 - tapeProgress * (64 * 64 - 42 * 42))),
      tapeRightSize: Math.round(Math.sqrt(42 * 42 + tapeProgress * (64 * 64 - 42 * 42))),
      reelAngle: Math.round(current * 100),
    });
  },

  seekAudio(e) {
    if (!this.audio) return;
    const value = Math.max(0, Number(e && e.detail && e.detail.value) || 0);
    try { this.audio.seek(value); } catch (err) { /* 低版本兼容 */ }
    const duration = Math.max(1, Number(this.data.activeDurationSec) || 1);
    const tapeProgress = Math.min(1, value / duration);
    this.setData({
      currentTimeSec: value,
      currentTimeText: fmt.mmss(value),
      tapeLeftSize: Math.round(64 - tapeProgress * 22),
      tapeRightSize: Math.round(42 + tapeProgress * 22),
      reelAngle: Math.round(value * 100),
    });
  },

  restartAudio() {
    if (!this.audio) return;
    this._previewPair = false;
    this.setData({ pairPreview: false });
    try { this.audio.seek(0); } catch (err) { /* noop */ }
    this._playCurrent();
    this.setData({
      currentTimeSec: 0,
      currentTimeText: '00:00',
      tapeLeftSize: 64,
      tapeRightSize: 42,
      reelAngle: 0,
    });
  },

  togglePlay() {
    if (!this.audio) return;
    this._previewPair = false;
    this.setData({ pairPreview: false });
    if (this.data.playing || this.data.loadingAudio) {
      this._clearPlayWait();
      this.audio.pause();
      this.setData({ playing: false, loadingAudio: false });
    } else {
      this._playCurrent();
    }
  },

  switchVariant(e) {
    const v = e.currentTarget.dataset.v;
    if (v === this.data.variant) return;
    this._previewPair = false;
    this.setData({ pairPreview: false });
    const wasPlaying = this.data.playing || this.data.loadingAudio;
    this._setSrc(v);
    if (wasPlaying) {
      this._playCurrent();
    }
  },

  /**
   * 保存当前 A/B 面的完整版或高光版。
   * 小程序不能把音频直接存进系统相册；这里只保存到小程序沙盒。
   */
  async saveAudio() {
    wx.showLoading({ title: '保存中' });
    const url = api.audioSrc(this.data.jobId, this.data.songIndex, this.data.variant, 'mp3', this.shareToken);
    wx.downloadFile({
      url,
      success: (res) => {
        if (res.statusCode !== 200) {
          wx.hideLoading();
          wx.showToast({ title: '下载失败', icon: 'none' });
          return;
        }
        wx.saveFile({
          tempFilePath: res.tempFilePath,
          success: (sf) => {
            wx.hideLoading();
            wx.showModal({
              title: '已保存到小程序',
              content: '当前' + (this.data.songIndex === 0 ? 'A面' : 'B面') + '已保存到小程序沙盒。需要转发音频文件时，可进入“分享”使用微信文件转发。',
              showCancel: false,
            });
            this.savedPath = sf.savedFilePath;
          },
          fail: () => {
            wx.hideLoading();
            wx.showToast({ title: '保存失败', icon: 'none' });
          },
        });
      },
      fail: () => {
        wx.hideLoading();
        wx.showToast({ title: '下载失败', icon: 'none' });
      },
    });
  },

  async toggleStar() {
    if (this.data.sharedReadOnly) {
      wx.showToast({ title: '好友分享页为只读', icon: 'none' });
      return;
    }
    if (!this.data.workId) {
      wx.showToast({ title: '作品还没入库', icon: 'none' });
      return;
    }
    const r = await api.starWork(this.data.workId, !this.data.starred);
    if (r.ok) {
      this.setData({ starred: !this.data.starred });
      wx.showToast({ title: this.data.starred ? '已标星，永久保留' : '已取消标星', icon: 'none' });
    }
  },

  // ------- 歌名编辑 -------
  startEditTitle() {
    if (this.data.sharedReadOnly) {
      wx.showToast({ title: '好友分享页为只读', icon: 'none' });
      return;
    }
    this.setData({ editingTitle: true, titleDraft: this.data.title });
  },

  onTitleInput(e) {
    this.setData({ titleDraft: (e && e.detail && e.detail.value) || '' });
  },

  cancelEditTitle() {
    this.setData({ editingTitle: false, titleDraft: '' });
  },

  async commitTitle() {
    if (this.data.sharedReadOnly) {
      wx.showToast({ title: '好友分享页为只读', icon: 'none' });
      return;
    }
    const clean = String(this.data.titleDraft || '').replace(/\s+/g, ' ').trim().slice(0, 30);
    if (!clean) {
      wx.showToast({ title: '歌名不能为空', icon: 'none' });
      return;
    }
    this.setData({ editingTitle: false, title: clean });
    if (!this.data.workId) {
      wx.showToast({ title: '已改名（入库后同步）', icon: 'none' });
      return;
    }
    const r = await api.renameWork(this.data.workId, clean);
    if (!r.ok) wx.showToast({ title: r.error || '改名失败', icon: 'none' });
  },

  goReport() {
    wx.showModal({
      title: '举报',
      content: '如认为本内容违规，请通过网页版「我的 → 举报」提交，或发邮件至产品反馈。',
      showCancel: false,
    });
  },

  // 9:16 MV 使用真实高光音频 + 程序化 FFmpeg 视频，不调用高成本 AI 视频模型，也不额外扣次数。
  goMv() {
    if (this.data.sharedReadOnly) {
      wx.showToast({ title: '好友分享页为只读', icon: 'none' });
      return;
    }
    wx.navigateTo({
      url:
        '/pages/mv/mv?jobId=' + encodeURIComponent(this.data.jobId) +
        '&workId=' + encodeURIComponent(this.data.workId) +
        '&side=' + this.data.songIndex,
    });
  },

  goShare() {
    telemetry.track('share_intent', this.data.jobId);
    if (this.data.sharedReadOnly) {
      wx.showToast({ title: '好友分享页为只读', icon: 'none' });
      return;
    }
    wx.navigateTo({
      url:
        '/pages/share/share?jobId=' + encodeURIComponent(this.data.jobId) +
        '&workId=' + encodeURIComponent(this.data.workId) +
        '&side=' + this.data.songIndex,
    });
  },

  goRecord() {
    wx.switchTab({ url: '/pages/index/index' });
  },
});
