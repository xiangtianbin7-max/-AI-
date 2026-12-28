/**
 * 小程序端接口层 —— 与网页版共用同一个后端、同一套 /api/v1/* 契约。
 *
 * 三端（网页版 / 小程序 / 后台 Admin）共用接入层，差别只在显示层：
 *   - 同样的版本前缀 /api/v1
 *   - 同样的 Authorization: Bearer <token>
 *   - 同样的 Idempotency-Key（连点两下不重复扣费）
 *   - 同样的 errorCode 语义
 */

const session = require('./session.js');

// 版本前缀与网页版保持同一个常量口径 —— 后端未来升 v2 时，三端各改一行。
const API_VERSION = '/api/v1';

/**
 * 域名：必须用已备案 + 已在小程序后台配进 request 合法域名的 HTTPS 地址，
 * 开发者工具里可以勾「不校验合法域名」临时绕过，但真机与体验版会直接失败。
 */
const { baseUrl, allowAnonymousDeviceSession } = require('./environment.js');

const url = (p) => `${baseUrl()}${API_VERSION}${p}`;
/** 音频等静态资源不走版本前缀（它们不是 API） */
const assetUrl = (p) => `${baseUrl()}${p}`;

/** 401 / 令牌失效时只重签一次，避免死循环 */
let refreshing = null;

function authHeader() {
  const tk = session.getToken();
  return tk ? { Authorization: `Bearer ${tk}` } : {};
}

// File APIs do not use authRequest; send the same configured session header.
function downloadHeaders() { return authHeader(); }

function shouldUseDeviceSessionFallback(r) {
  if (!allowAnonymousDeviceSession() || !r || r.ok) return false;
  return r.status === 0
    || r.status >= 500
    || ['WX_LOGIN_NOT_CONFIGURED', 'WX_LOGIN_FAILED', 'WECHAT_LOGIN_REQUIRED'].includes(r.errorCode);
}

function openDeviceSession() {
  return request({
    method: 'POST',
    path: '/session',
    data: { deviceId: session.getDeviceId(), channel: 'mp_test' },
  }).then((r) => {
    if (r.ok && r.data && r.data.token) session.setSession(r.data.token, r.data.userId);
    return r;
  });
}

/**
 * 统一请求。返回 { ok, data, status, errorCode, error }。
 * 不抛异常 —— 页面层直接判 ok，省得满屏 try/catch。
 */
function request(opts) {
  const { method = 'GET', path, data, header = {}, timeout = 30000, useSession = true } = opts || {};
  return new Promise((resolve) => {
    wx.request({
      url: url(path),
      method,
      // data 可以是普通对象，也可以是 ArrayBuffer（两阶段上传的二进制直传）。
      // ⚠️ 注意：这里**不能**因为传了 ArrayBuffer 就把 dataType 改成非 json ——
      //    那改的是「响应」怎么解析。上传接口返回的是 JSON，改了就拿不到 audioId。
      data: data === undefined ? {} : data,
      header: useSession ? { ...authHeader(), ...header } : header,
      timeout,
      dataType: 'json',
      success: (res) => {
        const status = res.statusCode;
        const body = res.data;
        if (status >= 200 && status < 300) {
          resolve({ ok: true, status, data: body });
        } else {
          resolve({
            ok: false,
            status,
            errorCode: (body && body.errorCode) || '',
            error: (body && (body.error || body.message)) || `请求失败（${status}）`,
            data: body,
          });
        }
      },
      fail: (err) => {
        resolve({
          ok: false,
          status: 0,
          errorCode: 'NETWORK_ERROR',
          error: (err && err.errMsg) || '网络异常',
        });
      },
    });
  });
}

/**
 * 确保有一张有效票。
 * 正式版：wx.login() → code → 后端换 openid → 签发 token。
 * 开发版/体验版：微信登录链路异常时允许 deviceId 兜底，便于真机联调。
 */
