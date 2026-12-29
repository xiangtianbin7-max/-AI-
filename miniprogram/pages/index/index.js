const api = require('../../utils/api.js');
const fmt = require('../../utils/format.js');
const audioUtil = require('../../utils/audio.js');
const voiceConsent = require('../../utils/voiceConsent.js');
const session = require('../../utils/session.js');
const pendingSubmission = require('../../utils/pendingSubmission.js');
const pendingCreation = require('../../utils/pendingCreation.js');
const tracker = require('../../utils/track.js');
const shareRef = require('../../utils/shareRef.js');
const purchase = require('../../utils/purchase.js');

const app = getApp();

const MAX_SEC = 30;
const MIN_SEC = 5;
const IDEAL_MIN_SEC = 8;
const IDEAL_MAX_SEC = 15;
// 按下不到这个时长就松开，视为"点按"：保持录音，再点一下结束。
// 解决"不知道要按住"的新用户一点就松、录音只有零点几秒的问题。
const TAP_MS = 450;

const IDLE_HEADLINE = '按住录音键，哼两句';
const IDLE_HINTS = [
  '哼一段调子、说句心里话，AI 帮你谱成歌',
  '录下窗外的雨声、猫咪呼噜，还你一首专属歌',
  '跑调也没关系，随口唠嗑也能变成旋律',
  '旅行到了海边，把这里的声音留下来',
  '想到“这句必须做成歌”，就按住录音键试一试',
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
  { id: 'sad', name: '伤感心碎', enName: 'SAD', sunoMood: 'melancholic, heartbreak, minor key' },
  { id: 'epic', name: '史诗恢弘', enName: 'EPIC', sunoMood: 'epic, cinematic, soaring' },
  { id: 'dark', name: '暗黑酷感', enName: 'DARK', sunoMood: 'dark, moody, heavy low end' },
];

