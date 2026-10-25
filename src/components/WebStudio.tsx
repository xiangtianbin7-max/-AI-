import React, { useEffect, useRef, useState } from 'react';
import { Mic, Square, Play, Pause, Upload, Download, Share2, Scissors, QrCode, Music2, X, Heart } from 'lucide-react';
import { appStore, ORDER_PACKAGES } from '../services/store';
import { audioEngine } from '../services/audioEngine';
import { experienceApi, trackEvent, authHeaders, API_VERSION_PREFIX, type GenerationKnobs } from '../services/api';
import { copyText } from '../services/clipboard';
import { MUSIC_STYLES, MOOD_PRESETS, TRACK_PRESETS } from '../services/musicData';
import { SongWork } from '../types';
import { AudioExportModal } from './AudioExportModal';
import { MVMakerModal } from './MVMakerModal';
import { ShareExportPage } from '../pages/ShareExportPage';
import { PrivacyPage } from '../pages/PrivacyPage';
import './web-studio.css';
type Work = SongWork & {
    shareToken?: string;
    readOnly?: boolean;
};
const time = (s: number) => `${Math.floor((s || 0) / 60)}:${String(Math.floor((s || 0) % 60)).padStart(2, '0')}`;
const busyTask = (s?: string) => ['validating', 'queued', 'generating', 'post_processing'].includes(s || '');
export function WebStudio({ onOpenPayModal }: {
    onOpenPayModal: (sku?: string) => void;
}) {
    const [, tick] = useState(0);
    const [nav, setNav] = useState<'studio' | 'mine' | 'featured' | 'pricing'>('studio');
    const [selected, setSelected] = useState<Work | null>(null), [featured, setFeatured] = useState<Work[]>([]), [featuredLoaded, setFeaturedLoaded] = useState(false), [notice, setNotice] = useState('');
    const [recording, setRecording] = useState(false), [seconds, setSeconds] = useState(0), [upload, setUpload] = useState(appStore.getCurrentUpload());
    const [style, setStyle] = useState('folk'), [mood, setMood] = useState('healing'), [track, setTrack] = useState('guitar'), [gender, setGender] = useState(''), [length, setLength] = useState(180);
    const [weight, setWeight] = useState(.52), [weird, setWeird] = useState(.68), [creativity, setCreativity] = useState(3), [negative, setNegative] = useState('');
    const [playing, setPlaying] = useState(false), [position, setPosition] = useState(0), [duration, setDuration] = useState(0), [variant, setVariant] = useState<'short' | 'full'>('short'), [volume, setVolume] = useState(.85), [speed, setSpeed] = useState(1);
    const [clipStart, setClipStart] = useState(0), [clipEnd, setClipEnd] = useState(25), [clipUrl, setClipUrl] = useState(''), [clipping, setClipping] = useState(false), [title, setTitle] = useState(''), [shareText, setShareText] = useState('');
    const [exportOpen, setExportOpen] = useState(false), [mvOpen, setMvOpen] = useState(false), [posterOpen, setPosterOpen] = useState(false);
    const [syncOpen, setSyncOpen] = useState(false), [qr, setQr] = useState(''), [syncStatus, setSyncStatus] = useState(''), [syncAttempt, setSyncAttempt] = useState(0);
    const [privacyOpen, setPrivacyOpen] = useState(false);
    const controlsTouched = useRef(false);
    const audio = useRef<HTMLAudioElement>(null), stopAt = useRef<number | null>(null), autoPair = useRef(false), autoplay = useRef(false), heard = useRef({ seconds: 0, at: 0, pos: 0, sent: false });
    const recordStarted = useRef(0), recordingRef = useRef(false), lastResult = useRef(''), fileRef = useRef<HTMLInputElement>(null);
    const task = appStore.getCurrentTask(), works = appStore.getWorks().filter(w => !w.isSimulated), busy = busyTask(task?.status), remaining = appStore.getRemainingGenerations().count;
    useEffect(() => { trackEvent('visit'); return appStore.subscribe(() => tick(n => n + 1)); }, []);
    useEffect(() => { let active = true; experienceApi('/creative-config').then(c => { if (active && !controlsTouched.current) {
        setWeight(c.music.style_weight);
        setWeird(c.music.weirdness_constraint);
        setCreativity(c.music.aug_creativity);
    } }).catch(() => { }); return () => { active = false; }; }, []);
    useEffect(() => {
        const q = new URLSearchParams(location.search), job = q.get('job');
        if (!job)
            return;
        experienceApi(`/task/${encodeURIComponent(job)}?shareToken=${encodeURIComponent(q.get('shareToken') || '')}`).then(j => {
            const index = Math.max(0, Math.min(1, Number(q.get('side')) || 0)), s = j.songs?.[index];
            if (!s)
                throw Error('这首歌暂时无法打开');
            setSelected({ id: `${job}_${index}`, jobId: job, songIndex: index, userId: '', taskId: job, title: s.title || j.title || '朋友分享的歌', styleKey: '', styleName: 'AI 创作', coverUrl: s.coverUrl || '', audioUrl: s.mp3Url || s.audioUrl, durationMs: (s.durationSec || s.duration || 0) * 1000, shortAudioUrl: s.short?.mp3Url || s.short?.audioUrl, lyrics: String(j.lyrics || '').split('\n'), story: '', inputDescription: '', createdAt: '', sharesCount: 0, moderationStatus: 'approved', readOnly: !!j.sharedReadOnly, shareToken: q.get('shareToken') || j.shareToken || '' });
            trackEvent('share_open', job);
            trackEvent('result_view', job);
        }).catch(e => setNotice(e.message));
    }, []);
    useEffect(() => {
        if (task?.status === 'succeeded' && task.resultWorkId && lastResult.current !== task.id) {
            const r = appStore.getWorks().find(w => w.id === task.resultWorkId);
            if (r) {
                lastResult.current = task.id;
                const first = appStore.getWorks().filter(w => w.jobId === r.jobId).sort((a, b) => (a.songIndex || 0) - (b.songIndex || 0))[0] || r;
                autoplay.current = true;
                autoPair.current = true;
                setVariant(first.shortAudioUrl ? 'short' : 'full');
                setSelected(first);
                setNav('studio');
                trackEvent('result_view', first.jobId);
            }
        }
    }, [task?.status, task?.resultWorkId]);
    useEffect(() => { setTitle(selected?.title || ''); setPosition(0); setClipUrl(''); setClipStart(0); setClipEnd(Math.min(25, (selected?.durationMs || 25000) / 1000)); setShareText(''); }, [selected?.id]);
    const src = selected ? (variant === 'short' && selected.shortAudioUrl ? selected.shortAudioUrl : selected.mp3Url || selected.audioUrl) : '';
    useEffect(() => { stopAt.current = null; setPlaying(false); heard.current = { seconds: 0, at: 0, pos: 0, sent: false }; if (audio.current) {
        audio.current.load();
        if (autoplay.current) {
            autoplay.current = false;
            void audio.current.play().catch(() => setNotice('歌曲已做好，点播放键开始试听'));
        }
    } }, [src, nav]);
    useEffect(() => { if (audio.current) {
        audio.current.volume = volume;
        audio.current.playbackRate = speed;
    } }, [volume, speed, src, nav]);
    useEffect(() => { if (!recording)
        return; const t = setInterval(() => { const s = Math.floor((Date.now() - recordStarted.current) / 1000); setSeconds(s); if (s >= 30)
        void stopRecord(); }, 200); return () => clearInterval(t); }, [recording]);
    useEffect(() => () => { if (recordingRef.current)
        void audioEngine.stopRecording(); }, []);
    useEffect(() => { if (nav !== 'featured')
        return; let active = true; setFeaturedLoaded(false); experienceApi('/featured').then(r => { if (active) {
        setFeatured(r.works.map((w: any) => ({ ...w, userId: '', taskId: w.jobId, styleKey: '', lyrics: [], story: '', inputDescription: '', createdAt: '', sharesCount: 0, moderationStatus: 'approved', readOnly: true })));
        setFeaturedLoaded(true);
    } }).catch(e => { if (active) {
        setFeaturedLoaded(true);
        setNotice(e.message);
    } }); return () => { active = false; }; }, [nav]);
    useEffect(() => {
        if (!syncOpen)
            return;
        let active = true, timer: ReturnType<typeof setTimeout>, objectUrl = '';
        setQr('');
        setSyncStatus('正在获取微信小程序码…');
        const poll = async (id: string, expires: number) => { try {
            const r = await experienceApi(`/sync/${id}/exchange`, { method: 'POST' });
            if (!active)
                return;
            if (r.status === 'approved') {
                audio.current?.pause();
                setSelected(null);
                await appStore.adoptRemoteSession(r.token, r.userId);
                if (active) {
                    setSyncStatus('同步成功，已登录微信账号');
                    setNotice('作品和创作额度已刷新');
                    setNav('mine');
                }
                return;
            }
            if (r.status === 'expired' || Date.now() > expires) {
                setSyncStatus('二维码已过期，请刷新');
                return;
            }
            timer = setTimeout(() => void poll(id, expires), 2500);
        }
        catch (e) {
            if (active)
                setSyncStatus((e as Error).message + '，请刷新重试');
        } };
        void (async () => { try {
            const s = await experienceApi('/sync', { method: 'POST' });
            if (!active)
                return;
            const r = await fetch(`${API_VERSION_PREFIX}/sync/${s.id}/code`, { headers: authHeaders(), signal: AbortSignal.timeout(15000) });
            if (!r.ok)
                throw Error('小程序码暂不可用，请稍后刷新');
            objectUrl = URL.createObjectURL(await r.blob());
            if (!active) {
                URL.revokeObjectURL(objectUrl);
                return;
            }
            setQr(objectUrl);
            setSyncStatus('请用微信扫一扫，并在小程序中确认');
            void poll(s.id, s.expires);
        }
        catch (e) {
            if (active)
                setSyncStatus((e as Error).message);
        } })();
        return () => { active = false; clearTimeout(timer); if (objectUrl)
            URL.revokeObjectURL(objectUrl); };
    }, [syncOpen, syncAttempt]);
    async function startRecord() { setNotice(''); if (busy)
        return; if (!await audioEngine.startRecording()) {
        setNotice('请允许浏览器使用麦克风，也可以上传录音');
        return;
    } audio.current?.pause(); recordStarted.current = Date.now(); recordingRef.current = true; setSeconds(0); setRecording(true); }
    async function stopRecord() { if (!recordingRef.current)
        return; recordingRef.current = false; setRecording(false); const r = await audioEngine.stopRecording(); if (r.isFallback || r.durationMs < 5000 || r.durationMs > 31000) {
        setNotice('请录下 5–30 秒真实声音，推荐 8–15 秒');
        return;
    } acceptUpload(r.blob, r.url, r.durationMs); }
    function acceptUpload(blob: Blob, url: string, durationMs: number) { if (upload?.audioBlobUrl?.startsWith('blob:'))
        URL.revokeObjectURL(upload.audioBlobUrl); const value = { id: crypto.randomUUID(), userId: appStore.getUser().id, objectKey: '', durationMs, audioBlob: blob, audioBlobUrl: url, mimeType: blob.type, status: 'ready' as const, createdAt: new Date().toISOString() }; appStore.setCurrentUpload(value); setUpload(value); trackEvent('record_valid'); setNotice('声音已收到，选好曲风后点“生成 A/B 两首歌”'); }
    function uploadFile(file?: File) { if (!file)
        return; if (file.size > 10 * 1024 * 1024) {
        setNotice('请选择 10MB 以内的音频');
        return;
    } const url = URL.createObjectURL(file), probe = new Audio(); probe.preload = 'metadata'; probe.onloadedmetadata = () => { if (!Number.isFinite(probe.duration) || probe.duration < 5 || probe.duration > 30) {
        URL.revokeObjectURL(url);
        setNotice('上传音频需要 5–30 秒');
    }
    else
        acceptUpload(file, url, probe.duration * 1000); probe.removeAttribute('src'); probe.load(); }; probe.onerror = () => { URL.revokeObjectURL(url); setNotice('无法读取音频，请换一个 MP3、M4A 或 WAV 文件'); }; probe.src = url; }
    function generate() { if (!upload) {
        setNotice('先录下或上传 5–30 秒声音');
        return;
    } const knobs: GenerationKnobs = { style: MUSIC_STYLES.find(s => s.id === style)?.sunoTag, structureMood: MOOD_PRESETS.find(s => s.id === mood)?.sunoMood, instruments: TRACK_PRESETS.find(s => s.id === track)?.sunoInstrument, makeInstrumental: track === 'instrumental', durationSec: length, negativeTags: negative, sliders: { style_weight: weight, weirdness_constraint: weird, aug_creativity: creativity }, ...(gender ? { vocalGender: gender as 'm' | 'f' } : {}) }; const r = appStore.startGenerationTask(style, '自录声音', knobs); if (!r.success) {
        if (r.error === 'INSUFFICIENT_CREDITS') {
            trackEvent('pay_view');
            setNav('pricing');
        }
        setNotice(r.error === 'INSUFFICIENT_CREDITS' ? '创作额度已用完，可以购买创作包' : '已有创作任务，请等待完成');
    }
    else
        trackEvent('generate_submit'); }
    function choose(w: Work, play = true) { autoPair.current = false; if (selected?.id === w.id && nav === 'studio') {
        autoplay.current = false;
        togglePlay();
        return;
    } autoplay.current = play; setSelected(w); setVariant(w.shortAudioUrl ? 'short' : 'full'); setNav('studio'); if (!w.readOnly)
        appStore.setCurrentPlayingWork(w); trackEvent('result_view', w.jobId); }
    function togglePlay() { autoPair.current = false; if (!audio.current)
        return; if (playing)
        audio.current.pause();
    else
        void audio.current.play().catch(() => setNotice('音频暂未播放，请检查网络后重试')); }
    function ended() { setPlaying(false); if (autoPair.current && selected?.songIndex === 0) {
        const next = works.find(w => w.jobId === selected.jobId && w.songIndex === 1);
        if (next?.shortAudioUrl) {
            autoplay.current = true;
            setSelected(next);
            setVariant('short');
            return;
        }
    } autoPair.current = false; }
    function progress() { const a = audio.current; if (!a)
        return; setPosition(a.currentTime); const h = heard.current, now = Date.now(), moved = a.currentTime - h.pos; if (!a.paused && moved > 0 && moved < 3)
        h.seconds += Math.min(moved, Math.max(0, (now - h.at) / 1000)); h.at = now; h.pos = a.currentTime; if (h.seconds >= 10 && !h.sent) {
        h.sent = true;
        trackEvent('listen_10', selected?.jobId);
    } if (stopAt.current !== null && a.currentTime >= stopAt.current) {
        a.pause();
        stopAt.current = null;
    } }
    function previewClip() { if (!audio.current)
        return; autoPair.current = false; setVariant('full'); setTimeout(() => { if (audio.current) {
        audio.current.currentTime = clipStart;
        stopAt.current = clipEnd;
        void audio.current.play().catch(() => setNotice('点播放键重试'));
    } }, 100); }
    async function makeClip() { if (!selected?.jobId || clipping)
        return; setClipping(true); try {
        const r = await experienceApi(`/clips/${encodeURIComponent(selected.jobId)}/${selected.songIndex || 0}`, { method: 'POST', body: JSON.stringify({ start: clipStart, duration: clipEnd - clipStart }), signal: AbortSignal.timeout(60000) });
        setClipUrl(r.url);
        setNotice('剪辑已生成，原歌曲保留');
    }
    catch (e) {
        setNotice((e as Error).message);
    }
    finally {
        setClipping(false);
    } }
    async function share() { if (!selected?.jobId)
        return; try {
        const j = selected.shareToken ? { shareToken: selected.shareToken } : await experienceApi(`/task/${encodeURIComponent(selected.jobId)}`);
        if (!j.shareToken)
            throw Error('分享链接暂不可用');
        const url = new URL(location.origin);
        url.search = new URLSearchParams({ job: selected.jobId, side: String(selected.songIndex || 0), shareToken: j.shareToken }).toString();
        const text = `听听我的歌《${selected.title}》\n${url}`;
        setShareText(text);
        trackEvent('share_intent', selected.jobId);
        setNotice(await copyText(text) ? '链接已复制，粘贴发给朋友' : '请选中下方文案并复制');
    }
    catch (e) {
        setNotice((e as Error).message);
    } }
    async function publish(consent: boolean) { if (!selected)
        return; try {
        await experienceApi(`/works/${encodeURIComponent(selected.id)}/publication`, { method: 'POST', body: JSON.stringify({ consent }) });
        setNotice(consent ? '已申请公开，后台选入后会展示在精选作品库' : '已撤回公开并从精选库下架');
    }
    catch (e) {
        setNotice((e as Error).message);
    } }
    const peers = selected && !selected.readOnly ? works.filter(w => w.jobId === selected.jobId).sort((a, b) => (a.songIndex || 0) - (b.songIndex || 0)) : [];
    const validClip = clipStart >= 0 && clipEnd <= ((selected?.durationMs || 0) / 1000) && clipEnd - clipStart >= 5 && clipEnd - clipStart <= 60;
    return <div className="web-studio">
    <header className="ws-header"><a href="/" className="ws-brand"><Music2 /> 哼两句成歌 <small>HUM2.CN</small></a><nav>{([['studio', '音乐工作台'], ['mine', '我的作品'], ['featured', '精选作品'], ['pricing', '创作额度']] as const).map(([id, label]) => <button key={id} aria-current={nav === id ? 'page' : undefined} onClick={() => { setNav(id); if (id === 'pricing')
        trackEvent('pay_view'); }}>{label}</button>)}</nav><button disabled={busy || recording} onClick={() => setSyncOpen(true)}><QrCode size={16}/> 微信扫码同步</button></header>
    <main className="ws-main"><div className="ws-heading"><div><small>让生活里的声音，成为你的歌</small><h1>{nav === 'studio' ? '音乐工作台' : nav === 'mine' ? '我的作品' : nav === 'featured' ? '精选作品' : '继续，记录你的灵感'}</h1></div><span className="ws-credit">可用创作 {remaining} 次 · 每次 A/B 两首</span></div>
      {notice && <div role="status" className="ws-notice">{notice}<button aria-label="关闭提示" onClick={() => setNotice('')}><X size={16}/></button></div>}
      {nav === 'studio' && <div className="ws-layout"><section className="ws-panel" onChangeCapture={() => { controlsTouched.current = true; }}><div className="ws-panel-heading">01 / 声音与方向</div><h2>随便哼两句，变成你的歌</h2><p>哼唱、说话、雨声都可以。录下 5–30 秒，推荐 8–15 秒。</p>
        <div className="ws-record"><button className="ws-record-key" aria-label={recording ? '停止录音' : '开始录音'} disabled={busy} onClick={() => void (recording ? stopRecord() : startRecord())}>{recording ? <Square fill="currentColor"/> : <Mic size={28}/>}</button><div><strong>{recording ? `正在录音 ${seconds} 秒` : upload ? `声音已准备好 · ${time(upload.durationMs / 1000)}` : '点红键，开始录音'}</strong><small>{recording ? '再点一次结束，最多 30 秒' : '不会唱歌也没关系'}</small></div></div>
        <div className="ws-row"><button disabled={busy || recording} onClick={() => fileRef.current?.click()}><Upload size={15}/> 上传声音</button><input ref={fileRef} type="file" hidden accept="audio/*" onChange={e => uploadFile(e.target.files?.[0])}/>{upload && <button disabled={busy || recording} onClick={() => { appStore.setCurrentUpload(null); setUpload(null); }}>重录</button>}</div>
        {upload?.audioBlobUrl && <audio className="ws-original" controls src={upload.audioBlobUrl} preload="metadata" aria-label="试听原始录音"/>}
        <div className="ws-controls">{[['曲风', style, setStyle, MUSIC_STYLES], ['情绪', mood, setMood, MOOD_PRESETS], ['配器', track, setTrack, TRACK_PRESETS]].map(([label, value, set, list]: any) => <label key={label}>{label}<select value={value} onChange={e => set(e.target.value)}>{list.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>)}</div>
        <details className="ws-advanced"><summary>更多音乐控制</summary><div className="ws-controls"><label>人声<select value={gender} onChange={e => setGender(e.target.value)}><option value="">AI 推荐</option><option value="f">女声</option><option value="m">男声</option></select></label><label>目标时长<select value={length} onChange={e => setLength(Number(e.target.value))}><option value={150}>约 2 分 30 秒</option><option value={180}>约 3 分钟</option><option value={210}>约 3 分 30 秒</option></select></label></div>{[['风格强度', weight, setWeight, 1], ['变化度', weird, setWeird, 1], ['创意度', creativity, setCreativity, 4]].map(([label, value, set, max]: any) => <label className="ws-range" key={label}>{label}<output>{Number(value).toFixed(2)}</output><input type="range" min={0} max={max} step={.01} value={value} onChange={e => set(Number(e.target.value))}/></label>)}<label className="ws-label">避免的风格<input value={negative} maxLength={200} onChange={e => setNegative(e.target.value)} placeholder="例如：heavy metal, distorted guitar"/></label><p className="ws-fine">参数影响下一次创作。目标时长和听感以模型实际输出为准；强度、变化度和创意度由 Suno 适配器支持。</p></details>
        <button className="ws-primary ws-generate" disabled={!upload || busy || recording} onClick={generate}>{busy ? '正在为你创作…' : '生成 A/B 两首歌'}<span>使用 1 次创作</span></button>
        {busy && <div className="ws-wait"><strong>通常需要 40–90 秒</strong><p>{task?.statusMessage}</p><div>录音 <span>→</span> 生成 <span>→</span> 试听 <span>→</span> 分享</div><small>稍后可以在“我的作品”查看。</small></div>}{task?.status === 'failed' && <div role="alert"><p>{task.errorMessage || '生成未完成，请稍后重试'}</p>{task.errorCode === 'TIMEOUT' && task.jobId && <button onClick={() => void appStore.resumePendingGeneration()}>继续查询原任务</button>}</div>}
      </section><section className="ws-panel"><div className="ws-panel-heading">02 / 试听与编辑</div>{selected ? <><div className="ws-result-title"><small>{selected.readOnly ? '朋友与社区的声音' : '你的声音，有了两种可能'}</small><h2>{selected.title}</h2></div>
        {!!peers.length && <div className="ws-sides">{peers.map(w => <button className={selected.id === w.id ? 'active' : ''} key={w.id} onClick={() => choose(w)}><strong>{w.songIndex === 1 ? 'B 面' : 'A 面'} <Play size={13}/></strong><span>{w.title}</span></button>)}</div>}
        <div className="ws-cassette"><div className="ws-tape-label"><span>HUM TWO · STEREO</span><b>{selected.songIndex === 1 ? 'B' : 'A'}</b></div><div className="ws-tape-window"><div className="ws-spool" style={{ transform: `rotate(${position * 90}deg)` }}/><span>{time(position)}<small>{playing ? 'PLAY' : 'PAUSE'}</small></span><div className="ws-spool" style={{ transform: `rotate(${position * 90}deg)` }}/></div><small>YOUR VOICE, YOUR SONG</small></div>
        <div className="ws-row ws-versions">{selected.shortAudioUrl && <button className={variant === 'short' ? 'active' : ''} onClick={() => { autoPair.current = false; setVariant('short'); }}>高光试听</button>}<button className={variant === 'full' ? 'active' : ''} onClick={() => { autoPair.current = false; setVariant('full'); }}>完整版</button></div>
        <audio ref={audio} src={src} preload="metadata" onPlay={() => { setPlaying(true); heard.current.at = Date.now(); trackEvent('play_started', selected.jobId); }} onPause={() => setPlaying(false)} onTimeUpdate={progress} onDurationChange={() => setDuration(audio.current?.duration || 0)} onEnded={ended} onError={() => { setPlaying(false); setNotice('音频暂时不可用，请刷新作品库后重试'); }}/>
        <div className="ws-time"><span>{time(position)}</span><span>{time(duration)}</span></div><input className="ws-timeline" aria-label="播放进度" type="range" min={0} max={Number.isFinite(duration) ? duration : 0} step={.1} value={position} onChange={e => { autoPair.current = false; stopAt.current = null; if (audio.current)
                audio.current.currentTime = Number(e.target.value); setPosition(Number(e.target.value)); }}/>
        <div className="ws-transport"><button onClick={() => { if (audio.current)
                audio.current.currentTime = 0; }}>↻ 重听</button><button className="ws-play" onClick={togglePlay} aria-label={playing ? '暂停' : '播放'}>{playing ? <Pause fill="currentColor"/> : <Play fill="currentColor"/>}</button><button onClick={() => { appStore.toggleLikeWork(selected.id); tick(n => n + 1); }} disabled={selected.readOnly} aria-label="收藏"><Heart size={19} fill={works.find(w => w.id === selected.id)?.isLiked ? 'currentColor' : 'none'}/></button></div>
        <div className="ws-player-options"><label>音量<input aria-label="音量" type="range" min={0} max={1} step={.05} value={volume} onChange={e => setVolume(Number(e.target.value))}/></label><label>速度<select value={speed} onChange={e => setSpeed(Number(e.target.value))}>{[.75, 1, 1.25, 1.5].map(s => <option key={s} value={s}>{s}×</option>)}</select></label></div>
        <div className="ws-row ws-actions"><button className="ws-primary" onClick={() => void share()}><Share2 size={16}/> 分享</button>{!selected.readOnly && <><button onClick={() => setExportOpen(true)}><Download size={16}/> MP3 / WAV</button><button onClick={() => { audio.current?.pause(); appStore.setCurrentPlayingWork(selected); setMvOpen(true); }}>音乐短片</button></>}</div>{shareText && <textarea className="ws-sharetext" readOnly value={shareText} aria-label="分享文案与链接"/>}
        <details className="ws-advanced"><summary>歌词与作品信息</summary><div className="ws-lyrics">{selected.lyrics?.join('\n') || '这首作品暂时没有歌词'}</div>{!selected.readOnly && <><label className="ws-label">歌名<input value={title} maxLength={30} onChange={e => setTitle(e.target.value)}/></label><div className="ws-row"><button onClick={() => { if (appStore.renameWork(selected.id, title)) {
                setSelected({ ...selected, title: title.trim() });
                setNotice('歌名已保存');
            } }}>保存歌名</button><button onClick={() => { appStore.setCurrentPlayingWork(selected); setPosterOpen(true); }}>分享海报</button></div><p className="ws-fine">修改歌名不会改变演唱内容。改变曲风、歌词或配器需要重新创作。</p></>}</details>
        {!selected.readOnly && <><details className="ws-advanced"><summary><Scissors size={15}/> 剪辑分享片段</summary><p>选取 5–60 秒，试听后导出。原歌曲会保留。</p><div className="ws-controls"><label>开始 / 秒<input type="number" min={0} step={.1} value={clipStart} onChange={e => { setClipStart(Number(e.target.value)); setClipUrl(''); }}/></label><label>结束 / 秒<input type="number" min={clipStart + 5} max={Math.min(clipStart + 60, selected.durationMs / 1000)} step={.1} value={clipEnd} onChange={e => { setClipEnd(Number(e.target.value)); setClipUrl(''); }}/></label></div><div className="ws-row"><button disabled={!validClip} onClick={previewClip}>试听选区</button><button disabled={clipping || !validClip} onClick={() => void makeClip()}>{clipping ? '正在剪辑…' : '生成 MP3 片段'}</button></div>{clipUrl && <div className="ws-clip"><audio controls src={clipUrl}/><a href={clipUrl} download={`${selected.title}-剪辑.mp3`}>下载剪辑 MP3</a></div>}</details><details className="ws-advanced"><summary>作品公开设置</summary><p>同意后，运营人员可将这首歌放入公开精选库。随时可以撤回。</p><div className="ws-row"><button onClick={() => void publish(true)}>同意公开并申请精选</button><button onClick={() => void publish(false)}>撤回公开</button></div></details></>}
      </> : <div className="ws-empty"><Music2 size={42}/><h2>你的第一首歌，从一段声音开始</h2><p>录音 → 生成 → 试听 → 分享</p><small>完成后，这里会出现 A 面和 B 面，先听听最精彩的一段。</small></div>}</section></div>}
      {(nav === 'mine' || nav === 'featured') && <><div className="ws-library-head"><p>{nav === 'mine' ? '微信扫码后，可在这里找回小程序创作的作品。' : '用户授权公开、运营选入的真实作品。'}</p><button onClick={() => { if (nav === 'mine')
        void appStore.syncWorksFromServer();
    else
        setNav('studio'); }}>{nav === 'mine' ? '刷新作品库' : '去创作'}</button></div><div className="ws-library">{(nav === 'mine' ? works : featured).map(w => <article className="ws-work" key={w.id}><div className="ws-work-art">{w.coverUrl ? <img src={w.coverUrl} alt="" loading="lazy"/> : <Music2 size={36}/>}<button aria-label={`播放 ${w.title}`} disabled={w.archived} onClick={() => choose(w)}><Play fill="currentColor"/></button></div><small>{w.songIndex === 1 ? 'B 面' : 'A 面'} · {time(w.durationMs / 1000)}</small><h2>{w.title}</h2><p>{w.archived ? '音频已归档' : w.styleName || 'AI 创作'}</p></article>)}</div>{!(nav === 'mine' ? works.length : featured.length) && <div className="ws-empty"><Music2 size={36}/><h2>{nav === 'mine' ? '还没有读取到作品' : featuredLoaded ? '暂无已授权精选作品' : '正在读取精选作品…'}</h2><p>{nav === 'mine' ? '请扫码同步微信账号，或录一段声音开始创作。' : '作品需要作者同意公开后，才能由后台选入。'}</p>{nav === 'mine' && <button onClick={() => setSyncOpen(true)}>微信扫码同步</button>}</div>}</>}
      {nav === 'pricing' && <div className="ws-pricing">{ORDER_PACKAGES.map(p => <section className="ws-panel" key={p.sku}><small>{p.tag}</small><h2>{p.title}</h2><strong>¥{(p.amountFen / 100).toFixed(1)}</strong><p>{p.credits} 次创作 · 每次 A/B 两首</p><p>支持分享、剪辑与音频下载。</p><button className="ws-primary" onClick={() => { trackEvent('pay_start'); onOpenPayModal(p.sku); }}>购买创作包</button></section>)}</div>}
    </main><footer className="ws-footer">哼两句成歌 · AI 生成音乐 <button onClick={() => setPrivacyOpen(true)}>隐私政策</button></footer>
    {syncOpen && <div className="ws-modal-backdrop"><section className="ws-modal" role="dialog" aria-modal="true" aria-label="微信扫码同步"><button className="ws-modal-close" aria-label="关闭" onClick={() => setSyncOpen(false)}><X /></button><small>手机与电脑，同一份灵感</small><h2>微信扫一扫，同步作品</h2>{qr ? <img src={qr} alt="用微信扫描此小程序码并确认登录"/> : <div className="ws-qr-placeholder"><QrCode size={60}/></div>}<p role="status">{syncStatus}</p><small>二维码 2 分钟有效。电脑将使用微信账号的作品和额度，当前网页资产仍保留在原账号。</small><button onClick={() => setSyncAttempt(n => n + 1)}>刷新二维码</button></section></div>}
    <AudioExportModal isOpen={exportOpen} work={selected} onClose={() => setExportOpen(false)}/><MVMakerModal isOpen={mvOpen} work={selected} user={appStore.getUser()} onClose={() => setMvOpen(false)} onOpenPayModal={() => onOpenPayModal()} onOpenShareModal={() => { setMvOpen(false); void share(); }}/>
    {posterOpen && <div className="ws-modal-backdrop"><section className="ws-poster-modal"><button onClick={() => setPosterOpen(false)}>关闭海报</button><ShareExportPage onNavigate={() => setPosterOpen(false)}/></section></div>}
    {privacyOpen && <div className="ws-modal-backdrop"><section className="ws-poster-modal"><button onClick={() => setPrivacyOpen(false)}>关闭隐私政策</button><PrivacyPage onNavigate={() => setPrivacyOpen(false)}/></section></div>}
  </div>;
}
