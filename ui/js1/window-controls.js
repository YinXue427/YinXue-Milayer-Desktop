/* ============================================================
   桌面版无边框窗口：最小化 / 最大化 / 关闭
   仅在 Tauri 环境生效，浏览器里整段跳过，Web 版不受影响
   ============================================================ */
(function () {

  var T = window.__TAURI__;
  if (!T) return;

  var W = T.window || T.Window || {};
  var cur = null;
  try {
    cur = (W.getCurrentWindow && W.getCurrentWindow())
       || (W.getCurrent && W.getCurrent())
       || null;
  } catch (e) { return; }
  if (!cur) return;

  var ICON_MAX  = '<svg viewBox="0 0 14 14"><rect x="3.2" y="3.2" width="7.6" height="7.6" rx="2.6"/></svg>';
  var ICON_REST = '<svg viewBox="0 0 14 14"><rect x="2.6" y="5.2" width="6.2" height="6.2" rx="2.2"/><path d="M5.2 5.2V4.4a1.8 1.8 0 0 1 1.8-1.8h2.6a1.8 1.8 0 0 1 1.8 1.8v2.6a1.8 1.8 0 0 1-1.8 1.8h-.8"/></svg>';

  function boot() {
    document.documentElement.classList.add('tauri');

    /* 顶栏空白处也能拖窗：带 data-tauri-drag-region 的容器本身可拖，子元素照常点击 */
    document.querySelectorAll('.navbar, .p-top').forEach(function (el) {
      el.setAttribute('data-tauri-drag-region', '');
    });

    var min = document.getElementById('wcMin');
    var max = document.getElementById('wcMax');
    var close = document.getElementById('wcClose');
    if (!min || !max || !close) return;

    function refresh() {
      var p;
      try { p = cur.isMaximized(); } catch (e) { return; }
      Promise.resolve(p).then(function (m) {
        document.documentElement.classList.toggle('maximized', !!m);
        max.innerHTML = m ? ICON_REST : ICON_MAX;
        max.title = m ? '还原' : '最大化';
        max.setAttribute('aria-label', m ? '还原' : '最大化');
      }).catch(function () {});
    }

    min.addEventListener('click', function () { try { cur.minimize(); } catch (e) {} });
    max.addEventListener('click', function () {
      try { cur.toggleMaximize(); } catch (e) {}
      setTimeout(refresh, 160);
    });
    close.addEventListener('click', function () { try { cur.close(); } catch (e) {} });

    window.addEventListener('resize', refresh);
    refresh();

    /* 歌词全屏时整组按钮让位；退出全屏恢复 */
    function syncFs() {
      var fs = !!(document.fullscreenElement || document.webkitFullscreenElement);
      document.documentElement.classList.toggle('fs', fs);
    }
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    syncFs();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

})();
