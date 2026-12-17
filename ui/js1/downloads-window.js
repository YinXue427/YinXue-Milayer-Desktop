/* ============================================================
   下载管理独立窗口：实时进度 / 已下载管理 / 并发设置
   Material 3 dark neutral · 与设置、主题包窗口同一套设计语言
   ============================================================ */
(function () {
  var T = window.__TAURI__ || null;
  var has = !!(T && T.core && T.core.invoke);
  if (has) document.documentElement.classList.add('is-tauri');

  var CONCURRENCY_DEFAULT = 4;
  var CONCURRENCY_MAX = 24;

  function $(id) { return document.getElementById(id); }
  function invoke(cmd, args) {
    if (!has) return Promise.reject(new Error('not tauri'));
    return T.core.invoke(cmd, args || {});
  }
  function StoreGet(key, d) {
    try {
      var v = localStorage.getItem('yin_' + key);
      if (v === null) return d;
      try { return JSON.parse(v); } catch (e) { return v; }
    } catch (e) { return d; }
  }
  function StoreSet(key, v) {
    try { localStorage.setItem('yin_' + key, typeof v === 'string' ? v : JSON.stringify(v)); } catch (e) {}
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m];
    });
  }
  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n <= 0) return '—';
    if (n >= 1048576) return (n / 1048576).toFixed(n >= 104857600 ? 0 : 1) + ' MB';
    if (n >= 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
    return Math.round(n) + ' B';
  }

  document.documentElement.style.setProperty('--accent', StoreGet('accent', '#e3e2e6') || '#e3e2e6');

  var toastTimer = null;
  function toast(msg) {
    var el = $('toast'), tx = $('toastText');
    if (!el) return;
    tx.textContent = msg;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('on'); }, 2400);
  }

  function closeWin() {
    try {
      var W = T && (T.window || T.Window);
      var cur = W && W.getCurrentWindow && W.getCurrentWindow();
      if (cur) { cur.close(); return; }
    } catch (e) {}
    window.close();
  }

  function getConcurrency() {
    var n = parseInt(StoreGet('download_concurrency', CONCURRENCY_DEFAULT), 10);
    if (!isFinite(n)) n = CONCURRENCY_DEFAULT;
    return Math.max(1, Math.min(CONCURRENCY_MAX, n));
  }
  function setConcurrency(v) {
    var n = parseInt(v, 10);
    if (!isFinite(n)) n = CONCURRENCY_DEFAULT;
    n = Math.max(1, Math.min(CONCURRENCY_MAX, n));
    StoreSet('download_concurrency', n);
    syncSettingsUI();
  }

  /* ---------- 状态 ---------- */
  var tab = 'active';
  var settingsOpen = false;
  var job = null;
  var doneTracks = [];
  var doneLoading = false;
  var deletingId = null;
  var deleteBusy = false;
  var mediaBase = '';
  var mediaToken = '';
  var snapshotSeq = 0;

  try {
    var qs = new URLSearchParams(location.search);
    if (qs.get('tab') === 'done') tab = 'done';
  } catch (e) {}

  /* ---------- 并发设置 ---------- */
  function syncSettingsUI() {
    var c = getConcurrency();
    var val = $('concVal');
    if (val) val.textContent = String(c);
    var range = $('concRange');
    if (range) {
      range.value = String(c);
      range.style.setProperty('--p', (((c - 1) / (CONCURRENCY_MAX - 1)) * 100).toFixed(1) + '%');
    }
    var panel = $('settings');
    if (panel) panel.classList.toggle('on', settingsOpen);
    var btn = $('settingsBtn');
    if (btn) {
      btn.classList.toggle('on', settingsOpen);
      btn.setAttribute('aria-expanded', settingsOpen ? 'true' : 'false');
    }
  }

  /* ---------- 任务快照 / 事件 ---------- */
  function normalizeSnapshot(s) {
    if (!s) return null;
    var items = Array.isArray(s.items) ? s.items : [];
    return {
      job: s.job || '',
      total: Number(s.total) || items.length,
      done: Number(s.done) || 0,
      ok: Number(s.ok) || 0,
      bad: Number(s.bad) || 0,
      lyricCount: Number(s.lyricCount) || 0,
      activeCount: Number(s.activeCount) || 0,
      jobFrac: Number(s.jobFrac) || 0,
      state: s.state || 'running',
      concurrency: Number(s.concurrency) || getConcurrency(),
      items: items.map(function (it, i) {
        return {
          index: Number(it.index) || (i + 1),
          title: it.title || ('歌曲 ' + (i + 1)),
          artist: it.artist || '',
          album: it.album || '',
          source: it.source || '',
          nid: it.nid || '',
          status: it.status || 'queued',
          received: Number(it.received) || 0,
          total: Number(it.total) || 0,
          percent: Number(it.percent) || 0,
          file: it.file || '',
          lyric: it.lyric || '',
          error: it.error || ''
        };
      })
    };
  }

  function syncSnapshot(expectedJob) {
    if (!has) return;
    var seq = ++snapshotSeq;
    invoke('download_job_snapshot').then(function (s) {
      if (seq !== snapshotSeq || !s) return;
      if (expectedJob && s.job && s.job !== expectedJob) return;
      job = normalizeSnapshot(s);
      paint();
    }).catch(function () {});
  }

  function findItem(p) {
    if (!job || !job.items) return null;
    if (p.index > 0 && job.items[p.index - 1]) return job.items[p.index - 1];
    return job.items.find(function (it) {
      return String(it.nid) === String(p.nid) && it.source === p.source;
    }) || null;
  }

  function recalc() {
    if (!job || !job.items) return;
    var done = 0, ok = 0, bad = 0, lyricCount = 0, active = 0, frac = 0;
    job.items.forEach(function (it) {
      if (it.status === 'done') {
        done++; ok++; frac += 1;
        if (it.lyric) lyricCount++;
      } else if (it.status === 'error') {
        done++; bad++; frac += 1;
      } else if (it.status === 'downloading') {
        active++;
        frac += (it.percent || 0) / 100;
      }
    });
    job.done = done;
    job.ok = ok;
    job.bad = bad;
    job.lyricCount = lyricCount;
    job.activeCount = active;
    job.jobFrac = Math.min(1, frac / Math.max(1, job.total || job.items.length));
  }

  function onProgress(e) {
    var p = (e && e.payload) || {};
    if (p.state === 'start') {
      if (!job || job.job !== p.job) {
        job = {
          job: p.job, total: Number(p.total) || 0, done: 0, ok: 0, bad: 0,
          lyricCount: 0, activeCount: 0, jobFrac: 0, state: 'running',
          concurrency: getConcurrency(), items: []
        };
        paint();
        syncSnapshot(p.job);
        return;
      }
    }
    if (!job || (p.job && p.job !== job.job)) {
      syncSnapshot(p.job || '');
      return;
    }
    if (p.state === 'downloading') {
      var it = findItem(p);
      if (it) {
        it.status = 'downloading';
        if (p.title) it.title = p.title;
        it.received = Number(p.received) || 0;
        it.total = Number(p.total_bytes) || 0;
        it.percent = it.total > 0 ? Math.min(100, Math.round((it.received / it.total) * 100)) : 0;
      }
      recalc();
      paint();
    } else if (p.state === 'done') {
      var dit = findItem(p);
      if (dit) {
        dit.status = 'done';
        dit.percent = 100;
        if (p.title) dit.title = p.title;
        if (dit.total > 0) dit.received = Math.max(dit.received || 0, dit.total);
        dit.file = p.file || '';
        dit.lyric = p.lyric || '';
        dit.error = '';
      }
      recalc();
      paint();
    } else if (p.state === 'error') {
      var eit = findItem(p);
      if (eit) {
        eit.status = 'error';
        if (p.title) eit.title = p.title;
        eit.error = p.error || '下载失败';
      }
      recalc();
      paint();
    } else if (p.state === 'complete') {
      recalc();
      job.state = 'complete';
      job.jobFrac = 1;
      job.activeCount = 0;
      job.done = job.total;
      if (p.succeeded != null) job.ok = p.succeeded;
      if (p.failed != null) job.bad = p.failed;
      paint();
      if (job.bad) toast('下载完成：成功 ' + job.ok + ' 首，失败 ' + job.bad + ' 首');
      else toast('下载完成：' + job.ok + ' 首已保存到 music 文件夹');
      setTimeout(function () { loadDone(true); }, 600);
    }
  }

  /* ---------- 已下载列表 ---------- */
  function coverHtml(url, cls) {
    var icon = '<svg class="ic" viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';
    if (url) {
      return '<div class="' + cls + '"><img src="' + esc(url) + '" alt="" onerror="this.style.display=\'none\';this.parentNode.classList.add(\'fallback\')">' + icon + '</div>';
    }
    return '<div class="' + cls + ' fallback">' + icon + '</div>';
  }

  function trackCoverUrl(tr) {
    if (!tr || !tr.cover || !mediaBase) return '';
    return mediaBase + '/file?t=' + encodeURIComponent(mediaToken) + '&p=' + encodeURIComponent(tr.cover);
  }

  function loadDone(silent) {
    if (!has) { doneTracks = []; paint(); return Promise.resolve(); }
    doneLoading = true;
    if (!silent) paint();
    return invoke('download_music_tracks').then(function (list) {
      doneTracks = Array.isArray(list) ? list : [];
      doneLoading = false;
      paint();
    }).catch(function (err) {
      doneLoading = false;
      paint();
      if (!silent) toast('读取已下载歌曲失败：' + (err && err.message ? err.message : err));
    });
  }

  function paintDone() {
    var list = $('doneList'), empty = $('doneEmpty');
    if (!list || !empty) return;
    var titleEl = empty.querySelector('.dlw-empty-title');
    var subEl = empty.querySelector('.dlw-empty-sub');
    if (doneLoading && !doneTracks.length) {
      if (titleEl) titleEl.textContent = '正在读取音乐库…';
      if (subEl) subEl.textContent = '';
      empty.style.display = 'flex';
      list.innerHTML = '';
      return;
    }
    if (titleEl) titleEl.textContent = '还没有下载的歌曲';
    if (subEl) subEl.textContent = '下载完成的歌曲会保存在 music 文件夹并出现在这里';
    if (!doneTracks.length) {
      list.innerHTML = '';
      empty.style.display = 'flex';
      return;
    }
    empty.style.display = 'none';
    list.innerHTML = doneTracks.map(function (tr, i) {
      var artist = tr.artist && tr.artist !== '未知' ? tr.artist : '';
      var parts = [];
      if (artist) parts.push(artist);
      if (tr.album) parts.push(tr.album);
      if (Number(tr.size) > 0) parts.push(fmtBytes(tr.size));
      if (tr.codec) parts.push(String(tr.codec).toUpperCase());
      var confirming = deletingId === Number(tr.id);
      var actions;
      if (confirming) {
        actions = '<div class="dlw-confirm">' +
          '<span>删除？</span>' +
          '<button class="btn-sm text" data-done-cancel>取消</button>' +
          '<button class="btn-sm danger" data-done-confirm="' + esc(tr.id) + '"' + (deleteBusy ? ' disabled' : '') + '>' + (deleteBusy ? '删除中…' : '删除') + '</button>' +
        '</div>';
      } else {
        actions =
          '<button class="icon-btn dlw-row-btn" data-done-play="' + i + '" title="播放" aria-label="播放">' +
            '<svg viewBox="0 0 24 24" class="ic"><path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/></svg>' +
          '</button>' +
          '<button class="icon-btn dlw-row-btn danger" data-done-del="' + esc(tr.id) + '" title="删除" aria-label="删除">' +
            '<svg viewBox="0 0 24 24" class="ic"><path d="M4.5 7h15"/><path d="M9 7V4.8h6V7"/><path d="M6.5 7l.9 12h9.2l.9-12"/><path d="M10 11v4.5M14 11v4.5"/></svg>' +
          '</button>';
      }
      return '<div class="dlw-done-item" data-index="' + i + '">' +
        coverHtml(trackCoverUrl(tr), 'dlw-done-cover') +
        '<div class="dlw-done-main">' +
          '<div class="dlw-done-title">' + esc(tr.title || '未知歌曲') + '</div>' +
          '<div class="dlw-done-sub">' + esc(parts.join(' · ') || '—') + '</div>' +
        '</div>' +
        '<div class="dlw-done-actions">' + actions + '</div>' +
      '</div>';
    }).join('');
  }

  /* ---------- 下载中列表 ---------- */
  function paintActive() {
    var card = $('jobCard'), list = $('activeList'), empty = $('activeEmpty');
    if (!card || !list || !empty) return;
    if (!job || !job.items || !job.items.length) {
      card.hidden = true;
      list.innerHTML = '';
      empty.style.display = 'flex';
      return;
    }
    empty.style.display = 'none';
    card.hidden = false;
    var complete = job.state === 'complete';
    var pct = complete ? 100 : Math.max(0, Math.min(100, Math.round((job.jobFrac || 0) * 100)));
    var jt = $('jobTitle'), js = $('jobSub'), jp = $('jobPct'), jb = $('jobBar');
    if (jt) jt.textContent = complete ? '最近一次下载完成' : '正在下载';
    if (js) {
      js.textContent = complete
        ? ('成功 ' + job.ok + ' 首' + (job.bad ? ' · 失败 ' + job.bad + ' 首' : ''))
        : (job.done + '/' + job.total + ' · 并发 ' + (job.concurrency || getConcurrency()) + ' 首');
    }
    if (jp) jp.textContent = pct + '%';
    if (jb) jb.style.width = pct + '%';

    list.innerHTML = job.items.map(function (it) {
      var icon = '<span class="dlw-item-dot"></span>';
      var meta = '等待中';
      var sub = it.artist || '—';
      var bar = 0;
      if (it.status === 'downloading') {
        icon = '<span class="spinner"></span>';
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
      return '<div class="dlw-item ' + it.status + '">' +
        '<div class="dlw-item-icon">' + icon + '</div>' +
        '<div class="dlw-item-main">' +
          '<div class="dlw-item-top"><span class="dlw-item-title">' + esc(it.title) + '</span><span class="dlw-item-meta">' + esc(meta) + '</span></div>' +
          '<div class="dlw-item-sub">' + esc(sub) + '</div>' +
          '<div class="dlw-item-bar"><i style="width:' + bar + '%"></i></div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function paint() {
    syncSettingsUI();
    var activeN = job && job.state !== 'complete' ? (job.items ? job.items.length : job.total) : 0;
    var ac = $('activeCount'), dc = $('doneCount');
    if (ac) ac.textContent = String(activeN);
    if (dc) dc.textContent = String(doneTracks.length);
    document.querySelectorAll('#tabs button[data-tab]').forEach(function (b) {
      var on = b.dataset.tab === tab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    var pa = $('paneActive'), pd = $('paneDone');
    if (pa) pa.classList.toggle('on', tab === 'active');
    if (pd) pd.classList.toggle('on', tab === 'done');
    paintActive();
    paintDone();
  }

  function setTab(next) {
    if (next !== 'active' && next !== 'done') return;
    tab = next;
    deletingId = null;
    paint();
  }

  /* ---------- 交互 ---------- */
  function playDone(index) {
    var tr = doneTracks[index];
    if (!tr) return;
    try {
      if (T && T.event && T.event.emit) {
        T.event.emit('downloads://play', { tracks: doneTracks, index: index });
      }
    } catch (e) {}
    invoke('focus_main_window').catch(function () {});
  }

  function deleteDone(id) {
    if (deleteBusy) return;
    deleteBusy = true;
    paint();
    invoke('download_delete_track', { id: Number(id) }).then(function () {
      deleteBusy = false;
      deletingId = null;
      doneTracks = doneTracks.filter(function (t) { return Number(t.id) !== Number(id); });
      paint();
      toast('已删除歌曲');
      loadDone(true);
    }).catch(function (err) {
      deleteBusy = false;
      paint();
      toast('删除失败：' + (err && err.message ? err.message : err));
    });
  }

  $('winClose').addEventListener('click', closeWin);
  window.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (settingsOpen) { settingsOpen = false; syncSettingsUI(); return; }
    closeWin();
  });

  var tabsEl = $('tabs');
  if (tabsEl) tabsEl.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-tab]');
    if (b) setTab(b.dataset.tab);
  });

  var settingsBtn = $('settingsBtn');
  if (settingsBtn) settingsBtn.addEventListener('click', function () {
    settingsOpen = !settingsOpen;
    syncSettingsUI();
  });

  var range = $('concRange');
  if (range) {
    range.addEventListener('input', function () { setConcurrency(range.value); });
    range.addEventListener('change', function () { setConcurrency(range.value); });
  }

  var folderBtn = $('folderBtn');
  if (folderBtn) folderBtn.addEventListener('click', function () {
    invoke('download_open_music_dir').catch(function (err) {
      toast('打开文件夹失败：' + (err && err.message ? err.message : err));
    });
  });

  var doneList = $('doneList');
  if (doneList) doneList.addEventListener('click', function (e) {
    var play = e.target.closest('[data-done-play]');
    if (play) { playDone(Number(play.dataset.donePlay)); return; }
    var del = e.target.closest('[data-done-del]');
    if (del) { deletingId = Number(del.dataset.doneDel); paint(); return; }
    var cancelDel = e.target.closest('[data-done-cancel]');
    if (cancelDel) { deletingId = null; paint(); return; }
    var confirmDel = e.target.closest('[data-done-confirm]');
    if (confirmDel) { deleteDone(Number(confirmDel.dataset.doneConfirm)); return; }
    var row = e.target.closest('.dlw-done-item');
    if (row && deletingId === null && !e.target.closest('button')) {
      playDone(Number(row.dataset.index));
    }
  });

  if (T && T.event && T.event.listen) {
    try { T.event.listen('download://progress', onProgress); } catch (e) {}
    try { T.event.listen('downloads://tab', function (ev) { setTab(ev && ev.payload); }); } catch (e) {}
  }

  syncSettingsUI();
  paint();
  syncSnapshot('');
  loadDone(false);
  if (has) {
    invoke('media_info').then(function (info) {
      if (info && info.base) {
        mediaBase = info.base;
        mediaToken = info.token || '';
        paintDone();
      }
    }).catch(function () {});
  }
})();