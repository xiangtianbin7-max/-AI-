// 生成 miniprogram/styles/icons.wxss：Lucide 图标（ISC License, https://lucide.dev）→ base64 SVG data URI。
// 只生成页面里实际用到的「图标 × 颜色」组合，避免样式文件过大。用法：node tools/gen-icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ICONS = {
  play: { d: '<path d="M6 4.2v15.6a1 1 0 0 0 1.5.86l12.7-7.8a1 1 0 0 0 0-1.72L7.5 3.34A1 1 0 0 0 6 4.2Z"/>', fill: true },
  pause: { d: '<rect x="14" y="4" width="4.5" height="16" rx="1.2"/><rect x="5.5" y="4" width="4.5" height="16" rx="1.2"/>', fill: true },
  heart: { d: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>' },
  'heart-fill': { d: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>', fill: true },
  restart: { d: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>' },
  zap: { d: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>' },
  'zap-fill': { d: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>', fill: true },
  lyrics: { d: '<path d="M15 6H3"/><path d="M11 12H3"/><path d="M11 18H3"/><path d="M21 16V5l-4 1.2"/><circle cx="18.5" cy="16.5" r="2.5"/>' },
  wechat: { d: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>' },
  send: { d: '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/>' },
  clapper: { d: '<path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z"/><path d="m6.2 5.3 3.1 3.9"/><path d="m12.4 3.4 3.1 4"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>' },
  image: { d: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>' },
  download: { d: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>' },
  pencil: { d: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>' },
  moments: { d: '<circle cx="12" cy="12" r="10"/><path d="m14.31 8 5.74 9.94"/><path d="M9.69 8h11.48"/><path d="m7.38 12 5.74-9.94"/><path d="M9.69 16 3.95 6.06"/><path d="M14.31 16H2.83"/><path d="m16.62 12-5.74 9.94"/>' },
  more: { d: '<circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/><circle cx="5" cy="12" r="1.4"/>', fill: true },
  plus: { d: '<path d="M5 12h14"/><path d="M12 5v14"/>' },
  mic: { d: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>' },
  music: { d: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>' },
  close: { d: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>' },
  check: { d: '<path d="M20 6 9 17l-5-5"/>' },
  chevron: { d: '<path d="m9 18 6-6-6-6"/>' },
  camera: { d: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>' },
  sparkles: { d: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/>' },
  trash: { d: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>' },
};

const COLORS = { w: '#FFFFFF', k: '#16181B', g: '#8A9096', r: '#E0293C', y: '#FACC15' };

// 页面实际用到的组合
const USE = [
  'play:w', 'play:k', 'pause:w', 'pause:k',
  'heart:w', 'heart:k', 'heart:g', 'heart-fill:r',
  'restart:w', 'zap:w', 'zap-fill:y', 'zap:r', 'lyrics:w',
  'wechat:w', 'send:w', 'send:k', 'clapper:w', 'clapper:k',
  'image:w', 'image:k', 'download:w', 'download:k', 'pencil:w', 'pencil:g', 'pencil:k',
  'moments:w', 'moments:k', 'more:g', 'more:w', 'plus:w', 'plus:k',
  'mic:w', 'music:w', 'music:g', 'close:w', 'close:k', 'check:w', 'check:k',
  'chevron:w', 'chevron:g', 'camera:w', 'sparkles:w', 'sparkles:r', 'trash:g',
];

function svg(name, color) {
  const icon = ICONS[name];
  const paint = icon.fill
    ? `fill="${color}" stroke="none"`
    : `fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" ${paint}>${icon.d}</svg>`;
}

let css = '/* 自动生成：node tools/gen-icons.mjs。图标来自 Lucide（ISC License）。 */\n';
css += '.ic { display: inline-block; width: 40rpx; height: 40rpx; flex: none; background-repeat: no-repeat; background-position: center; background-size: 100% 100%; vertical-align: middle; }\n';
for (const item of USE) {
  const [name, c] = item.split(':');
  if (!ICONS[name] || !COLORS[c]) throw new Error('unknown icon ' + item);
  const b64 = Buffer.from(svg(name, COLORS[c])).toString('base64');
  css += `.ic-${name}-${c} { background-image: url("data:image/svg+xml;base64,${b64}"); }\n`;
}
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../miniprogram/styles/icons.wxss');
fs.writeFileSync(out, css);
console.log(`icons.wxss: ${USE.length} icons, ${(css.length / 1024).toFixed(1)} KB`);
