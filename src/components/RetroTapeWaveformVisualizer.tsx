import React, { useRef, useEffect, useState } from 'react';
import { Play, Pause, Disc, Radio, Sliders, Activity } from 'lucide-react';
import { audioEngine } from '../services/audioEngine';
import { haptics } from '../services/haptics';

interface RetroTapeWaveformVisualizerProps {
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  onTogglePlay: () => void;
  styleName?: string;
  songTitle?: string;
}

export const RetroTapeWaveformVisualizer: React.FC<RetroTapeWaveformVisualizerProps> = ({
  isPlaying,
  currentTime,
  duration,
  onTogglePlay,
  styleName = '流行',
  songTitle = '专属歌曲',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const animFrameIdRef = useRef<number | null>(null);

  // Mode: 'tape_waveform' (磁带转动+波形震动) vs 'oscilloscope' (示波器全波形)
  const [displayMode, setDisplayMode] = useState<'tape_waveform' | 'oscilloscope'>('tape_waveform');

  // Mechanical rotation angle of the reels
  const reelAngleRef = useRef(0);
  const wavePhaseRef = useRef(0);

  // Smooth beat pulse tracking (0 to 1) with instant rise and exponential decay
  const beatPulseRef = useRef(0);
  const shockwaveRadiusRef = useRef(0);

  // Peak hold meters for 24-band visualizer
  const peakLevelsRef = useRef<number[]>(new Array(24).fill(0));
  // Real logarithmic 24-band frequency ballistics & gravity peak hold
  const currentLevelsRef = useRef<number[]>(new Array(24).fill(0));
  const peakHoldPositionsRef = useRef<number[]>(new Array(24).fill(0));
  const peakHoldTimersRef = useRef<number[]>(new Array(24).fill(0));
  const peakHoldVelocitiesRef = useRef<number[]>(new Array(24).fill(0));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Handle high DPI
    const dpr = window.devicePixelRatio || 1;
    const updateCanvasSize = () => {
      if (!containerRef.current || !canvas) return;
      const rect = containerRef.current.getBoundingClientRect();
      canvas.width = rect.width * dpr;
      canvas.height = rect.height * dpr;
      ctx.scale(dpr, dpr);
    };

    updateCanvasSize();
    window.addEventListener('resize', updateCanvasSize);

    // Animation loop
    const render = () => {
      if (!canvas || !containerRef.current) return;
      const width = containerRef.current.clientWidth;
      const height = containerRef.current.clientHeight;

      // 1. Fetch real-time audio metrics from Web Audio API
      const metrics = audioEngine.getPlaybackAudioMetrics();

      // 2. Real Beat & Transient Onset Detection Algorithm (Spectral Flux + Sub-bass kick)
      if (metrics.isPlaying) {
        if (metrics.isKickPulse) {
          beatPulseRef.current = Math.max(
            beatPulseRef.current,
            Math.min(1, metrics.bassEnergy * 1.5 + metrics.spectralFlux * 0.75 + 0.25)
          );
          shockwaveRadiusRef.current = 1.0;
        } else {
          beatPulseRef.current = Math.max(
            beatPulseRef.current,
            metrics.beatEnergy * 0.95
          );
        }
      } else if (isPlaying) {
        // Fallback synthetic 4/4 downbeat pulse
        const beatCycle = (currentTime * 2.2) % 1;
        const kickSynth = Math.exp(-beatCycle * 7.5);
        if (kickSynth > 0.65) {
          beatPulseRef.current = Math.max(beatPulseRef.current, kickSynth);
          shockwaveRadiusRef.current = Math.max(shockwaveRadiusRef.current, 0.9);
        }
      } else {
        beatPulseRef.current = 0;
      }

      // Smooth exponential decay
      beatPulseRef.current *= 0.88;
      const pulse = Math.min(1, Math.max(0, beatPulseRef.current));
      shockwaveRadiusRef.current *= 0.91;
      const shockwave = Math.max(0, shockwaveRadiusRef.current);

      // 3. Update rotation & wave speed
      if (isPlaying) {
        // Reel rotation accelerates slightly with beat pulse for realism
        reelAngleRef.current += 0.05 + pulse * 0.035;
        wavePhaseRef.current += 0.08 + pulse * 0.04;
      } else {
        // Very slow ambient crawl
        wavePhaseRef.current += 0.015;
      }

      ctx.clearRect(0, 0, width, height);

      // 4. Draw outer chassis / tape shell
      drawCassetteChassis(ctx, width, height, pulse);

      // 5. Draw Reel-to-Reel Tape Deck or Oscilloscope
      if (displayMode === 'tape_waveform') {
        drawTapeReels(ctx, width, height, pulse);
        drawWaveformVibration(ctx, width, height, 0.70, 0.94, pulse, metrics);
      } else {
        drawPureOscilloscope(ctx, width, height, pulse, shockwave, metrics);
      }

      animFrameIdRef.current = requestAnimationFrame(render);
    };

    render();

    return () => {
      window.removeEventListener('resize', updateCanvasSize);
      if (animFrameIdRef.current) {
        cancelAnimationFrame(animFrameIdRef.current);
      }
    };
  }, [isPlaying, displayMode, currentTime, duration]);

  // --- DRAWING HELPER FUNCTIONS ---

  // Outer casing of vintage studio recorder
  const drawCassetteChassis = (
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    pulse: number
  ) => {
    const radius = 18;
    ctx.save();

    // Drop shadow with slight beat pulse expansion
    ctx.shadowColor = 'rgba(0, 0, 0, 0.16)';
    ctx.shadowBlur = 14 + pulse * 6;
    ctx.shadowOffsetY = 6;

    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, radius);
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#1E2226');
    grad.addColorStop(0.5, '#15181B');
    grad.addColorStop(1, '#101214');
    ctx.fillStyle = grad;
    ctx.fill();

    // Inner subtle metallic chamfer
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 1;
    ctx.strokeStyle = pulse > 0.45 ? '#485460' : '#32383E';
    ctx.stroke();

    // Four corner chassis hex screws
    const screwMargin = 10;
    const screwPositions = [
      [screwMargin, screwMargin],
      [w - screwMargin, screwMargin],
      [screwMargin, h - screwMargin],
      [w - screwMargin, h - screwMargin],
    ];

    screwPositions.forEach(([sx, sy]) => {
      ctx.beginPath();
      ctx.arc(sx, sy, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#262A2E';
      ctx.fill();
      ctx.strokeStyle = '#434B52';
      ctx.lineWidth = 0.8;
      ctx.stroke();
      // Screw slot
      ctx.beginPath();
      ctx.moveTo(sx - 1.8, sy - 1.8);
      ctx.lineTo(sx + 1.8, sy + 1.8);
      ctx.strokeStyle = '#14171A';
      ctx.stroke();
    });

    ctx.restore();
  };

  // Tape reels spinning and magnetic tape ribbon with dynamic pulse reaction
  const drawTapeReels = (
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    pulse: number
  ) => {
    const progress = Math.min(1, Math.max(0, duration > 0 ? currentTime / duration : 0));

    // Transparent window area for cassette
    const winX = w * 0.12;
    const winY = h * 0.10;
    const winW = w * 0.76;
    const winH = h * 0.58;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(winX, winY, winW, winH, 12);

    // Dynamic backlight glow on strong beats
    const winBg = ctx.createLinearGradient(winX, winY, winX, winY + winH);
    if (pulse > 0.4) {
      winBg.addColorStop(0, 'rgba(12, 28, 22, 0.95)');
      winBg.addColorStop(0.5, 'rgba(10, 16, 14, 0.90)');
      winBg.addColorStop(1, 'rgba(6, 10, 8, 0.96)');
    } else {
      winBg.addColorStop(0, 'rgba(14, 16, 18, 0.90)');
      winBg.addColorStop(1, 'rgba(8, 10, 12, 0.92)');
    }
    ctx.fillStyle = winBg;
    ctx.fill();

    // Window border with subtle glow on beat pulse
    ctx.strokeStyle = pulse > 0.5 ? '#00B894' : '#282E34';
    ctx.lineWidth = pulse > 0.5 ? 1.5 : 1;
    ctx.stroke();

    // Tape centers
    const leftX = w * 0.33;
    const rightX = w * 0.67;
    const reelY = winY + winH * 0.46;

    // Spool radii based on song progress
    const maxTapeR = Math.min(w * 0.14, 34);
    const minTapeR = 14;
    const leftTapeR = minTapeR + (maxTapeR - minTapeR) * (1 - progress);
    const rightTapeR = minTapeR + (maxTapeR - minTapeR) * progress;

    // 1. Draw Wound Magnetic Tape Pack
    ctx.beginPath();
    ctx.arc(leftX, reelY, leftTapeR, 0, Math.PI * 2);
    const leftGrad = ctx.createRadialGradient(leftX, reelY, minTapeR, leftX, reelY, leftTapeR);
    leftGrad.addColorStop(0, '#3A2618');
    leftGrad.addColorStop(0.8, '#261810');
    leftGrad.addColorStop(1, '#1A0E08');
    ctx.fillStyle = leftGrad;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(rightX, reelY, rightTapeR, 0, Math.PI * 2);
    const rightGrad = ctx.createRadialGradient(rightX, reelY, minTapeR, rightX, reelY, rightTapeR);
    rightGrad.addColorStop(0, '#3A2618');
    rightGrad.addColorStop(0.8, '#261810');
    rightGrad.addColorStop(1, '#1A0E08');
    ctx.fillStyle = rightGrad;
    ctx.fill();

    // 2. Draw Magnetic Tape Ribbon Threading (Vibrates with beat pulse)
    const tapeBottomY = reelY + maxTapeR * 0.82;
    ctx.beginPath();
    const flutter = isPlaying
      ? Math.sin(wavePhaseRef.current * 4) * (0.8 + pulse * 2.2)
      : 0;
    ctx.moveTo(leftX - leftTapeR * 0.4, tapeBottomY + flutter);
    ctx.lineTo(w * 0.5, tapeBottomY + 3 + flutter);
    ctx.lineTo(rightX + rightTapeR * 0.4, tapeBottomY + flutter);
    ctx.lineWidth = 3 + pulse * 1.2;
    ctx.strokeStyle = pulse > 0.45 ? '#4A2A1A' : '#2B1A12';
    ctx.stroke();

    // 3. Central Tape Head with Pulse Indicator LED
    const headX = w * 0.5;
    const headY = tapeBottomY + 2;
    ctx.beginPath();
    ctx.roundRect(headX - 12, headY - 4, 24, 8, 3);
    const headGrad = ctx.createLinearGradient(headX - 12, headY, headX + 12, headY);
    headGrad.addColorStop(0, '#C8B282');
    headGrad.addColorStop(0.5, '#F0DEC0');
    headGrad.addColorStop(1, '#968050');
    ctx.fillStyle = headGrad;
    ctx.fill();
    ctx.strokeStyle = '#4A3D24';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // Central Beat Flash LED on tape head
    ctx.beginPath();
    ctx.arc(headX, headY, 2.2 + pulse * 1.5, 0, Math.PI * 2);
    if (isPlaying) {
      ctx.fillStyle = pulse > 0.45 ? '#FF2D55' : '#00FF88';
      ctx.shadowColor = pulse > 0.45 ? '#FF2D55' : '#00FF88';
      ctx.shadowBlur = 6 + pulse * 14;
    } else {
      ctx.fillStyle = '#636E72';
      ctx.shadowBlur = 0;
    }
    ctx.fill();
    ctx.shadowBlur = 0;

    // 4. Draw Rotating Spools
    drawSingleReel(ctx, leftX, reelY, leftTapeR, reelAngleRef.current);
    drawSingleReel(ctx, rightX, reelY, rightTapeR, reelAngleRef.current * 1.05);

    // 5. Tape Status Label & Mechanical Counter
    ctx.font = 'bold 8px monospace';
    ctx.fillStyle = pulse > 0.5 ? '#00FF88' : '#636E72';
    ctx.textAlign = 'center';
    ctx.fillText('STUDIO MASTER REEL · 48kHz', w * 0.5, winY + 13);

    // Mechanical 3-digit counter
    const counterBoxW = 34;
    const counterBoxH = 13;
    const counterX = w * 0.5 - counterBoxW / 2;
    const counterY = winY + winH * 0.22;

    ctx.fillStyle = '#0B0D0E';
    ctx.beginPath();
    ctx.roundRect(counterX, counterY, counterBoxW, counterBoxH, 3);
    ctx.fill();
    ctx.strokeStyle = '#2D3436';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    const curSec = Math.floor(currentTime);
    const counterText = `${curSec < 10 ? '00' : curSec < 100 ? '0' : ''}${curSec}`;
    ctx.font = 'bold 9px monospace';
    ctx.fillStyle = isPlaying
      ? (pulse > 0.5 ? '#FFFFFF' : '#00FF88')
      : '#F59E0B';
    ctx.fillText(counterText, w * 0.5, counterY + 9.5);

    ctx.restore();
  };

  // Helper to draw single rotating 3-spoke reel
  const drawSingleReel = (
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    _packRadius: number,
    angle: number
  ) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    // Center white plastic core
    const coreR = 12;
    ctx.beginPath();
    ctx.arc(0, 0, coreR, 0, Math.PI * 2);
    ctx.fillStyle = '#F5F5F0';
    ctx.fill();
    ctx.strokeStyle = '#D1D5DB';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Center spindle hole
    ctx.beginPath();
    ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#111315';
    ctx.fill();

    // 6 Drive Teeth
    for (let i = 0; i < 6; i++) {
      const toothAngle = (i * Math.PI) / 3;
      ctx.save();
      ctx.rotate(toothAngle);
      ctx.beginPath();
      ctx.rect(3.5, -1.2, 3, 2.4);
      ctx.fillStyle = '#E5E7EB';
      ctx.fill();
      ctx.restore();
    }

    // 3 Triangular cutouts on spool
    for (let i = 0; i < 3; i++) {
      const spokeAngle = (i * Math.PI * 2) / 3;
      ctx.save();
      ctx.rotate(spokeAngle);
      ctx.beginPath();
      ctx.arc(0, -coreR * 1.5, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  };

  // Real logarithmic frequency band grouping algorithm (Bark / Mel scale)
  const getLogFrequencyBands = (data: Uint8Array, numBands = 24): number[] => {
    const bands = new Array(numBands).fill(0);
    const totalBins = data.length;
    if (totalBins === 0) return bands;

    for (let b = 0; b < numBands; b++) {
      // Exponential distribution factor from ~20Hz to ~16,000Hz
      const t0 = Math.pow(b / numBands, 2.3);
      const t1 = Math.pow((b + 1) / numBands, 2.3);

      const startBin = Math.min(totalBins - 1, Math.floor(t0 * totalBins));
      const endBin = Math.min(totalBins, Math.max(startBin + 1, Math.floor(t1 * totalBins)));

      let sum = 0;
      for (let k = startBin; k < endBin; k++) {
        sum += data[k];
      }
      const avg = sum / ((endBin - startBin) * 255 || 1);

      // Acoustic equal-loudness weighting across frequency bands
      let weight = 1.0;
      if (b < 4) {
        weight = 1.45; // Sub-bass punch (kick drum fundamental)
      } else if (b < 8) {
        weight = 1.30; // Bass punch & warmth
      } else if (b < 16) {
        weight = 1.15; // Midrange musical presence
      } else {
        weight = 1.0 + (b - 16) * 0.08; // High treble air compensation
      }

      bands[b] = Math.min(1.0, avg * weight);
    }
    return bands;
  };

  // Real-time audio waveform / spectrum analyzer across bottom of cassette with dynamic pulse & color shift
  const drawWaveformVibration = (
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    startYRatio: number,
    endYRatio: number,
    pulse: number,
    metrics: ReturnType<typeof audioEngine.getPlaybackAudioMetrics>
  ) => {
    const startY = h * startYRatio;
    const endY = h * endYRatio;
    const barAreaH = endY - startY;
    const barAreaY = startY;

    ctx.save();

    // Background panel for analyzer with CRT phosphor glow
    ctx.beginPath();
    ctx.roundRect(w * 0.08, barAreaY - 2, w * 0.84, barAreaH + 4, 8);
    ctx.fillStyle = pulse > 0.45 ? 'rgba(8, 24, 16, 0.96)' : 'rgba(6, 15, 10, 0.92)';
    ctx.fill();
    ctx.strokeStyle = pulse > 0.45 ? '#00FF88' : '#103822';
    ctx.lineWidth = pulse > 0.45 ? 1.5 : 1;
    ctx.stroke();

    // CRT grid lines
    ctx.strokeStyle = 'rgba(0, 255, 136, 0.08)';
    ctx.lineWidth = 0.5;
    for (let y = barAreaY + 3; y < barAreaY + barAreaH; y += 6) {
      ctx.beginPath();
      ctx.moveTo(w * 0.09, y);
      ctx.lineTo(w * 0.91, y);
      ctx.stroke();
    }

    // Draw 24 Spectrum Equalizer Columns with Real Logarithmic Frequency Data
    const numBars = 24;
    const barW = (w * 0.78) / numBars - 2.5;
    const startX = w * 0.11;

    const logBands = metrics.frequencyData.length > 0
      ? getLogFrequencyBands(metrics.frequencyData, numBars)
      : new Array(numBars).fill(0);

    const wavePoints: { x: number; y: number }[] = [];

    for (let i = 0; i < numBars; i++) {
      const bx = startX + i * (barW + 2.5);

      let targetAmp = 0;
      if (metrics.isPlaying && metrics.frequencyData.length > 0) {
        // True acoustic FFT frequency response
        const rawBand = logBands[i];
        const transientBoost = i < 8 ? (metrics.isKickPulse ? 1.35 : 1.0) : 1.0;
        targetAmp = Math.min(1, Math.max(0.08, rawBand * transientBoost));
      } else if (isPlaying) {
        // High-precision synthetic acoustic Fourier model synchronized to 4/4 meter
        const beatCycle = (currentTime * 2.2) % 1;
        const kickPunch = Math.exp(-beatCycle * 7.5);
        const snarePop = Math.exp(-((currentTime * 2.2 + 0.5) % 1) * 8.0);
        const hihatTick = Math.sin(currentTime * 17.6 + i * 0.4) > 0.85 ? 0.35 : 0.05;

        let synthBand = 0;
        if (i < 6) {
          synthBand = kickPunch * 0.85 + Math.sin(wavePhaseRef.current * 1.5 + i * 0.3) * 0.2;
        } else if (i < 16) {
          synthBand = snarePop * 0.65 + Math.abs(Math.sin(wavePhaseRef.current * 2.8 + i * 0.2)) * 0.35;
        } else {
          synthBand = hihatTick + Math.abs(Math.cos(wavePhaseRef.current * 4.2 + i * 0.5)) * 0.25;
        }
        targetAmp = Math.min(1, Math.max(0.08, synthBand * (1 + pulse * 0.4)));
      } else {
        targetAmp = 0.06 + Math.sin(wavePhaseRef.current * 0.8 + i * 0.3) * 0.03;
      }

      // Physical Ballistics: Instant attack, smooth analog exponential release
      if (targetAmp > currentLevelsRef.current[i]) {
        currentLevelsRef.current[i] = currentLevelsRef.current[i] * 0.25 + targetAmp * 0.75;
      } else {
        currentLevelsRef.current[i] = currentLevelsRef.current[i] * 0.86 + targetAmp * 0.14;
      }

      // Gravitational Peak Hold Indicator
      if (currentLevelsRef.current[i] >= peakHoldPositionsRef.current[i]) {
        peakHoldPositionsRef.current[i] = currentLevelsRef.current[i];
        peakHoldTimersRef.current[i] = 16;
        peakHoldVelocitiesRef.current[i] = 0;
      } else {
        if (peakHoldTimersRef.current[i] > 0) {
          peakHoldTimersRef.current[i]--;
        } else {
          peakHoldVelocitiesRef.current[i] += 0.0035;
          peakHoldPositionsRef.current[i] = Math.max(
            currentLevelsRef.current[i],
            peakHoldPositionsRef.current[i] - peakHoldVelocitiesRef.current[i]
          );
        }
      }

      const barHeight = Math.max(3, currentLevelsRef.current[i] * (barAreaH - 6));
      const by = barAreaY + barAreaH - 3 - barHeight;

      // Real acoustic time-domain micro displacement on continuous ribbon trace
      let timeMod = 0;
      if (metrics.isPlaying && metrics.timeDomainData.length > 0) {
        const timeIdx = Math.floor((i / numBars) * metrics.timeDomainData.length);
        timeMod = ((metrics.timeDomainData[timeIdx] - 128) / 128) * 8 * (1 + pulse);
      }
      wavePoints.push({ x: bx + barW / 2, y: Math.max(barAreaY + 2, by + timeMod) });

      // Dynamic Bar Color Gradient based on frequency spectrum
      const barGrad = ctx.createLinearGradient(bx, by + barHeight, bx, by);
      if (pulse > 0.45) {
        barGrad.addColorStop(0, '#00A884');
        barGrad.addColorStop(0.45, '#00FFFF');
        barGrad.addColorStop(0.85, '#FFE600');
        barGrad.addColorStop(1, '#FFFFFF');
      } else {
        barGrad.addColorStop(0, '#00B894');
        barGrad.addColorStop(0.75, '#55EFC4');
        barGrad.addColorStop(1, currentLevelsRef.current[i] > 0.72 ? '#F59E0B' : '#55EFC4');
      }

      ctx.fillStyle = barGrad;
      ctx.beginPath();
      ctx.roundRect(bx, by, barW, barHeight, 1.5);
      ctx.fill();

      // Peak Hold Dot (Floating with gravity)
      const peakY = barAreaY + barAreaH - 3 - peakHoldPositionsRef.current[i] * (barAreaH - 6) - 1.5;
      ctx.fillStyle = pulse > 0.45 ? '#FFFFFF' : (peakHoldPositionsRef.current[i] > 0.75 ? '#FF2D55' : '#00FF88');
      ctx.fillRect(bx, Math.max(barAreaY + 1, peakY), barW, 1.2);
    }

    // --- OVERLAY: CONTINUOUS DYNAMIC ACOUSTIC PULSE WAVEFORM LINE ---
    // Changes thickness and shifts to high-voltage glow on strong beats
    if (wavePoints.length > 2) {
      ctx.beginPath();
      ctx.moveTo(wavePoints[0].x, wavePoints[0].y);
      for (let i = 1; i < wavePoints.length; i++) {
        const xc = (wavePoints[i].x + wavePoints[i - 1].x) / 2;
        const yc = (wavePoints[i].y + wavePoints[i - 1].y) / 2;
        ctx.quadraticCurveTo(wavePoints[i - 1].x, wavePoints[i - 1].y, xc, yc);
      }
      ctx.lineTo(wavePoints[wavePoints.length - 1].x, wavePoints[wavePoints.length - 1].y);

      // Line thickness expands dynamically on strong beats
      const dynamicLineWidth = 1.6 + pulse * 3.6; // 1.6px up to 5.2px!
      ctx.lineWidth = dynamicLineWidth;

      // Color gradient shifts dynamically
      const waveGrad = ctx.createLinearGradient(startX, 0, startX + numBars * (barW + 2.5), 0);
      if (pulse > 0.4) {
        waveGrad.addColorStop(0, '#00F0FF'); // Electric cyan
        waveGrad.addColorStop(0.35, '#FFE600'); // Radiant yellow
        waveGrad.addColorStop(0.5, '#FFFFFF'); // Hot-white laser center
        waveGrad.addColorStop(0.65, '#FF3366'); // Vivid coral
        waveGrad.addColorStop(1, '#00FF88'); // Laser green
        ctx.shadowColor = pulse > 0.6 ? '#FFFFFF' : '#00FFFF';
        ctx.shadowBlur = 12 + pulse * 16;
      } else {
        waveGrad.addColorStop(0, '#00B894');
        waveGrad.addColorStop(0.5, '#00FF88');
        waveGrad.addColorStop(1, '#55EFC4');
        ctx.shadowColor = '#00FF88';
        ctx.shadowBlur = isPlaying ? 8 : 2;
      }

      ctx.strokeStyle = waveGrad;
      ctx.stroke();
    }

    ctx.restore();
  };

  // Pure Full-Screen Oscilloscope Mode with Dynamic Color & Line Thickness Pulse
  const drawPureOscilloscope = (
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    pulse: number,
    shockwave: number,
    metrics: ReturnType<typeof audioEngine.getPlaybackAudioMetrics>
  ) => {
    ctx.save();

    // Dark Phosphor Scope Screen
    ctx.beginPath();
    ctx.roundRect(w * 0.05, h * 0.08, w * 0.9, h * 0.84, 12);
    ctx.fillStyle = pulse > 0.45 ? '#06170E' : '#050D08';
    ctx.fill();
    ctx.strokeStyle = pulse > 0.45 ? '#00FF88' : '#00B894';
    ctx.lineWidth = pulse > 0.45 ? 1.5 : 1;
    ctx.stroke();

    const midX = w * 0.5;
    const midY = h * 0.5;

    // --- DYNAMIC BEAT PULSE SHOCKWAVE AURA ---
    // Radiates an expanding circular acoustic shockwave from center on strong kick beats
    if (shockwave > 0.08 && isPlaying) {
      const maxRadius = w * 0.38;
      const currentRadius = Math.max(12, (1 - shockwave) * maxRadius);
      ctx.beginPath();
      ctx.arc(midX, midY, currentRadius, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(0, 255, 200, ${shockwave * 0.45})`;
      ctx.lineWidth = 1.5 + shockwave * 3.5;
      ctx.shadowColor = '#00FFFF';
      ctx.shadowBlur = 16 + shockwave * 12;
      ctx.stroke();
    }

    // Radar / Scope Grid
    ctx.strokeStyle = 'rgba(0, 255, 136, 0.12)';
    ctx.lineWidth = 0.5;
    ctx.beginPath();
    ctx.moveTo(w * 0.08, midY);
    ctx.lineTo(w * 0.92, midY);
    ctx.moveTo(midX, h * 0.12);
    ctx.lineTo(midX, h * 0.88);
    ctx.stroke();

    // Concentric range circles
    [0.2, 0.4, 0.6].forEach((rRatio) => {
      ctx.beginPath();
      ctx.arc(midX, midY, (h * 0.38) * rRatio, 0, Math.PI * 2);
      ctx.stroke();
    });

    // --- CRT PHOSPHOR GHOST TRACE (PERSISTENCE) ---
    // Historical softer trailing wave behind primary wave
    if (isPlaying) {
      ctx.beginPath();
      const ghostPoints = 80;
      for (let i = 0; i <= ghostPoints; i++) {
        const px = w * 0.08 + (i / ghostPoints) * (w * 0.84);
        const delayedPhase = wavePhaseRef.current - 0.18;
        const harm1 = Math.sin(delayedPhase * 2 + i * 0.12) * (h * 0.18);
        const harm2 = Math.cos(delayedPhase * 3.5 - i * 0.2) * (h * 0.06);
        const py = midY + harm1 + harm2;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = 'rgba(0, 184, 148, 0.35)';
      ctx.shadowColor = 'transparent';
      ctx.stroke();
    }

    // --- PRIMARY DYNAMIC WAVEFORM WITH REAL TIME-DOMAIN ACOUSTIC DISPLACEMENT ---
    // Dynamically adjusts line thickness & color in real time
    ctx.beginPath();
    const tracePoints = 120;
    for (let i = 0; i <= tracePoints; i++) {
      const px = w * 0.08 + (i / tracePoints) * (w * 0.84);
      let py = midY;
      if (isPlaying) {
        // Sample real acoustic time-domain buffer from Web Audio Analyser
        let acousticSample = 0;
        if (metrics.timeDomainData && metrics.timeDomainData.length > 0) {
          const sampleIdx = Math.floor((i / tracePoints) * (metrics.timeDomainData.length - 1));
          acousticSample = (metrics.timeDomainData[sampleIdx] - 128) / 128;
        }

        const bassMod = 1.0 + metrics.bassEnergy * 1.25;
        const harm1 = Math.sin(wavePhaseRef.current * 2 + i * 0.12) * (h * 0.16 * bassMod);
        const harm2 = Math.cos(wavePhaseRef.current * 3.5 - i * 0.2) * (h * 0.05);
        const realAcousticDisp = acousticSample * (h * 0.28) * (1 + pulse * 0.9);
        const beatGlitch = pulse > 0.5 ? Math.sin(i * 0.9) * (pulse * 4.5) : 0;

        py = midY + harm1 + harm2 + realAcousticDisp + beatGlitch;
      } else {
        py = midY + Math.sin(wavePhaseRef.current + i * 0.06) * 4;
      }

      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }

    // Dynamic Line Thickness (2.0px scales up to 6.8px on strong beats!)
    const dynamicThickness = 2.0 + pulse * 4.8;
    ctx.lineWidth = dynamicThickness;

    // Dynamic Color Gradient across the waveform
    const scopeGrad = ctx.createLinearGradient(w * 0.08, midY, w * 0.92, midY);
    if (pulse > 0.4) {
      // Strong beat pulse: Electric Cyan -> Neon Laser Green -> Hot White Core -> Radiant Amber -> Pink-Coral
      scopeGrad.addColorStop(0, '#00F0FF');
      scopeGrad.addColorStop(0.25, '#39FF14');
      scopeGrad.addColorStop(0.5, '#FFFFFF'); // Hot-white pulse center
      scopeGrad.addColorStop(0.75, '#FFAA00');
      scopeGrad.addColorStop(1, '#FF2A85');
      ctx.shadowColor = pulse > 0.55 ? '#FFFFFF' : '#00FFFF';
      ctx.shadowBlur = 12 + pulse * 24;
    } else {
      // Normal calm phosphor trace
      scopeGrad.addColorStop(0, '#00B894');
      scopeGrad.addColorStop(0.5, '#00FF88');
      scopeGrad.addColorStop(1, '#55EFC4');
      ctx.shadowColor = '#00FF88';
      ctx.shadowBlur = isPlaying ? 8 : 4;
    }

    ctx.strokeStyle = scopeGrad;
    ctx.stroke();

    // Corner Real-Time Status & Beat Pulse Readout
    ctx.font = 'bold 8px monospace';
    ctx.fillStyle = pulse > 0.45 ? '#00FFFF' : '#00B894';
    ctx.textAlign = 'left';
    ctx.fillText(
      `OSCILLOSCOPE DUAL-TRACE · ${isPlaying ? 'LIVE INPUT' : 'STANDBY'}`,
      w * 0.08,
      h * 0.16
    );

    // Dynamic Beat Energy LED Meter in top right
    ctx.textAlign = 'right';
    const beatPercent = Math.round(pulse * 100);
    ctx.fillStyle = pulse > 0.5 ? '#FF2D55' : (pulse > 0.25 ? '#FFE600' : '#00FF88');
    ctx.fillText(
      `PULSE: ${beatPercent}% ${pulse > 0.5 ? '⚡ BEAT' : ''}`,
      w * 0.92,
      h * 0.16
    );

    ctx.restore();
  };

  return (
    <div className="w-full flex flex-col items-center">
      {/* Top Controls: Visualizer Mode Toggle & Status LED */}
      <div className="w-full flex items-center justify-between px-2 mb-2">
        <div className="flex items-center gap-1.5 text-xs text-[#2D3436]">
          <span
            className={`w-2 h-2 rounded-full transition-all duration-200 ${
              isPlaying
                ? (beatPulseRef.current > 0.45
                  ? 'bg-[#FF2D55] shadow-[0_0_10px_#FF2D55] scale-125'
                  : 'bg-[#00B894] shadow-[0_0_8px_#00B894]')
                : 'bg-[#F59E0B]'
            }`}
          />
          <span className="font-mono text-[11px] font-bold text-[#1A1A1A]">
            {isPlaying ? 'TAPE RUNNING · 48kHz' : 'PAUSED · READY'}
          </span>
          <span className="text-[10px] text-[#A0AEC0] hidden sm:inline">
            ({styleName} · {songTitle})
          </span>
        </div>

        {/* View Mode Toggle Switcher */}
        <div className="flex items-center gap-1 bg-[#F0EFEC] p-0.5 rounded-xl border border-[#EEECE6]">
          <button
            onClick={() => {
              haptics.lightTick();
              setDisplayMode('tape_waveform');
            }}
            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center gap-1 ${
              displayMode === 'tape_waveform'
                ? 'bg-white text-[#1A1A1A] shadow-xs'
                : 'text-[#636E72] hover:text-[#1A1A1A]'
            }`}
            title="模拟磁带机+实时声波"
          >
            <Radio className="w-3 h-3 text-[#00B894]" />
            <span>磁带转动</span>
          </button>

          <button
            onClick={() => {
              haptics.lightTick();
              setDisplayMode('oscilloscope');
            }}
            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center gap-1 ${
              displayMode === 'oscilloscope'
                ? 'bg-white text-[#1A1A1A] shadow-xs'
                : 'text-[#636E72] hover:text-[#1A1A1A]'
            }`}
            title="纯净模拟示波器"
          >
            <Activity className="w-3 h-3 text-[#1A1A1A]" />
            <span>音频波形</span>
          </button>
        </div>
      </div>

      {/* Main Canvas Stage (Interactive: Click to toggle play/pause) */}
      <div
        ref={containerRef}
        onClick={onTogglePlay}
        className="relative w-full aspect-[16/9] max-h-56 rounded-3xl overflow-hidden cursor-pointer select-none group border border-[#2A2E33] shadow-[0_12px_30px_rgba(0,0,0,0.1)] transition-transform active:scale-[0.99]"
        title="点击播放 / 暂停"
      >
        <canvas ref={canvasRef} className="w-full h-full block" />

        {/* Center Hover / Touch Play/Pause Indicator (Subtle overlay) */}
        <div
          className={`absolute inset-0 flex items-center justify-center pointer-events-none transition-opacity duration-300 ${
            isPlaying ? 'opacity-0 group-hover:opacity-60' : 'opacity-85'
          }`}
        >
          <div className="w-12 h-12 rounded-full bg-black/70 backdrop-blur-xs text-white flex items-center justify-center shadow-lg border border-white/20">
            {isPlaying ? (
              <Pause className="w-5 h-5 fill-white" />
            ) : (
              <Play className="w-5 h-5 fill-white ml-0.5" />
            )}
          </div>
        </div>

        {/* Bottom subtle metadata watermark */}
        <div className="absolute bottom-1.5 right-3.5 pointer-events-none text-[8px] font-mono text-[#00B894]/70 tracking-widest uppercase">
          AI MOTIF STEREO TAPE
        </div>
      </div>
    </div>
  );
};
