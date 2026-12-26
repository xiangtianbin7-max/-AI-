const api = require('../../utils/api.js');
const analytics = require('../../utils/analytics.js');
const fmt = require('../../utils/format.js');
const audioUtil = require('../../utils/audio.js');
const workContext = require('../../utils/workContext.js');

Page({
  data: {
    list: [],
    loading: true,
    error: '',
    playingWorkId: '',
    exportWork: null,
  },

  // 下拉刷新：小程序没有刷新按钮，用户只会下拉
  onPullDownRefresh() {
    this._load().then(() => wx.stopPullDownRefresh());
  },

  onShow() {
    analytics.pageShow('works', this);
    this._visible = true;
    this._load();
  },

  onHide() {
    analytics.pageHide('works', this);
    this._visible = false;
    this._playSeq = (this._playSeq || 0) + 1;
    if (this.audio) this.audio.stop();
    this.setData({ playingWorkId: '' });
  },

  onUnload() {
    analytics.pageHide('works', this);
    this._visible = false;
    this._loadSeq = (this._loadSeq || 0) + 1;
    this._playSeq = (this._playSeq || 0) + 1;
    if (this.audio) this.audio.destroy();
    this.audio = null;
  },

  async _load() {
    const seq = this._loadSeq = (this._loadSeq || 0) + 1;
    this.setData({ loading: true });
    const r = await api.listWorks();
    if (seq !== this._loadSeq) return;
    if (!r.ok) {
      this.setData({ loading: false, error: r.error || '加载失败' });
      return;
    }
    const raw = (r.data && (r.data.works || r.data)) || [];
    const list = (Array.isArray(raw) ? raw : []).map((w) => workContext.normalizeWork(w, fmt));
    this.setData({ list, loading: false, error: '' });
  },

  _work(e) {
    const w = this.data.list.find((item) => item.id === String(e.currentTarget.dataset.id));
    if (!w || !w.jobId || w.songIndex < 0) {
      wx.showToast({ title: '作品标识不完整，请刷新', icon: 'none' });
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
    if (w) wx.navigateTo({ url: workContext.route('mv', w) });
  },

  openShare(e) {
    const w = this._work(e);
    if (w) wx.navigateTo({ url: workContext.route('share', w) });
  },

  openExport(e) {
    const w = this._work(e);
    if (w) this.setData({ exportWork: w });
  },

  closeExport() {
    this.setData({ exportWork: null });
  },

  async togglePlay(e) {
    const w = this._work(e);
    if (!w) return;
    const seq = this._playSeq = (this._playSeq || 0) + 1;
    if (this.audio) this.audio.stop();
    if (this.data.playingWorkId === w.id) {
      this.setData({ playingWorkId: '' });
      return;
    }
    this.setData({ playingWorkId: '' });
    const r = await api.getTask(w.jobId);
    if (seq !== this._playSeq || !this._visible) return;
    if (!r.ok || !r.data || !r.data.songs || !r.data.songs[w.songIndex]) {
      wx.showToast({ title: r.error || '这首作品音频未就绪', icon: 'none' });
      return;
    }
    if (!this.audio) {
      this.audio = audioUtil.createInnerAudioContext({
        onPlay: () => { const w = this._analyticsPlayingWork; if (w) analytics.send('play_start', { page: 'works', jobId: w.jobId, songIndex: Number(w.songIndex), variant: 'full' }); },
        onEnded: () => this.setData({ playingWorkId: '' }),
        onError: () => {
          this.setData({ playingWorkId: '' });
          wx.showToast({ title: '播放失败，请检查媒体音量', icon: 'none' });
        },
      });
    }
    this._analyticsPlayingWork = w;
    this.audio.src = api.audioSrc(w.jobId, w.songIndex, 'full', 'mp3', r.data.shareToken || '');
    audioUtil.play(this.audio);
    this.setData({ playingWorkId: w.id });
  },

  async toggleStar(e) {
    const { id, star } = e.currentTarget.dataset;
    // 阻止冒泡，否则会同时触发整条的 open
    const r = await api.starWork(id, !star);
    if (r.ok) {
      wx.showToast({ title: star ? '已取消标星' : '已标星，永久保留', icon: 'none' });
      this._load();
    } else {
      wx.showToast({ title: r.error || '操作失败', icon: 'none' });
    }
  },

  async remove(e) {
    const { id } = e.currentTarget.dataset;
    const ok = await new Promise((resolve) => {
      wx.showModal({
        title: '删除这首作品',
        content: '删掉就找不回来了。',
        confirmText: '删除',
        confirmColor: '#ff7675',
        success: (r) => resolve(!!r.confirm),
        fail: () => resolve(false),
      });
    });
    if (!ok) return;
    const r = await api.deleteWork(id);
    if (r.ok) {
      if (this.data.playingWorkId === String(id)) {
        this._playSeq = (this._playSeq || 0) + 1;
        if (this.audio) this.audio.stop();
        this.setData({ playingWorkId: '' });
      }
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
