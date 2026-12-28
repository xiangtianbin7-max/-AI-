const api = require('../../utils/api.js');
const audioUtil = require('../../utils/audio.js');
const tracker = require('../../utils/track.js');
const workContext = require('../../utils/workContext.js');
const shareCover = require('../../utils/shareCover.js');
const mvPhotos = require('../../utils/mvPhotos.js');
const coverArt = require('../../utils/coverArt.js');

/**
 * 短视频 · 海报（第三版 2026-12-26）：预览画布与导出共用 _drawFrame，所见即所得；
 * 没选照片时用这首歌的 AI 封面；海报模式（朋友圈）才带小程序码，视频上不写「微信」、不放二维码。
 * 文字位置按 73 张实测照片定：人脸多在画面 15%–45%，歌词放 72%–80%，避开抖音/小红书右侧按钮和底部 18% 文案区。
 *
 * 做成短视频（2026-12-25 重做）
 *
 * 照片 + 高潮片段 → 9:16 竖屏 MP4。四个版式来自 AI Studio「9:16 音乐高光 MV 工作台」：
 *   pure 纯享（原作摄影·纯净展示，默认）/ duo 双排（底部歌名+歌词）/
 *   side 竖排（现代极简·侧边竖式）/ pop 大字（动感潮流·大字弹跳）。
 *
 * 导出：手机端按「照片切换 + 歌词时间点 + 进度刻度」切成 ≤72 张画面（每次换照片插 2 张淡入过渡帧，
 * 大字模板每句插 1 张弹入帧），中文由手机字库绘制；服务端 FFmpeg 按时长拼接并配上真实音频。
 * 预览与导出共用同一套版式数值：画布 540×960 逻辑像素，预览 486rpx 宽（0.9rpx = 1px）。
 */

const CREATOR_STORAGE_KEY = 'hum2_creator_profile_v1';
const TEMPLATE_STORAGE_KEY = 'hum2_mv_template_v1';
const MAX_PHOTOS = mvPhotos.MAX;
const MAX_VIDEO_FRAMES = 72;
const W = 540;
const H = 960;
const BLEND_SEC = 0.36;
const POP_SEC = 0.14;
const BRAND = '哼两句成歌';
// 「AI 生成」角标：只在海报上常驻；视频画面不再画（2026-12-29 作者决定去掉视频开头 2 秒角标，
//  页面播放器旁的「AI 生成」标识与文件元数据隐式标识保留）。
const MINI_CODE_PATH = '/api/v1/miniprogram/code';
const LYRIC_BOTTOM = 748; // 主歌词底边（画面 78%）
const BAR_Y = 798;

