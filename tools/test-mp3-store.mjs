/**
 * 存储格式策略单测：验证「只存 MP3」省空间，且任何情况下都不丢音频。
 *   node tools/test-mp3-store.mjs
 *
 * 守三条：
 *   1. 默认（MP3 only）落盘只有 .mp3，没有 m4a 母版
 *   2. AUDIO_MP3_ONLY=0 时回退双份模式
 *   3. 源本身就是 MP3 时只存一份，不做无谓转码
 *   4. ffmpeg 不可用时必须有兜底文件（不能因为压缩策略让用户拿不到歌）
 *
 * ⚠️ 需要 ffmpeg 可用；不可用时相关用例会明确标注 SKIP 而不是假装通过。
 */

import { mkdtemp, mkdir, copyFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';

import { isFfmpegUsable } from '../server/utils/transcode.js';

let pass = 0;
let fail = 0;
let skip = 0;
let caseNo = 0;

function ok(cond, name, extra = '') {
  caseNo++;
  if (cond) {
    pass++;
    console.log(`  ✓ ${caseNo}. ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${caseNo}. ${name} ${extra}`);
  }
}
function skipped(name, why) {
  caseNo++;
  skip++;
  console.log(`  – ${caseNo}. ${name} （跳过：${why}）`);
}

/** 起一个静态 http 服务，把源音频喂给 storeAudio */
function serveFile(filePath) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      import('node:fs')
        .then(({ createReadStream, statSync }) => {
          res.setHeader('Content-Type', 'application/octet-stream');
          res.setHeader('Content-Length', statSync(filePath).size);
          createReadStream(filePath).pipe(res);
        })
        .catch(() => res.writeHead(500).end());
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

/** 用指定 env 重新加载 store.js（模块加载时就读 env，必须绕过缓存） */
async function loadStore(env) {
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const mod = await import(`../server/utils/store.js?fresh=${Date.now()}${Math.random()}`);
  return mod;
}

console.log('\n──── 存储格式策略单测 ────\n');

const ffmpegOk = await isFfmpegUsable();
console.log(`  ffmpeg 可用：${ffmpegOk}\n`);

const base = await mkdtemp(path.join(tmpdir(), 'mp3store-'));
const srcDir = path.join(base, 'src');
await mkdir(srcDir, { recursive: true });

// 造源音频：真实 m4a（从 public/audio 取）优先，否则用最小伪造头
const realM4a = path.resolve(process.cwd(), 'public/audio');
let srcM4a = path.join(srcDir, 'source.m4a');
let hasRealM4a = false;
try {
  const { readdirSync } = await import('node:fs');
  const f = readdirSync(realM4a).find((n) => n.endsWith('.m4a'));
  if (f) {
    await copyFile(path.join(realM4a, f), srcM4a);
    hasRealM4a = true;
  }
} catch {
  /* 目录不存在 */
}
if (!hasRealM4a) {
  await writeFile(srcM4a, Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypM4A '), Buffer.alloc(4096, 1)]));
}

const { srv, port } = await serveFile(srcM4a);
const remoteUrl = `http://127.0.0.1:${port}/source.m4a`;

try {
  // ── 1. 默认：只存 MP3 ──
  {
    const outDir = path.join(base, 'only');
    await mkdir(outDir, { recursive: true });
    const { storeAudio, isMp3Only } = await loadStore({ AUDIO_STORE_DIR: outDir, AUDIO_MP3_ONLY: '1' });
    ok(isMp3Only() === true, '默认 isMp3Only() 为 true');

    if (ffmpegOk && hasRealM4a) {
      const r = await storeAudio(remoteUrl, 'job_test_0');
      ok(r.ok, '转存成功', JSON.stringify(r));
      ok(r.storedFormat === 'mp3-only', '标记为 mp3-only', String(r.storedFormat));
      const files = await readdir(outDir);
      ok(files.length === 1, `目录只有 1 个文件（实际 ${files.length}: ${files.join(',')}）`);
      ok(files[0].endsWith('.mp3'), '唯一的那个是 MP3', files.join(','));
      ok(r.publicPath === r.mp3Path, '播放路径与下载路径合一');
    } else {
      skipped('只存 MP3（需 ffmpeg + 真实 m4a 源）', ffmpegOk ? '缺少真实 m4a' : 'ffmpeg 不可用');
    }
  }

  // ── 2. 关闭：回退双份 ──
  {
    const outDir = path.join(base, 'dual');
    await mkdir(outDir, { recursive: true });
    const { storeAudio, isMp3Only } = await loadStore({ AUDIO_STORE_DIR: outDir, AUDIO_MP3_ONLY: '0' });
    ok(isMp3Only() === false, 'AUDIO_MP3_ONLY=0 时 isMp3Only() 为 false');

    if (ffmpegOk && hasRealM4a) {
      const r = await storeAudio(remoteUrl, 'job_test_1');
      ok(r.storedFormat === 'dual', '标记为 dual', String(r.storedFormat));
      const files = await readdir(outDir);
      ok(files.length === 2, `双份模式落 2 个文件（实际 ${files.length}）`);
      ok(files.some((f) => f.endsWith('.mp3')) && files.some((f) => f.endsWith('.m4a')), 'm4a 与 mp3 都在');
    } else {
      skipped('双份模式回退', '前置条件不足');
    }
  }

  // ── 3. 源已是 MP3：不重复转码 ──
  {
    const outDir = path.join(base, 'srcmp3');
    await mkdir(outDir, { recursive: true });
    const { storeAudio } = await loadStore({ AUDIO_STORE_DIR: outDir, AUDIO_MP3_ONLY: '1' });
    const mp3Src = path.join(srcDir, 'source.mp3');
    await writeFile(mp3Src, Buffer.concat([Buffer.from('ID3'), Buffer.alloc(8192, 1)]));
    const { srv: s2, port: p2 } = await serveFile(mp3Src);
    try {
      const r = await storeAudio(`http://127.0.0.1:${p2}/source.mp3`, 'job_test_2');
      ok(r.ok, 'MP3 源转存成功');
      ok(r.storedFormat === 'mp3', '标记为 mp3（未重复转码）', String(r.storedFormat));
      const files = await readdir(outDir);
      ok(files.length === 1 && files[0].endsWith('.mp3'), '只有 1 个 MP3', files.join(','));
    } finally {
      s2.close();
    }
  }

  // ── 4. 铁律：任何模式下都不能没有文件 ──
  {
    const outDir = path.join(base, 'safety');
    await mkdir(outDir, { recursive: true });
    const { storeAudio } = await loadStore({ AUDIO_STORE_DIR: outDir, AUDIO_MP3_ONLY: '1' });
    const r = await storeAudio(remoteUrl, 'job_test_3');
    const files = await readdir(outDir);
    ok(files.length >= 1, '无论转码成败，目录里至少要有 1 个可播放文件', `${files.length} 个`);
    ok(r.ok, 'storeAudio 返回 ok（转码失败也要落兜底文件）', JSON.stringify(r).slice(0, 200));
  }

  // ── 5. 空 URL 拒绝 ──
  {
    const { storeAudio } = await loadStore({ AUDIO_STORE_DIR: path.join(base, 'x'), AUDIO_MP3_ONLY: '1' });
    const r = await storeAudio('', 'nope');
    ok(r.ok === false, '空 remoteUrl 被拒绝');
  }
} finally {
  srv.close();
  await rm(base, { recursive: true, force: true });
}

console.log(`\n结果：${pass}/${caseNo} 通过${fail ? `，${fail} 失败` : ''}${skip ? `，${skip} 跳过` : ''}\n`);
process.exit(fail ? 1 : 0);
