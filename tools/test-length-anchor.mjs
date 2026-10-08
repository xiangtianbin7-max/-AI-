// R9 / R10 的零成本单测：时长模型 + 歌词结构解析 + 副歌定位 + 落点选择
// 运行：node tools/test-length-anchor.mjs
import assert from 'node:assert/strict';

import {
  resolveTempo,
  wordBudget,
  buildLyricBrief,
  pickShortDuration,
  clampFullDuration,
  parseBpm,
  TEMPO_TIERS,
} from '../server/utils/lengthModel.js';
import { analyzeStructure, stripSectionTags, locateChorus, pickShortStart } from '../server/utils/sections.js';

let pass = 0, fail = 0;
const lines = [];
function t(name, fn) {
  try {
    fn();
    pass++;
    lines.push('  PASS  ' + name);
  } catch (e) {
    fail++;
    lines.push('  FAIL  ' + name + '\n        → ' + String(e.message).split('\n')[0]);
  }
}

// ============ R9：BPM → 档位 ============
lines.push('=== R9 语速档位解析 ===');

t('parseBpm 从节奏串抠数字', () => {
  assert.equal(parseBpm('mid-tempo 90 BPM'), 90);
  assert.equal(parseBpm('upbeat 120 BPM'), 120);
  assert.equal(parseBpm('slow ballad'), null);
});

t('60 BPM → slow 档', () => {
  const r = resolveTempo({ bpm: parseBpm('slow ballad 60 BPM'), style: 'ballad' });
  assert.equal(r.bpm, 60);
  assert.equal(r.tier.id, 'slow');
});

t('90 BPM 中速 → mid 档', () => {
  const r = resolveTempo({ bpm: parseBpm('mid-tempo 90 BPM'), style: 'pop' });
  assert.equal(r.tier.id, 'mid');
});

t('120 BPM → upbeat 档', () => {
  const r = resolveTempo({ bpm: 120, style: 'pop' });
  assert.equal(r.tier.id, 'upbeat');
});

t('民谣风格把 BPM 压回 ≤88（不会真的 140 BPM）', () => {
  const r = resolveTempo({ bpm: 140, style: 'folk' });
  assert.ok(r.bpm <= 88, `expected <=88, got ${r.bpm}`);
  assert.equal(r.tier.id, 'slow');
});

t('摇滚风格把 BPM 抬到 ≥115', () => {
  const r = resolveTempo({ bpm: 70, style: 'rock' });
  assert.ok(r.bpm >= 115, `expected >=115, got ${r.bpm}`);
  assert.equal(r.tier.id, 'upbeat');
});

t('完全没有线索时按中速默认', () => {
  const r = resolveTempo({});
  assert.equal(r.tier.id, 'mid');
  assert.equal(r.source, 'default');
});

// ============ R9：词数预算 ============
lines.push('\n=== R9 词数预算 ===');

t('180s 中速流行 ≈ 280 字（用户口径）', () => {
  const b = wordBudget({ bpm: 90, style: 'pop', durationSec: 180 });
  assert.equal(b.tier.id, 'mid');
  assert.ok(b.min <= 280 && 280 <= b.max, `280 应落在 [${b.min}, ${b.max}]`);
});

t('180s 流行/摇滚 落在 150–250 字（用户口径）', () => {
  const b = wordBudget({ bpm: 120, style: 'pop', durationSec: 180 });
  assert.equal(b.tier.id, 'upbeat');
  assert.deepEqual([b.min, b.max], [150, 250]);
});

t('180s 慢板抒情 ≤150 字（用户口径：别超 150）', () => {
  const b = wordBudget({ bpm: 70, style: 'ballad', durationSec: 180 });
  assert.equal(b.tier.id, 'slow');
  assert.ok(b.max <= 150, `max=${b.max}`);
  assert.ok(b.min >= 40);
});

t('210s 慢板仍被硬上限 150 字压住', () => {
  const b = wordBudget({ bpm: 70, style: 'ballad', durationSec: 210 });
  assert.equal(b.max, TEMPO_TIERS.slow.hardCap);
});

t('时长越短，词数预算越小（150s < 180s < 210s）', () => {
  const a = wordBudget({ bpm: 90, style: 'pop', durationSec: 150 }).target;
  const c = wordBudget({ bpm: 90, style: 'pop', durationSec: 180 }).target;
  const d = wordBudget({ bpm: 90, style: 'pop', durationSec: 210 }).target;
  assert.ok(a < c && c < d, `${a} < ${c} < ${d}`);
});

