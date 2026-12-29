// 微信小程序虚拟支付（道具直购）签名层。
//
// 本模块只负责：
//   1. 套餐白名单与后台道具 ID 映射；
//   2. 生成 wx.requestVirtualPayment 所需的 signData / paySig / signature；
//   3. 在配置不完整时保持关闭，避免把“能看到但不能支付”的入口放给用户。
//
// 环境变量（全部只保存在服务器）：
//   WX_VIRTUAL_PAY_OFFER_ID       虚拟支付“基本配置”中的 offerId
//   WX_VIRTUAL_PAY_APP_KEY        虚拟支付现网 AppKey（绝不能下发给小程序）
//   WX_VIRTUAL_PAY_PRODUCT_7      7 次创作包在“道具管理”中的道具 ID
//   WX_VIRTUAL_PAY_PRODUCT_31     31 次创作包在“道具管理”中的道具 ID
//   WX_VIRTUAL_PAY_ENV            0=现网，1=沙箱；默认 0
//   WX_VIRTUAL_PAY_CALLBACK_TOKEN 发货推送配置中的 Token（仅服务端保存）
//   WX_VIRTUAL_PAY_ENABLED        完成回调联调后才设为 1；默认关闭

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { wechatAccessToken } from './safety/moderation.js';
import { PACKS } from './config/packs.js';

// 价格和次数来自 server/config/packs.js；这里只补每个套餐在微信后台对应的道具 id 环境变量
export const VIRTUAL_PACKS = Object.freeze({
  credits_7_tier1: Object.freeze({ ...PACKS.credits_7_tier1, productEnv: 'WX_VIRTUAL_PAY_PRODUCT_7' }),
  credits_31_tier2: Object.freeze({ ...PACKS.credits_31_tier2, productEnv: 'WX_VIRTUAL_PAY_PRODUCT_31' }),
});

function cfg() {
  return {
    offerId: String(process.env.WX_VIRTUAL_PAY_OFFER_ID || '').trim(),
    appKey: String(process.env.WX_VIRTUAL_PAY_APP_KEY || '').trim(),
    callbackToken: String(process.env.WX_VIRTUAL_PAY_CALLBACK_TOKEN || '').trim(),
    enabled: String(process.env.WX_VIRTUAL_PAY_ENABLED || '0') === '1',
    env: String(process.env.WX_VIRTUAL_PAY_ENV || '0') === '1' ? 1 : 0,
    products: {
      credits_7_tier1: String(process.env.WX_VIRTUAL_PAY_PRODUCT_7 || '').trim(),
      credits_31_tier2: String(process.env.WX_VIRTUAL_PAY_PRODUCT_31 || '').trim(),
    },
  };
}

export function isVirtualPayConfigured() {
  const c = cfg();
  return Boolean(
    c.enabled && c.offerId && c.appKey && c.callbackToken &&
    c.products.credits_7_tier1 && c.products.credits_31_tier2,
  );
}

export function getVirtualPayConfig() {
  const c = cfg();
  return {
    configured: isVirtualPayConfigured(),
    enabled: c.enabled,
    callbackConfigured: Boolean(c.callbackToken),
    env: c.env,
    mode: 'short_series_goods',
    packages: Object.keys(VIRTUAL_PACKS).map((sku) => ({
      sku,
      credits: VIRTUAL_PACKS[sku].credits,
      amountFen: VIRTUAL_PACKS[sku].amountFen,
      productConfigured: Boolean(c.products[sku]),
    })),
  };
}

function hmacSha256(key, message) {
  return createHmac('sha256', key).update(message, 'utf8').digest('hex');
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

/** 微信事件推送明文模式签名：sha1(sort(token, timestamp, nonce)). */
export function verifyVirtualPayCallbackSignature({ signature, timestamp, nonce } = {}) {
  const token = cfg().callbackToken;
  if (!token || !signature || !timestamp || !nonce) return false;
  const expected = createHash('sha1')
    .update([token, String(timestamp), String(nonce)].sort().join(''), 'utf8')
    .digest('hex');
  return safeEqual(expected, String(signature).toLowerCase());
}

function xmlValue(xml, tag) {
  const escaped = String(tag).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = String(xml || '').match(
    new RegExp(`<${escaped}>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([\\s\\S]*?))<\\/${escaped}>`, 'i'),
  );
  return match ? String(match[1] ?? match[2] ?? '').trim() : '';
}

function ci(obj, key) {
  if (!obj || typeof obj !== 'object') return undefined;
  const found = Object.keys(obj).find((k) => k.toLowerCase() === String(key).toLowerCase());
  return found ? obj[found] : undefined;
}

function numberValue(value) {
  if (value === undefined || value === null || String(value).trim() === '') return Number.NaN;
  return Number(value);
}

/** 兼容微信推送的 XML 与 JSON 两种载荷，统一成业务字段。 */
export function parseVirtualPayCallback(raw, parsedBody) {
  const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw || '').trim();
  let body = parsedBody && !Buffer.isBuffer(parsedBody) ? parsedBody : null;
  let format = 'xml';
  if (!body && text.startsWith('{')) {
    body = JSON.parse(text);
  }
  if (body && typeof body === 'object') {
    format = 'json';
    const pay = ci(body, 'WeChatPayInfo') || {};
    const goods = ci(body, 'GoodsInfo') || {};
    return {
      format,
      event: String(ci(body, 'Event') || ''),
      openid: String(ci(body, 'OpenId') || ''),
      outTradeNo: String(ci(body, 'OutTradeNo') || ''),
      env: numberValue(ci(body, 'Env')),
      productId: String(ci(goods, 'ProductId') || ''),
      quantity: numberValue(ci(goods, 'Quantity')),
      origPrice: numberValue(ci(goods, 'OrigPrice')),
      actualPrice: numberValue(ci(goods, 'ActualPrice')),
      attach: String(ci(goods, 'Attach') || ''),
      wxOrderId: String(ci(pay, 'MchOrderNo') || ''),
      transactionId: String(ci(pay, 'TransactionId') || ''),
    };
  }
  return {
    format,
    event: xmlValue(text, 'Event'),
    openid: xmlValue(text, 'OpenId'),
    outTradeNo: xmlValue(text, 'OutTradeNo'),
    env: numberValue(xmlValue(text, 'Env')),
    productId: xmlValue(text, 'ProductId'),
    quantity: numberValue(xmlValue(text, 'Quantity')),
    origPrice: numberValue(xmlValue(text, 'OrigPrice')),
    actualPrice: numberValue(xmlValue(text, 'ActualPrice')),
    attach: xmlValue(text, 'Attach'),
    wxOrderId: xmlValue(text, 'MchOrderNo'),
    transactionId: xmlValue(text, 'TransactionId'),
  };
}

