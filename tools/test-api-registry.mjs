// API 注册表单测
//
// 守住三条：
//   1. **不能靠它注入可执行代码** —— 注册表只描述路由，挂载逻辑仍在代码里（安全红线）
//   2. 内置接口不可删除（删了会让人误以为接口没了，误导比缺失更危险）
//   3. 停用必须真的生效（这是它最有价值的能力：一键下线高风险接口）

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let pass = 0, fail = 0; const fails = [];
function ok(c, n, e = '') { if (c) { pass++; console.log(`  ✓ ${n}`); } else { fail++; fails.push(n); console.log(`  ✗ ${n} ${e ? '→ ' + e : ''}`); } }
function eq(a, b, n) { ok(a === b, n, `期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`); }
function section(t) { console.log(`\n${t}`); }

const tmp = mkdtempSync(path.join(tmpdir(), 'apireg-'));
process.env.API_REGISTRY_DIR = tmp;

const R = await import('../server/store/apiRegistry.js');

section('一、路径工具');

eq(R.normalizePath('/api/works'), '/api/works', '路径规范化');
eq(R.normalizePath('api/works/'), '/api/works', '补前导斜杠并去尾斜杠');
eq(R.apiId('get', '/api/works'), 'GET /api/works', 'id = METHOD + path');
ok(R.matchPath('/api/works/:id/star', '/api/works/w1/star'), ':id 通配匹配');
ok(!R.matchPath('/api/works/:id/star', '/api/works/w1'), '段数不同不匹配');
ok(!R.matchPath('/api/works/:id', '/api/other/w1'), '静态段不匹配');

section('二、增删改查');

const c1 = await R.createApi({ method: 'POST', path: '/api/custom/thing', name: '自定义接口', group: '自定义', description: '测试', auth: 'device' });
ok(c1.ok, '创建成功');
eq(c1.api.id, 'POST /api/custom/thing', 'id 正确');
eq(c1.api.enabled, true, '默认启用');
eq(c1.api.builtin, false, '非内置');

const dup = await R.createApi({ method: 'POST', path: '/api/custom/thing' });
ok(!dup.ok, '重复创建被拒');

const badMethod = await R.createApi({ method: 'TRACE', path: '/x' });
ok(!badMethod.ok, '不支持的 method 被拒');
// 相对路径不报错，而是规范化成绝对路径（比直接拒绝更省心）
const rel = await R.createApi({ method: 'GET', path: 'no-slash' });
ok(rel.ok && rel.api.path === '/no-slash', '相对路径被规范化为绝对路径');
await R.removeApi(rel.api.id);

eq((await R.listApis()).length, 1, '列表长度正确');
ok((await R.getApi('POST /api/custom/thing'))?.name === '自定义接口', '按 id 查询');

const up = await R.updateApi('POST /api/custom/thing', { name: '改名了', description: '新描述', auth: 'admin' });
ok(up.ok, '更新成功');
eq(up.api.name, '改名了', '名称已改');
eq(up.api.auth, 'admin', '鉴权级别已改');

const upBad = await R.updateApi('POST /api/custom/thing', { path: '/api/hacked' });
ok(upBad.ok && upBad.api.path === '/api/custom/thing', '⚠️ path 不允许改（防止偷换接口）');

const del = await R.removeApi('POST /api/custom/thing');
ok(del.ok, '删除自定义条目成功');
eq((await R.listApis()).length, 0, '删除后为空');
ok(!(await R.removeApi('POST /api/custom/thing')).ok, '删除不存在的条目被拒');

section('三、启用 / 停用');

await R.createApi({ method: 'GET', path: '/api/risky', name: '高风险接口' });
const off = await R.setEnabled('GET /api/risky', false);
ok(off.ok && off.api.enabled === false, '停用成功');
const on = await R.setEnabled('GET /api/risky', true);
ok(on.ok && on.api.enabled === true, '重新启用成功');

section('四、内置接口保护');

// builtin 只能由路由发现产生，不能手工伪造（否则就能绕过"内置不可删"的保护）
const forged = await R.createApi({ method: 'GET', path: '/api/forge', builtin: true });
eq(forged.api.builtin, false, '⚠️ 手工创建无法伪造内置标记');
await R.removeApi('GET /api/forge');

