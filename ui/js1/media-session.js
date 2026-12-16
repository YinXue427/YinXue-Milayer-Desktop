/* ============================================================
   系统媒体控制 MediaSession
   ============================================================ */

var MediaSession = {
  supported: 'mediaSession' in navigator,
  _song: null,
  _songRef: null,
  _lyric: '',
  init() {
    /* 桌面端由 Rust 的 Windows SMTC 接管系统媒体浮层，WebView2 的 mediaSession 关掉以免出现重复的“未知应用” */
    var T = window.__TAURI__;
    if (T && T.event) {
      this._native = true;
      this.supported = false;
      T.event.listen('milayer://media-action', function (e) {
        try {
          var p = e.payload;
          var act = (p && typeof p === 'object') ? p.action : p;
          if (act === 'play') { if (audio.paused && typeof togglePlay === 'function') togglePlay(); }
          else if (act === 'pause') { if (!audio.paused) audio.pause(); }
          else if (act === 'next') { if (typeof step === 'function') step(1); }
          else if (act === 'prev') { if (typeof step === 'function') step(-1); }
          else if (act === 'seek' && p && isFinite(p.position)) { audio.currentTime = p.position; }
        } catch (err) {}
      });
      return;
    }
    if (!this.supported) return;
    var set = (action, handler) => {
      try { navigator.mediaSession.setActionHandler(action, handler); } catch (e) {}
    };
    set('play', () => { if (audio.paused) togglePlay(); });
    set('pause', () => { if (!audio.paused) audio.pause(); });
    set('previoustrack', () => step(-1));
    set('nexttrack', () => step(1));
    /* 系统媒体控制的“快进 / 快退”改成切歌，不再拖动进度 */
    set('seekforward', () => step(1));
    set('seekbackward', () => step(-1));
  },
  /* 当前歌词（由 lyrics-sync 行切换时写入） */
  setLyric(text) {
    var t = String(text || '').replace(/\s+/g, ' ').trim();
    window.__nativeLyric = t;
    if (!this.supported) return;
    if (t === this._lyric) return;
    this._lyric = t;
    if (this._song) this.update(this._song);
  },
  refresh() {
    if (this._song) this.update(this._song);
  },
  update(song) {
    if (!this.supported) return;
    if (!song) {
      this._song = null;
      this._songRef = null;
      this._lyric = '';
      navigator.mediaSession.metadata = null;
      return;
    }
    if (this._songRef !== song) {
      this._songRef = song;
      this._lyric = '';
    }
    this._song = song;
    try {
      var artwork = song.cover ? [
        { src: normalizePic(song.cover, 96), sizes: '96x96', type: 'image/jpeg' },
        { src: normalizePic(song.cover, 192), sizes: '192x192', type: 'image/jpeg' },
        { src: normalizePic(song.cover, 512), sizes: '512x512', type: 'image/jpeg' }
      ] : [];
      var title = song.name || '未知歌曲';
      var artist = song.artist || 'YinXue Milayer';
      /* 系统媒体信息显示歌词：标题=当前歌词，歌手栏=歌曲名-歌手 */
      if (mediaLyricTitleOn && this._lyric) {
        title = this._lyric;
        artist = (song.name || '未知歌曲') + '-' + (song.artist || '未知歌手');
      }
      navigator.mediaSession.metadata = new MediaMetadata({
        title: title,
        artist: artist,
        album: 'YinXue Milayer',
        artwork
      });
    } catch(e) {}
  },
  setPlayState(playing) {
    if (!this.supported) return;
    try { navigator.mediaSession.playbackState = playing ? 'playing' : 'paused'; } catch(e) {}
  }
};
