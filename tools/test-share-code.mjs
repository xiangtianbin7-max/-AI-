// 歌曲小程序码与分享回流单测（零网络）：短码分配 / 复用 / 解析、作者成就数据（听了几次、几位也做了一首）。
// 运行：node tools/test-share-code.mjs

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let pass = 0, fail = 0;
const fails = [];
function ok(c, n, e = '') { if (c) { pass++; console.log(`  ✓ ${n}`); } else { fail++; fails.push(n); console.log(`  ✗ ${n} ${e ? '→ ' + e : ''}`); } }
function eq(a, b, n) { ok(JSON.stringify(a) === JSON.stringify(b), n, `期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`); }
function section(t) { console.log(`\n${t}`); }

const tmp = mkdtempSync(path.join(tmpdir(), 'sharecode-'));
process.env.ANALYTICS_STORE_DIR = path.join(tmp, 'analytics');
process.env.SHARE_CODE_STORE_DIR = path.join(tmp, 'sharecodes');

const S = await import('../server/store/shareCodeStore.js');
const A = await import('../server/store/analyticsStore.js');
const { closeAll } = await import('../server/store/db.js');

try {
  section('一、短码：放得进小程序码的 scene，同一首歌复用同一个码');
  const jobA = 'job_1735000000000_abc123';
  const jobB = 'job_' + 'f'.repeat(32);
  const a0 = S.shareCodeFor({ jobId: jobA, side: 0 });
  const a1 = S.shareCodeFor({ jobId: jobA, side: 1 });
  const b0 = S.shareCodeFor({ jobId: jobB, side: 0 });
  ok(S.isShareCode(a0) && a0.length === S.SHARE_CODE_LENGTH, '短码是 10 位字母数字');
  ok(`s=${a0}`.length <= 32, 'scene "s=<短码>" 不超过微信 32 字符上限');
  eq(S.shareCodeFor({ jobId: jobA, side: 0 }), a0, '同一首歌再取，返回同一个码');
  ok(a0 !== a1, 'A 面、B 面各有自己的码');
  ok(b0 !== a0, '不同作品码不同');
  eq(S.shareCodeFor({ jobId: jobA, side: 7 }), a0, 'side 只认 0/1，其余按 A 面');
  eq(S.resolveShareCode(a1), { jobId: jobA, side: 1 }, '短码解析回 jobId + 面');
  eq(S.resolveShareCode(b0), { jobId: jobB, side: 0 }, '32 位十六进制 jobId 也能解析');
  eq(S.resolveShareCode('ZZZZZZZZZZ'), null, '不存在的码 → null');
  eq(S.resolveShareCode("a0' OR 1=1"), null, '格式不对的码直接拒绝');
  let threw = false;
  try { S.shareCodeFor({ jobId: '../etc/passwd' }); } catch { threw = true; }
  ok(threw, '非法 jobId 不发码');
  const many = new Set();
  for (let i = 0; i < 200; i++) many.add(S.shareCodeFor({ jobId: `job_${1000 + i}_x`, side: 0 }));
  eq(many.size, 200, '200 首歌 200 个不同的码');

  section('二、作者成就：朋友听了几次、几位朋友也做了一首');
  const owner = 'u_owner_1';
  A.recordServerEvent('share_view', owner, { jobId: jobA, ownerId: owner, side: 0 });
  A.recordServerEvent('share_view', owner, { jobId: jobA, ownerId: owner, side: 0 });
  A.recordServerEvent('share_view', owner, { jobId: jobA, ownerId: owner, side: 1 });
  A.recordServerEvent('share_view', owner, { jobId: jobB, ownerId: owner }); // 旧事件没有 side → 算 A 面
  A.recordServerEvent('share_view', 'u_other', { jobId: 'job_other_1', ownerId: 'u_other', side: 0 });
  // 两位朋友从 jobA 来做了歌（其中一位提交了两次），作者自己用 ref 指自己不算
  A.recordServerEvent('generate_submit', 'u_friend_1', { jobId: 'job_f1_a', ref: jobA });
  A.recordServerEvent('generate_submit', 'u_friend_1', { jobId: 'job_f1_b', ref: jobA });
  A.recordServerEvent('generate_submit', 'u_friend_2', { jobId: 'job_f2_a', ref: jobA });
  A.recordServerEvent('generate_submit', owner, { jobId: 'job_self', ref: jobA });
  A.recordServerEvent('generate_submit', 'u_friend_3', { jobId: 'job_f3_a', ref: 'job_other_1' });
  A.recordServerEvent('generate_submit', 'u_plain', { jobId: 'job_plain' });

  const r = A.shareReach(owner);
  eq(r.listens[`${jobA}:0`], 2, 'jobA 的 A 面被打开 2 次');
  eq(r.listens[`${jobA}:1`], 1, 'jobA 的 B 面被打开 1 次');
  eq(r.listens[`${jobB}:0`], 1, '没有 side 的旧事件算 A 面');
  eq(r.listens['job_other_1:0'], undefined, '别人的歌不算进来');
  eq(r.made[jobA], 2, '两位朋友也做了一首（同一人提交两次只算一位，作者自己不算）');
  eq(r.made.job_other_1, undefined, '别人的歌带来的创作不算进来');
  eq(A.shareReach('').listens, {}, '没有作者 ID → 空结果');
  eq(A.shareReach('u_nobody'), { listens: {}, made: {} }, '没人听过 → 空结果');

  section('三、事件白名单：side 是数字、ref 只收短标识');
  A.recordServerEvent('share_view', 'u_owner_2', { jobId: jobA, ownerId: 'u_owner_2', side: '1', extra: 'drop-me' });
  A.recordServerEvent('generate_submit', 'u_friend_9', { jobId: 'job_x', ref: 'job_<script>alert(1)</script>' });
  const r2 = A.shareReach('u_owner_2');
  eq(r2.listens[`${jobA}:1`], 1, '字符串 "1" 也认成 B 面');
  const tl = A.userTimeline('u_friend_9');
  const sub = tl.find((e) => e.event === 'generate_submit');
  ok(sub && !/[<>()]/.test(JSON.stringify(sub.props || {})), 'ref 里的符号被清掉');
} finally {
  closeAll();
  try { rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows 偶尔锁文件，忽略 */ }
}

console.log(`\n通过: ${pass}  失败: ${fail}  合计: ${pass + fail}`);
if (fail) {
  console.log('失败项：\n  - ' + fails.join('\n  - '));
  process.exit(1);
}
