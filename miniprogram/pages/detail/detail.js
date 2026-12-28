const api = require('../../utils/api.js');
const fmt = require('../../utils/format.js');
const audioUtil = require('../../utils/audio.js');
const workContext = require('../../utils/workContext.js');
const shareCover = require('../../utils/shareCover.js');
const mvPhotos = require('../../utils/mvPhotos.js');
const coverArt = require('../../utils/coverArt.js');
const tracker = require('../../utils/track.js');
const shareRef = require('../../utils/shareRef.js');

// 黑屏进度刻度：46 根，每 5 根一根长刻度（首页可理解度小问卷已挪到等待页）
const TICKS = Array.from({ length: 46 }, (_, i) => i);

const IDLE_LYRIC = '♪ 点播放，听听你的歌';

/**
 * 结果页（2026-12-25 体验升级）：
 *  - 默认播放完整版；「跳到高潮」在整首歌里直接跳到副歌高潮位置；
 *  - 主操作只有两个：发给微信好友（一键转发）、用照片做成短视频；
 *  - 朋友圈 / 改歌名 / 海报 / 下载收进次级入口，页面保持干净。
 */

/** 可用高度折算成 rpx 后不足 1240 视为矮屏（与首页同一标准）。 */
function isShortScreen() {
  try {
    const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
    if (!info || !info.windowWidth || !info.windowHeight) return false;
    return (info.windowHeight * 750) / info.windowWidth < 1240;
  } catch (e) {
    return false;
  }
}

