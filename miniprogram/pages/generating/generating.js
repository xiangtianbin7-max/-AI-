const api = require('../../utils/api.js');
const pendingCreation = require('../../utils/pendingCreation.js');
const mvPhotos = require('../../utils/mvPhotos.js');
const app = getApp();
const POLL_MS = 2000;
const MAX_POLLS = 150;
const TIP_MS = 6000;
const SLOW_SEC = 120;

// 等待小课堂：只讲"接下来能做什么"，帮用户把等待变成准备，而不是重复刚做过的步骤。
const TIPS = [
  { icon: 'A/B', tone: 'green', title: '同一段声音，两种编曲', body: '做好后会有 A、B 两首。各听一下最好听的部分，再决定发哪一首。' },
  { icon: '⚡', tone: 'amber', title: '一键跳到高潮', body: '结果页点「跳到高潮」，直接听整首歌最抓耳的那一段。' },
  { icon: '▶', tone: 'red', title: '照片 + 高潮 = 短视频', body: '挑几张手机里的照片，配上副歌，自动做成 9:16 竖屏视频，能发朋友圈、视频号和抖音。' },
  { icon: '✉', tone: 'blue', title: '好友点开就能听', body: '发给微信好友，对方不用下载任何 App，点开小程序就能听完整首歌。' },
  { icon: '✎', tone: 'gray', title: '歌名可以改', body: 'AI 先起了一个歌名，不满意的话，分享前改成你想要的名字。' },
  { icon: '◉', tone: 'red', title: '下次录得更好', body: '找个安静的地方，手机离嘴 20 厘米左右，哼 8–15 秒，旋律越清楚 AI 越懂你。' },
  { icon: '★', tone: 'amber', title: '作品自动保存', body: '每首歌都会留在「我的作品」里，随时回听；喜欢的点个星标。' },
];

