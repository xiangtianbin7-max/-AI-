import React, { useEffect, useState } from 'react';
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
} from 'lucide-react';
import { appStore } from '../services/store';
import { PageRoute } from '../types';

interface GeneratingPageProps {
  onNavigate: (route: PageRoute) => void;
}

export const GeneratingPage: React.FC<GeneratingPageProps> = ({ onNavigate }) => {
  const currentTask = appStore.getCurrentTask();
  const [funMessageIndex, setFunMessageIndex] = useState(0);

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
        setTimeout(() => {
          onNavigate('song');
        }, 1200);
      }
    });

    if (currentTask && currentTask.status === 'succeeded') {
      setTimeout(() => {
        onNavigate('song');
      }, 800);
    }

    return unsubscribe;
  }, [currentTask, onNavigate]);

  const handleCancel = () => {
    if (currentTask) {
      appStore.cancelOrRetryTask(currentTask.id);
      onNavigate('home');
    }
  };

  const handleRetry = () => {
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
    { key: 'generating', label: '编写编曲与配器…', desc: '合成吉他、贝斯与鼓点声部' },
    { key: 'post_processing', label: '填词与母带混音中…', desc: '智能歌词生成与母带声场均衡' },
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
      <div className="my-auto w-full rounded-3xl overflow-hidden shadow-[0_12px_30px_rgba(0,0,0,0.35)] border-2 border-[#121415] bg-[#0A0C0E] text-[#00FF66] crt-screen p-5 flex flex-col items-center justify-between min-h-[300px]">
        <div className="absolute inset-0 crt-scanlines opacity-40 z-20 pointer-events-none" />

        {/* Screen Status */}
        <div className="w-full relative z-10 flex items-center justify-between text-[11px] font-mono border-b border-[#00FF66]/20 pb-2">
          <span className="text-[#E0E0E0]">● AI CORE: ACTIVE</span>
          <span className="text-[#00FF66] font-bold">{currentTask.progressPercent}%</span>
        </div>

        {/* Center Animated Disc & Pixel Sound Waves */}
        <div className="relative z-10 my-4 flex flex-col items-center">
          <motion.div
            animate={{
              rotate: isSuccess ? 360 : [0, 360],
              scale: isSuccess ? 1.05 : [1, 1.08, 1],
            }}
            transition={{
              rotate: { repeat: Infinity, duration: 8, ease: 'linear' },
              scale: { repeat: Infinity, duration: 2, ease: 'easeInOut' },
            }}
            className="w-24 h-24 rounded-full bg-[#15181A] border-2 border-[#00FF66] shadow-[0_0_15px_rgba(0,255,102,0.4)] flex items-center justify-center relative overflow-hidden"
          >
            {isSuccess ? (
              <CheckCircle2 className="w-10 h-10 text-[#00FF66]" />
            ) : (
              <Disc3 className="w-10 h-10 text-[#00FF66] animate-spin-slow" />
            )}
          </motion.div>

          {/* Glowing Green Progress Bar */}
          <div className="w-56 h-2 bg-[#1A2520] rounded-full overflow-hidden border border-[#00FF66]/40 mt-4">
            <motion.div
              className="h-full bg-[#00FF66] shadow-[0_0_10px_#00FF66]"
              style={{ width: `${currentTask.progressPercent}%` }}
            />
          </div>

          {/* Green Pixel Dialogue Text (Easing Waiting Anxiety) */}
          <div className="mt-4 px-2 text-center min-h-[30px] flex items-center justify-center">
            <motion.p
              key={funMessages[funMessageIndex]}
              initial={{ opacity: 0, y: 3 }}
              animate={{ opacity: 1, y: 0 }}
              className="text-sm font-bold pixel-green-glow tracking-wider"
            >
              {isSuccess ? '🎉 歌曲创作成功！即将播放…' : funMessages[funMessageIndex]}
            </motion.p>
          </div>
        </div>

        {/* Screen Bottom Time remaining */}
        <div className="w-full relative z-10 pt-2 border-t border-[#00FF66]/20 flex items-center justify-between text-[10px] font-mono text-[#00FF66]/70">
          <span>{currentTask.statusMessage}</span>
          <span>EST: 8-12s</span>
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
            onClick={() => onNavigate('song')}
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
              onClick={() => onNavigate('works')}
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
