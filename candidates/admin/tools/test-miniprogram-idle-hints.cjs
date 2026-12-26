const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
let definition;
let nextTimer = 0;
const timers = new Map();
const context = {
  require: (name) => name.includes('api') ? { getAccount: async () => ({ ok: false }) } : {},
  getApp: () => ({ globalData: {} }),
  Page: (page) => { definition = page; },
  setInterval: (fn, ms) => { const id = ++nextTimer; timers.set(id, { fn, ms }); return id; },
  clearInterval: (id) => timers.delete(id),
  wx: {},
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../miniprogram/pages/index/index.js'), 'utf8'), context);
const page = { ...definition, data: { ...definition.data }, setData(update) { Object.assign(this.data, update); } };
page.onShow();
assert.equal(timers.size, 2);
const tick = [...timers.values()].find((timer) => timer.ms === 3500).fn;
const first = page.data.idleHint;
tick();
assert.notEqual(page.data.idleHint, first);
const second = page.data.idleHint;
for (const state of ['recording', 'hasTake', 'analyzing', 'busy', 'tip']) {
  page.data[state] = state === 'tip' ? '出错了' : true;
  tick();
  assert.equal(page.data.idleHint, second, `${state} must pause idle hints`);
  page.data[state] = state === 'tip' ? '' : false;
}
page.onHide();
assert.equal(timers.size, 0);
page.onShow();
page.onUnload();
assert.equal(timers.size, 0);
console.log('Idle hint lifecycle checks passed.');
