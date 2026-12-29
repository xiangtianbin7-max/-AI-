// 歌曲文件走 CDN（media.hum2.cn，腾讯云 TypeA 鉴权）：签名格式、开关、路径白名单、哪些请求跳转。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { signedMediaUrl, signMediaPath, mediaCdnConfig, mayRedirectToCdn } from '../server/utils/mediaCdn.js';

let n = 0;
const check = (name, fn) => { fn(); n++; console.log('PASS', name); };
const ON = { MEDIA_CDN_ENABLED: '1', MEDIA_CDN_BASE: 'https://media.hum2.cn/', MEDIA_CDN_KEY: 'test-key-123456' };
const PATH = '/audio/users/u_abc/job_1_x/full.mp3';

check('off by default and when any setting is missing', () => {
  assert.equal(mediaCdnConfig({}).on, false);
  assert.equal(signedMediaUrl(PATH, { env: {} }), '');
  assert.equal(signedMediaUrl(PATH, { env: { ...ON, MEDIA_CDN_ENABLED: '0' } }), '');
  assert.equal(signedMediaUrl(PATH, { env: { ...ON, MEDIA_CDN_KEY: '' } }), '');
  assert.equal(signedMediaUrl(PATH, { env: { ...ON, MEDIA_CDN_BASE: 'http://media.hum2.cn' } }), '', 'https only');
});

check('TypeA signature matches the Tencent formula', () => {
  const now = 1_798_550_000_123;
  const url = signedMediaUrl(PATH, { env: ON, now, rand: 'abc123' });
  const ts = Math.floor(now / 1000);
  const md5 = createHash('md5').update(`${PATH}-${ts}-abc123-0-test-key-123456`).digest('hex');
  assert.equal(url, `https://media.hum2.cn${PATH}?sign=${ts}-abc123-0-${md5}`);
  assert.match(signMediaPath(PATH, 'k'), /^\d{10}-[0-9a-f]{16}-0-[0-9a-f]{32}$/);
});

check('only plain /audio/ paths go to the CDN', () => {
  for (const bad of ['/covers/a.jpg', '/audio/../.env', '/audio//x.mp3', '/audio/a b.mp3', 'audio/x.mp3', '/audio/x.mp3?y=1', '']) {
    assert.equal(signedMediaUrl(bad, { env: ON }), '', bad);
  }
  assert.ok(signedMediaUrl('/audio/users/u_1/job_2/full.short-25.60-15.00.mp3', { env: ON }));
});

check('browser fetch() and ?direct=1 are served directly; audio players follow the redirect', () => {
  assert.equal(mayRedirectToCdn({ query: {}, headers: {} }), true, 'mini program');
  assert.equal(mayRedirectToCdn({ query: {}, headers: { 'sec-fetch-mode': 'no-cors' } }), true, '<audio>');
  assert.equal(mayRedirectToCdn({ query: {}, headers: { 'sec-fetch-mode': 'cors' } }), false, 'web download button');
  assert.equal(mayRedirectToCdn({ query: { direct: '1' }, headers: {} }), false);
});

check('download route redirects only after the access check', () => {
  const s = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const route = s.slice(s.indexOf("app.get('/api/v1/download/:jobId/:index'"));
  const auth = route.indexOf('authorizeJobRead(req, job)');
  const redirect = route.indexOf('res.redirect(302, cdnUrl)');
  assert.ok(auth > 0 && redirect > auth, 'redirect must come after authorizeJobRead');
});

console.log(`Media CDN: ${n} checks passed.`);
