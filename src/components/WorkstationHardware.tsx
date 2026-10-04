import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Volume2,
  Share2,
  Sparkles,
  RotateCcw,
  Play,
  Square,
  Pause,
  Upload,
  Layers,
  ChevronRight,
  Disc3,
  Sliders,
  CheckCircle2,
  FileMusic,
  Heart,
  Download,
} from 'lucide-react';
import { MUSIC_STYLES, MOOD_PRESETS, TRACK_PRESETS, IDLE_DIALOGUES, PRESET_SAMPLES } from '../services/musicData';
import { audioEngine } from '../services/audioEngine';
import { appStore } from '../services/store';
import { haptics } from '../services/haptics';
import { PageRoute, PresetSample, SongWork, UploadRecord } from '../types';
import { RetroGreenSpectrumAnalyzer } from './RetroGreenSpectrumAnalyzer';

interface WorkstationProps {
  onNavigate: (route: PageRoute) => void;
  onOpenShareModal?: (work: SongWork) => void;
  onOpenExportPoster?: () => void;
  onOpenPayModal?: () => void;
}

// 12 precision laser-etched index dots around each knob, matching anniu.jpg reference photo
const DIAL_INDEX_DOTS = [
  { x: 0, y: -34 },
  { x: 17, y: -29.4 },
  { x: 29.4, y: -17 },
  { x: 34, y: 0 },
  { x: 29.4, y: 17 },
  { x: 17, y: 29.4 },
  { x: 0, y: 34 },
  { x: -17, y: 29.4 },
  { x: -29.4, y: 17 },
  { x: -34, y: 0 },
  { x: -29.4, y: -17 },
  { x: -17, y: -29.4 },
];

