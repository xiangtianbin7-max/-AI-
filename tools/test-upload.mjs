// 两阶段上传单测
//
// 守三条：
//   1. 大小与空内容必须在**上传阶段**就拒掉（更早拦在花钱之前）
//   2. 上传 → 生成 → 消费后删除，不能把临时音频永久留在盘上
//   3. audioId 不可穿越目录（safeId）

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let pass = 0, fail = 0; const fails = [];
function ok(c, n, e = '') { if (c) { pass++; console.log(`  ✓ ${n}`); } else { fail++; fails.push(n); console.log(`  ✗ ${n} ${e ? '→ ' + e : ''}`); } }
function eq(a, b, n) { ok(a === b, n, `期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`); }
function section(t) { console.log(`\n${t}`); }

const tmp = mkdtempSync(path.join(tmpdir(), 'upload-'));
process.env.UPLOAD_DIR = tmp;
process.env.UPLOAD_MAX_BYTES = String(1024 * 1024); // 1MB，便于测上限
const U = await import('../server/store/uploadStore.js');

section('一、参数校验');

ok(!(await U.saveUpload({ bytes: null })).ok, '非二进制被拒');
eq((await U.saveUpload({ bytes: null })).reason, 'not_buffer', '原因：不是 buffer');
ok(!(await U.saveUpload({ bytes: Buffer.alloc(0) })).ok, '空内容被拒');
eq((await U.saveUpload({ bytes: Buffer.alloc(0) })).reason, 'empty', '原因：空');
const big = await U.saveUpload({ bytes: Buffer.alloc(2 * 1024 * 1024) });
ok(!big.ok, '⚠️ 超过上限被拒（不会把 2MB 写进盘）');
eq(big.reason, 'too_large', '原因：过大');

section('二、保存与读取往返');

const audio = Buffer.from('FAKE-MP3-BYTES-0123456789');
const s = await U.saveUpload({ bytes: audio, mimeType: 'audio/mpeg', userId: 'u1', deviceId: 'dev_a' });
ok(s.ok, '保存成功');
ok(/^up_[a-z0-9_]+$/.test(s.audioId), `audioId 格式安全（${s.audioId}）`);
eq(s.bytes, audio.length, '回显字节数');

const r = await U.readUpload(s.audioId);
ok(r.ok, '读取成功');
ok(Buffer.compare(r.bytes, audio) === 0, '⚠️ 字节往返一致（音频不会损坏）');
eq(r.meta.mimeType, 'audio/mpeg', '元数据保留 mimeType');
eq(r.meta.userId, 'u1', '元数据保留 userId');

section('三、路径穿越防护');

ok(!(await U.readUpload('../../server')).ok, '相对路径 audioId 被拒');
ok(!(await U.readUpload('')).ok, '空 audioId 被拒');
eq((await U.readUpload('nope_not_exist')).reason, 'not_found', '不存在的 audioId → not_found');

section('四、消费后删除');

const s2 = await U.saveUpload({ bytes: audio, userId: 'u1' });
ok((await U.readUpload(s2.audioId)).ok, '删除前可读');
await U.deleteUpload(s2.audioId);
ok(!(await U.readUpload(s2.audioId)).ok, '删除后不可读');
ok((await U.deleteUpload(s2.audioId)).ok, '重复删除不报错（幂等）');

section('五、过期清理与统计');

const st0 = await U.getUploadStats();
ok(st0.count >= 1, `统计可用（${st0.count} 个待消费）`);
eq(st0.maxBytes, 1024 * 1024, '统计回显上限配置');

const dry = await U.sweepUploads({ maxAgeSec: 0, dryRun: true });
ok(dry.ok && dry.removed >= 1, `dryRun 报告待清理数（${dry.removed}）`);
ok(dry.dryRun === true, 'dryRun 标记为真');
ok((await U.getUploadStats()).count === st0.count, '⚠️ dryRun 不真的删除');

const real = await U.sweepUploads({ maxAgeSec: 0 });
ok(real.removed >= 1, `真实清理生效（${real.removed} 个）`);
eq((await U.getUploadStats()).count, 0, '清理后归零');

const sw2 = await U.sweepUploads({ maxAgeSec: 999999 });
eq(sw2.removed, 0, '未过期的不会被误删');

rmSync(tmp, { recursive: true, force: true });
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) { console.log('失败项：\n - ' + fails.join('\n - ')); process.exit(1); }
