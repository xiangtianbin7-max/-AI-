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