const TEMPLATES = [
  { id: 'pure', name: '纯享', desc: '照片为主，底部一行字幕' },
  { id: 'duo', name: '双排', desc: '底部大歌名 + 金色歌词' },
  { id: 'side', name: '竖排', desc: '左侧竖排署名与歌名，右下歌词卡' },
  { id: 'pop', name: '大字', desc: '屏幕中央大字弹跳，节奏感最强' },
];
const AVATAR_COLORS = ['#e0293c', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899', '#14b8a6'];
const POP_SIZE = { giant: 108, lg: 54, md: 36, sm: 24 };
const POP_LH = { giant: 0.98, lg: 1.25, md: 1.375, sm: 1.5 };
const POP_COLOR = { yellow: '#facc15', red: '#ef4444', white: '#ffffff' };
const POP_GLOW = { yellow: 'rgba(250,204,21,0.85)', red: 'rgba(239,68,68,0.9)', white: 'rgba(255,255,255,0.75)' };

function fmtSec(s) {
  s = Math.max(0, Math.round(s || 0));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${m}:${sec < 10 ? '0' : ''}${sec}`;
}

/** 可用高度折算成 rpx 后不足 1240 视为矮屏（与首页、结果页同一标准）。 */
function isShortScreen() {
  try {
    const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
    return Boolean(info && info.windowWidth && (info.windowHeight * 750) / info.windowWidth < 1240);
  } catch (e) {
    return false;
  }
}

function cleanNickname(value) {
  return String(value || '')
    .replace(/^@+/, '')
    .replace(/[\r\n\t]/g, ' ')
    .trim()
    .slice(0, 12);
}

function avatarColor(name) {
  let h = 0;
  for (const ch of String(name || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

/** 版式 4 的跳字切分：与 AI Studio InkWashTemplate 的兜底算法一致。 */
function popChunksOf(text) {
  const t = String(text || '').trim();
  if (!t) return [];
  const parts = t.split(/\s+/);
  let chunks;
  if (parts.length >= 3) {
    chunks = [
      { text: parts[0], size: 'lg', color: 'white' },
      { text: parts.slice(1, -1).join(' '), size: 'md', color: 'white' },
      { text: parts[parts.length - 1], size: 'giant', color: 'yellow' },
    ];
  } else if (parts.length === 2) {
    chunks = [
      { text: parts[0], size: 'lg', color: 'white' },
      { text: parts[1], size: 'giant', color: 'yellow' },
    ];
  } else if (t.length > 5) {
    chunks = [
      { text: t.slice(0, t.length - 4), size: 'md', color: 'white' },
      { text: t.slice(t.length - 4), size: 'giant', color: 'red' },
    ];
  } else {
    chunks = [{ text: t, size: 'giant', color: 'yellow' }];
  }
  // 自动缩字：一行放不下时按字宽估算缩小（中文按 1em、西文按 0.6em）
  return chunks.map((c) => {
    let units = 0;
    for (const ch of c.text) units += /[\u0000-ÿ]/.test(ch) ? 0.6 : 1;
    const fs = Math.max(20, Math.min(POP_SIZE[c.size], Math.floor(480 / Math.max(1, units))));
    return { ...c, fs, fsRpx: Math.round(fs * 0.9) };
  });
}

function charsOf(text, max) {
  const chars = Array.from(String(text || ''));
  return chars.length > max ? chars.slice(0, max - 1).concat('…') : chars;
}

function cleanTitleOf(title) {
  return String(title || '').replace(/（[^）]*）|\([^)]*\)/g, '').trim() || String(title || '');
}

Page({
  data: {
    jobId: '',
    workId: '',
    songIndex: 0,
    title: '未命名',
    cleanTitle: '未命名',
    titleChars: [],
    styleName: 'AI 定制',

    mode: 'video',
    songCode: false, // 海报上的码是不是「这首歌」的码（否则是通用码）
    compact: false,
    coverUrl: '',
    coverGrad: '',
    photoSheet: false,
    timeText: '0:00',
    posterSaved: false,

    templates: TEMPLATES,
    tpl: 'pure',
    tplDesc: TEMPLATES[0].desc,
    templateName: TEMPLATES[0].name,

    nickname: '',
    nicknameInput: '',
    creatorName: '我',
    creatorChars: ['我'],
    monogram: '我',
    avatarColor: AVATAR_COLORS[0],

    photos: [],
    maxPhotos: MAX_PHOTOS,
    coverPhotoUrl: '',

    isPlayingPreview: false,
    variant: 'short',
    hasShort: false,
    hasFull: false,
    durationSec: 0,
    durSecText: '',
    shortSecText: '',
    fullSecText: '',
    lyricTiming: '',
    progress: 0,
    activePhotoIdx: 0,
    activeLyric: '',
    nextLyric: '',
    popChunks: [],
    popKeys: [],

    isRendering: false,
    renderProgress: 0,
    renderStep: '',
    renderSuccess: false,
    renderError: '',
    videoUrl: '',
    lyricsBurned: false,
    saved: false,
    captionCopied: false,
  },

  onLoad(q) {
    const jobId = (q && q.jobId) || '';
    const workId = (q && q.workId) || '';
    const songIndex = Math.max(0, Number(q && q.side) || 0);
    this.jobId = jobId;
    this.workId = workId;
    this.songIndex = songIndex;
    this.lyricLines = [];
    this.lyricTimeline = [];
    this.variant = 'short';
    let tpl = 'pure';
    try { tpl = wx.getStorageSync(TEMPLATE_STORAGE_KEY) || 'pure'; } catch (e) { /* noop */ }
    if (!TEMPLATES.some((t) => t.id === tpl)) tpl = 'pure';
    this.setData({ jobId, workId, songIndex, compact: isShortScreen() });
    this._applyTemplate(tpl);
    this._restoreCreatorProfile();
    this.audio = audioUtil.createInnerAudioContext({
      onEnded: () => {
        this.setData({ isPlayingPreview: false });
        this._sync(0);
      },
      onError: () => {
        this.setData({ isPlayingPreview: false });
        wx.showToast({ title: '播放失败，请打开媒体音量', icon: 'none' });
      },
      onPlay: () => {
        this.setData({ isPlayingPreview: true });
        this._t0 = Date.now() - ((this.audio && this.audio.currentTime) || 0) * 1000;
        if (!this._looping) this._loop();
      },
      onPause: () => { this._pausedT = (this.audio && this.audio.currentTime) || this._clock(); this.setData({ isPlayingPreview: false }); this._sync(this._pausedT); },
      onStop: () => this.setData({ isPlayingPreview: false }),
      onTimeUpdate: () => {
        if (!this.data.durationSec && this.audio && this.audio.duration > 0 && this.audio.duration <= 900) {
          const durationSec = Number(this.audio.duration);
          const timeline = this._makeLyricTimeline(this._song, this.lyricLines, this.data.variant === 'short', durationSec);
          this.lyricTimeline = timeline.lines;
          this.setData({ durationSec, durSecText: fmtSec(durationSec), lyricTiming: timeline.timing });
        }
        this._sync();
      },
    });
    this._load();
  },

  onReady() {
    this._initStage();
  },

  onUnload() {
    if (this._renderTimer) clearInterval(this._renderTimer);
    if (this.audio) {
      this.audio.stop();
      this.audio.destroy();
      this.audio = null;
    }
  },

  onHide() {
    if (this.audio) this.audio.pause();
    this.setData({ isPlayingPreview: false });
  },

  onShareAppMessage() {
    tracker.track('share_open', { target: 'friend', page: 'mv' });
    const result = {
      title: `我哼了两句，AI 写成了《${this.data.title}》`,
      path: `/pages/share/share?jobId=${encodeURIComponent(this.jobId)}&side=${this.data.songIndex}&variant=full` +
        (this.shareToken ? '&shareToken=' + encodeURIComponent(this.shareToken) : ''),
    };
    const cover = shareCover.resolve(this.jobId, this.data.songIndex, this._song);
    if (cover) result.imageUrl = cover;
    return result;
  },

  noop() {},

  async _load() {
    const r = await api.getTask(this.jobId);
    if (!r.ok) {
      this.setData({ renderError: r.error || '歌曲暂时无法加载' });
      return;
    }
    const job = r.data || {};
    this.shareToken = job.shareToken || '';
    const songs = Array.isArray(job.songs) ? job.songs : [];
    const index = this.songIndex || 0;
    const song = songs[index];
    if (!Number.isInteger(index) || !song) {
      wx.showToast({ title: '所选 A/B 面尚未就绪', icon: 'none' });
      return;
    }
    this._song = song;
    const title = song.title || job.aiTitle || job.title || '未命名';
    this.fullSec = Number(song.durationSec || song.duration || job.fullDuration) || 0;
    const shortSec = Math.max(0, Number(song.short && song.short.durationSec) || 0);
    const hasShort = Boolean(song.shortAvailable || (song.short && song.short.audioUrl));
    this.lyricLines = workContext.lyricLines(song, job);
    this.setData({
      title,
      cleanTitle: cleanTitleOf(title),
      titleChars: charsOf(cleanTitleOf(title), 8),
      styleName: job.styleName || song.styleName || 'AI 定制',
      songIndex: index,
      hasShort,
      hasFull: Boolean(song.audioUrl && this.fullSec > 0 && this.fullSec <= 900),
      shortSecText: shortSec ? fmtSec(shortSec) : '',
      fullSecText: this.fullSec ? fmtSec(this.fullSec) : '',
    });
    const coverUrl = coverArt.src(this.jobId, index, song.coverUrl, false);
    const pal = coverArt.palette(this.jobId + '_' + index);
    this._pal = pal;
    this.setData({ coverUrl, coverGrad: pal.gradient });
    this._setVideoVariant(hasShort ? 'short' : 'full');
    this._matchTitle();
    this._restorePrePicked();
  },

  /** 作品库里的歌名才是用户改过的最终名字。 */
  async _matchTitle() {
    const r = await api.listWorks();
    if (!r.ok) return;
    const raw = (r.data && (r.data.works || r.data)) || [];
    const hit = (Array.isArray(raw) ? raw : []).find(
      (w) => w.jobId === this.jobId && Number(w.songIndex || 0) === Number(this.data.songIndex || 0),
    );
    if (hit && hit.title && hit.title !== this.data.title) {
      this.setData({ title: hit.title, cleanTitle: cleanTitleOf(hit.title), titleChars: charsOf(cleanTitleOf(hit.title), 8) });
      this._paintStage();
    }
  },

  /** 生成等待时挑过的照片：逐张校验临时文件仍可读，失效的静默丢弃。 */
  _restorePrePicked() {
    const urls = mvPhotos.get(this.jobId);
    if (!urls.length || this.data.photos.length) return;
    const checks = urls.map((url) => new Promise((resolve) => {
      wx.getImageInfo({ src: url, success: () => resolve(url), fail: () => resolve('') });
    }));
    Promise.all(checks).then((list) => {
      const ok = list.filter(Boolean);
      if (!ok.length || this.data.photos.length) return;
      const photos = ok.map((url, i) => ({ id: `pre-${i}-${Date.now()}`, url }));
      this.setData({ photos, coverPhotoUrl: photos[0].url, activePhotoIdx: 0 });
      this._rememberCover();
      this._paintStage();
      wx.showToast({ title: `已带入等待时选的 ${photos.length} 张照片`, icon: 'none' });
    });
  },

  // ------- 模板 -------
  chooseTemplate(e) {
    if (this.data.isRendering) return;
    const id = e.currentTarget.dataset.id;
    if (id === this.data.tpl) return;
    this._applyTemplate(id);
    this._invalidateVideo();
    try { wx.setStorageSync(TEMPLATE_STORAGE_KEY, id); } catch (err) { /* noop */ }
  },

  _applyTemplate(id) {
    const t = TEMPLATES.find((x) => x.id === id) || TEMPLATES[0];
    this.setData({ tpl: t.id, tplDesc: t.desc, templateName: t.name });
    this._paintStage();
  },

  // ------- 模式 / 片段 / 画面 -------
  setMode(e) {
    const mode = (e && e.currentTarget && e.currentTarget.dataset.mode) === 'poster' ? 'poster' : 'video';
    if (mode === this.data.mode || this.data.isRendering) return;
    if (mode === 'poster' && this.audio && this.data.isPlayingPreview) this.audio.pause();
    this.setData({ mode });
    if (mode === 'poster') this._codeUrl();
    this._paintStage();
  },

  toPoster() {
    tracker.track('share_open', { target: 'timeline_poster', page: 'mv' });
    this.setMode({ currentTarget: { dataset: { mode: 'poster' } } });
  },

  toggleVariant() {
    if (this.data.isRendering) return;
    this._setVideoVariant(this.data.variant === 'short' ? 'full' : 'short');
  },

  replay() {
    if (!this.audio || this.data.isRendering) return;
    try { this.audio.seek(0); } catch (e) { /* noop */ }
    this._pausedT = 0;
    this._sync(0);
    if (!this.data.isPlayingPreview) {
      if (!this.audio.src) this.audio.src = api.audioSrc(this.jobId, this.data.songIndex, this.variant, 'mp3', this.shareToken);
      audioUtil.play(this.audio);
    }
  },

  openPhotos() { if (!this.data.isRendering) this.setData({ photoSheet: true }); },
  /** 右侧「照片」键：还没选照片就直接打开手机相册（少一步），选过了再打开管理面板。 */
  tapPicKey() {
    if (this.data.isRendering) return;
    if (this.data.photos.length) this.openPhotos();
    else this.addPhotos();
  },
  closePhotos() { this.setData({ photoSheet: false }); },
  useAiCover() {
    if (this.data.isRendering) return;
    if (this.data.photos.length) this._setPhotos([]);
    this.setData({ photoSheet: false });
  },

  // ------- 片段 -------
  chooseVideoVariant(e) {
    if (this.data.isRendering) return;
    const variant = e.currentTarget.dataset.variant;
    if (variant === this.data.variant) return;
    this._setVideoVariant(variant);
  },

  _setVideoVariant(variant) {
    if (variant === 'short' ? !this.data.hasShort : !this.data.hasFull) return;
    if (this.audio) this.audio.stop();
    this.variant = variant;
    const durationSec = variant === 'short' ? Math.max(0, Number(this._song.short && this._song.short.durationSec) || 0) : this.fullSec;
    const { lines, timing } = durationSec > 0 ? this._makeLyricTimeline(this._song, this.lyricLines, variant === 'short', durationSec) : { lines: [], timing: '' };
    this.lyricTimeline = lines;
    this.setData({
      variant,
      durationSec,
      durSecText: durationSec > 0 ? fmtSec(durationSec) : '时长待获取',
      progress: 0,
      isPlayingPreview: false,
      lyricTiming: timing,
    });
    this._invalidateVideo();
    if (this.audio) this.audio.src = api.audioSrc(this.jobId, this.data.songIndex, variant, 'mp3', this.shareToken);
    this._sync(0);
  },

  _sync(t) {
    const time = t == null ? (this.audio ? this.audio.currentTime || 0 : 0) : t;
    if (this.data.isPlayingPreview) this._t0 = Date.now() - time * 1000;
    else this._pausedT = time;
    if (this._looping) return;
    const d = this.data.durationSec || 1;
    this.setData({ progress: Math.min(100, Math.max(0, (time / d) * 100)), timeText: fmtSec(time) });
    this._paintStage(time);
  },

  _clock() {
    const d = Number(this.data.durationSec) || 0;
    if (this.data.isPlayingPreview && this._t0) {
      const t = (Date.now() - this._t0) / 1000;
      return d > 0 ? Math.min(d, Math.max(0, t)) : Math.max(0, t);
    }
    return this._pausedT || 0;
  },

  // 播放时按屏幕刷新重画（约 30 帧），进度文字每 250ms 更新一次
  _loop() {
    const st = this._stage;
    if (!st || !this.data.isPlayingPreview || this.data.mode !== 'video') { this._looping = false; return; }
    this._looping = true;
    this._skip = !this._skip;
    if (!this._skip) this._paintStage();
    const now = Date.now();
    if (now - (this._lastUi || 0) > 250) {
      this._lastUi = now;
      const time = this._clock();
      const d = this.data.durationSec || 1;
      this.setData({ progress: Math.min(100, (time / d) * 100), timeText: fmtSec(time) });
    }
    const raf = st.canvas.requestAnimationFrame ? (fn) => st.canvas.requestAnimationFrame(fn) : (fn) => setTimeout(fn, 33);
    raf(() => this._loop());
  },

  // ------- 预览画布 -------
  _initStage() {
    wx.createSelectorQuery().in(this).select('#stageCanvas').fields({ node: true, size: true }).exec((res) => {
      const info = res && res[0];
      if (!info || !info.node) return;
      const canvas = info.node;
      const ctx = canvas.getContext('2d');
      let dpr = 2;
      try { dpr = (wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()).pixelRatio || 2; } catch (e) { /* noop */ }
      canvas.width = Math.round((info.width || 243) * dpr);
      canvas.height = Math.round((info.height || 432) * dpr);
      const k = canvas.width / W;
      ctx.scale(k, k);
      this._stage = { canvas, ctx, imgs: {} };
      this._paintStage();
    });
  },

  /** 预览用图：已解码就返回，没有就开始加载（加载完自动重画）。 */
  _stageImg(url) {
    const st = this._stage;
    if (!st || !url) return null;
    const hit = st.imgs[url];
    if (hit) return hit.img || null;
    st.imgs[url] = { loading: true };
    this._loadImage(st.canvas, url)
      .then((img) => { st.imgs[url] = { img }; this._paintStage(); })
      .catch(() => { st.imgs[url] = { failed: true }; });
    return null;
  },

  /**
   * 海报上的小程序码：优先用「这首歌」的码（好友长按直接打开这首歌的分享页），
   * 取不到时退回通用码（打开首页）。同一首歌只取一次。
   */
  _codeUrl() {
    const side = this.data.songIndex === 1 ? 1 : 0;
    const key = this.jobId + ':' + side;
    if (this._codeKey === key) return this._codeSrc || '';
    this._codeKey = key;
    this._codeSrc = '';
    this._codeReady = api.createShareCode(this.jobId, side)
      .catch(() => ({ ok: false }))
      .then((r) => {
        if (this._codeKey !== key) return this._codeSrc;
        const song = Boolean(r && r.ok && r.data && r.data.qrPath);
        this._codeSrc = song ? api.assetUrl(r.data.qrPath) : api.assetUrl(MINI_CODE_PATH);
        this.setData({ songCode: song });
        if (this.data.mode === 'poster') this._paintStage();
        return this._codeSrc;
      });
    return '';
  },

  async _codeUrlReady() {
    const now = this._codeUrl();
    if (now) return now;
    try { return (await this._codeReady) || api.assetUrl(MINI_CODE_PATH); } catch (e) { return api.assetUrl(MINI_CODE_PATH); }
  },

  _pictureUrls() {
    if (this.data.photos.length) return this.data.photos.map((p) => p.url);
    return this.data.coverUrl ? [this.data.coverUrl] : [];
  },

  _paintStage(tArg) {
    const st = this._stage;
    if (!st) return;
    const urls = this._pictureUrls();
    const imgOf = (u) => this._stageImg(u);
    let f;
    if (this.data.mode === 'poster') {
      f = this._posterFrame(imgOf(urls[0]), this._stageImg(this._codeUrl()));
    } else {
      f = this._frameAt(tArg == null ? this._clock() : tArg, urls, imgOf);
    }
    this._drawFrame(st.ctx, f);
  },

  /** 时间 t 的一帧：照片轮播 + 切换前叠化 + 当前歌词 + 大字弹入 + 开头 2 秒 AI 角标。 */
  _frameAt(t, urls, imgOf) {
    const D = Number(this.data.durationSec) || 0;
    const count = Math.max(1, urls.length);
    const seg = D > 0 ? D / count : 0;
    const idx = seg > 0 ? Math.min(count - 1, Math.floor(t / seg)) : 0;
    let blendImg = null;
    let alpha = 0;
    if (seg > 0 && idx + 1 < count) {
      const b = (idx + 1) * seg;
      if (t >= b - BLEND_SEC && t < b) { blendImg = imgOf(urls[idx + 1]); alpha = (t - (b - BLEND_SEC)) / BLEND_SEC; }
    }
    const timeline = this.lyricTimeline || [];
    const li = timeline.findIndex((line) => t >= line.start && t < line.end);
    const line = li >= 0 ? timeline[li] : null;
    const next = li >= 0 ? timeline[li + 1] : timeline.find((l) => l.start > t);
    const since = line ? t - line.start : 1;
    return {
      img: imgOf(urls[idx]), blendImg, alpha,
      lyric: line ? line.text : '', next: next ? next.text : '',
      progress: D > 0 ? Math.min(1, t / D) : 0,
      popScale: this.data.tpl === 'pop' && since < 0.22 ? 1 + 0.16 * (1 - since / 0.22) : 1,
      ai: false,
    };
  },

  /** 海报：第 1 张画面 + 副歌第一句 + 右下小程序码；AI 角标常驻。 */
  _posterFrame(img, code) {
    const song = this._song || {};
    const spans = (song.short && song.short.chorusLineSpans) || song.lyricLineSpans || [];
    const first = spans.find((x) => x && String(x.text || '').trim());
    const lyric = first ? String(first.text).trim() : ((this.lyricLines || [])[0] || '');
    return { img, lyric, next: '', progress: -1, popScale: 1, ai: true, poster: true, code };
  },

  _makeLyricTimeline(song, lyrics, hasShort, durationSec) {
    const duration = Number(durationSec);
    if (!Number.isFinite(duration) || duration <= 0) return { lines: [], timing: '' };
    const clipStart = hasShort ? Math.max(0, Number(song && song.short && song.short.startSec) || 0) : 0;
    const source = (hasShort ? song && song.short && song.short.chorusLineSpans : song && song.lyricLineSpans) || [];
    const aligned = source
      .map((line) => ({
        text: String((line && line.text) || '').trim(),
        start: Math.max(0, Number(line && line.start) - clipStart),
        end: Math.min(duration, Number(line && line.end) - clipStart),
      }))
      .filter((line) => line.text && Number.isFinite(line.start) && Number.isFinite(line.end) && line.end > line.start + 0.05);
    if (aligned.length) return { lines: aligned, timing: 'aligned' };

    const fallback = (Array.isArray(lyrics) ? lyrics : []).filter(Boolean);
    if (!fallback.length) return { lines: [], timing: '' };
    const maxLines = 36;
    const sample = fallback.length <= maxLines ? fallback
      : Array.from({ length: maxLines }, (_, i) => fallback[Math.round(i * (fallback.length - 1) / (maxLines - 1))]);
    const songDuration = Math.max(this.fullSec || 0, clipStart + duration);
    const slot = songDuration / sample.length;
    return {
      timing: 'estimated',
      lines: sample.map((text, index) => ({
        text,
        start: Math.max(0, index * slot - clipStart),
        end: Math.min(duration, (index + 1) * slot - clipStart),
      })).filter((line) => line.end > line.start),
    };
  },

  // ------- 署名 -------
  _restoreCreatorProfile() {
    try {
      const saved = wx.getStorageSync(CREATOR_STORAGE_KEY) || {};
      const nickname = cleanNickname(saved.nickname);
      if (nickname) this._applyNickname(nickname);
    } catch (e) { /* 本地资料不可用时保留默认署名 */ }

    if (api.getProfile) {
      api.getProfile().then((r) => {
        const nickname = cleanNickname(r && r.data && r.data.nickname);
        if (r.ok && nickname && !this._editedCreator && !this.data.isRendering) {
          this._applyNickname(nickname);
          try { wx.setStorageSync(CREATOR_STORAGE_KEY, { nickname }); } catch (e) { /* noop */ }
        }
      }).catch(() => {});
    }
  },

  _applyNickname(nickname, input) {
    const name = nickname || '我';
    this.setData({
      nickname,
      nicknameInput: input == null ? nickname : input,
      creatorName: name,
      creatorChars: charsOf(name, 6),
      monogram: Array.from(name)[0] || '我',
      avatarColor: avatarColor(name),
    });
    this._paintStage();
  },

  onNicknameInput(e) {
    if (this.data.isRendering) return;
    this._editedCreator = true;
    const raw = String((e && e.detail && e.detail.value) || '');
    this._applyNickname(cleanNickname(raw), raw);
    this._invalidateVideo();
  },

  async saveCreatorNickname(e) {
    if (this.data.isRendering) return;
    tracker.track('profile_set', { field: 'nickname' });
    const nickname = cleanNickname((e && e.detail && e.detail.value) || this.data.nicknameInput);
    this._applyNickname(nickname);
    if (!nickname) return;
    try { wx.setStorageSync(CREATOR_STORAGE_KEY, { nickname }); } catch (err) { /* noop */ }
    if (api.updateProfile) await api.updateProfile({ nickname }).catch(() => {});
  },

  // ------- 预览播放 -------
  togglePlay() {
    if (!this.audio || this.data.isRendering) return;
    if (this.data.mode === 'poster') return;
    if (this.data.isPlayingPreview) {
      this.audio.pause();
      this.setData({ isPlayingPreview: false });
    } else {
      if (!this.audio.src) this.audio.src = api.audioSrc(this.jobId, this.data.songIndex, this.variant, 'mp3', this.shareToken);
      audioUtil.play(this.audio);
    }
  },

  // ------- 照片 -------
  addPhotos() {
    if (this.data.isRendering) return;
    const room = MAX_PHOTOS - this.data.photos.length;
    if (room <= 0) {
      wx.showToast({ title: `最多 ${MAX_PHOTOS} 张`, icon: 'none' });
      return;
    }
    wx.chooseMedia({
      count: room,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: (res) => {
        const picked = (res.tempFiles || []).map((f) => ({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          url: f.tempFilePath,
        }));
        if (!picked.length || this.data.isRendering) return;
        const wasEmpty = !this.data.photos.length;
        this._setPhotos(this.data.photos.concat(picked).slice(0, MAX_PHOTOS));
        // 第一次选好照片：直接播放预览，让用户马上看到「照片 + 高潮」的效果
        if (wasEmpty && this.audio && !this.data.isPlayingPreview) {
          try { this.audio.seek(0); } catch (e) { /* noop */ }
          audioUtil.play(this.audio);
        }
      },
      fail: () => {},
    });
  },

  removePhoto(e) {
    if (this.data.isRendering) return;
    const id = e.currentTarget.dataset.id;
    this._setPhotos(this.data.photos.filter((p) => p.id !== id));
  },

  /** 点照片 → 设为第 1 张（第 1 张同时作为分享卡片封面）。 */
  makeFirst(e) {
    if (this.data.isRendering) return;
    const id = e.currentTarget.dataset.id;
    const index = this.data.photos.findIndex((p) => p.id === id);
    if (index <= 0) return;
    const photos = this.data.photos.slice();
    const [hit] = photos.splice(index, 1);
    photos.unshift(hit);
    this._setPhotos(photos);
    wx.showToast({ title: '已设为第 1 张', icon: 'none', duration: 800 });
  },

  _setPhotos(photos) {
    this.setData({ photos, coverPhotoUrl: photos[0] ? photos[0].url : '' });
    mvPhotos.set(this.jobId, photos.map((p) => p.url));
    this._invalidateVideo();
    this._rememberCover();
    this._sync();
  },

  /** 第 1 张照片作为分享封面：迁到持久目录，避免临时文件失效后封面变黑。 */
  _rememberCover() {
    const path = this.data.coverPhotoUrl;
    if (!path) { workContext.savePresentation(this.jobId, this.data.songIndex, { coverPhotoUrl: '' }); return; }
    wx.saveFile({
      tempFilePath: path,
      success: (r) => {
        if (this.data.coverPhotoUrl !== path) return;
        const savedPath = r.savedFilePath || path;
        // 同步替换页面里仍指向旧临时地址的照片，否则第 1 张会变黑、导出成黑帧。
        const photos = this.data.photos.map((photo) => (photo.url === path ? { ...photo, url: savedPath } : photo));
        this.setData({ coverPhotoUrl: savedPath, photos });
        mvPhotos.set(this.jobId, photos.map((p) => p.url));
        workContext.savePresentation(this.jobId, this.data.songIndex, { coverPhotoUrl: savedPath });
      },
      fail: () => workContext.savePresentation(this.jobId, this.data.songIndex, { coverPhotoUrl: path }),
    });
  },

  _invalidateVideo() {
    this._videoPath = '';
    if (this.data.videoUrl || this.data.renderError) this.setData({ videoUrl: '', renderError: '', saved: false });
  },

  // ------- 生成 9:16 MP4 -------
  async startSynthesize() {
    if (this.data.isRendering) return false;
    tracker.track('mv_start', { photos: (this.data.photos || []).length });
    if (!this._pictureUrls().length) {
      this.openPhotos();
      return false;
    }
    if (!this.data.durationSec) {
      wx.showToast({ title: '正在读取歌曲时长，请先点画面试听一下', icon: 'none' });
      return false;
    }
    if (!this.jobId) {
      wx.showToast({ title: '作品任务不存在', icon: 'none' });
      return false;
    }
    if (this.data.isPlayingPreview && this.audio) {
      this.audio.pause();
      this.setData({ isPlayingPreview: false });
    }
    this.setData({
      isRendering: true,
      renderProgress: 3,
      renderStep: '正在排版…',
      renderSuccess: false,
      renderError: '',
      videoUrl: '',
      saved: false,
      captionCopied: false,
    });

    try {
      const frames = await this._buildVideoFrames();
      this._thumbPath = frames[0] && frames[0].path;
      this.setData({ renderProgress: 58, renderStep: '正在合成视频…' });

      const fs = wx.getFileSystemManager();
      const videoFrames = frames.map((frame) => ({
        dataUrl: 'data:image/jpeg;base64,' + fs.readFileSync(frame.path, 'base64'),
        durationSec: frame.durationSec,
      }));
      // 朋友打开分享页「听整首歌」时轮播的照片：干净的竖版照片（不带歌词字），失败不影响出视频
      let slides = [];
      try { slides = await this._buildSlides(); } catch (e) { slides = []; }

      // 服务端合成期间进度缓慢前进，避免看起来卡住（不会超过 95%）
      this._renderTimer = setInterval(() => {
        if (this.data.renderProgress < 95) this.setData({ renderProgress: this.data.renderProgress + 1 });
      }, 700);
      const r = await api.renderShareVideo(
        this.jobId, this.data.songIndex, videoFrames, frames.some((frame) => frame.hasLyric), this.variant, slides,
      );
      clearInterval(this._renderTimer);
      this._renderTimer = null;
      if (!r.ok || !r.data || !r.data.videoUrl) throw new Error(r.error || '服务器没有返回视频文件，请稍后重试');

      this.setData({
        isRendering: false,
        renderProgress: 100,
        renderStep: '',
        videoUrl: api.assetUrl(r.data.videoUrl),
        lyricsBurned: !!r.data.lyricsBurned,
      });
      return true;
    } catch (e) {
      if (this._renderTimer) clearInterval(this._renderTimer);
      this._renderTimer = null;
      this.setData({
        isRendering: false,
        renderProgress: 0,
        renderStep: '',
        renderSuccess: false,
        renderError: (e && e.message) || '视频生成失败，请重试',
      });
      wx.showToast({ title: '视频生成失败', icon: 'none' });
      return false;
    }
  },

  // 保存视频：还没合成就先合成，再存相册
  async saveVideo() {
    if (this.data.isRendering) return;
    if (!this.data.videoUrl && !(await this.startSynthesize())) return;
    this.saveVideoToAlbum();
  },

  // 视频号 / 抖音 / 小红书：存相册 + 复制文案，再告诉用户去 App 里选这段视频
  async publishTo(e) {
    const to = (e && e.currentTarget && e.currentTarget.dataset.to) || '';
    if (this.data.isRendering) return;
    if (this.data.mode !== 'video') this.setMode({ currentTarget: { dataset: { mode: 'video' } } });
    if (!this.data.videoUrl && !(await this.startSynthesize())) return;
    tracker.track('share_open', { target: to === '视频号' ? 'channels' : 'douyin_xhs', page: 'mv' });
    const ok = await this.saveVideoToAlbum({ quiet: true });
    if (!ok) return;
    wx.setClipboardData({
      data: this._caption(),
      success: () => {
        this.setData({ captionCopied: true });
        wx.showModal({
          title: '已存到相册，文案已复制',
          content: `打开${to}，选这段视频发布。发布时勾选「内容由 AI 生成」。`,
          showCancel: false,
          confirmText: '好的',
        });
      },
    });
  },

  goDownload() {
    if (this.audio && this.data.isPlayingPreview) this.audio.pause();
    wx.navigateTo({
      url: '/pages/share/share?jobId=' + encodeURIComponent(this.jobId) +
        '&workId=' + encodeURIComponent(this.workId || '') +
        '&side=' + this.data.songIndex + '&variant=full&focus=download',
    });
  },

  // ------- 海报 -------
  async savePoster() {
    if (this._posterBusy || this.data.isRendering) return;
    const urls = this._pictureUrls();
    this._posterBusy = true;
    tracker.track('share_open', { target: 'poster_album', page: 'mv' });
    wx.showLoading({ title: '正在生成海报' });
    try {
      const canvas = await this._canvas();
      const ctx = canvas.getContext('2d');
      const dpr = 2; // 1080×1920
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      ctx.scale(dpr, dpr);
      let img = null;
      if (urls[0]) { try { img = await this._loadImage(canvas, urls[0]); } catch (e) { img = null; } }
      let code = null;
      const codeUrl = await this._codeUrlReady();
      try { code = await this._loadImage(canvas, codeUrl); } catch (e) { code = null; }
      if (!code && codeUrl !== api.assetUrl(MINI_CODE_PATH)) {
        try { code = await this._loadImage(canvas, api.assetUrl(MINI_CODE_PATH)); } catch (e) { code = null; }
      }
      this._drawFrame(ctx, this._posterFrame(img, code));
      const path = await this._export(canvas, 0.92);
      wx.hideLoading();
      wx.saveImageToPhotosAlbum({
        filePath: path,
        success: () => {
          this.setData({ posterSaved: true });
          wx.showToast({ title: '已存到相册', icon: 'success' });
        },
        fail: (err) => this._albumFail(err),
      });
    } catch (e) {
      wx.hideLoading();
      wx.showToast({ title: '海报生成失败，请重试', icon: 'none' });
    } finally {
      this._posterBusy = false;
    }
  },

  _albumFail(err) {
    const msg = (err && err.errMsg) || '';
    if (/auth|deny/i.test(msg)) {
      wx.showModal({
        title: '需要相册权限',
        content: '允许访问相册后才能保存，请在设置里打开。',
        confirmText: '去设置',
        success: (rr) => { if (rr.confirm) wx.openSetting(); },
      });
    } else if (!/cancel/i.test(msg)) {
      wx.showToast({ title: '保存失败，请重试', icon: 'none' });
    }
  },

  closeResult() {
    this.setData({ renderSuccess: false });
  },

  /** 下载一次，保存到相册与转发好友共用同一个本地文件。 */
  _localVideo() {
    if (this._videoPath) return Promise.resolve(this._videoPath);
    const url = this.data.videoUrl;
    return new Promise((resolve, reject) => {
      wx.downloadFile({
        url,
        timeout: 120000,
        success: (res) => {
          if (res.statusCode !== 200 || !res.tempFilePath) { reject(new Error('视频下载失败')); return; }
          this._videoPath = res.tempFilePath;
          resolve(res.tempFilePath);
        },
        fail: () => reject(new Error('视频下载失败')),
      });
    });
  },

  saveVideoToAlbum(opts) {
    const quiet = Boolean(opts && opts.quiet);
    if (!this.data.videoUrl) return Promise.resolve(false);
    tracker.track('share_open', { target: 'video_album', page: 'mv' });
    wx.showLoading({ title: '正在保存' });
    return this._localVideo().then((filePath) => new Promise((resolve) => {
      wx.saveVideoToPhotosAlbum({
        filePath,
        success: () => {
          wx.hideLoading();
          this.setData({ saved: true });
          if (!quiet) wx.showToast({ title: '已存到相册', icon: 'success' });
          resolve(true);
        },
        fail: (err) => {
          wx.hideLoading();
          this._albumFail(err);
          resolve(false);
        },
      });
    })).catch(() => {
      wx.hideLoading();
      wx.showToast({ title: '视频下载失败，请重试', icon: 'none' });
      return false;
    });
  },

  shareVideoToFriend() {
    if (!this.data.videoUrl) return;
    tracker.track('share_open', { target: 'video_friend', page: 'mv' });
    if (typeof wx.shareVideoMessage !== 'function') {
      wx.showModal({
        title: '发给微信好友',
        content: '当前微信版本不支持直接转发视频。请先「保存到相册」，再在聊天里选择这段视频发送。',
        showCancel: false,
      });
      return;
    }
    wx.showLoading({ title: '准备视频' });
    this._localVideo().then((videoPath) => {
      wx.hideLoading();
      wx.shareVideoMessage({
        videoPath,
        thumbPath: this._thumbPath || undefined,
        fail: (err) => {
          if (!/cancel/i.test((err && err.errMsg) || '')) wx.showToast({ title: '转发失败，可先保存到相册再发送', icon: 'none' });
        },
      });
    }).catch(() => {
      wx.hideLoading();
      wx.showToast({ title: '视频下载失败，请重试', icon: 'none' });
    });
  },

  _caption() {
    return `我随口哼了两句，AI 把它写成了一首歌《${this.data.title}》🎵 #哼两句成歌 #AI音乐`;
  },

  copyCaption() {
    wx.setClipboardData({
      data: this._caption(),
      success: () => this.setData({ captionCopied: true }),
    });
  },

  // ------- 画面导出 -------

  /** 切分时间点：照片切换 > 歌词起点 > 过渡帧 > 歌词终点 > 弹入帧 > 进度刻度；超出 72 帧按优先级抽样。 */
  _framePlan(duration, photoCount, timeline, tpl) {
    const D = duration;
    const P = Math.max(1, photoCount);
    const seg = D / P;
    const pts = [];
    const add = (t, kind) => { if (t > 0.06 && t < D - 0.06) pts.push({ t, kind }); };
    for (let i = 1; i < P; i++) {
      const b = i * seg;
      add(b, 'photo');
      if (seg > BLEND_SEC * 2) { add(b - BLEND_SEC, 'blend'); add(b - BLEND_SEC / 2, 'blend'); }
    }
    for (const line of timeline) {
      add(line.start, 'lyric');
      add(line.end, 'lyricEnd');
      if (tpl === 'pop') add(line.start + POP_SEC, 'pop');
    }
    const PRI = { photo: 0, lyric: 1, blend: 2, lyricEnd: 3, pop: 4, tick: 5 };
    // 去重：相距 < 0.06s 的点只保留优先级高的那个
    pts.sort((a, b) => a.t - b.t);
    const merged = [];
    for (const p of pts) {
      const last = merged[merged.length - 1];
      if (last && p.t - last.t < 0.06) { if (PRI[p.kind] < PRI[last.kind]) merged[merged.length - 1] = p; }
      else merged.push(p);
    }
    const budget = MAX_VIDEO_FRAMES - 1;
    let chosen = merged;
    if (merged.length > budget) {
      chosen = [];
      for (let pri = 0; pri <= 5 && chosen.length < budget; pri++) {
        const group = merged.filter((p) => PRI[p.kind] === pri);
        const room = budget - chosen.length;
        if (group.length <= room) chosen = chosen.concat(group);
        else chosen = chosen.concat(Array.from({ length: room }, (_, i) => group[Math.floor(i * group.length / room)]));
      }
    }
    const times = [0].concat(chosen.map((p) => p.t).sort((a, b) => a - b), [D])
      .filter((t, i, arr) => i === 0 || t - arr[i - 1] > 0.001);
    // 预算有余：反复把最长的一段对半切，进度条走得更顺（每段最短 0.8s）
    while (times.length - 1 < MAX_VIDEO_FRAMES) {
      let gi = 0;
      for (let i = 1; i < times.length - 1; i++) if (times[i + 1] - times[i] > times[gi + 1] - times[gi]) gi = i;
      if (times[gi + 1] - times[gi] < 1.6) break;
      times.splice(gi + 1, 0, (times[gi] + times[gi + 1]) / 2);
    }
    return times;
  },

  async _buildVideoFrames() {
    const duration = Number(this.data.durationSec);
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('未获取到歌曲时长，请先试听');
    const tpl = this.data.tpl;
    const urls = this._pictureUrls();
    const timeline = this.lyricTimeline || [];
    const canvas = await this._canvas();
    const ctx = canvas.getContext('2d');
    const dpr = 4 / 3; // 输出 720×1280
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.scale(dpr, dpr);

    // 照片按时间顺序使用：只保留「当前 + 下一张」的解码图，低端机也不会因为 9 张大图占满内存
    const cache = {};
    const imageAt = async (i) => {
      if (!cache[i]) {
        try {
          cache[i] = await this._loadImage(canvas, urls[i]);
        } catch (e) {
          throw new Error(`第 ${i + 1} 张照片读取失败，请删除后从相册重新选择`);
        }
      }
      return cache[i];
    };
    const count = urls.length;

    const times = this._framePlan(duration, count, timeline, tpl);
    const seg = duration / Math.max(1, count);
    const frames = [];
    const total = times.length - 1;
    for (let i = 0; i < total; i++) {
      const a = times[i];
      const b = times[i + 1];
      const at = (a + b) / 2;
      const photoIdx = Math.min(count - 1, Math.floor(at / seg));
      Object.keys(cache).forEach((k) => { if (Number(k) < photoIdx) delete cache[k]; });
      const img = await imageAt(photoIdx);
      // 照片切换前 0.36s 内：叠化到下一张
      let blendImg = null;
      let alpha = 0;
      const boundary = (photoIdx + 1) * seg;
      if (photoIdx + 1 < count && at >= boundary - BLEND_SEC && at < boundary) {
        blendImg = await imageAt(photoIdx + 1);
        alpha = (at - (boundary - BLEND_SEC)) / BLEND_SEC;
      }
      const li = timeline.findIndex((line) => at >= line.start && at < line.end);
      const line = li >= 0 ? timeline[li] : null;
      const next = li >= 0 ? timeline[li + 1] : timeline.find((l) => l.start > at);
      const pop = tpl === 'pop' && line && at - line.start < POP_SEC;
      this._drawFrame(ctx, {
        img, blendImg, alpha,
        lyric: line ? line.text : '', next: next ? next.text : '',
        progress: Math.min(1, b / duration), popScale: pop ? 1.16 : 1, ai: false,
      });
      const path = await this._export(canvas);
      frames.push({ path, durationSec: b - a, hasLyric: Boolean(line) });
      this.setData({
        renderStep: `正在排版 ${i + 1}/${total}`,
        renderProgress: Math.min(55, 5 + Math.round(((i + 1) / total) * 50)),
      });
    }
    return frames;
  },

  /** 作者照片 → 540×960 竖版 JPG（dataURL），给朋友页轮播用；最多 9 张 */
  async _buildSlides() {
    const urls = this._pictureUrls().slice(0, 9);
    if (!urls.length) return [];
    const canvas = await this._canvas();
    const ctx = canvas.getContext('2d');
    const dpr = 540 / W;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(dpr, dpr);
    const fs = wx.getFileSystemManager();
    const out = [];
    for (const url of urls) {
      const img = await this._loadImage(canvas, url);
      ctx.fillStyle = '#0c0e10';
      ctx.fillRect(0, 0, W, H);
      this._drawPhoto(ctx, img);
      const path = await this._export(canvas, 0.72);
      out.push('data:image/jpeg;base64,' + fs.readFileSync(path, 'base64'));
    }
    return out;
  },

  _canvas() {
    return new Promise((resolve, reject) => {
      wx.createSelectorQuery().select('#mvCanvas').fields({ node: true }).exec((res) => {
        const info = res && res[0];
        if (!info || !info.node) reject(new Error('画布初始化失败，请返回后重试'));
        else resolve(info.node);
      });
    });
  },

  _loadImage(canvas, url) {
    // getImageInfo 先把相册 / iCloud / HEIC 解码成 Canvas 可读路径；直接用临时地址在部分 iPhone 上会黑帧。
    return new Promise((resolve, reject) => {
      const load = (src) => {
        const img = canvas.createImage();
        img.onload = () => {
          if (!(img.width > 0) || !(img.height > 0)) reject(new Error('照片读取失败，请删除后从相册重新选择'));
          else resolve(img);
        };
        img.onerror = () => reject(new Error('照片读取失败，请删除后从相册重新选择'));
        img.src = src;
      };
      wx.getImageInfo({ src: url, success: (info) => load(info.path || url), fail: () => load(url) });
    });
  },

  _export(canvas, quality) {
    return new Promise((resolve, reject) => {
      wx.canvasToTempFilePath({
        canvas,
        fileType: 'jpg',
        quality: quality || 0.74,
        success: (r) => resolve(r.tempFilePath),
        fail: () => reject(new Error('画面导出失败，请重试')),
      });
    });
  },

  _drawPhoto(ctx, img) {
    const scale = Math.max(W / img.width, H / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
  },

  _drawFrame(ctx, f) {
    ctx.save();
    ctx.globalAlpha = 1;
    if (f.img) {
      ctx.fillStyle = '#0c0e10';
      ctx.fillRect(0, 0, W, H);
      this._drawPhoto(ctx, f.img);
    } else {
      // 封面还没加载 / 没有封面：用这首歌的专属配色
      const pal = this._pal || { a: '#243b6b', b: '#c0587e' };
      const g = ctx.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, pal.a);
      g.addColorStop(1, pal.b);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    if (f.blendImg && f.alpha > 0) {
      ctx.globalAlpha = f.alpha;
      this._drawPhoto(ctx, f.blendImg);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    const tpl = this.data.tpl;
    if (tpl === 'duo') this._drawDuo(ctx, f);
    else if (tpl === 'side') this._drawSide(ctx, f);
    else if (tpl === 'pop') this._drawPop(ctx, f);
    else this._drawPure(ctx, f);
    this._marks(ctx, f, tpl);
  },

  /**
   * 角落标记：品牌细小半透明水印（右下）；「AI 生成」角标（右上，视频开头 2 秒 / 海报常驻）；
   * 海报右下放小程序码。视频上不写「微信」、不放二维码，避免被其他平台限流。
   */
  _marks(ctx, f, tpl) {
    if (f.ai) {
      const y = tpl === 'duo' || tpl === 'pop' ? 138 : 78;
      ctx.font = '400 15px sans-serif';
      const tw = ctx.measureText('AI 生成').width;
      const w = tw + 20;
      const x = W - 28 - w;
      this._round(ctx, x, y, w, 28, 6, 'rgba(0,0,0,0.32)');
      this._path(ctx, x + 0.75, y + 0.75, w - 1.5, 26.5, 6);
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      this._text(ctx, 'AI 生成', x + 10, y + 14, { size: 15, color: 'rgba(255,255,255,0.92)', baseline: 'middle' });
    }
    if (f.poster) {
      const size = 132;
      const x = W - 28 - size;
      const y = H - 40 - size - 26;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = 16;
      this._round(ctx, x - 8, y - 8, size + 16, size + 16, 16, '#ffffff');
      ctx.restore();
      if (f.code) ctx.drawImage(f.code, x, y, size, size);
      else this._text(ctx, '小程序码', x + size / 2, y + size / 2, { size: 16, color: '#8F8D87', align: 'center', baseline: 'middle' });
      this._text(ctx, '长按识别', x + size / 2, y + size + 20, { size: 15, color: 'rgba(255,255,255,0.88)', align: 'center', baseline: 'middle', shadow: 'rgba(0,0,0,0.7)', blur: 6 });
      this._text(ctx, BRAND, 30, H - 40, { size: 16, weight: 400, color: 'rgba(255,255,255,0.7)', baseline: 'bottom', shadow: 'rgba(0,0,0,0.6)', blur: 4 });
    } else {
      this._text(ctx, BRAND, W - 26, H - 24, { size: 15, weight: 400, color: 'rgba(255,255,255,0.5)', align: 'right', baseline: 'bottom', shadow: 'rgba(0,0,0,0.55)', blur: 4 });
    }
  },

  // 顶部柔和暗角：只护住歌名，不压暗人脸
  _scrimTop(ctx, h, a) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, `rgba(0,0,0,${a})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, h);
  },

  // 海报里歌词下方要留出小程序码的位置
  _lyricMaxW(f) {
    return f.poster ? W - 60 - 180 : W - 96;
  },

  // ---- 版式 1：纯享（照片为主；左上歌名，歌词在画面 72%–80%） ----
  _drawPure(ctx, f) {
    this._scrimTop(ctx, 230, 0.34);
    this._scrim(ctx, 540, [[0, 'rgba(0,0,0,0)'], [0.5, 'rgba(0,0,0,0.34)'], [1, 'rgba(0,0,0,0.58)']]);
    const pill = this._pill(ctx, 30, 72, 'left', true);
    this._text(ctx, this.data.title, 30, pill.bottom + 14, { size: 32, weight: 600, color: 'rgba(255,255,255,0.96)', shadow: 'rgba(0,0,0,0.7)', blur: 10, offY: 2, maxWidth: W - 170, ellipsis: true });
    const center = f.poster ? 30 : W / 2;
    const align = f.poster ? 'left' : 'center';
    const maxW = this._lyricMaxW(f);
    let y = f.poster ? LYRIC_BOTTOM - 40 : LYRIC_BOTTOM;
    if (f.lyric) {
      ctx.font = '700 30px sans-serif';
      const lines = this._wrap(ctx, f.lyric, maxW).slice(0, 2);
      for (let i = lines.length - 1; i >= 0; i--) {
        this._text(ctx, lines[i], center, y, { size: 30, weight: 700, color: '#fff', align, baseline: 'bottom', shadow: 'rgba(0,0,0,0.6)', blur: 12, offY: 2 });
        y -= 30 * 1.36;
      }
    } else {
      this._text(ctx, '··· 音乐旋律中 ···', center, y, { size: 20, color: 'rgba(255,255,255,0.5)', align, baseline: 'bottom' });
    }
    if (f.next && !f.poster) this._text(ctx, f.next, center, LYRIC_BOTTOM + 12, { size: 18, color: 'rgba(255,255,255,0.55)', align, maxWidth: maxW, ellipsis: true, shadow: 'rgba(0,0,0,0.6)', blur: 6 });
    this._bar(ctx, 48, BAR_Y, W - 96, 2, f.progress, 'rgba(255,255,255,0.22)', '#ffffff', 'rgba(255,255,255,0.7)');
  },

  // ---- 版式 2：双排（右上署名；大歌名 + 金色歌词落在画面 64%–80%） ----
  _drawDuo(ctx, f) {
    this._scrimTop(ctx, 180, 0.26);
    this._scrim(ctx, 470, [[0, 'rgba(0,0,0,0)'], [0.5, 'rgba(0,0,0,0.42)'], [1, 'rgba(0,0,0,0.66)']]);
    this._pill(ctx, W - 30, 72, 'right', true);
    const maxW = this._lyricMaxW(f);
    const bottom = f.poster ? LYRIC_BOTTOM - 40 : LYRIC_BOTTOM;
    ctx.font = '500 26px sans-serif';
    const lines = f.lyric ? this._wrap(ctx, f.lyric, maxW).slice(0, 2) : [];
    const lh = 26 * 1.38;
    let y = bottom;
    if (lines.length) {
      for (let i = lines.length - 1; i >= 0; i--) {
        this._text(ctx, lines[i], 36, y, { size: 26, weight: 500, color: '#F3DFA8', baseline: 'bottom', shadow: 'rgba(0,0,0,0.55)', blur: 10 });
        y -= lh;
      }
    } else {
      y -= lh; // 没有歌词的间奏：留空，不写占位字（标题位置保持不动）
    }
    ctx.font = '800 42px sans-serif';
    const titleLines = this._wrap(ctx, `《${this.data.title}》`, maxW + 20).slice(0, 2);
    y -= 12;
    for (let i = titleLines.length - 1; i >= 0; i--) {
      this._text(ctx, titleLines[i], 30, y, { size: 42, weight: 800, color: '#fff', baseline: 'bottom', shadow: 'rgba(0,0,0,0.8)', blur: 16, offY: 3 });
      y -= 42 * 1.22;
    }
    this._bar(ctx, 36, BAR_Y, W - 72, 2, f.progress, 'rgba(255,255,255,0.22)', ['#fcd34d', '#fef3c7'], 'rgba(252,211,77,0.6)');
  },

  // ---- 版式 3：竖排（左侧竖排署名与歌名；歌词竖排在右上，避开人脸和平台按钮） ----
  _drawSide(ctx, f) {
    // 左右两侧各一道窄暗角，只护住竖排文字
    const gl = ctx.createLinearGradient(0, 0, 150, 0);
    gl.addColorStop(0, 'rgba(0,0,0,0.38)');
    gl.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gl;
    ctx.fillRect(0, 0, 150, H);
    const gr = ctx.createLinearGradient(W, 0, W - 170, 0);
    gr.addColorStop(0, 'rgba(0,0,0,0.34)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gr;
    ctx.fillRect(W - 170, 60, 170, 400);

    const cx = 66;
    let y = 86;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(cx, y + 20, 20, 0, Math.PI * 2);
    ctx.fillStyle = this.data.avatarColor;
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(cx, y + 20, 21, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    this._text(ctx, this.data.monogram, cx, y + 20, { size: 19, weight: 700, color: '#fff', align: 'center', baseline: 'middle' });
    y += 40 + 10;
    y = this._vtext(ctx, this.data.creatorChars, cx, y, 16, 20, '#fff', 600);
    y += 8;
    y = this._vtext(ctx, ['创', '作', '者'], cx, y, 13, 16, '#fcd34d', 600);
    y += 14;
    const g = ctx.createLinearGradient(0, y, 0, y + 44);
    g.addColorStop(0, 'rgba(255,255,255,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - 0.75, y, 1.5, 44);
    y += 44 + 18;
    this._vtext(ctx, this.data.titleChars, cx, y, 34, 44, '#fff', 800);

    // 竖向进度条（左下）
    if (f.progress >= 0) {
      const trackTop = 690;
      this._round(ctx, cx - 2.5, trackTop, 5, 84, 2.5, 'rgba(255,255,255,0.22)');
      const fillH = Math.max(0, Math.min(84, 84 * f.progress));
      if (fillH > 0) {
        ctx.save();
        ctx.shadowColor = 'rgba(251,191,36,0.8)';
        ctx.shadowBlur = 10;
        this._round(ctx, cx - 2.5, trackTop + 84 - fillH, 5, fillH, 2.5, '#fbbf24');
        ctx.restore();
      }
    }

    // 竖排歌词：右上，从右往左排；每列最多 9 字（不进入抖音右侧按钮区）
    const top = 112;
    const colX = W - 54;
    if (f.lyric) {
      ctx.beginPath();
      ctx.arc(colX, top - 18, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#fbbf24';
      ctx.fill();
      const cols = this._vcols(f.lyric, 9).slice(0, 3);
      cols.forEach((col, i) => this._vtext(ctx, col, colX - i * 40, top, 28, 33, '#fff', 700));
      if (f.next && cols.length < 3) {
        const nx = colX - cols.length * 40 - 6;
        this._vcols(f.next, 11).slice(0, 1).forEach((col) => {
          col.forEach((ch, i) => this._text(ctx, ch, nx, top + i * 26 + 13, { size: 19, color: 'rgba(255,255,255,0.6)', align: 'center', baseline: 'middle', shadow: 'rgba(0,0,0,0.8)', blur: 8 }));
        });
      }
    } else {
      this._vtext(ctx, ['·', '·', '·'], colX, top, 22, 26, 'rgba(255,255,255,0.5)', 400);
    }
  },

  /** 竖排分列：去掉标点（竖排里用空一格代替），按每列 max 字切。 */
  _vcols(text, max) {
    const chars = Array.from(String(text || '').replace(/[，。、,.!！?？；;：:“”"']/g, ' ').replace(/\s+/g, ' ').trim());
    const cols = [];
    let cur = [];
    chars.forEach((ch) => {
      if (ch === ' ') { if (cur.length && cur.length < max) cur.push(' '); return; }
      if (cur.length >= max) { cols.push(cur); cur = []; }
      cur.push(ch);
    });
    if (cur.length) cols.push(cur);
    return cols.map((c) => { while (c.length && c[c.length - 1] === ' ') c.pop(); return c; });
  },

  // ---- 版式 4：大字（顶部歌名 + 署名；大字在画面 55%–80%，不压人脸） ----
  _drawPop(ctx, f) {
    this._scrimTop(ctx, 200, 0.3);
    const title = `《${cleanTitleOf(this.data.title)}》`;
    const pill = this._pill(ctx, W - 30, 72, 'right', false);
    this._text(ctx, title, 30, 72 + 21, { size: 34, weight: 900, color: '#fff', baseline: 'middle', shadow: 'rgba(0,0,0,0.9)', blur: 16, offY: 3, maxWidth: pill.left - 16 - 30, ellipsis: true });
    const chunks = popChunksOf(f.lyric);
    const midY = f.poster ? 600 : 640;
    if (chunks.length) {
      const heights = chunks.map((c) => c.fs * POP_LH[c.size]);
      const total = heights.reduce((s2, h) => s2 + h, 0) + 9 * (chunks.length - 1);
      let y = midY - total / 2;
      ctx.save();
      if (f.popScale !== 1) {
        ctx.translate(W / 2, midY);
        ctx.scale(f.popScale, f.popScale);
        ctx.translate(-W / 2, -midY);
      }
      chunks.forEach((c, i) => {
        const cy = y + heights[i] / 2;
        this._text(ctx, c.text, W / 2, cy, { size: c.fs, weight: 900, color: POP_COLOR[c.color], align: 'center', baseline: 'middle', shadow: POP_GLOW[c.color], blur: c.size === 'giant' ? 24 : 18 });
        this._text(ctx, c.text, W / 2, cy, { size: c.fs, weight: 900, color: POP_COLOR[c.color], align: 'center', baseline: 'middle', shadow: 'rgba(0,0,0,0.85)', blur: 12, offY: 3 });
        y += heights[i] + 9;
      });
      ctx.restore();
    }
    const bw = 300;
    this._bar(ctx, (W - bw) / 2, BAR_Y, bw, 4, f.progress, 'rgba(255,255,255,0.22)', ['#facc15', '#fcd34d', '#ef4444'], 'rgba(250,204,21,0.8)');
  },

  // ---- 绘图小工具 ----
  _text(ctx, text, x, y, o) {
    const opt = o || {};
    ctx.save();
    ctx.font = `${opt.weight || 400} ${opt.size || 20}px ${opt.font || 'sans-serif'}`;
    ctx.fillStyle = opt.color || '#fff';
    ctx.textAlign = opt.align || 'left';
    ctx.textBaseline = opt.baseline || 'top';
    if (opt.shadow) {
      ctx.shadowColor = opt.shadow;
      ctx.shadowBlur = opt.blur || 0;
      ctx.shadowOffsetY = opt.offY || 0;
    }
    let s = String(text || '');
    if (opt.maxWidth && opt.ellipsis && ctx.measureText(s).width > opt.maxWidth) {
      while (s.length > 1 && ctx.measureText(s + '…').width > opt.maxWidth) s = s.slice(0, -1);
      s += '…';
    }
    if (opt.maxWidth && !opt.ellipsis) ctx.fillText(s, x, y, opt.maxWidth);
    else ctx.fillText(s, x, y);
    ctx.restore();
  },

  _vtext(ctx, chars, cx, y, size, step, color, weight) {
    (chars || []).forEach((ch, i) => {
      this._text(ctx, ch, cx, y + i * step + step / 2, { size, weight, color, align: 'center', baseline: 'middle', shadow: 'rgba(0,0,0,0.95)', blur: 12, offY: 2 });
    });
    return y + (chars || []).length * step;
  },

  _scrim(ctx, top, stops) {
    const g = ctx.createLinearGradient(0, top, 0, H);
    stops.forEach(([p, c]) => g.addColorStop(p, c));
    ctx.fillStyle = g;
    ctx.fillRect(0, top, W, H - top);
  },

  _bar(ctx, x, y, w, h, progress, track, fill, glow) {
    if (progress < 0) return;
    this._round(ctx, x, y, w, h, h / 2, track);
    const fw = Math.max(0, Math.min(w, w * progress));
    if (fw <= 0) return;
    let style = fill;
    if (Array.isArray(fill)) {
      const g = ctx.createLinearGradient(x, 0, x + w, 0);
      fill.forEach((c, i) => g.addColorStop(i / (fill.length - 1), c));
      style = g;
    }
    ctx.save();
    if (glow) { ctx.shadowColor = glow; ctx.shadowBlur = 12; }
    this._round(ctx, x, y, fw, h, h / 2, style);
    ctx.restore();
  },

  _path(ctx, x, y, w, h, r) {
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.arcTo(x + w, y, x + w, y + rr, rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    ctx.lineTo(x + rr, y + h);
    ctx.arcTo(x, y + h, x, y + h - rr, rr);
    ctx.lineTo(x, y + rr);
    ctx.arcTo(x, y, x + rr, y, rr);
    ctx.closePath();
  },

  _round(ctx, x, y, w, h, r, fill) {
    this._path(ctx, x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
  },

  _roundRight(ctx, x, y, w, h, r, fill) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x, y + h);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  },

  /** 创作者胶囊：头像字 + 名字（+ · 创作者）。返回 { left, bottom }。 */
  _pill(ctx, x, y, align, withRole) {
    const name = this.data.creatorName;
    ctx.font = '500 18px sans-serif';
    let nameText = name;
    const maxName = withRole ? 220 : 135;
    while (nameText.length > 1 && ctx.measureText(nameText).width > maxName) nameText = nameText.slice(0, -1);
    if (nameText !== name) nameText += '…';
    const nameW = ctx.measureText(nameText).width;
    ctx.font = '500 16.5px sans-serif';
    const roleW = withRole ? ctx.measureText('创作者').width : 0;
    ctx.font = '400 15px sans-serif';
    const dotW = withRole ? ctx.measureText('·').width : 0;
    const h = withRole ? 48 : 42;
    const av = 30;
    const padX = withRole ? 18 : 15;
    const w = padX + av + 12 + nameW + (withRole ? 12 + dotW + 12 + roleW : 0) + padX;
    const left = align === 'right' ? x - w : x;
    this._round(ctx, left, y, w, h, h / 2, 'rgba(0,0,0,0.42)');
    this._path(ctx, left + 0.75, y + 0.75, w - 1.5, h - 1.5, h / 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    const cy = y + h / 2;
    ctx.beginPath();
    ctx.arc(left + padX + av / 2, cy, av / 2, 0, Math.PI * 2);
    ctx.fillStyle = this.data.avatarColor;
    ctx.fill();
    this._text(ctx, this.data.monogram, left + padX + av / 2, cy, { size: 15, weight: 700, color: '#fff', align: 'center', baseline: 'middle' });
    let tx = left + padX + av + 12;
    this._text(ctx, nameText, tx, cy, { size: 18, weight: 500, color: 'rgba(255,255,255,0.95)', baseline: 'middle' });
    if (withRole) {
      tx += nameW + 12;
      this._text(ctx, '·', tx, cy, { size: 15, color: 'rgba(255,255,255,0.4)', baseline: 'middle' });
      tx += dotW + 12;
      this._text(ctx, '创作者', tx, cy, { size: 16.5, weight: 500, color: '#fcd34d', baseline: 'middle' });
    }
    return { left, bottom: y + h };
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
});