t('150s 拿掉 Bridge，只留 2 主歌 + 2 副歌', () => {
  const b = wordBudget({ bpm: 90, style: 'pop', durationSec: 150 });
  assert.ok(!b.structure.includes('Bridge'), JSON.stringify(b.structure));
  assert.deepEqual(b.structure, ['Verse', 'Chorus', 'Verse', 'Chorus']);
});

t('180s 带 Bridge', () => {
  const b = wordBudget({ bpm: 90, style: 'pop', durationSec: 180 });
  assert.ok(b.structure.includes('Bridge'), JSON.stringify(b.structure));
});

t('210s 追加 Outro', () => {
  const b = wordBudget({ bpm: 120, style: 'rock', durationSec: 210 });
  assert.ok(b.structure.includes('Outro'), JSON.stringify(b.structure));
});

t('brief 文本包含词数预算与结构', () => {
  const br = buildLyricBrief({ bpm: 120, style: 'pop', durationSec: 180 });
  assert.ok(br.text.includes('150–250 字'), br.text);
  assert.ok(br.text.includes('[Bridge]'), br.text);
  assert.ok(br.text.includes('3:00'), br.text);
});

t('时长钳制 2:30–3:30', () => {
  assert.equal(clampFullDuration(10), 150);
  assert.equal(clampFullDuration(9999), 210);
  assert.equal(clampFullDuration(undefined), 180);
});

t('高光兜底时长按约 12.5% 缩放并钳 15–28s', () => {
  assert.equal(pickShortDuration(180), 23);
  assert.equal(pickShortDuration(150), 19);
  assert.equal(pickShortDuration(210), 26);
  assert.equal(pickShortDuration(60), 15);
  assert.equal(pickShortDuration(300), 28);
});

// ============ R10：歌词结构解析 ============
lines.push('\n=== R10 歌词结构解析 ===');

const LYRICS = `[Verse]
夜色压在肩上
风把影子吹长
[Chorus]
我要唱到天亮
让世界听见我
[Verse]
霓虹熄灭以后
我还在原地站
[Chorus]
我要唱到天亮
让世界听见我
[Bridge]
就算没人鼓掌
[Chorus]
我要唱到天亮
让世界听见我`;

t('stripSectionTags 去掉标签只留正文', () => {
  const body = stripSectionTags(LYRICS);
  assert.ok(!body.includes('[Chorus]'), body);
  assert.ok(body.includes('我要唱到天亮'));
});

t('段落解析：3 个非副歌 + 3 个副歌，共 6 段', () => {
  const s = analyzeStructure(LYRICS);
  assert.equal(s.sections.length, 6);
  assert.equal(s.sections.filter((x) => x.isChorus).length, 3);
  assert.equal(s.chars.length, 66); // 11 行 × 6 字
  assert.deepEqual(
    s.sections.map((x) => x.label),
    ['Verse', 'Chorus', 'Verse', 'Chorus', 'Bridge', 'Chorus']
  );
});

t('副歌字符区间正确（第 2、4、6 段）', () => {
  const s = analyzeStructure(LYRICS);
  const chorus = s.sections.filter((x) => x.isChorus).map((x) => x.startChar);
  assert.deepEqual(chorus, [12, 36, 54]);
});

t('pre-chorus 不算副歌', () => {
  const s = analyzeStructure('[Verse]\n甲\n[Pre-Chorus]\n乙\n[Chorus]\n丙');
  assert.deepEqual(s.sections.filter((x) => x.isChorus).map((x) => x.label), ['Chorus']);
});

// ============ R10：时间戳对齐 → 副歌秒数 ============
lines.push('\n=== R10 副歌秒数定位 ===');

const TOTAL = 185;
/** 造一份「真实形状」的 alignment：把歌词按 3 字一组、均匀铺在 TOTAL 秒上 */
function fakeAlignment(lyrics, total = TOTAL) {
  const { chars } = analyzeStructure(lyrics);
  const out = [];
  for (let i = 0; i < chars.length; i += 3) {
    const chunk = chars.slice(i, i + 3);
    out.push({
      word: chunk,
      start_s: round2((i / chars.length) * total),
      end_s: round2(((i + chunk.length) / chars.length) * total),
    });
  }
  return out;
}
function round2(n) { return Math.round(n * 100) / 100; }

