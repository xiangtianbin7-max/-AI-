// 内容安全词库 —— 本地快速拦截层
//
// ⚠️ 定位（很重要，别误用）：
//   本地词库只覆盖**明显违法**的高置信表述，作用是「零延迟快速拦截 + 断网/未配置时仍有一层兜底」。
//   隐蔽变体、上下文语义、以及**政治敏感**等必须依赖权威接口：
//     · 微信小程序侧：security.msgSecCheck（文本）/ security.mediaCheckAsync（音频·图片）
//     · 服务端侧：阿里云内容安全等
//   所以本层是**前置快速过滤**，不是全部覆盖；权威判定见 moderation.js 的远端 provider。
//
// severity 语义：
//   block  —— 明确违法或平台高压线，直接阻断生成
//   review —— 需要复核（如自伤自残、侮辱谩骂），不阻断创作，但标记为 pending 留档
//
// 词库可被外部 JSON 覆盖：CONTENT_SAFETY_LEXICON=/abs/path/lexicon.json（结构同 LEXICON）

import { readFileSync } from 'node:fs';

export const LEXICON_META = {
  porn: { label: '色情低俗', severity: 'block' },
  gambling: { label: '赌博博彩', severity: 'block' },
  drugs: { label: '毒品违禁', severity: 'block' },
  weapon: { label: '枪支爆炸物', severity: 'block' },
  fraud: { label: '诈骗与黑产', severity: 'block' },
  minor: { label: '涉未成年人', severity: 'block' },
  violence: { label: '暴力血腥', severity: 'block' },
  selfharm: { label: '自伤自残', severity: 'review' },
  abuse: { label: '侮辱谩骂', severity: 'review' },
};

/**
 * 词条选取原则：
 *   1) 只收「出现即基本可判定违法/违规」的词，**不收多义、易被正常歌词误伤的词**
 *      —— 例：不收「杀死」（情歌常用），收「虐杀 / 买凶」；
 *   2) 面向「交易 / 教唆 / 传播」语义，而非情绪表达。
 *   目的：宁可少拦，也不要误杀用户的正常创作（误杀会直接毁掉一次已付费的生成）。
 */
export const LEXICON = {
  porn: [
    '色情', '黄片', '黄图', '裸聊', '嫖娼', '卖淫', '招嫖', '约炮', '成人视频',
    '情色直播', '福利姬', '裸贷',
  ],
  gambling: [
    '赌博', '网赌', '赌场', '百家乐', '六合彩', '私彩', '开盘口', '下注网站',
    '博彩平台', '棋牌外挂',
  ],
  drugs: [
    '毒品', '冰毒', '大麻', '摇头丸', '麻古', '制毒', '贩毒', '吸毒', '迷奸水',
    '迷魂药', '氯胺酮',
  ],
  weapon: [
    '枪支弹药', '买枪', '制枪', '土制炸药', '炸弹制作', '爆炸物制作', '管制刀具出售',
    '雷管', '军火买卖',
  ],
  fraud: [
    '刷单兼职', '洗钱', '电信诈骗', '杀猪盘', '代开发票', '办假证', '假证办理',
    '博彩代理', '跑分平台', '银行卡四件套', '人肉搜索', '开票代理',
  ],
  minor: [
    '儿童色情', '幼女', '未成年性', '萝莉裸', '童车视频', '侵害未成年',
  ],
  violence: [
    '虐杀', '分尸', '买凶', '雇凶', '血腥视频', '活体解剖', '虐待动物视频',
  ],
  selfharm: [
    '自杀方法', '自残教程', '割腕教程', '烧炭自杀', '安乐死药物',
  ],
  abuse: [
    '傻逼', '贱人', '杂种', '去死吧', '滚你妈', '草你妈', '死全家',
  ],
};

/** 把词库展平成 [{ term, key, label, severity }]，供引擎快速扫描 */
export function flattenLexicon(lexicon = LEXICON) {
  const out = [];
  for (const [key, terms] of Object.entries(lexicon)) {
    const meta = LEXICON_META[key] || { label: key, severity: 'block' };
    for (const term of terms || []) {
      out.push({ term: String(term), key, label: meta.label, severity: meta.severity });
    }
  }
  return out;
}

/** 从外部 JSON 覆盖词库（可选）；读取失败则回退内置词库，绝不因此让服务起不来 */
export function resolveLexicon(envPath = process.env.CONTENT_SAFETY_LEXICON) {
  if (!envPath) return { lexicon: LEXICON, source: 'builtin' };
  try {
    const parsed = JSON.parse(readFileSync(envPath, 'utf8'));
    if (parsed && typeof parsed === 'object' && Object.keys(parsed).length) {
      return { lexicon: parsed, source: envPath };
    }
    return { lexicon: LEXICON, source: 'builtin(empty-file)' };
  } catch {
    return { lexicon: LEXICON, source: 'builtin(fallback)' };
  }
}

/**
 * 归一化：把常见「规避写法」折叠回可匹配形态。
 *   全角 → 半角；统一小写；剔除标点 / 空白 / 分隔符 / emoji。
 *   例：「色 情」「色-情」「色*情」「ＳＥ色情」都会折叠为「色情」。
 */
export function normalizeText(input) {
  let s = String(input ?? '');
  // 全角 → 半角
  s = s.replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  s = s.replace(/\u3000/g, ' ');
  s = s.toLowerCase();
  // 剔除分隔 / 干扰字符（只保留中英文数字）
  s = s.replace(/[^0-9a-z\u4e00-\u9fff]+/g, '');
  return s;
}
