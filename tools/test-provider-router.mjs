// 出歌模型路由层单测（零网络：fetch 全部打桩）
//
// 覆盖：
//   1. provider 选择与兜底路由（含"主模型失败 → 兜底未配置"的错误合成）
//   2. Mureka 的提交/查询**归一化**（字段与 SUNO 对齐，上层零改动）
//   3. Mureka 明确不支持歌词时间戳 → 返回 ok:false（短歌落点回退），不抛异常
//   4. 注册层 describeProviders 的能力快照
//
// 运行：node tools/test-provider-router.mjs

import { PROVIDERS, resolveProviderName, getRouting, submitSong, querySong, fetchAlignedLyrics, describeProviders } from '../server/providers/index.js';
import * as mureka from '../server/providers/mureka.js';
import * as suno from '../server/providers/suno.js';

let pass = 0, fail = 0;
const failures = [];

function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; failures.push(`${name}${detail ? ' → ' + detail : ''}`); console.log(`  FAIL  ${name}${detail ? ' → ' + detail : ''}`); }
}

function eq(name, actual, expected) {
  ok(name, actual === expected, `期望 ${JSON.stringify(expected)}，实测 ${JSON.stringify(actual)}`);
}

/** 装一个只回应固定 JSON 的 fetch 桩，并记录调用 */
function stubFetch(responder) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null, headers: opts.headers || {} });
    const r = responder(String(url), opts, calls.length - 1);
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      text: async () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)),
    };
  };
  return calls;
}

function setEnv(obj) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

console.log('\n=== 1. provider 选择 ===');
setEnv({ SONG_PROVIDER: undefined, SONG_PROVIDER_FALLBACK: undefined });
eq('默认主模型为 suno', resolveProviderName(), 'suno');
eq('显式 mureka', resolveProviderName('mureka'), 'mureka');
eq('大小写与空格容错', resolveProviderName('  MUREKA '), 'mureka');
eq('未知名字回落 suno（不炸）', resolveProviderName('bogus'), 'suno');

console.log('\n=== 2. 兜底路由 ===');
setEnv({ SONG_PROVIDER: 'suno', SONG_PROVIDER_FALLBACK: 'mureka' });
eq('suno → 兜底 mureka', getRouting().fallback, 'mureka');
setEnv({ SONG_PROVIDER: 'mureka', SONG_PROVIDER_FALLBACK: 'mureka' });
eq('兜底与主模型同名 → 不启用', getRouting().fallback, '');
setEnv({ SONG_PROVIDER: 'mureka', SONG_PROVIDER_FALLBACK: 'bogus' });
eq('兜底名字非法 → 不启用', getRouting().fallback, '');
setEnv({ SONG_PROVIDER: 'mureka', SONG_PROVIDER_FALLBACK: 'suno' });
const r = getRouting();
ok('mureka → 兜底 suno', r.primary === 'mureka' && r.fallback === 'suno', JSON.stringify(r));

console.log('\n=== 3. 凭据探测 ===');
setEnv({ MUREKA_API_KEY: undefined, SUNO_AGENT_BASE_URL: undefined, SUNO_AGENT_API_KEY: undefined });
eq('未配 key → mureka 未就绪', mureka.isConfigured(), false);
eq('未配 base/key → suno 未就绪', suno.isConfigured(), false);
setEnv({ MUREKA_API_KEY: 'mk-test' });
eq('配了 key → mureka 就绪', mureka.isConfigured(), true);

console.log('\n=== 4. 主模型失败 + 兜底未配置 → 合成错误信息 ===');
setEnv({ SONG_PROVIDER: 'mureka', SONG_PROVIDER_FALLBACK: 'suno', MUREKA_API_KEY: undefined, SUNO_AGENT_BASE_URL: undefined, SUNO_AGENT_API_KEY: undefined });
let caught = null;
try { await submitSong({ lyrics: 'x' }); } catch (e) { caught = e; }
ok('抛错而非静默降级', caught !== null);
ok('错误信息同时点出主模型与兜底', /mureka[\s\S]*suno/.test(String(caught?.message || '')), String(caught?.message || '').slice(0, 140));
ok('错误信息说明兜底未配置', /未配置/.test(String(caught?.message || '')), String(caught?.message || '').slice(0, 140));

