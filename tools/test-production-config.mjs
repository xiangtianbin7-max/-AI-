// 生产配置 Gate 零网络测试
import assert from 'node:assert/strict';
import { validateProductionConfig } from './check-production-config.mjs';

const valid = {
  AUTH_MODE: 'required',
  SESSION_SECRET: 's'.repeat(64),
  ADMIN_TOKEN: 'a'.repeat(64),
  QWEN_API_KEY: 'sk-qwen-real',
  DEEPSEEK_API_KEY: 'sk-deepseek-real',
  SONG_PROVIDER: 'suno',
  SONG_PROVIDER_FALLBACK: 'mureka',
  SUNO_AGENT_BASE_URL: 'https://open.suno.cn',
  SUNO_AGENT_API_KEY: 'suno-real',
  MUREKA_API_KEY: 'mureka-real',
  MUREKA_FANOUT: '2',
  WXPAY_APPID: 'wx1234567890abcdef',
  WX_APP_SECRET: 'wechat-secret-real',
  WXPAY_MCHID: '1234567890',
  WXPAY_APIV3_KEY: 'k'.repeat(32),
  WXPAY_MCH_SERIAL: 'SERIAL123',
  WXPAY_PRIVATE_KEY_PATH: '/secure/apiclient_key.pem',
  WXPAY_NOTIFY_URL: 'https://hum2.cn/api/v1/wxpay/notify',
  ALLOW_INTERNAL_CONSUME: '0',
  ALLOW_DEVICE_SESSION: '0',
  ALLOW_LEGACY_DEVICE_MIGRATION: '0',
  DAILY_COST_LIMIT_CNY: '200',
  ASSET_DRIVER: 'local',
};

let r = validateProductionConfig(valid, { fileExists: () => true });
assert.equal(r.ok, true, r.errors.join('\n'));
assert.ok(r.warnings.some((x) => /ASSET_DRIVER=local/.test(x)));

r = validateProductionConfig({ ...valid, AUTH_MODE: 'optional' }, { fileExists: () => true });
assert.equal(r.ok, false);
assert.ok(r.errors.some((x) => /AUTH_MODE/.test(x)));

r = validateProductionConfig({ ...valid, SESSION_SECRET: 'short' }, { fileExists: () => true });
assert.equal(r.ok, false);
assert.ok(r.errors.some((x) => /SESSION_SECRET/.test(x)));

r = validateProductionConfig({ ...valid, WXPAY_NOTIFY_URL: 'http://hum2.cn/api/v1/wxpay/notify' }, { fileExists: () => true });
assert.equal(r.ok, false);
assert.ok(r.errors.some((x) => /HTTPS/.test(x)));

r = validateProductionConfig({ ...valid }, { fileExists: () => false });
assert.equal(r.ok, false);
assert.ok(r.errors.some((x) => /私钥文件不存在/.test(x)));

r = validateProductionConfig({ ...valid, ALLOW_INTERNAL_CONSUME: '1' }, { fileExists: () => true });
assert.equal(r.ok, false);
assert.ok(r.errors.some((x) => /ALLOW_INTERNAL_CONSUME/.test(x)));

r = validateProductionConfig({ ...valid, ALLOW_DEVICE_SESSION: '1' }, { fileExists: () => true });
assert.equal(r.ok, false);
assert.ok(r.errors.some((x) => /ALLOW_DEVICE_SESSION/.test(x)));

r = validateProductionConfig({ ...valid, ALLOW_LEGACY_DEVICE_MIGRATION: '1' }, { fileExists: () => true });
assert.equal(r.ok, false);
assert.ok(r.errors.some((x) => /ALLOW_LEGACY_DEVICE_MIGRATION/.test(x)));

r = validateProductionConfig({ ...valid, SONG_PROVIDER: 'mureka', SONG_PROVIDER_FALLBACK: 'off', MUREKA_FANOUT: '1' }, { fileExists: () => true });
assert.equal(r.ok, true);
assert.ok(r.warnings.some((x) => /MUREKA_FANOUT/.test(x)));

console.log('PASS production-config: auth/payment/providers/cost gates');
