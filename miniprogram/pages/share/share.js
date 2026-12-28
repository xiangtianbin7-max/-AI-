const api = require('../../utils/api.js');
const fmt = require('../../utils/format.js');
const tracker = require('../../utils/track.js');
const audioUtil = require('../../utils/audio.js');
const workContext = require('../../utils/workContext.js');
const shareCover = require('../../utils/shareCover.js');
const coverArt = require('../../utils/coverArt.js');
const shareRef = require('../../utils/shareRef.js');

const BRAND = 'hum2.cn';
const AI_SHORT = 'AI 生成';
const CREATOR_STORAGE_KEY = 'hum2_creator_profile_v1';

// 海报主题（对齐网页端 ShareExportPage 的 warm/dark/emerald 三档）
const POSTER_THEMES = {
  warm: { stops: [[0, '#5b3a12'], [0.5, '#1c1917'], [1, '#000000']], fg: '#fff7ed', chip: 'rgba(255,255,255,0.18)' },
  dark: { stops: [[0, '#1c1917'], [0.5, '#0c0a09'], [1, '#000000']], fg: '#f5f5f4', chip: 'rgba(255,255,255,0.16)' },
  emerald: { stops: [[0, '#04352a'], [0.5, '#042f2e'], [1, '#0a0f0d']], fg: '#ecfdf5', chip: 'rgba(255,255,255,0.16)' },
};
const THEME_NAMES = { warm: '暖阳复古', dark: '深邃黑胶', emerald: '森林治愈' };

