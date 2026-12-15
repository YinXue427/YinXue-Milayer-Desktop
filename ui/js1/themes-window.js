/* ============================================================
   主题包管理器
   Material 3：列表行 + tonal 动作 + 状态 chip
   ============================================================ */
(function () {
  var T = window.__TAURI__ || null;
  var has = !!(T && T.core && T.core.invoke);
  if (has) document.documentElement.classList.add('is-tauri');

  var DOCS_URL = 'https://yinxue427.github.io/YinXue-Milayer-Site/docs-theme-css.html';

  function $(id) { return document.getElementById(id); }
  function invoke(cmd, args) {
    if (!has) return Promise.reject(new Error('not tauri'));
    return T.core.invoke(cmd, args || {});
  }
  function Store(key, d) {
    try {
      var v = localStorage.getItem('yin_' + key);
      if (v === null) return d;
      try { return JSON.parse(v); } catch (e) { return v; }
    } catch (e) { return d; }
  }

  var toastTimer = null;
  function toast(msg) {
    var el = $('toast'), tx = $('toastText');
    if (!el) return;
    tx.textContent = msg;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('on'); }, 2400);
  }

  window.Store = {
    get: function (k, d) { return Store(k, d); },
    set: function (k, v) { try { localStorage.setItem('yin_' + k, typeof v === 'string' ? v : JSON.stringify(v)); } catch (e) {} }
  };
  document.documentElement.style.setProperty('--accent', Store('accent', '#ffffff') || '#ffffff');

  function closeWin() {
    try {
      var W = T && (T.window || T.Window);
      var cur = W && W.getCurrentWindow && W.getCurrentWindow();
      if (cur) { cur.close(); return; }
    } catch (e) {}
    window.close();
  }
  $('winClose').addEventListener('click', closeWin);
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeWin(); });

  var grid = $('grid');
  var marketGrid = $('marketGrid');
  var marketState = $('marketState');
  var themes = [];
  var marketThemes = [];
  var marketLoaded = false;
  var marketLoading = false;
  var view = 'installed';
  var confirmId = '';
  var confirmTimer = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m];
    });
  }

  function sizeLabel(n) {
    n = Number(n) || 0;
    if (!n) return '';
    if (n < 1024) return n + ' B';
    return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
  }

  function wave() {
    return '<svg class="thumb-wave" viewBox="0 0 48 48" aria-hidden="true">' +
      '<rect x="4" y="19" width="7" height="10" rx="3.5" opacity=".45"/>' +
      '<rect x="17" y="9" width="7" height="30" rx="3.5"/>' +
      '<rect x="30" y="15" width="7" height="18" rx="3.5" opacity=".72"/></svg>';
  }

  function trashIcon() {
    return '<svg viewBox="0 0 24 24" class="ic"><path d="M5 7h14M9.5 7V5h5v2M7 7l.8 12a1.6 1.6 0 0 0 1.6 1.5h5.2A1.6 1.6 0 0 0 16.2 19L17 7"/><path d="M10 10.5v5M14 10.5v5"/></svg>';
  }

  function row(t) {
    var builtin = !!t.builtin;
    var applied = builtin ? !themes.some(function (x) { return x.applied; }) : !!t.applied;
    var byline = builtin
      ? '内置 · 默认'
      : [t.author, t.version ? 'v' + t.version : '', sizeLabel(t.css_size)].filter(Boolean).join(' · ');
    var cover = t.cover
      ? '<img src="' + esc(t.cover) + '" alt="">'
      : wave();
    var action = builtin
      ? (applied ? '' : '<button class="btn-sm text" data-act="default">应用</button>')
      : (applied
        ? '<button class="btn-sm text" data-act="clear">停用</button>'
        : '<button class="btn-sm tonal" data-act="apply">应用</button>');
    var remove = builtin ? '' : (confirmId === t.id
      ? '<button class="btn-sm danger" data-act="remove">确认删除</button>'
      : '<button class="icon-btn danger" data-act="remove" title="删除主题" aria-label="删除主题">' + trashIcon() + '</button>');

    return '<article class="theme-item' + (applied ? ' on' : '') + '" data-id="' + esc(t.id) + '">' +
      '<div class="theme-thumb">' + cover + '</div>' +
      '<div class="theme-main">' +
        '<div class="theme-title">' +
          '<h2>' + esc(t.name || t.id) + '</h2>' +
          (applied ? '<span class="status-chip"><i></i>使用中</span>' : '') +
        '</div>' +
        (byline ? '<p class="theme-byline">' + esc(byline) + '</p>' : '') +
      '</div>' +
      '<div class="theme-actions">' + action + remove + '</div>' +
    '</article>';
  }

  function emptyHtml() {
    return '<div class="theme-empty">' +
      '<div class="empty-icon" aria-hidden="true">' +
        '<svg viewBox="0 0 24 24" class="ic"><path d="M12 3.2a8.8 8.8 0 1 0 0 17.6c1.5 0 2.4-.8 2.4-1.9 0-.8-.4-1.3-.4-2 0-.9.7-1.6 1.7-1.6h1.6a3.5 3.5 0 0 0 3.5-3.5c0-4.7-4-8.6-8.8-8.6z"/><circle cx="7.6" cy="11.4" r="1.1"/><circle cx="10.4" cy="7.6" r="1.1"/><circle cx="15.2" cy="8.1" r="1.1"/></svg>' +
      '</div>' +
      '<h2>暂无主题</h2>' +
      '<div class="empty-actions">' +
        '<button class="btn-sm primary" id="emptyInstall">安装主题</button>' +
        '<button class="btn-sm text" id="emptyFolder">打开文件夹</button>' +
      '</div>' +
    '</div>';
  }

  function render() {
    var def = { id: '__default', name: 'Noir 夜黑', author: '内置', builtin: true, cover: PREVIEW_NOIR };
    grid.innerHTML = [def].concat(themes).map(row).join('');
  }

  function marketRow(t) {
    var builtin = t.id === 'noir';
    var installed = builtin || themes.some(function (x) { return x.id === t.id; });
    var cover = t.cover ? '<img src="' + esc(t.cover) + '" alt="">' : wave();
    var byline = builtin
      ? '内置 · 默认'
      : [t.author, t.version ? 'v' + t.version : '', sizeLabel(t.size)].filter(Boolean).join(' · ');
    var action = builtin
      ? '<button class="btn-sm text" disabled>内置</button>'
      : installed
        ? '<button class="btn-sm text" disabled>已安装</button>'
        : '<button class="btn-sm tonal" data-market="' + esc(t.id) + '">安装</button>';
    return '<article class="theme-item" data-id="' + esc(t.id) + '">' +
      '<div class="theme-thumb">' + cover + '</div>' +
      '<div class="theme-main">' +
        '<div class="theme-title"><h2>' + esc(t.name || t.id) + '</h2></div>' +
        (byline ? '<p class="theme-byline">' + esc(byline) + '</p>' : '') +
      '</div>' +
      '<div class="theme-actions">' + action + '</div>' +
    '</article>';
  }

  function marketMessage(html) {
    marketGrid.hidden = true;
    marketState.hidden = false;
    marketState.innerHTML = html;
  }

  function renderMarket() {
    if (!marketThemes.length) {
      marketMessage('<span>市场暂无主题</span>');
      return;
    }
    marketState.hidden = true;
    marketGrid.hidden = false;
    marketGrid.innerHTML = marketThemes.map(marketRow).join('');
  }

  function readMarketCache() {
    try {
      var raw = localStorage.getItem('yin_market_cache_v1');
      if (!raw) return null;
      var box = JSON.parse(raw);
      if (!box || !Array.isArray(box.themes) || !box.ts) return null;
      return box;
    } catch (e) { return null; }
  }

  function writeMarketCache(list) {
    try {
      localStorage.setItem('yin_market_cache_v1', JSON.stringify({ ts: Date.now(), themes: list }));
    } catch (e) {}
  }

  function loadMarket(force) {
    if (marketLoading) return;
    if (marketLoaded && !force) { renderMarket(); return; }
    var cached = readMarketCache();
    if (!force && cached && Date.now() - cached.ts < 10 * 60 * 1000) {
      marketThemes = cached.themes;
      marketLoaded = true;
      renderMarket();
      return;
    }
    marketLoading = true;
    marketThemes = [];
    marketMessage('<div class="spinner"></div><span>加载中</span>');

    if (!has) {
      setTimeout(function () {
        marketThemes = [
          { id: 'midnight', name: 'Midnight 午夜', version: '1.0.0', author: 'YinXue', size: 1483, cover: PREVIEW_COVER },
          { id: 'noir', name: 'Noir 夜黑', version: '1.0.0', author: 'YinXue', size: 1276, cover: PREVIEW_NOIR }
        ];
        marketLoaded = true;
        marketLoading = false;
        renderMarket();
      }, 200);
      return;
    }

    invoke('market_list').then(function (list) {
      marketThemes = Array.isArray(list) ? list : [];
      marketLoaded = true;
      marketLoading = false;
      writeMarketCache(marketThemes);
      renderMarket();
    }).catch(function () {
      marketLoading = false;
      marketMessage('<span>市场连接失败</span><button class="btn-sm text" id="marketRetry">重试</button>');
      var retry = $('marketRetry');
      if (retry) retry.addEventListener('click', function () { loadMarket(true); });
    });
  }

  function setView(next) {
    view = next;
    var buttons = document.querySelectorAll('[data-view]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].classList.toggle('on', buttons[i].dataset.view === next);
    }
    grid.hidden = next !== 'installed';
    if (next === 'market') {
      if (marketLoaded) renderMarket();
      else loadMarket(false);
    } else {
      marketGrid.hidden = true;
      marketState.hidden = true;
    }
    $('scroll').scrollTop = 0;
  }

  var PREVIEW_COVER = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#26344a"/><stop offset="1" stop-color="#0d1119"/></linearGradient></defs>' +
      '<rect width="480" height="270" fill="url(#g)"/>' +
      '<g fill="#dfe8f4"><rect x="168" y="104" width="18" height="62" rx="9" opacity=".5"/><rect x="231" y="74" width="18" height="122" rx="9"/><rect x="294" y="94" width="18" height="82" rx="9" opacity=".72"/></g>' +
    '</svg>'
  );

  var PREVIEW_NOIR = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjcwIiB2aWV3Qm94PSIwIDAgNDgwIDI3MCI+CiAgPGRlZnM+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9ImJnIiB4MT0iMCIgeTE9IjAiIHgyPSIuNiIgeTI9IjEiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAiIHN0b3AtY29sb3I9IiMxYjFiMjEiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxIiBzdG9wLWNvbG9yPSIjMDUwNTA2Ii8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogICAgPGxpbmVhckdyYWRpZW50IGlkPSJiYXIiIHgxPSIwIiB5MT0iMCIgeDI9IjAiIHkyPSIxIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwIiBzdG9wLWNvbG9yPSIjZmZmZmZmIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iI2I5YjljNCIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iZ2xvdyIgY3g9Ii41IiBjeT0iLjQ1IiByPSIuNTUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAiIHN0b3AtY29sb3I9IiNmZmZmZmYiIHN0b3Atb3BhY2l0eT0iLjE0Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iI2ZmZmZmZiIgc3RvcC1vcGFjaXR5PSIwIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogIDwvZGVmcz4KICA8cmVjdCB3aWR0aD0iNDgwIiBoZWlnaHQ9IjI3MCIgZmlsbD0idXJsKCNiZykiLz4KICA8cmVjdCB4PSIxIiB5PSIxIiB3aWR0aD0iNDc4IiBoZWlnaHQ9IjI2OCIgcng9IjIwIiBmaWxsPSJub25lIiBzdHJva2U9IiNmZmZmZmYiIHN0cm9rZS1vcGFjaXR5PSIuMDgiLz4KICA8ZWxsaXBzZSBjeD0iMjQwIiBjeT0iMTM1IiByeD0iMTUwIiByeT0iODIiIGZpbGw9InVybCgjZ2xvdykiLz4KICA8ZyBmaWxsPSJ1cmwoI2JhcikiPgogICAgPHJlY3QgeD0iMTk2IiB5PSIxMDQiIHdpZHRoPSIxOCIgaGVpZ2h0PSI2MiIgcng9IjkiIG9wYWNpdHk9Ii40MiIvPgogICAgPHJlY3QgeD0iMjMxIiB5PSI3NCIgd2lkdGg9IjE4IiBoZWlnaHQ9IjEyMiIgcng9IjkiLz4KICAgIDxyZWN0IHg9IjI2NiIgeT0iOTQiIHdpZHRoPSIxOCIgaGVpZ2h0PSI4MiIgcng9IjkiIG9wYWNpdHk9Ii43NCIvPgogIDwvZz4KPC9zdmc+Cg==';

  function load() {
    if (!has) {
      // 浏览器预览：示例数据，只看排版
      themes = [
        { id: 'paper', name: 'Paper', version: '0.9.2', author: 'community', applied: false, css_size: 640 }
      ];
      render();
      return Promise.resolve();
    }
    return invoke('theme_list').then(function (list) {
      themes = Array.isArray(list) ? list : [];
      render();
    }).catch(function (e) {
      toast('读取主题失败：' + e);
    });
  }

  function install() {
    if (!has) { toast('安装只在桌面版可用'); return; }
    invoke('theme_install_dialog').then(function (info) {
      if (!info) return;
      toast('已安装「' + (info.name || info.id) + '」，点应用启用');
      confirmId = '';
      load();
    }).catch(function (e) { toast('安装失败：' + e); });
  }

  function openFolder() {
    if (!has) { toast('打开文件夹只在桌面版可用'); return; }
    invoke('theme_open_folder').then(function () {
      toast('已打开主题文件夹');
    }).catch(function (e) { toast('打不开文件夹：' + e); });
  }

  function openUrl(url) {
    if (has) invoke('open_external', { url: url }).catch(function () {});
    else window.open(url, '_blank');
  }

  $('install').addEventListener('click', install);
  $('openFolder').addEventListener('click', openFolder);
  $('openDocs').addEventListener('click', function () { openUrl(DOCS_URL); });

  var viewButtons = document.querySelectorAll('[data-view]');
  for (var vi = 0; vi < viewButtons.length; vi++) {
    viewButtons[vi].addEventListener('click', function (e) {
      setView(e.currentTarget.dataset.view);
    });
  }

  marketGrid.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-market]');
    if (!btn) return;
    var id = btn.dataset.market;
    if (!has) { toast('安装只在桌面版可用'); return; }
    btn.disabled = true;
    btn.textContent = '安装中';
    invoke('market_install', { id: id }).then(function (info) {
      toast('已安装「' + ((info && info.name) || id) + '」，点应用启用');
      marketLoaded = true;
      return load();
    }).then(function () {
      if (view === 'market') renderMarket();
      setView('installed');
    }).catch(function (err) {
      btn.disabled = false;
      btn.textContent = '安装';
      toast('安装失败：' + err);
    });
  });

  grid.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-act]');
    if (!btn) return;
    var item = e.target.closest('.theme-item');
    if (!item) return;
    var id = item.dataset.id;
    var act = btn.dataset.act;

    if (act === 'apply') {
      invoke('theme_apply', { id: id }).then(function (boot) {
        if (window.ThemePack) ThemePack.apply(boot);
        toast('已应用「' + ((boot && boot.name) || id) + '」');
        confirmId = '';
        load();
      }).catch(function (err) { toast('应用失败：' + err); });
    } else if (act === 'clear' || act === 'default') {
      invoke('theme_clear').then(function () {
        if (window.ThemePack) ThemePack.apply(null);
        toast('已恢复 Noir 夜黑');
        load();
      }).catch(function (err) { toast('操作失败：' + err); });
    } else if (act === 'remove') {
      if (confirmId !== id) {
        confirmId = id;
        render();
        clearTimeout(confirmTimer);
        confirmTimer = setTimeout(function () { confirmId = ''; render(); }, 2600);
        return;
      }
      confirmId = '';
      invoke('theme_remove', { id: id }).then(function (list) {
        themes = Array.isArray(list) ? list : [];
        toast('已删除');
        load();
      }).catch(function (err) { toast('删除失败：' + err); });
    }
  });

  function installPath(path) {
    invoke('theme_install_path', { path: path }).then(function (info) {
      toast('已安装「' + (info.name || info.id) + '」，点应用启用');
      load();
    }).catch(function (e) { toast('安装失败：' + e); });
  }

  function showDrop(on) {
    var m = $('dropMask');
    if (m) m.classList.toggle('on', on);
  }
  if (T && T.event && T.event.listen) {
    try {
      T.event.listen('tauri://drag-enter', function () { showDrop(true); });
      T.event.listen('tauri://drag-leave', function () { showDrop(false); });
      T.event.listen('tauri://drag-drop', function (ev) {
        showDrop(false);
        var paths = (ev && ev.payload && ev.payload.paths) || [];
        var zip = paths.filter(function (p) { return /\.zip$/i.test(p); })[0];
        if (!zip) { toast('只支持 .zip 主题包'); return; }
        installPath(zip);
      });
    } catch (e) {}
  }
  try {
    var wv = T && T.webview && T.webview.getCurrentWebview && T.webview.getCurrentWebview();
    if (wv && wv.onDragDropEvent) {
      wv.onDragDropEvent(function (ev) {
        var type = ev && ev.payload && ev.payload.type;
        if (type === 'enter' || type === 'over') showDrop(true);
        else if (type === 'leave') showDrop(false);
        else if (type === 'drop') {
          showDrop(false);
          var paths = (ev.payload && ev.payload.paths) || [];
          var zip = paths.filter(function (p) { return /\.zip$/i.test(p); })[0];
          if (!zip) { toast('只支持 .zip 主题包'); return; }
          installPath(zip);
        }
      });
    }
  } catch (e) {}

  window.addEventListener('dragover', function (e) { e.preventDefault(); showDrop(true); });
  window.addEventListener('dragleave', function (e) { if (!e.relatedTarget) showDrop(false); });
  window.addEventListener('drop', function (e) { e.preventDefault(); showDrop(false); });

  if (T && T.event) {
    try { T.event.listen('milayer://theme-changed', load); } catch (e) {}
  }

  load();
})();