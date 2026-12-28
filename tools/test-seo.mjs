// 搜索引擎相关：robots.txt / sitemap.xml 内容、介绍页和首页的标题描述、ICP 备案号（零网络）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const S = await import('../seo/siteFiles.mjs');
let passed = 0;
const ok = (c, m) => { assert.ok(c, m); passed++; };

const robots = S.robotsTxt();
for (const p of ['/api/', '/audio/', '/u/', '/admin.html']) ok(robots.includes(`Disallow: ${p}`), `robots 不收录 ${p}`);
ok(robots.includes('Sitemap: https://hum2.cn/sitemap.xml'), 'robots 指向 sitemap');
ok(!/Disallow: \/\s*$/m.test(robots), '没有把整站挡掉');

const map = S.sitemapXml('2026-12-28');
ok(map.startsWith('<?xml'), 'sitemap 是 XML');
ok(map.includes('<loc>https://hum2.cn/</loc>') && map.includes('<loc>https://hum2.cn/about/</loc>'), 'sitemap 有首页和介绍页');
ok(!map.includes('/u/'), 'sitemap 不含用户的歌曲主页');
ok(map.includes('<lastmod>2026-12-28</lastmod>'), 'lastmod 用构建日期');
ok(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/.test(S.sitemapXml('bad')), '日期不合法时用今天');

const about = readFileSync(new URL('../about/index.html', import.meta.url), 'utf8');
ok(/<title>[^<]*哼两句成歌[^<]*<\/title>/.test(about), '介绍页有标题');
ok(/<meta name="description" content="[^"]{40,}"/.test(about), '介绍页有描述');
ok(about.includes('<link rel="canonical" href="https://hum2.cn/about/"'), '介绍页 canonical');
ok(/<h1>[^<]+<\/h1>/.test(about), '介绍页有 h1');
ok(about.includes('AI 生成'), '介绍页说明 AI 生成');
ok(about.includes('苏ICP备2026073986号-3') && about.includes('beian.miit.gov.cn'), '介绍页有 ICP 备案号');
ok(!/<script[^>]+src=/.test(about), '介绍页不依赖脚本，搜索引擎能直接读');
ok(!about.includes('fonts.googleapis.com'), '介绍页不加载国外字体');

const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
ok(/<meta name="description" content="[^"]{40,}"/.test(index), '首页有描述');
ok(index.includes('<link rel="canonical" href="https://hum2.cn/"'), '首页 canonical');
ok(/<div id="root">.*<h1[^>]*>哼两句成歌<\/h1>.*href="\/about\/"/s.test(index), '首页脚本加载前有文字和介绍页链接');

const vite = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');
ok(vite.includes("about/index.html") && vite.includes('siteFiles()'), '构建包含介绍页和 robots/sitemap');

const icp = readFileSync(new URL('../src/components/IcpFooter.tsx', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const home = readFileSync(new URL('../src/home/SongHome.tsx', import.meta.url), 'utf8');
ok(icp.includes('苏ICP备2026073986号-3') && icp.includes('/about/'), '页脚有备案号和介绍页链接');
ok(app.includes('<IcpFooter />') && home.includes('<IcpFooter />'), '工作台和歌曲主页都显示页脚');

// 验证文件 / IndexNow
const vf = S.verifyFiles();
ok(vf.length >= 1 && vf.every((f) => S.VERIFY_NAME_RE.test(f.fileName)), '验证文件都在白名单里');
ok(/^[0-9a-f]{32}$/.test(S.indexNowKey()), '有 IndexNow 密钥');
for (const n of ['baidu_verify_codeva-AbC123.html', 'google1234567890abcdef.html', 'BingSiteAuth.xml']) ok(S.VERIFY_NAME_RE.test(n), `认 ${n}`);
for (const n of ['index.html', '.env', 'apiclient_key.pem', '../x.txt', 'robots.txt']) ok(!S.VERIFY_NAME_RE.test(n), `不认 ${n}`);
const pl = S.indexNowPayload();
ok(pl.host === 'hum2.cn' && pl.keyLocation === `https://hum2.cn/${pl.key}.txt` && pl.urlList.includes('https://hum2.cn/about/'), 'IndexNow 请求体');
ok(!pl.urlList.some((u) => u.includes('/u/')), 'IndexNow 不推用户主页');
ok(vite.includes('verifyFiles()'), '构建带上验证文件');

console.log(`PASS seo + intro page + ICP footer: ${passed} checks`);
