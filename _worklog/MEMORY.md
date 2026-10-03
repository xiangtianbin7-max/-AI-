# 项目长期记忆 —— 「哼两句成歌」（hengliangju/）

> 跨会话必读。只放长期有效的约定/结论/数字；细节见当日日志与 `docs/`。

## 定位
H5 原型→微信小程序。主链路：录音→Qwen-Omni 声音理解→DeepSeek 写词→SUNO/Mureka 出歌→短歌裁剪→播放/下载/分享/MV。生产 `vite preview --host 127.0.0.1`；后端 8787。

## 出歌模型（双 provider，铁律）
经 `providers/index.js` 注册层；**不在 pipeline 直接 import 厂商**。`SONG_PROVIDER` 切主，`FALLBACK` 只兜提交。**提交与轮询锁同一厂商**（`job.songProvider`），跨厂商任务 ID 无效。单价：SUNO ¥0.36/次（出2首，¥0.18/首；时间戳¥0.01/次）；Mureka ¥0.25/首、无时间戳；凑2首 `MUREKA_FANOUT=2`→¥0.51/次反贵31%。改 provider 必跑 `test-provider-router.mjs`（49项）。

## 合规（勿删）
**AI 生成标注**：唯一事实源 `src/components/AiGeneratedBadge.tsx`（常量 `AI_GENERATED_TEXT/_SHORT`），禁硬编码。5落点：作品详情/库每条/分享/MV封面/导出封面图(canvas)。`ui-smoke` 5断言守着。微信类目要**算法备案**（网信算备号，生成合成类），非生成式AI服务备案。三编号：千问330110507206401230035(达摩院)/DeepSeek110108970550101240011(深度求索)/Mureka110108604314601240075(昆仑万维)。技术方两家：千问+DeepSeek走阿里云百炼(一份协议)；歌曲→昆仑万维。⚠️阿里云主体不一致→电子章合同+公示截图兜底。**原则：备案技术支持者=实际服务者。**

## 内容安全（v1.5）
`server/safety/{lexicon,moderation,index}.js`；`pipeline.js` 四闸门 audio/text/lyrics/audio。**成本铁律：能拦在花钱前就拦前**。输出歌词命中先带禁用词重写一次，仍不合格才拒。词库排除多义词防误杀。审计只存结论+命中词+哈希，绝不存原文。未配 msgSecCheck 如实暴露缺口。

## 持久化R2 / 风控R3（v1.5）
`jobStore.js`：原子写+重启恢复（有taskIds保留；无→SERVER_RESTARTED声明不扣额度）。`rateLimit.js`：速率+聚合型（同IP当日不同设备去重）。判定在 startPipeline 前、先只读全判定全过才消费。429+Retry-After+errorCode。⚠️反滥用非业务配额。

## 定价
1 credit=1次=2整歌+2短歌+全下载。单次成本¥0.42(含8%损耗)。现价¥12.9/5次、¥39.9/30次(sku credits_30_tier2，后端唯一事实源)。毛利83.1%/67.7%。CAC打平线¥15.61(建议≤¥9.37)。划线价已去。工具 `calc-economics.mjs`。

## 微信支付/发票
个人不能开支付，须企业/个体户。⚠️**iOS虚拟支付一票否决**：iOS连购买按钮/标价都不能展示。✅`server/wxpay.js`(纯crypto)已落地统一下单+回调验签→creditPaid()；前端wxpay.ts降级模拟。**剩余：填WXPAY_*真机联调。** 发票数电票；税率6%/1%；月销10万内免。

## 稳定性（真实bug）
**Hook不得写在 `if(open)return null` 之后**（error#310白屏）。代理商音频链接仅1h有效须立刻转存。时间戳歌词剥离[Verse]/[Chorus]。不在字符串原始值Object.defineProperty。**env惰性读取**。

## 环境坑
bash coreutils残缺；PowerShell stdout不上报。统一写 scripts 到 tools/ 或 node -e，输出重定向文件后Read。Node绝对路径见二进制环境。C盘满盘→`TMP/TEMP=D:/hum2song-tmp`。

## QA基线
tsc 0；build≈571kB(gzip174)。`ui-smoke`78/`e2e-mock`54/`provider-router`49/`ledger`16/`workstore`46/`objectstore`52/`userstore`45/`p1-tables`50/`api-registry`54/`session`41/`idempotency`27/`upload`27/`safety`59/`persistence`31/`ratelimit`33/`wxpay`10。⚠️`ui-smoke`/`e2e-mock`只写文件不写stdout，跑完必须Read。

## 部署 hum2.cn
Nginx静态dist+/api//audio/反代127.0.0.1:8787；前端同源零改动。⚠️PM2 fork+instances:1（cluster丢任务）。⚠️Nginx透传X-Real-IP/X-Forwarded-For。⚠️备案关键路径（支付回调/小程序域名强制已备案）。待办：ICP号页脚、WXPAY_NOTIFY_URL、.secrets进gitignore、www统一301。

