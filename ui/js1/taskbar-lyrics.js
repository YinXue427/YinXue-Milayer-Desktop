/* 任务栏歌词窗口：主窗口通过 Rust 转发 taskbar://state / taskbar://enabled */
(function () {
  var textEl = document.getElementById('text');
  var fill = document.getElementById('progFill');
  var body = document.body;
  var lastLyric = '';
  var T = window.__TAURI__;

  function fmt(s) {
    s = Math.max(0, Number(s) || 0);
    return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  }

  function render(s) {
    if (!s) return;
    body.classList.toggle('paused', !s.playing);
    var title = s.title || '';
    var line = (s.lyric || '').trim();
    var idle = !line;
    body.classList.toggle('idle', idle);
    var next = line || (title ? '♪ ' + title : 'Milayer');
    if (next !== lastLyric) {
      lastLyric = next;
      textEl.textContent = next;
      textEl.classList.remove('in');
      void textEl.offsetWidth;
      textEl.classList.add('in');
    }
    var dur = Number(s.duration) || 0;
    var pos = Number(s.position) || 0;
    var p = dur > 0 ? Math.min(1, Math.max(0, pos / dur)) : 0;
    fill.style.width = (p * 100).toFixed(2) + '%';
  }

  if (T && T.event) {
    T.event.listen('taskbar://state', function (e) { render(e.payload); });
    T.event.listen('taskbar://enabled', function (e) {
      body.classList.toggle('off', !e.payload);
    });
  } else {
    /* 浏览器里直接打开这个页面时，用一段假数据预览样式 */
    body.classList.add('preview');
    render({
      title: '海阔天空',
      artist: 'Beyond',
      lyric: '原谅我这一生不羁放纵爱自由',
      playing: true,
      position: 128,
      duration: 326
    });
    fill.style.width = '39%';
  }
})();