export function virtualCallbackResponse(format, ok, message = '') {
  const code = ok ? 0 : 1;
  const msg = String(message || (ok ? 'success' : 'fail')).slice(0, 200);
  if (format === 'json') return { type: 'application/json', body: JSON.stringify({ ErrCode: code, ErrMsg: msg }) };
  const escaped = msg.replace(/]]>/g, '] ]>');
  return {
    type: 'application/xml',
    body: `<xml><ErrCode>${code}</ErrCode><ErrMsg><![CDATA[${escaped}]]></ErrMsg></xml>`,
  };
}

export function virtualProductIdForSku(sku) {
  return String(cfg().products[String(sku || '')] || '');
}

async function callVirtualApi(uri, payload) {
  const c = cfg();
  if (!c.appKey) throw new Error('虚拟支付 AppKey 未配置');
  const body = JSON.stringify(payload);
  const paySig = hmacSha256(c.appKey, `${uri}&${body}`);
  const accessToken = await wechatAccessToken();
  const url = `https://api.weixin.qq.com${uri}?access_token=${encodeURIComponent(accessToken)}&pay_sig=${encodeURIComponent(paySig)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  const data = await response.json();
  if (!response.ok || Number(data?.errcode || 0) !== 0) {
    throw new Error(`微信虚拟支付接口失败：${Number(data?.errcode || response.status)} ${String(data?.errmsg || '').slice(0, 160)}`);
  }
  return data;
}

export async function queryVirtualPayOrder({ openid, outTradeNo } = {}) {
  const c = cfg();
  return callVirtualApi('/xpay/query_order', {
    openid: String(openid || ''),
    env: c.env,
    order_id: String(outTradeNo || ''),
  });
}

export async function notifyVirtualGoodsProvided({ outTradeNo, wxOrderId = '' } = {}) {
  const c = cfg();
  const payload = { env: c.env };
  if (wxOrderId) payload.wx_order_id = String(wxOrderId);
  else payload.order_id = String(outTradeNo || '');
  return callVirtualApi('/xpay/notify_provide_goods', payload);
}

function newOutTradeNo() {
  // 官方限制：8–32 位，只能使用数字、大小写字母和 _-|*@，且不能以下划线开头。
  return `vp${Date.now().toString(36)}${randomBytes(6).toString('hex')}`;
}

/**
 * 生成虚拟支付前端参数。sessionKey 必须来自当前这次 wx.login 的 jscode2session，
 * 只在服务器内参与 HMAC，不落日志、不下发客户端。
 */
export function createVirtualPayParams({ sku, sessionKey, outTradeNo = newOutTradeNo(), attach = '' } = {}) {
  const c = cfg();
  if (!isVirtualPayConfigured()) throw new Error('微信虚拟支付配置不完整');
  const pack = VIRTUAL_PACKS[String(sku || '')];
  if (!pack) throw new Error('未知套餐 SKU');
  const sk = String(sessionKey || '').trim();
  if (!sk) throw new Error('缺少当前微信登录 session_key');

  const orderNo = String(outTradeNo || '').trim();
  if (!/^[A-Za-z0-9|*@-][A-Za-z0-9_|*@-]{7,31}$/.test(orderNo)) {
    throw new Error('虚拟支付订单号格式不合法');
  }

  const signData = JSON.stringify({
    offerId: c.offerId,
    buyQuantity: 1,
    env: c.env,
    currencyType: 'CNY',
    productId: c.products[String(sku)],
    goodsPrice: pack.amountFen,
    outTradeNo: orderNo,
    attach: String(attach || '').slice(0, 128),
  });

  return {
    outTradeNo: orderNo,
    sku: String(sku),
    credits: pack.credits,
    amountFen: pack.amountFen,
    payParams: {
      signData,
      paySig: hmacSha256(c.appKey, `requestVirtualPayment&${signData}`),
      signature: hmacSha256(sk, signData),
      mode: 'short_series_goods',
    },
  };
}

export const __test = { hmacSha256, safeEqual, xmlValue };
