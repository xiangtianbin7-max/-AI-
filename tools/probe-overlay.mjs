/**
 * 诊断：topOverlay 启发式（z-index≥40 的最后一个 fixed/absolute 元素）到底选中了谁。
 * 用途：ui-smoke 的 clickInTop 系列步骤全挂时，用它看候选列表。
 * 跑法：先起 vite preview（127.0.0.1:4173），再 node tools/probe-overlay.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.QA_BASE || 'http://127.0.0.1:4173/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) reject(new Error(JSON.stringify(m.error))); else resolve(m.result);
      }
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

const LIB = String.raw`
var vis = function(e){ var r=e.getBoundingClientRect(); if(r.width<=0||r.height<=0) return false;
  var s=getComputedStyle(e); return s.visibility!=='hidden'&&s.display!=='none'&&s.opacity!=='0'; };
var allVisible = function(root){ return Array.prototype.filter.call((root||document.body).querySelectorAll('*'), vis); };
var candidates = function(){
  return allVisible().filter(function(e){
    var s=getComputedStyle(e);
    return (s.position==='fixed'||s.position==='absolute') && Number(s.zIndex||0) >= 40;
  });
};
var dump = function(){
  return candidates().map(function(e,i){
    var r=e.getBoundingClientRect();
    return i+'. <'+e.tagName.toLowerCase()+(e.id?' #'+e.id:'')+'> z='+getComputedStyle(e).zIndex
      +' rect='+Math.round(r.left)+','+Math.round(r.top)+','+Math.round(r.width)+'x'+Math.round(r.height)
      +' cls="'+String(e.className||'').slice(0,90)+'"'
      +' txt="'+String(e.textContent||'').replace(/\s+/g,' ').slice(0,50)+'"';
  }).join('\n');
};
`;

(async () => {
  const profile = path.join(os.tmpdir(), 'edge-probe-' + Date.now());
  fs.mkdirSync(profile, { recursive: true });
  const edge = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--mute-audio', '--hide-scrollbars',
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
  const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
  const target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res);
    ws.addEventListener('error', () => rej(new Error('ws error')));
    setTimeout(() => rej(new Error('ws timeout')), 15000);
  });
  const cdp = new Cdp(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 430, height: 900, deviceScaleFactor: 2, mobile: true });

  const ev = (expr) => cdp.js(`(function(){${LIB}return (${expr});})()`);

  await cdp.send('Page.navigate', { url: BASE + '#/song' });
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    const t = String(await ev('document.body.innerText.length'));
    if (Number(t) > 200) break;
  }
  console.log('--- 详情页初始候选 ---');
  console.log(await ev('dump()'));

  // 打开分享弹层
  await ev(`(function(){
    var t='分享给微信好友';
    var all=allVisible();
    var c=all.filter(function(e){ return String(e.textContent||'').indexOf(t)>=0; });
    var el=c[c.length-1]; if(!el) return 'NOT_FOUND';
    el.click(); return 'CLICKED';
  })()`);
  await sleep(1200);

  console.log('\n--- 打开分享弹层后的候选（最后一个是 topOverlay 选中的） ---');
  console.log(await ev('dump()'));
  console.log('\ntopOverlay 文本前 80 字:');
  console.log(await ev('(function(){var c=candidates();return c.length? String(c[c.length-1].textContent||"").replace(/\\s+/g," ").slice(0,80):"NO_OVERLAY";})()'));

  ws.close();
  edge.kill();
  process.exit(0);
})();
