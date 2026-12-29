// 体检报告 2026-12-29：套餐价格、情绪 / 配器刻度在后端只有一份，前端展示必须与它一致。
// 不发任何网络请求，只读源码比对。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACKS } from '../server/config/packs.js';
import { MOODS, TRACKS } from '../server/generation/recipePicker.js';
import { PACK_CREDITS, PACK_AMOUNT_FEN } from '../server/wxpay.js';
import { VIRTUAL_PACKS } from '../server/virtualpay.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(path.join(root, p), 'utf8');
let n = 0;
const check = (name, fn) => { fn(); n++; console.log('PASS', name); };

const yuan = (fen) => (fen / 100).toFixed(1);

check('wxpay and virtual pay read the single pack table', () => {
  for (const [sku, p] of Object.entries(PACKS)) {
    assert.equal(PACK_CREDITS[sku], p.credits, sku);
    assert.equal(PACK_AMOUNT_FEN[sku], p.amountFen, sku);
    assert.equal(VIRTUAL_PACKS[sku].credits, p.credits, sku);
    assert.equal(VIRTUAL_PACKS[sku].amountFen, p.amountFen, sku);
  }
  assert.deepEqual(Object.keys(VIRTUAL_PACKS).sort(), Object.keys(PACKS).sort());
});

check('server.js has no hard-coded pack prices', () => {
  const s = read('server.js');
  assert.doesNotMatch(s, /amountFen:\s*\d{3,}/);
});

check('web store prices match the server', () => {
  const s = read('src/services/store.ts');
  for (const [sku, p] of Object.entries(PACKS)) {
    const m = s.match(new RegExp(String.raw`sku: '${sku}',[\s\S]*?credits: (\d+),[\s\S]*?amountFen: (\d+)`));
    assert.ok(m, `store.ts missing ${sku}`);
    assert.equal(Number(m[1]), p.credits, sku);
    assert.equal(Number(m[2]), p.amountFen, sku);
  }
});

check('web pricing page shows the server prices', () => {
  const s = read('src/components/WebFrontendStudio.tsx');
  for (const [sku, p] of Object.entries(PACKS)) {
    const m = s.match(new RegExp(String.raw`<PriceCard name="(\d+) 次" price="([\d.]+)"[^\n]*'${sku}'`));
    assert.ok(m, `pricing card missing ${sku}`);
    assert.equal(Number(m[1]), p.credits, sku);
    assert.equal(m[2], yuan(p.amountFen), sku);
  }
});

check('mini program purchase sheet shows the server prices', () => {
  const s = read('miniprogram/utils/purchase.js');
  for (const [sku, p] of Object.entries(PACKS)) {
    const m = s.match(new RegExp(String.raw`sku: '${sku}',[\s\S]*?credits: (\d+),[\s\S]*?price: '([\d.]+)'`));
    assert.ok(m, `purchase.js missing ${sku}`);
    assert.equal(Number(m[1]), p.credits, sku);
    assert.equal(m[2], yuan(p.amountFen), sku);
  }
});

function presets(src, name) {
  const start = src.indexOf(`${name}`);
  assert.ok(start >= 0, name);
  const body = src.slice(start, src.indexOf('];', start));
  return [...body.matchAll(/\{ id: '([a-z]+)', name: '([^']+)', enName: '([A-Z ]+)'/g)].map((m) => ({ id: m[1], name: m[2], enName: m[3] }));
}

for (const [label, server, key] of [['mood', MOODS, 'MOOD_PRESETS'], ['track', TRACKS, 'TRACK_PRESETS']]) {
  check(`${label} presets: web and mini program match the server list`, () => {
    const web = presets(read('src/services/musicData.ts'), `export const ${key}`);
    const mini = presets(read('miniprogram/pages/index/index.js'), `const ${key}`);
    const ids = Object.keys(server);
    assert.deepEqual(web.map((x) => x.id), ids, 'web order/ids');
    assert.deepEqual(mini.map((x) => x.id), ids, 'mini order/ids');
    for (let i = 0; i < ids.length; i++) {
      assert.equal(web[i].name, server[ids[i]].label, `web name ${ids[i]}`);
      assert.equal(mini[i].name, server[ids[i]].label, `mini name ${ids[i]}`);
      assert.equal(web[i].enName, mini[i].enName, `enName ${ids[i]}`);
    }
  });
}

check('clients no longer carry their own English prompt text', () => {
  assert.doesNotMatch(read('src/services/musicData.ts'), /sunoMood|sunoInstrument/);
  assert.doesNotMatch(read('miniprogram/pages/index/index.js'), /sunoMood|instruments: \[/);
});

const { sanitizeKnobs } = await import('../server/generation/knobs.js');
check('server fills mood / track prompt text from ids', () => {
  const k = sanitizeKnobs({ moodId: 'sad', trackId: 'piano', structureMood: 'old client text', instruments: ['x'] });
  assert.match(k.structureMood, /melancholic/);
  assert.equal(k.instruments, TRACKS.piano.tags);
  const pro = sanitizeKnobs({ pro: true, moodId: 'sad', trackId: 'piano', structureMood: 'my own mood', instruments: ['violin'] });
  assert.equal(pro.structureMood, 'my own mood');
  assert.deepEqual(pro.instruments, ['violin']);
});

console.log(`Packs and presets: ${n} checks passed.`);