t('alignment 覆盖全曲：精确对齐，副歌秒数与字符位置吻合', () => {
  const r = locateChorus(LYRICS, fakeAlignment(LYRICS));
  assert.equal(r.ok, true, r.error);
  assert.equal(r.matched, true, '应判定为精确对齐');
  assert.equal(r.chorusStarts.length, 3);
  // 期望：字符 12 / 36 / 54 落在 12/66、36/66、54/66 的时长比例上
  const expected = [12, 36, 54].map((c) => round2((c / 66) * TOTAL));
  r.chorusStarts.forEach((got, i) => {
    assert.ok(Math.abs(got - expected[i]) < 3, `第 ${i + 1} 个副歌 ${got}s，期望 ≈${expected[i]}s`);
  });
});

t('alignment 少字时走比例映射，仍然单调且落在合理区间', () => {
  const al = fakeAlignment(LYRICS).filter((_, i) => i % 7 !== 0); // 随机丢几条
  const r = locateChorus(LYRICS, al);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.matched, false, '长度不一致应判定为比例对齐');
  const s = r.chorusStarts;
  assert.ok(s.length >= 1);
  for (let i = 1; i < s.length; i++) assert.ok(s[i] >= s[i - 1], `应单调递增：${s.join(',')}`);
  assert.ok(s[0] > 5 && s[0] < 60, `首个副歌应在前 1/3：${s[0]}`);
});

t('alignment 为空 → ok:false 且给出原因', () => {
  const r = locateChorus(LYRICS, []);
  assert.equal(r.ok, false);
  assert.ok(r.error.includes('alignment'), r.error);
});

t('歌词没有副歌标签 → ok:false', () => {
  const r = locateChorus('[Verse]\n甲甲甲\n[Verse]\n乙乙乙', fakeAlignment('[Verse]\n甲甲甲\n[Verse]\n乙乙乙'));
  assert.equal(r.ok, false);
  assert.ok(r.error.includes('Chorus'), r.error);
});

t('chorusSpans 每段 end ≥ start', () => {
  const r = locateChorus(LYRICS, fakeAlignment(LYRICS));
  for (const sp of r.chorusSpans) assert.ok(sp.end >= sp.start, JSON.stringify(sp));
});

// ============ R10：落点选择规则 ============
lines.push('\n=== R10 短歌落点规则 ===');

t('第一个「装得下」的副歌被选中（anchor=chorus）', () => {
  const p = pickShortStart(185, 78, [33.6, 100.9, 151.4]);
  assert.equal(p.anchor, 'chorus');
  assert.equal(p.chorusIndex, 0);
  assert.equal(p.startSec, 32); // 33.6 - 1.5 提前量，取整
});

t('所有副歌都太靠后 → anchor=climax，起点左移到刚好装满', () => {
  const p = pickShortStart(185, 90, [151]);
  assert.equal(p.anchor, 'climax');
  assert.equal(p.startSec, 94); // maxStart 95 - 1.5 提前量
  assert.ok(p.startSec + 90 <= 185, '窗口不能越界');
});

t('没有副歌信息 → 返回 null，由调用方回退比例', () => {
  assert.equal(pickShortStart(185, 78, []), null);
});

t('副歌起点越界（≥整曲时长）被过滤', () => {
  const p = pickShortStart(185, 78, [999, 33.6]);
  assert.equal(p.startSec, 32);
});

t('提前量不会把起点推到负数', () => {
  const p = pickShortStart(185, 78, [0.5]);
  assert.ok(p.startSec >= 0, String(p.startSec));
});

t('起点 + 时长 ≤ 整曲时长（不越界）', () => {
  for (const [total, dur, starts] of [
    [185, 78, [33.6, 100.9, 151.4]],
    [150, 63, [20, 60, 110]],
    [210, 88, [40, 120, 190]],
    [185, 90, [151]],
  ]) {
    const p = pickShortStart(total, dur, starts);
    assert.ok(p.startSec + dur <= total + 0.6, `total=${total} dur=${dur} start=${p.startSec} 越界`);
  }
});

// ============ 输出 ============
lines.unshift(`=== 结果：${pass} 通过 / ${fail} 失败 ===`);
console.log(lines.join('\n'));
process.exit(fail ? 1 : 0);
