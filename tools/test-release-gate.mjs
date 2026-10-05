import assert from 'node:assert/strict';
import { evaluateReleaseGate } from '../server/config/releaseGate.js';

const env = {
  NODE_ENV: 'production',
  SITE_DOMAIN: 'hum2.cn',
  VITE_ICP_NO: '苏ICP备2026073986号-3',
  MINI_PROGRAM_ICP_NO: '苏ICP备2026073986号-1X',
  AUTH_MODE: 'required',
  SESSION_SECRET: 'a'.repeat(64),
  ALLOW_DEVICE_SESSION: '0',
  ALLOW_LEGACY_DEVICE_MIGRATION: '0',
  ALLOW_INTERNAL_CREDIT: '0',
  ALLOW_INTERNAL_CONSUME: '0',
  CONTENT_SAFETY_EXPOSE_AUDIT: '0',
  CORS_ORIGINS: 'https://app.example.cn',
  ADMIN_TOKEN: 'b'.repeat(48),
  WX_APPID: 'wx1234567890abcdef',
  WX_APP_SECRET: 'real-app-secret-value',
  WXPAY_APPID: 'wx1234567890abcdef',
  WXPAY_MCHID: '1900000001',
  WXPAY_APIV3_KEY: 'c'.repeat(32),
  WXPAY_MCH_SERIAL: 'SERIAL001',
  WXPAY_PRIVATE_KEY_PATH: '/secure/apiclient_key.pem',
  WXPAY_NOTIFY_URL: 'https://api.example.cn/api/v1/wxpay/notify',
  QWEN_API_KEY: 'sk-qwen-real-value',
  DEEPSEEK_API_KEY: 'sk-deepseek-real-value',
  SONG_PROVIDER: 'suno',
  SONG_PROVIDER_FALLBACK: 'mureka',
  SUNO_AGENT_BASE_URL: 'https://suno.example.cn',
  SUNO_AGENT_API_KEY: 'sk-suno-real-value',
  MUREKA_BASE_URL: 'https://api.mureka.cn',
  MUREKA_API_KEY: 'mk-real-value',
  CONTENT_SAFETY_PROVIDER: 'wechat',
  ASSET_DRIVER: 'cos',
  WORKER_MODE: 'inline',
  DAILY_COST_LIMIT_CNY: '200',
};

const facts = {
  projectAppId: env.WX_APPID,
  wxpayPrivateKeyExists: true,
  ffmpegOk: true,
  cosConfigured: true,
};

const good = evaluateReleaseGate(env, facts);
assert.equal(good.ok, true);
assert.equal(good.errors.length, 0);

const bad = evaluateReleaseGate({
  ...env,
  AUTH_MODE: 'optional',
  CONTENT_SAFETY_EXPOSE_AUDIT: '1',
  ALLOW_INTERNAL_CREDIT: '1',
  CORS_ORIGINS: '*',
  VITE_ICP_NO: '错误备案号',
  WXPAY_NOTIFY_URL: 'https://wrong.example.com/notify',
}, { ...facts, ffmpegOk: false });
assert.equal(bad.ok, false);
for (const code of ['WEB_ICP', 'WXPAY_NOTIFY_URL_EXACT', 'AUTH_MODE', 'AUDIT_EXPOSURE', 'ALLOW_INTERNAL_CREDIT', 'CORS_WILDCARD', 'FFMPEG']) {
  assert.ok(bad.errors.some((x) => x.code === code), 'missing gate: ' + code);
}

console.log('PASS release-gate: production hard blockers are enforced');
