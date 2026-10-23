// Layout review only: this converts the actual WXML/WXSS with example data.
// It is not a WeChat runtime or an audio/backend simulation.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const out = path.resolve(process.argv[2] || '../review-first-song');
fs.mkdirSync(out, { recursive: true });
const escape = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function value(expression, data) {
  try { return vm.runInNewContext(expression, data); } catch { return ''; }
}
function interpolate(text, data) {
  return text.replace(/{{([\s\S]*?)}}/g, (_, expression) => String(value(expression, data) ?? ''));
}
function parse(text) {
  const root = { children: [] };
  const stack = [root];
  const tokens = text.match(/<!--[\s\S]*?-->|<\/?[\w:-]+(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+/g) || [];
  for (const token of tokens) {
    if (token.startsWith('<!--')) continue;
    if (token.startsWith('</')) { stack.pop(); continue; }
    if (!token.startsWith('<')) { stack.at(-1).children.push({ text: token }); continue; }
    const tag = token.match(/^<([\w:-]+)/)[1];
    const attrs = {};
    const rest = token.slice(tag.length + 1).replace(/\/?>(\s*)$/, '');
    for (const attr of rest.matchAll(/([^\s=]+)(?:\s*=\s*"([^"]*)")?/g)) attrs[attr[1]] = attr[2] ?? '';
    const node = { tag, attrs, children: [] };
    stack.at(-1).children.push(node);
    if (!/\/>$/.test(token)) stack.push(node);
  }
  return root.children;
}
function render(nodes, data) {
  let output = '';
  let branchMatched = false;
  for (const node of nodes) {
    if (node.text !== undefined) { output += escape(interpolate(node.text, data)); continue; }
    const a = node.attrs;
    if ('wx:if' in a) {
      branchMatched = Boolean(value(a['wx:if'].replace(/^{{|}}$/g, ''), data));
      if (!branchMatched) continue;
    } else if ('wx:elif' in a) {
      if (branchMatched) continue;
      branchMatched = Boolean(value(a['wx:elif'].replace(/^{{|}}$/g, ''), data));
      if (!branchMatched) continue;
    } else if ('wx:else' in a) {
      if (branchMatched) continue;
      branchMatched = true;
    } else branchMatched = false;
    if ('wx:for' in a) {
      const list = value(a['wx:for'].replace(/^{{|}}$/g, ''), data);
      const items = typeof list === 'number' ? Array.from({ length: list }, (_, i) => i) : Array.from(list || []);
      items.forEach((item, index) => {
        const attrs = { ...a };
        delete attrs['wx:for'];
        delete attrs['wx:if'];
        output += render([{ ...node, attrs }], { ...data, [a['wx:for-item'] || 'item']: item, [a['wx:for-index'] || 'index']: index });
      });
      continue;
    }
    if (node.tag === 'block') { output += render(node.children, data); continue; }
    if (node.tag === 'slider') { output += '<input class="timeline" type="range" value="0">'; continue; }
    const attrs = Object.entries(a).filter(([key]) => !key.startsWith('wx:') && !/^(bind|catch|hover-|open-type)/.test(key))
      .map(([key, val]) => key + '="' + escape(interpolate(val, data).replace(/(-?\d*\.?\d+)rpx/g, (_, n) => Number(n) / 7.5 + 'vw')) + '"').join(' ');
    const tag = node.tag === 'view' ? 'div' : node.tag === 'text' ? 'span' : node.tag;
    output += '<' + tag + ' ' + attrs + '>' + render(node.children, data) + '</' + tag + '>';
  }
  return output;
}
function css(file) {
  const contents = fs.readFileSync(file, 'utf8');
  return contents.replace(/@import\s+"([^"]+)";/g, (_, relative) => css(path.resolve(path.dirname(file), relative)))
    .replace(/(-?\d*\.?\d+)rpx/g, (_, number) => Number(number) / 7.5 + 'vw')
    .replace(/(^|\n)page\s*{/g, '$1body {');
}
function defaults(name) {
  let page;
  vm.runInNewContext(fs.readFileSync('miniprogram/pages/' + name + '/' + name + '.js', 'utf8'), {
    Page: v => { page = v; }, getApp: () => ({ globalData: {} }), require: () => ({}),
  });
  return structuredClone(page.data);
}
const songData = {
  ...defaults('detail'), loading: false, title: '把海风唱给你', styleName: '温暖民谣',
  inputDescription: '海边的一段哼唱', durationText: '02:10', highlightDurationText: '00:23',
  createdText: '刚刚', hasShort: true, variant: 'short', songCount: 2,
  songs: [{ title: '把海风唱给你' }, { title: '浪花里的回声' }],
  lyricLines: ['风从海的那边来', '把今天唱成一片蓝', '你在浪花里轻轻说', '这一刻值得被记下来'],
};
const states = [
  { key: 'home', label: '开始创作', page: 'index', data: { ...defaults('index'), clockText: '08:35 PM', creditLabel: '首次免费', idleHint: '哼两句调子、说句情话，AI 自动谱曲' } },
  { key: 'waiting', label: '等待与教程', page: 'generating', data: { ...defaults('generating'), progress: 45, stage: '正在把灵感写成歌', note: '从刚才的声音，写出歌曲的句子与旋律', elapsedText: '45 秒', stepIndex: 2 } },
  { key: 'result', label: 'A / B 试听', page: 'detail', data: songData },
  { key: 'more', label: '展开更多功能', page: 'detail', data: { ...songData, moreOpen: true, lyricsOpen: true } },
];
const sources = states.map(state => {
  const markup = render(parse(fs.readFileSync('miniprogram/pages/' + state.page + '/' + state.page + '.wxml', 'utf8')), state.data);
  const styles = css('miniprogram/app.wxss') + css('miniprogram/pages/' + state.page + '/' + state.page + '.wxss');
  const bottom = state.page === 'index' ? '<footer>♫ 成歌 <span>◉ 我的作品</span><span>创作额度</span></footer>' : '';
  const html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' +
    '*{box-sizing:border-box}html,body{margin:0}body{font-family:-apple-system,BlinkMacSystemFont,"Microsoft Yahei",sans-serif}button{font-family:inherit}header{height:48px;display:flex;justify-content:center;align-items:center;font-size:16px;font-weight:700;color:#222;background:#fff}.page{min-height:calc(100vh - 48px)}footer{height:54px;display:flex;align-items:center;justify-content:space-around;background:#fff;color:#222;font-size:12px}footer span{color:#8b9992}input[type=range]{width:100%}' +
    styles + '.page{min-height:calc(100vh - ' + (state.page === 'index' ? '102' : '48') + 'px)}</style><header>' + (state.page === 'generating' ? '生成中' : '哼两句成歌') + '</header>' + markup + bottom + '</html>';
  fs.writeFileSync(path.join(out, state.key + '.html'), html);
  return html;
});
const data = JSON.stringify(sources).replace(/</g, '\\u003c');
const html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>哼两句成歌 · 0.1.9 增量改动预览</title><style>' +
  'body{margin:0;background:#edf0e9;color:#27362d;font-family:-apple-system,BlinkMacSystemFont,"Microsoft Yahei",sans-serif}main{max-width:1000px;padding:28px 18px;margin:auto}h1{font-size:24px;margin:0 0 10px}p{color:#647568;font-size:14px;line-height:1.7}nav{display:flex;flex-wrap:wrap;gap:8px;margin:18px 0}button{border:1px solid #cad3c9;border-radius:99px;background:#fff;color:#38573e;padding:10px 15px;cursor:pointer}button.on{background:#263e2c;color:#fff}iframe{display:block;width:min(100%,414px);height:820px;border:1px solid #c6d1c5;border-radius:18px;background:#fff;margin:20px auto}' +
  '</style><main><h1>先开始，再听见，再探索</h1><p>基于 0.1.9 的页面排版预览。示例歌曲仅用于展示布局；不播放真实音频、不提交生成、不充值。原生微信的字体、权限及音频行为需真机验收。</p><nav>' +
  states.map((s, i) => '<button data-i="' + i + '">' + s.label + '</button>').join('') +
  '</nav><iframe title="手机页面预览"></iframe></main><script>const pages=' + data + ';const frame=document.querySelector("iframe");function show(i){frame.srcdoc=pages[i];document.querySelectorAll("button").forEach((b,n)=>b.classList.toggle("on",n===i));}document.querySelectorAll("button").forEach(b=>b.onclick=()=>show(Number(b.dataset.i)));show(0);</script></html>';
fs.writeFileSync(path.join(out, 'preview.html'), html);
console.log(out);
