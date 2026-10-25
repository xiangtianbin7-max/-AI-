// Only called with a cover URL stored by the music provider, never a client-supplied URL.
import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
const cache = new Map();
let cacheBytes = 0;
const MAX = 2 * 1024 * 1024;
export function publicAddress(ip) {
    const family=isIP(String(ip));
    if (family===6) return /^[23][0-9a-f]{3}:/i.test(ip) && !/^2001:db8:/i.test(ip);
    if (family!==4) return false;
    const [a,b]=ip.split('.').map(Number);
    return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&b===168||a===100&&b>=64&&b<=127||a===198&&(b===18||b===19));
}
async function download(raw, hops = 0) {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port && url.port !== '443' || hops > 2)
        throw Error('BAD_COVER');
    const addresses = await lookup(url.hostname, { all: true });
    const address = addresses.find(a => a.family === 4 && publicAddress(a.address)) || addresses.find(a=>publicAddress(a.address));
    if (!address || addresses.some(a => !publicAddress(a.address)))
        throw Error('BAD_COVER');
    return new Promise((resolve, reject) => {
        const req = https.get(url, { lookup: (_host, opts, cb) => { if (opts?.all)
                cb(null, [address]);
            else
                cb(null, address.address, address.family); }, headers: { Accept: 'image/png,image/jpeg,image/webp' }, timeout: 8000 }, r => {
            if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location) {
                r.resume();
                resolve(download(new URL(r.headers.location, url).href, hops + 1));
                return;
            }
            if (r.statusCode !== 200 || Number(r.headers['content-length']) > MAX) {
                r.resume();
                reject(Error('BAD_COVER'));
                return;
            }
            const chunks = [];
            let size = 0;
            r.on('data', c => { size += c.length; if (size > MAX) {
                r.destroy();
                reject(Error('COVER_TOO_LARGE'));
            }
            else
                chunks.push(c); });
            r.on('error', reject);
            r.on('end', () => resolve(Buffer.concat(chunks)));
        });
        req.on('timeout', () => req.destroy(Error('COVER_TIMEOUT')));
        req.on('error', reject);
    });
}
export async function coverImage(url) {
    const existing = cache.get(url);
    if (existing && existing.expires > Date.now())
        return existing;
    const bytes = await download(url);
    const png = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const jpg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    const webp = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    if (!png && !jpg && !webp)
        throw Error('BAD_COVER');
    const item = { bytes, type: png ? 'image/png' : jpg ? 'image/jpeg' : 'image/webp', expires: Date.now() + 3600000 };
    if (existing) {
        cacheBytes -= existing.bytes.length;
        cache.delete(url);
    }
    while (cache.size >= 32 || cacheBytes + bytes.length > 8 * 1024 * 1024) {
        const key = cache.keys().next().value;
        if (!key)
            break;
        cacheBytes -= cache.get(key).bytes.length;
        cache.delete(key);
    }
    cache.set(url, item);
    cacheBytes += bytes.length;
    return item;
}
