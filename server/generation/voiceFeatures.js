// 录音本身的几样客观数据（本地算，不花钱，结果稳定）—— 2026-12-29。
//
//   bpm / bpmConfidence  录音的节拍速度与把握（拍手、敲击、Disco 跟唱都能测；说话、海浪通常把握很低）
//   voicedSec            有声音的时长（去掉开头结尾和停顿）
//   syllableRate         每秒字数 = 识别出的字数 ÷ 有声时长（说唱通常 ≥ 4.5 字/秒）
//
// 只处理 16k 单声道 16 位 PCM WAV（toWav16k 的输出）；格式不对就返回空，交给声音模型的判断。

const FRAME_SEC = 0.01; // 10ms 一帧 → 100 帧/秒
const BPM_MIN = 60;
const BPM_MAX = 190;

/** 从 WAV buffer 取出 16 位 PCM 样本（只认 PCM16）；失败返回 null */
export function readPcm16(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44) return null;
  if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') return null;
  let off = 12;
  let sampleRate = 16000;
  let channels = 1;
  let bits = 16;
  while (off + 8 <= buf.length) {
    const id = buf.toString('latin1', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ' && body + 16 <= buf.length) {
      channels = buf.readUInt16LE(body + 2);
      sampleRate = buf.readUInt32LE(body + 4);
      bits = buf.readUInt16LE(body + 14);
    } else if (id === 'data') {
      if (bits !== 16) return null;
      const end = Math.min(buf.length, body + size);
      const n = Math.floor((end - body) / 2 / channels);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = buf.readInt16LE(body + i * 2 * channels) / 32768;
      return { samples: out, sampleRate };
    }
    off = body + size + (size % 2);
  }
  return null;
}

/**
 * 录音特征。
 * @param {Buffer} wav
 * @returns {{durationSec:number, voicedSec:number, bpm:number|null, bpmConfidence:number}|null}
 */
export function analyzeWavFeatures(wav) {
  const pcm = readPcm16(wav);
  if (!pcm || pcm.samples.length < pcm.sampleRate) return null;
  const { samples, sampleRate } = pcm;
  const hop = Math.max(1, Math.round(sampleRate * FRAME_SEC));
  const frames = Math.floor(samples.length / hop);
  const rms = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    for (let i = f * hop; i < (f + 1) * hop; i++) sum += samples[i] * samples[i];
    rms[f] = Math.sqrt(sum / hop);
  }
  const sorted = Array.from(rms).sort((a, b) => a - b);
  const floor = sorted[Math.floor(frames * 0.1)] || 0;
  const peak = sorted[Math.floor(frames * 0.98)] || 0;
  const thr = Math.max(floor * 3, peak * 0.08, 1e-4);
  let voiced = 0;
  for (let f = 0; f < frames; f++) if (rms[f] > thr) voiced++;
  const durationSec = samples.length / sampleRate;
  const voicedSec = voiced * FRAME_SEC;
  const { bpm, confidence } = estimateBpm(rms);
  return {
    durationSec: round2(durationSec),
    voicedSec: round2(voicedSec),
    bpm,
    bpmConfidence: round2(confidence),
  };
}

/**
 * 节拍：对数能量的上升沿（onset 包络）做自相关，在 60–190 BPM 里找最强周期。
 * 偏好 90–140 附近（对数高斯加权，减少半拍 / 倍拍误判）。把握 = 峰值相对平均水平的突出程度。
 */
export function estimateBpm(rms) {
  const n = rms.length;
  if (n < 300) return { bpm: null, confidence: 0 }; // 少于 3 秒不判
  const onset = new Float32Array(n);
  let prev = Math.log(1e-4 + rms[0]);
  for (let i = 1; i < n; i++) {
    const cur = Math.log(1e-4 + rms[i]);
    onset[i] = Math.max(0, cur - prev);
    prev = cur;
  }
  let mean = 0;
  for (let i = 0; i < n; i++) mean += onset[i];
  mean /= n;
  for (let i = 0; i < n; i++) onset[i] -= mean;
  let ac0 = 0;
  for (let i = 0; i < n; i++) ac0 += onset[i] * onset[i];
  if (ac0 <= 0) return { bpm: null, confidence: 0 };
  const fps = 1 / FRAME_SEC;
  const lagMin = Math.floor((60 * fps) / BPM_MAX);
  const lagMax = Math.ceil((60 * fps) / BPM_MIN);
  const values = [];
  for (let lag = lagMin; lag <= lagMax && lag < n / 2; lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += onset[i] * onset[i + lag];
    values.push({ lag, v: s / ac0 });
  }
  if (!values.length) return { bpm: null, confidence: 0 };
  let best = null;
  for (const x of values) {
    const bpm = (60 * fps) / x.lag;
    const w = Math.exp(-0.5 * (Math.log2(bpm / 118) / 0.9) ** 2);
    const score = x.v * w;
    if (!best || score > best.score) best = { ...x, bpm, score };
  }
  const avg = values.reduce((a, x) => a + Math.max(0, x.v), 0) / values.length;
  const confidence = best.v <= 0 ? 0 : Math.max(0, Math.min(1, (best.v - avg) / (1 - avg + 1e-6) * 1.6));
  return { bpm: Math.round(best.bpm), confidence };
}

/** 每秒字数：中文按字、英文按词；有声时长太短（< 1.5 秒）不判 */
export function syllableRate(asrText, voicedSec) {
  const t = String(asrText || '');
  const han = (t.match(/\p{Script=Han}/gu) || []).length;
  const words = (t.replace(/\p{Script=Han}/gu, ' ').match(/[A-Za-z]+/g) || []).length;
  const v = Number(voicedSec);
  if (!Number.isFinite(v) || v < 1.5) return 0;
  return round2((han + words * 1.3) / v);
}

function round2(x) {
  return Math.round(Number(x) * 100) / 100;
}
