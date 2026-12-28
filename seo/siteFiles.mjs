// 给搜索引擎看的两个文件：robots.txt 和 sitemap.xml。构建时由 vite.config.ts 写进 dist 根目录。
//
// 收录：首页和介绍页。
// 不收录：接口、音频、后台，以及用户自己的歌曲主页 /u/（链接是用户分享给朋友的，不是给搜索引擎的）。

export const SITE = 'https://hum2.cn';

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