function ensureSession() {
  if (refreshing) return refreshing;
  refreshing = new Promise((resolve) => {
    const finish = (r) => {
      refreshing = null;
      resolve(r);
    };
    wx.login({
      success: (lr) => {
        if (!lr || !lr.code) {
          if (!allowAnonymousDeviceSession()) {
            finish({
              ok: false,
              status: 401,
              errorCode: 'WECHAT_LOGIN_REQUIRED',
              error: '微信登录失败，请重新进入小程序后重试',
            });
            return;
          }
          openDeviceSession().then(finish);
          return;
        }
        request({
          method: 'POST',
          path: '/session',
          data: { deviceId: session.getDeviceId(), code: lr.code },
        }).then((r) => {
          if (r.ok && r.data && r.data.token) {
            session.setSession(r.data.token, r.data.userId);
          } else if (shouldUseDeviceSessionFallback(r)) {
            openDeviceSession().then(finish);
            return;
          }
          finish(r);
        });
      },
      fail: () => {
        const r = { ok: false, status: 0, errorCode: 'WX_LOGIN_FAILED', error: 'wx.login 失败' };
        if (shouldUseDeviceSessionFallback(r)) {
          openDeviceSession().then(finish);
          return;
        }
        finish(r);
      },
    });
  });
  return refreshing;
}

/**
 * 带鉴权重试：401 时重签一次票再打一次。
 */
async function authRequest(opts) {
  // 首次进入小程序时 onLaunch 建会话与页面请求可能并发。
  // 先等会话建立，避免每个页面都先打一遍必然失败的 401。
  if (!session.getToken()) {
    const initial = await ensureSession();
    if (!initial.ok) return initial;
  }

  if (opts.expectedUserId && session.getUserId() !== opts.expectedUserId) {
    return { ok: false, status: 0, errorCode: 'SESSION_CHANGED', error: '登录账号已变化，请查询上次创作' };
  }

  const first = await request(opts);
  if (first.ok || first.status !== 401) return first;

  // 令牌可能因服务重启、签名密钥轮换或过期而失效；清掉旧票后只重签一次。
  session.clearSession();
  const s = await ensureSession();
  if (!s.ok) return s;
  if (opts.expectedUserId && session.getUserId() !== opts.expectedUserId) {
    return { ok: false, status: 0, errorCode: 'SESSION_CHANGED', error: '登录账号已变化，请查询上次创作' };
  }
  return request(opts);
}

// ---------------- 业务接口 ----------------

/** 上传录音：两阶段上传的第一阶段（二进制直传，比 base64 省 33% 上行） */
function uploadAudio(arrayBuffer, mimeType) {
  return authRequest({
    method: 'POST',
    path: '/upload',
    data: arrayBuffer,
    header: { 'content-type': mimeType || 'audio/mpeg' },
    timeout: 60000,
  });
}

/**
 * 录音结束后的真实声音预分析。
 * 小程序已经先二进制上传拿到 audioId，这里直接让后端读取同一份上传，避免再传一遍 base64。
 * 返回 analysisTicket；正式生成时带回即可复用 Qwen 结果。
 */
function analyzeAudio({ audioId, mimeType }) {
  return authRequest({
    method: 'POST',
    path: '/audio/analyze',
    data: {
      audioId,
      mimeType: mimeType || 'audio/mpeg',
      deviceId: session.getDeviceId(),
      userId: session.getUserId(),
    },
    timeout: 60000,
  });
}

/**
 * 发起生成。
 * ⚠️ idemKey 必须由调用方在**这一次创作**内保持不变：
 *    连点两下、断网重试都复用同一个键，后端才认得出是同一笔，不会扣两次额度。
 */
