/* ============================================================
   歌曲下载：单曲 / 歌单批量，音质与体积预览、歌词格式、后端并发下载
   外加下载管理器：实时进度、已下载管理、并发数设置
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

  var CONCURRENCY_DEFAULT = 4;
  var CONCURRENCY_MAX = 24;

  /* 下载管理器状态 */
  var dlmOpen = false;
  var dlmTab = 'active';
  var dlmSettingsOpen = false;
  var doneTracks = [];
  var doneLoading = false;
  var deletingId = null;
  var deleteBusy = false;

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

  function getConcurrency() {
    var n = parseInt(Store.get('download_concurrency', CONCURRENCY_DEFAULT), 10);
    if (!isFinite(n)) n = CONCURRENCY_DEFAULT;
    return Math.max(1, Math.min(CONCURRENCY_MAX, n));
  }
  function setConcurrency(v) {
    var n = parseInt(v, 10);
    if (!isFinite(n)) n = CONCURRENCY_DEFAULT;
    n = Math.max(1, Math.min(CONCURRENCY_MAX, n));
    Store.set('download_concurrency', n);
    syncSettingsUI();
    paintManager();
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

  function isJobRunning() {
    return !!(activeJob && (activeJob.state === 'running' || activeJob.state === 'preparing'));
  }

  function openDialog(list) {
    var usable = (list || []).filter(function (s) { return s && isOnlineSource(s.source) && s.nid; });
    if (!usable.length) { toast('本地歌曲无需下载'); return; }
    if (!isDesktop()) { toast('歌曲下载只在桌面版可用'); return; }
    if (isJobRunning()) { toast('当前有下载任务进行中，请稍候'); return; }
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
      setTimeout(function () {
        if (!activeJob || activeJob.state === 'complete') d.style.display = 'none';
      }, 240);
    }, ms || 4200);
  }

  function paintDock() {
    if (!activeJob) return;
    var total = activeJob.total || 1;
    var pct = Math.max(0, Math.min(100, (activeJob.jobFrac || 0) * 100));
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
    if (activeJob.state === 'preparing') {
      if (title) title.textContent = '正在准备下载';
      if (sub) sub.textContent = '共 ' + total + ' 首…';
      if (bar) bar.style.width = '0%';
      return;
    }
    var showDone = Math.min((activeJob.done || 0) + (activeJob.activeCount || 0), total);
    if (title) title.textContent = '正在下载 ' + showDone + ' / ' + total;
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

  /* ---------- 下载任务状态 ---------- */
  function makeJobItems(tasks) {
    return tasks.map(function (t, i) {
      return {
        index: i + 1,
        title: t.title || ('歌曲 ' + (i + 1)),
        artist: t.artist || '',
        album: t.album || '',
        source: t.source,
        nid: String(t.nid),
        status: 'queued',      /* queued | downloading | done | error */
        received: 0,
        total: 0,
        percent: 0,
        file: '',
        lyric: '',
        error: ''
      };
    });
  }

  function findJobItem(job, p) {
    if (!job || !job.items) return null;
    if (p.index > 0 && job.items[p.index - 1]) return job.items[p.index - 1];
    return job.items.find(function (it) {
      return String(it.nid) === String(p.nid) && it.source === p.source;
    }) || null;
  }

  function recalcJob(job) {
    if (!job || !job.items) return;
    var done = 0, ok = 0, bad = 0, lyricCount = 0;
    var fracSum = 0, activeCount = 0, bytes = 0, firstTitle = '', firstError = '';
    job.items.forEach(function (it) {
      if (it.status === 'done') {
        done++; ok++; fracSum += 1;
        if (it.lyric) lyricCount++;
      } else if (it.status === 'error') {
        done++; bad++; fracSum += 1;
        if (!firstError && it.error) firstError = it.error;
      } else if (it.status === 'downloading') {
        activeCount++;
        if (!firstTitle) firstTitle = it.title;
        bytes += it.received || 0;
        fracSum += (it.percent || 0) / 100;
      }
    });
    job.done = done;
    job.ok = ok;
    job.bad = bad;
    job.lyricCount = lyricCount;
    job.jobFrac = Math.min(1, fracSum / Math.max(1, job.total || job.items.length));
    job.activeCount = activeCount;
    job.currentActive = activeCount > 0;
    job.currentTitle = firstTitle ? (firstTitle + (activeCount > 1 ? ' 等 ' + activeCount + ' 首' : '')) : '';
    job.currentBytes = bytes;
    job.currentPercent = job.jobFrac > 0 ? Math.round(job.jobFrac * 100) : 0;
    job.firstError = firstError || job.firstError || '';
  }

  function onProgress(e) {
    var p = (e && e.payload) || {};
    if (p.state === 'start') {
      if (activeJob && !activeJob.job && activeJob.state === 'preparing') {
        activeJob.job = p.job;
        if (p.total) activeJob.total = p.total;
        activeJob.state = 'running';
      } else if (!activeJob) {
        activeJob = {
          job: p.job, total: p.total || 0, done: 0, ok: 0, bad: 0, lyricCount: 0,
          activeCount: 0, currentTitle: '', currentActive: false, currentBytes: 0,
          currentPercent: 0, jobFrac: 0, state: 'running', firstError: '',
          concurrency: getConcurrency(), items: []
        };
      } else if (p.job && activeJob.job !== p.job && activeJob.state === 'complete') {
        activeJob = {
          job: p.job, total: p.total || 0, done: 0, ok: 0, bad: 0, lyricCount: 0,
          activeCount: 0, currentTitle: '', currentActive: false, currentBytes: 0,
          currentPercent: 0, jobFrac: 0, state: 'running', firstError: '',
          concurrency: getConcurrency(), items: []
        };
      }
      showDock();
      paintDock();
      paintManager();
      return;
    }
    if (!activeJob || (p.job && p.job !== activeJob.job)) return;

    if (p.state === 'downloading') {
      var it = findJobItem(activeJob, p);
      if (it) {
        it.status = 'downloading';
        if (p.title) it.title = p.title;
        it.received = Number(p.received) || 0;
        it.total = Number(p.total_bytes) || 0;
        it.percent = it.total > 0 ? Math.min(100, Math.round((it.received / it.total) * 100)) : 0;
      }
      recalcJob(activeJob);
      showDock();
      paintDock();
      paintManager();
    } else if (p.state === 'done') {
      var dit = findJobItem(activeJob, p);
      if (dit) {
        dit.status = 'done';
        dit.percent = 100;
        if (p.title) dit.title = p.title;
        if (dit.total > 0) dit.received = Math.max(dit.received || 0, dit.total);
        dit.file = p.file || '';
        dit.lyric = p.lyric || '';
        dit.error = '';
      }
      recalcJob(activeJob);
      paintDock();
      paintManager();
    } else if (p.state === 'error') {
      var eit = findJobItem(activeJob, p);
      if (eit) {
        eit.status = 'error';
        if (p.title) eit.title = p.title;
        eit.error = p.error || '下载失败';
      }
      recalcJob(activeJob);
      paintDock();
      paintManager();
    } else if (p.state === 'complete') {
      recalcJob(activeJob);
      activeJob.state = 'complete';
      activeJob.jobFrac = 1;
      activeJob.currentActive = false;
      activeJob.activeCount = 0;
      activeJob.ok = p.succeeded != null ? p.succeeded : activeJob.ok;
      activeJob.bad = p.failed != null ? p.failed : activeJob.bad;
      activeJob.done = activeJob.total;
      paintDock();
      paintManager();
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
    }
  }

  function startPending() {
    if (isJobRunning()) { toast('当前有下载任务进行中，请稍候'); return; }
    if (lyricFmt === 'ttml' && hasWordLyric === false) lyricFmt = 'lrc';
    var fmt = lyricFmt;
    var tasks = buildTasks(pending, downloadLevel);
    if (!tasks.length) { toast('没有可下载的歌曲'); return; }
    var concurrency = getConcurrency();
    Store.set('download_lyric_format', fmt);
    Store.set('download_quality', downloadLevel);
    closeDialog();
    showDock();
    var title = $id('dlDockTitle'), sub = $id('dlDockSub'), bar = $id('dlDockBar');
    if (title) title.textContent = '正在准备下载';
    if (sub) sub.textContent = '共 ' + tasks.length + ' 首 · 并发 ' + concurrency + ' 首…';
    if (bar) bar.style.width = '0%';
    activeJob = {
      job: '', total: tasks.length, done: 0, ok: 0, bad: 0, lyricCount: 0,
      activeCount: 0, currentTitle: '', currentActive: false, currentBytes: 0,
      currentPercent: 0, jobFrac: 0, state: 'preparing', firstError: '',
      concurrency: concurrency, items: makeJobItems(tasks)
    };
    paintManager();
    invoke('download_batch', { tasks: tasks, lyricFormat: fmt, concurrency: concurrency }).then(function (n) {
      if (n && activeJob) activeJob.total = n;
    }).catch(function (err) {
      activeJob = null;
      hideDockLater(0);
      paintManager();
      toast('下载启动失败：' + (err && err.message ? err.message : err));
    });
  }

  /* ---------- 下载管理器窗口 ---------- */
  function syncSettingsUI() {
    var c = getConcurrency();
    var val = $id('dlmConcVal');
    if (val) val.textContent = String(c);
    var range = $id('dlmConcRange');
    if (range) {
      range.value = String(c);
      range.style.setProperty('--dlm-fill', (((c - 1) / (CONCURRENCY_MAX - 1)) * 100).toFixed(1) + '%');
    }
    var head = $id('dlmHeadSub');
    if (head) head.textContent = '并发 ' + c + ' 首 · 上限 ' + CONCURRENCY_MAX + ' 首';
    var panel = $id('dlmSettings');
    if (panel) panel.classList.toggle('on', dlmSettingsOpen);
    var btn = $id('dlmSettingsBtn');
    if (btn) {
      btn.classList.toggle('on', dlmSettingsOpen);
      btn.setAttribute('aria-expanded', dlmSettingsOpen ? 'true' : 'false');
    }
  }

  function paintManager() {
    if (!dlmOpen) return;
    syncSettingsUI();

    var activeBadge = $id('dlmActiveCount');
    var doneBadge = $id('dlmDoneCount');
    var activeN = activeJob && activeJob.state !== 'complete' ? (activeJob.items ? activeJob.items.length : activeJob.total) : 0;
    if (activeBadge) activeBadge.textContent = String(activeN);
    if (doneBadge) doneBadge.textContent = String(doneTracks.length);

    document.querySelectorAll('#dlmTabs button[data-tab]').forEach(function (b) {
      var on = b.dataset.tab === dlmTab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    var ap = $id('dlmActivePane'), dp = $id('dlmDonePane');
    if (ap) ap.style.display = dlmTab === 'active' ? '' : 'none';
    if (dp) dp.style.display = dlmTab === 'done' ? '' : 'none';

    paintActivePane();
    paintDonePane();
  }

  function paintActivePane() {
    var jobBox = $id('dlmJob'), list = $id('dlmActiveList'), empty = $id('dlmActiveEmpty');
    if (!jobBox || !list || !empty) return;
    if (!activeJob || !activeJob.items || !activeJob.items.length) {
      jobBox.style.display = 'none';
      list.innerHTML = '';
      empty.style.display = '';
      return;
    }
    empty.style.display = 'none';
    jobBox.style.display = '';
    var complete = activeJob.state === 'complete';
    var pct = complete ? 100 : Math.max(0, Math.min(100, Math.round((activeJob.jobFrac || 0) * 100)));
    var jt = $id('dlmJobTitle'), js = $id('dlmJobSub'), jp = $id('dlmJobPct'), jb = $id('dlmJobBar');
    if (jt) jt.textContent = complete ? '最近一次下载完成' : (activeJob.state === 'preparing' ? '正在准备下载' : '正在下载');
    if (js) {
      if (complete) {
        js.textContent = '成功 ' + activeJob.ok + ' 首' + (activeJob.bad ? ' · 失败 ' + activeJob.bad + ' 首' : '');
      } else {
        js.textContent = activeJob.done + '/' + activeJob.total + ' · 并发 ' + (activeJob.concurrency || getConcurrency()) + ' 首';
      }
    }
    if (jp) jp.textContent = pct + '%';
    if (jb) jb.style.width = pct + '%';

    list.innerHTML = activeJob.items.map(function (it) {
      var icon = '<span class="dlm-item-dot"></span>';
      var meta = '等待中';
      var sub = it.artist || '—';
      var bar = 0;
      if (it.status === 'downloading') {
        icon = '<span class="dl-spinner"></span>';
        meta = (it.percent || 0) + '%';
        sub = (it.artist ? it.artist + ' · ' : '') + fmtBytes(it.received) + (it.total > 0 ? ' / ' + fmtBytes(it.total) : '');
        bar = Math.max(3, it.percent || 0);
      } else if (it.status === 'done') {
        icon = '<svg class="ic" viewBox="0 0 24 24"><path d="M5 12.5l4.2 4.2L19 7"/></svg>';
        meta = it.received > 0 ? fmtBytes(it.received) : '已完成';
        bar = 100;
      } else if (it.status === 'error') {
        icon = '<svg class="ic" viewBox="0 0 24 24"><path d="M12 7v6"/><circle cx="12" cy="17" r=".8" fill="currentColor" stroke="none"/></svg>';
        meta = '失败';
        sub = it.error || '下载失败';
        bar = 100;
      }
      return '<div class="dlm-item ' + it.status + '">' +
        '<div class="dlm-item-icon">' + icon + '</div>' +
        '<div class="dlm-item-main">' +
          '<div class="dlm-item-top"><span class="dlm-item-title">' + esc(it.title) + '</span><span class="dlm-item-meta">' + esc(meta) + '</span></div>' +
          '<div class="dlm-item-sub">' + esc(sub) + '</div>' +
          '<div class="dlm-item-bar"><i style="width:' + bar + '%"></i></div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function paintDonePane() {
    var list = $id('dlmDoneList'), empty = $id('dlmDoneEmpty');
    if (!list || !empty) return;
    if (doneLoading && !doneTracks.length) {
      empty.style.display = '';
      var t = empty.querySelector('.dlm-empty-title');
      var s = empty.querySelector('.dlm-empty-sub');
      if (t) t.textContent = '正在读取音乐库…';
      if (s) s.textContent = '';
      list.innerHTML = '';
      return;
    }
    if (empty) {
      var t2 = empty.querySelector('.dlm-empty-title');
      var s2 = empty.querySelector('.dlm-empty-sub');
      if (t2) t2.textContent = '还没有下载的歌曲';
      if (s2) s2.textContent = '下载完成的歌曲会保存在 music 文件夹并出现在这里';
    }
    if (!doneTracks.length) {
      list.innerHTML = '';
      empty.style.display = '';
      return;
    }
    empty.style.display = 'none';
    list.innerHTML = doneTracks.map(function (tr, i) {
      var coverUrl = '';
      if (tr.cover) {
        try { coverUrl = typeof MediaAPI !== 'undefined' && MediaAPI.fileUrl ? MediaAPI.fileUrl(tr.cover) : ''; } catch (e) { coverUrl = ''; }
      }
      var artist = tr.artist && tr.artist !== '未知' ? tr.artist : '';
      var subParts = [];
      if (artist) subParts.push(artist);
      if (tr.album) subParts.push(tr.album);
      if (Number(tr.size) > 0) subParts.push(fmtBytes(tr.size));
      if (tr.codec) subParts.push(String(tr.codec).toUpperCase());
      var confirming = deletingId === Number(tr.id);
      var actions;
      if (confirming) {
        actions = '<div class="dlm-confirm">' +
          '<span>删除？</span>' +
          '<button class="btn ghost tiny" data-done-cancel>取消</button>' +
          '<button class="btn tiny dlm-confirm-del" data-done-confirm="' + esc(tr.id) + '"' + (deleteBusy ? ' disabled' : '') + '>' + (deleteBusy ? '删除中…' : '删除') + '</button>' +
        '</div>';
      } else {
        actions =
          '<button class="icon-btn dlm-row-btn" data-done-play="' + i + '" title="播放" aria-label="播放">' +
            '<svg class="ic" viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/></svg>' +
          '</button>' +
          '<button class="icon-btn dlm-row-btn danger" data-done-del="' + esc(tr.id) + '" title="删除" aria-label="删除">' +
            '<svg class="ic" viewBox="0 0 24 24"><path d="M4.5 7h15"/><path d="M9 7V4.8h6V7"/><path d="M6.5 7l.9 12h9.2l.9-12"/><path d="M10 11v4.5M14 11v4.5"/></svg>' +
          '</button>';
      }
      return '<div class="dlm-done-item' + (confirming ? ' confirming' : '') + '" data-index="' + i + '">' +
        coverHtml({ cover: coverUrl }, 'dlm-done-cover') +
        '<div class="dlm-done-main">' +
          '<div class="dlm-done-title">' + esc(tr.title || '未知歌曲') + '</div>' +
          '<div class="dlm-done-sub">' + esc(subParts.join(' · ') || '—') + '</div>' +
        '</div>' +
        '<div class="dlm-done-actions">' + actions + '</div>' +
      '</div>';
    }).join('');
  }

  function loadDoneTracks(silent) {
    if (!isDesktop()) return Promise.resolve();
    doneLoading = true;
    if (!silent) paintManager();
    return invoke('download_music_tracks').then(function (list) {
      doneTracks = Array.isArray(list) ? list : [];
      doneLoading = false;
      paintManager();
    }).catch(function (err) {
      doneLoading = false;
      paintManager();
      if (!silent) toast('读取已下载歌曲失败：' + (err && err.message ? err.message : err));
    });
  }

  function openManager(tab) {
    if (!isDesktop()) { toast('下载管理只在桌面版可用'); return; }
    NativeBridge.invoke('open_app_window', {
      page: 'downloads',
      tab: tab === 'done' ? 'done' : 'active'
    }).catch(function (err) {
      toast('打开下载管理失败：' + (err && err.message ? err.message : err));
    });
  }

  function closeManager() {
    dlmOpen = false;
    deletingId = null;
    var mask = $id('dlManagerMask');
    if (mask) mask.classList.remove('on');
  }

  function playDone(index) {
    var tr = doneTracks[index];
    if (!tr) return;
    if (window.LocalLib && LocalLib.playTracks) {
      closeManager();
      LocalLib.playTracks(doneTracks.slice(), index);
    }
  }

  function deleteDone(id) {
    if (deleteBusy) return;
    if (typeof songs !== 'undefined' && typeof cur !== 'undefined' && cur >= 0 && songs[cur] &&
        Number(songs[cur].libId) === Number(id)) {
      toast('正在播放的歌曲无法删除');
      deletingId = null;
      paintManager();
      return;
    }
    deleteBusy = true;
    paintManager();
    invoke('download_delete_track', { id: Number(id) }).then(function () {
      deleteBusy = false;
      deletingId = null;
      doneTracks = doneTracks.filter(function (t) { return Number(t.id) !== Number(id); });
      paintManager();
      toast('已删除歌曲');
      if (window.LocalLib && LocalLib.refresh) LocalLib.refresh();
      if (window.LocalLib && LocalLib.refreshLibraryTab) LocalLib.refreshLibraryTab(true);
      loadDoneTracks(true);
    }).catch(function (err) {
      deleteBusy = false;
      paintManager();
      toast('删除失败：' + (err && err.message ? err.message : err));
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

    /* 下载管理器窗口 */
    var dlmMask = $id('dlManagerMask');
    var dlmClose = $id('dlmClose');
    if (dlmClose) dlmClose.addEventListener('click', closeManager);
    if (dlmMask) dlmMask.addEventListener('click', function (e) { if (e.target === dlmMask) closeManager(); });

    var dlmTabs = $id('dlmTabs');
    if (dlmTabs) dlmTabs.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-tab]');
      if (!b || b.dataset.tab === dlmTab) return;
      dlmTab = b.dataset.tab;
      deletingId = null;
      paintManager();
    });

    var settingsBtn = $id('dlmSettingsBtn');
    if (settingsBtn) settingsBtn.addEventListener('click', function () {
      dlmSettingsOpen = !dlmSettingsOpen;
      syncSettingsUI();
    });
    var range = $id('dlmConcRange');
    if (range) {
      range.addEventListener('input', function () { setConcurrency(range.value); });
      range.addEventListener('change', function () { setConcurrency(range.value); });
    }

    var folderBtn = $id('dlmFolderBtn');
    if (folderBtn) folderBtn.addEventListener('click', function () {
      invoke('download_open_music_dir').catch(function (err) {
        toast('打开文件夹失败：' + (err && err.message ? err.message : err));
      });
    });

    var doneList = $id('dlmDoneList');
    if (doneList) doneList.addEventListener('click', function (e) {
      var play = e.target.closest('[data-done-play]');
      if (play) { playDone(Number(play.dataset.donePlay)); return; }
      var del = e.target.closest('[data-done-del]');
      if (del) { deletingId = Number(del.dataset.doneDel); paintManager(); return; }
      var cancelDel = e.target.closest('[data-done-cancel]');
      if (cancelDel) { deletingId = null; paintManager(); return; }
      var confirmDel = e.target.closest('[data-done-confirm]');
      if (confirmDel) { deleteDone(Number(confirmDel.dataset.doneConfirm)); return; }
      var row = e.target.closest('.dlm-done-item');
      if (row && deletingId === null && !e.target.closest('button')) {
        playDone(Number(row.dataset.index));
      }
    });

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (dlmMask && dlmMask.classList.contains('on')) { closeManager(); return; }
      if (mask && mask.classList.contains('on')) closeDialog();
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
    var dockManage = $id('dlDockManage');
    if (dockManage) dockManage.addEventListener('click', function () { openManager('active'); });
    var libManage = $id('libraryDownloadManager');
    if (libManage) libManage.addEventListener('click', function () { openManager('done'); });

    if (window.NativeBridge && NativeBridge.listen) {
      NativeBridge.listen('download://progress', onProgress);
      NativeBridge.listen('downloads://play', function (e) {
        var p = (e && e.payload) || {};
        if (window.LocalLib && LocalLib.playTracks) {
          LocalLib.playTracks(p.tracks || [], Number(p.index) || 0);
        }
      });
    }
  }

  return {
    openDialog: openDialog,
    openManager: openManager,
    syncDetailDownloadBtn: syncDetailDownloadBtn,
    onDetailRendered: syncDetailDownloadBtn,
    mount: mount,
    isDesktop: isDesktop,
    buildTasks: buildTasks
  };
})();

function syncDetailDownloadBtn() { DownloadManager.syncDetailDownloadBtn(); }