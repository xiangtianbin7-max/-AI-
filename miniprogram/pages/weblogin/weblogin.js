/**
 * 网页扫码登录确认页
 *
 * 电脑网页上展示的小程序码带 scene = "l=<16 位票据>"，微信扫码后打开本页。
 * 用户点「确认登录」，电脑网页就拿到与手机同一个账号的会话：手机上做的歌在网页上能看、能下载。
 * 票据 5 分钟过期、只能用一次；本页不展示也不上传任何歌曲内容。
 */
const api = require('../../utils/api.js');
const tracker = require('../../utils/track.js');

function ticketFromOptions(options) {
  const raw = decodeURIComponent(String((options && (options.scene || options.ticket)) || ''));
  const m = /^(?:l=)?([A-Za-z0-9]{16})$/.exec(raw);
  return m ? m[1] : '';
}

Page({
  data: {
    state: 'checking', // checking | ready | confirming | done | rejected | expired | invalid | error
    message: '',
  },

  onLoad(options) {
    this.ticket = ticketFromOptions(options);
    if (!this.ticket) {
      this.setData({ state: 'invalid', message: '这个码不是登录码，请在电脑上刷新后重新扫码' });
      return;
    }
    tracker.track('web_login', { step: 'scan' });
    api.webLoginScan(this.ticket).then((r) => {
      if (r.ok && r.data && r.data.status !== 'expired') this.setData({ state: 'ready' });
      else this.setData({ state: 'expired', message: '登录码已过期，请在电脑上刷新后重新扫码' });
    });
  },

  confirm() {
    if (this.data.state !== 'ready') return;
    this.setData({ state: 'confirming' });
    api.webLoginConfirm(this.ticket, true).then((r) => {
      if (r.ok) {
        tracker.track('web_login', { step: 'confirm' });
        this.setData({ state: 'done' });
        return;
      }
      const expired = r.status === 410;
      this.setData({ state: expired ? 'expired' : 'error', message: r.error || '登录没有成功，请在电脑上刷新后重试' });
    });
  },

  reject() {
    if (this.data.state !== 'ready') return;
    api.webLoginConfirm(this.ticket, false).finally(() => {
      tracker.track('web_login', { step: 'reject' });
      this.setData({ state: 'rejected' });
    });
  },

  goHome() {
    wx.switchTab({ url: '/pages/index/index' });
  },
});
