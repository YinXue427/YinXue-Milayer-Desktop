/* ============================================================
   主题包管理器
   Material 3：列表行 + tonal 动作 + 状态 chip
   ============================================================ */
(function () {
  var T = window.__TAURI__ || null;
  var has = !!(T && T.core && T.core.invoke);
  if (has) document.documentElement.classList.add('is-tauri');

  var DOCS_URL = 'https://yinxue427.github.io/YinXue-Milayer-Site/docs-theme-css.html';
  var SAMPLE_URL = 'https://github.com/YinXue427/YinXue-Milayer-Desktop/tree/main/samples/theme-midnight';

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
  var infoCard = $('infoCard');
  var themes = [];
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
    var applied = !!t.applied;
    var byline = [t.author, t.version ? 'v' + t.version : '', sizeLabel(t.css_size)].filter(Boolean).join(' · ');
    var cover = t.cover
      ? '<img src="' + esc(t.cover) + '" alt="">'
      : wave();
    var action = applied
      ? '<button class="btn-sm text" data-act="clear">恢复默认</button>'
      : '<button class="btn-sm tonal" data-act="apply">应用</button>';
    var remove = confirmId === t.id
      ? '<button class="btn-sm danger" data-act="remove">确认删除</button>'
      : '<button class="icon-btn danger" data-act="remove" title="删除主题" aria-label="删除主题">' + trashIcon() + '</button>';

    return '<article class="theme-item' + (applied ? ' on' : '') + '" data-id="' + esc(t.id) + '">' +
      '<div class="theme-thumb">' + cover + '</div>' +
      '<div class="theme-main">' +
        '<div class="theme-title">' +
          '<h2>' + esc(t.name || t.id) + '</h2>' +
          (applied ? '<span class="status-chip"><i></i>使用中</span>' : '') +
        '</div>' +
        '<p class="theme-byline">' + esc(byline || '未署名') + '</p>' +
        '<p class="theme-desc">' + esc(t.description || '没有写说明。') + '</p>' +
      '</div>' +
      '<div class="theme-actions">' + action + remove + '</div>' +
    '</article>';
  }

  function emptyHtml(folder) {
    return '<div class="theme-empty">' +
      '<div class="empty-icon" aria-hidden="true">' +
        '<svg viewBox="0 0 24 24" class="ic"><path d="M12 3.2a8.8 8.8 0 1 0 0 17.6c1.5 0 2.4-.8 2.4-1.9 0-.8-.4-1.3-.4-2 0-.9.7-1.6 1.7-1.6h1.6a3.5 3.5 0 0 0 3.5-3.5c0-4.7-4-8.6-8.8-8.6z"/><circle cx="7.6" cy="11.4" r="1.1"/><circle cx="10.4" cy="7.6" r="1.1"/><circle cx="15.2" cy="8.1" r="1.1"/></svg>' +
      '</div>' +
      '<h2>还没有主题包</h2>' +
      '<p>把 zip 拖进这个窗口，或者放进 themes 文件夹。装好之后会出现在这里。</p>' +
      '<div class="empty-actions">' +
        '<button class="btn-sm primary" id="emptyInstall">安装 zip</button>' +
        '<button class="btn-sm text" id="emptyFolder">打开文件夹</button>' +
      '</div>' +
      (folder ? '<div class="empty-path"><span>安装目录</span><code>' + esc(folder) + '</code></div>' : '') +
    '</div>';
  }

  var folderPath = '';

  function render() {
    if (!themes.length) {
      grid.innerHTML = emptyHtml(folderPath);
      grid.classList.add('is-empty');
      if (infoCard) infoCard.hidden = true;
      var ef = $('emptyFolder'), ei = $('emptyInstall');
      if (ef) ef.addEventListener('click', openFolder);
      if (ei) ei.addEventListener('click', install);
      return;
    }
    grid.classList.remove('is-empty');
    if (infoCard) infoCard.hidden = false;
    grid.innerHTML = themes.map(row).join('');
  }

  var PREVIEW_COVER = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#26344a"/><stop offset="1" stop-color="#0d1119"/></linearGradient></defs>' +
      '<rect width="480" height="270" fill="url(#g)"/>' +
      '<g fill="#dfe8f4"><rect x="168" y="104" width="18" height="62" rx="9" opacity=".5"/><rect x="231" y="74" width="18" height="122" rx="9"/><rect x="294" y="94" width="18" height="82" rx="9" opacity=".72"/></g>' +
    '</svg>'
  );

  function load() {
    if (!has) {
      // 浏览器预览：示例数据，只看排版
      themes = [
        { id: 'midnight', name: 'Midnight 午夜', version: '1.0.0', author: 'YinXue', description: '深蓝夜色，弱化边框，歌词更亮一档。', applied: true, css_size: 812, cover: PREVIEW_COVER },
        { id: 'paper', name: 'Paper', version: '0.9.2', author: 'community', description: '米白纸张与细线，适合白天用。', applied: false, css_size: 640 }
      ];
      render();
      return;
    }
    invoke('theme_folder').then(function (p) {
      folderPath = p || '';
    }).catch(function () {}).then(function () {
      return invoke('theme_list');
    }).then(function (list) {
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
  $('openSample').addEventListener('click', function () { openUrl(SAMPLE_URL); });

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