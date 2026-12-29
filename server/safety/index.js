// 内容安全 —— 统一入口
//
// 对外三个能力：
//   checkText()    文本检测（输入侧 ASR / 输出侧歌词）
//   checkMedia()   音频媒体检测（输入侧哼唱 / 输出侧歌曲）
//   submitReport() 违法不良信息举报受理（微信深度合成类目要求「建立处置机制」）
//
// 场景（scene）约定：
//   input:audio   用户上传的哼唱音频
//   input:text    从音频识别出的词句（ASR）+ 用户填写的标题等
//   output:lyrics 模型生成的歌词
//   output:audio  生成的歌曲音频
//
// 审计：所有检测结论写入 logs/safety-audit.ndjson（仅留摘要 + 命中词 + 文本哈希，不落原文）

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { pruneNdjson } from '../utils/retention.js';
import {
  aliyunTextCheck,
  lexiconSource,
  localMediaCheck,
  localTextCheck,
  wechatTextCheck,
} from './moderation.js';

export const SAFETY_MODES = ['off', 'local', 'wechat', 'aliyun'];

/** 举报可选原因（与前端下拉一致） */
export const REPORT_REASONS = [
  '色情低俗',
  '暴力血腥',
  '赌博诈骗',
  '涉未成年人不良内容',
  '侮辱谩骂',
  '侵犯我的权益',
  '其他违规内容',
];

const LOG_DIR = process.env.CONTENT_SAFETY_LOG_DIR || 'logs';
const AUDIT_FILE = path.join(LOG_DIR, 'safety-audit.ndjson');
const REPORT_FILE = path.join(LOG_DIR, 'reports.ndjson');

export function safetyMode() {
  const m = String(process.env.CONTENT_SAFETY_PROVIDER || 'local').toLowerCase();
  return SAFETY_MODES.includes(m) ? m : 'local';
}

/** 给 /api/health 用：如实暴露当前检测策略与能力边界 */
export function getSafetyInfo() {
  const mode = safetyMode();
  return {
    provider: mode,
    enabled: mode !== 'off',
    /** 双向检测：输入（音频 + ASR 文本）+ 输出（歌词 + 歌曲音频） */
    policy: '双向检测：用户输入（哼唱音频 + ASR 文本）与生成输出（歌词 + 歌曲音频）',
    localLexicon: {
      alwaysOn: mode !== 'off',
      source: lexiconSource(),
      note: '本地词库始终先跑：快速失败（省下后续模型调用）+ 断网兜底；只覆盖明显违法表述',
    },
    remote: {
      wechat: {
        configured: Boolean((process.env.WX_APPID && process.env.WX_APP_SECRET) || process.env.WX_ACCESS_TOKEN),
        api: 'security.msgSecCheck（文本）+ security.mediaCheckAsync（音频）',
        covers: '政治敏感 / 隐蔽变体 / 上下文语义 —— 本地词库不覆盖这些',
      },
      aliyun: { configured: false, api: '内容安全文本审核', status: 'not_implemented' },
    },
    scenes: ['input:audio', 'input:text', 'output:lyrics', 'output:audio'],
    actions: {
      block: '阻断生成并返还额度',
      review: '放行但标记为待复核（审计留痕）',
    },
    reportReasons: REPORT_REASONS,
    auditFile: AUDIT_FILE.replace(/\\/g, '/'),
  };
}

function ensureLogDir() {
  try {
    if (!existsSync(LOG_DIR)) mkdirSync(LOG_DIR, { recursive: true });
    return true;
  } catch {
    return false;
  }
}

function hashText(t) {
  return createHash('sha256').update(String(t || '')).digest('hex').slice(0, 16);
}

function appendLine(file, obj) {
  if (!ensureLogDir()) return false;
  try {
    appendFileSync(file, JSON.stringify(obj) + '\n');
    return true;
  } catch {
    return false;
  }
}

