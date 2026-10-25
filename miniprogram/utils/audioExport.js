const api = require('./api.js');

function isAudio(buffer, format) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer || 0);
  if (bytes.length < 128) return false;
  const text = (at, count) => Array.from(bytes.slice(at, at + count)).map((v) => String.fromCharCode(v)).join('');
  if (format !== 'mp3') return false;
  return text(0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
}

function download(work, variant, format, shareToken) {
  if (format !== 'mp3') return Promise.resolve({ ok: false, error: '小程序仅提供 MP3，WAV 请到 hum2.cn 下载' });
  return new Promise((resolve) => {
    wx.downloadFile({
      url: api.audioSrc(work.jobId, work.songIndex, variant, format, shareToken),
      header: api.downloadHeaders(),
      success: (r) => {
        if (r.statusCode !== 200 || !r.tempFilePath) {
          resolve({ ok: false, error: '音频未就绪或暂无下载权限' });
          return;
        }
        try {
          const buffer = wx.getFileSystemManager().readFileSync(r.tempFilePath);
          if (!isAudio(buffer, format)) {
            resolve({ ok: false, error: '返回内容不是有效音频文件' });
            return;
          }
          resolve({ ok: true, tempFilePath: r.tempFilePath, bytes: buffer.byteLength });
        } catch (e) {
          resolve({ ok: false, error: '无法校验音频文件，请重试' });
        }
      },
      fail: () => resolve({ ok: false, error: '下载失败，请检查网络后重试' }),
    });
  });
}

function fileName(work, variant, format) {
  const title = String(work.title || '我的歌').replace(/[\\/:*?"<>|\r\n]/g, '-').slice(0, 36);
  return '哼两句成歌-' + title + '-' + (work.songIndex === 0 ? 'A面' : 'B面') + '-' +
    (variant === 'short' ? '高光分享版' : '完整版') + '.' + format;
}

module.exports = { isAudio, download, fileName };
