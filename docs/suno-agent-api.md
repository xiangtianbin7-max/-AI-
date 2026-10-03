# SUNO 国内代理商接口备忘（open.suno.cn）

> 本文件是**实测核对过**的接口契约，供后续联调 / 换代理商时对照。
> 采集方式：抓取代理商文档站 `https://open.suno.cn/` 的前端 bundle 并与真实请求交叉验证。

## 基础信息

| 项 | 值 |
|---|---|
| Base URL | `https://open.suno.cn` |
| 鉴权 | `Authorization: Bearer <API_KEY>` |
| 余额接口 | `GET /api/v1/points/balance` （免费，用于确认 key 有效） |

## 1. 生成音乐（核心）

`POST /api/v1/music/generate`

**自定义歌词模式**（本项目用这个）：

```json
{
  "prompt": "阳光洒在肩上\n微风轻轻吹过脸庞\n[Chorus]\n这就是青春的模样",
  "tags": "pop, upbeat, chinese",
  "negative_tags": "",
  "mv": "chirp-hawk",
  "title": "青春的模样",
  "make_instrumental": false,
  "metadata": {
    "create_mode": "custom",
    "vocal_gender": "f",
    "control_sliders": {
      "style_weight": 0.87,
      "weirdness_constraint": 0.75,
      "audio_weight": 0.89
    },
    "can_control_sliders": ["style_weight", "weirdness_constraint", "audio_weight"]
  }
}
```

**灵感模式**：填 `gpt_description_prompt`，不填 `prompt`。

返回：

```json
{ "code": 200, "message": "success", "data": { "task_ids": ["139322960", "139322961"] } }
```

> ⚠️ **一次提交固定返回 2 个 task_id → 两首歌**，必须逐个查询。

### 模型版本 `mv`

| 值 | 含义 |
|---|---|
| `chirp-hawk` | V6 |
| `chirp-hawk-wild` | V6-wild |
| `chirp-goose` | V6-mini |
| 其他旧值 | 会自动定向到 V6 |

### `control_sliders` 与产品"旋钮"的对应关系

这组参数正好对应用户面板上的旋钮，是「随机模式 → 用户手动调节」的落点：

- `style_weight`：风格参考度
- `weirdness_constraint`：怪异约束度
- `audio_weight`：音频参考度（仅上传的音频做延长/翻唱时可用）

## 2. 查询任务

`GET /api/v1/music/task?id=xxx`

```json
{
  "code": 200,
  "data": {
    "status": "completed",
    "result": {
      "status": 3,
      "custom_id": "d9c52c33-c3f5-4d11-9cc0-5427058599f8",
      "fileInfo": {
        "mp3Url": "http://cn3.m4a.bmnmny.cn/xxx.m4a",
        "cosUrl": "https://cdn2.suno.ai/image_xxx.jpeg",
        "duration": 65.48,
        "mp4Url": ""
      },
      "proxy_url": "https://open.mxapi.org/api/v2/proxy/resource?url=...",
      "extend": "{...}"
    }
  }
}
```

- 外层 `status`：`pending` → `processing` → `completed` / `failed`
- `result.status`：`1` 排队 / `2` 生成中 / `3` 完成 / `4` 失败
- 建议轮询间隔 **3–5 秒**
- `result.custom_id` 是 Suno 歌曲唯一 ID，后续**延长 / 翻唱 / Remaster 都要它**

### 实测踩过的两个坑

1. **`fileInfo.mp3Url` 字段名与内容不符** —— 实测返回的是 `http://cn3.m4a.bmnmny.cn/xxx.**m4a**`，是 M4A 容器而非 MP3。
   代码里已按**文件头嗅探**真实格式决定后缀与 content-type（`server/utils/store.js` 的 `sniffAudio`）。
2. **音频链接有时效**（文档写明约 1 小时）—— 生成完成后必须**立刻转存**到自建存储，
   否则用户稍后点播放/下载就会 404。`server/pipeline.js` 在任务完成时自动下载到 `public/audio/`。

## 3. 其他可用接口（暂未接入）

| 接口 | 路径 | 用途 |
|---|---|---|
| 上传参考音频 | `POST /api/v1/music/upload` | 传音频 URL（必须公网可访问）→ 拿 `custom_id`，是「翻唱」的前置 |
| 翻唱 | `POST /api/v1/music/generate`（`task:"cover"` + `cover_clip_id`） | 用已有歌做 cover 二创 |
| 延长 | `POST /api/v1/music/generate`（`task:"extend"` + `continue_clip_id` + `continue_at`） | 从第 N 秒续写 |
| 获取整首歌 | `POST /api/v1/music/whole-song` | 把多段延长合并成完整歌曲 |
| Remaster | `POST /api/v1/music/upsample` | V5→`chirp-carp`，V4.5→`chirp-bass`，V4→`chirp-up` |
| 歌词时间戳 | `POST /api/v1/music/aligned-lyrics` | 逐词时间轴（做逐字歌词动画用） |
| 批量查询 | `GET /api/v1/music/tasks?ids=1,2,3` | 一次查多个任务 |
| 下载 WAV / MP3 / M4A | `GET /api/v1/music/download-*` | 下载 mp3/m4a 计费 ¥0.05/次，WAV 免费 |

