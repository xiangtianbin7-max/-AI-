// 网页「先听再说」示例歌：没登录的访客一进来就能听。
//
// 内容来自服务器上的 data/showcase/showcase.json（不进代码仓库），音频放在 public/audio/showcase/。
// 只有作者本人同意公开的歌才放进来；原声（作者自己的哼唱）要作者听过确认后才写 humUrl。
// 这里只做读取和清洗：字段白名单、地址必须在 /audio/showcase/ 下、条数和长度有上限。

import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const MAX_ITEMS = 8;
const URL_RE = /^\/audio\/showcase\/[A-Za-z0-9_.-]{1,80}\.mp3$/;
const ID_RE = /^[a-z0-9-]{1,40}$/;

const str = (v, n) => String(v ?? '').replace(/[<>\r\n]/g, '').trim().slice(0, n);
const sec = (v) => {
  const n = Math.round(Number(v) * 10) / 10;
  return Number.isFinite(n) && n > 0 && n < 3600 ? n : 0;
};

export function cleanShowcase(raw) {
  const list = Array.isArray(raw?.items) ? raw.items : Array.isArray(raw) ? raw : [];
  const out = [];
  for (const it of list) {
    const id = str(it?.id, 40);
    const songUrl = String(it?.songUrl || '');
    if (!ID_RE.test(id) || !URL_RE.test(songUrl) || out.some((x) => x.id === id)) continue;
    const humUrl = URL_RE.test(String(it?.humUrl || '')) ? String(it.humUrl) : '';
    out.push({
      id,
      title: str(it?.title, 24) || '未命名的歌',
      kind: it?.kind === 'clip' ? 'clip' : 'full',
      songUrl,
      songSec: sec(it?.songSec),
      ...(humUrl ? { humUrl, humSec: sec(it?.humSec) } : {}),
      lyricsPreview: (Array.isArray(it?.lyricsPreview) ? it.lyricsPreview : []).map((l) => str(l, 40)).filter(Boolean).slice(0, 4),
    });
    if (out.length >= MAX_ITEMS) break;
  }
  return out;
}

let cache = { at: 0, items: [] };

/** 读示例歌（缓存 60 秒；文件不存在或坏掉 → 空列表，网页就不显示这一块） */
export async function loadShowcase({ now = Date.now(), file = process.env.SHOWCASE_FILE || 'data/showcase/showcase.json', ttlMs = 60000 } = {}) {
  if (cache.at && now - cache.at < ttlMs) return cache.items;
  let items = [];
  try {
    items = cleanShowcase(JSON.parse(await readFile(path.resolve(process.cwd(), file), 'utf8')));
  } catch {
    items = [];
  }
  cache = { at: now, items };
  return items;
}

export function _resetShowcaseCache() {
  cache = { at: 0, items: [] };
}