const TRACK_PRESETS = [
  { id: 'band', name: '丰满全乐队', enName: 'FULL BAND', instruments: ['drums', 'bass', 'guitar', 'keys'], instrumental: false },
  { id: 'guitar', name: '原声木吉他', enName: 'GUITAR', instruments: ['acoustic guitar'], instrumental: false },
  { id: 'piano', name: '深情钢琴', enName: 'PIANO', instruments: ['piano', 'soft strings'], instrumental: false },
  { id: 'orchestral', name: '管弦交响', enName: 'ORCHESTRA', instruments: ['orchestral strings', 'brass', 'choir'], instrumental: false },
  { id: 'electronic', name: '电子合成器', enName: 'SYNTH', instruments: ['synthesizers', '808 bass', 'drum machine'], instrumental: false },
  { id: 'chinese', name: '东方民乐', enName: 'CHINESE', instruments: ['guzheng', 'dizi', 'pipa'], instrumental: false },
  { id: 'toy', name: '童趣小乐器', enName: 'TOY', instruments: ['ukulele', 'glockenspiel', 'toy piano'], instrumental: false },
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

function recordingHint(s) {
  if (s >= IDEAL_MIN_SEC && s <= IDEAL_MAX_SEC) return '✓ 已经够用了 · 可随时结束';
  if (s > IDEAL_MAX_SEC) return '✓ 采样很充分 · 也可以继续';
  if (s >= MIN_SEC) return '可以用了 · 再多一点更好听';
  return '正在听… 至少 ' + MIN_SEC + ' 秒';
}

const READY_SUBLINE = '点右侧「生成」，AI 会写成两首歌';

/** 可用窗口高度换算成 rpx；矮屏用紧凑布局，避免录音键掉到首屏以下。 */
function isCompactScreen() {
  try {
    const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
    if (!info || !info.windowWidth || !info.windowHeight) return false;
    return (info.windowHeight * 750) / info.windowWidth < 1240;
  } catch (e) {
    return false;
  }
}

Page({
  data: {
    // 次数用完时就地购买：录音保留，付完自动开始生成
    buySheet: false,
    buyPackages: [],
    buyPaying: '',
    recording: false,
    tapMode: false,
    seconds: 0,
    timeText: '00:00:00',
    recSecondsText: '0 秒',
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
    headline: IDLE_HEADLINE,
    subline: IDLE_HINTS[0],
    pendingJobId: '',
    pendingSubmission: false,
    tip: '',
    maxSec: MAX_SEC,
    // 矮屏（如 iPhone SE / 8，可用高度 < 1240rpx）收紧布局，保证录音键在首屏可见
    compact: false,
  },

  onLoad() {
    this.setData({ compact: isCompactScreen() });
    // 「歌做好了」订阅消息：服务器配了模板才会弹授权
    this._songReadyTmpl = '';
    api.getNotifyConfig().then((r) => {
      this._songReadyTmpl = (r && r.ok && r.data && r.data.songReadyTemplateId) || '';
    }).catch(() => {});
    this._updateClock();
    this._analysisSeq = 0;
    this._holding = false;
    this.recorder = wx.getRecorderManager();
    this.recorder.onStart(() => {
      this._startPending = false;
      // 手指已经离开（点按，或首次授权弹窗打断了按住）→ 进入点按模式，再点一下结束。
      const tapMode = !this._holding;
      this.setData({
        recording: true,
        tapMode,
        seconds: 0,
        timeText: '00:00:00',
        recSecondsText: '0 秒',
        captureProgress: 0,
        tip: '',
        headline: recordingHint(0),
        subline: tapMode ? '点按模式 · 再点一下录音键结束' : '松开录音键就结束录音',
        aiState: 'REC',
      });
      try { wx.vibrateShort && wx.vibrateShort({ type: 'medium' }); } catch (e) { /* 震动不可用不影响录音 */ }
      this._tick();
    });
    this.recorder.onStop((res) => this._onStop(res));
    this.recorder.onError((err) => {
      this._startPending = false;
      this._clearTick();
      this.setData({
        recording: false,
        tapMode: false,
        aiState: 'AI READY',
        headline: '录音没有开始',
        subline: '请确认麦克风未被其他应用占用，再按住录音键试一次',
        tip: '录音失败：' + ((err && err.errMsg) || '未知错误'),
      });
    });
  },

  onShow() {
    tracker.enter('index');
    const pending = pendingCreation.get();
    const hasPendingSubmission = !!pendingSubmission.get();
    this.setData({ pendingJobId: app.globalData.pendingJobId || (pending && pending.jobId) || '', pendingSubmission: hasPendingSubmission });
    if (hasPendingSubmission && !this.data.busy && !this.data.recording) {
      this.setData({ headline: '上次创作待确认', subline: '点上方「查询创作」，避免重复扣次' });
    }
    this._clearHints();
    this._hintTimer = setInterval(() => {
      // 只在完全空闲时轮换灵感提示；任何业务/错误信息都不被覆盖。
      if (this.data.recording || this.data.hasTake || this.data.busy || this.data.analyzing || this.data.tip || this.data.pendingSubmission) return;
      this._hintIndex = ((this._hintIndex || 0) + 1) % IDLE_HINTS.length;
      this.setData({ headline: IDLE_HEADLINE, subline: IDLE_HINTS[this._hintIndex] });
    }, 4000);
    this._updateClock();
    this._clearClock();
    this._clockTimer = setInterval(() => this._updateClock(), 60000);
    api.getAccount().then((r) => {
      if (!r.ok) return;
      const a = r.data && (r.data.account || r.data);
      if (!a) return;
      this.setData({ creditLabel: a.trialAvailable ? '首次免费' : '余量:' + (Number(a.remaining) || 0) + '次' });
    });
  },

  onHide() {
    tracker.leave('index');
    this._clearHints();
    this._clearClock();
    if (this.audioCtx) this.audioCtx.stop();
    // 切到别的页面时不能让录音继续在后台跑。
    if (this.data.recording) this.stopRecord();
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
    tracker.track('home_action', { action: 'resume' });
    wx.navigateTo({ url: '/pages/generating/generating?jobId=' + encodeURIComponent(this.data.pendingJobId) });
  },

  async recoverSubmission() {
    if (this.data.busy) return;
    tracker.track('home_action', { action: 'recover' });
    const pending = pendingSubmission.get();
    if (!pending) { this.setData({ pendingSubmission: false }); return; }
    this.setData({ busy: true, tip: '', headline: '正在查询上次创作…', subline: '请稍候' });
    if (!session.getToken() || !session.getUserId()) await api.ensureSession();
    if (session.getUserId() !== pending.userId) {
      this.setData({ busy: false, tip: '请使用发起创作时的微信账号查询。', headline: '暂时无法查询', subline: '' });
      return;
    }
    let r;
    try { r = await api.recoverGeneration(pending.key); }
    catch (e) { r = { ok: false }; }
    if (session.getUserId() !== pending.userId) {
      this.setData({ busy: false, tip: '登录账号已变化，请使用原账号查询。', headline: '暂时无法查询', subline: '' });
      return;
    }
    if (r.ok && r.data && r.data.status === 'found' && r.data.jobId) {
      const jobId = r.data.jobId;
      pendingCreation.remember(jobId);
      app.globalData.pendingJobId = jobId;
      pendingSubmission.clear(pending.key);
      this.setData({ busy: false, pendingSubmission: !!pendingSubmission.get(), pendingJobId: jobId, tip: '', headline: IDLE_HEADLINE, subline: IDLE_HINTS[0] });
      wx.navigateTo({ url: '/pages/generating/generating?jobId=' + encodeURIComponent(jobId) });
      return;
    }
    const tip = r.ok && r.data && r.data.status === 'pending'
      ? '上次创作仍在确认中，请稍后再查询。'
      : '暂时无法确认上次创作，请稍后再查，也可到作品库查看。';
    this.setData({ busy: false, tip, headline: '上次创作待确认', subline: '稍后再点上方「查询创作」' });
  },

  goWorks() {
    tracker.track('home_action', { action: 'works' });
    wx.switchTab({ url: '/pages/works/works' });
  },

  onUnload() {
    tracker.leave('index');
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
    tracker.track('home_action', { action: 'play_take' });
    if (!this.data.tempFilePath) {
      wx.showToast({ title: '先按住录音键录一段', icon: 'none' });
      return;
    }
    const ctx = this._audioCtx();
    if (this.data.playing) {
      ctx.pause();
      this.setData({ playing: false, subline: '试听已暂停' });
      return;
    }
    ctx.src = this.data.tempFilePath;
    audioUtil.play(ctx);
    this.setData({ playing: true, subline: '正在回放刚才的声音' });
  },

  _tick() {
    this._clearTick();
    this.timer = setInterval(() => {
      const s = this.data.seconds + 1;
      if (s >= MAX_SEC) {
        this.setData({ seconds: MAX_SEC, timeText: timeText(MAX_SEC), recSecondsText: MAX_SEC + ' 秒', captureProgress: 100, headline: '采样很充分，正在自动收尾' });
        this.stopRecord();
        return;
      }
      if (s === MIN_SEC || s === IDEAL_MIN_SEC) {
        try { wx.vibrateShort && wx.vibrateShort({ type: 'light' }); } catch (e) { /* noop */ }
      }
      this.setData({
        seconds: s,
        timeText: timeText(s),
        recSecondsText: s + ' 秒',
        captureProgress: Math.floor(s / MAX_SEC * 100),
        headline: recordingHint(s),
      });
    }, 1000);
  },

  _clearTick() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  },

  // ---------------- 录音（按住 / 点按 两种方式都支持） ----------------

  onRecTouchStart() {
    if (!this.data.recording) tracker.track('home_action', { action: 'record' });
    this._pressAt = Date.now();
    this._holding = true;
    if (this.data.recording) {
      // 点按模式下再点一次 = 结束；按住模式下不会走到这里。
      this._holding = false;
      this.stopRecord();
      return;
    }
    if (this._startPending) return;
    this.startRecord();
  },

  onRecTouchEnd() {
    const held = Date.now() - (this._pressAt || 0);
    const wasHolding = this._holding;
    this._holding = false;
    if (!wasHolding || !this.data.recording) return; // 尚未开始：onStart 会自动进入点按模式
    if (held < TAP_MS) {
      this.setData({ tapMode: true, subline: '点按模式 · 再点一下录音键结束' });
      return;
    }
    this.stopRecord();
  },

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
      this._holding = false;
      wx.navigateTo({ url: '/pages/voice-consent/voice-consent?from=record' });
      return;
    }
    this._startPending = true;
    wx.authorize({
      scope: 'scope.record',
      success: () => this._doStart(),
      fail: () => {
        this._startPending = false;
        this._holding = false;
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
    this._recStartedAt = Date.now();
    tracker.track('record_start', { page: 'index' });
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
    try {
      this.recorder.start({
        duration: MAX_SEC * 1000,
        sampleRate: 44100,
        numberOfChannels: 1,
        encodeBitRate: 96000,
        format: 'mp3',
      });
    } catch (e) {
      this._startPending = false;
      this.setData({ tip: '录音没有开始，请再试一次' });
    }
  },

  stopRecord() {
    if (!this.data.recording) return;
    this.recorder.stop();
  },

  _onStop(res) {
    if (this._recStartedAt) {
      tracker.track('record_done', { sec: (Date.now() - this._recStartedAt) / 1000 });
      this._recStartedAt = 0;
    }
    this._clearTick();
    this._startPending = false;
    if (this.audioCtx) {
      try { this.audioCtx.stop(); } catch (e) { /* noop */ }
    }
    const d = Math.round((res && res.duration ? res.duration : this.data.seconds * 1000) / 1000);
    const tooShort = d < MIN_SEC;
    const path = tooShort ? '' : (res && res.tempFilePath) || '';

    this.setData({
      recording: false,
      tapMode: false,
      seconds: d,
      timeText: timeText(d),
      hasTake: !tooShort && !!path,
      tempFilePath: path,
      durationSec: d,
      captureProgress: tooShort ? 0 : Math.min(100, Math.floor(d / MAX_SEC * 100)),
      playing: false,
      aiState: 'AI READY',
      headline: tooShort ? '太短了，再录一点' : '✓ 录好了 · ' + d + ' 秒',
      subline: tooShort ? ('至少 ' + MIN_SEC + ' 秒 · 推荐 8–15 秒，可以点一下录音键再录') : READY_SUBLINE,
      tip: '',
    });

    if (!tooShort && path) {
      try { wx.setStorageSync('hum2_has_recorded', 1); } catch (e) { /* noop */ }
      this._prepareAnalysis(path);
    }
  },

  // 录完就在后台悄悄听（不挡「生成」）：先听完就把旋钮调好、把分析票据带给服务端省一次分析；
  // 用户等不及先点了生成，就由服务端在生成页第一步自己听（见 submit 的 autoKnobs）。
  async _prepareAnalysis(filePath) {
    const seq = ++this._analysisSeq;
    this.setData({ analyzing: true, tip: '' });

    let buf;
    try {
      buf = wx.getFileSystemManager().readFileSync(filePath);
    } catch (e) {
      if (seq === this._analysisSeq) this._useRandomInspiration('读取录音失败，先给你一组随机灵感');
      return;
    }

    // 上传结果共享给 submit：用户这时点了生成，就等这一次上传，不再传第二遍
    this._uploadPath = filePath;
    this._uploadP = api.uploadAudio(buf, 'audio/mpeg');
    const up = await this._uploadP;
    if (up && up.ok && up.data && up.data.audioId && this.data.tempFilePath === filePath && !this.data.audioId) {
      this.setData({ audioId: up.data.audioId });
    }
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
    // 新录音的推荐覆盖旋钮：之前拧过的记录作废，只有之后再亲手拧的才算「用户选的」
    this._chosen = {};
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
      subline: this.data.busy ? this.data.subline : '旋钮已按你的声音调好 · ' + READY_SUBLINE,
      tip: this.data.busy ? '' : (a.recommendationReason || ''),
    });
  },

  _useRandomInspiration(message) {
    this._chosen = {};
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
      subline: '🎲 随机灵感已就位 · ' + READY_SUBLINE,
      tip: message || '',
    });
  },

  retake() {
    if (!this.data.hasTake) {
      wx.showToast({ title: '还没有录音，直接按住录音键就好', icon: 'none' });
      return;
    }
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
      headline: IDLE_HEADLINE,
      subline: '已清空 · 准备好就按住录音键重新录',
    });
  },

  // 记录用户亲手拧过哪几个旋钮：服务端只把这些维度写进出歌标签，AI 自动推荐的留白，保证 A/B 两首有差异
  _markChosen(key) {
    if (!this._chosen) this._chosen = {};
    this._chosen[key] = true;
  },

  _knobFeedback(label) {
    // 录好后转旋钮：保留下一步提示，让用户知道调完还要点「生成」。
    return this.data.hasTake ? label + ' · 调好后点「生成」' : label;
  },

  rotateStyle() {
    if (this.data.analyzing) return;
    tracker.track('home_action', { action: 'knob_style' });
    this._markChosen('style');
    const i = (this.data.styleIndex + 1) % MUSIC_STYLES.length;
    this.setData({
      styleIndex: i,
      selectedStyle: MUSIC_STYLES[i].id,
      styleAngle: angle(i, MUSIC_STYLES.length),
      subline: this._knobFeedback('曲风 · ' + MUSIC_STYLES[i].name + '（' + MUSIC_STYLES[i].description + '）'),
    });
  },

  rotateMood() {
    if (this.data.analyzing) return;
    tracker.track('home_action', { action: 'knob_mood' });
    this._markChosen('mood');
    const i = (this.data.moodIndex + 1) % MOOD_PRESETS.length;
    this.setData({
      moodIndex: i,
      selectedMood: MOOD_PRESETS[i].id,
      moodAngle: angle(i, MOOD_PRESETS.length),
      subline: this._knobFeedback('情绪 · ' + MOOD_PRESETS[i].name),
    });
  },

  rotateTrack() {
    if (this.data.analyzing) return;
    tracker.track('home_action', { action: 'knob_track' });
    this._markChosen('track');
    const i = (this.data.trackIndex + 1) % TRACK_PRESETS.length;
    this.setData({
      trackIndex: i,
      selectedTrack: TRACK_PRESETS[i].id,
      trackAngle: angle(i, TRACK_PRESETS.length),
      subline: this._knobFeedback('配器 · ' + TRACK_PRESETS[i].name),
    });
  },

  // ---------------- 次数用完：就地购买 ----------------

  async _openBuySheet() {
    tracker.track('pay_open', { sku: 'sheet' });
    let status = null;
    try { status = await purchase.loadPayStatus(); } catch (e) { status = null; }
    if (!status || !status.canShowPurchase || !status.wxpayReady) {
      // 支付通道没开（或 iOS 未开虚拟支付）：退回原来的提示，引导去额度页
      wx.showModal({
        title: '创作次数用完了',
        content: '这次不扣次数，录音也还在。补充次数后回来，直接点「生成」就行。',
        confirmText: '去看看',
        cancelText: '稍后',
        success: (r) => { if (r.confirm) wx.switchTab({ url: '/pages/mine/mine' }); },
      });
      return;
    }
    this._paymentMode = status.paymentMode;
    this.setData({
      buySheet: true,
      buyPackages: purchase.PACKAGES.slice(),
      headline: '创作次数用完了',
      subline: '录音还在 · 选一个包，付完自动开始',
      tip: '',
    });
  },

  closeBuySheet() {
    if (this.data.buyPaying) return;
    this.setData({ buySheet: false, subline: '录音还在 · 补充次数后点「生成」' });
  },

  noop() {},

  async pickBuyPack(e) {
    if (this.data.buyPaying) return;
    const sku = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.sku) || '');
    if (!sku) return;
    tracker.track('pay_open', { sku });
    this.setData({ buyPaying: sku });
    let before = 0;
    try {
      const acc = await api.getAccount();
      before = (acc.ok && acc.data && Number(acc.data.remaining)) || 0;
    } catch (err) { before = 0; }
    try {
      const r = await purchase.buy(sku, {
        paymentMode: this._paymentMode,
        before,
        onStage: (stage) => {
          if (stage === 'ordering') wx.showLoading({ title: '准备微信支付' });
          else if (stage === 'paying') wx.hideLoading();
          else if (stage === 'crediting') wx.showLoading({ title: '次数入账中' });
        },
      });
      wx.hideLoading();
      if (!r.ok) {
        purchase.showFailure(r);
        return;
      }
      this.setData({ buySheet: false });
      if (r.credited) {
        wx.showToast({ title: '已到账，开始生成', icon: 'success' });
        // 录音还在：直接接着生成，不用用户再点一次
        setTimeout(() => this.submit(), 600);
      } else {
        wx.showModal({
          title: '支付已完成，正在确认',
          content: '到账一般只要几秒。到账后点「生成」，录音还在，不用重录。',
          showCancel: false,
        });
        this.setData({ subline: '支付已完成 · 到账后点「生成」' });
      }
    } catch (err) {
      wx.hideLoading();
      wx.showModal({ title: '暂时无法支付', content: String((err && err.message) || err || '支付失败'), showCancel: false });
    } finally {
      this.setData({ buyPaying: '' });
    }
  },

  // ---------------- 提交 ----------------

  /** 问一次「歌做好了通知我」。出歌要 1–2 分钟，切走的人靠这条消息回来听。 */
  _askSongReady() {
    const id = this._songReadyTmpl;
    if (!id || typeof wx.requestSubscribeMessage !== 'function') return Promise.resolve(false);
    return new Promise((resolve) => {
      wx.requestSubscribeMessage({
        tmplIds: [id],
        success: (res) => {
          const ok = res && res[id] === 'accept';
          tracker.track('notify_opt', { v: ok ? 'accept' : String((res && res[id]) || 'reject') });
          resolve(ok);
        },
        fail: () => resolve(false),
      });
    });
  },

  async submit(e) {
    if (this.data.pendingSubmission || pendingSubmission.get()) return this.recoverSubmission();
    if (this.data.busy) return;
    if (!this.data.tempFilePath) {
      wx.showToast({ title: '先按住录音键录一段声音', icon: 'none' });
      return;
    }
    // 后台分析还没回来也不挡：作废这次分析（它回来后不再改旋钮），由服务端在生成页第一步自己听
    const autoKnobs = Boolean(this.data.analyzing || !this.data.analysisTicket);
    if (this.data.analyzing) {
      this._analysisSeq += 1;
      this.setData({ analyzing: false, aiState: 'AI READY' });
    }

    // 必须在点击回调里同步发起（微信要求），所以放在第一个 await 之前；购买后自动续生成（非点击）不弹
    const songReadyAsk = e && e.type === 'tap' ? this._askSongReady() : Promise.resolve(false);

    if (!this._idemKey) this._idemKey = fmt.idemKey();
    this.setData({ busy: true, headline: '正在把声音送进录音棚…', subline: '请稍候，马上进入生成页', tip: '' });

    let audioId = this.data.audioId;
    if (!audioId && this._uploadP && this._uploadPath === this.data.tempFilePath) {
      const pending = await this._uploadP;
      if (pending && pending.ok && pending.data && pending.data.audioId) {
        audioId = pending.data.audioId;
        this.setData({ audioId });
      }
    }
    if (!audioId) {
      let buf;
      try {
        buf = wx.getFileSystemManager().readFileSync(this.data.tempFilePath);
      } catch (e) {
        this.setData({ busy: false, tip: '读取录音失败，请重录一次', headline: '这次没有成功', subline: '点「重录」再来一次' });
        return;
      }
      const up = await api.uploadAudio(buf, 'audio/mpeg');
      if (!up.ok || !up.data || !up.data.audioId) {
        this.setData({ busy: false, tip: up.error || '上传失败，请重试', headline: '上传没有成功', subline: '检查网络后再点「生成」' });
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
      this.setData({ busy: false, tip: '暂时无法保存创作恢复信息，请检查登录或存储空间后重试。', headline: '暂时无法提交', subline: '' });
      return;
    }
    this.setData({ pendingSubmission: true });
    let gen;
    const ref = shareRef.current();
    try { gen = await api.generate({
      audioId,
      refJob: ref ? ref.jobId : '',
      mimeType: 'audio/mpeg',
      idemKey: this._idemKey,
      expectedUserId: owner,
      analysisTicket: autoKnobs ? '' : this.data.analysisTicket,
      knobs: {
        style: style.sunoTag || style.id,
        // 旋钮刻度 id：服务端按 id 选配方；上面的文字留给旧服务端
        styleId: style.id,
        moodId: mood.id,
        trackId: track.id,
        structureMood: mood.sunoMood,
        instruments: track.instruments,
        makeInstrumental: !!track.instrumental,
        chosen: Object.keys(this._chosen || {}),
        // 没等到本地分析：没亲手拧过的旋钮交给服务端按这次分析补齐
        ...(autoKnobs ? { autoKnobs: true } : {}),
      },
    }); } catch (e) { gen = { ok: false, status: 0 }; }

    if (!gen.ok) {
      const uncertain = !gen.status || gen.status >= 500 || gen.errorCode === 'IDEMPOTENT_IN_FLIGHT';
      if (!uncertain) { pendingSubmission.clear(this._idemKey); this._idemKey = null; }
      this.setData({
        busy: false,
        pendingSubmission: !!pendingSubmission.get(),
        headline: uncertain ? '上次创作待确认' : '这次没有成功',
        subline: uncertain ? '点上方「查询创作」，不会重复扣次' : '可以再点一次「生成」',
        tip: uncertain ? '提交结果尚未确认，请先查询上次创作。' : (gen.error || '生成失败'),
      });
      if (gen.errorCode === 'INSUFFICIENT_CREDITS') this._openBuySheet();
      return;
    }

    const jobId = gen.data && gen.data.jobId;
    if (!jobId) {
      this.setData({ busy: false, tip: '暂未收到任务号，请先查询上次创作。' });
      return;
    }

    songReadyAsk.then((ok) => { if (ok) api.subscribeSongReady(jobId).catch(() => {}); });
    app.globalData.pendingJobId = jobId;
    pendingCreation.remember(jobId);
    shareRef.consume(jobId);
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
      headline: IDLE_HEADLINE,
      subline: '想再来一首？按住录音键继续录',
    });
  },
});
