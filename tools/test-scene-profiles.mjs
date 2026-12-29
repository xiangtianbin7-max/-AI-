#!/usr/bin/env node
// 按声音场景定曲风（server/generation/sceneProfiles.js）的离线测试。
import { chooseLook, applyLook, PROFILES, WIDE, SCENES } from '../server/generation/sceneProfiles.js';
import { resolveTempo } from '../server/utils/lengthModel.js';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const seq = (...xs) => { let i = 0; return () => xs[i++ % xs.length]; };

const all = [...Object.values(PROFILES).flat(), ...WIDE];

// 1) 每套方案的速度区间不会被 lengthModel 按曲风钳掉（否则写词按一个速度、出歌按另一个）
const clamped = [];
for (const p of all) {
  for (const bpm of p.bpm) {
    const t = resolveTempo({ bpm, style: p.tag });
    if (t.bpm !== bpm) clamped.push(`${p.id}@${bpm}→${t.bpm}`);
  }
}
ok('所有方案的速度区间与 lengthModel 钳制一致', clamped.length === 0, clamped.join(', '));
ok('标签不过长（≤ 100 字符）', all.every((p) => p.tag.length <= 100), all.filter((p) => p.tag.length > 100).map((p) => p.id).join(','));
ok('方案 id 唯一', new Set(all.map((p) => p.id)).size === all.length);
ok('每套都有中文名和歌词方向', all.every((p) => p.label && p.lyric));
ok('每个具体场景至少 3 套方案', Object.values(PROFILES).every((list) => list.length >= 3));
ok('场景表覆盖分析的全部场景（other 走大池子）', SCENES.filter((s) => s !== 'other' && s !== 'singing' && s !== 'speech').every((s) => PROFILES[s]));

// 2) 用户的四个例子
const shout = new Set();
const baby = new Set();
for (let i = 0; i < 60; i++) {
  shout.add(chooseLook({ analysis: { scene: 'shout', energy: 0.95 } }).id);
  baby.add(chooseLook({ analysis: { scene: 'baby', energy: 0.6 } }).id);
}
ok('大声吼叫 → 金属 / 硬摇滚 / 朋克 / 迪斯科', [...shout].every((id) => ['metal', 'hardrock', 'punk', 'disco', 'rapmetal'].includes(id)) && shout.has('metal'), [...shout].join(','));
ok('宝宝咿呀（中等能量）→ 儿歌类，不出摇篮曲', [...baby].every((id) => ['nursery', 'kidspop', 'kidsmarch'].includes(id)), [...baby].join(','));
ok('宝宝咿呀（很轻）→ 可以是摇篮曲', chooseLook({ analysis: { scene: 'baby', energy: 0.1 }, rng: seq(0.99, 0.5) }).id === 'lullaby');
const poem = chooseLook({ analysis: { scene: 'recitation', energy: 0.4 } });
ok('诗朗诵 → 慢拍抒情（≤ 76 BPM）', poem.bpmValue <= 76 && /ballad|slow/.test(poem.tag), `${poem.id} ${poem.bpmValue}`);
const sea = chooseLook({ analysis: { scene: 'sea', energy: 0.5 }, rng: seq(0, 0.5) });
ok('海浪 → 交响史诗 + 高音女声', sea.id === 'orchestral' && /soprano/.test(sea.vocal), sea.id);

// 3) 用户亲手选了风格：不动
ok('用户选了风格 → 不套方案', chooseLook({ analysis: { scene: 'shout', energy: 1 }, knobs: { chosen: ['style'] } }) === null);

// 4) 避开最近用过的
const look = chooseLook({ analysis: { scene: 'sea', energy: 0.5 }, recent: ['orchestral', 'postrock', 'celticsea'] });
ok('避开最近 3 次用过的方案', look.id === 'oceanambient', look.id);

// 5) 连续 10 次说话录音（模拟同一用户），至少 7 种不同味道
// 固定随机种子：用 Math.random 时约 1/3 次只有 6 种（CI 偶发红），断言的是「避开最近 3 次」带来的变化
let seed = 20261229;
const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const recent = [];
const labels = [];
for (let i = 0; i < 10; i++) {
  const l = chooseLook({ analysis: { scene: 'speech', energy: 0.45, recommendedStyle: 'folk' }, recent: recent.slice(0, 3), rng });
  recent.unshift(l.id);
  labels.push(l.label);
}
ok('同一用户连续 10 首说话录音 ≥ 7 种曲风', new Set(labels).size >= 7, labels.join(' / '));

// 6) 落到旋钮上
const k = applyLook({ chosen: ['mood'], structureMood: 'joyful', rhythm: '', makeInstrumental: true }, chooseLook({ analysis: { scene: 'sea', energy: 0.5 }, rng: seq(0, 0.5) }));
ok('海浪方案：要唱出来（不做纯伴奏）', k.makeInstrumental === false);
ok('用户选过的情绪保留', k.structureMood === 'joyful');
ok('节奏写成 BPM、带歌词方向', /^\d+ BPM$/.test(k.rhythm) && k.lyricDirection.length > 5, k.rhythm);
const k2 = applyLook({ rhythm: '90 BPM', vocal: 'my vocal', structureMood: 'healing', chosen: ['track'], makeInstrumental: true }, chooseLook({ analysis: { scene: 'shout', energy: 1 } }));
ok('网页端填的节奏 / 嗓音不覆盖；用户选的配器不动；没选的情绪去掉', k2.rhythm === '90 BPM' && k2.vocal === 'my vocal' && k2.makeInstrumental === true && k2.structureMood === undefined);

// 7) 开关
process.env.SCENE_PROFILES = '0';
ok('SCENE_PROFILES=0 可整体关闭', chooseLook({ analysis: { scene: 'shout', energy: 1 } }) === null);
delete process.env.SCENE_PROFILES;

console.log(`\n结果：${pass}/${pass + fail} 通过${fail ? `，${fail} 失败` : ''}\n`);
process.exit(fail ? 1 : 0);
