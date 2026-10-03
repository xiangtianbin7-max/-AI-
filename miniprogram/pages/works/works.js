const api = require('../../utils/api.js');
const fmt = require('../../utils/format.js');

Page({
  data: {
    list: [],
    loading: true,
    error: '',
  },

  // 下拉刷新：小程序没有刷新按钮，用户只会下拉
  onPullDownRefresh() {
    this._load().then(() => wx.stopPullDownRefresh());
  },

  onShow() {
    this._load();
  },

  async _load() {
    this.setData({ loading: true });
    const r = await api.listWorks();
    if (!r.ok) {
      this.setData({ loading: false, error: r.error || '加载失败' });
      return;
    }
    const raw = (r.data && (r.data.works || r.data)) || [];
    const list = (Array.isArray(raw) ? raw : []).map((w) => ({
      id: w.id,
      title: w.title || '未命名',
      jobId: w.jobId || '',
      createdText: fmt.fromNow(w.createdAt || w.updatedAt),
      starred: Boolean(w.starred),
    }));
    this.setData({ list, loading: false, error: '' });
  },

  open(e) {
    const jobId = e.currentTarget.dataset.job;
    if (!jobId) {
      wx.showToast({ title: '这条作品缺任务号', icon: 'none' });
      return;
    }
    wx.navigateTo({ url: `/pages/detail/detail?jobId=${encodeURIComponent(jobId)}` });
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
