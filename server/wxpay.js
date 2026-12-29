// 微信支付 APIv3 接入 —— 统一下单 + 回调验签入账。
//
// 设计取舍：**零第三方依赖**，只用 Node 内置 `crypto`（RSA-SHA256 签名/验签、AES-256-GCM 解密），
// 这样填好环境变量 + 商户证书文件即可联调，不引入 wechatpay SDK 的部署复杂度。
//
// 环境变量（.env）：
//   WXPAY_MCHID            商户号（10 位）
//   WXPAY_APPID            小程序 AppID
//   WXPAY_APIV3_KEY        APIv3 密钥（商户平台设置的 32 位字符串，用于解密回调报文与平台证书）
//   WXPAY_MCH_SERIAL       商户证书序列号（商户平台「API 安全」页可见）
//   WXPAY_PRIVATE_KEY_PATH 商户私钥文件绝对路径（apiclient_key.pem）
//   WXPAY_NOTIFY_URL       回调地址（必须 HTTPS 公网可达，如 https://你的域名/api/wxpay/notify）
//
// 三步拿到密钥（缺一不可）：
//   1. 商户平台 → 账户中心 → API 安全 → 设置 APIv3 密钥（32 位，只显示一次）
//   2. 下载商户 API 证书（apiclient_cert.pem / apiclient_key.pem），记下证书序列号
//   3. 商户平台配置支付授权目录 / 回调地址
//
// ⚠️ 安全铁律（实现里都守住了）：
//   1. 回调必须**验签**（微信平台证书）+ **解密**（APIv3 key），任一失败不入账；
//   2. 金额必须校验（防「付 1 分买 20 次」）；
//   3. 幂等（同一 out_trade_no 只入账一次，微信会重试回调）。

import { readFileSync, existsSync, mkdirSync, writeFileSync, renameSync, readdirSync } from 'node:fs';
import { createSign, createVerify, createDecipheriv, randomBytes } from 'node:crypto';
import path from 'node:path';
import { creditPaid } from './account/ledger.js';
import { PACKS } from './config/packs.js';

const CFG = {
  mchid: process.env.WXPAY_MCHID || '',
  appid: process.env.WXPAY_APPID || '',
  appSecret: process.env.WX_APP_SECRET || '', // 小程序 appsecret（仅 jscode2session 用，与商户密钥无关）
  apiv3Key: process.env.WXPAY_APIV3_KEY || '',
  mchSerial: process.env.WXPAY_MCH_SERIAL || '',
  privateKeyPath: process.env.WXPAY_PRIVATE_KEY_PATH || '',
  // 2024 年后新商户默认使用“微信支付公钥”验签，/v3/certificates 可能返回
  // RESOURCE_NOT_EXISTS。公钥本身不是商户私钥，但仍由服务器文件统一管理。
  publicKeyId: process.env.WXPAY_PUBLIC_KEY_ID || '',
  publicKeyPath: process.env.WXPAY_PUBLIC_KEY_PATH || '',
  notifyUrl: process.env.WXPAY_NOTIFY_URL || '',
};

const API_BASE = 'https://api.mch.weixin.qq.com';

/** 套餐白名单：来自 server/config/packs.js（后端唯一事实来源） */
export const PACK_CREDITS = Object.fromEntries(Object.entries(PACKS).map(([k, v]) => [k, v.credits]));
export const PACK_AMOUNT_FEN = Object.fromEntries(Object.entries(PACKS).map(([k, v]) => [k, v.amountFen]));

/** 是否已配置好密钥（未配置时 /api/wxpay/* 优雅降级，不假装可用） */
export function isConfigured() {
  return Boolean(
    CFG.mchid && CFG.appid && CFG.apiv3Key && CFG.mchSerial &&
    CFG.privateKeyPath && existsSync(CFG.privateKeyPath) && CFG.notifyUrl,
  );
}

export function getConfig() {
  return {
    configured: isConfigured(),
    callbackVerifierConfigured: Boolean(
      CFG.publicKeyId && CFG.publicKeyPath && existsSync(CFG.publicKeyPath),
    ),
    verifierMode: CFG.publicKeyId && CFG.publicKeyPath ? 'public_key' : 'legacy_certificate',
    mchid: CFG.mchid || null,
    appid: CFG.appid || null,
  };
}

