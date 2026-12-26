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
import { audioEngine, IDEAL_RECORD_MAX_SEC, IDEAL_RECORD_MIN_SEC, MAX_RECORD_SEC, MIN_RECORD_SEC } from '../services/audioEngine';
import { appStore } from '../services/store';
import { analyzeRecording } from '../services/api';
import { haptics } from '../services/haptics';
import { AudioAnalysis, PageRoute, PresetSample, SongWork, UploadRecord } from '../types';
import { RetroGreenSpectrumAnalyzer } from './RetroGreenSpectrumAnalyzer';
import type { MusicChoices } from './MusicChoicesPanel';

interface WorkstationProps {
  musicChoices?: MusicChoices;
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
  musicChoices,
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

  // Stereo VU display: only use measured signal. If a playback path cannot expose
  // analyser data (e.g. a remote HTMLAudio source without WebAudio decoding), show zero
  // instead of inventing professional telemetry.
  useEffect(() => {
    let animId: number;
    const updateVUMeter = () => {
      if (isSongPlaying) {
        const m = audioEngine.getPlaybackAudioMetrics();
        if (m.isPlaying) {
          const leftVal = Math.min(1, Math.max(0, m.bassEnergy * 0.72 + m.midEnergy * 0.28));
          const rightVal = Math.min(1, Math.max(0, m.midEnergy * 0.62 + m.trebleEnergy * 0.38));
          setVuLevels({ left: leftVal, right: rightVal });
        } else {
          setVuLevels({ left: 0, right: 0 });
        }
      } else if (isRecording) {
        const level = Math.min(1, Math.max(0, audioVolume));
        setVuLevels({ left: level, right: level });
      } else {
        // Audition via HTMLAudio is not routed through the analyser in this screen.
        setVuLevels({ left: 0, right: 0 });
      }
      animId = requestAnimationFrame(updateVUMeter);
    };

    animId = requestAnimationFrame(updateVUMeter);
    return () => cancelAnimationFrame(animId);
  }, [isSongPlaying, isAuditionPlaying, isRecording, audioVolume]);

  // AI Knobs Smart Auto-Rotation & Perception State
  const [isAiAnalyzingKnobs, setIsAiAnalyzingKnobs] = useState(false);

