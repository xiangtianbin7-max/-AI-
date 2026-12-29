/**
 * 服务端作品库单测（零网络，临时目录）
 *   node tools/test-workstore.mjs
 *
 * 守四条铁律：
 *   1. 作品按用户落盘，换设备/清缓存后仍能列出（这是它存在的理由）
 *   2. 标星作品永不被清理
 *   3. 到期清理只删音频、保留元数据（不能让作品凭空消失）
 *   4. 并发写不互相覆盖（写锁有效）
 */

import { mkdtemp, rm, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  listWorks,
  upsertWork,
  upsertWorks,
  getWork,
  setStar,
  removeWork,
  touchWork,
  sweepExpiredWorks,
  getWorkStats,
  getUsageByUser,
  WORK_STATUS,
  liveWorkJobIds,
  hasWork,
  toIsoTime,
} from '../server/store/workStore.js';

let pass = 0;
let fail = 0;
let caseNo = 0;

function ok(cond, name, extra = '') {
  caseNo++;
  if (cond) {
    pass++;
    console.log(`  ✓ ${caseNo}. ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${caseNo}. ${name} ${extra}`);
  }
}

const DAY = 86400 * 1000;
const NOW = Date.parse('2026-09-26T12:00:00Z');
const D = { dir: '' };

function work(id, over = {}) {
  return {
    id,
    jobId: `job_${id}`,
    title: `作品-${id}`,
    lyrics: 'lalala',
    durationSec: 180,
    assets: [
      { kind: 'full', format: 'mp3', bytes: 3_400_000, publicPath: `/audio/${id}_0.mp3` },
      { kind: 'short', format: 'mp3', bytes: 2_200_000, publicPath: `/audio/${id}_0.short.mp3` },
    ],
    createdAt: new Date(NOW).toISOString(),
    ...over,
  };
}

const dir = await mkdtemp(path.join(tmpdir(), 'workstore-'));
D.dir = dir;

