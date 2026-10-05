const api = require('../../utils/api.js');
const fmt = require('../../utils/format.js');

const BRAND = 'hum2.cn';
const AI_TEXT = 'AI 生成';
const NICK = '声音创作者';
const MAX_PHOTOS = 10;
const WAVE = [25, 60, 95, 45, 80, 100, 70, 40, 85, 60, 90, 30, 75, 95, 50, 65, 40];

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
    songIndex: 0,
    sideLabel: 'A SIDE',
    title: '未命名',
    styleName: 'AI 定制',
    inputDescription: '你的哼唱',
    brand: BRAND,
    nickname: NICK,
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
    this.variant = 'short';
    this.setData({ jobId, workId, songIndex, sideLabel: songIndex === 0 ? 'A SIDE' : 'B SIDE' });
    this.audio = wx.createInnerAudioContext();
    this.audio.onEnded(() => this.setData({ isPlayingPreview: false }));
    this.audio.onError(() => {
      this.setData({ isPlayingPreview: false });
      wx.showToast({ title: '播放失败', icon: 'none' });
    });
    this.audio.onCanplay(() => {
      const d = this.audio.duration || this.data.durationSec;
      this.setData({ durationSec: d, durSecText: fmtSec(d) });
      this._sync();
    });
    this.audio.onTimeUpdate(() => {
      this.setData({ curSecText: fmtSec(this.audio.currentTime) });
      this._sync();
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

  onShareAppMessage() {
    return {
      title: `我把一段声音做成了两首歌 · ${this.data.sideLabel}`,
      path: `/pages/detail/detail?jobId=${encodeURIComponent(this.jobId)}&side=${this.data.songIndex}`,
    };
  },

  async _load() {
    const r = await api.getTask(this.jobId);
    if (r.ok) {
      const job = r.data || {};
      const songs = Array.isArray(job.songs) ? job.songs.filter(Boolean) : [];
      const index = Math.min(Math.max(0, this.songIndex || 0), Math.max(0, songs.length - 1));
      const song = songs[index] || {};
      const title = song.title || job.aiTitle || job.title || '未命名';
      const fullSec = Math.round(song.durationSec || song.duration || job.fullDuration || 180);
      const hasShort = Boolean(song.short && song.short.audioUrl);
      const styleName = job.styleName || song.styleName || 'AI 定制';
      const inputDescription = job.inputDescription || job.prompt || '你的哼唱';
      this.variant = hasShort ? 'short' : 'full';
      const lyrics = String(job.lyrics || '')
        .split('\n')
        .map((l) => l.replace(/^\s*\[\d{2}:\d{2}[.:]\d{2}\]\s*/, '').replace(/^\s*\[[^\]]*\]\s*/, '').trim())
        .filter(Boolean);
      this.lyricLines = lyrics;
      this.setData({
        title,
        styleName,
        inputDescription,
        songIndex: index,
        sideLabel: index === 0 ? 'A SIDE' : 'B SIDE',
        durationSec: hasShort ? (Number(song.short?.durationSec) || 23) : fullSec,
        durSecText: fmtSec(hasShort ? (Number(song.short?.durationSec) || 23) : fullSec),
        activeLyric: lyrics[0] || title,
      });
      this.audio.src = api.audioSrc(this.jobId, this.data.songIndex, this.variant, 'mp3');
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
    const lines = this.lyricLines;
    const idx = Math.min(lines.length - 1, Math.floor((t / d) * lines.length));
    const prevLyric = lines[idx - 1] || '…';
    const activeLyric = lines[idx] || this.data.title;
    const nextLyric = lines[idx + 1] || '…';
    this.setData({
      progress,
      activePhotoIdx,
      stagePhotoUrl,
      prevLyric,
      activeLyric,
      nextLyric,
    });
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
      if (!this.audio.src) this.audio.src = api.audioSrc(this.jobId, this.data.songIndex, this.variant, 'mp3');
      this.audio.play();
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
    this._sync();
  },

  pickCover(e) {
    const id = e.currentTarget.dataset.id;
    const photo = this.data.photos.find((p) => p.id === id);
    this.setData({ coverPhotoId: id, coverPhotoUrl: photo ? photo.url : '' });
  },

  // ------- 真实生成 9:16 MP4 -------
  // 当前 A/B 面真实高光音频 + 竖版画面 → 服务端 FFmpeg。
  // 不调用高成本 AI 视频模型，也不额外消耗音乐创作次数。
  async startSynthesize() {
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
      // 第1阶段：按新版 UI 真正渲染一张 9:16 画面。
      const cover = await this._buildCover();
      this.generatedCoverPath = cover;
      this.setData({ renderProgress: 45 });

      // canvasToTempFilePath 产出本地图片，转 base64 后交给服务端合成视频。
      const fs = wx.getFileSystemManager();
      const base64 = fs.readFileSync(cover, 'base64');
      const posterDataUrl = 'data:image/png;base64,' + base64;

      // 第2阶段：服务端 FFmpeg + 当前高光音频 → 真 MP4。
      const r = await api.renderShareVideo(this.jobId, this.data.songIndex, posterDataUrl);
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

  // ------- 封面 canvas 导出 -------
  _buildCover() {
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
            ctx.font = '600 26px sans-serif';
            ctx.fillText(`♪ ${BRAND}`, pad, 56);

            const titleSize = 72;
            const lineH = Math.round(titleSize * 1.18);
            const producerSize = 30;
            const aiSize = 22;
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
            ctx.fillText(`创作者 · @${NICK}`, pad, y);
            y += producerSize + 14;
            ctx.fillStyle = 'rgba(255,255,255,0.72)';
            ctx.font = `600 ${aiSize}px sans-serif`;
            ctx.fillText(AI_TEXT, pad, y);

            wx.canvasToTempFilePath({
              canvas,
              success: (r) => resolve(r.tempFilePath),
              fail: reject,
            });
          };

          if (this.data.coverPhotoUrl) {
            const img = canvas.createImage();
            img.onload = () => {
              // cover-fit：短边撑满
              const iw = img.width;
              const ih = img.height;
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
            img.onerror = () => draw(false);
            img.src = this.data.coverPhotoUrl;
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
