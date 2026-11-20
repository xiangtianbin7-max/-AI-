const api = require('../../utils/api.js');
const fmt = require('../../utils/format.js');
const audioUtil = require('../../utils/audio.js');
const voiceConsent = require('../../utils/voiceConsent.js');
const session = require('../../utils/session.js');
const pendingSubmission = require('../../utils/pendingSubmission.js');
const pendingCreation = require('../../utils/pendingCreation.js');

const app = getApp();

const MAX_SEC = 30;
const MIN_SEC = 5;
const IDEAL_MIN_SEC = 8;
const IDEAL_MAX_SEC = 15;
const IDLE_HINTS = [
  '想到“这句必须做成歌”，按住红键试一试',
  '哼两句调子、说句情话，AI 自动谱曲',
  '录下窗外的雨声、猫咪呼噜，还你一首专属歌',
  '无论跑调，还是随口唠嗑，都是独一无二的旋律',
  '旅行到了海边，把这里的声音留下来',
];

// 与网页端 WorkstationHardware 使用同一套产品语言：曲风 / 情绪 / 配器。
// 用户第一次不用理解参数——录完后 Qwen 会给三个旋钮推荐落点；熟练后可自己逐个转。
const MUSIC_STYLES = [
  { id: 'rock', name: '热血摇滚', enName: 'ROCK', description: '激情电吉他与澎湃重鼓点', sunoTag: 'rock' },
  { id: 'guofeng', name: '东方国风', enName: 'ORIENTAL', description: '东方器乐与五声音阶', sunoTag: 'chinese traditional fusion' },
  { id: 'rap', name: '律动说唱', enName: 'RAP', description: '重低音与切分节奏', sunoTag: 'hip hop, rap' },
  { id: 'folk', name: '温暖民谣', enName: 'FOLK', description: '原声木吉他与叙事感', sunoTag: 'indie folk, acoustic' },
  { id: 'pop', name: '阳光流行', enName: 'POP', description: '抓耳副歌与明亮声线', sunoTag: 'modern pop' },
  { id: 'jazz', name: '松弛爵士', enName: 'JAZZ', description: '复古电钢琴与慵懒律动', sunoTag: 'jazz, lounge' },
  { id: 'musicbox', name: '治愈八音盒', enName: 'MUSIC BOX', description: '清脆、童真、轻柔', sunoTag: 'music box, gentle' },
  { id: 'edm', name: '未来电子', enName: 'ELECTRONIC', description: '合成器与高能节拍', sunoTag: 'electronic, synth pop' },
];

const MOOD_PRESETS = [
  { id: 'healing', name: '治愈温暖', enName: 'HEALING', sunoMood: 'warm, healing, intimate, emotionally gentle' },
  { id: 'passionate', name: '激昂澎湃', enName: 'PASSION', sunoMood: 'passionate, energetic, building to a strong climax' },
  { id: 'romantic', name: '浪漫唯美', enName: 'ROMANTIC', sunoMood: 'romantic, cinematic, tender and lyrical' },
  { id: 'nostalgic', name: '复古怀旧', enName: 'NOSTALGIC', sunoMood: 'nostalgic, warm vintage feeling, memorable chorus' },
  { id: 'joyful', name: '欢快雀跃', enName: 'JOYFUL', sunoMood: 'joyful, playful, bright and catchy' },
];

const TRACK_PRESETS = [
  { id: 'band', name: '丰满全乐队', enName: 'FULL BAND', instruments: ['drums', 'bass', 'guitar', 'keys'], instrumental: false },
  { id: 'guitar', name: '原声木吉他', enName: 'GUITAR', instruments: ['acoustic guitar'], instrumental: false },
  { id: 'piano', name: '深情钢琴', enName: 'PIANO', instruments: ['piano', 'soft strings'], instrumental: false },
  { id: 'instrumental', name: '纯伴奏器乐', enName: 'INSTRUMENTAL', instruments: ['cinematic instruments'], instrumental: true },
];

function angle(index, total) {
  if (total <= 1) return 0;
  return Math.round(-120 + (240 * index) / (total - 1));
}

function timeText(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  return '00:' + String(s).padStart(2, '0') + ':00';
}

function indexOfId(list, id, fallback) {
  const i = list.findIndex((x) => x.id === id);
  return i >= 0 ? i : fallback;
}

