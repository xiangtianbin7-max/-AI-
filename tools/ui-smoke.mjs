/**
 * 「哼两句成歌」功能全量走查（零成本，不触碰真实计费接口）
 *
 * 目的：验证【除了生成歌曲之外】的所有前端功能都还在、且都能跑通——
 *       分享、朋友圈海报、小红书文案、相册照片做封面/MV、额度与支付、隐私等。
 *
 * 跑在 `vite preview`（生产构建）上，而不是 dev server：
 * dev server 的文件监听会在构建产物/截图变化时整页重载，把注入的辅助脚本冲掉。
 *
 * 技术要点：每一步都用 IIFE 就地定义辅助函数，不依赖 window 全局，因此
 *          即使页面真的发生了跳转/重载，下一步依然能正常工作。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.QA_BASE || 'http://127.0.0.1:4173/';
const OUT = '.ui-smoke';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.events = [];
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) reject(new Error(JSON.stringify(m.error))); else resolve(m.result);
      } else if (m.method) this.events.push(m);
    });
  }
  send(method, params = {}, t = 25000) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try { this.ws.send(JSON.stringify({ id, method, params })); } catch (e) { return reject(e); }
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('timeout: ' + method)); } }, t);
    });
  }
  async js(expr, t = 20000) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, t);
    if (r.exceptionDetails) return '__JS_ERROR__: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  }
}

/** 辅助函数库：会被塞进 IIFE，就地生效，不污染 window */
const QA_LIB = String.raw`
var norm = function(s){ return String(s||'').replace(/\s+/g,''); };
var vis = function(e){ var r=e.getBoundingClientRect(); if(r.width<=0||r.height<=0) return false;
  var s=getComputedStyle(e); return s.visibility!=='hidden'&&s.display!=='none'&&s.opacity!=='0'; };
var allVisible = function(root){ return Array.prototype.filter.call((root||document.body).querySelectorAll('*'), vis); };
var deepestMatch = function(text, root){
  var t = norm(text); var all = allVisible(root);
  var c = all.filter(function(e){ return norm(e.textContent).indexOf(t) >= 0; });
  c = c.filter(function(e){ return !c.some(function(o){ return o!==e && e.contains(o); }); });
  c.sort(function(a,b){ return (a.textContent||'').length - (b.textContent||'').length; });
  return c;
};
/* 最上层浮层：取 z-index>=40 的 fixed/absolute 里 DOM 最后的一个。
   ⚠️ 必须排除「常驻悬浮控件」（如右下角运营后台入口）——它们即使在弹层打开时也留在 DOM 里，
      且位置靠后，会把真正要操作的弹层顶掉（历史上曾导致 12 个 clickInTop 步骤全部找错元素）。
      约定：这类非弹层常驻控件打 data-qa-chrome 标记。 */
var topOverlay = function(){
  var cands = allVisible().filter(function(e){
    if (e.hasAttribute('data-qa-chrome') || e.closest('[data-qa-chrome]')) return false;
    var s = getComputedStyle(e);
    return (s.position==='fixed'||s.position==='absolute') && Number(s.zIndex||0) >= 40;
  });
  return cands.length ? cands[cands.length-1] : null;
};
var fire = function(el){
  el.scrollIntoView({block:'center', inline:'center'});
  var r = el.getBoundingClientRect();
  var cx = r.left + r.width/2, cy = r.top + r.height/2;
  var b = {bubbles:true, cancelable:true, view:window, clientX:cx, clientY:cy, button:0};
  try { el.dispatchEvent(new PointerEvent('pointerdown', Object.assign({}, b, {pointerId:1,isPrimary:true,pointerType:'touch',buttons:1}))); } catch(e){}
  el.dispatchEvent(new MouseEvent('mousedown', Object.assign({}, b, {buttons:1})));
  try { el.dispatchEvent(new PointerEvent('pointerup', Object.assign({}, b, {pointerId:1,isPrimary:true,pointerType:'touch',buttons:0}))); } catch(e){}
  el.dispatchEvent(new MouseEvent('mouseup', b));
  el.dispatchEvent(new MouseEvent('click', b));
};
var __qa = {
  body: function(){ return document.body.innerText.replace(/\n{2,}/g,'\n').trim(); },
  has: function(t){ return norm(document.body.innerText).indexOf(norm(t)) >= 0; },
  click: function(text, nth){
    var c = deepestMatch(text, null); var el = c[nth||0];
    if(!el) return 'NOT_FOUND: ' + text;
    fire(el);
    return 'OK: ' + String(el.textContent||'').trim().replace(/\s+/g,' ').slice(0,48);
  },
  clickInTop: function(text, nth){
    var ov = topOverlay(); if(!ov) return 'NO_OVERLAY';
    var c = deepestMatch(text, ov); var el = c[nth||0];
    if(!el) return 'NOT_FOUND_IN_TOP: ' + text;
    fire(el);
    return 'OK(top): ' + String(el.textContent||'').trim().replace(/\s+/g,' ').slice(0,48);
  },
  clickId: function(id){
    var el = document.getElementById(id); if(!el) return 'NOT_FOUND_ID: ' + id;
    fire(el); return 'OK_ID: ' + id;
  },
  stateById: function(id){
    var el = document.getElementById(id);
    if(!el) return 'NOT_FOUND_ID: ' + id;
    return ((el.disabled || el.getAttribute('aria-disabled')==='true' || getComputedStyle(el).cursor==='not-allowed') ? 'DISABLED: ' : 'ENABLED: ') + id;
  },
  expectById: function(id, want){
    var el = document.getElementById(id);
    if(!el) return 'NOT_FOUND_ID: ' + id;
    var dis = !!el.disabled || el.getAttribute('aria-disabled')==='true' || getComputedStyle(el).cursor==='not-allowed';
    var ok = (want === 'disabled') ? dis : !dis;
    return (ok ? 'OK: ' : 'WRONG_STATE: ') + '#' + id + ' 期望' + want + '，实测' + (dis ? 'disabled' : 'enabled');
  },
  cssOf: function(id, prop){
    var el = document.getElementById(id);
    if(!el) return 'NOT_FOUND_ID: ' + id;
    return String(getComputedStyle(el)[prop]);
  },
  textOf: function(id){
    var el = document.getElementById(id);
    if(!el) return 'NOT_FOUND_ID: ' + id;
    return String(el.textContent||'').trim();
  },
  attrOf: function(id, name){
    var el = document.getElementById(id);
    if(!el) return 'NOT_FOUND_ID: ' + id;
    return String(el.getAttribute(name));
  },
  countIn: function(id, sel){
    var el = document.getElementById(id);
    if(!el) return 'NOT_FOUND_ID: ' + id;
    return el.querySelectorAll(sel).length;
  },
  clickAria: function(label){
    var el = document.querySelector('[aria-label="' + label + '"]');
    if(!el) return 'NOT_FOUND_ARIA: ' + label;
    fire(el); return 'OK_ARIA: ' + label;
  },
  expectCss: function(id, prop, want){
    var el = document.getElementById(id);
    if(!el) return 'NOT_FOUND_ID: ' + id;
    var got = String(getComputedStyle(el)[prop]);
    return (got === want ? 'OK: ' : 'WRONG_STATE: ') + '#' + id + ' ' + prop + ' 期望' + want + '，实测' + got;
  },
  expectText: function(id, want){
    var el = document.getElementById(id);
    if(!el) return 'NOT_FOUND_ID: ' + id;
    var got = String(el.textContent||'').trim();
    return (got === want ? 'OK: ' : 'WRONG_STATE: ') + '#' + id + ' 期望«' + want + '»，实测«' + got + '»';
  },
  expectCount: function(id, sel, want){
    var el = document.getElementById(id);
    if(!el) return 'NOT_FOUND_ID: ' + id;
    var got = el.querySelectorAll(sel).length;
    return (got === want ? 'OK: ' : 'WRONG_STATE: ') + '#' + id + ' 期望' + want + '个' + sel + '，实测' + got;
  },
  // ---- AI 生成标注（合规件）断言：删除标注 = 微信类目/版本审核会被驳回 ----
  countByTestId: function(tid){
    return document.querySelectorAll('[data-testid="' + tid + '"]').length;
  },
  textByTestId: function(tid){
    var el = document.querySelector('[data-testid="' + tid + '"]');
    return el ? String(el.textContent||'').trim() : 'NOT_FOUND_TESTID: ' + tid;
  },
  expectTestId: function(tid, want){
    var n = document.querySelectorAll('[data-testid="' + tid + '"]').length;
    if(want === 'absent'){
      return (n === 0 ? 'OK: ' : 'WRONG_STATE: ') + '[' + tid + '] 期望不存在，实测 ' + n + ' 个';
    }
    return (n > 0 ? 'OK: ' : 'MISSING: ') + '[' + tid + '] 期望存在，实测 ' + n + ' 个';
  },
  // 显式校验文案里带「AI」字样 —— 只存在但文案被改空同样过不了审
  expectTestIdText: function(tid, mustContain){
    var el = document.querySelector('[data-testid="' + tid + '"]');
    if(!el) return 'MISSING: [' + tid + '] 不存在';
    var got = String(el.textContent||'').trim();
    return (got.indexOf(mustContain) >= 0 ? 'OK: ' : 'WRONG_STATE: ') + '[' + tid + '] 实测«' + got + '»';
  },
  // 列表页每条都是动态 testId，按前缀计数
  expectSelMin: function(sel, min){
    var n = document.querySelectorAll(sel).length;
    return (n >= min ? 'OK: ' : 'MISSING: ') + '[' + sel + '] 期望≥' + min + '，实测 ' + n;
  },
  close: function(){
    var el = document.querySelector('[aria-label="关闭"]');
    if(!el) return 'NO_CLOSE_BTN';
    fire(el); return 'CLOSED';
  },
  closeAll: function(){
    var n = 0;
    for (var i = 0; i < 5; i++) {
      var els = Array.prototype.filter.call(document.querySelectorAll('[aria-label="关闭"]'), vis);
      if (!els.length) break;
      fire(els[0]); n++;
    }
    return n ? ('CLOSED x' + n) : 'NO_CLOSE_BTN';
  },
  hold: function(id, phase){
    var el = document.getElementById(id); if(!el) return 'NOT_FOUND_ID: ' + id;
    var r = el.getBoundingClientRect();
    var b = {bubbles:true,cancelable:true,view:window,clientX:r.left+r.width/2,clientY:r.top+r.height/2,button:0};
    if(phase==='down'){
      try { el.dispatchEvent(new PointerEvent('pointerdown', Object.assign({}, b, {pointerId:1,isPrimary:true,pointerType:'touch',buttons:1}))); } catch(e){}
      el.dispatchEvent(new MouseEvent('mousedown', Object.assign({}, b, {buttons:1})));
      return 'HOLD_DOWN';
    }
    try { el.dispatchEvent(new PointerEvent('pointerup', Object.assign({}, b, {pointerId:1,isPrimary:true,pointerType:'touch',buttons:0}))); } catch(e){}
    el.dispatchEvent(new MouseEvent('mouseup', b));
    el.dispatchEvent(new MouseEvent('click', b));
    return 'HOLD_UP';
  },
  fileInputs: function(){ return document.querySelectorAll('input[type=file]').length; },
  modalCount: function(){ return document.querySelectorAll('[aria-label="关闭"]').length; },
  ids: function(){ return Array.prototype.map.call(document.querySelectorAll('[id]'), function(e){ return e.id; }).join(','); }
};
`;

