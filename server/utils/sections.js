// 歌词结构解析 + 时间戳对齐（R10）
//
// 目标：把短歌的裁剪落点从「猜 30% 处」改成「**精确落在副歌的起点**」。
//
// 思路：歌词是**我们自己生成的**，所以知道 [Chorus] 出现在第几段、第几个字；
// 代理商返回的 alignment 是逐词时间轴。两边都做同样的「只留 CJK/字母/数字」归一化后，
// 字符序列长度几乎一致 → 就能把「第 N 个字」映射成「第几秒」，从而拿到副歌的真实起点。
//
// 归一化用**字符级**而不是词级：中文分词方式两边可能不同，字符级对齐更稳。

import { SHORT_LEAD_IN_SEC } from './lengthModel.js';

/** 段落标签行，如 [Verse] / [Chorus 2] */
const TAG_LINE = /^\s*\[([^\]]{1,40})\]\s*$/;

/** 去掉段落标签，只留歌词正文 */
export function stripSectionTags(lyrics) {
  return String(lyrics || '')
    .split(/\r?\n/)
    .filter((line) => !TAG_LINE.test(line))
    .join('\n')
    .trim();
}

/** 只在两边用同一套规则做归一化：保留汉字/字母/数字，其余（空格、标点、换行）全部丢弃 */
function normalizeChar(ch) {
  return /[\p{Script=Han}\p{L}\p{N}]/u.test(ch) ? ch.toLowerCase() : '';
}

function normalizeText(text) {
  let out = '';
  for (const ch of String(text || '')) {
    const k = normalizeChar(ch);
    if (k) out += k;
  }
  return out;
}

function isChorusLabel(label) {
  const s = String(label || '').toLowerCase().trim();
  if (!s) return false;
  if (/pre[\s_-]*chorus|前副歌/.test(s)) return false; // 预副歌不是副歌
  return /chorus|副歌|hook|高潮/.test(s);
}

/**
 * 解析歌词结构。
 * @returns {{chars:string, charSection:number[], sections:Array, lines:Array, body:string}}
 *   chars        —— 归一化后的字符序列（与 alignment 对齐用）
 *   charSection  —— 每个字符所属段落序号（用于把「段落」换算成「字符区间」）
 *   sections     —— [{ label, index, isChorus, startChar, endChar }]
 *   lines        —— 每一行真实歌词的字符区间；高光超长时用它保证只在完整歌词行边界切
 */
export function analyzeStructure(lyrics) {
  const sourceLines = String(lyrics || '').split(/\r?\n/);
  const sections = [];
  const lyricLines = [];
  let chars = '';
  const charSection = [];
  let current = null;

  const open = (label) => {
    current = { label: String(label).trim(), index: sections.length, isChorus: isChorusLabel(label), startChar: chars.length, endChar: chars.length };
    sections.push(current);
    return current;
  };

  for (const line of sourceLines) {
    const tag = TAG_LINE.exec(line);
    if (tag) {
      open(tag[1]);
      continue;
    }
    if (!current) current = open('Verse'); // 没有标签就当主歌
    const startChar = chars.length;
    for (const ch of line) {
      const k = normalizeChar(ch);
      if (!k) continue;
      chars += k;
      charSection.push(current.index);
      current.endChar = chars.length;
    }
    const endChar = chars.length;
    if (endChar > startChar) {
      lyricLines.push({
        text: line.trim(),
        sectionIndex: current.index,
        sectionLabel: current.label,
        isChorus: Boolean(current.isChorus),
        startChar,
        endChar,
      });
    }
  }

  // 丢掉空的尾段
  while (sections.length && sections[sections.length - 1].endChar <= sections[sections.length - 1].startChar) {
    sections.pop();
    charSection.length = sections.length ? sections[sections.length - 1].endChar : 0;
  }

  return {
    chars,
    charSection,
    sections: sections.filter((s) => s.endChar > s.startChar),
    lines: lyricLines,
    body: stripSectionTags(lyrics),
  };
}

/**
 * 把 alignment 归一化成一串「条目」，并给出累计字符偏移。
 * 字段名容错：既接受已归一化的 { word, start, end }，也接受代理商原样的 { word, start_s, end_s }。
 * @returns {{items:Array<{from:number,to:number,start:number,end:number}>, length:number}}
 */
function buildItems(alignment) {
  const items = [];
  let acc = '';
  for (const a of Array.isArray(alignment) ? alignment : []) {
    const text = normalizeText(a?.word ?? a?.text ?? a?.word_text ?? '');
    if (!text) continue;
    const start = readTime(a, 'start');
    if (!Number.isFinite(start)) continue;
    const end = readTime(a, 'end');
    items.push({ from: acc.length, to: acc.length + text.length, start, end: Number.isFinite(end) ? end : start });
    acc += text;
  }
  return { items, length: acc.length };
}

/** 时间字段容错读取：start_s / start / startS / start_time */
function readTime(node, kind) {
  const keys = kind === 'start'
    ? ['start', 'start_s', 'startS', 'start_time', 'startTime', 'begin']
    : ['end', 'end_s', 'endS', 'end_time', 'endTime', 'stop'];
  for (const k of keys) {
    const v = Number(node?.[k]);
    if (Number.isFinite(v)) return v;
  }
  return NaN;
}

/**
 * 求出「第 i 个字符」对应的开始/结束秒数。
 * 之前只保存 start，导致副歌 end 实际是“最后一个字开始唱”的时刻；
 * 现在同时保留 alignment item.end，裁高光时才能保证最后一个字真正唱完。
 */