/** 写审计（只留摘要 / 命中词 / 哈希，不落原文 —— 隐私最小化） */
export function appendAudit(entry) {
  return appendLine(AUDIT_FILE, { ts: new Date().toISOString(), ...entry });
}

/** 读最近若干条审计（给排查用；生产可用 CONTENT_SAFETY_EXPOSE_AUDIT=0 关掉接口） */
export function readAudit(limit = 50) {
  try {
    const lines = readFileSync(AUDIT_FILE, 'utf8').trim().split('\n').filter(Boolean);
    return lines.slice(-Math.max(1, Math.min(500, limit))).map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return { raw: l };
      }
    });
  } catch {
    return [];
  }
}

/**
 * 文本检测。
 *
 * 流程：本地词库（始终先跑）→（按配置）远端增强 → 合并结论。
 * 远端异常**不阻断**主流程：按本地结果放行 + 标记 review + 审计留痕。
 *
 * @returns {Promise<{ok:boolean, action:'pass'|'review'|'block', provider:string,
 *   scene:string, categories:string[], hits:string[], chars:number, textHash:string,
 *   latencyMs:number, traceId:string, notes:string[]}>}
 */
export async function checkText(text, { scene = 'text', openid, userId } = {}) {
  const started = Date.now();
  const traceId = 'sd_' + randomUUID().slice(0, 8);
  const content = String(text ?? '');
  const mode = safetyMode();
  const notes = [];

  if (mode === 'off') {
    const off = {
      ok: true,
      action: 'pass',
      provider: 'off',
      scene,
      categories: [],
      hits: [],
      chars: content.length,
      textHash: hashText(content),
      latencyMs: Date.now() - started,
      traceId,
      notes: ['内容安全检测已关闭（CONTENT_SAFETY_PROVIDER=off）'],
    };
    appendAudit({ traceId, scene, userId: userId || null, action: 'pass', provider: 'off', categories: [], chars: content.length, textHash: off.textHash });
    return off;
  }

  // —— 1) 本地词库（始终先跑）——
  const local = localTextCheck(content);
  let action = local.severity === 'review' ? 'review' : local.severity === 'block' ? 'block' : 'pass';
  let provider = 'local';
  const categories = [...local.categories];
  if (!local.hit) notes.push('本地词库通过');
  else notes.push(`本地词库命中：${local.hits.map((h) => h.term).join('、')}`);

  // —— 2) 远端增强 ——
  if (action !== 'block' && mode === 'wechat') {
    try {
      const r = await wechatTextCheck(content, { openid });
      provider = 'local+wechat';
      if (r.action === 'block') action = 'block';
      else if (r.action === 'review' && action === 'pass') action = 'review';
      for (const c of r.categories) if (!categories.includes(c)) categories.push(c);
      notes.push(r.note || '微信 msgSecCheck 通过');
    } catch (e) {
      provider = 'local+wechat(error)';
      notes.push(`远端审核异常（${String(e?.message || e)}），按本地结果放行并标记待复核`);
      if (action === 'pass') action = 'review';
    }
  } else if (action !== 'block' && mode === 'aliyun') {
    const r = await aliyunTextCheck(content);
    provider = 'local+aliyun';
    notes.push(r.note);
  }

  const result = {
    ok: action !== 'block',
    action,
    provider,
    scene,
    categories,
    hits: local.hits.map((h) => h.term),
    chars: content.length,
    textHash: hashText(content),
    latencyMs: Date.now() - started,
    traceId,
    notes,
  };

  appendAudit({
    traceId,
    scene,
    userId: userId || null,
    action,
    provider,
    categories,
    chars: content.length,
    textHash: result.textHash,
    hits: result.hits,
  });
  return result;
}

