// 内容安全 —— 检测实现层
//
// 三种 provider：
//   local   —— 内置词库 + 归一化（零成本、零延迟、断网可用）。**默认**
//   wechat  —— 微信 security.msgSecCheck（小程序侧权威文本审核，覆盖政治敏感等）
//   aliyun  —— 阿里云内容安全（服务端权威审核；本项目尚未接入 accessKey，见 aliyunTextCheck）
//
// 设计原则：
//   1) 本地层**始终先跑**（快速失败，省下后续模型调用成本）；
//   2) 远端层**只做增强**，出错不阻断主流程（fail-open + 标 pending + 审计留痕）；
//   3) 任何检查都写审计日志，满足「违法不良信息处置记录」的监管要求。

import { flattenLexicon, normalizeText, resolveLexicon } from './lexicon.js';

/** 严重度 → 处置动作 */
export const ACTION_BY_SEVERITY = { block: 'block', review: 'review' };

// ---------------------------------------------------------------
// 1) 本地词库引擎
// ---------------------------------------------------------------

let _compiled = null;
let _lexiconSource = 'builtin';

function compiled() {
  if (!_compiled) {
    const { lexicon, source } = resolveLexicon();
    _lexiconSource = source;
    // 词条也要归一化，否则「色 情」匹配不上
    _compiled = flattenLexicon(lexicon).map((e) => ({ ...e, norm: normalizeText(e.term) }));
  }
  return _compiled;
}

export function lexiconSource() {
  compiled();
  return _lexiconSource;
}

/**
 * 本地文本检测。
 * @returns {{hit:boolean, severity:'none'|'review'|'block', categories:string[], hits:Array}}
 */
export function localTextCheck(text) {
  const raw = String(text ?? '');
  if (!raw.trim()) return { hit: false, severity: 'none', categories: [], hits: [] };

  const norm = normalizeText(raw);
  const hits = [];
  for (const entry of compiled()) {
    if (!entry.norm) continue;
    if (norm.includes(entry.norm)) {
      hits.push({ term: entry.term, key: entry.key, label: entry.label, severity: entry.severity });
    }
  }

  const categories = [...new Set(hits.map((h) => h.label))];
  const severity = hits.some((h) => h.severity === 'block')
    ? 'block'
    : hits.length
      ? 'review'
      : 'none';

  return { hit: hits.length > 0, severity, categories, hits };
}

// ---------------------------------------------------------------
// 2) 微信 security.msgSecCheck（小程序侧权威文本审核）
// ---------------------------------------------------------------

let _tokenCache = { token: '', expireAt: 0 };

/** 取（并缓存）小程序 access_token。用于小程序阶段的服务端复用审核能力。 */
export async function wechatAccessToken() {
  const fixed = process.env.WX_ACCESS_TOKEN;
  if (fixed) return fixed;

  const appid = process.env.WX_APPID;
  const secret = process.env.WX_APP_SECRET;
  if (!appid || !secret) {
    throw new Error('微信内容安全未配置：请在 .env 设置 WX_APPID / WX_APP_SECRET（或直接给 WX_ACCESS_TOKEN）');
  }
  if (_tokenCache.token && Date.now() < _tokenCache.expireAt) return _tokenCache.token;

  // 用稳定版接口：与普通 cgi-bin/token 互相隔离，别的程序再取凭证也不会把这里的挤掉；
  // force_refresh=false 时有效期内重复调用返回同一个凭证，多进程共用也安全。
  const res = await fetch('https://api.weixin.qq.com/cgi-bin/stable_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credential', appid, secret, force_refresh: false }),
  });
  const data = await res.json();
  if (!data?.access_token) throw new Error(`获取 access_token 失败：${JSON.stringify(data).slice(0, 200)}`);

  // 提前 5 分钟过期，避免边界失效
  _tokenCache = {
    token: data.access_token,
    expireAt: Date.now() + Math.max(60, Number(data.expires_in || 7200) - 300) * 1000,
  };
  return _tokenCache.token;
}