Page({
  data: {
    jobId: '',
    workId: '',
    title: '未命名',
    styleName: 'AI 专属作品',
    inputDescription: '这段声音',
    playing: false,
    highlightDurationText: '',
    highlightDurationSec: 0,
    fullDurationSec: 180,
    activeDurationSec: 180,
    currentTimeSec: 0,
    currentTimeText: '0:00',

    // 一次创作交付 A/B 两首；songIndex 0=A 面，1=B 面。
    songs: [],
    songCount: 0,
    songIndex: 0,

    // 默认播完整版；高潮通过跳转定位，不切换音源
    variant: 'full',
    hasShort: false,
    chorusLeft: 0,
    chorusWidth: 0,
    inChorus: false,
    liveLyric: IDLE_LYRIC,
    liveLyricNext: '',
    lyricLines: [],
    lyricsOpen: false,
    durationText: '',
    createdText: '',
    error: '',
    loading: true,
    shareCoverUrl: '',
    // 页面上展示的封面（空 = 由 cover-art 组件画生成式封面）与氛围背景配色
    coverSrc: '',
    coverSeed: '',
    bgGrad: '',
    starred: false,
    sharedReadOnly: false,
    // 矮屏（如 375×667）：缩小磁带，让「发给好友 / 做成短视频」留在首屏
    compact: false,
    ticks: TICKS,
    prePickedCount: 0,
    creditHint: '',
    noCredits: false,
  },

  onLoad(q) {
    this.setData({ compact: isShortScreen() });
    const jobId = (q && q.jobId) || '';
    if (!jobId) {
      this.setData({ error: '缺少作品标识', loading: false });
      return;
    }
    const requestedSide = Math.max(0, Number(q && q.side) || 0);
    this._requestedSide = requestedSide;
    // 产品决定：结果页默认播放完整版（2026-11-20）；只有显式 variant=short 才直接播高潮片段。
    this._requestedVariant = q && q.variant === 'short' ? 'short' : 'full';
    this.shareToken = String((q && q.shareToken) || '');
    this._openedViaShare = Boolean(q && q.shareToken);
    this.setData({ jobId });
    if (wx.showShareMenu) wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });

    this.audio = audioUtil.createInnerAudioContext({
      onEnded: () => {
        this.setData({ playing: false });
        // 歌曲质量信号：完整听完（高潮片段听完不算）
        if (this.data.variant === 'full') {
          tracker.track('song_end', { variant: this.data.songIndex === 1 ? 'B' : 'A', page: this.data.sharedReadOnly ? 'detail_friend' : 'detail' });
        }
      },
      onPlay: () => {
        this.setData({ playing: true });
        this._applyPendingSeek();
      },
      onPause: () => this.setData({ playing: false }),
      onStop: () => this.setData({ playing: false }),
      onCanplay: () => {
        this._applyPendingSeek();
        this._syncAudioProgress();
      },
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
    tracker.leave('detail');
    if (this._sideTimer) clearTimeout(this._sideTimer);
    this._sideTimer = null;
    if (this.audio) {
      this.audio.stop();
      this.audio.destroy();
      this.audio = null;
    }
  },

  onHide() {
    tracker.leave('detail');
    if (this.audio) this.audio.pause();
  },

  onShow() {
    tracker.enter('detail');
    const song = this.data.songs[this.data.songIndex];
    if (song) {
      this.setData({
        shareCoverUrl: shareCover.resolve(this.data.jobId, this.data.songIndex, song, !this.data.sharedReadOnly),
        coverSrc: coverArt.src(this.data.jobId, this.data.songIndex, song.coverUrl, !this.data.sharedReadOnly),
        prePickedCount: mvPhotos.get(this.data.jobId).length,
      });
      this._matchWork();
    }
    if (!this.data.sharedReadOnly && !this.shareToken) this._loadCredits();
  },

  // 微信好友/群：分享当前正在听的 A 面或 B 面；好友打开分享页听完整版。
  onShareAppMessage() {
    tracker.track('share_open', { target: 'friend', page: 'detail' });
    const song = this.data.songs[this.data.songIndex] || {};
    const cover = this.data.shareCoverUrl || shareCover.resolve(this.data.jobId, this.data.songIndex, song, !this.data.sharedReadOnly);
    const result = {
      title: this._shareTitle(),
      path:
        '/pages/share/share?jobId=' + encodeURIComponent(this.data.jobId) +
        '&side=' + this.data.songIndex +
        '&variant=full' +
        (this.shareToken ? '&shareToken=' + encodeURIComponent(this.shareToken) : ''),
    };
    if (cover) result.imageUrl = cover;
    return result;
  },

  // 朋友圈：以单页模式打开本页（只读、带分享令牌），同样默认播完整版。
  onShareTimeline() {
    tracker.track('share_open', { target: 'timeline', page: 'detail' });
    const song = this.data.songs[this.data.songIndex] || {};
    const cover = this.data.shareCoverUrl || shareCover.resolve(this.data.jobId, this.data.songIndex, song, !this.data.sharedReadOnly);
    const result = {
      title: this._shareTitle(),
      query: 'jobId=' + encodeURIComponent(this.data.jobId) + '&side=' + this.data.songIndex +
        (this.shareToken ? '&shareToken=' + encodeURIComponent(this.shareToken) : ''),
    };
    if (cover) result.imageUrl = cover;
    return result;
  },

  _shareTitle() {
    if (this.data.sharedReadOnly) return '《' + this.data.title + '》· 朋友用哼唱做的歌';
    // 听了朋友的歌之后做的：卡片标题就是一句回应，朋友收到会点开
    if (shareRef.isReply(this.data.jobId)) return '听了你的歌，我也做了一首《' + this.data.title + '》';
    return '我哼了两句，AI 写成了《' + this.data.title + '》';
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
    this.setData({
      songs,
      songCount: songs.length,
      inputDescription: job.inputDescription || job.prompt || '这段声音',
      createdText: fmt.fromNow(job.createdAt || job.updatedAt),
      sharedReadOnly: Boolean(job.sharedReadOnly),
      prePickedCount: mvPhotos.get(this.data.jobId).length,
      error: '',
      loading: false,
    });
    this._applySong(songIndex, this._requestedVariant);
    this._matchWork();
    this._sideTries = 0;
    this._watchPendingSide();
  },

  // B 面比 A 面晚很多时，服务端会先把 A 给你听、B 好了再补上：这里每 8 秒看一次，最多约 6 分钟
  _watchPendingSide() {
    if (this._sideTimer) clearTimeout(this._sideTimer);
    this._sideTimer = null;
    const pending = (this.data.songs || []).some((s) => s && s.status && s.status !== 'success' && s.status !== 'failed');
    if (!pending || this._sideTries >= 45) return;
    this._sideTimer = setTimeout(async () => {
      this._sideTimer = null;
      this._sideTries += 1;
      const r = await api.getTask(this.data.jobId, this.shareToken);
      if (!this.audio) return; // 页面已关
      if (r.ok && r.data && Array.isArray(r.data.songs)) {
        const patch = {};
        r.data.songs.forEach((s, i) => {
          const cur = this.data.songs[i];
          if (cur && s && s.status !== cur.status) patch['songs[' + i + ']'] = { ...s, title: cur.title || s.title };
        });
        if (Object.keys(patch).length) {
          this._job = { ...(this._job || {}), songs: r.data.songs };
          this.setData(patch);
        }
      }
      this._watchPendingSide();
    }, 8000);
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
    const highlightDurationSec = Math.max(0, Number(song.short && song.short.durationSec) || 0);
    const chorusStart = Number(song.short && song.short.startSec);
    const hasChorusPos = hasShort && Number.isFinite(chorusStart) && chorusStart > 0 && highlightDurationSec > 0;

    this._spans = this._lyricSpans(song);
    this._lyricIdx = -2;
    this.setData({
      songIndex: i,
      shareCoverUrl: shareCover.resolve(this.data.jobId, i, song, !this.data.sharedReadOnly),
      coverSrc: coverArt.src(this.data.jobId, i, song.coverUrl, !this.data.sharedReadOnly),
      coverSeed: this.data.jobId + '_' + i,
      bgGrad: coverArt.palette(this.data.jobId + '_' + i).gradient,
      title,
      styleName: song.styleName || job.styleName || job.style || 'AI 专属作品',
      variant: nextVariant,
      hasShort,
      durationText: fmt.mmss(fullDurationSec),
      highlightDurationText: hasShort ? (highlightDurationSec > 0 ? fmt.mmss(highlightDurationSec) : '时长待获取') : '未就绪',
      fullDurationSec,
      highlightDurationSec,
      chorusLeft: hasChorusPos ? Math.min(96, chorusStart / fullDurationSec * 100) : 0,
      chorusWidth: hasChorusPos ? Math.max(3, Math.min(100 - chorusStart / fullDurationSec * 100, highlightDurationSec / fullDurationSec * 100)) : 0,
      activeDurationSec: nextVariant === 'short' ? highlightDurationSec : fullDurationSec,
      currentTimeSec: 0,
      currentTimeText: '0:00',
      playing: false,
      inChorus: false,
      liveLyric: IDLE_LYRIC,
      liveLyricNext: '',
      workId: '',
      starred: false,
      lyricLines: workContext.lyricLines(song, job),
    });
    this._setSrc(nextVariant);
  },

  /** 歌词时间轴：后端给的是整首歌的绝对秒数 {text,start,end}。 */
  _lyricSpans(song) {
    const raw = (song && song.lyricLineSpans) || [];
    return raw
      .map((l) => ({ text: String((l && l.text) || '').trim(), start: Number(l && l.start), end: Number(l && l.end) }))
      .filter((l) => l.text && Number.isFinite(l.start) && Number.isFinite(l.end) && l.end > l.start)
      .sort((a, b) => a.start - b.start);
  },

  selectSide(e) {
    const index = Number(e.currentTarget.dataset.index) || 0;
    if (index === this.data.songIndex) { this.togglePlay(); return; }
    const target = this.data.songs[index];
    if (!target || (target.status && target.status !== 'success')) {
      const failed = target && target.status === 'failed';
      wx.showToast({ title: failed ? '这一面这次没做出来' : '这一面还在制作，好了会自动出现', icon: 'none' });
      return;
    }
    if (this.audio) this.audio.stop();
    // 切到另一首时直接从高潮开始，方便快速对比 A/B；仍然是完整版，可以继续往下听
    this._applySong(index, 'full');
    this._matchWork();
    this.jumpToClimax({ silent: true });
  },

  toggleLyrics() { this.setData({ lyricsOpen: !this.data.lyricsOpen }); },

  onCoverError() {
    if (this.data.coverSrc) this.setData({ coverSrc: '' });
  },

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
    // Never bind B to A's work id: starring/renaming would mutate the wrong song.
    const hit = works.find(
      (w) => w.jobId === this.data.jobId && Number(w.songIndex || 0) === Number(this.data.songIndex || 0),
    );
    if (hit) this.setData({
      workId: hit.id,
      starred: Boolean(hit.starred),
      title: hit.title || this.data.title,
      [`songs[${side}].title`]: hit.title || this.data.title,
    });
  },

  async _loadCredits() {
    const r = await api.getAccount();
    if (!r.ok) return;
    const a = (r.data && (r.data.account || r.data)) || {};
    const remaining = Number(a.remaining) || 0;
    const trial = Boolean(a.trialAvailable);
    this.setData({
      noCredits: !trial && remaining <= 0,
      creditHint: trial ? '还有 1 次免费创作' : (remaining > 0 ? '还可以创作 ' + remaining + ' 次，每次都是 A/B 两首' : '换个心情、换段旋律，就是另一首歌'),
    });
  },

  _setSrc(variant) {
    if (!this.audio) return;
    const songs = this.data.songs || [];
    const song = songs[this.data.songIndex] || {};
    const hasShort = Boolean(song.shortAvailable || (song.short && song.short.audioUrl));
    const safeVariant = variant === 'short' && hasShort ? 'short' : 'full';
    this._pendingSeek = null;
    this.setData({
      variant: safeVariant,
      playing: false,
      activeDurationSec: safeVariant === 'short' ? this.data.highlightDurationSec : this.data.fullDurationSec,
      currentTimeSec: 0,
      currentTimeText: '0:00',
    });
    this.audio.src = api.audioSrc(this.data.jobId, this.data.songIndex, safeVariant, 'mp3', this.shareToken);
  },

  _syncAudioProgress() {
    if (!this.audio) return;
    const current = Math.max(0, Number(this.audio.currentTime) || 0);
    const reported = Math.max(0, Number(this.audio.duration) || 0);
    const fallback = this.data.variant === 'short' ? this.data.highlightDurationSec : this.data.fullDurationSec;
    const duration = reported || fallback || 1;
    const patch = {
      currentTimeSec: current,
      currentTimeText: fmt.mmss(current),
      activeDurationSec: duration,
    };
    // 歌词与高潮状态都按整首歌的时间计算；播高潮片段时加上片段起点。
    const song = this.data.songs[this.data.songIndex] || {};
    const offset = this.data.variant === 'short' ? Math.max(0, Number(song.short && song.short.startSec) || 0) : 0;
    Object.assign(patch, this._lyricPatch(current + offset));
    this.setData(patch);
  },

  _lyricPatch(t) {
    const spans = this._spans || [];
    const patch = {};
    const song = this.data.songs[this.data.songIndex] || {};
    const cs = Number(song.short && song.short.startSec);
    const cd = Number(song.short && song.short.durationSec);
    const inChorus = Number.isFinite(cs) && cd > 0 && t >= cs && t < cs + cd;
    if (inChorus !== this.data.inChorus) patch.inChorus = inChorus;
    if (!spans.length) return patch;
    let idx = -1;
    for (let i = 0; i < spans.length; i++) {
      if (spans[i].start <= t + 0.2) idx = i;
      else break;
    }
    // 间奏：上一句唱完超过 3 秒，显示音符而不是停在旧歌词上
    const gap = idx >= 0 && t > spans[idx].end + 3;
    const key = gap ? -1 : idx;
    if (key === this._lyricIdx) return patch;
    this._lyricIdx = key;
    if (idx < 0) {
      patch.liveLyric = t < 1 && !this.data.playing ? IDLE_LYRIC : '♪ 前奏';
      patch.liveLyricNext = spans[0].text;
    } else if (gap) {
      patch.liveLyric = '♪';
      patch.liveLyricNext = spans[idx + 1] ? spans[idx + 1].text : '';
    } else {
      patch.liveLyric = spans[idx].text;
      patch.liveLyricNext = spans[idx + 1] ? spans[idx + 1].text : '';
    }
    return patch;
  },

  _applyPendingSeek() {
    if (this._pendingSeek == null || !this.audio) return;
    const target = this._pendingSeek;
    this._pendingSeek = null;
    try { this.audio.seek(target); } catch (e) { /* 低版本兼容 */ }
  },

  /** 跳到高潮：完整版里直接定位到副歌高潮起点；没有时间点时改播高潮片段。 */
  jumpToClimax(opts) {
    if (!this.audio) return;
    const silent = opts && opts.silent === true;
    const song = this.data.songs[this.data.songIndex] || {};
    const start = Number(song.short && song.short.startSec);
    if (this.data.variant === 'full' && Number.isFinite(start) && start > 0) {
      // 还没开始播放时 seek 可能不生效：先记下，onPlay/onCanplay 时再定位一次
      this._pendingSeek = this.data.playing ? null : start;
      try { this.audio.seek(start); } catch (e) { /* noop */ }
      if (!this.data.playing) audioUtil.play(this.audio);
      this.setData(Object.assign({ currentTimeSec: start, currentTimeText: fmt.mmss(start) }, this._lyricPatch(start)));
      if (!silent) wx.showToast({ title: '⚡ 已跳到高潮', icon: 'none', duration: 900 });
      return;
    }
    if (this.data.hasShort) {
      this._setSrc('short');
      audioUtil.play(this.audio);
      return;
    }
    if (silent) audioUtil.play(this.audio);
    else wx.showToast({ title: '这首歌的高潮还在整理，先听完整版吧', icon: 'none' });
  },

  seekAudio(e) {
    if (!this.audio) return;
    const value = Math.max(0, Number(e && e.detail && e.detail.value) || 0);
    try { this.audio.seek(value); } catch (err) { /* 低版本兼容 */ }
    this.setData({ currentTimeSec: value, currentTimeText: fmt.mmss(value) });
  },

  restartAudio() {
    if (!this.audio) return;
    try { this.audio.seek(0); } catch (err) { /* noop */ }
    audioUtil.play(this.audio);
    this.setData({ currentTimeSec: 0, currentTimeText: '0:00' });
  },

  togglePlay() {
    if (!this.audio) return;
    if (this.data.playing) {
      this.audio.pause();
      this.setData({ playing: false });
    } else {
      tracker.track('song_play', { variant: 'full', page: this.data.sharedReadOnly ? 'detail_friend' : 'detail' });
      audioUtil.play(this.audio);
    }
  },

  async toggleStar() {
    if (this.data.sharedReadOnly) {
      wx.showToast({ title: '好友分享页为只读', icon: 'none' });
      return;
    }
    if (!this.data.workId) {
      wx.showToast({ title: '作品还在入库，稍等几秒', icon: 'none' });
      this._matchWork();
      return;
    }
    const r = await api.starWork(this.data.workId, !this.data.starred);
    if (r.ok) {
      this.setData({ starred: !this.data.starred });
      // 歌曲质量信号：A/B 哪首更讨喜
      tracker.track('song_like', { v: this.data.starred ? 'like' : 'unlike', variant: this.data.songIndex === 1 ? 'B' : 'A' });
      wx.showToast({ title: this.data.starred ? '已收藏，在「我的作品」置顶' : '已取消收藏', icon: 'none' });
    }
  },

  noop() {},

  // 改歌名：就地弹一个输入框，不再跳到分享页
  renameSong() {
    if (this.data.sharedReadOnly) return;
    wx.showModal({
      title: '改歌名',
      editable: true,
      placeholderText: '给这首歌起个名字',
      content: this.data.title,
      confirmText: '保存',
      success: async (res) => {
        if (!res || !res.confirm) return;
        const clean = String(res.content || '').replace(/\s+/g, ' ').trim().slice(0, 30);
        if (!clean || clean === this.data.title) return;
        if (!this.data.workId) await this._matchWork();
        const workId = this.data.workId;
        if (!workId) {
          wx.showToast({ title: '作品还没入库，请稍后重试', icon: 'none' });
          return;
        }
        const r = await api.renameWork(workId, clean);
        if (!r.ok) {
          wx.showToast({ title: r.error || '改名失败', icon: 'none' });
          return;
        }
        const side = this.data.songIndex;
        this.setData({ title: clean, [`songs[${side}].title`]: clean });
        wx.showToast({ title: '已改名', icon: 'success' });
      },
    });
  },

  showTimelineHelp() {
    wx.showModal({
      title: '分享到朋友圈',
      content: '点右上角「···」，选择「分享到朋友圈」。朋友打开就能听整首歌。\n\n想要更好看？先「用照片做成短视频」，再发朋友圈或视频号。',
      confirmText: '知道了',
      showCancel: false,
    });
  },

  // 9:16 短视频：高潮音频 + 用户照片，服务器 FFmpeg 合成，不额外扣创作次数。
  goMv() {
    if (this.data.sharedReadOnly) {
      wx.showToast({ title: '好友分享页为只读', icon: 'none' });
      return;
    }
    if (this.audio && this.data.playing) this.audio.pause();
    wx.navigateTo({
      url:
        '/pages/mv/mv?jobId=' + encodeURIComponent(this.data.jobId) +
        '&workId=' + encodeURIComponent(this.data.workId) +
        '&side=' + this.data.songIndex,
    });
  },

  // 改歌名 / 海报 / 下载都在分享页完成；focus 让分享页直接定位到对应功能
  goShare(e) {
    if (this.data.sharedReadOnly) {
      wx.showToast({ title: '好友分享页为只读', icon: 'none' });
      return;
    }
    const focus = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.focus) || '';
    if (this.audio && this.data.playing) this.audio.pause();
    wx.navigateTo({
      url:
        '/pages/share/share?jobId=' + encodeURIComponent(this.data.jobId) +
        '&workId=' + encodeURIComponent(this.data.workId) +
        '&side=' + this.data.songIndex +
        '&variant=full' +
        (focus ? '&focus=' + focus : ''),
    });
  },

  goCredits() {
    wx.switchTab({ url: '/pages/mine/mine' });
  },

  goRecord() {
    wx.switchTab({
      url: '/pages/index/index',
      fail: () => {
        // 朋友圈单页模式不能跳转：提示用户进入完整小程序
        wx.showModal({
          title: '去做一首自己的歌',
          content: '点屏幕下方「前往小程序」，按住录音键哼两句就可以开始。',
          showCancel: false,
          confirmText: '好的',
        });
      },
    });
  },
});
