import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { issueToken } from '../server/security/session.js';
import { closeDb } from '../server/store/db.js';
import { upsertWorks } from '../server/store/workStore.js';
import { ffmpegExec, getFfmpegInfo } from '../server/utils/transcode.js';

const dir = await mkdtemp(path.join(tmpdir(), 'hum2-mini-video-'));
const secret = 'local-only-mini-share-video-test-secret';
const previousSecret = process.env.SESSION_SECRET;
process.env.SESSION_SECRET = secret;
const owner = 'fixture-owner';
const other = 'fixture-other';
const ownerToken = issueToken({ userId: owner });
const otherToken = issueToken({ userId: other });
if (previousSecret === undefined) delete process.env.SESSION_SECRET;
else process.env.SESSION_SECRET = previousSecret;
const audioDir = path.join(dir, 'public', 'audio');
const jobsDir = path.join(dir, 'data', 'jobs');
const workDir = path.join(dir, 'data', 'works');
const holder = net.createServer();
holder.listen(0, '127.0.0.1');
await once(holder, 'listening');
const port = holder.address().port;
await new Promise((resolve) => holder.close(resolve));

let server;
let logs = '';
const request = (route, { token, body } = {}) => fetch(`http://127.0.0.1:${port}${route}`, {
  method: body ? 'POST' : 'GET',
  headers: {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(body ? { 'Content-Type': 'application/json' } : {}),
  },
  body: body && JSON.stringify(body),
  signal: AbortSignal.timeout(120_000),
});

function inspectMp4(file, expectedSeconds) {
  execFileSync(getFfmpegInfo().path, ['-hide_banner', '-i', file, '-t', '0.07', '-f', 'null', '-'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  // With a metadata-only probe, FFmpeg reports both tracks and the container duration on stderr.
  let metadata;
  try {
    execFileSync(getFfmpegInfo().path, ['-hide_banner', '-i', file], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    metadata = String(error.stderr);
  }
  assert.match(metadata, /Video: h264.*720x1280/);
  assert.match(metadata, /Audio: aac/);
  const [, hours, minutes, seconds] = metadata.match(/Duration: (\d+):(\d+):(\d+\.\d+)/);
  assert.ok(Math.abs(Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds) - expectedSeconds) < 0.4, metadata);
}

function frameHash(file, second) {
  return execFileSync(getFfmpegInfo().path, [
    '-v', 'error', '-ss', String(second), '-i', file, '-frames:v', '1', '-an', '-f', 'md5', '-',
  ], { encoding: 'utf8' }).trim();
}

try {
  await Promise.all([mkdir(audioDir, { recursive: true }), mkdir(jobsDir, { recursive: true })]);
  const frameFiles = [path.join(dir, 'one.jpg'), path.join(dir, 'two.jpg')];
  await Promise.all([
    ...[['whole.mp3', 44], ['clip.mp3', 7]].map(([name, seconds]) =>
      ffmpegExec(['-f', 'lavfi', '-i', 'sine=frequency=420', '-t', String(seconds), path.join(audioDir, name)])),
    ...frameFiles.map((file, i) => ffmpegExec([
      '-f', 'lavfi', '-i', i === 0 ? 'testsrc=size=320x560' : 'testsrc2=size=320x560',
      '-frames:v', '1', '-threads', '1', file,
    ])),
  ]);
  const images = await Promise.all(frameFiles.map(async (file) => `data:image/jpeg;base64,${await readFile(file, 'base64')}`));
  const now = new Date().toISOString();
  await writeFile(path.join(jobsDir, 'job_fixture.json'), JSON.stringify({
    jobId: 'job_fixture', userId: owner, status: 'success', stage: 'done',
    createdAt: now, updatedAt: now,
    songs: [
      { index: 0, status: 'success', title: '测试 A 面' },
      { index: 1, status: 'success', title: '旧 B 面歌名', durationSec: 42, audioUrl: '/audio/whole.mp3',
        short: { audioUrl: '/audio/clip.mp3', startSec: 12, durationSec: 7 } },
    ],
  }));
  assert.ok((await upsertWorks(owner, [{ id: 'work-b', jobId: 'job_fixture', songIndex: 1, title: '旧 B 面歌名' }],
    { dir: workDir })).ok);
  closeDb('works', workDir);

  server = spawn(process.execPath, [fileURLToPath(new URL('../server.js', import.meta.url))], {
    cwd: dir,
    env: {
      Path: process.env.Path || process.env.PATH, SystemRoot: process.env.SystemRoot,
      PORT: String(port), NODE_ENV: 'production', AUTH_MODE: 'required', SESSION_SECRET: secret,
      WORKER_MODE: 'external', WORK_SWEEP_ENABLED: '0', AUDIO_SWEEP_ENABLED: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (data) => { logs += data; });
  server.stderr.on('data', (data) => { logs += data; });
  let ready = false;
  for (let i = 0; i < 50; i++) {
    try { if ((await request('/api/v1/health')).ok) { ready = true; break; } } catch {}
    if (server.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(ready, logs);

  const taskPath = '/api/v1/task/job_fixture';
  const ownerTask = await (await request(taskPath, { token: ownerToken })).json();
  assert.equal(ownerTask.songs[1].workId, 'work-b');
  const rename = await request('/api/v1/works/work-b/rename', { token: ownerToken, body: { title: '新的 B 面歌名' } });
  assert.equal(rename.status, 200);
  const sharedTask = await (await request(taskPath + '?shareToken=' + ownerTask.shareToken)).json();
  assert.equal(sharedTask.sharedReadOnly, true);
  assert.equal(sharedTask.songs[0].title, '测试 A 面');
  assert.equal(sharedTask.songs[1].title, '新的 B 面歌名');
  assert.equal(sharedTask.songs[1].workId, undefined);
  const download = await request('/api/v1/download/job_fixture/1?variant=full&shareToken=' + ownerTask.shareToken);
  assert.equal(download.status, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), await readFile(path.join(audioDir, 'whole.mp3')));

  const videoPath = '/api/v1/video/job_fixture/1';
  assert.equal((await request(videoPath, { token: otherToken, body: { variant: 'full' } })).status, 403);
  const fullBody = { variant: 'full', videoFrames: images.map((dataUrl) => ({ dataUrl, durationSec: 21 })) };
  const full = await request(videoPath, { token: ownerToken, body: fullBody });
  const fullVideo = await full.json();
  assert.equal(full.status, 200, JSON.stringify(fullVideo));
  assert.equal(fullVideo.chargedCredits, 0);
  assert.equal(fullVideo.lyricsBurned, false);
  const fullPath = path.join(dir, 'public', fullVideo.videoUrl);
  inspectMp4(fullPath, 44);
  const first = frameHash(fullPath, 3);
  const second = frameHash(fullPath, 31);
  assert.match(first, /^MD5=[a-f0-9]{32}$/);
  assert.match(second, /^MD5=[a-f0-9]{32}$/);
  assert.notEqual(first, second, 'the second photo must appear in the finished MP4');
  const short = await request(videoPath, { token: ownerToken, body: { posterDataUrl: images[0] } });
  const shortVideo = await short.json();
  assert.equal(short.status, 200, JSON.stringify(shortVideo));
  inspectMp4(path.join(dir, 'public', shortVideo.videoUrl), 7);
  console.log('PASS: B-side rename and public full track, owner-only MV, 44s full and 7s legacy highlight MP4.');
} finally {
  closeDb('works', workDir);
  if (server?.exitCode === null) {
    const closed = once(server, 'exit');
    server.kill();
    await closed;
  }
  await rm(dir, { recursive: true, force: true });
}
