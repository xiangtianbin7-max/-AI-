// 阶段3：歌词扩写（DeepSeek，OpenAI 兼容接口）
// 把阶段2识别到的少量词句，扩写成一首**完整长度**歌曲的歌词，带 [Verse] / [Chorus] / [Bridge] / [Outro] 段落标签。
//
// 核心约束（R9）：篇幅必须匹配目标时长，而**篇幅不是一个常数**。
//   SUNO 的出歌长度 ≈ 歌词体量 ÷ 语速，语速由 BPM 决定：
//     慢板抒情 60–80 BPM 字要少（≤150），给多了唱不完会砍段落；
//     中速流行 ≈90 BPM 需要最多字（约 280），给少了直接掉到一分多钟；
//     中快流行/摇滚 100–120 BPM 居中（150–250）。
//   具体预算由 server/utils/lengthModel.js 按 (BPM, 目标时长) 算出，这里只负责写进提示词。

import { envMs } from '../utils/upstream.js';
import { buildLyricBrief, measureLyrics, mmss } from '../utils/lengthModel.js';

const ROLE = `你是中文流行歌曲作词人。用户会给你一些零碎的词句种子（可能来自哼唱/方言/英文），以及这首歌的风格与情绪方向。
请把它们扩写成一首**完整长度歌曲**的歌词。`;

// 歌词写法跟着配方走（2026-12-29）：说唱、舞曲、儿歌、诗意各有各的词形 —— 词的样子决定了唱法。
// 以前所有风格共用一套「中文流行」写法（主歌铺垫、副歌层层推高），出来都是华语抒情味。
const FORM_ROLE = {
  rap: `你是中文说唱作词人（不是流行歌作词人）。用户会给你一些零碎的词句种子和这首歌的风格。
请写一首**完整长度的说唱歌曲**：主歌是说唱段，[Hook] 是可以跟着喊的记忆点。`,
  chant: `你是舞曲 / 派对歌曲作词人。用户会给你一些零碎的词句种子和这首歌的风格。
请写一首**完整长度、能跟着跳的舞曲**歌词：短句、口号、重复，给鼓点和合成器留出空间。`,
  kids: `你是儿歌作词人。用户会给你一些零碎的词句种子和这首歌的风格。
请写一首**完整长度的儿歌**：小朋友能听懂、能跟着唱。`,
  poetic: `你是擅长意象与留白的中文作词人。用户会给你一些零碎的词句种子和这首歌的风格。
请写一首**完整长度、有诗意**的歌词。`,
};

const FORM_SHAPE = {
  rap: `【写作要求 · 说唱】
- 主歌（[Verse]）8 行，每行 10–16 字，口语化、一行一个画面或态度，**句尾押韵要密**（可以换韵，但每两行至少押一次）；
- [Hook] 4 行，短、狠、好记，可以重复关键词，像现场能齐喊的口号；
- [Bridge] 2–4 行，换个节奏（放慢或更碎），可以加 (yeah) (uh) 这类即兴喊词；
- 不要抒情化的长句，不要「风花雪月」堆砌，态度比修辞重要。`,
  chant: `【写作要求 · 舞曲】
- [Verse] 4 行，每行 5–9 字，短促有劲；
- [Chorus] 4 行，核心一句**重复出现**（口号 / 拟声：hey、oh、la la 都可以），让人一听就能跟着喊；
- [Drop] 只写 1–2 行极短的喊词（如「跳起来」「oh-oh-oh」），其余时间留给鼓点和合成器；
- 不要叙事长句、不要伤感铺垫，整首保持能量。`,
  kids: `【写作要求 · 儿歌】
- 每行 4–7 字，多用叠词和拟声词（咿呀、啦啦、哒哒、汪汪），简单可爱；
- 副歌重复多，主歌讲一件小事；
- 不出现成人化的情绪和难懂的词。`,
};

const RULES = `【输出格式】
1. 第一行**只**写歌名，格式严格为：TITLE: 歌名（歌名 2–8 个汉字，要有画面感、不要用书名号、不要标点、不要英文引号）；
2. 从第二行起只输出歌词正文，不要任何解释、不要 Markdown 代码块、不要重复歌名；
3. 段落用英文标签单独成行标注：[Verse] / [Chorus] / [Bridge] / [Outro]；
4. 保留种子词句的原意与语言（中文就中文，英文就英文，可中英混排）。

【篇幅硬约束 —— 直接决定成歌时长，必须遵守】`;

