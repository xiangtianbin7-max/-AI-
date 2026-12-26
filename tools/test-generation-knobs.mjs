// 生成参数清洗：零网络、零外部依赖
import assert from 'node:assert/strict';
import { sanitizeKnobs, usesProKnobs } from '../server/generation/knobs.js';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log(`  ✓ ${name}`); } catch (e) { fail++; console.log(`  ✗ ${name}\n    ${e.message}`); }
};

console.log('生成参数清洗');
t('非对象 → 空对象', () => {
  assert.deepEqual(sanitizeKnobs(null), {});
  assert.deepEqual(sanitizeKnobs('pop'), {});
  assert.deepEqual(sanitizeKnobs([1, 2]), {});
});
t('小程序现有字段原样保留', () => {
  const k = sanitizeKnobs({ style: 'acoustic folk, warm guitar', structureMood: 'calm and gentle throughout', instruments: 'acoustic guitar', makeInstrumental: false });
  assert.deepEqual(k, { style: 'acoustic folk, warm guitar', structureMood: 'calm and gentle throughout', instruments: 'acoustic guitar', makeInstrumental: false });
});
t('未知字段丢弃', () => {
  assert.deepEqual(sanitizeKnobs({ style: 'pop', model: 'v9', callbackUrl: 'http://x' }), { style: 'pop' });
});
t('去掉控制字符和结构符号，压缩空白', () => {
  const k = sanitizeKnobs({ tags: 'pop\n[Verse]  {x} <b>|`', title: '  夏天 \t的风  ' });
  assert.equal(k.tags, 'pop Verse x b');
  assert.equal(k.title, '夏天 的风');
});
t('字符串限长', () => {
  const k = sanitizeKnobs({ style: 'a'.repeat(500), title: '歌'.repeat(100) });
  assert.equal(k.style.length, 80);
  assert.equal(k.title.length, 40);
});
t('乐器数组最多 4 个、每个限长', () => {
  const k = sanitizeKnobs({ instruments: ['piano', 'guzheng', 'erhu', 'strings', 'drums', 'x'.repeat(90), 42] });
  assert.deepEqual(k.instruments, ['piano', 'guzheng', 'erhu', 'strings']);
});
t('空乐器数组被丢弃', () => {
  assert.equal(sanitizeKnobs({ instruments: [' ', null] }).instruments, undefined);
});
t('嗓音性别只收 m / f', () => {
  assert.equal(sanitizeKnobs({ vocalGender: 'm' }).vocalGender, 'm');
  assert.equal(sanitizeKnobs({ vocalGender: 'x' }).vocalGender, undefined);
});
t('时长限定 60–300 秒并取整', () => {
  assert.equal(sanitizeKnobs({ durationSec: 9999 }).durationSec, 300);
  assert.equal(sanitizeKnobs({ durationSec: '180.6' }).durationSec, 181);
  assert.equal(sanitizeKnobs({ durationSec: 'abc' }).durationSec, undefined);
});
t('滑杆限定范围，未知滑杆丢弃', () => {
  const k = sanitizeKnobs({ sliders: { style_weight: 3, weirdness_constraint: -1, aug_creativity: 9, audio_weight: '0.456', evil: 1 } });
  assert.deepEqual(k.sliders, { style_weight: 1, weirdness_constraint: 0, audio_weight: 0.46, aug_creativity: 4 });
});
t('纯伴奏只认真值', () => {
  assert.equal(sanitizeKnobs({ makeInstrumental: 'yes' }).makeInstrumental, false);
  assert.equal(sanitizeKnobs({ makeInstrumental: true }).makeInstrumental, true);
});
t('高级选项识别', () => {
  assert.equal(usesProKnobs(sanitizeKnobs({ style: 'pop', instruments: 'piano' })), false);
  assert.equal(usesProKnobs(sanitizeKnobs({ style: 'pop', vocalGender: 'f' })), true);
  // 小程序配器旋钮本来就发数组，不能因此算成高级选项
  assert.equal(usesProKnobs(sanitizeKnobs({ instruments: ['drums', 'bass', 'guitar', 'keys'] })), false);
  assert.equal(usesProKnobs(sanitizeKnobs({ instruments: ['piano'], pro: true })), true);
  assert.equal(sanitizeKnobs({ pro: 'yes' }).pro, undefined);
});
t('亲手拧过的旋钮只认 style / mood / track', () => {
  assert.deepEqual(sanitizeKnobs({ chosen: ['mood', 'track', 'mood', 'evil', 3] }).chosen, ['mood', 'track']);
  assert.equal(sanitizeKnobs({ chosen: 'mood' }).chosen, undefined);
  assert.equal(sanitizeKnobs({ chosen: [] }).chosen, undefined);
});

console.log(`\n${pass} 通过，${fail} 失败`);
if (fail) process.exit(1);
