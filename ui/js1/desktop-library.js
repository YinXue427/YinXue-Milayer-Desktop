/* ============================================================
   本地音乐库：扫描文件夹、索引标签、在详情页里播放
   ============================================================ */

var LocalLib = (function () {
  var folders = [];
  var tracks = [];
  var scanning = false;
  var currentFolder = null;
  var mounted = false;

  function invoke(cmd, args) { return NativeBridge.invoke(cmd, args); }

  function refreshFolders() {
    if (!NativeBridge.tauri) return Promise.resolve([]);
    return invoke('library_folders').then(function (list) {
      folders = list || [];
      renderFolders();
      renderStats();
      return folders;
    }).catch(function () { return []; });
  }

  function renderStats() {
    var el = document.getElementById('localStat');
    if (el) {
      var n = folders.reduce(function (a, f) { return a + (f.count || 0); }, 0);
      el.textContent = folders.length ? (n + ' 首 · ' + folders.length + ' 个文件夹') : '还没有添加文件夹';
    }
    var openBtn = document.getElementById('localOpen');
    if (openBtn) openBtn.disabled = !folders.length;
  }

  function renderFolders() {
    var box = document.getElementById('localFolders');
    if (!box) return;
    if (!folders.length) {
      box.innerHTML = '<div class="lib-empty">添加一个文件夹，Milayer 会读标签、封面和内嵌歌词。</div>';
      return;
    }
    box.innerHTML = folders.map(function (f) {
      var name = f.path.split(/[\\/]/).filter(Boolean).pop() || f.path;
      return '<div class="lib-folder" data-folder="' + f.id + '">' +
        '<span class="lib-folder-name" title="' + esc(f.path) + '">' + esc(name) + '</span>' +
        '<span class="lib-folder-count">' + f.count + '</span>' +
        '<button class="lib-folder-del" data-del="' + f.id + '" title="移除">×</button>' +
        '</div>';
    }).join('');
  }

  function bindUI() {
    if (mounted) return;
    mounted = true;
    var add = document.getElementById('localAddFolder');
    if (add) add.addEventListener('click', addFolder);
    var rescan = document.getElementById('localRescan');
    if (rescan) rescan.addEventListener('click', function () { scanAll(); });
    var open = document.getElementById('localOpen');
    if (open) open.addEventListener('click', function () { show(null); });
    var box = document.getElementById('localFolders');
    if (box) box.addEventListener('click', function (e) {
      var del = e.target.closest('[data-del]');
      if (del) {
        e.stopPropagation();
        removeFolder(Number(del.dataset.del));
        return;
      }
      var row = e.target.closest('[data-folder]');
      if (row) show(Number(row.dataset.folder));
    });
  }

  function addFolder() {
    if (!NativeBridge.tauri) { toast('本地音乐库只在桌面版可用'); return; }
    invoke('pick_music_folder').then(function (path) {
      if (!path) return;
      toast('正在添加并扫描…');
      return invoke('library_add_folder', { path: path }).then(function () {
        return refreshFolders();
      });
    }).catch(function (e) { toast('添加失败：' + e); });
  }

  function removeFolder(id) {
    invoke('library_remove_folder', { id: id }).then(function () {
      toast('已移除该文件夹');
      return refreshFolders();
    }).catch(function (e) { toast('移除失败：' + e); });
  }

  function scanAll() {
    if (!folders.length) return;
    invoke('library_rescan', { folderId: null }).then(function () {
      toast('开始重新扫描');
    }).catch(function (e) { toast('扫描失败：' + e); });
  }

  function show(folderId) {
    if (!NativeBridge.tauri) { toast('本地音乐库只在桌面版可用'); return; }
    currentFolder = folderId;
    var title = folderId ? folderName(folderId) : '本地音乐';
    toast('正在读取音乐库…');
    invoke('library_tracks', { folderId: folderId }).then(function (list) {
      tracks = list || [];
      renderDetail(title);
    }).catch(function (e) { toast('读取失败：' + e); });
  }

  function folderName(id) {
    var f = folders.find(function (x) { return x.id === id; });
    if (!f) return '本地音乐';
    return f.path.split(/[\\/]/).filter(Boolean).pop() || '本地音乐';
  }

  function codecSummary() {
    var seen = {};
    tracks.forEach(function (t) { if (t.codec) seen[t.codec] = (seen[t.codec] || 0) + 1; });
    var bits = tracks.filter(function (t) { return t.bit_depth >= 24; }).length;
    var parts = Object.keys(seen).sort(function (a, b) { return seen[b] - seen[a]; }).slice(0, 4)
      .map(function (k) { return k + ' ' + seen[k]; });
    if (bits) parts.push(bits + ' 首 24-bit');
    return parts.join(' · ');
  }

  function renderDetail(title) {
    setView('detail');
    $('detailName').textContent = title;
    $('detailNavTitle').textContent = title;
    $('detailDesc').textContent = codecSummary() || '按标签整理的本机音乐';
    $('detailSub').textContent = tracks.length + ' 首歌曲';
    var firstCover = tracks.find(function (t) { return t.cover; });
    if (firstCover) $('detailCover').src = MediaAPI.fileUrl(firstCover.cover);
    else $('detailCover').removeAttribute('src');

    detailSongs = tracks.map(function (t) {
      var artist = t.artist || '本地音乐';
      if (t.album) artist += ' · ' + t.album;
      return {
        id: ++uid,
        nid: 'lib:' + t.id,
        libId: t.id,
        name: t.title || '未命名',
        artist: artist,
        url: MediaAPI.fileUrl(t.path),
        cover: t.cover ? MediaAPI.fileUrl(t.cover) : null,
        hasExternalCover: !!t.cover,
        lyrics: [],
        dur: Number(t.duration) || 0,
        base: '',
        source: 'local',
        codec: t.codec,
        sampleRate: t.sample_rate,
        bitDepth: t.bit_depth,
        bitrate: t.bitrate,
        channels: t.channels,
        _libLrc: t.lrc || ''
      };
    });
    renderCards($('detailGridList'), detailSongs, true);
    $('detailGridList').scrollTop = 0;
  }

  function loadLyric(song) {
    if (!song || !song.libId || song._lyricLoaded) return Promise.resolve();
    song._lyricLoaded = true;
    if (!song._libLrc) { song.lyrics = []; return Promise.resolve(); }
    return invoke('library_lrc', { id: song.libId }).then(function (text) {
      if (!text) { song.lyrics = []; return; }
      var lines = parseLrc(text);
      song.lyrics = lines || [];
      song.lyricsType = 'lrc';
      if (songs[cur] === song) renderLyrics();
    }).catch(function () {});
  }

  function boot() {
    bindUI();
    if (!NativeBridge.tauri) {
      renderStats();
      return;
    }
    refreshFolders();
    NativeBridge.listen('library://scan', function (e) {
      var p = e.payload || {};
      var el = document.getElementById('localScanState');
      if (el) {
        if (p.phase === 'start') { scanning = true; el.textContent = '扫描中 0/' + p.total; }
        else if (p.phase === 'scan') el.textContent = '扫描中 ' + p.done + '/' + p.total;
        else if (p.phase === 'done') { scanning = false; el.textContent = '扫描完成'; }
        else if (p.phase === 'error') { scanning = false; el.textContent = '扫描失败'; }
      }
      if (p.phase === 'done') {
        refreshFolders();
        toast('音乐库已更新');
      }
    });
  }

  return {
    boot: boot,
    refresh: refreshFolders,
    open: show,
    loadLyric: loadLyric,
    folders: function () { return folders; },
    isAvailable: function () { return NativeBridge.tauri; }
  };
})();
