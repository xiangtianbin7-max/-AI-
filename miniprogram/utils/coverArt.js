const api = require('./api.js');
const workContext = require('./workContext.js');

/**
 * 封面：用户自选照片 > 服务端 AI 封面（相对路径按 API 域名补全）> 空（由 cover-art 组件画生成式封面）。
 * 与 shareCover.resolve 的区别：没有封面时返回 ''，而不是打包的默认分享图。
 */
function src(jobId, side, coverUrl, useLocalPhoto) {
  const saved = useLocalPhoto === false ? {} : workContext.presentation(jobId, side) || {};
  const selected = saved.coverPhotoUrl || coverUrl || '';
  if (!selected) return '';
  if (!saved.coverPhotoUrl && selected.charAt(0) === '/') return api.assetUrl(selected);
  return selected;
}

// 生成式封面的配色：同一首歌永远是同一组颜色
const PALETTES = [
  { a: '#ff8a5b', b: '#6a3fd1', orb: 'rgba(255,214,140,0.55)' },
  { a: '#1fa2ff', b: '#12d8b4', orb: 'rgba(255,255,255,0.35)' },
  { a: '#f7576c', b: '#f9a15c', orb: 'rgba(255,240,200,0.5)' },
  { a: '#243b6b', b: '#c0587e', orb: 'rgba(255,190,150,0.45)' },
  { a: '#0f9b8e', b: '#a8e063', orb: 'rgba(255,255,220,0.4)' },
  { a: '#8e54e9', b: '#ff6fb5', orb: 'rgba(255,220,240,0.45)' },
  { a: '#232526', b: '#c9364a', orb: 'rgba(255,120,120,0.4)' },
  { a: '#ffb347', b: '#e0293c', orb: 'rgba(255,245,200,0.5)' },
];

function hash(text) {
  let h = 2166136261;
  for (const ch of String(text || '')) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function palette(seed) {
  const p = PALETTES[hash(seed) % PALETTES.length];
  return {
    a: p.a,
    b: p.b,
    orb: p.orb,
    gradient: `linear-gradient(145deg, ${p.a} 0%, ${p.b} 100%)`,
  };
}

module.exports = { src, palette };