console.log('\n=== 5. Mureka 提交归一化 ===');
setEnv({ MUREKA_API_KEY: 'mk-test', MUREKA_MODEL: 'V7.6', MUREKA_FANOUT: '1' });
let calls = stubFetch(() => ({ status: 200, body: { id: '1436211', created_at: 1677610602, model: 'mureka-6', status: 'preparing', trace_id: 'abc' } }));
const sub = await mureka.submitSong({ lyrics: '[Verse]\n夜里三点', styleTags: 'r&b, slow', title: '夜' });
eq('取出 taskIds', sub.taskIds.length, 1);
eq('taskId 值正确', sub.taskIds[0], '1436211');
eq('provider 标记 mureka', sub.provider, 'mureka');
eq('命中 /v1/song/generate', calls[0].url, 'https://api.mureka.cn/v1/song/generate');
eq('用 POST', calls[0].method, 'POST');
eq('带上 Bearer 鉴权', calls[0].headers.Authorization, 'Bearer mk-test');
eq('歌词原样透传', calls[0].body.lyrics, '[Verse]\n夜里三点');
eq('模型为 V7.6', calls[0].body.model, 'V7.6');

setEnv({ MUREKA_BASE_URL: 'https://platform.mureka.cn/api' });
calls = stubFetch(() => ({ status: 200, body: { id: '9' } }));
await mureka.submitSong({ lyrics: 'x' });
eq('base 带 /api 时正确拼接', calls[0].url, 'https://platform.mureka.cn/api/v1/song/generate');
setEnv({ MUREKA_BASE_URL: undefined });

console.log('\n=== 6. Mureka 查询归一化 ===');
// 这里刻意用**与 SUNO 完全不同的返回形状**，验证归一化确实生效
calls = stubFetch(() => ({ status: 200, body: { id: 't1', status: 'completed', choices: [{ url: 'https://cdn.mureka/final.mp3', duration: 172.5, id: 'song_abc' }, { url: 'https://cdn.mureka/alt.mp3' }] } }));
const q = await mureka.querySong('t1');
eq('status 归一化为 success', q.status, 'success');
eq('取出音频地址', q.audioUrl, 'https://cdn.mureka/final.mp3');
eq('尾随候选进入备选', q.audioAlternates.length, 1);
eq('时长解析', q.duration, 172.5);
eq('稳定歌曲 ID 解析', q.customId, 'song_abc');
eq('命中查询路径', calls[0].url, 'https://api.mureka.cn/v1/song/query/t1');

stubFetch(() => ({ status: 200, body: { id: 't2', status: 'preparing' } }));
eq('preparing → pending', (await mureka.querySong('t2')).status, 'pending');

stubFetch(() => ({ status: 200, body: { id: 't3', status: 'failed', error: { message: 'lyrics rejected' } } }));
const qf = await mureka.querySong('t3');
eq('failed 归一化', qf.status, 'failed');
eq('失败原因透出', qf.failedReason, 'lyrics rejected');

stubFetch(() => ({ status: 200, body: { id: 't4', status: 'completed' } }));
eq('完成但无音频 → 退回 processing（不假装成功）', (await mureka.querySong('t4')).status, 'processing');

stubFetch(() => ({ status: 401, body: { error: { message: 'Invalid Authentication' }, trace_id: 'x' } }));
let qe = null;
try { await mureka.querySong('t5'); } catch (e) { qe = e; }
ok('401 抛错并带状态码', qe !== null && /401/.test(String(qe.message)));

console.log('\n=== 7. Mureka 不支持歌词时间戳（R10 回退）===');
setEnv({ MUREKA_ALIGN_LYRICS: undefined });
const al = await fetchAlignedLyrics({ lyrics: 'x', sunoId: 'song_abc' }, 'mureka');
eq('返回 ok:false', al.ok, false);
eq('alignment 为空数组', al.alignment.length, 0);
ok('给出可读原因', /时间戳|比例/.test(al.error), al.error);
ok('原因里点明会回退', /比例/.test(al.error), al.error);

