const api = require('../../utils/api.js');
const fmt = require('../../utils/format.js');

const app = getApp();

const MAX_SEC = 30; // 允许最多 30s，给环境声/长一点的哼唱更多采样空间
const MIN_SEC = 5; // 低于 5s 信息量通常不足
const IDEAL_MIN_SEC = 8;
const IDEAL_MAX_SEC = 15; // 8–15s 是默认最佳采样区间

// 预设曲风（对齐网页端 MUSIC_STYLES 的 id/name/description）
const MUSIC_STYLES = [
  { id: 'rock', name: '热血摇滚', description: '激情电吉他与澎湃重鼓点' },
  { id: 'guofeng', name: '东方国风', description: '古筝琵琶与五声音阶' },
  { id: 'rap', name: '律动说唱', description: '重低音808与切分节奏' },
  { id: 'folk', name: '温暖民谣', description: '原木吉他与清澈旋律' },
  { id: 'pop', name: '阳光流行', description: '抓耳副歌与明亮声线' },
  { id: 'jazz', name: '松弛爵士', description: '复古电钢琴与慵懒蓝调' },
  { id: 'musicbox', name: '治愈八音盒', description: '清脆纯真的叮咚音符' },
  { id: 'edm', name: '未来电子', description: '梦幻合成器与高能节拍' },
];

