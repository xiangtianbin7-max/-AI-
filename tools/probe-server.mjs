// 临时：拉起后端，探测 /api/health 与 /api/points，写入 .probe-out.txt 后退出
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = process.env.PORT || '8787';
const log = [];

const child = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT } });
child.stdout.on('data', (d) => log.push('[server] ' + d.toString().trim()));
child.stderr.on('data', (d) => log.push('[server-err] ' + d.toString().trim()));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function tryFetch(url) {
  try {
    const r = await fetch(url);
    const text = await r.text();
    return { status: r.status, body: text.slice(0, 1200) };
  } catch (e) {
    return { error: String(e?.message || e) };
  }
}

(async () => {
  let health = null;
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    health = await tryFetch(`http://127.0.0.1:${PORT}/api/health`);
    if (health?.status === 200) break;
  }
  const points = await tryFetch(`http://127.0.0.1:${PORT}/api/points`);
  const out = [
    'HEALTH=' + JSON.stringify(health, null, 2),
    'POINTS=' + JSON.stringify(points, null, 2),
    '--- server log ---',
    ...log,
  ].join('\n');
  writeFileSync(path.join(root, '.probe-out.txt'), out, 'utf8');
  child.kill();
  setTimeout(() => process.exit(0), 300);
})();
