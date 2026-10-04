/**
 * Web Audio Engine for Recording, Synthesizing & Playing
 * Supports microphone input, waveform extraction, and polyphonic music synthesis
 */

class AudioEngine {
  private audioCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private analyser: AnalyserNode | null = null;
  private animationFrameId: number | null = null;

  // Synthesizer playback state
  private isPlayingSynth = false;
  private synthScheduledNodes: { stop: (time: number) => void }[] = [];
  private currentPlayStartTime = 0;
  private currentSongDuration = 45; // 45s standard preview/full song
  private currentPlayOffset = 0;
  private playbackUpdateTimer: number | null = null;
  private onPlaybackProgressCallback?: (currentTime: number, duration: number) => void;
  private onPlaybackEndCallback?: () => void;
  private playbackAnalyser: AnalyserNode | null = null;
  private lastPlaybackDataArray: Uint8Array | null = null;
  private lastTimeDomainData: Uint8Array | null = null;
  private prevFrequencyData: Uint8Array | null = null;

  private getAudioContext(): AudioContext {
    if (!this.audioCtx) {
      const AudioCtxClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.audioCtx = new AudioCtxClass();
    }
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume();
    }
    return this.audioCtx;
  }

  // --- RECORDING ---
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

      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';

      this.mediaRecorder = mimeType
        ? new MediaRecorder(this.mediaStream, { mimeType })
        : new MediaRecorder(this.mediaStream);

      this.mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          this.recordedChunks.push(event.data);
        }
      };

      this.mediaRecorder.start(100);

      // Volume & Bands monitoring loop
      const dataArray = new Uint8Array(this.analyser.frequencyBinCount);
      const updateVolume = () => {
        if (this.analyser && this.mediaRecorder?.state === 'recording') {
          this.analyser.getByteFrequencyData(dataArray);
          let sum = 0;
          for (let i = 0; i < dataArray.length; i++) {
            sum += dataArray[i];
          }
          const avg = sum / dataArray.length;
          const normalized = Math.min(1, avg / 128);
          if (onVolumeUpdate) {
            onVolumeUpdate(normalized);
          }

          if (onBandsUpdate) {
            const bandsCount = 28;
            const step = Math.max(1, Math.floor(dataArray.length / bandsCount));
            const bands: number[] = [];
            for (let b = 0; b < bandsCount; b++) {
              bands.push(dataArray[b * step] / 255);
            }
            onBandsUpdate(bands);
          }

          this.animationFrameId = requestAnimationFrame(updateVolume);
        }
      };
      updateVolume();

      return true;
    } catch (err) {
      console.warn('Microphone access not available or denied, fallback enabled:', err);
      return false;
    }
  }

  stopRecording(): Promise<{ blob: Blob; url: string; durationMs: number }> {
    return new Promise((resolve) => {
      if (this.animationFrameId) {
        cancelAnimationFrame(this.animationFrameId);
        this.animationFrameId = null;
      }

      const finish = () => {
        const blob = new Blob(this.recordedChunks, { type: 'audio/webm' });
        const url = URL.createObjectURL(blob);
        
        // Stop stream tracks
        if (this.mediaStream) {
          this.mediaStream.getTracks().forEach((track) => track.stop());
          this.mediaStream = null;
        }

        resolve({
          blob,
          url,
          durationMs: Math.max(3000, this.recordedChunks.length * 100),
        });
      };

      if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
        this.mediaRecorder.onstop = finish;
        this.mediaRecorder.stop();
      } else {
        // Fallback dummy audio blob if recorder failed
        finish();
      }
    });
  }

  // --- AUDIO SYNTHESIS & PLAYBACK ---
  // Plays rich harmonic and melodic music for generated songs
  playSong(
    styleKey: string,
    durationSeconds = 45,
    onProgress?: (currentTime: number, duration: number) => void,
    onEnd?: () => void,
    seekFromSeconds = 0
  ) {
    this.stopPlayback();
    const ctx = this.getAudioContext();

    this.isPlayingSynth = true;
    this.currentSongDuration = durationSeconds;
    this.currentPlayOffset = seekFromSeconds;
    this.currentPlayStartTime = ctx.currentTime - seekFromSeconds;
    this.onPlaybackProgressCallback = onProgress;
    this.onPlaybackEndCallback = onEnd;

    // Music Scale and Note Maps
    const noteFreq: Record<string, number> = {
      C3: 130.81, D3: 146.83, E3: 164.81, F3: 174.61, G3: 196.00, A3: 220.00, B3: 246.94,
      C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.00, A4: 440.00, B4: 493.88,
      C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880.00, B5: 987.77,
    };

    // Progression definitions based on style
    let chordProgressions: string[][];
    let leadScale: string[];
    let tempo = 96;
    let synthWaveType: OscillatorType = 'triangle';
    let bassWaveType: OscillatorType = 'sine';

    if (styleKey === 'rock') {
      chordProgressions = [
        ['E3', 'B3', 'E4'],
        ['G3', 'D4', 'G4'],
        ['A3', 'E4', 'A4'],
        ['C4', 'G4', 'C5'],
      ];
      leadScale = ['E4', 'G4', 'A4', 'B4', 'D5', 'E5'];
      tempo = 132;
      synthWaveType = 'sawtooth';
      bassWaveType = 'sawtooth';
    } else if (styleKey === 'guofeng') {
      chordProgressions = [
        ['D4', 'A4', 'D5'],
        ['G3', 'D4', 'G4'],
        ['A3', 'E4', 'A4'],
        ['D4', 'F4', 'A4'],
      ];
      // Chinese Pentatonic Scale (Gong, Shang, Jiao, Zhi, Yu)
      leadScale = ['D4', 'F4', 'G4', 'A4', 'C5', 'D5', 'F5'];
      tempo = 82;
      synthWaveType = 'sine';
      bassWaveType = 'triangle';
    } else if (styleKey === 'rap') {
      chordProgressions = [
        ['F3', 'C4', 'F4'],
        ['D3', 'A3', 'D4'],
        ['Bb3', 'F4', 'Bb4'],
        ['C4', 'G4', 'C5'],
      ];
      leadScale = ['F4', 'Ab4', 'Bb4', 'C5', 'Eb5'];
      tempo = 95;
      synthWaveType = 'square';
      bassWaveType = 'sine';
    } else if (styleKey === 'folk' || styleKey === 'acoustic') {
      chordProgressions = [
        ['C4', 'E4', 'G4'],
        ['A3', 'C4', 'E4'],
        ['F3', 'A3', 'C4'],
        ['G3', 'B3', 'D4'],
      ];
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
      chordProgressions = [
        ['C4', 'G4', 'C5'],
        ['F4', 'A4', 'C5'],
        ['G4', 'B4', 'D5'],
        ['E4', 'G4', 'C5'],
      ];
      leadScale = ['C5', 'D5', 'E5', 'G5', 'A5', 'C5'];
      tempo = 104;
      synthWaveType = 'sine';
      bassWaveType = 'sine';
    } else if (styleKey === 'edm') {
      chordProgressions = [
        ['A3', 'E4', 'A4'],
        ['F3', 'C4', 'F4'],
        ['C4', 'G4', 'C5'],
        ['G3', 'D4', 'G4'],
      ];
      leadScale = ['A4', 'C5', 'D5', 'E5', 'G5', 'A5'];
      tempo = 128;
      synthWaveType = 'sawtooth';
      bassWaveType = 'sawtooth';
    } else {
      // Pop default
      chordProgressions = [
        ['C4', 'G4', 'C5'],
        ['G3', 'D4', 'G4'],
        ['A3', 'E4', 'A4'],
        ['F3', 'C4', 'F4'],
      ];
      leadScale = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5'];
      tempo = 116;
      synthWaveType = 'triangle';
      bassWaveType = 'sine';
    }

    const beatLen = 60 / tempo;
    const barLen = beatLen * 4;
    const totalBars = Math.ceil(durationSeconds / barLen) + 1;

    // Master bus
    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.35, ctx.currentTime);
    masterGain.connect(ctx.destination);

    // Attach real-time FFT frequency analyser node for dynamic visualizers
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
    }

    // Reverb / delay simulation
    const delay = ctx.createDelay();
    delay.delayTime.value = beatLen * 0.5;
    const delayGain = ctx.createGain();
    delayGain.gain.value = 0.25;
    delay.connect(delayGain);
    delayGain.connect(masterGain);
    delayGain.connect(delay);

    this.synthScheduledNodes = [];

    // Schedule chords and melodic motifs
    const startTime = ctx.currentTime - seekFromSeconds;

    for (let bar = 0; bar < totalBars; bar++) {
      const barStartTime = startTime + bar * barLen;
      if (barStartTime + barLen < ctx.currentTime) continue;
      if (barStartTime > startTime + durationSeconds) break;

      const chord = chordProgressions[bar % chordProgressions.length];

      // Play pad/chord arpeggio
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

      // Play Bass note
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

      // Play Lead melody line (rhythmic)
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

      // 4. Rhythm Section: Kick, Snare & Hi-Hat transients for realistic frequency dynamics
      if (styleKey !== 'musicbox') {
        for (let beat = 0; beat < 4; beat++) {
          const beatTime = barStartTime + beat * beatLen;
          if (beatTime < ctx.currentTime || beatTime > startTime + durationSeconds) continue;

          // Kick Drum on beats 0 & 2 (punchy low-frequency sub drop 145Hz -> 45Hz)
          if (beat === 0 || beat === 2 || (styleKey === 'edm' && (beat === 1 || beat === 3))) {
            const kickOsc = ctx.createOscillator();
            const kickGain = ctx.createGain();
            kickOsc.type = 'sine';
            kickOsc.frequency.setValueAtTime(145, beatTime);
            kickOsc.frequency.exponentialRampToValueAtTime(45, beatTime + 0.12);

            kickGain.gain.setValueAtTime(0.35, beatTime);
            kickGain.gain.exponentialRampToValueAtTime(0.001, beatTime + 0.22);

            kickOsc.connect(kickGain);
            kickGain.connect(masterGain);

            kickOsc.start(beatTime);
            kickOsc.stop(beatTime + 0.23);
            this.synthScheduledNodes.push(kickOsc);
          }

          // Snare / Clap on beats 1 & 3 (midrange transient punch 220Hz -> 90Hz)
          if (beat === 1 || beat === 3) {
            const snareOsc = ctx.createOscillator();
            const snareGain = ctx.createGain();
            snareOsc.type = 'triangle';
            snareOsc.frequency.setValueAtTime(220, beatTime);
            snareOsc.frequency.exponentialRampToValueAtTime(80, beatTime + 0.1);

            snareGain.gain.setValueAtTime(0.20, beatTime);
            snareGain.gain.exponentialRampToValueAtTime(0.001, beatTime + 0.16);

            snareOsc.connect(snareGain);
            snareGain.connect(masterGain);

            snareOsc.start(beatTime);
            snareOsc.stop(beatTime + 0.17);
            this.synthScheduledNodes.push(snareOsc);
          }

          // Hi-Hat transient on 8th notes (crisp high frequency sizzle 8500Hz)
          const hatTime = beatTime + beatLen * 0.5;
          if (hatTime >= ctx.currentTime && hatTime < startTime + durationSeconds) {
            const hatOsc = ctx.createOscillator();
            const hatGain = ctx.createGain();
            hatOsc.type = 'sawtooth';
            hatOsc.frequency.setValueAtTime(8500, hatTime);

            hatGain.gain.setValueAtTime(0.045, hatTime);
            hatGain.gain.exponentialRampToValueAtTime(0.0001, hatTime + 0.04);

            hatOsc.connect(hatGain);
            hatGain.connect(masterGain);

            hatOsc.start(hatTime);
            hatOsc.stop(hatTime + 0.045);
            this.synthScheduledNodes.push(hatOsc);
          }
        }
      }
    }

    // Playback loop ticker
    if (this.playbackUpdateTimer) {
      window.clearInterval(this.playbackUpdateTimer);
    }
    this.playbackUpdateTimer = window.setInterval(() => {
      if (!this.isPlayingSynth) return;
      const elapsed = ctx.currentTime - this.currentPlayStartTime;
      if (this.onPlaybackProgressCallback) {
        this.onPlaybackProgressCallback(Math.min(elapsed, this.currentSongDuration), this.currentSongDuration);
      }
      if (elapsed >= this.currentSongDuration) {
        this.stopPlayback();
        if (this.onPlaybackEndCallback) {
          this.onPlaybackEndCallback();
        }
      }
    }, 100);
  }

  stopPlayback() {
    this.isPlayingSynth = false;
    if (this.playbackUpdateTimer) {
      window.clearInterval(this.playbackUpdateTimer);
      this.playbackUpdateTimer = null;
    }
    this.synthScheduledNodes.forEach((node) => {
      try {
        node.stop(0);
      } catch {
        // ignore already stopped
      }
    });
    this.synthScheduledNodes = [];
    this.playbackAnalyser = null;
    this.lastPlaybackDataArray = null;
  }

  getIsPlaying(): boolean {
    return this.isPlayingSynth;
  }

  /**
   * Returns real-time playback audio metrics (FFT frequency bins, beat energy, and kick pulse detection)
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
    if (!this.isPlayingSynth || !this.playbackAnalyser || !this.lastPlaybackDataArray) {
      return {
        isPlaying: false,
        frequencyData: new Uint8Array(128),
        timeDomainData: new Uint8Array(128),
        spectralFlux: 0,
        bassEnergy: 0,
        midEnergy: 0,
        trebleEnergy: 0,
        beatEnergy: 0,
        isKickPulse: false,
      };
    }

    try {
      this.playbackAnalyser.getByteFrequencyData(this.lastPlaybackDataArray);
      if (this.lastTimeDomainData) {
        this.playbackAnalyser.getByteTimeDomainData(this.lastTimeDomainData);
      }
      const data = this.lastPlaybackDataArray;
      const count = data.length;

      // Real Spectral Flux calculation: sum of positive energy differences (onset detection)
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

      // Sub-bass & Bass bins (0 to 14 - kick drums & sub bass up to 250Hz)
      let bassSum = 0;
      const bassBins = Math.min(14, count);
      for (let i = 0; i < bassBins; i++) {
        bassSum += data[i];
      }
      const bassEnergy = bassSum / (bassBins * 255 || 1);

      // Mid bins (14 to 52 - snare, chords & vocal frequencies up to 3kHz)
      let midSum = 0;
      const midEnd = Math.min(52, count);
      for (let i = bassBins; i < midEnd; i++) {
        midSum += data[i];
      }
      const midEnergy = midSum / ((midEnd - bassBins) * 255 || 1);

      // Highs (52 to count - cymbals & hi-hats up to 12kHz)
      let highSum = 0;
      for (let i = midEnd; i < count; i++) {
        highSum += data[i];
      }
      const trebleEnergy = highSum / ((count - midEnd) * 255 || 1);

      // Composite Beat Energy combining sub-bass punch and sudden spectral onset flux
      const beatEnergy = Math.min(1, bassEnergy * 0.65 + spectralFlux * 0.45 + midEnergy * 0.2);
      const isKickPulse = bassEnergy > 0.40 || spectralFlux > 0.46;

      return {
        isPlaying: true,
        frequencyData: data,
        timeDomainData: this.lastTimeDomainData || new Uint8Array(count),
        spectralFlux,
        bassEnergy,
        midEnergy,
        trebleEnergy,
        beatEnergy,
        isKickPulse,
      };
    } catch {
      return {
        isPlaying: false,
        frequencyData: new Uint8Array(128),
        timeDomainData: new Uint8Array(128),
        spectralFlux: 0,
        bassEnergy: 0,
        midEnergy: 0,
        trebleEnergy: 0,
        beatEnergy: 0,
        isKickPulse: false,
      };
    }
  }
}

export const audioEngine = new AudioEngine();