  // --- AI SOUND PERCEPTION → KNOB AUTO-MATCH ---
  // 真录音优先使用 Qwen 预分析结果；只有分析失败/预设样例时才使用明确标注的随机或策划预设。
  const triggerAiKnobRandomize = (
    recordingDurationSec = 5,
    reason = '录音内容',
    analysis?: AudioAnalysis | null,
    mode: 'analysis' | 'random' | 'preset' = analysis ? 'analysis' : 'random'
  ) => {
    if (knobSpinIntervalRef.current) {
      clearInterval(knobSpinIntervalRef.current);
      knobSpinIntervalRef.current = null;
    }
    setIsAiAnalyzingKnobs(true);

    const styleFromAnalysis = analysis?.recommendedStyle
      ? MUSIC_STYLES.findIndex((item) => item.id === analysis.recommendedStyle)
      : -1;
    const moodFromAnalysis = analysis?.recommendedMood
      ? MOOD_PRESETS.findIndex((item) => item.id === analysis.recommendedMood)
      : -1;
    const trackFromAnalysis = analysis?.recommendedTrack
      ? TRACK_PRESETS.findIndex((item) => item.id === analysis.recommendedTrack)
      : -1;

    const hasRealRecommendation =
      mode === 'analysis' && styleFromAnalysis >= 0 && moodFromAnalysis >= 0 && trackFromAnalysis >= 0;

    if (hasRealRecommendation) {
      triggerKnobHint('⚡ 已听懂这段声音，正在把三个旋钮转到建议位置…');
    } else if (mode === 'preset') {
      triggerKnobHint(`◉ 正在加载${reason}的推荐搭配…`);
    } else {
      triggerKnobHint('🎲 声音分析暂时没返回，先给你一组随机灵感；三个旋钮都可以自己改');
    }

    const targetStyleIdx =
      styleFromAnalysis >= 0 ? styleFromAnalysis : Math.floor(Math.random() * MUSIC_STYLES.length);
    const targetMoodIdx =
      moodFromAnalysis >= 0 ? moodFromAnalysis : Math.floor(Math.random() * MOOD_PRESETS.length);
    const targetTrackIdx =
      trackFromAnalysis >= 0 ? trackFromAnalysis : Math.floor(Math.random() * TRACK_PRESETS.length);

    let step = 0;
    const totalSteps = 6;
    const stepInterval = window.setInterval(() => {
      step++;
      setSelectedStyleIndex((prev) => (prev + 1) % MUSIC_STYLES.length);
      setSelectedMoodIndex((prev) => (prev + 1) % MOOD_PRESETS.length);
      setSelectedTrackIndex((prev) => (prev + 1) % TRACK_PRESETS.length);
      haptics.knobTick();

      if (step >= totalSteps) {
        clearInterval(stepInterval);
        if (knobSpinIntervalRef.current === stepInterval) knobSpinIntervalRef.current = null;
        setSelectedStyleIndex(targetStyleIdx);
        setSelectedMoodIndex(targetMoodIdx);
        setSelectedTrackIndex(targetTrackIdx);
        setIsAiAnalyzingKnobs(false);
        haptics.buttonPress();

        const targetStyle = MUSIC_STYLES[targetStyleIdx];
        const targetMood = MOOD_PRESETS[targetMoodIdx];
        const targetTrack = TRACK_PRESETS[targetTrackIdx];

        if (hasRealRecommendation) {
          const why = analysis?.recommendationReason ? ` · ${analysis.recommendationReason}` : '';
          triggerKnobHint(
            `✓ AI建议：【${targetStyle.name} · ${targetMood.name} · ${targetTrack.name}】${why}（可自己转旋钮）`
          );
        } else if (mode === 'preset') {
          triggerKnobHint(
            `✓ 灵感预设：【${targetStyle.name} · ${targetMood.name} · ${targetTrack.name}】（可自己转旋钮）`
          );
        } else {
          triggerKnobHint(
            `🎲 随机灵感：【${targetStyle.name} · ${targetMood.name} · ${targetTrack.name}】（可自己转旋钮）`
          );
        }
      }
    }, 140);
    knobSpinIntervalRef.current = stepInterval;
  };
  // Dialogue & CRT Text State
  const [dialogueText, setDialogueText] = useState(IDLE_DIALOGUES[0]);
  const [dialogueIndex, setDialogueIndex] = useState(0);
  const [knobHintText, setKnobHintText] = useState<string | null>(null);
  const knobHintTimerRef = useRef<number | null>(null);

  // Real local clock + UI state
  const [currentTimeStr, setCurrentTimeStr] = useState('04:35 PM');
  const [showInspirationDrawer, setShowInspirationDrawer] = useState(false);

  // Refs
  const recordTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isPressingRecordRef = useRef(false);
  const recordSecondsRef = useRef(0);
  const recordingActiveRef = useRef(false);
  const analysisSeqRef = useRef(0);
  const knobSpinIntervalRef = useRef<number | null>(null);
  const playWorkIdRef = useRef<string | null>(null);

  const selectedStyle = MUSIC_STYLES[selectedStyleIndex];
  const selectedMood = MOOD_PRESETS[selectedMoodIndex];
  const selectedTrack = TRACK_PRESETS[selectedTrackIndex];

  const { count: remainingCount, isTrialAvailable } = appStore.getRemainingGenerations();
  const currentTask = appStore.getCurrentTask();
  const currentPair = currentTask?.id
    ? appStore.getWorks().filter((work) => work.taskId === currentTask.id).slice(0, 2)
    : [];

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
        const work =
          appStore.getWorks().find((w) => w.id === currentTask.resultWorkId) ||
          appStore.getWorks().find((w) => w.taskId === currentTask.id) ||
          appStore.getWorks()[0];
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

