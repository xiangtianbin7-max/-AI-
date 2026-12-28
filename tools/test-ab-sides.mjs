// A/B 两面收尾规则单测（零网络）：B 面不能因为 A 先好就被丢掉。
// 运行：node tools/test-ab-sides.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const tmp = mkdtempSync(path.join(tmpdir(), 'ab-sides-'));
process.env.JOB_PERSIST = '0';
process.env.ANALYTICS_STORE_DIR = path.join(tmp, 'analytics');
process.env.NOTIFY_STORE_DIR = path.join(tmp, 'notify');
process.env.USER_STORE_DIR = path.join(tmp, 'users');

const { applySideOutcome, isJobSettled, hasPendingSongs } = await import('../server/pipeline.js');

const done = (index) => ({ index, status: 'success', localDone: true, audioUrl: `/audio/${index}.mp3` });
const working = (index) => ({ index, status: 'processing', taskId: `t${index}` });
const job = (songs, extra = {}) => ({ jobId: 'j', status: 'running', createdAt: 1_000_000, songs, ...extra });

let pass = 0;
function t(name, fn) { fn(); pass++; console.log(`  ✓ ${name}`); }

t('A 好了、B 还在做（宽限期内）→ 不宣布成功，继续等', () => {
  const j = job([done(0), working(1)]);
  applySideOutcome(j, 1_000_000 + 60_000);
  assert.notEqual(j.status, 'success');
  assert.equal(isJobSettled(j), false);
});

t('两面都好了 → 一起宣布成功并收尾', () => {
  const j = job([done(0), done(1)]);
  const before = applySideOutcome(j, 1_000_000 + 60_000);
  assert.equal(before, 'running');
  assert.equal(j.status, 'success');
  assert.equal(isJobSettled(j), true);
});

t('B 晚太久 → 先放 A 给用户，但任务没收尾、继续轮询 B', () => {
  const j = job([done(0), working(1)], { firstReadyAt: 1_000_000 + 30_000 });
  applySideOutcome(j, 1_000_000 + 30_000 + 121_000);
  assert.equal(j.status, 'success');
  assert.deepEqual(j.sidePendingAtRelease, [1]);
  assert.equal(hasPendingSongs(j), true);
  assert.equal(isJobSettled(j), false, '成功但 B 未到时不能停止轮询');
});

t('已成功的任务 B 后到 → 收尾，且不再重复改状态', () => {
  const j = job([done(0), done(1)], { status: 'success' });
  const before = applySideOutcome(j, 1_000_000 + 300_000);
  assert.equal(before, 'success');
  assert.equal(isJobSettled(j), true);
});

t('B 失败、A 好了 → 成功收尾（不无限等）', () => {
  const j = job([done(0), { index: 1, status: 'failed', error: 'x' }]);
  applySideOutcome(j, 1_000_000 + 10_000);
  assert.equal(j.status, 'success');
  assert.equal(isJobSettled(j), true);
});

t('超时：本轮问到了上游仍没出 → 这一面判失败', () => {
  const now = 1_000_000 + 21 * 60_000;
  const j = job([done(0), { ...working(1), lastQueryAt: now - 1000 }], { status: 'success' });
  applySideOutcome(j, now);
  assert.equal(j.songs[1].status, 'failed');
  assert.equal(isJobSettled(j), true);
});

t('超时但本轮没问到上游（网络抖动）→ 不判失败，下次再问', () => {
  const now = 1_000_000 + 21 * 60_000;
  const j = job([done(0), { ...working(1), lastQueryAt: now - 5 * 60_000 }], { status: 'success' });
  applySideOutcome(j, now);
  assert.equal(j.songs[1].status, 'processing');
  assert.equal(isJobSettled(j), false);
});

t('两面都失败 → 任务失败', () => {
  const j = job([{ index: 0, status: 'failed', error: 'a' }, { index: 1, status: 'failed', error: 'b' }]);
  applySideOutcome(j, 1_000_000 + 1000);
  assert.equal(j.status, 'failed');
  assert.equal(isJobSettled(j), true);
});

t('上游说好了但本地还在转存 → 不算好', () => {
  const j = job([done(0), { index: 1, status: 'success' }]);
  applySideOutcome(j, 1_000_000 + 1000);
  assert.notEqual(j.status, 'success');
});

// —— 风格多样性 / 旋钮补齐 / 词曲同速 ——
const { varyStyle, applyAnalysisDefaults, tempoTag, FAMILIES } = await import('../server/generation/styleVariety.js');
const { resolveTempo } = await import('../server/utils/lengthModel.js');

t('AI 推荐的风格 → 同大类里换子风格，十次不全一样', () => {
  const seen = new Set();
  for (let i = 0; i < 40; i++) seen.add(varyStyle({ style: 'indie folk, acoustic', chosen: [] }).style);
  assert.ok(seen.size >= 3, [...seen].join(' | '));
});

t('用户亲手选的风格 / 网页端选的节奏 → 原样尊重', () => {
  const v = varyStyle({ style: 'indie folk, acoustic', chosen: ['style'], rhythm: 'fast 140 BPM' });
  assert.equal(v.style, 'indie folk, acoustic');
  assert.equal(v.rhythm, 'fast 140 BPM');
});

t("'electronic, synth pop' 归电子，不被 pop 抢走", () => {
  assert.equal(varyStyle({ style: 'electronic, synth pop', chosen: ['style'] }).family, 'edm');
});

t('子风格的速度不会被曲风钳制改掉（词曲同速）', () => {
  for (const f of FAMILIES) for (const p of f.pool) for (const b of p.bpm) {
    assert.equal(resolveTempo({ bpm: b, style: p.tag }).bpm, b, p.tag + ' ' + b);
  }
  assert.equal(tempoTag(84, 'slow'), 'slow 84 BPM');
});

t('autoKnobs：没拧过的旋钮按服务端分析补齐；拧过的不动；老客户端不受影响', () => {
  const a = { recommendedStyle: 'jazz', recommendedMood: 'joyful', recommendedTrack: 'instrumental' };
  const k = applyAnalysisDefaults({ autoKnobs: true, style: 'rock', chosen: ['mood'], structureMood: 'x' }, a);
  assert.equal(k.style, 'jazz, lounge');
  assert.equal(k.structureMood, 'x');
  assert.equal(k.makeInstrumental, true);
  const old = applyAnalysisDefaults({ style: 'rock' }, a);
  assert.equal(old.style, 'rock');
});

rmSync(tmp, { recursive: true, force: true });
console.log(`\nA/B sides: ${pass} passed`);
process.exit(0);
