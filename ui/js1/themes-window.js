/* ============================================================
   主题包管理器
   ============================================================ */
(function () {
  var T = window.__TAURI__ || null;
  var has = !!(T && T.core && T.core.invoke);
  if (has) document.documentElement.classList.add('is-tauri');

  function $(id) { return document.getElementById(id); }
  function invoke(cmd, args) {
    if (!has) return Promise.reject(new Error('not tauri'));
    return T.core.invoke(cmd, args || {});
  }
  function emit(name, payload) {
    if (T && T.event) { try { T.event.emit(name, payload); } catch (e) {} }
  }
  function Store(key, d) {
    try {
      var v = localStorage.getItem('yin_' + key);
      if (v === null) return d;
      try { return JSON.parse(v); } catch (e) { return v; }
    } catch (e) { return d; }
  }
  function toast(msg) {
    var el = $('toast'), tx = $('toastText');
    if (!el) return;
    tx.textContent = msg;
    el.classList.add('on');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove('on'); }, 2000);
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
  var themes = [];
  var confirmId = '';
  var confirmTimer = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m];
    });
  }

  function fallback() {
    return '<div class="tc-fallback" aria-hidden="true">' +
      '<svg viewBox="0 0 48 48"><rect x="4" y="19" width="7" height="10" rx="3.5" opacity=".45"/>' +
      '<rect x="17" y="9" width="7" height="30" rx="3.5"/>' +
      '<rect x="30" y="15" width="7" height="18" rx="3.5" opacity=".72"/></svg></div>';
  }

  function card(t) {
    var cover = t.cover
      ? '<img src="' + t.cover + '" alt="">'
      : fallback();
    var applied = t.applied;
    var cls = 'theme-card';
    return '' +
      '<div class="' + cls + '" data-id="' + esc(t.id) + '">' +
        '<div class="theme-cover">' + cover +
          (applied ? '<span class="tc-badge"><i></i>使用中</span>' : '') +
        '</div>' +
        '<div class="theme-body">' +
          '<div class="theme-name"><span>' + esc(t.name) + '</span>' +
            '<span class="theme-meta" style="margin:0">' + (t.version ? 'v' + esc(t.version) : '') + '</span></div>' +
          '<div class="theme-meta">' + (t.author ? esc(t.author) : '未署名') + '</div>' +
          '<div class="theme-desc">' + esc(t.description || '没有写说明。') + '</div>' +
          '<div class="theme-foot">' +
            (applied
              ? '<button class="btn-sm" data-act="clear">恢复默认</button>'
              : '<button class="btn-sm primary" data-act="apply">应用</button>') +
            '<span class="spacer"></span>' +
            '<button class="link-danger" data-act="remove">' + (confirmId === t.id ? '再点一次删除' : '删除') + '</button>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  function emptyHtml(folder) {
    return '' +
      '<div class="theme-empty">' +
        '<b>还没有装主题</b>' +
        '<span>把主题 zip 放进下面这个文件夹，回到这里就会自动出现。</span>' +
        (folder ? '<code>' + esc(folder) + '</code>' : '') +
        '<div style="display:flex;gap:8px;margin-top:6px">' +
          '<button class="btn-sm" id="emptyFolder">打开文件夹</button>' +
          '<button class="btn-sm primary" id="emptyInstall">安装 zip</button>' +
        '</div>' +
      '</div>';
  }

  var folderPath = '';

  function render() {
    if (!themes.length) {
      grid.innerHTML = emptyHtml(folderPath);
      var ef = $('emptyFolder'), ei = $('emptyInstall');
      if (ef) ef.addEventListener('click', openFolder);
      if (ei) ei.addEventListener('click', install);
      return;
    }
    grid.innerHTML = themes.map(card).join('');
  }

  function load() {
    if (!has) {
      // 浏览器预览：放两张示例卡，方便看排版
      themes = [
        { id: 'midnight', name: 'Midnight', version: '1.0', author: 'YinXue', description: '深蓝夜色，弱化边框，歌词区更干净。', applied: true },
        { id: 'paper', name: 'Paper', version: '0.9', author: 'community', description: '米白纸张与细线，适合白天。', applied: false }
      ];
      render();
      return;
    }
    invoke('theme_folder').then(function (p) {
      folderPath = p || '';
    }).catch(function () {}).then(function () {
      return invoke('theme_list');
    }).then(function (list) {
      themes = list || [];
      render();
    }).catch(function (e) {
      toast('读取主题失败：' + e);
    });
  }

  function install() {
    if (!has) { toast('安装只在桌面版可用'); return; }
    invoke('theme_install_dialog').then(function (info) {
      if (!info) return;
      toast('已安装「' + info.name + '」');
      confirmId = '';
      function openUrl(url) {
    if (has) invoke('open_external', { url: url }).catch(function () {});
    else window.open(url, '_blank');
  }
  var docsBtn = $('openDocs'), sampleBtn = $('openSample');
  if (docsBtn) docsBtn.addEventListener('click', function () { openUrl('https://milayer.kesug.com/docs-ext.html'); });
  if (sampleBtn) sampleBtn.addEventListener('click', function () {
    openUrl('https://github.com/YinXue427/YinXue-Milayer-Desktop/tree/main/samples/theme-midnight');
  });

  load();
    }).catch(function (e) { toast('安装失败：' + e); });
  }

  function openFolder() {
    if (!has) return;
    invoke('theme_open_folder').then(function (p) {
      toast('已打开 ' + p);
    }).catch(function (e) { toast('打不开文件夹：' + e); });
  }

  $('install').addEventListener('click', install);
  $('openFolder').addEventListener('click', openFolder);

  grid.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-act]');
    if (!btn) return;
    var cardEl = e.target.closest('.theme-card');
    if (!cardEl) return;
    var id = cardEl.dataset.id;
    var act = btn.dataset.act;

    if (act === 'apply') {
      invoke('theme_apply', { id: id }).then(function (boot) {
        if (window.ThemePack) ThemePack.apply(boot);
        toast('已应用「' + (boot.name || id) + '」');
        load();
      }).catch(function (err) { toast('应用失败：' + err); });
    } else if (act === 'clear') {
      invoke('theme_clear').then(function () {
        if (window.ThemePack) ThemePack.apply(null);
        toast('已恢复默认外观');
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
        themes = list || [];
        toast('已删除');
        load();
      }).catch(function (err) { toast('删除失败：' + err); });
    }
  });

  function installPath(path) {
    invoke('theme_install_path', { path: path }).then(function (info) {
      toast('已安装「' + info.name + '」');
      load();
    }).catch(function (e) { toast('安装失败：' + e); });
  }

  /* 拖 zip 进来 */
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
