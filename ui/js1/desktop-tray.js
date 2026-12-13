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
      else if (act === 'search' || act === 'my') {
        var i = act === 'search' ? 2 : 3;
        var el = document.querySelector('.sb-nav-item[data-index="' + i + '"]') ||
                 document.querySelector('.nav-tab[data-index="' + i + '"]');
        if (el) el.click();
      }
      else if (act === 'player-full') {
        if (typeof setView === 'function') setView('player');
        if (typeof applyFullLayout === 'function') applyFullLayout(true);
        if (typeof noteTauriFull === 'function') noteTauriFull(true);
      }
      else if (act === 'settings') {
        var entry = document.getElementById('openSettingsPlayer');
        if (entry) entry.click();
      }
    } catch (err) {
      console.warn('[tray]', err);
    }
  });

  /* 把当前播放快照推给 Rust，右键菜单弹出来时直接读 */
  var lastSnap = '';
  function pushSnap() {
    try {
      if (!T.core) return;
      var s = (typeof songs !== 'undefined' && typeof cur === 'number' && cur >= 0) ? songs[cur] : null;
      if (!s) return;
      var snap = {
        title: s.name || '',
        artist: s.artist || '',
        cover: (s.cover && String(s.cover).indexOf('blob:') !== 0) ? s.cover : '',
        playing: !!(typeof audio !== 'undefined' && audio && !audio.paused && !audio.ended),
        position: (typeof audio !== 'undefined' && audio && isFinite(audio.currentTime)) ? audio.currentTime : 0,
        duration: (typeof audio !== 'undefined' && audio && isFinite(audio.duration)) ? audio.duration : 0
      };
      var key = JSON.stringify(snap);
      if (key === lastSnap) return;
      lastSnap = key;
      T.core.invoke('sync_player_state', { snap: snap });
    } catch (err) {}
  }
  setInterval(pushSnap, 700);
  pushSnap();
})();
