// 风格配方 + 旋钮刻度 + 说唱/律动识别 + A/B 两面差异（2026-12-29）。不联网。
import assert from 'node:assert/strict';

const { RECIPES, FAMILY_IDS, familyFromStyle } = await import('../server/generation/recipes.js');
const { pickRecipe, composeRecipeTags, moodIdOf, trackIdOf, fitBpm, energyBand, MOODS, TRACKS } = await import('../server/generation/recipePicker.js');
const { analyzeWavFeatures, syllableRate } = await import('../server/generation/voiceFeatures.js');
const { enrichAnalysis } = await import('../server/providers/audio.js');
const { abSpreadSliders, AB_SPREAD } = await import('../server/generation/abSpread.js');
const { sanitizeKnobs } = await import('../server/generation/knobs.js');
const { wordBudget, resolveTempo } = await import('../server/utils/lengthModel.js');
const { checkLyricsShape } = await import('../server/providers/lyrics.js');
const { mergeTagLists } = await import('../server/pipeline.js');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name}\n    ${e.message}`);
  }
}
function seeded(seed) {
  let s = (seed * 2654435761) >>> 0;
  for (let i = 0; i < 5; i++) s = (s * 1664525 + 1013904223) >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
function many(analysis, knobs = {}, n = 60) {
  return Array.from({ length: n }, (_, i) => pickRecipe({ analysis, knobs, rng: seeded(i + 1) }));
}

// 线上那首「Disco 变乡村」的录音（job_1798531187413_ote9jq）
const DISCO = {
  audioType: 'human_voice', scene: 'singing', energy: 0.8, delivery: 'sing', groove: 'dance',
  recommendedStyle: 'edm', recommendedMood: 'joyful', recommendedTrack: 'instrumental',
  rhythmDesc: '强烈的舞曲律动', features: { bpm: 122, bpmConfidence: 0.8 },
};

console.log('配方库');
await test('配方 id 唯一、家族都在 8 个曲风里、速度区间合法', () => {
  const ids = new Set();
  for (const r of RECIPES) {
    assert.ok(!ids.has(r.id), `重复 id ${r.id}`);
    ids.add(r.id);
    assert.ok(FAMILY_IDS.includes(r.family), r.id);
    assert.ok(r.bpm[0] >= 50 && r.bpm[1] <= 190 && r.bpm[0] < r.bpm[1], r.id);
    assert.ok(['pop', 'rap', 'chant', 'poetic', 'kids'].includes(r.form), r.id);
  }
  for (const f of FAMILY_IDS) assert.ok(RECIPES.some((r) => r.family === f), `家族 ${f} 没有配方`);
});
await test('旧版风格文字也能认回家族', () => {
  assert.equal(familyFromStyle('edm'), 'edm');
  assert.equal(familyFromStyle('hip hop, rap'), 'rap');
  assert.equal(familyFromStyle('chinese traditional, guofeng'), 'guofeng');
});

console.log('挑配方：相关性优先');
await test('Disco 录音 → 舞曲 / 律动配方，60 次里一次乡村都没有', () => {
  const picks = many(DISCO);
  for (const r of picks) {
    assert.notEqual(r.id, 'country');
    assert.ok(r.groove, `${r.id} 没有律动`);
    assert.notEqual(r.family, 'folk');
  }
  assert.ok(picks.filter((r) => r.family === 'edm').length >= 20, '舞曲家族太少');
  assert.ok(new Set(picks.map((r) => r.id)).size >= 3, '变化太少');
});
await test('Disco 录音的速度跟着录音走（122 BPM）', () => {
  const picks = many(DISCO);
  const followed = picks.filter((r) => r.bpmFromRecording);
  assert.ok(followed.length >= picks.length * 0.7);
  for (const r of followed) assert.ok(Math.abs(r.bpmValue - 122) <= 4 || Math.abs(r.bpmValue - 61) <= 4 || Math.abs(r.bpmValue - 244) <= 4 || (r.bpmValue >= r.bpm[0] && r.bpmValue <= r.bpm[1]));
});
await test('说唱录音 → 说唱词形', () => {
  const rap = { audioType: 'human_voice', scene: 'singing', energy: 0.7, delivery: 'rap', groove: 'strong', features: { bpm: 90, bpmConfidence: 0.6 } };
  for (const r of many(rap)) assert.equal(r.form, 'rap', r.id);
});
await test('轻声细语不出金属 / 舞曲高能配方', () => {
  const soft = { audioType: 'human_voice', scene: 'whisper', energy: 0.15, delivery: 'speak', groove: 'none' };
  for (const r of many(soft)) assert.notEqual(r.energy, 'high', r.id);
});
await test('用户亲手拧了曲风 → 只在这个家族里挑', () => {
  for (const r of many(DISCO, { chosen: ['style'], styleId: 'guofeng' })) assert.equal(r.family, 'guofeng');
  for (const r of many(DISCO, { chosen: ['style'], style: 'jazz' })) assert.equal(r.family, 'jazz');
});
await test('避开最近用过的配方', () => {
  const first = pickRecipe({ analysis: DISCO, rng: seeded(3) });
  const again = many(DISCO, {}, 40).map(() => null);
  const recentPicks = Array.from({ length: 40 }, (_, i) => pickRecipe({ analysis: DISCO, recent: [first.id], rng: seeded(i + 1) }));
  const hits = recentPicks.filter((r) => r.id === first.id).length;
  assert.ok(hits < 40 * 0.25, `最近用过的还被挑中 ${hits} 次`);
  assert.equal(again.length, 40);
});
console.log('挑配方：同一种录音也要有惊喜');
await test('朗诵 → 至少 6 种做法轮着出（古风 / 江南小调 / 舒缓流行 / 流淌钢琴 / 民谣…），不往说唱上带', () => {
  const poem = { audioType: 'human_voice', scene: 'recitation', energy: 0.3, delivery: 'recite', groove: 'light', recommendedStyle: 'guofeng', features: { bpm: 77, bpmConfidence: 0.12 } };
  const picks = many(poem, {}, 120);
  const ids = new Set(picks.map((r) => r.id));
  assert.ok(ids.size >= 6, [...ids].join(','));
  assert.ok(picks.every((r) => r.form !== 'rap'), '朗诵出了说唱');
  assert.ok(new Set(picks.map((r) => r.family)).size >= 3, '家族太单一');
  assert.ok(picks.filter((r) => r.id === 'guqin').length < picks.length * 0.3, '古琴吟唱占比太高');
});
await test('激烈高喊 → 摇滚 / 金属 / 舞曲 / 说唱都可能，至少 6 种', () => {
  const shout = { audioType: 'human_voice', scene: 'shout', energy: 0.9, delivery: 'speak', groove: 'none', recommendedStyle: 'rock' };
  const picks = many(shout, {}, 120);
  assert.ok(new Set(picks.map((r) => r.id)).size >= 6);
  const fams = new Set(picks.map((r) => r.family));
  assert.ok(fams.has('rock') && fams.has('edm'), [...fams].join(','));
  assert.ok(picks.every((r) => r.energy !== 'low'), '高能录音出了安静做法');
});
await test('宝宝声音 → 只在童趣 / 治愈家族里挑', () => {
  const baby = { audioType: 'human_voice', scene: 'baby', energy: 0.5, delivery: 'none', groove: 'none' };
  for (const r of many(baby, {}, 80)) assert.equal(r.family, 'musicbox', r.id);
});
await test('同一位用户用同一种声音连做 5 首，至少 4 种不同', () => {
  const hum = { audioType: 'human_voice', scene: 'singing', energy: 0.45, delivery: 'hum', groove: 'light', recommendedStyle: 'pop' };
  for (let k = 0; k < 10; k++) {
    // 同一位用户连做 5 首：一条随机流 + 最近 3 首避开（与线上一致）
    const rng = seeded(1000 + k);
    const picks = [];
    for (let i = 0; i < 5; i++) picks.push(pickRecipe({ analysis: hum, rng, recent: picks.slice(-3).map((r) => r.id) }));
    assert.ok(new Set(picks.map((r) => r.id)).size >= 4, picks.map((r) => r.id).join(','));
  }
});
await test('STYLE_RECIPES=0 → 关掉配方，走原来的路径', () => {
  process.env.STYLE_RECIPES = '0';
  assert.equal(pickRecipe({ analysis: DISCO }), null);
  delete process.env.STYLE_RECIPES;
});
await test('BPM 折算：半拍 / 倍拍都算同一种律动', () => {
  assert.equal(fitBpm(122, [118, 126]), 122);
  assert.equal(fitBpm(61, [118, 126]), 122);
  assert.equal(fitBpm(170, [80, 95]), 85);
  assert.equal(fitBpm(100, [140, 150]), null);
  assert.equal(energyBand(0.8), 'high');
  assert.equal(energyBand(0.1), 'low');
});

console.log('标签');
await test('标签不再带 chinese，带具体节奏组与 BPM', () => {
  const r = pickRecipe({ analysis: DISCO, rng: seeded(1) });
  const { tags, negativeTags } = composeRecipeTags(r, { vocalGender: 'f' });
  assert.ok(!/\bchinese\b/i.test(tags), tags);
  assert.ok(tags.includes(`${r.bpmValue} BPM`), tags);
  assert.ok(tags.includes(r.rhythm), tags);
  assert.ok(/female/.test(tags), tags);
  assert.ok(negativeTags.length > 0);
});
await test('亲手拧的配器替换主奏、节奏组保留；没拧过只参与打分', () => {
  const chosen = pickRecipe({ analysis: DISCO, knobs: { chosen: ['track'], trackId: 'chinese' }, rng: seeded(2) });
  const t1 = composeRecipeTags(chosen).tags;
  assert.ok(t1.includes(TRACKS.chinese.tags) && t1.includes(chosen.rhythm), t1);
  const auto = pickRecipe({ analysis: { ...DISCO, recommendedTrack: 'chinese' }, rng: seeded(2) });
  assert.ok(!composeRecipeTags(auto).tags.includes(TRACKS.chinese.tags));
});
await test('亲手拧的情绪写进标签和不要的东西', () => {
  const r = pickRecipe({ analysis: DISCO, knobs: { chosen: ['mood'], moodId: 'dark' }, rng: seeded(4) });
  const { tags, negativeTags } = composeRecipeTags(r);
  assert.ok(tags.includes(MOODS.dark.tags), tags);
  assert.ok(negativeTags.includes('cheerful'), negativeTags);
});
await test('只有亲手拧到「纯伴奏」才出纯伴奏', () => {
  const on = pickRecipe({ analysis: DISCO, knobs: { chosen: ['track'], trackId: 'instrumental' }, rng: seeded(5) });
  assert.equal(composeRecipeTags(on).instrumental, true);
  const auto = pickRecipe({ analysis: DISCO, rng: seeded(5) }); // DISCO 推荐 instrumental，但没拧过
  assert.equal(composeRecipeTags(auto).instrumental, false);
});

console.log('旋钮刻度');
await test('新 id 白名单、乱填丢弃', () => {
  const k = sanitizeKnobs({ styleId: 'rap', moodId: 'sad', trackId: 'electronic' });
  assert.equal(k.styleId, 'rap');
  assert.equal(k.moodId, 'sad');
  assert.equal(k.trackId, 'electronic');
  const bad = sanitizeKnobs({ styleId: 'x', moodId: 'toString', trackId: '__proto__' });
  assert.equal(bad.styleId, undefined);
  assert.equal(bad.moodId, undefined);
  assert.equal(bad.trackId, undefined);
});
await test('旧版客户端只发文字 → 认回情绪 / 配器 id', () => {
  assert.equal(moodIdOf({ structureMood: 'healing, comforting' }), 'healing');
  assert.equal(moodIdOf({ structureMood: 'nostalgic, retro feel' }), 'nostalgic');
  assert.equal(moodIdOf({ moodId: 'epic', structureMood: 'healing' }), 'epic');
  assert.equal(trackIdOf({ instruments: ['acoustic guitar'] }), 'guitar');
  assert.equal(trackIdOf({ instruments: ['full band', 'drums'] }), 'band');
  assert.equal(trackIdOf({ trackId: 'toy' }), 'toy');
});
await test('情绪、配器各 8 档', () => {
  assert.equal(Object.keys(MOODS).length, 8);
  assert.equal(Object.keys(TRACKS).length, 8);
});

console.log('说唱 / 律动识别');
function wav(samples, sr = 16000) {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(samples[i] * 32767))), 44 + i * 2);
  return b;
}
function clicks(bpm, sec = 10) {
  const sr = 16000, out = new Float32Array(sr * sec), period = 60 / bpm;
  const rnd = seeded(7);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr, ph = t % period;
    out[i] = (rnd() * 2 - 1) * 0.02 + (ph < 0.06 ? Math.exp(-ph * 60) * Math.sin(2 * Math.PI * 60 * t) * 0.9 : 0);
  }
  return out;
}
await test('节拍估计：合成鼓点 92 / 124 / 140 BPM 误差 ≤ 2', () => {
  for (const bpm of [92, 124, 140]) {
    const f = analyzeWavFeatures(wav(clicks(bpm)));
    assert.ok(Math.abs(f.bpm - bpm) <= 2, `${bpm} → ${f.bpm}`);
    assert.ok(f.bpmConfidence >= 0.5, `${bpm} 把握 ${f.bpmConfidence}`);
  }
});
await test('白噪声：节拍把握很低', () => {
  const rnd = seeded(9);
  const f = analyzeWavFeatures(wav(Float32Array.from({ length: 160000 }, () => (rnd() * 2 - 1) * 0.2)));
  assert.ok(f.bpmConfidence < 0.35, String(f.bpmConfidence));
});
await test('不是 WAV / 太短 → 不判', () => {
  assert.equal(analyzeWavFeatures(Buffer.from('hello')), null);
  assert.equal(analyzeWavFeatures(wav(new Float32Array(8000))), null);
});
await test('每秒字数', () => {
  assert.equal(syllableRate('一二三四五六七八九十', 2), 5);
  assert.equal(syllableRate('你好', 1), 0); // 有声太短不判
});
await test('快嘴 + 稳定节拍 → 校正为说唱；强节拍 + 高能量 → 律动至少 strong', () => {
  const base64 = wav(clicks(96, 6)).toString('base64');
  const fast = enrichAnalysis({ audioType: 'human_voice', delivery: 'speak', groove: 'light', energy: 0.7, asrText: '我'.repeat(60) }, { base64, format: 'wav' });
  assert.ok(fast.features && fast.features.bpm > 0);
  if (fast.features.voicedSec >= 1.5 && fast.features.syllableRate >= 4.5) assert.equal(fast.delivery, 'rap');
  assert.equal(fast.groove, 'strong');
  const slow = enrichAnalysis({ audioType: 'human_voice', delivery: 'sing', groove: 'none', energy: 0.3, asrText: '啦' }, { base64, format: 'wav' });
  assert.equal(slow.delivery, 'sing');
});
await test('非 WAV 格式保留模型原判断', () => {
  const a = enrichAnalysis({ delivery: 'sing', groove: 'light' }, { base64: 'AAAA', format: 'mp3' });
  assert.equal(a.delivery, 'sing');
  assert.equal(a.features, undefined);
});

console.log('说唱词形');
await test('说唱字数约 1.5 倍、副歌叫 Hook；舞曲有 Drop', () => {
  const pop = wordBudget({ bpm: 92, durationSec: 180, trustBpm: true });
  const rap = wordBudget({ bpm: 92, durationSec: 180, form: 'rap', trustBpm: true });
  assert.ok(rap.max > pop.max * 1.3, `${pop.max} → ${rap.max}`);
  assert.ok(rap.structure.includes('Hook'));
  const chant = wordBudget({ bpm: 124, durationSec: 180, form: 'chant', trustBpm: true });
  assert.ok(chant.structure.includes('Drop'));
  assert.ok(wordBudget({ bpm: 124, durationSec: 180 }).structure.includes('Chorus'), '无 form 时不变');
});
await test('配方速度不被风格字眼钳制（老派说唱 90 BPM 不被拉到 115）', () => {
  assert.equal(resolveTempo({ bpm: 90, style: 'boom bap, hip hop', trust: true }).bpm, 90);
  assert.ok(resolveTempo({ bpm: 90, style: 'boom bap, hip hop' }).bpm >= 115, '不带 trust 时保持原规则');
});
await test('结构检查认 Hook / Drop', () => {
  const brief = wordBudget({ bpm: 92, durationSec: 180, form: 'rap', trustBpm: true });
  const line = '我'.repeat(Math.ceil(brief.target / (brief.structure.length * 4)));
  const body = brief.structure.map((s) => `[${s}]\n${line}\n${line}\n${line}\n${line}`).join('\n');
  assert.equal(checkLyricsShape(`TITLE: 测试\n${body}`, brief).ok, true);
  const wrong = brief.structure.map((s) => `[${s === 'Hook' ? 'Chorus' : s}]\n${line}\n${line}\n${line}\n${line}`).join('\n');
  assert.equal(checkLyricsShape(`TITLE: 测试\n${wrong}`, brief).ok, false);
});

console.log('A/B 两面差异');
await test('默认：多样性拉满、怪异度 0.88、风格权重 0.5', () => {
  const s = abSpreadSliders({}, {});
  assert.deepEqual(s, { aug_creativity: 4, weirdness_constraint: 0.88, style_weight: 0.5 });
  assert.equal(AB_SPREAD.aug_creativity, 4);
});
await test('环境变量可改，用户亲手调的优先，越界会钳住', () => {
  const s = abSpreadSliders({ style_weight: 0.7, audio_weight: 0.3 }, { SUNO_WEIRDNESS: '0.6', SUNO_AUG_CREATIVITY: '9' });
  assert.equal(s.weirdness_constraint, 0.6);
  assert.equal(s.aug_creativity, 4);
  assert.equal(s.style_weight, 0.7);
  assert.equal(s.audio_weight, 0.3);
});

console.log('其他');
await test('不要的标签合并去重', () => {
  assert.equal(mergeTagLists('ballad, Slow', 'slow, soft piano', ''), 'ballad, Slow, soft piano');
  assert.equal(mergeTagLists('', undefined), undefined);
});

console.log(`\n${passed} passed${failed ? `, ${failed} failed` : ''}`);
process.exit(failed ? 1 : 0);