function generate({ audioId, mimeType, knobs, idemKey, analysisTicket, expectedUserId, refJob }) {
  return authRequest({
    method: 'POST',
    path: '/generate',
    header: { 'Idempotency-Key': idemKey },
    data: {
      audioId,
      mimeType,
      knobs: knobs || {},
      deviceId: session.getDeviceId(),
      userId: session.getUserId(),
      analysisTicket: analysisTicket || '',
      // 从好友的歌点「我也哼两句」来的：带上来源歌曲，作者那边能看到「几位朋友也做了一首」
      refJob: refJob || '',
    },
    timeout: 60000,
    expectedUserId,
  });
}

function recoverGeneration(idemKey) {
  return authRequest({ path: '/generate/recovery', header: { 'Idempotency-Key': idemKey } });
}

function getTask(jobId, shareToken, side) {
  const path = `/task/${encodeURIComponent(jobId)}`;
  if (shareToken) {
    // side 只用于统计好友听的是 A 面还是 B 面
    const q = Number(side) === 1 ? '?side=1' : '';
    return request({ path: path + q, useSession: false, header: { 'X-Share-Token': shareToken } });
  }
  return authRequest({ path });
}

/** 作者取这首歌的短码（海报上的「这首歌」小程序码用）。返回 { code, qrPath }。 */
function createShareCode(jobId, side) {
  return authRequest({ method: 'POST', path: '/share/code', data: { jobId, side: Number(side) === 1 ? 1 : 0 } });
}

/** 「歌做好了」订阅消息的模板 ID（服务器没配则为空，客户端就不弹授权）。 */
function getNotifyConfig() {
  return request({ path: '/notify/config', useSession: false });
}

/** 用户同意订阅后，告诉服务器这首歌做好时发一条。 */
function subscribeSongReady(jobId) {
  return authRequest({ method: 'POST', path: '/notify/song-ready', data: { jobId } });
}

/** 好友扫海报码进来：短码换 { jobId, side, shareToken }，不需要登录。 */
function resolveShareCode(code) {
  return request({ path: `/share/resolve/${encodeURIComponent(code)}`, useSession: false });
}


/** 真实 9:16 分享视频：服务器 FFmpeg 合成，高光音频 + 多张同步画面，不扣创作次数。 */
function renderShareVideo(jobId, index, videoFrames, lyricsComposited, variant = 'short', slides = []) {
  const frames = Array.isArray(videoFrames) ? videoFrames : [];
  const legacyPoster = typeof videoFrames === 'string' ? videoFrames : '';
  return authRequest({
    method: 'POST',
    path: `/video/${encodeURIComponent(jobId)}/${encodeURIComponent(index || 0)}`,
    data: {
      posterDataUrl: String(legacyPoster || ''),
      videoFrames: frames,
      lyricsComposited: Boolean(lyricsComposited),
      variant,
      // 朋友页「听整首歌」轮播用的作者照片（干净竖版 JPG）
      slides: Array.isArray(slides) ? slides.slice(0, 9) : [],
    },
    timeout: 180000,
  });
}

function getAccount() {
  return authRequest({ path: `/account?deviceId=${encodeURIComponent(session.getDeviceId())}` });
}

function getProfile() {
  return authRequest({ path: '/profile' });
}

function updateProfile(profile) {
  return authRequest({
    method: 'PATCH',
    path: '/profile',
    data: { nickname: String(profile?.nickname || '') },
  });
}


/** 微信支付 JSAPI 下单：后端从当前登录会话读取 openid，客户端只传 SKU。 */
function createWxpayOrder(sku) {
  return authRequest({
    method: 'POST',
    path: '/wxpay/order',
    data: { sku: String(sku || '') },
    timeout: 30000,
  });
}

/**
 * 微信虚拟支付道具直购下单。
 * code 必须是用户本次点击购买后新取得的 wx.login code，服务端用它生成用户态签名。
 */
function createVirtualPayOrder(sku, code) {
  return authRequest({
    method: 'POST',
    path: '/virtualpay/order',
    data: { sku: String(sku || ''), code: String(code || '') },
    timeout: 30000,
  });
}

