// 端到端联调（mock 上游，不消耗真实积分）
//
// 覆盖 R9 / R10 / R11 三条决策的完整链路：
//   R9  时长靠「BPM → 词数预算」控住，且实际字数落在预算区间内
//   R10 短歌落点来自**歌词时间戳定位的副歌**（不再是 30% 比例启发式）
//   R11 WAV 只对短歌版开放：完整版 WAV 必须被 409 拒绝
//   并且完整歌 ~185s、本地自动裁短歌 60–90s、MP3/WAV/歌词三类下载可用
//
// 做法：本地 mock 冒充 Qwen / DeepSeek / SUNO / aligned-lyrics（只认环境变量指向的 base），
// 然后走真实的 server.js + pipeline.js（含 ffmpeg 转码、裁剪、落盘、嗅探）。
//
// 结果写入 .e2e-out.txt。

import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const log = [];
const nodeExe = process.execPath;
const ffmpegExe = path.join(root, 'node_modules/@ffmpeg-installer/win32-x64/ffmpeg.exe');

const FULL_SONG_SEC = 185; // 冒充 SUNO 产出的完整歌长度
const tmp = path.join(os.tmpdir(), 'heng-e2e-' + Date.now());
const storeDir = path.join(tmp, 'public/audio');
mkdirSync(storeDir, { recursive: true });

const out = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 0) mock 用的固定歌词（147 字，落在慢板档 100–150 预算内）----------
const MOCK_LYRICS = [
  '[Verse]', '月亮出来亮汪汪', '照在阿妹的窗台上', '风吹过竹林沙沙响',
  '[Chorus]', '晚风吹过山岗', '谁在轻声唱', '月亮落在水中央', '把你的名字照得发亮',
  '[Verse]', '山高水长路遥遥', '一盏灯照着归乡', '走过的路都开成花',
  '[Chorus]', '晚风吹过山岗', '谁在轻声唱', '月亮落在水中央', '把你的名字照得发亮',
  '[Bridge]', '若思念有回响', '就让它落在你肩上',
  '[Chorus]', '晚风吹过山岗', '谁在轻声唱', '月亮落在水中央', '把你的名字照得发亮',
  '[Outro]', '月亮出来亮汪汪',
].join('\n');

/** 独立实现的「逐词时间戳」：不借助被测代码，避免自证 */
function buildMockAlignment(lyrics, total) {
  const body = lyrics.split(/\r?\n/).filter((l) => !/^\s*\[[^\]]*\]\s*$/.test(l)).join('');
  const chars = [...body].filter((c) => /[\p{Script=Han}\p{L}\p{N}]/u.test(c));
  const step = 2;
  const list = [];
  for (let i = 0; i < chars.length; i += step) {
    const word = chars.slice(i, i + step).join('');
    list.push({
      word,
      start_s: r2((i / chars.length) * total),
      end_s: r2(((i + word.length) / chars.length) * total),
    });
  }
  return list;
}
const r2 = (n) => Math.round(n * 100) / 100;
const MOCK_ALIGNMENT = buildMockAlignment(MOCK_LYRICS, FULL_SONG_SEC);

