/**
 * 「我的歌曲主页」接口：作者在网页上挑歌公开（需扫码登录），朋友打开 hum2.cn/u/<短码> 直接听。
 */
import { apiBase, authHeaders, API_VERSION_PREFIX, REPORT_REASONS } from './api';

export { REPORT_REASONS };

/** 主页上的歌：作品库的作品 id（和「我的作品」里的 id 一样） */
export type HomepagePick = string;

export interface MyHomepage {
  enabled: boolean;
  code: string;
  title: string;
  picks: HomepagePick[];
  maxPicks: number;
}

export interface PublicHomepageSong {
  workId: string;
  audioUrl: string;
  title: string;
  styleName: string;
  durationSec: number;
  coverUrl: string;
  lyricsPreview: string[];
  createdAt: string;
}

export interface PublicHomepage {
  code: string;
  title: string;
  nickname: string;
  songs: PublicHomepageSong[];
}

const base = () => `${apiBase()}${API_VERSION_PREFIX}`;

export function homepageUrl(code: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://hum2.cn';
  return `${origin}/u/${code}`;
}

export async function fetchMyHomepage(): Promise<MyHomepage> {
  const res = await fetch(`${base()}/homepage`, { headers: authHeaders() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '主页设置暂时读不到');
  return data as MyHomepage;
}

export async function saveMyHomepage(patch: Partial<Pick<MyHomepage, 'enabled' | 'title' | 'picks'>>): Promise<MyHomepage> {
  const res = await fetch(`${base()}/homepage`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(patch),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '主页暂时保存不了，请稍后再试');
  return data as MyHomepage;
}

export async function fetchPublicHomepage(code: string): Promise<PublicHomepage | null> {
  const res = await fetch(`${base()}/u/${encodeURIComponent(code)}`);
  if (res.status === 404) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '主页暂时打不开');
  return data as PublicHomepage;
}

/** 朋友点了播放：给作者记一次「朋友听了」 */
export function notePlay(code: string, workId: string): void {
  void fetch(`${base()}/u/${encodeURIComponent(code)}/play`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workId }),
    keepalive: true,
  }).catch(() => undefined);
}

export function songAudioSrc(song: PublicHomepageSong): string {
  return song.audioUrl;
}

/** 举报带上主页短码：作品 id 只在作者自己名下唯一，处理举报时靠短码找到作者 */
export async function reportSong(code: string, workId: string, reason: string): Promise<boolean> {
  try {
    const res = await fetch(`${base()}/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workId, reason, detail: `homepage:${code}` }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
