const api = require('../../utils/api.js');
const pendingCreation = require('../../utils/pendingCreation.js');
const app = getApp();
const POLL_MS = 2000;
const MAX_POLLS = 150;

Page({
  data: {
    jobId: '', progress: 0, stage: '录音棚准备中',
    note: '同一段声音，为你创作 A / B 两个版本', stepIndex: 0,
    error: '', errorTitle: '', recoverable: false, done: false,
    elapsedText: '0 秒', slow: false, networkNote: '', guideOpen: true,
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
    this.setData({ jobId });
    this._updateElapsed();
  },

  onShow() {
    this._visible = true;
    if (!this.data.jobId || this.data.error || this.data.done) return;
    this._updateElapsed();
    this._clearTimers();
    this._elapsedTimer = setInterval(() => this._updateElapsed(), 1000);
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
    this._timer = null;
    this._elapsedTimer = null;
  },

  _updateElapsed() {
    const seconds = Math.max(0, Math.floor((Date.now() - this._startedAt) / 1000));
    this.setData({
      elapsedText: seconds < 60 ? seconds + ' 秒' : Math.floor(seconds / 60) + ' 分 ' + seconds % 60 + ' 秒',
      slow: seconds >= 120,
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
          url: '/pages/detail/detail?jobId=' + encodeURIComponent(this.data.jobId) + '&from=creation&autoplay=1',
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

  toggleGuide() { this.setData({ guideOpen: !this.data.guideOpen }); },

  _stageMeta(job) {
    const map = {
      queued: { index: 0, text: '录音棚准备中', note: '正在为这次创作准备资源' },
      uploading: { index: 0, text: '正在接收你的声音', note: '这段声音会成为歌曲的灵感' },
      analyze: { index: 1, text: '正在听懂这段声音', note: '让声音里的韵律与内容参与创作' },
      lyrics: { index: 2, text: '正在把灵感写成歌', note: '从刚才的声音，写出歌曲的句子与旋律' },
      submit: { index: 3, text: 'A / B 两个版本开始创作', note: '同一段声音，两种音乐答案' },
      generating: { index: 3, text: 'A / B 两个版本正在创作', note: '完成后，先听两首歌最精彩的片段' },
      poll: { index: 3, text: 'A / B 两个版本正在创作', note: '完成后，先听两首歌最精彩的片段' },
      storing: { index: 4, text: '正在整理歌曲与高光', note: '马上就能切换 A / B 试听了' },
      done: { index: 5, text: '歌曲已做好', note: '准备打开试听' },
    };
    return map[job.stage] || { index: 0, text: '正在创作', note: job.statusMessage || '正在把这段声音变成歌' };
  },

  goHome() { wx.switchTab({ url: '/pages/index/index' }); },
  goWorks() { wx.switchTab({ url: '/pages/works/works' }); },
});