// ---------- 1) ffmpeg 造：6s webm（当用户录音）+ 185s wav（当 SUNO 产出） ----------
const webmPath = path.join(tmp, 'hum.webm');
const wavPath = path.join(tmp, 'sample.wav');
try {
  execFileSync(ffmpegExe, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-c:a', 'libopus', webmPath], { stdio: 'ignore' });
  execFileSync(ffmpegExe, ['-y', '-f', 'lavfi', '-i', `sine=frequency=330:duration=${FULL_SONG_SEC}`, '-ac', '1', '-ar', '16000', wavPath], { stdio: 'ignore' });
  log.push(`[setup] webm=${readFileSync(webmPath).length}B  wav=${readFileSync(wavPath).length}B (${FULL_SONG_SEC}s)`);
} catch (e) {
  log.push('[setup] ffmpeg 造音频失败: ' + e.message);
}

const wavBuf = readFileSync(wavPath);
const webmBase64 = readFileSync(webmPath).toString('base64');
log.push(`[setup] mock 歌词 ${MOCK_LYRICS.replace(/\[[^\]]+\]|\s/g, '').length} 字，alignment ${MOCK_ALIGNMENT.length} 条`);

// ---------- 2) mock 上游 ----------
const queryCount = new Map();
let alignCalls = 0;
let alignLastBody = null;
let server;

// ---- 内容安全场景开关（默认走干净路径，测试里再逐个切换）----
let sunoSubmitCalls = 0; // 出歌提交次数：用来证明「输入被拦时代理商一次都没被调用」
let qwenAsr = '月亮出来亮汪汪'; // 换成违规文本即可触发输入侧拦截
let lyricMode = 'clean'; // clean | blocked_once | blocked_always
let lyricCalls = 0;
// 含「色情」「网赌」两处命中词，用于验证输出侧歌词检测
const BLOCKED_LYRICS = '[Verse]\n一起看色情内容\n灯光都暗下来\n[Chorus]\n加入我们的网赌平台\n钱会自己找上门';
server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const send = (obj, code = 200) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
  };
  const readBody = (cb) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => cb(raw));
  };

  if (req.method === 'POST' && u.pathname === '/qwen/chat/completions') {
    return send({ choices: [{ message: { content: JSON.stringify({
      audioType: 'human_voice', language: 'zh',
      voiceDesc: '女声，略带沙哑的烟嗓',
      rhythmDesc: '平缓推进，像潮水一样起伏',
      asrText: qwenAsr,
    }) } }] });
  }
  if (req.method === 'POST' && u.pathname === '/deepseek/chat/completions') {
    return readBody((raw) => {
      lastLyricPrompt = raw;
      lyricCalls++;
      // 输出侧检测用例：第一次给违规歌词，看流水线是否自动重写
      if (lyricMode === 'blocked_always' || (lyricMode === 'blocked_once' && lyricCalls === 1)) {
        return send({ choices: [{ message: { content: BLOCKED_LYRICS } }] });
      }
      send({ choices: [{ message: { content: MOCK_LYRICS } }] });
    });
  }
  if (req.method === 'POST' && u.pathname === '/suno/api/v1/music/generate') {
    sunoSubmitCalls++;
    return readBody(() => send({ code: 200, data: { task_ids: ['mock_a', 'mock_b'] } }));
  }
  // ---- R10：歌词时间戳 ----
  if (req.method === 'POST' && u.pathname === '/suno/api/v1/music/aligned-lyrics') {
    return readBody((raw) => {
      let b = {};
      try { b = JSON.parse(raw); } catch { /* ignore */ }
      alignCalls++;
      alignLastBody = {
        hasLyrics: Boolean(b.lyrics),
        lyricsLen: String(b.lyrics || '').length,
        hasTags: /\[[^\]]+\]/.test(String(b.lyrics || '')),
        sunoId: b.suno_id || '',
      };
      if (!b.lyrics || !b.suno_id) return send({ code: 400, message: '需要 lyrics 与 suno_id' }, 400);
      log.push(`[mock] aligned-lyrics ← lyrics=${alignLastBody.lyricsLen}字 suno_id=${b.suno_id} 含标签=${alignLastBody.hasTags}`);
      return send({ code: 200, data: { task_id: 'align_' + b.suno_id, status: 'pending' } });
    });
  }
  if (req.method === 'GET' && u.pathname === '/suno/api/v1/music/task') {
    const id = u.searchParams.get('id') || 'x';
    const n = (queryCount.get(id) || 0) + 1;
    queryCount.set(id, n);

    // 时间戳任务：第一次 processing，第二次 completed 且 extend 里带 alignment
    if (id.startsWith('align_')) {
      if (n < 2) return send({ code: 200, data: { status: 'processing', result: { status: 2 } } });
      return send({ code: 200, data: {
        status: 'completed',
        result: { status: 3, extend: JSON.stringify({ alignment: MOCK_ALIGNMENT }) },
      } });
    }

    if (n < 2) return send({ code: 200, data: { status: 'processing', result: { status: 2 } } });
    const origin = `http://127.0.0.1:${server.address().port}`;
    return send({ code: 200, data: {
      status: 'completed',
      result: {
        status: 3,
        custom_id: 'cid_' + id,
        title: '月亮出来亮汪汪',
        proxy_url: `${origin}/audio/sample.wav`,
        fileInfo: { mp3Url: `${origin}/audio/sample.wav`, cosUrl: `${origin}/cover.jpg`, duration: FULL_SONG_SEC },
      },
    } });
  }
  if (req.method === 'GET' && u.pathname === '/audio/sample.wav') {
    res.writeHead(200, { 'Content-Type': 'audio/wav' });
    return res.end(wavBuf);
  }
  if (req.method === 'GET' && u.pathname === '/cover.jpg') {
    res.writeHead(200, { 'Content-Type': 'image/jpeg' });
    return res.end(Buffer.alloc(2048, 7));
  }
  send({ error: 'not found', path: u.pathname }, 404);
});
let lastLyricPrompt = null;

const port = await new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const M = `http://127.0.0.1:${port}`;
log.push(`[mock] listening ${M}`);

