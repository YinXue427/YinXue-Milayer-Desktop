/* ============================================================
   本地音乐库：扫描文件夹、索引标签、在详情页里播放
   ============================================================ */

var LocalLib = (function () {
  var folders = [];
  var tracks = [];
  var scanning = false;
  var currentFolder = null;
  var mounted = false;
  var scanRequested = false;
  var rootDir = '';
  var tabSongs = [];
  var tabQuery = '';
  var tabActive = false;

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
      el.textContent = folders.length ? (n + ' 首') : '未添加';
    }
    var openBtn = document.getElementById('localOpen');
    if (openBtn) openBtn.disabled = !folders.length;
  }

  function renderFolders() {
    var box = document.getElementById('localFolders');
    if (!box) return;
    if (!folders.length) {
      box.innerHTML = '<div class="lib-empty">尚未添加文件夹。</div>';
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
    var tabRescan = document.getElementById('libraryRescan');
    if (tabRescan) tabRescan.addEventListener('click', function () { scanAll(true); });
    var tabOpen = document.getElementById('libraryOpenFolder');
    if (tabOpen) tabOpen.addEventListener('click', function () {
      if (!NativeBridge.tauri) { toast('只在桌面版可用'); return; }
      NativeBridge.invoke('download_open_music_dir').catch(function (e) { toast('打开失败：' + e); });
    });
    var tabSearch = document.getElementById('librarySearchInput');
    if (tabSearch) tabSearch.addEventListener('input', function () {
      tabQuery = tabSearch.value.trim().toLowerCase();
      renderLibraryTab(false);
    });
    var tabGrid = document.getElementById('libraryGrid');
    if (tabGrid) tabGrid.addEventListener('click', function (e) {
      var card = e.target.closest('.card'); if (!card) return;
      var i = Number(card.dataset.i);
      if (!isFinite(i) || !tabSongs[i]) return;
      songs = tabSongs.slice();
      playSong(i, true);
      if (document.getElementById('queueMask') && document.getElementById('queueMask').classList.contains('on')) renderQueue();
    });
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

  function scanAll(silentToast) {
    scanRequested = true;
    invoke('library_rescan', { folderId: null }).then(function () {
      if (!silentToast) toast('开始重新扫描');
    }).catch(function (e) { scanRequested = false; toast('扫描失败：' + e); });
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

  function trackToSong(t) {
    var artists = t.artist || '本地音乐';
    var artist = t.album ? artists + ' · ' + t.album : artists;
    return {
      id: ++uid,
      nid: 'lib:' + t.id,
      libId: t.id,
      name: t.title || '未命名',
      artist: artist,
      _artists: artists,
      _album: t.album || '',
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

    detailSongs = tracks.map(trackToSong);
    if (typeof syncDetailDownloadBtn === 'function') syncDetailDownloadBtn();
    renderCards($('detailGridList'), detailSongs, true);
    var ds = document.querySelector('#detailView .detail-scroll');
    if (ds) ds.scrollTop = 0;
  }

  /* ---- 音乐库 tab：自动读取根目录 music/ 与手动添加的文件夹 ---- */
  function setRootSub(text) {
    var el = document.getElementById('librarySub');
    if (el) el.textContent = text;
  }

  function renderLibraryTab(refetch) {
    var grid = document.getElementById('libraryGrid');
    if (!grid) return;
    if (refetch === true) {
      if (!NativeBridge.tauri) {
        tabSongs = [];
        paintLibraryEmpty('只读预览', '桌面版会自动读取根目录 music 文件夹');
        return;
      }
      invoke('library_tracks', { folderId: null }).then(function (list) {
        tracks = list || [];
        renderDetailTracks = true;
        paintLibraryTab();
      }).catch(function () { paintLibraryTab(); });
      return;
    }
    paintLibraryTab();
  }

  var renderDetailTracks = false;

  function paintLibraryTab() {
    var grid = document.getElementById('libraryGrid');
    var empty = document.getElementById('libraryEmpty');
    var count = document.getElementById('libraryCount');
    if (!grid) return;
    var all = tracks.map(trackToSong);
    var q = tabQuery;
    tabSongs = q ? all.filter(function (s) {
      return (s.name || '').toLowerCase().indexOf(q) !== -1 ||
        (s.artist || '').toLowerCase().indexOf(q) !== -1 ||
        ((s._album || '').toLowerCase().indexOf(q) !== -1);
    }) : all;
    if (count) count.textContent = all.length ? (q ? tabSongs.length + ' / ' + all.length + ' 首' : all.length + ' 首') : '';
    if (!tabSongs.length) {
      grid.innerHTML = '';
      if (empty) {
        empty.style.display = 'flex';
        if (all.length && q) {
          empty.querySelector('.library-empty-title').textContent = '没有找到匹配的歌曲';
          empty.querySelector('.library-empty-sub').textContent = '试试其他关键词';
        } else {
          empty.querySelector('.library-empty-title').textContent = '音乐库还是空的';
          empty.querySelector('.library-empty-sub').textContent = '下载的歌曲会自动保存到根目录 music 文件夹，并出现在这里';
        }
      }
      return;
    }
    if (empty) empty.style.display = 'none';
    renderCards(grid, tabSongs, true);
  }

  function paintLibraryEmpty(title, sub) {
    var grid = document.getElementById('libraryGrid');
    var empty = document.getElementById('libraryEmpty');
    var count = document.getElementById('libraryCount');
    if (grid) grid.innerHTML = '';
    if (count) count.textContent = '';
    if (empty) {
      empty.style.display = 'flex';
      empty.querySelector('.library-empty-title').textContent = title;
      empty.querySelector('.library-empty-sub').textContent = sub;
    }
  }

  function openTab() {
    tabActive = true;
    if (!NativeBridge.tauri) { renderLibraryTab(true); return; }
    if (!rootDir) {
      invoke('download_music_dir').then(function (p) { rootDir = p || ''; }).catch(function () {});
    }
    var ready = (window.MediaAPI && MediaAPI.ready) ? Promise.resolve() : (window.MediaAPI ? MediaAPI.init() : Promise.resolve());
    ready.then(function () { renderLibraryTab(true); });
  }

  function closeTab() { tabActive = false; }

  function refreshLibraryTab(force) {
    if (tabActive) renderLibraryTab(true);
    else if (force) renderLibraryTab(true);
  }

  function parseTtmlTime(raw) {
    raw = String(raw || '').trim();
    if (raw.indexOf(':') !== -1) {
      var p = raw.split(':').map(parseFloat);
      if (p.length === 3) return p[0] * 3600 + p[1] * 60 + p[2];
      if (p.length === 2) return p[0] * 60 + p[1];
      return NaN;
    }
    return parseFloat(raw);
  }

  function parseTtmlSimple(text) {
    var out = [];
    var re = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
    var m;
    while ((m = re.exec(text))) {
      var attrs = m[1] || '';
      var bm = /(?:^|\s)begin="([^"]+)"/.exec(attrs);
      var em = /(?:^|\s)end="([^"]+)"/.exec(attrs);
      var t = bm ? parseTtmlTime(bm[1]) : NaN;
      if (!isFinite(t)) continue;
      var inner = m[2].replace(/<[^>]+>/g, '')
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
      if (!inner) continue;
      var endT = em ? parseTtmlTime(em[1]) : t + 4;
      out.push({ t: t, text: inner, end: isFinite(endT) ? endT : t + 4 });
    }
    out.sort(function (a, b) { return a.t - b.t; });
    return out;
  }

  function loadLyric(song) {
    if (!song || !song.libId || song._lyricLoaded) return Promise.resolve();
    song._lyricLoaded = true;
    if (!song._libLrc) { song.lyrics = []; return Promise.resolve(); }
    return invoke('library_lrc', { id: song.libId }).then(function (text) {
      if (!text) { song.lyrics = []; return; }
      var trimmed = text.trim();
      var lines = (trimmed.charAt(0) === '<' || /<tt[\s>]/i.test(trimmed))
        ? parseTtmlSimple(text)
        : parseLrc(text);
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
    invoke('download_music_dir').then(function (p) {
      rootDir = p || '';
      if (!tabActive || !document.getElementById('libraryCount') || !document.getElementById('libraryCount').textContent) {
        if (!tabSongs.length) setRootSub(rootDir ? ('自动读取 ' + rootDir) : '自动读取根目录 music 文件夹');
      }
    }).catch(function () {});
    NativeBridge.listen('library://scan', function (e) {
      var p = e.payload || {};
      var el = document.getElementById('localScanState');
      if (el) {
        if (p.phase === 'start') { scanning = true; el.textContent = '扫描中 0/' + p.total; }
        else if (p.phase === 'scan') el.textContent = '扫描中 ' + p.done + '/' + p.total;
        else if (p.phase === 'done') { scanning = false; el.textContent = '扫描完成'; }
        else if (p.phase === 'error') { scanning = false; el.textContent = '扫描失败'; }
      }
      if (p.phase === 'start' && tabActive) setRootSub('正在扫描 music 文件夹…');
      if (p.phase === 'done') {
        scanning = false;
        refreshFolders();
        invoke('download_music_dir').then(function (p2) {
          rootDir = p2 || rootDir;
          if (tabActive && !tabQuery) setRootSub(rootDir ? ('自动读取 ' + rootDir) : '自动读取根目录 music 文件夹');
        }).catch(function () {});
        if (scanRequested) { scanRequested = false; toast('音乐库已更新'); }
        renderLibraryTab(true);
      }
      if (p.phase === 'error') { scanRequested = false; if (tabActive) setRootSub('扫描失败，可点击重新扫描'); }
    });
  }

  return {
    boot: boot,
    refresh: refreshFolders,
    open: show,
    openTab: openTab,
    closeTab: closeTab,
    refreshLibraryTab: refreshLibraryTab,
    loadLyric: loadLyric,
    folders: function () { return folders; },
    isAvailable: function () { return NativeBridge.tauri; }
  };
})();
