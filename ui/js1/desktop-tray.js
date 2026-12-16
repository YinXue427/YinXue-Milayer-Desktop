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
      var cov = s.cover || '';
      if (String(cov).indexOf('blob:') === 0) cov = '';
      /* 手机遥控访问不到 127.0.0.1，本地封面不下发 */
      if (window.MediaAPI && MediaAPI.owns(cov)) cov = '';
      var nextTitle = '', nextArtist = '';
      if (mode === 'one') {
        nextTitle = s.name || ''; nextArtist = s.artist || '';
      } else if (mode !== 'shuffle' && songs.length > 1) {
        var ns = songs[(cur + 1) % songs.length];
        if (ns) { nextTitle = ns.name || ''; nextArtist = ns.artist || ''; }
      }
      var snap = {
        title: s.name || '',
        nid: s.nid ? String(s.nid) : '',
        artist: s.artist || '',
        cover: cov,
        next_title: nextTitle,
        next_artist: nextArtist,
        playing: !!(typeof audio !== 'undefined' && audio && !audio.paused && !audio.ended),
        position: (typeof audio !== 'undefined' && audio && isFinite(audio.currentTime)) ? audio.currentTime : 0,
        duration: (typeof audio !== 'undefined' && audio && isFinite(audio.duration)) ? audio.duration : 0,
        lyric: window.__nativeLyric || '',
        volume: (window.Fade && typeof Fade.baseVolume === 'function') ? Fade.baseVolume() : (audio.volume || 0.8),
        mode: (typeof mode !== 'undefined') ? mode : 'loop',
        lyric_title: !!(typeof mediaLyricTitleOn !== 'undefined' && mediaLyricTitleOn)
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
