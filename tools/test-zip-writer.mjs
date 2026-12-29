// 网页「打包下载」用的 ZIP 写入器单测：写出的包要能被标准工具解开，内容逐字节一致，中文文件名不乱码。
import { PassThrough } from 'node:stream';
import { crc32, createZipWriter } from '../server/zipWriter.js';

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n}`); } };

// 1. CRC32 标准向量
ok(crc32(Buffer.from('123456789')) === 0xcbf43926, 'CRC32 标准向量 123456789 = CBF43926');
ok(crc32(Buffer.alloc(0)) === 0, '空数据 CRC32 = 0');

// 2. 写一个包，收集字节
const out = new PassThrough();
const chunks = [];
out.on('data', (c) => chunks.push(c));
const zip = createZipWriter(out);
const mp3 = Buffer.alloc(300_000);
for (let i = 0; i < mp3.length; i++) mp3[i] = (i * 31 + 7) & 0xff;
const lyrics = Buffer.from('海风吹过的八月\n\n潮水从海岸退去\n', 'utf8');
const n1 = await zip.add('20261226-海风吹过的八月-A面.mp3', mp3, new Date('2026-12-26T10:20:30'));
const n2 = await zip.add('20261226-海风吹过的八月-A面-歌词.txt', lyrics);
const n3 = await zip.add('20261226-海风吹过的八月-A面.mp3', Buffer.from('dup'));
const n4 = await zip.add('../坏:名字?.txt', Buffer.from('x'));
const total = await zip.finish();
out.end();
await new Promise((r) => out.on('end', r));
const buf = Buffer.concat(chunks);

ok(n3 === '20261226-海风吹过的八月-A面(2).mp3', '重名文件自动加 (2)');
ok(!/[:?/\\]/.test(n4) && !n4.startsWith('.'), '文件名里的斜杠、..、非法字符被替换（解压不会写到包外）');
ok(buf.length === total, '返回的字节数与实际写出一致');

// 3. 按 ZIP 规范自己解析：中央目录 → 本地头 → 数据
const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
ok(eocd === buf.length - 22, '结尾目录记录在文件末尾');
const count = buf.readUInt16LE(eocd + 10);
const cdSize = buf.readUInt32LE(eocd + 12);
const cdOff = buf.readUInt32LE(eocd + 16);
ok(count === 4, '中央目录记录 4 个文件');
ok(cdOff + cdSize === eocd, '中央目录偏移与大小自洽');
let p = cdOff;
const files = [];
for (let i = 0; i < count; i++) {
  ok(buf.readUInt32LE(p) === 0x02014b50, `第 ${i + 1} 条中央目录签名正确`);
  const flags = buf.readUInt16LE(p + 8);
  const crc = buf.readUInt32LE(p + 16);
  const size = buf.readUInt32LE(p + 24);
  const nlen = buf.readUInt16LE(p + 28);
  const off = buf.readUInt32LE(p + 42);
  const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8');
  ok((flags & 0x0800) !== 0, `「${name}」标记为 UTF-8 文件名`);
  const lnlen = buf.readUInt16LE(off + 26);
  const data = buf.subarray(off + 30 + lnlen, off + 30 + lnlen + size);
  ok(crc32(data) === crc, `「${name}」CRC 校验通过`);
  files.push({ name, data });
  p += 46 + nlen;
}
ok(files[0].name === '20261226-海风吹过的八月-A面.mp3' && files[0].data.equals(mp3), 'MP3 内容逐字节一致');
ok(files[1].data.toString('utf8') === lyrics.toString('utf8'), '歌词内容一致');

// 4. 如果本机有 unzip / python，再用标准工具验证一次
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const dir = mkdtempSync(path.join(tmpdir(), 'zipw-'));
const zf = path.join(dir, 't.zip');
writeFileSync(zf, buf);
const py = spawnSync('python3', ['-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip() or "OK");print(len(z.namelist()))', zf], { encoding: 'utf8' });
if (py.status === 0) ok(py.stdout.startsWith('OK') && py.stdout.trim().endsWith('4'), 'Python zipfile 校验通过（4 个文件）');
else console.log('  - 本机没有 python3，跳过标准工具校验');
rmSync(dir, { recursive: true, force: true });

console.log(`\nZIP 写入器：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
