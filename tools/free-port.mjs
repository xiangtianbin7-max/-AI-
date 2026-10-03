// 临时：释放指定端口（默认 8787），结果写入 .freeport-out.txt
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = process.argv[2] || '8787';
const out = [];
try {
  const net = execSync('netstat -ano', { encoding: 'utf8' });
  const pids = new Set();
  for (const line of net.split(/\r?\n/)) {
    if (line.includes(`:${port}`) && /LISTENING/i.test(line)) {
      const parts = line.trim().split(/\s+/);
      const pid = parts[parts.length - 1];
      if (/^\d+$/.test(pid)) pids.add(pid);
    }
  }
  out.push('found pids: ' + [...pids].join(',') || 'none');
  for (const pid of pids) {
    try {
      execSync(`taskkill /PID ${pid} /F`, { encoding: 'utf8' });
      out.push(`killed ${pid}`);
    } catch (e) {
      out.push(`kill ${pid} failed: ${e.message}`);
    }
  }
  if (pids.size === 0) out.push('nothing to kill');
} catch (e) {
  out.push('error: ' + e.message);
}
writeFileSync(path.join(root, '.freeport-out.txt'), out.join('\n'), 'utf8');