> **翻唱接口对「AI cover 二创」场景价值很大**：上传参考音频拿 `custom_id` 后，
> 可直接走 cover 模式而不是纯文本生成，更接近用户已有的工作习惯。

## 4. 计费规则（从文档站 bundle 提取的官方价目表 + 实测验证）

### 4.1 计费口径

**按「次」计费，与歌曲时长、歌词字数、token 数全部无关。**
`/api/v1/music/generate` 一次调用固定消耗 36 积分、固定产出 2 首歌 —— 你写 30 秒的短歌，和写 5 分钟的长歌，价格一模一样。

### 4.2 官方价目表（单位：人民币）

| 接口 | 官方标价 | 代理商价 | 折合积分 |
|---|---|---|---|
| 生成音乐 `/api/v1/music/generate` | ¥1.00/次 | **¥0.36/次** | 36 |
| Remaster `/api/v1/music/upsample` | ¥1.00/次 | **¥0.36/次** | 36 |
| 生成音效 `/api/v1/music/sound` | — | ¥0.10/次 | 10 |
| 下载 WAV / MP3 / M4A（`/api/v2/music/download-*`） | ¥0.05/次 | ¥0.05/次 | 5 |
| 上传参考音频 `/api/v1/music/upload` | ¥0.10/次 | ¥0.01/次 | 1 |
| 获取整首歌 `/api/v1/music/whole-song` | ¥0.30/次 | ¥0.01/次 | 1 |
| 歌词时间戳 `/api/v1/music/aligned-lyrics` | ¥0.20/次 | ¥0.01/次 | 1 |
| 生成音乐视频 `/api/v1/music/video` | ¥0.10/次 | ¥0.01/次 | 1 |
| 裁剪 `/api/v1/music/crop`、变速 `/api/v1/music/speed` | ¥0.10/次 | ¥0.01/次 | 1 |
| 查询任务 / 批量查询 / 查询积分余额 | ¥0（免费） | ¥0（免费） | 0 |

**积分换算：1 积分 = ¥0.01**（与实测吻合：两首任务各返回 `points_cost: 18`，合计 36 积分 = ¥0.36）。
新用户注册赠送 60 积分 = ¥0.6。

### 4.3 ⚠️ 翻唱要加价（对「AI cover 二创」路线是硬成本）

`POST /api/v1/music/upload` 的参数 `copyrightAudio` 传 `true`（使用受版权保护的音频）时，**额外扣 15 积分**。
即一次翻唱 ≈ 36 + 15 = **51 积分 ≈ ¥0.51**。

### 4.4 实测记录

- 2026-09-22：账户 5060 → 5024 积分，一次生成（出 2 首）= 36 积分。
- 任务查询返回 `points_cost: 18`（单首），两首合计 36 —— 与标价严丝合缝。
- 任务返回里的 `coin` 字段（本次为 `9.000000`）是 SUNO 侧原样透传，文档未定义含义，**不要用它做成本估算**。

### 4.5 为什么 API 不比官网便宜（结论）

平台官网的「10 积分/次」是 **SUNO 官方 credits**，代理商的「36 积分」是**代理商自己发行的积分**，两者是不同货币：

| | 单位 | 单次生成 | 折合人民币 |
|---|---|---|---|
| 代理商 API | 36 代理商积分 | 2 首 | **¥0.36** |
| SUNO 官方（Pro 订阅摊销） | 10 credits | 2 首 | **≈¥0.29** |

实际差价约 **1.2 倍**（不是数字上看着的 3.6 倍）。差额买的是：无月费、按次付费、国内支付、免翻墙与账号风控。
代理商是拿 SUNO 账号做转售，边际成本固定在 SUNO 那一端，**没有「批量批发价」**，量大只能谈商务折扣。

### 4.6 省钱的真实抓手

1. **降低废品率** —— 一次固定出 2 首，只用 1 首就是 50% 白花。这是最大变量。
2. **改动走轻量接口** —— `extend` / `crop` / `speed` / `whole-song` 都是 ¥0.01/次，别整首重出。
3. **别按时长做定价假设** —— 时长不影响成本，按次收费，「短歌更便宜」不成立。
4. **翻唱按 ¥0.51/次 计入定价模型**。
5. 注：以上仅 SUNO 段成本。流水线里 Qwen-Omni（音频理解）与 DeepSeek（歌词扩写）走阿里云百炼、**按 token 另计**，不含在这 36 积分内。
