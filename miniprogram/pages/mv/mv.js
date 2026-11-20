const api = require('../../utils/api.js');
const fmt = require('../../utils/format.js');
const audioUtil = require('../../utils/audio.js');
const workContext = require('../../utils/workContext.js');
const shareCover = require('../../utils/shareCover.js');

const BRAND = 'hum2.cn';
const AI_TEXT = 'AI 生成';
const NICK = '';
const CREATOR_STORAGE_KEY = 'hum2_creator_profile_v1';
const MAX_PHOTOS = 10;
const MAX_VIDEO_FRAMES = 72;
const WAVE = [25, 60, 95, 45, 80, 100, 70, 40, 85, 60, 90, 30, 75, 95, 50, 65, 40];

function fmtSec(s) {
  s = Math.max(0, Math.round(s || 0));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${m}:${sec < 10 ? '0' : ''}${sec}`;
}

function cleanNickname(value) {
  return String(value || '')
    .replace(/^@+/, '')
    .replace(/[\r\n\t]/g, ' ')
    .trim()
    .slice(0, 24);
}

Page({
  data: {
    jobId: '',
    workId: '',
    songIndex: 0,
    sideLabel: 'A SIDE',
    title: '未命名',
    styleName: 'AI 定制',
    inputDescription: '你的哼唱',
    brand: BRAND,
    nickname: NICK,
    nicknameInput: '',
    creatorSynced: false,
    mvMode: 'custom_photo',
    stageView: 'video',
    photos: [],
    coverPhotoId: '',
    coverPhotoUrl: '',
    isPlayingPreview: false,
    variant: 'short',
    hasShort: false,
    hasFull: false,
    durationSec: 0,
    durSecText: '',
    lyricTiming: '',
    curSecText: '0:00',
    progress: 0,
    activePhotoIdx: -1,
    stagePhotoUrl: '',
    prevLyric: '…',
    activeLyric: '',
    nextLyric: '…',
    wave: WAVE,
    isRendering: false,
    renderProgress: 0,
    renderSuccess: false,
    renderError: '',
    videoUrl: '',
    lyricsBurned: false,
    coverMsg: '',
    limitHint: '',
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
    this.setData({ jobId, workId, songIndex, sideLabel: songIndex === 0 ? 'A SIDE' : 'B SIDE' });
    this._restoreCreatorProfile();
    this.audio = audioUtil.createInnerAudioContext({
      onEnded: () => this.setData({ isPlayingPreview: false }),
      onError: () => {
        this.setData({ isPlayingPreview: false });
        wx.showToast({ title: '播放失败，请打开媒体音量', icon: 'none' });
      },
      onPlay: () => this.setData({ isPlayingPreview: true }),
      onPause: () => this.setData({ isPlayingPreview: false }),
      onStop: () => this.setData({ isPlayingPreview: false }),
      onTimeUpdate: () => {
        if (!this.data.durationSec && this.audio && this.audio.duration > 0 && this.audio.duration <= 900) {
          const durationSec = Number(this.audio.duration);
          const timeline = this._makeLyricTimeline(this._song, this.lyricLines, this.data.variant === 'short', durationSec);
          this.lyricTimeline = timeline.lines;
          this.setData({ durationSec, durSecText: fmtSec(durationSec), lyricTiming: timeline.timing });
        }
        this.setData({ curSecText: fmtSec(this.audio.currentTime) });
        this._sync();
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
    this.setData({ isPlayingPreview: false });
  },

  onShareAppMessage() {
    const result = {
      title: `《${this.data.title}》`,
      path: `/pages/share/share?jobId=${encodeURIComponent(this.jobId)}&side=${this.data.songIndex}&variant=full` +
        (this.shareToken ? '&shareToken=' + encodeURIComponent(this.shareToken) : ''),
    };
    const cover = shareCover.resolve(this.jobId, this.data.songIndex, this._song);
    if (cover) result.imageUrl = cover;
    return result;
  },

  async _load() {
    const r = await api.getTask(this.jobId);
    if (r.ok) {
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
      const saved = workContext.presentation(this.jobId, index);
      const title = song.title || job.aiTitle || job.title || '未命名';
      this.fullSec = Number(song.durationSec || song.duration || job.fullDuration) || 0;
      const hasShort = Boolean(song.shortAvailable || song.short?.audioUrl);
      const styleName = job.styleName || song.styleName || 'AI 定制';
      const inputDescription = job.inputDescription || job.prompt || '你的哼唱';
      this.lyricLines = workContext.lyricLines(song, job);
      this.setData({
        title,
        coverPhotoUrl: saved.coverPhotoUrl || this.data.coverPhotoUrl,
        stagePhotoUrl: saved.coverPhotoUrl || this.data.stagePhotoUrl,
        styleName,
        inputDescription,
        songIndex: index,
        sideLabel: index === 0 ? 'A SIDE' : 'B SIDE',
        hasShort,
        hasFull: Boolean(song.audioUrl && this.fullSec > 0 && this.fullSec <= 900),
        activeLyric: this.lyricLines[0] || title,
      });
      this._setVideoVariant(hasShort ? 'short' : 'full');
    } else {
      this.setData({ renderError: r.error || '歌曲暂时无法加载' });
    }
  },

  chooseVideoVariant(e) {
    if (this.data.isRendering) return;
    const variant = e.currentTarget.dataset.variant;
    if (variant === this.data.variant) return;
    this._setVideoVariant(variant);
  },

  _setVideoVariant(variant) {
    if (variant === 'short' ? !this.data.hasShort : !this.data.hasFull) return;
    this.audio?.stop();
    this.variant = variant;
    const durationSec = variant === 'short' ? Math.max(0, Number(this._song.short?.durationSec) || 0) : this.fullSec;
    const { lines, timing } = durationSec > 0 ? this._makeLyricTimeline(this._song, this.lyricLines, variant === 'short', durationSec) : { lines: [], timing: '' };
    this.lyricTimeline = lines;
    this.setData({
      variant,
      durationSec,
      durSecText: durationSec > 0 ? fmtSec(durationSec) : '时长待获取',
      curSecText: '0:00',
      progress: 0,
      isPlayingPreview: false,
      renderSuccess: false,
      videoUrl: '',
      renderError: '',
      lyricTiming: timing,
    });
    if (this.audio) this.audio.src = api.audioSrc(this.jobId, this.data.songIndex, variant, 'mp3', this.shareToken);
    this._sync(0);
  },

  _sync(t = this.audio?.currentTime || 0) {
    const d = this.data.durationSec || 1;
    const progress = Math.min(100, Math.max(0, (t / d) * 100));
    const photos = this.data.photos;
    const activePhotoIdx =
      photos.length > 0 ? Math.min(photos.length - 1, Math.floor((t / d) * photos.length)) : -1;
    const stagePhotoUrl =
      activePhotoIdx >= 0 ? photos[activePhotoIdx].url : this.data.coverPhotoUrl || '';
    const timeline = this.lyricTimeline || [];
    const idx = timeline.findIndex((line) => t >= line.start && t < line.end);
    const prevLyric = timeline[idx - 1]?.text || '…';
    const activeLyric = timeline[idx]?.text || this.data.title;
    const nextLyric = (idx >= 0 ? timeline[idx + 1] : timeline.find((line) => line.start > t))?.text || '…';
    this.setData({
      progress,
      activePhotoIdx,
      stagePhotoUrl,
      prevLyric,
      activeLyric,
      nextLyric,
    });
  },

  _makeLyricTimeline(song, lyrics, hasShort, durationSec) {
    const duration = Number(durationSec);
    if (!Number.isFinite(duration) || duration <= 0) return { lines: [], timing: '' };
    const clipStart = hasShort ? Math.max(0, Number(song?.short?.startSec) || 0) : 0;
    const source = (hasShort ? song?.short?.chorusLineSpans : song?.lyricLineSpans) || [];
    const aligned = source
      .map((line) => ({
        text: String(line?.text || '').trim(),
        start: Math.max(0, Number(line?.start) - clipStart),
        end: Math.min(duration, Number(line?.end) - clipStart),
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

  _restoreCreatorProfile() {
    try {
      const saved = wx.getStorageSync(CREATOR_STORAGE_KEY) || {};
      const nickname = cleanNickname(saved.nickname);
      if (nickname) {
        this.setData({ nickname, nicknameInput: nickname, creatorSynced: true });
      }
    } catch (e) { /* 本地资料不可用时保留默认署名 */ }

    if (api.getProfile) {
      api.getProfile().then((r) => {
        const nickname = cleanNickname(r?.data?.nickname);
        if (r.ok && nickname && !this._editedCreator && !this.data.isRendering) {
          this.setData({ nickname, nicknameInput: nickname, creatorSynced: true });
          try { wx.setStorageSync(CREATOR_STORAGE_KEY, { nickname }); } catch (e) { /* noop */ }
        }
      }).catch(() => {});
    }
  },

  onNicknameInput(e) {
    if (this.data.isRendering) return;
    this._editedCreator = true;
    const nickname = cleanNickname(e?.detail?.value);
    this.setData({
      nickname: nickname || NICK,
      nicknameInput: nickname,
      creatorSynced: Boolean(nickname),
      renderSuccess: false,
      videoUrl: '',
    });
  },

  _rememberCover() {
    const path = this.data.coverPhotoUrl;
    if (!path) { workContext.savePresentation(this.jobId, this.data.songIndex, { coverPhotoUrl: '' }); return; }
    wx.saveFile({ tempFilePath: path, success: (r) => {
      if (this.data.coverPhotoUrl !== path) return;
      const savedPath = r.savedFilePath || path;
      // wx.saveFile 会把相册临时文件迁到持久目录。此前只记住了新地址，却仍让
      // 第一张照片和预览继续引用已失效的临时地址，因此第一张会立刻变黑，导出时
      // 也会被当成黑帧。把所有仍指向旧地址的页面状态一起原子替换。
      const photos = this.data.photos.map((photo) => photo.url === path ? { ...photo, url: savedPath } : photo);
      const patch = { coverPhotoUrl: savedPath, photos };
      if (this.data.stagePhotoUrl === path || this.data.coverPhotoId === photos.find((photo) => photo.url === savedPath)?.id) {
        patch.stagePhotoUrl = savedPath;
      }
      this.setData(patch);
      workContext.savePresentation(this.jobId, this.data.songIndex, { coverPhotoUrl: savedPath });
    }, fail: () => workContext.savePresentation(this.jobId, this.data.songIndex, { coverPhotoUrl: path }) });
  },

  async saveCreatorNickname(e) {
    if (this.data.isRendering) return;
    const nickname = cleanNickname(e?.detail?.value || this.data.nicknameInput);
    if (!nickname) {
      this.setData({ nickname: NICK, nicknameInput: '', creatorSynced: false });
      return;
    }
    this.setData({ nickname, nicknameInput: nickname, creatorSynced: true });
    try { wx.setStorageSync(CREATOR_STORAGE_KEY, { nickname }); } catch (err) { /* noop */ }
    if (api.updateProfile) await api.updateProfile({ nickname }).catch(() => {});
  },

  // ------- 模式 / 舞台 -------
  setPhotoMode() {
    this.setData({ mvMode: 'custom_photo' });
  },
  setHardwareMode() {
    this.setData({ mvMode: 'hardware_screen' });
  },
  setVideoStage() {
    this.setData({ stageView: 'video' });
  },
  setCoverStage() {
    this.setData({ stageView: 'cover' });
  },

  // ------- 预览播放 -------
  togglePlay() {
    if (!this.audio || this.data.isRendering) return;
    if (this.data.isPlayingPreview) {
      this.audio.pause();
      this.setData({ isPlayingPreview: false });
    } else {
      if (!this.audio.src) this.audio.src = api.audioSrc(this.jobId, this.data.songIndex, this.variant, 'mp3', this.shareToken);
      audioUtil.play(this.audio);
    }
  },

  // ------- 相册照片 -------
  addPhotos() {
    if (this.data.isRendering) return;
    const room = MAX_PHOTOS - this.data.photos.length;
    if (room <= 0) {
      this.setData({ limitHint: `最多 ${MAX_PHOTOS} 张，已达上限` });
      return;
    }
    wx.chooseMedia({
      count: room,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: (res) => {
        const picked = (res.tempFiles || []).map((f) => ({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          url: f.tempFilePath,
        }));
        if (!picked.length || this.data.isRendering) return;
        const merged = this.data.photos.concat(picked).slice(0, MAX_PHOTOS);
        const coverPhotoId = this.data.coverPhotoId || merged[0].id;
        const coverPhotoUrl = this.data.coverPhotoUrl || merged[0].url;
        this.setData({ photos: merged, coverPhotoId, coverPhotoUrl, limitHint: '', renderSuccess: false, videoUrl: '' });
        this._rememberCover();
        this._sync();
      },
      fail: () => {},
    });
  },

  removePhoto(e) {
    if (this.data.isRendering) return;
    const id = e.currentTarget.dataset.id;
    const merged = this.data.photos.filter((p) => p.id !== id);
    const coverPhotoId = this.data.coverPhotoId === id ? merged[0] ? merged[0].id : '' : this.data.coverPhotoId;
    const coverPhotoUrl = coverPhotoId ? merged.find((p) => p.id === coverPhotoId).url : '';
    this.setData({ photos: merged, coverPhotoId, coverPhotoUrl, renderSuccess: false, videoUrl: '' });
    this._rememberCover();
    this._sync();
  },

  pickCover(e) {
    if (this.data.isRendering) return;
    const id = e.currentTarget.dataset.id;
    const photo = this.data.photos.find((p) => p.id === id);
    this.setData({ coverPhotoId: id, coverPhotoUrl: photo ? photo.url : '' });
    this._rememberCover();
  },

  // ------- 真实生成 9:16 MP4 -------
  // 手机端先按「照片变化 + 歌词时间轴」切成多张画面，再由服务端 FFmpeg 精确按时长拼接。
  // 中文歌词由微信 Canvas 使用手机中文字库绘制，彻底避开服务器缺中文字库造成的方框字。
  async startSynthesize() {
    if (this.data.isRendering) return;
    if (!this.data.durationSec) {
      wx.showToast({ title: '请先试听以获取时长', icon: 'none' });
      return;
    }
    if (this.data.mvMode === 'custom_photo' && !this.data.photos.length) {
      this.addPhotos();
      return;
    }
    if (this.data.isPlayingPreview && this.audio) {
      this.audio.pause();
      this.setData({ isPlayingPreview: false });
    }
    if (!this.jobId) {
      wx.showToast({ title: '作品任务不存在', icon: 'none' });
      return;
    }
    this.setData({
      isRendering: true,
      renderProgress: 20,
      renderSuccess: false,
      renderError: '',
      videoUrl: '',
    });

    try {
      // 第1阶段：根据照片切换点与歌词时间点，生成同步画面序列。
      const frames = await this._buildVideoFrames();
      this.setData({ renderProgress: 48 });

      const fs = wx.getFileSystemManager();
      const videoFrames = frames.map((frame) => ({
        dataUrl: 'data:image/jpeg;base64,' + fs.readFileSync(frame.path, 'base64'),
        durationSec: frame.durationSec,
      }));

      // 第2阶段：服务端 FFmpeg + 当前高光音频 + 多张同步画面 → 真 MP4。
      const r = await api.renderShareVideo(
        this.jobId, this.data.songIndex, videoFrames, frames.some((frame) => frame.hasLyric), this.variant,
      );
      if (!r.ok || !r.data || !r.data.videoUrl) {
        throw new Error(r.error || '服务器未返回视频文件');
      }

      const videoUrl = api.assetUrl(r.data.videoUrl);
      this.setData({
        isRendering: false,
        renderProgress: 100,
        renderSuccess: true,
        videoUrl,
        lyricsBurned: !!r.data.lyricsBurned,
      });
      wx.showToast({ title: '9:16 视频已生成', icon: 'success' });
    } catch (e) {
      const msg = (e && e.message) || '视频生成失败';
      this.setData({
        isRendering: false,
        renderProgress: 0,
        renderSuccess: false,
        renderError: msg,
      });
      wx.showToast({ title: '视频生成失败', icon: 'none' });
    }
  },

  saveVideoToAlbum() {
    const url = this.data.videoUrl;
    if (!url) {
      wx.showToast({ title: '请先生成视频', icon: 'none' });
      return;
    }

    wx.showLoading({ title: '下载视频中' });
    wx.downloadFile({
      url,
      timeout: 120000,
      success: (res) => {
        wx.hideLoading();
        if (res.statusCode !== 200 || !res.tempFilePath) {
          wx.showToast({ title: '视频下载失败', icon: 'none' });
          return;
        }
        wx.saveVideoToPhotosAlbum({
          filePath: res.tempFilePath,
          success: () => {
            wx.showModal({
              title: '视频已保存到相册',
              content: '可在微信朋友圈、抖音或小红书里从相册选用这段视频。',
              showCancel: false,
            });
          },
          fail: (err) => {
            const msg = (err && err.errMsg) || '';
            if (/auth|deny/i.test(msg)) {
              wx.showModal({
                title: '需要相册权限',
                content: '保存视频需要允许访问相册，请在设置中开启后重试。',
                confirmText: '去设置',
                success: (rr) => { if (rr.confirm) wx.openSetting(); },
              });
            } else if (!/cancel/i.test(msg)) {
              wx.showToast({ title: '保存视频失败', icon: 'none' });
            }
          },
        });
      },
      fail: () => {
        wx.hideLoading();
        wx.showToast({ title: '视频下载失败', icon: 'none' });
      },
    });
  },

  // ------- 封面 / 视频时间片 canvas 导出 -------
  _buildCover() {
    return this._buildFrame(this.data.coverPhotoUrl || '', '', 'png');
  },

  async _buildVideoFrames() {
    const duration = Number(this.data.durationSec);
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('未获取到歌曲时长，请先试听');
    const photos = this.data.photos.length ? this.data.photos.map((photo) => photo.url) : [this.data.coverPhotoUrl || ''];
    const timeline = this.lyricTimeline || [];
    const photoPoints = Array.from({ length: photos.length + 1 }, (_, i) => duration * i / photos.length);
    const lyricPoints = [...new Set(timeline.flatMap(({ start, end }) => [start, end]))]
      .filter((point) => point > 0 && point < duration && !photoPoints.includes(point))
      .sort((a, b) => a - b);
    const slots = MAX_VIDEO_FRAMES - photos.length;
    const selected = lyricPoints.length <= slots ? lyricPoints :
      Array.from({ length: slots }, (_, i) => lyricPoints[Math.floor(i * lyricPoints.length / slots)]);
    const points = photoPoints.concat(selected).sort((a, b) => a - b);

    const frames = [];
    for (let i = 0; i < points.length - 1; i++) {
      const start = points[i];
      const end = points[i + 1];
      if (end - start < 0.001) continue;
      const at = (start + end) / 2;
      const photoIndex = Math.min(photos.length - 1, Math.floor((at / duration) * photos.length));
      const lyric = timeline.find((line) => at >= line.start && at < line.end)?.text || '';
      const path = await this._buildFrame(photos[photoIndex], lyric, 'jpg');
      frames.push({ path, durationSec: end - start, hasLyric: Boolean(lyric) });
      this.setData({ renderProgress: Math.min(44, 20 + Math.round(((i + 1) / (points.length - 1)) * 24)) });
    }
    if (!frames.length) {
      frames.push({ path: await this._buildFrame(photos[0], '', 'jpg'), durationSec: duration });
    }
    return frames;
  },

  _buildFrame(photoUrl = '', lyricText = '', fileType = 'jpg') {
    return new Promise((resolve, reject) => {
      const q = wx.createSelectorQuery();
      q.select('#mvCanvas')
        .fields({ node: true })
        .exec((res) => {
          const info = res && res[0];
          if (!info || !info.node) return reject(new Error('canvas not found'));
          const canvas = info.node;
          const ctx = canvas.getContext('2d');
          const dpr = fileType === 'jpg' ? 4 / 3 : 2;
          const W = 540;
          const H = 960;
          canvas.width = W * dpr;
          canvas.height = H * dpr;
          ctx.scale(dpr, dpr);
          const draw = (hasPhoto = false) => {
            if (!hasPhoto) {
              const g = ctx.createLinearGradient(0, 0, 0, H);
              g.addColorStop(0, '#15181a');
              g.addColorStop(1, '#0c0e10');
              ctx.fillStyle = g;
              ctx.fillRect(0, 0, W, H);
            }

            const pad = 48;
            ctx.textBaseline = 'top';
            ctx.fillStyle = 'rgba(255,255,255,0.82)';
            ctx.font = '600 18px sans-serif';
            ctx.fillText(`♪ ${BRAND}`, pad, 56);

            // 用户确认原稿文字偏大：网址、歌名、创作者统一缩为原来的约 70%。
            const titleSize = 50;
            const lineH = Math.round(titleSize * 1.18);
            const producerSize = 21;
            const aiSize = 16;
            ctx.font = `900 ${titleSize}px sans-serif`;
            const lines = this._wrap(ctx, this.data.title, W - pad * 2).slice(0, 3);
            const blockH = lines.length * lineH + 24 + (this.data.nickname ? producerSize + 14 : 0) + aiSize;
            let y = H - pad - blockH;

            ctx.fillStyle = '#FFFFFF';
            ctx.font = `900 ${titleSize}px sans-serif`;
            ctx.shadowColor = 'rgba(0,0,0,0.85)';
            ctx.shadowBlur = 24;
            ctx.shadowOffsetY = 6;
            for (const ln of lines) {
              ctx.fillText(ln, pad, y);
              y += lineH;
            }
            ctx.shadowColor = 'transparent';
            ctx.shadowBlur = 0;
            ctx.shadowOffsetY = 0;

            y += 24;
            ctx.fillStyle = 'rgba(255,255,255,0.96)';
            ctx.font = `700 ${producerSize}px sans-serif`;
            if (this.data.nickname) {
              ctx.fillText(`创作者 · @${this.data.nickname}`, pad, y);
              y += producerSize + 14;
            }
            ctx.fillStyle = 'rgba(255,255,255,0.72)';
            ctx.font = `600 ${aiSize}px sans-serif`;
            ctx.fillText(AI_TEXT, pad, y);

            if (lyricText) {
              const lyricSize = 29;
              ctx.save();
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.font = `800 ${lyricSize}px sans-serif`;
              ctx.fillStyle = '#FFFFFF';
              ctx.shadowColor = 'rgba(0,0,0,0.95)';
              ctx.shadowBlur = 16;
              ctx.shadowOffsetY = 3;
              const lyricLines = this._wrap(ctx, lyricText, W - 96).slice(0, 2);
              const firstY = Math.round(H * 0.70 - ((lyricLines.length - 1) * lyricSize * 0.65));
              lyricLines.forEach((line, index) => ctx.fillText(line, W / 2, firstY + index * lyricSize * 1.35));
              ctx.restore();
            }

            wx.canvasToTempFilePath({
              canvas,
              fileType,
              quality: fileType === 'jpg' ? 0.74 : 1,
              success: (r) => resolve(r.tempFilePath),
              fail: reject,
            });
          };

          if (photoUrl) {
            const loadPhoto = (source) => {
              const img = canvas.createImage();
              img.onload = () => {
              // cover-fit：短边撑满
              const iw = img.width;
              const ih = img.height;
              if (!(iw > 0) || !(ih > 0)) {
                reject(new Error('照片读取失败，请删除后从相册重新选择'));
                return;
              }
              const scale = Math.max(W / iw, H / ih);
              const dw = iw * scale;
              const dh = ih * scale;
              ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
              // 上下渐隐保证白字可读
              const gT = ctx.createLinearGradient(0, 0, 0, H * 0.22);
              gT.addColorStop(0, 'rgba(0,0,0,0.55)');
              gT.addColorStop(1, 'rgba(0,0,0,0)');
              ctx.fillStyle = gT;
              ctx.fillRect(0, 0, W, H);
              const gB = ctx.createLinearGradient(0, H * 0.3, 0, H);
              gB.addColorStop(0, 'rgba(0,0,0,0)');
              gB.addColorStop(0.55, 'rgba(0,0,0,0.42)');
              gB.addColorStop(1, 'rgba(0,0,0,0.9)');
              ctx.fillStyle = gB;
              ctx.fillRect(0, 0, W, H);
              draw(true);
              };
              // 用户选择了照片就绝不能悄悄用黑底代替；读取失败时停止合成并提示重选。
              img.onerror = () => reject(new Error('照片读取失败，请删除后从相册重新选择'));
              img.src = source;
            };
            // getImageInfo 会先把相册、iCloud/HEIC 等来源解码成本机 Canvas 可读路径。
            // 直接把 chooseMedia 的临时地址交给 canvas.createImage，在部分 iPhone 上会黑帧。
            wx.getImageInfo({
              src: photoUrl,
              success: (info) => loadPhoto(info.path || photoUrl),
              fail: () => loadPhoto(photoUrl),
            });
          } else {
            draw(false);
          }
        });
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

  async saveCover() {
    try {
      wx.showLoading({ title: '生成封面中' });
      const path = await this._buildCover();
      wx.hideLoading();
      this._saveToAlbum(path, '已生成 1080×1920 高清封面并保存到相册');
    } catch (e) {
      wx.hideLoading();
      wx.showToast({ title: '封面生成失败', icon: 'none' });
    }
  },

  _saveToAlbum(path, msg) {
    wx.saveImageToPhotosAlbum({
      filePath: path,
      success: () => {
        this.setData({ coverMsg: msg });
        wx.showToast({ title: '已保存', icon: 'success' });
      },
      fail: (err) => {
        const e = (err && err.errMsg) || '';
        if (e.indexOf('auth') >= 0 || e.indexOf('deny') >= 0) {
          wx.showModal({
            title: '需要相册权限',
            content: '请在设置里允许“保存到相册”后重试',
            confirmText: '去设置',
            success: (r) => {
              if (r.confirm) wx.openSetting();
            },
          });
        } else {
          wx.showToast({ title: '保存失败', icon: 'none' });
        }
      },
    });
  },

  goBack() {
    wx.navigateBack({ delta: 1 });
  },
});
