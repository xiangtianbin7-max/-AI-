// 哼两句 · 小程序本地模拟器（仅用于视觉与交互走查）
//
// 直接读取 miniprogram/ 下真实的 WXML / WXSS / JS，在浏览器里渲染；
// 微信接口与后端全部是本地模拟：不连接 hum2.cn、不登录微信、不调用模型、不产生支付。
//
// 用法：node tools/wxsim/server.mjs   然后打开 http://127.0.0.1:18795/
import http from 'node:http';
import { readFile, readdir, stat, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const mpRoot = path.join(repo, 'miniprogram');
const publicRoot = path.join(here, 'public');
// 用户放在上一级文件夹里的手机相册测试照片（只在本机读取，不上传）
const photoRoot = process.env.WXSIM_PHOTOS || path.resolve(repo, '..', '用户上传手机相册图片');
const PORT = Number(process.env.WXSIM_PORT || 18795);
// 走查用：把页面里导出的图片（海报 / 视频帧）存到本机临时目录，方便直接查看
const dumpRoot = process.env.WXSIM_DUMPS || path.join(os.tmpdir(), 'wxsim-dumps');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.wxml': 'text/plain; charset=utf-8', '.wxss': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.wav': 'audio/wav',
};

function safeJoin(root, rel) {
  const p = path.resolve(root, '.' + path.sep + decodeURIComponent(rel));
  if (!p.startsWith(root)) throw new Error('bad path');
  return p;
}

async function send(res, file) {
  const body = await readFile(file);
  res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(body);
}

// ── CommonJS 打包：把页面 JS 及其 require 的 utils 包成浏览器可执行的模块表 ──
async function bundle(entryRel) {
  const defs = new Map();
  const queue = [entryRel];
  while (queue.length) {
    const rel = queue.shift();
    if (defs.has(rel)) continue;
    const src = await readFile(path.join(mpRoot, rel), 'utf8');
    defs.set(rel, src);
    const dir = path.posix.dirname(rel);
    for (const m of src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      let dep = path.posix.normalize(path.posix.join(dir, m[1]));
      if (!dep.endsWith('.js')) dep += '.js';
      queue.push(dep);
    }
  }
  let out = '(function(){var d={};\n';
  for (const [rel, src] of defs) {
    out += `d[${JSON.stringify(rel)}]=function(module,exports,require){\n${src}\n};\n`;
  }
  out += `window.__wxDefine(${JSON.stringify(entryRel)},d);})();`;
  return out;
}

// ── 示例歌曲：本地合成的和弦与旋律（不是 AI 生成歌曲，只用于检查播放、计时与高潮跳转）──
const SR = 22050;
const songCache = new Map();
const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12);

function synthSong(variant) {
  const B = variant === 'b';
  const bpm = B ? 108 : 92;
  const total = B ? 162 : 151;
  const chorusStart = B ? 58 : 52;
  const chorusEnd = chorusStart + 26;
  const beat = 60 / bpm;
  const prog = B ? [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]] : [[48, 52, 55], [55, 59, 62], [57, 60, 64], [53, 57, 60]];
  const melody = B ? [76, 74, 72, 69, 72, 74, 76, 79, 77, 76, 74, 72] : [72, 74, 76, 79, 76, 74, 72, 67, 69, 72, 74, 72];
  const n = Math.floor(total * SR);
  const pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const inChorus = t >= chorusStart && t < chorusEnd;
    const bar = Math.floor(t / (beat * 4)) % prog.length;
    const chord = prog[bar];
    const beatPos = (t % beat) / beat;
    let v = 0;
    // 柔和铺底和弦
    for (const note of chord) v += Math.sin(2 * Math.PI * NOTE(note) * t) * 0.07;
    // 分解和弦
    const arpNote = chord[Math.floor(t / (beat / 2)) % 3] + 12;
    const arpEnv = Math.exp(-((t % (beat / 2)) * 7));
    v += Math.sin(2 * Math.PI * NOTE(arpNote) * t) * 0.09 * arpEnv;
    // 低音
    v += Math.sin(2 * Math.PI * NOTE(chord[0] - 12) * t) * 0.12 * Math.exp(-(t % beat) * 2.5);
    if (t > 12) {
      // 旋律
      const mi = Math.floor(t / beat) % melody.length;
      const menv = Math.exp(-((t % beat) * 3));
      const mv = Math.sin(2 * Math.PI * NOTE(melody[mi] + (inChorus ? 0 : -12)) * t);
      v += (mv + 0.3 * Math.sin(4 * Math.PI * NOTE(melody[mi]) * t)) * (inChorus ? 0.16 : 0.07) * menv;
    }
    if (inChorus || t > chorusEnd + 20) {
      // 高潮段落：鼓点更满
      const kick = Math.sin(2 * Math.PI * 55 * t * (1 - beatPos * 0.5)) * Math.exp(-beatPos * 18) * 0.35;
      const hat = (Math.random() * 2 - 1) * Math.exp(-((t % (beat / 2)) / (beat / 2)) * 30) * 0.05;
      v += kick + hat;
    }
    const fade = Math.min(1, t / 2, (total - t) / 3);
    pcm[i] = Math.max(-1, Math.min(1, v * fade * (inChorus ? 1.15 : 0.9))) * 30000;
  }
  return { pcm, total, chorusStart, chorusEnd };
}

