/* 桌面端专属：把托盘菜单的命令转给播放器。
   网页版没有 window.__TAURI__，这段直接不执行。 */
(function () {
  var T = window.__TAURI__;
  if (!T || !T.event) return;
  document.documentElement.classList.add('is-tauri');

  T.event.listen('milayer://tray', function (e) {
    var act = e.payload;
    try {
      if (act === 'toggle' && typeof togglePlay === 'function') togglePlay();
      else if (act === 'next' && typeof step === 'function') step(1);
      else if (act === 'prev' && typeof step === 'function') step(-1);
    } catch (err) {
      console.warn('[tray]', err);
    }
  });
})();
