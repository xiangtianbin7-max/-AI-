/**
 * 音频清理单测（零网络，临时目录）
 *   node tools/test-audio-cleanup.mjs
 *
 * 守两条铁律：
 *   1. 过期的 .wav 必须被清掉（这是浪费大户，短歌一份 11.5MB）
 *   2. 作品资产 .m4a / .mp3 永不被删（删了就是丢用户数据）
 */

import { mkdtemp, writeFile, readdir, utimes, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { sweepAudio, statAudioDir, __test } from '../server/utils/audioCleanup.js';

let pass = 0;
let fail = 0;
let caseNo = 0;

function ok(cond, name, extra = '') {
  caseNo++;
  if (cond) {
    pass++;
    console.log(`  ✓ ${caseNo}. ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${caseNo}. ${name} ${extra}`);
  }
}

const NOW = Date.parse('2026-09-26T12:00:00Z');
const HOUR = 3600 * 1000;

async function makeFile(dir, name, size = 1024, ageMs = 0) {
  const p = path.join(dir, name);
  await writeFile(p, Buffer.alloc(size, 1));
  const t = new Date(NOW - ageMs);
  await utimes(p, t, t);
  return p;
}

async function withDir(fn) {
  const dir = await mkdtemp(path.join(tmpdir(), 'audio-cleanup-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

console.log('\n──── 音频清理单测 ────\n');

// ── 1. 过期的 WAV 被清掉 ──
await withDir(async (dir) => {
  await makeFile(dir, 'job_a_0.short.wav', 2048, 48 * HOUR);
  const r = await sweepAudio({ dir, maxAgeHours: 24, now: NOW });
  ok(r.ok, '清理正常返回');
  ok(r.deleted === 1, '过期 WAV 被删除', JSON.stringify(r));
  ok(r.freedBytes === 2048, '释放字节数正确', String(r.freedBytes));
  const left = await readdir(dir);
  ok(!left.includes('job_a_0.short.wav'), '文件确实从磁盘消失');
});

// ── 2. 新鲜的 WAV 不动（用户可能正在下载） ──
await withDir(async (dir) => {
  await makeFile(dir, 'job_b_0.short.wav', 2048, 1 * HOUR);
  const r = await sweepAudio({ dir, maxAgeHours: 24, now: NOW });
  ok(r.deleted === 0, '1 小时前的 WAV 不删');
  ok(r.skipped === 1, '计入 skipped');
  const left = await readdir(dir);
  ok(left.includes('job_b_0.short.wav'), '文件仍在');
});

// ── 3. 铁律：作品资产永不删 ──
await withDir(async (dir) => {
  await makeFile(dir, 'job_c_0.m4a', 2048, 999 * HOUR);
  await makeFile(dir, 'job_c_0.mp3', 2048, 999 * HOUR);
  await makeFile(dir, 'job_c_0.short.m4a', 2048, 999 * HOUR);
  await makeFile(dir, 'cover.png', 512, 999 * HOUR);
  const r = await sweepAudio({ dir, maxAgeHours: 0, now: NOW });
  ok(r.deleted === 0, 'm4a/mp3/png 一律不删（即使超期 999 小时）', JSON.stringify(r));
  ok(r.scanned === 0, '受保护格式根本不进扫描', String(r.scanned));
  const left = await readdir(dir);
  ok(left.length === 4, '4 个文件一个不少', left.join(','));
});

// ── 4. dryRun 只报告不删 ──
await withDir(async (dir) => {
  await makeFile(dir, 'job_d_0.wav', 4096, 72 * HOUR);
  const r = await sweepAudio({ dir, maxAgeHours: 24, now: NOW, dryRun: true });
  ok(r.dryRun === true, 'dryRun 标记回传');
  ok(r.files.length === 1, '报告了应删文件');
  ok(r.freedBytes === 4096, '报告了可回收字节');
  const left = await readdir(dir);
  ok(left.includes('job_d_0.wav'), 'dryRun 不实际删除');
});

// ── 5. 混合目录：只清 WAV ──
await withDir(async (dir) => {
  await makeFile(dir, 'x_0.m4a', 1024, 999 * HOUR);
  await makeFile(dir, 'x_0.mp3', 1024, 999 * HOUR);
  await makeFile(dir, 'x_0.wav', 8192, 999 * HOUR);
  await makeFile(dir, 'y_0.wav', 1024, 2 * HOUR);
  const r = await sweepAudio({ dir, maxAgeHours: 24, now: NOW });
  ok(r.deleted === 1, '只删了 1 个（过期的 x_0.wav）', JSON.stringify(r));
  ok(r.files[0] === 'x_0.wav', '删的是过期的那个', r.files.join(','));
  const left = await readdir(dir);
  ok(left.length === 3, '剩余 3 个文件', left.join(','));
});

// ── 6. 目录不存在不报错 ──
{
  const r = await sweepAudio({ dir: path.join(tmpdir(), 'definitely-not-exist-9f3a'), now: NOW });
  ok(r.ok === true, '目录不存在时 ok=true（还没生成过音频）');
  ok(r.deleted === 0, '无删除');
}

// ── 7. 边界：刚好 24 小时 ──
await withDir(async (dir) => {
  await makeFile(dir, 'edge.wav', 1024, 24 * HOUR);
  const r = await sweepAudio({ dir, maxAgeHours: 24, now: NOW });
  ok(r.deleted === 1, '正好 24 小时算过期（>= 阈值）', JSON.stringify(r));
});

// ── 8. 多次清理幂等 ──
await withDir(async (dir) => {
  await makeFile(dir, 'z.wav', 1024, 48 * HOUR);
  const r1 = await sweepAudio({ dir, maxAgeHours: 24, now: NOW });
  const r2 = await sweepAudio({ dir, maxAgeHours: 24, now: NOW });
  ok(r1.deleted === 1 && r2.deleted === 0, '第二次清理无文件可删（幂等）');
});

// ── 9. 统计口径 ──
await withDir(async (dir) => {
  await makeFile(dir, 'a.m4a', 1000, 0);
  await makeFile(dir, 'a.mp3', 500, 0);
  await makeFile(dir, 'a.wav', 4000, 0);
  const s = await statAudioDir({ dir });
  ok(s.count === 3, '统计到 3 个文件', String(s.count));
  ok(s.totalBytes === 5500, '总字节 5500', String(s.totalBytes));
  ok(s.byExt['.wav'] === 4000, '按扩展名分组正确', JSON.stringify(s.byExt));
});

// ── 10. 常量守护：受保护集合不能为空 ──
{
  ok(__test.PROTECTED.has('.m4a') && __test.PROTECTED.has('.mp3'), 'm4a/mp3 在受保护集合内');
  ok(__test.REGENERABLE.has('.wav'), 'wav 在可再生集合内');
  ok(!__test.REGENERABLE.has('.m4a'), 'm4a 绝不能进可再生集合');
}

console.log(`\n结果：${pass}/${caseNo} 通过${fail ? `，${fail} 失败` : ''}\n`);
process.exit(fail ? 1 : 0);