Page({
  data: {
    recording: false,
    seconds: 0,
    busy: false,
    hasTake: false,
    // 录完的临时文件（本地路径 + 时长），未提交前都留在本机
    tempFilePath: '',
    durationSec: 0,
    // 可调项：对齐网页端 RecordReviewPage
    styles: MUSIC_STYLES,
    selectedStyle: 'folk', // 网页端默认选中 folk
    playing: false,
    moodText: '',
    title: '',
    tip: '',
    maxSec: MAX_SEC,
  },

  onLoad() {
    this.recorder = wx.getRecorderManager();
    this.recorder.onStart(() => {
      this.setData({ recording: true, seconds: 0, tip: '正在听你哼…' });
      this._tick();
    });
    this.recorder.onStop((res) => {
      this._onStop(res);
    });
    this.recorder.onError((err) => {
      this.setData({ recording: false, tip: `录音失败：${(err && err.errMsg) || '未知错误'}` });
    });
  },

  onUnload() {
    this._clearTick();
    if (this.recorder && this.data.recording) {
      try { this.recorder.stop(); } catch (e) { /* 页面都卸了，尽力而为 */ }
    }
    if (this.audioCtx) {
      try { this.audioCtx.destroy(); } catch (e) { /* noop */ }
      this.audioCtx = null;
    }
  },

  // 试听刚录下的片段（对齐网页端 RecordReviewPage 的"试听录音"）
  _audioCtx() {
    if (!this.audioCtx) {
      this.audioCtx = wx.createInnerAudioContext();
      this.audioCtx.onEnded(() => this.setData({ playing: false }));
      this.audioCtx.onStop(() => this.setData({ playing: false }));
      this.audioCtx.onError(() => {
        this.setData({ playing: false, tip: '试听播放失败' });
      });
    }
    return this.audioCtx;
  },

  togglePlay() {
    if (!this.data.tempFilePath) return;
    const ctx = this._audioCtx();
    if (this.data.playing) {
      ctx.pause();
      this.setData({ playing: false });
      return;
    }
    ctx.src = this.data.tempFilePath;
    ctx.play();
    this.setData({ playing: true });
  },

  _tick() {
    this._clearTick();
    this.timer = setInterval(() => {
      const s = this.data.seconds + 1;
      if (s >= MAX_SEC) {
        this.stopRecord();
        return;
      }
      const patch = { seconds: s };
      if (s === IDEAL_MIN_SEC) {
        patch.tip = '已经够用了，可随时结束；想多留一点细节可以继续录';
      } else if (s === IDEAL_MAX_SEC) {
        patch.tip = '采样已经很充分了，也可以继续录到 30 秒';
      }
      this.setData(patch);
    }, 1000);
  },

  _clearTick() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  },

  // ---------------- 录音 ----------------

  startRecord() {
    if (this.data.recording || this.data.busy) return;
    // 先要授权，被拒就明确告诉用户去哪里开，而不是静默失败
    wx.authorize({
      scope: 'scope.record',
      success: () => this._doStart(),
      fail: () => {
        wx.showModal({
          title: '需要麦克风权限',
          content: '录一段你的声音，AI 才能还你一首歌。请允许使用麦克风。',
          confirmText: '去设置',
          success: (r) => {
            if (r.confirm) wx.openSetting();
          },
        });
      },
    });
  },

  _doStart() {
    this.setData({ tip: '' });
    this.recorder.start({
      duration: MAX_SEC * 1000,
      sampleRate: 44100,
      numberOfChannels: 1,
      encodeBitRate: 96000,
      format: 'mp3',
    });
  },

  stopRecord() {
    if (!this.data.recording) return;
    this.recorder.stop();
  },

  _onStop(res) {
    this._clearTick();
    if (this.audioCtx) {
      try { this.audioCtx.stop(); } catch (e) { /* noop */ }
    }
    const d = Math.round((res && res.duration ? res.duration : this.data.seconds * 1000) / 1000);
    const tooShort = d < MIN_SEC;
    this.setData({
      recording: false,
      seconds: d,
      hasTake: !tooShort && !!(res && res.tempFilePath),
      tempFilePath: tooShort ? '' : (res && res.tempFilePath) || '',
      durationSec: d,
      playing: false,
      tip: tooShort ? `太短了，至少录 ${MIN_SEC} 秒` : (d >= IDEAL_MIN_SEC && d <= IDEAL_MAX_SEC ? '这段长度刚刚好' : ''),
    });
  },

  retake() {
    if (this.audioCtx) {
      try { this.audioCtx.stop(); } catch (e) { /* noop */ }
    }
    this.setData({ hasTake: false, tempFilePath: '', seconds: 0, playing: false, tip: '' });
  },

  selectStyle(e) {
    this.setData({ selectedStyle: e.currentTarget.dataset.id });
  },

  onMoodInput(e) { this.setData({ moodText: e.detail.value }); },
  onTitleInput(e) { this.setData({ title: e.detail.value }); },

  // ---------------- 提交 ----------------

  async submit() {
    if (this.data.busy || !this.data.tempFilePath) return;

    // ⚠️ 幂等键在「这一次创作」里固定不变：连点/重试都复用，后端才认得出是同一笔，
    //    否则用户手抖点两下就扣两次额度（SUNO 一次 ¥0.36，是真金白银）。
    if (!this._idemKey) this._idemKey = fmt.idemKey();

    this.setData({ busy: true, tip: '正在上传你的哼唱…' });

    // 两阶段上传第一阶段：二进制直传，比 base64 省 33% 上行流量
    let buf;
    try {
      buf = wx.getFileSystemManager().readFileSync(this.data.tempFilePath);
    } catch (e) {
      this.setData({ busy: false, tip: '读取录音失败，请重录一次' });
      return;
    }

    const up = await api.uploadAudio(buf, 'audio/mpeg');
    if (!up.ok || !up.data || !up.data.audioId) {
      this.setData({ busy: false, tip: up.error || '上传失败，请重试' });
      return;
    }

    this.setData({ tip: '正在交给 AI…' });
    const gen = await api.generate({
      audioId: up.data.audioId,
      mimeType: 'audio/mpeg',
      idemKey: this._idemKey,
      knobs: {
        style: this.data.selectedStyle || '',
        structureMood: this.data.moodText,
        title: this.data.title || '',
      },
    });

    if (!gen.ok) {
      // 额度不足要单独引导去充值，别让用户对着一句「失败」发懵
      this._idemKey = null; // 这一次彻底失败，下次是新的创作，换新键
      this.setData({ busy: false, tip: gen.error || '生成失败' });
      if (gen.errorCode === 'INSUFFICIENT_CREDITS') {
        wx.showModal({
          title: '创作额度不足',
          content: '本次不扣费。到「我的」里看看怎么补充额度吧。',
          showCancel: false,
        });
      }
      return;
    }

    const jobId = gen.data.jobId || (gen.data.replayed ? '' : '');
    this._idemKey = null;
    if (!jobId) {
      this.setData({ busy: false, tip: '未拿到任务号，请重试' });
      return;
    }

    app.globalData.pendingJobId = jobId;
    wx.navigateTo({ url: `/pages/generating/generating?jobId=${encodeURIComponent(jobId)}` });
    this.setData({ busy: false, hasTake: false, tempFilePath: '', seconds: 0, tip: '' });
  },
});
