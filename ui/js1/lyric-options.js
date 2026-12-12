/* ============================================================
   歌词外观参数（AMLL / 经典 两套完全隔离）
   —— 每套独立存储、独立生效，互不覆盖
   ============================================================ */
var LyricOpts = (function () {

  var DEFAULTS = {
    amll: {
      size: 32,      /* 字号 px */
      gap: 1.4,      /* 行距倍率 */
      spring: true,  /* 弹簧过渡 */
      blur: true,    /* 远处行模糊 */
      scale: true,   /* 当前行放大 */
      hide: false,   /* 隐藏已唱过的行 */
      fade: 0.5,     /* 逐字淡入宽度 */
      trans: true,   /* 显示翻译 */
      roman: true,   /* 显示音译/罗马音 */
      center: false  /* 居中显示（默认左对齐） */
    },
    classic: {
      size: 32,
      gap: 1.5,
      scale: 1.05,
      hide: true,
      trans: true
    }
  };

  var state = { amll: read('amll'), classic: read('classic') };

  function read(eng) {
    var d = DEFAULTS[eng];
    var saved = Store.get('lyric_opt_' + eng, null) || {};
    var o = {};
    /* 行距默认值 1.0 → 1.4：老用户存的是 1.0 时一次性迁移，之后不再覆盖手动调整 */
    if (eng === 'amll' && saved.gap === 1 && !Store.get('lyric_opt_gap_v2', false)) {
      saved.gap = d.gap;
      Store.set('lyric_opt_' + eng, saved);
      Store.set('lyric_opt_gap_v2', true);
    }
    for (var k in d) {
      o[k] = (typeof saved[k] === typeof d[k]) ? saved[k] : d[k];
    }
    return o;
  }

  function save(eng) { Store.set('lyric_opt_' + eng, state[eng]); }

  /* ---------- 生效 ---------- */
  function apply(eng) {
    eng = eng || (window.LyricEngine && LyricEngine.get ? LyricEngine.get() : 'amll');
    /* 两套变量都写：切换时不必等一次 apply，且预览区用的是 classic 值 */
    applyClassic();
    applyAmll();
    document.documentElement.setAttribute('data-lyric-opts', eng);
  }

  function applyClassic() {
    var o = state.classic, r = document.documentElement.style;
    r.setProperty('--lc-size', o.size + 'px');
    r.setProperty('--lc-gap', o.gap);
    r.setProperty('--lc-scale', o.scale);
    /* 兼容还在读旧变量的地方（设置页预览等） */
    r.setProperty('--lyric-size', o.size + 'px');
    r.setProperty('--lyric-spacing', o.gap);
    r.setProperty('--lyric-scale', o.scale);
    /* 已唱行的显隐由 applyLineEffects 逐行写入 inline opacity，改完参数要强制重刷一次 */
    if (window.LyricEngine && LyricEngine.get && LyricEngine.get() === 'classic'
        && typeof lyricIdx !== 'undefined' && typeof updateLyric === 'function') {
      try { lyricIdx = -1; updateLyric(); } catch (e) {}
    }
    document.body.classList.toggle('lc-no-trans', !o.trans);
  }

  function applyAmll() {
    var o = state.amll, r = document.documentElement.style;
    r.setProperty('--la-size', o.size + 'px');
    r.setProperty('--la-gap', o.gap);
    document.body.classList.toggle('la-no-trans', !o.trans);
    document.body.classList.toggle('la-no-roman', !o.roman);
    document.body.classList.toggle('la-hide-passed', !!o.hide);
    document.body.classList.toggle('la-align-center', !!o.center);
    var p = (window.__amll && window.__amll.player) || null;
    if (p) {
      try { p.setEnableSpring(!!o.spring); } catch (e) {}
      try { p.setEnableBlur(!!o.blur); } catch (e) {}
      try { p.setEnableScale(!!o.scale); } catch (e) {}
      try { p.setHidePassedLines(!!o.hide); } catch (e) {}
      try { p.setWordFadeWidth(o.fade); } catch (e) {}
      try { p.update(0); } catch (e) {}
    }
  }

  /* ---------- 读写 ---------- */
  function get(eng, key) { return state[eng][key]; }

  function set(eng, key, val) {
    state[eng][key] = val;
    save(eng);
    apply(eng);
    emit();
    return val;
  }

  function reset(eng) {
    state[eng] = JSON.parse(JSON.stringify(DEFAULTS[eng]));
    save(eng);
    apply(eng);
    syncUI(eng);
    emit();
  }

  /* 广播给设置页预览等订阅者 */
  function emit() {
    try {
      document.dispatchEvent(new CustomEvent('lyric-opts-change', {
        detail: { engine: (window.LyricEngine && LyricEngine.get) ? LyricEngine.get() : 'amll' }
      }));
    } catch (e) {}
  }

  /* ---------- UI ---------- */
  var ENG_OF = { amll: 'amll', classic: 'classic' };

  function fmt(el, v, o) {
    if (el.dataset.fmt === 'px') return v + 'px';
    if (el.dataset.fmt === 'x') return (Math.round(v * 100) / 100);
    return v;
  }

  function syncUI(eng) {
    var o = state[eng];
    var nodes = document.querySelectorAll('[data-opt-eng="' + eng + '"]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i], key = el.dataset.optKey;
      if (!key) continue;
      if (el.type === 'checkbox') { el.checked = !!o[key]; continue; }
      el.value = o[key];
      var out = document.getElementById(el.dataset.optOut || '');
      if (out) out.textContent = fmt(el, o[key]);
    }
    /* 放大倍率是 1.00~1.50，滑块用 100~150 表示 */
  }

  function bind() {
    var nodes = document.querySelectorAll('[data-opt-eng]');
    for (var i = 0; i < nodes.length; i++) {
      (function (el) {
        var eng = el.dataset.optEng, key = el.dataset.optKey;
        if (!key) return;
        var handler = function () {
          var v;
          if (el.type === 'checkbox') v = el.checked;
          else if (el.dataset.scale) v = (+el.value) / 100;   /* 100~150 → 1.00~1.50 */
          else if (el.dataset.int) v = parseInt(el.value, 10);
          else v = parseFloat(el.value);
          set(eng, key, v);
          var out = document.getElementById(el.dataset.optOut || '');
          if (out) out.textContent = fmt(el, v);
        };
        el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', handler);
        if (el.type === 'checkbox') el.addEventListener('change', handler);
      })(nodes[i]);
    }

    /* 引擎 tab */
    var tabs = document.querySelectorAll('.lo-tab');
    for (var t = 0; t < tabs.length; t++) {
      (function (b) {
        b.addEventListener('click', function () { switchEngine(b.dataset.eng); });
      })(tabs[t]);
    }

    var rst = document.querySelectorAll('[data-opt-reset]');
    for (var r = 0; r < rst.length; r++) {
      (function (b) {
        b.addEventListener('click', function () { reset(b.dataset.optReset); });
      })(rst[r]);
    }
  }

  function switchEngine(eng) {
    if (window.LyricEngine && LyricEngine.set) LyricEngine.set(eng);
    else apply(eng);
    refreshPanels();
    emit();
  }

  function refreshPanels() {
    var eng = (window.LyricEngine && LyricEngine.get) ? LyricEngine.get() : 'amll';
    var tabs = document.querySelectorAll('.lo-tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('active', tabs[i].dataset.eng === eng);
    }
    var pa = document.getElementById('loPanelAmll');
    var pc = document.getElementById('loPanelClassic');
    if (pa) pa.style.display = eng === 'amll' ? '' : 'none';
    if (pc) pc.style.display = eng === 'classic' ? '' : 'none';
    syncUI('amll'); syncUI('classic');
  }

  /* ---------- 初始化 ---------- */
  function init() {
    bind();
    apply((window.LyricEngine && LyricEngine.get) ? LyricEngine.get() : 'amll');
    refreshPanels();
  }

  return {
    get: get, set: set, apply: apply, reset: reset,
    refresh: refreshPanels, sync: syncUI, init: init,
    all: function (eng) { return state[eng]; },
    DEFAULTS: DEFAULTS
  };
})();

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', function () { LyricOpts.init(); });
} else {
  LyricOpts.init();
}
