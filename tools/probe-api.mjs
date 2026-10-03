// 从 open.suno.cn 的 Nuxt bundle 中提取「歌词时间戳」等接口的请求/响应契约
import fs from 'node:fs';

const OUT = 'public/audio/../../.probe-api.txt';
const lines = [];
function log(...a) { lines.push(a.join(' ')); }

async function get(url, asJson = false) {
  const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' } });
  const text = await res.text();
  return { status: res.status, text, len: text.length };
}

const home = await get('https://open.suno.cn/');
log('home status', home.status, 'len', home.len);

// 1) 找出所有 _nuxt js
const scripts = [...new Set([...home.text.matchAll(/["'\/(]([_a-zA-Z0-9\/.-]*?_nuxt\/[^"'\\)]+?\.js)/g)].map(m => m[1]))];
log('found scripts:', scripts.length);
scripts.slice(0, 40).forEach(s => log('  script:', s));

// 2) 首页内联数据里也可能有 API 定义
fs.writeFileSync('public/audio/../..' + '/.probe-home.html', home.text, 'utf8');

// 3) 逐个拉 bundle，找 aligned-lyrics 上下文
const hits = [];
for (const s of scripts) {
  const url = s.startsWith('http') ? s : 'https://open.suno.cn/' + s.replace(/^\/+/, '');
  try {
    const b = await get(url);
    if (!/aligned|aligned-lyrics|时间戳|timestamp|alignment/i.test(b.text)) continue;
    log('\n=== BUNDLE', url, 'len', b.len, '===');
    const re = /aligned[-_]lyrics|获取歌词时间戳|alignedLyrics|timecodes?|word_timestamps?/gi;
    let m, n = 0;
    while ((m = re.exec(b.text)) && n < 12) {
      const a = Math.max(0, m.index - 700);
      const c = Math.min(b.text.length, m.index + 1400);
      hits.push(`\n----- ${url} @${m.index} [${m[0]}] -----\n` + b.text.slice(a, c));
      n++;
    }
  } catch (e) {
    log('bundle fail', url, e.message);
  }
}

fs.writeFileSync('.probe-api.txt', lines.join('\n') + '\n\n' + hits.join('\n\n'), 'utf8');
console.log('done; scripts=' + scripts.length + ' hits=' + hits.length);
