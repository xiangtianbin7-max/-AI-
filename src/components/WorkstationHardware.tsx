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

interface WorkstationProps {
  onNavigate: (route: PageRoute) => void;
  onOpenShareModal?: (work: SongWork) => void;
  onOpenExportPoster?: () => void;
  onOpenPayModal?: () => void;
}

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
  const [recordedAudioUrl, setRecordedAudioUrl] = useState<string | null>(null);
  const [isAuditionPlaying, setIsAuditionPlaying] = useState(false);
  const auditionAudioRef = useRef<HTMLAudioElement | null>(null);

  // Playback of generated work
  const [currentPlayingWork, setCurrentPlayingWork] = useState<SongWork | null>(null);
  const [playbackSeconds, setPlaybackSeconds] = useState(0);
  const [isSongPlaying, setIsSongPlaying] = useState(false);
  /** 记录"已加载到播放器的作品 id"，用于判断能否**断点续播**（换歌则从头播） */
  const playWorkIdRef = useRef<string | null>(null);

  // Stereo VU Level Meter State (Left / Right Channels: 0.0 to 1.0)
  const [vuLevels, setVuLevels] = useState<{ left: number; right: number }>({ left: 0, right: 0 });

  // Stereo VU Audio Level Meter Realtime Loop
  useEffect(() => {
    let animId: number;
    let last = 0;
    // ⚠️ 原来每帧 setState（新对象）→ 整组件 60fps 重渲染 → 按钮/整屏抖动。
    //    现在节流到 ~12fps，且空闲态用"返回原对象"让 React 直接跳过重渲染。
    const updateVUMeter = (t: number) => {
      if (t - last >= 80) {
        last = t;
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
          // Idle：已归零就不重建对象（避免无谓重渲染）
          setVuLevels((prev) => (prev.left === 0 && prev.right === 0 ? prev : { left: 0, right: 0 }));
        }
      }
      animId = requestAnimationFrame(updateVUMeter);
    };

    animId = requestAnimationFrame(updateVUMeter);
    return () => cancelAnimationFrame(animId);
  }, [isSongPlaying, isAuditionPlaying, isRecording, audioVolume]);

  // AI Knobs Smart Auto-Rotation & Perception State
  const [isAiAnalyzingKnobs, setIsAiAnalyzingKnobs] = useState(false);

  // --- KNOB AUTO-MATCH ---
  // 有真实 Qwen 声音分析时落到推荐组合；分析失败/预设样例时才走“随机灵感”。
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

  // Time & Status simulation
  const [currentTimeStr, setCurrentTimeStr] = useState('04:35 PM');
  const [batteryLevel] = useState(89);
  const [showInspirationDrawer, setShowInspirationDrawer] = useState(false);

  // Refs
  const recordTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isPressingRecordRef = useRef(false);
  /** 已录秒数（用 ref 避免在 setInterval / 回调里读到过期 state） */
  const recordSecondsRef = useRef(0);
  /** 是否处于一次有效录音中，防止重复触发停止 */
  const recordingActiveRef = useRef(false);
  /** 每次录音/导入递增；旧的异步声音分析回来时若序号过期，直接丢弃，避免覆盖新录音。 */
  const analysisSeqRef = useRef(0);
  /** 三旋钮机械转动动画句柄；开始新操作时清掉旧动画。 */
  const knobSpinIntervalRef = useRef<number | null>(null);

  const selectedStyle = MUSIC_STYLES[selectedStyleIndex];
  const selectedMood = MOOD_PRESETS[selectedMoodIndex];
  const selectedTrack = TRACK_PRESETS[selectedTrackIndex];

  const { count: remainingCount, isTrialAvailable } = appStore.getRemainingGenerations();
  const currentTask = appStore.getCurrentTask();
  const currentPair = currentTask?.id
    ? appStore.getWorks().filter((work) => work.taskId === currentTask.id).slice(0, 2)
    : [];
  const activeSideIndex = currentPlayingWork
    ? currentPair.findIndex((work) => work.id === currentPlayingWork.id)
    : -1;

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

  // 录音计时与 5–15s 硬约束的 effect 见文件末尾（依赖 handleStopRecording，需定义在其之后）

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

    // Tactile dual-pulse mechanical latch engagement for REC switch
    haptics.recordStart();

    // Stop any playback
    audioEngine.stopPlayback();
    if (auditionAudioRef.current) {
      auditionAudioRef.current.pause();
    }
    setIsAuditionPlaying(false);
    setIsSongPlaying(false);

    setRecordSeconds(0);
    recordSecondsRef.current = 0;
    setRecordedAudioUrl(null);
    setKnobHintText(null);
    setIsRecording(true);
    setMachineState('recording');

    const started = await audioEngine.startRecording((vol) => {
      setAudioVolume(vol);
    });

    if (!started) {
      setDialogueText('[提示] 未检测到麦克风，本次将使用内置兜底音频，链路仍可完整跑通');
    }
  };

  /** 停止录音；auto=true 表示到了 30 秒上限被自动收尾 */
  const handleStopRecording = async (auto = false) => {
    if (!recordingActiveRef.current) return;
    recordingActiveRef.current = false;

    // Spring release mechanical snap
    haptics.recordStop();

    setIsRecording(false);
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }

    const result = await audioEngine.stopRecording();
    const sec = result.durationMs / 1000;

    // ==== 5–30s 硬约束；8–15s 为最佳采样区间 ====
    if (!auto && !result.isFallback && sec < MIN_RECORD_SEC) {
      haptics.warning();
      URL.revokeObjectURL(result.url);
      setRecordedAudioUrl(null);
      setRecordSeconds(0);
      setMachineState('idle');
      triggerKnobHint(
        `太短了（${sec.toFixed(1)} 秒）。请至少录 ${MIN_RECORD_SEC} 秒，最长 ${MAX_RECORD_SEC} 秒`
      );
      return;
    }

    const clampedMs = Math.min(result.durationMs, MAX_RECORD_SEC * 1000);
    setRecordedAudioUrl(result.url);
    setRecordSeconds(Math.round(clampedMs / 1000));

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
      // 兜底合成音没有必要再花一次声音理解费用；明确按随机灵感处理。
      triggerAiKnobRandomize(Math.round(clampedMs / 1000), '兜底声音', null, 'random');
      triggerKnobHint('未检测到麦克风，已用内置兜底音频代替；本次先给随机灵感');
    } else {
      // 真录音：先让 Qwen 真听，再让三个物理旋钮落到推荐位置。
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
          const enriched: UploadRecord = {
            ...uploadRecord,
            analysis: preview.analysis,
            analysisTicket: preview.analysisTicket,
          };
          appStore.setCurrentUpload(enriched);
          triggerAiKnobRandomize(Math.round(clampedMs / 1000), '自录声音', preview.analysis, 'analysis');
        })
        .catch(() => {
          if (analysisSeq !== analysisSeqRef.current) return;
          triggerAiKnobRandomize(Math.round(clampedMs / 1000), '自录声音', null, 'random');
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
      // 暂停（保留进度），下次按播放继续，而不是回到开头
      audioEngine.pausePlayback();
      setIsAuditionPlaying(false);
      return;
    }

    // 同一段录音且处于暂停态 → 从断点续播
    if (machineState === 'audition_ready' && audioEngine.hasPausedPlayback()) {
      audioEngine.resumePlayback();
      setIsAuditionPlaying(true);
      return;
    }

    setIsAuditionPlaying(true);
    setPlaybackSeconds(0);
    // 播真实的录音 Blob（不再放合成音）
    audioEngine.playAudioUrl(
      recordedAudioUrl,
      (cur) => setPlaybackSeconds(Math.floor(cur)),
      () => {
        setIsAuditionPlaying(false);
        setPlaybackSeconds(0);
      }
    );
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

    // 把面板三个旋钮映射到 SUNO 五维提示词的第 1/4/5 维；其余维度交给后端随机（首次生成的"随机模式"）
    appStore.startGenerationTask(selectedStyle.id, inputDesc, {
      style: selectedStyle.sunoTag || selectedStyle.id,
      instruments: selectedTrack.sunoInstrument,
      structureMood: selectedMood.sunoMood,
      makeInstrumental: selectedTrack.id === 'instrumental',
    });
  };

  const handleSelectSide = (work: SongWork) => {
    if (work.id === currentPlayingWork?.id) return;
    audioEngine.stopPlayback();
    setIsSongPlaying(false);
    setPlaybackSeconds(0);
    playWorkIdRef.current = null;
    setCurrentPlayingWork(work);
    appStore.setCurrentPlayingWork(work);
    haptics.knobTick();
    triggerKnobHint(`${work === currentPair[0] ? 'A面' : 'B面'}已切换 · 同一个声音，另一种音乐答案`);
  };

  // --- PLAY GENERATED SONG ---
  const handleToggleSongPlay = () => {
    if (!currentPlayingWork) return;
    haptics.buttonPress();

    if (isSongPlaying) {
      // 暂停：保留播放位置，下次按播放**断点续播**（不再回到开头）
      audioEngine.pausePlayback();
      setIsSongPlaying(false);
      return;
    }

    // 同一首歌且处于暂停态 → 续播
    if (playWorkIdRef.current === currentPlayingWork.id && audioEngine.hasPausedPlayback()) {
      audioEngine.resumePlayback();
      setIsSongPlaying(true);
      return;
    }

    // 首次播放 / 换了一首歌 → 从头播
    playWorkIdRef.current = currentPlayingWork.id;
    setIsSongPlaying(true);
    setPlaybackSeconds(0);
    // 播真实成歌文件；没有真实音频（演示作品）时才退到合成音
    audioEngine.playSong(
      { audioUrl: currentPlayingWork.audioUrl, styleKey: currentPlayingWork.styleKey || selectedStyle.id },
      Math.round(currentPlayingWork.durationMs / 1000) || 45,
      (current) => {
        setPlaybackSeconds(Math.floor(current));
      },
      () => {
        setIsSongPlaying(false);
        setPlaybackSeconds(0);
        playWorkIdRef.current = null;
      },
      0
    );
  };

  // --- RETAKE / RESET ---
  const handleRetake = () => {
    // Mechanical reset / eject feedback
    haptics.reset();
    analysisSeqRef.current += 1;
    if (knobSpinIntervalRef.current) {
      clearInterval(knobSpinIntervalRef.current);
      knobSpinIntervalRef.current = null;
    }
    setIsAiAnalyzingKnobs(false);

    if (auditionAudioRef.current) auditionAudioRef.current.pause();
    audioEngine.stopPlayback();
    setIsAuditionPlaying(false);
    setIsSongPlaying(false);
    setRecordedAudioUrl(null);
    setRecordSeconds(0);
    setPlaybackSeconds(0);
    playWorkIdRef.current = null;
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
    if (isAiAnalyzingKnobs) {
      haptics.lightTick();
      triggerKnobHint('AI 还在听声音并调整旋钮，马上就好');
      return;
    }
    haptics.knobTick();
    const nextIdx = (selectedStyleIndex + 1) % MUSIC_STYLES.length;
    setSelectedStyleIndex(nextIdx);
    const style = MUSIC_STYLES[nextIdx];
    triggerKnobHint(`【曲风旋钮: ${style.enName}】${style.name} · ${style.description}`);
  };

  const handleRotateMoodKnob = () => {
    if (isAiAnalyzingKnobs) {
      haptics.lightTick();
      triggerKnobHint('AI 还在听声音并调整旋钮，马上就好');
      return;
    }
    haptics.knobTick();
    const nextIdx = (selectedMoodIndex + 1) % MOOD_PRESETS.length;
    setSelectedMoodIndex(nextIdx);
    const mood = MOOD_PRESETS[nextIdx];
    triggerKnobHint(`【情绪旋钮: ${mood.enName}】${mood.name} · ${mood.desc}`);
  };

  const handleRotateTrackKnob = () => {
    if (isAiAnalyzingKnobs) {
      haptics.lightTick();
      triggerKnobHint('AI 还在听声音并调整旋钮，马上就好');
      return;
    }
    haptics.knobTick();
    const nextIdx = (selectedTrackIndex + 1) % TRACK_PRESETS.length;
    setSelectedTrackIndex(nextIdx);
    const track = TRACK_PRESETS[nextIdx];
    triggerKnobHint(`【配器旋钮: ${track.enName}】${track.name} · ${track.desc}`);
  };

  // Preset Sample Loading
  const handleLoadSample = (sample: PresetSample) => {
    haptics.buttonPress();
    analysisSeqRef.current += 1;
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
    // 内置样例使用策划好的风格落点，不冒充“刚刚做了声学分析”。
    const presetAnalysis: AudioAnalysis = {
      audioType: sample.category.includes('自然') ? 'nature' : 'human_voice',
      recommendedStyle: (sample.sampleAudioTone || 'folk') as AudioAnalysis['recommendedStyle'],
      recommendedMood: sample.id === 'sample-cheer' ? 'passionate' : sample.id === 'sample-cat' ? 'healing' : 'joyful',
      recommendedTrack: sample.id === 'sample-rain' ? 'instrumental' : sample.id === 'sample-cat' ? 'piano' : 'band',
    };
    triggerAiKnobRandomize(sample.duration, `原声「${sample.name}」`, presetAnalysis, 'preset');
  };

  // Helper: Format Timecode 00:MM:SS —— 完全由**真实播放秒数**驱动。
  // ⚠️ 不再用 Date.now()%1000 造假毫秒：那是"看起来在动"的假数据，实际和播放不同步，观感是乱跳。
  const formatTimecode = () => {
    let sec = 0;
    if (machineState === 'recording') {
      sec = recordSeconds;
    } else if (machineState === 'playing_song') {
      sec = playbackSeconds;
    } else if (machineState === 'audition_ready') {
      sec = isAuditionPlaying ? playbackSeconds : recordSeconds;
    }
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
          : `● 已录到 ${recordSeconds} 秒 · 试听确认后旋转旋钮定制成歌`;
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

  // 当前作品的真实时长（秒）
  const songDurationSec = currentPlayingWork?.durationMs
    ? Math.max(1, Math.round(currentPlayingWork.durationMs / 1000))
    : 45;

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

  // 录音计时 —— 5–30s 硬约束：8–15s 最佳，到 30s 自动收尾
  useEffect(() => {
    if (isRecording) {
      recordSecondsRef.current = 0;
      setRecordSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        recordSecondsRef.current += 1;
        setRecordSeconds(recordSecondsRef.current);
        if (recordSecondsRef.current >= MAX_RECORD_SEC) {
          triggerKnobHint(`已达 ${MAX_RECORD_SEC} 秒上限，自动完成录制`);
          void handleStopRecording(true);
        }
      }, 1000);
    } else if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    return () => {
      if (recordTimerRef.current) clearInterval(recordTimerRef.current);
    };
  }, [isRecording]);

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
            {isTrialAvailable ? '首作免费' : `余量:${remainingCount}次`}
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
        <div className="absolute inset-0 crt-scanlines opacity-15 z-20 pointer-events-none" />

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
            {/* 只展示真实状态，不伪装固定采样规格 */}
            <div className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#171C19] border border-[#36E978]/20 text-[9px] font-mono text-[#36E978]">
              <span className="w-1 h-1 rounded-full bg-[#36E978] inline-block" />
              <span>{isAiAnalyzingKnobs ? 'AI LISTENING' : 'AI READY'}</span>
            </div>
          </div>
        </div>

        {/* Screen Central Content: Dynamic Waveform / Matrix / Lyrics */}
        <div className="relative z-10 my-auto py-2 flex flex-col items-center justify-center text-center">
          {/* STATE A: Recording or Live Waveform */}
          {machineState === 'recording' && (
            <div className="w-full flex flex-col items-center">
              <div className="relative w-full h-16 flex items-center justify-center gap-1">
                {/* Audio Waveform Bars */}
                {Array.from({ length: 28 }).map((_, i) => {
                  const hFactor = Math.sin(i * 0.4 + Date.now() * 0.005) * 0.5 + 0.5;
                  const barHeight = Math.max(6, Math.min(54, (audioVolume * 60 + hFactor * 30)));
                  return (
                    <motion.div
                      key={i}
                      animate={{ height: barHeight }}
                      transition={{ duration: 0.08 }}
                      className="w-1.5 bg-[#FFFFFF] rounded-full shadow-[0_0_6px_rgba(255,255,255,0.8)]"
                    />
                  );
                })}
                {/* Red Scanning Needle */}
                <motion.div
                  animate={{ left: ['5%', '95%'] }}
                  transition={{ repeat: Infinity, duration: 2, ease: 'linear' }}
                  className="absolute top-0 bottom-0 w-0.5 bg-[#FF3344] shadow-[0_0_8px_#FF3344]"
                >
                  <div className="w-2 h-2 rounded-full bg-[#FF3344] -translate-x-[3px]" />
                </motion.div>
              </div>
            </div>
          )}

          {/* STATE B: Audition Ready (Recorded Waveform Review) */}
          {machineState === 'audition_ready' && (
            <div className="w-full flex flex-col items-center">
              <div className="relative w-full h-14 flex items-center justify-center gap-1">
                {Array.from({ length: 28 }).map((_, i) => {
                  const staticHeight = Math.abs(Math.sin(i * 0.6)) * 40 + 8;
                  return (
                    <div
                      key={i}
                      style={{ height: `${staticHeight}px` }}
                      className={`w-1.5 rounded-full transition-all ${
                        isAuditionPlaying
                          ? 'bg-[#00FF66] shadow-[0_0_6px_rgba(0,255,102,0.8)]'
                          : 'bg-[#E0E0E0]/80'
                      }`}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {/* STATE C: Generating Animation —— 用真实阶段，不制造“精确百分比”焦虑 */}
          {machineState === 'generating' && (
            <div className="w-full flex flex-col items-center py-2">
              <div className="flex items-center gap-2 mb-2">
                <Disc3 className="w-6 h-6 text-[#36E978] animate-spin-slow" />
                <span className="font-mono text-sm tracking-[0.18em] text-[#36E978]">
                  A / B · SYNTHESIZING
                </span>
              </div>
              <div className="flex items-center gap-2 text-[10px] font-mono text-[#AEB6B0]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#36E978]" />
                <span>{currentTask?.statusMessage || '正在把这段声音变成两种音乐答案'}</span>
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

          <div className="flex items-center gap-1.5">
            {machineState === 'playing_song' && currentPair.length > 1 && (
              <div className="flex items-center rounded-md border border-[#36E978]/20 bg-[#101412] p-0.5">
                {currentPair.map((work, index) => (
                  <button
                    key={work.id}
                    onClick={() => handleSelectSide(work)}
                    className={`px-1.5 py-0.5 rounded text-[9px] font-mono transition-colors ${
                      activeSideIndex === index
                        ? 'bg-[#36E978] text-[#0A0C0E]'
                        : 'text-[#AEB6B0] hover:text-white'
                    }`}
                  >
                    {index === 0 ? 'A SIDE' : 'B SIDE'}
                  </button>
                ))}
              </div>
            )}
            {machineState === 'playing_song' && currentPlayingWork && (
              <button
                onClick={() => {
                  haptics.buttonPress();
                  if (onOpenShareModal) onOpenShareModal(currentPlayingWork);
                }}
                className="px-2.5 py-1 rounded-lg bg-[#36E978] text-[#0A0C0E] font-bold text-[11px] flex items-center gap-1 shadow-[0_2px_4px_rgba(0,0,0,0.22)] cursor-pointer hover:bg-[#55EE8A] transition-all active:translate-y-px"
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
          <span className="tracking-tight text-[#FFFFFF] font-extrabold font-mono min-w-[34px] text-right drop-shadow-xs">
            {machineState === 'idle'
              ? 'READY'
              : machineState === 'recording'
                ? `REC ${recordSeconds}s`
                : machineState === 'generating'
                  ? 'SYNTH'
                  : machineState === 'audition_ready' && !isAuditionPlaying
                    ? 'TAKE'
                    : `${getPlaybackPercentage()}%`}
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
                  const active = dotIdx < litCount && (isRecording || isSongPlaying || isAuditionPlaying);
                  return (
                    <div
                      key={dotIdx}
                      className="w-[2.5px] h-[2.5px] sm:w-[3px] sm:h-[3px] rounded-full cnc-micro-hole transition-opacity duration-100"
                      style={{ opacity: active ? 1 : 0.82 }}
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
      {/* Strictly aligned 3-column modular architecture matching reference photo   */}
      {/* ========================================================================= */}
      <div className="w-full rounded-2xl overflow-hidden border-2 border-[#15171A] bg-[#15171A] shadow-[0_12px_28px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.15)] flex flex-col gap-[1.5px]">
        {/* ROW 1: 3 INDUSTRIAL CONTROL KNOBS (TILES 1, 2, 3) */}
        <div className="grid grid-cols-3 gap-[1.5px] bg-[#15171A] relative">
          {/* KNOB 1: STYLE 曲风 */}
          <div
            id="knob-tile-style"
            onClick={handleRotateStyleKnob}
            className={`flex flex-col items-center justify-center py-3.5 px-2 transition-colors cursor-pointer select-none group relative metal-tile-bg hover:metal-tile-hover active:metal-tile-active`}
            title="点击手动旋转切换曲风（录音后 AI 自动感知旋转）"
          >
            {/* AI Perception Badge */}
            {isAiAnalyzingKnobs && (
              <span className="absolute top-1.5 right-1.5 flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#7AA57B] opacity-40" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-[#7AA57B]" />
              </span>
            )}
            {/* Knob Outer Concave Dish Well with Chamfered Rim */}
            <div className={`relative w-16 h-16 sm:w-18 sm:h-18 rounded-full concave-well flex items-center justify-center border border-[#383C42] group-hover:scale-102 transition-transform ${
              isAiAnalyzingKnobs ? 'ring-1 ring-[#75A878]/45' : ''
            }`}>
              {/* One-piece machined aluminum dial */}
              <div className="w-13 h-13 sm:w-15 sm:h-15 rounded-full hardware-knob-dial relative border border-[#666A6E]">
                <div
                  className="absolute inset-0 transition-transform duration-200 ease-out"
                  style={{ transform: `rotate(${getKnobAngle(selectedStyleIndex, MUSIC_STYLES.length)}deg)` }}
                >
                  <span className={`absolute top-1.5 left-1/2 -translate-x-1/2 hardware-knob-indicator ${
                    isAiAnalyzingKnobs ? 'bg-[#75A878]' : ''
                  }`} />
                </div>
              </div>
            </div>
            {/* Label below Knob */}
            <span className="mt-1.5 text-[11px] font-bold text-[#F0F1F3] tracking-tight truncate max-w-full drop-shadow-xs">
              {selectedStyle.name}
            </span>
            <span className="text-[9px] text-[#A8ACB4] uppercase font-mono font-semibold leading-none">
              {selectedStyle.enName}
            </span>
          </div>

          {/* KNOB 2: MOOD 氛围 */}
          <div
            id="knob-tile-mood"
            onClick={handleRotateMoodKnob}
            className={`flex flex-col items-center justify-center py-3.5 px-2 transition-colors cursor-pointer select-none group relative metal-tile-bg hover:metal-tile-hover active:metal-tile-active`}
            title="点击手动旋转切换情绪氛围（录音后 AI 自动感知旋转）"
          >
            {isAiAnalyzingKnobs && (
              <span className="absolute top-1.5 right-1.5 flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#7AA57B] opacity-40" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-[#7AA57B]" />
              </span>
            )}
            <div className={`relative w-16 h-16 sm:w-18 sm:h-18 rounded-full concave-well flex items-center justify-center border border-[#383C42] group-hover:scale-102 transition-transform ${
              isAiAnalyzingKnobs ? 'ring-1 ring-[#75A878]/45' : ''
            }`}>
              <div className="w-13 h-13 sm:w-15 sm:h-15 rounded-full hardware-knob-dial relative border border-[#666A6E]">
                <div
                  className="absolute inset-0 transition-transform duration-200 ease-out"
                  style={{ transform: `rotate(${getKnobAngle(selectedMoodIndex, MOOD_PRESETS.length)}deg)` }}
                >
                  <span className={`absolute top-1.5 left-1/2 -translate-x-1/2 hardware-knob-indicator ${
                    isAiAnalyzingKnobs ? 'bg-[#75A878]' : ''
                  }`} />
                </div>
              </div>
            </div>
            <span className="mt-1.5 text-[11px] font-bold text-[#F0F1F3] tracking-tight truncate max-w-full drop-shadow-xs">
              {selectedMood.name}
            </span>
            <span className="text-[9px] text-[#A8ACB4] uppercase font-mono font-semibold leading-none">
              {selectedMood.enName}
            </span>
          </div>

          {/* KNOB 3: TRACK 配器 */}
          <div
            id="knob-tile-track"
            onClick={handleRotateTrackKnob}
            className={`flex flex-col items-center justify-center py-3.5 px-2 transition-colors cursor-pointer select-none group relative metal-tile-bg hover:metal-tile-hover active:metal-tile-active`}
            title="点击手动旋转切换配器编曲（录音后 AI 自动感知旋转）"
          >
            {isAiAnalyzingKnobs && (
              <span className="absolute top-1.5 right-1.5 flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#7AA57B] opacity-40" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-[#7AA57B]" />
              </span>
            )}
            <div className={`relative w-16 h-16 sm:w-18 sm:h-18 rounded-full concave-well flex items-center justify-center border border-[#383C42] group-hover:scale-102 transition-transform ${
              isAiAnalyzingKnobs ? 'ring-1 ring-[#75A878]/45' : ''
            }`}>
              <div className="w-13 h-13 sm:w-15 sm:h-15 rounded-full hardware-knob-dial relative border border-[#666A6E]">
                <div
                  className="absolute inset-0 transition-transform duration-200 ease-out"
                  style={{ transform: `rotate(${getKnobAngle(selectedTrackIndex, TRACK_PRESETS.length)}deg)` }}
                >
                  <span className={`absolute top-1.5 left-1/2 -translate-x-1/2 hardware-knob-indicator ${
                    isAiAnalyzingKnobs ? 'bg-[#75A878]' : ''
                  }`} />
                </div>
              </div>
            </div>
            <span className="mt-1.5 text-[11px] font-bold text-[#F0F1F3] tracking-tight truncate max-w-full drop-shadow-xs">
              {selectedTrack.name}
            </span>
            <span className="text-[9px] text-[#A8ACB4] uppercase font-mono font-semibold leading-none">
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
            {/* Concave Dish Housing */}
            <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full concave-well border border-[#3A3D44] flex items-center justify-center mb-1 group-active:scale-95 transition-transform">
              <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-gradient-to-b from-[#8E9298] to-[#686C72] tactile-key-raised border border-[#52565C] flex items-center justify-center">
                {isAuditionPlaying || isSongPlaying ? (
                  <Pause className="w-5 h-5 fill-[#FFFFFF] text-[#FFFFFF] drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]" />
                ) : (
                  <Play className="w-5 h-5 fill-[#FFFFFF] text-[#FFFFFF] ml-0.5 drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]" />
                )}
              </div>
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
            className="h-28 sm:h-32 metal-tile-bg hover:metal-tile-hover transition-colors cursor-pointer select-none flex flex-col items-center justify-center group"
            title="按住录音，松开完成"
          >
            {/* Concave Dish Housing */}
            <div
              className={`w-14 h-14 sm:w-16 sm:h-16 rounded-full flex items-center justify-center mb-1 group-active:scale-95 transition-transform ${
                isRecording
                  ? 'bg-[#51555A] shadow-[inset_0_4px_7px_rgba(0,0,0,0.46)] border border-[#3C4044]'
                  : 'concave-well border border-[#3A3D44]'
              }`}
            >
              {/* Red Raised Tactile Record Dome in Center */}
              <div
                className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center transition-all ${
                  isRecording
                    ? 'translate-y-[2px] bg-gradient-to-b from-[#C8332B] to-[#A92325] shadow-[0_1px_2px_rgba(0,0,0,0.35),inset_0_2px_3px_rgba(0,0,0,0.28)] border border-[#8F2022]'
                    : 'bg-gradient-to-b from-[#E86046] to-[#C83A32] shadow-[0_4px_7px_rgba(92,31,26,0.38),inset_0_1px_1px_rgba(255,255,255,0.55)] border border-[#A92D29]'
                }`}
              >
                {isRecording ? (
                  <Square className="w-3 h-3 fill-white text-white" />
                ) : (
                  <div className="w-2.5 h-2.5 rounded-full bg-[#FFB09F]/55 shadow-[inset_0_1px_1px_rgba(255,255,255,0.55)]" />
                )}
              </div>
            </div>
            <span
              className={`text-[11px] font-extrabold leading-tight ${
                'text-[#F0F1F3] drop-shadow-xs'
              }`}
            >
              {isRecording ? '录音中…' : '按住录音'}
            </span>
            <span
              className={`text-[9px] font-mono font-bold leading-none ${
                isRecording ? 'text-[#F07B61]' : 'text-[#D86A53]'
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
              {/* Small Concave Dish */}
              <div className="w-8 h-8 rounded-full concave-well border border-[#3A3D44] flex items-center justify-center group-active:scale-95 transition-transform">
                <Disc3 className="w-4 h-4 text-[#D99A43]" />
              </div>
              <div className="text-left">
                <p className="text-[11px] font-bold text-[#F0F1F3] leading-tight drop-shadow-xs">生成</p>
                <p className="text-[8px] font-mono text-[#BFC6C1] font-bold leading-none">SYNTH</p>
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
          const uploadRecord: UploadRecord = {
            id: 'upload_file_' + Date.now(),
            userId: appStore.getUser().id,
            objectKey: file.name || 'imported-audio',
            durationMs: 10000,
            audioBlobUrl: url,
            audioBlob: file,
            mimeType: file.type || 'audio/webm',
            sampleType: '本地导入声音',
            status: 'ready',
            createdAt: new Date().toISOString(),
          };
          appStore.setCurrentUpload(uploadRecord);
          setMachineState('audition_ready');
          const analysisSeq = ++analysisSeqRef.current;
          setIsAiAnalyzingKnobs(true);
          triggerKnobHint('⚡ 本地音频已导入，正在听声音并调整三个旋钮…');
          void analyzeRecording({ audioBlob: file, mimeType: file.type || 'audio/webm', userId: appStore.getUser().id })
            .then((preview) => {
              if (analysisSeq !== analysisSeqRef.current) return;
              appStore.setCurrentUpload({ ...uploadRecord, analysis: preview.analysis, analysisTicket: preview.analysisTicket });
              triggerAiKnobRandomize(10, '本地导入声音', preview.analysis, 'analysis');
            })
            .catch(() => {
              if (analysisSeq !== analysisSeqRef.current) return;
              triggerAiKnobRandomize(10, '本地导入声音', null, 'random');
            });
        }}
        accept="audio/*"
        className="hidden"
      />
    </div>
  );
};
