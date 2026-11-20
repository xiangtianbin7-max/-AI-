// 本地视觉检查专用：全部为虚构数据，禁止连接真实服务或用于部署。
import express from 'express';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
const app = express();
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
app.get('/preview', (_req, res) => res.type('html').send('<title>仅视觉测试</title><script>sessionStorage.setItem("hum2song_admin_token", "fixture-only");location.replace("/admin.html")</script>'));
app.get('/api/v1/admin/users/stat', (_req, res) => res.json({ total: 45, active: 43, banned: 0, merged: 2 }));
app.get('/api/v1/admin/orders/stat', (_req, res) => res.json({ total: 18, pending: 2, paid: 0, credited: 16, revenueFen: 20640, uncreditedFen: 0, payers: 11, bySku: { 示例套餐: 20640 } }));
app.get('/api/v1/admin/storage', (_req, res) => res.json({ driver: 'local', configured: true, assets: { totalBytes: 90000000, count: 56 } }));
app.get('/api/v1/admin/works/stat', (_req, res) => res.json({ works: 48, ready: 47, starred: 4, archived: 1, retentionDays: 60 }));
app.get('/api/v1/admin/audio/stat', (_req, res) => res.json({ totalBytes: 60000000, count: 24 }));
app.get('/api/v1/admin/dashboard', (_req, res) => res.json({ available: { users: true, orders: true, tasks: true }, tasks: { unreadable: 0, retentionDays: 7 }, generatedAt: new Date().toISOString(), series: [3,5,2,6,4,7,5].map((n,i) => ({ date: `2026-11-${String(i+6).padStart(2,'0')}`, newUsers:n, submitted:n+2, success:n, failed:i%2, paidOrders:i%3, paidFen:i%3*1290 })) }));
app.get('/api/v1/admin/users', (_req, res) => res.json({ total: 2, users: [{ userId:'u_test_12345678',nickname:'测试用户',status:'active',deviceCount:1,identityCount:1 },{userId:'u_test_12345679',nickname:'',status:'active',deviceCount:1,identityCount:0}] }));
app.get('/api/v1/admin/tasks', (_req, res) => res.json({ tasks: [{ jobId:'job_test_1', userId:'u_test_12345678',status:'success',stage:'done',createdAt:Date.now(),updatedAt:Date.now() }], unreadable:0,retentionDays:7 }));
app.get('/api/v1/admin/orders', (req, res) => {
  const all = [{ outTradeNo:'ORDER_DEMO_001', userId:'u_test_12345678', userNickname:'测试用户', sku:'credits_7_tier1', status:'credited', amountFen:1290, credits:7, credited:true, createdAt:'2026-11-11T04:00:00Z', paidAt:'2026-11-11T04:01:00Z' }];
  const query = String(req.query.q || '').toLowerCase();
  const matches = all.filter(o => (!query || `${o.outTradeNo} ${o.userId} ${o.userNickname}`.toLowerCase().includes(query)) && (!req.query.status || o.status === req.query.status));
  const offset = Number(req.query.offset) || 0; const limit = Number(req.query.limit) || 50;
  res.json({ total:matches.length, orders:matches.slice(offset, offset + limit) });
});
app.get('/api/v1/admin/model-status', (_req, res) => res.json({ routing:{primary:'示例模型',fallback:''},providers:[{name:'示例服务',model:'测试版本',configured:false,origin:'https://example.invalid'}], stages:[{name:'声音分析',model:'示例声音模型',origin:'https://example.invalid',configured:false,prompt:'此处演示声音分析提示词。'}, {name:'歌词创作',model:'示例歌词模型',origin:'https://example.invalid',configured:false,prompt:'此处演示歌词创作提示词。'}], notes:['前台选择的曲风、情绪、配器和人声需核对是否实际传递到出歌模型。','示例页面只读，编辑与版本回滚尚未完成。'] }));
app.get('/api/v1/admin/works', (req, res) => {
  const all = [{id:'work_demo_a',userId:'u_test_12345678',nickname:'测试用户',jobId:'job_demo_1',songIndex:0,title:'海边的歌（示例）',durationSec:182,createdAt:'2026-11-10T04:00:00Z',status:'ready',plays:4,shareAttempts:2},{id:'work_demo_b',userId:'u_test_12345678',nickname:'测试用户',jobId:'job_demo_1',songIndex:1,title:'海风（示例）',durationSec:168,createdAt:'2026-11-10T04:00:00Z',status:'ready',plays:2,shareAttempts:1}];
  const q = String(req.query.q || '').toLowerCase(); const matching = all.filter(w => `${w.title} ${w.userId} ${w.jobId}`.toLowerCase().includes(q));
  const offset = Number(req.query.offset) || 0; res.json({ total:matching.length, analyticsAvailable:true, works:matching.slice(offset,offset+50) });
});
app.get('/api/v1/admin/analytics', (_req, res) => res.json({ enabled:true, earliestAt:'2026-11-01T00:00:00Z', totalEvents:368,
  daily:[4,7,6,8,5,9,8].map((n,i) => ({day:`2026-11-${String(i+6).padStart(2,'0')}`,users:n,visits:n+2,plays:n+4})),
  pages:[{page:'index',visits:40,seconds:3600},{page:'detail',visits:26,seconds:3100},{page:'share',visits:10,seconds:700}],
  actions:[{type:'visit_start',events:40,users:25},{type:'record_start',events:28,users:18},{type:'play_start',events:24,users:14},{type:'pay_attempt',events:3,users:3}],
  sources:[{scene:'1001',campaign:'demo',visits:10,users:7}],campaignSessions:[{scene:'1001',campaign:'demo',visits:10,accepted:5,payAttempts:1}],cohorts:[{cohort:'2026-11-10',users:6,returned:2}],funnel:{visits:40,records:28,accepted:22,results:18,plays:14,shares:6} }));