// ---------- 3) 指向 mock，转存落到临时目录 ----------
process.env.QWEN_BASE_URL = `${M}/qwen`;
process.env.QWEN_API_KEY = 'mock';
process.env.DEEPSEEK_BASE_URL = `${M}/deepseek`;
process.env.DEEPSEEK_API_KEY = 'mock';
process.env.SUNO_AGENT_BASE_URL = `${M}/suno`;
process.env.SUNO_AGENT_API_KEY = 'mock';
process.env.AUDIO_STORE_DIR = storeDir;
process.env.SUNO_ALIGN_LYRICS = '1';
// R2：任务落盘也隔离到临时目录 —— 否则会读到/污染仓库里 data/jobs 的真实任务，
//     测试就不再是「干净起步」，恢复日志也会混进无关任务。
// ⚠️ 必须先清干净再设目录：任务落盘是「跨进程共享的真实状态」，
//    上一轮跑完的 200+ 条任务会留在这里，下一轮启动时被 restoreJobs 全部复活 ——
//    worker 一睁眼就去领早已不存在的任务，本轮真正的用例反而抢不到执行权，
//    表现就是同一套代码时好时坏（实测：不清理时 external 模式 26/54，清理后 54/54）。
//    这正是「每次测试都要从干净状态起步」的意义，不是洁癖。
try { rmSync(path.join(root, '.e2e-tmp'), { recursive: true, force: true }); } catch {}
process.env.JOB_STORE_DIR = path.join(root, '.e2e-tmp', 'jobs');
// S3：任务队列（SQLite）同样要隔离 —— 否则每次跑都会继承上一次遗留的队列行，
//     worker 醒来先去领一串早就不存在的任务（能自愈，但会污染 health 里的队列统计）。
process.env.QUEUE_STORE_DIR = path.join(root, '.e2e-tmp', 'queue');
// P0 · 服务端额度账本：隔离到临时目录，并放宽试用额度。
//     功能场景会反复调 /api/generate，默认 1 次试用会在第 2 次就 402 ——
//     额度本身由 tools/test-ledger.mjs 专项验证，这里只保证功能场景不被额度挡住。
process.env.ACCOUNT_STORE_DIR = path.join(root, '.e2e-tmp', 'accounts');
process.env.ACCOUNT_TRIAL_GRANT = '1000';
// R3：风控参数 —— 本用例会**反复**调用 /api/generate 验证不同安全分支，
//     默认 3 次/分会把后续场景误判成「提交失败」（这正是限流在起作用）。
//     所以把速率阈值放宽，改用**聚合型风险**阈值来验证风控链路：
//     同一 IP 下出现 3 个不同设备号即触发 RISK_ANOMALY —— 确定性好，且不影响上面的功能场景
//     （功能场景不传 deviceId，走 IP 兜底键，不参与设备去重统计）。
process.env.RISK_DEVICE_PER_MIN = '200';
process.env.RISK_DEVICE_PER_DAY = '1000';
process.env.RISK_IP_PER_MIN = '400';
process.env.RISK_IP_PER_DAY = '2000';
process.env.RISK_ANOMALY_WARN_DEVICES = '2';
process.env.RISK_ANOMALY_BLOCK_DEVICES = '3';

// ---------- 4) 起真实后端 ----------
// S3：默认 inline（worker 跑在 API 进程内）。设 E2E_WORKER_MODE=external 时改为
//     「API 进程 + 独立 worker 进程」两进程形态 —— 验的是同一件事：
//     任务能不能在不相干的两个进程之间，靠 SQLite 队列 + 落盘状态协同完成。
const WORKER_EXTERNAL = String(process.env.E2E_WORKER_MODE || 'inline').trim().toLowerCase() === 'external';
const srvEnv = { ...process.env, PORT: '8799' };
if (WORKER_EXTERNAL) srvEnv.WORKER_MODE = 'external';

const srv = spawn(nodeExe, ['server.js'], { cwd: root, env: srvEnv });
srv.stdout.on('data', (d) => log.push('[srv] ' + d.toString().trim()));
srv.stderr.on('data', (d) => log.push('[srv-err] ' + d.toString().trim()));

const workerProc = WORKER_EXTERNAL
  ? spawn(nodeExe, ['server/worker.js'], { cwd: root, env: { ...process.env, PORT: '8799' } })
  : null;
if (workerProc) {
  workerProc.stdout.on('data', (d) => log.push('[wk] ' + d.toString().trim()));
  workerProc.stderr.on('data', (d) => log.push('[wk-err] ' + d.toString().trim()));
  log.push('[setup] WORKER_MODE=external：流水线由独立 worker 进程承担');
}

async function jsonFetch(url, opts) {
  const r = await fetch(url, opts);
  const t = await r.text();
  let body; try { body = JSON.parse(t); } catch { body = t; }
  return { status: r.status, body, headers: r.headers };
}

