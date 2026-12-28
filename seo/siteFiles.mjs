// 给搜索引擎看的两个文件：robots.txt 和 sitemap.xml。构建时由 vite.config.ts 写进 dist 根目录。
//
// 收录：首页和介绍页。
// 不收录：接口、音频、后台，以及用户自己的歌曲主页 /u/（链接是用户分享给朋友的，不是给搜索引擎的）。

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SITE = 'https://hum2.cn';

// 站长平台的验证文件、IndexNow 密钥文件：放在 seo/verify/，构建时原样放到网站根目录。
// 这些文件本来就是要公开的（搜索引擎来读它确认网站归属），不是密钥。
// 只认这几种文件名，防止误把别的东西放到网站根目录。
export const VERIFY_NAME_RE = /^(baidu_verify_[A-Za-z0-9_-]{1,64}\.html|google[0-9a-f]{8,32}\.html|BingSiteAuth\.xml|[0-9a-f]{32}\.txt|sogousiteverification\.txt|[0-9a-f]{32}\.html)$/;
const VERIFY_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'verify');

export function verifyFiles(dir = VERIFY_DIR) {
  let names = [];
  try { names = readdirSync(dir); } catch { return []; }
  return names.filter((n) => VERIFY_NAME_RE.test(n)).sort().map((n) => ({ fileName: n, source: readFileSync(path.join(dir, n), 'utf8') }));
}

/** IndexNow 密钥：seo/verify/ 里那个「32 位十六进制.txt」，文件内容就是文件名 */
export function indexNowKey(dir = VERIFY_DIR) {
  const f = verifyFiles(dir).find((x) => /^[0-9a-f]{32}\.txt$/.test(x.fileName) && x.source.trim() === x.fileName.slice(0, 32));
  return f ? f.fileName.slice(0, 32) : '';
}

/** 通知支持 IndexNow 的搜索引擎（Bing 等）这些网址有更新；返回请求体，由调用方发送 */
export function indexNowPayload(key = indexNowKey()) {
  return { host: 'hum2.cn', key, keyLocation: `${SITE}/${key}.txt`, urlList: PAGES.map((p) => `${SITE}${p.path}`) };
}

export const PAGES = [
  { path: '/', changefreq: 'weekly', priority: '1.0' },
  { path: '/about/', changefreq: 'monthly', priority: '0.8' },
];

export const DISALLOW = ['/api/', '/audio/', '/u/', '/admin.html'];

export function robotsTxt() {
  return [
    'User-agent: *',
    'Allow: /',
    ...DISALLOW.map((p) => `Disallow: ${p}`),
    '',
    `Sitemap: ${SITE}/sitemap.xml`,
    '',
  ].join('\n');
}

export function sitemapXml(lastmod) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(lastmod || '')) ? lastmod : new Date().toISOString().slice(0, 10);
  const urls = PAGES.map((p) => [
    '  <url>',
    `    <loc>${SITE}${p.path}</loc>`,
    `    <lastmod>${day}</lastmod>`,
    `    <changefreq>${p.changefreq}</changefreq>`,
    `    <priority>${p.priority}</priority>`,
    '  </url>',
  ].join('\n'));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}