app.get('/api/v1/admin/user-detail', (req, res) => {
  const id = String(req.query.userId || '');
  res.json({ user:{userId:id,nickname:id.endsWith('12345678')?'测试用户':'',createdAt:'2026-11-08T02:00:00Z',lastSeenAt:'2026-11-12T12:00:00Z'},
    account:{remaining:2,paidBalance:2,trialAvailable:false,totalGenerated:3},
    works:[{id:'work_demo_a',jobId:'job_demo_1',songIndex:0,title:'海边的歌（示例）',durationSec:182,shortDurationSec:22,createdAt:'2026-11-10T04:00:00Z',status:'ready'}, {id:'work_demo_b',jobId:'job_demo_1',songIndex:1,title:'海风（示例）',durationSec:168,shortDurationSec:26,createdAt:'2026-11-10T04:00:00Z',status:'ready'}],
    orders:[{outTradeNo:'ORDER_DEMO_001',status:'credited',amountFen:1290,credits:7,credited:true,createdAt:'2026-11-11T04:00:00Z',paidAt:'2026-11-11T04:01:00Z'}],
    ledger:[{id:'entry_demo',type:'recharge',delta:7,reason:'示例充值',at:'2026-11-11T04:01:00Z'}],analyticsEnabled:true,playTotals:{'job_demo_1:0':4,'job_demo_1:1':2},
    events:[{type:'visit_end',at:'2026-11-12T12:05:00Z',page:'',durationSec:300,jobId:'',songIndex:null,variant:'',scene:'',campaign:'',sku:'',remaining:null},{type:'pay_attempt',at:'2026-11-12T12:04:00Z',page:'mine',durationSec:0,jobId:'',songIndex:null,variant:'',scene:'',campaign:'',sku:'credits_7_tier1',remaining:0},{type:'play_start',at:'2026-11-12T12:02:00Z',page:'detail',durationSec:0,jobId:'job_demo_1',songIndex:0,variant:'full',scene:'',campaign:'',sku:'',remaining:null},{type:'visit_start',at:'2026-11-12T12:00:00Z',page:'',durationSec:0,jobId:'',songIndex:null,variant:'',scene:'1001',campaign:'demo',sku:'',remaining:null}] });
});
app.use('/api', (_req, res) => res.status(503).json({ error: '本地演示使用虚构数据，该功能尚未连接真实服务。' }));
app.get('/admin.html', async (_req, res) => {
  const html = await readFile(path.join(root, 'admin.html'), 'utf8');
  const banner = '<div role="status" style="position:fixed;right:20px;bottom:18px;z-index:9999;background:#78350f;color:#fff;border-radius:10px;padding:10px 15px;font:600 14px sans-serif;box-shadow:0 4px 20px #0003">本地设计预览 · 所有数据均为虚构</div>';
  res.type('html').send(html.replace('</body>', `${banner}</body>`));
});
app.use(express.static(root));
app.listen(18790, '127.0.0.1', () => console.log('仅本地虚构数据预览 http://127.0.0.1:18790/preview'));
