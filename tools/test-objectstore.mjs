// 对象存储适配层单测（零网络、零真实密钥）
//
// 重点守住三件事：
//   1. key 目录化后**不能路径穿越** —— userId/jobId 来自客户端，拼出 ../../etc/passwd 就完了
//   2. 旧 flat 命名必须仍然能解析 —— 否则存量作品的音频链接全废
//   3. COS 未配置时必须**如实报错**，不能假装成功（不然音频悄悄丢）

import { mkdtempSync, rmSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let pass = 0;
let fail = 0;
const fails = [];

function ok(cond, name, extra = '') {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    fails.push(name);
    console.log(`  ✗ ${name} ${extra ? '→ ' + extra : ''}`);
  }
}
function eq(a, b, name) {
  ok(a === b, name, `期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`);
}
function section(t) {
  console.log(`\n${t}`);
}

const tmp = mkdtempSync(path.join(tmpdir(), 'objstore-'));
process.env.AUDIO_STORE_DIR = path.join(tmp, 'audio');
process.env.ASSET_DRIVER = 'local';
delete process.env.COS_BUCKET;
delete process.env.COS_REGION;
delete process.env.COS_SECRET_ID;
delete process.env.COS_SECRET_KEY;

const M = await import('../server/store/objectStore.js');
const { __test } = M;

section('一、key 构造与安全');

eq(M.audioKey({ userId: 'u1', jobId: 'j1', kind: 'full', ext: 'mp3' }), 'users/u1/j1/full.mp3', '目录化 key 基本形态');
eq(M.audioKey({ userId: 'u1', jobId: 'j1', kind: 'short', ext: 'mp3' }), 'users/u1/j1/short.mp3', 'short kind 生效');
// '../../etc' 里 4 个非白名单字符（. . / /）各换成一个下划线 → ____etc
eq(M.audioKey({ userId: '../../etc', jobId: 'j1' }), 'users/____etc/j1/full.mp3', 'userId 中的 .. 被安全化');
eq(M.audioKey({ userId: 'a/b', jobId: 'j' }), 'users/a_b/j/full.mp3', '斜杠被替换为下划线（不产生额外层级）');
eq(M.audioKey({}), 'users/unknown/unknown/full.mp3', '缺失参数兜底为 unknown');
eq(M.audioKey({ userId: 'u1', jobId: 'j1', side: 0 }), 'users/u1/j1/full.mp3', 'A 版仍是 full.mp3（老链接不变）');
eq(M.audioKey({ userId: 'u1', jobId: 'j1', side: 1 }), 'users/u1/j1/full-b.mp3', 'B 版单独存 full-b.mp3，不覆盖 A 版');
ok(M.audioKey({ userId: 'u1', jobId: 'j1', side: 0 }) !== M.audioKey({ userId: 'u1', jobId: 'j1', side: 1 }), '同一次生成的 A/B 两版文件名必须不同');
eq(M.audioKey({ userId: 'u1', jobId: 'j1', side: '1' }), 'users/u1/j1/full-b.mp3', 'side 传字符串也认');
eq(M.audioKey({ userId: 'u1', jobId: 'j1', side: 7 }), 'users/u1/j1/full.mp3', '不认识的 side 按 A 版');

ok(!M.isSafeKey('../../etc/passwd'), 'isSafeKey 拒绝 ..');
ok(!M.isSafeKey('/abs/path.mp3'), 'isSafeKey 拒绝绝对路径');
ok(!M.isSafeKey('C:\\win\\x.mp3'), 'isSafeKey 拒绝盘符');
ok(M.isSafeKey('users/u1/j1/full.mp3'), 'isSafeKey 接受合法嵌套 key');
ok(M.isSafeKey('job_123_0.mp3'), 'isSafeKey 接受旧 flat key');

let threw = false;
try {
  M.keyToFs('../../etc/passwd');
} catch {
  threw = true;
}
ok(threw, 'keyToFs 对穿越 key 抛错');

section('二、publicPath ↔ key 互转（存量兼容）');

eq(M.publicPathToKey('/audio/users/u1/j1/full.mp3'), 'users/u1/j1/full.mp3', '嵌套 publicPath → key');
eq(M.publicPathToKey('/audio/job_123_0.mp3'), 'job_123_0.mp3', '旧 flat publicPath → key');
eq(M.objectUrl('users/u1/j1/full.mp3'), '/audio/users/u1/j1/full.mp3', 'local 驱动 URL = /audio/<key>');
eq(M.objectUrl('job_123_0.mp3'), '/audio/job_123_0.mp3', '旧 flat key 的 URL 与现在完全一致（存量链接不失效）');
eq(M.objectUrl('../evil'), '', '非法 key 返回空 URL，不外泄路径');

section('三、local 驱动读写删');

const key = 'users/u1/j1/full.mp3';
const buf = Buffer.alloc(4096, 7);
const put = await M.putObject(key, buf, 'audio/mpeg');
ok(put.ok, 'putObject 成功', put.error);
eq(put.driver, 'local', 'driver = local');
eq(put.bytes, 4096, 'bytes 正确');
ok(existsSync(path.join(tmp, 'audio/users/u1/j1/full.mp3')), '文件落在嵌套目录');
ok(existsSync(path.join(tmp, 'audio/users/u1/j1/full.mp3')), '目录自动创建');

const head = await M.headObject(key);
ok(head.exists, 'headObject 存在');
eq(head.bytes, 4096, 'headObject 字节数正确');

