(function () {
  let stream = null, recorder = null, chunks = [], timer = null, hold = false, startedAt = 0;
  let resultUrl = '', player = null, discard = false;
  const supported = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  function releaseStream() { if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; }
  function clearAudio() { if (player) { player.pause(); player = null; } if (resultUrl) URL.revokeObjectURL(resultUrl); resultUrl = ''; }
  async function prepare() {
    if (!supported()) throw new Error('当前浏览器不支持录音，请使用最新版 Chrome 或 Edge 打开本地地址。');
    if (stream && stream.active) return;
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  }
  async function start(callbacks) {
    if (hold || recorder) return;
    hold = true;
    try {
      await prepare();
      if (!hold) { releaseStream(); callbacks.cancelled(); return; }
      clearAudio(); chunks = []; discard = false;
      recorder = new MediaRecorder(stream);
      recorder.ondataavailable = event => { if (event.data && event.data.size) chunks.push(event.data); };
      recorder.onerror = () => { hold = false; recorder = null; clearInterval(timer); releaseStream(); callbacks.error('录音失败，请检查麦克风后重试。'); };
      recorder.onstop = () => {
        const duration = Math.round((Date.now() - startedAt) / 1000);
        const blob = new Blob(chunks, { type: recorder && recorder.mimeType || 'audio/webm' });
        recorder = null; releaseStream();
        if (discard) { discard = false; return; }
        if (duration < 5 || !blob.size) { callbacks.tooShort(duration); return; }
        resultUrl = URL.createObjectURL(blob); callbacks.done(duration);
      };
      recorder.start(); startedAt = Date.now(); callbacks.started();
      timer = setInterval(() => { const seconds = Math.floor((Date.now() - startedAt) / 1000); callbacks.tick(seconds); if (seconds >= 30) stop(); }, 200);
    } catch (e) { hold = false; recorder = null; releaseStream(); callbacks.error(e.name === 'NotAllowedError' ? '麦克风未授权，请在浏览器地址栏允许麦克风后重试。' : (e.message || '无法启动麦克风，请检查设备。')); }
  }
  function stop() { hold = false; clearInterval(timer); timer = null; if (recorder && recorder.state !== 'inactive') recorder.stop(); }
  async function play() { if (!resultUrl) throw new Error('请先录音。'); if (player) player.pause(); player = new Audio(resultUrl); await player.play(); }
  function reset() { discard = true; stop(); releaseStream(); clearAudio(); }
  window.addEventListener('pagehide', reset);
  window.localRecording = { start, stop, play, reset, prepare, supported };
})();
