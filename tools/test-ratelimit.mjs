/**
 * R3 风控限流 —— 零网络单测
 *
 * 覆盖：
 *   1. 设备维度分钟/日窗口（含「拒绝不消费计数」这条关键不变量）
 *   2. IP 维度分钟/日窗口
 *   3. 聚合型风险（同一 IP 下大量不同设备）的告警与拒绝
 *   4. 便宜接口 / 举报接口的轻量限流
 *   5. XFF 取 IP、Retry-After 计算
 *   6. 窗口滑动（时间推进后自动放行）
 *
 * 时间不 sleep —— 所有函数都接受 `now` 注入，直接推进时间轴即可。
 */
import {
  RISK_CONFIG,
  _resetForTest,
  _setConfig,
  clientIp,
  deviceKey,
  getRiskInfo,
  guardCheap,
  guardGenerate,
  guardReport,
} from '../server/security/rateLimit.js';

let pass = 0;
let fail = 0;
const results = [];

function ok(name, cond, extra = '') {
  if (cond) {
    pass++;
    results.push(`  PASS  ${name}${extra ? '  →  ' + extra : ''}`);
  } else {
    fail++;
    results.push(`  FAIL  ${name}${extra ? '  →  ' + extra : ''}`);
  }
}

const T0 = 1_700_000_000_000; // 固定时间原点，避免依赖真实时钟
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// ---------------------------------------------------------------
// 1) 设备维度：分钟窗口 + 拒绝不消费
// ---------------------------------------------------------------
_resetForTest();
_setConfig({ devicePerMin: 2, devicePerDay: 5, ipPerMin: 1000, ipPerDay: 1000, anomalyWarnDevices: 999, anomalyBlockDevices: 999 });
{
  const base = { deviceId: 'dev_A', userId: null, ip: '10.0.0.1' };
  const g1 = guardGenerate(base, T0);
  const g2 = guardGenerate(base, T0 + 1000);
  const g3 = guardGenerate(base, T0 + 2000);
  ok('设备-分钟-前2次放行', g1.allowed && g2.allowed);
  ok('设备-分钟-第3次拒绝', !g3.allowed, `code=${g3.code} rule=${g3.rule}`);
  ok('设备-分钟-拒绝码为 RATE_LIMITED', g3.code === 'RATE_LIMITED');
  ok('设备-分钟-返回重试秒数', g3.retryAfterSec > 0, `retryAfterSec=${g3.retryAfterSec}`);
  ok('设备-分钟-命中规则标记正确', g3.rule === 'device:min');
  // 同窗口内再试依然拒绝（且**拒绝不消费**，所以不会把日计数吃掉）
  const g3b = guardGenerate(base, T0 + 3000);
  ok('同窗口内连续拒绝', !g3b.allowed);
  // 时间推进 61s → 分钟窗口滑走 → 放行；此刻日计数应为 3（= 前 2 次成功 + 本次，被拒那次没算）
  const g4 = guardGenerate(base, T0 + 61 * 1000);
  ok('分钟窗口滑走后放行', g4.allowed, `deviceMin=${g4.usage?.deviceMin}`);
  ok('拒绝不消费计数（日次数为3而非4）', g4.usage?.deviceDay === 3, `deviceDay=${g4.usage?.deviceDay}`);
}

// 继续推进，把「日上限 5」用满 → 第 6 次由 device:day 拒绝
{
  const base = { deviceId: 'dev_A', userId: null, ip: '10.0.0.1' };
  // 每分钟槽位只能放 2 次，所以每个槽位恰好放 2 次
  const s1 = guardGenerate(base, T0 + 62 * 1000);
  ok('日上限-第4次放行', s1.allowed, `day=${s1.usage?.deviceDay}`);
  const s2 = guardGenerate(base, T0 + 122 * 1000);
  ok('日上限-第5次放行', s2.allowed, `day=${s2.usage?.deviceDay}`);
  const s3 = guardGenerate(base, T0 + 183 * 1000);
  ok('日上限-第6次拒绝', !s3.allowed && s3.rule === 'device:day', `rule=${s3.rule} code=${s3.code}`);
}

// 日窗口也滑走后恢复
{
  const base = { deviceId: 'dev_A', userId: null, ip: '10.0.0.1' };
  const g = guardGenerate(base, T0 + DAY + 2 * MIN);
  ok('日窗口滑走后放行', g.allowed, `day=${g.usage?.deviceDay}`);
}

// ---------------------------------------------------------------
// 2) IP 维度
// ---------------------------------------------------------------
_resetForTest();
_setConfig({ devicePerMin: 1000, devicePerDay: 1000, ipPerMin: 3, ipPerDay: 1000, anomalyWarnDevices: 999, anomalyBlockDevices: 999 });
{
  const ip = '10.0.0.9';
  const g = (i, now) => guardGenerate({ deviceId: `dev_ip_${i}`, ip }, now);
  const r1 = g(1, T0);
  const r2 = g(2, T0 + 100);
  const r3 = g(3, T0 + 200);
  const r4 = g(4, T0 + 300);
  ok('IP-分钟-前3次放行', r1.allowed && r2.allowed && r3.allowed);
  ok('IP-分钟-第4次拒绝', !r4.allowed && r4.rule === 'ip:min', `rule=${r4.rule}`);
  // 不同设备号在同一 IP 下也被 IP 规则拦住（说明 IP 维度是聚合的）
  ok('IP-维度跨设备生效', !r4.allowed);
}

