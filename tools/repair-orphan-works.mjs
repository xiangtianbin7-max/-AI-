#!/usr/bin/env node
// 一次性修复「我的作品」里打不开的作品（点进去 job not found）。
//
// 成因（2026-12-29 查明）：
//   1. 服务每次重启会清掉 7 天前的落盘任务，而作品音频保留 60 天 —— 作品还在、任务没了，详情页打不开；
//   2. 网页端把浏览器缓存里的旧歌 / 演示样例（work-demo-*）推上了服务端，混进了小程序作品库；
//   3. 早期客户端存过「2026/10/02 22:33」这类本地时间串，按字符串排序会排到最新作品前面。
//
// 处理（只动 ready 作品；默认只预览，加 --apply 才写）：
//   - work-demo-* 且没有任务号  → 软删除（status=deleted，可恢复，30 天后才真正抹掉）
//   - 任务没了、整首音频还在磁盘 → 用作品记录重建任务（两面都重建），详情页 / 分享页恢复
//   - 任务没了、音频也没了       → 标为已清理（archived），与 60 天到期清理一致
//   - 任务没了、只剩高潮片段     → 不动，只报告（多为标星作品，等人工决定）
//   - 所有作品的非 ISO 时间       → 统一成 ISO（北京时间）
//
// 用法（在服务端 app 目录，生产环境变量已加载）：
//   node tools/repair-orphan-works.mjs            # 预览
//   node tools/repair-orphan-works.mjs --apply    # 执行（先备份 data/works 与 data/jobs）
import path from 'node:path';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { loadJobSync, saveJob } from '../server/store/jobStore.js';
import { publicPathToKey, keyToFs } from '../server/store/objectStore.js';
import { toIsoTime } from '../server/store/workStore.js';

const APPLY = process.argv.includes('--apply');
const worksDir = path.resolve(process.cwd(), process.env.WORK_STORE_DIR || 'data/works');
const d = new DatabaseSync(path.join(worksDir, 'works.db'));
const nowIso = new Date().toISOString();

function fileOf(publicPath) {
  try {
    const key = publicPathToKey(publicPath);
    return key ? keyToFs(key) : '';
  } catch {
    return '';
  }
}
const onDisk = (a) => Boolean(a?.publicPath && fileOf(a.publicPath) && existsSync(fileOf(a.publicPath)));
const assetsOf = (row) => { try { return JSON.parse(row.assetsJson || '[]'); } catch { return []; } };

const report = { demoDeleted: [], rebuilt: [], archived: [], partial: [], timesFixed: 0 };

// 1) 时间统一成 ISO（所有状态）
for (const row of d.prepare('SELECT userId, id, createdAt, lastAccessAt FROM works').all()) {
  const c = toIsoTime(row.createdAt, row.createdAt);
  const l = toIsoTime(row.lastAccessAt, row.lastAccessAt);
  if (c !== row.createdAt || l !== row.lastAccessAt) {
    report.timesFixed++;
    if (APPLY) d.prepare('UPDATE works SET createdAt=?, lastAccessAt=? WHERE userId=? AND id=?').run(c, l, row.userId, row.id);
  }
}

// 2) 打不开的 ready 作品
const ready = d.prepare("SELECT * FROM works WHERE status='ready'").all();
const byJob = new Map();
for (const row of ready) {
  if (!row.jobId) {
    if (String(row.id).startsWith('work-demo-')) {
      report.demoDeleted.push(`${row.userId} ${row.id}`);
      if (APPLY) d.prepare("UPDATE works SET status='deleted', deletedAt=?, updatedAt=? WHERE userId=? AND id=?").run(nowIso, nowIso, row.userId, row.id);
    }
    continue;
  }
  if (loadJobSync(row.jobId)) continue;
  const k = `${row.userId}|${row.jobId}`;
  if (!byJob.has(k)) byJob.set(k, []);
  byJob.get(k).push(row);
}

for (const rows of byJob.values()) {
  const { userId, jobId } = rows[0];
  const status = rows.map((row) => {
    const assets = assetsOf(row);
    const full = assets.find((a) => a.kind === 'full');
    return { row, assets, full: full && onDisk(full) ? full : null, any: assets.some(onDisk) };
  });

  if (status.every((s) => !s.any)) {
    for (const { row } of status) {
      report.archived.push(`${userId} ${row.id} ${jobId} 《${row.title}》`);
      if (APPLY) d.prepare("UPDATE works SET status='archived', archivedAt=?, updatedAt=?, assetsJson='[]' WHERE userId=? AND id=?").run(nowIso, nowIso, userId, row.id);
    }
    continue;
  }
  if (status.some((s) => !s.full)) {
    for (const { row } of status) report.partial.push(`${userId} ${row.id} ${jobId} 《${row.title}》（缺整首音频，未动）`);
    continue;
  }

  // 用作品记录重建一个最小的成功任务：详情页 / 分享页需要的字段都有
  const sorted = status.sort((a, b) => Number(a.row.songIndex) - Number(b.row.songIndex));
  const createdMs = Date.parse(toIsoTime(sorted[0].row.createdAt)) || Date.now();
  const job = {
    jobId,
    userId,
    status: 'success',
    stage: 'done',
    progress: 100,
    createdAt: createdMs,
    updatedAt: Date.now(),
    aiTitle: sorted[0].row.title || '',
    lyrics: sorted[0].row.lyrics || '',
    styleName: sorted[0].row.style || '',
    inputDescription: sorted[0].row.inputDescription || '灵感原声',
    songProvider: sorted[0].row.provider || '',
    moderation: { status: sorted[0].row.moderationStatus || 'approved', checks: [] },
    moderationStatus: sorted[0].row.moderationStatus || 'approved',
    creditSettled: true,
    rebuiltFromWorks: nowIso,
    songs: sorted.map(({ row, assets, full }) => {
      const short = assets.find((a) => a.kind === 'short' && onDisk(a));
      return {
        index: Number(row.songIndex) || 0,
        status: 'success',
        title: row.title || '',
        lyrics: row.lyrics || '',
        coverUrl: row.coverUrl || '',
        duration: Number(row.durationSec) || 0,
        audioUrl: full.publicPath,
        mp3Url: full.publicPath,
        stored: true,
        ...(short ? {
          short: {
            ok: true,
            startSec: Number(row.shortStartSec) || 0,
            durationSec: Number(row.shortDurationSec) || 0,
            audioUrl: short.publicPath,
            mp3Url: short.publicPath,
          },
        } : {}),
      };
    }),
  };
  job.audioUrl = job.songs[0].audioUrl;
  for (const { row } of sorted) report.rebuilt.push(`${userId} ${row.id} ${jobId} 《${row.title}》`);
  if (APPLY) await saveJob(job);
}

console.log(APPLY ? '== 已执行 ==' : '== 预览（加 --apply 执行）==');
console.log(`时间改成 ISO：${report.timesFixed} 条`);
for (const [label, list] of [['演示样例软删除', report.demoDeleted], ['重建任务（恢复可打开）', report.rebuilt], ['标为已清理', report.archived], ['只剩片段，未动', report.partial]]) {
  console.log(`${label}：${list.length} 条`);
  for (const line of list) console.log('  ' + line);
}
