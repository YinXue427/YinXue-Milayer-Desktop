/* ============================================================
   主题包：把 Rust 侧 active 主题的 CSS 注入页面
   —— 只注入样式，不执行脚本；切换后由 milayer://theme-changed 通知刷新
   ============================================================ */
var ThemePack = (function () {
  var T = window.__TAURI__ || null;
  var has = !!(T && T.core && T.core.invoke);
  var booted = null;

  function styleEl() {
    var el = document.getElementById('theme-pack-css');
    if (!el) {
      el = document.createElement('style');
      el.id = 'theme-pack-css';
      document.head.appendChild(el);
    }
    return el;
  }

  function fallbackAccent() {
    var v = '#ffffff';
    try { v = (window.Store && Store.get('accent', '#ffffff')) || '#ffffff'; } catch (e) {}
    document.documentElement.style.setProperty('--accent', v);
  }

  function apply(boot) {
    booted = boot || null;
    var el = styleEl();
    if (!boot || !boot.css) {
      el.textContent = '';
      document.documentElement.removeAttribute('data-theme-pack');
      fallbackAccent();
      return;
    }
    el.textContent = boot.css;
    document.documentElement.setAttribute('data-theme-pack', boot.id || '');
    if (boot.accent) document.documentElement.style.setProperty('--accent', boot.accent);
  }

  function load() {
    if (!has) return Promise.resolve(null);
    return T.core.invoke('theme_boot').then(function (b) {
      apply(b);
      return b;
    }).catch(function () { return null; });
  }

  function listen() {
    if (!T || !T.event || !T.event.listen) return;
    try {
      T.event.listen('milayer://theme-changed', function () { load(); });
    } catch (e) {}
  }

  function init() {
    load();
    listen();
  }

  return {
    isDesktop: has,
    init: init,
    reload: load,
    apply: apply,
    current: function () { return booted; }
  };
})();

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ThemePack.init);
else ThemePack.init();
