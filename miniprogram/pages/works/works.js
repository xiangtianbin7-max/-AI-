const api = require('../../utils/api.js');
const fmt = require('../../utils/format.js');
const audioUtil = require('../../utils/audio.js');
const workContext = require('../../utils/workContext.js');
const coverArt = require('../../utils/coverArt.js');

/**
 * 我的作品（2026-12-25）：封面网格 + 最近一首大卡 + 迷你播放条。
 * 每首作品的次要操作（分享、导出音频、收藏、删除）收进「···」原生操作菜单，列表保持干净。
 */
Page({
  data: {
    list: [],
    hero: null,
    rest: [],
    jobCount: 0,
    loading: true,
    error: '',
    playingWorkId: '',
    playingWork: null,
    exportWork: null,
    skeleton: [1, 2, 3, 4],
  },

  // 下拉刷新：小程序没有刷新按钮，用户只会下拉
  onPullDownRefresh() {
    this._load().then(() => wx.stopPullDownRefresh());
  },

  onShow() {
    this._visible = true;
    this._load();
  },

  onHide() {
    this._visible = false;
    this._stopPlayback();
  },

  onUnload() {
    this._visible = false;
    this._loadSeq = (this._loadSeq || 0) + 1;
    this._playSeq = (this._playSeq || 0) + 1;
    if (this.audio) this.audio.destroy();
    this.audio = null;
  },

  // 大标题滚出屏幕后，把标题放回导航栏（iOS 大标题的做法）
  onPageScroll(e) {
    const titled = e.scrollTop > 56;
    if (titled === this._navTitled) return;
    this._navTitled = titled;
    if (wx.setNavigationBarTitle) wx.setNavigationBarTitle({ title: titled ? '我的作品' : '' });
  },

  retry() { this._load(); },

  async _load() {
    const seq = this._loadSeq = (this._loadSeq || 0) + 1;
    this.setData({ loading: true });
    const r = await api.listWorks();
    if (seq !== this._loadSeq) return;
    if (!r.ok) {
      this.setData({ loading: false, error: r.error || '加载失败，下拉重试' });
      return;
    }
    const raw = (r.data && (r.data.works || r.data)) || [];
    const list = (Array.isArray(raw) ? raw : []).map((w) => {
      const work = workContext.normalizeWork(w, fmt);
      const seed = work.jobId + '_' + work.songIndex;
      work.seed = seed;
      work.coverSrc = coverArt.src(work.jobId, work.songIndex, work.coverUrl);
      work.grad = coverArt.palette(seed).gradient;
      return work;
    });
    const jobs = {};
    list.forEach((w) => { jobs[w.jobId] = true; });
    const playingWork = list.find((w) => w.id === this.data.playingWorkId) || null;
    this.setData({
      list,
      hero: list[0] || null,
      rest: list.slice(1),
      jobCount: Object.keys(jobs).length,
      playingWork,
      playingWorkId: playingWork ? playingWork.id : '',
      loading: false,
      error: '',
    });
  },

  _find(id) {
    return this.data.list.find((item) => item.id === String(id)) || null;
  },

  _work(e) {
    const w = this._find(e.currentTarget.dataset.id);
    return this._usable(w);
  },

  _usable(w) {
    if (!w || !w.jobId || w.songIndex < 0) {
      wx.showToast({ title: '作品标识不完整，请下拉刷新', icon: 'none' });
      return null;
    }
    if (w.archived) {
      wx.showToast({ title: '音频已清理，无法播放或导出', icon: 'none' });
      return null;
    }
    return w;
  },

  open(e) {
    const w = this._work(e);
    if (w) wx.navigateTo({ url: workContext.route('detail', w) });
  },

  openMv(e) {
    const w = this._work(e);
    if (w) this._go('mv', w);
  },

  openShare(e) {
    const w = this._work(e);
    if (w) this._go('share', w);
  },

  openExport(e) {
    const w = this._work(e);
    if (w) this.setData({ exportWork: w });
  },

  _go(page, w) {
    this._stopPlayback();
    wx.navigateTo({ url: workContext.route(page, w) });
  },

  // 「···」：原生操作菜单（与微信、网易云一致的交互）
  openMore(e) {
    const w = this._find(e.currentTarget.dataset.id);
    if (!w) return;
    const actions = [];
    if (!w.archived) {
      actions.push(['做成短视频', () => this._go('mv', w)]);
      actions.push(['分享 · 改歌名 · 海报', () => this._go('share', w)]);
      actions.push(['导出音频', () => this.setData({ exportWork: w })]);
    }
    actions.push([w.starred ? '取消收藏' : '收藏（永久保留）', () => this._star(w.id, w.starred)]);
    actions.push(['删除', () => this._remove(w.id)]);
    wx.showActionSheet({
      itemList: actions.map((a) => a[0]),
      itemColor: '#16181B',
      success: (r) => { const a = actions[r.tapIndex]; if (a) a[1](); },
    });
  },

  closeExport() {
    this.setData({ exportWork: null });
  },

  _stopPlayback() {
    this._playSeq = (this._playSeq || 0) + 1;
    if (this.audio) this.audio.stop();
    if (this.data.playingWorkId) this.setData({ playingWorkId: '', playingWork: null });
  },

  async togglePlay(e) {
    const w = this._work(e);
    if (!w) return;
    if (this.data.playingWorkId === w.id) {
      this._stopPlayback();
      return;
    }
    this._stopPlayback();
    const seq = this._playSeq;
    const r = await api.getTask(w.jobId);
    if (seq !== this._playSeq || !this._visible) return;
    if (!r.ok || !r.data || !r.data.songs || !r.data.songs[w.songIndex]) {
      wx.showToast({ title: r.error || '这首作品音频未就绪', icon: 'none' });
      return;
    }
    if (!this.audio) {
      this.audio = audioUtil.createInnerAudioContext({
        onEnded: () => this.setData({ playingWorkId: '', playingWork: null }),
        onError: () => {
          this.setData({ playingWorkId: '', playingWork: null });
          wx.showToast({ title: '播放失败，请检查媒体音量', icon: 'none' });
        },
      });
    }
    this.audio.src = api.audioSrc(w.jobId, w.songIndex, 'full', 'mp3', r.data.shareToken || '');
    audioUtil.play(this.audio);
    this.setData({ playingWorkId: w.id, playingWork: w });
  },

  // 兼容旧入口：data-id / data-star
  toggleStar(e) {
    const { id, star } = e.currentTarget.dataset;
    return this._star(id, star);
  },

  async _star(id, star) {
    const r = await api.starWork(id, !star);
    if (r.ok) {
      wx.showToast({ title: star ? '已取消收藏' : '已收藏，永久保留', icon: 'none' });
      this._load();
    } else {
      wx.showToast({ title: r.error || '操作失败', icon: 'none' });
    }
  },

  remove(e) {
    return this._remove(e.currentTarget.dataset.id);
  },

  async _remove(id) {
    const ok = await new Promise((resolve) => {
      wx.showModal({
        title: '删除这首作品',
        content: '删掉就找不回来了。',
        confirmText: '删除',
        confirmColor: '#E0293C',
        success: (r) => resolve(!!r.confirm),
        fail: () => resolve(false),
      });
    });
    if (!ok) return;
    const r = await api.deleteWork(id);
    if (r.ok) {
      if (this.data.playingWorkId === String(id)) this._stopPlayback();
      wx.showToast({ title: '已删除', icon: 'none' });
      this._load();
    } else {
      wx.showToast({ title: r.error || '删除失败', icon: 'none' });
    }
  },

  goCreate() {
    wx.switchTab({ url: '/pages/index/index' });
  },
});