Page({
  data: {
    recording: false,
    seconds: 0,
    timeText: '00:00:00',
    clockText: '',
    creditLabel: '',
    captureProgress: 0,
    // Original idle waveform is decorative, not a microphone measurement.
    idleWave: Array.from({ length: 30 }, (_, i) => Math.round((Math.abs(Math.sin(i * .45)) * 36 + (i % 3 === 0 ? 12 : 6)) * 2)),
    busy: false,
    analyzing: false,
    hasTake: false,
    tempFilePath: '',
    durationSec: 0,
    audioId: '',
    analysisTicket: '',
    analysisReason: '',
    aiState: 'AI READY',

    styles: MUSIC_STYLES,
    moods: MOOD_PRESETS,
    tracks: TRACK_PRESETS,
    selectedStyle: 'rock',
    selectedMood: 'healing',
    selectedTrack: 'band',
    styleIndex: 0,
    moodIndex: 0,
    trackIndex: 0,
    styleAngle: angle(0, MUSIC_STYLES.length),
    moodAngle: angle(0, MOOD_PRESETS.length),
    trackAngle: angle(0, TRACK_PRESETS.length),

    playing: false,
    screenHint: '随便录点什么',
    idleHint: IDLE_HINTS[0],
    pendingJobId: '',
    pendingSubmission: false,
    tip: '',
    maxSec: MAX_SEC,
  },

  onLoad() {
    this._updateClock();
    this._analysisSeq = 0;
    this.recorder = wx.getRecorderManager();
    this.recorder.onStart(() => {
      this.setData({
        recording: true,
        seconds: 0,
        timeText: '00:00:00',
        captureProgress: 0,
        tip: '',
        screenHint: '正在拾取声音…',
        aiState: 'REC',
      });
      this._tick();
    });
    this.recorder.onStop((res) => this._onStop(res));
    this.recorder.onError((err) => {
      this.setData({
        recording: false,
        aiState: 'AI READY',
        tip: '录音失败：' + ((err && err.errMsg) || '未知错误'),
      });
    });
  },

  onShow() {
    const pending = pendingCreation.get();
    this.setData({ pendingJobId: app.globalData.pendingJobId || (pending && pending.jobId) || '', pendingSubmission: !!pendingSubmission.get() });
    this._clearHints();
    this._hintTimer = setInterval(() => {
      // Keep every existing business/error message intact; only the idle copy rotates.
      if (this.data.recording || this.data.hasTake || this.data.busy || this.data.analyzing || this.data.tip) return;
      this._hintIndex = ((this._hintIndex || 0) + 1) % IDLE_HINTS.length;
      this.setData({ idleHint: IDLE_HINTS[this._hintIndex] });
    }, 4000);
    this._updateClock();
    this._clearClock();
    this._clockTimer = setInterval(() => this._updateClock(), 60000);
    api.getAccount().then((r) => {
      if (!r.ok) return;
      const a = r.data && (r.data.account || r.data);
      if (!a) return;
      this.setData({ creditLabel: a.trialAvailable ? '首次免费' : '余量:' + (Number(a.remaining) || 0) + '首' });
    });
  },

  onHide() {
    this._clearHints();
    this._clearClock();
    if (this.audioCtx) this.audioCtx.stop();
  },

  _updateClock() {
    const d = new Date();
    const h = d.getHours();
    this.setData({ clockText: String(h % 12 || 12).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + (h >= 12 ? ' PM' : ' AM') });
  },

  _clearClock() {
    if (this._clockTimer) clearInterval(this._clockTimer);
    this._clockTimer = null;
  },

  _clearHints() {
    if (this._hintTimer) clearInterval(this._hintTimer);
    this._hintTimer = null;
  },

  resumeCreation() {
    if (!this.data.pendingJobId) return;
    wx.navigateTo({ url: '/pages/generating/generating?jobId=' + encodeURIComponent(this.data.pendingJobId) });
  },

  async recoverSubmission() {
    if (this.data.busy) return;
    const pending = pendingSubmission.get();
    if (!pending) { this.setData({ pendingSubmission: false }); return; }
    this.setData({ busy: true, tip: '', screenHint: '正在查询上次创作…' });
    if (!session.getToken() || !session.getUserId()) await api.ensureSession();
    if (session.getUserId() !== pending.userId) {
      this.setData({ busy: false, tip: '请使用发起创作时的微信账号查询。', screenHint: '暂时无法查询' });
      return;
    }
    let r;
    try { r = await api.recoverGeneration(pending.key); }
    catch (e) { r = { ok: false }; }
    if (session.getUserId() !== pending.userId) {
      this.setData({ busy: false, tip: '登录账号已变化，请使用原账号查询。', screenHint: '暂时无法查询' });
      return;
    }
    if (r.ok && r.data && r.data.status === 'found' && r.data.jobId) {
      const jobId = r.data.jobId;
      pendingCreation.remember(jobId);
      app.globalData.pendingJobId = jobId;
      pendingSubmission.clear(pending.key);
      this.setData({ busy: false, pendingSubmission: !!pendingSubmission.get(), pendingJobId: jobId, tip: '' });
      wx.navigateTo({ url: '/pages/generating/generating?jobId=' + encodeURIComponent(jobId) });
      return;
    }
    const tip = r.ok && r.data && r.data.status === 'pending'
      ? '上次创作仍在确认中，请稍后再查询。'
      : '暂时无法确认上次创作，请稍后再查，也可到作品库查看。';
    this.setData({ busy: false, tip, screenHint: '上次创作待确认' });
  },

  goWorks() {
    wx.switchTab({ url: '/pages/works/works' });
  },

  onUnload() {
    this._clearHints();
    this._clearClock();
    this._analysisSeq += 1;
    this._clearTick();
    if (this.recorder && this.data.recording) {
      try { this.recorder.stop(); } catch (e) { /* 页面已卸载 */ }
    }
    if (this.audioCtx) {
      try { this.audioCtx.destroy(); } catch (e) { /* noop */ }
      this.audioCtx = null;
    }
  },

  _audioCtx() {
    if (!this.audioCtx) {
      this.audioCtx = audioUtil.createInnerAudioContext({
        onEnded: () => this.setData({ playing: false }),
        onStop: () => this.setData({ playing: false }),
        onError: () => this.setData({ playing: false, tip: '试听播放失败，请确认手机媒体音量已打开' }),
      });
    }
    return this.audioCtx;
  },

  togglePlay() {
    if (!this.data.tempFilePath) {
      wx.showToast({ title: '先录一个声音', icon: 'none' });
      return;
    }
    const ctx = this._audioCtx();
    if (this.data.playing) {
      ctx.pause();
      this.setData({ playing: false, screenHint: '试听已暂停' });
      return;
    }
    ctx.src = this.data.tempFilePath;
    audioUtil.play(ctx);
    this.setData({ playing: true, screenHint: '正在回放刚才的声音' });
  },

  _tick() {
    this._clearTick();
    this.timer = setInterval(() => {
      const s = this.data.seconds + 1;
      if (s >= MAX_SEC) {
        this.setData({ seconds: MAX_SEC, timeText: timeText(MAX_SEC), captureProgress: 100, screenHint: '采样很充分，正在自动收尾' });
        this.stopRecord();
        return;
      }
      let hint = '正在拾取声音…';
      if (s >= IDEAL_MIN_SEC && s <= IDEAL_MAX_SEC) {
        hint = '✓ 已经够用了 · 可随时松开';
      } else if (s > IDEAL_MAX_SEC) {
        hint = '✓ 采样很充分 · 也可以继续';
      } else if (s >= MIN_SEC) {
        hint = '已经可用 · 再多一点会听得更充分';
      }
      this.setData({ seconds: s, timeText: timeText(s), captureProgress: Math.floor(s / MAX_SEC * 100), screenHint: hint });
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
    if (this.data.pendingSubmission || pendingSubmission.get()) {
      this.setData({ tip: '请先查询上次创作，避免重复提交。' });
      return;
    }
    if (this.data.recording || this.data.busy || this.data.analyzing) return;
    this._analysisSeq += 1;
    // 声音/声纹属于敏感个人信息：单独同意必须先于微信麦克风授权。
    // 不允许用系统 scope.record 授权替代业务侧的独立知情同意。
    if (!voiceConsent.has()) {
      wx.navigateTo({ url: '/pages/voice-consent/voice-consent?from=record' });
      return;
    }
    wx.authorize({
      scope: 'scope.record',
      success: () => this._doStart(),
      fail: () => {
        wx.showModal({
          title: '需要麦克风权限',
          content: '录一段你的声音，AI 才能还你两首歌。请允许使用麦克风。',
          confirmText: '去设置',
          success: (r) => { if (r.confirm) wx.openSetting(); },
        });
      },
    });
  },

  _doStart() {
    if (this.audioCtx) {
      try { this.audioCtx.stop(); } catch (e) { /* noop */ }
    }
    this.setData({
      tip: '',
      hasTake: false,
      tempFilePath: '',
      audioId: '',
      analysisTicket: '',
      analysisReason: '',
      playing: false,
    });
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
    const path = tooShort ? '' : (res && res.tempFilePath) || '';

    this.setData({
      recording: false,
      seconds: d,
      timeText: timeText(d),
      hasTake: !tooShort && !!path,
      tempFilePath: path,
      durationSec: d,
      captureProgress: tooShort ? 0 : 100,
      playing: false,
      aiState: 'AI READY',
      screenHint: tooShort ? '太短了，再录一点' : '声音已收到 · 正在听',
      tip: tooShort ? ('至少录 ' + MIN_SEC + ' 秒') : '',
    });

    if (!tooShort && path) this._prepareAnalysis(path);
  },

  async _prepareAnalysis(filePath) {
    const seq = ++this._analysisSeq;
    this.setData({
      analyzing: true,
      aiState: 'AI LISTENING',
      screenHint: '正在听：嗓音、韵律和内容',
      tip: '',
    });

    let buf;
    try {
      buf = wx.getFileSystemManager().readFileSync(filePath);
    } catch (e) {
      if (seq === this._analysisSeq) this._useRandomInspiration('读取录音失败，先给你一组随机灵感');
      return;
    }

    const up = await api.uploadAudio(buf, 'audio/mpeg');
    if (seq !== this._analysisSeq) return;
    if (!up.ok || !up.data || !up.data.audioId) {
      this._useRandomInspiration('声音分析暂时不可用，先给你一组随机灵感');
      return;
    }

    this.setData({ audioId: up.data.audioId });
    const preview = await api.analyzeAudio({ audioId: up.data.audioId, mimeType: 'audio/mpeg' });
    if (seq !== this._analysisSeq) return;

    if (!preview.ok || !preview.data || !preview.data.analysis) {
      this._useRandomInspiration('声音分析暂时没返回，先给你一组随机灵感');
      return;
    }

    const a = preview.data.analysis || {};
    const styleIndex = indexOfId(MUSIC_STYLES, a.recommendedStyle, this.data.styleIndex);
    const moodIndex = indexOfId(MOOD_PRESETS, a.recommendedMood, this.data.moodIndex);
    const trackIndex = indexOfId(TRACK_PRESETS, a.recommendedTrack, this.data.trackIndex);

    this.setData({
      analyzing: false,
      aiState: 'AI READY',
      analysisTicket: preview.data.analysisTicket || '',
      analysisReason: a.recommendationReason || '',
      selectedStyle: MUSIC_STYLES[styleIndex].id,
      selectedMood: MOOD_PRESETS[moodIndex].id,
      selectedTrack: TRACK_PRESETS[trackIndex].id,
      styleIndex,
      moodIndex,
      trackIndex,
      styleAngle: angle(styleIndex, MUSIC_STYLES.length),
      moodAngle: angle(moodIndex, MOOD_PRESETS.length),
      trackAngle: angle(trackIndex, TRACK_PRESETS.length),
      screenHint: '✓ 听懂了 · 三个旋钮已自动调好',
      tip: a.recommendationReason || '',
    });
  },

  _useRandomInspiration(message) {
    const styleIndex = Math.floor(Math.random() * MUSIC_STYLES.length);
    const moodIndex = Math.floor(Math.random() * MOOD_PRESETS.length);
    const trackIndex = Math.floor(Math.random() * TRACK_PRESETS.length);
    this.setData({
      analyzing: false,
      aiState: 'AI READY',
      selectedStyle: MUSIC_STYLES[styleIndex].id,
      selectedMood: MOOD_PRESETS[moodIndex].id,
      selectedTrack: TRACK_PRESETS[trackIndex].id,
      styleIndex,
      moodIndex,
      trackIndex,
      styleAngle: angle(styleIndex, MUSIC_STYLES.length),
      moodAngle: angle(moodIndex, MOOD_PRESETS.length),
      trackAngle: angle(trackIndex, TRACK_PRESETS.length),
      screenHint: '🎲 随机灵感已就位 · 也可以自己转',
      tip: message || '',
    });
  },

  retake() {
    if (this.data.busy || this.data.pendingSubmission || pendingSubmission.get()) return;
    this._analysisSeq += 1;
    if (this.audioCtx) {
      try { this.audioCtx.stop(); } catch (e) { /* noop */ }
    }
    this.setData({
      analyzing: false,
      aiState: 'AI READY',
      hasTake: false,
      tempFilePath: '',
      audioId: '',
      analysisTicket: '',
      analysisReason: '',
      seconds: 0,
      timeText: '00:00:00',
      captureProgress: 0,
      playing: false,
      tip: '',
      screenHint: '随便录点什么',
    });
  },

  rotateStyle() {
    if (this.data.analyzing) return;
    const i = (this.data.styleIndex + 1) % MUSIC_STYLES.length;
    this.setData({
      styleIndex: i,
      selectedStyle: MUSIC_STYLES[i].id,
      styleAngle: angle(i, MUSIC_STYLES.length),
      screenHint: '曲风 · ' + MUSIC_STYLES[i].name,
    });
  },

  rotateMood() {
    if (this.data.analyzing) return;
    const i = (this.data.moodIndex + 1) % MOOD_PRESETS.length;
    this.setData({
      moodIndex: i,
      selectedMood: MOOD_PRESETS[i].id,
      moodAngle: angle(i, MOOD_PRESETS.length),
      screenHint: '情绪 · ' + MOOD_PRESETS[i].name,
    });
  },

  rotateTrack() {
    if (this.data.analyzing) return;
    const i = (this.data.trackIndex + 1) % TRACK_PRESETS.length;
    this.setData({
      trackIndex: i,
      selectedTrack: TRACK_PRESETS[i].id,
      trackAngle: angle(i, TRACK_PRESETS.length),
      screenHint: '配器 · ' + TRACK_PRESETS[i].name,
    });
  },

  // ---------------- 提交 ----------------

  async submit() {
    if (this.data.pendingSubmission || pendingSubmission.get()) return this.recoverSubmission();
    if (this.data.busy || !this.data.tempFilePath) return;
    if (this.data.analyzing) {
      wx.showToast({ title: 'AI 还在听声音', icon: 'none' });
      return;
    }

    if (!this._idemKey) this._idemKey = fmt.idemKey();
    this.setData({ busy: true, screenHint: '正在把声音送进录音棚…', tip: '' });

    let audioId = this.data.audioId;
    if (!audioId) {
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
      audioId = up.data.audioId;
      this.setData({ audioId });
    }

    const style = MUSIC_STYLES[this.data.styleIndex] || MUSIC_STYLES[3];
    const mood = MOOD_PRESETS[this.data.moodIndex] || MOOD_PRESETS[0];
    const track = TRACK_PRESETS[this.data.trackIndex] || TRACK_PRESETS[0];

    const owner = session.getUserId();
    if (!owner || !pendingSubmission.remember(this._idemKey, owner)) {
      this.setData({ busy: false, tip: '暂时无法保存创作恢复信息，请检查登录或存储空间后重试。' });
      return;
    }
    this.setData({ pendingSubmission: true });
    let gen;
    try { gen = await api.generate({
      audioId,
      mimeType: 'audio/mpeg',
      idemKey: this._idemKey,
      expectedUserId: owner,
      analysisTicket: this.data.analysisTicket,
      knobs: {
        style: style.sunoTag || style.id,
        structureMood: mood.sunoMood,
        instruments: track.instruments,
        makeInstrumental: !!track.instrumental,
      },
    }); } catch (e) { gen = { ok: false, status: 0 }; }

    if (!gen.ok) {
      const uncertain = !gen.status || gen.status >= 500 || gen.errorCode === 'IDEMPOTENT_IN_FLIGHT';
      if (!uncertain) { pendingSubmission.clear(this._idemKey); this._idemKey = null; }
      this.setData({ busy: false, pendingSubmission: !!pendingSubmission.get(), screenHint: uncertain ? '上次创作待确认' : '这次没有成功', tip: uncertain ? '提交结果尚未确认，请先查询上次创作。' : (gen.error || '生成失败') });
      if (gen.errorCode === 'INSUFFICIENT_CREDITS') {
        wx.showModal({
          title: '创作额度不足',
          content: '本次不扣次数。到「创作额度」里补充次数后再来。',
          showCancel: false,
        });
      }
      return;
    }

    const jobId = gen.data && gen.data.jobId;
    if (!jobId) {
      this.setData({ busy: false, tip: '暂未收到任务号，请先查询上次创作。' });
      return;
    }

    app.globalData.pendingJobId = jobId;
    pendingCreation.remember(jobId);
    pendingSubmission.clear(this._idemKey);
    this._idemKey = null;
    wx.navigateTo({ url: '/pages/generating/generating?jobId=' + encodeURIComponent(jobId) });
    this.setData({
      busy: false,
      pendingSubmission: !!pendingSubmission.get(),
      hasTake: false,
      tempFilePath: '',
      audioId: '',
      analysisTicket: '',
      seconds: 0,
      timeText: '00:00:00',
      captureProgress: 0,
      tip: '',
      screenHint: '随便录点什么',
    });
  },
});
