// 会话令牌单测
//
// 守三条：
//   1. **客户端伪造不了** —— 改 payload、改签名、过期一律拒绝（这是 P0 数据泄露的堵点）
//   2. **required 模式下不允许悄悄降级** —— 令牌无效就必须是 401，不能退回 deviceId，否则等于没鉴权
//   3. 不引第三方依赖 —— 纯 node:crypto，与 wxpay 的签名风格一致

let pass = 0, fail = 0; const fails = [];
function ok(c, n, e = '') { if (c) { pass++; console.log(`  ✓ ${n}`); } else { fail++; fails.push(n); console.log(`  ✗ ${n} ${e ? '→ ' + e : ''}`); } }
function eq(a, b, n) { ok(a === b, n, `期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`); }
function section(t) { console.log(`\n${t}`); }

process.env.SESSION_SECRET = 'test-secret-for-session';
const S = await import('../server/security/session.js');

section('一、签发与校验往返');

const t1 = S.issueToken({ userId: 'u_1', deviceId: 'dev_a' });
ok(typeof t1 === 'string' && t1.includes('.'), '令牌形如 body.sig');
const v1 = S.verifyToken(t1);
ok(v1.ok, '校验通过');
eq(v1.userId, 'u_1', '解析出 userId');
eq(v1.deviceId, 'dev_a', '解析出 deviceId');
ok(v1.exp > v1.iat, 'exp 晚于 iat');
eq(S.verifyToken(t1).userId, 'u_1', '重复校验结果一致（无副作用）');

section('二、伪造必须被拒');

const [body1, sig1] = t1.split('.');
const forgedPayload = Buffer.from(JSON.stringify({ uid: 'u_2', dev: 'dev_a', iat: 0, exp: 9999999999, v: 1 }))
  .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
ok(!S.verifyToken(`${forgedPayload}.${sig1}`).ok, '换 payload 用旧签名 → 拒绝');
ok(!S.verifyToken(`${body1}.${sig1.slice(0, -2)}xx`).ok, '改签名 → 拒绝');
ok(!S.verifyToken(`${body1}.`).ok, '空签名 → 拒绝');
ok(!S.verifyToken('no-dot-here').ok, '没有分隔符 → 拒绝');
ok(!S.verifyToken('').ok, '空串 → 拒绝');
ok(!S.verifyToken('.sig').ok, '空 payload → 拒绝');
eq(S.verifyToken(`${forgedPayload}.${sig1}`).reason, 'bad_signature', '拒绝原因是签名不符');

section('三、过期与轮换');

const now = Math.floor(Date.now() / 1000);
const expired = S.issueToken({ userId: 'u_1', ttlSec: 60 });
ok(S.verifyToken(expired, { nowSec: now }).ok, '有效期内通过');
ok(!S.verifyToken(expired, { nowSec: now + 61 }).ok, '超过 exp → 拒绝');
eq(S.verifyToken(expired, { nowSec: now + 61 }).reason, 'expired', '拒绝原因是过期');
const tiny = S.issueToken({ userId: 'u_1', ttlSec: 1 });
ok(S.verifyToken(tiny, { nowSec: now + 30 }).ok, 'ttl 下限兜底到 60s（不会签出瞬间过期的票）');

const before = S.issueToken({ userId: 'u_1' });
process.env.SESSION_SECRET = 'rotated-secret';
ok(!S.verifyToken(before).ok, '轮换密钥后旧令牌立即失效');
ok(S.verifyToken(S.issueToken({ userId: 'u_1' })).ok, '新密钥签发的令牌可用');
process.env.SESSION_SECRET = 'test-secret-for-session';

section('四、从请求里取令牌');

eq(S.tokenFromRequest({ headers: { authorization: 'Bearer abc.def' } }), 'abc.def', 'Authorization: Bearer');
eq(S.tokenFromRequest({ headers: { Authorization: 'bearer abc.def' } }), 'abc.def', '大小写不敏感');
eq(S.tokenFromRequest({ headers: { 'x-session-token': 'tk' } }), 'tk', '备用 header');
eq(S.tokenFromRequest({ headers: {}, query: { token: 'leak' } }), '', '⚠️ 绝不接受 query 传令牌（避免被 Nginx 日志记录）');
eq(S.tokenFromRequest({}), '', '无令牌返回空');

