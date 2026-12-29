// 阶段3：歌词扩写（DeepSeek，OpenAI 兼容接口）
// 把阶段2识别到的少量词句，扩写成一首**完整长度**歌曲的歌词，带 [Verse] / [Chorus] / [Bridge] / [Outro] 段落标签。
//
// 核心约束（R9）：篇幅必须匹配目标时长，而**篇幅不是一个常数**。
//   SUNO 的出歌长度 ≈ 歌词体量 ÷ 语速，语速由 BPM 决定：
//     慢板抒情 60–80 BPM 字要少（≤150），给多了唱不完会砍段落；
//     中速流行 ≈90 BPM 需要最多字（约 280），给少了直接掉到一分多钟；
//     中快流行/摇滚 100–120 BPM 居中（150–250）。
//   具体预算由 server/utils/lengthModel.js 按 (BPM, 目标时长) 算出，这里只负责写进提示词。

import { buildLyricBrief, mmss } from '../utils/lengthModel.js';

const ROLE = `你是中文流行歌曲作词人。用户会给你一些零碎的词句种子（可能来自哼唱/方言/英文），以及这首歌的风格与情绪方向。
请把它们扩写成一首**完整长度歌曲**的歌词。`;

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
export async function expandLyrics({ analysis, style, mood, direction = '', durationSec = 180, bpm = null, avoidTerms = [] }) {
  const base = process.env.DEEPSEEK_BASE_URL;
  const key = process.env.DEEPSEEK_API_KEY;
  const model = process.env.DEEPSEEK_MODEL || 'deepseek-v4.1-flash';
  if (!base || !key) throw new Error('DeepSeek 未配置：请在 .env 设置 DEEPSEEK_BASE_URL / DEEPSEEK_API_KEY');

  const brief = buildLyricBrief({ bpm, style, durationSec });

  const seed = analysis?.asrText?.trim();
  const system = [ROLE, RULES, brief.text, SHAPE, seed ? SEED_HOOK : HUM_HOOK].join('\n\n');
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

  const body = {
    model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: userPrompt },
    ],
    stream: false,
  };

  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`DeepSeek 请求失败 ${res.status}: ${(await res.text()).slice(0, 400)}`);
  }
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content ?? '';

  // 返回**纯字符串**：调用方需要字数统计时用 measureLyrics()（见 utils/lengthModel.js）。
  // ⚠️ 不要在这上面挂属性 —— 字符串是原始值，Object.defineProperty 会直接抛错。
  return String(text).replace(/```[a-z]*|```/gi, '').trim();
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
