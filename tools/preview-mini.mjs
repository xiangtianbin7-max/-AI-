import express from 'express';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const app=express();
app.get('/native-home.css',async(_req,res)=>{try {const files=['miniprogram/styles/ai-studio-hardware.wxss','miniprogram/pages/index/index.wxss'];let css=(await Promise.all(files.map(f=>readFile(path.join(root,f),'utf8')))).join('\n');css=css.replace(/@import[^;]+;/g,'').replace(/(-?\d*\.?\d+)rpx/g,'calc($1 * var(--rpx))');res.type('css').send(css);}catch(e){res.status(500).send('样式读取失败');}});
app.use(express.static(path.join(root,'preview')));
app.listen(18792,'127.0.0.1',()=>console.log('小程序本地交互模拟 http://127.0.0.1:18792'));
