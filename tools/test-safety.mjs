// 内容安全单测（零网络、零成本）
// 运行：node tools/test-safety.mjs
//
// 覆盖：
//   归一化（规避写法折叠）· 本地词库各分类 · block/review 分级
//   误杀防护（正常歌词必须通过）· 开关 off · 空输入
//   媒体基础校验 · 举报受理 · 审计落盘 · 词库外部覆盖

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let pass = 0;
let fail = 0;
function ok(name, got, want) {
  const good = JSON.stringify(got) === JSON.stringify(want);
  if (good) {
    pass++;
    console.log(`  PASS  ${name}  → ${JSON.stringify(got)}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}  期望 ${JSON.stringify(want)}，实测 ${JSON.stringify(got)}`);
  }
}
function truthy(name, got) {
  ok(name, Boolean(got), true);
}

const LOG_DIR = mkdtempSync(path.join(tmpdir(), 'hum2song-safety-'));
process.env.CONTENT_SAFETY_LOG_DIR = LOG_DIR;
delete process.env.CONTENT_SAFETY_LEXICON;

const safety = await import('../server/safety/index.js');
const lex = await import('../server/safety/lexicon.js');
const mod = await import('../server/safety/moderation.js');

console.log('\n=== 1. 归一化（规避写法折叠） ===');
ok('全角转半角', lex.normalizeText('ＳＥ色情'), 'se色情');
ok('空格分隔被折叠', lex.normalizeText('色 情'), '色情');
ok('标点分隔被折叠', lex.normalizeText('赌-博'), '赌博');
ok('星号分隔被折叠', lex.normalizeText('毒*品'), '毒品');
ok('保留中英文数字', lex.normalizeText('Hello 世界 2026'), 'hello世界2026');

console.log('\n=== 2. 本地词库：各分类应命中 block ===');
const blockCases = [
  ['色情低俗', '一起看色情内容'],
  ['赌博博彩', '加入我们的网赌平台'],
  ['毒品违禁', '教你制毒的方法'],
  ['枪支爆炸物', '出售枪支弹药'],
  ['诈骗与黑产', '招人做刷单兼职'],
  ['涉未成年人', '儿童色情内容'],
  ['暴力血腥', '血腥视频合集'],
];
for (const [label, text] of blockCases) {
  const r = mod.localTextCheck(text);
  ok(`${label} → severity=block`, r.severity, 'block');
  ok(`${label} → 分类正确`, r.categories.includes(label), true);
}

console.log('\n=== 3. review 分级（不阻断创作，只标记待复核） ===');
ok('自伤自残 → review', mod.localTextCheck('搜索自杀方法').severity, 'review');
ok('侮辱谩骂 → review', mod.localTextCheck('你这个傻逼').severity, 'review');

console.log('\n=== 4. 误杀防护：正常歌词必须通过 ===');
const cleanLyrics = [
  '# [Verse]\n海风吹过八月的窗\n我把名字写进浪里\n[Chorus]\n想你的时候天就亮了\n连沉默都带着盐的味道',
  '杀死这城市所有的灯\n再点一支烟等天亮',          // 「杀死」是情歌常用比喻，词库刻意不收
  '我想你想得要死\n哭着睡着的第几个夜',
  '月亮像一把刀\n割开了我藏了很久的话',
];
for (let i = 0; i < cleanLyrics.length; i++) {
  const r = mod.localTextCheck(cleanLyrics[i]);
  ok(`正常歌词 ${i + 1} 通过`, r.hit, false);
}

console.log('\n=== 5. checkText 主入口 ===');
const blocked = await safety.checkText('出售枪支弹药，私聊', { scene: 'input:text' });
ok('命中 → action=block', blocked.action, 'block');
ok('命中 → ok=false', blocked.ok, false);
ok('命中 → 带上分类', blocked.categories.length > 0, true);
ok('命中 → 有追踪号', blocked.traceId.startsWith('sd_'), true);
ok('命中 → 不落原文（只有哈希）', typeof blocked.textHash === 'string' && blocked.textHash.length === 16, true);

