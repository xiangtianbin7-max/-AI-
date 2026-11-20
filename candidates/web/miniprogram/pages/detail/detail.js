const api = require('../../utils/api.js');
const fmt = require('../../utils/format.js');
const audioUtil = require('../../utils/audio.js');
const workContext = require('../../utils/workContext.js');
const shareCover = require('../../utils/shareCover.js');

Page({
  data: {
    jobId: '',
    workId: '',
    title: '未命名',
    styleName: 'AI 专属作品',
    inputDescription: '这段声音',
    playing: false,
    highlightDurationText: '0:23',
    highlightDurationSec: 23,
    fullDurationSec: 180,
    activeDurationSec: 180,
    currentTimeSec: 0,
    currentTimeText: '00:00',
    tapeLeftSize: 64,
    tapeRightSize: 42,
    tapeAngle: 0,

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
    loading: true,
    moreOpen: false,
    shareCoverUrl: '',
    starred: false,
    sharedReadOnly: false,

    editingTitle: false,
    titleDraft: '',
  },

  onLoad(q) {
    const jobId = (q && q.jobId) || '';
    if (!jobId) {
      this.setData({ error: '缺少作品标识', loading: false });
      return;
    }
    const requestedSide = Math.max(0, Number(q && q.side) || 0);
    this._requestedSide = requestedSide;
    this._requestedVariant = q && q.variant === 'full' ? 'full' : 'short';
    this.shareToken = String((q && q.shareToken) || '');
    this.setData({ jobId });

    this.audio = audioUtil.createInnerAudioContext({
      onEnded: () => this.setData({ playing: false }),
      onPlay: () => this.setData({ playing: true }),
      onPause: () => this.setData({ playing: false }),
      onStop: () => this.setData({ playing: false }),
      onCanplay: () => this._syncAudioProgress(),
      onTimeUpdate: () => this._syncAudioProgress(),
      onError: (e) => {
        this.setData({ playing: false });
        wx.showToast({ title: '播放失败，请打开媒体音量', icon: 'none' });
        console.error('[mp] 播放失败', e && e.errMsg);
      },
    });
    this._load();
  },

  onUnload() {
    if (this.audio) {
      this.audio.stop();
      this.audio.destroy();
      this.audio = null;
    }
  },

  onHide() {
    if (this.audio) this.audio.pause();
  },

  onShow() {
    const song = this.data.songs[this.data.songIndex];
    if (song) this.setData({ shareCoverUrl: shareCover.resolve(this.data.jobId, this.data.songIndex, song) });
  },

  // 微信好友/群：分享当前正在听的 A 面或 B 面，落地仍回这个作品页。
  onShareAppMessage() {
    const source = this.data.inputDescription && this.data.inputDescription !== '这段声音'
      ? this.data.inputDescription
      : '刚才随手录的声音';
    const song = this.data.songs[this.data.songIndex] || {};
    const cover = this.data.shareCoverUrl || shareCover.resolve(this.data.jobId, this.data.songIndex, song);
    const result = {
      title: '我把' + source + '做成了两首歌 · 听听' + (this.data.songIndex === 0 ? 'A面' : 'B面'),
      path:
        '/pages/detail/detail?jobId=' + encodeURIComponent(this.data.jobId) +
        '&side=' + this.data.songIndex +
        '&variant=' + this.data.variant +
        (this.shareToken ? '&shareToken=' + encodeURIComponent(this.shareToken) : ''),
    };
    if (cover) result.imageUrl = cover;
    return result;
  },

  async _load() {
    const r = await api.getTask(this.data.jobId, this.shareToken);
    if (!r.ok) {
      this.setData({ error: r.error || '加载失败', loading: false });
      return;
    }

    const job = r.data || {};
    const songs = Array.isArray(job.songs) ? job.songs : [];
    if (!songs.length) {
      this.setData({ error: '作品还没有准备好', loading: false });
      return;
    }

    this._job = job;
    this.shareToken = String(job.shareToken || this.shareToken || '');
    const songIndex = this._requestedSide || 0;
    if (!Number.isInteger(songIndex) || !songs[songIndex]) {
      this.setData({ error: '所选 A/B 面尚未就绪，请稍后重试', loading: false });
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
    this._applySong(songIndex, this._requestedVariant);
    this._matchWork();
  },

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
      shareCoverUrl: shareCover.resolve(this.data.jobId, i, song),
      sideLabel: i === 0 ? 'A SIDE' : 'B SIDE',
      title,
      styleName: song.styleName || job.styleName || job.style || 'AI 专属作品',
      titleDraft: '',
      editingTitle: false,
      variant: nextVariant,
      hasShort,
      durationText: fmt.mmss(fullDurationSec),
      highlightDurationText: hasShort ? fmt.mmss(highlightDurationSec) : '未就绪',
      fullDurationSec,
      highlightDurationSec,
      activeDurationSec: nextVariant === 'short' ? highlightDurationSec : fullDurationSec,
      currentTimeSec: 0,
      currentTimeText: '00:00',
      tapeAngle: 0,
      tapeLeftSize: 64,
      tapeRightSize: 42,
      playing: false,
      workId: '',
      starred: false,
      lyricLines: workContext.lyricLines(song, job),
    });
    this._setSrc(nextVariant);
  },

  selectSide(e) {
    const index = Number(e.currentTarget.dataset.index) || 0;
    if (index === this.data.songIndex) { this.togglePlay(); return; }
    if (!this.data.songs[index]) {
      wx.showToast({ title: '所选 A/B 面尚未就绪', icon: 'none' });
      return;
    }
    if (this.audio) this.audio.stop();
    this._applySong(index, 'short');
    this._matchWork();
    audioUtil.play(this.audio);
  },

  toggleMore() { this.setData({ moreOpen: !this.data.moreOpen }); },

  onShareCoverError() {
    if (this.data.shareCoverUrl !== shareCover.FALLBACK) this.setData({ shareCoverUrl: shareCover.FALLBACK });
  },

  async _matchWork() {
    if (this.data.sharedReadOnly) return;
    const side = this.data.songIndex;
    const jobId = this.data.jobId;
    const r = await api.listWorks();
    if (!r.ok || side !== this.data.songIndex || jobId !== this.data.jobId) return;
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
    const songs = this.data.songs || [];
    const song = songs[this.data.songIndex] || {};
    const hasShort = Boolean(song.shortAvailable || (song.short && song.short.audioUrl));
    const safeVariant = variant === 'short' && hasShort ? 'short' : 'full';
    this.setData({
      variant: safeVariant,
      playing: false,
      activeDurationSec: safeVariant === 'short' ? this.data.highlightDurationSec : this.data.fullDurationSec,
      currentTimeSec: 0,
      currentTimeText: '00:00',
      tapeAngle: 0,
    });
    this.audio.src = api.audioSrc(this.data.jobId, this.data.songIndex, safeVariant, 'mp3', this.shareToken);
  },

  _syncAudioProgress() {
    if (!this.audio) return;
    const current = Math.max(0, Number(this.audio.currentTime) || 0);
    const reported = Math.max(0, Number(this.audio.duration) || 0);
    const fallback = this.data.variant === 'short' ? this.data.highlightDurationSec : this.data.fullDurationSec;
    const duration = reported || fallback || 1;
    const tapeProgress = Math.min(1, Math.max(0, current / duration));
    this.setData({
      currentTimeSec: current,
      currentTimeText: fmt.mmss(current),
      activeDurationSec: duration,
      // 真磁带的供带盘逐渐变小、收带盘逐渐变大。
      tapeLeftSize: Math.round(64 - tapeProgress * 22),
      tapeRightSize: Math.round(42 + tapeProgress * 22),
      tapeAngle: (current * 90) % 360,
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
      tapeAngle: (value * 90) % 360,
    });
  },

  restartAudio() {
    if (!this.audio) return;
    try { this.audio.seek(0); } catch (err) { /* noop */ }
    audioUtil.play(this.audio);
    this.setData({
      currentTimeSec: 0,
      currentTimeText: '00:00',
      tapeLeftSize: 64,
      tapeRightSize: 42,
      tapeAngle: 0,
    });
  },

  togglePlay() {
    if (!this.audio) return;
    if (this.data.playing) {
      this.audio.pause();
      this.setData({ playing: false });
    } else {
      audioUtil.play(this.audio);
    }
  },

  switchVariant(e) {
    const v = e.currentTarget.dataset.v;
    if (v === this.data.variant) return;
    if (v === 'short' && !this.data.hasShort) {
      wx.showToast({ title: '高光片段尚未就绪', icon: 'none' });
      return;
    }
    const wasPlaying = this.data.playing;
    this._setSrc(v);
    if (wasPlaying) {
      audioUtil.play(this.audio);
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
    if (this.data.sharedReadOnly) {
      wx.showToast({ title: '好友分享页为只读', icon: 'none' });
      return;
    }
    wx.navigateTo({
      url:
        '/pages/share/share?jobId=' + encodeURIComponent(this.data.jobId) +
        '&workId=' + encodeURIComponent(this.data.workId) +
        '&side=' + this.data.songIndex +
        '&variant=' + this.data.variant,
    });
  },

  goRecord() {
    wx.switchTab({ url: '/pages/index/index' });
  },
});
