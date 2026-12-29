// 写词「快写 → 快改 → 思考重写」三档 + 声音分析关闭思考（2026-12-29 提速）。不联网：fetch 全部打桩。
import assert from 'node:assert/strict';

process.env.DEEPSEEK_BASE_URL = 'https://example.invalid/v1';
process.env.DEEPSEEK_API_KEY = 'test';
process.env.QWEN_BASE_URL = 'https://example.invalid/v1';
process.env.QWEN_API_KEY = 'test';

const { expandLyrics, checkLyricsShape, repairLyricsShape, closeEnough } = await import('../server/providers/lyrics.js');
const { analyzeAudio } = await import('../server/providers/audio.js');
const { buildLyricBrief } = await import('../server/utils/lengthModel.js');

let passed = 0;
const ok = (name, fn) => Promise.resolve().then(fn).then(() => { passed++; console.log('  ✓', name); });

const BPM = 66;
const brief = buildLyricBrief({ bpm: BPM, style: 'slow ballad', durationSec: 180 });
const line = (n) => '月'.repeat(n);
/** 按 brief 结构造一首每段 per 字的歌 */
function song(per, structure = brief.structure, title = '月光') {
  return [`TITLE: ${title}`, ...structure.flatMap((s) => [`[${s}]`, line(per)])].join('\n');
}
const goodPer = Math.round(brief.target / brief.structure.length);
const GOOD = song(goodPer);
const LONG = song(Math.ceil((brief.max + 40) / brief.structure.length));
const EXTRA_OUTRO = song(goodPer, [...brief.structure, 'Outro']);
// 段落数对、字数对，但没有副歌 → 结构不合格（本地修不了）
const NO_CHORUS = song(goodPer, brief.structure.map(() => 'Verse'));
const WRONG_SHAPE = NO_CHORUS;

/** 同一首歌：歌名、段落、每段歌词一致（空行排版不计） */
function assertSameSong(a, b) {
  const norm = (x) => x.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join('\n');
  assert.equal(norm(a), norm(b));
}

let calls = [];
function stubFetch(replies) {
  calls = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)];
    if (reply instanceof Error) return { ok: false, status: 500, text: async () => reply.message };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: reply } }] }) };
  };
}
const args = { analysis: { asrText: '床前明月光' }, style: 'slow ballad', durationSec: 180, bpm: BPM };

console.log('lyrics fast path');
await ok('checkLyricsShape: 合格歌词通过', () => assert.equal(checkLyricsShape(GOOD, brief).ok, true));
await ok('checkLyricsShape: 超字数给出删减要求', () => {
  const r = checkLyricsShape(LONG, brief);
  assert.equal(r.ok, false);
  assert.match(r.fix, new RegExp(`超出上限 ${brief.max} 字`));
});
await ok('checkLyricsShape: 字数略低于下限（容差内）仍算合格', () => {
  const per = Math.floor((brief.min * 0.95) / brief.structure.length);
  assert.equal(checkLyricsShape(song(per), brief).ok, true);
});
await ok('repairLyricsShape: 末尾多一段 [Outro] → 本地去掉，歌名保留', () => {
  const fixed = repairLyricsShape(EXTRA_OUTRO, brief);
  assertSameSong(fixed, GOOD);
});
await ok('repairLyricsShape: 去掉尾段后字数不够 → 原样返回', () => {
  const thin = song(Math.ceil(brief.min / (brief.structure.length + 1)) - 1, [...brief.structure, 'Outro']);
  assert.equal(repairLyricsShape(thin, brief), thin);
});
await ok('checkLyricsShape: 没有副歌给出结构要求', () => {
  const r = checkLyricsShape(WRONG_SHAPE, brief);
  assert.equal(r.ok, false);
  assert.match(r.fix, /段落结构必须严格是/);
});

await ok('同时写两版，都合格 → 用先回来的那版，不开思考、不快改', async () => {
  stubFetch([GOOD]);
  const out = await expandLyrics(args);
  assert.equal(out, GOOD);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.enable_thinking === false));
});

await ok('一版多一段 [Outro] → 本地修好即可用', async () => {
  stubFetch([EXTRA_OUTRO]);
  const out = await expandLyrics(args);
  assertSameSong(out, GOOD);
  assert.equal(calls.length, 2);
});

await ok('一版超字数、另一版合格 → 直接用合格那版，不再快改', async () => {
  stubFetch([LONG, GOOD]);
  const out = await expandLyrics(args);
  assert.equal(out, GOOD);
  assert.equal(calls.length, 2);
});