section('五、身份解析与降级语义');

process.env.AUTH_MODE = 'optional';
const opt = S.resolveRequestIdentity({ headers: {}, body: { deviceId: 'dev_a' } });
eq(opt.via, 'device', 'optional 无令牌 → 降级 deviceId（兼容现有前端）');
eq(opt.deviceId, 'dev_a', '保留 deviceId');
const optBad = S.resolveRequestIdentity({ headers: { authorization: 'Bearer bad.tok' }, body: { deviceId: 'dev_a' } });
eq(optBad.via, 'device', 'optional 令牌无效 → 降级而不是硬失败');

process.env.AUTH_MODE = 'required';
const reqNone = S.resolveRequestIdentity({ headers: {}, body: { deviceId: 'dev_a' } });
eq(reqNone.via, 'none', 'required 无令牌 → none（必须 401）');
eq(reqNone.reason, 'missing_token', '原因：缺少令牌');
const reqBad = S.resolveRequestIdentity({ headers: { authorization: 'Bearer bad.tok' }, body: { deviceId: 'dev_a' } });
eq(reqBad.via, 'none', '⚠️ required 令牌无效 → 绝不降级到 deviceId');
const reqOk = S.resolveRequestIdentity({ headers: { authorization: `Bearer ${S.issueToken({ userId: 'u_9' })}` } });
eq(reqOk.via, 'token', 'required 有效令牌 → token');
eq(reqOk.userId, 'u_9', '拿到 userId');

process.env.AUTH_MODE = 'off';
eq(S.resolveRequestIdentity({ headers: { authorization: 'Bearer x.y' }, body: { deviceId: 'd' } }).via, 'device', 'off 模式忽略令牌');

section('六、模式与配置状态');

const savedNodeEnv = process.env.NODE_ENV;
const savedAuthMode = process.env.AUTH_MODE;
delete process.env.AUTH_MODE;
process.env.NODE_ENV = 'production';
eq(S.authMode(), 'required', '生产环境未显式设置 AUTH_MODE 时默认 required');
process.env.NODE_ENV = savedNodeEnv;
process.env.AUTH_MODE = savedAuthMode;

process.env.AUTH_MODE = 'required';
delete process.env.ALLOW_DEVICE_SESSION;
delete process.env.ALLOW_LEGACY_DEVICE_MIGRATION;
eq(S.authMode(), 'required', '识别 required');
ok(!S.canIssueDeviceSession(), 'required 默认禁止 deviceId 匿名签票');
ok(!S.allowLegacyDeviceMigration(), '生产默认禁止旧 deviceId 自动并入微信身份');
process.env.ALLOW_DEVICE_SESSION = '1';
ok(S.canIssueDeviceSession(), '显式兼容开关可临时允许 device session');
delete process.env.ALLOW_DEVICE_SESSION;
process.env.AUTH_MODE = 'wild-value';
eq(S.authMode(), 'optional', '非法值回落 optional（不因配置写错而全站 401）');
process.env.AUTH_MODE = 'optional';
ok(S.isConfigured(), '配置了密钥时 isConfigured 为真');
const saved = process.env.SESSION_SECRET;
delete process.env.SESSION_SECRET;
ok(!S.isConfigured(), '未配置时如实暴露（required 模式下应拒绝启动而非假装安全）');
ok(S.issueToken({ userId: 'u_1' }).length > 10, '未配置时仍可用临时密钥签发（开发期不阻塞）');
process.env.SESSION_SECRET = saved;

const d = S.describe();
eq(d.mode, 'optional', 'describe 回显模式');
ok(d.configured === true, 'describe 回显配置状态');
eq(d.version, 1, '版本字段存在（便于将来整体轮换）');

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) { console.log('失败项：\n - ' + fails.join('\n - ')); process.exit(1); }