## 后台（P1已落地 + S2 Admin UI ✅）
五表：users/userStore、works/workStore(PK userId+id)、assets/assetStore(key去重+reconcile)、ledger_entries/account/ledger(append-only,余额≡Σdelta,幂等键jobId)、orders/orderStore(整数分+outTradeNo幂等)。入口先resolveUserId；USER_MAX_DEVICES=3。⚠️absorbedRoot顺mergedInto链追溯；mergeUsers幂等；bindIdentity撞号返conflict。`createJob`支持外部jobId。对象存储objectStore.js:key=users/<userId>/<jobId>/<kind>.mp3，local/cos双驱动，未真接云。只存MP3192k；保留60天/标星永久；容量预警按日增速率(70%/85%)。API注册表apiRegistry.js:42路由自动发现+apiGate全局闸门+15条admin用ADMIN_TOKEN。
**S2 Admin UI（2026-09-26 落地）**：前端 `src/admin/`——`adminApi.ts`(封装全部/api/admin/*，X-Admin-Token头，令牌存localStorage)+`ui.tsx`(Panel/StatCard/Badge/Table/Button/Field/useApi)+`AdminApp.tsx`(深色侧边栏+令牌闸+子路由#/admin/*)+五页 `pages/{Overview,Users,Orders,Assets,Apis}.tsx`（总览/用户含合并+账本/订单财务含清理/资产运维含对账+音频清理/接口注册表含启停+同步）。`App.tsx` 加 `adminActive` 路由，脱离微信模拟器渲染；右下角低调「运营后台」入口。`tsc 0` / `vite build` 通过。⚠️**ADMIN_TOKEN 仍是单静态串（MVP简化）**，上线前应换带时效的运维账号体系。

## 上线前P0（S0已全部落地）
①无鉴权→S0自建HMAC令牌session.js，deviceId只换token不引JWT，AUTH_MODE=optional。②无幂等→S0 Idempotency-Key头+userId+key唯一约束，重放不二次扣费。③**`/api/v1/`版本前缀✅**：真实路由挂`/api/v1/*`（44条），旧`/api/*`由`server/apiVersion.js`的versionAlias中间件**内部重写**到v1（旧客户端零改动，单一实现不漂移）。⚠️别名必须在apiGate**之前**，否则停用v1对旧路径不生效。apiRegistry的guessGroup/guessAuth先stripVersion再分组；syncFromApp会移除「有v1对应项」的旧无版本内置条目（否则44条假失联+停用不一致）。已验证：停用`GET /api/v1/points`对`/api/v1/points`与`/api/points`**同时403**。前端api.ts/adminApi.ts统一走`API_VERSION_PREFIX='/api/v1'`。

## 架构总览 v1.0
分层端→Nginx→API/Worker/Provider→SQLite+对象存储→上游。协议Bearer+Idempotency-Key+两阶段multipart+`/api/v1/`前缀(✅已落地,旧/api/*别名并存)+errorCode+retryable+traceId。迁移顺序ledger→users→orders→works→assets，接口不变只换实现；新增sessions+costs。**先SQLite再拆worker**。运行时用SQLite当队列(原子UPDATE领任务)；日成本熔断DAILY_COST_LIMIT_CNY；上游只重试查询绝不重试提交。路线S0(✅)→S1(✅)→S2(✅)→S3。

## S1 数据地基（已完成，待 S1-6 回归）
**决策偏差**：架构文档定 better-sqlite3，本机改用**node:sqlite 内置模块**（Node22.22.2，DatabaseSync 同步API）——零依赖零编译，同步语义满足ledger同步接口硬约束，规避C盘满盘/缺build tools的原生编译风险。
- 基础设施：`store/db.js`(getDb/closeAll,WAL)+`account/ledger.js`(16/16,事务原子)+`userStore/orderStore/assetStore/workStore`(45/45/46/46,全SQLite)+`store/costStore.js`(recordCost/dailyCostFen/isOverDailyLimit/getDailyLimitFen/getCostStats/getDailyCostInfo)+`utils/logger.js`(JSON行,Error序列化,不记原文)+suno/mureka submitSong返回costFen。
- **埋点接入（S1-3）**：`pipeline.executePipeline` 在 analyzeAudio(Qwen-Omni)/expandLyrics(DeepSeek,含安全重写重试)/submitSong(用厂商costFen)/对齐时间戳(仅SUNO) 成功后 `recordCost`（带 jobId/userId/costFen/latencyMs）。单价常量 `TEXT_MODEL_COST_FEN=1`、`ALIGN_COST_FEN=1`，与 calc-economics 口径对齐。
- **日成本熔断（S1-4）**：`isOverDailyLimit()` 双闸门——`/api/generate` 在 `reserveGeneration` 之前（用户零额度损失）+ `executePipeline` 顶部（analyzeAudio 前，挡全部上游花钱动作）；达上限返 429 `DAILY_COST_LIMIT_EXCEEDED`，不影响查询/退款/下载。阈值 `DAILY_COST_LIMIT_CNY` 默认 200。
- **结构化日志（S1-5）**：`server.js`/`pipeline.js`/`costStore.js` 散落 `console.error/warn` 替换为 `logger.error/warn`（保留 console.log 启动横幅）；logger 支持多参 meta 且序列化 Error。
- **测试（S1-6）**：新增 `tools/test-coststore.mjs`（17/17）；零网络回归全绿（ledger16/p1-tables50/safety59/wxpay10/provider-router49/coststore17+其余）。`.env.example` 补第 16 段（DAILY_COST_LIMIT_CNY/COST_STORE_DIR/SQLITE_DIR）。

## 文档索引
PRD-全链路(v1.5)·上线决策备忘·经济可行性测算·微信支付接入与发票·部署手册·后台系统与运营中台设计·系统架构总览与小程序化设计·验收报告·suno-agent-api·备案材料/·验收截图/。
