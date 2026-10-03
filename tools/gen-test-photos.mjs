// 生成 MV 走查用的测试照片（本地 ffmpeg，零依赖）。
// 竖版 2 张 + 横版 1 张：用来验证「竖图直接撑满 / 横图自动放大裁切、不留白」。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ffmpeg = require('@ffmpeg-installer/ffmpeg').path;
const proj = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(proj, 'test-assets', 'mv');
fs.mkdirSync(out, { recursive: true });

const specs = [
  { file: 'photo-v1.png', size: '1080x1920', color: '0x1E3A8A' }, // 竖版 · 深蓝
  { file: 'photo-v2.png', size: '1080x1920', color: '0xB45309' }, // 竖版 · 赭橙
  { file: 'photo-h1.png', size: '1920x1080', color: '0x166534' }, // 横版 · 墨绿
];

for (const s of specs) {
  const dst = path.join(out, s.file);
  const r = spawnSync(
    ffmpeg,
    ['-y', '-f', 'lavfi', '-i', `color=c=${s.color}:s=${s.size}`, '-frames:v', '1', dst],
    { encoding: 'utf8' }
  );
  const ok = r.status === 0 && fs.existsSync(dst);
  const kb = ok ? Math.round(fs.statSync(dst).size / 1024) : 0;
  console.log(`${ok ? 'OK ' : 'FAIL'} ${s.file}  ${s.size}  ${kb}KB`);
  if (!ok) console.log(String(r.stderr).split('\n').slice(-6).join('\n'));
}
