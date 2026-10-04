// 生产部署配置 Gate：缺关键安全/付费/模型配置时直接拒绝上线。
// CLI: node tools/check-production-config.mjs
import 'dotenv/config';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const badPlaceholder = (v) => {
  const s = String(v || '').trim().toLowerCase();
  return !s || /^x+$/.test(s) || /^(changeme|change-me|todo|test|demo|example|your[-_]?)/.test(s);
};

export function validateProductionConfig(env = process.env, opts = {}) {
  const fileExists = opts.fileExists || existsSync;
  const errors = [];
  const warnings = [];
  const need = (name, message) => {
    const v = String(env[name] || '').trim();
    if (badPlaceholder(v)) errors.push(message || `${name} 未配置`);
    return v;
  };

  const authMode = String(env.AUTH_MODE || '').trim().toLowerCase();
  if (authMode !== 'required') errors.push('AUTH_MODE 必须为 required（公网生产环境不能降级到客户端 deviceId）');

  const sessionSecret = need('SESSION_SECRET', 'SESSION_SECRET 必须配置稳定随机密钥');
  if (sessionSecret && sessionSecret.length < 32) errors.push('SESSION_SECRET 至少 32 字符');

  const adminToken = need('ADMIN_TOKEN', 'ADMIN_TOKEN 必须配置，后台不能使用空令牌');
  if (adminToken && adminToken.length < 32) errors.push('ADMIN_TOKEN 至少 32 字符');

  need('QWEN_API_KEY', 'QWEN_API_KEY 未配置：无法做真实声音理解');
  need('DEEPSEEK_API_KEY', 'DEEPSEEK_API_KEY 未配置：无法做真实歌词/导演文本生成');

  const primary = String(env.SONG_PROVIDER || 'suno').trim().toLowerCase();
  const fallback = String(env.SONG_PROVIDER_FALLBACK || '').trim().toLowerCase();
  const checkProvider = (name, role) => {
    if (name === 'suno') {
      need('SUNO_AGENT_BASE_URL', `${role} Suno 缺 SUNO_AGENT_BASE_URL`);
      need('SUNO_AGENT_API_KEY', `${role} Suno 缺 SUNO_AGENT_API_KEY`);
    } else if (name === 'mureka') {
      need('MUREKA_API_KEY', `${role} Mureka 缺 MUREKA_API_KEY`);
      const fanout = Number(env.MUREKA_FANOUT || 2);
      if (fanout !== 2) warnings.push('MUREKA_FANOUT 建议为 2，才能与 A/B 两首交付契约一致');
    } else {
      errors.push(`${role} SONG_PROVIDER 不受支持：${name || '(空)'}`);
    }
  };
  checkProvider(primary, '主线路');
  if (fallback && fallback !== primary && fallback !== 'none' && fallback !== 'off') checkProvider(fallback, '备用线路');

  const appid = need('WXPAY_APPID', 'WXPAY_APPID 未配置：微信登录/JSAPI 支付不可用');
  need('WX_APP_SECRET', 'WX_APP_SECRET 未配置：wx.login 无法换 openid');
  need('WXPAY_MCHID', 'WXPAY_MCHID 未配置');
  const apiV3 = need('WXPAY_APIV3_KEY', 'WXPAY_APIV3_KEY 未配置');
  if (apiV3 && apiV3.length !== 32) errors.push('WXPAY_APIV3_KEY 必须恰好 32 字符');
  need('WXPAY_MCH_SERIAL', 'WXPAY_MCH_SERIAL 未配置');

  const keyPath = need('WXPAY_PRIVATE_KEY_PATH', 'WXPAY_PRIVATE_KEY_PATH 未配置');
  if (keyPath && !fileExists(keyPath)) errors.push(`微信支付商户私钥文件不存在：${keyPath}`);

  const notify = need('WXPAY_NOTIFY_URL', 'WXPAY_NOTIFY_URL 未配置');
  if (notify && !/^https:\/\//i.test(notify)) errors.push('WXPAY_NOTIFY_URL 必须使用 HTTPS');
  if (notify && !/\/api\/v1\/wxpay\/notify(?:$|[?#])/i.test(notify)) {
    errors.push('WXPAY_NOTIFY_URL 必须指向 /api/v1/wxpay/notify');
  }

  if (String(env.ALLOW_INTERNAL_CONSUME || '0') === '1') {
    errors.push('ALLOW_INTERNAL_CONSUME 生产环境必须为 0/未设置');
  }

  if (String(env.ALLOW_DEVICE_SESSION || '0') === '1') {
    errors.push('ALLOW_DEVICE_SESSION 生产环境必须为 0/未设置；required 模式只允许真实微信身份签票');
  }
  if (String(env.ALLOW_LEGACY_DEVICE_MIGRATION || '0') === '1') {
    errors.push('ALLOW_LEGACY_DEVICE_MIGRATION 生产常态必须为 0；仅受控迁移窗口临时开启');
  }

  const dailyLimit = Number(env.DAILY_COST_LIMIT_CNY || 0);
  if (!(dailyLimit > 0)) errors.push('DAILY_COST_LIMIT_CNY 必须设置为正数，避免成本熔断失效');

  const assetDriver = String(env.ASSET_DRIVER || 'local').toLowerCase();
  if (assetDriver === 'local') warnings.push('ASSET_DRIVER=local 适合单机早期上线；扩容前应迁 COS/对象存储');

  if (appid && !/^wx[a-z0-9]+$/i.test(appid)) warnings.push('WXPAY_APPID 格式看起来不像微信小程序 AppID，请人工复核');

  return { ok: errors.length === 0, errors, warnings };
}

function printResult(r) {
  if (r.warnings.length) {
    console.log('\n生产配置提醒：');
    for (const w of r.warnings) console.log('  WARN  ' + w);
  }
  if (r.errors.length) {
    console.error('\n生产配置未通过：');
    for (const e of r.errors) console.error('  FAIL  ' + e);
  } else {
    console.log('\nPASS 生产配置硬 Gate');
  }
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) {
  const result = validateProductionConfig();
  printResult(result);
  process.exit(result.ok ? 0 : 1);
}
