// 生产发布闸门：纯函数，不读磁盘/网络，便于 CI 单测。
// tools/release-check.mjs 负责把真实环境与本机能力传进来。

function str(env, key) {
  return String(env?.[key] ?? '').trim();
}

function enabled(env, key) {
  return str(env, key) === '1';
}

function placeholder(v) {
  const s = String(v || '').trim().toLowerCase();
  if (!s) return true;
  return /xxxx|your[_-]?|example\.com|changeme|replace[_-]?me|test[_-]?/.test(s);
}

function push(list, code, message) {
  list.push({ code, message });
}

export function evaluateReleaseGate(env, facts = {}) {
  const errors = [];
  const warnings = [];

  // 0) 公开域名与备案
  if (str(env, 'NODE_ENV') !== 'production') {
    push(errors, 'NODE_ENV', '正式发布必须设置 NODE_ENV=production。');
  }
  const siteDomain = str(env, 'SITE_DOMAIN');
  const webIcp = str(env, 'VITE_ICP_NO');
  const miniIcp = str(env, 'MINI_PROGRAM_ICP_NO');
  if (siteDomain !== 'hum2.cn') {
    push(errors, 'SITE_DOMAIN', '正式域名必须为 hum2.cn。');
  }
  if (webIcp !== '苏ICP备2026073986号-3') {
    push(errors, 'WEB_ICP', '网站备案号必须为 苏ICP备2026073986号-3。');
  }
  if (miniIcp !== '苏ICP备2026073986号-1X') {
    push(errors, 'MINI_ICP', '小程序备案号必须为 苏ICP备2026073986号-1X。');
  }

  // 1) 身份与后门
  if (str(env, 'AUTH_MODE') !== 'required') {
    push(errors, 'AUTH_MODE', 'AUTH_MODE 必须为 required，生产不能回退到客户端自报 deviceId。');
  }
  const sessionSecret = str(env, 'SESSION_SECRET');
  if (sessionSecret.length < 32 || placeholder(sessionSecret)) {
    push(errors, 'SESSION_SECRET', 'SESSION_SECRET 必须显式配置为至少 32 字符的稳定随机密钥。');
  }
  if (enabled(env, 'ALLOW_DEVICE_SESSION')) {
    push(errors, 'ALLOW_DEVICE_SESSION', 'ALLOW_DEVICE_SESSION 必须为 0。');
  }
  if (enabled(env, 'ALLOW_LEGACY_DEVICE_MIGRATION')) {
    push(errors, 'ALLOW_LEGACY_DEVICE_MIGRATION', 'ALLOW_LEGACY_DEVICE_MIGRATION 常态上线必须为 0。');
  }
  if (enabled(env, 'ALLOW_INTERNAL_CREDIT')) {
    push(errors, 'ALLOW_INTERNAL_CREDIT', '人工入账接口必须关闭：ALLOW_INTERNAL_CREDIT=0。');
  }
  if (enabled(env, 'ALLOW_INTERNAL_CONSUME')) {
    push(errors, 'ALLOW_INTERNAL_CONSUME', '旧版额外扣次接口必须关闭：ALLOW_INTERNAL_CONSUME=0。');
  }

  // 2) 运维与公网暴露
  if (str(env, 'CONTENT_SAFETY_EXPOSE_AUDIT') !== '0') {
    push(errors, 'AUDIT_EXPOSURE', '生产必须设置 CONTENT_SAFETY_EXPOSE_AUDIT=0，审计/风控日志不能公网裸露。');
  }
  const cors = str(env, 'CORS_ORIGINS');
  if (cors.split(',').map((x) => x.trim()).includes('*')) {
    push(errors, 'CORS_WILDCARD', '生产 CORS_ORIGINS 禁止使用 *。同源部署可留空。');
  }
  const admin = str(env, 'ADMIN_TOKEN');
  if (admin.length < 24 || placeholder(admin)) {
    push(errors, 'ADMIN_TOKEN', 'ADMIN_TOKEN 必须配置为高强度随机值（建议至少 24 字符）。');
  }

  // 3) 微信登录与支付
  const appid = str(env, 'WX_APPID');
  const appSecret = str(env, 'WX_APP_SECRET');
  if (!/^wx[a-zA-Z0-9]{8,}$/.test(appid) || placeholder(appid)) {
    push(errors, 'WX_APPID', 'WX_APPID 未正确配置。');
  }
  if (!appSecret || placeholder(appSecret)) {
    push(errors, 'WX_APP_SECRET', 'WX_APP_SECRET 未正确配置，小程序无法建立真实登录会话。');
  }
  if (facts.projectAppId && appid && facts.projectAppId !== appid) {
    push(errors, 'APPID_MISMATCH', `project.config.json 的 appid(${facts.projectAppId}) 与 WX_APPID(${appid}) 不一致。`);
  }
  if (str(env, 'WXPAY_APPID') !== appid) {
    push(errors, 'WXPAY_APPID', 'WXPAY_APPID 必须与 WX_APPID 完全一致。');
  }
  for (const key of ['WXPAY_MCHID', 'WXPAY_APIV3_KEY', 'WXPAY_MCH_SERIAL', 'WXPAY_PRIVATE_KEY_PATH', 'WXPAY_NOTIFY_URL']) {
    if (!str(env, key) || placeholder(str(env, key))) {
      push(errors, key, `${key} 未正确配置。`);
    }
  }
  if (str(env, 'WXPAY_APIV3_KEY').length !== 32) {
    push(errors, 'WXPAY_APIV3_KEY_LENGTH', 'WXPAY_APIV3_KEY 必须是 32 字符。');
  }
  if (str(env, 'WXPAY_NOTIFY_URL') && !/^https:\/\//i.test(str(env, 'WXPAY_NOTIFY_URL'))) {
    push(errors, 'WXPAY_NOTIFY_HTTPS', 'WXPAY_NOTIFY_URL 必须是公网 HTTPS 地址。');
  }
  if (str(env, 'WXPAY_NOTIFY_URL') !== 'https://hum2.cn/api/v1/wxpay/notify') {
    push(errors, 'WXPAY_NOTIFY_URL_EXACT', 'WXPAY_NOTIFY_URL 必须为 https://hum2.cn/api/v1/wxpay/notify。');
  }
  if (!facts.wxpayPrivateKeyExists) {
    push(errors, 'WXPAY_PRIVATE_KEY_FILE', 'WXPAY_PRIVATE_KEY_PATH 指向的商户私钥文件不存在。');
  }

  // 4) AI 主链路
  if (!str(env, 'QWEN_API_KEY') || placeholder(str(env, 'QWEN_API_KEY'))) {
    push(errors, 'QWEN_API_KEY', 'QWEN_API_KEY 未配置，无法做真实声音理解。');
  }
  if (!str(env, 'DEEPSEEK_API_KEY') || placeholder(str(env, 'DEEPSEEK_API_KEY'))) {
    push(errors, 'DEEPSEEK_API_KEY', 'DEEPSEEK_API_KEY 未配置，歌词/导演链路不完整。');
  }

  const primary = (str(env, 'SONG_PROVIDER') || 'suno').toLowerCase();
  const fallback = (str(env, 'SONG_PROVIDER_FALLBACK') || 'mureka').toLowerCase();
  const sunoOk = Boolean(str(env, 'SUNO_AGENT_BASE_URL') && str(env, 'SUNO_AGENT_API_KEY') && !placeholder(str(env, 'SUNO_AGENT_API_KEY')));
  const murekaOk = Boolean(str(env, 'MUREKA_API_KEY') && !placeholder(str(env, 'MUREKA_API_KEY')));
  const providerOk = (p) => p === 'suno' ? sunoOk : p === 'mureka' ? murekaOk : false;

  if (!providerOk(primary)) {
    push(errors, 'PRIMARY_PROVIDER', `主音乐 Provider(${primary}) 未配置可用凭据。`);
  }
  if (fallback && fallback !== primary && !providerOk(fallback)) {
    push(warnings, 'FALLBACK_PROVIDER', `备用 Provider(${fallback}) 未配置；主线路故障时将无法自动切换。`);
  }
  if (str(env, 'MUREKA_BASE_URL') && !/^https:\/\//i.test(str(env, 'MUREKA_BASE_URL'))) {
    push(errors, 'MUREKA_HTTPS', 'MUREKA_BASE_URL 必须使用 HTTPS。');
  }
  if (str(env, 'SUNO_AGENT_BASE_URL') && !/^https:\/\//i.test(str(env, 'SUNO_AGENT_BASE_URL'))) {
    push(errors, 'SUNO_HTTPS', 'SUNO_AGENT_BASE_URL 必须使用 HTTPS。');
  }

  // 5) 媒体与安全
  if (!facts.ffmpegOk) {
    push(errors, 'FFMPEG', 'FFmpeg 不可用：高光裁切、转码、9:16 分享视频无法可靠工作。');
  }
  const safety = (str(env, 'CONTENT_SAFETY_PROVIDER') || 'local').toLowerCase();
  if (safety === 'off') {
    push(errors, 'CONTENT_SAFETY', 'CONTENT_SAFETY_PROVIDER 不能为 off。');
  } else if (safety === 'local') {
    push(warnings, 'CONTENT_SAFETY_LOCAL', '当前仅本地规则检测；正式提审前应确认是否满足你的内容安全/平台审核方案。');
  }

  // 6) 存储、Worker 与成本
  const assetDriver = (str(env, 'ASSET_DRIVER') || (facts.cosConfigured ? 'cos' : 'local')).toLowerCase();
  if (assetDriver === 'local') {
    push(warnings, 'LOCAL_STORAGE', '音频仍使用服务器本地盘；早期可用，但多实例/扩容前建议迁 COS。');
  }
  const workerMode = (str(env, 'WORKER_MODE') || 'inline').toLowerCase();
  if (workerMode === 'external' && !enabled(env, 'RELEASE_EXTERNAL_WORKER_CONFIRMED')) {
    push(errors, 'EXTERNAL_WORKER', 'WORKER_MODE=external，但未设置 RELEASE_EXTERNAL_WORKER_CONFIRMED=1；否则任务会永远停在 queued。');
  }
  const dailyLimit = Number(str(env, 'DAILY_COST_LIMIT_CNY') || 0);
  if (!Number.isFinite(dailyLimit) || dailyLimit <= 0) {
    push(errors, 'DAILY_COST_LIMIT', 'DAILY_COST_LIMIT_CNY 必须设置为正数，防止上游成本失控。');
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    summary: {
      primaryProvider: primary,
      fallbackProvider: fallback || null,
      assetDriver,
      workerMode,
      projectAppId: facts.projectAppId || null,
      siteDomain,
      webIcp,
      miniIcp,
    },
  };
}
