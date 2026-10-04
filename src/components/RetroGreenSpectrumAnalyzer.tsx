import React, { useMemo } from 'react';
import { motion } from 'motion/react';

interface RetroGreenSpectrumAnalyzerProps {
  isRecording?: boolean;
  volume?: number;
  frequencyBands?: number[];
  compact?: boolean;
  className?: string;
}

export const RetroGreenSpectrumAnalyzer: React.FC<RetroGreenSpectrumAnalyzerProps> = ({
  isRecording = false,
  volume = 0,
  frequencyBands,
  compact = false,
  className = '',
}) => {
  // 24 or 32 spectrum bands for the retro green LED visualizer
  const barCount = compact ? 20 : 28;
  const segmentsPerBar = compact ? 8 : 10;

  // Compute heights for each band
  const bandValues = useMemo(() => {
    if (frequencyBands && frequencyBands.length > 0) {
      // Map incoming frequency bands to barCount
      return Array.from({ length: barCount }, (_, i) => {
        const srcIdx = Math.floor((i / barCount) * frequencyBands.length);
        const val = frequencyBands[srcIdx] || 0;
        return Math.min(1, Math.max(0.08, val));
      });
    }

    // If volume is present, synthesize responsive audio equalizer bars
    const baseEnergy = Math.max(0.1, volume);
    return Array.from({ length: barCount }, (_, i) => {
      // Create a natural bell/parabolic curve centered in the mid-range
      const centerFactor = 1 - Math.abs((i - barCount / 2) / (barCount / 2)) * 0.45;
      const variation = Math.sin(i * 0.85 + Date.now() * 0.003) * 0.25;
      const height = Math.min(1, Math.max(0.1, baseEnergy * centerFactor + variation));
      return height;
    });
  }, [frequencyBands, volume, barCount]);

  return (
    <div
      className={`relative flex items-end justify-center gap-[3px] px-2 py-1 select-none overflow-hidden ${
        compact ? 'h-14' : 'h-16'
      } ${className}`}
    >
      {/* Background scanline subtle raster */}
      <div className="absolute inset-0 bg-[linear-gradient(rgba(0,255,102,0)_50%,rgba(0,0,0,0.35)_50%)] bg-[length:100%_4px] pointer-events-none opacity-25 z-10" />

      {bandValues.map((val, barIdx) => {
        const activeSegments = Math.round(val * segmentsPerBar);

        return (
          <div
            key={barIdx}
            className="flex-1 flex flex-col-reverse justify-start gap-[2px] h-full max-w-[8px]"
          >
            {Array.from({ length: segmentsPerBar }).map((_, segIdx) => {
              const isActive = segIdx < activeSegments;
              const isPeak = segIdx === activeSegments - 1 && isActive;
              const isTop = segIdx >= segmentsPerBar - 2;

              // Color gradient: phosphor green with amber/yellow at extreme peaks
              let segBg = 'bg-[#0A2612]'; // inactive dark phosphor
              let glowStyle = '';

              if (isActive) {
                if (isTop && isRecording) {
                  segBg = 'bg-[#FFAA00]';
                  glowStyle = 'shadow-[0_0_4px_#FFAA00]';
                } else if (isPeak) {
                  segBg = 'bg-[#55FF99]';
                  glowStyle = 'shadow-[0_0_6px_#00FF66]';
                } else {
                  segBg = 'bg-[#00FF66]';
                  glowStyle = 'shadow-[0_0_3px_rgba(0,255,102,0.6)]';
                }
              }

              return (
                <div
                  key={segIdx}
                  className={`w-full h-[3px] rounded-[1px] transition-all duration-75 ${segBg} ${glowStyle}`}
                />
              );
            })}
          </div>
        );
      })}
    </div>
  );
};
