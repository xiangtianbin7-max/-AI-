import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import {
  Play,
  Pause,
  RotateCcw,
  Sparkles,
  Wand2,
  Music,
  Check,
  ChevronRight,
  ShieldCheck,
} from 'lucide-react';
import { MUSIC_STYLES } from '../services/musicData';
import { audioEngine } from '../services/audioEngine';
import { appStore } from '../services/store';
import { PageRoute } from '../types';

interface RecordReviewPageProps {
  onNavigate: (route: PageRoute) => void;
  onOpenPayModal: () => void;
}

export const RecordReviewPage: React.FC<RecordReviewPageProps> = ({
  onNavigate,
  onOpenPayModal,
}) => {
  const currentUpload = appStore.getCurrentUpload();
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [selectedStyleId, setSelectedStyleId] = useState<string>('folk');
  const [showStylePicker, setShowStylePicker] = useState<boolean>(false);

  const { count: remainingCount, isTrialAvailable } = appStore.getRemainingGenerations();
  const durationSec = currentUpload ? Math.round(currentUpload.durationMs / 1000) : 6;

  useEffect(() => {
    return () => {
      audioEngine.stopPlayback();
    };
  }, []);

  const handleTogglePlay = () => {
    if (isPlayingAudio) {
      audioEngine.stopPlayback();
      setIsPlayingAudio(false);
      return;
    }

    setIsPlayingAudio(true);

    // ✅ 播真实录音（此前这里错放了合成音，是明确的 UX bug）
    if (currentUpload?.audioBlobUrl) {
      audioEngine.playAudioUrl(currentUpload.audioBlobUrl, undefined, () => setIsPlayingAudio(false));
      return;
    }

    // 没有真实录音（如内置灵感样例）才退回合成预览
    audioEngine.playSong(
      selectedStyleId,
      durationSec,
      undefined,
      () => setIsPlayingAudio(false)
    );
  };

  const handleStartGenerate = () => {
    audioEngine.stopPlayback();

    // Check credits
    if (remainingCount <= 0 && !isTrialAvailable) {
      onOpenPayModal();
      return;
    }

    const desc = currentUpload?.sampleType || `自录声音 · ${durationSec}秒`;
    // 曲风来自用户选择，其余四维（节奏/配器/结构情绪）留给后端随机 → 首次生成的"随机模式"
    const result = appStore.startGenerationTask(selectedStyleId, desc, {
      style: selectedStyleId,
      vocalGender: undefined,
    });

    if (result.success) {
      onNavigate('generating');
    } else if (result.error === 'INSUFFICIENT_CREDITS') {
      onOpenPayModal();
    }
  };

  const selectedStyle = MUSIC_STYLES.find((s) => s.id === selectedStyleId) || MUSIC_STYLES[0];

  return (
    <div className="flex-1 flex flex-col justify-between p-5 pb-8">
      {/* Top Header Card */}
      <div className="text-center pt-2">
        <span className="text-xs font-semibold text-[#00B894] bg-white px-3 py-1 rounded-full border border-[#EEECE6] shadow-2xs">
          声音录制完成
        </span>
        <h2 className="text-xl font-light text-[#2D3436] mt-2 tracking-tight">
          确认您的<span className="font-semibold text-[#1A1A1A]">声音片段</span>
        </h2>
        <p className="text-xs text-[#636E72] mt-1">听听刚才录下的声音，确认无误即可生成完整歌曲</p>
      </div>

      {/* Audio Waveform & Player Box */}
      <div className="my-auto bg-white rounded-3xl p-6 border border-[#EEECE6] shadow-[0_20px_50px_rgba(0,0,0,0.02)] flex flex-col items-center">
        {/* Animated Waveform Bars */}
        <div className="w-full h-20 flex items-center justify-center gap-1.5 px-4 mb-4">
          {Array.from({ length: 24 }).map((_, i) => {
            const height = isPlayingAudio
              ? 16 + Math.sin(i * 0.8 + Date.now() * 0.005) * 28 + Math.random() * 20
              : 12 + Math.sin(i * 0.5) * 16;
            return (
              <motion.div
                key={i}
                animate={{ height: isPlayingAudio ? [16, height, 20] : 16 }}
                transition={{ repeat: Infinity, duration: 0.4 + (i % 4) * 0.1 }}
                className={`w-1.5 rounded-full transition-colors ${
                  isPlayingAudio ? 'bg-[#1A1A1A]' : 'bg-[#E0DED7]'
                }`}
                style={{ height: `${height}px` }}
              />
            );
          })}
        </div>

        {/* Audio Duration & Controls */}
        <div className="flex items-center gap-3">
          <button
            id="btn-rerecord"
            onClick={() => onNavigate('home')}
            className="flex items-center gap-1 px-4 py-2 rounded-2xl bg-[#F0EFEC] hover:bg-[#E0DED7] text-[#2D3436] text-xs font-medium transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>重录一段</span>
          </button>

          <button
            id="btn-play-preview"
            onClick={handleTogglePlay}
            className="flex items-center gap-1.5 px-5 py-2 rounded-2xl bg-[#1A1A1A] hover:bg-black text-white text-xs font-medium shadow-sm transition-transform active:scale-95 cursor-pointer"
          >
            {isPlayingAudio ? (
              <>
                <Pause className="w-3.5 h-3.5" />
                <span>暂停试听</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                <span>试听录音 ({durationSec}s)</span>
              </>
            )}
          </button>
        </div>

        {/* Optional Style Selector Card */}
        <div className="w-full mt-6 pt-5 border-t border-[#F0EFEA]">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-semibold text-[#2D3436] flex items-center gap-1">
              <Music className="w-3.5 h-3.5 text-[#00B894]" />
              期望曲风
            </span>
            <button
              onClick={() => setShowStylePicker(!showStylePicker)}
              className="text-xs text-[#1A1A1A] font-medium flex items-center"
            >
              <span>{selectedStyle.name}</span>
              <ChevronRight className="w-3.5 h-3.5 text-[#B2BEC3]" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {MUSIC_STYLES.map((style) => {
              const isSelected = selectedStyleId === style.id;
              return (
                <button
                  key={style.id}
                  onClick={() => setSelectedStyleId(style.id)}
                  className={`p-3 rounded-2xl text-left border transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-[#FDFCFB] border-[#1A1A1A] text-[#1A1A1A] shadow-xs'
                      : 'bg-[#FDFCFB] border-[#F0EFEA] text-[#636E72] hover:border-[#E0DED7]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-xs text-[#2D3436]">{style.name}</span>
                    {isSelected && <Check className="w-3.5 h-3.5 text-[#00B894]" />}
                  </div>
                  <p className="text-[10px] text-[#636E72] truncate mt-0.5">{style.description}</p>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Bottom Conversion Action Area */}
      <div className="space-y-2.5">
        {/* Main "Turn into Song" Button */}
        <button
          id="btn-turn-into-song"
          onClick={handleStartGenerate}
          className="w-full py-4 px-6 rounded-2xl bg-[#1A1A1A] hover:bg-black active:scale-[0.98] text-white font-medium text-base shadow-[0_15px_35px_rgba(0,0,0,0.12)] transition-all flex items-center justify-center gap-2 cursor-pointer"
        >
          <Wand2 className="w-5 h-5 text-[#00B894] animate-pulse" />
          <span>把它变成歌</span>
        </button>

        {/* Quota & Cost Disclaimer Badge */}
        <div className="flex items-center justify-center gap-2 text-xs">
          {isTrialAvailable ? (
            <span className="px-3 py-1 rounded-full bg-[#F0EFEC] text-[#636E72] font-medium border border-[#EEECE6] flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-[#00B894]" />
              本次生成完全免费 (新人首单专享)
            </span>
          ) : (
            <span className="px-3 py-1 rounded-full bg-[#F0EFEC] text-[#636E72] font-medium flex items-center gap-1 border border-[#EEECE6]">
              <span>将消耗 1 次创作额度 (剩余 {remainingCount} 次)</span>
            </span>
          )}
        </div>

        <p className="text-[11px] text-[#B2BEC3] text-center flex items-center justify-center gap-1">
          <ShieldCheck className="w-3.5 h-3.5 text-[#00B894]" />
          如遇技术故障或生成不满意，额度自动原路返还
        </p>
      </div>
    </div>
  );
};
