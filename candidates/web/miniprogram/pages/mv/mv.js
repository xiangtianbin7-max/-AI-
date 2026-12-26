const api = require('../../utils/api.js');
const fmt = require('../../utils/format.js');
const audioUtil = require('../../utils/audio.js');
const workContext = require('../../utils/workContext.js');
const shareCover = require('../../utils/shareCover.js');

const BRAND = 'hum2.cn';
const AI_TEXT = 'AI 生成';
const NICK = '声音创作者';
const CREATOR_STORAGE_KEY = 'hum2_creator_profile_v1';
const MAX_PHOTOS = 10;
const MAX_VIDEO_FRAMES = 24;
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
    titleInput: '',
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
    durationSec: 23,
    durSecText: '0:23',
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
      onCanplay: () => {
        const d = this.audio.duration || this.data.durationSec;
        this.setData({ durationSec: d, durSecText: fmtSec(d) });
        this._sync();
      },
      onTimeUpdate: () => {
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
      title: `我把一段声音做成了两首歌 · ${this.data.sideLabel}`,
      path: `/pages/detail/detail?jobId=${encodeURIComponent(this.jobId)}&side=${this.data.songIndex}` +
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
      const title = saved.title || song.title || job.aiTitle || job.title || '未命名';
      const fullSec = Math.round(song.durationSec || song.duration || job.fullDuration || 180);
      const hasShort = Boolean(song.shortAvailable || song.short?.audioUrl);
      const styleName = job.styleName || song.styleName || 'AI 定制';
      const inputDescription = job.inputDescription || job.prompt || '你的哼唱';
      this.variant = hasShort ? 'short' : 'full';
      const lyrics = workContext.lyricLines(song, job);
      this.lyricLines = lyrics;
      this.lyricTimeline = this._makeLyricTimeline(song, lyrics, hasShort, hasShort ? (Number(song.short?.durationSec) || 23) : fullSec);
      this.setData({
        title,
        titleInput: title,
        coverPhotoUrl: saved.coverPhotoUrl || this.data.coverPhotoUrl,
        stagePhotoUrl: saved.coverPhotoUrl || this.data.stagePhotoUrl,
        styleName,
        inputDescription,
        songIndex: index,
        sideLabel: index === 0 ? 'A SIDE' : 'B SIDE',
        durationSec: hasShort ? (Number(song.short?.durationSec) || 23) : fullSec,
        durSecText: fmtSec(hasShort ? (Number(song.short?.durationSec) || 23) : fullSec),
        activeLyric: lyrics[0] || title,
      });
      this.audio.src = api.audioSrc(this.jobId, this.data.songIndex, this.variant, 'mp3', this.shareToken);
    }

  },

  _sync() {
    const d = this.data.durationSec || 1;
    const t = this.audio ? this.audio.currentTime : 0;
    const progress = Math.min(100, Math.max(0, (t / d) * 100));
    const photos = this.data.photos;
    const activePhotoIdx =
      photos.length > 0 ? Math.min(photos.length - 1, Math.floor((t / d) * photos.length)) : -1;
    const stagePhotoUrl =
      activePhotoIdx >= 0 ? photos[activePhotoIdx].url : this.data.coverPhotoUrl || '';
    const timeline = this.lyricTimeline || [];
    let idx = timeline.findIndex((line) => t >= line.start && t < line.end);
    if (idx < 0 && timeline.length) {
      idx = Math.min(timeline.length - 1, Math.max(0, timeline.findIndex((line) => line.start > t) - 1));
    }
    const prevLyric = timeline[idx - 1]?.text || '…';
    const activeLyric = timeline[idx]?.text || this.data.title;
    const nextLyric = timeline[idx + 1]?.text || '…';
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
    const duration = Math.max(1, Number(durationSec) || 23);
    const clipStart = hasShort ? Math.max(0, Number(song?.short?.startSec) || 0) : 0;
    const source = hasShort && Array.isArray(song?.short?.chorusLineSpans)
      ? song.short.chorusLineSpans
      : [];
    const aligned = source
      .map((line) => ({
        text: String(line?.text || '').trim(),
        start: Math.max(0, Number(line?.start) - clipStart),
        end: Math.min(duration, Number(line?.end) - clipStart),
      }))
      .filter((line) => line.text && Number.isFinite(line.start) && Number.isFinite(line.end) && line.end > line.start + 0.05);
    if (aligned.length) return aligned;

    // 上游偶尔没有逐字时间戳：仍保证歌词存在且随旋律时间推进，不再导出无歌词视频。
    const fallback = (Array.isArray(lyrics) ? lyrics : []).filter(Boolean).slice(0, 12);
    if (!fallback.length) return [];
    const slot = duration / fallback.length;
    return fallback.map((text, index) => ({
      text,
      start: index * slot,
      end: Math.min(duration, (index + 1) * slot),
    }));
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
        if (r.ok && nickname) {
          this.setData({ nickname, nicknameInput: nickname, creatorSynced: true });
          try { wx.setStorageSync(CREATOR_STORAGE_KEY, { nickname }); } catch (e) { /* noop */ }
        }
      }).catch(() => {});
    }
  },

  onNicknameInput(e) {
    const nickname = cleanNickname(e?.detail?.value);
    this.setData({
      nickname: nickname || NICK,
      nicknameInput: nickname,
      creatorSynced: Boolean(nickname),
    });
  },

  onTitleInput(e) {
    this.setData({ titleInput: String(e?.detail?.value || '').slice(0, 30) });
  },

  async saveSongTitle() {
    const title = String(this.data.titleInput || '').replace(/\s+/g, ' ').trim().slice(0, 30);
    if (!title) {
      this.setData({ titleInput: this.data.title });
      wx.showToast({ title: '歌名不能为空', icon: 'none' });
      return;
    }
    if (title === this.data.title) return true;
    if (this.data.workId) {
      const r = await api.renameWork(this.data.workId, title);
      if (!r.ok) { wx.showToast({ title: r.error || '歌名保存失败', icon: 'none' }); return false; }
    }
    this.setData({ title, titleInput: title, renderSuccess: false, videoUrl: '' });
    workContext.savePresentation(this.jobId, this.data.songIndex, { title });
    return true;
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
    if (!this.audio) return;
    if (this.data.isPlayingPreview) {
      this.audio.pause();
      this.setData({ isPlayingPreview: false });
    } else {
      if (!this.audio.src) this.audio.src = api.audioSrc(this.jobId, this.data.songIndex, this.variant, 'mp3', this.shareToken);
      audioUtil.play(this.audio);
      this.setData({ isPlayingPreview: true });
    }
  },

  // ------- 相册照片 -------
  addPhotos() {
    const room = MAX_PHOTOS - this.data.photos.length;
    if (room <= 0) {
      this.setData({ limitHint: `最多 ${MAX_PHOTOS} 张，已达上限` });
      return;
    }
    const that = this;
    wx.chooseMedia({
      count: room,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: (res) => {
        const picked = (res.tempFiles || []).map((f) => ({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          url: f.tempFilePath,
        }));
        const merged = this.data.photos.concat(picked).slice(0, MAX_PHOTOS);
        const coverPhotoId = this.data.coverPhotoId || merged[0].id;
        const coverPhotoUrl = this.data.coverPhotoUrl || merged[0].url;
        this.setData({ photos: merged, coverPhotoId, coverPhotoUrl, limitHint: '' });
        this._rememberCover();
        this._sync();
      },
      fail: () => {},
    });
  },

  removePhoto(e) {
    const id = e.currentTarget.dataset.id;
    const merged = this.data.photos.filter((p) => p.id !== id);
    const coverPhotoId = this.data.coverPhotoId === id ? merged[0] ? merged[0].id : '' : this.data.coverPhotoId;
    const coverPhotoUrl = coverPhotoId ? merged.find((p) => p.id === coverPhotoId).url : '';
    this.setData({ photos: merged, coverPhotoId, coverPhotoUrl });
    this._rememberCover();
    this._sync();
  },

  pickCover(e) {
    const id = e.currentTarget.dataset.id;
    const photo = this.data.photos.find((p) => p.id === id);
    this.setData({ coverPhotoId: id, coverPhotoUrl: photo ? photo.url : '' });
    this._rememberCover();
  },

  // ------- 真实生成 9:16 MP4 -------
  // 手机端先按「照片变化 + 歌词时间轴」切成多张画面，再由服务端 FFmpeg 精确按时长拼接。
  // 中文歌词由微信 Canvas 使用手机中文字库绘制，彻底避开服务器缺中文字库造成的方框字。
  async startSynthesize() {
    if (await this.saveSongTitle() === false) return;
    if (this.data.isPlayingPreview && this.audio) {
      this.audio.pause();
      this.setData({ isPlayingPreview: false });
    }
    if (!this.jobId) {
      wx.showToast({ title: '作品任务不存在', icon: 'none' });
      return;
    }
    if (!this.data.creatorSynced) {
      wx.showModal({
        title: '请先同步微信昵称',
        content: '请点页面上方“MV 创作者”输入框，选择你的微信昵称。同步后，封面和视频左上角会统一显示真实署名。',
        showCancel: false,
      });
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
      const cover = await this._buildCover();
      this.generatedCoverPath = cover;
      this.setData({ renderProgress: 48 });

      const fs = wx.getFileSystemManager();
      const videoFrames = frames.map((frame) => ({
        dataUrl: 'data:image/jpeg;base64,' + fs.readFileSync(frame.path, 'base64'),
        durationSec: frame.durationSec,
      }));

      // 第2阶段：服务端 FFmpeg + 当前高光音频 + 多张同步画面 → 真 MP4。
      const r = await api.renderShareVideo(this.jobId, this.data.songIndex, videoFrames, true);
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
            wx.showToast({ title: '已保存到相册', icon: 'success' });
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
    const duration = Math.max(1, Number(this.data.durationSec) || 23);
    const photos = this.data.photos.length ? this.data.photos.map((photo) => photo.url) : [this.data.coverPhotoUrl || ''];
    const timeline = (this.lyricTimeline || []).slice(0, 12);
    const boundaries = new Set([0, duration]);
    for (let i = 1; i < photos.length; i++) boundaries.add((duration * i) / photos.length);
    for (const line of timeline) {
      boundaries.add(Math.max(0, Math.min(duration, Number(line.start) || 0)));
      boundaries.add(Math.max(0, Math.min(duration, Number(line.end) || 0)));
    }
    let points = [...boundaries].filter(Number.isFinite).sort((a, b) => a - b);
    // 防止异常歌词把移动端一次性渲染任务切得过碎。
    if (points.length - 1 > MAX_VIDEO_FRAMES) {
      points = Array.from({ length: MAX_VIDEO_FRAMES + 1 }, (_, i) => (duration * i) / MAX_VIDEO_FRAMES);
    }

    const frames = [];
    for (let i = 0; i < points.length - 1; i++) {
      const start = points[i];
      const end = points[i + 1];
      if (end <= start + 0.03) continue;
      const at = (start + end) / 2;
      const photoIndex = Math.min(photos.length - 1, Math.floor((at / duration) * photos.length));
      const lyric = timeline.find((line) => at >= line.start && at < line.end)?.text || '';
      const path = await this._buildFrame(photos[photoIndex], lyric, 'jpg');
      frames.push({ path, durationSec: Math.round((end - start) * 1000) / 1000 });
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
          const dpr = (wx.getWindowInfo && wx.getWindowInfo().pixelRatio) || 2;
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
            const blockH = lines.length * lineH + 24 + producerSize + 14 + aiSize;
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
            ctx.fillText(`创作者 · @${this.data.nickname}`, pad, y);
            y += producerSize + 14;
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
              quality: fileType === 'jpg' ? 0.84 : 1,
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

  async saveGeneratedCover() {
    try {
      wx.showLoading({ title: '保存中' });
      const path = this.generatedCoverPath || await this._buildCover();
      wx.hideLoading();
      this._saveToAlbum(path, '竖版分享封面已保存到相册');
    } catch (e) {
      wx.hideLoading();
      wx.showToast({ title: '生成失败', icon: 'none' });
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

  shareMv() {
    if (this.audio) {
      this.audio.pause();
      this.setData({ isPlayingPreview: false });
    }
    wx.navigateTo({
      url:
        `/pages/share/share?jobId=${encodeURIComponent(this.jobId)}` +
        `&workId=${encodeURIComponent(this.workId)}` +
        `&side=${this.data.songIndex}`,
    });
  },

  goBack() {
    wx.navigateBack({ delta: 1 });
  },
});
