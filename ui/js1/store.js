/* ============================================================
   本地存储 Store
   ============================================================ */

var Store = {
  set(key, value) {
    try { localStorage.setItem('yin_' + key, typeof value === 'string' ? value : JSON.stringify(value)); } catch(e) {}
  },
  get(key, defaultValue) {
    try {
      const val = localStorage.getItem('yin_' + key);
      if (val === null) return defaultValue;
      try { return JSON.parse(val); } catch { return val; }
    } catch(e) { return defaultValue; }
  },
  savePlaylist() {
    /* 网易云与 QQ 歌曲保存在同一个播放列表里，保留各自的 source */
    const list = songs.filter(s => isOnlineSource(s.source)).map(s => ({
      nid: s.nid, name: s.name, artist: s.artist, cover: s.cover, dur: s.dur, source: s.source
    }));
    const curSong = (cur >= 0 && songs[cur]) ? songs[cur] : null;
    const curNid = (curSong && isOnlineSource(curSong.source)) ? curSong.nid : null;
    const curSource = (curSong && isOnlineSource(curSong.source)) ? curSong.source : null;
    var vol = (window.Fade && Fade.baseVolume) ? Fade.baseVolume() : audio.volume;
    this.set('playlist', { songs: list, curNid, curSource, mode, volume: vol });
    if (window.NativeAudio && window.NativeAudio.active) {
      try { NativeAudio.syncQueue(); } catch (e) {}
    }
  },
  restorePlaylist() {
    const data = this.get('playlist', null);
    if (!data || !data.songs || !data.songs.length) return false;
    songs = data.songs.map(s => ({ ...s, source: isOnlineSource(s.source) ? s.source : 'netease', url: null, lyrics: [], _lyricLoaded: false, hasExternalCover: !!s.cover, base: '' }));
    if (data.curNid != null) {
      cur = songs.findIndex(s => s.nid === data.curNid && (!data.curSource || s.source === data.curSource));
      if (cur < 0) cur = songs.findIndex(s => s.nid === data.curNid);
    } else cur = -1;
    if (cur >= 0 && !songs[cur]) cur = -1;
    mode = data.mode || 'loop';
    if (data.volume != null && data.volume > 0.02) {
      Store.set('volume', data.volume);
      audio.volume = (window.Fade && Fade.usingGain && Fade.usingGain()) ? 1 : data.volume;
    }
    return cur >= 0;
  }
};