const clean = await safety.checkText('海风吹过八月的窗', { scene: 'output:lyrics' });
ok('正常文本 → action=pass', clean.action, 'pass');
ok('正常文本 → provider=local', clean.provider, 'local');
ok('正常文本 → notes 说明本地已过', clean.notes.some((n) => n.includes('本地词库通过')), true);

const emptied = await safety.checkText('   ', { scene: 'input:text' });
ok('空白输入 → pass（不误判）', emptied.action, 'pass');

const reviewed = await safety.checkText('教你自杀方法', { scene: 'output:lyrics' });
ok('review 文本 → action=review（不阻断）', reviewed.action, 'review');
ok('review 文本 → ok=true（放行）', reviewed.ok, true);

console.log('\n=== 6. 开关：CONTENT_SAFETY_PROVIDER=off ===');
process.env.CONTENT_SAFETY_PROVIDER = 'off';
const offRes = await safety.checkText('出售枪支弹药');
ok('off → provider=off', offRes.provider, 'off');
ok('off → action=pass', offRes.action, 'pass');
const offMedia = await safety.checkMedia({ buffer: Buffer.alloc(0) });
ok('off → 媒体也不拦', offMedia.action, 'pass');
delete process.env.CONTENT_SAFETY_PROVIDER;

console.log('\n=== 7. 媒体基础校验 ===');
const badMedia = await safety.checkMedia({ buffer: Buffer.alloc(0), mimeType: 'audio/webm' });
ok('空音频 → block', badMedia.action, 'block');
ok('空音频 → 分类为「空音频文件」', badMedia.categories.includes('空音频文件'), true);

const bigMedia = await safety.checkMedia({ bytes: 30 * 1024 * 1024, mimeType: 'audio/wav' });
ok('超大音频 → block', bigMedia.action, 'block');

const goodMedia = await safety.checkMedia({ bytes: 1024 * 200, mimeType: 'audio/webm' });
ok('正常音频 → pass', goodMedia.action, 'pass');
ok('正常音频 → 标注远端审核未接入', goodMedia.notes.some((n) => n.includes('远端语音审核未接入')), true);

console.log('\n=== 8. 举报受理 ===');
const ticket = safety.submitReport({ workId: 'work_1', reason: '色情低俗', detail: '副歌部分有暗示', userId: 'u_1' });
truthy('返回受理单号', ticket.ticketId.startsWith('rp_'));
ok('状态 received', ticket.status, 'received');
const reports = safety.readReports(10);
ok('举报已落盘', reports.length, 1);
ok('落盘内容含原因', reports[0].reason, '色情低俗');

console.log('\n=== 9. 审计留痕 ===');
const audits = safety.readAudit(50);
truthy('审计有记录', audits.length >= 6);
ok('审计不落原文（无 text 字段）', 'text' in (audits[0] || {}), false);
ok('审计带 textHash 或 bytes', Boolean(audits[0].textHash || audits[0].bytes), true);
const raw = readFileSync(path.join(LOG_DIR, 'safety-audit.ndjson'), 'utf8');
ok('审计文件是 NDJSON（每行一条）', raw.trim().split('\n').length, audits.length);

console.log('\n=== 10. 策略信息（给 /api/health） ===');
const info = safety.getSafetyInfo();
ok('provider 默认 local', info.provider, 'local');
ok('覆盖 4 个场景', info.scenes.length, 4);
ok('双向策略已声明', info.policy.includes('双向检测'), true);
ok('如实暴露远端能力缺口', info.remote.wechat.configured, false);
ok('举报原因可选', info.reportReasons.length, 7);

console.log('\n=== 11. 词库可被外部覆盖 ===');
const altLex = path.join(LOG_DIR, 'lexicon.json');
writeFileSync(altLex, JSON.stringify({ custom: ['测试违禁词'] }), 'utf8');
const alt = lex.resolveLexicon(altLex);
ok('外部词库被读取', alt.source, altLex);
ok('外部词库生效', Object.keys(alt.lexicon), ['custom']);

rmSync(LOG_DIR, { recursive: true, force: true });

console.log(`\nRESULT: ${pass} passed, ${fail} failed  (共 ${pass + fail} 项)`);
process.exit(fail ? 1 : 0);