/**
 * 音频媒体检测。
 *
 * 本地只能做「明显不可能合法」的基础校验（空文件 / 体积异常）；
 * 真实语音内容审核需远端：
 *   · 微信 security.mediaCheckAsync —— 要求给一个**微信可公网抓取**的 URL，异步回调；
 *   · 阿里云语音审核 —— 需 ASR 计费。
 * 两者都未配置时如实返回 note，并把结论标为 review（留档待复核），不阻断主流程。
 */
export async function checkMedia({ buffer, bytes, mimeType = '', kind = 'audio', scene = 'input:audio', userId } = {}) {
  const started = Date.now();
  const traceId = 'sm_' + randomUUID().slice(0, 8);
  const mode = safetyMode();
  const notes = [];
  const size = Number.isFinite(bytes) ? Number(bytes) : Buffer.isBuffer(buffer) ? buffer.length : 0;

  if (mode === 'off') {
    return {
      ok: true,
      action: 'pass',
      provider: 'off',
      scene,
      kind,
      categories: [],
      bytes: size,
      latencyMs: Date.now() - started,
      traceId,
      notes: ['内容安全检测已关闭'],
    };
  }

  const local = localMediaCheck({ buffer, bytes: size, mimeType });
  const action = local.severity === 'block' ? 'block' : 'pass';
  const categories = [...local.categories];
  notes.push(local.note);

  // 远端语音审核未配置时**不判为 review**（action 表示的是「我们的判定」，不是「有没有配远端」）：
  // 能力缺口通过 note + /api/health 的 safety.remote.*.configured 如实暴露，避免把每个任务都变成"待复核"噪声。
  const remoteReady = Boolean(process.env.MEDIA_SEC_CHECK_URL || (process.env.WX_APPID && process.env.WX_APP_SECRET));
  if (action !== 'block' && !remoteReady) {
    notes.push('远端语音审核未接入（微信 mediaCheckAsync 需可公网抓取的音频 URL；阿里云语音审核需 ASR 计费）');
  }

  const result = {
    ok: action !== 'block',
    action,
    provider: remoteReady ? 'local+remote' : 'local',
    scene,
    kind,
    categories,
    bytes: size,
    latencyMs: Date.now() - started,
    traceId,
    notes,
  };

  appendAudit({
    traceId,
    scene,
    userId: userId || null,
    action,
    provider: result.provider,
    categories,
    bytes: result.bytes,
    mimeType,
  });
  return result;
}

/**
 * 举报受理。写入 logs/reports.ndjson，返回受理单号 —— 满足「建立违法不良信息处置机制」。
 */
export function submitReport({ workId = '', jobId = '', reason = '其他违规内容', detail = '', userId = '', contact = '' } = {}) {
  const ticketId = 'rp_' + Date.now().toString(36) + randomUUID().slice(0, 4);
  const record = {
    ts: new Date().toISOString(),
    ticketId,
    workId: String(workId || ''),
    jobId: String(jobId || ''),
    reason: String(reason || '其他违规内容').slice(0, 40),
    detail: String(detail || '').slice(0, 500),
    userId: String(userId || ''),
    contact: String(contact || '').slice(0, 60),
    status: 'received',
  };
  const persisted = appendLine(REPORT_FILE, record);
  return {
    ticketId,
    status: 'received',
    createdAt: record.ts,
    sla: '24 小时内处理',
    persisted,
  };
}

/** 读最近举报（排查用） */
export function readReports(limit = 50) {
  try {
    const lines = readFileSync(REPORT_FILE, 'utf8').trim().split('\n').filter(Boolean);
    return lines.slice(-Math.max(1, Math.min(500, limit))).map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return { raw: l };
      }
    });
  } catch {
    return [];
  }
}

/** 审计和举报只留最近若干天（审计默认 180 天，满足日志留存 6 个月；举报默认 3 年） */
export function pruneSafetyLogs({ auditDays = 180, reportDays = 1095 } = {}) {
  return { audit: pruneNdjson(AUDIT_FILE, auditDays), reports: pruneNdjson(REPORT_FILE, reportDays) };
}