const SHAPE = `【写作要求】
- 副歌要多段复现且抓耳、有记忆点，字数与句式尽量整齐，方便复现时对齐；
- 第二段主歌要推进叙事（时间 / 场景 / 心境的变化），不要原地重复首段；
- Bridge 要与前后形成对比（转调、留白或情绪反差），是整首歌的高光转折；
- 每段行数：主歌 4 行、副歌 4 行、Bridge 2–3 行、Outro 2 行；
- 行内以 7–12 字为主，避免长句（长句会被压得很赶，听感变差）。`;

// 「原话入歌」：用户听到自己随口说的那句话被唱成副歌，是整首歌最大的惊喜点。
const SEED_HOOK = `【原话入歌 —— 最重要】
- 从种子词句里挑出最有感觉、最上口的一句（可以删掉语气词和重复，但不要换用词），原样作为**副歌第一句**，每次副歌复现都完整出现；
- 这一句可以略超出单行字数，其余行照常；
- 歌名优先从这句里取；
- 如果种子明显只是噪声、无意义音节或识别错误，就不必强行使用，按氛围写。

【场景】
- 先从种子里读出说话人此刻的场景、对象和情绪（比如堵车、下班路上、想念某人、给朋友打气），主歌围绕这个场景写具体画面和细节，不要空泛抒情。`;

const HUM_HOOK = `【哼唱记忆点】
- 如果原声是哼唱（啦、嘿、呜之类的音节），把这类音节作为副歌里的记忆点保留一处。`;

/**
 * @param {object} p
 * @param {string[]} [p.avoidTerms] 内容安全命中词 —— 重试时明确告诉模型「这些表述不可出现、也不可换说法暗示」
 */
export async function expandLyrics({ analysis, style, mood, direction = '', durationSec = 180, bpm = null, avoidTerms = [], form = '', trustBpm = false, stats = null }) {
  const base = process.env.DEEPSEEK_BASE_URL;
  const key = process.env.DEEPSEEK_API_KEY;
  const model = process.env.DEEPSEEK_MODEL || 'deepseek-v4.1-flash';
  if (!base || !key) throw new Error('DeepSeek 未配置：请在 .env 设置 DEEPSEEK_BASE_URL / DEEPSEEK_API_KEY');

  const brief = buildLyricBrief({ bpm, style, durationSec, form, trustBpm });

  const seed = analysis?.asrText?.trim();
  const role = FORM_ROLE[form] || ROLE;
  const shape = FORM_SHAPE[form] || SHAPE;
  const sectionNames = [...new Set(brief.structure)].map((x) => `[${x}]`).join(' / ');
  const rules = RULES.replace('[Verse] / [Chorus] / [Bridge] / [Outro]', sectionNames);
  const system = [role, rules, brief.text, shape, seed ? SEED_HOOK : HUM_HOOK].join('\n\n');
  const userPrompt = [
    `种子词句：${seed ? `"${seed}"` : '（没有人声词句，请依据下面的氛围自由发挥，写一段无具体语义、以意象和语气词为主的歌词）'}`,
    `声音特征：${analysis?.voiceDesc || '无'}`,
    `韵律氛围：${analysis?.rhythmDesc || '无'}`,
    `风格：${style || '流行'}`,
    `情绪：${mood || '随风格而定'}`,
    direction ? `歌曲方向：${direction}` : '',
    // 内容安全重试：把上一版命中的词明确排除，且**不允许换说法暗示**
    avoidTerms.length
      ? `【安全合规 · 硬约束】上一版歌词命中了违规表述，下列词及相关含义一律不得出现（也不要换用近义、谐音、拼音或拆分写法暗示）：${avoidTerms.join('、')}`
      : '',
    '',
    `请严格按上面的 ${brief.min}–${brief.max} 字预算与 ${brief.structure.map((s) => `[${s}]`).join('+')} 结构输出（目标约 ${brief.target} 字 / ${mmss(brief.durationSec)}）。`,
  ].join('\n');

  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: userPrompt },
  ];
  // 每次调用都限时：快写 / 快改默认 20 秒（正常 1–4 秒），卡住就当这一版失败，不拖住整单。
  const fastTimeout = envMs('LYRICS_FAST_TIMEOUT_MS', 20_000);
  // stats.calls：这一单实际调了几次模型（并行两版、快改、思考兜底都算），用来如实记成本
  const ask = (msgs, thinking, timeoutMs = fastTimeout) => {
    if (stats) stats.calls = (stats.calls || 0) + 1;
    return callLyricsModel({ base, key, model, messages: msgs, thinking, timeoutMs });
  };

  // 快写为主（2026-12-29 实测，同一套真实提示词）：
  //   · 关掉思考每版 1–4 秒，约 9 成一次合格；不合格的多是末尾多一段，或字数差一点；
  //   · 线上偶发：快改一次原样返回同一版，再进思考模式等满 18 秒 —— 用户白等 20 秒。
  //   流程（全程通常 2–4 秒）：
  //     1. 同时写两版（多一次文本调用，约 0.1 分钱），哪版先合格用哪版，不等另一版；
  //     2. 都不合格 → 拿最接近的一版带着具体问题快改一次；
  //     3. 仍不合格但差得不多（字数在预算 70%–115%、段落都在）→ 直接用，歌只是短 / 长十几秒；
  //     4. 差得太远才用思考模式重写，最多等 LYRICS_THINK_TIMEOUT_MS（默认 12 秒），超时用最接近的一版。
  //   DEEPSEEK_THINKING=1 直接走思考模式（不限时，等同旧行为）。
  if (String(process.env.DEEPSEEK_THINKING || '0') === '1') return ask(messages, true, envMs('LYRICS_THINK_ONLY_TIMEOUT_MS', 90_000));

  const drafts = [];
  let lastErr = null;
  const fastDraft = () => ask(messages, false).catch((e) => { lastErr = e; throw e; }).then((raw) => {
    const d = repairLyricsShape(raw, brief);
    drafts.push(d);
    return d;
  });
  const firstOk = await firstPassing([fastDraft(), fastDraft()], (d) => checkLyricsShape(d, brief).ok);
  if (firstOk) return firstOk;
  if (!drafts.length) throw lastErr || new Error('写词模型没有返回内容');

  const closest = pickClosestDraft(drafts, brief);
  const check1 = checkLyricsShape(closest, brief);
  const fixedRaw = await ask(
    [...messages, { role: 'assistant', content: closest }, { role: 'user', content: check1.fix }],
    false,
  ).catch(() => '');
  if (fixedRaw) {
    const fixed = repairLyricsShape(fixedRaw, brief);
    drafts.push(fixed);
    if (checkLyricsShape(fixed, brief).ok) return fixed;
  }
  const best = pickClosestDraft(drafts, brief);
  if (closeEnough(best, brief)) return best;

  const thinkTimeout = Number(process.env.LYRICS_THINK_TIMEOUT_MS || 12_000);
  try {
    const slow = repairLyricsShape(await ask(messages, true, thinkTimeout), brief);
    if (slow) return slow;
  } catch {
    // 思考模式超时 / 失败：用最接近预算的一版，总比整单失败好（上层还有安全检测与时长兜底）
  }
  return best;
}