function fileHead(p, n = 4) {
  return readFileSync(p).slice(0, n).toString('latin1').replace(/[^\x20-\x7e]/g, '.');
}
function fileSize(p) { return statSync(p).size; }

/**
 * 递归列出目录下所有文件（相对路径）。
 * ⚠️ 对象存储改成 `users/<userId>/<jobId>/<kind>.mp3` 的嵌套 key 后，音频目录里会出现子目录，
 *    直接 readdirSync 会拿到目录再被 readFileSync 读成 EISDIR —— 整个报告在那一步就崩了，
 *    后面的下载矩阵一条都不会跑（而脚本当时还退出 0，是个被掩盖的失败）。
 */
function listFilesRecursive(dir, base = dir) {
  const acc = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) acc.push(...listFilesRecursive(p, base));
    else acc.push(path.relative(base, p));
  }
  return acc;
}

const downloads = {};
let healthBody = null;
/** 断言失败或中途崩溃都置为 true —— 退出码必须如实反映 */
let hardFail = false;

/**
 * 跑一次完整生成，返回终态 job（含 rejected）。
 * 内容安全用例靠它反复跑，并配合 qwenAsr / lyricMode 切换 mock 行为。
 */
async function runScenario(knobs = { style: 'folk', durationSec: 180 }) {
  const gen = await jsonFetch('http://127.0.0.1:8799/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audio: webmBase64, mimeType: 'audio/webm', knobs }),
  });
  const id = gen.body?.jobId;
  if (!id) return { status: 'no-job', error: JSON.stringify(gen.body) };
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const r = await jsonFetch(`http://127.0.0.1:8799/api/task/${id}`);
    const j = r.body;
    if (j.status === 'success' || j.status === 'failed' || j.status === 'rejected') return j;
  }
  return { status: 'timeout' };
}

