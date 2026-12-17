/* ============================================================
   歌曲下载：批量歌单 / 单曲，选择歌词格式，后端并发下载与写入元数据
   ============================================================ */

var DownloadManager = (function () {
  var pending = [];
  var lyricFmt = 'auto';
  var activeJob = null;
  var dockTimer = null;
  var toastTimer = null;
  var mounted = false;

  function invoke(cmd, args) { return NativeBridge.invoke(cmd, args); }
  function $id(id) { return document.getElementById(id); }

  function isDesktop() { return !!(window.NativeBridge && NativeBridge.tauri); }

  function splitMeta(song) {
    if (song && (song._artists !== undefined || song._album !== undefined)) {
      return {
        artist: song._artists || '',
        album: song._album || ''
      };
    }
    var raw = String((song && song.artist) || '');
    var idx = raw.indexOf(' · ');
    if (idx === -1) return { artist: raw === '未知' ? '' : raw, album: '' };
    return { artist: raw.slice(0, idx), album: raw.slice(idx + 3) };
  }

  function buildTasks(list) {
    var out = [];
    var level = (typeof audioLevel !== 'undefined' && audioLevel) || Store.get('audio_level', 'exhigh') || 'exhigh';
    list.forEach(function (s, i) {
      if (!s || !isOnlineSource(s.source) || !s.nid) return;
      var meta = splitMeta(s);
      var src = s.source === 'qq' ? 'qq' : 'netease';
      var cookie = Store.get(src === 'qq' ? 'qq_cookie' : 'netease_cookie', '') || '';
      if (!cookie && typeof userCookie !== 'undefined' && musicSource === src) cookie = userCookie || '';
      out.push({
        source: src,
        nid: String(s.nid),
        title: s.name || '',
        artist: meta.artist && meta.artist !== '未知' ? meta.artist : '',
        album: meta.album || '',
        cover: s.cover || '',
        duration: Number(s.dur) || 0,
        level: level,
        cookie: cookie,
        api: apiBaseFor(src),
        track: list.length > 1 ? (i + 1) : null
      });
    });
    return out;
  }

  function levelLabel() {
    var labels = { standard: '标准', higher: '较高', exhigh: '极高', lossless: '无损', hires: 'Hi-Res' };
    var cur = (typeof audioLevel !== 'undefined' && audioLevel) || Store.get('audio_level', 'exhigh') || 'exhigh';
    if (typeof AUDIO_LEVELS !== 'undefined' && AUDIO_LEVELS) {
      var hit = AUDIO_LEVELS.find(function (x) { return x.key === cur; });
      if (hit && hit.label) return hit.label;
    }
    return labels[cur] || '极高';
  }

  function paintSeg() {
    document.querySelectorAll('#dlLyricSeg button').forEach(function (b) {
      var on = b.dataset.fmt === lyricFmt;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  function openDialog(list) {
    var usable = (list || []).filter(function (s) { return s && isOnlineSource(s.source) && s.nid; });
    if (!usable.length) { toast('本地歌曲无需下载'); return; }
    if (!isDesktop()) { toast('歌曲下载只在桌面版可用'); return; }
    pending = usable;
    var n = pending.length;
    $id('dlTitle').textContent = n > 1 ? '下载歌单' : '下载歌曲';
    $id('dlCount').textContent = n + ' 首歌曲';
    $id('dlQuality').textContent = levelLabel() + '音质';
    $id('dlTarget').textContent = 'music/';
    lyricFmt = Store.get('download_lyric_format', 'auto') || 'auto';
    if (lyricFmt === 'lrc' || lyricFmt === 'ttml') lyricFmt = 'auto';
    if (['auto', 'none'].indexOf(lyricFmt) === -1) lyricFmt = 'auto';
    paintSeg();
    $id('dlHint').textContent = '';
    $id('downloadMask').classList.add('on');
    setTimeout(function () { var c = $id('dlConfirm'); if (c) c.focus(); }, 30);
  }

  function closeDialog() {
    var m = $id('downloadMask');
    if (m) m.classList.remove('on');
  }

  function showDock() {
    var d = $id('dlDock');
    if (!d) return;
    clearTimeout(dockTimer);
    d.style.display = 'flex';
    requestAnimationFrame(function () { d.classList.add('on'); });
  }

  function hideDockLater(ms) {
    clearTimeout(dockTimer);
    dockTimer = setTimeout(function () {
      var d = $id('dlDock');
      if (!d) return;
      d.classList.remove('on');
      setTimeout(function () { if (!activeJob) d.style.display = 'none'; }, 240);
    }, ms || 4200);
  }

  function paintDock() {
    if (!activeJob) return;
    var total = activeJob.total || 1;
    var done = activeJob.done;
    var frac = activeJob.itemFrac || 0;
    var pct = Math.max(0, Math.min(100, ((done + (activeJob.currentActive ? frac : 0)) / total) * 100));
    if (activeJob.state === 'complete') pct = 100;
    var title = $id('dlDockTitle'), sub = $id('dlDockSub'), bar = $id('dlDockBar');
    if (activeJob.state === 'complete') {
      if (title) title.textContent = activeJob.bad ? '下载完成（有失败）' : '下载完成';
      if (sub) sub.textContent = activeJob.bad
        ? ('成功 ' + activeJob.ok + ' 首，失败 ' + activeJob.bad + (activeJob.firstError ? ' · ' + activeJob.firstError : ''))
        : ('共 ' + activeJob.ok + ' 首，已写入元数据' + (activeJob.lyricCount ? '与歌词' : ''));
      if (bar) bar.style.width = '100%';
      return;
    }
    if (title) title.textContent = '正在下载 ' + Math.min(done + (activeJob.currentActive ? 1 : 0), total) + ' / ' + total;
    if (sub) {
      var s = activeJob.currentTitle || '准备中…';
      if (activeJob.currentActive && activeJob.currentBytes > 0) {
        s += ' · ' + fmtBytes(activeJob.currentBytes);
        if (activeJob.currentPercent > 0) s += ' / ' + activeJob.currentPercent + '%';
      }
      sub.textContent = s;
    }
    if (bar) bar.style.width = pct.toFixed(1) + '%';
  }

  function fmtBytes(n) {
    if (!n || n < 0) return '0 B';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return (n / 1024).toFixed(0) + ' KB';
    return n + ' B';
  }

  function onProgress(e) {
    var p = (e && e.payload) || {};
    if (p.state === 'start') {
      activeJob = {
        job: p.job, total: p.total || 0, done: 0, ok: 0, bad: 0,
        lyricCount: 0, currentTitle: '', currentActive: false,
        currentBytes: 0, currentPercent: 0, itemFrac: 0, state: 'running', firstError: ''
      };
      showDock();
      paintDock();
      return;
    }
    if (!activeJob || (p.job && p.job !== activeJob.job)) return;
    if (p.state === 'downloading') {
      activeJob.currentActive = true;
      activeJob.currentTitle = p.title || '';
      activeJob.currentBytes = p.received || 0;
      activeJob.currentPercent = p.total_bytes > 0 ? Math.min(100, Math.round((p.received / p.total_bytes) * 100)) : 0;
      activeJob.itemFrac = p.total_bytes > 0 ? Math.min(1, (p.received || 0) / p.total_bytes) : 0;
      showDock();
      paintDock();
    } else if (p.state === 'done') {
      activeJob.done++;
      activeJob.ok++;
      if (p.lyric) activeJob.lyricCount++;
      activeJob.currentActive = false;
      activeJob.currentBytes = 0;
      activeJob.itemFrac = 0;
      paintDock();
    } else if (p.state === 'error') {
      activeJob.done++;
      activeJob.bad++;
      if (!activeJob.firstError && p.error) activeJob.firstError = p.error;
      activeJob.currentActive = false;
      activeJob.currentBytes = 0;
      activeJob.itemFrac = 0;
      paintDock();
    } else if (p.state === 'complete') {
      activeJob.state = 'complete';
      activeJob.ok = p.succeeded != null ? p.succeeded : activeJob.ok;
      activeJob.bad = p.failed != null ? p.failed : activeJob.bad;
      activeJob.done = activeJob.total;
      paintDock();
      hideDockLater(4600);
      if (activeJob.bad) {
        toast('下载完成：成功 ' + activeJob.ok + ' 首，失败 ' + activeJob.bad + ' 首');
      } else {
        toast('下载完成：' + activeJob.ok + ' 首已保存到 music 文件夹');
      }
      // 后端在完成后会重扫根目录 music/；这里再主动刷新一次列表，避免错过扫描事件
      setTimeout(function () {
        if (window.LocalLib && LocalLib.refresh) LocalLib.refresh();
        if (window.LocalLib && LocalLib.refreshLibraryTab) LocalLib.refreshLibraryTab(true);
      }, 500);
      activeJob = null;
    }
  }

  function startPending() {
    var tasks = buildTasks(pending);
    if (!tasks.length) { toast('没有可下载的歌曲'); return; }
    var fmt = lyricFmt;
    Store.set('download_lyric_format', fmt);
    closeDialog();
    showDock();
    var title = $id('dlDockTitle'), sub = $id('dlDockSub'), bar = $id('dlDockBar');
    if (title) title.textContent = '正在准备下载';
    if (sub) sub.textContent = '共 ' + tasks.length + ' 首…';
    if (bar) bar.style.width = '0%';
    activeJob = {
      job: '', total: tasks.length, done: 0, ok: 0, bad: 0, lyricCount: 0,
      currentTitle: '', currentActive: false, currentBytes: 0, currentPercent: 0,
      itemFrac: 0, state: 'running', firstError: ''
    };
    invoke('download_batch', { tasks: tasks, lyricFormat: fmt }).then(function (n) {
      if (n) activeJob && (activeJob.total = n);
    }).catch(function (err) {
      activeJob = null;
      hideDockLater(0);
      toast('下载启动失败：' + (err && err.message ? err.message : err));
    });
  }

  function syncDetailDownloadBtn() {
    var btn = $id('detailDownloadBtn');
    if (!btn) return;
    var online = (typeof detailSongs !== 'undefined' && detailSongs ? detailSongs : [])
      .filter(function (s) { return s && isOnlineSource(s.source) && s.nid; });
    btn.style.display = online.length ? '' : 'none';
  }

  function mount() {
    if (mounted) return;
    mounted = true;
    var seg = $id('dlLyricSeg');
    if (seg) seg.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-fmt]');
      if (!b) return;
      lyricFmt = b.dataset.fmt;
      paintSeg();
    });
    var confirmBtn = $id('dlConfirm');
    if (confirmBtn) confirmBtn.addEventListener('click', startPending);
    var cancel = $id('dlCancel');
    if (cancel) cancel.addEventListener('click', closeDialog);
    var close = $id('dlClose');
    if (close) close.addEventListener('click', closeDialog);
    var mask = $id('downloadMask');
    if (mask) mask.addEventListener('click', function (e) { if (e.target === mask) closeDialog(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && mask && mask.classList.contains('on')) closeDialog();
    });

    var dlBtn = $id('downloadBtn');
    if (dlBtn) dlBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (typeof cur === 'undefined' || cur < 0 || !songs[cur]) { toast('当前没有播放歌曲'); return; }
      var s = songs[cur];
      if (!isOnlineSource(s.source)) { toast('本地歌曲无需下载'); return; }
      openDialog([s]);
      if (typeof setView === 'function' && typeof playerView !== 'undefined' && document.body.contains(playerView) && !playerView.classList.contains('off')) {
        // 保持在播放页，下载弹窗叠在上层
      }
    });
    var detailDl = $id('detailDownloadBtn');
    if (detailDl) detailDl.addEventListener('click', function (e) {
      e.stopPropagation();
      if (!detailSongs || !detailSongs.length) return;
      openDialog(detailSongs);
    });
    var dockOpen = $id('dlDockOpen');
    if (dockOpen) dockOpen.addEventListener('click', function () {
      if (typeof switchTab === 'function') switchTab(4);
      if (activeJob) paintDock();
    });

    if (window.NativeBridge && NativeBridge.listen) {
      NativeBridge.listen('download://progress', onProgress);
    }
  }

  return {
    openDialog: openDialog,
    syncDetailDownloadBtn: syncDetailDownloadBtn,
    onDetailRendered: syncDetailDownloadBtn,
    mount: mount,
    isDesktop: isDesktop,
    buildTasks: buildTasks
  };
})();

function syncDetailDownloadBtn() { DownloadManager.syncDetailDownloadBtn(); }