// ---------------------------------------------------------------
// 平台证书缓存：serial_no -> { pem, expireAt }
// 回调验签用的是「微信支付平台证书」的公钥，需要先从 /v3/certificates 下载并解密缓存。
// ---------------------------------------------------------------
const platformCerts = new Map();

/** AES-256-GCM 解密（回调 resource 与平台证书都用这套）。导出供单测。 */
export function decryptAes256Gcm(ciphertextB64, nonce, associatedData = '') {
  const key = Buffer.from(CFG.apiv3Key, 'utf8');
  const data = Buffer.from(ciphertextB64, 'base64');
  const tag = data.subarray(data.length - 16);       // 最后 16 字节是 auth tag
  const encrypted = data.subarray(0, data.length - 16);
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(nonce, 'utf8'));
  decipher.setAuthTag(tag);
  if (associatedData) decipher.setAAD(Buffer.from(associatedData, 'utf8'));
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

/** 用微信平台证书公钥验证回调签名。导出供单测。 */
export function verifyNotifySignature(serialNo, timestamp, nonce, signature, rawBody) {
  let cert = platformCerts.get(serialNo);
  if (!cert && CFG.publicKeyId && serialNo === CFG.publicKeyId && CFG.publicKeyPath && existsSync(CFG.publicKeyPath)) {
    cert = { pem: readFileSync(CFG.publicKeyPath, 'utf8'), expireAt: Number.POSITIVE_INFINITY };
    platformCerts.set(serialNo, cert);
  }
  if (!cert) return false;
  const message = `${timestamp}\n${nonce}\n${rawBody}\n`;   // 验签的明文串
  const verify = createVerify('RSA-SHA256');
  verify.update(message);
  verify.end();
  return verify.verify(cert.pem, signature, 'base64');
}

/** 商户私钥签名（请求微信接口用） */
function merchantSign(method, canonicalUrl, timestamp, nonce, body) {
  const key = readFileSync(CFG.privateKeyPath, 'utf8');
  const message = `${method}\n${canonicalUrl}\n${timestamp}\n${nonce}\n${body}\n`;
  const sign = createSign('RSA-SHA256');
  sign.update(message);
  sign.end();
  return sign.sign(key, 'base64');
}

