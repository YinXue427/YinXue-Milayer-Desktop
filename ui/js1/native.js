/* ============================================================
   桌面桥：Tauri invoke / 本机媒体服务 / 离线缓存
   ------------------------------------------------------------
   浏览器版没有 window.__TAURI__，所有方法都安全降级为 null，
   页面照常能跑，只是桌面专属功能不出现。
   ============================================================ */

var NativeBridge = (function () {
  var T = window.__TAURI__ || null;
  var has = !!(T && T.core && T.core.invoke);

  function invoke(cmd, args) {
    if (!has) return Promise.reject(new Error('not tauri'));
    return T.core.invoke(cmd, args || {});
  }

  function listen(name, cb) {
    if (!T || !T.event) return function () {};
    try { return T.event.listen(name, cb); } catch (e) { return function () {}; }
  }

  function emit(name, payload) {
    if (!T || !T.event) return;
    try { T.event.emit(name, payload); } catch (e) {}
  }

  return {
    tauri: has,
    raw: T,
    invoke: invoke,
    listen: listen,
    emit: emit,
    isDesktop: function () { return has; }
  };
})();

/* 本机媒体服务：网易云音频经 127.0.0.1 代理，解决 WebAudio 的跨域静音 */
var MediaAPI = {
  ready: false,
  base: '',
  token: '',
  _init: null,
  init: function () {
    if (!NativeBridge.tauri) return Promise.resolve(false);
    if (this._init) return this._init;
    this._init = NativeBridge.invoke('media_info').then(function (info) {
      if (!info || !info.base) return false;
      MediaAPI.base = info.base;
      MediaAPI.token = info.token;
      MediaAPI.ready = true;
      try { audio.crossOrigin = 'anonymous'; } catch (e) {}
      return true;
    }).catch(function (e) {
      console.warn('[media]', e);
      return false;
    });
    return this._init;
  },
  owns: function (url) {
    return !!(this.ready && url && url.indexOf(this.base + '/') === 0);
  },
  fileUrl: function (path) {
    if (!this.ready || !path) return '';
    return this.base + '/file?t=' + encodeURIComponent(this.token) + '&p=' + encodeURIComponent(path);
  },
  proxyUrl: function (url) {
    if (!this.ready || !url) return url || '';
    if (!/^https?:/i.test(url)) return url;
    return this.base + '/proxy?t=' + encodeURIComponent(this.token) + '&u=' + encodeURIComponent(url);
  },
  wrap: function (url) {
    if (!url) return url;
    return this.ready ? this.proxyUrl(url) : url;
  },
  /* 设置 <audio> 的 crossOrigin：只有自家媒体服务才需要，外链乱设会被拒绝 */
  applyTo: function (el, url) {
    try {
      if (this.owns(url)) el.crossOrigin = 'anonymous';
      else el.removeAttribute('crossorigin');
    } catch (e) {}
  }
};

/* ============================================================
   离线缓存
   ============================================================ */
var Offline = (function () {
  var memo = {};
  var inflight = {};
  var auto = true;
  var stats = { count: 0, size: 0, limit_gb: 2 };

  function invoke(cmd, args) { return NativeBridge.invoke(cmd, args); }

  function loadPrefs() {
    auto = Store.get('offline_auto', true) !== false;
  }

  function human(n) {
    n = Number(n) || 0;
    if (n > 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
    if (n > 1024 * 1024) return (n / 1024 / 1024).toFixed(0) + ' MB';
    return (n / 1024).toFixed(0) + ' KB';
  }

  function lookup(nid) {
    if (!NativeBridge.tauri || !nid) return Promise.resolve(null);
    if (memo[nid] !== undefined) return Promise.resolve(memo[nid]);
    return invoke('offline_lookup', { nid: String(nid) }).then(function (item) {
      if (!item || !item.path) { memo[nid] = null; return null; }
      var url = MediaAPI.fileUrl(item.path);
      var hit = {
        url: url,
        quality: item.quality || '',
        path: item.path,
        size: item.size,
        title: item.title
      };
      memo[nid] = hit;
      return hit;
    }).catch(function () { memo[nid] = null; return null; });
  }

  function cache(song, rawUrl, quality) {
    if (!auto || !NativeBridge.tauri || !song || !song.nid || !rawUrl) return;
    var nid = String(song.nid);
    if (inflight[nid]) return;
    inflight[nid] = true;
    invoke('offline_enqueue', {
      task: {
        nid: nid,
        url: rawUrl,
        title: song.name || '',
        artist: song.artist || '',
        cover: song.cover || '',
        quality: quality || song.level || audioLevel || ''
      }
    }).catch(function () { inflight[nid] = false; });
  }

  function refreshStats() {
    if (!NativeBridge.tauri) return Promise.resolve(stats);
    return invoke('offline_stats').then(function (s) {
      stats = s || stats;
      var el = document.getElementById('offlineUsage');
      if (el) el.textContent = stats.count ? (stats.count + ' 首 · ' + human(stats.size)) : '还没有缓存';
      var bar = document.getElementById('offlineBar');
      if (bar) {
        var pct = stats.limit_gb > 0 ? Math.min(100, stats.size / (stats.limit_gb * 1024 * 1024 * 1024) * 100) : 0;
        bar.style.width = pct.toFixed(1) + '%';
      }
      var lim = document.getElementById('offlineLimit');
      if (lim) lim.value = String(stats.limit_gb);
      return stats;
    }).catch(function () { return stats; });
  }

  function setLimit(gb) {
    return invoke('offline_set_limit', { gb: Number(gb) }).then(refreshStats).catch(function () {});
  }

  function clear() {
    return invoke('offline_clear').then(function () {
      memo = {};
      toast('离线缓存已清空');
      return refreshStats();
    }).catch(function (e) { toast('清空失败：' + e); });
  }

  function setAuto(on) {
    auto = !!on;
    Store.set('offline_auto', auto);
  }

  loadPrefs();

  if (NativeBridge.tauri) {
    NativeBridge.listen('offline://progress', function (e) {
      var p = e.payload || {};
      if (p.state === 'done') {
        memo[p.nid] = undefined;
        refreshStats();
        var s = (typeof songs !== 'undefined' && typeof cur === 'number' && cur >= 0) ? songs[cur] : null;
        if (s && String(s.nid) === String(p.nid)) toast('已缓存到本地，下次断网也能听');
      } else if (p.state === 'error') {
        delete inflight[p.nid];
        console.warn('[offline]', p.error);
      }
    });
  }

  return {
    auto: function () { return auto; },
    setAuto: setAuto,
    lookup: lookup,
    cache: cache,
    refreshStats: refreshStats,
    setLimit: setLimit,
    clear: clear,
    human: human,
    forget: function (nid) { memo[nid] = undefined; }
  };
})();
