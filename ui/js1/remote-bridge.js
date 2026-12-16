/* 手机遥控桥：把手机发来的搜索 / 推荐 / 点歌 / 进度 / 音量，
   翻译成桌面播放器的动作，再把列表回给发起请求的那台手机。
   没有 Tauri（网页版）时整段不执行。 */
(function () {
  var T = window.__TAURI__;
  if (!T || !T.core) return;

  var invoke = T.core.invoke;

  function reply(client, obj) {
    if (!client) return;
    try {
      invoke('remote_reply', { client: client, text: JSON.stringify(obj) });
    } catch (e) {}
  }

  function artistOf(s) {
    if (s.ar) return s.ar.map(function (a) { return a.name; }).join(' / ');
    if (s.artists) return s.artists.map(function (a) { return a.name; }).join(' / ');
    return s.artist || '未知';
  }

  function lite(s) {
    return {
      nid: s.id || s.nid,
      name: s.name || '未知歌曲',
      artist: artistOf(s),
      cover: normalizePic((s.al && s.al.picUrl) || (s.album && s.album.picUrl) || s.cover || ''),
      dur: ((s.dt || s.duration || 0) / 1000) | 0
    };
  }

  function search(q, client, req) {
    API.fetch(API_BASE + '/cloudsearch?keywords=' + encodeURIComponent(q) + '&type=1&limit=24')
      .then(function (r) { return r.json(); })
      .then(function (d) {
        var r = (d && d.result) || {};
        var list = (r.songs || r.song || []).map(lite);
        reply(client, { type: 'list', req: req, kind: 'search', q: q, items: list });
      })
      .catch(function (e) {
        reply(client, { type: 'list', req: req, kind: 'search', q: q, items: [], error: String((e && e.message) || e) });
      });
  }

  function recommend(client, req) {
    API.getDailyRecommend()
      .then(function (list) {
        reply(client, { type: 'list', req: req, kind: 'recommend', items: (list || []).slice(0, 30).map(lite) });
      })
      .catch(function () {
        /* 没登录时每日推荐会空：退到私人雷达，再退到排行榜 */
        API.getRadarSongs()
          .then(function (list) {
            reply(client, { type: 'list', req: req, kind: 'recommend', items: (list || []).slice(0, 30).map(lite) });
          })
          .catch(function (e) {
            reply(client, { type: 'list', req: req, kind: 'recommend', items: [], error: String((e && e.message) || e) });
          });
      });
  }

  function playItem(item) {
    if (!item || !item.nid) return;
    var i = -1;
    for (var k = 0; k < songs.length; k++) {
      if (String(songs[k].nid) === String(item.nid) && (!item.source || songs[k].source === item.source)) { i = k; break; }
    }
    if (i >= 0) { playSong(i, false); return; }
    var song = {
      id: ++uid,
      nid: item.nid,
      name: item.name || '未知歌曲',
      artist: item.artist || '未知',
      url: null,
      cover: item.cover || null,
      hasExternalCover: !!item.cover,
      lyrics: [],
      dur: item.dur || 0,
      base: '',
      source: isOnlineSource(item.source) ? item.source : musicSource,
      _insert: true
    };
    /* 上次点歌留下的插播还没播到就再点一首：先把旧的摘掉，别在队列里堆一串 */
    if (typeof cur === 'number' && cur >= 0) {
      for (var k = songs.length - 1; k > cur; k--) {
        if (songs[k] && songs[k]._insert) songs.splice(k, 1);
      }
    }
    var at = (typeof cur === 'number' && cur >= 0 && cur < songs.length) ? cur + 1 : songs.length;
    songs.splice(at, 0, song);
    playSong(at, false);
    if (typeof renderQueue === 'function') renderQueue();
    Store.savePlaylist();
  }

  if (NativeBridge && NativeBridge.listen) {
    NativeBridge.listen('milayer://remote', function (e) {
      var p = e.payload || {};
      var cmd = p.cmd;
      var client = p.client;
      try {
        if (cmd === 'toggle') { togglePlay(); return; }
        if (cmd === 'next') { step(1); return; }
        if (cmd === 'prev') { step(-1); return; }
        if (cmd === 'seek') {
          var v = Number(p.value);
          if (isFinite(v) && v >= 0) audio.currentTime = v;
          return;
        }
        if (cmd === 'volume') {
          var lv = Math.max(0, Math.min(1, Number(p.value) || 0));
          invoke('system_volume_set', { level: lv });
          return;
        }
        if (cmd === 'mute') {
          invoke('system_volume').then(function (s) {
            invoke('system_volume_mute', { muted: !(s && s.muted) });
          }).catch(function () {});
          return;
        }
        if (cmd === 'search') {
          var q = String(p.q || '').trim();
          if (q) search(q, client, p.req);
          return;
        }
        if (cmd === 'recommend') { recommend(client, p.req); return; }
        if (cmd === 'play') { playItem(p.item); return; }
      } catch (err) {
        console.warn('[remote-bridge]', err);
      }
    });
  }
})();