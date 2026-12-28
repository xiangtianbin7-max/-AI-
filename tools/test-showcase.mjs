// 「先听再说」示例歌：清洗规则 + 读文件 + 接口（零网络，临时目录）。
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const S = await import('../server/store/showcaseStore.js');
let passed = 0;
const eq = (a, b, m) => { assert.deepEqual(a, b, m); passed++; };
const ok = (c, m) => { assert.ok(c, m); passed++; };

const good = { id: 'huanghun-daqiao', title: '黄昏大桥', kind: 'full', songUrl: '/audio/showcase/a.mp3', songSec: 104.65, lyricsPreview: ['一', '二', '三', '四', '五'] };
const out = S.cleanShowcase({ items: [
  good,
  { ...good, id: 'huanghun-daqiao' },
  { id: 'bad-url', songUrl: 'https://evil.example/x.mp3' },
  { id: 'escape', songUrl: '/audio/showcase/../users/x.mp3' },
  { id: 'Bad ID', songUrl: '/audio/showcase/b.mp3' },
  { id: 'with-hum', title: '<b>云多</b>\n还是羊多', kind: 'clip', songUrl: '/audio/showcase/c.mp3', songSec: 16, humUrl: '/audio/showcase/c-hum.mp3', humSec: 25.87 },
  { id: 'extra-fields', songUrl: '/audio/showcase/d.mp3', humUrl: '/data/showcase/hum.mp3', userId: 'u_x' },
] });
eq(out.map((x) => x.id), ['huanghun-daqiao', 'with-hum', 'extra-fields'], '只留合法 id、地址在 /audio/showcase/ 下、去重');
eq(out[0].songSec, 104.7, '时长保留一位小数');
eq(out[0].lyricsPreview.length, 4, '歌词最多 4 行');
eq(out[1].title, 'b云多/b还是羊多', '标题去掉尖括号和换行');
eq(out[1].kind, 'clip', '高光片段');
ok(out.every((x) => !('humUrl' in x) && !('humSec' in x)), '只放成歌：原声字段一律丢掉，哪怕地址在公开目录里');
ok(!('userId' in out[2]), '白名单之外的字段不输出');
eq(S.cleanShowcase({ items: Array.from({ length: 20 }, (_, i) => ({ id: `s${i}`, songUrl: `/audio/showcase/s${i}.mp3` })) }).length, S.MAX_ITEMS, '最多 8 首');
eq(S.cleanShowcase(null), [], '空内容');

const dir = mkdtempSync(path.join(tmpdir(), 'hum2-showcase-'));
const file = path.join(dir, 'showcase.json');
S._resetShowcaseCache();
eq(await S.loadShowcase({ file, now: 1 }), [], '文件不存在 → 空列表（网页不显示这一块）');
writeFileSync(file, JSON.stringify({ items: [good] }));
eq((await S.loadShowcase({ file, now: 2 })).length, 0, '60 秒内用缓存');
eq((await S.loadShowcase({ file, now: 70000 })).length, 1, '缓存过期后读到新内容');
writeFileSync(file, '{坏掉的 json');
eq(await S.loadShowcase({ file, now: 200000 }), [], '文件坏了 → 空列表，不报错');
mkdirSync(path.join(dir, 'x'));
rmSync(dir, { recursive: true, force: true });
console.log(`PASS showcase: ${passed} checks`);