const builtinApp = { _router: { stack: [{ route: { path: '/api/builtin', methods: { get: true } } }] } };
await R.syncFromApp(builtinApp);
ok((await R.getApi('GET /api/builtin'))?.builtin, '路由发现产生的条目才是内置');
const tryDel = await R.removeApi('GET /api/builtin');
ok(!tryDel.ok, '⚠️ 内置接口不可删除', tryDel.error);
ok(/停用/.test(tryDel.error || ''), '错误信息引导改用停用');
ok((await R.setEnabled('GET /api/builtin', false)).ok, '内置接口可以停用（这才是正确姿势）');

section('五、路由发现与同步');

const fakeApp = {
  _router: {
    stack: [
      { route: { path: '/api/works', methods: { get: true, post: true } } },
      { route: { path: '/api/works/:id/star', methods: { post: true } } },
      { route: { path: '/api/admin/audio/stat', methods: { get: true } } },
      { handle: () => {}, name: 'middleware' }, // 非路由层，应被忽略
    ],
  },
};
const routes = R.discoverRoutes(fakeApp);
eq(routes.length, 4, '发现 4 个路由（中间件被忽略）');
ok(routes.some((r) => r.id === undefined && r.method === 'GET' && r.path === '/api/works'), 'GET /api/works 被发现');
eq(R.guessGroup('/api/admin/audio/stat'), '运维管理', '分组自动归类（admin）');
eq(R.guessGroup('/api/wxpay/order'), '支付登录', '分组自动归类（支付）');
eq(R.guessAuth('/api/admin/x'), 'admin', 'admin 路径需要管理令牌');

const empty = R.discoverRoutes({});
eq(empty.length, 0, '拿不到 router 时返回空（降级，不抛错）');

const sync = await R.syncFromApp(fakeApp);
ok(sync.ok, '同步成功');
eq(sync.discovered, 4, '同步了 4 个路由');
ok(sync.added >= 1, `新增了内置条目（${sync.added}）`);
const all = await R.listApis();
ok(all.some((a) => a.id === 'GET /api/works' && a.builtin), '发现的路由被登记为内置');
ok(all.some((a) => a.id === 'GET /api/admin/audio/stat' && a.auth === 'admin'), '鉴权级别自动推断');

// 代码里删掉一个路由 → 再次同步应标记为失联
const shrunk = { _router: { stack: [{ route: { path: '/api/works', methods: { get: true, post: true } } }] } };
const sync2 = await R.syncFromApp(shrunk);
ok(sync2.ok && sync2.stale > 0, `失联条目被标记（${sync2.stale}）`);
ok((await R.getApi('POST /api/works/:id/star'))?.mounted === false, '已下线接口 mounted=false');
eq((await R.getRegistryStats()).unmounted >= 1, true, '统计里能看出失联数量');

section('六、运行时闸门');

// 造一个最小 express 风格的 req/res
function mockRes() {
  const r = { statusCode: 0, body: null };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}

const gate = R.apiGate();
await R.setEnabled('GET /api/risky', false);
R.__clearGateCache();

let nexted = false;
const res1 = mockRes();
gate({ method: 'GET', path: '/api/risky' }, res1, () => { nexted = true; });
eq(res1.statusCode, 403, '⚠️ 停用的接口被拦下（403）');
eq(res1.body?.errorCode, 'API_DISABLED', '错误码便于前端识别');
ok(!nexted, '未放行到后续处理');

const res2 = mockRes();
let nexted2 = false;
gate({ method: 'GET', path: '/api/works' }, res2, () => { nexted2 = true; });
ok(nexted2, '启用的接口正常放行');
eq(res2.statusCode, 0, '未拦截时不写状态码');

const res3 = mockRes();
let nexted3 = false;
gate({ method: 'GET', path: '/api/never-registered' }, res3, () => { nexted3 = true; });
ok(nexted3, '⚠️ 未登记的接口不受影响（新加代码不会被误伤）');

const res4 = mockRes();
let nexted4 = false;
gate({ method: 'POST', path: '/api/risky' }, res4, () => { nexted4 = true; });
ok(nexted4, '同路径不同 method 不受影响');

section('七、统计');

const st = await R.getRegistryStats();
ok(st.total > 0, `统计总数（${st.total}）`);
eq(st.enabled + st.disabled, st.total, '启用 + 停用 = 总数');
ok(Object.keys(st.byGroup).length > 0, '按分组统计可用');
ok(st.builtin >= 1, '内置条目被统计');

rmSync(tmp, { recursive: true, force: true });
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) { console.log('失败项：\n - ' + fails.join('\n - ')); process.exit(1); }
