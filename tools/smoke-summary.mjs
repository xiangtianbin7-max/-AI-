// 从 .ui-smoke.txt 里抽出一份可信的步骤摘要。
//
// 输出结构（每个步骤由一行 ===== 分隔）：
//   [NN-步骤名]  → <返回值>   OK
//   --------------------------------------------------------------------------   <- 分隔线
//   <页面正文快照（可能多行）...>
//
// 关键：OK / 缺:xxx 标记并**不在块尾**，而在「分隔线之前的第一段」的末尾。
//   - 普通步骤：head 行本身就带 OK，例如 `[02-首页-试听]  → OK_ID: ...  OK`
//   - body() 步骤：head 行是正文首行，OK 落在第一段正文的最后一行，例如 `... REC / HO   OK`
// 所以必须先按分隔线切出第一段，再判断段尾是否为 OK。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const proj = path.resolve(here, '..');
const rawPath = path.join(proj, '.ui-smoke.txt');
const outPath = path.join(proj, '.ui-smoke-summary.txt');

const t = fs.readFileSync(rawPath, 'utf8');
const blocks = t
  .split(/^={20,}\s*$/m)
  .map((b) => b.trim())
  .filter(Boolean);

const steps = [];
const other = [];

for (const b of blocks) {
  const ls = b.split('\n').map((l) => l.trimEnd());
  const head = ls.find((l) => /^\[\d\d-/.test(l));
  if (!head) {
    other.push(b);
    continue;
  }

  // 分隔线之前的第一段 = head 行 + 首段正文；OK 标记落在这段的末尾
  const sepIdx = ls.findIndex((l) => /^-{20,}$/.test(l));
  const segLines = (sepIdx >= 0 ? ls.slice(0, sepIdx) : ls).filter((l) => l.trim().length);
  const seg = segLines.join('\n').trim();

  const tag = head.replace(/\s+→.*$/, '').trim();
  const headRet = head.replace(/^\[[^\]]+\]\s*→\s*/, '').trim();
  // body() 步骤的 headRet 往往是正文首行噪声，用段尾一行作为更可读的摘要
  const tailLine = segLines[segLines.length - 1] || '';
  const summary = headRet && !/^\d\d:\d\d$/.test(headRet) ? headRet : tailLine;

  const okBlock = /\s+OK\s*$/.test(seg); // 段尾是 OK
  const missMatch = seg.match(/缺:[^\n]*$/m);
  const missing = missMatch ? missMatch[0].trim() : '';

  steps.push({ tag, summary, okBlock, missing });
}

const pass = steps.filter((s) => s.okBlock && !s.missing);
const fail = steps.filter((s) => !s.okBlock || s.missing);

const out = [];
out.push('=== 界面走查摘要 ===');
out.push(`步骤总数: ${steps.length}`);
out.push(`通过(PASS): ${pass.length}`);
out.push(`异常(FAIL): ${fail.length}`);
out.push('');
for (const s of steps) {
  const flag = s.okBlock && !s.missing ? 'PASS' : 'FAIL';
  out.push(`  ${flag}  ${s.tag}  →  ${s.summary.slice(0, 72)}`);
}
if (fail.length) {
  out.push('');
  out.push('--- 异常明细 ---');
  for (const b of fail) out.push(`  ${b.tag}: ${b.missing || '段尾未见 OK'}`);
}
if (other.length) {
  out.push('');
  out.push(`--- 其他非步骤块: ${other.length} 段 ---`);
}

// 追加原始汇总区（问题/网络/控制台）
const i = t.indexOf('【问题汇总】');
out.push('');
out.push(i >= 0 ? t.slice(i).trim() : '（未找到汇总区）');

fs.writeFileSync(outPath, out.join('\n'), 'utf8');
console.log(`steps=${steps.length} pass=${pass.length} fail=${fail.length}`);
