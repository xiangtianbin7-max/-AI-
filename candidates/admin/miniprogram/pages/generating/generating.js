const api = require('../../utils/api.js');
const analytics = require('../../utils/analytics.js');

const app = getApp();

const POLL_MS = 2000;
const MAX_POLLS = 150; // 5 分钟还没出结果，就别让用户干等了

Page({
  data: {
    jobId: '',
    progress: 0,
    stage: '录音棚准备中',
    note: '这次会同时录出 A 面和 B 面',
    stepIndex: 0,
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

  onShow() { analytics.pageShow('generating', this); },
  onHide() { analytics.pageHide('generating', this); },
  onUnload() {
    analytics.pageHide('generating', this);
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
      const meta = this._stageMeta(job);
      this.setData({
        progress: Number(job.progress) || 0,
        stage: meta.text,
        note: meta.note,
        stepIndex: meta.index,
      });

      if (job.status === 'success') {
        analytics.send('result_seen', { page: 'generating', jobId: this.data.jobId });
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

  _stageMeta(job) {
    const s = job.stage || '';
    if (job.status === 'success') {
      return { index: 5, text: 'A 面 / B 面都录好了', note: '正在打开你的两种音乐答案' };
    }
    const map = {
      queued: { index: 0, text: '录音棚准备中', note: '正在为这次创作准备资源' },
      uploading: { index: 0, text: '声音正在进入录音棚', note: '保留刚才那段声音的身份' },
      analyze: { index: 1, text: '正在听懂这段声音', note: '嗓音、韵律和内容都会参与创作' },
      lyrics: { index: 2, text: '正在把灵感写成歌', note: '抓住最好记的句子和副歌' },
      submit: { index: 3, text: 'A 面 / B 面开始录制', note: '同一个声音，尝试两种音乐答案' },
      generating: { index: 3, text: 'A 面 / B 面正在录制', note: '不用盯着百分比，录好后会自动出现' },
      poll: { index: 3, text: 'A 面 / B 面正在录制', note: '两面可能前后几秒完成' },
      storing: { index: 4, text: '正在收尾和挑高光', note: '同步歌词会帮助找到完整副歌和自然句尾' },
      done: { index: 5, text: '录好了', note: '准备打开 A 面 / B 面' },
    };
    return map[s] || { index: 0, text: '录音棚工作中', note: job.statusMessage || '正在把这段声音变成歌' };
  },

  goHome() {
    wx.switchTab({ url: '/pages/index/index' });
  },

  goWorks() {
    wx.switchTab({ url: '/pages/works/works' });
  },
});
