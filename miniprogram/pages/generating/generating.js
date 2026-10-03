const api = require('../../utils/api.js');

const app = getApp();

const POLL_MS = 2000;
const MAX_POLLS = 150; // 5 分钟还没出结果，就别让用户干等了

Page({
  data: {
    jobId: '',
    progress: 0,
    stage: '排队中',
    error: '',
    done: false,
  },

  onLoad(q) {
    const jobId = (q && q.jobId) || app.globalData.pendingJobId || '';
    if (!jobId) {
      this.setData({ error: '没有任务号，回到首页重新录一次' });
      return;
    }
    this.setData({ jobId });
    this._polls = 0;
    this._stopped = false;
    this._poll();
  },

  onUnload() {
    this._stopped = true;
    if (this._timer) clearTimeout(this._timer);
  },

  async _poll() {
    if (this._stopped) return;

    this._polls += 1;
    const r = await api.getTask(this.data.jobId);

    if (r.ok && r.data) {
      const job = r.data;
      // 后端返回的 stage 是英文标识，这里翻成人话
      this.setData({
        progress: Number(job.progress) || 0,
        stage: this._stageText(job),
      });

      if (job.status === 'success') {
        this.setData({ progress: 100, done: true });
        app.globalData.pendingJobId = '';
        // 用 redirect 而不是 navigate：生成页不该留在栈里，返回键不该回到「生成中」
        wx.redirectTo({ url: `/pages/detail/detail?jobId=${encodeURIComponent(this.data.jobId)}` });
        return;
      }
      if (job.status === 'failed' || job.status === 'rejected') {
        this.setData({
          error: job.error || '生成失败，本次不消耗创作额度',
        });
        app.globalData.pendingJobId = '';
        return;
      }
    } else if (this._polls >= 3) {
      // 前两次失败不打扰用户（多半是还没就绪），连续失败才报错
      this.setData({ error: r.error || '查询状态失败' });
      return;
    }

    if (this._polls >= MAX_POLLS) {
      this.setData({ error: '等待超时了。这首歌还在后台生成，稍后到「作品」里看看。' });
      return;
    }

    this._timer = setTimeout(() => this._poll(), POLL_MS);
  },

  _stageText(job) {
    const s = job.stage || '';
    if (job.status === 'success') return '好了';
    const map = {
      queued: '排队中',
      uploading: '上传中',
      analyze: '在听你的旋律',
      lyrics: '正在写词',
      submit: '交给音乐模型',
      poll: '等歌出来',
      storing: '存档中',
      done: '好了',
    };
    return map[s] || (job.progress ? `进行中 ${job.progress}%` : '排队中');
  },

  goHome() {
    wx.switchTab({ url: '/pages/index/index' });
  },

  goWorks() {
    wx.switchTab({ url: '/pages/works/works' });
  },
});
