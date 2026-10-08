const api = require('../../utils/api.js');
const fmt = require('../../utils/format.js');
const audioExport = require('../../utils/audioExport.js');

Component({
  properties: {
    work: {
      type: Object,
      value: null,
      observer(work) {
        this._seq = (this._seq || 0) + 1;
        this._ready = false;
        this.setData({ format: 'wav', variant: 'short', busy: false, error: '', copied: false, sent: false, sizeText: '下载后显示实际大小', hasShort: false });
        if (work) this._load(work, this._seq);
      },
    },
  },
  data: {
    format: 'wav', variant: 'short', busy: false, loading: false,
    fullText: '', shortText: '', hasShort: false,
    sizeText: '下载后显示实际大小', error: '', copied: false, sent: false,
  },
  lifetimes: {
    detached() { this._seq = (this._seq || 0) + 1; },
  },
  methods: {
    noop() {},
    close() { this.triggerEvent('close'); },
    async _load(work, seq) {
      this.setData({ loading: true });
      const r = await api.getTask(work.jobId);
      if (seq !== this._seq) return;
      const job = r.data || {};
      const song = job.songs && job.songs[work.songIndex];
      if (!r.ok || !song) {
        this.setData({ loading: false, error: r.error || '这首作品音频未就绪' });
        return;
      }
      this._shareToken = job.shareToken || '';
      const hasShort = Boolean(song.shortAvailable || song.short && song.short.audioUrl);
      const full = Number(song.durationSec || song.duration || work.durationSec) || 0;
      const short = Number(song.short && song.short.durationSec) || 0;
      this._ready = true;
      this.setData({
        loading: false, hasShort,
        format: hasShort ? 'wav' : 'mp3', variant: hasShort ? 'short' : 'full',
        fullText: fmt.mmss(full), shortText: short ? fmt.mmss(short) : '未就绪',
        error: '',
      });
    },
    chooseFormat(e) {
      if (this.data.busy) return;
      const format = e.currentTarget.dataset.format;
      if (format !== 'mp3' && format !== 'wav') return;
      if (format === 'wav' && (this.data.variant !== 'short' || !this.data.hasShort)) {
        wx.showToast({ title: 'WAV 当前仅支持高光片段', icon: 'none' });
        return;
      }
      this.setData({ format, sizeText: '下载后显示实际大小', error: '' });
    },
    chooseVariant(e) {
      if (this.data.busy) return;
      const variant = e.currentTarget.dataset.variant;
      if (variant !== 'short' && variant !== 'full') return;
      if (variant === 'short' && !this.data.hasShort) {
        wx.showToast({ title: '高光片段尚未就绪', icon: 'none' });
        return;
      }
      this.setData({ variant, format: variant === 'full' ? 'mp3' : this.data.format, sizeText: '下载后显示实际大小', error: '' });
    },
    async _file() {
      if (!this._ready || this.data.loading || this.data.busy) return null;
      const work = this.data.work;
      const seq = this._seq;
      this.setData({ busy: true, error: '', sent: false });
      const r = await audioExport.download(work, this.data.variant, this.data.format, this._shareToken);
      if (seq !== this._seq) return null;
      if (!r.ok) {
        this.setData({ busy: false, error: r.error });
        return null;
      }
      this.setData({ sizeText: (r.bytes / 1048576).toFixed(2) + ' MB' });
      return { ...r, seq, fileName: audioExport.fileName(work, this.data.variant, this.data.format) };
    },
    async download() {
      const file = await this._file();
      if (!file) return;
      wx.saveFile({
        tempFilePath: file.tempFilePath,
        success: () => {
          if (file.seq !== this._seq) return;
          this.setData({ busy: false });
          wx.showModal({ title: '真实音频已保存', content: '文件已保存在小程序本地。需要在微信或电脑查收，请点击「发至文件助手」并选择接收会话。', showCancel: false });
        },
        fail: () => { if (file.seq === this._seq) this.setData({ busy: false, error: '保存失败，请检查存储空间' }); },
      });
    },
    copyLink() {
      if (!this._ready || !this._shareToken) {
        wx.showToast({ title: '下载链接尚未就绪', icon: 'none' });
        return;
      }
      const w = this.data.work;
      wx.setClipboardData({
        data: api.audioSrc(w.jobId, w.songIndex, this.data.variant, this.data.format, this._shareToken),
        success: () => this.setData({ copied: true }),
        fail: () => this.setData({ error: '复制失败，请重试' }),
      });
    },
    async sendFile() {
      if (typeof wx.shareFileMessage !== 'function') {
        wx.showModal({ title: '当前微信版本不支持', content: '请升级微信后重试，或复制真实下载直链。', showCancel: false });
        return;
      }
      const file = await this._file();
      if (!file) return;
      wx.shareFileMessage({
        filePath: file.tempFilePath, fileName: file.fileName,
        success: () => { if (file.seq === this._seq) this.setData({ busy: false, sent: true }); },
        fail: (err) => {
          if (file.seq !== this._seq) return;
          this.setData({ busy: false, error: /cancel/i.test(err && err.errMsg || '') ? '' : '未完成文件转发，请重试' });
        },
      });
    },
  },
});