  // Recording timer: 5–30s hard bounds, with 8–15s as the recommended sampling window.
  useEffect(() => {
    if (!isRecording) {
      if (recordTimerRef.current) {
        clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      return;
    }

    recordTimerRef.current = window.setInterval(() => {
      const next = recordSecondsRef.current + 1;
      recordSecondsRef.current = next;
      setRecordSeconds(next);
      if (next >= MAX_RECORD_SEC) {
        if (recordTimerRef.current) {
          clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        void handleStopRecording(true);
      }
    }, 1000);

    return () => {
      if (recordTimerRef.current) {
        clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
    };
  }, [isRecording]);

  // --- RECORDING HANDLERS ---
  const handleStartRecording = async () => {
    if (recordingActiveRef.current) return;
    recordingActiveRef.current = true;
    analysisSeqRef.current += 1;
    if (knobSpinIntervalRef.current) {
      clearInterval(knobSpinIntervalRef.current);
      knobSpinIntervalRef.current = null;
    }
    setIsAiAnalyzingKnobs(false);

    haptics.recordStart();
    audioEngine.stopPlayback();
    if (auditionAudioRef.current) auditionAudioRef.current.pause();
    setIsAuditionPlaying(false);
    setIsSongPlaying(false);

    peakVolumeRef.current = 0;
    volumeSumRef.current = 0;
    volumeSamplesCountRef.current = 0;
    setLiveFrequencyBands([]);
    setRecordSeconds(0);
    recordSecondsRef.current = 0;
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
      (bands) => setLiveFrequencyBands(bands)
    );

    if (!started) {
      setDialogueText('[提示] 未检测到麦克风；可使用上方灵感原声，或重新授权麦克风后再试');
    }
  };

  const handleStopRecording = async (auto = false) => {
    if (!recordingActiveRef.current) return;
    recordingActiveRef.current = false;
    haptics.recordStop();
    setIsRecording(false);

    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }

    const result = await audioEngine.stopRecording();
    const sec = result.durationMs / 1000;

    if (!auto && !result.isFallback && sec < MIN_RECORD_SEC) {
      haptics.warning();
      URL.revokeObjectURL(result.url);
      setRecordedAudioUrl(null);
      setRecordSeconds(0);
      recordSecondsRef.current = 0;
      setMachineState('idle');
      triggerKnobHint(
        `太短了（${sec.toFixed(1)} 秒）。请至少录 ${MIN_RECORD_SEC} 秒，最长 ${MAX_RECORD_SEC} 秒`
      );
      return;
    }

    const clampedMs = Math.min(result.durationMs, MAX_RECORD_SEC * 1000);
    const finalSec = Math.max(0, Math.round(clampedMs / 1000));
    setRecordedAudioUrl(result.url);
    setRecordSeconds(finalSec);
    recordSecondsRef.current = finalSec;

    const finalAvgVol = volumeSamplesCountRef.current > 0
      ? volumeSumRef.current / volumeSamplesCountRef.current
      : audioVolume || 0;

    const uploadRecord: UploadRecord = {
      id: 'upload_' + Date.now(),
      userId: appStore.getUser().id,
      objectKey: 'audio_' + Date.now() + (result.blob.type.includes('mp4') ? '.m4a' : '.webm'),
      durationMs: Math.round(clampedMs),
      audioBlobUrl: result.url,
      audioBlob: result.blob,
      mimeType: result.blob.type || 'audio/webm',
      sampleType: result.isFallback ? '麦克风不可用 · 兜底音频' : '自录声音',
      status: 'ready',
      createdAt: new Date().toISOString(),
    };
    appStore.setCurrentUpload(uploadRecord);
    setMachineState('audition_ready');

    if (result.isFallback) {
      triggerAiKnobRandomize(finalSec, '兜底声音', null, 'random');
      triggerKnobHint('未检测到有效麦克风录音；本次仅作为演示灵感，不冒充真实声学分析');
    } else {
      const analysisSeq = ++analysisSeqRef.current;
      setIsAiAnalyzingKnobs(true);
      triggerKnobHint('⚡ 正在听这段声音：嗓音、韵律和内容都会参与推荐…');
      void analyzeRecording({
        audioBlob: result.blob,
        mimeType: result.blob.type || 'audio/webm',
        userId: appStore.getUser().id,
      })
        .then((preview) => {
          if (analysisSeq !== analysisSeqRef.current) return;
          appStore.setCurrentUpload({
            ...uploadRecord,
            analysis: preview.analysis,
            analysisTicket: preview.analysisTicket,
          });
          triggerAiKnobRandomize(finalSec, '自录声音', preview.analysis, 'analysis');
        })
        .catch(() => {
          if (analysisSeq !== analysisSeqRef.current) return;
          triggerAiKnobRandomize(finalSec, '自录声音', null, 'random');
        });
    }

    if (auto && !result.isFallback) {
      triggerKnobHint(`已录到 ${MAX_RECORD_SEC} 秒上限，正在分析声音`);
    }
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
    if (isAiAnalyzingKnobs) {
      haptics.lightTick();
      triggerKnobHint('再等一下，AI 正在听声音并调整三个旋钮…');
      return;
    }
    if (!appStore.getCurrentUpload() && !recordedAudioUrl) {
      haptics.warning();
      triggerKnobHint('请先按下方红色【REC】录入一段声音或哼唱');
      return;
    }
    if (remainingCount <= 0) {
      haptics.warning();
      triggerKnobHint('创作额度不足，正在为您打开额度购买页面...');
      onOpenPayModal?.();
      return;
    }

    haptics.synthTrigger();
    if (auditionAudioRef.current) auditionAudioRef.current.pause();
    setIsAuditionPlaying(false);
    audioEngine.stopPlayback();
    setMachineState('generating');

    const inputDesc = `${selectedStyle.name} · ${selectedMood.name}`;
    const hasMusicChoices = Boolean(musicChoices && (musicChoices.genre || musicChoices.mood || musicChoices.rhythm || musicChoices.instruments.length));
    const chosenStyle = musicChoices?.genre || selectedStyle.sunoTag || selectedStyle.id;
    const result = appStore.startGenerationTask(selectedStyle.id, inputDesc, {
      style: chosenStyle,
      rhythm: musicChoices?.rhythm || undefined,
      instruments: musicChoices?.instruments.length ? musicChoices.instruments.join(', ') : selectedTrack.sunoInstrument,
      structureMood: musicChoices?.mood || selectedMood.sunoMood,
      tags: hasMusicChoices ? [chosenStyle, 'chinese', musicChoices?.mood, musicChoices?.rhythm, ...(musicChoices?.instruments || [])].filter(Boolean).join(', ') : undefined,
      makeInstrumental: selectedTrack.id === 'instrumental',
    });
    if (!result.success) {
      setMachineState('audition_ready');
      triggerKnobHint(result.error === 'INSUFFICIENT_CREDITS' ? '创作次数不足' : '当前已有创作任务，请稍后');
    }
  };

  // --- PLAY GENERATED SONG ---
  const handleToggleSongPlay = () => {
    if (!currentPlayingWork) return;
    haptics.buttonPress();

    if (isSongPlaying) {
      audioEngine.pausePlayback();
      setIsSongPlaying(false);
      return;
    }

    if (playWorkIdRef.current === currentPlayingWork.id && audioEngine.hasPausedPlayback()) {
      audioEngine.resumePlayback();
      setIsSongPlaying(true);
      return;
    }

    playWorkIdRef.current = currentPlayingWork.id;
    setIsSongPlaying(true);
    setPlaybackSeconds(0);
    const durationSec = Math.max(1, Math.round((currentPlayingWork.durationMs || 0) / 1000) || 180);
    audioEngine.playSong(
      {
        audioUrl: currentPlayingWork.audioUrl || undefined,
        styleKey: currentPlayingWork.styleKey || selectedStyle.id,
      },
      durationSec,
      (current) => setPlaybackSeconds(Math.floor(current)),
      () => {
        setIsSongPlaying(false);
        setPlaybackSeconds(0);
      },
      0
    );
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

  // Inspiration preset loading.
  // These cards are direction presets, not fake audio files. The user still needs to record a real sound.
  const handleLoadSample = (sample: PresetSample) => {
    haptics.buttonPress();
    analysisSeqRef.current += 1;
    audioEngine.stopPlayback();
    setShowInspirationDrawer(false);

    const presetAnalysis: AudioAnalysis = {
      audioType: sample.category.includes('自然') ? 'nature' : 'human_voice',
      recommendedStyle: (sample.sampleAudioTone || 'folk') as AudioAnalysis['recommendedStyle'],
      recommendedMood: sample.id === 'sample-cheer' ? 'passionate' : sample.id === 'sample-cat' ? 'healing' : 'joyful',
      recommendedTrack: sample.id === 'sample-rain' ? 'instrumental' : sample.id === 'sample-cat' ? 'piano' : 'band',
    };
    triggerAiKnobRandomize(sample.duration, `灵感「${sample.name}」`, presetAnalysis, 'preset');
    setMachineState(recordedAudioUrl ? 'audition_ready' : 'idle');
    triggerKnobHint(`已加载「${sample.name}」的创作方向。请再录一段真实声音，AI 会结合你的录音重新分析。`);
  };

  // Real timecode only; no fake milliseconds.
  const formatTimecode = () => {
    let sec = 0;
    if (machineState === 'recording') sec = recordSeconds;
    else if (machineState === 'playing_song') sec = playbackSeconds;
    else if (machineState === 'audition_ready') sec = isAuditionPlaying ? playbackSeconds : recordSeconds;
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `00:${m < 10 ? `0${m}` : m}:${s < 10 ? `0${s}` : s}`;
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
        if (recordSeconds < MIN_RECORD_SEC) {
          return `▶ 正在拾取声音… 再录 ${MIN_RECORD_SEC - recordSeconds} 秒就能用了`;
        }
        if (recordSeconds < IDEAL_RECORD_MIN_SEC) {
          return `▶ 已可用 · 再录到 ${IDEAL_RECORD_MIN_SEC} 秒，AI 会听得更充分`;
        }
        if (recordSeconds <= IDEAL_RECORD_MAX_SEC) {
          return `✓ 已经够用了 · ${recordSeconds}s 正在最佳采样区间，可随时松开`;
        }
        return `✓ 采样很充分 · 可继续到 ${MAX_RECORD_SEC}s，或现在松开`;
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

  const songDurationSec = currentPlayingWork?.durationMs
    ? Math.max(1, Math.round(currentPlayingWork.durationMs / 1000))
    : 180;

  // Synchronized Lyrics highlight calculation
  const getActiveLyricIndex = () => {
    if (!currentPlayingWork?.lyrics?.length) return 0;
    const totalLines = currentPlayingWork.lyrics.length;
    const progressRatio = Math.min(1, playbackSeconds / songDurationSec);
    return Math.min(totalLines - 1, Math.floor(progressRatio * totalLines));
  };

  // Calculate Playback / Record / Synthesis Time Percentage (0 - 100%)
  const getPlaybackPercentage = () => {
    if (machineState === 'playing_song') {
      return Math.min(100, Math.floor((playbackSeconds / songDurationSec) * 100));
    }
    if (machineState === 'recording') {
      return Math.min(100, Math.floor((recordSeconds / MAX_RECORD_SEC) * 100));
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
            <span className="drop-shadow-xs">灵感预设</span>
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
              <span className="font-semibold text-[#F0F1F3]">快速加载创作方向</span>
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
                  <p className="text-[10px] text-[#A5ABB4] truncate mt-0.5">{s.tag} · 推荐搭配</p>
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
              <span>AI-DSP · REAL SIGNAL</span>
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
      {/* 2. MIDDLE HARDWARE SECTION: Playback Progress + Perforated Speaker Grill      */}
      {/* ========================================================================= */}
      <div className="my-2.5 px-0.5 flex items-center gap-2">
        {/* Hardware Progress Capsule with Universal Controller Milled Finish */}
        <div
          id="hardware-playback-progress"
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