function wavFrom(pcm, from = 0, to = pcm.length) {
  const data = pcm.subarray(from, to);
  const buf = Buffer.alloc(44 + data.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + data.length * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(data.length * 2, 40);
  Buffer.from(data.buffer, data.byteOffset, data.byteLength).copy(buf, 44);
  return buf;
}

function songWav(side, variant) {
  const key = side + ':' + variant;
  if (songCache.has(key)) return songCache.get(key);
  const s = synthSong(side === 1 ? 'b' : 'a');
  const wav = variant === 'short'
    ? wavFrom(s.pcm, Math.floor(s.chorusStart * SR), Math.floor(s.chorusEnd * SR) - Math.floor(SR * 1))
    : wavFrom(s.pcm);
  songCache.set(key, wav);
  return wav;
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    const p = u.pathname;
    if (p === '/' || p === '/index.html') return send(res, path.join(publicRoot, 'index.html'));
    if (p === '/__dump' && req.method === 'POST') {
      const name = String(u.searchParams.get('name') || 'dump.png').replace(/[^\w.-]/g, '_');
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks).toString('utf8');
      const m = body.match(/^data:[^;]+;base64,(.*)$/s);
      await mkdir(dumpRoot, { recursive: true });
      const file = path.join(dumpRoot, name);
      await writeFile(file, m ? Buffer.from(m[1], 'base64') : Buffer.from(body));
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end(file);
    }
    if (p.startsWith('/sim/')) return send(res, safeJoin(publicRoot, p.slice(5)));
    if (p.startsWith('/mp/')) return send(res, safeJoin(mpRoot, p.slice(4)));
    if (p.startsWith('/bundle/')) {
      const js = await bundle(decodeURIComponent(p.slice(8)));
      res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'no-store' });
      return res.end(js);
    }
    if (p === '/photos/list') {
      let names = [];
      try {
        names = (await readdir(photoRoot)).filter((n) => /\.(jpe?g|png|webp)$/i.test(n)).sort();
      } catch (e) { /* 没有照片目录时返回空列表 */ }
      res.writeHead(200, { 'content-type': TYPES['.json'] });
      return res.end(JSON.stringify(names));
    }
    if (p.startsWith('/photos/')) return send(res, safeJoin(photoRoot, p.slice(8)));
    if (p.startsWith('/song/')) {
      // /song/<side>/<variant>.wav
      const m = p.match(/^\/song\/(\d)\/(short|full)\.wav$/);
      if (!m) { res.writeHead(404); return res.end(); }
      const wav = songWav(Number(m[1]), m[2]);
      // 支持 Range，浏览器才能在 <audio> 里自由跳转（模拟"跳到高潮"）
      const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
      if (range) {
        const start = range[1] ? Number(range[1]) : 0;
        const end = range[2] ? Math.min(Number(range[2]), wav.length - 1) : wav.length - 1;
        res.writeHead(206, { 'content-type': 'audio/wav', 'content-range': `bytes ${start}-${end}/${wav.length}`, 'content-length': end - start + 1, 'accept-ranges': 'bytes', 'cache-control': 'no-store' });
        return res.end(wav.subarray(start, end + 1));
      }
      res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': wav.length, 'accept-ranges': 'bytes', 'cache-control': 'no-store' });
      return res.end(wav);
    }
    res.writeHead(404); res.end('not found');
  } catch (e) {
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(String(e && e.stack || e));
  }
});

server.listen(PORT, '127.0.0.1', async () => {
  let photos = 0;
  try { photos = (await readdir(photoRoot)).length; await stat(photoRoot); } catch (e) { /* noop */ }
  console.log(`小程序本地模拟器 http://127.0.0.1:${PORT}/  （测试照片 ${photos} 张：${photoRoot}）`);
});
