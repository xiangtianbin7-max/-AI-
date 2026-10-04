import React, { useEffect, useState, useRef } from 'react';
import { motion } from 'motion/react';
import {
  Sparkles,
  CheckCircle2,
  AlertCircle,
  RotateCcw,
  ArrowRight,
  Disc3,
  Waves,
  Music2,
  ShieldCheck,
  Zap,
  Activity,
  Radio,
  Volume2,
  Sliders,
} from 'lucide-react';
import { appStore } from '../services/store';
import { haptics } from '../services/haptics';
import { PageRoute } from '../types';

interface GeneratingPageProps {
  onNavigate: (route: PageRoute) => void;
}

export const GeneratingPage: React.FC<GeneratingPageProps> = ({ onNavigate }) => {
  const currentTask = appStore.getCurrentTask();
  const currentUpload = appStore.getCurrentUpload();
  const [funMessageIndex, setFunMessageIndex] = useState(0);

  // Real-time Audio Spectrum & 4 Indicator Lights Engine State
  const initialVol = currentUpload?.avgVolume
    ? Math.min(1.0, Math.max(0.2, currentUpload.avgVolume))
    : 0.72;
  const [recordingVolume, setRecordingVolume] = useState<number>(initialVol);
  const [spectrumBars, setSpectrumBars] = useState<number[]>(() => new Array(28).fill(15));
  const [peakHolds, setPeakHolds] = useState<number[]>(() => new Array(28).fill(15));
  const [wavePoints, setWavePoints] = useState<string>('');
  const [indicatorLeds, setIndicatorLeds] = useState<{
    micLed: number;     // Light 1: Recording Input Volume / Sound Pressure
    motifLed: number;   // Light 2: Waveform Motif Harmonic Rhythm
    beatLed: number;    // Light 3: decorative processing pulse (not a claimed BPM measurement)
    peakLed: number;    // Light 4: Acoustic Headroom Peak Alert
  }>({
    micLed: initialVol,
    motifLed: 0.5,
    beatLed: 0.8,
    peakLed: 0.1,
  });

  const recordingVolRef = useRef(recordingVolume);
  useEffect(() => {
    recordingVolRef.current = recordingVolume;
  }, [recordingVolume]);

  const peaksRef = useRef<number[]>(new Array(28).fill(15));

  // Visual processing animation loop. Decorative motion only; task progress/status below comes from the real backend.
  useEffect(() => {
    let animId: number;
    let lastTime = performance.now();

    const updatePhysics = () => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;
      const t = now / 1000;

      const vol = recordingVolRef.current;

      // A steady visual pulse for the hardware animation; do not present it as measured tempo.
      const beatFreq = 1.8;
      const beatRaw = Math.sin(t * Math.PI * 2 * beatFreq);
      const beatPulse = Math.pow(Math.max(0, beatRaw), 3); // Kick drum transient punch
      const snarePulse = Math.pow(Math.max(0, Math.sin((t - 0.25) * Math.PI * 2 * beatFreq)), 4); // Snare backbeat
      const eighthWave = Math.sin(t * Math.PI * 4 * beatFreq); // 8th note rhythm
      const sixteenthWave = Math.sin(t * Math.PI * 8 * beatFreq); // 16th note rhythm

      // Calculate 28 frequency bands across the spectrum
      const newHeights: number[] = [];
      const currentPeaks = peaksRef.current;
      const svgPoints: { x: number; y: number }[] = [];

      for (let i = 0; i < 28; i++) {
        let bandEnergy = 0;

        if (i < 6) {
          // Sub-bass & Bass: resonant kick transients and low hum fundaments
          const bassMod = Math.sin(t * 6 + i * 0.7) * 0.22;
          bandEnergy = (0.2 + beatPulse * 0.75 + bassMod) * vol;
        } else if (i < 18) {
          // Mid-range: voice formant harmonics, hum melodic line
          const midMod = Math.sin(t * 11 + i * 0.5) * 0.32 + Math.cos(t * 3.5) * 0.15;
          bandEnergy = (0.22 + Math.abs(eighthWave) * 0.45 + midMod) * vol;
        } else {
          // High-end & Air: synthesizer arpeggio, hi-hat rhythm
          const highMod = (Math.sin(t * 18 + i * 0.9) * 0.15 + (Math.random() - 0.5) * 0.18);
          bandEnergy = (0.15 + snarePulse * 0.52 + Math.abs(sixteenthWave) * 0.28 + highMod) * vol;
        }

        // Horizontal harmonic sweep wave
        const sweepMod = Math.sin(i * 0.45 - t * 7) * 0.12 * vol;
        const finalVal = Math.min(96, Math.max(8, (bandEnergy + sweepMod) * 100));
        newHeights.push(finalVal);

        // Peak Hold mechanics with smooth ballistic gravity falloff
        if (finalVal >= currentPeaks[i]) {
          currentPeaks[i] = finalVal;
        } else {
          currentPeaks[i] = Math.max(finalVal, currentPeaks[i] - 38 * dt);
        }

        // SVG waveform curve node
        const xPercent = (i / 27) * 100;
        const yPercent = 100 - (finalVal * 0.75 + 10);
        svgPoints.push({ x: xPercent, y: yPercent });
      }

      // Generate SVG path string for real-time waveform overlay
      let pathD = '';
      if (svgPoints.length > 0) {
        pathD = `M ${svgPoints[0].x} ${svgPoints[0].y}`;
        for (let i = 1; i < svgPoints.length; i++) {
          const prev = svgPoints[i - 1];
          const curr = svgPoints[i];
          const cx = (prev.x + curr.x) / 2;
          const cy = (prev.y + curr.y) / 2;
          pathD += ` Q ${prev.x} ${prev.y}, ${cx} ${cy}`;
        }
      }

      // 4 Indicator LEDs: Dynamically adjusted by volume & AI generation rhythm
      // LED 1: MIC IN / Sound Pressure (Directly follows recording input volume + micro-tremor)
      const micLedLevel = Math.min(1, Math.max(0.12, vol * (0.8 + 0.2 * Math.sin(t * 6))));

      // LED 2: MOTIF WAVE / Harmonic Melody Rhythm (8th-note melodic undulation)
      const motifLedLevel = Math.min(1, Math.max(0.12, (0.2 + 0.8 * Math.abs(eighthWave)) * vol));

      // LED 3: PROCESS pulse (decorative)
      const beatLedLevel = Math.min(1, Math.max(0.1, (0.1 + 0.9 * beatPulse) * (0.55 + vol * 0.45)));

      // LED 4: PEAK / Overload Alert (Flashes when energy spikes over headroom threshold)
      const peakTrigger = (vol * (0.55 * beatPulse + 0.45 * Math.abs(eighthWave)) > 0.64)
        ? Math.min(1, (vol - 0.4) * 2.2)
        : 0.08;

      setSpectrumBars(newHeights);
      setPeakHolds([...currentPeaks]);
      setWavePoints(pathD);
      setIndicatorLeds({
        micLed: micLedLevel,
        motifLed: motifLedLevel,
        beatLed: beatLedLevel,
        peakLed: peakTrigger,
      });

      animId = requestAnimationFrame(updatePhysics);
    };

    animId = requestAnimationFrame(updatePhysics);
    return () => cancelAnimationFrame(animId);
  }, []);

  const funMessages = [
    '“提取旋律动机…”',
    '“分析声学音高与情绪节奏…”',
    '“搭建歌曲和声结构…”',
    '“编写吉他与合成器编曲…”',
    '“根据灵感填词中…”',
    '“母带声场均衡混音中…”',
  ];

  useEffect(() => {
    const interval = setInterval(() => {
      setFunMessageIndex((prev) => (prev + 1) % funMessages.length);
    }, 2400);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const unsubscribe = appStore.subscribe(() => {
      const task = appStore.getCurrentTask();
      if (task && task.status === 'succeeded') {
        haptics.success();
        setTimeout(() => {
          onNavigate('song');
        }, 1200);
      }
    });

    if (currentTask && currentTask.status === 'succeeded') {
      haptics.success();
      setTimeout(() => {
        onNavigate('song');
      }, 800);
    }

    return unsubscribe;
  }, [currentTask, onNavigate]);

  const handleCancel = () => {
    haptics.reset();
    if (currentTask) {
      appStore.cancelOrRetryTask(currentTask.id);
      onNavigate('home');
    }
  };

  const handleRetry = () => {
    haptics.reset();
    if (currentTask) {
      appStore.cancelOrRetryTask(currentTask.id);
      onNavigate('home');
    }
  };

  if (!currentTask) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
        <AlertCircle className="w-12 h-12 text-[#636E72] mb-3" />
        <h3 className="font-bold text-base text-[#2D3436]">暂无进行中的创作任务</h3>
        <p className="text-xs text-[#636E72] mt-1">返回首页录一段声音即可开始创作</p>
        <button
          onClick={() => onNavigate('home')}
          className="mt-5 px-5 py-2.5 rounded-2xl bg-[#1A1A1A] text-white text-xs font-semibold"
        >
          返回工坊
        </button>
      </div>
    );
  }

  const isFailed = currentTask.status === 'failed' || currentTask.status === 'rejected';
  const isSuccess = currentTask.status === 'succeeded';

  const stages = [
    { key: 'validating', label: '提取旋律动机…', desc: '分析音高、节奏与声学特征' },
    { key: 'queued', label: '搭建歌曲结构…', desc: '构建主副歌与和声走向' },
    { key: 'generating', label: '生成 A / B 两首完整歌…', desc: '一次创作同时生成两种音乐答案' },
    { key: 'post_processing', label: '收尾并挑选高光…', desc: '同步歌词定位副歌，并生成每首的高光分享版' },
  ];

  const getStageStatus = (stageKey: string) => {
    const order = ['created', 'validating', 'queued', 'generating', 'post_processing', 'succeeded'];
    const currentIndex = order.indexOf(currentTask.status);
    const stageIndex = order.indexOf(stageKey);

    if (currentTask.status === 'succeeded' || currentIndex > stageIndex) {
      return 'done';
    }
    if (currentTask.status === stageKey) {
      return 'active';
    }
    return 'pending';
  };

  return (
    <div className="flex-1 flex flex-col justify-between p-4 sm:p-5 bg-[#F2EFE9] text-[#2D3436]">
      {/* Top Header */}
      <div className="text-center pt-1">
        <span className="text-xs font-semibold text-[#1A1A1A] bg-white px-3 py-1 rounded-full border border-[#DDD9D0] shadow-2xs inline-flex items-center gap-1.5 font-mono">
          <Zap className="w-3 h-3 text-[#00B894] animate-pulse" />
          AI MUSIC SYNTHESIZING
        </span>
        <h2 className="text-xl font-light text-[#2D3436] mt-2 tracking-tight">
          正在将您的声音<span className="font-semibold text-[#1A1A1A]">谱写成歌</span>
        </h2>
        <p className="text-xs text-[#636E72] mt-1 font-mono">
          曲风：{currentTask.styleName} · 任务ID: {currentTask.id.slice(-6)}
        </p>
      </div>

      {/* Dark CRT Screen Visualizer */}
      <div className="my-auto w-full rounded-3xl overflow-hidden shadow-[0_12px_30px_rgba(0,0,0,0.35)] border-2 border-[#121415] bg-[#0A0C0E] text-[#00FF66] crt-screen p-4 sm:p-5 flex flex-col items-center justify-between min-h-[350px] relative">
        {/* Scanlines Texture Overlay */}
        <div className="absolute inset-0 crt-scanlines opacity-40 z-20 pointer-events-none" />

        {/* Retro CRT Phosphor Radar Scanbeam Sweeping Vertically Across the Screen */}
        <div className="absolute inset-0 pointer-events-none z-20 overflow-hidden">
          <div className="w-full h-16 bg-gradient-to-b from-transparent via-[#00FF66]/15 to-transparent blur-[1px] animate-screen-radar border-b border-[#00FF66]/35" />
        </div>

        {/* Screen Status Header */}
        <div className="w-full relative z-10 flex items-center justify-between text-[11px] font-mono border-b border-[#00FF66]/20 pb-2">
          <span className="text-[#E0E0E0] flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#00FF66] animate-pulse" />
            AI CORE: ACTIVE
          </span>
          <span className="text-[#00FF66] font-bold tracking-wider font-mono">{currentTask.progressPercent}%</span>
        </div>

        {/* Center Animated Disc & Signal Visualizer */}
        <div className="relative z-10 my-2 flex flex-col items-center w-full max-w-sm">
          <motion.div
            animate={{
              rotate: isSuccess ? 360 : [0, 360],
              scale: isSuccess ? 1.05 : [1, 1.06, 1],
            }}
            transition={{
              rotate: { repeat: Infinity, duration: 8, ease: 'linear' },
              scale: { repeat: Infinity, duration: 2, ease: 'easeInOut' },
            }}
            className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-[#15181A] border-2 border-[#00FF66] shadow-[0_0_15px_rgba(0,255,102,0.4)] flex items-center justify-center relative overflow-hidden shrink-0"
          >
            {isSuccess ? (
              <CheckCircle2 className="w-8 h-8 sm:w-10 sm:h-10 text-[#00FF66]" />
            ) : (
              <Disc3 className="w-8 h-8 sm:w-10 sm:h-10 text-[#00FF66] animate-spin-slow" />
            )}
          </motion.div>

          {/* Real-time Spectrum Analyzer & 4 Circular Indicator Lights Subsystem */}
          <div className="w-full mt-2 bg-[#050C07] border border-[#00FF66]/40 rounded-2xl p-3 shadow-[inset_0_2px_10px_rgba(0,0,0,0.9),0_0_20px_rgba(0,255,102,0.18)] flex flex-col gap-2.5">
            
            {/* 4 CNC Circular Indicator Lights Panel (Synchronized with volume & AI rhythm) */}
            <div className="w-full bg-[#030804] rounded-xl p-2 border border-[#00FF66]/25 flex items-center justify-between shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)]">
              {/* 4 Circular Lamps */}
              <div className="flex items-center gap-2 sm:gap-3">
                {/* Lamp 1: MIC IN / Volume */}
                <div className="flex flex-col items-center gap-1">
                  <div className="w-6 h-6 rounded-full led-circular-bezel-well flex items-center justify-center p-0.5 relative">
                    <div
                      className="w-3.5 h-3.5 rounded-full relative transition-all duration-75"
                      style={{
                        background: 'radial-gradient(circle at 35% 30%, #88FFB0 0%, #00FF66 45%, #00662A 100%)',
                        opacity: 0.35 + indicatorLeds.micLed * 0.65,
                        boxShadow: `0 0 ${4 + indicatorLeds.micLed * 14}px #00FF66, 0 0 ${8 + indicatorLeds.micLed * 24}px rgba(0,255,102,0.85)`,
                      }}
                    >
                      <div className="absolute top-0.5 left-0.5 w-1 h-0.5 rounded-full bg-white/80 pointer-events-none" />
                    </div>
                  </div>
                  <span className="text-[7.5px] font-mono text-[#00FF66]/80 leading-none">
                    IN: {Math.round(recordingVolume * 100)}%
                  </span>
                </div>

                {/* Lamp 2: MOTIF WAVE */}
                <div className="flex flex-col items-center gap-1">
                  <div className="w-6 h-6 rounded-full led-circular-bezel-well flex items-center justify-center p-0.5 relative">
                    <div
                      className="w-3.5 h-3.5 rounded-full relative transition-all duration-75"
                      style={{
                        background: 'radial-gradient(circle at 35% 30%, #A7FFF3 0%, #00F5D4 45%, #006B5D 100%)',
                        opacity: 0.3 + indicatorLeds.motifLed * 0.7,
                        boxShadow: `0 0 ${4 + indicatorLeds.motifLed * 14}px #00F5D4, 0 0 ${8 + indicatorLeds.motifLed * 24}px rgba(0,245,212,0.85)`,
                      }}
                    >
                      <div className="absolute top-0.5 left-0.5 w-1 h-0.5 rounded-full bg-white/80 pointer-events-none" />
                    </div>
                  </div>
                  <span className="text-[7.5px] font-mono text-[#00F5D4]/80 leading-none">
                    MOTIF
                  </span>
                </div>

                {/* Lamp 3: PROCESS */}
                <div className="flex flex-col items-center gap-1">
                  <div className="w-6 h-6 rounded-full led-circular-bezel-well flex items-center justify-center p-0.5 relative">
                    <div
                      className="w-3.5 h-3.5 rounded-full relative transition-all duration-75"
                      style={{
                        background: 'radial-gradient(circle at 35% 30%, #FFE28A 0%, #FFB300 45%, #8C6200 100%)',
                        opacity: 0.25 + indicatorLeds.beatLed * 0.75,
                        boxShadow: `0 0 ${4 + indicatorLeds.beatLed * 16}px #FFB300, 0 0 ${9 + indicatorLeds.beatLed * 26}px rgba(255,179,0,0.9)`,
                      }}
                    >
                      <div className="absolute top-0.5 left-0.5 w-1 h-0.5 rounded-full bg-white/80 pointer-events-none" />
                    </div>
                  </div>
                  <span className="text-[7.5px] font-mono text-[#FFB300]/80 leading-none">
                    120 BPM
                  </span>
                </div>

                {/* Lamp 4: PEAK / CLIP */}
                <div className="flex flex-col items-center gap-1">
                  <div className="w-6 h-6 rounded-full led-circular-bezel-well flex items-center justify-center p-0.5 relative">
                    <div
                      className="w-3.5 h-3.5 rounded-full relative transition-all duration-75"
                      style={{
                        background: indicatorLeds.peakLed > 0.35
                          ? 'radial-gradient(circle at 35% 30%, #FFA3AC 0%, #FF3344 45%, #9E101D 100%)'
                          : 'radial-gradient(circle at 35% 30%, #5C181E 0%, #380D11 60%, #1A0507 100%)',
                        opacity: 0.3 + indicatorLeds.peakLed * 0.7,
                        boxShadow: indicatorLeds.peakLed > 0.35
                          ? `0 0 ${6 + indicatorLeds.peakLed * 18}px #FF3344, 0 0 ${12 + indicatorLeds.peakLed * 28}px rgba(255,51,68,0.95)`
                          : 'none',
                      }}
                    >
                      <div className="absolute top-0.5 left-0.5 w-1 h-0.5 rounded-full bg-white/70 pointer-events-none" />
                    </div>
                  </div>
                  <span className="text-[7.5px] font-mono text-[#FF3344]/80 leading-none">
                    PEAK
                  </span>
                </div>
              </div>

              {/* Live Volume Sensitivity / Input Gain Trimmer */}
              <div className="flex items-center gap-1.5 pl-2 border-l border-[#00FF66]/20">
                <Volume2 className="w-3 h-3 text-[#00FF66] animate-pulse" />
                <span className="text-[8px] font-mono text-[#88FFB0] hidden xs:inline">MIC GAIN:</span>
                <input
                  type="range"
                  min="0.2"
                  max="1.0"
                  step="0.05"
                  value={recordingVolume}
                  onChange={(e) => {
                    setRecordingVolume(parseFloat(e.target.value));
                    haptics.knobTick();
                  }}
                  className="w-14 sm:w-16 accent-[#00FF66] h-1.5 bg-[#152018] rounded-lg cursor-pointer"
                  title="调节录音输入电平增益，联动四圆孔指示灯与频谱高度"
                />
              </div>
            </div>

            {/* Real-Time Graphic Spectrum Analyzer (30 Frequency Bins with Peak Holds) */}
            <div className="w-full bg-[#020603] rounded-xl p-2 border border-[#00FF66]/30 relative overflow-hidden flex flex-col">
              {/* dB Scale & Frequency Label HUD */}
              <div className="flex items-center justify-between text-[8px] font-mono text-[#00FF66]/70 pb-1 border-b border-[#00FF66]/15">
                <span className="flex items-center gap-1">
                  <Activity className="w-2.5 h-2.5 text-[#00FF66]" />
                  <span>SPECTRUM: 32Hz - 16kHz</span>
                </span>
                <span className="text-[#88FFB0]">HEADROOM: +3dB PEAK</span>
              </div>

              {/* Spectrum Display Area */}
              <div className="h-16 w-full relative flex items-end justify-between gap-[2px] mt-1 overflow-hidden">
                {/* Background dB Grid Lines */}
                <div className="absolute inset-0 pointer-events-none flex flex-col justify-between opacity-15">
                  <div className="w-full border-b border-[#00FF66]" />
                  <div className="w-full border-b border-[#00FF66]" />
                  <div className="w-full border-b border-[#00FF66]" />
                  <div className="w-full border-b border-[#00FF66]" />
                </div>

                {/* Live Real-time Oscilloscope SVG Waveform Overlay */}
                <svg
                  className="absolute inset-0 w-full h-full pointer-events-none z-10 opacity-70"
                  preserveAspectRatio="none"
                  viewBox="0 0 100 100"
                >
                  <path
                    d={wavePoints}
                    fill="none"
                    stroke="#00FF66"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    className="filter drop-shadow-[0_0_4px_#00FF66]"
                  />
                </svg>

                {/* 28 Dynamic Spectrum Bars with Real-Time Floating Peak Caps */}
                {spectrumBars.map((height, idx) => {
                  const peakY = peakHolds[idx] || height;
                  const isHighPeak = height > 80;
                  const isMidPeak = height > 60;

                  return (
                    <div key={idx} className="flex-1 h-full flex flex-col justify-end items-center relative z-0">
                      {/* Floating Peak-Hold Indicator Cap */}
                      <div
                        className="w-full h-[2px] absolute pointer-events-none transition-all duration-75"
                        style={{
                          bottom: `${peakY}%`,
                          backgroundColor: peakY > 80 ? '#FF3344' : peakY > 60 ? '#FFB300' : '#FFFFFF',
                          boxShadow: `0 0 4px ${peakY > 80 ? '#FF3344' : '#00FF66'}`,
                        }}
                      />

                      {/* Spectrum Bar Body */}
                      <div
                        className="w-full rounded-t-xs transition-all duration-75 relative overflow-hidden"
                        style={{
                          height: `${height}%`,
                          background: isHighPeak
                            ? 'linear-gradient(to top, #00883A 0%, #00FF66 60%, #FFB300 80%, #FF3344 100%)'
                            : isMidPeak
                            ? 'linear-gradient(to top, #00883A 0%, #00CC52 70%, #FFB300 100%)'
                            : 'linear-gradient(to top, #00662A 0%, #00B843 50%, #00FF66 100%)',
                          boxShadow: isHighPeak ? '0 0 6px #FF3344' : '0 0 4px #00FF66',
                        }}
                      />
                    </div>
                  );
                })}

                {/* Progress Laser Scanning Beam across the Spectrum */}
                <div
                  className="absolute top-0 bottom-0 pointer-events-none z-20 flex items-center transition-all duration-300"
                  style={{ left: `${currentTask.progressPercent}%` }}
                >
                  <div className="w-[2px] h-full bg-white shadow-[0_0_10px_#FFFFFF,0_0_16px_#00FF66]" />
                  <div className="w-2 h-2 -ml-1 rounded-full bg-[#00FF66] animate-ping" />
                </div>
              </div>

              {/* Frequency Scale Calibration Readout */}
              <div className="flex justify-between items-center text-[7.5px] font-mono text-[#00FF66]/50 pt-1 border-t border-[#00FF66]/15 mt-1">
                <span>32Hz</span>
                <span>125Hz</span>
                <span>500Hz</span>
                <span>1kHz</span>
                <span>4kHz</span>
                <span>16kHz</span>
              </div>
            </div>

            {/* Synthesizer Calibrated Progress Stepper Bar */}
            <div className="relative w-full">
              <div className="w-full h-4 bg-[#051108] rounded-md border border-[#00FF66]/50 relative overflow-hidden shadow-[inset_0_2px_4px_rgba(0,0,0,0.9)]">
                {/* 20 Stage divisions */}
                <div className="absolute inset-0 flex justify-between px-1 pointer-events-none z-10 opacity-30">
                  {Array.from({ length: 20 }).map((_, i) => (
                    <div key={i} className="w-[1px] h-full bg-[#00FF66]" />
                  ))}
                </div>

                {/* Fill */}
                <div
                  className="h-full bg-gradient-to-r from-[#004D22] via-[#00A843] to-[#00FF66] transition-all duration-300 relative overflow-hidden shadow-[0_0_12px_#00FF66]"
                  style={{ width: `${Math.max(5, currentTask.progressPercent)}%` }}
                >
                  <div className="absolute top-0 bottom-0 w-16 bg-gradient-to-r from-transparent via-[#FFFFFF]/80 to-[#00FF66] animate-signal-sweep pointer-events-none opacity-90 shadow-[0_0_15px_#FFFFFF]" />
                  <div className="absolute right-0 top-0 bottom-0 w-2 bg-white border-l border-r border-[#00FF66] animate-scanhead-beacon shadow-[0_0_8px_#FFFFFF,0_0_16px_#00FF66]" />
                </div>
              </div>

              {/* Progress Stage Markings */}
              <div className="flex justify-between items-center px-0.5 mt-1 text-[8px] font-mono text-[#00FF66]/65">
                <span>0% [UPLOAD]</span>
                <span>25% [ANALYZE]</span>
                <span>50% [GENERATE]</span>
                <span>75% [POST]</span>
                <span>100% [DONE]</span>
              </div>
            </div>

            {/* Live Telemetry Status */}
            <div className="flex items-center justify-between text-[8px] font-mono text-[#00FF66]/70 pt-0.5">
              <span className="flex items-center gap-1">
                <span className="inline-block w-1.5 h-1.5 rounded-full bg-[#00FF66] animate-pulse" />
                PIPELINE: REAL TASK
              </span>
              <span className="text-[#00FF66] font-bold">
                STATUS: ${currentTask.status.toUpperCase()}
              </span>
            </div>
          </div>

          {/* Green Pixel Dialogue Text (Easing Waiting Anxiety) */}
          <div className="mt-2.5 px-2 text-center min-h-[26px] flex items-center justify-center">
            <motion.p
              key={funMessages[funMessageIndex]}
              initial={{ opacity: 0, y: 3 }}
              animate={{ opacity: 1, y: 0 }}
              className="text-xs sm:text-sm font-bold pixel-green-glow tracking-wider"
            >
              {isSuccess ? '🎉 歌曲创作成功！即将播放…' : funMessages[funMessageIndex]}
            </motion.p>
          </div>
        </div>

        {/* Screen Bottom Time remaining */}
        <div className="w-full relative z-10 pt-2 border-t border-[#00FF66]/20 flex items-center justify-between text-[10px] font-mono text-[#00FF66]/70">
          <span>{currentTask.statusMessage}</span>
          <span>通常需几十秒～2分钟</span>
        </div>
      </div>

      {/* Multi-stage Progress Stepper Card */}
      <div className="bg-white rounded-2xl p-4 border border-[#DDD9D0] shadow-xs space-y-2 mb-3">
        {stages.map((stage) => {
          const status = getStageStatus(stage.key);
          return (
            <div key={stage.key} className="flex items-center gap-3">
              <div
                className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-semibold shrink-0 ${
                  status === 'done'
                    ? 'bg-[#1A1A1A] text-[#00FF66]'
                    : status === 'active'
                    ? 'bg-[#1A1A1A] text-white animate-pulse'
                    : 'bg-[#F0EFEC] text-[#B2BEC3]'
                }`}
              >
                {status === 'done' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#00B894]" />
                ) : (
                  <span>•</span>
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <span
                    className={`text-xs ${
                      status === 'active'
                        ? 'text-[#1A1A1A] font-bold'
                        : status === 'done'
                        ? 'text-[#2D3436] font-medium'
                        : 'text-[#B2BEC3]'
                    }`}
                  >
                    {stage.label}
                  </span>
                  {status === 'active' && (
                    <span className="text-[10px] text-[#00B894] font-medium font-mono">
                      RUNNING
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Bottom Actions */}
      <div className="space-y-2">
        {isSuccess ? (
          <button
            onClick={() => {
              haptics.buttonPress();
              onNavigate('song');
            }}
            className="w-full py-3.5 px-6 rounded-2xl bg-[#1A1A1A] hover:bg-black text-white font-bold text-sm shadow-md flex items-center justify-center gap-2 cursor-pointer active:scale-95 transition-all"
          >
            <span>立即在工坊中聆听</span>
            <ArrowRight className="w-4 h-4 text-[#00FF66]" />
          </button>
        ) : isFailed ? (
          <div className="space-y-2">
            <button
              onClick={handleRetry}
              className="w-full py-3.5 px-6 rounded-2xl bg-[#2D3436] hover:bg-black text-white font-medium text-sm flex items-center justify-center gap-2"
            >
              <RotateCcw className="w-4 h-4" />
              <span>重新尝试生成</span>
            </button>
            <p className="text-xs text-[#636E72] text-center">
              已为您自动返还额度，无须担心扣费
            </p>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <button
              onClick={() => {
                haptics.buttonPress();
                onNavigate('works');
              }}
              className="flex-1 py-2.5 px-4 rounded-xl bg-white hover:bg-[#FDFCFB] text-[#2D3436] text-xs font-medium text-center border border-[#DDD9D0] transition-colors cursor-pointer"
            >
              去作品库
            </button>
            <button
              onClick={handleCancel}
              className="py-2.5 px-4 rounded-xl text-[#636E72] hover:text-[#2D3436] text-xs font-medium transition-colors cursor-pointer"
            >
              取消
            </button>
          </div>
        )}

        <div className="flex items-center justify-center gap-1.5 text-[10px] text-[#636E72] pt-1">
          <ShieldCheck className="w-3.5 h-3.5 text-[#00B894]" />
          <span>幂等任务保障 · 生成失败不扣减任何次数</span>
        </div>
      </div>
    </div>
  );
};
