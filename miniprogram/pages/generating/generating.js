const api = require('../../utils/api.js');
const pendingCreation = require('../../utils/pendingCreation.js');
const tracker = require('../../utils/track.js');
const app = getApp();
const POLL_MS = 2000;
const MAX_POLLS = 150;
const TIP_MS = 6000;
const SLOW_SEC = 120;

// 等待小课堂：只讲"接下来能做什么"，帮用户把等待变成准备。每条一句话，一眼看完。
const TIPS = [
  { icon: 'A/B', title: '同一段声音，两种编曲', body: '做好后有 A、B 两首，各听一下再挑。' },
  { icon: '⚡', title: '一键跳到高潮', body: '结果页点「跳到高潮」，直接听最抓耳的一段。' },
  { icon: '▶', title: '照片 + 高潮 = 短视频', body: '选几张照片配上副歌，做成竖屏视频；没照片就用随歌生成的封面。' },
  { icon: '✉', title: '好友点开就能听', body: '发给微信好友，点开小程序就能听完整首。' },
  { icon: '✎', title: '歌名可以改', body: '不满意 AI 起的名字，分享前改掉就行。' },
  { icon: '◉', title: '下次录得更好', body: '安静一点，手机离嘴 20 厘米，哼 8–15 秒。' },
  { icon: '★', title: '作品自动保存', body: '每首歌都在「我的作品」里，随时回听。' },
];

/** 可用高度折算成 rpx 后不足 1240 视为矮屏（与首页、结果页同一标准）。 */
function isShortScreen() {
  try {
    const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
    return Boolean(info && info.windowWidth && (info.windowHeight * 750) / info.windowWidth < 1240);
  } catch (e) {
    return false;
  }
}

// 四个阶段对应后端 stage 的 index 区间（写词谱曲包含 A/B 编曲录制）
const STAGES = [
  { no: '01', name: '接收声音', lo: 0, hi: 0 },
  { no: '02', name: '听懂灵感', lo: 1, hi: 1 },
  { no: '03', name: '写词谱曲', lo: 2, hi: 3 },
  { no: '04', name: '剪出高潮', lo: 4, hi: 4 },
];
const TICKS = Array.from({ length: 41 }, (_, i) => i);

// 等待页的小问题：用户正闲着等 1–2 分钟，问一句不打扰。每次最多一个，答过或关掉就不再出现。
//   1. home_clarity：第一次创作时问「首页一看就懂吗」（2026-12 从结果页挪过来）
//   2. source：之后的创作才问「从哪看到我们的」—— 不放在首次进入，用户已经拿到过一首歌、愿意顺手点一下。
//      抖音 / 小红书的视频不放二维码，用户只能自己搜进来，后台分不出来源，只能靠这一问。
const SURVEYS = [
  {
    q: 'home_clarity',
    key: 'hum2song_survey_home_clarity',
    text: '顺手问一句：第一次打开时，知道怎么用吗？',
    thanks: '谢谢，我们会把它做得更好懂',
    opts: [
      { a: 'clear', label: '一看就懂' },
      { a: 'took_time', label: '琢磨了一会儿' },
      { a: 'confused', label: '没看懂' },
    ],
  },
  {
    q: 'source',
    key: 'hum2song_survey_source',
    text: '顺手问一句：你是从哪看到我们的？',
    thanks: '谢谢，知道啦',
    opts: [
      { a: 'douyin', label: '抖音' },
      { a: 'xhs', label: '小红书' },
      { a: 'channels', label: '视频号' },
      { a: 'friend', label: '朋友' },
      { a: 'other', label: '其他' },
    ],
  },
];

/** 本次该问哪一题：第一题没答先问第一题；第二题要等第一题答过（即至少是第二次创作） */
function pickSurvey() {
  for (let i = 0; i < SURVEYS.length; i++) {
    let answered = '';
    try { answered = wx.getStorageSync(SURVEYS[i].key) || ''; } catch (e) { answered = 'x'; }
    if (!answered) return i === 0 || hasAnswered(i - 1) ? SURVEYS[i] : null;
  }
  return null;
}
function hasAnswered(i) {
  try { return Boolean(wx.getStorageSync(SURVEYS[i].key)); } catch (e) { return true; }
}

Page({
  data: {
    jobId: '', progress: 0, stage: '录音棚准备中',
    note: '同一段声音，为你创作 A / B 两个版本', stepIndex: 0,
    error: '', errorTitle: '', recoverable: false, done: false,
    elapsedText: '0 秒', slow: false, networkNote: '',
    tips: TIPS, tipIndex: 0, stages: STAGES, ticks: TICKS,
    surveyAsk: false, surveyThanks: false, surveyQ: '', surveyText: '', surveyOpts: [], surveyThanksText: '', compact: false,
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
    // 第一题刚在本页答完，第二题要到下一次创作才出现（同一次等待只问一个）
    const survey = pickSurvey();
    this.setData({
      jobId,
      surveyAsk: Boolean(survey),
      surveyQ: survey ? survey.q : '',
      surveyText: survey ? survey.text : '',
      surveyOpts: survey ? survey.opts : [],
      surveyThanksText: survey ? survey.thanks : '',
      compact: isShortScreen(),
    });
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

  _advanceTip(step) {
    const n = TIPS.length;
    this.setData({ tipIndex: (this.data.tipIndex + (step || 1) + n) % n });
  },

  _flipTip(step) {
    // 手动翻页后重新计时，避免刚点完就自动跳走
    if (this._tipTimer) clearInterval(this._tipTimer);
    this._tipTimer = null;
    this._advanceTip(step);
    if (this._visible && !this.data.error && !this.data.done) {
      this._tipTimer = setInterval(() => this._advanceTip(), TIP_MS);
    }
  },

  nextTip() { this._flipTip(1); },
  prevTip() { this._flipTip(-1); },

  answerSurvey(e) {
    const a = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.a;
    const survey = SURVEYS.find((x) => x.q === this.data.surveyQ);
    if (!survey) return;
    const ok = survey.opts.some((o) => o.a === a);
    if (ok) tracker.track('survey_answer', { q: survey.q, a, page: 'generating' });
    try { wx.setStorageSync(survey.key, a || 'dismissed'); } catch (err) { /* noop */ }
    this.setData({ surveyAsk: false, surveyThanks: ok });
    if (ok) setTimeout(() => this.setData({ surveyThanks: false }), 2400);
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