function fmtSec(s) {
  s = Math.max(0, Math.round(s || 0));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${m}:${sec < 10 ? '0' : ''}${sec}`;
}

Page({
  data: {
    jobId: '',
    workId: '',
    title: '未命名',
    displayTitle: '',
    songIndex: 0,
    sideLabel: 'A SIDE',
    editingTitle: false,
    titleDraft: '',
    styleName: 'AI 定制',
    inputDescription: '你的哼唱',
    shareMode: 'full',
    downloadFormat: 'mp3',
    hasShort: false,
    fullSecText: '3:00',
    shortSecText: '',
    isPlayingPreview: false,
    copied: false,
    downloadToast: false,
    downloadHint: '',
    sharedToast: false,
    copyFallback: '',
    posterPath: '',
    coverPhotoUrl: '',
    // 海报物料（对齐网页端 ShareExportPage）
    posterTheme: 'warm',
    themeNames: THEME_NAMES,
    captionCopied: false,
    posterSaved: false,
    shareReady: false,
    coverReady: false,
    coverCardPath: '',
    recipient: false,
    loadError: '',
    creatorName: '',
    creatorDraft: '',
    savingTitle: false,
    moreOpen: false,
    highlightLyric: '我的专属歌曲',
    // 视觉：没有真实封面时（=打包的默认分享图）页面上改画生成式封面
    fallbackCover: shareCover.FALLBACK,
    coverSeed: '',
    bgGrad: '',
    // 作者做过分享短视频：好友先看竖版视频；点「听整首歌」放完整版，作者照片慢慢轮播
    mvUrl: '',
    slides: [],
    slideIdx: 0,
    listening: false,
    themeKeys: ['warm', 'dark', 'emerald'],
  },

  onLoad(q) {
    // 海报上的「这首歌」小程序码：scene = s=<短码>，先换出 jobId 和只读凭证再加载
    this._sceneCode = shareRef.parseScene(q);
    const jobId = (q && q.jobId) || '';
    const songIndex = Math.max(0, Number(q && q.side) || 0);
    this.jobId = jobId;
    this.songIndex = songIndex;
    this.shareToken = String((q && q.shareToken) || '');
    // 结果页的「改歌名 / 海报 / 下载」直接定位到对应功能
    this._focus = String((q && q.focus) || '');
    this.setData({
      jobId, songIndex, recipient: Boolean(this.shareToken || this._sceneCode), sideLabel: songIndex === 0 ? 'A SIDE' : 'B SIDE',
      coverSeed: jobId + '_' + songIndex,
      bgGrad: coverArt.palette(jobId + '_' + songIndex).gradient,
    });
    wx.hideShareMenu?.();
    // 好友第一次打开时还不认识这个小程序：导航栏显示品牌名，而不是「分享与下载」
    if (this.data.recipient && wx.setNavigationBarTitle) wx.setNavigationBarTitle({ title: '哼两句成歌' });
    if (!this.data.recipient) this._loadCreator();
    this.audio = audioUtil.createInnerAudioContext({
      // 好友听完一整首：「我也哼两句」轻轻亮一下，不弹窗、不加字
      onEnded: () => { this._stopSlides(); this.setData({ isPlayingPreview: false, heardAll: true, listening: false }); },
      onStop: () => { this._stopSlides(); this.setData({ isPlayingPreview: false }); },
      onPlay: () => { this.setData({ isPlayingPreview: true }); this._startSlides(); },
      onPause: () => { this._stopSlides(); this.setData({ isPlayingPreview: false }); },
      onError: () => {
        this._stopSlides();
        this.setData({ isPlayingPreview: false });
        wx.showToast({ title: '播放失败，请打开媒体音量', icon: 'none' });
      },
      onTimeUpdate: () => {
        // 仅用于驱动试听计时展示（可选）
      },
      // A source switch can expose the previous full audio duration here.
      onCanplay: () => {},
    });
    this._load();
  },

  onShow() {
    tracker.enter(this.data.recipient ? 'share_friend' : 'share');
    if (this.data.recipient || !this._song) return;
    const coverPhotoUrl = shareCover.resolve(this.jobId, this.data.songIndex, this._song);
    if (coverPhotoUrl !== this.data.coverPhotoUrl) {
      this.setData({ coverPhotoUrl, coverReady: false, coverCardPath: '', posterPath: '', posterSaved: false });
    }
  },

  onHide() {
    tracker.leave(this.data.recipient ? 'share_friend' : 'share');
    if (this.audio) this.audio.pause();
  },

  onUnload() {
    tracker.leave(this.data.recipient ? 'share_friend' : 'share');
    this._stopSlides();
    if (this.audio) {
      this.audio.stop();
      this.audio.destroy();
      this.audio = null;
    }
  },

  onShareAppMessage() {
    tracker.track('share_open', { target: 'friend', page: 'share' });
    return { ...this._shareCard(), path: '/pages/share/share?' + this._shareQuery() };
  },

  onShareTimeline() {
    tracker.track('share_open', { target: 'timeline', page: 'share' });
    return { ...this._shareCard(), query: this._shareQuery() };
  },

  _shareQuery() {
    return `jobId=${encodeURIComponent(this.jobId)}&side=${this.data.songIndex}&variant=full` +
      `&shareToken=${encodeURIComponent(this.shareToken)}`;
  },

  _shareCard() {
    const creator = this.data.creatorName ? ` · ${this.data.creatorName}` : '';
    return {
      title: `《${this.data.displayTitle || '我的歌'}》${creator}`,
      imageUrl: this.data.coverCardPath || (this.data.coverReady && this.data.coverPhotoUrl) || shareCover.FALLBACK,
    };
  },

  showTimelineHelp() {
    wx.showModal({
      title: '分享到朋友圈',
      content: '点右上角「···」，选择「分享到朋友圈」。朋友打开卡片即可试听整首歌。',
      showCancel: false,
    });
  },

  async _resolveScene() {
    this.setData({ loadError: '' });
    const r = await api.resolveShareCode(this._sceneCode);
    if (!r.ok || !r.data || !r.data.jobId) {
      this.setData({ loadError: r.status === 404 ? '这首歌找不到了' : (r.error || '加载失败，请重试') });
      return;
    }
    const songIndex = Number(r.data.side) === 1 ? 1 : 0;
    this.jobId = String(r.data.jobId);
    this.songIndex = songIndex;
    this.shareToken = String(r.data.shareToken || '');
    this.setData({
      jobId: this.jobId, songIndex, sideLabel: songIndex === 0 ? 'A SIDE' : 'B SIDE',
      coverSeed: this.jobId + '_' + songIndex,
      bgGrad: coverArt.palette(this.jobId + '_' + songIndex).gradient,
    });
    this._load();
  },

  async _load() {
    if (!this.jobId && this._sceneCode) return this._resolveScene();
    this.setData({ loadError: '' });
    const r = await api.getTask(this.jobId, this.data.recipient ? this.shareToken : '', this.songIndex);
    if (!r.ok) {
      this.setData({ loadError: r.error || '加载失败，请重试' });
      return;
    }
    const job = r.data || {};
    this.shareToken = String(job.shareToken || this.shareToken || '');
    const songs = Array.isArray(job.songs) ? job.songs : [];
    const index = this.songIndex || 0;
    const song = songs[index];
    if (!Number.isInteger(index) || !song) {
      this.setData({ loadError: '这首歌还没准备好，请稍后重试' });
      return;
    }
    const title = song.title || job.aiTitle || job.title || '未命名';
    const fullSec = Math.round(song.durationSec || song.duration || job.fullDuration || 0);
    const hasShort = Boolean(song.shortAvailable || (song.short && song.short.audioUrl));
    const styleName = job.styleName || song.styleName || 'AI 定制';
    const inputDescription = job.inputDescription || job.prompt || '你的哼唱';
    const rawLyrics = workContext.lyricLines(song, job);
    let highlightLyric = '我的专属歌曲';
    if (rawLyrics.length) {
      const first = String(rawLyrics[0] || '').replace(/\[\d{2}:\d{2}(\.\d{2})?\]/g, '').trim();
      if (first) highlightLyric = first;
    }
    this._song = song;
    const mv = this.data.recipient && song.mv && song.mv.videoUrl ? song.mv : null;
    const coverPhotoUrl = shareCover.resolve(this.jobId, index, song, !this.data.recipient);
    this.setData({
      title,
      displayTitle: title,
      workId: song.workId || '',
      coverPhotoUrl,
      coverReady: coverPhotoUrl === this.data.coverPhotoUrl && this.data.coverReady,
      songIndex: index,
      sideLabel: index === 0 ? 'A SIDE' : 'B SIDE',
      styleName,
      inputDescription,
      hasShort,
      fullSecText: fullSec > 0 ? fmtSec(fullSec) : '',
      shortSecText: hasShort ? (Number(song.short?.durationSec) > 0 ? fmtSec(Number(song.short.durationSec)) : '时长待获取') : '待生成',
      highlightLyric,
      shareReady: Boolean(this.shareToken),
      mvUrl: mv ? api.assetUrl(mv.videoUrl) : '',
      slides: mv && Array.isArray(mv.slides) ? mv.slides.map((p) => api.assetUrl(p)) : [],
      slideIdx: 0,
      listening: false,
    });
    this._setSrc('full');
    // 好友听的是谁的歌：7 天内自己做歌时带上，作者能看到「几位朋友也做了一首」
    if (this.data.recipient) shareRef.remember(this.jobId, index);
    if (this.data.shareReady) wx.showShareMenu?.({ menus: ['shareAppMessage', 'shareTimeline'] });
    if (this._focus && !this.data.recipient) {
      const focus = this._focus;
      this._focus = '';
      this._applyFocus(focus);
    }
  },

  _applyFocus(focus) {
    if (focus === 'rename') {
      this.startEditTitle();
      return;
    }
    if (focus !== 'poster' && focus !== 'download') return;
    this.setData({ moreOpen: true });
    setTimeout(() => {
      if (wx.pageScrollTo) wx.pageScrollTo({ selector: '#' + focus, offsetTop: -16, duration: 300 });
    }, 120);
  },

  // 主人点封面＝换封面；好友点封面＝播放
  onHeroTap() {
    if (this.data.recipient) this.togglePreview();
    else this.choosePosterCover();
  },

  onTitleTap() {
    if (!this.data.recipient) this.startEditTitle();
  },

  _setSrc(mode) {
    if (!this.audio || !this.data.shareReady) return;
    const variant = mode === 'short' && this.data.hasShort ? 'short' : 'full';
    this.setData({ shareMode: variant, downloadFormat: 'mp3' });
    this.audio.src = api.audioSrc(this.jobId, this.data.songIndex, variant, 'mp3', this.shareToken);
  },

  togglePreview() {
    if (!this.audio || !this.data.shareReady) return;
    if (this.data.isPlayingPreview) {
      this.audio.pause();
      this.setData({ isPlayingPreview: false });
    } else {
      if (!this.audio.src) this._setSrc(this.data.shareMode);
      // 有作者视频时：先停视频，画面换成照片轮播
      if (this.data.mvUrl) {
        try { wx.createVideoContext('mvVideo', this).pause(); } catch (e) { /* noop */ }
        this.setData({ listening: true });
      }
      audioUtil.play(this.audio);
    }
  },

  // 好友点开视频：整首歌先停，回到视频画面
  onMvPlay() {
    if (this.audio && this.data.isPlayingPreview) this.audio.pause();
    this._stopSlides();
    if (this.data.listening) this.setData({ listening: false });
  },

  _startSlides() {
    this._stopSlides();
    if (!this.data.listening || this.data.slides.length < 2) return;
    this._slideTimer = setInterval(() => {
      this.setData({ slideIdx: (this.data.slideIdx + 1) % this.data.slides.length });
    }, 5000);
  },

  _stopSlides() {
    if (this._slideTimer) clearInterval(this._slideTimer);
    this._slideTimer = null;
  },

  toggleMore() { this.setData({ moreOpen: !this.data.moreOpen }); },

  onCoverError() {
    if (this.data.coverPhotoUrl !== shareCover.FALLBACK) {
      this.setData({ coverPhotoUrl: shareCover.FALLBACK, coverReady: false, coverCardPath: '', posterPath: '', posterSaved: false });
    } else {
      this.setData({ coverReady: false });
    }
  },

  onCoverLoad() {
    this.setData({ coverReady: true });
    this._prepareCard();
  },

  pickShort() {
    if (!this.data.hasShort) {
      wx.showToast({ title: '高光片段尚未就绪', icon: 'none' });
      return;
    }
    this.audio.pause();
    this.setData({ isPlayingPreview: false });
    this._setSrc('short');
  },

  pickFull() {
    this.audio.pause();
    this.setData({ isPlayingPreview: false });
    this._setSrc('full');
  },

  pickMp3() {
    this.setData({ downloadFormat: 'mp3' });
  },

  // ------- 歌名编辑 -------
  startEditTitle() {
    this.setData({ editingTitle: true, titleDraft: this.data.displayTitle });
  },
  onTitleInput(e) {
    this.setData({ titleDraft: (e && e.detail && e.detail.value) || '' });
  },
  async commitTitle() {
    if (this.data.savingTitle || this.data.recipient) return;
    const clean = String(this.data.titleDraft || '').replace(/\s+/g, ' ').trim().slice(0, 30);
    if (!clean) {
      wx.showToast({ title: '歌名不能为空', icon: 'none' });
      return;
    }
    if (clean === this.data.displayTitle) {
      this.setData({ editingTitle: false });
      return;
    }
    this.setData({ savingTitle: true });
    try {
      const workId = this.data.workId || await this._findWorkId();
      if (!workId) {
        wx.showToast({ title: '作品还没入库，请稍后重试', icon: 'none' });
        return;
      }
      const r = await api.renameWork(workId, clean);
      if (!r.ok) {
        wx.showToast({ title: r.error || '改名失败', icon: 'none' });
        return;
      }
      this.setData({ workId, editingTitle: false, title: clean, displayTitle: clean, coverCardPath: '', posterPath: '', posterSaved: false });
      this._prepareCard();
    } finally {
      this.setData({ savingTitle: false });
    }
  },

  async _findWorkId() {
    const result = await api.listWorks();
    const works = result.data?.works;
    return result.ok && Array.isArray(works)
      ? works.find((work) => work.jobId === this.jobId && Number(work.songIndex || 0) === this.data.songIndex)?.id
      : '';
  },

  async _loadCreator() {
    try {
      const saved = wx.getStorageSync?.(CREATOR_STORAGE_KEY)?.nickname || '';
      if (saved) this.setData({ creatorName: saved, creatorDraft: saved });
    } catch (e) { /* 继续从已登录账号读取。 */ }
    if (!api.getProfile) return;
    const result = await api.getProfile();
    const nickname = result.ok && result.data?.nickname;
    if (nickname && !this._editedCreator) {
      this.setData({ creatorName: nickname, creatorDraft: nickname, coverCardPath: '' });
      this._prepareCard();
    }
  },

  onCreatorInput(e) {
    this._editedCreator = true;
    this.setData({ creatorDraft: e.detail.value });
  },

  async saveCreator() {
    const nickname = String(this.data.creatorDraft || '').replace(/^@+/, '').trim().slice(0, 24);
    if (nickname === this.data.creatorName || this._savingCreator) return;
    if (!nickname) {
      this.setData({ creatorName: '', coverCardPath: '' });
      this._prepareCard();
      return;
    }
    this._savingCreator = true;
    try {
      const r = await api.updateProfile({ nickname });
      if (!r.ok) {
        wx.showToast({ title: r.error || '署名保存失败', icon: 'none' });
        return;
      }
      try { wx.setStorageSync(CREATOR_STORAGE_KEY, { nickname }); } catch (e) { /* 凭服务器保存的昵称继续。 */ }
      tracker.track('profile_set', { field: 'nickname' });
      this.setData({ creatorName: nickname, coverCardPath: '', posterPath: '' });
      this._prepareCard();
    } finally {
      this._savingCreator = false;
    }
  },

  _prepareCard() {
    if (this.data.recipient || !this.data.coverReady || !wx.createSelectorQuery) return;
    const { coverPhotoUrl, displayTitle, creatorName } = this.data;
    const version = this._cardVersion = (this._cardVersion || 0) + 1;
    const current = () => version === this._cardVersion && coverPhotoUrl === this.data.coverPhotoUrl;
    wx.createSelectorQuery().select('#shareCardCanvas').fields({ node: true }).exec((result) => {
      const canvas = result?.[0]?.node;
      if (!canvas || !current()) return;
      const photo = canvas.createImage();
      photo.onload = () => {
        if (!current()) return;
        const w = 500;
        const h = 400;
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        const scale = Math.max(w / photo.width, h / photo.height);
        ctx.drawImage(photo, (w - photo.width * scale) / 2, (h - photo.height * scale) / 2, photo.width * scale, photo.height * scale);
        const shade = ctx.createLinearGradient(0, 190, 0, h);
        shade.addColorStop(0, 'rgba(0,0,0,0)');
        shade.addColorStop(1, 'rgba(0,0,0,0.86)');
        ctx.fillStyle = shade;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 32px sans-serif';
        this._wrap(ctx, displayTitle, 440).slice(0, 2).forEach((line, i) => ctx.fillText(line, 30, 288 + i * 37));
        ctx.font = '22px sans-serif';
        ctx.fillText(creatorName || BRAND, 30, 369, 440);
        wx.canvasToTempFilePath({ canvas, success: (r) => {
          if (current()) this.setData({ coverCardPath: r.tempFilePath });
        } });
      };
      wx.getImageInfo({ src: coverPhotoUrl, success: (r) => { if (current()) photo.src = r.path; } });
    });
  },

  // ------- 下载歌词（沙盒） -------
  downloadLyrics() {
    tracker.track('download', { format: 'lyrics' });
    wx.showLoading({ title: '下载中' });
    const url = api.lyricsSrc(this.jobId, this.data.songIndex, this.shareToken);
    wx.downloadFile({
      url,
      success: (res) => {
        wx.hideLoading();
        if (res.statusCode !== 200) {
          wx.showToast({ title: '歌词未就绪', icon: 'none' });
          return;
        }
        wx.saveFile({
          tempFilePath: res.tempFilePath,
          success: () => {
            this.setData({ downloadToast: true, downloadHint: '已下载完整歌词到小程序沙盒' });
            this._hideDownload();
          },
          fail: () => wx.showToast({ title: '保存失败', icon: 'none' }),
        });
      },
      fail: () => {
        wx.hideLoading();
        wx.showToast({ title: '下载失败', icon: 'none' });
      },
    });
  },

  // ------- 下载音频（沙盒） -------
  downloadAudio() {
    const format = 'mp3';
    tracker.track('download', { format, variant: this.data.mode || '' });
    wx.showLoading({ title: '下载中' });
    const url = api.audioSrc(this.jobId, this.data.songIndex, this.data.shareMode, format, this.shareToken);
    wx.downloadFile({
      url,
      success: (res) => {
        wx.hideLoading();
        if (res.statusCode !== 200) {
          wx.showToast({ title: '音频未就绪', icon: 'none' });
          return;
        }
        wx.saveFile({
          tempFilePath: res.tempFilePath,
          success: () => {
            this.setData({
              downloadToast: true,
              downloadHint: `已下载【${this.data.shareMode === 'short' ? '高光版' : '完整版'}】MP3 到小程序`,
            });
            this._hideDownload();
          },
          fail: () => wx.showToast({ title: '保存失败', icon: 'none' }),
        });
      },
      fail: () => {
        wx.hideLoading();
        wx.showToast({ title: '下载失败', icon: 'none' });
      },
    });
  },

  _hideDownload() {
    setTimeout(() => this.setData({ downloadToast: false }), 2400);
  },

  // ------- 真实转发音频文件 -------
  // 微信不允许后台指定某个会话。这里下载真实音频后调用 shareFileMessage，
  // 由用户在微信原生面板中选择好友、群聊或文件传输助手。
  shareAudioFile() {
    tracker.track('share_open', { target: 'file', page: 'share' });
    if (typeof wx.shareFileMessage !== 'function') {
      wx.showModal({
        title: '当前微信版本不支持',
        content: '请先下载音频文件，再从微信中手动发送；或升级微信后重试。',
        showCancel: false,
      });
      return;
    }

    const format = 'mp3';
    const url = api.audioSrc(this.jobId, this.data.songIndex, 'full', format, this.shareToken);
    const versionName = '完整歌曲';
    const safeTitle = String(this.data.displayTitle || '我的歌')
      .replace(/[\\/:*?"<>|]/g, '-')
      .slice(0, 36);
    const safeSide = this.data.sideLabel === 'B SIDE' ? 'B面' : 'A面';
    const fileName = `哼两句成歌-${safeTitle}-${safeSide}-${versionName}.${format}`;

    wx.showLoading({ title: '准备音频文件' });
    wx.downloadFile({
      url,
      success: (res) => {
        wx.hideLoading();
        if (res.statusCode !== 200 || !res.tempFilePath) {
          wx.showToast({ title: '音频尚未就绪', icon: 'none' });
          return;
        }
        wx.shareFileMessage({
          filePath: res.tempFilePath,
          fileName,
          success: () => {
            this.setData({ sharedToast: true });
            setTimeout(() => this.setData({ sharedToast: false }), 2600);
          },
          fail: (err) => {
            if (err && /cancel/i.test(err.errMsg || '')) return;
            wx.showToast({ title: '未完成文件转发', icon: 'none' });
          },
        });
      },
      fail: () => {
        wx.hideLoading();
        wx.showToast({ title: '准备音频失败', icon: 'none' });
      },
    });
  },

  // ------- 复制口令 -------
  copyLink() {
    tracker.track('share_open', { target: 'link', page: 'share' });
    const aiTag = `（${AI_SHORT}）`;
    const sec = this.data.shareMode === 'short' ? this.data.shortSecText : this.data.fullSecText;
    const text =
      this.data.shareMode === 'short'
        ? `🎧 我把${this.data.inputDescription || '一段声音'}做成了《${this.data.displayTitle}》${this.data.sideLabel}，这是最抓耳的高光[${sec}]。${aiTag}`
        : `🎵 我把${this.data.inputDescription || '一段声音'}做成了《${this.data.displayTitle}》${this.data.sideLabel}完整歌[${sec}]，听听最后变成什么样。${aiTag}`;
    wx.setClipboardData({
      data: text,
      success: () => {
        this.setData({ copied: true });
        setTimeout(() => this.setData({ copied: false }), 2600);
      },
      fail: () => this.setData({ copyFallback: text }),
    });
  },

  // ------- 朋友圈海报（canvas → 原生分享） -------
  pickPosterTheme(e) {
    const t = e.currentTarget.dataset.theme;
    if (POSTER_THEMES[t]) this.setData({ posterTheme: t, posterPath: '', posterSaved: false });
  },

  // 生成海报（按当前主题）后：save=true 保存到相册；否则唤起原生分享菜单
  choosePosterCover() {
    wx.chooseMedia({ count: 1, mediaType: ['image'], sourceType: ['album'], success: (r) => {
      const path = r.tempFiles?.[0]?.tempFilePath;
      if (!path) return;
      const apply = (coverPhotoUrl) => {
        this.setData({ coverPhotoUrl, coverReady: false, coverCardPath: '', posterPath: '', posterSaved: false });
        workContext.savePresentation(this.jobId, this.data.songIndex, { coverPhotoUrl });
      };
      wx.saveFile({ tempFilePath: path, success: (saved) => apply(saved.savedFilePath), fail: () => apply(path) });
    } });
  },

  makePoster(opts) {
    const that = this;
    const save = !!(opts && opts.save);
    const query = wx.createSelectorQuery();
    query
      .select('#posterCanvas')
      .fields({ node: true, size: true })
      .exec(async (res) => {
        const info = res && res[0];
        if (!info || !info.node) {
          wx.showToast({ title: '海报生成失败', icon: 'none' });
          return;
        }
        const canvas = info.node;
        const ctx = canvas.getContext('2d');
        const dpr = (wx.getWindowInfo && wx.getWindowInfo().pixelRatio) || 2;
        const W = 540;
        const H = 960;
        canvas.width = W * dpr;
        canvas.height = H * dpr;
        ctx.scale(dpr, dpr);

        let photo = null;
        // 打包的默认分享图不当封面用：没有真实封面时画生成式封面（与页面一致）
        if (that.data.coverPhotoUrl && that.data.coverPhotoUrl !== shareCover.FALLBACK) {
          try {
            photo = await new Promise((resolve, reject) => {
              const img = canvas.createImage();
              img.onload = () => resolve(img);
              img.onerror = reject;
              img.src = that.data.coverPhotoUrl;
            });
          } catch (e) {
            wx.showToast({ title: '封面照片无法读取，请重新选择', icon: 'none' });
            return;
          }
        }
        that._drawPoster(ctx, W, H, that.data.posterTheme, photo);

        wx.canvasToTempFilePath({
          canvas,
          success: (r) => {
            that.setData({ posterPath: r.tempFilePath });
            if (save) {
              that._saveAlbum(r.tempFilePath);
            } else {
              wx.showShareImageMenu({
                path: r.tempFilePath,
                fail: () => that._saveAlbum(r.tempFilePath),
              });
            }
          },
          fail: () => wx.showToast({ title: '海报生成失败', icon: 'none' }),
        });
      });
  },

  // 竖版分享海报（2026-12-25 改版）：大封面 + 歌名 + 署名 + 一句歌词，参考音乐 App 的「分享卡片」。
  // 预览（share.wxss .poster-preview）按 420rpx / 540px 等比还原同一布局。
  _drawPoster(ctx, W, H, themeKey, photo) {
    const theme = POSTER_THEMES[themeKey] || POSTER_THEMES.warm;
    const fg = theme.fg;
    const pad = 60;

    // 底：主题渐变；有封面照片时铺满并压暗，保证文字可读
    const g = ctx.createLinearGradient(0, 0, 0, H);
    for (const [stop, color] of theme.stops) g.addColorStop(stop, color);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    if (photo) {
      const scale = Math.max(W / photo.width, H / photo.height) * 1.15;
      ctx.globalAlpha = 0.55;
      ctx.drawImage(photo, (W - photo.width * scale) / 2, (H - photo.height * scale) / 2, photo.width * scale, photo.height * scale);
      ctx.globalAlpha = 0.78;
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }

    // 顶部：品牌 + AI 生成标识
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = fg;
    ctx.font = '700 20px sans-serif';
    ctx.fillText(`♪ 哼两句成歌 · ${BRAND}`, pad, 70);
    ctx.font = '600 18px sans-serif';
    const aw = ctx.measureText(AI_SHORT).width + 28;
    ctx.fillStyle = theme.chip;
    this._roundRect(ctx, W - pad - aw, 46, aw, 34, 17);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.fillText(AI_SHORT, W - pad - aw + 14, 69);

    // 封面
    const cs = W - pad * 2;
    const cy = 112;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 40;
    ctx.shadowOffsetY = 18;
    ctx.fillStyle = '#000';
    this._roundRect(ctx, pad, cy, cs, cs, 24);
    ctx.fill();
    ctx.restore();
    ctx.save();
    this._roundRect(ctx, pad, cy, cs, cs, 24);
    ctx.clip();
    if (photo) {
      const s = Math.max(cs / photo.width, cs / photo.height);
      ctx.drawImage(photo, pad + (cs - photo.width * s) / 2, cy + (cs - photo.height * s) / 2, photo.width * s, photo.height * s);
    } else {
      // 没有封面：与页面上 cover-art 组件相同的生成式封面
      const p = coverArt.palette(this.data.coverSeed || this.data.displayTitle);
      const cg = ctx.createLinearGradient(pad, cy, pad + cs, cy + cs);
      cg.addColorStop(0, p.a);
      cg.addColorStop(1, p.b);
      ctx.fillStyle = cg;
      ctx.fillRect(pad, cy, cs, cs);
      const orb = ctx.createRadialGradient(pad + cs * 0.9, cy + cs * 0.2, 0, pad + cs * 0.9, cy + cs * 0.2, cs * 0.45);
      orb.addColorStop(0, p.orb);
      orb.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = orb;
      ctx.fillRect(pad, cy, cs, cs);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 44px sans-serif';
      this._wrap(ctx, this.data.displayTitle || '未命名', cs * 0.78).slice(0, 2)
        .forEach((ln, i) => ctx.fillText(ln, pad + cs * 0.1, cy + cs * 0.1 + 44 + i * 52));
    }
    ctx.restore();

    // 歌名
    let y = cy + cs + 72;
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 44px sans-serif';
    const titleLines = this._wrap(ctx, this.data.displayTitle || '未命名', cs).slice(0, 2);
    for (const ln of titleLines) {
      ctx.fillText(ln, pad, y);
      y += 54;
    }

    // 署名 · 风格
    y += 0;
    ctx.fillStyle = 'rgba(255,255,255,0.68)';
    ctx.font = '500 22px sans-serif';
    const by = this.data.creatorName ? `${this.data.creatorName} · ` : '';
    ctx.fillText(`${by}${this.data.styleName || 'AI 定制'} · 来自“${this.data.inputDescription || '你的哼唱'}”`, pad, y, cs);

    // 一句歌词
    y += 52;
    ctx.font = '600 24px sans-serif';
    const quote = this._wrap(ctx, `“${this.data.highlightLyric || ''}”`, cs - 24).slice(0, 2);
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.fillRect(pad, y - 24, 3, 32 + (quote.length - 1) * 34);
    ctx.fillStyle = fg;
    // 全角左引号的字形偏右，悬挂半个字宽，让引号贴近竖线、正文对齐
    quote.forEach((ln, i) => ctx.fillText(ln, pad + 18 - (ln.charAt(0) === '“' ? 11 : 0), y + i * 34));

    // 底部：不画装饰二维码，当前真实打开方式是微信作品卡片
    ctx.fillStyle = 'rgba(255,255,255,0.62)';
    ctx.font = '500 18px sans-serif';
    ctx.fillText('用微信打开作品卡片，听完整首歌', pad, H - 58);
    ctx.fillStyle = 'rgba(255,255,255,0.4)';
    ctx.fillText(`${this.data.sideLabel} · 随便哼两句，AI 还你一首歌`, pad, H - 30);
  },

  _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  },

  _saveAlbum(filePath) {
    const that = this;
    wx.saveImageToPhotosAlbum({
      filePath,
      success: () => {
        that.setData({ posterSaved: true });
        setTimeout(() => that.setData({ posterSaved: false }), 2400);
      },
      fail: (err) => {
        if (err && /auth|deny/i.test(err.errMsg || '')) {
          wx.showModal({
            title: '需要相册权限',
            content: '保存海报需要授权访问相册，请在设置中开启。',
            confirmText: '去设置',
            success: (r) => { if (r.confirm) wx.openSetting(); },
          });
        } else if (err && /cancel/i.test(err.errMsg || '')) {
          // 用户取消，不提示
        } else {
          wx.showToast({ title: '保存失败', icon: 'none' });
        }
      },
    });
  },

  // 保存海报到相册（对齐网页 ShareExportPage 的"保存高清海报到相册"）
  savePosterAlbum() {
    tracker.track('share_open', { target: 'poster', page: 'share' });
    this.makePoster({ save: true });
  },

  // 复制朋友圈/小红书分享文案（对齐网页 ShareExportPage 的 defaultCaption）
  copyCaption() {
    const cap = `🎵 用我随手录的声音，AI 给写了一首专属新歌《${this.data.displayTitle}》！\n\n“${this.data.highlightLyric}”\n\n风格：${this.data.styleName} | ${BRAND}`;
    wx.setClipboardData({
      data: cap,
      success: () => {
        this.setData({ captionCopied: true });
        setTimeout(() => this.setData({ captionCopied: false }), 2600);
      },
      fail: () => this.setData({ copyFallback: cap }),
    });
  },

  // 按字符折行，遵守中文避头尾：句读与右引号不放行首，左引号不留在行尾
  _wrap(ctx, text, maxWidth) {
    const NO_HEAD = '，。、！？；：,.!?;:”’」』）)》〉…';
    const NO_TAIL = '“‘「『（(《〈';
    const lines = [];
    let cur = '';
    for (const ch of String(text || '')) {
      if (cur && ctx.measureText(cur + ch).width > maxWidth) {
        if (NO_HEAD.indexOf(ch) >= 0) {
          lines.push(cur + ch);
          cur = '';
          continue;
        }
        let carry = '';
        while (cur.length > 1 && NO_TAIL.indexOf(cur.slice(-1)) >= 0) {
          carry = cur.slice(-1) + carry;
          cur = cur.slice(0, -1);
        }
        lines.push(cur);
        cur = carry + ch;
      } else {
        cur += ch;
      }
    }
    if (cur) lines.push(cur);
    return lines;
  },

  /** 好友视角：去首页录一首自己的歌（朋友圈单页模式无法跳转时给出提示）。 */
  goCreate() {
    if (this.data.recipient) shareRef.remember(this.jobId, this.songIndex);
    if (this.audio) {
      this.audio.pause();
      this.setData({ isPlayingPreview: false });
    }
    wx.switchTab({
      url: '/pages/index/index',
      fail: () => {
        wx.showModal({
          title: '去做一首自己的歌',
          content: '点屏幕下方「前往小程序」，按住录音键哼两句就可以开始。',
          showCancel: false,
          confirmText: '好的',
        });
      },
    });
  },

  goMv() {
    if (this.audio) {
      this.audio.pause();
      this.setData({ isPlayingPreview: false });
    }
    wx.navigateTo({
      url:
        `/pages/mv/mv?jobId=${encodeURIComponent(this.jobId)}` +
        `&workId=${encodeURIComponent(this.data.workId || '')}` +
        `&side=${this.data.songIndex}`,
    });
  },

  goBack() {
    wx.navigateBack({ delta: 1 });
  },

  noop() {},
});
