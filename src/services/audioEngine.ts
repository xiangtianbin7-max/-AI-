/**
 * Audio Engine —— 录音 / 播放
 *
 * 播放策略（按优先级）：
 *   1. 真实音频：给了 audioUrl → 用 HTMLAudioElement 播放后端转存的真实成歌文件
 *   2. 合成音降级：没有 audioUrl（demo 作品 / 后端不可达）→ 用 Web Audio 现场合成一段
 *      ⚠️ 降级只是不让界面哑掉，不代表"这就是 AI 生成的歌"。
 *
 * 录音：
 *   - Chromium/Edge 出 audio/webm;codecs=opus，Safari 回退 audio/mp4
 *   - 停止后解码读出**真实时长**，供 5–30s 钳制校验（8–15s 为最佳采样区间）
 *   - 麦克风不可用时合成一段 WAV 哼鸣兜底，保证链路仍可跑通
 */

import { IDEAL_RECORD_MAX_SEC, IDEAL_RECORD_MIN_SEC, MAX_RECORD_SEC, MIN_RECORD_SEC, resolveAudioUrl } from './api';

export interface PlayTarget {
  /** 真实音频地址；有值则走真实播放 */
  audioUrl?: string;
  /** 无 audioUrl 时用于合成降级的曲风 */
  styleKey?: string;
}

export interface PlayWindow {
  /** 从第几秒开始播（默认 0） */
  startSec?: number;
  /** 播多少秒后自动停（默认播完） */
  windowSec?: number;
}

const FALLBACK_SYNTH_KEY = 'folk';

class AudioEngine {
  private audioCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private recordedMimeType = 'audio/webm';
  private analyser: AnalyserNode | null = null;
  private animationFrameId: number | null = null;
  private recordStartedAt = 0;

  /** 当前真实音频播放（暂停时**保留**，供续播；不再一暂停就销毁） */
  private currentPlay: {
    el: HTMLAudioElement;
    start: number;
    windowSec?: number;
    onProgress?: (currentTime: number, duration: number) => void;
    onEnd?: () => void;
  } | null = null;
  /** 合成音播放（降级） */
  private isPlayingSynth = false;
  private synthScheduledNodes: { stop: (time: number) => void }[] = [];

  private isPlaying = false;
  private currentSongDuration = 45;
  private playbackUpdateTimer: number | null = null;
  private onPlaybackProgressCallback?: (currentTime: number, duration: number) => void;
  private onPlaybackEndCallback?: () => void;
  private playbackAnalyser: AnalyserNode | null = null;
  private lastPlaybackDataArray: Uint8Array | null = null;
  private lastTimeDomainData: Uint8Array | null = null;
  private prevFrequencyData: Uint8Array | null = null;
  private lastError: string | null = null;

