// 部署后手动运行：通知支持 IndexNow 的搜索引擎（Bing、Yandex、Seznam、Naver 等）首页和介绍页有更新。
// 用法：node tools/indexnow-ping.mjs          （只打印要发的内容）
//       node tools/indexnow-ping.mjs --send   （真的发送）
// 前提：https://hum2.cn/<key>.txt 已经能打开（密钥文件在 seo/verify/，随构建部署）。
import { indexNowPayload } from '../seo/siteFiles.mjs';

const body = indexNowPayload();
if (!body.key) {
  console.error('seo/verify/ 里没有 IndexNow 密钥文件');
  process.exit(1);
}
console.log(JSON.stringify(body, null, 2));
if (!process.argv.includes('--send')) process.exit(0);

const check = await fetch(body.keyLocation);
const text = check.ok ? (await check.text()).trim() : '';
if (text !== body.key) {
  console.error(`密钥文件还打不开或内容不对（${check.status}），先部署再发送`);
  process.exit(1);
}
const res = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify(body),
});
console.log(`IndexNow: ${res.status} ${res.statusText}`);
process.exit(res.status === 200 || res.status === 202 ? 0 : 1);