/** 带商户签名的请求微信支付 API */
async function merchantRequest(method, apiPath, body = '') {
  const url = `${API_BASE}${apiPath}`;
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonce = randomBytes(16).toString('hex');
  const signature = merchantSign(method, apiPath, timestamp, nonce, body);
  const auth =
    `WECHATPAY2-SHA256-RSA2048 mchid="${CFG.mchid}",nonce_str="${nonce}",` +
    `timestamp="${timestamp}",serial_no="${CFG.mchSerial}",signature="${signature}"`;

  const res = await fetch(url, {
    method,
    headers: {
      Authorization: auth,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      // Node 22/undici 默认会发送 `Accept-Language: *`，微信支付 APIv3
      // 会直接返回 406 PARAM_ERROR（“传入了不支持的Accept-Language”）。
      // 显式使用微信支持的标准语言标签，统一下单、查单与平台证书下载共用。
      'Accept-Language': 'zh-CN',
    },
    body: method === 'POST' && body ? body : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`微信支付接口 ${res.status}: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : {};
}

/** 下载并缓存微信平台证书（验签回调前需要；证书快到期时自动重取） */
export async function refreshPlatformCertificates(force = false) {
  if (!isConfigured()) return [];
  if (CFG.publicKeyId || CFG.publicKeyPath) {
    if (!CFG.publicKeyId || !CFG.publicKeyPath || !existsSync(CFG.publicKeyPath)) {
      throw new Error('微信支付公钥配置不完整：需要 WXPAY_PUBLIC_KEY_ID 与有效的 WXPAY_PUBLIC_KEY_PATH');
    }
    platformCerts.set(CFG.publicKeyId, {
      pem: readFileSync(CFG.publicKeyPath, 'utf8'),
      expireAt: Number.POSITIVE_INFINITY,
    });
    return [...platformCerts.values()];
  }
  const now = Date.now();
  const fresh = platformCerts.size > 0 && [...platformCerts.values()].every((c) => c.expireAt > now + 3600_000);
  if (!force && fresh) return [...platformCerts.values()];
  const data = await merchantRequest('GET', '/v3/certificates');
  for (const item of data.data || []) {
    const ec = item.encrypt_certificate;
    const pem = decryptAes256Gcm(ec.ciphertext, ec.nonce, ec.associated_data);
    platformCerts.set(item.serial_no, { pem, expireAt: new Date(item.expire_time).getTime() });
  }
  return [...platformCerts.values()];
}

// ---------------------------------------------------------------
// 订单存储：内存 Map + 落盘（幂等去重靠 out_trade_no）。复用 ledger 的原子写模式。
// ---------------------------------------------------------------
const ORDER_DIR = process.env.WXPAY_ORDER_DIR || 'data/orders';
const orders = new Map(); // outTradeNo -> order

function orderFile(outTradeNo) {
  const safe = String(outTradeNo).replace(/[^A-Za-z0-9_-]/g, '_');
  const d = path.resolve(process.cwd(), ORDER_DIR);
  mkdirSync(d, { recursive: true });
  return path.join(d, `${safe}.json`);
}

function saveOrder(order) {
  orders.set(order.outTradeNo, order);
  const fp = orderFile(order.outTradeNo);
  writeFileSync(`${fp}.tmp`, JSON.stringify(order, null, 2));
  renameSync(`${fp}.tmp`, fp);
  return order;
}

function findOrder(outTradeNo) {
  if (orders.has(outTradeNo)) return orders.get(outTradeNo);
  const fp = orderFile(outTradeNo);
  if (existsSync(fp)) {
    try {
      const o = JSON.parse(readFileSync(fp, 'utf8'));
      orders.set(o.outTradeNo, o);
      return o;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * 当前用户的真实微信支付订单。
 *
 * 支付订单的权威数据源是 WXPAY_ORDER_DIR 下的原子 JSON 文件；这里按服务端会话
 * userId（历史字段名 deviceId）过滤，并且只返回订单中心展示所需字段，绝不把
 * openid、支付签名或微信 transaction_id 暴露给客户端。
 */
export function listUserOrders(deviceId, { limit = 100 } = {}) {
  const owner = String(deviceId || '').trim();
  if (!owner) return [];

  const dir = path.resolve(process.cwd(), ORDER_DIR);
  const found = new Map();
  if (existsSync(dir)) {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json')) continue;
      try {
        const order = JSON.parse(readFileSync(path.join(dir, name), 'utf8'));
        if (String(order?.deviceId || '') === owner && order?.outTradeNo) {
          found.set(String(order.outTradeNo), order);
        }
      } catch {
        // 单个历史文件损坏不能拖垮整个订单中心；运维仍可从日志/磁盘单独修复。
      }
    }
  }
  for (const order of orders.values()) {
    if (String(order?.deviceId || '') === owner && order?.outTradeNo) {
      found.set(String(order.outTradeNo), order);
    }
  }

  return [...found.values()]
    .sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0))
    .slice(0, Math.max(1, Math.min(200, Number(limit) || 100)))
    .map((order) => ({
      outTradeNo: String(order.outTradeNo),
      sku: String(order.sku || ''),
      credits: Math.max(0, Number(order.credits) || 0),
      amountFen: Math.max(0, Number(order.amountFen) || 0),
      status: order.status === 'paid' ? 'credited' : 'pending',
      createdAt: String(order.createdAt || ''),
      paidAt: order.paidAt ? String(order.paidAt) : '',
    }));
}

// ---------------------------------------------------------------
// 统一下单（JSAPI）—— 前端调 /api/wxpay/order 时走这里
// ---------------------------------------------------------------

/**
 * 生成服务端订单并调微信统一下单，返回给前端 wx.requestPayment 的参数。
 * @param {{ deviceId: string, sku: string, openid: string }} p
 *   openid —— 小程序 wx.login 换取的用户标识；账号体系未接时可用 deviceId 临时占位（不建议上线）。
 */
export async function createJsapiOrder({ deviceId, sku, openid }) {
  const credits = PACK_CREDITS[sku];
  const amountFen = PACK_AMOUNT_FEN[sku];
  if (!credits) throw new Error('未知套餐 SKU');

  const outTradeNo = `wxo_${Date.now()}_${randomBytes(6).toString('hex')}`;
  const body = JSON.stringify({
    appid: CFG.appid,
    mchid: CFG.mchid,
    description: `「哼两句成歌」创作额度 ${credits} 次`,
    out_trade_no: outTradeNo,
    notify_url: CFG.notifyUrl,
    amount: { total: amountFen, currency: 'CNY' },
    payer: { openid },
  });

  const resp = await merchantRequest('POST', '/v3/pay/transactions/jsapi', body);
  const order = {
    outTradeNo,
    deviceId,
    sku,
    credits,
    amountFen,
    status: 'created',
    transactionId: '',
    createdAt: new Date().toISOString(),
    paidAt: null,
  };
  saveOrder(order);

  return { outTradeNo, credits, amountFen, payParams: buildPayParams(resp.prepay_id) };
}

/** 前端 wx.requestPayment 需要的「二次签名」参数 */
function buildPayParams(prepayId) {
  const timeStamp = Math.floor(Date.now() / 1000).toString();
  const nonceStr = randomBytes(16).toString('hex');
  const pkg = `prepay_id=${prepayId}`;
  // 二次签名串：appId \n timeStamp \n nonceStr \n package \n
  const message = `${CFG.appid}\n${timeStamp}\n${nonceStr}\n${pkg}\n`;
  const key = readFileSync(CFG.privateKeyPath, 'utf8');
  const sign = createSign('RSA-SHA256');
  sign.update(message);
  sign.end();
  return { timeStamp, nonceStr, package: pkg, signType: 'RSA', paySign: sign.sign(key, 'base64') };
}

// ---------------------------------------------------------------
// 统一下单（H5 支付 / MWEB）—— 网页端（非微信内、非 iOS）走这里
// 返回 mwebUrl（前端直接 window.location.href 跳转，微信拉起 H5 收银台）
// ---------------------------------------------------------------

/** 从回调地址推导出站点主页（H5 支付回跳用） */
function siteOrigin() {
  try {
    return new URL(CFG.notifyUrl).origin;
  } catch {
    return 'https://hum2.cn';
  }
}

function siteHost() {
  try {
    return new URL(CFG.notifyUrl).host;
  } catch {
    return 'hum2.cn';
  }
}

/**
 * @param {{ deviceId: string, sku: string }} p
 * @returns {{ outTradeNo: string, credits: number, amountFen: number, mwebUrl: string }}
 */
export async function createH5Order({ deviceId, sku, clientIp }) {
  const credits = PACK_CREDITS[sku];
  const amountFen = PACK_AMOUNT_FEN[sku];
  if (!credits) throw new Error('未知套餐 SKU');

  const outTradeNo = `wxh_${Date.now()}_${randomBytes(6).toString('hex')}`;
  const body = JSON.stringify({
    appid: CFG.appid,
    mchid: CFG.mchid,
    description: `「哼两句成歌」创作额度 ${credits} 次`,
    out_trade_no: outTradeNo,
    notify_url: CFG.notifyUrl,
    amount: { total: amountFen, currency: 'CNY' },
    scene_info: {
      // H5 支付必填：用户终端公网 IP（微信用于风控，缺失会 PARAM_ERROR）
      payer_client_ip: clientIp || '127.0.0.1',
      // 当前微信 H5 接口（type=Wap）只认 type + app_name，domain 字段已不在文档内
      h5_info: { type: 'Wap', app_name: '哼两句成歌' },
    },
  });

  const resp = await merchantRequest('POST', '/v3/pay/transactions/h5', body);
  const order = {
    outTradeNo,
    deviceId,
    sku,
    credits,
    amountFen,
    status: 'created',
    transactionId: '',
    createdAt: new Date().toISOString(),
    paidAt: null,
  };
  saveOrder(order);

  // H5 支付：回跳地址必须拼在 h5_url 后面（URL 编码），否则微信不认
  const redirectUrl = `${siteOrigin()}/?wxpay_back=1`;
  const sep = resp.h5_url.includes('?') ? '&' : '?';
  return {
    outTradeNo,
    credits,
    amountFen,
    mwebUrl: `${resp.h5_url}${sep}redirect_url=${encodeURIComponent(redirectUrl)}`,
  };
}

/**
 * Native 扫码支付：电脑网页显示二维码，用户用手机微信扫一扫付款。
 * 入账走同一个回调 handleNotify + 主动查单 settleOrderByQuery，和 JSAPI / H5 共用订单表。
 * 商户平台需开通「Native 支付」产品；没开通时微信返回 NO_AUTH 等错误，由调用方降级到小程序购买。
 * @returns {{ outTradeNo: string, credits: number, amountFen: number, codeUrl: string }}
 */
export async function createNativeOrder({ deviceId, sku }) {
  const credits = PACK_CREDITS[sku];
  const amountFen = PACK_AMOUNT_FEN[sku];
  if (!credits) throw new Error('未知套餐 SKU');

  const outTradeNo = `wxn_${Date.now()}_${randomBytes(6).toString('hex')}`;
  const body = JSON.stringify({
    appid: CFG.appid,
    mchid: CFG.mchid,
    description: `「哼两句成歌」创作额度 ${credits} 次`,
    out_trade_no: outTradeNo,
    notify_url: CFG.notifyUrl,
    // 二维码 30 分钟内有效，过期后微信自动关单
    time_expire: new Date(Date.now() + 30 * 60 * 1000).toISOString().slice(0, 19) + '+00:00',
    amount: { total: amountFen, currency: 'CNY' },
  });

  const resp = await merchantRequest('POST', '/v3/pay/transactions/native', body);
  if (!resp || !resp.code_url) throw new Error('微信没有返回支付二维码');
  saveOrder({
    outTradeNo,
    deviceId,
    sku,
    credits,
    amountFen,
    status: 'created',
    transactionId: '',
    createdAt: new Date().toISOString(),
    paidAt: null,
  });
  return { outTradeNo, credits, amountFen, codeUrl: resp.code_url };
}

// ---------------------------------------------------------------
// 回调通知 —— 微信支付服务器 POST /api/wxpay/notify 时走这里
// ---------------------------------------------------------------

/**
 * 处理支付回调：验签 → 解密 → 校验 → 幂等入账。
 * 返回 { code: 'OK' | 'FAIL', reason } —— code=OK 时应给微信回 200 + { code:'SUCCESS' }；
 * code=FAIL 时不入账、回非成功，微信会重试。
 *
 * @param {object} headers 原始请求头（小写键）
 * @param {string} rawBody 原始报文（验签必须用原始字节，不能是 JSON.parse 后的）
 */
export async function handleNotify(headers, rawBody) {
  const serial = headers['wechatpay-serial'];
  const timestamp = headers['wechatpay-timestamp'];
  const nonce = headers['wechatpay-nonce'];
  const signature = headers['wechatpay-signature'];
  if (!serial || !timestamp || !nonce || !signature) {
    return { code: 'FAIL', reason: '缺少回调签名头' };
  }

  // 验签：平台证书可能尚未缓存（首次回调），失败时拉取证书后重试一次
  if (!verifyNotifySignature(serial, timestamp, nonce, signature, rawBody)) {
    try {
      await refreshPlatformCertificates(true);
    } catch {
      return { code: 'FAIL', reason: '平台证书拉取失败' };
    }
    if (!verifyNotifySignature(serial, timestamp, nonce, signature, rawBody)) {
      return { code: 'FAIL', reason: '回调签名验证失败' };
    }
  }

  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { code: 'FAIL', reason: '回调报文非 JSON' };
  }

  // 只处理支付成功事件；其余事件直接确认（不再重试）
  if (parsed.event_type !== 'TRANSACTION.SUCCESS') {
    return { code: 'OK', reason: `忽略事件 ${parsed.event_type}` };
  }

  let plain;
  try {
    const r = parsed.resource;
    plain = JSON.parse(decryptAes256Gcm(r.ciphertext, r.nonce, r.associated_data));
  } catch (e) {
    return { code: 'FAIL', reason: `解密失败：${String(e?.message || e)}` };
  }

  if (plain.trade_state !== 'SUCCESS') {
    return { code: 'OK', reason: `交易未成功（${plain.trade_state}）` };
  }
  if (plain.mchid !== CFG.mchid) {
    return { code: 'FAIL', reason: '商户号不符' };
  }

  const order = findOrder(plain.out_trade_no);
  if (!order) return { code: 'FAIL', reason: '订单不存在' };
  // 金额校验：防止「付 1 分钱买 20 次」
  if (Number(plain.amount?.total) !== order.amountFen) {
    return { code: 'FAIL', reason: '实付金额与订单不符' };
  }
  // 幂等：已入账直接确认，不重复入账（微信会重试回调）
  if (order.status === 'paid') {
    return { code: 'OK', reason: '已入账（幂等跳过）' };
  }

  // ★ 真正入账：回调验签通过后，才把额度写进服务端账本（替代内测直通）
  creditPaid(order.deviceId, order.credits, order.sku, { ref: order.outTradeNo });
  order.status = 'paid';
  order.transactionId = plain.transaction_id || '';
  order.paidAt = new Date().toISOString();
  saveOrder(order);

  return { code: 'OK', reason: '入账成功', deviceId: order.deviceId, credits: order.credits, outTradeNo: order.outTradeNo };
}

/** 主动查单（可选）：前端支付后轮询兜底，防止回调丢失 */
export async function queryOrderByOutTradeNo(outTradeNo) {
  const data = await merchantRequest('GET', `/v3/pay/transactions/out-trade-no/${outTradeNo}?mchid=${CFG.mchid}`);
  return data;
}

/**
 * 支付面板返回成功后的主动查单入账兜底。
 * 只有当前登录用户自己的本地订单、微信侧明确 SUCCESS 且金额/商户/应用均一致时才入账。
 * 与异步回调共用 order.status 幂等门，谁先确认成功谁入账，另一条链路只返回已到账。
 */
export async function settleOrderByQuery(outTradeNo, expectedDeviceId, queryFn = queryOrderByOutTradeNo) {
  const orderNo = String(outTradeNo || '').trim();
  const owner = String(expectedDeviceId || '').trim();
  const order = findOrder(orderNo);
  if (!order) return { ok: false, error: '订单不存在', errorCode: 'ORDER_NOT_FOUND' };
  if (!owner || order.deviceId !== owner) {
    return { ok: false, error: '无权查询该订单', errorCode: 'FORBIDDEN' };
  }
  if (order.status === 'paid') {
    return { ok: true, paid: true, credited: false, alreadyCredited: true, credits: order.credits };
  }

  const data = await queryFn(orderNo);
  if (data.trade_state !== 'SUCCESS') {
    return { ok: true, paid: false, credited: false, tradeState: data.trade_state || '' };
  }
  if (String(data.out_trade_no || '') !== orderNo) {
    return { ok: false, error: '微信返回的订单号不一致', errorCode: 'ORDER_MISMATCH' };
  }
  if (data.mchid && data.mchid !== CFG.mchid) {
    return { ok: false, error: '商户号不一致', errorCode: 'MERCHANT_MISMATCH' };
  }
  if (data.appid && data.appid !== CFG.appid) {
    return { ok: false, error: '应用标识不一致', errorCode: 'APPID_MISMATCH' };
  }
  if (Number(data.amount?.total) !== Number(order.amountFen)) {
    return { ok: false, error: '实付金额与订单不符', errorCode: 'AMOUNT_MISMATCH' };
  }

  // query 请求期间回调可能已经完成，入账前再检查一次幂等状态。
  const latest = findOrder(orderNo);
  if (latest?.status === 'paid') {
    return { ok: true, paid: true, credited: false, alreadyCredited: true, credits: latest.credits };
  }
  creditPaid(order.deviceId, order.credits, order.sku, { ref: order.outTradeNo });
  order.status = 'paid';
  order.transactionId = data.transaction_id || '';
  order.paidAt = data.success_time || new Date().toISOString();
  saveOrder(order);
  return { ok: true, paid: true, credited: true, credits: order.credits };
}

// ---------------------------------------------------------------
// 登录：小程序 wx.login 拿 code → 后端 jscode2session 换 openid
// 这是把额度账本主键从 deviceId 升级为 openid 的前置步骤。
// ---------------------------------------------------------------

export function isLoginConfigured() {
  return Boolean(CFG.appid && CFG.appSecret);
}

/** code 换 openid（/api/wx/login 用） */
export async function exchangeJsCode(code) {
  if (!isLoginConfigured()) throw new Error('小程序 appid/secret 未配置');
  const url =
    `https://api.weixin.qq.com/sns/jscode2session?appid=${CFG.appid}` +
    `&secret=${CFG.appSecret}&js_code=${encodeURIComponent(code)}&grant_type=authorization_code`;
  const res = await fetch(url);
  const data = await res.json();
  if (!data?.openid) throw new Error(`jscode2session 失败：${JSON.stringify(data).slice(0, 200)}`);
  return { openid: data.openid, sessionKey: String(data.session_key || '') };
}

// ---------------------------------------------------------------
// 测试钩子（零网络单测用）：注入平台证书 / 清空缓存与订单，生产环境不调用。
// ---------------------------------------------------------------
export function _setPlatformCertForTest(serialNo, pem) {
  platformCerts.set(serialNo, { pem, expireAt: Date.now() + 3600_000 });
}

export function _clearForTest() {
  platformCerts.clear();
  orders.clear();
}

export function _createOrderForTest(order) {
  return saveOrder(order);
}
