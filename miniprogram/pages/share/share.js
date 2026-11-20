const api = require('../../utils/api.js');
const fmt = require('../../utils/format.js');
const audioUtil = require('../../utils/audio.js');
const workContext = require('../../utils/workContext.js');
const shareCover = require('../../utils/shareCover.js');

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
  },

  onLoad(q) {
    const jobId = (q && q.jobId) || '';
    const songIndex = Math.max(0, Number(q && q.side) || 0);
    this.jobId = jobId;
    this.songIndex = songIndex;
    this.shareToken = String((q && q.shareToken) || '');
    this.setData({ jobId, songIndex, recipient: Boolean(this.shareToken), sideLabel: songIndex === 0 ? 'A SIDE' : 'B SIDE' });
    wx.hideShareMenu?.();
    if (!this.data.recipient) this._loadCreator();
    this.audio = audioUtil.createInnerAudioContext({
      onEnded: () => this.setData({ isPlayingPreview: false }),
      onStop: () => this.setData({ isPlayingPreview: false }),
      onPlay: () => this.setData({ isPlayingPreview: true }),
      onPause: () => this.setData({ isPlayingPreview: false }),
      onError: () => {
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
    if (this.data.recipient || !this._song) return;
    const coverPhotoUrl = shareCover.resolve(this.jobId, this.data.songIndex, this._song);
    if (coverPhotoUrl !== this.data.coverPhotoUrl) {
      this.setData({ coverPhotoUrl, coverReady: false, coverCardPath: '', posterPath: '', posterSaved: false });
    }
  },

  onHide() { if (this.audio) this.audio.pause(); },

  onUnload() {
    if (this.audio) {
      this.audio.stop();
      this.audio.destroy();
      this.audio = null;
    }
  },

  onShareAppMessage() {
    return { ...this._shareCard(), path: '/pages/share/share?' + this._shareQuery() };
  },

  onShareTimeline() {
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

  async _load() {
    this.setData({ loadError: '' });
    const r = await api.getTask(this.jobId, this.data.recipient ? this.shareToken : '');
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
    });
    this._setSrc('full');
    if (this.data.shareReady) wx.showShareMenu?.({ menus: ['shareAppMessage', 'shareTimeline'] });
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
      audioUtil.play(this.audio);
    }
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
        if (that.data.coverPhotoUrl) {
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

  // 绘制竖版海报（对齐网页端 ShareExportPage：主题渐变 + 品牌 + 风格 + 唱片 + 歌词 + 扫码）
  _drawPoster(ctx, W, H, themeKey, photo) {
    const theme = POSTER_THEMES[themeKey] || POSTER_THEMES.warm;
    const fg = theme.fg;

    // 主题渐变底
    const g = ctx.createLinearGradient(0, 0, 0, H);
    for (const [stop, color] of theme.stops) g.addColorStop(stop, color);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    if (photo) {
      const scale = Math.max(W / photo.width, H / photo.height);
      ctx.drawImage(photo, (W - photo.width * scale) / 2, (H - photo.height * scale) / 2, photo.width * scale, photo.height * scale);
      ctx.globalAlpha = 0.42;
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }

    // 顶部：品牌 + 风格 chip
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = fg;
    ctx.font = '600 24px sans-serif';
    ctx.fillText(`♪ ${BRAND}`, 48, 72);
    const styleText = this.data.styleName || 'AI 定制';
    ctx.font = '600 20px sans-serif';
    const sw = ctx.measureText(styleText).width + 28;
    ctx.fillStyle = theme.chip;
    this._roundRect(ctx, W - 48 - sw, 48, sw, 40, 20);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.fillText(styleText, W - 48 - sw + 14, 74);

    // 中心：唱片圆 + 标题
    const cx = W / 2;
    const cy = 360;
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.beginPath();
    ctx.arc(cx, cy, 130, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, 130, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = fg;
    ctx.font = '700 56px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('♪', cx, cy + 20);
    ctx.textAlign = 'left';

    // 歌名
    const pad = 48;
    const titleSize = 58;
    const lineH = Math.round(titleSize * 1.2);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `900 ${titleSize}px sans-serif`;
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 20;
    ctx.shadowOffsetY = 5;
    const titleLines = this._wrap(ctx, this.data.displayTitle || '未命名', W - pad * 2).slice(0, 2);
    let y = cy + 130 + lineH;
    for (const ln of titleLines) {
      ctx.fillText(ln, pad, y);
      y += lineH;
    }
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    // 原声采样描述
    y += 12;
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.font = '500 24px sans-serif';
    ctx.fillText(`原声采样：${this.data.inputDescription || '你的哼唱'}`, pad, y);

    // 歌词引用卡
    y += 44;
    const qY = y;
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    this._roundRect(ctx, pad, qY, W - pad * 2, 110, 18);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.font = '600 26px sans-serif';
    const quoteLines = this._wrap(ctx, `“${this.data.highlightLyric || ''}”`, W - pad * 2 - 36).slice(0, 2);
    let qy = qY + 44;
    for (const ln of quoteLines) {
      ctx.fillText(ln, pad + 18, qy);
      qy += 40;
    }

    // 底部：不画“装饰二维码”。当前真实打开方式是微信作品卡片。
    const by = H - 96;
    ctx.fillStyle = fg;
    ctx.font = '700 24px sans-serif';
    ctx.fillText('微信内转发作品卡片 · 打开听完整歌曲', pad, by);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '500 18px sans-serif';
    ctx.fillText(`${this.data.sideLabel} · ${BRAND} · 随便录点什么，AI 还你一首歌`, pad, by + 30);
    ctx.fillText(AI_SHORT, pad, by + 58);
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

  _wrap(ctx, text, maxWidth) {
    const lines = [];
    let cur = '';
    for (const ch of String(text || '')) {
      if (cur && ctx.measureText(cur + ch).width > maxWidth) {
        lines.push(cur);
        cur = ch;
      } else {
        cur += ch;
      }
    }
    if (cur) lines.push(cur);
    return lines;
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