export const WorkstationHardware: React.FC<WorkstationProps> = ({
  onNavigate,
  onOpenShareModal,
  onOpenExportPoster,
  onOpenPayModal,
}) => {
  // Machine States: 'idle' | 'recording' | 'audition_ready' | 'generating' | 'playing_song'
  const [machineState, setMachineState] = useState<
    'idle' | 'recording' | 'audition_ready' | 'generating' | 'playing_song'
  >('idle');

  // Knob selections
  const [selectedStyleIndex, setSelectedStyleIndex] = useState(0); // 0: Rock, 1: Guofeng, 2: Rap, 3: Folk, etc.
  const [selectedMoodIndex, setSelectedMoodIndex] = useState(0); // 0: Healing, 1: Passion, etc.
  const [selectedTrackIndex, setSelectedTrackIndex] = useState(0); // 0: Full band, 1: Guitar, etc.

  // Recording State
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [audioVolume, setAudioVolume] = useState(0);
  const [liveFrequencyBands, setLiveFrequencyBands] = useState<number[]>([]);
  const peakVolumeRef = useRef<number>(0);
  const volumeSumRef = useRef<number>(0);
  const volumeSamplesCountRef = useRef<number>(0);
  const [recordedAudioUrl, setRecordedAudioUrl] = useState<string | null>(null);
  const [isAuditionPlaying, setIsAuditionPlaying] = useState(false);
  const auditionAudioRef = useRef<HTMLAudioElement | null>(null);

  // Playback of generated work
  const [currentPlayingWork, setCurrentPlayingWork] = useState<SongWork | null>(null);
  const [playbackSeconds, setPlaybackSeconds] = useState(0);
  const [isSongPlaying, setIsSongPlaying] = useState(false);

  // Stereo VU Level Meter State (Left / Right Channels: 0.0 to 1.0)
  const [vuLevels, setVuLevels] = useState<{ left: number; right: number }>({ left: 0, right: 0 });

  // Stereo VU Audio Level Meter Realtime Loop
  useEffect(() => {
    let animId: number;
    const updateVUMeter = () => {
      if (isSongPlaying || isAuditionPlaying) {
        const now = Date.now();
        // Dynamic music rhythm simulation with distinct Left / Right channel panning dynamics
        const beatBase = Math.sin(now * 0.008) * 0.35 + Math.sin(now * 0.016) * 0.25 + 0.45;
        const leftFluct = Math.sin(now * 0.024) * 0.18 + (Math.random() * 0.08 - 0.04);
        const rightFluct = Math.cos(now * 0.021) * 0.18 + (Math.random() * 0.08 - 0.04);

        const leftVal = Math.min(1, Math.max(0.08, beatBase + leftFluct));
        const rightVal = Math.min(1, Math.max(0.08, beatBase + rightFluct));
        setVuLevels({ left: leftVal, right: rightVal });
      } else if (isRecording) {
        // Reactive microphone input level
        const leftVal = Math.min(1, Math.max(0.05, audioVolume * 1.1 + Math.random() * 0.1));
        const rightVal = Math.min(1, Math.max(0.05, audioVolume * 1.05 + Math.random() * 0.1));
        setVuLevels({ left: leftVal, right: rightVal });
      } else {
        // Idle ambient subtle signal
        setVuLevels({ left: 0, right: 0 });
      }
      animId = requestAnimationFrame(updateVUMeter);
    };

    animId = requestAnimationFrame(updateVUMeter);
    return () => cancelAnimationFrame(animId);
  }, [isSongPlaying, isAuditionPlaying, isRecording, audioVolume]);

  // AI Knobs Smart Auto-Rotation & Perception State
  const [isAiAnalyzingKnobs, setIsAiAnalyzingKnobs] = useState(false);

  // --- AI SMART RANDOMIZE / PERCEIVE KNOBS ACCORDING TO RECORDING ---
  const triggerAiKnobRandomize = (recordingDurationSec = 5, reason = '录音内容') => {
    setIsAiAnalyzingKnobs(true);
    triggerKnobHint(`⚡ AI 正在分析${reason}与旋律动机… 智能适配曲风配器`);

    // Target random indices ensuring a fresh inspirational combination
    const targetStyleIdx = Math.floor(Math.random() * MUSIC_STYLES.length);
    const targetMoodIdx = Math.floor(Math.random() * MOOD_PRESETS.length);
    const targetTrackIdx = Math.floor(Math.random() * TRACK_PRESETS.length);

    let step = 0;
    const totalSteps = 6;
    const stepInterval = window.setInterval(() => {
      step++;
      // Intermediate spinning jitter with rotary notch haptic tick
      setSelectedStyleIndex((prev) => (prev + 1) % MUSIC_STYLES.length);
      setSelectedMoodIndex((prev) => (prev + 1) % MOOD_PRESETS.length);
      setSelectedTrackIndex((prev) => (prev + 1) % TRACK_PRESETS.length);
      haptics.knobTick();

      if (step >= totalSteps) {
        clearInterval(stepInterval);
        // Land precisely on target with tactile lock sensation
        setSelectedStyleIndex(targetStyleIdx);
        setSelectedMoodIndex(targetMoodIdx);
        setSelectedTrackIndex(targetTrackIdx);
        setIsAiAnalyzingKnobs(false);
        haptics.buttonPress();

        const targetStyle = MUSIC_STYLES[targetStyleIdx];
        const targetMood = MOOD_PRESETS[targetMoodIdx];
        const targetTrack = TRACK_PRESETS[targetTrackIdx];

        triggerKnobHint(
          `✨ AI声学感知已匹配：【${targetStyle.name} · ${targetMood.name} · ${targetTrack.name}】（可点击旋钮微调）`
        );
      }
    }, 140);
  };
  // Dialogue & CRT Text State
  const [dialogueText, setDialogueText] = useState(IDLE_DIALOGUES[0]);
  const [dialogueIndex, setDialogueIndex] = useState(0);
  const [knobHintText, setKnobHintText] = useState<string | null>(null);
  const knobHintTimerRef = useRef<number | null>(null);

  // Time & Status simulation
  const [currentTimeStr, setCurrentTimeStr] = useState('04:35 PM');
  const [batteryLevel] = useState(89);
  const [showInspirationDrawer, setShowInspirationDrawer] = useState(false);

  // Refs
  const recordTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isPressingRecordRef = useRef(false);

  const selectedStyle = MUSIC_STYLES[selectedStyleIndex];
  const selectedMood = MOOD_PRESETS[selectedMoodIndex];
  const selectedTrack = TRACK_PRESETS[selectedTrackIndex];

  const { count: remainingCount, isTrialAvailable } = appStore.getRemainingGenerations();
  const currentTask = appStore.getCurrentTask();

  // Clock Update
  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      let hours = now.getHours();
      const minutes = now.getMinutes();
      const ampm = hours >= 12 ? 'PM' : 'AM';
      hours = hours % 12 || 12;
      const mStr = minutes < 10 ? `0${minutes}` : minutes;
      const hStr = hours < 10 ? `0${hours}` : hours;
      setCurrentTimeStr(`${hStr}:${mStr} ${ampm}`);
    };
    updateTime();
    const interval = window.setInterval(updateTime, 30000);
    return () => clearInterval(interval);
  }, []);

  // Idle Dialogues Carousel
  useEffect(() => {
    if (machineState !== 'idle' || knobHintText) return;
    const interval = window.setInterval(() => {
      setDialogueIndex((prev) => {
        const next = (prev + 1) % IDLE_DIALOGUES.length;
        setDialogueText(IDLE_DIALOGUES[next]);
        return next;
      });
    }, 4500);
    return () => clearInterval(interval);
  }, [machineState, knobHintText]);

  // Sync Store Task and Playing Work
  useEffect(() => {
    if (currentTask) {
      if (currentTask.status === 'succeeded' && currentTask.resultWorkId) {
        const work = appStore.getWorks().find((w) => w.id === currentTask.resultWorkId) || appStore.getWorks()[0];
        if (work && machineState !== 'playing_song') {
          setCurrentPlayingWork(work);
          setMachineState('playing_song');
          haptics.success();
        }
      } else if (['validating', 'queued', 'generating', 'post_processing'].includes(currentTask.status)) {
        if (machineState !== 'generating') {
          setMachineState('generating');
        }
      }
    }
  }, [currentTask]);

  // Record Seconds Timer
  useEffect(() => {
    if (isRecording) {
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => {
          if (s >= 29) {
            handleStopRecording();
            return 30;
          }
          return s + 1;
        });
      }, 1000);
    } else {
      if (recordTimerRef.current) {
        clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
    }
    return () => {
      if (recordTimerRef.current) clearInterval(recordTimerRef.current);
    };
  }, [isRecording]);

  // --- RECORDING HANDLERS ---
  const handleStartRecording = async () => {
    // Tactile dual-pulse mechanical latch engagement for REC switch
    haptics.recordStart();

    // Stop any playback
    audioEngine.stopPlayback();
    if (auditionAudioRef.current) {
      auditionAudioRef.current.pause();
    }
    setIsAuditionPlaying(false);
    setIsSongPlaying(false);

    peakVolumeRef.current = 0;
    volumeSumRef.current = 0;
    volumeSamplesCountRef.current = 0;
    setLiveFrequencyBands([]);
    setRecordSeconds(0);
    setRecordedAudioUrl(null);
    setKnobHintText(null);
    setIsRecording(true);
    setMachineState('recording');

    const started = await audioEngine.startRecording(
      (vol) => {
        setAudioVolume(vol);
        if (vol > peakVolumeRef.current) peakVolumeRef.current = vol;
        volumeSumRef.current += vol;
        volumeSamplesCountRef.current += 1;
      },
      (bands) => {
        setLiveFrequencyBands(bands);
      }
    );

    if (!started) {
      // Fallback
      setDialogueText('[提示] 麦克风受限，您可点击上方使用灵感原声');
    }
  };

  const handleStopRecording = async () => {
    if (!isRecording) return;
    // Spring release mechanical snap
    haptics.recordStop();

    setIsRecording(false);
    const result = await audioEngine.stopRecording();
    setRecordedAudioUrl(result.url);

    const finalAvgVol = volumeSamplesCountRef.current > 0
      ? volumeSumRef.current / volumeSamplesCountRef.current
      : audioVolume || 0.72;

    const uploadRecord: UploadRecord = {
      id: 'upload_' + Date.now(),
      userId: appStore.getUser().id,
      objectKey: 'audio_' + Date.now() + '.webm',
      durationMs: Math.max(3000, recordSeconds * 1000),
      audioBlobUrl: result.url,
      sampleType: '自录声音',
      avgVolume: Math.min(1.0, Math.max(0.2, finalAvgVol)),
      peakVolume: peakVolumeRef.current || 0.85,
      status: 'ready',
      createdAt: new Date().toISOString(),
    };
    appStore.setCurrentUpload(uploadRecord);

    setMachineState('audition_ready');
    // AI analyzes the newly recorded voice and dynamically rotates the 3 style knobs
    triggerAiKnobRandomize(recordSeconds, '自录声音');
  };

  // --- AUDITION PLAY / STOP ---
  const handleToggleAudition = () => {
    if (machineState === 'playing_song' && currentPlayingWork) {
      haptics.buttonPress();
      handleToggleSongPlay();
      return;
    }

    if (!recordedAudioUrl) {
      haptics.warning();
      triggerKnobHint('暂无可试听声音，请先按住中央红色【REC】录一段');
      return;
    }

    haptics.buttonPress();

    if (isAuditionPlaying) {
      if (auditionAudioRef.current) {
        auditionAudioRef.current.pause();
      }
      audioEngine.stopPlayback();
      setIsAuditionPlaying(false);
    } else {
      setIsAuditionPlaying(true);
      if (auditionAudioRef.current) {
        auditionAudioRef.current.src = recordedAudioUrl;
        auditionAudioRef.current.currentTime = 0;
        auditionAudioRef.current.play().catch(() => {
          // Play simulated tone if blob doesn't play
          audioEngine.playSong(selectedStyle.id, 10, undefined, () => setIsAuditionPlaying(false));
        });
      } else {
        audioEngine.playSong(selectedStyle.id, 10, undefined, () => setIsAuditionPlaying(false));
      }
    }
  };

  // --- GENERATE SONG ---
  const handleConfirmGenerate = () => {
    if (!appStore.getCurrentUpload() && !recordedAudioUrl) {
      haptics.warning();
      triggerKnobHint('请先按下方红色【REC】录入一段声音或哼唱');
      return;
    }

    if (remainingCount <= 0) {
      haptics.warning();
      triggerKnobHint('创作额度不足，正在为您打开额度购买页面...');
      if (onOpenPayModal) onOpenPayModal();
      return;
    }

    // Power surge relay trigger for AI synthesis
    haptics.synthTrigger();

    // Stop audition
    if (auditionAudioRef.current) auditionAudioRef.current.pause();
    setIsAuditionPlaying(false);
    audioEngine.stopPlayback();

    setMachineState('generating');
    const inputDesc = `${selectedStyle.name} · ${selectedMood.name}`;
    appStore.startGenerationTask(selectedStyle.id, inputDesc);
  };

  // --- PLAY GENERATED SONG ---
  const handleToggleSongPlay = () => {
    if (!currentPlayingWork) return;
    haptics.buttonPress();

    if (isSongPlaying) {
      audioEngine.stopPlayback();
      setIsSongPlaying(false);
    } else {
      setIsSongPlaying(true);
      audioEngine.playSong(
        currentPlayingWork.styleKey || selectedStyle.id,
        45,
        (current) => {
          setPlaybackSeconds(Math.floor(current));
        },
        () => {
          setIsSongPlaying(false);
          setPlaybackSeconds(0);
        },
        playbackSeconds
      );
    }
  };

  // --- RETAKE / RESET ---
  const handleRetake = () => {
    // Mechanical reset / eject feedback
    haptics.reset();

    if (auditionAudioRef.current) auditionAudioRef.current.pause();
    audioEngine.stopPlayback();
    setIsAuditionPlaying(false);
    setIsSongPlaying(false);
    setRecordedAudioUrl(null);
    setRecordSeconds(0);
    setPlaybackSeconds(0);
    appStore.setCurrentUpload(null);
    setMachineState('idle');
    triggerKnobHint('已重置！随时按住中央红色【REC】开始新录制');
  };

  // --- KNOB INTERACTION WITH DIALOGUE HINT ---
  const triggerKnobHint = (text: string) => {
    setKnobHintText(text);
    if (knobHintTimerRef.current) clearTimeout(knobHintTimerRef.current);
    knobHintTimerRef.current = window.setTimeout(() => {
      setKnobHintText(null);
    }, 4500);
  };

  const handleRotateStyleKnob = () => {
    haptics.knobTick();
    const nextIdx = (selectedStyleIndex + 1) % MUSIC_STYLES.length;
    setSelectedStyleIndex(nextIdx);
    const style = MUSIC_STYLES[nextIdx];
    triggerKnobHint(`【曲风旋钮: ${style.enName}】${style.name} · ${style.description}`);
  };

  const handleRotateMoodKnob = () => {
    haptics.knobTick();
    const nextIdx = (selectedMoodIndex + 1) % MOOD_PRESETS.length;
    setSelectedMoodIndex(nextIdx);
    const mood = MOOD_PRESETS[nextIdx];
    triggerKnobHint(`【情绪旋钮: ${mood.enName}】${mood.name} · ${mood.desc}`);
  };

  const handleRotateTrackKnob = () => {
    haptics.knobTick();
    const nextIdx = (selectedTrackIndex + 1) % TRACK_PRESETS.length;
    setSelectedTrackIndex(nextIdx);
    const track = TRACK_PRESETS[nextIdx];
    triggerKnobHint(`【配器旋钮: ${track.enName}】${track.name} · ${track.desc}`);
  };

  // Preset Sample Loading
  const handleLoadSample = (sample: PresetSample) => {
    haptics.buttonPress();
    audioEngine.stopPlayback();
    const uploadRecord: UploadRecord = {
      id: 'upload_sample_' + sample.id,
      userId: appStore.getUser().id,
      objectKey: 'sample_' + sample.id + '.webm',
      durationMs: sample.duration * 1000,
      sampleType: sample.name,
      status: 'ready',
      createdAt: new Date().toISOString(),
    };
    appStore.setCurrentUpload(uploadRecord);
    setRecordedAudioUrl('https://example.com/sample.mp3');
    setRecordSeconds(sample.duration);
    setMachineState('audition_ready');
    setShowInspirationDrawer(false);
    // AI dynamically spins and matches knobs for the selected sample
    triggerAiKnobRandomize(sample.duration, `原声「${sample.name}」`);
  };

  // Helper: Format Timecode 00:12:10
  const formatTimecode = () => {
    if (machineState === 'recording') {
      const s = recordSeconds < 10 ? `0${recordSeconds}` : recordSeconds;
      const ms = Math.floor((Date.now() % 1000) / 10);
      const msStr = ms < 10 ? `0${ms}` : ms;
      return `00:${s}:${msStr}`;
    }
    if (machineState === 'playing_song') {
      const s = playbackSeconds < 10 ? `0${playbackSeconds}` : playbackSeconds;
      const ms = Math.floor((Date.now() % 1000) / 10);
      const msStr = ms < 10 ? `0${ms}` : ms;
      return `00:${s}:${msStr}`;
    }
    if (machineState === 'audition_ready') {
      const s = recordSeconds < 10 ? `0${recordSeconds}` : recordSeconds;
      return `00:${s}:00`;
    }
    return '00:00:00';
  };

  // Calculate Knob Rotation Angles (-135deg to +135deg)
  const getKnobAngle = (current: number, total: number) => {
    const minAngle = -120;
    const maxAngle = 120;
    const step = (maxAngle - minAngle) / (total - 1);
    return minAngle + current * step;
  };

  // Current Display Message
  const getDisplayMessage = () => {
    if (knobHintText) return knobHintText;

    switch (machineState) {
      case 'recording':
        return recordSeconds < 3
          ? '▶ 正在拾取您的声音… 请保持哼唱或说话'
          : `▶ 录制中 (${recordSeconds}s) · 随时松开或点击停止`;
      case 'audition_ready':
        return isAuditionPlaying
          ? '▶ 正在回放试听录音片段… 检查音质'
          : '● 声音片段已捕获！请试听检查，或直接旋转旋钮定制成歌';
      case 'generating':
        return currentTask?.statusMessage || '⚡ AI 音乐工坊创作中… 提取动机、编排鼓点与旋律';
      case 'playing_song':
        return currentPlayingWork
          ? `🎵 正在播放《${currentPlayingWork.title}》· ${currentPlayingWork.styleName}`
          : '🎵 专属歌曲播放中';
      case 'idle':
      default:
        return dialogueText;
    }
  };

  // Synchronized Lyrics highlight calculation
  const getActiveLyricIndex = () => {
    if (!currentPlayingWork?.lyrics) return 0;
    const totalLines = currentPlayingWork.lyrics.length;
    const progressRatio = Math.min(1, playbackSeconds / 45);
    return Math.floor(progressRatio * totalLines);
  };

  // Calculate Playback / Record / Synthesis Time Percentage (0 - 100%)
  const getPlaybackPercentage = () => {
    if (machineState === 'playing_song') {
      const totalDur = currentPlayingWork?.durationMs ? Math.round(currentPlayingWork.durationMs / 1000) : 45;
      return Math.min(100, Math.floor((playbackSeconds / totalDur) * 100));
    }
    if (machineState === 'recording') {
      return Math.min(100, Math.floor((recordSeconds / 30) * 100));
    }
    if (machineState === 'generating') {
      return currentTask?.progressPercent || 0;
    }
    if (machineState === 'audition_ready') {
      if (isAuditionPlaying) {
        return Math.min(100, Math.floor((playbackSeconds / Math.max(1, recordSeconds)) * 100));
      }
      return 100;
    }
    return 0;
  };

  return (
    <div className="flex-1 flex flex-col justify-between p-3 sm:p-4 metal-chassis-bg bg-[#7A7E84] select-none text-[#E2E4E8] font-sans">
      <audio
        ref={auditionAudioRef}
        onEnded={() => setIsAuditionPlaying(false)}
        className="hidden"
      />

      {/* Top Functional Header inside Hardware */}
      <div className="flex items-center justify-between px-1 mb-2">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#15181B] text-[#00FF66] font-mono text-[10px] border border-[#00FF66]/30 shadow-[0_2px_4px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(255,255,255,0.1)]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#00FF66] shadow-[0_0_6px_#00FF66] animate-pulse" />
            <span className="tracking-wider">AI MUSIC WORKSTATION</span>
          </div>
          <span className="text-[10px] text-[#C2C6CC] font-mono font-medium drop-shadow-xs">
            {isTrialAvailable ? '首次免费' : `余量:${remainingCount}首`}
          </span>
        </div>

        {/* Quick Inspiration Drawer Switcher */}
        <div className="flex items-center gap-1.5">
          <button
            id="btn-open-inspiration"
            onClick={() => {
              haptics.lightTick();
              setShowInspirationDrawer(!showInspirationDrawer);
            }}
            className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-gradient-to-b from-[#8C9096] to-[#75797F] hover:from-[#969AA0] hover:to-[#7E8288] active:from-[#6E7278] active:to-[#63666C] text-[#F0F1F3] text-[11px] font-medium border border-[#5C6066] shadow-[0_2px_5px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.45)] transition-all cursor-pointer"
          >
            <Sparkles className="w-3 h-3 text-[#FFA028] drop-shadow-[0_0_3px_#FFA028]" />
            <span className="drop-shadow-xs">灵感原声</span>
          </button>
          <button
            id="btn-open-works-drawer"
            onClick={() => {
              haptics.lightTick();
              onNavigate('works');
            }}
            className="p-1 rounded-full bg-gradient-to-b from-[#8C9096] to-[#75797F] hover:from-[#969AA0] hover:to-[#7E8288] active:from-[#6E7278] active:to-[#63666C] text-[#F0F1F3] border border-[#5C6066] shadow-[0_2px_5px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.45)] transition-all cursor-pointer"
            title="我的作品库"
          >
            <FileMusic className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Inspiration Quick Drawer Popup */}
      <AnimatePresence>
        {showInspirationDrawer && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="mb-2.5 bg-[#2B2F34] rounded-2xl p-3 border border-[#484D54] shadow-[0_10px_25px_rgba(0,0,0,0.5)] overflow-hidden text-xs text-[#E2E4E8]"
          >
            <div className="flex items-center justify-between mb-2">
              <span className="font-semibold text-[#F0F1F3]">快速加载灵感声音</span>
              <button
                onClick={() => {
                  haptics.lightTick();
                  setShowInspirationDrawer(false);
                }}
                className="text-[#9BA0A8] hover:text-[#FFFFFF] text-[11px]"
              >
                关闭
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {PRESET_SAMPLES.map((s) => (
                <button
                  key={s.id}
                  onClick={() => handleLoadSample(s)}
                  className="p-2 rounded-xl bg-[#363B42] hover:bg-[#414750] border border-[#4D535C] text-left transition-colors cursor-pointer shadow-xs"
                >
                  <p className="font-medium text-[#F0F1F3] truncate">{s.name}</p>
                  <p className="text-[10px] text-[#A5ABB4] truncate mt-0.5">{s.tag} · {s.duration}秒</p>
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* 1. TOP DARK OLED / CRT DISPLAY (Scanlines + Green Pixel Glowing Text)      */}
      {/* ========================================================================= */}
      <div className="relative w-full rounded-3xl overflow-hidden shadow-[0_16px_36px_rgba(0,0,0,0.55),inset_0_1px_1px_rgba(255,255,255,0.2)] border-2 border-[#121417] bg-[#0A0C0E] text-[#00FF66] crt-screen flex flex-col justify-between p-4 min-h-[260px] sm:min-h-[290px]">
        {/* CRT Scanline Overlay Texture */}
        <div className="absolute inset-0 crt-scanlines opacity-40 z-20 pointer-events-none" />

        {/* Display Status Bar */}
        <div className="relative z-10 flex items-center justify-between text-xs font-mono tracking-wider opacity-90 border-b border-[#00FF66]/20 pb-1.5">
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-[#E0E0E0]">{currentTimeStr}</span>
            <div className="flex items-center gap-1.5 text-[10px]">
              {/* Recessed Jewel Indicator LED */}
              <div className="w-2.5 h-2.5 rounded-full led-jewel-bezel flex items-center justify-center p-[0.5px]">
                <span
                  className={`w-1.5 h-1.5 rounded-full inline-block ${
                    machineState === 'recording'
                      ? 'bg-[#FF3344] shadow-[0_0_8px_#FF3344] animate-ping'
                      : 'bg-[#FF3344] shadow-[0_0_5px_#FF3344]'
                  }`}
                />
              </div>
              <span className="text-[#FF3344] font-semibold tracking-tight">
                {machineState === 'recording' ? '● RECORDING' : '● NEW RECORDING'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[10px] text-[#E0E0E0]">
            {machineState === 'playing_song' && (
              <span className="text-[#00FF66] animate-pulse">▶ PLAYING</span>
            )}
            {isAuditionPlaying && (
              <span className="text-[#FFB300] animate-pulse">▶ AUDITION</span>
            )}
            {machineState === 'generating' && (
              <span className="text-[#00FF66] animate-pulse">⚡ SYNTH</span>
            )}
            {/* Audio Engine Specs / Studio Status Tag */}
            <div className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#1A2520] border border-[#00FF66]/30 text-[9px] font-mono text-[#00FF66]">
              <span className="w-1 h-1 rounded-full bg-[#00FF66] inline-block animate-pulse" />
              <span>AI-DSP · 48kHz / 24bit</span>
            </div>
          </div>
        </div>

        {/* Screen Central Content: Dynamic Waveform / Matrix / Lyrics */}
        <div className="relative z-10 my-auto py-2 flex flex-col items-center justify-center text-center">
          {/* STATE A: Recording Live Retro Green Glowing Bar Spectrum Array */}
          {machineState === 'recording' && (
            <div className="w-full flex flex-col items-center">
              <RetroGreenSpectrumAnalyzer
                isRecording={true}
                volume={audioVolume}
                frequencyBands={liveFrequencyBands}
                compact={false}
                className="w-full"
              />
            </div>
          )}

          {/* STATE B: Audition Ready (Recorded Waveform Review & Spectrum) */}
          {machineState === 'audition_ready' && (
            <div className="w-full flex flex-col items-center">
              {isAuditionPlaying ? (
                <RetroGreenSpectrumAnalyzer
                  isRecording={false}
                  volume={0.72}
                  compact={true}
                  className="w-full"
                />
              ) : (
                <div className="relative w-full h-14 flex items-center justify-center gap-1">
                  {Array.from({ length: 28 }).map((_, i) => {
                    const staticHeight = Math.abs(Math.sin(i * 0.6)) * 40 + 8;
                    return (
                      <div
                        key={i}
                        style={{ height: `${staticHeight}px` }}
                        className="w-1.5 rounded-full bg-[#00FF66]/80 shadow-[0_0_6px_rgba(0,255,102,0.6)]"
                      />
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* STATE C: Generating Animation */}
          {machineState === 'generating' && (
            <div className="w-full flex flex-col items-center py-2">
              <div className="flex items-center gap-1.5 mb-2">
                <Disc3 className="w-6 h-6 text-[#00FF66] animate-spin-slow" />
                <span className="font-mono text-sm tracking-widest text-[#00FF66]">
                  AI SYNTHESIZING {currentTask?.progressPercent || 45}%
                </span>
              </div>
              <div className="w-48 h-2 bg-[#1A2520] rounded-full overflow-hidden border border-[#00FF66]/30">
                <motion.div
                  className="h-full bg-[#00FF66] shadow-[0_0_10px_#00FF66]"
                  style={{ width: `${currentTask?.progressPercent || 45}%` }}
                />
              </div>
            </div>
          )}

          {/* STATE D: Song Playing with Synchronized Green Pixel Lyrics */}
          {machineState === 'playing_song' && currentPlayingWork && (
            <div className="w-full flex flex-col items-center">
              <div className="text-[11px] text-[#E0E0E0] mb-1 font-mono">
                《{currentPlayingWork.title}》 · {currentPlayingWork.styleName}
              </div>
              {/* Karaoke Lyrics Carousel */}
              <div className="h-14 flex flex-col items-center justify-center px-3">
                <p className="text-sm sm:text-base font-bold pixel-green-glow leading-snug tracking-wider">
                  {currentPlayingWork.lyrics[getActiveLyricIndex()]?.replace(/\[.*?\]\s*/, '') ||
                    '随心哼唱 成为专属乐章'}
                </p>
                <p className="text-[10px] text-[#00FF66]/60 font-mono mt-1">
                  {currentPlayingWork.lyrics[(getActiveLyricIndex() + 1) % currentPlayingWork.lyrics.length]?.replace(
                    /\[.*?\]\s*/,
                    ''
                  )}
                </p>
              </div>
            </div>
          )}

          {/* STATE E: Idle Ambient Dynamic Waveform with Red Playhead Marker */}
          {machineState === 'idle' && (
            <div className="w-full flex flex-col items-center">
              <div className="relative w-full h-16 flex items-center justify-center gap-1">
                {/* Audio Waveform Bars */}
                {Array.from({ length: 30 }).map((_, i) => {
                  const staticFactor = Math.abs(Math.sin(i * 0.45)) * 36 + (i % 3 === 0 ? 12 : 6);
                  return (
                    <motion.div
                      key={i}
                      animate={{
                        height: [staticFactor * 0.8, staticFactor * 1.15, staticFactor * 0.8],
                      }}
                      transition={{
                        repeat: Infinity,
                        duration: 3 + (i % 4) * 0.5,
                        ease: 'easeInOut',
                      }}
                      className="w-1 bg-[#FFFFFF] rounded-full shadow-[0_0_4px_rgba(255,255,255,0.7)]"
                      style={{ height: `${staticFactor}px` }}
                    />
                  );
                })}
                {/* Red Scanning Playhead Needle with Top Dot (As in PS Reference Sketch) */}
                <div className="absolute top-0 bottom-0 left-[62%] w-[1.5px] bg-[#FF2D55] shadow-[0_0_8px_#FF2D55] pointer-events-none">
                  <div className="w-2.5 h-2.5 rounded-full bg-[#FF2D55] -translate-x-[4px] -translate-y-1 shadow-[0_0_6px_#FF2D55]" />
                </div>
              </div>
            </div>
          )}

          {/* GREEN PIXELATED HUMAN-MACHINE DIALOGUE SCREEN TEXT */}
          <div className="mt-2 px-2 min-h-[28px] flex items-center justify-center">
            <motion.p
              key={getDisplayMessage()}
              initial={{ opacity: 0, y: 3 }}
              animate={{ opacity: 1, y: 0 }}
              className="text-xs sm:text-sm font-bold pixel-green-glow tracking-wider leading-tight text-center max-w-[340px]"
            >
              {getDisplayMessage()}
            </motion.p>
          </div>
        </div>

        {/* Display Bottom Row: Green Style Title (e.g. 摇滚) + Large Retro Timecode */}
        <div className="relative z-10 pt-1.5 border-t border-[#00FF66]/20 flex items-end justify-between">
          <div className="flex flex-col text-left">
            <span className="text-sm font-bold text-[#00FF66] tracking-wider drop-shadow-[0_0_5px_rgba(0,255,102,0.6)]">
              {selectedStyle.name}
            </span>
            <span className="text-2xl sm:text-3xl font-mono font-normal tracking-wider text-[#FFFFFF] drop-shadow-[0_0_6px_rgba(255,255,255,0.6)]">
              {formatTimecode()}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {machineState === 'playing_song' && currentPlayingWork && (
              <button
                onClick={() => {
                  haptics.buttonPress();
                  if (onOpenShareModal) onOpenShareModal(currentPlayingWork);
                }}
                className="px-2.5 py-1 rounded-lg bg-[#00FF66] text-[#0A0C0E] font-bold text-[11px] flex items-center gap-1 shadow-[0_0_8px_rgba(0,255,102,0.8)] cursor-pointer hover:bg-white transition-all active:scale-95"
              >
                <Share2 className="w-3 h-3" />
                <span>分享</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 2. MIDDLE HARDWARE SECTION: Battery Pill + Perforated Speaker Grill      */}
      {/* ========================================================================= */}
      <div className="my-2.5 px-0.5 flex items-center gap-2">
        {/* Hardware Progress Capsule with Universal Controller Milled Finish */}
        <div
          id="hardware-battery-pill"
          className="px-2 py-1 rounded-md bg-gradient-to-b from-[#8C9096] to-[#6E7278] text-[#F0F1F3] font-mono text-[10px] font-bold flex items-center gap-1.5 shadow-[0_2px_4px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.45)] shrink-0 border border-[#585B60] select-none"
          title="当前歌曲/录音播放进度百分比"
        >
          {/* Universal Controller Slider Recessed Track */}
          <div className="w-5 h-2.5 rounded-[3px] slider-groove p-[1px] overflow-hidden flex items-center border border-[#2D3035]">
            <div
              className="h-full bg-gradient-to-r from-[#FF9800] to-[#FFC107] rounded-[1.5px] transition-all duration-150 shadow-[0_0_4px_#FFA000]"
              style={{ width: `${getPlaybackPercentage()}%` }}
            />
          </div>
          <span className="tracking-tight text-[#FFFFFF] font-extrabold font-mono min-w-[28px] text-right drop-shadow-xs">
            {getPlaybackPercentage()}%
          </span>
        </div>

        {/* Dense Precision CNC Perforated Speaker Grill Holes */}
        <div
          id="hardware-speaker-grill"
          className="flex-1 py-1.5 px-1.5 rounded-md bg-[#666970] border border-[#505358] shadow-[inset_0_2px_5px_rgba(0,0,0,0.45),0_1px_1px_rgba(255,255,255,0.25)] flex flex-col justify-between gap-[2.5px] overflow-hidden"
          title="立体声扬声器与拾音微孔"
        >
          {[0, 1, 2, 3].map((rowIdx) => {
            const isLeft = rowIdx < 2;
            const level = isLeft ? vuLevels.left : vuLevels.right;
            const totalDots = 38;
            const litCount = Math.floor(level * totalDots);

            return (
              <div key={rowIdx} className="flex items-center justify-between gap-[1.5px] leading-none">
                {Array.from({ length: totalDots }).map((_, dotIdx) => {
                  const isLit = dotIdx < litCount && (isRecording || isSongPlaying || isAuditionPlaying);
                  const ratio = dotIdx / totalDots;

                  let litDotColor = 'bg-[#00FF66] shadow-[0_0_3px_#00FF66]';
                  if (ratio > 0.88) {
                    litDotColor = 'bg-[#FF3344] shadow-[0_0_4px_#FF3344]';
                  } else if (ratio > 0.7) {
                    litDotColor = 'bg-[#FFB300] shadow-[0_0_3px_#FFB300]';
                  }

                  return (
                    <div
                      key={dotIdx}
                      className={`w-[2.5px] h-[2.5px] sm:w-[3px] sm:h-[3px] rounded-full transition-colors duration-75 ${
                        isLit ? litDotColor : 'cnc-micro-hole'
                      }`}
                    />
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 3. UNIFIED MODULAR HARDWARE CONTROL CHASSIS (KNOBS + BUTTONS ZERO GAPS)   */}
      {/* Classic metallic gray hardware chassis matching surrounding panel colors   */}
      {/* ========================================================================= */}
      <div className="w-full rounded-2xl overflow-hidden border-2 border-[#15171A] bg-[#15171A] shadow-[0_12px_28px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.15)] flex flex-col gap-[1.5px]">
        {/* ROW 1: 3 INDUSTRIAL CONTROL KNOBS (TILES 1, 2, 3) */}
        <div className="grid grid-cols-3 gap-[1.5px] bg-[#15171A] relative">
          {/* KNOB 1: STYLE 曲风 */}
          <div
            id="knob-tile-style"
            onClick={handleRotateStyleKnob}
            className="flex flex-col items-center justify-center py-4 px-2 transition-colors cursor-pointer select-none group relative metal-tile-bg hover:metal-tile-hover active:metal-tile-active"
            title="点击手动旋转切换曲风（录音后 AI 自动感知旋转）"
          >
            {/* AI Perception Beacon */}
            {isAiAnalyzingKnobs && (
              <span className="absolute top-2 right-2 flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#00FF66] opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-[#00FF66]" />
              </span>
            )}
            
            {/* Precision Industrial Knob Assembly (matching anniu.jpg reference photo) */}
            <div className="relative w-20 h-20 sm:w-22 sm:h-22 flex items-center justify-center">
              {/* 12 Laser-Etched Dial Index Micro-Dots */}
              {DIAL_INDEX_DOTS.map((dot, idx) => (
                <span
                  key={idx}
                  className="absolute w-[3px] h-[3px] rounded-full bg-[#181A1D] opacity-80 pointer-events-none shadow-[inset_0_1px_1px_rgba(0,0,0,0.8),0_0.5px_0.5px_rgba(255,255,255,0.25)]"
                  style={{
                    transform: `translate(${dot.x}px, ${dot.y}px)`,
                  }}
                />
              ))}

              {/* Machined Cylindrical Brushed Aluminum Knob with Anisotropic Reflection */}
              <div
                className={`relative w-13 h-13 sm:w-14 sm:h-14 rounded-full precision-aluminum-knob border border-white/80 cursor-pointer flex items-center justify-center transition-transform duration-300 ease-out group-hover:scale-102 active:scale-98 ${
                  isAiAnalyzingKnobs ? 'ring-2 ring-[#00FF66]/80 shadow-[0_0_14px_rgba(0,255,102,0.45)]' : ''
                }`}
                style={{
                  transform: `rotate(${getKnobAngle(selectedStyleIndex, MUSIC_STYLES.length)}deg)`,
                }}
              >
                {/* Vermilion Red Lacquered Indicator Dot (matching anniu.jpg) */}
                <div className="absolute top-2 left-1/2 -translate-x-1/2 w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full vermilion-indicator-dot" />
              </div>
            </div>

            {/* Precision Laser-Marked Typography */}
            <span className="mt-2 text-xs font-bold text-[#F0F1F3] tracking-wider truncate max-w-full drop-shadow-xs">
              {selectedStyle.name}
            </span>
            <span className="text-[9px] text-[#A8ACB4] uppercase font-mono font-semibold tracking-widest leading-none mt-0.5">
              {selectedStyle.enName}
            </span>
          </div>

          {/* KNOB 2: MOOD 氛围 */}
          <div
            id="knob-tile-mood"
            onClick={handleRotateMoodKnob}
            className="flex flex-col items-center justify-center py-4 px-2 transition-colors cursor-pointer select-none group relative metal-tile-bg hover:metal-tile-hover active:metal-tile-active"
            title="点击手动旋转切换情绪氛围（录音后 AI 自动感知旋转）"
          >
            {isAiAnalyzingKnobs && (
              <span className="absolute top-2 right-2 flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#00FF66] opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-[#00FF66]" />
              </span>
            )}
            
            {/* Precision Industrial Knob Assembly (matching anniu.jpg reference photo) */}
            <div className="relative w-20 h-20 sm:w-22 sm:h-22 flex items-center justify-center">
              {/* 12 Laser-Etched Dial Index Micro-Dots */}
              {DIAL_INDEX_DOTS.map((dot, idx) => (
                <span
                  key={idx}
                  className="absolute w-[3px] h-[3px] rounded-full bg-[#181A1D] opacity-80 pointer-events-none shadow-[inset_0_1px_1px_rgba(0,0,0,0.8),0_0.5px_0.5px_rgba(255,255,255,0.25)]"
                  style={{
                    transform: `translate(${dot.x}px, ${dot.y}px)`,
                  }}
                />
              ))}

              {/* Machined Cylindrical Brushed Aluminum Knob with Anisotropic Reflection */}
              <div
                className={`relative w-13 h-13 sm:w-14 sm:h-14 rounded-full precision-aluminum-knob border border-white/80 cursor-pointer flex items-center justify-center transition-transform duration-300 ease-out group-hover:scale-102 active:scale-98 ${
                  isAiAnalyzingKnobs ? 'ring-2 ring-[#00FF66]/80 shadow-[0_0_14px_rgba(0,255,102,0.45)]' : ''
                }`}
                style={{
                  transform: `rotate(${getKnobAngle(selectedMoodIndex, MOOD_PRESETS.length)}deg)`,
                }}
              >
                {/* Vermilion Red Lacquered Indicator Dot (matching anniu.jpg) */}
                <div className="absolute top-2 left-1/2 -translate-x-1/2 w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full vermilion-indicator-dot" />
              </div>
            </div>

            {/* Precision Laser-Marked Typography */}
            <span className="mt-2 text-xs font-bold text-[#F0F1F3] tracking-wider truncate max-w-full drop-shadow-xs">
              {selectedMood.name}
            </span>
            <span className="text-[9px] text-[#A8ACB4] uppercase font-mono font-semibold tracking-widest leading-none mt-0.5">
              {selectedMood.enName}
            </span>
          </div>

          {/* KNOB 3: TRACK 配器 */}
          <div
            id="knob-tile-track"
            onClick={handleRotateTrackKnob}
            className="flex flex-col items-center justify-center py-4 px-2 transition-colors cursor-pointer select-none group relative metal-tile-bg hover:metal-tile-hover active:metal-tile-active"
            title="点击手动旋转切换配器编曲（录音后 AI 自动感知旋转）"
          >
            {isAiAnalyzingKnobs && (
              <span className="absolute top-2 right-2 flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#00FF66] opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-[#00FF66]" />
              </span>
            )}
            
            {/* Precision Industrial Knob Assembly (matching anniu.jpg reference photo) */}
            <div className="relative w-20 h-20 sm:w-22 sm:h-22 flex items-center justify-center">
              {/* 12 Laser-Etched Dial Index Micro-Dots */}
              {DIAL_INDEX_DOTS.map((dot, idx) => (
                <span
                  key={idx}
                  className="absolute w-[3px] h-[3px] rounded-full bg-[#181A1D] opacity-80 pointer-events-none shadow-[inset_0_1px_1px_rgba(0,0,0,0.8),0_0.5px_0.5px_rgba(255,255,255,0.25)]"
                  style={{
                    transform: `translate(${dot.x}px, ${dot.y}px)`,
                  }}
                />
              ))}

              {/* Machined Cylindrical Brushed Aluminum Knob with Anisotropic Reflection */}
              <div
                className={`relative w-13 h-13 sm:w-14 sm:h-14 rounded-full precision-aluminum-knob border border-white/80 cursor-pointer flex items-center justify-center transition-transform duration-300 ease-out group-hover:scale-102 active:scale-98 ${
                  isAiAnalyzingKnobs ? 'ring-2 ring-[#00FF66]/80 shadow-[0_0_14px_rgba(0,255,102,0.45)]' : ''
                }`}
                style={{
                  transform: `rotate(${getKnobAngle(selectedTrackIndex, TRACK_PRESETS.length)}deg)`,
                }}
              >
                {/* Vermilion Red Lacquered Indicator Dot (matching anniu.jpg) */}
                <div className="absolute top-2 left-1/2 -translate-x-1/2 w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full vermilion-indicator-dot" />
              </div>
            </div>

            {/* Precision Laser-Marked Typography */}
            <span className="mt-2 text-xs font-bold text-[#F0F1F3] tracking-wider truncate max-w-full drop-shadow-xs">
              {selectedTrack.name}
            </span>
            <span className="text-[9px] text-[#A8ACB4] uppercase font-mono font-semibold tracking-widest leading-none mt-0.5">
              {selectedTrack.enName}
            </span>
          </div>
        </div>

        {/* ROW 2: 3 TACTILE BUTTON BLOCKS (VERTICALLY 100% ALIGNED WITH ROW 1) */}
        <div className="grid grid-cols-3 gap-[1.5px] bg-[#15171A]">
          {/* COLUMN 1: LEFT BUTTON (STOP / PLAY / AUDITION) */}
          <button
            id="btn-hardware-audition-play"
            onClick={handleToggleAudition}
            className="h-28 sm:h-32 metal-tile-bg hover:metal-tile-hover active:metal-tile-active flex flex-col items-center justify-center cursor-pointer transition-colors select-none group"
            title={machineState === 'playing_song' ? '播放/暂停歌曲' : '试听刚刚录制的声音'}
          >
            <div className="w-13 h-13 sm:w-15 sm:h-15 rounded-full bg-gradient-to-b from-[#8E9298] to-[#686C72] tactile-key-raised border border-[#52565C] flex items-center justify-center mb-1 group-active:scale-95 transition-transform">
              {isAuditionPlaying || isSongPlaying ? (
                <Pause className="w-5 h-5 fill-[#FFFFFF] text-[#FFFFFF] drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]" />
              ) : (
                <Play className="w-5 h-5 fill-[#FFFFFF] text-[#FFFFFF] ml-0.5 drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]" />
              )}
            </div>
            <span className="text-[11px] font-bold text-[#F0F1F3] leading-tight drop-shadow-xs">
              {machineState === 'playing_song'
                ? isSongPlaying
                  ? '暂停'
                  : '播放'
                : isAuditionPlaying
                ? '停止'
                : '试听'}
            </span>
            <span className="text-[9px] font-mono text-[#A8ACB4] font-semibold uppercase leading-none">
              {machineState === 'playing_song' ? 'PLAY' : 'AUDITION'}
            </span>
          </button>

          {/* COLUMN 2: CENTER PRIMARY RECORD BUTTON (RED LENS) */}
          <button
            id="btn-hardware-main-rec"
            onMouseDown={() => {
              isPressingRecordRef.current = true;
              handleStartRecording();
            }}
            onMouseUp={() => {
              if (isPressingRecordRef.current) {
                isPressingRecordRef.current = false;
                handleStopRecording();
              }
            }}
            onTouchStart={() => {
              isPressingRecordRef.current = true;
              handleStartRecording();
            }}
            onTouchEnd={() => {
              if (isPressingRecordRef.current) {
                isPressingRecordRef.current = false;
                handleStopRecording();
              }
            }}
            className={`h-28 sm:h-32 transition-colors cursor-pointer select-none flex flex-col items-center justify-center group ${
              isRecording
                ? 'bg-[#E02636] text-white shadow-[inset_0_0_24px_rgba(0,0,0,0.5)]'
                : 'metal-tile-bg hover:metal-tile-hover active:metal-tile-active'
            }`}
            title="按住录音，松开完成"
          >
            <div
              className={`w-14 h-14 sm:w-16 sm:h-16 rounded-full flex items-center justify-center mb-1 group-active:scale-95 transition-transform ${
                isRecording
                  ? 'bg-[#B01424] shadow-[inset_0_4px_8px_rgba(0,0,0,0.6)] border border-[#8C0E1B]'
                  : 'concave-well border border-[#3A3D44]'
              }`}
            >
              {/* Red Raised Tactile Record Dome in Center */}
              <div
                className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center transition-all ${
                  isRecording
                    ? 'bg-white shadow-[0_0_16px_#FFFFFF] animate-pulse'
                    : 'bg-gradient-to-b from-[#FF453A] to-[#D6202A] shadow-[0_4px_8px_rgba(214,32,42,0.6),inset_0_1px_1px_rgba(255,255,255,0.6)] border border-[#B01822]'
                }`}
              >
                {isRecording ? (
                  <Square className="w-3.5 h-3.5 fill-[#FF2D55] text-[#FF2D55]" />
                ) : (
                  <div className="w-3 h-3 rounded-full bg-white/40 shadow-[inset_0_1px_1px_rgba(255,255,255,0.8)]" />
                )}
              </div>
            </div>
            <span
              className={`text-[11px] font-extrabold leading-tight ${
                isRecording ? 'text-white drop-shadow-md' : 'text-[#F0F1F3] drop-shadow-xs'
              }`}
            >
              {isRecording ? '录音中…' : '按住录音'}
            </span>
            <span
              className={`text-[9px] font-mono font-bold leading-none ${
                isRecording ? 'text-white/90' : 'text-[#FF453A] drop-shadow-[0_0_4px_rgba(255,69,58,0.4)]'
              }`}
            >
              REC / HOLD
            </span>
          </button>

          {/* COLUMN 3: RIGHT STACKED BUTTONS (TOP: GENERATE / SYNTH, BOTTOM: RESET / RETAKE) */}
          <div className="h-28 sm:h-32 flex flex-col gap-[1.5px] bg-[#15171A]">
            {/* Top Sub-Button: Generate / AI Synth */}
            <button
              id="btn-hardware-confirm-generate"
              onClick={handleConfirmGenerate}
              disabled={machineState === 'generating'}
              className="flex-1 metal-tile-bg hover:metal-tile-hover active:metal-tile-active flex items-center justify-center gap-2 cursor-pointer transition-colors select-none disabled:opacity-60 group"
              title="确认开始生成歌曲"
            >
              <div className="w-8 h-8 rounded-full concave-well border border-[#3A3D44] flex items-center justify-center group-active:scale-95 transition-transform">
                <Sparkles className="w-4 h-4 text-[#FFA028] drop-shadow-[0_0_3px_#FFA028]" />
              </div>
              <div className="text-left">
                <p className="text-[11px] font-bold text-[#F0F1F3] leading-tight drop-shadow-xs">生成</p>
                <p className="text-[8px] font-mono text-[#00FF66] font-bold leading-none drop-shadow-[0_0_2px_#00FF66]">SYNTH</p>
              </div>
            </button>

            {/* Bottom Sub-Button: Reset / Retake */}
            <button
              id="btn-hardware-reset"
              onClick={handleRetake}
              className="flex-1 metal-tile-bg hover:metal-tile-hover active:metal-tile-active flex items-center justify-center gap-2 cursor-pointer transition-colors select-none text-[#A8ACB4] hover:text-[#FFFFFF] group"
              title="重置录音"
            >
              <div className="w-8 h-8 rounded-full concave-well border border-[#3A3D44] flex items-center justify-center group-active:scale-95 transition-transform">
                <RotateCcw className="w-4 h-4 text-[#C2C6CC]" />
              </div>
              <div className="text-left">
                <p className="text-[11px] font-bold text-[#F0F1F3] leading-tight drop-shadow-xs">重录</p>
                <p className="text-[8px] font-mono text-[#A8ACB4] leading-none">RESET</p>
              </div>
            </button>
          </div>
        </div>
      </div>

      {/* Hidden File Input for uploading local recordings */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const url = URL.createObjectURL(file);
          setRecordedAudioUrl(url);
          setRecordSeconds(10);
          setMachineState('audition_ready');
          triggerKnobHint('本地音频已导入！按左侧【试听】检查，满意后按【生成】');
        }}
        accept="audio/*"
        className="hidden"
      />
    </div>
  );
};
