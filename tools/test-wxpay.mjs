// 微信支付回调验签入账单测（零网络）—— 覆盖 AES-GCM 解密、RSA 验签、金额校验、幂等入账。
// 用法：node tools/test-wxpay.mjs
//
// ⚠️ 环境变量必须在 import 模块之前设置（wxpay.js / ledger.js 的配置在模块加载时读取）。

process.env.WXPAY_MCHID = 'test_mchid_1234567890';
process.env.WXPAY_APPID = 'wx_test_appid';
process.env.WXPAY_APIV3_KEY = '0123456789abcdef0123456789abcdef'; // 32 字节
process.env.WXPAY_MCH_SERIAL = 'test_mch_serial';
process.env.WXPAY_PRIVATE_KEY_PATH = '';
process.env.WXPAY_NOTIFY_URL = 'https://example.com/api/wxpay/notify';
process.env.WXPAY_ORDER_DIR = '.wxpay-tmp/orders';
process.env.ACCOUNT_STORE_DIR = '.wxpay-tmp/accounts';

const { generateKeyPairSync, createSign, createCipheriv, randomBytes } = await import('node:crypto');
const wxpay = await import('../server/wxpay.js');
const { getAccount, resetAccount } = await import('../server/account/ledger.js');

const APIV3_KEY = Buffer.from(process.env.WXPAY_APIV3_KEY, 'utf8');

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

// 与微信一致的 AEAD_AES_256_GCM 加密（nonce / aad 都是 UTF-8 字符串）
function aesEncrypt(plaintext) {
  const nonce = 'nonce12bytes!';
  const aad = 'associated_data';
  const cipher = createCipheriv('aes-256-gcm', APIV3_KEY, Buffer.from(nonce, 'utf8'));
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { ciphertext: Buffer.concat([enc, tag]).toString('base64'), nonce, associated_data: aad };
}

function signMessage(privateKey, message) {
  const sign = createSign('RSA-SHA256');
  sign.update(message);
  sign.end();
  return sign.sign(privateKey, 'base64');
}

// ============ 1. AES-256-GCM 解密往返 ============
{
  const plain = '{"out_trade_no":"wxo_1","amount":{"total":1290}}';
  const enc = aesEncrypt(plain);
  const dec = wxpay.decryptAes256Gcm(enc.ciphertext, enc.nonce, enc.associated_data);
  ok('AES-256-GCM 解密往返', dec === plain, `got: ${dec}`);
}

// ============ 2. RSA 回调验签 ============
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SERIAL = 'TEST_SERIAL_001';
const platPem = publicKey.export({ type: 'spki', format: 'pem' });

wxpay._clearForTest();
wxpay._setPlatformCertForTest(SERIAL, platPem);

{
  const ts = '1700000000';
  const nonce = 'abc123';
  const body = '{"event_type":"TRANSACTION.SUCCESS"}';
  const sig = signMessage(privateKey, `${ts}\n${nonce}\n${body}\n`);
  ok('回调验签通过', wxpay.verifyNotifySignature(SERIAL, ts, nonce, sig, body) === true);
  ok('错误签名被拒', wxpay.verifyNotifySignature(SERIAL, ts, nonce, 'bad', body) === false);
  ok('未知序列号被拒', wxpay.verifyNotifySignature('UNKNOWN', ts, nonce, sig, body) === false);
}

// ============ 3. 完整回调：验签 + 解密 + 入账 + 幂等 ============
const OUT = 'wxo_test_0001';
const DEV = 'dev_wx1';

function buildNotify(outTradeNo, total, txnId = 'wx_txn_001') {
  const plain = JSON.stringify({
    out_trade_no: outTradeNo,
    transaction_id: txnId,
    trade_state: 'SUCCESS',
    mchid: process.env.WXPAY_MCHID,
    appid: process.env.WXPAY_APPID,
    amount: { total },
  });
  const enc = aesEncrypt(plain);
  return JSON.stringify({
    event_type: 'TRANSACTION.SUCCESS',
    resource: { ciphertext: enc.ciphertext, nonce: enc.nonce, associated_data: enc.associated_data },
  });
}

async function callNotify(rawBody) {
  const ts = String(1700000000 + Math.floor(Math.random() * 1000));
  const nonce = 'n' + randomBytes(8).toString('hex');
  const sig = signMessage(privateKey, `${ts}\n${nonce}\n${rawBody}\n`);
  const headers = {
    'wechatpay-serial': SERIAL,
    'wechatpay-timestamp': ts,
    'wechatpay-nonce': nonce,
    'wechatpay-signature': sig,
  };
  return wxpay.handleNotify(headers, rawBody);
}

{
  resetAccount(DEV);
  wxpay._createOrderForTest({
    outTradeNo: OUT,
    deviceId: DEV,
    sku: 'credits_7_tier1',
    credits: 7,
    amountFen: 1290,
    status: 'created',
    transactionId: '',
    createdAt: new Date().toISOString(),
    paidAt: null,
  });

  const raw = buildNotify(OUT, 1290);
  let r = await callNotify(raw);
  ok('回调入账成功', r.code === 'OK', JSON.stringify(r));
  ok('入账后余额 +7', getAccount(DEV).paidBalance === 7, `paidBalance=${getAccount(DEV).paidBalance}`);

  // 幂等：微信会重试回调，第二次必须跳过
  r = await callNotify(raw);
  ok('幂等（重复回调不重复入账）', r.code === 'OK' && getAccount(DEV).paidBalance === 7, JSON.stringify(r));
}

// ============ 4. 金额不符被拒 ============
{
  const raw = buildNotify(OUT, 100); // 实付 1 元 vs 订单 12.9 元
  const r = await callNotify(raw);
  ok('金额不符被拒（防「付 1 分买 20 次」）', r.code === 'FAIL', JSON.stringify(r));
}

// ============ 5. 订单不存在被拒 ============
{
  const raw = buildNotify('wxo_not_exist', 1290);
  const r = await callNotify(raw);
  ok('订单不存在被拒', r.code === 'FAIL', JSON.stringify(r));
}

// ============ 6. 非支付成功事件被忽略 ============
{
  const enc = aesEncrypt('{"out_trade_no":"x"}');
  const raw = JSON.stringify({
    event_type: 'REFUND.SUCCESS',
    resource: { ciphertext: enc.ciphertext, nonce: enc.nonce, associated_data: enc.associated_data },
  });
  const r = await callNotify(raw);
  ok('非支付事件被确认（不重试）', r.code === 'OK' && /忽略/.test(r.reason), JSON.stringify(r));
}

console.log(`\nRESULT ${passed} passed / ${failed} failed`);
process.exit(failed ? 1 : 0);
