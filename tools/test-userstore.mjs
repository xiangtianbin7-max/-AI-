// 用户体系单测
//
// 核心守住一条：**合并必须幂等**。
// 换设备登录时把 A 的额度并到 B —— 如果这个动作被执行两次，用户余额就翻倍，
// 等于给自己开了个免费充值后门。这是本模块最危险的失败模式，必须有测试盯着。

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let pass = 0;
let fail = 0;
const fails = [];
function ok(cond, name, extra = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; fails.push(name); console.log(`  ✗ ${name} ${extra ? '→ ' + extra : ''}`); }
}
function eq(a, b, name) { ok(a === b, name, `期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`); }
function section(t) { console.log(`\n${t}`); }

const tmp = mkdtempSync(path.join(tmpdir(), 'userstore-'));
process.env.USER_STORE_DIR = path.join(tmp, 'users');
process.env.USER_MAX_DEVICES = '3';

const M = await import('../server/store/userStore.js');
const D = process.env.USER_STORE_DIR;

section('一、设备解析为账号');

const r1 = await M.resolveUserId('dev_A', { dir: D });
ok(r1.ok && r1.created, '首次访问建档');
const u1 = r1.userId;
ok(u1.startsWith('u_'), `userId 形如 u_xxx（实际 ${u1}）`);

const r2 = await M.resolveUserId('dev_A', { dir: D });
eq(r2.userId, u1, '同一设备再次解析 → 同一账号（稳定）');
ok(!r2.created, '第二次不重复建档');

const r3 = await M.resolveUserId('dev_B', { dir: D });
ok(r3.userId !== u1, '不同设备 → 不同账号（此时还不知道是同一个人）');

const bad = await M.resolveUserId('', { dir: D });
ok(!bad.ok, '空 deviceId 被拒');

section('二、设备绑定与上限');

const u = await M.getUser(u1, { dir: D });
eq(u.devices.length, 1, '建档时挂 1 台设备');

const b1 = await M.bindDevice(u1, 'dev_A', { dir: D });
ok(b1.ok && b1.reason === 'already-bound', '重复绑定同一设备幂等成功');

const b2 = await M.bindDevice(u1, 'dev_C', { dir: D });
ok(b2.ok, '绑定第 2 台设备');
const b3 = await M.bindDevice(u1, 'dev_D', { dir: D });
ok(b3.ok, '绑定第 3 台设备');
const b4 = await M.bindDevice(u1, 'dev_E', { dir: D });
ok(!b4.ok && b4.reason === 'device-limit', '第 4 台被拒（防账号共享）');
eq(b4.limit, 3, '上限可在环境变量配置');

const other = await M.resolveUserId('dev_X', { dir: D });
const b5 = await M.bindDevice(u1, 'dev_X', { dir: D });
ok(!b5.ok && b5.reason === 'device-owned-by-other', '已属他人的设备不能抢');
eq(b5.ownerId, other.userId, '冲突时返回真实归属者，供调用方发起合并');

section('三、身份绑定与冲突');

const i1 = await M.bindIdentity(u1, { openid: 'o_123' }, { dir: D });
ok(i1.ok, '绑定 openid 成功');
const found = await M.findByIdentity('openid', 'o_123', { dir: D });
eq(found, u1, '可按 openid 反查账号');

const i2 = await M.bindIdentity(other.userId, { openid: 'o_123' }, { dir: D });
ok(!i2.ok && i2.reason === 'identity-owned-by-other', '同一 openid 绑到别的账号 → 冲突（不静默覆盖）');

const i3 = await M.bindIdentity(u1, { phone: '13800000000' }, { dir: D });
ok(i3.ok, '绑定手机号成功');
const uu = await M.getUser(u1, { dir: D });
eq(uu.identities.openid, 'o_123', 'openid 落在用户记录里');
eq(uu.identities.phone, '13800000000', '手机号落在用户记录里');

const i4 = await M.bindIdentity(u1, {}, { dir: D });
ok(!i4.ok, '空身份被拒');

section('四、账号合并（幂等是关键）');

