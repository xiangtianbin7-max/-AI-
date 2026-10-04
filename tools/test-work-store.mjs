// 零网络回归：服务端作品库必须完整保存/恢复 A/B、高光和原声元数据。
// 运行：node tools/test-work-store.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { closeDb } from '../server/store/db.js';
import { listWorks, upsertWork, upsertWorks } from '../server/store/workStore.js';

const dir = mkdtempSync(path.join(tmpdir(), 'hum2-workstore-'));
const opts = { dir };
const userId = 'u_test';

const base = {
  userId,
  jobId: 'job_ab',
  lyrics: '[Verse]\n一句歌词\n[Chorus]\n副歌一句',
  style: '温暖民谣',
  durationSec: 181,
  shortDurationSec: 23,
  shortStartSec: 57.4,
  inputDescription: '窗边随手哼的一段',
  moderationStatus: 'approved',
  coverUrl: '/cover/a.jpg',
  provider: 'suno',
  status: 'ready',
  starred: false,
  assets: [
    { kind: 'full', format: 'mp3', bytes: 123, publicPath: '/audio/a-full.mp3' },
    { kind: 'short', format: 'mp3', bytes: 45, publicPath: '/audio/a-short.mp3' },
  ],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  lastAccessAt: new Date().toISOString(),
};

try {
  const one = await upsertWork(userId, {
    ...base,
    id: 'work_a',
    songIndex: 0,
    title: 'A面',
  }, opts);
  assert.equal(one.ok, true);

  const batch = await upsertWorks(userId, [
    {
      ...base,
      id: 'work_b',
      songIndex: 1,
      title: 'B面',
      shortDurationSec: 21,
      shortStartSec: 61.2,
      inputDescription: '同一段原声',
    },
  ], opts);
  assert.equal(batch.ok, true);

  const rows = await listWorks(userId, opts);
  assert.equal(rows.length, 2);

  const a = rows.find((x) => x.id === 'work_a');
  const b = rows.find((x) => x.id === 'work_b');

  assert.equal(a.songIndex, 0);
  assert.equal(a.shortDurationSec, 23);
  assert.equal(a.shortStartSec, 57.4);
  assert.equal(a.inputDescription, '窗边随手哼的一段');
  assert.equal(a.moderationStatus, 'approved');
  assert.equal(a.assets.length, 2);

  assert.equal(b.songIndex, 1);
  assert.equal(b.shortDurationSec, 21);
  assert.equal(b.shortStartSec, 61.2);
  assert.equal(b.inputDescription, '同一段原声');

  console.log('PASS work-store: single + batch preserve A/B highlight metadata');
} finally {
  closeDb('works', dir);
  rmSync(dir, { recursive: true, force: true });
}
