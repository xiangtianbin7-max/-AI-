// 开发工具：用代理商任务号把生成结果重新拉取并转存到本地。
// 用途：① 联调时拿真实音频做样片 ② 前端"作品库"重新取回历史歌曲
// 查询接口免费，可放心重复调用。
//
// 用法（在项目根目录）：node tools/pull-task.mjs <taskId> [taskId2 ...]
import 'dotenv/config';
import { querySong } from '../server/providers/suno.js';
import { storeAudio } from '../server/utils/store.js';

const ids = process.argv.slice(2).filter(Boolean);
if (!ids.length) {
  console.error('用法：node tools/pull-task.mjs <taskId> [taskId2 ...]');
  process.exit(1);
}

for (const id of ids) {
  try {
    const q = await querySong(id);
    console.log(`\n[${id}] status=${q.status} duration=${q.duration ?? '-'}s customId=${q.customId || '-'}`);
    if (q.status !== 'success' || !q.audioUrl) {
      console.log('  未完成或无音频，跳过。rawStatus =', q.rawStatus);
      continue;
    }
    const candidates = [q.audioUrl, ...(q.audioAlternates || [])].filter(Boolean);
    let saved = { ok: false };
    for (const u of candidates) {
      saved = await storeAudio(u, `task_${id}`);
      if (saved.ok) break;
    }
    if (saved.ok) {
      console.log(`  ✅ 转存成功：${saved.publicPath}  (${(saved.bytes / 1048576).toFixed(2)} MB, ${saved.mime})`);
      console.log(`     播放地址：http://127.0.0.1:${process.env.PORT || 8787}${saved.publicPath}`);
    } else {
      console.log('  ❌ 转存失败：', saved.error);
    }
  } catch (e) {
    console.log(`\n[${id}] 查询失败：`, String(e?.message || e).slice(0, 300));
  }
}
