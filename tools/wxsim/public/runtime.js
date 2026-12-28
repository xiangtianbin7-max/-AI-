/* 小程序本地模拟运行时：App / Page / Component、页面栈、wx.* 模拟、本地假后端。
 * 只用于走查视觉与交互。所有"分享/保存/支付"都只弹出模拟提示，不会真正发生。 */
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ───────── 模块加载 ─────────
  const moduleCache = {};
  const bundles = {};
  window.__wxDefine = (entry, defs) => { bundles[entry] = defs; Object.assign(allDefs, defs); };
  const allDefs = {};
  function norm(from, req) {
    const parts = (from.split('/').slice(0, -1).join('/') + '/' + req).split('/');
    const out = [];
    for (const p of parts) { if (!p || p === '.') continue; if (p === '..') out.pop(); else out.push(p); }
    let r = out.join('/');
    if (!r.endsWith('.js')) r += '.js';
    return r;
  }
  function requireFrom(from) {
    return (req) => {
      const id = norm(from, req);
      if (moduleCache[id]) return moduleCache[id].exports;
      const def = allDefs[id];
      if (!def) throw new Error('模块未打包：' + id);
      const module = { exports: {} };
      moduleCache[id] = module;
      def(module, module.exports, requireFrom(id));
      return module.exports;
    };
  }
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
  }
  async function loadBundle(entry) {
    if (!bundles[entry]) await loadScript('/bundle/' + entry + '?t=' + Date.now());
    return requireFrom('')(entry);
  }
  const textCache = {};
  async function fetchText(p) {
    if (textCache[p] != null) return textCache[p];
    const r = await fetch('/mp/' + p, { cache: 'no-store' });
    textCache[p] = r.ok ? await r.text() : '';
    return textCache[p];
  }
  async function fetchJSON(p) { try { return JSON.parse(await fetchText(p) || '{}'); } catch (e) { return {}; } }

  // WXSS：@import 内联、page 选择器替换、rpx 换算
  async function loadWxss(p, seen = new Set()) {
    if (seen.has(p)) return '';
    seen.add(p);
    let css = await fetchText(p);
    const dir = p.split('/').slice(0, -1).join('/');
    const imports = [...css.matchAll(/@import\s+["']([^"']+)["']\s*;/g)];
    for (const m of imports) {
      const sub = norm(dir + '/x', m[1]).replace(/\.js$/, '');
      css = css.replace(m[0], await loadWxss(sub, seen));
    }
    css = css.replace(/(^|[\s,}])page(?=[\s,{.:])/g, '$1.wx-page');
    return WXML.cssRpx(css);
  }

  // ───────── 模拟存储 ─────────
  const STORE = 'wxsim_storage_v1';
  const store = () => { try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch (e) { return {}; } };
  const saveStore = (s) => localStorage.setItem(STORE, JSON.stringify(s));

  // ───────── 界面：toast / modal / 相册选择器 ─────────
  const ui = {
    toastTimer: null,
    toast(title, icon, duration = 1500) {
      const t = $('#sim-toast');
      t.innerHTML = (icon === 'success' ? '<div class="sim-toast__icon">✓</div>' : icon === 'loading' ? '<div class="sim-toast__icon sim-spin">◌</div>' : '') + '<div>' + esc(title || '') + '</div>';
      t.className = 'sim-toast show' + (icon && icon !== 'none' ? ' sim-toast--icon' : '');
      clearTimeout(this.toastTimer);
      if (duration > 0) this.toastTimer = setTimeout(() => { t.className = 'sim-toast'; }, duration);
    },
    hideToast() { $('#sim-toast').className = 'sim-toast'; },
    modal({ title, content, showCancel = true, confirmText = '确定', cancelText = '取消' }) {
      return new Promise((resolve) => {
        const m = $('#sim-modal');
        m.innerHTML = `<div class="sim-modal__box">${title ? `<div class="sim-modal__t">${esc(title)}</div>` : ''}<div class="sim-modal__c">${esc(content || '').replace(/\n/g, '<br>')}</div><div class="sim-modal__btns">${showCancel ? `<button data-r="0">${esc(cancelText)}</button>` : ''}<button data-r="1" class="ok">${esc(confirmText)}</button></div></div>`;
        m.className = 'sim-modal show';
        m.onclick = (e) => {
          const b = e.target.closest('button');
          if (!b) return;
          m.className = 'sim-modal';
          resolve(b.dataset.r === '1');
        };
      });
    },
    sheet(items) {
      return new Promise((resolve) => {
        const m = $('#sim-modal');
        m.innerHTML = `<div class="sim-sheet">${items.map((x, i) => `<button data-i="${i}">${esc(x)}</button>`).join('')}<button data-i="-1" class="cancel">取消</button></div>`;
        m.className = 'sim-modal show sim-modal--sheet';
        m.onclick = (e) => {
          const b = e.target.closest('button');
          if (!b) { if (e.target === m) { m.className = 'sim-modal'; resolve(-1); } return; }
          m.className = 'sim-modal';
          resolve(Number(b.dataset.i));
        };
      });
    },
    async pickPhotos(count) {
      const names = await (await fetch('/photos/list')).json();
      return new Promise((resolve) => {
        const m = $('#sim-modal');
        const chosen = [];
        m.innerHTML = `<div class="sim-picker"><div class="sim-picker__head"><b>选择照片（模拟相册）</b><span>最多 ${count} 张</span></div><div class="sim-picker__grid">${names.map((n) => `<div class="sim-picker__item" data-n="${esc(n)}"><img loading="lazy" src="/photos/${encodeURIComponent(n)}"><span></span></div>`).join('') || '<p>没有找到测试照片</p>'}</div><div class="sim-picker__foot"><button data-a="cancel">取消</button><button data-a="ok" class="ok">完成</button></div></div>`;
        m.className = 'sim-modal show';
        m.onclick = (e) => {
          const item = e.target.closest('.sim-picker__item');
          if (item) {
            const n = item.dataset.n;
            const at = chosen.indexOf(n);
            if (at >= 0) chosen.splice(at, 1); else if (chosen.length < count) chosen.push(n);
            m.querySelectorAll('.sim-picker__item').forEach((el) => {
              const k = chosen.indexOf(el.dataset.n);
              el.classList.toggle('on', k >= 0);
              el.querySelector('span').textContent = k >= 0 ? k + 1 : '';
            });
            m.querySelector('[data-a=ok]').textContent = chosen.length ? `完成（${chosen.length}）` : '完成';
            return;
          }
          const b = e.target.closest('button');
          if (!b) return;
          m.className = 'sim-modal';
          resolve(b.dataset.a === 'ok' ? chosen.slice() : null);
        };
      });
    },
  };
  function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  window.__simUI = ui;

  // ───────── 假后端 ─────────
  const SIM = 'wxsim_backend_v1';
  const sim = {
    get() { try { return JSON.parse(localStorage.getItem(SIM) || 'null') || this.fresh(); } catch (e) { return this.fresh(); } },
    fresh() { return { remaining: 1, trial: true, jobs: {}, works: [], nickname: '', genSeconds: 30, n: 0 }; },
    save(s) { localStorage.setItem(SIM, JSON.stringify(s)); },
  };
  window.__simBackend = sim;

  const LYRICS_A = ['[Verse]', '傍晚的风 吹过海边的路', '我随口哼着 没人听懂的旋律', '浪花把脚印 一遍遍抹去', '却抹不掉 这一刻的心跳', '[Chorus]', '把这段声音 留在八月', '海风吹过 你的笑脸', '就算跑调 也是我的歌', '唱给你听 唱给明天', '[Verse]', '城市的灯 一盏盏亮起', '耳机里循环 那一段呼吸', '[Chorus]', '把这段声音 留在八月', '海风吹过 你的笑脸'];
  const LYRICS_B = ['[Verse]', '早晨的光 落在窗台上', '咖啡的香味 叫醒我的梦想', '[Chorus]', '把这一刻 唱成一首歌', '不管明天 会不会更好', '每一个音符 都是我自己', '大声唱出来 世界在回应', '[Bridge]', '慢一点 再慢一点', '[Chorus]', '把这一刻 唱成一首歌'];
  function spans(lines, total, chorusStart) {
    const rows = lines.filter((l) => !/^\[/.test(l));
    const out = [];
    // 简化：第一段主歌从 14s 起每句 8.5s，第一段副歌从 chorusStart 起每句 6.2s
    let t = 14;
    let first = true;
    for (const l of lines) {
      if (/^\[Chorus\]/.test(l) && first) { t = Math.max(t, chorusStart); first = false; continue; }
      if (/^\[/.test(l)) { t += 4; continue; }
      const dur = t >= chorusStart && t < chorusStart + 26 ? 6.2 : 8.5;
      if (t >= total - 4) break;
      out.push({ text: l, start: t, end: Math.min(total, t + dur - 0.4) });
      t += dur;
    }
    return { rows, out };
  }
  // 模拟封面：A 面总有封面；B 面只有示例作品有封面，其余走「无封面」的生成式兜底，方便两种情况都能走查
  function coverFor(jobId, i) {
    if (i === 0) return location.origin + '/sim/simcover/a.svg';
    return jobId === 'job_demo' ? location.origin + '/sim/simcover/b.svg' : '';
  }
  function makeSongs(jobId) {
    const a = spans(LYRICS_A, 151, 52);
    const b = spans(LYRICS_B, 162, 58);
    const chorus = (sp, start) => sp.out.filter((l) => l.start >= start && l.start < start + 25);
    return [
      { title: '海风吹过的八月', styleName: '温暖民谣', durationSec: 151, audioUrl: '/audio/' + jobId + '_0.mp3', lyrics: LYRICS_A.join('\n'), lyricLineSpans: a.out,
        shortAvailable: true, short: { audioUrl: '/audio/' + jobId + '_0s.mp3', startSec: 52, durationSec: 25, chorusLineSpans: chorus(a, 52) }, workId: 'w_' + jobId + '_0', coverUrl: coverFor(jobId, 0) },
      { title: '把这一刻唱成歌', styleName: '阳光流行', durationSec: 162, audioUrl: '/audio/' + jobId + '_1.mp3', lyrics: LYRICS_B.join('\n'), lyricLineSpans: b.out,
        shortAvailable: true, short: { audioUrl: '/audio/' + jobId + '_1s.mp3', startSec: 58, durationSec: 25, chorusLineSpans: chorus(b, 58) }, workId: 'w_' + jobId + '_1', coverUrl: coverFor(jobId, 1) },
    ];
  }
  const STAGES = [[0.07, 'uploading'], [0.2, 'analyze'], [0.36, 'lyrics'], [0.44, 'submit'], [0.86, 'generating'], [0.97, 'storing']];
  function taskOf(jobId, s, shareToken) {
    let job = s.jobs[jobId];
    if (!job && jobId === 'job_demo') { job = s.jobs[jobId] = { createdAt: Date.now() - 3600e3, genSeconds: 1 }; sim.save(s); }
    if (!job) return null;
    const total = Math.max(5, job.genSeconds || 30) * 1000;
    const f = (Date.now() - job.createdAt) / total;
    const base = { jobId, createdAt: job.createdAt, inputDescription: '傍晚海边的哼唱', styleName: '温暖民谣', shareToken: 'sim_share_' + jobId, sharedReadOnly: !!shareToken };
    if (f < 1) {
      const st = (STAGES.find(([x]) => f < x) || [0, 'storing'])[1];
      return { ...base, status: 'running', stage: st, progress: Math.round(f * 96) + 2 };
    }
    if (!job.done) {
      job.done = true;
      const songs = makeSongs(jobId);
      songs.forEach((song, i) => {
        if (!s.works.find((w) => w.id === song.workId)) s.works.unshift({ id: song.workId, jobId, songIndex: i, title: song.title, styleName: song.styleName, durationSec: song.durationSec, createdAt: job.createdAt, starred: false, inputDescription: base.inputDescription });
      });
      sim.save(s);
    }
    const songs = makeSongs(jobId).map((song) => {
      const w = s.works.find((x) => x.id === song.workId);
      return w ? { ...song, title: w.title } : song;
    });
    // 好友视角：A 面模拟「作者做过分享短视频」（竖版视频 + 听整首歌时照片轮播）；B 面没有视频
    if (shareToken && songs[0]) songs[0] = { ...songs[0], mv: { videoUrl: '/simcover/none.mp4', variant: 'short', durationSec: 23, slides: ['/sim/simcover/a.svg', '/sim/simcover/b.svg'] } };
    return { ...base, status: 'success', stage: 'done', progress: 100, songs };
  }

  async function api(method, path, data, header) {
    await sleep(120 + Math.random() * 220);
    const s = sim.get();
    const ok = (body) => ({ statusCode: 200, data: body });
    let m;
    if (path.startsWith('/session')) return ok({ token: 'sim_token', userId: 'u_sim' });
    if (path.startsWith('/account/entries')) return ok({ entries: [] });
    if (path.startsWith('/account')) return ok({ remaining: s.remaining, trialAvailable: s.trial });
    if (path.startsWith('/upload')) return ok({ audioId: 'aud_sim' });
    if (path.startsWith('/audio/analyze')) {
      await sleep(1600);
      return ok({ analysisTicket: 'tk_sim', analysis: { recommendedStyle: 'folk', recommendedMood: 'healing', recommendedTrack: 'guitar', recommendationReason: 'AI 听到：嗓音温暖、节奏舒缓，推荐温暖民谣 + 木吉他' } });
    }
    if (path.startsWith('/generate/recovery')) return ok({ status: 'missing' });
    if (path.startsWith('/generate')) {
      if (!s.trial && s.remaining <= 0) return { statusCode: 402, data: { error: '创作额度不足', errorCode: 'INSUFFICIENT_CREDITS' } };
      if (s.trial) s.trial = false; else s.remaining -= 1;
      const jobId = 'job_' + Date.now().toString(36);
      s.jobs[jobId] = { createdAt: Date.now(), genSeconds: s.genSeconds };
      sim.save(s);
      return ok({ jobId });
    }
    if ((m = path.match(/^\/task\/([^/?]+)/))) {
      const t = taskOf(decodeURIComponent(m[1]), s, header && header['X-Share-Token']);
      return t ? ok(t) : { statusCode: 404, data: { error: '作品不存在' } };
    }
    // 模拟数据：前两首假装有朋友听过、有一位也做了一首（真实数字来自服务端 shareReach）
    if (path.startsWith('/works') && method === 'GET') return ok({ works: s.works.map((w, i) => ({ ...w, coverUrl: coverFor(w.jobId, w.songIndex), listens: i === 0 ? 3 : (i === 1 ? 1 : 0), made: i === 0 ? 1 : 0 })) });
    if (path.startsWith('/share/code') && method === 'POST') return ok({ ok: true, code: 'SimCode001', qrPath: '/simcover/minicode.svg' });
    if ((m = path.match(/^\/share\/resolve\/([0-9A-Za-z]{10})/))) return ok({ ok: true, jobId: 'job_demo', side: 0, shareToken: 'sim_share_job_demo' });
    if (path.startsWith('/wxpay/orders')) return ok({ orders: [] });
    if ((m = path.match(/^\/works\/([^/]+)\/rename/))) {
      const w = s.works.find((x) => x.id === decodeURIComponent(m[1]));
      if (w) w.title = data.title;
      sim.save(s);
      return ok({ ok: true });
    }
    if ((m = path.match(/^\/works\/([^/]+)\/star/))) {
      const w = s.works.find((x) => x.id === decodeURIComponent(m[1]));
      if (w) w.starred = !!data.starred;
      sim.save(s);
      return ok({ ok: true });
    }
    if (path.startsWith('/profile')) {
      if (method === 'PATCH') { s.nickname = data.nickname || ''; sim.save(s); }
      return ok({ nickname: s.nickname });
    }
    if ((m = path.match(/^\/video\/([^/]+)\/(\d+)/))) {
      await sleep(1800);
      const id = 'v' + Date.now().toString(36);
      const task = taskOf(decodeURIComponent(m[1]), s);
      const song = task && task.songs && task.songs[Number(m[2])];
      const variant = data.variant || 'short';
      window.__simVideos[id] = { frames: data.videoFrames || [], variant, index: Number(m[2]), duration: variant === 'full' ? song.durationSec : song.short.durationSec };
      return ok({ ok: true, videoUrl: '/simvideo/' + id, durationSec: window.__simVideos[id].duration, lyricsBurned: !!data.lyricsComposited, chargedCredits: 0 });
    }
    if (path.startsWith('/wxpay/status') || path.startsWith('/virtualpay/status')) return ok({ ready: false });
    return { statusCode: 404, data: { error: '模拟后端未实现：' + path } };
  }
  window.__simVideos = {};

  function songUrl(url) {
    const m = String(url).match(/\/download\/[^/]+\/(\d+)\?[^#]*variant=(short|full)/);
    if (m) return '/song/' + m[1] + '/' + m[2] + '.wav';
    if (/^sim-rec:/.test(url)) return '/song/0/short.wav';
    return url;
  }

  // ───────── wx.* 模拟 ─────────
  const cbs = (o, ok, res) => { try { (ok ? o.success : o.fail) && (ok ? o.success : o.fail)(res); } finally { o.complete && o.complete(res); } };
  let recorder = null;
  const winInfo = () => { const sc = $('#sim-screen'); const sw = sc.clientWidth; return { pixelRatio: 3, windowWidth: sw, windowHeight: sc.clientHeight, screenWidth: sw, screenHeight: $('.sim-phone').clientHeight, statusBarHeight: $('.sim-status').clientHeight }; };
  const wx = {
    getStorageSync(k) { const v = store()[k]; return v === undefined ? '' : v; },
    setStorageSync(k, v) { const s = store(); s[k] = v; saveStore(s); },
    removeStorageSync(k) { const s = store(); delete s[k]; saveStore(s); },
    getStorageInfoSync() { return { keys: Object.keys(store()) }; },
    getSystemInfoSync() { return Object.assign({ platform: 'devtools', system: 'Simulator' }, winInfo()); },
    getDeviceInfo() { return { platform: 'devtools' }; },
    getWindowInfo() { return winInfo(); },
    getAccountInfoSync() { return { miniProgram: { envVersion: 'develop', appId: 'wxsim' } }; },
    getMenuButtonBoundingClientRect() { return { top: 26, height: 32, right: 368, left: 281, width: 87 }; },
    login(o) { setTimeout(() => cbs(o, true, { code: 'sim_code' }), 30); },
    authorize(o) { setTimeout(() => cbs(o, true, {}), 30); },
    openSetting(o) { ui.toast('（模拟）打开设置页'); o && cbs(o, true, {}); },
    onNeedPrivacyAuthorization() {},
    requirePrivacyAuthorize(o) { cbs(o, true, {}); },
    nextTick(fn) { setTimeout(fn, 0); },
    vibrateShort() { const p = $('.sim-phone'); p.classList.remove('buzz'); void p.offsetWidth; p.classList.add('buzz'); },
    setInnerAudioOption(o) { o && cbs(o, true, {}); },
    showShareMenu(o) { const pg = top(); if (pg) pg.__shareMenus = (o && o.menus) || ['shareAppMessage']; },
    hideShareMenu() { const pg = top(); if (pg) pg.__shareMenus = []; },
    showToast(o) { ui.toast(o.title, o.icon || 'success', o.duration || 1500); cbs(o, true, {}); },
    hideToast() { ui.hideToast(); },
    showLoading(o) { ui.toast(o.title || '加载中', 'loading', 0); cbs(o, true, {}); },
    hideLoading() { ui.hideToast(); },
    async showModal(o) { const r = await ui.modal(o); cbs(o, true, { confirm: r, cancel: !r }); },
    async showActionSheet(o) { const i = await ui.sheet(o.itemList || []); if (i >= 0) cbs(o, true, { tapIndex: i }); else cbs(o, false, { errMsg: 'cancel' }); },
    request(o) {
      const u = new URL(o.url, location.href);
      const p = u.pathname.replace(/^\/api\/v1/, '') + u.search;
      api(o.method || 'GET', p, o.data || {}, o.header || {}).then((r) => cbs(o, true, r));
      return { abort() {} };
    },
    downloadFile(o) { setTimeout(() => cbs(o, true, { statusCode: 200, tempFilePath: songUrl(o.url) }), 300); },
    saveFile(o) { setTimeout(() => cbs(o, true, { savedFilePath: o.tempFilePath }), 20); },
    getFileSystemManager() {
      return {
        readFileSync(p, enc) {
          if (enc === 'base64') { const m = String(p).match(/^data:[^,]+;base64,(.*)$/); return m ? m[1] : ''; }
          return new ArrayBuffer(2048);
        },
      };
    },
    getImageInfo(o) {
      const img = new Image();
      img.onload = () => cbs(o, true, { width: img.naturalWidth, height: img.naturalHeight, path: o.src, type: 'jpeg', orientation: 'up' });
      img.onerror = () => cbs(o, false, { errMsg: 'getImageInfo:fail' });
      img.src = window.__wxResolveSrc(o.src);
    },
    async chooseMedia(o) {
      const names = await ui.pickPhotos(Math.min(20, o.count || 9));
      if (!names || !names.length) return cbs(o, false, { errMsg: 'chooseMedia:fail cancel' });
      cbs(o, true, { type: 'image', tempFiles: names.map((n) => ({ tempFilePath: '/photos/' + encodeURIComponent(n), size: 100000, fileType: 'image' })) });
    },
    chooseImage(o) { return wx.chooseMedia(o); },
    createSelectorQuery() {
      const q = [];
      const api2 = {
        in() { return api2; },
        select(sel) { q.push(sel); return { fields(opts) { return api2; }, boundingClientRect() { return api2; }, node() { return api2; } }; },
        exec(cb) {
          const pg = top();
          const res = q.map((sel) => {
            const el = pg && pg.__root.querySelector(sel);
            if (!el) return null;
            if (el.tagName === 'CANVAS') {
              el.createImage = () => {
                const im = new Image();
                const d = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
                Object.defineProperty(im, 'src', { get() { return d.get.call(im); }, set(v) { d.set.call(im, window.__wxResolveSrc(v)); } });
                return im;
              };
              el.requestAnimationFrame = (f) => requestAnimationFrame(f);
            }
            const r = el.getBoundingClientRect();
            return { node: el, width: r.width, height: r.height, top: r.top, left: r.left };
          });
          setTimeout(() => cb && cb(res), 0);
        },
      };
      return api2;
    },
    canvasToTempFilePath(o) {
      setTimeout(() => {
        try {
          const type = o.fileType === 'jpg' ? 'image/jpeg' : 'image/png';
          cbs(o, true, { tempFilePath: o.canvas.toDataURL(type, o.quality || 0.9) });
        } catch (e) { cbs(o, false, { errMsg: String(e) }); }
      }, 10);
    },
    saveImageToPhotosAlbum(o) { setTimeout(() => { ui.toast('（模拟）图片已存入相册', 'success'); cbs(o, true, {}); }, 400); },
    saveVideoToPhotosAlbum(o) { setTimeout(() => { cbs(o, true, {}); }, 600); },
    async shareVideoMessage(o) { await ui.modal({ title: '（模拟）微信转发面板', content: '真机上这里会弹出微信的"发送给朋友"面板，选择好友后发送这段视频。', showCancel: false }); cbs(o, true, {}); },
    async shareFileMessage(o) { await ui.modal({ title: '（模拟）微信文件转发', content: '文件：' + (o.fileName || ''), showCancel: false }); cbs(o, true, {}); },
    async showShareImageMenu(o) { await ui.modal({ title: '（模拟）图片分享菜单', content: '真机上可发送给朋友、保存或收藏图片。', showCancel: false }); cbs(o, true, {}); },
    setNavigationBarTitle(o) { const title = (o && o.title) || ''; window.__pendingNavTitle = title; const t = document.getElementById('sim-nav-title'); if (t) t.textContent = title; cbs(o, true, {}); },
    setClipboardData(o) { try { navigator.clipboard && navigator.clipboard.writeText(o.data); } catch (e) { /* noop */ } ui.toast('内容已复制', 'none'); cbs(o, true, {}); },
    getRecorderManager() {
      if (recorder) return recorder;
      const h = {};
      let t0 = 0; let running = false; let auto = null;
      recorder = {
        onStart(f) { h.start = f; }, onStop(f) { h.stop = f; }, onError(f) { h.error = f; }, onFrameRecorded() {},
        start(opts) {
          setTimeout(() => {
            running = true; t0 = Date.now(); h.start && h.start();
            auto = setTimeout(() => recorder.stop(), (opts && opts.duration) || 60000);
          }, 140);
        },
        stop() {
          if (!running) return;
          running = false; clearTimeout(auto);
          const duration = Date.now() - t0;
          setTimeout(() => h.stop && h.stop({ duration, tempFilePath: 'sim-rec://take', fileSize: duration * 12 }), 60);
        },
        pause() {}, resume() {},
      };
      return recorder;
    },
    createInnerAudioContext() {
      const el = new Audio();
      el.preload = 'auto';
      const h = {};
      const ctx = {
        get src() { return ctx.__src || ''; },
        set src(v) { ctx.__src = v; el.src = songUrl(v); },
        get currentTime() { return el.currentTime || 0; },
        get duration() { return Number.isFinite(el.duration) ? el.duration : 0; },
        get paused() { return el.paused; },
        obeyMuteSwitch: false, speakerOn: true, volume: 1, autoplay: false,
        play() { el.play().catch((e) => h.error && h.error({ errMsg: String(e) })); },
        pause() { el.pause(); },
        stop() { el.pause(); try { el.currentTime = 0; } catch (e) { /* noop */ } h.stop && h.stop(); },
        seek(s) { try { el.currentTime = s; } catch (e) { /* noop */ } },
        destroy() { el.pause(); el.removeAttribute('src'); },
        onPlay(f) { h.play = f; }, onPause(f) { h.pause = f; }, onStop(f) { h.stop = f; }, onEnded(f) { h.ended = f; },
        onTimeUpdate(f) { h.time = f; }, onCanplay(f) { h.canplay = f; }, onError(f) { h.error = f; }, onWaiting() {}, onSeeked() {},
        offTimeUpdate() { h.time = null; },
      };
      el.addEventListener('play', () => h.play && h.play());
      el.addEventListener('pause', () => { if (!el.ended) h.pause && h.pause(); });
      el.addEventListener('ended', () => h.ended && h.ended());
      el.addEventListener('timeupdate', () => h.time && h.time());
      el.addEventListener('canplay', () => h.canplay && h.canplay());
      el.addEventListener('error', () => h.error && h.error({ errMsg: 'audio error' }));
      return ctx;
    },
    navigateTo(o) { nav.push(o.url).then(() => o.success && o.success(), (e) => o.fail && o.fail(e)); },
    redirectTo(o) { nav.redirect(o.url).then(() => o.success && o.success(), (e) => o.fail && o.fail(e)); },
    navigateBack(o) { nav.back((o && o.delta) || 1); },
    switchTab(o) { nav.tab(o.url).then(() => o.success && o.success()); },
    reLaunch(o) { nav.tab(o.url).then(() => o.success && o.success()); },
    pageScrollTo(o) {
      const screen = document.querySelector('#sim-screen');
      const pages = window.getCurrentPages();
      const top = pages[pages.length - 1];
      let y = Number(o && o.scrollTop) || 0;
      if (o && o.selector && top && top.__root) {
        const el = top.__root.querySelector(o.selector);
        if (el) y = el.getBoundingClientRect().top - screen.getBoundingClientRect().top + screen.scrollTop + (Number(o.offsetTop) || 0);
      }
      if (screen) screen.scrollTo({ top: y, behavior: o && o.duration ? 'smooth' : 'auto' });
      cbs(o || {}, true, {});
    },
    stopPullDownRefresh() {},
    setTabBarBadge(o) { const b = document.querySelectorAll('#sim-tabbar button')[o.index]; if (b) b.dataset.badge = o.text || ''; },
    removeTabBarBadge(o) { const b = document.querySelectorAll('#sim-tabbar button')[o.index]; if (b) delete b.dataset.badge; },
    canIUse() { return true; },
    clearStorageSync() { saveStore({}); },
    async requestPayment(o) { await ui.modal({ title: '（模拟）微信支付', content: '本地模拟器不会发起任何真实支付。', showCancel: false }); cbs(o, false, { errMsg: 'requestPayment:fail cancel' }); },
    async requestVirtualPayment(o) { await ui.modal({ title: '（模拟）虚拟支付', content: '本地模拟器不会发起任何真实支付。', showCancel: false }); cbs(o, false, { errMsg: 'requestVirtualPayment:fail cancel' }); },
    hideKeyboard() { document.activeElement && document.activeElement.blur(); },
  };
  window.wx = wx;

  window.__wxResolveSrc = (src) => {
    src = String(src || '');
    if (!src) return '';
    if (/^(data:|blob:|https?:)/.test(src)) return src.replace(/^https?:\/\/(127\.0\.0\.1:8787|hum2\.cn)/, '');
    if (src.startsWith('/photos/') || src.startsWith('/song/') || src.startsWith('/simvideo/')) return src;
    if (src.startsWith('/')) return '/mp' + src;
    return src;
  };

  // 视频：真实 URL 用 <video>；模拟导出则用"帧 + 音频"播放器还原服务器 FFmpeg 的拼接结果
  window.__wxVideo = (el, src) => {
    el.innerHTML = '';
    const m = String(src).match(/\/simvideo\/(\w+)/);
    if (!m || !window.__simVideos[m[1]]) {
      if (src) { const v = document.createElement('video'); v.src = src; v.controls = true; v.style.cssText = 'width:100%;height:100%'; el.appendChild(v); }
      return;
    }
    const vid = window.__simVideos[m[1]];
    const total = vid.frames.reduce((a, f) => a + f.durationSec, 0) || 1;
    const scale = vid.duration / total;
    const starts = []; let acc = 0;
    vid.frames.forEach((f) => { starts.push(acc); acc += f.durationSec * scale; });
    const wrap = document.createElement('div');
    wrap.className = 'sim-vplayer';
    wrap.innerHTML = `<img><div class="sim-vplayer__bar"><button>▶</button><input type="range" min="0" max="${vid.duration}" step="0.1" value="0"><span>0:00</span></div><div class="sim-vplayer__tag">模拟导出：${vid.frames.length} 帧 · ${vid.variant === 'short' ? '高潮片段' : '完整版'}</div>`;
    el.appendChild(wrap);
    const img = wrap.querySelector('img');
    const audio = new Audio('/song/' + vid.index + '/' + vid.variant + '.wav');
    const btn = wrap.querySelector('button'); const range = wrap.querySelector('input'); const lbl = wrap.querySelector('span');
    const show = (t) => {
      let i = 0; while (i + 1 < starts.length && starts[i + 1] <= t) i++;
      if (vid.frames[i] && img.__i !== i) { img.__i = i; img.src = vid.frames[i].dataUrl; }
      range.value = t; lbl.textContent = Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
    };
    show(0);
    audio.addEventListener('timeupdate', () => show(audio.currentTime));
    audio.addEventListener('ended', () => { btn.textContent = '▶'; });
    btn.onclick = () => { if (audio.paused) { audio.play(); btn.textContent = '❚❚'; } else { audio.pause(); btn.textContent = '▶'; } };
    range.oninput = () => { audio.currentTime = Number(range.value); show(audio.currentTime); };
    el.__audio = audio;
  };

  // ───────── App / Page / Component ─────────
  let appJson = {};
  let appInstance = null;
  let pendingDef = null;
  window.App = (def) => { appInstance = Object.assign({}, def); appInstance.globalData = def.globalData || {}; };
  window.getApp = () => appInstance;
  window.Page = (def) => { pendingDef = def; };
  window.Component = (def) => { pendingDef = def; };
  const stack = [];
  const tabPages = {};
  const top = () => stack[stack.length - 1];
  window.getCurrentPages = () => stack.slice();
  // onPageScroll：模拟器里页面滚动发生在 #sim-screen 上
  document.addEventListener('DOMContentLoaded', () => {
    const screen = document.querySelector('#sim-screen');
    if (screen) screen.addEventListener('scroll', () => {
      const top = stack[stack.length - 1];
      if (top && typeof top.onPageScroll === 'function') top.onPageScroll({ scrollTop: screen.scrollTop });
    }, { passive: true });
  });

  function setPath(obj, path, value) {
    const keys = [];
    path.replace(/\[(\d+)\]|([^.[\]]+)/g, (_, i, k) => { keys.push(i != null ? Number(i) : k); });
    let o = obj;
    for (let i = 0; i < keys.length - 1; i++) {
      if (o[keys[i]] == null || typeof o[keys[i]] !== 'object') o[keys[i]] = typeof keys[i + 1] === 'number' ? [] : {};
      o = o[keys[i]];
    }
    o[keys[keys.length - 1]] = value;
  }
  const clone = (x) => { try { return structuredClone(x); } catch (e) { return JSON.parse(JSON.stringify(x)); } };

  const compDefs = {};
  const pageDefs = {};
  async function loadComponent(p) {
    if (compDefs[p]) return compDefs[p];
    pendingDef = null;
    await loadBundle(p + '.js');
    const def = pendingDef || {};
    const ast = WXML.parse(await fetchText(p + '.wxml'));
    const css = await loadWxss(p + '.wxss');
    const c = {
      css,
      render(attrs, ownerCtx, slot) {
        const props = {};
        for (const k in (def.properties || {})) {
          const spec = def.properties[k];
          let v = attrs[k];
          if (v === undefined) v = spec && typeof spec === 'object' ? spec.value : undefined;
          props[k] = v;
        }
        const inst = { data: Object.assign(clone(def.data || {}), props), properties: props };
        inst.setData = (patch) => { for (const k in patch) setPath(inst.data, k, patch[k]); };
        Object.assign(inst, def.methods || {});
        // 简化版 observers：每次渲染都按当前属性跑一遍（模拟器里组件是无状态重建的）
        for (const spec in (def.observers || {})) {
          const vals = spec.split(',').map((k) => inst.data[k.trim()]);
          try { def.observers[spec].apply(inst, vals); } catch (e) { console.warn('[observer]', spec, e); }
        }
        const attached = (def.lifetimes && def.lifetimes.attached) || def.attached;
        if (attached) attached.call(inst);
        const kids = WXML.renderChildren(ast.children, inst.data, { owner: inst, components: {}, slot: slot || [] });
        return kids;
      },
    };
    compDefs[p] = c;
    return c;
  }

  async function makePage(route, query) {
    const base = 'pages/' + route.replace(/^\/?pages\//, '').replace(/\/[^/]+$/, '') + '/';
    const name = route.replace(/^\/?pages\//, '');
    const file = 'pages/' + name;
    if (!pageDefs[file]) { pendingDef = null; await loadBundle(file + '.js'); pageDefs[file] = pendingDef; }
    const def = pageDefs[file];
    if (!def) throw new Error('页面未注册：' + file);
    const json = await fetchJSON(file + '.json');
    const ast = WXML.parse(await fetchText(file + '.wxml'));
    let css = await loadWxss('app.wxss');
    css += '\n' + await loadWxss(file + '.wxss');
    const using = Object.assign({}, appJson.usingComponents || {}, json.usingComponents || {});
    const components = {};
    for (const tag in using) {
      const c = await loadComponent(using[tag].replace(/^\//, ''));
      components[tag] = c;
      css += '\n' + c.css;
    }
    const page = { route: file, options: query, __json: json, __ast: ast, __components: components };
    for (const k in def) {
      if (k === 'data') continue;
      page[k] = typeof def[k] === 'function' ? def[k] : clone(def[k]);
    }
    page.data = clone(def.data || {});
    page.setData = (patch, cb) => {
      for (const k in patch) setPath(page.data, k, patch[k]);
      scheduleRender(page);
      if (cb) setTimeout(cb, 0);
    };
    const root = document.createElement('div');
    root.className = 'wx-page';
    const style = document.createElement('style');
    style.textContent = css;
    page.__root = root;
    page.__style = style;
    page.__vnodes = [];
    document.head.appendChild(style);
    $('#sim-screen').appendChild(root);
    return page;
  }

  const renderQueue = new Set();
  let rafPending = false;
  function scheduleRender(page) {
    renderQueue.add(page);
    if (rafPending) return;
    rafPending = true;
    Promise.resolve().then(() => {
      rafPending = false;
      const pages = [...renderQueue];
      renderQueue.clear();
      pages.forEach(renderPage);
    });
  }
  function renderPage(page) {
    if (!page.__root) return;
    const vnodes = WXML.renderChildren(page.__ast.children, page.data, { owner: page, components: page.__components });
    WXML.patchChildren(page.__root, page.__vnodes, vnodes);
    page.__vnodes = vnodes;
  }
  window.__wxDispatch = (owner, name, evt) => {
    const target = owner || top();
    const fn = target && target[name];
    if (typeof fn === 'function') {
      try { fn.call(target, evt); } catch (e) { console.error('[wxsim] 事件处理出错', name, e); showError(e); }
    } else if (name) {
      console.warn('[wxsim] 找不到事件处理函数', name);
    }
  };
  window.__wxOpenType = async (owner, type) => {
    const pg = top();
    if (type === 'share') {
      const card = pg.onShareAppMessage ? pg.onShareAppMessage({ from: 'button' }) : {};
      showShareCard('发送给朋友', card);
    } else {
      ui.toast('（模拟）open-type=' + type, 'none');
    }
  };
  function showShareCard(kind, card) {
    const m = $('#sim-modal');
    const img = window.__wxResolveSrc(card.imageUrl || '');
    m.innerHTML = `<div class="sim-share"><div class="sim-share__t">（模拟）${esc(kind)}</div><div class="sim-share__card"><div class="sim-share__title">${esc(card.title || '哼两句成歌')}</div>${img ? `<img src="${esc(img)}">` : '<div class="sim-share__ph">小程序默认截图</div>'}<div class="sim-share__foot">◉ 哼两句成歌</div></div><div class="sim-share__path">${esc(card.path || card.query || '')}</div><button class="ok">关闭</button></div>`;
    m.className = 'sim-modal show';
    m.onclick = (e) => { if (e.target.closest('button')) m.className = 'sim-modal'; };
  }
  window.__simCapsule = async () => {
    const pg = top();
    const menus = pg.__shareMenus || (pg.onShareAppMessage ? ['shareAppMessage'] : []);
    const items = [];
    if (pg.onShareAppMessage && menus.includes('shareAppMessage')) items.push('发送给朋友');
    if (pg.onShareTimeline && menus.includes('shareTimeline')) items.push('分享到朋友圈');
    if (!items.length) return ui.toast('当前页面未开启分享', 'none');
    const i = await ui.sheet(items);
    if (i < 0) return;
    if (items[i] === '发送给朋友') showShareCard('发送给朋友', pg.onShareAppMessage({ from: 'menu' }));
    else showShareCard('分享到朋友圈', pg.onShareTimeline());
  };

  function showError(e) {
    const box = $('#sim-error');
    box.textContent = String(e && (e.stack || e.message) || e);
    box.style.display = 'block';
  }
  window.addEventListener('error', (e) => showError(e.error || e.message));
  window.addEventListener('unhandledrejection', (e) => showError(e.reason));

  function parseUrl(url) {
    const [p, q = ''] = String(url).split('?');
    const query = {};
    q.split('&').filter(Boolean).forEach((kv) => { const [k, v = ''] = kv.split('='); query[decodeURIComponent(k)] = decodeURIComponent(v); });
    return { route: p.replace(/^\//, ''), query };
  }
  const isTab = (route) => (appJson.tabBar && appJson.tabBar.list || []).some((t) => t.pagePath === route);

  function activate(page) {
    stack.forEach((p) => { p.__root.style.display = p === page ? '' : 'none'; p.__style.disabled = p !== page; });
    Object.values(tabPages).forEach((p) => { if (!stack.includes(p)) { p.__root.style.display = 'none'; p.__style.disabled = true; } });
    chrome(page);
  }
  function chrome(page) {
    const win = Object.assign({}, appJson.window || {}, page.__json || {});
    const bar = $('#sim-nav');
    bar.style.background = win.navigationBarBackgroundColor || '#fff';
    bar.style.color = win.navigationBarTextStyle === 'white' ? '#fff' : '#111';
    $('#sim-nav-title').textContent = page.__navTitle || win.navigationBarTitleText || '';
    $('#sim-back').style.visibility = stack.length > 1 ? 'visible' : 'hidden';
    const tab = isTab(page.route);
    $('#sim-tabbar').style.display = tab ? 'flex' : 'none';
    document.querySelectorAll('#sim-tabbar [data-path]').forEach((b) => b.classList.toggle('on', b.dataset.path === page.route));
    $('#sim-route').textContent = page.route + (Object.keys(page.options || {}).length ? '?' + new URLSearchParams(page.options).toString() : '');
    document.querySelector('.sim-phone').classList.toggle('has-tab', tab);
  }
  function hide(page) { try { page.onHide && page.onHide(); } catch (e) { showError(e); } }
  function unload(page) {
    try { page.onUnload && page.onUnload(); } catch (e) { showError(e); }
    page.__root.remove(); page.__style.remove(); page.__root = null;
  }
  async function open(url) {
    const { route, query } = parseUrl(url);
    const page = await makePage(route, query);
    window.__pendingNavTitle = undefined;
    try { page.onLoad && page.onLoad(query); } catch (e) { showError(e); }
    page.__navTitle = window.__pendingNavTitle;
    renderPage(page);
    try { page.onShow && page.onShow(); } catch (e) { showError(e); }
    renderPage(page);
    // 真机在首次渲染完成后调用 onReady
    setTimeout(() => { try { page.__root && page.onReady && page.onReady(); } catch (e) { showError(e); } }, 0);
    return page;
  }
  const nav = {
    async push(url) {
      const cur = top(); if (cur) hide(cur);
      const page = await open(url);
      stack.push(page); activate(page);
    },
    async redirect(url) {
      const cur = stack.pop(); if (cur && !tabPages[cur.route]) unload(cur);
      const page = await open(url);
      stack.push(page); activate(page);
    },
    back(delta) {
      for (let i = 0; i < delta && stack.length > 1; i++) {
        const cur = stack.pop();
        if (tabPages[cur.route]) hide(cur); else unload(cur);
      }
      const page = top();
      if (page) { activate(page); try { page.onShow && page.onShow(); } catch (e) { showError(e); } }
    },
    async tab(url) {
      const { route } = parseUrl(url);
      while (stack.length) {
        const cur = stack.pop();
        if (tabPages[cur.route]) hide(cur); else unload(cur);
      }
      let page = tabPages[route];
      if (!page) {
        page = await open(url);
        if (isTab(route)) tabPages[route] = page;
      } else {
        try { page.onShow && page.onShow(); } catch (e) { showError(e); }
      }
      stack.push(page); activate(page);
    },
  };
  window.__simNav = nav;

  window.__simBoot = async (startUrl) => {
    appJson = await fetchJSON('app.json');
    const bar = $('#sim-tabbar');
    bar.innerHTML = (appJson.tabBar && appJson.tabBar.list || []).map((t) => `<button data-path="${t.pagePath}"><img class="i0" src="/mp/${t.iconPath}"><img class="i1" src="/mp/${t.selectedIconPath}"><span>${esc(t.text)}</span></button>`).join('');
    bar.onclick = (e) => { const b = e.target.closest('[data-path]'); if (b) nav.tab('/' + b.dataset.path); };
    $('#sim-back').onclick = () => nav.back(1);
    $('#sim-capsule').onclick = () => window.__simCapsule();
    pendingDef = null;
    await loadBundle('app.js');
    if (appInstance && appInstance.onLaunch) { try { appInstance.onLaunch({ query: {} }); } catch (e) { showError(e); } }
    const target = startUrl || '/pages/index/index';
    if (isTab(parseUrl(target).route)) await nav.tab(target);
    else { await nav.tab('/pages/index/index'); await nav.push(target); }
  };
})();
