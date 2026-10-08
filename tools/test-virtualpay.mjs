// 微信小程序虚拟支付签名单测（零网络、零真实密钥）。
process.env.WX_VIRTUAL_PAY_OFFER_ID = 'offer_test_001';
process.env.WX_VIRTUAL_PAY_APP_KEY = 'test-app-key-not-a-real-secret';
process.env.WX_VIRTUAL_PAY_PRODUCT_7 = 'credits_7';
process.env.WX_VIRTUAL_PAY_PRODUCT_31 = 'credits_31';
process.env.WX_VIRTUAL_PAY_ENV = '1';
process.env.WX_VIRTUAL_PAY_ENABLED = '1';
process.env.WX_VIRTUAL_PAY_CALLBACK_TOKEN = 'callback-token-test';

const { createHash, createHmac } = await import('node:crypto');
const virtualpay = await import('../server/virtualpay.js');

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

const sessionKey = 'test-session-key';
const outTradeNo = 'vp20261007abcdef01';
const order = virtualpay.createVirtualPayParams({
  sku: 'credits_7_tier1',
  sessionKey,
  outTradeNo,
  attach: 'user_test',
});
const signData = order.payParams.signData;
const parsed = JSON.parse(signData);

ok('完整配置后能力开启', virtualpay.isVirtualPayConfigured());
ok('使用道具直购模式', order.payParams.mode === 'short_series_goods');
ok('signData 是字符串', typeof signData === 'string');
ok('金额与 7 次套餐一致', parsed.goodsPrice === 1290 && order.credits === 7);
ok('道具 ID 来自服务器配置', parsed.productId === 'credits_7');
ok('订单号原样进入签名原串', parsed.outTradeNo === outTradeNo);

const expectedPaySig = createHmac('sha256', process.env.WX_VIRTUAL_PAY_APP_KEY)
  .update(`requestVirtualPayment&${signData}`, 'utf8').digest('hex');
const expectedSignature = createHmac('sha256', sessionKey)
  .update(signData, 'utf8').digest('hex');
ok('paySig 算法正确', order.payParams.paySig === expectedPaySig);
ok('用户态 signature 算法正确', order.payParams.signature === expectedSignature);

try {
  virtualpay.createVirtualPayParams({ sku: 'bad_sku', sessionKey, outTradeNo });
  ok('拒绝未知套餐', false);
} catch (e) {
  ok('拒绝未知套餐', /未知套餐/.test(String(e.message)));
}

const timestamp = '1791340800';
const nonce = 'nonce-test';
const pushSignature = createHash('sha1')
  .update([process.env.WX_VIRTUAL_PAY_CALLBACK_TOKEN, timestamp, nonce].sort().join(''))
  .digest('hex');
ok('发货推送 Token 验签正确', virtualpay.verifyVirtualPayCallbackSignature({
  signature: pushSignature,
  timestamp,
  nonce,
}));
ok('拒绝错误的发货推送签名', !virtualpay.verifyVirtualPayCallbackSignature({
  signature: 'bad-signature',
  timestamp,
  nonce,
}));

const xmlNotice = `<xml>
  <Event><![CDATA[xpay_goods_deliver_notify]]></Event>
  <OpenId><![CDATA[openid_test]]></OpenId>
  <OutTradeNo><![CDATA[${outTradeNo}]]></OutTradeNo>
  <Env>1</Env>
  <WeChatPayInfo><MchOrderNo><![CDATA[wx_order_1]]></MchOrderNo><TransactionId><![CDATA[tx_1]]></TransactionId></WeChatPayInfo>
  <GoodsInfo><ProductId><![CDATA[credits_7]]></ProductId><Quantity>1</Quantity><OrigPrice>1290</OrigPrice><ActualPrice>1290</ActualPrice></GoodsInfo>
</xml>`;
const notice = virtualpay.parseVirtualPayCallback(xmlNotice);
ok('XML 发货推送解析正确', notice.event === 'xpay_goods_deliver_notify' && notice.productId === 'credits_7');
ok('XML 金额与数量解析正确', notice.quantity === 1 && notice.actualPrice === 1290 && notice.env === 1);

try {
  virtualpay.createVirtualPayParams({ sku: 'credits_7_tier1', sessionKey: '', outTradeNo });
  ok('拒绝缺少 session_key', false);
} catch (e) {
  ok('拒绝缺少 session_key', /session_key/.test(String(e.message)));
}

try {
  virtualpay.createVirtualPayParams({ sku: 'credits_7_tier1', sessionKey, outTradeNo: '_bad' });
  ok('拒绝非法订单号', false);
} catch (e) {
  ok('拒绝非法订单号', /订单号/.test(String(e.message)));
}

console.log(`\nRESULT ${passed} passed / ${failed} failed`);
process.exit(failed ? 1 : 0);
