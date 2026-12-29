// 2026-12-29 体检报告的 6 个修复：
//   1. 出歌失败给用户看友好提示（原文只进日志）
//   2. 上游调用都有超时
//   3. 没生成的上传录音会被定时清理
//   4. Suno 余额接口只给后台
//   5. 部署时进程能自己退出（优雅停机）
//   6. 网站有 favicon.ico
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { envMs, publicJobError, timeoutSignal } from '../server/utils/upstream.js';
import { saveUpload, sweepUploads } from '../server/store/uploadStore.js';

let passed = 0;
async function t(name, fn) {
  await fn();
  passed++;
  console.log(`✓ ${name}`);
}
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

await t('上游原文不会出现在给用户的提示里', () => {
  const raw = 'SUNO 提交失败 502 @https://relay.example.com/api/v1/music: <html>Bad Gateway</html>';
  const msg = publicJobError(new Error(raw));
  assert.ok(!msg.includes('http'), msg);
  assert.ok(!msg.includes('502'), msg);
  assert.ok(msg.includes('不消耗创作额度'), msg);
});

await t('超时会说「响应太慢」', () => {
  assert.match(publicJobError(new Error('The operation was aborted due to timeout')), /太慢/);
  assert.match(publicJobError('DeepSeek 请求超时'), /太慢/);
  assert.doesNotMatch(publicJobError('Qwen 请求失败 400'), /太慢/);
  assert.ok(publicJobError(undefined).length > 0);
});

await t('超时毫秒数：环境变量优先，非法值用默认', () => {
  process.env.__T_MS = '1500';
  assert.equal(envMs('__T_MS', 9000), 1500);
  process.env.__T_MS = 'abc';
  assert.equal(envMs('__T_MS', 9000), 9000);
  process.env.__T_MS = '0';
  assert.equal(envMs('__T_MS', 9000), 9000);
  delete process.env.__T_MS;
  assert.ok(timeoutSignal('__T_MS', 1000) instanceof AbortSignal);
});

await t('卡住的上游请求会在超时后放弃', async () => {
  const { createServer } = await import('node:http');
  const server = createServer(() => { /* 永远不回 */ });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  process.env.__T_MS = '300';
  const t0 = Date.now();
  await assert.rejects(fetch(`http://127.0.0.1:${port}/`, { signal: timeoutSignal('__T_MS', 60_000) }), (e) => {
    assert.match(publicJobError(e), /太慢/);
    return true;
  });
  assert.ok(Date.now() - t0 < 3000, '应在 0.3 秒左右放弃');
  delete process.env.__T_MS;
  server.closeAllConnections?.();
  server.close();
});

await t('所有模型调用都带超时', () => {
  for (const f of ['server/providers/audio.js', 'server/providers/suno.js', 'server/providers/mureka.js']) {
    const s = src(f);
    const calls = s.match(/await fetch\([^;]*?\}\)/gs) || [];
    assert.ok(calls.length > 0, f);
    for (const c of calls) assert.ok(/signal:/.test(c), `${f} 有一处 fetch 没有超时：${c.slice(0, 80)}`);
  }
  const lyr = src('server/providers/lyrics.js');
  assert.match(lyr, /timeoutMs = fastTimeout/);
  assert.match(lyr, /LYRICS_THINK_ONLY_TIMEOUT_MS/);
});

await t('出歌失败路径不再把原文写进 job.error', () => {
  const s = src('server/pipeline.js');
  assert.doesNotMatch(s, /job\.error = String\(e\?\.message \|\| e\)/);
  assert.doesNotMatch(s, /job\.error = songs\.map/);
  assert.doesNotMatch(s, /s\.error = q\.failedReason/);
  assert.match(s, /logError\('pipeline_failed'/);
});

await t('过期的上传录音会被清掉，新的留着', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hum2-up-'));
  try {
    const old = await saveUpload({ bytes: Buffer.from('old') }, { dir });
    const fresh = await saveUpload({ bytes: Buffer.from('new') }, { dir });
    const oldId = old.audioId || old.id;
    const metaFile = path.join(dir, `${oldId}.json`);
    const meta = JSON.parse(await readFile(metaFile, 'utf8'));
    meta.createdAt = Date.now() - 7 * 3600 * 1000;
    const { writeFile } = await import('node:fs/promises');
    await writeFile(metaFile, JSON.stringify(meta));
    const r = await sweepUploads({}, { dir });
    assert.equal(r.removed, 1);
    const left = await readdir(dir);
    const freshId = fresh.audioId || fresh.id;
    assert.ok(left.some((f) => f.startsWith(freshId)), '新上传应保留');
    assert.ok(!left.some((f) => f.startsWith(oldId)), '7 小时前的上传应删除');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

await t('后端启动后会定时清理上传录音', () => {
  const s = src('server.js');
  assert.match(s, /sweepUploads\(\)/);
  assert.match(s, /UPLOAD_SWEEP_MINUTES/);
});

await t('Suno 余额接口要后台令牌', () => {
  const s = src('server.js');
  const i = s.indexOf("app.get('/api/v1/points'");
  assert.ok(i > 0);
  assert.match(s.slice(i, i + 300), /requireAdmin\(req, res\)/);
});

await t('收到停止信号会关掉服务并在 pm2 强杀前退出', () => {
  const s = src('server.js');
  assert.match(s, /const httpServer = app\.listen/);
  assert.match(s, /process\.on\('SIGTERM', \(\) => shutdown\('SIGTERM'\)\)/);
  assert.match(s, /httpServer\.close\(/);
  const grace = Number((s.match(/SHUTDOWN_GRACE_MS \|\| (\d+)/) || [])[1]);
  assert.ok(grace > 0 && grace < 8000, 'pm2 默认 8 秒强杀，退出要更早');
});

await t('网站有 favicon.ico', () => {
  const p = new URL('../public/favicon.ico', import.meta.url);
  assert.ok(existsSync(p));
  const b = readFileSync(p);
  assert.equal(b.readUInt16LE(0), 0);
  assert.equal(b.readUInt16LE(2), 1, 'ICO 文件头');
});

console.log(`\n${passed} passed`);
