import assert from 'node:assert/strict';
import { createMiniProgramCodeService } from '../server/miniprogramCode.js';

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
let calls = 0;
const getCode = createMiniProgramCodeService({
  getToken: async () => 'server-only-secret',
  fetchImpl: async (url, options) => {
    calls++;
    assert.ok(url.startsWith('https://api.weixin.qq.com/wxa/getwxacodeunlimit?'));
    const body = JSON.parse(options.body);
    assert.equal(body.env_version, 'release');
    assert.equal(body.check_path, true);
    assert.equal(body.page, 'pages/index/index');
    return new Response(png, { headers: { 'Content-Type': 'image/png' } });
  },
});
const [a, b] = await Promise.all([getCode(), getCode()]);
assert.equal(calls, 1);
assert.deepEqual(a.bytes, png);
assert.equal(a.contentType, 'image/png');
assert.equal(a, b);
await getCode();
assert.equal(calls, 1);

let clock = 0;
let failures = 0;
const unavailable = createMiniProgramCodeService({
  now: () => clock,
  getToken: async () => 'server-only-secret',
  fetchImpl: async () => { failures++; return new Response('{"errcode":41030}'); },
});
await assert.rejects(unavailable, /MINIPROGRAM_CODE_UNAVAILABLE/);
await assert.rejects(unavailable, /MINIPROGRAM_CODE_UNAVAILABLE/);
assert.equal(failures, 1);
clock = 60001;
await assert.rejects(unavailable, /MINIPROGRAM_CODE_UNAVAILABLE/);
assert.equal(failures, 2);
const noCredentials = createMiniProgramCodeService({ getToken: async () => { throw new Error('private URL'); } });
await assert.rejects(noCredentials, (error) => error.message === 'MINIPROGRAM_CODE_UNAVAILABLE');
console.log('PASS official mini-program code: image/cache/concurrency/backoff/credential isolation');
