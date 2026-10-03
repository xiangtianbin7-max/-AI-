# 哼两句成歌（hengliangju）· 全量交付包

- **导出时间**：2026-10-03
- **项目定位**：H5 原型 → 微信小程序。主链路：录音 → Qwen-Omni 声音理解 → DeepSeek 写词 → SUNO/Mureka 出歌 → 短歌裁剪 → 播放/下载/分享/MV。
- **三端**：网页版（Vite + React）、微信小程序（原生）、运营后台（Admin UI）。

---

## 一、目录说明

| 目录 / 文件 | 内容 |
|---|---|
| `src/` | 网页版前端源码（React + TS）。含 `components/`（MVMakerModal、WeChatShareModal、WeChatPayModal、WorkstationHardware、AiGeneratedBadge 等）、`pages/`（Home / RecordReview / Generating / SongDetail / Works / Credits / ShareExport / Privacy）、`services/`、`admin/`（运营后台 UI） |
| `miniprogram/` | **微信小程序源码**（原生）。pages：index / generating / detail / works / mine / share / mv / privacy；含 `components/ai-badge`、`utils/` |
| `server/` + `server.js` | 后端（Express）。额度账本、内容安全、持久化、限流、对象存储、微信支付、Provider 路由等 |
| `tools/` | 全部测试与运维脚本。**14 套零网络回归**：ledger / p1-tables / safety / wxpay / provider-router / workstore / objectstore / userstore / api-registry / session / idempotency / upload / persistence / ratelimit / coststore；另含 `ui-smoke.mjs`、`e2e-mock.mjs`、`upload-miniprogram.mjs`、`calc-economics.mjs` 等 |
| `docs/` | **全部文档**：PRD 全链路、系统架构总览、经济可行性测算与定价、微信支付接入与发票、部署手册、后台系统设计、上线决策备忘、Suno Agent API、三端入口与上线清单、验收报告；含 `备案材料/`、`验收截图/` |
| `dist/` | 网页版**构建产物**（可部署到 Nginx）。可用 `npm run build` 重新生成 |
| `public/` | 静态素材（音频等），构建时拷入 `dist/` |
| `deploy/` | 部署相关材料（含 mp 业务域名校验文件 `mp-verify/`） |
| `data/` | 运行时数据（本地 JSON / SQLite 存储：accounts、ledger、orders、works、assets、jobs、uploads、costs…） |
| `test-assets/` | 测试夹具 |
| `assets/` | 项目资源（含 `.aistudio` 元数据） |
| `outputs/` | 产出物（`mv-feedback/`：MV 修复验收截图） |
| `_ref_orig/` | **原始设计参考稿**（最初的"复古工作站"版本全量源码：components / pages / services） |
| `_worklog/` | 项目决策日志（逐日工作记录 + 长期记忆 MEMORY.md） |
| `index.html` / `admin.html` | 网页版与后台入口 HTML |
| `package.json` / `package-lock.json` / `bun.lock` / `tsconfig.json` / `vite.config.ts` | 工程配置 |
| `.env.example` | **环境变量模板**（见下方"环境变量"） |

---

## 二、未包含内容（及原因）

| 排除项 | 原因 |
|---|---|
| `node_modules/` | 依赖（396 MB），`npm install` 可复原 |
| `.ui-smoke/` | 前端走查截图临时产物（64 MB） |
| `logs/`、各类 `.t-*` / `.build-*` / `.tsc-*` / `.mp-upload*.txt` 等 | 运行日志与临时输出 |
| **`.env`** | **含真实密钥，绝不外发** |
| **`private.wx04df92e7086e643c.key`** | **小程序上传私钥，绝不外发** |
| **`.ssh-deploy/`** | **服务器部署私钥，绝不外发** |
| `dist.tar.gz` / `hum2song-deploy.tar.gz` | 构建压缩包（可由 `dist/` 重新打包） |

> ⚠️ 本包内**不含任何密钥**。要跑起来，请按 `.env.example` 自行填写真实值。

---

## 三、如何运行

```bash
# 1) 安装依赖
npm install

# 2) 准备环境变量
cp .env.example .env      # 然后填入真实值（大模型/厂商/支付/数据库等）

# 3) 本地开发（网页版）
npm run dev               # Vite 开发服务器

# 4) 生产预览 / 构建
npm run build             # 产出 dist/
npm run preview           # 本地预览构建结果

# 5) 启动后端（默认 8787）
node server.js

# 6) 跑回归测试（零网络）
node tools/test-ledger.mjs
node tools/test-provider-router.mjs
# …其余同目录脚本

# 7) 上传小程序（需小程序上传私钥 + mp 后台 IP 白名单）
node tools/upload-miniprogram.mjs
```

---

## 四、环境变量

完整清单见 `.env.example`（分 16 段）。关键项：

- **出歌 Provider**：`SONG_PROVIDER`（SUNO / Mureka）、`SUNO_*`、`MUREKA_*`
- **模型**：`QWEN_*`（声音理解）、`DEEPSEEK_*`（写词）
- **鉴权**：`AUTH_MODE`、`SESSION_SECRET`
- **支付**：`WXPAY_*`（商户号 MCHID=1118352228、AppID=wx04df92e7086e643c）
- **限额**：`DAILY_COST_LIMIT_CNY`
- **存储**：`SQLITE_DIR`、对象存储驱动（local / cos）

---

## 五、合规要点（勿删）

- **AI 生成标注**：唯一事实源 `src/components/AiGeneratedBadge.tsx`（小程序同名单组件），禁硬编码。5 个落点：作品详情 / 库每条 / 分享 / MV 封面 / 导出封面图。
- **算法备案号**：千问 330110507206401230035（达摩院）、DeepSeek 110108970550101240011（深度求索）、Mureka 110108604314601240075（昆仑万维）。
- **iOS 虚拟支付红线**：iOS 端不渲染任何购买按钮与标价。
