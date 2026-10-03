// 幂等键单测
//
// 守三条（都直接对应真金白银）：
//   1. 同一把钥匙第二次提交必须重放，**绝不能二次扣费**
//   2. 并发同 key 只能有一个 fresh（否则两个请求各开一单 = 两次 ¥0.36）
//   3. 失败后允许重试（abandon），但成功后永久重放 —— 语义不能反

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let pass = 0, fail = 0; const fails = [];
function ok(c, n, e = '') { if (c) { pass++; console.log(`  ✓ ${n}`); } else { fail++; fails.push(n); console.log(`  ✗ ${n} ${e ? '→ ' + e : ''}`); } }
function eq(a, b, n) { ok(a === b, n, `期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`); }
function section(t) { console.log(`\n${t}`); }

const tmp = mkdtempSync(path.join(tmpdir(), 'idem-'));
process.env.IDEMPOTENCY_DIR = tmp;
const I = await import('../server/store/idempotencyStore.js');

section('一、参数校验');

ok(!(await I.claim({ key: '', userId: 'u1' })).ok, '空 key 被拒');
ok(!(await I.claim({ key: 'k', userId: '' })).ok, '空 userId 被拒');
ok(!(await I.claim({ key: 'k'.repeat(201), userId: 'u1' })).ok, '超长 key 被拒');
eq((await I.claim({ key: '', userId: 'u1' })).error, 'missing_key', '原因：缺 key');

section('二、首次占位与重放');

const c1 = await I.claim({ key: 'k1', userId: 'u1' });
ok(c1.ok && c1.fresh, '首次 claim 拿到 fresh');
eq(c1.record.state, 'in_flight', '初始状态为进行中');

const c2 = await I.claim({ key: 'k1', userId: 'u1' });
ok(!c2.fresh && c2.inFlight, '⚠️ 进行中再次提交 → inFlight（前端应去轮询原 job）');

const resp = { jobId: 'job_1', status: 'processing' };
const fin = await I.finish({ key: 'k1', userId: 'u1' }, { status: 202, body: resp });
ok(fin.ok, 'finish 成功');

const c3 = await I.claim({ key: 'k1', userId: 'u1' });
ok(c3.replay, '完成后再次提交 → 重放');
eq(c3.record.status, 202, '重放原状态码');
eq(c3.record.body.jobId, 'job_1', '⚠️ 重放的是同一个 jobId（不会开新单、不会二次扣费）');

section('三、作用域与用户隔离');

const cOtherUser = await I.claim({ key: 'k1', userId: 'u2' });
ok(cOtherUser.fresh, '同 key 不同用户 → 视为新请求（一把钥匙不能跨用户复用）');
const cOtherScope = await I.claim({ key: 'k1', userId: 'u1', scope: 'upload' });
ok(cOtherScope.fresh, '同 key 不同 scope → 互不干扰');

section('四、并发：只能有一个 fresh');

const keys = Array.from({ length: 12 }, (_, i) => `conc_${i}`);
const results = await Promise.all(keys.map((k) => I.claim({ key: k, userId: 'u9' })));
eq(results.filter((r) => r.fresh).length, 12, '不同 key 各自 fresh');

const same = await Promise.all(Array.from({ length: 10 }, () => I.claim({ key: 'race', userId: 'u9' })));
const freshCount = same.filter((r) => r.fresh).length;
eq(freshCount, 1, '⚠️ 同 key 并发 10 次，只有 1 个 fresh（并发不会开出第二单）');
eq(same.filter((r) => r.inFlight).length, 9, '其余 9 个被告知进行中');

section('五、放弃与清理');

await I.claim({ key: 'ab', userId: 'u1' });
ok((await I.peek({ key: 'ab', userId: 'u1' })) !== null, '占位存在');
const ab = await I.abandon({ key: 'ab', userId: 'u1' });
ok(ab.ok, 'abandon 成功');
ok((await I.peek({ key: 'ab', userId: 'u1' })) === null, '记录已删除');
const re = await I.claim({ key: 'ab', userId: 'u1' });
ok(re.fresh, '⚠️ 失败后允许重试（偶发 500 不该让用户永远重试不了）');

const empty = await I.finish({ key: 'nope', userId: 'u1' }, { status: 200, body: {} });
ok(!empty.ok, '给不存在的记录 finish → 报错而非静默成功');

section('六、过期与统计');

await I.claim({ key: 'old', userId: 'u1' });
const oldFile = I.__test.fileFor('u1', 'generate', 'old', tmp);
const { utimesSync } = await import('node:fs');
utimesSync(oldFile, new Date(Date.now() / 1000 - 48 * 3600), new Date(Date.now() / 1000 - 48 * 3600));
const { writeFileSync, readFileSync } = await import('node:fs');
const patched = JSON.parse(readFileSync(oldFile, 'utf8'));
patched.createdAt = Date.now() - 48 * 3600 * 1000;
writeFileSync(oldFile, JSON.stringify(patched));
const oldAgain = await I.claim({ key: 'old', userId: 'u1' });
ok(oldAgain.fresh, '超过 TTL 的记录视为过期，可重新发起');

const st = await I.stats();
ok(st.total > 0, `统计可用（总数 ${st.total}）`);
ok(st.done + st.inFlight === st.total, 'done + inFlight = 总数');

// 专门造一条过期记录再清理（上面的 old 已被重新占位覆盖成新的了）
await I.claim({ key: 'sweepme', userId: 'u1' });
const sf = I.__test.fileFor('u1', 'generate', 'sweepme', tmp);
const rec = JSON.parse(readFileSync(sf, 'utf8'));
rec.createdAt = Date.now() - 48 * 3600 * 1000;
writeFileSync(sf, JSON.stringify(rec));
const sw = await I.sweep({ maxAgeSec: 3600 });
ok(sw.ok && sw.removed === 1, `清理过期记录（${sw.removed} 条，只删过期的）`);
ok((await I.peek({ key: 'sweepme', userId: 'u1' })) === null, '过期记录已消失');
ok((await I.stats()).total === st.total, '未过期的记录不受影响');

rmSync(tmp, { recursive: true, force: true });
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) { console.log('失败项：\n - ' + fails.join('\n - ')); process.exit(1); }