// ---------------------------------------------------------------
// 3) 聚合型风险：同一 IP 大量不同设备
// ---------------------------------------------------------------
_resetForTest();
_setConfig({ devicePerMin: 100, devicePerDay: 100, ipPerMin: 1000, ipPerDay: 1000, anomalyWarnDevices: 3, anomalyBlockDevices: 5 });
{
  const ip = '10.0.0.66';
  const call = (i, now) => guardGenerate({ deviceId: `fleet_${i}`, ip }, now);
  const r1 = call(1, T0);
  const r2 = call(2, T0 + 10);
  const r3 = call(3, T0 + 20); // 第 3 个不同设备 → 达 warn
  ok('聚合-第3台设备触发告警标记', r3.allowed && r3.flagged === true, `flagged=${r3.flagged} count=${r3.usage?.ipDeviceCount}`);
  const r4 = call(4, T0 + 30);
  const r5 = call(5, T0 + 40); // 第 5 个不同设备 → 达 block
  ok('聚合-第5台设备被拒绝', !r5.allowed && r5.code === 'RISK_ANOMALY', `code=${r5.code}`);
  ok('聚合-拒绝时给出等待秒数', r5.retryAfterSec > 0, `retryAfterSec=${r5.retryAfterSec}`);
  ok('聚合-正常单设备不误杀（另起 IP）', guardGenerate({ deviceId: 'solo', ip: '10.9.9.9' }, T0 + 50).allowed);
  ok('聚合-前4台在第5台被拒前均放行', r1.allowed && r2.allowed && r4.allowed);
}

// ---------------------------------------------------------------
// 4) 便宜接口 / 举报接口
// ---------------------------------------------------------------
_resetForTest();
_setConfig({ cheapPerMin: 3, reportPerMin: 2 });
{
  const ip = '10.1.1.1';
  const a = guardCheap(ip, { limit: RISK_CONFIG.cheapPerMin, rule: 'precheck' }, T0);
  const b = guardCheap(ip, { limit: RISK_CONFIG.cheapPerMin, rule: 'precheck' }, T0 + 1);
  const c = guardCheap(ip, { limit: RISK_CONFIG.cheapPerMin, rule: 'precheck' }, T0 + 2);
  const d = guardCheap(ip, { limit: RISK_CONFIG.cheapPerMin, rule: 'precheck' }, T0 + 3);
  ok('便宜接口-前3次放行', a.allowed && b.allowed && c.allowed);
  ok('便宜接口-第4次拒绝', !d.allowed && d.code === 'RATE_LIMITED');

  const r1 = guardReport('10.2.2.2', T0);
  const r2 = guardReport('10.2.2.2', T0 + 1);
  const r3 = guardReport('10.2.2.2', T0 + 2);
  ok('举报-前2次放行', r1.allowed && r2.allowed);
  ok('举报-第3次拒绝（防刷举报）', !r3.allowed, `code=${r3.code}`);
  ok('举报-与预检互不干扰（不同 rule）', guardCheap('10.2.2.2', { limit: 5, rule: 'precheck' }, T0 + 3).allowed);
}

// ---------------------------------------------------------------
// 5) 工具函数
// ---------------------------------------------------------------
{
  ok('clientIp-解析 XFF 第一跳', clientIp({ headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' } }) === '1.2.3.4');
  ok('clientIp-去掉 IPv6 映射前缀', clientIp({ socket: { remoteAddress: '::ffff:127.0.0.1' } }) === '127.0.0.1');
  ok('clientIp-无来源时 unknown', clientIp({ headers: {}, socket: {} }) === 'unknown');
  ok('deviceKey-优先 deviceId', deviceKey({ deviceId: 'd1', userId: 'u1', ip: 'i1' }) === 'dev:d1');
  ok('deviceKey-退化到 userId', deviceKey({ userId: 'u1', ip: 'i1' }) === 'user:u1');
  ok('deviceKey-再退化到 ip', deviceKey({ ip: 'i1' }) === 'ip:i1');
}

// ---------------------------------------------------------------
// 6) 策略信息（/api/health 用）
// ---------------------------------------------------------------
{
  const info = getRiskInfo();
  ok('getRiskInfo-含配置', info.enabled === true && typeof info.config.devicePerMin === 'number');
  ok('getRiskInfo-说明业务额度边界', /额度账本/.test(info.note || ''));
}

// ---------------------------------------------------------------
console.log('=== R3 风控限流单测 ===');
console.log(results.join('\n'));
console.log(`\n通过: ${pass}  失败: ${fail}  合计: ${pass + fail}`);
process.exit(fail ? 1 : 0);
