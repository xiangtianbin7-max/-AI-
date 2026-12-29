// A/B 两面差异拉大（2026-12-29）—— 在后台代码里固定，不写进提示词。
//
// 上游一次请求出两首（A 面 / B 面），两首共用同一套风格标签；能让两首「旋律、编曲走向不同」的
// 只有请求里的几个控制滑杆（苏诺之音界面上的「多样性」等）：
//
//   aug_creativity        多样性 0–4：同一批两首之间的差异。拉满 = 4（界面上的最大值）。
//   weirdness_constraint  怪异度 0–1：允许偏离常规走向的程度。越高两首越「各走各的」。
//                         0.72 → 0.88：旋律、动机、编曲推进都更敢不一样。
//   style_weight          风格权重 0–1：标签的约束力。越低两首越不同，但太低会「跑味」——
//                         以前 0.4 时，中文歌词把歌拉回华语抒情（用户反馈的 Disco 变软绵绵）。
//                         现在曲风靠配方里的节奏组制作词站稳，权重回到 0.5：曲风守住，旋律放开。
//
// 每一项都能用环境变量单独改（SUNO_AUG_CREATIVITY / SUNO_WEIRDNESS / SUNO_STYLE_WEIGHT），
// 网页端高级选项里用户亲手调的滑杆优先。

export const AB_SPREAD = Object.freeze({
  aug_creativity: 4,
  weirdness_constraint: 0.88,
  style_weight: 0.5,
});

const RANGE = { aug_creativity: [0, 4], weirdness_constraint: [0, 1], style_weight: [0, 1] };
const ENV = { aug_creativity: 'SUNO_AUG_CREATIVITY', weirdness_constraint: 'SUNO_WEIRDNESS', style_weight: 'SUNO_STYLE_WEIGHT' };

function clamp(key, v) {
  const [lo, hi] = RANGE[key];
  return Math.max(lo, Math.min(hi, v));
}

/**
 * 本次请求的滑杆：用户亲手调的 > 环境变量 > AB_SPREAD 默认。
 * @param {object} [userSliders] 网页端高级选项（已清洗）
 * @param {object} [env]
 * @returns {Record<string, number>}
 */
export function abSpreadSliders(userSliders = {}, env = process.env) {
  const out = {};
  for (const key of Object.keys(AB_SPREAD)) {
    const user = Number(userSliders?.[key]);
    if (userSliders && userSliders[key] !== undefined && Number.isFinite(user)) { out[key] = clamp(key, user); continue; }
    const raw = env[ENV[key]];
    const fromEnv = raw === undefined || raw === '' ? NaN : Number(raw);
    out[key] = clamp(key, Number.isFinite(fromEnv) ? fromEnv : AB_SPREAD[key]);
  }
  // 用户另外调的 audio_weight 等其余滑杆原样带上
  for (const [k, v] of Object.entries(userSliders || {})) {
    if (!(k in out) && Number.isFinite(Number(v))) out[k] = Number(v);
  }
  return out;
}
