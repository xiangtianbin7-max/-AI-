// 服务端额度账本单测（零网络）—— 验证「试用 + 付费」双额度的预留/退款/入账/落盘语义。
// 用法：node tools/test-ledger.mjs
process.env.ACCOUNT_STORE_DIR = '.ledger-tmp';
process.env.ACCOUNT_TRIAL_GRANT = '1';

import {
  getAccount,
  reserveGeneration,
  refundGeneration,
  creditPaid,
  resetAccount,
  _clearCacheForTest,
} from '../server/account/ledger.js';

let passed = 0;
let failed = 0;
function ok(name, cond, detail = '') {
  if (cond) {
    passed++;
    console.log('  PASS', name);
  } else {
    failed++;
    console.log('  FAIL', name, detail);
  }
}

const D = 'dev_L1';
_clearCacheForTest();
resetAccount(D);

// 1. 新账户：发 1 次试用
let a = getAccount(D);
ok('新账户试用可用', a.trialAvailable === true && a.paidBalance === 0 && a.remaining === 1, JSON.stringify(a));

// 2. 预留走试用
let r = reserveGeneration(D);
ok('预留优先用试用', r.ok === true && r.used === 'trial', JSON.stringify(r));
a = getAccount(D);
ok('试用已扣', a.trialAvailable === false && a.remaining === 0, JSON.stringify(a));

// 3. 无余额再预留 → 失败且不消费
r = reserveGeneration(D);
ok('无余额预留失败', r.ok === false && r.used === null, JSON.stringify(r));

// 4. 退款恢复试用（失败重试不白吃资格）
a = refundGeneration(D, 'trial');
ok('退款恢复试用', a.trialAvailable === true && a.remaining === 1, JSON.stringify(a));

// 5. 付费入账
a = creditPaid(D, 5, 'test');
ok('充值 5 次', a.paidBalance === 5 && a.remaining === 6, JSON.stringify(a));

// 6. 消耗顺序：先试用后付费
r = reserveGeneration(D);
ok('第 1 次仍走试用', r.used === 'trial');
r = reserveGeneration(D);
ok('第 2 次走付费', r.used === 'paid');
a = getAccount(D);
ok('付费余额减 1', a.paidBalance === 4 && a.remaining === 4, JSON.stringify(a));

// 7. 付费退款 +1
a = refundGeneration(D, 'paid');
ok('付费退款 +1', a.paidBalance === 5, JSON.stringify(a));

// 8. 落盘持久化：清内存缓存后从磁盘读回
resetAccount('dev_P1');
_clearCacheForTest();
ok('新建账户落盘', getAccount('dev_P1').remaining === 1);
reserveGeneration('dev_P1');
_clearCacheForTest();
ok('磁盘恢复已扣状态', getAccount('dev_P1').trialAvailable === false, JSON.stringify(getAccount('dev_P1')));

// 9. 空 deviceId 兜底
ok('空设备号兜底', getAccount('').remaining === 1);

// 10. 非法充值（负数/NaN）被忽略
resetAccount('dev_N1');
creditPaid('dev_N1', -3);
ok('负充值被忽略', getAccount('dev_N1').paidBalance === 0);
creditPaid('dev_N1', NaN);
ok('NaN 充值被忽略', getAccount('dev_N1').paidBalance === 0);
creditPaid('dev_N1', 2.9);
ok('小数充值向下取整', getAccount('dev_N1').paidBalance === 2);

// 11. 支付回调重试/主动查单并发时，同一业务订单只入账一次
resetAccount('dev_I1');
creditPaid('dev_I1', 7, '七次灵感包', { ref: 'VP_IDEMPOTENT_001' });
creditPaid('dev_I1', 7, '七次灵感包', { ref: 'VP_IDEMPOTENT_001' });
ok('同一支付订单幂等入账', getAccount('dev_I1').paidBalance === 7, JSON.stringify(getAccount('dev_I1')));

console.log(`\nRESULT ${passed} passed / ${failed} failed`);
process.exit(failed ? 1 : 0);
