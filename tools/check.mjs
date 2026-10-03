import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const NODE = process.execPath;
const out = [];

function run(label, args) {
  const t0 = Date.now();
  const r = spawnSync(NODE, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  out.push(`\n===== ${label} (exit=${r.status}, ${((Date.now() - t0) / 1000).toFixed(1)}s) =====`);
  out.push('--- stdout ---');
  out.push((r.stdout || '').trim() || '(空)');
  out.push('--- stderr ---');
  out.push((r.stderr || '').trim() || '(空)');
  return r.status;
}

const tsc = run('tsc --noEmit', ['./node_modules/typescript/bin/tsc', '--noEmit']);
const build = run('vite build', ['./node_modules/vite/bin/vite.js', 'build']);

out.push(`\n===== 结论 =====`);
out.push(`tsc  exit=${tsc}  ${tsc === 0 ? '✅ 类型检查通过' : '❌ 有类型错误'}`);
out.push(`build exit=${build}  ${build === 0 ? '✅ 构建通过' : '❌ 构建失败'}`);

fs.writeFileSync('.check-out.txt', out.join('\n'), 'utf8');
console.log('tsc=' + tsc + ' build=' + build);