try {
  // ── 1. 空库 ──
  ok((await listWorks('u1', D)).length === 0, '新用户作品列表为空');

  // ── 2. 写入并读回 ──
  {
    const r = await upsertWork('u1', work('w1'), D);
    ok(r.ok, '写入成功');
    const list = await listWorks('u1', D);
    ok(list.length === 1, '读回 1 条');
    ok(list[0].title === '作品-w1', '标题正确');
    ok(list[0].status === WORK_STATUS.READY, '默认状态 ready');
    ok(list[0].starred === false, '默认未标星');
    ok(list[0].assets.length === 2, '资产 2 条');
  }

  // ── 3. 幂等：同 id 重复写不产生两条 ──
  {
    await upsertWork('u1', work('w1', { title: '改名了' }), D);
    const list = await listWorks('u1', D);
    ok(list.length === 1, '重复 upsert 不新增');
    ok(list[0].title === '改名了', '内容已更新');
  }

  // ── 4. 铁律一：换设备也能找回（同一 userId 重新读取） ──
  {
    // 模拟"新设备"：不共享任何内存，只从磁盘读
    const list = await listWorks('u1', D);
    ok(list.length === 1 && list[0].id === 'w1', '从磁盘读回，作品还在（换设备不丢）');
  }

  // ── 5. 用户隔离 ──
  {
    await upsertWork('u2', work('w2'), D);
    const l1 = await listWorks('u1', D);
    const l2 = await listWorks('u2', D);
    ok(l1.length === 1 && l1[0].id === 'w1', 'u1 只看到自己的');
    ok(l2.length === 1 && l2[0].id === 'w2', 'u2 只看到自己的');
    ok((await getWork('u1', 'w2', D)) === null, '跨用户取不到别人作品');
  }

  // ── 6. 标星 ──
  {
    await setStar('u1', 'w1', true, D);
    ok((await getWork('u1', 'w1', D)).starred === true, '标星生效');
    await setStar('u1', 'w1', false, D);
    ok((await getWork('u1', 'w1', D)).starred === false, '取消标星生效');
    const r = await setStar('u1', 'nope', true, D);
    ok(r.ok === false, '不存在的作品返回失败而非崩');
  }

  // ── 7. 铁律二：标星作品永不被清理 ──
  {
    await upsertWork('u3', work('old-starred', { starred: true, createdAt: new Date(NOW - 900 * DAY).toISOString() }), D);
    await upsertWork('u3', work('old-plain', { createdAt: new Date(NOW - 900 * DAY).toISOString() }), D);
    const removed = [];
    const r = await sweepExpiredWorks({
      ...D,
      retentionDays: 60,
      now: NOW,
      removeFile: async (p) => {
        removed.push(p);
        return true;
      },
    });
    ok(r.archived === 1, `只清理 1 条未标星的（实际 ${r.archived}）`);
    const starred = await getWork('u3', 'old-starred', D);
    ok(starred.status === WORK_STATUS.READY, '标星作品仍是 ready');
    ok(starred.assets.length === 2, '标星作品音频资产完好');
    ok(!removed.some((p) => p.includes('old-starred')), '标星作品的音频没被删');
  }

  // ── 8. 铁律三：清理只删音频，保留元数据 ──
  {
    const w = await getWork('u3', 'old-plain', D);
    ok(w !== null, '被清理的作品记录仍然存在（不是凭空消失）');
    ok(w.status === WORK_STATUS.ARCHIVED, '状态标记为 archived');
    ok(w.title === '作品-old-plain', '标题/元数据保留');
    ok(w.assets.length === 0, '音频引用已清空');
  }

  // ── 9. 未到期不清理 ──
  {
    await upsertWork('u4', work('fresh', { createdAt: new Date(NOW - 10 * DAY).toISOString() }), D);
    const r = await sweepExpiredWorks({ ...D, retentionDays: 60, now: NOW });
    ok(r.archived === 0, '10 天前的作品不动');
    ok((await getWork('u4', 'fresh', D)).status === WORK_STATUS.READY, '仍是 ready');
  }

  // ── 10. lastAccessAt 优先于 createdAt（最近听过就不算过期） ──
  {
    await upsertWork(
      'u5',
      work('old-but-recently-played', {
        createdAt: new Date(NOW - 300 * DAY).toISOString(),
        lastAccessAt: new Date(NOW - 1 * DAY).toISOString(),
      }),
      D,
    );
    await touchWork('u5', 'old-but-recently-played', D);
    const r = await sweepExpiredWorks({ ...D, retentionDays: 60, now: NOW });
    ok(r.archived === 0, '一年前创建、昨天听过 → 不清理');
  }

  // ── 11. dryRun 不落地 ──
  {
    await upsertWork('u6', work('todelete', { createdAt: new Date(NOW - 900 * DAY).toISOString() }), D);
    const r = await sweepExpiredWorks({ ...D, retentionDays: 60, now: NOW, dryRun: true });
    ok(r.archived === 1, 'dryRun 报告应清理数');
    const w = await getWork('u6', 'todelete', D);
    ok(w.status === WORK_STATUS.READY, 'dryRun 不改状态');
  }

  // ── 12. 软删除与墓碑 ──
  {
    await upsertWork('u7', work('del'), D);
    await removeWork('u7', 'del', D);
    ok((await listWorks('u7', D)).length === 0, '软删后列表看不到');
    ok((await listWorks('u7', { ...D, includeDeleted: true })).length === 1, 'includeDeleted 可见');
    // removeWork records the real deletion time; measure from that timestamp,
    // not the fixed historical fixture date (which drifts as CI time advances).
    const deleted = (await listWorks('u7', { ...D, includeDeleted: true }))[0];
    const r = await sweepExpiredWorks({ ...D, retentionDays: 60, now: Date.parse(deleted.deletedAt) + 40 * DAY });
    ok(r.purged >= 1, '超过墓碑期后彻底抹除');
  }

  // ── 13. 强制删除 ──
  {
    await upsertWork('u8', work('force'), D);
    await removeWork('u8', 'force', { ...D, force: true });
    ok((await listWorks('u8', { ...D, includeDeleted: true })).length === 0, 'force 彻底移除');
  }

  // ── 14. 铁律四：并发写不互相覆盖 ──
  {
    await Promise.all([
      upsertWork('u9', work('c1'), D),
      upsertWork('u9', work('c2'), D),
      upsertWork('u9', work('c3'), D),
      upsertWork('u9', work('c4'), D),
      upsertWork('u9', work('c5'), D),
    ]);
    const list = await listWorks('u9', D);
    ok(list.length === 5, `并发写 5 条全部保留（实际 ${list.length}）—— 写锁有效`);
  }

  // ── 15. 批量 upsert ──
  {
    const r = await upsertWorks('u10', [work('b1'), work('b2'), work('b1')], D);
    ok(r.ok && r.added === 2, `批量写入去重后 2 条（实际 ${r.added}）`);
  }

  // ── 16. 统计 ──
  {
    const s = await getWorkStats(D);
    ok(s.users >= 8, `统计到多个用户（${s.users}）`);
    ok(s.works > 0, '统计到作品');
    ok(s.starred >= 0, '标星数可用');
    ok(s.totalBytes > 0, '字节数已累计');
  }

  // ── 17. 按用户占用 ──
  {
    const rows = await getUsageByUser(D);
    ok(Array.isArray(rows) && rows.length > 0, '占用列表非空');
    ok(rows[0].bytes >= rows[rows.length - 1].bytes, '按占用降序');
  }

  // ── 18. 脏数据容错 ──
  {
    await writeFile(path.join(dir, 'broken.json'), '{ this is not json', 'utf8');
    const list = await listWorks('broken', D);
    ok(Array.isArray(list) && list.length === 0, '损坏文件按空处理，不抛错');
  }

  // ── 19. userId 路径穿越防护 ──
  {
    await upsertWork('../../etc/passwd', work('evil'), D);
    const files = await readdir(dir);
    ok(
      !files.some((f) => f.includes('/') || f.includes('\\')),
      '文件名不含路径分隔符，未穿越到其它目录',
      files.join(','),
    );
    // SQLite 版：作品落在数据库内而非每用户 JSON 文件，故不再有 ".._.._etc_passwd.json" 文件。
    // 等价保证：恶意 userId 被安全隔离在 store 内，可凭原 id 取回，且不会在目录里落出穿越文件。
    const evilList = await listWorks('../../etc/passwd', D);
    ok(
      evilList.length === 1 && evilList[0]?.id === 'evil',
      '恶意 userId 被安全隔离存储，可凭原 id 取回（无路径穿越）',
    );
    const parent = await readdir(path.dirname(dir));
    ok(!parent.includes('etc'), '上级目录没有被动过');
  }

  // ── 20. 必填校验 ──
  {
    const r = await upsertWork('u11', { title: '没有 id' }, D);
    ok(r.ok === false, '缺少 id 被拒绝');
  }

  // ── 21. 旧版本地时间串按真实时间排序（不能因为 "/" > "-" 排到最新作品前面） ──
  {
    await upsertWork('u21', work('legacy', { createdAt: '2026/10/02 22:33' }), D);
    await upsertWork('u21', work('fresh', { createdAt: '2026-12-26T11:20:14.508Z' }), D);
    const list = await listWorks('u21', D);
    ok(list[0]?.id === 'fresh', '新作品排第一，旧时间串排后面', list.map((w) => w.id).join(','));
    ok(list[1]?.createdAt === '2026-10-02T14:33:00.000Z', '旧时间串入库时按北京时间转成 ISO', list[1]?.createdAt);
    ok(toIsoTime('2026-08-26 14:20') === '2026-08-26T06:20:00.000Z', '无时区时间按北京时间理解');
    ok(toIsoTime('乱写') === '' && toIsoTime(1798284014508) === '2026-12-26T11:20:14.508Z', '认不出返回空；毫秒时间戳照认');
  }

  // ── 22. 还被作品引用的任务 ──
  {
    await upsertWork('u22', work('live'), D);
    await upsertWork('u22', work('gone', { status: WORK_STATUS.ARCHIVED }), D);
    await upsertWork('u22', work('nojob', { jobId: '' }), D);
    const live = liveWorkJobIds(D);
    ok(live.has('job_live') && !live.has('job_gone') && !live.has(''), '只算未清理作品的任务号', [...live].join(','));
    ok(hasWork('u22', 'gone', D) && !hasWork('u22', 'nope', D), 'hasWork 认已清理作品，不认不存在的');
  }
} finally {
  await import('../server/store/db.js').then((m) => m.closeAll()).catch(() => {});
  await rm(dir, { recursive: true, force: true });
}

console.log(`\n结果：${pass}/${caseNo} 通过${fail ? `，${fail} 失败` : ''}\n`);
process.exit(fail ? 1 : 0);
