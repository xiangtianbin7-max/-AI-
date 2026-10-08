import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../miniprogram/utils/environment.js', import.meta.url), 'utf8');
function load(wx) {
  const context = { wx, module: { exports: {} } };
  vm.runInNewContext(source, context);
  return context.module.exports;
}
for (const version of ['develop', 'trial', 'release']) {
  for (const platform of ['devtools', 'ios', 'android']) {
    const api = load({
      getAccountInfoSync: () => ({ miniProgram: { envVersion: version } }),
      getDeviceInfo: () => ({ platform }),
    });
    const local = version === 'develop' && platform === 'devtools';
    assert.equal(api.baseUrl(), local ? 'http://127.0.0.1:8787' : 'https://hum2.cn');
    assert.equal(api.allowAnonymousDeviceSession(), version !== 'release');
  }
}
const legacy = load({
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getSystemInfoSync: () => ({ platform: 'devtools' }),
});
assert.equal(legacy.baseUrl(), 'http://127.0.0.1:8787');
for (const wx of [{}, {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getDeviceInfo: () => { throw new Error('unsupported'); },
}]) {
  const api = load(wx);
  assert.equal(api.baseUrl(), 'https://hum2.cn');
  assert.equal(api.allowAnonymousDeviceSession(), Boolean(wx.getAccountInfoSync));
}
console.log('PASS mini-program environment: 9 platform/version cases + legacy + safe fallback');
