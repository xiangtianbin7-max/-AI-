let optionReady = false;

function configurePlayback() {
  if (typeof wx === 'undefined') return;
  if (wx.setInnerAudioOption) {
    try {
      wx.setInnerAudioOption({
        // 真机上避免被 iOS 静音键吞掉；播放成品/试听都走外放媒体音量。
        obeyMuteSwitch: false,
        mixWithOther: false,
        speakerOn: true,
        success: () => { optionReady = true; },
        fail: () => {
          // 旧基础库不认识 speakerOn 时，至少保留媒体音量与静音键策略。
          try {
            wx.setInnerAudioOption({
              obeyMuteSwitch: false,
              mixWithOther: false,
              success: () => { optionReady = true; },
              fail: () => { optionReady = false; },
            });
          } catch (e) {
            optionReady = false;
          }
        },
      });
    } catch (e) {
      optionReady = false;
    }
  }
}

function prepare(ctx) {
  if (!optionReady) configurePlayback();
  if (!ctx) return ctx;
  try { ctx.obeyMuteSwitch = false; } catch (e) { /* 低版本兼容 */ }
  try { ctx.speakerOn = true; } catch (e) { /* 低版本兼容 */ }
  try { ctx.volume = 1; } catch (e) { /* 低版本兼容 */ }
  return ctx;
}

function createInnerAudioContext(handlers) {
  configurePlayback();
  const ctx = wx.createInnerAudioContext();
  prepare(ctx);
  if (handlers) {
    if (handlers.onEnded) ctx.onEnded(handlers.onEnded);
    if (handlers.onStop) ctx.onStop(handlers.onStop);
    if (handlers.onError) ctx.onError(handlers.onError);
    if (handlers.onCanplay) ctx.onCanplay(handlers.onCanplay);
    if (handlers.onTimeUpdate) ctx.onTimeUpdate(handlers.onTimeUpdate);
    if (handlers.onPlay && ctx.onPlay) ctx.onPlay(handlers.onPlay);
    if (handlers.onPause && ctx.onPause) ctx.onPause(handlers.onPause);
  }
  return ctx;
}

function play(ctx) {
  prepare(ctx);
  ctx.play();
}

module.exports = {
  configurePlayback,
  createInnerAudioContext,
  play,
};