function buildCharTimes(charCount, items, alignLen) {
  if (!items.length) return null;
  const starts = new Array(charCount);
  const ends = new Array(charCount);
  let k = 0;
  const exact = alignLen === charCount;
  for (let i = 0; i < charCount; i++) {
    let j = i;
    if (!exact) j = Math.min(alignLen - 1, Math.max(0, Math.floor((i * alignLen) / charCount)));
    while (k < items.length - 1 && j >= items[k].to) k++;
    starts[i] = items[k].start;
    ends[i] = Number.isFinite(items[k].end) ? items[k].end : items[k].start;
  }
  return { starts, ends };
}

/**
 * 定位所有副歌的起止秒。
 * @param {string} lyrics 带段落标签的歌词
 * @param {Array} alignment 代理商的 [{word,start,end}]
 * @returns {{ok:boolean, chorusStarts:number[], chorusSpans:Array, chorusLineSpans:Array, anchor:string, matched:boolean, chars:number, alignedChars:number, error?:string}}
 */
export function locateChorus(lyrics, alignment) {
  const { chars, sections, lines } = analyzeStructure(lyrics);
  const { items, length: alignLen } = buildItems(alignment);

  if (!chars.length) return fail('歌词为空');
  if (!items.length) return fail('alignment 为空');
  if (!sections.length) return fail('未解析出段落');

  const chorus = sections.filter((s) => s.isChorus);
  if (!chorus.length) return fail('歌词里没有 [Chorus] 段落');

  const times = buildCharTimes(chars.length, items, alignLen);
  if (!times) return fail('无法建立时间映射');

  const timeSpan = (startChar, endChar) => {
    const startIdx = Math.min(Math.max(0, startChar), chars.length - 1);
    const endIdx = Math.min(Math.max(endChar - 1, startIdx), chars.length - 1);
    return {
      start: round2(times.starts[startIdx]),
      end: round2(Math.max(times.ends[endIdx], times.starts[endIdx])),
    };
  };

  const chorusSpans = chorus.map((s) => ({
    ...timeSpan(s.startChar, s.endChar),
    label: s.label,
    sectionIndex: s.index,
  })).filter((s) => Number.isFinite(s.start));

  const lyricLineSpans = lines
    .map((line, lineIndex) => ({
      ...timeSpan(line.startChar, line.endChar),
      text: line.text,
      sectionIndex: line.sectionIndex,
      sectionLabel: line.sectionLabel,
      lineIndex,
      isChorus: line.isChorus,
    }))
    .filter((line) => Number.isFinite(line.start) && Number.isFinite(line.end) && line.end >= line.start);

  if (!chorusSpans.length) return fail('副歌时间均为无效值');
  const chorusLineSpans = lyricLineSpans.filter((line) => line.isChorus)
    .map(({ isChorus, ...line }, lineIndex) => ({ ...line, lineIndex }));

  const starts = chorusSpans.map((s) => s.start).sort((a, b) => a - b);
  // 起点必须严格递增（有些对齐会把重复副歌对到同一处）
  const uniq = [...new Set(starts)];

  return {
    ok: true,
    chorusStarts: uniq,
    chorusSpans,
    chorusLineSpans,
    lyricLineSpans: lyricLineSpans.map(({ text, start, end }) => ({ text, start, end })),
    anchor: 'chorus',
    matched: alignLen === chars.length,
    chars: chars.length,
    alignedChars: alignLen,
  };

  function fail(error) {
    return { ok: false, chorusStarts: [], chorusSpans: [], chorusLineSpans: [], anchor: 'ratio', matched: false, chars: chars.length, alignedChars: alignLen, error };
  }
}

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

// ---------------------------------------------------------------
// 短歌落点选择（R10 的产品规则）
// ---------------------------------------------------------------

/**
 * 在「已确认的副歌起点」里挑一个落点：
 *   1. 第一个**能装下完整短歌时长**的副歌 → 听众能听到「推进 → 副歌爆发」的完整弧线；
 *   2. 所有副歌都太靠后（留给短歌的余量不足）→ 从「刚好装得下」的位置起切，
 *      此时副歌仍在窗口内，只是前面多带了一点铺垫；宁可多给前戏，也不把歌切成残段；
 *   3. 完全没有副歌信息 → 返回 null，由调用方回退到比例启发式。
 *
 * @param {number} fullSec 整曲时长
 * @param {number} durationSec 短歌时长
 * @param {number[]} chorusStarts 副歌起点（秒）
 * @param {number} leadInSec 提前量
 * @returns {{startSec:number, anchor:'chorus'|'climax', chorusIndex:number, chorusStarts:number[]}|null}
 */
export function pickShortStart(fullSec, durationSec, chorusStarts = [], leadInSec = SHORT_LEAD_IN_SEC) {
  const total = Number(fullSec) > 0 ? Number(fullSec) : 180;
  const dur = Number(durationSec) > 0 ? Number(durationSec) : Math.round(total * 0.42);
  const list = [...new Set((chorusStarts || []).map(Number).filter((n) => Number.isFinite(n) && n >= 0 && n < total))].sort((a, b) => a - b);
  if (!list.length) return null;

  const maxStart = Math.max(0, total - dur);
  const isChorus = (s) => s <= maxStart + 0.5;

  const idx = list.findIndex(isChorus);
  const anchor = idx >= 0 ? 'chorus' : 'climax';
  // 没找到「装得下」的副歌时，就从能装满整个短歌的最早位置起切（副歌仍在窗口内）
  const raw = idx >= 0 ? list[idx] : maxStart;
  const chorusIndex = idx >= 0 ? idx : 0;

  const startSec = Math.round(Math.max(0, Math.min(raw - Number(leadInSec || 0), maxStart)));
  return { startSec, anchor, chorusIndex, chorusStarts: list };
}