  private getAudioContext(): AudioContext {
    if (!this.audioCtx) {
      const AudioCtxClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.audioCtx = new AudioCtxClass();
    }
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume();
    }
    return this.audioCtx;
  }

  // ============================================================
  // 录音
  // ============================================================

  async startRecording(
    onVolumeUpdate?: (volume: number) => void,
    onBandsUpdate?: (bands: number[]) => void
  ): Promise<boolean> {
    try {
      this.recordedChunks = [];
      const ctx = this.getAudioContext();
      this.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });

      const source = ctx.createMediaStreamSource(this.mediaStream);
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 256;
      source.connect(this.analyser);

      const preferred = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ];
      const mimeType = preferred.find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
      this.mediaRecorder = mimeType
        ? new MediaRecorder(this.mediaStream, { mimeType })
        : new MediaRecorder(this.mediaStream);
      this.recordedMimeType = this.mediaRecorder.mimeType || mimeType || 'audio/webm';

      this.mediaRecorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) this.recordedChunks.push(event.data);
      };

      this.mediaRecorder.start(100);
      this.recordStartedAt = performance.now();

      const dataArray = new Uint8Array(this.analyser.frequencyBinCount);
      const updateVolume = () => {
        if (this.analyser && this.mediaRecorder?.state === 'recording') {
          this.analyser.getByteFrequencyData(dataArray);
          let sum = 0;
          for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
          onVolumeUpdate?.(Math.min(1, sum / dataArray.length / 128));

          if (onBandsUpdate) {
            const bandsCount = 28;
            const step = Math.max(1, Math.floor(dataArray.length / bandsCount));
            const bands: number[] = [];
            for (let b = 0; b < bandsCount; b++) {
              bands.push((dataArray[Math.min(dataArray.length - 1, b * step)] || 0) / 255);
            }
            onBandsUpdate(bands);
          }
          this.animationFrameId = requestAnimationFrame(updateVolume);
        }
      };
      updateVolume();
      return true;
    } catch (err) {
      console.warn('[audioEngine] 麦克风不可用，将使用合成兜底音频：', err);
      this.recordStartedAt = performance.now();
      return false;
    }
  }

  /**
   * 停止录音。返回真实 Blob、可播 URL 与**解码出的真实时长**。
   * 只有在「麦克风不可用 / 没录到任何数据」时才用合成 WAV 兜底（isFallback = true）；
   * 录到但太短的片段会如实返回，交给 UI 按 5–30s 规则拦截。
   */
  stopRecording(): Promise<{ blob: Blob; url: string; durationMs: number; isFallback: boolean }> {
    const elapsedMs = this.recordStartedAt ? performance.now() - this.recordStartedAt : 0;

    return new Promise((resolve) => {
      if (this.animationFrameId) {
        cancelAnimationFrame(this.animationFrameId);
        this.animationFrameId = null;
      }

      const releaseStream = () => {
        if (this.mediaStream) {
          this.mediaStream.getTracks().forEach((t) => t.stop());
          this.mediaStream = null;
        }
      };

      const settle = async (blob: Blob, isFallback: boolean) => {
        releaseStream();
        const url = URL.createObjectURL(blob);
        let durationMs = Math.round(elapsedMs);
        const probed = await AudioEngine.readDurationMs(url);
        if (probed > 0) durationMs = probed;
        resolve({ blob, url, durationMs, isFallback });
      };

      const fallback = () => {
        const fb = AudioEngine.synthesizeFallbackHum(MIN_RECORD_SEC + 1);
        settle(fb, true);
      };

      if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
        this.mediaRecorder.onstop = () => {
          const type = this.recordedMimeType || 'audio/webm';
          const blob = new Blob(this.recordedChunks, { type });
          if (blob.size > 0) settle(blob, false);
          else fallback();
        };
        this.mediaRecorder.stop();
      } else {
        fallback();
      }
    });
  }

  /** 解出音频真实时长（毫秒）；失败返回 0 */
  static readDurationMs(url: string): Promise<number> {
    return new Promise((resolve) => {
      const el = document.createElement('audio');
      let settled = false;
      const done = (v: number) => {
        if (settled) return;
        settled = true;
        el.removeAttribute('src');
        resolve(v);
      };
      const timer = setTimeout(() => done(0), 3000);
      el.preload = 'metadata';
      el.onloadedmetadata = () => {
        clearTimeout(timer);
        const d = Number.isFinite(el.duration) ? Math.round(el.duration * 1000) : 0;
        done(d);
      };
      el.onerror = () => {
        clearTimeout(timer);
        done(0);
      };
      el.src = url;
    });
  }

  /** 麦克风不可用时的兜底：合成一段温柔哼鸣 WAV，保证端到端链路可跑通 */
  static synthesizeFallbackHum(durationSec = 6): Blob {
    const sr = 16000;
    const n = Math.floor(sr * durationSec);
    const notes = [220, 246.94, 261.63, 293.66, 329.63, 293.66, 261.63, 220];
    const buf = new ArrayBuffer(44 + n * 2);
    const view = new DataView(buf);
    const writeStr = (off: number, s: string) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + n * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sr, true);
    view.setUint32(28, sr * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, n * 2, true);

    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const f = notes[Math.min(Math.floor(t), notes.length - 1)];
      const vib = 1 + 0.006 * Math.sin(2 * Math.PI * 5.2 * t);
      let s = 0;
      const harmonics: [number, number][] = [
        [1, 0.55],
        [2, 0.25],
        [3, 0.12],
        [4, 0.07],
        [5, 0.04],
      ];
      for (const [h, a] of harmonics) s += a * Math.sin(2 * Math.PI * f * h * t * vib);
      const env = 0.5 + 0.5 * Math.sin(2 * Math.PI * 0.55 * t);
      const v = Math.max(-1, Math.min(1, s * env * 0.45));
      view.setInt16(44 + i * 2, Math.round(v * 32767), true);
    }
    return new Blob([buf], { type: 'audio/wav' });
  }

  // ============================================================
  // 播放
  // ============================================================

  /**
   * 播放歌曲。
   * 兼容两种调用：playSong(target, ...)  或  playSong(styleKey, duration, ...)（旧写法 → 走合成降级）
   */
  playSong(
    target: PlayTarget | string,
    durationSeconds?: number,
    onProgress?: (currentTime: number, duration: number) => void,
    onEnd?: () => void,
    seekFromSeconds = 0
  ) {
    const t: PlayTarget = typeof target === 'string' ? { styleKey: target } : target || {};
    const win: PlayWindow = { startSec: seekFromSeconds, windowSec: durationSeconds };

    if (t.audioUrl) {
      this.playRealAudio(t.audioUrl, win, onProgress, onEnd);
      return;
    }
    this.playSynth(t.styleKey || FALLBACK_SYNTH_KEY, durationSeconds ?? 45, onProgress, onEnd, seekFromSeconds);
  }

  /** 真实音频播放（HTMLAudioElement） */
  private playRealAudio(
    url: string,
    win: PlayWindow,
    onProgress?: (currentTime: number, duration: number) => void,
    onEnd?: () => void
  ) {
    this.stopPlayback();
    this.lastError = null;

    const el = new Audio();
    el.preload = 'auto';
    el.src = resolveAudioUrl(url);

    const start = Math.max(0, win.startSec || 0);
    this.currentPlay = { el, start, windowSec: win.windowSec, onProgress, onEnd };
    this.isPlaying = true;

    const applySeek = () => {
      if (!this.currentPlay || this.currentPlay.el !== el) return;
      try {
        el.currentTime = start;
      } catch {
        /* 元数据还没就绪，忽略 */
      }
      this.currentSongDuration = win.windowSec && win.windowSec > 0 ? win.windowSec : el.duration || 0;
    };
    el.addEventListener('loadedmetadata', applySeek, { once: true });
    // 有些容器（m4a）在部分浏览器上不触发 loadedmetadata，兜一手
    const seekFallback = window.setTimeout(applySeek, 1200);

    el.onended = () => {
      window.clearTimeout(seekFallback);
      const oe = this.currentPlay?.onEnd;
      this.stopPlayback();
      oe?.();
    };
    el.onerror = () => {
      window.clearTimeout(seekFallback);
      this.lastError = '音频加载失败，可能文件已被清理或后端未启动';
      const oe = this.currentPlay?.onEnd;
      this.stopPlayback();
      oe?.();
    };

    el.play()
      .then(() => applySeek())
      .catch((err: unknown) => {
        window.clearTimeout(seekFallback);
        const e = err as { name?: string };
        this.lastError =
          e?.name === 'NotAllowedError' ? '浏览器拦截了自动播放，请点一下播放键' : '音频播放失败';
        const oe = this.currentPlay?.onEnd;
        this.stopPlayback();
        oe?.();
      });

    this.startProgressTimer();
  }

  /** 进度轮询（播放 / 续播共用；暂停时清掉计时器） */
  private startProgressTimer() {
    if (this.playbackUpdateTimer) {
      window.clearInterval(this.playbackUpdateTimer);
      this.playbackUpdateTimer = null;
    }
    const cur = this.currentPlay;
    if (!cur) return;
    const { el, start, windowSec } = cur;
    this.playbackUpdateTimer = window.setInterval(() => {
      if (!this.isPlaying || this.currentPlay?.el !== el) return;
      const abs = el.currentTime || 0;
      const rel = Math.max(0, abs - start);
      const total = windowSec && windowSec > 0 ? windowSec : el.duration || 0;
      if (total > 0) this.currentSongDuration = total;
      this.currentPlay?.onProgress?.(Math.min(rel, total || rel), total);

      if (windowSec && windowSec > 0 && rel >= windowSec) {
        const oe = this.currentPlay?.onEnd;
        el.pause();
        this.stopPlayback();
        oe?.();
      }
    }, 120);
  }

  /** 暂停：**保留**音频元素与播放位置，供续播（不再销毁、不再回开头） */
  pausePlayback(): boolean {
    if (!this.currentPlay) return false;
    this.isPlaying = false;
    if (this.playbackUpdateTimer) {
      window.clearInterval(this.playbackUpdateTimer);
      this.playbackUpdateTimer = null;
    }
    try {
      this.currentPlay.el.pause();
    } catch {
      /* ignore */
    }
    return true;
  }

  /** 是否存在「已暂停、可续播」的真实音频 */
  hasPausedPlayback(): boolean {
    return Boolean(this.currentPlay && this.currentPlay.el.paused);
  }

  /** 续播：从暂停处接着播（没有暂停中的音频则返回 false，调用方应改为全新播放） */
  resumePlayback(): boolean {
    const cur = this.currentPlay;
    if (!cur) return false;
    this.isPlaying = true;
    this.startProgressTimer();
    cur.el.play().catch(() => {
      this.isPlaying = false;
      const oe = this.currentPlay?.onEnd;
      this.stopPlayback();
      oe?.();
    });
    return true;
  }

  /** 合成音降级播放（无真实音频时才走这里） */
  private playSynth(
    styleKey: string,
    durationSeconds = 45,
    onProgress?: (currentTime: number, duration: number) => void,
    onEnd?: () => void,
    seekFromSeconds = 0
  ) {
    this.stopPlayback();
    const ctx = this.getAudioContext();

    this.isPlayingSynth = true;
    this.isPlaying = true;
    this.currentSongDuration = durationSeconds;
    this.onPlaybackProgressCallback = onProgress;
    this.onPlaybackEndCallback = onEnd;

    const noteFreq: Record<string, number> = {
      C3: 130.81, D3: 146.83, E3: 164.81, F3: 174.61, G3: 196.0, A3: 220.0, B3: 246.94,
      C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.0, A4: 440.0, B4: 493.88,
      C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880.0, B5: 987.77,
    };

    let chordProgressions: string[][];
    let leadScale: string[];
    let tempo = 96;
    let synthWaveType: OscillatorType = 'triangle';
    let bassWaveType: OscillatorType = 'sine';

    if (styleKey === 'rock') {
      chordProgressions = [['E3', 'B3', 'E4'], ['G3', 'D4', 'G4'], ['A3', 'E4', 'A4'], ['C4', 'G4', 'C5']];
      leadScale = ['E4', 'G4', 'A4', 'B4', 'D5', 'E5'];
      tempo = 132;
      synthWaveType = 'sawtooth';
      bassWaveType = 'sawtooth';
    } else if (styleKey === 'guofeng') {
      chordProgressions = [['D4', 'A4', 'D5'], ['G3', 'D4', 'G4'], ['A3', 'E4', 'A4'], ['D4', 'F4', 'A4']];
      leadScale = ['D4', 'F4', 'G4', 'A4', 'C5', 'D5', 'F5'];
      tempo = 82;
      synthWaveType = 'sine';
      bassWaveType = 'triangle';
    } else if (styleKey === 'rap') {
      chordProgressions = [['F3', 'C4', 'F4'], ['D3', 'A3', 'D4'], ['Bb3', 'F4', 'Bb4'], ['C4', 'G4', 'C5']];
      leadScale = ['F4', 'Ab4', 'Bb4', 'C5', 'Eb5'];
      tempo = 95;
      synthWaveType = 'square';
      bassWaveType = 'sine';
    } else if (styleKey === 'folk' || styleKey === 'acoustic') {
      chordProgressions = [['C4', 'E4', 'G4'], ['A3', 'C4', 'E4'], ['F3', 'A3', 'C4'], ['G3', 'B3', 'D4']];
      leadScale = ['C4', 'D4', 'E4', 'G4', 'A4', 'C5', 'D5', 'E5'];
      tempo = 88;
      synthWaveType = 'triangle';
      bassWaveType = 'sine';
    } else if (styleKey === 'jazz' || styleKey === 'lofi') {
      chordProgressions = [
        ['D3', 'F3', 'A3', 'C4'],
        ['G3', 'B3', 'D4', 'F4'],
        ['C3', 'E3', 'G3', 'B3'],
        ['A3', 'C4', 'E4', 'G4'],
      ];
      leadScale = ['D4', 'E4', 'F4', 'A4', 'C5', 'D5'];
      tempo = 76;
      synthWaveType = 'sine';
      bassWaveType = 'triangle';
    } else if (styleKey === 'musicbox') {
      chordProgressions = [['C4', 'G4', 'C5'], ['F4', 'A4', 'C5'], ['G4', 'B4', 'D5'], ['E4', 'G4', 'C5']];
      leadScale = ['C5', 'D5', 'E5', 'G5', 'A5', 'C5'];
      tempo = 104;
      synthWaveType = 'sine';
      bassWaveType = 'sine';
    } else if (styleKey === 'edm') {
      chordProgressions = [['A3', 'E4', 'A4'], ['F3', 'C4', 'F4'], ['C4', 'G4', 'C5'], ['G3', 'D4', 'G4']];
      leadScale = ['A4', 'C5', 'D5', 'E5', 'G5', 'A5'];
      tempo = 128;
      synthWaveType = 'sawtooth';
      bassWaveType = 'sawtooth';
    } else {
      chordProgressions = [['C4', 'G4', 'C5'], ['G3', 'D4', 'G4'], ['A3', 'E4', 'A4'], ['F3', 'C4', 'F4']];
      leadScale = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5'];
      tempo = 116;
      synthWaveType = 'triangle';
      bassWaveType = 'sine';
    }

    const beatLen = 60 / tempo;
    const barLen = beatLen * 4;
    const totalBars = Math.ceil(durationSeconds / barLen) + 1;
    const windowStart = seekFromSeconds;

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.35, ctx.currentTime);
    masterGain.connect(ctx.destination);

    // Visualizer tap for the Google UI. This is fed by the actual fallback synth signal,
    // not by Math.random()/fake telemetry.
    try {
      this.playbackAnalyser = ctx.createAnalyser();
      this.playbackAnalyser.fftSize = 256;
      this.playbackAnalyser.smoothingTimeConstant = 0.68;
      masterGain.connect(this.playbackAnalyser);
      this.lastPlaybackDataArray = new Uint8Array(this.playbackAnalyser.frequencyBinCount);
      this.lastTimeDomainData = new Uint8Array(this.playbackAnalyser.frequencyBinCount);
      this.prevFrequencyData = new Uint8Array(this.playbackAnalyser.frequencyBinCount);
    } catch {
      this.playbackAnalyser = null;
      this.lastPlaybackDataArray = null;
      this.lastTimeDomainData = null;
      this.prevFrequencyData = null;
    }

    const delay = ctx.createDelay();
    delay.delayTime.value = beatLen * 0.5;
    const delayGain = ctx.createGain();
    delayGain.gain.value = 0.25;
    delay.connect(delayGain);
    delayGain.connect(masterGain);
    delayGain.connect(delay);

    this.synthScheduledNodes = [];
    const startTime = ctx.currentTime;

    for (let bar = 0; bar < totalBars; bar++) {
      const barStartTime = startTime + (bar * barLen - windowStart);
      if (barStartTime + barLen < ctx.currentTime) continue;
      if (barStartTime > startTime + durationSeconds) break;
      const chord = chordProgressions[bar % chordProgressions.length];

      chord.forEach((note, noteIdx) => {
        const freq = noteFreq[note] || 261.63;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = synthWaveType;
        osc.frequency.setValueAtTime(freq, Math.max(ctx.currentTime, barStartTime));
        const noteStart = Math.max(ctx.currentTime, barStartTime + noteIdx * (beatLen * 0.5));
        const noteEnd = barStartTime + barLen;
        gain.gain.setValueAtTime(0.0001, noteStart);
        gain.gain.exponentialRampToValueAtTime(0.08, noteStart + 0.1);
        gain.gain.exponentialRampToValueAtTime(0.0001, noteEnd - 0.05);
        osc.connect(gain);
        gain.connect(masterGain);
        gain.connect(delay);
        if (noteStart < startTime + durationSeconds) {
          osc.start(noteStart);
          osc.stop(Math.min(noteEnd, startTime + durationSeconds));
          this.synthScheduledNodes.push(osc);
        }
      });

      const rootNote = chord[0];
      const bassFreq = (noteFreq[rootNote] || 261.63) / 2;
      const bassOsc = ctx.createOscillator();
      const bassGain = ctx.createGain();
      bassOsc.type = bassWaveType;
      bassOsc.frequency.setValueAtTime(bassFreq, Math.max(ctx.currentTime, barStartTime));
      const bassStart = Math.max(ctx.currentTime, barStartTime);
      bassGain.gain.setValueAtTime(0.001, bassStart);
      bassGain.gain.exponentialRampToValueAtTime(0.12, bassStart + 0.05);
      bassGain.gain.exponentialRampToValueAtTime(0.001, barStartTime + barLen - 0.05);
      bassOsc.connect(bassGain);
      bassGain.connect(masterGain);
      if (bassStart < startTime + durationSeconds) {
        bassOsc.start(bassStart);
        bassOsc.stop(Math.min(barStartTime + barLen, startTime + durationSeconds));
        this.synthScheduledNodes.push(bassOsc);
      }

      for (let beat = 0; beat < 4; beat++) {
        const melodyTime = barStartTime + beat * beatLen;
        if (melodyTime < ctx.currentTime || melodyTime > startTime + durationSeconds) continue;
        const melodyNote = leadScale[(bar * 3 + beat * 2) % leadScale.length];
        const mFreq = noteFreq[melodyNote] || 440;
        const melOsc = ctx.createOscillator();
        const melGain = ctx.createGain();
        melOsc.type = styleKey === 'musicbox' ? 'sine' : 'triangle';
        melOsc.frequency.setValueAtTime(mFreq, melodyTime);
        melGain.gain.setValueAtTime(0.0001, melodyTime);
        melGain.gain.exponentialRampToValueAtTime(0.15, melodyTime + 0.04);
        melGain.gain.exponentialRampToValueAtTime(0.0001, melodyTime + beatLen * 0.85);
        melOsc.connect(melGain);
        melGain.connect(masterGain);
        melGain.connect(delay);
        melOsc.start(melodyTime);
        melOsc.stop(melodyTime + beatLen * 0.9);
        this.synthScheduledNodes.push(melOsc);
      }
    }

    if (this.playbackUpdateTimer) window.clearInterval(this.playbackUpdateTimer);
    this.playbackUpdateTimer = window.setInterval(() => {
      if (!this.isPlayingSynth) return;
      const elapsed = ctx.currentTime - startTime;
      this.onPlaybackProgressCallback?.(Math.min(elapsed, this.currentSongDuration), this.currentSongDuration);
      if (elapsed >= this.currentSongDuration) {
        this.stopPlayback();
        this.onPlaybackEndCallback?.();
      }
    }, 100);
  }

  /**
   * Google 新版频谱 UI 使用的真实播放指标。
   * 真实远程音频若未通过 WebAudio 解码则返回静默指标；合成兜底音频直接读取 analyser。
   */
  getPlaybackAudioMetrics(): {
    isPlaying: boolean;
    frequencyData: Uint8Array;
    timeDomainData: Uint8Array;
    spectralFlux: number;
    bassEnergy: number;
    midEnergy: number;
    trebleEnergy: number;
    beatEnergy: number;
    isKickPulse: boolean;
  } {
    const empty = () => ({
      isPlaying: false,
      frequencyData: new Uint8Array(128),
      timeDomainData: new Uint8Array(128),
      spectralFlux: 0,
      bassEnergy: 0,
      midEnergy: 0,
      trebleEnergy: 0,
      beatEnergy: 0,
      isKickPulse: false,
    });

    if (!this.isPlayingSynth || !this.playbackAnalyser || !this.lastPlaybackDataArray) return empty();

    try {
      this.playbackAnalyser.getByteFrequencyData(this.lastPlaybackDataArray);
      if (this.lastTimeDomainData) this.playbackAnalyser.getByteTimeDomainData(this.lastTimeDomainData);
      const data = this.lastPlaybackDataArray;
      const count = data.length;

      let flux = 0;
      if (this.prevFrequencyData && this.prevFrequencyData.length === count) {
        for (let i = 0; i < count; i++) {
          const delta = data[i] - this.prevFrequencyData[i];
          if (delta > 0) flux += delta;
        }
      } else {
        this.prevFrequencyData = new Uint8Array(count);
      }
      this.prevFrequencyData.set(data);
      const spectralFlux = Math.min(1, flux / (count * 24 || 1));

      const bassEnd = Math.min(14, count);
      const midEnd = Math.min(52, count);
      let bassSum = 0, midSum = 0, highSum = 0;
      for (let i = 0; i < bassEnd; i++) bassSum += data[i];
      for (let i = bassEnd; i < midEnd; i++) midSum += data[i];
      for (let i = midEnd; i < count; i++) highSum += data[i];

      const bassEnergy = bassSum / (bassEnd * 255 || 1);
      const midEnergy = midSum / ((midEnd - bassEnd) * 255 || 1);
      const trebleEnergy = highSum / ((count - midEnd) * 255 || 1);
      const beatEnergy = Math.min(1, bassEnergy * 0.65 + spectralFlux * 0.45 + midEnergy * 0.2);

      return {
        isPlaying: true,
        frequencyData: data,
        timeDomainData: this.lastTimeDomainData || new Uint8Array(count),
        spectralFlux,
        bassEnergy,
        midEnergy,
        trebleEnergy,
        beatEnergy,
        isKickPulse: bassEnergy > 0.40 || spectralFlux > 0.46,
      };
    } catch {
      return empty();
    }
  }

  // ============================================================
  // 控制
  // ============================================================

  stopPlayback() {
    this.isPlayingSynth = false;
    this.isPlaying = false;

    if (this.playbackUpdateTimer) {
      window.clearInterval(this.playbackUpdateTimer);
      this.playbackUpdateTimer = null;
    }
    const el = this.currentPlay?.el;
    if (el) {
      try {
        el.onended = null;
        el.onerror = null;
        el.pause();
        el.removeAttribute('src');
        el.load();
      } catch {
        /* ignore */
      }
    }
    this.currentPlay = null;
    this.synthScheduledNodes.forEach((node) => {
      try {
        node.stop(0);
      } catch {
        /* 已停止 */
      }
    });
    this.synthScheduledNodes = [];
    this.playbackAnalyser = null;
    this.lastPlaybackDataArray = null;
    this.lastTimeDomainData = null;
    this.prevFrequencyData = null;
  }

  /** 单独播放一段音频（试听录音用），走独立的轻量通道 */
  playAudioUrl(
    url: string,
    onProgress?: (currentTime: number, duration: number) => void,
    onEnd?: () => void
  ) {
    this.playRealAudio(url, {}, onProgress, onEnd);
  }

  /** 把后端返回的相对路径解析为可访问的绝对 URL（下载 / 新窗口打开用） */
  resolveAudioUrl(url: string): string {
    return resolveAudioUrl(url);
  }

  getIsPlaying(): boolean {
    return this.isPlaying;
  }

  getLastError(): string | null {
    return this.lastError;
  }
}

export { IDEAL_RECORD_MAX_SEC, IDEAL_RECORD_MIN_SEC, MAX_RECORD_SEC, MIN_RECORD_SEC };
export const audioEngine = new AudioEngine();