/** 几个并行的候选里，第一个满足条件的立即返回（不等其余）；都不满足返回空串。单个失败不影响其余。 */
function firstPassing(promises, ok) {
  return new Promise((resolve) => {
    let left = promises.length;
    const done = () => { if (--left === 0) resolve(''); };
    for (const p of promises) {
      p.then((v) => { if (v && ok(v)) resolve(v); else done(); }, done);
    }
  });
}

/** 差得不多：字数在预算 70%–115%，要求的每种段落都在 —— 直接用，不再花十几秒让模型重写 */
export function closeEnough(raw, brief) {
  const { lyrics } = splitLyricsTitle(raw || '');
  if (!lyrics.trim()) return false;
  const m = measureLyrics(lyrics, brief);
  const got = m.sections.map((x) => String(x).toLowerCase());
  const want = [...new Set((brief.structure || []).map((x) => String(x).toLowerCase()))];
  return m.chars >= Math.floor(brief.min * 0.7) && m.chars <= Math.ceil(brief.max * 1.15) && want.every((w) => got.includes(w));
}

/** 一次写词调用。返回**纯字符串**（不要在上面挂属性：字符串是原始值） */
async function callLyricsModel({ base, key, model, messages, thinking, timeoutMs = 0 }) {
  const ctrl = timeoutMs > 0 ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages, stream: false, enable_thinking: Boolean(thinking) }),
      ...(ctrl ? { signal: ctrl.signal } : {}),
    });
    if (!res.ok) {
      throw new Error(`DeepSeek 请求失败 ${res.status}: ${(await res.text()).slice(0, 400)}`);
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content ?? '';
    return String(text).replace(/```[a-z]*|```/gi, '').trim();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 字数容差：下限放宽 15%、上限放宽 5%（超字数更伤：SUNO 唱不完会砍段落；略短只是歌短十几秒） */
function budgetRange(brief) {
  return { lo: Math.floor(brief.min * 0.85), hi: Math.ceil(brief.max * 1.05) };
}

/** 按 [段落] 标签切块（第一个标签之前的内容归入首块） */
function splitSections(lyrics) {
  const blocks = [];
  for (const line of String(lyrics).split(/\r?\n/)) {
    if (/^\s*\[[^\]]+\]\s*$/.test(line) || !blocks.length) blocks.push([line]);
    else blocks[blocks.length - 1].push(line);
  }
  return blocks.map((b) => b.join('\n').trim()).filter(Boolean);
}

