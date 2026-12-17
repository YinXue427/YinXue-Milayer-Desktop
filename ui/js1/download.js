/* ============================================================
   歌曲下载：单曲 / 歌单批量，音质与体积预览、歌词格式、后端并发下载
   ============================================================ */

var DownloadManager = (function () {
  var pending = [];
  var lyricFmt = 'lrc';
  var downloadLevel = 'exhigh';
  var hasWordLyric = null;   /* null=探测中 / true=有 QRC/YRC / false=无逐字 */
  var probeSeq = 0;
  var probeResults = [];
  var activeJob = null;
  var dockTimer = null;
  var mounted = false;

  var LEVELS = [
    { key: 'standard', label: '标准', sub: '128kbps' },
    { key: 'higher', label: '较高', sub: '192kbps' },
    { key: 'exhigh', label: '极高', sub: '320kbps' },
    { key: 'lossless', label: '无损', sub: 'FLAC' },
    { key: 'hires', label: 'Hi-Res', sub: '高解析' }
  ];

  function invoke(cmd, args) { return NativeBridge.invoke(cmd, args); }
  function $id(id) { return document.getElementById(id); }
  function isDesktop() { return !!(window.NativeBridge && NativeBridge.tauri); }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function qualityList() {
    if (typeof AUDIO_LEVELS !== 'undefined' && AUDIO_LEVELS && AUDIO_LEVELS.length) return AUDIO_LEVELS;
    return LEVELS;
  }
  function qualityInfo(key) {
    var hit = qualityList().find(function (x) { return x.key === key; });
    return hit || { key: key || 'exhigh', label: '极高', sub: '320kbps' };
  }
  function currentPlaybackLevel() {
    return (typeof audioLevel !== 'undefined' && audioLevel) || Store.get('audio_level', 'exhigh') || 'exhigh';
  }

  function splitMeta(song) {
    if (song && (song._artists !== undefined || song._album !== undefined)) {
      return { artist: song._artists || '', album: song._album || '' };
    }
    var raw = String((song && song.artist) || '');
    var idx = raw.indexOf(' · ');
    if (idx === -1) return { artist: raw === '未知' ? '' : raw, album: '' };
    return { artist: raw.slice(0, idx), album: raw.slice(idx + 3) };
  }

  function buildTasks(list, levelOverride) {
    var out = [];
    var level = levelOverride || downloadLevel || currentPlaybackLevel();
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

  function fmtDuration(sec) {
    var s = Math.round(Number(sec) || 0);
    if (s <= 0) return '—';
    var m = Math.floor(s / 60);
    var r = s % 60;
    if (m >= 100) return Math.floor(m / 60) + ':' + (m % 60) + ':' + (r < 10 ? '0' : '') + r;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }

  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n <= 0) return '—';
    if (n >= 1048576) return (n / 1048576).toFixed(n >= 104857600 ? 0 : 1) + ' MB';
    if (n >= 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
    return Math.round(n) + ' B';
  }

  function coverHtml(song, cls) {
    var cover = (song && song.cover) || '';
    var icon = '<svg class="ic" viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';
    if (cover) {
      return '<div class="' + cls + '"><img src="' + esc(cover) + '" alt="" onerror="this.style.display=\'none\';this.parentNode.classList.add(\'fallback\')">' + icon + '</div>';
    }
    return '<div class="' + cls + ' fallback">' + icon + '</div>';
  }

  function paintMeta() {
    var host = $id('dlMeta');
    if (!host) return;
    if (pending.length === 1) {
      var s = pending[0];
      var meta = splitMeta(s);
      var artist = meta.artist && meta.artist !== '未知' ? meta.artist : '—';
      var album = meta.album || '—';
      host.className = 'dl-meta';
      host.innerHTML =
        coverHtml(s, 'dl-cover') +
        '<div class="dl-meta-info">' +
          '<div class="dl-meta-title">' + esc(s.name || '未知歌曲') + '</div>' +
          '<div class="dl-meta-row"><span>歌手</span><b>' + esc(artist) + '</b></div>' +
          '<div class="dl-meta-row"><span>专辑</span><b>' + esc(album) + '</b></div>' +
          '<div class="dl-meta-chips"><span class="dl-chip">' + fmtDuration(s.dur) + '</span>' +
            (s.cover ? '<span class="dl-chip">封面</span>' : '') +
          '</div>' +
        '</div>';
      return;
    }
    host.className = 'dl-meta dl-meta-list';
    var rows = pending.map(function (song, i) {
      var m = splitMeta(song);
      var artist = m.artist && m.artist !== '未知' ? m.artist : '';
      var sub = artist + (m.album ? (artist ? ' · ' : '') + m.album : '');
      return '<div class="dl-track-row" data-row="' + i + '">' +
        '<span class="dl-track-idx">' + (i + 1) + '</span>' +
        '<div class="dl-track-main">' +
          '<div class="dl-track-title">' + esc(song.name || '未知歌曲') + '</div>' +
          '<div class="dl-track-sub">' + esc(sub || '—') + '</div>' +
        '</div>' +
        '<span class="dl-track-size" data-size-i="' + i + '">—</span>' +
      '</div>';
    }).join('');
    host.innerHTML = '<div class="dl-tracks">' + rows + '</div>';
  }

  function paintQuality() {
    var info = qualityInfo(downloadLevel);
    var sub = $id('dlQualitySub');
    if (sub) sub.textContent = info.sub || '';
    var host = $id('dlQualitySeg');
    if (!host) return;
    host.innerHTML = qualityList().map(function (q) {
      var on = q.key === downloadLevel;
      var check = on
        ? '<svg class="ic dl-seg-check" viewBox="0 0 24 24"><path d="M5 12.5l4.2 4.2L19 7"/></svg>'
        : '';
      return '<button type="button" class="' + (on ? 'on' : '') + '" data-level="' + esc(q.key) + '" role="radio" aria-checked="' + (on ? 'true' : 'false') + '">' +
        check + '<span>' + esc(q.label) + '</span></button>';
    }).join('');
  }

  function paintSeg() {
    var ttmlBtn = document.querySelector('#dlLyricSeg button[data-fmt="ttml"]');
    var unavailable = hasWordLyric === false;
    if (ttmlBtn) {
      ttmlBtn.disabled = unavailable;
      ttmlBtn.classList.toggle('disabled', unavailable);
      ttmlBtn.setAttribute('aria-disabled', unavailable ? 'true' : 'false');
      ttmlBtn.title = unavailable ? '无逐字歌词' : 'TTML 逐字歌词';
    }
    if (unavailable && lyricFmt === 'ttml') lyricFmt = 'lrc';
    document.querySelectorAll('#dlLyricSeg button').forEach(function (b) {
      var on = b.dataset.fmt === lyricFmt;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    var hint = $id('dlLyricHint');
    if (hint) {
      if (unavailable) hint.textContent = '无逐字歌词';
      else if (hasWordLyric === null && lyricFmt === 'ttml') hint.textContent = '检测逐字歌词…';
      else hint.textContent = '';
      hint.classList.toggle('on', !!hint.textContent);
    }
  }

  function paintSize(res, loading, failed) {
    var box = $id('dlSize');
    if (!box) return;
    if (loading) {
      box.innerHTML = '<span class="dl-spinner"></span><span class="dl-size-main">计算中…</span>';
      return;
    }
    if (failed || !res || !res.length) {
      box.innerHTML = '<span class="dl-size-main">—</span>';
      return;
    }
    var total = 0, missing = 0;
    res.forEach(function (r) {
      var sz = Number(r && r.size) || 0;
      if (sz > 0) total += sz; else missing++;
    });
    if (pending.length === 1) {
      var size = Number((res[0] || {}).size) || 0;
      box.innerHTML = '<span class="dl-size-main">' + (size > 0 ? fmtBytes(size) : '—') + '</span>';
      return;
    }
    document.querySelectorAll('[data-size-i]').forEach(function (el) {
      var i = Number(el.dataset.sizeI);
      var r = res[i] || {};
      el.textContent = fmtBytes(r.size);
    });
    box.innerHTML = '<span class="dl-size-main">' + (total > 0 ? (missing ? '≈ ' : '') + fmtBytes(total) : '—') + '</span>';
  }

  function runProbe() {
    var seq = ++probeSeq;
    hasWordLyric = null;
    probeResults = [];
    paintSize(null, true);
    paintSeg();
    var tasks = buildTasks(pending, downloadLevel);
    if (!tasks.length) { paintSize([], false, true); return; }
    invoke('download_probe', { tasks: tasks, level: downloadLevel }).then(function (res) {
      if (seq !== probeSeq) return;
      res = Array.isArray(res) ? res : [];
      probeResults = res;
      hasWordLyric = res.some(function (r) { return !!(r && r.word_lyric); });
      if (lyricFmt === 'ttml' && !hasWordLyric) lyricFmt = 'lrc';
      paintSize(res, false);
      paintSeg();
    }).catch(function () {
      if (seq !== probeSeq) return;
      probeResults = [];
      hasWordLyric = null;
      paintSize([], false, true);
      paintSeg();
    });
  }

  function openDialog(list) {
    var usable = (list || []).filter(function (s) { return s && isOnlineSource(s.source) && s.nid; });
    if (!usable.length) { toast('本地歌曲无需下载'); return; }
    if (!isDesktop()) { toast('歌曲下载只在桌面版可用'); return; }
    pending = usable;
    var n = pending.length;
    $id('dlTitle').textContent = n > 1 ? '下载歌单' : '下载歌曲';

    var savedLevel = Store.get('download_quality', '') || currentPlaybackLevel();
    if (!qualityList().some(function (q) { return q.key === savedLevel; })) savedLevel = 'exhigh';
    downloadLevel = savedLevel;

    lyricFmt = Store.get('download_lyric_format', 'ttml') || 'ttml';
    if (lyricFmt === 'auto') lyricFmt = 'ttml';
    if (['ttml', 'lrc', 'none'].indexOf(lyricFmt) === -1) lyricFmt = 'ttml';
    hasWordLyric = null;
    probeResults = [];

    paintMeta();
    paintQuality();
    paintSize(null, true);
    paintSeg();
    $id('downloadMask').classList.add('on');
    runProbe();
  }

  function closeDialog() {
    probeSeq++;
    var m = $id('downloadMask');
    if (m) m.classList.remove('on');
  }

  function chooseQuality(level) {
    if (!level || level === downloadLevel) return;
    downloadLevel = level;
    Store.set('download_quality', level);
    paintQuality();
    runProbe();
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
      setTimeout(function () {
        if (window.LocalLib && LocalLib.refresh) LocalLib.refresh();
        if (window.LocalLib && LocalLib.refreshLibraryTab) LocalLib.refreshLibraryTab(true);
      }, 500);
      activeJob = null;
    }
  }

  function startPending() {
    if (lyricFmt === 'ttml' && hasWordLyric === false) lyricFmt = 'lrc';
    var fmt = lyricFmt;
    var tasks = buildTasks(pending, downloadLevel);
    if (!tasks.length) { toast('没有可下载的歌曲'); return; }
    Store.set('download_lyric_format', fmt);
    Store.set('download_quality', downloadLevel);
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
      if (!b || b.disabled || b.classList.contains('disabled')) return;
      lyricFmt = b.dataset.fmt;
      Store.set('download_lyric_format', lyricFmt);
      paintSeg();
    });

    var qSeg = $id('dlQualitySeg');
    if (qSeg) qSeg.addEventListener('click', function (e) {
      var item = e.target.closest('[data-level]');
      if (item) chooseQuality(item.dataset.level);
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
