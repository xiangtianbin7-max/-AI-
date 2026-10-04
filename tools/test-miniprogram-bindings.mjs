import fs from 'node:fs';
import path from 'node:path';

const pages = ['index', 'generating', 'detail', 'works', 'mine', 'share', 'mv', 'privacy'];
let failed = false;

for (const page of pages) {
  const dir = path.join(process.cwd(), 'miniprogram', 'pages', page);
  const wxmlPath = path.join(dir, page + '.wxml');
  const jsPath = path.join(dir, page + '.js');
  const wxml = fs.readFileSync(wxmlPath, 'utf8');
  const js = fs.readFileSync(jsPath, 'utf8');

  const bindings = [...wxml.matchAll(/\b(?:bind|catch)(?:tap|input|confirm|touchstart|touchend|touchcancel|change|longpress|submit|scroll|blur|focus)\s*=\s*"([^"]+)"/g)]
    .map((m) => m[1])
    .filter((name) => name && !name.startsWith('{{'));

  for (const fn of new Set(bindings)) {
    const escaped = fn.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
    const hasMethod = new RegExp('\\b' + escaped + '\\s*\\(').test(js);
    if (!hasMethod) {
      console.error('[mini-program] ' + page + ': WXML 绑定了不存在的方法 ' + fn);
      failed = true;
    }
  }

  // WXML 默认 wx:for 当前项=item，索引=index；wave[i] 这类 JSX 遗留在真机上会直接变成未定义。
  if (/\b(?:wave|photos|songs|packages)\s*\[\s*i\s*\]/.test(wxml)) {
    console.error('[mini-program] ' + page + ': 发现未声明循环索引 i，请改用 item/index 或显式 wx:for-index');
    failed = true;
  }

  // 不允许正式分享页继续出现演示占位产物或假二维码。
  if (/二维码占位|AI-GENERATED-AUDIO-STREAM|9:16-MP4-VIDEO-STREAM/.test(wxml + '\n' + js)) {
    console.error('[mini-program] ' + page + ': 发现演示占位产物或假二维码');
    failed = true;
  }
}

if (failed) process.exit(1);
console.log('mini-program bindings / obvious demo placeholders: OK');