console.log('\n=== 8. 注册层按 job 记录的 provider 路由 ===');
setEnv({ SONG_PROVIDER: 'mureka', MUREKA_API_KEY: 'mk-test' });
calls = stubFetch(() => ({ status: 200, body: { id: '77', status: 'preparing' } }));
const rs = await submitSong({ lyrics: 'x' });
eq('注册层返回 provider=mureka', rs.provider, 'mureka');
eq('未使用兜底', rs.usedFallback, false);
calls = stubFetch(() => ({ status: 200, body: { id: '77', status: 'completed', choices: [{ url: 'u.mp3', duration: 100 }] } }));
await querySong('77', 'mureka');
eq('轮询打到 mureka 域名', calls[0].url, 'https://api.mureka.cn/v1/song/query/77');
calls = stubFetch(() => ({ status: 200, body: { data: { status: 'completed', result: { fileInfo: { mp3Url: 's.mp3', duration: 120 } } } } }));
setEnv({ SUNO_AGENT_BASE_URL: 'https://open.suno.cn', SUNO_AGENT_API_KEY: 'sk-test' });
const qs = await querySong('s-1', 'suno');
eq('轮询按 provider 切到 suno 域名', calls[0].url, 'https://open.suno.cn/api/v1/music/task?id=s-1');
eq('suno 形状归一化仍正确', qs.audioUrl, 's.mp3');
setEnv({ SUNO_AGENT_BASE_URL: undefined, SUNO_AGENT_API_KEY: undefined });

console.log('\n=== 9. SUNO V6_WILD 多样性参数 ===');
setEnv({
  SUNO_AGENT_BASE_URL: 'https://open.suno.cn',
  SUNO_AGENT_API_KEY: 'sk-test',
  SUNO_MODEL: undefined,
  SUNO_AUG_CREATIVITY: undefined,
  SUNO_WEIRDNESS: undefined,
  SUNO_STYLE_WEIGHT: undefined,
});
calls = stubFetch(() => ({ status: 200, body: { code: 200, data: { task_ids: ['sa', 'sb'] } } }));
const wild = await suno.submitSong({ lyrics: '[Chorus]\n唱起来', styleTags: 'pop, chinese', title: '测试' });
eq('默认模型是 V6_WILD', calls[0].body.mv, 'chirp-hawk-wild');
eq('一次仍返回两个任务', wild.taskIds.length, 2);
eq('默认 aug_creativity=3', calls[0].body.metadata.control_sliders.aug_creativity, 3);
eq('默认 weirdness=0.68', calls[0].body.metadata.control_sliders.weirdness_constraint, 0.68);
eq('默认 style_weight=0.52', calls[0].body.metadata.control_sliders.style_weight, 0.52);
eq('一次请求成本 ¥0.40', wild.costFen, 40);

console.log('\n=== 10. 能力快照（/api/health 用）===');
setEnv({ SONG_PROVIDER: 'suno', SONG_PROVIDER_FALLBACK: 'mureka' });
const snap = describeProviders();
ok('routing 暴露主/兜底', snap.routing.primary === 'suno' && snap.routing.fallback === 'mureka');
ok('两家 provider 都在快照里', Object.keys(snap.providers).sort().join(',') === 'mureka,suno');
eq('suno 声明支持歌词时间戳', snap.providers.suno.supportsAlignedLyrics, true);
eq('mureka 声明不支持歌词时间戳', snap.providers.mureka.supportsAlignedLyrics, false);
eq('mureka 单价 ¥0.25', snap.providers.mureka.pricePerSongCNY, 0.25);
eq('suno 单次请求 ¥0.40', snap.providers.suno.pricePerRequestCNY, 0.40);
eq('suno 折合单首 ¥0.20', snap.providers.suno.pricePerSongCNY, 0.20);

console.log(`\n===== RESULT  pass=${pass}  fail=${fail} =====`);
if (failures.length) { console.log('失败项：'); for (const f of failures) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);