/** 主动查单：支付面板成功后作为回调延迟的兜底。 */
function queryWxpayOrder(outTradeNo) {
  return authRequest({
    path: `/wxpay/query/${encodeURIComponent(outTradeNo || '')}`,
    timeout: 30000,
  });
}

/** 虚拟支付主动查单：只在微信确认已支付后由服务端幂等发放额度。 */
function queryVirtualPayOrder(outTradeNo) {
  return authRequest({
    path: `/virtualpay/query/${encodeURIComponent(outTradeNo || '')}`,
    timeout: 30000,
  });
}

/** 当前登录用户的微信支付订单中心。 */
function getWxpayOrders(limit) {
  return authRequest({
    path: `/wxpay/orders?limit=${encodeURIComponent(limit || 100)}`,
    timeout: 30000,
  });
}

function listWorks() {
  return authRequest({ path: `/works?deviceId=${encodeURIComponent(session.getDeviceId())}` });
}

function starWork(id, starred) {
  return authRequest({ method: 'POST', path: `/works/${encodeURIComponent(id)}/star`, data: { starred } });
}

function deleteWork(id) {
  return authRequest({ method: 'DELETE', path: `/works/${encodeURIComponent(id)}` });
}

/**
 * 改名：AI 只会起一个临时歌名，分享前用户可改成自己喜欢的。
 * 后端限 30 字、去空白后会拒绝空串（返回 { ok:false, error:'歌名不能为空' }）。
 */
function renameWork(id, title) {
  return authRequest({ method: 'POST', path: `/works/${encodeURIComponent(id)}/rename`, data: { title } });
}

/** 音频播放地址（小程序 innerAudioContext 直连 HTTPS，不需要先下载） */
function audioSrc(jobId, index, variant, format, shareToken) {
  const token = shareToken ? `&shareToken=${encodeURIComponent(shareToken)}` : '';
  return assetUrl(
    `/api/v1/download/${encodeURIComponent(jobId)}/${encodeURIComponent(index || 0)}` +
      `?kind=audio&variant=${variant || 'full'}&format=${format || 'mp3'}${token}`,
  );
}

/** 歌词下载地址（.txt） */
function lyricsSrc(jobId, index, shareToken) {
  const token = shareToken ? `&shareToken=${encodeURIComponent(shareToken)}` : '';
  return assetUrl(
    `/api/v1/download/${encodeURIComponent(jobId)}/${encodeURIComponent(index || 0)}?kind=lyrics${token}`,
  );
}

/** 额度变动明细（账单）：每一笔额度变动可追溯，对齐网页 CreditsPage 的 getLedger */
/** 网页扫码登录：手机扫码后告诉服务器「已扫码」，再确认 / 拒绝 */
function webLoginScan(ticket) {
  return authRequest({ method: 'POST', path: '/weblogin/scan', data: { ticket } });
}

function webLoginConfirm(ticket, approve) {
  return authRequest({ method: 'POST', path: '/weblogin/confirm', data: { ticket, approve: approve !== false } });
}

function getLedger(limit) {
  return authRequest({ path: `/account/entries?limit=${encodeURIComponent(limit || 100)}` });
}

module.exports = {
  webLoginScan,
  webLoginConfirm,
  baseUrl,
  url,
  assetUrl,
  request,
  authRequest,
  ensureSession,
  uploadAudio,
  analyzeAudio,
  generate,
  recoverGeneration,
  getTask,
  createShareCode,
  resolveShareCode,
  getNotifyConfig,
  subscribeSongReady,
  renderShareVideo,
  getAccount,
  getProfile,
  updateProfile,
  createWxpayOrder,
  createVirtualPayOrder,
  queryWxpayOrder,
  queryVirtualPayOrder,
  getWxpayOrders,
  listWorks,
  starWork,
  deleteWork,
  renameWork,
  audioSrc,
  downloadHeaders,
  lyricsSrc,
  getLedger,
};