const from = other.userId; // dev_X 的账号
let migrateCalls = 0;
const m1 = await M.mergeUsers(from, u1, {
  dir: D,
  migrate: async () => { migrateCalls++; return { moved: 1 }; },
});
ok(m1.ok, '首次合并成功');
eq(migrateCalls, 1, '数据迁移执行 1 次');

const m2 = await M.mergeUsers(from, u1, {
  dir: D,
  migrate: async () => { migrateCalls++; return { moved: 1 }; },
});
ok(m2.ok && m2.skipped, '重复合并被跳过（幂等）');
eq(migrateCalls, 1, '⚠️ 迁移**没有**被执行第二次（否则额度翻倍）');

const mSame = await M.mergeUsers(u1, u1, { dir: D });
ok(mSame.ok && mSame.skipped, '自己合并自己 → 跳过');

const after = await M.getUser(u1, { dir: D });
ok(after.devices.includes('dev_X'), '来源账号的设备已并入');
ok((await M.getUser(from, { dir: D })).status === 'merged', '来源账号标记为已合并');
eq((await M.getUser(from, { dir: D })).mergedInto, u1, '来源账号记录指向合并目标');

const rebind = await M.bindDevice(u1, 'dev_X', { dir: D });
ok(rebind.ok, '合并后该设备可重新绑到目标账号');

section('五、链式合并不会重复搬数据');

const c1 = await M.resolveUserId('dev_P', { dir: D });
const c2 = await M.resolveUserId('dev_Q', { dir: D });
let chainCalls = 0;
const migrateChain = async () => { chainCalls++; return { moved: 1 }; };
await M.mergeUsers(c1.userId, u1, { dir: D, migrate: migrateChain });
await M.mergeUsers(c2.userId, c1.userId, { dir: D, migrate: migrateChain });
eq(chainCalls, 2, 'P→u1、Q→P 各迁移一次');
const again = await M.mergeUsers(c2.userId, u1, { dir: D, migrate: migrateChain });
ok(again.ok, 'Q→u1 合并返回成功');
eq(chainCalls, 2, '⚠️ Q 已通过链式关系并入 u1，不再重复迁移');

section('六、迁移失败必须中止合并');

const f1 = await M.resolveUserId('dev_FAIL', { dir: D });
const f2 = await M.resolveUserId('dev_KEEP', { dir: D });
const failMerge = await M.mergeUsers(f1.userId, f2.userId, {
  dir: D,
  migrate: async () => { throw new Error('账本迁移失败'); },
});
ok(!failMerge.ok, '迁移抛错 → 合并失败');
ok(/中止合并/.test(failMerge.reason || ''), '错误信息说明已中止', failMerge.reason);
const keptDev = await M.getUser(f1.userId, { dir: D });
ok(keptDev.status === 'active', '⚠️ 失败时来源账号未被标记为 merged（数据还在，可重试）');

section('七、资料更新与统计');

const up = await M.updateUser(u1, { nickname: '毛毛雨' }, { dir: D });
ok(up.ok, '更新资料成功');
eq((await M.getUser(u1, { dir: D })).nickname, '毛毛雨', '昵称已写入');
await M.updateUser(u1, { status: 'banned' }, { dir: D });
eq((await M.getUser(u1, { dir: D })).status, 'banned', '可封禁账号');
await M.updateUser(u1, { status: 'active' }, { dir: D });

const stats = await M.getUserStats({ dir: D });
ok(stats.total > 0, `统计到用户（${stats.total} 个）`);
ok(stats.merged >= 2, `已合并账号被计入（${stats.merged}）`);
ok(stats.withIdentity >= 1, '有身份凭据的账号被计入');
ok(stats.anonymous >= 1, '匿名账号被单独统计（转化漏斗要用）');

const all = await M.listUsers({ dir: D });
ok(Array.isArray(all) && all.length > 0, '列表可用');
ok(all.every((x) => !x.userId.includes('/')), 'userId 不含路径分隔符（不会穿透存储目录）');

await import('../server/store/db.js').then((m) => m.closeAll()).catch(() => {});
rmSync(tmp, { recursive: true, force: true });

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) { console.log('失败项：\n - ' + fails.join('\n - ')); process.exit(1); }
