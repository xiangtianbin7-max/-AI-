/**
 * 「我的作品」页顶部：设置自己的歌曲主页（hum2.cn/u/<短码>）。
 * 默认不公开；作者勾选要公开的歌、点「公开」才生效，随时可以关掉。
 */
import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Globe, Copy, Check, ExternalLink, Pencil } from 'lucide-react';
import type { SongWork } from '../types';
import { fetchMyHomepage, saveMyHomepage, homepageUrl, type MyHomepage, type HomepagePick } from '../services/homepage';
import { track } from '../services/track';


export const HomepagePanel: React.FC<{ works: SongWork[] }> = ({ works }) => {
  const [page, setPage] = useState<MyHomepage | null>(null);
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [copied, setCopied] = useState(false);
  const [qr, setQr] = useState('');

  // 能放到主页上的歌：已经存进服务端作品库、能播放的（有 jobId 和音频），去重
  const candidates = useMemo(() => {
    const seen = new Set<string>();
    const out: { key: string; pick: HomepagePick; work: SongWork }[] = [];
    for (const w of works) {
      if (!w.jobId || !w.audioUrl || seen.has(w.id)) continue;
      seen.add(w.id);
      out.push({ key: w.id, pick: w.id, work: w });
    }
    return out;
  }, [works]);

  useEffect(() => {
    fetchMyHomepage().then(setPage).catch(() => setPage(null));
  }, []);

  const url = page?.code ? homepageUrl(page.code) : '';
  useEffect(() => {
    if (!url || !page?.enabled) { setQr(''); return; }
    QRCode.toDataURL(url, { width: 240, margin: 1 }).then(setQr).catch(() => setQr(''));
  }, [url, page?.enabled]);

  const startEdit = () => {
    const existing = (page?.picks || []).filter((k) => candidates.some((c) => c.key === k));
    // 第一次：先帮着勾上最近的 6 首，作者可以改
    setPicked(existing.length ? existing : candidates.slice(0, 6).map((c) => c.key));
    setTitle(page?.title || '');
    setMsg('');
    setEditing(true);
  };

  const toggle = (key: string) => {
    setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : p.length >= (page?.maxPicks || 30) ? p : [...p, key]));
  };

  const save = async (enabled: boolean) => {
    setBusy(true);
    setMsg('');
    try {
      const picks = candidates.filter((c) => picked.includes(c.key)).map((c) => c.pick);
      const next = await saveMyHomepage({ enabled, title, picks });
      setPage(next);
      setEditing(false);
      track('homepage', { action: enabled ? 'publish' : 'save' });
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '保存不了，请稍后再试');
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    setBusy(true);
    try {
      setPage(await saveMyHomepage({ enabled: false }));
      track('homepage', { action: 'off' });
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '关闭失败，请稍后再试');
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
      track('homepage', { action: 'copy' });
    } catch {
      setMsg('复制不了，请手动选中链接复制');
    }
  };

  if (!candidates.length) return null;

  if (editing) {
    return (
      <div className="p-5 rounded-2xl bg-[#181B1E] border border-[#2E3339]">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-white">选要放到主页上的歌</h3>
          <span className="text-[11px] text-[#8C939E]">已选 {picked.length} 首</span>
        </div>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value.slice(0, 24))}
          placeholder="主页标题（可不填，默认「你的昵称的歌」）"
          className="mt-3 w-full px-3 py-2 rounded-lg bg-[#111315] border border-[#2E3339] text-[13px] text-white placeholder:text-[#5E6670] outline-none focus:border-[#4A525B]"
        />
        <div className="mt-3 max-h-72 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2 pr-1">
          {candidates.map((c) => {
            const on = picked.includes(c.key);
            return (
              <button
                key={c.key}
                onClick={() => toggle(c.key)}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-left cursor-pointer ${on ? 'border-[#5A636D] bg-[#22272C]' : 'border-[#2A2F35] bg-[#15181B]'}`}
              >
                <span className={`w-4 h-4 shrink-0 rounded border flex items-center justify-center ${on ? 'bg-white border-white' : 'border-[#4A525B]'}`}>
                  {on && <Check className="w-3 h-3 text-[#16181B]" />}
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] text-white truncate">{c.work.title || '未命名的歌'}</span>
                  <span className="block text-[11px] text-[#6C7582]">{new Date(c.work.createdAt).toLocaleDateString('zh-CN')}{Number(c.work.songIndex) === 1 ? ' · B 面' : ''}</span>
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-[11px] text-[#8C939E]">公开后，拿到链接的人都能听这些歌，不会看到你的微信号等任何账号信息。随时可以关掉。</p>
        {msg && <p className="mt-2 text-[12px] text-[#FF6B6B]">{msg}</p>}
        <div className="mt-4 flex gap-2 justify-end">
          <button onClick={() => setEditing(false)} className="px-3 py-1.5 rounded-lg text-xs text-[#A4ACB8] cursor-pointer">取消</button>
          <button
            disabled={busy || !picked.length}
            onClick={() => void save(true)}
            className="px-4 py-1.5 rounded-lg bg-white text-[#16181B] text-xs font-semibold disabled:opacity-40 cursor-pointer"
          >
            {page?.enabled ? '保存' : '公开我的主页'}
          </button>
        </div>
      </div>
    );
  }

  if (!page?.enabled) {
    return (
      <div className="p-4 rounded-2xl bg-[#181B1E] border border-[#2E3339] flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <Globe className="w-5 h-5 shrink-0 text-[#A4ACB8]" />
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-white">我的歌曲主页</p>
            <p className="text-[12px] text-[#8C939E]">挑几首歌放到一个页面，发到微信群或朋友圈，朋友点开就能听，还能自己做一首</p>
          </div>
        </div>
        <button onClick={startEdit} className="shrink-0 px-3 py-1.5 rounded-lg bg-white text-[#16181B] text-xs font-semibold cursor-pointer">
          做一个
        </button>
      </div>
    );
  }

  return (
    <div className="p-4 rounded-2xl bg-[#181B1E] border border-[#2E3339] flex flex-col sm:flex-row gap-4 sm:items-center">
      {qr && <img src={qr} alt="主页二维码" className="w-28 h-28 shrink-0 rounded-lg bg-white p-1 self-center" />}
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold text-white">我的歌曲主页 · 已公开 {page.picks.length} 首</p>
        <p className="mt-0.5 text-[12px] text-[#8C939E]">用手机微信扫左边的码打开，再转发给朋友或发朋友圈；也可以复制链接</p>
        <div className="mt-2 flex items-center gap-2">
          <code className="min-w-0 truncate px-2 py-1 rounded bg-[#111315] border border-[#2A2F35] text-[12px] text-[#C3C9D1]">{url}</code>
          <button onClick={() => void copy()} className="shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#353D46] text-xs text-[#D2D8E0] hover:bg-[#242A30] cursor-pointer">
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}{copied ? '已复制' : '复制'}
          </button>
          <a href={url} target="_blank" rel="noreferrer" className="shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#353D46] text-xs text-[#D2D8E0] hover:bg-[#242A30]">
            <ExternalLink className="w-3.5 h-3.5" />打开
          </a>
        </div>
        {msg && <p className="mt-2 text-[12px] text-[#FF6B6B]">{msg}</p>}
        <div className="mt-3 flex gap-3">
          <button onClick={startEdit} className="flex items-center gap-1 text-xs text-[#A4ACB8] hover:text-white cursor-pointer"><Pencil className="w-3.5 h-3.5" />换歌 / 改标题</button>
          <button disabled={busy} onClick={() => void turnOff()} className="text-xs text-[#6C7582] hover:text-[#A4ACB8] cursor-pointer">关闭公开</button>
        </div>
      </div>
    </div>
  );
};