async function main() {
  for (let i = 0; i < 20; i++) {
    await sleep(400);
    const h = await jsonFetch('http://127.0.0.1:8799/api/health').catch(() => null);
    if (h?.status === 200) {
      healthBody = h.body;
      log.push('[health] ' + JSON.stringify(h.body.duration));
      break;
    }
  }

  // ---- 生成：显式请求 180s 完整歌，风格 folk（→ 慢板档）----
  const gen = await jsonFetch('http://127.0.0.1:8799/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audio: webmBase64, mimeType: 'audio/webm', knobs: { style: 'folk', durationSec: 180 } }),
  });
  out.push('POST /api/generate -> ' + gen.status + ' ' + JSON.stringify(gen.body));
  const jobId = gen.body?.jobId;
  if (!jobId) throw new Error('no jobId');

  let job = null;
  for (let i = 0; i < 90; i++) {
    await sleep(800);
    const r = await jsonFetch(`http://127.0.0.1:8799/api/task/${jobId}`);
    job = r.body;
    if (job.status === 'success' || job.status === 'failed' || job.status === 'rejected') break;
  }

  out.push('');
  out.push('=== R9 时长控制 ===');
  out.push(JSON.stringify({
    targetDurationSec: job?.targetDurationSec,
    tempo: job?.tempo,
    lyricBrief: job?.lyricBrief,
    lyricsStats: job?.lyricsStats,
  }, null, 2));

  /**
   * ⚠️ 两首歌由 pipeline **并发**产出（Promise.all，见 server/pipeline.js），
   * 所以索引 0 未必是「已落盘 + 带短歌」的那首 —— 直接断言 songs[0] 会随并发
   * 完成顺序随机变红（另一首只有远端 URL、没有短歌，下载会 500 / 409）。
   * 这里挑**实际带短歌**的那首，让 R10/R11 断言稳定：
   * 我们要测的是「短歌能力」，不是并发完成顺序。
   */
  const songIndex = Math.max(0, (job?.songs || []).findIndex((s) => s?.short?.audioUrl));

  out.push('');
  out.push(`=== R10 短歌落点 ===   (songIndex=${songIndex})`);
  out.push(JSON.stringify({
    alignCalls,
    alignRequest: alignLastBody,
    chorusAnchor: job?.songs?.[songIndex]?.chorusAnchor,
    short: job?.songs?.[songIndex]?.short
      ? {
          startSec: job.songs[songIndex].short.startSec,
          durationSec: job.songs[songIndex].short.durationSec,
          anchor: job.songs[songIndex].short.anchor,
          anchorChorusIndex: job.songs[songIndex].short.anchorChorusIndex,
          chorusStarts: job.songs[songIndex].short.chorusStarts,
          audioUrl: job.songs[songIndex].short.audioUrl,
          mp3Url: job.songs[songIndex].short.mp3Url,
        }
      : null,
  }, null, 2));

  out.push('');
  out.push('=== FINAL JOB ===');
  out.push(JSON.stringify({
    status: job?.status,
    error: job?.error,
    stage: job?.stage,
    transcoded: job?.transcoded,
    lyricsSections: (String(job?.lyrics || '').match(/\[(Verse|Chorus|Bridge|Outro)\]/g) || []).length,
    songs: (job?.songs || []).map((s) => ({
      taskId: s.taskId, status: s.status,
      fullDuration: s.duration,
      audioUrl: s.audioUrl, mp3Url: s.mp3Url,
      shortAnchor: s.short?.anchor, shortStart: s.short?.startSec, shortDuration: s.short?.durationSec,
    })),
  }, null, 2));

  // ---- 落盘文件 ----
  out.push('');
  out.push('=== FILES (derived) ===');
  const files = existsSync(storeDir) ? listFilesRecursive(storeDir).sort() : [];
  for (const f of files) {
    const p = path.join(storeDir, f);
    out.push(`  ${f}  ${fileSize(p)}B  head=${fileHead(p, 4)}`);
  }

  // ---- 下载矩阵（R11 重点）----
  out.push('');
  out.push('=== DOWNLOADS ===');
  const cases = [
    // ⚠️ 用 songIndex 而不是写死 0：两首歌并发产出，只有实际带短歌的那首才该 200
    ['full mp3', `http://127.0.0.1:8799/api/download/${jobId}/${songIndex}?kind=audio&variant=full&format=mp3`, 200],
    ['full wav', `http://127.0.0.1:8799/api/download/${jobId}/${songIndex}?kind=audio&variant=full&format=wav`, 409],
    ['short mp3', `http://127.0.0.1:8799/api/download/${jobId}/${songIndex}?kind=audio&variant=short&format=mp3`, 200],
    ['short wav', `http://127.0.0.1:8799/api/download/${jobId}/${songIndex}?kind=audio&variant=short&format=wav`, 200],
    ['lyrics', `http://127.0.0.1:8799/api/download/${jobId}/${songIndex}?kind=lyrics`, 200],
  ];
  for (const [label, url, expect] of cases) {
    const r = await jsonFetch(url);
    const len = typeof r.body === 'string' ? r.body.length : JSON.stringify(r.body).length;
    const cd = r.headers.get('content-disposition') || '';
    const wavBytes = label === 'short wav' && typeof r.body === 'string' ? r.body.length : 0;
    downloads[label] = { status: r.status, ct: r.headers.get('content-type'), len };
    out.push(`${label.padEnd(10)} -> ${r.status} (期望 ${expect}) ${r.headers.get('content-type')} ${len}B  cd=${decodeURIComponent(cd)}`);
    if (label === 'full wav') out.push('   ↑ 拒绝原因: ' + JSON.stringify(r.body));
    if (label === 'short wav') out.push(`   ↑ 短歌 WAV ≈ ${(wavBytes / 1048576).toFixed(2)} MB（mock 源是 16kHz 单声道所以偏小；44.1kHz 立体声的实际量级：短歌约 14MB / 整曲约 33MB）`);
    if (label === 'lyrics') out.push('   lyrics head: ' + String(r.body).slice(0, 40).replace(/\n/g, ' / '));
  }

  // ---- 内容安全：输入 / 输出双向检测的端到端用例 ----
  out.push('');
  out.push('=== SAFETY (双向内容安全检测) ===');

  // A) 输入侧命中：ASR 文本违规 → 必须在写词之前就被拦掉
  const sunoBefore = sunoSubmitCalls;
  qwenAsr = '出售枪支弹药，私聊我';
  const jobInputBlocked = await runScenario();
  const okInputBlocked = jobInputBlocked?.status === 'rejected' && jobInputBlocked?.errorCode === 'INPUT_TEXT_BLOCKED';
  // ★ 成本断言：拦在写词之前 → 代理商那 ¥0.36 一次都没花
  const noSpendOnInputBlock = sunoSubmitCalls === sunoBefore;
  out.push(`A) 输入侧命中 → status=${jobInputBlocked?.status} code=${jobInputBlocked?.errorCode} 分类=${JSON.stringify(jobInputBlocked?.safety?.categories)}`);
  out.push(`   ↑ 拦在出歌之前：submitSong 调用 ${sunoBefore} → ${sunoSubmitCalls}（未增加 = 零消费）`);

  // B) 输出侧命中一次 → 应自动避开命中词重写一次并成功
  qwenAsr = '月亮出来亮汪汪';
  lyricCalls = 0;
  lyricMode = 'blocked_once';
  const jobOutRetried = await runScenario();
  const retryPromptHasGuard = String(lastLyricPrompt || '').includes('安全合规');
  lyricMode = 'clean';
  const okOutRetried =
    jobOutRetried?.status === 'success' &&
    jobOutRetried?.safety?.retried === true &&
    jobOutRetried?.safety?.retryPassed === true;
  out.push(`B) 输出侧命中一次 → status=${jobOutRetried?.status} retried=${jobOutRetried?.safety?.retried} retryPassed=${jobOutRetried?.safety?.retryPassed}`);
  out.push(`   ↑ 重写提示词是否带安全约束：${retryPromptHasGuard}`);

  // C) 输出侧两次都命中 → 拒绝
  qwenAsr = '月亮出来亮汪汪';
  lyricCalls = 0;
  lyricMode = 'blocked_always';
  const jobOutBlocked = await runScenario();
  lyricMode = 'clean';
  const okOutBlocked = jobOutBlocked?.status === 'rejected' && jobOutBlocked?.errorCode === 'OUTPUT_LYRICS_BLOCKED';
  out.push(`C) 输出侧两次命中 → status=${jobOutBlocked?.status} code=${jobOutBlocked?.errorCode}`);

  // D) 举报受理 + 文本预检 + 审计留痕
  const rep = await jsonFetch('http://127.0.0.1:8799/api/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workId: 'work_e2e', reason: '色情低俗', detail: 'e2e 用例', userId: 'u_e2e' }),
  });
  const chkBad = await jsonFetch('http://127.0.0.1:8799/api/safety/check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '加入我们的网赌平台' }),
  });
  const chkGood = await jsonFetch('http://127.0.0.1:8799/api/safety/check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '海风吹过八月的窗' }),
  });
  const audit = await jsonFetch('http://127.0.0.1:8799/api/safety/audit?limit=50');
  out.push(
    `D) 举报 ${rep.status} 单号=${rep.body?.ticketId} / 预检(违规)=${chkBad.body?.action} 预检(正常)=${chkGood.body?.action} / 审计条数=${(audit.body?.audit || []).length}`
  );

  // ---- R3：风控限流（聚合型风险：同一 IP 下冒出多个不同设备号）----
  out.push('');
  out.push('=== RISK (R3 风控限流) ===');
  // 阈值见脚本开头的 RISK_ANOMALY_* 环境变量：warn=2 / block=3 个不同设备
  const riskCalls = [];
  for (let i = 1; i <= 3; i++) {
    const r = await jsonFetch('http://127.0.0.1:8799/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        audio: webmBase64,
        mimeType: 'audio/webm',
        deviceId: `e2e_fleet_${i}`, // 每个设备号都"很规矩"，只有按 IP 聚合才看得出问题
        knobs: { style: 'folk', durationSec: 180 },
      }),
    });
    riskCalls.push({ i, status: r.status, code: r.body?.errorCode, retryAfter: r.headers.get('retry-after') });
  }
  out.push(`  同 IP 连换 3 个设备号 → ${riskCalls.map((c) => `#${c.i}=${c.status}${c.code ? ':' + c.code : ''}`).join('  ')}`);
  out.push(`  第 3 个被拒的 Retry-After=${riskCalls[2]?.retryAfter ?? '-'}（拒绝发生在上游调用之前 = 零消费）`);

  // 风控留痕要能查到（排查刷量用）
  const riskLog = await jsonFetch('http://127.0.0.1:8799/api/risk/log?limit=20');
  out.push(`  风控留痕 ${Array.isArray(riskLog.body?.events) ? riskLog.body.events.length : 0} 条`);

  // ---- S0：会话令牌 / 幂等键 / 两阶段上传 ----
  // ⚠️ 必须放在 R3 风控用例**之后**：S0 会真的打一次 /api/generate，
  //    而 R3 是按「同 IP 下的不同设备号去重数」判定的，多一个设备就会让上面那条断言错位。
  out.push('');
  out.push('=== S0 (session / idempotency / upload) ===');
  const s0 = 'http://127.0.0.1:8799';
  // checks 在报告末尾才声明（TDZ），这里先攒着，最后并入
  const s0Res = {};
  const sess = await jsonFetch(`${s0}/api/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId: 'e2e_s0_device' }),
  });
  const s0token = sess.body?.token || '';
  // 给 S0 一个**独立的来源 IP**：上面的 R3 用例已经把 127.0.0.1 判成异常并封了，
  // 沿用同一个 IP 会让 S0 的生成请求直接吃 429。clientIp() 认 X-Forwarded-For，正好用来隔离。
  const S0_IP = '198.51.100.7';
  out.push(`POST /api/session -> ${sess.status} token=${String(s0token).slice(0, 20)}…`);
  s0Res['S0 会话令牌签发成功'] = sess.status === 200 && s0token.length > 20;

  // 只用令牌、不传 deviceId —— 证明身份不再依赖 URL 里那个可以随手改的字符串
  const worksByToken = await jsonFetch(`${s0}/api/works`, { headers: { Authorization: `Bearer ${s0token}` } });
  out.push(`GET /api/works（仅令牌）-> ${worksByToken.status}`);
  s0Res['S0 令牌即可访问作品库'] = worksByToken.status === 200;

  // 两阶段上传：原始字节而非 base64（省 33% 上行）
  const up = await fetch(`${s0}/api/upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'audio/webm', Authorization: `Bearer ${s0token}`, 'X-Forwarded-For': S0_IP },
    body: readFileSync(webmPath),
  });
  const upBody = await up.json().catch(() => ({}));
  out.push(`POST /api/upload -> ${up.status} ${JSON.stringify(upBody).slice(0, 90)}`);
  s0Res['S0 两阶段上传拿到 audioId'] = up.status === 201 && typeof upBody?.audioId === 'string';

  // 幂等：同一把钥匙提交两次，必须拿到同一个 jobId —— 不会开出第二单，不会二次扣费
  const idemKey = `e2e_idem_${Date.now()}`;
  const idemBody = JSON.stringify({ audioId: upBody?.audioId, mimeType: 'audio/webm', knobs: {} });
  const idemHeaders = {
    'Content-Type': 'application/json',
    'Idempotency-Key': idemKey,
    Authorization: `Bearer ${s0token}`,
    'X-Forwarded-For': S0_IP,
  };
  const g1 = await jsonFetch(`${s0}/api/generate`, { method: 'POST', headers: idemHeaders, body: idemBody });
  const g2 = await jsonFetch(`${s0}/api/generate`, { method: 'POST', headers: idemHeaders, body: idemBody });
  out.push(`幂等提交 1 -> ${g1.status} jobId=${g1.body?.jobId}`);
  out.push(`幂等提交 2 -> ${g2.status} jobId=${g2.body?.jobId} replayed=${g2.body?.replayed}`);
  s0Res['S0 同幂等键不重复出单'] = g1.status === 202 && g2.status === 202 && !!g1.body?.jobId && g2.body?.jobId === g1.body?.jobId;
  s0Res['S0 重放响应带 replayed 标记'] = g2.body?.replayed === true;

  // ---- R2：任务持久化（health 要如实暴露落盘状态与重启恢复结果）----
  const persist = healthBody?.persistence || {};
  out.push('');
  out.push(
    `=== PERSIST (R2 任务持久化) ===  dir=${persist.dir} 内存=${persist.inMemory} 活跃=${persist.active} 原子写=${persist.atomicWrite} 保留=${persist.retentionDays}天`
  );

  // ---- 断言 ----
  const song = job?.songs?.[songIndex] || {};
  const short = song.short || {};
  const stats = job?.lyricsStats || {};
  const ratioStart = Math.round(FULL_SONG_SEC * 0.3); // 旧的比例启发式落点（56s）

  const checks = {
    ...s0Res,
    '生成成功': job?.status === 'success',
    '完整歌时长≈185s': Math.abs((song.duration || 0) - FULL_SONG_SEC) <= 2,

    // R9
    'R9 语速档位=慢板 folk': job?.tempo?.tier === 'slow',
    'R9 词数预算 100–150 字': stats.budget?.min === 100 && stats.budget?.max === 150,
    'R9 实际字数落在预算内': stats.inBudget === true,
    'R9 字数区间被写进提示词': /100–150 字/.test(String(lastLyricPrompt || '')),

    // R10
    'R10 调用了歌词时间戳接口': alignCalls >= 1,
    'R10 时间戳请求带 lyrics+suno_id': Boolean(alignLastBody?.hasLyrics && alignLastBody?.sunoId),
    'R10 时间戳请求已剥离段落标签': alignLastBody?.hasTags === false,
    'R10 副歌定位成功': song.chorusAnchor?.ok === true,
    'R10 落点来自副歌(anchor=chorus)': short.anchor === 'chorus',
    'R10 落点不同于比例启发式': short.startSec !== ratioStart,
    'R10 落点在首个副歌附近(≈29s)': Math.abs((short.startSec || 0) - 29) <= 4,
    'R10 短歌时长在 60–90s': short.durationSec >= 60 && short.durationSec <= 90,
    'R10 短歌 + 起点不越界': (short.startSec + short.durationSec) <= FULL_SONG_SEC,
    'R10 短歌有播放文件(m4a)': Boolean(short.audioUrl),
    'R10 短歌有下载文件(mp3)': Boolean(short.mp3Url),

    // R11
    'R11 完整版 MP3 可下载 200': downloads['full mp3']?.status === 200,
    'R11 完整版 WAV 被拒 409': downloads['full wav']?.status === 409,
    'R11 短歌版 WAV 可下载 200': downloads['short wav']?.status === 200,
    'R11 短歌版 MP3 可下载 200': downloads['short mp3']?.status === 200,
    'R11 歌词可下载 200': downloads['lyrics']?.status === 200,

    // 内容安全 · 输入 / 输出双向检测
    'S1 health 暴露内容安全策略': Boolean(healthBody?.safety?.provider),
    'S2 声明的策略含「双向检测」': String(healthBody?.safety?.policy || '').includes('双向检测'),
    'S3 输入侧命中 → 拒绝 INPUT_TEXT_BLOCKED': okInputBlocked,
    'S4 输入侧被拦 → 未产生任何出歌消费': noSpendOnInputBlock,
    'S5 输出侧命中一次 → 自动重写后成功': okOutRetried,
    'S6 重写提示词带安全约束': retryPromptHasGuard,
    'S7 输出侧两次命中 → 拒绝 OUTPUT_LYRICS_BLOCKED': okOutBlocked,
    'S8 举报受理 201 + 受理单号': rep.status === 201 && String(rep.body?.ticketId || '').startsWith('rp_'),
    'S9 文本预检：违规文案被拦': chkBad.body?.action === 'block',
    'S10 文本预检：正常文案放行': chkGood.body?.action === 'pass',
    'S11 审计留痕可查': Array.isArray(audit.body?.audit) && audit.body.audit.length > 0,
    'S12 成功任务 moderationStatus=approved': job?.moderationStatus === 'approved',
    'R11 短歌 WAV 体积 < 20MB': (downloads['short wav']?.len || 0) < 20 * 1048576,

    // R3 · 风控限流
    'R3-1 health 暴露风控参数': typeof healthBody?.risk?.config?.devicePerMin === 'number',
    'R3-2 同 IP 前 2 个设备号放行': riskCalls[0]?.status === 202 && riskCalls[1]?.status === 202,
    'R3-3 同 IP 第 3 个设备号被拒 429': riskCalls[2]?.status === 429,
    'R3-4 拒绝码为 RISK_ANOMALY': riskCalls[2]?.code === 'RISK_ANOMALY',
    'R3-5 拒绝带 Retry-After': Number(riskCalls[2]?.retryAfter) > 0,
    'R3-6 风控留痕可查': Array.isArray(riskLog.body?.events) && riskLog.body.events.length > 0,

    // R2 · 任务持久化
    'R2-1 health 暴露持久化开关': persist.enabled === true,
    'R2-2 落盘目录已配置': Boolean(persist.dir),
    'R2-3 原子写已启用': persist.atomicWrite === true,
    'R2-4 保留策略已声明': Number(persist.retentionDays) > 0,
    'R2-5 重启恢复语义已声明': /taskId/.test(String(persist.resumeOnRestart || '')),

    '歌词含完整段落(≥4段)': (String(job?.lyrics || '').match(/\[(Verse|Chorus|Bridge|Outro)\]/g) || []).length >= 4,
    '落盘含短歌文件': files.some((f) => f.includes('.short-')),
    '落盘含完整版 MP3': files.some((f) => /\.mp3$/.test(f) && !f.includes('.short-')),
  };

  out.push('');
  out.push('=== CHECKS ===');
  let allOk = true;
  for (const [k, v] of Object.entries(checks)) {
    out.push(`  ${v ? 'PASS' : 'FAIL'}  ${k}`);
    if (!v) allOk = false;
  }
  const passed = Object.values(checks).filter(Boolean).length;
  out.push('');
  out.push(`RESULT ${allOk ? 'ALL PASS' : 'HAS FAILURES'}  (${passed}/${Object.keys(checks).length})`);
  if (!allOk) hardFail = true;
}

try {
  await main();
} catch (e) {
  // ⚠️ 崩溃也必须让退出码非 0：否则「报告写到一半就炸了」看起来和「全绿」一样
  hardFail = true;
  out.push('ERROR: ' + (e?.stack || e?.message || e));
} finally {
  srv.kill();
  // worker 让它优雅收尾（放回在手租约），兜底强杀
  if (workerProc) {
    try { workerProc.kill('SIGTERM'); } catch {}
    setTimeout(() => { try { workerProc.kill('SIGKILL'); } catch {} }, 3000).unref?.();
  }
  server.close();
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  writeFileSync(path.join(root, '.e2e-out.txt'), out.concat(['', '--- logs ---'], log).join('\n'), 'utf8');
  setTimeout(() => process.exit(hardFail ? 1 : 0), 300);
}
