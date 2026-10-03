/**
 * 小程序自动上传 —— 用 miniprogram-ci 把 miniprogram/ 直接传到微信后台「开发版本」，
 * 跳过开发者工具的手动「上传」按钮。
 *
 * 前置（一次性）：
 *  1. mp.weixin.qq.com → 开发 → 开发管理 → 开发设置 → 小程序代码上传：
 *     - 「生成代码上传密钥」→ 下载得到的 .key 文件放到项目根目录（如 private.humliangju.key）
 *     - 密钥文件已加入 .gitignore，绝不进 git
 *     - 同页配置「IP 白名单」→ 填本机公网出口 IP（或临时关闭白名单校验）
 *  2. npm i -D miniprogram-ci（已装可跳过）
 *  3. .env 里配 MINI_PROGRAM_APPID=wx你的appid
 *
 * 用法：
 *   node tools/upload-miniprogram.mjs [版本号] [备注]
 *   例：node tools/upload-miniprogram.mjs 0.1.0 "内测：三端联调"
 *   不传版本号则用 package.json 的 version 自动加日期后缀。
 *
 * 传完在 mp 后台「版本管理 → 开发版本」里能看到，再手动「选为体验版」即可。
 * robot 编号：1~30，同一 robot 反复上传会覆盖该机器人的版本记录。
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(ROOT, '.env') });
// .env 不存在不报错，静默继续（CI 环境用环境变量也行）

const appid = process.env.MINI_PROGRAM_APPID || process.env.WX_APPID || '';
const keyPath = process.env.MINI_UPLOAD_KEY_PATH || '';
const robot = Number(process.env.MINI_UPLOAD_ROBOT || 1);

function fail(msg) {
  console.error(`[upload-miniprogram] ✗ ${msg}`);
  process.exit(1);
}

if (!appid || appid.startsWith('wx') === false) {
  fail('MINI_PROGRAM_APPID 未配置（.env 里加 MINI_PROGRAM_APPID=wx你的appid）');
}
if (!keyPath) {
  fail('MINI_UPLOAD_KEY_PATH 未配置（.env 里加 MINI_UPLOAD_KEY_PATH=./private.xxx.key）');
}
const keyAbs = path.resolve(ROOT, keyPath);
if (!fs.existsSync(keyAbs)) {
  fail(`上传密钥文件不存在：${keyAbs}\n  去 mp 后台「开发设置 → 小程序代码上传」生成并下载密钥`);
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const dateTag = new Date().toISOString().slice(5, 10).replace('-', '.'); // 09.27
const version = process.argv[2] || `${pkg.version}-mp.${dateTag}`;
const desc = process.argv[3] || '哼两句成歌 · 自动上传';

// miniprogram-ci 各版本导出结构不一致：老版本是命名导出 `ci`（含 Project/upload），
// 2.1.x 起改为 default 上挂 Project/upload，顶层只留 upload。这里做兼容兜底。
const ciMod = await import('miniprogram-ci');
const ci = ciMod.ci || ciMod.default || ciMod;
const ProjectCtor = ciMod.Project || ci.Project;
const uploadFn = ciMod.upload || ci.upload;
if (typeof ProjectCtor !== 'function' || typeof uploadFn !== 'function') {
  fail(`miniprogram-ci 导出异常：Project=${typeof ProjectCtor} upload=${typeof uploadFn}`);
}

const project = new ProjectCtor({
  appid,
  type: 'miniProgram',
  projectPath: path.join(ROOT, 'miniprogram'),
  privateKeyPath: keyAbs,
  ignores: ['node_modules/**/*'],
});

// 上传前探测本机公网出口 IP：微信后台「开发设置 → 小程序代码上传 → IP白名单」
// 必须包含它，否则报 -10008 invalid ip。家宽 IP 会变，每次上传前先确认。
let publicIp = '';
try {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 8000);
  const r = await fetch('https://myip.ipip.net', { signal: ac.signal });
  clearTimeout(timer);
  publicIp = (await r.text()).match(/\d+\.\d+\.\d+\.\d+/)?.[0] || '';
} catch {
  /* 探测失败不影响上传 */
}
console.log(`[upload-miniprogram] 上传中… appid=${appid} version=${version} robot=${robot}`);
if (publicIp) {
  console.log(`  本机公网出口 IP：${publicIp} —— 若报 invalid ip，去后台把它加进 IP 白名单（或临时关闭白名单校验）`);
}
try {
  const result = await uploadFn({
    project,
    version,
    desc,
    robot,
    threads: 4,
    setting: {
      es6: true,
      es7: true,
      minified: true,
      minifyWXSS: true,
      minifyWXML: true,
      autoPrefixWXSS: true,
    },
    onProgressUpdate: (task) => {
      if (task && task._status === 'done' && task._msg) {
        console.log(`  ${task._id || ''} ${task._msg}`);
      }
    },
  });
  console.log('[upload-miniprogram] ✓ 上传完成');
  console.log(`  子包体积: ${JSON.stringify(result.subPackageInfo || [])}`);
  console.log(`  插件体积: ${JSON.stringify(result.pluginInfo || [])}`);
  console.log(`\n  下一步：mp.weixin.qq.com → 版本管理 → 开发版本（robot ${robot}）→ 选为体验版`);
} catch (err) {
  const msg = String((err && err.message) || err);
  if (msg.includes('-10008') || msg.includes('invalid ip')) {
    const ip = msg.match(/\d+\.\d+\.\d+\.\d+/)?.[0] || publicIp || '（见上方探测结果）';
    fail(
      `IP 白名单未放行：微信识别出你的出口 IP 为 ${ip}\n` +
        '  处理：mp.weixin.qq.com → 开发 → 开发管理 → 开发设置 → 小程序代码上传\n' +
        `  → IP白名单 里添加 ${ip}（家宽 IP 会变，也可直接关闭白名单校验）→ 保存后重试`,
    );
  }
  fail(
    `上传失败：${msg}\n` +
      '  常见原因：① 密钥/IP白名单不匹配（开发设置里重新生成或改白名单）\n' +
      '  ② 该微信号不是本小程序的项目成员（成员管理里添加）\n' +
      '  ③ appid 填错',
  );
}