const report = [];
const problems = [];
const netFailures = [];
const consoleErrors = [];

function flush() {
  const tail = [
    `\n\n${'#'.repeat(74)}\n【问题汇总】共 ${problems.length} 条\n${'#'.repeat(74)}\n` + (problems.length ? problems.join('\n') : '(无)'),
    `\n\n【网络 4xx/5xx】共 ${netFailures.length} 条\n` + (netFailures.length ? [...new Set(netFailures)].join('\n') : '(无)'),
    `\n\n【控制台错误】共 ${consoleErrors.length} 条\n` + (consoleErrors.length ? [...new Set(consoleErrors)].join('\n') : '(无)'),
  ];
  fs.writeFileSync('.ui-smoke.txt', report.concat(tail).join('\n'), 'utf8');
}

process.on('uncaughtException', (e) => { report.push('UNCAUGHT: ' + String(e?.stack || e)); flush(); process.exit(0); });
process.on('unhandledRejection', (e) => { report.push('UNHANDLED: ' + String(e?.stack || e)); flush(); process.exit(0); });

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const profile = path.join(os.tmpdir(), 'edge-smoke-' + Date.now());
  fs.mkdirSync(profile, { recursive: true });

  const edge = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--mute-audio', '--hide-scrollbars',
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',
    '--window-size=430,900', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore' });

  const portFile = path.join(profile, 'DevToolsActivePort');
  let port = 0;
  for (let i = 0; i < 80; i++) {
    await sleep(400);
    if (fs.existsSync(portFile)) {
      const l = fs.readFileSync(portFile, 'utf8').split('\n')[0].trim();
      if (/^\d+$/.test(l)) { port = Number(l); break; }
    }
  }
  if (!port) throw new Error('no devtools port');

  let target;
  for (let i = 0; i < 30; i++) {
    try {
      const list = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json());
      target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (target) break;
    } catch {}
    await sleep(400);
  }
  if (!target) throw new Error('no page target');

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res);
    ws.addEventListener('error', () => rej(new Error('ws error')));
    setTimeout(() => rej(new Error('ws timeout')), 15000);
  });

  const cdp = new Cdp(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Network.enable');
  await cdp.send('DOM.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 430, height: 900, deviceScaleFactor: 2, mobile: true });

  // 自动关掉 alert/confirm/prompt：否则阻塞式弹窗会把页面冻住，后续所有 evaluate 超时
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Page.javascriptDialogOpening') {
      cdp.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
    }
  });

  /** 在页面里就地定义辅助函数并执行表达式 */
  const ev = (expr) => cdp.js(`(function(){${QA_LIB}return (${expr});})()`);

  await cdp.send('Page.navigate', { url: BASE });
  let ready = false;
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const len = await cdp.js('(function(){var e=document.getElementById("root");return e?e.innerHTML.length:-1})()').catch(() => -1);
    if (len > 500) { report.push(`目标=${BASE}  挂载完成 #root=${len}B`); ready = true; break; }
  }
  if (!ready) report.push(`!! 应用未挂载（${BASE}）`);

  let n = 0;
  let navSeq = 0;
  const goto = async (hash) => {
    // 追加一个序号：应用内部跳转（如「生成朋友圈物料」）不会改 hash，
    // 如果 hash 已经等于目标值就不会触发 hashchange，这里强制它变化。
    navSeq++;
    const h = hash + (hash.includes('?') ? '&' : '?') + 'qa=' + navSeq;
    await cdp.js(`window.location.hash = ${JSON.stringify(h)};`);
    for (let i = 0; i < 40; i++) {
      await sleep(300);
      const len = await cdp.js('(function(){var e=document.getElementById("root");return e?e.innerHTML.length:-1})()').catch(() => -1);
      if (len > 800) break;
    }
    await sleep(700);
  };

  const step = async (label, expr, expects = [], opts = {}) => {
    n++;
    const tag = String(n).padStart(2, '0') + '-' + label;
    cdp.events.length = 0;
    let ret = '';
    const parts = [];
    try {
      // 可选：先用 CDP 往隐藏 file input 里塞真实文件（触发 change 事件）
      if (opts.upload) {
        const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
        const { nodeId } = await cdp.send('DOM.querySelector', {
          nodeId: root.nodeId,
          selector: opts.upload.selector,
        });
        if (!nodeId) {
          parts.push('NO_INPUT:' + opts.upload.selector);
        } else {
          await cdp.send('DOM.setFileInputFiles', { nodeId, files: opts.upload.files });
          parts.push('UPLOADED=' + opts.upload.files.length);
          await sleep(700);
        }
      }
      if (expr) parts.push(String(await ev(expr)));
      ret = parts.join('  ');
    } catch (e) {
      ret = '__STEP_ERROR__ ' + e.message;
    }
    await sleep(900);
    const body = String(await ev('__qa.body()').catch(() => ''));
    try {
      const s = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(OUT, tag + '.png'), Buffer.from(s.data, 'base64'));
    } catch {}

    const missing = expects.filter((t) => !body.includes(t));
    if (missing.length) problems.push(`[${tag}] 页面缺少: ${missing.join(' / ')}`);
    if (!opts.tolerant && /^(NOT_FOUND|NO_OVERLAY|NO_CLOSE_BTN|WRONG_STATE|__)/.test(String(ret))) {
      problems.push(`[${tag}] ${ret}`);
    }

    report.push(`\n${'='.repeat(74)}\n[${tag}]  → ${String(ret).slice(0, 200)}   ${missing.length ? '缺:' + missing.join(',') : 'OK'}`);
    report.push('-'.repeat(74));
    report.push(body.slice(0, 2200));

    for (const e of cdp.events) {
      if (e.method === 'Runtime.exceptionThrown') {
        const d = e.params?.exceptionDetails;
        consoleErrors.push(`[${tag}] EXCEPTION: ${String(d?.exception?.description || d?.text).slice(0, 320)}`);
      } else if (e.method === 'Runtime.consoleAPICalled' && e.params?.type === 'error') {
        consoleErrors.push(`[${tag}] console.error: ${(e.params.args || []).map((a) => a.value ?? a.description ?? a.type).join(' ').slice(0, 320)}`);
      } else if (e.method === 'Log.entryAdded' && e.params?.entry?.level === 'error') {
        consoleErrors.push(`[${tag}] log: ${String(e.params.entry.text).slice(0, 220)} @ ${e.params.entry.url || ''}`);
      } else if (e.method === 'Network.responseReceived') {
        const st = e.params?.response?.status;
        if (st >= 400) netFailures.push(`[${tag}] HTTP ${st}  ${e.params.response.url.slice(0, 150)}`);
      }
    }
    flush();
  };

  // ============ A. 首页工作台（注意：灵感面板 / 作品抽屉是浮层，会盖住工作台） ============
  await step('首页-工作台', '__qa.body()', ['AI MUSIC WORKSTATION', '按住录音', '试听', '生成', '重录']);
  await step('首页-试听', '__qa.clickId("btn-hardware-audition-play")');
  await step('首页-灵感原声面板', '__qa.clickId("btn-open-inspiration")', [], { tolerant: true });
  await step('首页-关闭灵感面板', '__qa.close()', [], { tolerant: true });

  // ============ B. 作品库 ============
  await goto('#/works');
  await step('作品库', '__qa.body()', ['我的作品库', '海风吹过的八月', '制作MV']);
  // 合规件：作品库逐条展示 AI 产物，每条都要带「AI 生成」标注
  await step('作品库-每条作品带AI标注', '__qa.expectSelMin(\'[data-testid^="works-ai-badge-"]\', 1)');

  // ============ C. 作品详情：短歌版 / 完整版 + 三种下载 ============
  await goto('#/song');
  await step('作品详情', '__qa.body()', ['短歌版', '完整版', '分享给微信好友', '生成朋友圈物料', 'MP3', 'WAV', '歌词']);
  // 合规件：微信「深度合成 > AI创作」类目要求 AI 生成内容显著标注（缺 = 驳回）
  await step('详情-AI生成标注在场', '__qa.expectTestId("ai-generated-badge","present")');
  await step('详情-AI标注文案含AI', '__qa.expectTestIdText("ai-generated-badge","AI")');

  // 内容安全：违法不良信息举报入口（深度合成类目要求「建立处置机制」，勿删）
  await step('详情-举报入口在场', '__qa.expectById("btn-report-content","enabled")');
  await step('详情-打开举报面板', '__qa.clickId("btn-report-content")');
  await step('举报-面板已展开', '__qa.expectById("report-panel","enabled")');
  await step('举报-原因齐全(7项)', '__qa.expectCount("report-reasons","button",7)');
  await step('举报-提交按钮文案', '__qa.textOf("btn-report-submit")', ['提交举报']);
  await step('举报-关闭面板', '__qa.clickId("btn-report-content")');
  await step('详情-切完整版', '__qa.click("完整版")', ['完整版']);
  // R11：整曲 WAV 约 30MB → 完整版下 WAV 必须置灰
  await step('详情-完整版下WAV应置灰', '__qa.expectById("btn-download-wav","disabled")');
  await step('详情-切回短歌版', '__qa.click("短歌版")', ['短歌版']);
  await step('详情-短歌版下WAV应可选', '__qa.expectById("btn-download-wav","enabled")');
  await step('详情-短歌版下载WAV', '__qa.clickId("btn-download-wav")');

  // ============ D. 分享弹窗（分享 / 朋友圈 / 下载 / 复制） ============
  await step('打开分享弹窗', '__qa.click("分享给微信好友")', ['分享与下载这首歌', '微信好友', '朋友圈海报', '下载音频', '复制口令']);
  // 合规件：分享页是外人最先看到的一屏
  await step('分享-AI生成标注在场', '__qa.expectTestId("share-ai-badge","present")');
  await step('分享-切短歌版', '__qa.clickInTop("短歌版")', ['短歌版']);
  await step('分享-短歌版下WAV应可选', '__qa.expectById("btn-share-format-wav","enabled")');
  await step('分享-切WAV格式', '__qa.clickInTop("WAV")');
  // R11：切到完整版后 WAV 置灰，且已选格式自动回落 MP3
  await step('分享-切完整版', '__qa.clickInTop("完整版")', ['完整版']);
  await step('分享-完整版下WAV应置灰', '__qa.expectById("btn-share-format-wav","disabled")');
  await step('分享-完整版下MP3应选中', '__qa.clickInTop("MP3")');
  await step('分享-切回短歌版', '__qa.clickInTop("短歌版")');
  await step('分享-切回MP3', '__qa.clickInTop("MP3")');
  await step('分享-下载音频', '__qa.clickId("btn-share-download-audio")');
  await step('分享-下载歌词', '__qa.clickInTop("歌词")');
  await step('分享-复制口令', '__qa.clickId("btn-share-copy-link")');
  await step('分享-发给微信好友', '__qa.clickId("btn-share-wechat-friend")', ['已发送至微信聊天']);
  await step('分享-MV横幅去制作', '__qa.clickInTop("去制作")', ['相册']);
  await step('MV-切复古录屏', '__qa.clickInTop("复古录屏")');
  // 回归（用户反馈）：复古录屏模式下，页面底部的时间/进度行曾被 CRT 图层整层盖住而完全不可见
  await step(
    'MV-复古模式底部状态行贴底可见',
    `(function(){var s=document.getElementById('mv-stage').getBoundingClientRect();
      var t=document.getElementById('mv-crt-status');
      if(!t) return 'NOT_FOUND_ID: mv-crt-status';
      var r=t.getBoundingClientRect(); var cs=getComputedStyle(t);
      if(cs.visibility==='hidden'||cs.opacity==='0') return 'WRONG_STATE: 状态行不可见';
      if(r.top < s.top + s.height*0.5) return 'WRONG_STATE: 状态行跑到画面上半部（应贴底）';
      return 'OK: 复古状态行贴底可见';})()`
  );
  await step('MV-切回相册自选', '__qa.clickInTop("相册自选")');
  await step('MV-相册选图控件', '__qa.fileInputs()');
  await step('MV-关闭', '__qa.closeAll()');
  await goto('#/song');
  await step('重开分享弹窗', '__qa.click("分享给微信好友")', ['分享与下载这首歌']);
  await step('分享-朋友圈海报跳转', '__qa.clickId("btn-share-export-poster")', ['海报', '小红书', '色调']);

  // ============ E. 分享物料页（朋友圈 / 小红书） ============
  await step('物料页-深邃黑胶', '__qa.click("深邃黑胶")');
  await step('物料页-森林治愈', '__qa.click("森林治愈")');
  await step('物料页-暖阳复古', '__qa.click("暖阳复古")');
  await step('物料页-保存海报到相册', '__qa.click("保存高清海报到相册")', ['已模拟保存至手机相册']);
  await step('物料页-复制朋友圈小红书文案', '__qa.click("一键复制朋友圈")');
  await step('物料页-发布小指引', '__qa.body()', ['发布小指引', '小红书', '视频号']);

  // ============ F. 作品详情独立 MV 入口 + 海报入口 ============
  await goto('#/song');
  await step('详情-MV入口', '__qa.click("制作专属 9:16")', ['MV', '相册', '合成']);

  // ---- F2. MV 封面自动排版（照片 + 大字歌名 + 小字制作人）----
  await step('MV-封面视图自动排版', '__qa.clickId("mv-stage-cover")', ['制作人']);
  await step(
    'MV-封面三要素文本',
    '__qa.textOf("mv-cover-title") + " || " + __qa.textOf("mv-cover-producer")',
    ['制作人 · @']
  );
  // 「不能露白」的可判定形式：图片必须是 object-fit:cover（短边撑满、长边裁掉）
  await step('MV-封面照片撑满不留白', '__qa.expectCss("mv-cover-photo","objectFit","cover")');
  // 合规件：封面会导出外流，预览与导出共用同一套排版 → 标注必须同屏可见
  await step('MV-封面带AI生成标注', '__qa.expectTestId("mv-cover-ai-badge","present")');
  // 回归（用户反馈）：顶部只要「音符 + hum2.cn」，不要 AI ORIGINAL；
  // 且下方不得再出现一次域名（原来顶部 + 底部各一处，重复）
  await step(
    'MV-封面域名唯一且无AI ORIGINAL',
    `(function(){var c=document.getElementById('mv-cover');var txt=String(c.innerText||'');
      if(/AI ORIGINAL/i.test(txt)) return 'WRONG_STATE: 封面仍含 AI ORIGINAL';
      var n=(txt.match(/hum2\\.cn/g)||[]).length;
      return n===1 ? 'OK: 封面域名唯一' : 'WRONG_STATE: 封面 hum2.cn 出现 '+n+' 次（应仅顶部一次）';})()`
  );

  // ---- F3. 相册多图上传（1–10 张）----
  const MV_PHOTOS = [
    path.resolve('test-assets/mv/photo-v1.png'), // 竖版
    path.resolve('test-assets/mv/photo-v2.png'), // 竖版
    path.resolve('test-assets/mv/photo-h1.png'), // 横版（需放大裁切）
  ];
  await step('MV-上传3张相册照片', '__qa.textOf("mv-photo-counter")', ['3/10'], {
    upload: { selector: '#mv-file-input', files: MV_PHOTOS },
  });
  await step('MV-照片网格渲染3张', '__qa.expectCount("mv-photo-grid","img",3)');
  await step('MV-选第2张为封面', '__qa.clickId("mv-cover-pick-1")');
  await step('MV-设封面后仍不留白', '__qa.expectCss("mv-cover-photo","objectFit","cover")');
  await step('MV-切回MV预览', '__qa.clickId("mv-stage-video")');
  // 回归（用户反馈）：歌词原来用 my-auto 垂直居中，正好压住画面主体；应落在画面下方约 3/4 处
  await step(
    'MV-歌词落在画面下方3/4处',
    `(function(){var s=document.getElementById('mv-stage').getBoundingClientRect();
      var l=document.getElementById('mv-lyric-block').getBoundingClientRect();
      var rel=(l.top+l.height/2-s.top)/s.height;
      return (rel>=0.6&&rel<=0.95) ? 'OK: 歌词相对高度 '+rel.toFixed(2)
        : 'WRONG_STATE: 歌词相对高度 '+rel.toFixed(2)+'（应在 0.60–0.95，不能压画面中心）';})()`
  );
  // 回归（用户反馈）：底部原先是 14 根假音频柱（看着像虚线）→ 已换成一条细进度条
  await step(
    'MV-底部为细进度条',
    `(function(){var b=document.getElementById('mv-progress-bar');
      if(!b) return 'NOT_FOUND_ID: mv-progress-bar';
      var h=b.getBoundingClientRect().height;
      return h>0&&h<=6 ? 'OK: 进度条高 '+h.toFixed(1)+'px' : 'WRONG_STATE: 进度条高度异常 '+h.toFixed(1)+'px';})()`
  );
  await step('MV-舞台照片撑满不留白', '__qa.expectCss("mv-stage-photo","objectFit","cover")');
  await step('MV-轮播从第1张起', '__qa.attrOf("mv-stage-photo","data-active-photo")', [], {
    tolerant: true,
  });
  await step('MV-移除第1张照片', '__qa.clickAria("移除第1张照片")');
  await step('MV-移除后计数为2', '__qa.expectText("mv-photo-counter","2/10")');
  // 上限：补足到 10 张 → 计数 10/10 且「继续添加」置灰
  await step('MV-补足到10张上限', '__qa.textOf("mv-photo-counter")', ['10/10'], {
    upload: {
      selector: '#mv-file-input',
      files: [MV_PHOTOS[0], MV_PHOTOS[1], MV_PHOTOS[2], MV_PHOTOS[0], MV_PHOTOS[1], MV_PHOTOS[2], MV_PHOTOS[0], MV_PHOTOS[1]],
    },
  });
  await step('MV-满10张后加号禁用', '__qa.expectById("btn-mv-add-photos","disabled")');
  await step('MV-再传1张被拦截', '__qa.textOf("mv-limit-hint")', [], {
    upload: { selector: '#mv-file-input', files: [MV_PHOTOS[0]] },
  });
  await step('MV-仍为10张', '__qa.expectText("mv-photo-counter","10/10")');

  await step('详情-MV关闭', '__qa.closeAll()');
  await step('详情-生成朋友圈物料', '__qa.click("生成朋友圈物料")', ['小红书']);

  // ============ G. 额度与支付 ============
  await goto('#/credits');
  await step('额度页', '__qa.body()', ['创作额度与次数', '新人创作包', '灵感包', '微信支付', '额度变动明细']);
  await step('额度页-点购买', '__qa.click("购买")', ['¥']);
  await step('支付弹窗', '__qa.body()', ['¥']);
  await step('支付-关闭', '__qa.close()');

  // ============ H. 隐私页 ============
  await goto('#/privacy');
  await step('隐私页', '__qa.body()', ['隐私与安全保障', '麦克风与声音数据保护', '作品归属与私密性保障', '内容合规与边界规范', '一键清空本地缓存与作品']);

  // ============ I. 录音 → 生成（断网 → 验证降级回退，零成本） ============
  await goto('#/home');
  await step('录音-按下', '__qa.hold("btn-hardware-main-rec","down")');
  await sleep(4500);
  await step('录音-松开', '__qa.hold("btn-hardware-main-rec","up")');
  await sleep(1800);
  await step('录音-松开后界面', '__qa.body()', []);
  await cdp.js('window.__rf = window.fetch; window.fetch = function(){ return Promise.reject(new Error("QA_OFFLINE")); }; "offline"');
  await step('生成-点击(断网)', '__qa.clickId("btn-hardware-confirm-generate")', [], { tolerant: true });
  await step('生成-等待结果', '__qa.body()', [], { tolerant: true });
  let genBody = '';
  for (let i = 0; i < 90; i++) {
    await sleep(1000);
    genBody = String(await ev('__qa.body()').catch(() => ''));
    if (/演示模式|短歌版|完整版|创作完成|作品库|专属歌曲/.test(genBody)) break;
  }
  await step('生成-结果', '__qa.body()', []);
  await cdp.js('window.fetch = window.__rf; "restore"').catch(() => {});

  flush();
  try { edge.kill('SIGKILL'); } catch {}
}

main()
  .catch((e) => { report.push('FATAL: ' + String(e?.stack || e?.message || e)); flush(); })
  .finally(() => { flush(); process.exit(0); });