/**
 * 本地修形：段落比要求的多（最常见是末尾多一段 [Outro]）→ 去掉多出来的尾段，
 * 只在去掉后字数仍够下限时才修，否则原样返回。不调模型、不改任何一句歌词。
 */
export function repairLyricsShape(raw, brief) {
  const text = String(raw || '').trim();
  const want = brief.structure || [];
  if (!text || !want.length) return text;
  const { title, lyrics } = splitLyricsTitle(text);
  const blocks = splitSections(lyrics);
  if (blocks.length <= want.length) return text;
  const kept = blocks.slice(0, want.length).join('\n\n');
  const m = measureLyrics(kept, brief);
  if (m.chars < budgetRange(brief).lo) return text;
  return title ? `TITLE: ${title}\n${kept}` : kept;
}

/**
 * 篇幅与结构是否合格（R9）。不合格时给出一句可直接发回模型的修改要求。
 *   · 字数：落在预算内（含容差）；
 *   · 结构：段落数与要求相同，且要求里的每种段落都有（说唱是 [Hook]、舞曲有 [Drop]；顺序小差异不影响时长，不卡）。
 * @returns {{ok:boolean, fix?:string, chars?:number}}
 */
export function checkLyricsShape(raw, brief) {
  const { lyrics } = splitLyricsTitle(raw);
  const m = measureLyrics(lyrics, brief);
  const { lo, hi } = budgetRange(brief);
  const want = (brief.structure || []).map((s) => String(s).toLowerCase());
  const got = m.sections.map((s) => String(s).toLowerCase());
  const charsOk = m.chars >= lo && m.chars <= hi;
  const structureOk = !want.length || (got.length === want.length && [...new Set(want)].every((name) => got.includes(name)));
  if (charsOk && structureOk && lyrics.trim()) return { ok: true, chars: m.chars };
  const problems = [];
  if (!charsOk) {
    problems.push(m.chars > hi
      ? `正文 ${m.chars} 字，超出上限 ${brief.max} 字，请删减到 ${brief.min}–${brief.max} 字（目标 ${brief.target} 字左右）`
      : `正文只有 ${m.chars} 字，不足下限 ${brief.min} 字，请扩写到 ${brief.min}–${brief.max} 字（目标 ${brief.target} 字左右）`);
  }
  if (!structureOk) {
    problems.push(`段落结构必须严格是 ${brief.structure.map((s) => `[${s}]`).join(' + ')}，不多不少、顺序一致`);
  }
  return {
    ok: false,
    chars: m.chars,
    fix: `上一版不合格：${problems.join('；')}。保留歌名与好句子，按同样的格式（首行 TITLE:）只输出修改后的完整歌词。`,
  };
}

/** 几版都不合格时，选字数离预算最近、结构最接近的一版 */
function pickClosestDraft(drafts, brief) {
  const want = (brief.structure || []).length;
  let best = drafts[0] || '';
  let bestScore = Infinity;
  for (const d of drafts) {
    if (!d) continue;
    const m = measureLyrics(splitLyricsTitle(d).lyrics, brief);
    const off = m.chars > brief.max ? m.chars - brief.max : m.chars < brief.min ? brief.min - m.chars : 0;
    const score = off + Math.abs(m.sections.length - want) * 20;
    if (score < bestScore) { best = d; bestScore = score; }
  }
  return best;
}

/**
 * 从歌词模型输出里拆出【歌名】与【歌词正文】。
 * 约定：首行 `TITLE: 歌名`；容错中英文冒号、# / 【】包裹；缺失则 title 为空，由上层兜底。
 * @returns {{title:string, lyrics:string}}
 */
export function splitLyricsTitle(raw) {
  const text = String(raw || '').replace(/```[a-z]*|```/gi, '').trim();
  const lines = text.split(/\r?\n/);
  const first = (lines[0] || '').trim();
  const m = first.match(/^(?:#+\s*)?(?:TITLE|标题|歌名)\s*[:：]\s*(.+)$/i);
  if (!m) return { title: '', lyrics: text };
  const title = cleanTitle(m[1]);
  const body = lines.slice(1).join('\n').trim();
  // 歌名行拿掉了但正文没了 → 判为异常，退回原文（避免把整首歌弄丢）
  if (!body) return { title: '', lyrics: text };
  return { title, lyrics: body };
}

/** 清洗歌名：去书名号/引号/首尾标点，限长 */
function cleanTitle(s) {
  return String(s || '')
    .replace(/^[《【“‘"'\s]+/, '')
    .replace(/[》】”’"'。，、,.!！?？:：;；\s]+$/, '')
    .trim()
    .slice(0, 16);
}