Page({
  data: {
    jobId: '', progress: 0, stage: '录音棚准备中',
    note: '同一段声音，为你创作 A / B 两个版本', stepIndex: 0,
    error: '', errorTitle: '', recoverable: false, done: false,
    elapsedText: '0 秒', slow: false, networkNote: '',
    tips: TIPS, tipIndex: 0,
    photos: [], maxPhotos: mvPhotos.MAX,
  },

  onLoad(q) {
    const pending = pendingCreation.get();
    const jobId = (q && q.jobId) || app.globalData.pendingJobId || (pending && pending.jobId) || '';
    this._polls = 0;
    this._failures = 0;
    this._pollSeq = 0;
    if (!jobId) {
      this.setData({ errorTitle: '没有找到这次创作', error: '返回首页重新录一段声音即可' });
      return;
    }
    app.globalData.pendingJobId = jobId;
    this._startedAt = pendingCreation.remember(jobId).startedAt;
    this.setData({ jobId, photos: mvPhotos.get(jobId) });
    this._updateElapsed();
  },

  onShow() {
    this._visible = true;
    if (!this.data.jobId || this.data.error || this.data.done) return;
    this._updateElapsed();
    this._clearTimers();
    this._elapsedTimer = setInterval(() => this._updateElapsed(), 1000);
    this._tipTimer = setInterval(() => this._advanceTip(), TIP_MS);
    this._poll();
  },

  onHide() { this._pause(); },
  onUnload() { this._pause(); },

  _pause() {
    this._visible = false;
    this._pollSeq += 1;
    this._clearTimers();
  },

  _clearTimers() {
    if (this._timer) clearTimeout(this._timer);
    if (this._elapsedTimer) clearInterval(this._elapsedTimer);
    if (this._tipTimer) clearInterval(this._tipTimer);
    this._timer = null;
    this._elapsedTimer = null;
    this._tipTimer = null;
  },

  _updateElapsed() {
    const seconds = Math.max(0, Math.floor((Date.now() - this._startedAt) / 1000));
    this.setData({
      elapsedText: seconds < 60 ? seconds + ' 秒' : Math.floor(seconds / 60) + ' 分 ' + seconds % 60 + ' 秒',
      slow: seconds >= SLOW_SEC,
    });
  },

  _clearPending() {
    pendingCreation.clear(this.data.jobId);
    if (app.globalData.pendingJobId === this.data.jobId) app.globalData.pendingJobId = '';
  },

  async _poll() {
    if (!this._visible || this.data.done || this.data.error) return;
    const seq = ++this._pollSeq;
    this._polls += 1;
    let r;
    try { r = await api.getTask(this.data.jobId); }
    catch (e) { r = { ok: false }; }
    if (!this._visible || seq !== this._pollSeq) return;

    if (r.ok && r.data) {
      this._failures = 0;
      const job = r.data;
      const meta = this._stageMeta(job);
      const value = Number(job.progress);
      this.setData({
        progress: Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0,
        stage: meta.text, note: meta.note, stepIndex: meta.index, networkNote: '',
      });
      if (job.status === 'success') {
        this._clearTimers();
        this.setData({ progress: 100, done: true });
        wx.redirectTo({
          url: '/pages/detail/detail?jobId=' + encodeURIComponent(this.data.jobId),
          success: () => this._clearPending(),
          fail: () => this.setData({
            done: false, recoverable: true, errorTitle: '歌曲已做好',
            error: '打开结果页时遇到问题，点击下方按钮重新查看。',
          }),
        });
        return;
      }
      if (job.status === 'failed' || job.status === 'rejected') {
        this._clearTimers();
        this._clearPending();
        this.setData({
          errorTitle: '这次创作没有完成', recoverable: false,
          error: job.error || '请返回首页重试，并到创作额度查看本次记录。',
        });
        return;
      }
    } else {
      this._failures += 1;
      if (this._failures >= 3) {
        this._clearTimers();
        this.setData({
          errorTitle: '暂时连不上录音棚', recoverable: true,
          error: '暂时无法查询进度，不代表生成失败。重新查询会继续查看同一任务。',
        });
        return;
      }
      this.setData({ networkNote: '网络有点波动，正在重新查询进度…' });
    }

    if (this._polls >= MAX_POLLS) {
      this._clearTimers();
      this.setData({
        errorTitle: '这次等待比平时久一些', recoverable: true,
        error: '还没有收到最终结果。可以继续查询，也可以稍后从首页「查看生成进度」回来。',
      });
      return;
    }
    this._timer = setTimeout(() => this._poll(), POLL_MS);
  },

  retryStatus() {
    // Never call generate here: retries only query the original jobId.
    if (!this.data.jobId || !this.data.recoverable) return;
    this._polls = 0;
    this._failures = 0;
    this.setData({ error: '', errorTitle: '', recoverable: false, networkNote: '' });
    this.onShow();
  },

  // ---------------- 等待小课堂 ----------------

  _advanceTip() {
    this.setData({ tipIndex: (this.data.tipIndex + 1) % TIPS.length });
  },

  nextTip() {
    // 手动翻页后重新计时，避免刚点完就自动跳走
    if (this._tipTimer) clearInterval(this._tipTimer);
    this._tipTimer = null;
    this._advanceTip();
    if (this._visible && !this.data.error && !this.data.done) {
      this._tipTimer = setInterval(() => this._advanceTip(), TIP_MS);
    }
  },

  // ---------------- 趁等待先挑照片 ----------------

  pickPhotos() {
    const left = mvPhotos.MAX - this.data.photos.length;
    if (left <= 0) {
      wx.showToast({ title: '最多 ' + mvPhotos.MAX + ' 张', icon: 'none' });
      return;
    }
    wx.chooseMedia({
      count: left,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: (res) => {
        const picked = (res.tempFiles || []).map((f) => f.tempFilePath).filter(Boolean);
        if (!picked.length) return;
        const photos = mvPhotos.set(this.data.jobId, this.data.photos.concat(picked));
        this.setData({ photos });
        wx.showToast({ title: '已选 ' + photos.length + ' 张，歌好了就能做视频', icon: 'none' });
      },
      fail: (err) => {
        const msg = String((err && err.errMsg) || '');
        if (msg.indexOf('cancel') >= 0) return;
        wx.showToast({ title: '没有打开相册，可在歌做好后再选', icon: 'none' });
      },
    });
  },

  removePhoto(e) {
    const index = Number(e.currentTarget.dataset.index);
    const next = this.data.photos.filter((_, i) => i !== index);
    this.setData({ photos: mvPhotos.set(this.data.jobId, next) });
  },

  _stageMeta(job) {
    const map = {
      queued: { index: 0, text: '录音棚准备中', note: '正在为这次创作准备资源' },
      uploading: { index: 0, text: '正在接收你的声音', note: '这段声音会成为歌曲的灵感' },
      analyze: { index: 1, text: '正在听懂这段声音', note: '让声音里的韵律与内容参与创作' },
      lyrics: { index: 2, text: '正在把灵感写成歌', note: '从刚才的声音，写出歌曲的句子与旋律' },
      submit: { index: 3, text: 'A / B 两个版本开始创作', note: '同一段声音，两种音乐答案' },
      generating: { index: 3, text: 'A / B 两个版本正在编曲录制', note: '这一步最久，通常一分钟左右' },
      poll: { index: 3, text: 'A / B 两个版本正在编曲录制', note: '这一步最久，通常一分钟左右' },
      storing: { index: 4, text: '正在剪出两首歌的高潮', note: '马上就能切换 A / B 试听了' },
      done: { index: 5, text: '歌曲已做好', note: '准备打开试听' },
    };
    return map[job.stage] || { index: 0, text: '正在创作', note: job.statusMessage || '正在把这段声音变成歌' };
  },

  goHome() { wx.switchTab({ url: '/pages/index/index' }); },
  goWorks() { wx.switchTab({ url: '/pages/works/works' }); },
});
