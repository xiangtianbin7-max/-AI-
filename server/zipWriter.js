// 最小的 ZIP 写入器（只存储、不压缩）：网页「打包下载全部作品」用。
// MP3 本身已压缩，再 deflate 几乎不省空间，只白费 CPU；所以只做 STORE。
// 一次写一个文件到可写流，内存里同时只有一个文件。文件名按 UTF-8 写（通用标志第 11 位）。
// 不支持 ZIP64：单个包限制在 4GB / 65535 个文件以内（调用方另有更小的上限）。

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

const write = (out, buf) =>
  new Promise((resolve, reject) => {
    if (out.destroyed) return reject(new Error('stream closed'));
    if (out.write(buf)) return resolve();
    out.once('drain', resolve);
    out.once('error', reject);
  });

/** 创建写入器：add(name, buffer) 依次写入，finish() 写中央目录。返回已写字节数。 */
export function createZipWriter(out) {
  const entries = [];
  let offset = 0;
  const names = new Set();

  const uniqueName = (name) => {
    if (!names.has(name)) { names.add(name); return name; }
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let i = 2; ; i++) {
      const n = `${base}(${i})${ext}`;
      if (!names.has(n)) { names.add(n); return n; }
    }
  };

  return {
    async add(rawName, data, mtime = new Date()) {
      if (entries.length >= 65000) throw new Error('too many entries');
      if (offset + data.length > 0xfffff000) throw new Error('archive too large');
      const name = uniqueName(String(rawName).replace(/[\\/:*?"<>|\r\n]/g, '_').replace(/^\.+/, '_'));
      const nameBuf = Buffer.from(name, 'utf8');
      const crc = crc32(data);
      const { time, date } = dosTime(mtime);
      const h = Buffer.alloc(30);
      h.writeUInt32LE(0x04034b50, 0);
      h.writeUInt16LE(20, 4); // version needed
      h.writeUInt16LE(0x0800, 6); // UTF-8 names
      h.writeUInt16LE(0, 8); // store
      h.writeUInt16LE(time, 10);
      h.writeUInt16LE(date, 12);
      h.writeUInt32LE(crc, 14);
      h.writeUInt32LE(data.length, 18);
      h.writeUInt32LE(data.length, 22);
      h.writeUInt16LE(nameBuf.length, 26);
      h.writeUInt16LE(0, 28);
      entries.push({ nameBuf, crc, size: data.length, time, date, offset });
      await write(out, h);
      await write(out, nameBuf);
      await write(out, data);
      offset += 30 + nameBuf.length + data.length;
      return name;
    },
    async finish() {
      const start = offset;
      for (const e of entries) {
        const c = Buffer.alloc(46);
        c.writeUInt32LE(0x02014b50, 0);
        c.writeUInt16LE(0x0314, 4); // made by: unix, 2.0
        c.writeUInt16LE(20, 6);
        c.writeUInt16LE(0x0800, 8);
        c.writeUInt16LE(0, 10);
        c.writeUInt16LE(e.time, 12);
        c.writeUInt16LE(e.date, 14);
        c.writeUInt32LE(e.crc, 16);
        c.writeUInt32LE(e.size, 20);
        c.writeUInt32LE(e.size, 24);
        c.writeUInt16LE(e.nameBuf.length, 28);
        c.writeUInt16LE(0, 30); // extra
        c.writeUInt16LE(0, 32); // comment
        c.writeUInt16LE(0, 34); // disk
        c.writeUInt16LE(0, 36); // internal attrs
        c.writeUInt32LE((0o100644 << 16) >>> 0, 38); // external attrs: -rw-r--r--
        c.writeUInt32LE(e.offset, 42);
        await write(out, c);
        await write(out, e.nameBuf);
        offset += 46 + e.nameBuf.length;
      }
      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0);
      end.writeUInt16LE(entries.length, 8);
      end.writeUInt16LE(entries.length, 10);
      end.writeUInt32LE(offset - start, 12);
      end.writeUInt32LE(start, 16);
      await write(out, end);
      offset += 22;
      return offset;
    },
    get count() { return entries.length; },
  };
}
