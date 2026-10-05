// 上线前一键验收：不调用付费上游，不发网络请求。
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(ROOT, '.env') });

const { evaluateReleaseGate } = await import('../server/config/releaseGate.js');
const { isFfmpegUsable } = await import('../server/utils/transcode.js');
const { isCosConfigured } = await import('../server/store/objectStore.js');

let projectAppId = '';
try {
  const p = JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram/project.config.json'), 'utf8'));
  projectAppId = String(p.appid || '').trim();
} catch {}

const keyPath = String(process.env.WXPAY_PRIVATE_KEY_PATH || '').trim();
const keyAbs = keyPath ? (path.isAbsolute(keyPath) ? keyPath : path.resolve(ROOT, keyPath)) : '';

const facts = {
  projectAppId,
  wxpayPrivateKeyExists: Boolean(keyAbs && fs.existsSync(keyAbs)),
  ffmpegOk: await isFfmpegUsable(),
  cosConfigured: isCosConfigured(),
};

const result = evaluateReleaseGate(process.env, facts);

console.log('\n=== 哼两句成歌 · Release Gate ===');
for (const e of result.errors) console.log(`✗ [${e.code}] ${e.message}`);
for (const w of result.warnings) console.log(`! [${w.code}] ${w.message}`);

console.log('\n运行摘要：');
console.log(`  主模型：${result.summary.primaryProvider}`);
console.log(`  备用：${result.summary.fallbackProvider || '未设置'}`);
console.log(`  存储：${result.summary.assetDriver}`);
console.log(`  Worker：${result.summary.workerMode}`);
console.log(`  project appid：${result.summary.projectAppId || '未读取'}`);
console.log(`  正式域名：${result.summary.siteDomain || '未配置'}`);
console.log(`  网站备案：${result.summary.webIcp || '未配置'}`);
console.log(`  小程序备案：${result.summary.miniIcp || '未配置'}`);

if (!result.ok) {
  console.error(`\nRELEASE BLOCKED：${result.errors.length} 个硬错误，${result.warnings.length} 个警告。\n`);
  process.exit(1);
}
console.log(`\nRELEASE GATE PASSED：0 个硬错误，${result.warnings.length} 个警告。\n`);
