/* ============================================================
   遥控器模式（电视 / 大屏）
   ------------------------------------------------------------
   为什么不用浏览器自带的那套：
   1) 不调用 el.focus()。系统 focus 会触发 UA 的 scrollIntoView、原生 outline，
      以及 TV 浏览器 / WebView2 自带的空间导航，三者会和这里画的光环抢控制权，
      结果是页面自己滚一段、光环再追过去，看起来就是"定位错乱"。
   2) 不调用 scrollIntoView()。它是平滑滚动，滚动途中元素的 rect 每帧都在变；
      而遥控器按键是连续的，上一帧还在滚动半路，下一帧就拿中间坐标去选目标，
      必然跳错。这里改成自己算目标 scrollTop 并瞬时写入。
   3) 光环位置不用 CSS transition。用一个每帧运行的弹簧把"显示值"追向"目标值"：
      滚动、容器形变、界面缩放、转场动画，目标每帧重测一次，光环每帧跟上，
      不存在"过渡跑完停在旧坐标"。
   4) 按键全量拦截（preventDefault + stopImmediatePropagation）：
      方向键 = 移动，OK 短按 = 点击、长按 = 进全屏播放器，返回 = 逐层退出。
   ============================================================ */

var RemoteMode = (function () {
  var on = false;
  var ring = null;
  var curEl = null;
  var editing = null;          /* 正在用系统输入法打字的文本框 */
  var rafId = 0;
  var curRad = 14;
  var shown = false;

  /* 显示值 S、目标值 T、速度 V —— 每帧做一次弹簧积分 */
  var S = { x: 0, y: 0, w: 0, h: 0, r: 14 };
  var T = { x: 0, y: 0, w: 0, h: 0, r: 14 };
  var KEYS = ['x', 'y', 'w', 'h', 'r'];
  var TAU = 92;          /* 时间常数（ms）：约 260ms 视觉到位，且与帧率无关 */
  var lastT = 0;
  var idleTick = 0;
  var lastIdle = 0;

  /* 可聚焦的东西 */
  var SEL = [
    '#miniOrb',
    '.card', '.queue-item', '.sb-nav-item', '.nav-tab',
    '.artist-song-card', '.rc-row', '.seg-btn', '.qm-tab',
    '.a-album-card', '.a-mv-card', '.my-tool-row', '.table-row',
    '.btn', '.icon-btn', '.my-subview .setting-row', '.search-tab',
    '.audio-level-btn', '.bg-mode-btn', '.search-suggest-item',
    '#playBtn', '#progress', '#playerView .icon-btn',
    '#detailBackBtn', '#detailFavBtn', '#detailPlayAll',
    '#aFavBtn', '#aPlayAll', '.detail-nav .icon-btn', '.detail-actions .btn'
  ].join(',');

  var SKIP = '.card-acts .icon-btn, .queue-item-del, .queue-item-handle, [data-nofocus], #customBgInput';

  /* 用 opacity 显隐的视图根：先在根上做一次快筛，
     否则 500+ 张卡片逐个爬祖先链算可见性太慢 */
  var HIDDEN = '.view:not(.on), .tab-content:not(.tab-active), #mySubView:not(.on), ' +
               '#queueMask:not(.on), #loginMask:not(.on), #importMask:not(.on), ' +
               '#cookieMask:not(.on), #resetMask:not(.on), .zoom-stage';

  /* ---------- 可见性 ---------- */
  function chainVisible(el) {
    var n = el;
    while (n && n !== document.body) {
      var cs = getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (parseFloat(cs.opacity) < 0.05) return false;
      n = n.parentElement;
    }
    return true;
  }

  /* 当前"主场"：最上层的那个视图。
     播放页 / 详情页 / 子页 / 队列抽屉都算一层，下面的整体不该被选中。 */
  function scopeRoot() {
    return document.querySelector('#queueMask.on') ||
           document.querySelector('#loginMask.on') ||
           document.querySelector('#mySubView.on') ||
           document.querySelector('#playerView.on') ||
           document.querySelector('#detailView.on') ||
           document.querySelector('#artistView.on') ||
           document.querySelector('.tab-content.tab-active');
  }

  /* 允许聚焦的范围：主场内部 + 全局壳体（侧栏、顶栏、mini 圆钮）。
     壳体在 DOM 上不在 .view / .tab-content / #mySubView 里，用这个区分。 */
  function inScope(el) {
    var s = scopeRoot();
    if (s && s.contains(el)) return true;
    if (el.closest('.tab-content') || el.closest('.view') || el.closest('#mySubView')) return false;
    return true;
  }

  function candidates() {
    var all = document.querySelectorAll(SEL);
    var out = [];
    var vw = window.innerWidth, vh = window.innerHeight;
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.matches(SKIP) || el.closest(SKIP)) continue;
      if (el.closest(HIDDEN)) continue;
      if (!inScope(el)) continue;
      var r = el.getBoundingClientRect();
      if (r.width < 6 || r.height < 6) continue;
      if (r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) continue;
      if (!chainVisible(el)) continue;
      out.push(el);
    }
    return out;
  }

  /* ---------- 光环 ---------- */
  function ensureRing() {
    if (ring && ring.isConnected) return ring;
    ring = document.createElement('div');
    ring.className = 'focus-ring';
    document.body.appendChild(ring);
    return ring;
  }

  function measure(el) {
    var r = el.getBoundingClientRect();
    /* 元素被隐藏（所在视图 opacity:0 / translate 出屏）时 rect 会退化，
       此时不要追过去，否则光环会飞到屏幕外 */
    if (r.width < 2 || r.height < 2) return;
    if (r.right < -40 || r.left > window.innerWidth + 40) return;
    T.x = r.left; T.y = r.top; T.w = r.width; T.h = r.height;
    T.r = Math.min(curRad + 4, 28);
    /* 进度条太扁，光环给个最小高度，否则像一条线 */
    if (el.id === 'progress') {
      var h = Math.max(r.height, 24);
      T.y = r.top - (h - r.height) / 2;
      T.h = h;
    }
  }

  function snap() {
    for (var i = 0; i < KEYS.length; i++) S[KEYS[i]] = T[KEYS[i]];
    write();
  }

  function write() {
    if (!ring) return;
    ring.style.width = S.w.toFixed(1) + 'px';
    ring.style.height = S.h.toFixed(1) + 'px';
    ring.style.borderRadius = S.r.toFixed(1) + 'px';
    ring.style.transform = 'translate3d(' + S.x.toFixed(1) + 'px,' + S.y.toFixed(1) + 'px,0)';
  }

  function tick(now) {
    rafId = requestAnimationFrame(tick);
    if (!on) return;
    var t = now || (window.performance && performance.now ? performance.now() : Date.now());
    var dt = lastT ? Math.min(120, t - lastT) : 16.7;
    lastT = t;

    /* 每帧重测：滚动、容器形变、界面缩放、转场都能被跟上 */
    if (curEl && !editing) {
      /* 注意：content-visibility:auto 的卡片即使在不显示的视图里也有占位 rect，
         光看宽高判断不出来，必须查它是否还在被隐藏的视图根下 */
      var rr = curEl.isConnected ? curEl.getBoundingClientRect() : null;
      if (!rr || rr.width < 2 || rr.height < 2 || curEl.closest(HIDDEN) || !chainVisible(curEl)) {
        curEl = null;
        if (ring) ring.classList.remove('show');
        shown = false;
      } else {
        measure(curEl);
      }
    }
    /* 自愈：换页那一下候选可能还没渲染出来（content-visibility:auto 要等一次布局），
       这里按时间（不是帧数）每 ~320ms 补试一次，低帧率设备上也不会拖很久 */
    if (!curEl) {
      if (!lastIdle || t - lastIdle > 320) {
        lastIdle = t;
        var l0 = candidates();
        if (l0.length) refocus(0);
      }
    } else {
      lastIdle = 0;
    }

    /* 指数跟随：帧率低时步子自动变大，不会"慢动作" */
    var a = 1 - Math.exp(-dt / TAU);
    for (var i = 0; i < KEYS.length; i++) {
      S[KEYS[i]] += (T[KEYS[i]] - S[KEYS[i]]) * a;
    }
    write();
  }

  /* ---------- 自己的滚动（不用 scrollIntoView） ---------- */
  function scrollParents(el) {
    var out = [], n = el.parentElement;
    while (n && n !== document.documentElement) {
      var cs = getComputedStyle(n);
      var sy = cs.overflowY, sx = cs.overflowX;
      if ((sy === 'auto' || sy === 'scroll') && n.scrollHeight > n.clientHeight + 4) out.unshift(n);
      else if ((sx === 'auto' || sx === 'scroll') && n.scrollWidth > n.clientWidth + 4) out.unshift(n);
      n = n.parentElement;
    }
    return out;   /* 由外到内 */
  }

  function setScroll(node, prop, val) {
    var old = node.style.scrollBehavior;
    node.style.scrollBehavior = 'auto';   /* 压掉全局 smooth，避免中间态 */
    node[prop] = Math.round(val);
    node.style.scrollBehavior = old;
  }

  function reveal(el) {
    for (var pass = 0; pass < 3; pass++) {
      var moved = false;
      var list = scrollParents(el);
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        var cr = c.getBoundingClientRect();
        var r = el.getBoundingClientRect();
        /* 顶部留出毛玻璃顶栏的高度；容器矮时自动收窄 */
        var pT = Math.min(112, Math.max(12, cr.height * 0.16));
        var pB = Math.min(96, Math.max(12, cr.height * 0.14));
        var pX = 16;
        var dy = 0, dx = 0;
        if (r.top < cr.top + pT) dy = r.top - (cr.top + pT);
        else if (r.bottom > cr.bottom - pB) dy = r.bottom - (cr.bottom - pB);
        if (r.left < cr.left + pX) dx = r.left - (cr.left + pX);
        else if (r.right > cr.right - pX) dx = r.right - (cr.right - pX);
        if (dy) { setScroll(c, 'scrollTop', c.scrollTop + dy); moved = true; }
        if (dx) { setScroll(c, 'scrollLeft', c.scrollLeft + dx); moved = true; }
      }
      if (!moved) break;
    }
  }

  /* ---------- 焦点转移 ---------- */
  function focus(el, opts) {
    if (!el) return;
    curEl = el;
    var rad = parseFloat(getComputedStyle(el).borderTopLeftRadius);
    curRad = isNaN(rad) ? 12 : rad;
    measure(el);
    if (!shown || (opts && opts.snap)) { snap(); ensureRing().classList.add('show'); shown = true; }
    if (!(opts && opts.noReveal)) reveal(el);
  }

  function pick(dir) {
    var list = candidates();
    if (!list.length) return null;
    if (!curEl || !curEl.isConnected || list.indexOf(curEl) < 0) return list[0];

    var cr = curEl.getBoundingClientRect();
    var cx = cr.left + cr.width / 2, cy = cr.top + cr.height / 2;
    var best = null, bestCost = Infinity;

    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el === curEl) continue;
      var r = el.getBoundingClientRect();
      var px = r.left + r.width / 2, py = r.top + r.height / 2;
      var dx = px - cx, dy = py - cy;

      var main = 0, cross = 0;
      if (dir === 'up') { if (dy > -2) continue; main = -dy; cross = Math.abs(dx); }
      else if (dir === 'down') { if (dy < 2) continue; main = dy; cross = Math.abs(dx); }
      else if (dir === 'left') { if (dx > -2) continue; main = -dx; cross = Math.abs(dy); }
      else { if (dx < 2) continue; main = dx; cross = Math.abs(dy); }

      /* 主方向越近越好；垂直偏移罚重一点，避免跳到隔壁列 */
      var cost = main + cross * 2.2;
      /* 方向明显偏（几乎在同一行/列却横跨很远）的直接加重 */
      if (cross > 8 && main < cross * 0.35) cost += 700;
      if (cost < bestCost) { bestCost = cost; best = el; }
    }
    return best;
  }

  function focusFirst() {
    var l = candidates();
    if (l.length) focus(l[0], { noReveal: true });
  }

  /* 当前"主场"容器：换页后焦点应该落在新页面里，
     而不是旁路还留着的侧栏（它在 DOM 前面，按顺序取会先命中它） */
  function viewRoot() {
    return document.querySelector('#mySubView.on') ||
           document.querySelector('#playerView.on') ||
           document.querySelector('#detailView.on') ||
           document.querySelector('#artistView.on') ||
           document.querySelector('.tab-content.tab-active');
  }

  /* 视图切换后：元素全换了，重新挑一个。
     播放页 / 详情页打开时有 350ms~1s 的入场（opacity 从 0 起），
     这段时间 candidates() 是空的——所以这里要重试，不能一次定生死。 */
  function refocus(left) {
    var first = (left === undefined);
    left = first ? 6 : left;
    if (first) { if (ring) ring.classList.remove('show'); shown = false; }

    var l = candidates();
    var root = viewRoot();
    /* 初始焦点要落在"当前页面"里，不能落在旁路的侧栏上 */
    var inner = root ? l.filter(function (e) { return root.contains(e); }) : [];

    if (!inner.length) {
      if (left > 0) {
        setTimeout(function () { refocus(left - 1); }, 300);
        return;
      }
      curEl = null;
      return;
    }

    /* 播放页默认落在播放键上，比落在左上角返回键更顺手 */
    if (root && root.id === 'playerView') {
      var pb = document.getElementById('playBtn');
      if (pb && inner.indexOf(pb) >= 0) { focus(pb, { noReveal: true, snap: true }); return; }
    }
    if (curEl && curEl.isConnected && inner.indexOf(curEl) >= 0) {
      focus(curEl, { noReveal: true, snap: true });
      return;
    }
    focus(inner[0], { noReveal: true, snap: true });
  }

  function move(dir) {
    /* range 上用左右键调值，不移动焦点 */
    if (curEl && curEl.matches && curEl.matches('input[type="range"]') && (dir === 'left' || dir === 'right')) {
      var min = parseFloat(curEl.min) || 0;
      var max = parseFloat(curEl.max) || 100;
      var span = max - min;
      var step = span / 20;
      var v = parseFloat(curEl.value) + (dir === 'right' ? step : -step);
      curEl.value = Math.max(min, Math.min(max, v));
      curEl.dispatchEvent(new Event('input', { bubbles: true }));
      curEl.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    var next = pick(dir);
    if (next) focus(next);
  }

  function typingInput(el) {
    if (!el || !el.tagName) return false;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.isContentEditable) return true;
    if (el.tagName !== 'INPUT') return false;
    var t = (el.type || 'text').toLowerCase();
    return t !== 'range' && t !== 'checkbox' && t !== 'radio' && t !== 'button' && t !== 'file';
  }

  function activate(el) {
    el = el || curEl;
    if (!el || !el.isConnected) return;
    hitFeedback();

    /* 圆钮：短按直接进全屏播放器（遥控器模式下不展开成长条） */
    if (el.id === 'miniOrb') { openPlayer(); return; }
    if (el.matches('input[type="range"]')) return;

    if (typingInput(el)) {
      editing = el;
      try { el.focus(); } catch (e) { }
      if (typeof toast === 'function') toast('输入中：Esc 退出');
      return;
    }
    var cb = el.matches('input[type="checkbox"]') ? el : el.querySelector('input[type="checkbox"]');
    if (cb) { cb.click(); return; }
    var btn = el.querySelector('button, .btn');
    if (btn && btn !== el && !el.matches('button, .btn')) { btn.click(); return; }
    el.click();
  }

  function hitFeedback() {
    if (!ring) return;
    ring.classList.add('hit');
    clearTimeout(hitFeedback._t);
    hitFeedback._t = setTimeout(function () { ring.classList.remove('hit'); }, 170);
  }

  function openPlayer() {
    if (typeof cur === 'undefined' || cur < 0) {
      if (typeof toast === 'function') toast('还没有正在播放的歌');
      return;
    }
    if (typeof setView !== 'function') return;
    var pv = document.getElementById('playerView');
    if (pv && pv.classList.contains('on')) return;
    /* 遥控器模式下 mini 条是 display:none，zoom 转场没有起点可量（会从 0×0 展开），
       直接切视图，播放页自己的透明度过渡已经够了 */
    if (typeof window.setViewRaw === 'function') window.setViewRaw('player');
    else setView('player');
  }

  function exitEdit() {
    if (!editing) return;
    try { editing.blur(); } catch (e) { }
    var back = editing;
    editing = null;
    setTimeout(function () { if (back && back.isConnected) focus(back, { noReveal: true }); }, 30);
  }

  /* ---------- 返回（从内到外逐层） ---------- */
  function back() {
    if (editing) { exitEdit(); return; }

    var anyClosed = false;
    ['queueMask', 'loginMask', 'importMask', 'cookieMask', 'resetMask'].some(function (id) {
      var m = document.getElementById(id);
      if (m && m.classList.contains('on')) {
        m.classList.remove('on');
        if (typeof window.closeMask === 'function') { try { window.closeMask(id); } catch (e) { } }
        anyClosed = true;
        return true;
      }
      return false;
    });
    if (anyClosed) { refocusSoon(); return; }

    var sub = document.getElementById('mySubView');
    if (sub && sub.classList.contains('on') && typeof window.closeMySubView === 'function') {
      window.closeMySubView();
      refocusSoon();
      return;
    }
    var pv = document.getElementById('playerView');
    if (pv && pv.classList.contains('on')) { window.setViewRaw('lib'); return; }
    var dv = document.getElementById('detailView'), av = document.getElementById('artistView');
    if ((dv && dv.classList.contains('on')) || (av && av.classList.contains('on'))) {
      window.setViewRaw('lib');
      return;
    }
  }

  function refocusSoon() {
    setTimeout(function () {
      var list = candidates();
      if (!list.length) return;
      var keep = list.indexOf(curEl) >= 0 ? curEl : list[0];
      focus(keep, { noReveal: true });
    }, 460);
  }

  /* ---------- 按键 ---------- */
  function keyOf(e) {
    var k = e.key, c = e.keyCode;
    if (k === 'ArrowUp' || c === 38) return 'up';
    if (k === 'ArrowDown' || c === 40) return 'down';
    if (k === 'ArrowLeft' || c === 37) return 'left';
    if (k === 'ArrowRight' || c === 39) return 'right';
    if (k === 'Enter' || k === ' ' || k === 'Spacebar' || c === 13) return 'ok';
    if (k === 'Escape' || k === 'Backspace' || k === 'BrowserBack' || c === 8 || c === 461 || c === 10009 || c === 166) return 'back';
    return null;
  }

  var pressTimer = 0, longFired = false;

  function onKeyDown(e) {
    if (!on) return;
    var code = keyOf(e);
    if (!code) return;

    /* 正在输入：方向键留给输入框走光标，只有返回 / OK 退出 */
    if (editing) {
      if (code === 'back') { e.preventDefault(); e.stopImmediatePropagation(); exitEdit(); }
      return;
    }
    var t = e.target;
    if (t && t !== document.body && typingInput(t)) return;

    e.preventDefault();
    e.stopImmediatePropagation();

    if (code === 'up' || code === 'down' || code === 'left' || code === 'right') {
      move(code);
      return;
    }
    if (code === 'ok') {
      if (e.repeat) return;
      longFired = false;
      clearTimeout(pressTimer);
      pressTimer = setTimeout(function () {
        longFired = true;
        openPlayer();
      }, 520);
      return;
    }
    if (code === 'back') {
      if (e.repeat) return;
      back();
    }
  }

  function onKeyUp(e) {
    if (!on) return;
    var code = keyOf(e);
    if (code !== 'ok') return;
    if (editing) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    clearTimeout(pressTimer);
    if (!longFired) activate();
    longFired = false;
  }

  /* ---------- 开关 ---------- */
  function setEnabled(v, save) {
    on = !!v;
    document.body.classList.toggle('remote-mode', on);
    var sw = document.getElementById('toggleRemote');
    if (sw) sw.checked = on;
    if (save !== false) { try { Store.set('remote_mode', on); } catch (e) { } }

    if (on) {
      ensureRing();
      if (!rafId) rafId = requestAnimationFrame(tick);
      var list = candidates();
      if (list.length) focus(list[0], { noReveal: true });
      if (typeof toast === 'function') toast('遥控器：方向键移动 · OK 长按进播放器 · 返回键退出');
    } else {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      if (ring) { ring.classList.remove('show'); }
      shown = false;
      curEl = null;
      exitEdit();
    }
    if (window.MiniOrb && MiniOrb.applyPolicy) MiniOrb.applyPolicy();
  }

  function init() {
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('keyup', onKeyUp, true);

    /* 把系统 focus 抢回来：否则 TV 浏览器自带的焦点导航会把页面滚走 */
    document.addEventListener('focusin', function (e) {
      if (!on || editing) return;
      var t = e.target;
      if (!t || t === document.body) return;
      if (typingInput(t)) return;
      try { t.blur(); } catch (err) { }
    }, true);

    /* 点（触屏 / 鼠标）也能改焦点，方便调试 */
    document.addEventListener('click', function (e) {
      if (!on) return;
      var el = e.target.closest(SEL);
      if (el && el !== curEl) focus(el, { noReveal: true });
    }, true);

    window.addEventListener('resize', function () {
      if (on && curEl && curEl.isConnected) measure(curEl);
    });

    var saved = false;
    try { saved = Store.get('remote_mode', false) === true; } catch (e) { }

    function bind() {
      var sw = document.getElementById('toggleRemote');
      if (sw && !sw._rbound) {
        sw._rbound = true;
        sw.checked = saved;
        sw.addEventListener('change', function () { setEnabled(this.checked); });
      }
      if (saved) setEnabled(true, false);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
    else bind();
  }

  init();

  return {
    isOn: function () { return on; },
    set: setEnabled,
    move: move,
    back: back,
    activate: activate,
    openPlayer: openPlayer,
    focusFirst: focusFirst,
    refocus: refocus,
    refresh: function () { if (on && curEl && curEl.isConnected) measure(curEl); },
    _debug: function () {
      var l = candidates();
      var root = viewRoot();
      return {
        root: root ? (root.id || root.className) : null,
        n: l.length,
        head: l.slice(0, 8).map(function (e) {
          var r = e.getBoundingClientRect();
          return (e.id || '') + '|' + String(e.className).split(' ')[0] + '|' + Math.round(r.left) + ',' + Math.round(r.top);
        }),
        cur: curEl ? (curEl.id || String(curEl.className).split(' ')[0]) : null
      };
    }
  };
})();
