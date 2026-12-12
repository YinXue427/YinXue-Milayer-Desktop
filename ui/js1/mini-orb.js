/* ============================================================
   mini 播放条 ↔ 右下角圆形按钮：滚动触发的形变（morph）

   为什么不用 scale：
     mini 是 900×72 的条，圆按钮是 52×52，等比缩放只会得到一条"缩小的条"，
     拉成圆又会把文字压扁。所以这里做的是真形变——
     同一个元素，width/height/border-radius 连续插值，内部封面同步从
     48px 圆角 12 变成 52px 正圆，位置从条内左侧挪到正中。
     因为是同一个 DOM 在变，封面不会重绘成两张图，所以是一镜到底。

   为什么动画期间要关毛玻璃：
     backdrop-filter 每帧都要重新采样背景，和 width/height 的逐帧 layout 撞一起
     直接把帧率打下来。形变期间换成纯色底，落定后再把 blur 加回来。

   触发：任意滚动容器向上滚超过阈值 → 收起；滚回顶部附近 → 展开
   交互：点一下展开回 mini，双击直接进全屏播放器
   ============================================================ */

var MiniOrb = (function () {
  var DUR = 460;
  var EASE = 'cubic-bezier(.22,1,.36,1)';
  var el = null, cover = null, meta = null, acts = null, nameEl = null, artistEl = null;
  var playBtn = null, nextBtn = null;
  var mode = 'expanded';        /* expanded | collapsed */
  var busy = false;
  var lastY = new WeakMap();
  var lastTap = 0;
  var raf = null;

  function mini() { return document.getElementById('mini'); }
  function playerOn() {
    var pv = document.getElementById('playerView');
    return !!(pv && pv.classList.contains('on'));
  }

  /* ---------- 构建 ---------- */
  function build() {
    if (el) return true;
    if (!mini()) return false;
    el = document.createElement('div');
    el.className = 'mini-orb';
    el.id = 'miniOrb';
    el.innerHTML =
      '<div class="orb-cover" id="orbCover"></div>' +
      '<div class="orb-meta">' +
        '<div class="orb-name" id="orbName">未播放</div>' +
        '<div class="orb-artist" id="orbArtist">—</div>' +
      '</div>' +
      '<div class="orb-acts">' +
        '<button class="icon-btn orb-btn" id="orbPlay" aria-label="播放/暂停"></button>' +
        '<button class="icon-btn orb-btn" id="orbNext" aria-label="下一首">' + (ICON.next || '') + '</button>' +
      '</div>';
    document.body.appendChild(el);

    cover = el.querySelector('#orbCover');
    meta = el.querySelector('.orb-meta');
    acts = el.querySelector('.orb-acts');
    nameEl = el.querySelector('#orbName');
    artistEl = el.querySelector('#orbArtist');
    playBtn = el.querySelector('#orbPlay');
    nextBtn = el.querySelector('#orbNext');

    playBtn.addEventListener('click', function (e) { e.stopPropagation(); if (typeof togglePlay === 'function') togglePlay(); });
    nextBtn.addEventListener('click', function (e) { e.stopPropagation(); if (typeof step === 'function') step(1); });

    el.addEventListener('click', function () {
      var now = Date.now();
      if (now - lastTap < 300) {          /* 双击进全屏播放器 */
        lastTap = 0;
        if (typeof setView === 'function' && typeof cur !== 'undefined' && cur >= 0) setView('player');
        return;
      }
      lastTap = now;
      setTimeout(function () {
        if (lastTap && Date.now() - lastTap >= 290) { lastTap = 0; expand(); }
      }, 300);
    });
    return true;
  }

  /* ---------- 数据同步 ---------- */
  function sync() {
    if (!el) return;
    var mc = document.getElementById('miniCover');
    if (mc) {
      cover.style.backgroundImage = mc.style.backgroundImage || '';
      cover.innerHTML = mc.innerHTML || '';
    }
    var mn = document.getElementById('miniName');
    var ma = document.getElementById('miniArtist');
    if (mn && nameEl) nameEl.textContent = mn.textContent;
    if (ma && artistEl) artistEl.textContent = ma.textContent;
    var playing = typeof audio !== 'undefined' && !audio.paused;
    /* 与 mini 条共用同一套图标，展开收尾时才不会突变 */
    if (playBtn && typeof ICON !== 'undefined') {
      playBtn.innerHTML = playing ? ICON.pause : ICON.play;
    }
  }

  /* ---------- 几何 ---------- */
  function rx(el2) { return el2.getBoundingClientRect(); }

  function expandedGeom() {
    var m = mini();
    var mr = rx(m);
    var cr = rx(document.getElementById('miniCover'));
    var info = m.querySelector('.mini-info');
    var ir = info ? rx(info) : { left: mr.left + 76, top: mr.top + 20, width: 200, height: 32 };
    var pl = document.getElementById('miniPlay');
    var nx = document.getElementById('miniNext');
    var pr = pl ? rx(pl) : { left: mr.right - 120, top: mr.top + 16, height: 40 };
    var nr = nx ? rx(nx) : { right: pr.left + 100 };
    return {
      box: { left: mr.left, top: mr.top, width: mr.width, height: mr.height },
      cover: { left: cr.left - mr.left, top: cr.top - mr.top, width: cr.width, height: cr.height },
      meta: { left: ir.left - mr.left, top: ir.top - mr.top, width: ir.width, height: ir.height },
      acts: { left: pr.left - mr.left, top: pr.top - mr.top, width: Math.max(60, nr.right - pr.left), height: pr.height }
    };
  }

  function collapsedGeom() {
    var D = window.innerWidth < 700 ? 52 : 56;
    var gap = 22;
    var left = window.innerWidth - gap - D;
    var top = window.innerHeight - gap - D;
    return {
      box: { left: left, top: top, width: D, height: D },
      cover: { left: 0, top: 0, width: D, height: D },
      meta: { left: D, top: 0, width: 0, height: 0 },
      acts: { left: D, top: 0, width: 0, height: 0 }
    };
  }

  function applyRect(node, r) {
    node.style.left = r.left + 'px';
    node.style.top = r.top + 'px';
    node.style.width = r.width + 'px';
    node.style.height = r.height + 'px';
  }

  function applyGeom(g, animate) {
    var t = animate
      ? 'left ' + DUR + 'ms ' + EASE + ', top ' + DUR + 'ms ' + EASE + ', width ' + DUR + 'ms ' + EASE + ', height ' + DUR + 'ms ' + EASE + ', border-radius ' + DUR + 'ms ' + EASE
      : 'none';
    el.style.transition = t;
    applyRect(el, g.box);

    var ct = animate
      ? 'left ' + DUR + 'ms ' + EASE + ', top ' + DUR + 'ms ' + EASE + ', width ' + DUR + 'ms ' + EASE + ', height ' + DUR + 'ms ' + EASE + ', border-radius ' + DUR + 'ms ' + EASE
      : 'none';
    cover.style.transition = ct;
    applyRect(cover, g.cover);
    cover.style.borderRadius = (g.cover.width === g.box.width && g.cover.width <= 60) ? '50%' : '12px';

    [meta, acts].forEach(function (n) {
      if (!n) return;
      n.style.transition = animate
        ? 'opacity ' + Math.round(DUR * 0.45) + 'ms ease, transform ' + DUR + 'ms ' + EASE
        : 'none';
      n.style.left = n === meta ? g.meta.left + 'px' : g.acts.left + 'px';
      n.style.top = (n === meta ? g.meta.top : g.acts.top) + 'px';
      n.style.width = (n === meta ? g.meta.width : g.acts.width) + 'px';
    });
  }

  function setOpacity(node, v, animate) {
    if (!node) return;
    if (!animate) node.style.transition = 'none';
    node.style.opacity = v;
  }

  /* ---------- mini 的软隐藏 ----------
     关键：不要把 mini 从渲染树里摘掉（原来 remove('show') 会把它移到屏幕下方，
     再显示时 backdrop-filter 要整层重建，交接那一帧就会"闪"一下）。
     这里只把 opacity 压到 0，位置和合成层都留在原地，
     orb 从它上面浮起、落回时它瞬显，逐像素连续。 */
  function hideMiniSoft() {
    var m = mini();
    if (!m) return;
    m.style.transition = 'none';
    m.classList.add('show');
    m.style.opacity = '0';
    m.style.pointerEvents = 'none';
    void m.offsetWidth;
  }

  function restoreMini() {
    var m = mini();
    if (!m) return;
    m.style.transition = 'none';
    m.classList.add('show');
    m.style.opacity = '';
    m.style.pointerEvents = '';
    void m.offsetWidth;
    m.style.transition = '';
  }

  /* ---------- 状态切换 ---------- */
  function collapse() {
    if (busy || mode === 'collapsed') return;
    if (typeof cur === 'undefined' || cur < 0) return;
    if (playerOn()) return;
    var m = mini();
    if (!m || !m.classList.contains('show')) return;
    if (!build()) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    busy = true;
    mode = 'collapsed';
    sync();

    /* 1) 先把 orb 精确摆到 mini 的位置（无过渡），并立刻撤掉 mini，规避两者同时出现 */
    el.style.display = 'block';
    el.classList.remove('is-collapsed');
    el.style.opacity = '1';
    var g = expandedGeom();
    applyGeom(g, false);
    setOpacity(meta, 1, false);
    setOpacity(acts, 1, false);

    hideMiniSoft();

    void el.offsetWidth;               /* 起点落地 */

    /* 2) 同一帧起跑：条 → 圆 */
    requestAnimationFrame(function () {
      var c = collapsedGeom();
      applyGeom(c, true);
      setOpacity(meta, 0, true);
      setOpacity(acts, 0, true);
      el.classList.add('is-collapsed');

      setTimeout(function () {
        busy = false;
        el.classList.add('is-settled');
      }, DUR + 30);
    });
  }

  function expand(silent) {
    if (busy) return;
    if (mode !== 'collapsed') {
      if (silent) return;
      return;
    }
    var m = mini();
    if (!m) return;
    busy = true;

    /* mini 一直留在原位（只是 opacity 0），可直接量真实落点 */
    var g = expandedGeom();

    /* 不摘 is-settled：展开全程保持与 mini 相同的毛玻璃与底色，
       否则回弹到一半时背景会突然变实、变深，看起来像"颜色跳一下" */
    sync();

    requestAnimationFrame(function () {
      applyGeom(g, true);
      setOpacity(meta, 1, true);
      setOpacity(acts, 1, true);
      el.classList.remove('is-collapsed');

      setTimeout(function () {
        /* 落点与 mini 逐像素重合：同一个合成层里瞬显 mini、撤掉 orb，
           中间不留空白帧，也没有模糊重建 */
        m.style.opacity = '';
        m.style.pointerEvents = '';
        void m.offsetWidth;
        el.style.display = 'none';
        el.style.transition = 'none';
        el.style.opacity = '1';
        el.classList.remove('is-collapsed');
        m.style.transition = '';
        m.style.opacity = '';
        mode = 'expanded';
        busy = false;
      }, DUR + 20);
    });
  }

  /* 进入全屏播放器：直接收摊，不要动画 */
  function onEnterPlayer() {
    if (!el) return;
    if (mode === 'collapsed') {
      restoreMini();
      el.style.display = 'none';
      el.style.transition = 'none';
      mode = 'expanded';
      busy = false;
    }
  }

  /* 切 tab / 窗口尺寸变化：回到 mini 状态 */
  function reset() {
    if (!el) return;
    if (mode === 'collapsed') {
      restoreMini();
      el.style.display = 'none';
      el.style.transition = 'none';
      mode = 'expanded';
      busy = false;
    }
  }

  /* ---------- 遥控器模式：强制收成圆 ----------
     遥控器没有鼠标，mini 条太宽、内部按钮太小，用圆钮 + 焦点环才操作得了。
     这里不走 collapse() 的 460ms 形变：开关一瞬间完成，避免 busy 竞态。 */
  function forceCollapse() {
    if (playerOn()) return;
    if (typeof cur === 'undefined' || cur < 0) return;
    if (!build()) return;
    if (mode === 'collapsed') { el.style.display = 'block'; return; }

    sync();
    mode = 'collapsed';
    busy = false;
    el.style.transition = 'none';
    el.style.display = 'block';
    el.style.opacity = '1';
    applyGeom(collapsedGeom(), false);
    setOpacity(meta, 0, false);
    setOpacity(acts, 0, false);
    el.classList.add('is-collapsed', 'is-settled');
    hideMiniSoft();
  }

  function forceExpand() {
    if (!el) return;
    if (mode !== 'collapsed') return;
    restoreMini();
    el.style.transition = 'none';
    el.style.display = 'none';
    el.style.opacity = '1';
    el.classList.remove('is-collapsed', 'is-settled');
    mode = 'expanded';
    busy = false;
  }

  /* 统一策略：遥控器 → 圆；播放页 → 全隐；设置/关于 → 全隐（CSS 负责） */
  function applyPolicy() {
    var rm = !!(window.RemoteMode && RemoteMode.isOn());
    if (playerOn()) {
      if (el) { el.style.display = 'none'; }
      return;
    }
    if (rm) forceCollapse();
    else if (mode === 'collapsed') forceExpand();
  }

  /* ---------- 滚动监听 ---------- */
  function onScroll(e) {
    /* 遥控器模式下圆钮常驻，不跟随滚动展开 */
    if (window.RemoteMode && RemoteMode.isOn()) return;
    var t = e.target;
    if (!t || typeof t.scrollTop !== 'number') return;
    if (t === document || t === window) return;
    if (t.scrollHeight - t.clientHeight < 60) return;

    var prev = lastY.get(t);
    var y = t.scrollTop;
    lastY.set(t, y);
    if (prev === undefined) return;

    if (mode === 'expanded' && y > prev + 4 && y > 140) collapse();
    else if (mode === 'collapsed' && (y < prev - 4 || y < 90)) expand();
  }

  function bind() {
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', function () {
      if (window.RemoteMode && RemoteMode.isOn()) { applyPolicy(); return; }
      if (mode === 'collapsed') reset();
    });
    /* 播放/暂停状态变化时，圆按钮里的图标要跟着换 */
    var a = (typeof audio !== 'undefined') ? audio : document.getElementById('audio');
    if (a) {
      a.addEventListener('play', function () { if (mode === 'collapsed') sync(); });
      a.addEventListener('pause', function () { if (mode === 'collapsed') sync(); });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }

  return {
    collapse: collapse,
    expand: expand,
    reset: reset,
    onEnterPlayer: onEnterPlayer,
    applyPolicy: applyPolicy,
    forceCollapse: forceCollapse,
    forceExpand: forceExpand,
    sync: sync,
    isCollapsed: function () { return mode === 'collapsed'; }
  };
})();