const miss = await M.headObject('users/u1/j1/nope.mp3');
ok(!miss.exists, 'headObject 对不存在对象返回 false');

const del = await M.deleteObject(key);
ok(del.ok && del.deleted, 'deleteObject 成功');
ok(!existsSync(path.join(tmp, 'audio/users/u1/j1/full.mp3')), '文件已删除');

const del2 = await M.deleteObject(key);
ok(del2.ok && del2.missing, '重复删除幂等（清理任务会重复跑）');
ok(!M.deleteObject('../evil').ok, '非法 key 删除被拒');

section('四、旧 flat key 与新 key 共存');

await M.putObject('job_legacy_0.mp3', buf, 'audio/mpeg');
ok(existsSync(path.join(tmp, 'audio/job_legacy_0.mp3')), 'flat key 仍写到根目录（与旧数据一致）');
ok((await M.headObject('job_legacy_0.mp3')).exists, 'flat key 可读回');
ok((await M.headObject('users/u1/j1/full.mp3')).exists === false, '嵌套 key 独立，不串味');

section('五、容量列举（本地盘统计）');

await M.putObject('users/u2/j2/full.mp3', Buffer.alloc(1024, 1), 'audio/mpeg');
const objs = await M.listLocalObjects();
const total = objs.reduce((s, o) => s + o.bytes, 0);
ok(objs.length === 2, `列出 2 个对象（实际 ${objs.length}）`);
eq(total, 1024 + 4096, '字节数合计正确');
ok(objs.some((o) => o.key === 'users/u2/j2/full.mp3'), '嵌套 key 被列出');
ok(objs.some((o) => o.key === 'job_legacy_0.mp3'), 'flat key 被列出');

section('六、COS 驱动（未配置时如实暴露）');

process.env.ASSET_DRIVER = 'cos';
const d = await import(`../server/store/objectStore.js?nocache=${Date.now()}`);
eq(d.currentDriver(), 'cos', '显式指定 cos 时驱动为 cos');
ok(!d.isCosConfigured(), '无密钥时 isCosConfigured = false');
ok(d.describe().configured === false, 'describe 如实报告未配置');

const bad = await d.putObject('users/u1/j1/full.mp3', buf, 'audio/mpeg');
ok(!bad.ok, '未配置时 putObject 失败（不假装成功）');
ok(/COS 未配置/.test(bad.error || ''), '错误信息点名缺哪个配置', bad.error);

section('七、COS 签名算法（确定性验证）');

const auth = d.buildCosAuthorization({
  secretId: 'AKIDTEST',
  secretKey: 'secretkey',
  method: 'PUT',
  key: 'users/u1/j1/full.mp3',
  headers: { host: 'b-1.cos.ap-shanghai.myqcloud.com', 'content-type': 'audio/mpeg' },
  nowSec: 1700000000,
  signTtl: 3600,
});
ok(auth.authorization.startsWith('q-sign-algorithm=sha1'), '签名算法标识正确');
ok(auth.authorization.includes('q-ak=AKIDTEST'), 'SecretId 进入签名');
eq(auth.keyTime, '1699999940;1700003600', 'KeyTime 窗口正确（now-60; now+ttl）');
ok(auth.authorization.includes('q-header-list=content-type;host'), 'header-list 按字典序排序');
ok(auth.authorization.includes('q-url-param-list='), '无查询参数时 param-list 为空');
const sig = /q-signature=([0-9a-f]{40})/.exec(auth.authorization);
ok(Boolean(sig), '签名为 40 位 hex（sha1）');

const auth2 = d.buildCosAuthorization({
  secretId: 'AKIDTEST',
  secretKey: 'secretkey',
  method: 'PUT',
  key: 'users/u1/j1/full.mp3',
  headers: { host: 'b-1.cos.ap-shanghai.myqcloud.com', 'content-type': 'audio/mpeg' },
  nowSec: 1700000000,
  signTtl: 3600,
});
eq(auth.authorization, auth2.authorization, '同参数签名确定（可重放验证）');

const auth3 = d.buildCosAuthorization({
  secretId: 'AKIDTEST',
  secretKey: 'secretkey',
  method: 'GET',
  key: 'users/u1/j1/full.mp3',
  headers: { host: 'b-1.cos.ap-shanghai.myqcloud.com' },
  nowSec: 1700000000,
});
ok(auth3.authorization !== auth.authorization, '不同 method/headers 签名不同');

// 中文/空格 key 必须逐段编码
process.env.COS_BUCKET = 'b-1';
process.env.COS_REGION = 'ap-shanghai';
process.env.COS_SECRET_ID = 'AKIDTEST';
process.env.COS_SECRET_KEY = 'secretkey';
const d2 = await import(`../server/store/objectStore.js?nocache2=${Date.now()}`);
eq(
  d2.__test.cosPathname('users/u 1/歌.mp3'),
  '/users/u%201/%E6%AD%8C.mp3',
  'COS pathname 逐段 URL 编码（key 含空格与中文）',
);
ok(d2.isCosConfigured(), '填了 bucket/region/id/key 后 isCosConfigured = true');
const desc = d2.describe();
eq(desc.bucket, 'b-1', 'describe 返回 bucket');
eq(desc.driver, 'cos', 'describe 返回驱动');

rmSync(tmp, { recursive: true, force: true });

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) {
  console.log('失败项：\n - ' + fails.join('\n - '));
  process.exit(1);
}
