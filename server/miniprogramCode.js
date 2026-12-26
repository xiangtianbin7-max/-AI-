// One official release mini-program code, shared across visitors. No login/sync claim.
export function createMiniProgramCodeService({ getToken, fetchImpl = fetch, now = Date.now }) {
  let cached = null;
  let pending = null;
  let retryAt = 0;
  return async function getCode() {
    if (cached) return cached;
    if (pending) return pending;
    if (now() < retryAt) throw new Error('MINIPROGRAM_CODE_UNAVAILABLE');
    pending = (async () => {
      try {
        const token = await getToken();
        const response = await fetchImpl(`https://api.weixin.qq.com/wxa/getwxacodeunlimit?access_token=${encodeURIComponent(token)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scene: 'web', page: 'pages/index/index', check_path: true, env_version: 'release', width: 430 }),
          signal: AbortSignal.timeout(10000),
        });
        const bytes = Buffer.from(await response.arrayBuffer());
        const png = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
        const jpeg = bytes.length > 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
        if (!response.ok || (!png && !jpeg) || bytes.length > 2 * 1024 * 1024) {
          throw new Error('MINIPROGRAM_CODE_UNAVAILABLE');
        }
        cached = { bytes, contentType: png ? 'image/png' : 'image/jpeg' };
        return cached;
      } catch {
        retryAt = now() + 60000;
        // Never return upstream URLs or credentials to visitors/logs.
        throw new Error('MINIPROGRAM_CODE_UNAVAILABLE');
      } finally {
        pending = null;
      }
    })();
    return pending;
  };
}

/**
 * 按需生成一张带 scene 的小程序码（网页扫码登录用：每张票一张码，不缓存）。
 * 失败只抛 MINIPROGRAM_CODE_UNAVAILABLE，不把上游错误或凭据透给访客。
 * envVersion：正式版 release；页面还没发布到正式版时，可用 WEBLOGIN_ENV_VERSION=trial 在体验版联调。
 */
export async function fetchMiniProgramCodeFor({ getToken, scene, page, envVersion = 'release', fetchImpl = fetch }) {
  try {
    const token = await getToken();
    const response = await fetchImpl(`https://api.weixin.qq.com/wxa/getwxacodeunlimit?access_token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scene, page, check_path: envVersion === 'release', env_version: envVersion, width: 360 }),
      signal: AbortSignal.timeout(10000),
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    const png = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const jpeg = bytes.length > 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    if (!response.ok || (!png && !jpeg) || bytes.length > 2 * 1024 * 1024) throw new Error('bad');
    return { bytes, contentType: png ? 'image/png' : 'image/jpeg' };
  } catch {
    throw new Error('MINIPROGRAM_CODE_UNAVAILABLE');
  }
}
