const api = require('../../utils/api.js');
const fmt = require('../../utils/format.js');

Page({
  data: {
    jobId: '',
    workId: '',
    title: '未命名',
    playing: false,
    // 当前播的是完整版还是短歌版
    variant: 'full',
    hasShort: false,
    lyricLines: [],
    durationText: '',
    createdText: '',
    error: '',
    starred: false,
    // 歌名编辑：AI 只给临时名，分享前用户可改成自己喜欢的
    editingTitle: false,
    titleDraft: '',
  },

  onLoad(q) {
    const jobId = (q && q.jobId) || '';
    if (!jobId) {
      this.setData({ error: '缺少作品标识' });
      return;
    }
    this.setData({ jobId });
    this.audio = wx.createInnerAudioContext();
    this.audio.onEnded(() => this.setData({ playing: false }));
    this.audio.onError((e) => {
      this.setData({ playing: false });
      wx.showToast({ title: '播放失败', icon: 'none' });
      console.error('[mp] 播放失败', e && e.errMsg);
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

  // 分享出去的卡片也要带 AI 标注：转发链路上不能出现「看起来像人写的歌」
  onShareAppMessage() {
    return {
      title: `AI 生成 · ${this.data.title}`,
      path: `/pages/detail/detail?jobId=${encodeURIComponent(this.data.jobId)}`,
    };
  },

  async _load() {
    const r = await api.getTask(this.data.jobId);
    if (!r.ok) {
      this.setData({ error: r.error || '加载失败' });
      return;
    }
    const job = r.data || {};
    const song = (job.songs || [])[0] || {};
    const lyrics = String(job.lyrics || '');
    // 剥离 [Verse]/[Chorus] 这类段落标记 —— 它们是给模型看的，不是给人看的
    const lyricLines = lyrics
      .split('\n')
      .map((l) => l.replace(/^\s*\[[^\]]*\]\s*/, '').trim())
      .filter(Boolean);

    this.setData({
      title: job.title || song.title || '未命名',
      hasShort: Boolean(song.short && song.short.audioUrl),
      durationText: fmt.mmss(song.durationSec || job.fullDuration),
      createdText: fmt.fromNow(job.createdAt || job.updatedAt),
      lyricLines,
    });
    this._setSrc('full');
    // 作品是客户端入库的（POST /works），job 自身不带 workId。
    // 标星/删除都按 workId 走，所以这里按 jobId 回查一次作品库；查不到就只提供播放。
    this._matchWork();
  },

  async _matchWork() {
    const r = await api.listWorks();
    if (!r.ok) return;
    const raw = (r.data && (r.data.works || r.data)) || [];
    const hit = (Array.isArray(raw) ? raw : []).find((w) => w.jobId === this.data.jobId);
    if (hit) this.setData({ workId: hit.id, starred: Boolean(hit.starred) });
  },

  _setSrc(variant) {
    if (!this.audio) return;
    this.setData({ variant, playing: false });
    this.audio.src = api.audioSrc(this.data.jobId, 0, variant);
  },

  togglePlay() {
    if (!this.audio) return;
    if (this.data.playing) {
      this.audio.pause();
      this.setData({ playing: false });
    } else {
      this.audio.play();
      this.setData({ playing: true });
    }
  },

  switchVariant(e) {
    const v = e.currentTarget.dataset.v;
    if (v === this.data.variant) return;
    const wasPlaying = this.data.playing;
    this._setSrc(v);
    if (wasPlaying) {
      this.audio.play();
      this.setData({ playing: true });
    }
  },

  /**
   * 保存音频。
   * ⚠️ 小程序不能把音频存进相册，也不能直接「下载到手机」——
   *    唯一合规做法是 wx.downloadFile → wx.saveFile 存进小程序沙盒，
   *    或引导用户用浏览器打开网页版下载。这里走沙盒 + 明确告知位置。
   */
  async saveAudio() {
    wx.showLoading({ title: '保存中' });
    const url = api.audioSrc(this.data.jobId, 0, this.data.variant);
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
              content: '文件存在小程序沙盒里（微信 → 我 → 设置 → 通用 → 存储空间可查看）。要存到手机本地，请用浏览器打开网页版下载。',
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
    // 标星的作品不会被 60 天保留策略清理掉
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

  // ------- 歌名编辑（与网页版一致：AI 起名，用户可改） -------
  startEditTitle() {
    this.setData({ editingTitle: true, titleDraft: this.data.title });
  },

  onTitleInput(e) {
    this.setData({ titleDraft: (e && e.detail && e.detail.value) || '' });
  },

  cancelEditTitle() {
    this.setData({ editingTitle: false, titleDraft: '' });
  },

  async commitTitle() {
    const clean = String(this.data.titleDraft || '').replace(/\s+/g, ' ').trim().slice(0, 30);
    if (!clean) {
      wx.showToast({ title: '歌名不能为空', icon: 'none' });
      return;
    }
    this.setData({ editingTitle: false, title: clean });
    // 作品还没入库（客户端 POST /works 异步）时只改本地，入库后下次进来会带上
    if (!this.data.workId) {
      wx.showToast({ title: '已改名（作品入库后同步）', icon: 'none' });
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

  goMv() {
    wx.navigateTo({
      url: `/pages/mv/mv?jobId=${encodeURIComponent(this.data.jobId)}&workId=${encodeURIComponent(this.data.workId)}`,
    });
  },

  goShare() {
    wx.navigateTo({
      url: `/pages/share/share?jobId=${encodeURIComponent(this.data.jobId)}&workId=${encodeURIComponent(this.data.workId)}`,
    });
  },
});