await ok('一版报错、另一版合格 → 照样用', async () => {
  stubFetch([new Error('flaky'), GOOD]);
  const out = await expandLyrics(args);
  assert.equal(out, GOOD);
});

await ok('两版都超字数 → 带着修改要求快改一次（不开思考）', async () => {
  stubFetch([LONG, LONG, GOOD]);
  const out = await expandLyrics(args);
  assert.equal(out, GOOD);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].enable_thinking, false);
  const lastUser = calls[2].messages.at(-1);
  assert.equal(lastUser.role, 'user');
  assert.match(lastUser.content, /超出上限/);
  assert.equal(calls[2].messages.at(-2).role, 'assistant');
});

await ok('快改后仍略短（预算 70%–85%）→ 直接用，不进思考模式', async () => {
  const SHORT = song(Math.floor((brief.min * 0.78) / brief.structure.length));
  assert.equal(checkLyricsShape(SHORT, brief).ok, false);
  assert.equal(closeEnough(SHORT, brief), true);
  stubFetch([SHORT, SHORT, SHORT]);
  const out = await expandLyrics(args);
  assert.equal(out, SHORT);
  assert.equal(calls.length, 3);
  assert.ok(calls.every((c) => c.enable_thinking === false));
});

await ok('差得太远（没有副歌）→ 用思考模式重写原题', async () => {
  stubFetch([WRONG_SHAPE, WRONG_SHAPE, WRONG_SHAPE, GOOD]);
  const out = await expandLyrics(args);
  assert.equal(out, GOOD);
  assert.equal(calls.length, 4);
  assert.equal(calls[3].enable_thinking, true);
  assert.equal(calls[3].messages.length, 2, '思考模式重写用原始提示词，不带失败稿');
});

await ok('思考模式也报错 → 退回最接近预算的一版，不让整单失败', async () => {
  stubFetch([WRONG_SHAPE, WRONG_SHAPE, WRONG_SHAPE, new Error('boom')]);
  const out = await expandLyrics(args);
  assert.equal(out, WRONG_SHAPE);
});

await ok('思考模式超时（LYRICS_THINK_TIMEOUT_MS）→ 不再等，用最接近的一版', async () => {
  process.env.LYRICS_THINK_TIMEOUT_MS = '200';
  try {
    stubFetch([WRONG_SHAPE, WRONG_SHAPE, WRONG_SHAPE, GOOD]);
    const fast = globalThis.fetch;
    globalThis.fetch = (url, init) => {
      if (!JSON.parse(init.body).enable_thinking) return fast(url, init);
      calls.push(JSON.parse(init.body));
      return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    };
    const t = Date.now();
    const out = await expandLyrics(args);
    assert.ok(Date.now() - t < 1500, '按超时放弃');
    assert.equal(out, WRONG_SHAPE);
    assert.equal(calls.at(-1).enable_thinking, true);
  } finally {
    delete process.env.LYRICS_THINK_TIMEOUT_MS;
  }
});

await ok('两版都报错 → 照常抛出（上层按失败处理）', async () => {
  stubFetch([new Error('down')]);
  await assert.rejects(() => expandLyrics(args), /DeepSeek 请求失败 500/);
});

await ok('DEEPSEEK_THINKING=1 → 直接思考模式、只调一次', async () => {
  process.env.DEEPSEEK_THINKING = '1';
  try {
    stubFetch([LONG]);
    await expandLyrics(args);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].enable_thinking, true);
  } finally {
    delete process.env.DEEPSEEK_THINKING;
  }
});

console.log('audio analysis');
const analysisJson = JSON.stringify({ audioType: 'human_voice', scene: 'recitation', energy: 0.4, recommendedStyle: 'folk', confidence: 0.8 });
await ok('声音分析默认关闭思考', async () => {
  stubFetch([analysisJson]);
  const a = await analyzeAudio({ base64: 'AAAA', format: 'wav' });
  assert.equal(a.scene, 'recitation');
  assert.equal(calls[0].enable_thinking, false);
});
await ok('QWEN_OMNI_THINKING=1 可恢复思考', async () => {
  process.env.QWEN_OMNI_THINKING = '1';
  try {
    stubFetch([analysisJson]);
    await analyzeAudio({ base64: 'AAAA', format: 'wav' });
    assert.equal(calls[0].enable_thinking, true);
  } finally {
    delete process.env.QWEN_OMNI_THINKING;
  }
});

console.log(`\n${passed} passed`);