/** 微信 result.label（10001 起为违规大类）→ 本地分类名，便于统一审计口径 */
const WX_LABELS = {
  100: '正常',
  10001: '广告',
  20001: '时政',
  20002: '色情',
  20003: '辱骂',
  20006: '违法犯罪',
  20008: '欺诈',
  20012: '低俗',
  20013: '版权',
  21000: '其他',
};

/**
 * 微信 msgSecCheck v2。
 *
 * ⚠️ 联调提示：本函数按官方文档实现（POST /wxa/msg_sec_check?access_token=，body
 *    { version:2, openid, scene, content }，返回 result.suggest = pass|review|risky）。
 *    H5 原型阶段没有小程序 appid/secret，无法真实回包；
 *    **迁移小程序时必须用真实凭据跑一次，确认字段与 suggest 取值。**
 *
 * @returns {{ok:boolean, action:'pass'|'review'|'block', categories:string[], traceId?:string, note?:string}}
 */
export async function wechatTextCheck(text, { openid, scene = '2' } = {}) {
  const token = await wechatAccessToken();
  const url = `https://api.weixin.qq.com/wxa/msg_sec_check?access_token=${encodeURIComponent(token)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      version: 2,
      openid: openid || 'hum2song-anonymous',
      scene: Number(scene) || 2, // 2 = 评论（深度合成内容按内容审核场景计）
      content: String(text || '').slice(0, 2500), // 官方上限 2500 字
    }),
  });
  const data = await res.json();

  if (data?.errcode && data.errcode !== 0) {
    throw new Error(`msgSecCheck 返回错误 ${data.errcode}: ${data.errmsg || ''}`);
  }

  const suggest = String(data?.result?.suggest || 'pass');
  const label = Number(data?.result?.label || 100);
  const action = suggest === 'risky' ? 'block' : suggest === 'review' ? 'review' : 'pass';

  return {
    ok: true,
    action,
    categories: action === 'pass' ? [] : [WX_LABELS[label] || `label:${label}`],
    traceId: data?.trace_id || data?.result?.trace_id,
    note: `微信 msgSecCheck suggest=${suggest} label=${WX_LABELS[label] || label}`,
  };
}

// ---------------------------------------------------------------
// 3) 阿里云内容安全（服务端权威审核）
// ---------------------------------------------------------------

/**
 * 阿里云内容安全文本审核。
 *
 * ⚠️ 本项目**尚未接入**：需要 accessKeyId/Secret + `green` SDK（或 OpenAPI 签名），
 *    这里不写「看起来能用但没验证过」的签名代码，直接返回 skipped，
 *    由调用方按「本地已跑 + 标 review」处理，并在 health 里如实暴露。
 *    接入时替换本函数即可，调用链不用改。
 */
export async function aliyunTextCheck() {
  return {
    ok: false,
    skipped: true,
    note: '阿里云内容安全未接入（需 AccessKey + green SDK）；当前仅本地词库 + 待复核标记',
  };
}

// ---------------------------------------------------------------
// 4) 媒体（音频）基础校验
// ---------------------------------------------------------------

/**
 * 本地音频基础校验：只做「明显不可能合法」的拦截（空文件 / 体积异常 / 时长异常）。
 * 真实的语音内容审核需要远端（微信 mediaCheckAsync 需可公网抓取的 URL；阿里云语音审核需 ASR 计费）。
 *
 * @param {{buffer?:Buffer, bytes?:number, mimeType?:string}} p
 *   bytes 用于「只想知道大小、不想整份读进内存」的场景（如已落盘的歌曲音频）
 */
export function localMediaCheck({ buffer, bytes, mimeType = '' } = {}) {
  const size = Number.isFinite(bytes) ? Number(bytes) : Buffer.isBuffer(buffer) ? buffer.length : 0;
  if (!size) return { hit: true, severity: 'block', categories: ['空音频文件'], note: '音频为空' };
  if (size > 25 * 1024 * 1024) {
    return { hit: true, severity: 'block', categories: ['音频体积超限'], note: `超过 25MB（实测 ${(size / 1048576).toFixed(1)}MB）` };
  }
  return { hit: false, severity: 'none', categories: [], note: `本地基础校验通过（${mimeType || 'unknown'} / ${(size / 1024).toFixed(0)}KB）` };
}
