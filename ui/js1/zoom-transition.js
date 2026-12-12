/* ============================================================
   mini → 全屏播放器：一镜到底的 zoom 转场

   思路（对应 WWDC24 的 zoom transition，不依赖 View Transition API）：
   · 面板：clip-path: inset(...) 从迷你播放条的矩形扩张到全屏。
     裁的是"可见区域"，不是缩放内容，所以文字不会被拉伸或糊掉，
     观感是"这条玻璃面板长成整页"。
   · 封面：FLIP。先读出播放器封面的最终矩形，再把封面逆向摆到
     迷你封面的矩形上，下一帧归零，于是它一路飞到该去的位置。
     两段动画同一个缓动、同一个时长，所以是一镜到底。
   · 关闭反向：面板收成条、封面飞回条上的封面位，落定后才把 mini 显示出来。

   降级：不支持 clip-path / 开了「减弱动态效果」/ 没有可展开的迷你条 → 直接切视图。
   ============================================================ */

var ZoomTransition = (function () {

  /* rAF 在后台标签页会被节流甚至完全不跑，转场就会"瞬间切换"或卡在半路；
     包一层超时兜底，哪边先到用哪边，最多等一帧。 */
  function raf(fn) {
    var done = false;
    var t = setTimeout(function () { if (done) return; done = true; fn(); }, 32);
    window.requestAnimationFrame(function () { if (done) return; done = true; clearTimeout(t); fn(); });
  }

  var DUR = 460;                                  /* 与 --spring-smooth 的落定时间同量级 */
  var EASE = 'cubic-bezier(.22,1,.36,1)';
  /* 退场：iOS 面板/模态的那条，前段快、最后一段几乎停住，收缩看起来是"吸"回去的 */
  var EASE_OUT = 'cubic-bezier(.32,.72,0,1)';
  var busy = false;

  function clipSupported() {
    return !!(window.CSS && CSS.supports && CSS.supports('clip-path', 'inset(0px round 0px)'));
  }
  function reduced() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function ready() { return !busy && clipSupported() && !reduced(); }
  /* 上一次动画被打断（快速连点）时先复位，避免残留内联样式 */
  function recover() { if (busy) clearStyles(); }

  /* 迷你条矩形 → 相对播放器的 inset（起点） */
  function insetFor(inner, outer) {
    var t = Math.max(0, Math.round(inner.top - outer.top));
    var r = Math.max(0, Math.round(outer.right - inner.right));
    var b = Math.max(0, Math.round(outer.bottom - inner.bottom));
    var l = Math.max(0, Math.round(inner.left - outer.left));
    return 'inset(' + t + 'px ' + r + 'px ' + b + 'px ' + l + 'px round 24px)';
  }

  /* 把 el 逆推到 from（from/to 都是视口坐标） */
  function flipTo(el, from, to) {
    var sx = from.width / to.width;
    var sy = from.height / to.height;
    el.style.transformOrigin = '0 0';
    el.style.transform = 'translate(' + (from.left - to.left) + 'px,' + (from.top - to.top) + 'px)'
      + ' scale(' + sx + ',' + sy + ')';
  }

  /* 视口矩形 → 目标元素的 inset 裁切（圆角随起点走） */
  function insetFromRect(r, outer, radius) {
    var c = function (v) { return Math.max(0, Math.round(v)); };
    return 'inset(' + c(r.top - outer.top) + 'px ' + c(outer.right - r.right) + 'px '
      + c(outer.bottom - r.bottom) + 'px ' + c(r.left - outer.left) + 'px round '
      + Math.max(0, Math.round(radius || 0)) + 'px)';
  }

  /* 一块"玻璃壳"：起手时与迷你播放条同形（24 圆角、1px 内描边、半透明底），
     随面板扩张同时化开，于是看到的是"这条玻璃长成整页"，而不是内容凭空出现 */
  function makeShell(pv) {
    var sh = document.createElement('div');
    sh.className = 'zoom-shell';
    pv.insertBefore(sh, pv.firstChild);
    return sh;
  }

  function raw(name) {
    if (typeof window.setViewRaw === 'function') window.setViewRaw(name);
    else if (typeof window.setView === 'function') window.setView(name);
  }

  function clearStyles() {
    var pv = document.getElementById('playerView');
    if (pv) {
      pv.style.transition = '';
      pv.style.clipPath = '';
      pv.style.transform = '';
      pv.style.opacity = '';
      var body = pv.querySelector('.p-body');
      if (body) { body.style.transition = ''; body.style.opacity = ''; }
      var card = pv.querySelector('.cover-card');
      if (card) { card.style.transition = ''; card.style.transform = ''; card.style.transformOrigin = ''; }
      var shells = pv.querySelectorAll('.zoom-shell');
      for (var i = 0; i < shells.length; i++) shells[i].remove();
    }
    busy = false;
    pv.classList.remove('zoom-arming');
    document.body.classList.remove('zoom-playing');
  }

  /* ---------- 打开 ---------- */
  function open() {
    var pv = document.getElementById('playerView');
    var mini = document.getElementById('mini');
    if (!pv || !mini) return false;
    if (pv.classList.contains('on')) return false;
    if (!mini.classList.contains('show')) return false;   /* 没有条可以从哪儿长大 */
    if (!ready()) return false;

    var mcover = document.getElementById('miniCover');
    var mr = mini.getBoundingClientRect();
    var cr = mcover ? mcover.getBoundingClientRect() : null;

    busy = true;
    document.body.classList.add('zoom-playing');

    raw('player');                     /* 状态、背景、歌词定位都按原逻辑走 */

    pv.style.transition = 'none';
    pv.style.transform = 'none';
    pv.style.opacity = '1';

    var pr = pv.getBoundingClientRect();
    pv.style.clipPath = insetFor(mr, pr);

    var shell = makeShell(pv);
    shell.style.transition = 'none';
    shell.style.opacity = '1';
    shell.style.borderRadius = '24px';

    var card = pv.querySelector('.cover-card');
    var body = pv.querySelector('.p-body');
    var tr = null;
    if (card && cr && cr.width > 0) {
      tr = card.getBoundingClientRect();
      card.style.transition = 'none';
      flipTo(card, cr, tr);
    }
    if (body) { body.style.transition = 'none'; body.style.opacity = '0'; }

    void pv.offsetWidth;               /* 强制一帧，让起点真的落地 */

    raf(function () {
      pv.style.transition = 'clip-path ' + DUR + 'ms ' + EASE;
      if (card && tr) card.style.transition = 'transform ' + DUR + 'ms ' + EASE;
      raf(function () {
      pv.style.clipPath = 'inset(0px 0px 0px 0px round 0px)';

      shell.style.transition = 'border-radius ' + DUR + 'ms ' + EASE + ', opacity 300ms ease 140ms';
      shell.style.borderRadius = '0px';
      shell.style.opacity = '0';

      if (card && tr) {
        card.style.transition = 'transform ' + DUR + 'ms ' + EASE;
        card.style.transform = '';
        /* 落定后把 3D 倾斜柔和地接回来，避免一帧跳变 */
        setTimeout(function () {
          card.style.transition = 'transform .32s ' + EASE;
          card.style.transformOrigin = '';
          setTimeout(function () { card.style.transition = ''; }, 360);
        }, DUR);
      }
      if (body) {
        body.style.transition = 'opacity 260ms ease 130ms';
        body.style.opacity = '1';
      }
      setTimeout(clearStyles, DUR + 420);
      });
    });
    return true;
  }

  /* ---------- 关闭 ---------- */
  function close(target) {
    var pv = document.getElementById('playerView');
    var mini = document.getElementById('mini');
    if (!pv || !mini) return false;
    recover();
    if (target === 'player') return false;
    if (!pv.classList.contains('on')) return false;
    if (typeof cur !== 'undefined' && cur < 0) return false;
    if (!ready()) return false;

    /* 量 mini 的落点：临时显示但不占视觉 */
    mini.style.transition = 'none';
    mini.classList.add('show');
    mini.style.opacity = '0';
    mini.style.pointerEvents = 'none';
    var mcover = document.getElementById('miniCover');
    var mr = mini.getBoundingClientRect();
    var cr = mcover ? mcover.getBoundingClientRect() : null;
    mini.classList.remove('show');
    mini.style.opacity = '';
    mini.style.pointerEvents = '';

    var card = pv.querySelector('.cover-card');
    var body = pv.querySelector('.p-body');
    var pr = pv.getBoundingClientRect();
    var tr = card ? card.getBoundingClientRect() : null;

    busy = true;
    document.body.classList.add('zoom-playing');

    pv.style.transition = 'none';
    pv.style.transform = 'none';
    pv.style.opacity = '1';
    pv.style.clipPath = 'inset(0px 0px 0px 0px round 0px)';
    var shell = makeShell(pv);
    shell.style.transition = 'none';
    shell.style.opacity = '0';
    shell.style.borderRadius = '0px';

    if (card && tr) {
      card.style.transition = 'none';
      card.style.transform = '';
      card.style.transformOrigin = '0 0';
      card.style.transform = 'rotateY(0deg) rotateX(0deg)';
    }
    void pv.offsetWidth;

    raf(function () {
      pv.style.transition = 'clip-path ' + DUR + 'ms ' + EASE;
      if (card && tr && cr && cr.width > 0) card.style.transition = 'transform ' + DUR + 'ms ' + EASE;
      raf(function () {
      pv.style.clipPath = insetFor(mr, pr);

      shell.style.transition = 'border-radius ' + DUR + 'ms ' + EASE + ', opacity 260ms ease 60ms';
      shell.style.borderRadius = '24px';
      shell.style.opacity = '1';

      if (card && tr && cr && cr.width > 0) {
        flipTo(card, cr, tr);
      }
      if (body) {
        body.style.transition = 'opacity 200ms ease';
        body.style.opacity = '0';
      }

      setTimeout(function () {
        /* 先把播放器压成不可见再切视图，避免清 clip 时闪一帧全屏 */
        pv.style.transition = 'none';
        pv.style.opacity = '0';
        raw(target || 'lib');

        /* mini 立刻落到最终位置，不要它从下方再滑一次 */
        mini.style.transition = 'none';
        mini.classList.add('show');
        void mini.offsetWidth;
        setTimeout(function () { mini.style.transition = ''; }, 30);

        clearStyles();
      }, DUR);
      });
    });
    return true;
  }

  /* =========================================================
     通用二级页转场：卡片 / 列表行 → 整页（detail / artist / 设置 / 关于 / 开发者）
     与播放器同一套思路：裁可见区域（clip-path），不缩放内容，
     所以是从被点的那个方块"长成"整页，文字不会被拉糊。
     ========================================================= */
  var SRC_SEL = '.card, .my-tool-row, .a-album-card, .a-mv-card';
  var srcEl = null, srcRect = null, srcRadius = 18, lastSrc = null;

  function captureFrom(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var el = t.closest(SRC_SEL);
    if (!el) return;
    var r = el.getBoundingClientRect();
    if (r.width < 12 || r.height < 12) return;
    var rad = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 18;
    srcEl = el;
    srcRect = { left: r.left, top: r.top, width: r.width, height: r.height };
    srcRadius = Math.min(rad, 28);
  }
  if (document.addEventListener) document.addEventListener('pointerdown', captureFrom, true);

  /* 起点：本次点击的方块；没有就用上一次（返回时复用） */
  function snapSource(useLast) {
    if (srcRect) {
      var s0 = { left: srcRect.left, top: srcRect.top, width: srcRect.width, height: srcRect.height, radius: srcRadius, el: srcEl };
      return s0;
    }
    if (!useLast || !lastSrc) return null;
    /* 列表可能滚动过：优先用元素当前真实位置 */
    var el = lastSrc.el;
    if (el && el.isConnected) {
      var r = el.getBoundingClientRect();
      if (r.width > 12 && r.height > 12 && r.bottom > 0 && r.top < window.innerHeight) {
        return { left: r.left, top: r.top, width: r.width, height: r.height, radius: lastSrc.radius, el: el };
      }
    }
    return { left: lastSrc.left, top: lastSrc.top, width: lastSrc.width, height: lastSrc.height, radius: lastSrc.radius, el: el };
  }

  function pickFade(el, sel) {
    var out = [];
    (sel || []).forEach(function (q) {
      var n = el.querySelector(q);
      if (n) out.push(n);
    });
    return out;
  }

  function killShells(el) {
    var shells = el.querySelectorAll('.zoom-shell');
    for (var i = 0; i < shells.length; i++) shells[i].remove();
  }

  function releasePanel(el, fade, after) {
    /* WAAPI 的 fill:forwards 会一直挂着，不清掉下次动画会和它叠在一起 */
    try {
      el.getAnimations().forEach(function (a) { a.cancel(); });
      (fade || []).forEach(function (n) { n.getAnimations().forEach(function (a) { a.cancel(); }); });
    } catch (e) { }
    el.style.transition = '';
    el.style.clipPath = '';
    el.style.transform = '';
    el.style.opacity = '';
    el.style.visibility = '';
    killShells(el);
    (fade || []).forEach(function (n) {
      n.style.transition = '';
      n.style.opacity = '';
      n.style.transform = '';
    });
    busy = false;
    document.body.classList.remove('zoom-playing');
    try { window.dispatchEvent(new Event('zoom-done')); } catch (e) { }
    if (typeof after === 'function') { try { after(); } catch (e) { } }
  }

  /* ---------- 卡片 → 二级页：三层共享元素 ----------
     底板（卡片那块面）放大成整屏，封面单独飞到页面封面位，标题/歌手
     飞到页面标题位；三层同一时长同一缓动，落点后真页面接管。
     这才是 iOS / Apple Music 的镜头：不是一张图放大当背景，
     而是每一块各自走到它在新页面里的位置。 */
  function hiRes(url) {
    return url ? url.replace(/([?&])param=\d+y\d+/, '$1param=800y800') : '';
  }

  /* 底板只要一团糊掉的氛围色：直接拿 100×100 的缩略图放大，
     浏览器缩样本就自带模糊，比 filter:blur() 在大图层上每帧重算便宜得多 */
  function lowRes(url) {
    return url ? url.replace(/([?&])param=\d+y\d+/, '$1param=40y40') : '';
  }

  /* 转场只覆盖内容区，不压住侧边栏：否则动画结束那一刻侧边栏会"跳"出来 */
  var _ox = 0;
  function stageOffsetX() {
    var sb = document.querySelector('.sidebar');
    if (!sb || sb.offsetParent === null) return 0;
    var r = sb.getBoundingClientRect();
    if (r.width < 40 || r.left > 1 || r.height < window.innerHeight * 0.5) return 0;
    return Math.round(r.right);
  }

  function radiusOf(n) {
    if (!n) return 0;
    var v = getComputedStyle(n).borderTopLeftRadius || '0px';
    if (v.indexOf('%') >= 0) return -1;   /* 圆形头像等，不参与几何飞行 */
    return parseFloat(v) || 0;
  }

  function cardParts(cardEl, viewEl) {
    if (!cardEl || !cardEl.isConnected || !viewEl) return null;
    var cr = cardEl.getBoundingClientRect();
    if (cr.width < 12 || cr.height < 12) return null;
    var cardRad = radiusOf(cardEl);
    if (cardRad < 0) cardRad = 16;

    var img = cardEl.querySelector('.card-cover img');
    var titleEl = cardEl.querySelector('.card-title');
    var artistEl = cardEl.querySelector('.card-artist');

    var tgtCover = viewEl.querySelector('#detailCover') || viewEl.querySelector('.detail-cover');
    if (!tgtCover) return null;
    var tr = tgtCover.getBoundingClientRect();
    if (tr.width < 24 || tr.height < 24) return null;
    /* 圆角在 .detail-cover-wrap 上（img 自己是被父级裁的），读 img 会得到 0 */
    var tkgWrap = tgtCover.closest('.detail-cover-wrap') || tgtCover;
    var twr = tkgWrap.getBoundingClientRect();
    if (twr.width >= 24) tr = twr;
    var tRad = radiusOf(tkgWrap);
    if (tRad < 0) return null;

    var nameEl = viewEl.querySelector('#detailName');
    /* 卡片上的「歌单 · 1.2万播放」对应页面里的 desc，不是 sub（sub 是「536 首歌曲」） */
    var subEl = viewEl.querySelector('#detailDesc') || viewEl.querySelector('#detailSub');

    return {
      card: cardEl,
      cardRect: cr,
      cardRad: cardRad,
      coverRect: img ? img.getBoundingClientRect() : cr,
      url: hiRes(img ? (img.currentSrc || img.src) : ''),
      title: titleEl ? { rect: titleEl.getBoundingClientRect(), text: titleEl.textContent, cs: getComputedStyle(titleEl) } : null,
      artist: artistEl ? { rect: artistEl.getBoundingClientRect(), text: artistEl.textContent, cs: getComputedStyle(artistEl) } : null,
      tgt: {
        cover: tr,
        rad: tRad,
        name: nameEl ? nameEl.getBoundingClientRect() : null,
        nameCs: nameEl ? getComputedStyle(nameEl) : null,
        sub: subEl ? subEl.getBoundingClientRect() : null,
        subCs: subEl ? getComputedStyle(subEl) : null
      }
    };
  }

  /* 落点元素：页面自己的封面与标题。飞行期间必须隐身，
     否则快照飞过去会和它们叠成双层重影；落位那一帧再瞬时显形。 */
  function landingNodes(viewEl) {
    var out = [];
    var cov = viewEl.querySelector('#detailCover') || viewEl.querySelector('.detail-cover');
    if (cov) out.push(cov.closest('.detail-cover-wrap') || cov);
    ['#detailName', '#detailDesc', '#detailSub'].forEach(function (q) {
      var n = viewEl.querySelector(q);
      if (n) out.push(n);
    });
    return out;
  }

  /* 页面入场动画（.detail-header 的 translateY 之类）会让刚打开时的
     几何量偏一段，读落点之前先压平，读完/落定再还原 */
  function flattenEntry(viewEl) {
    var list = viewEl.querySelectorAll('.detail-header, .artist-page');
    var saved = [];
    for (var i = 0; i < list.length; i++) {
      var n = list[i];
      saved.push({ n: n, t: n.style.transition, o: n.style.opacity, tr: n.style.transform });
      n.style.transition = 'none';
      n.style.opacity = '1';
      n.style.transform = 'none';
    }
    return saved;
  }

  function restoreEntry(saved) {
    for (var i = 0; i < saved.length; i++) {
      saved[i].n.style.transition = saved[i].t;
      saved[i].n.style.opacity = saved[i].o;
      saved[i].n.style.transform = saved[i].tr;
    }
  }

  function box(n, r) {
    n.style.left = (r.left - _ox) + 'px';
    n.style.top = r.top + 'px';
    n.style.width = r.width + 'px';
    n.style.height = r.height + 'px';
  }

  /* 从 from 矩形铺到 to 矩形：等比取大边，中心对齐（transform-origin 是 50% 50%） */
  function moveTo(from, to) {
    var s = Math.max(to.width / from.width, to.height / from.height);
    var dx = (to.left + to.width / 2) - (from.left + from.width / 2);
    var dy = (to.top + to.height / 2) - (from.top + from.height / 2);
    return { css: 'translate(' + dx.toFixed(2) + 'px,' + dy.toFixed(2) + 'px) scale(' + s.toFixed(4) + ')', s: s };
  }

  /* 文字层：按目标字号渲染，起点用字号比缩放，这样放大过程里字一直锐利 */
  function textLayer(src, tgtRect, cs) {
    if (!src || !tgtRect || !cs) return null;
    var fs = parseFloat(cs.fontSize) || 28;
    var sfs = parseFloat(src.cs.fontSize) || 13;
    var k = Math.max(0.05, Math.min(3, sfs / fs));
    var n = document.createElement('div');
    n.className = 'zs-txt';
    n.textContent = src.text;
    n.style.fontSize = fs + 'px';
    n.style.fontWeight = cs.fontWeight;
    n.style.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing;
    n.style.lineHeight = cs.lineHeight;
    n.style.color = cs.color;
    n.style.left = (src.rect.left - _ox) + 'px';
    n.style.top = src.rect.top + 'px';
    n.style.transform = 'scale(' + k.toFixed(4) + ')';
    n._k = k;
    return n;
  }

  /* 打开：底板铺满 + 封面飞位 + 标题飞位，页面随之浮出 */
  function openZoom(el, opts) {
    opts = opts || {};
    if (!el) return false;
    var s = snapSource(false);
    if (!s) return false;
    if (!ready()) return false;

    srcEl = null; srcRect = null;
    lastSrc = s;
    busy = true;
    document.body.classList.add('zoom-playing');

    el.style.transition = 'none';
    el.style.opacity = '0';
    /* 只改 opacity、不做 transform：整页不升成大合成层，opacity 由浏览器自己决定是否提升 */
    el.style.willChange = 'opacity';
    el.style.clipPath = '';
    el.style.visibility = 'visible';

    /* 整块先按住：只给具体元素写 inline opacity，遇到带 animation 的父级会被盖掉，
       加个类用 !important 兜住，飞行中页面的封面/标题/正文一定不露头 */
    el.classList.add('zoom-arming');

    var fade = pickFade(el, opts.fade);
    fade.forEach(function (n) { n.style.transition = 'none'; n.style.opacity = '0'; });
    var land = landingNodes(el);
    land.forEach(function (n) { n.style.transition = 'none'; n.style.opacity = '0'; });

    if (typeof opts.prepare === 'function') opts.prepare();

    var entry = flattenEntry(el);
    var p = cardParts(s.el, el);
    var dur = opts.dur || DUR;

    /* 起点是行（设置/关于）或卡片已滚出视口：不飞几何，只是淡入 */
    if (!p || p.cardRect.bottom < 0 || p.cardRect.top > window.innerHeight) {
      void el.offsetWidth;
      raf(function () {
        el.style.transition = 'opacity 280ms ease, transform 320ms ' + EASE;
        el.style.opacity = '1';
        fade.forEach(function (n) { n.style.transition = 'opacity 240ms ease 120ms'; n.style.opacity = '1'; });
        land.forEach(function (n) { n.style.transition = 'opacity 240ms ease 120ms'; n.style.opacity = '1'; });
        setTimeout(function () {
          el.classList.remove('zoom-arming');
          releasePanel(el, fade, opts.after);
          land.forEach(function (n) { n.style.opacity = ''; n.style.transition = ''; });
          restoreEntry(entry);
        }, 420);
      });
      return true;
    }

    var vw = window.innerWidth, vh = window.innerHeight;
    var vp = { left: 0, top: 0, width: vw, height: vh };

    _ox = stageOffsetX();
    var stage = document.createElement('div');
    stage.className = 'zoom-stage';
    stage.style.left = _ox + 'px';

    var plate = document.createElement('div');
    plate.className = 'zs-plate';
    box(plate, p.cardRect);
    plate.style.borderRadius = p.cardRad + 'px';
    var pbg = document.createElement('div');
    pbg.className = 'zs-plate-bg';
    if (p.url) pbg.style.backgroundImage = 'linear-gradient(rgba(6,6,9,.62),rgba(6,6,9,.62)), url("' + lowRes(p.url) + '")';
    plate.appendChild(pbg);

    var cover = document.createElement('div');
    cover.className = 'zs-cover grad-on';
    box(cover, p.coverRect);
    cover.style.borderRadius = p.cardRad + 'px';
    if (p.url) cover.style.backgroundImage = 'url("' + p.url + '")';

    var title = textLayer(p.title, p.tgt.name, p.tgt.nameCs);
    var artist = textLayer(p.artist, p.tgt.sub, p.tgt.subCs);

    stage.appendChild(plate);
    stage.appendChild(cover);
    if (title) stage.appendChild(title);
    if (artist) stage.appendChild(artist);
    document.body.appendChild(stage);
    p.card.style.visibility = 'hidden';

    /* 用 Web Animations 而不是 CSS transition：
       这些层是当帧新建的，起点样式还没被渲染过一次，transition 经常直接跳到终点（"闪一下"）；
       WAAPI 显式给出 from/to，不依赖上一帧，跑在合成器上，主线程再忙也不会掉帧。 */
    var mv = moveTo(p.cardRect, vp);
    var cvm = moveTo(p.coverRect, p.tgt.cover);
    var T = { duration: dur, easing: EASE, fill: 'forwards' };

    plate.animate([
      { transform: 'none', opacity: 1 },
      { transform: mv.css, opacity: 0 }
    ], { duration: Math.round(dur * 1.06), easing: EASE, fill: 'forwards' });
    plate.style.borderRadius = '0px';

    cover.animate([
      { transform: 'none', borderRadius: p.cardRad + 'px' },
      { transform: cvm.css, borderRadius: (p.tgt.rad / cvm.s).toFixed(2) + 'px' }
    ], Object.assign({}, T, { easing: EASE }));

    if (title) {
      title.animate([
        { transform: 'scale(' + title._k.toFixed(4) + ')' },
        { transform: 'translate(' + (p.tgt.name.left - p.title.rect.left).toFixed(2) + 'px,'
          + (p.tgt.name.top - p.title.rect.top).toFixed(2) + 'px) scale(1)' }
      ], T);
    }
    if (artist) {
      artist.animate([
        { transform: 'scale(' + artist._k.toFixed(4) + ')' },
        { transform: 'translate(' + (p.tgt.sub.left - p.artist.rect.left).toFixed(2) + 'px,'
          + (p.tgt.sub.top - p.artist.rect.top).toFixed(2) + 'px) scale(1)' }
      ], T);
    }

    /* 页面自己在后半段浮出：前半段完全靠快照，交接处两边同色，不跳 */
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: Math.round(dur * 0.2), easing: 'linear', fill: 'forwards' });
    fade.forEach(function (n) {
      n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: Math.round(dur * 0.55), easing: 'linear', fill: 'forwards' });
    });

    if (cover._gradTimer) clearTimeout(cover._gradTimer);
    cover._gradTimer = setTimeout(function () { cover.classList.remove('grad-on'); }, Math.round(dur * 0.18));

    setTimeout(function () {
      el.classList.remove('zoom-arming');
      land.forEach(function (n) { n.style.transition = 'none'; n.style.opacity = '1'; });
      stage.remove();
      p.card.style.visibility = '';
      releasePanel(el, fade, opts.after);
      land.forEach(function (n) { n.style.opacity = ''; n.style.transition = ''; });
      restoreEntry(entry);
    }, dur + 40);
    return true;
  }

  /* 关闭：下层页面先摆出来，封面与文字再飞回卡片原位 */
  function closeZoom(el, opts) {
    opts = opts || {};
    if (!el) return false;
    if (!clipSupported() || reduced()) return false;
    if (!el.classList.contains('on')) return false;
    var s = snapSource(true);
    if (!s) return false;

    var p = cardParts(s.el, el);
    if (!p) return false;
    if (p.cardRect.bottom < -40 || p.cardRect.top > window.innerHeight + 40) return false;

    busy = true;
    document.body.classList.add('zoom-playing');

    var fade = pickFade(el, opts.fade);
    var land = [];
    /* 退场比进场短：进场 460ms，回缩 340ms；曲线换成两端平滑的，
       否则从铺满缩回小方块时最后 100ms 会拖得很明显 */
    var dur = opts.dur || Math.round(DUR * 0.74);
    var ease = opts.ease || EASE_OUT;

    el.style.transition = 'none';
    el.style.willChange = 'opacity';
    el.style.opacity = '1';

    raf(function () {
      _ox = stageOffsetX();
      var stage = document.createElement('div');
      stage.className = 'zoom-stage';
      stage.style.left = _ox + 'px';

      var cover = document.createElement('div');
      cover.className = 'zs-cover';
      box(cover, p.tgt.cover);
      cover.style.borderRadius = p.tgt.rad + 'px';
      if (p.url) cover.style.backgroundImage = 'url("' + p.url + '")';
      stage.appendChild(cover);

      var title = textLayer(p.title, p.tgt.name, p.tgt.nameCs);
      if (title) {
        title.style.left = (p.tgt.name.left - _ox) + 'px';
        title.style.top = p.tgt.name.top + 'px';
        title.style.transform = 'none';
        stage.appendChild(title);
      }
      var artist = textLayer(p.artist, p.tgt.sub, p.tgt.subCs);
      if (artist) {
        artist.style.left = (p.tgt.sub.left - _ox) + 'px';
        artist.style.top = p.tgt.sub.top + 'px';
        artist.style.transform = 'none';
        stage.appendChild(artist);
      }
      document.body.appendChild(stage);

      /* 快照已经在页面上、与详情页逐像素重合，这时才把详情页抽走、把列表推上来：
         类似"双重缓冲"，中间不存在只有背景的一帧 */
      el.style.transition = 'none';
      el.style.opacity = '0';
      var libEl = document.getElementById('libView');
      if (libEl) libEl.style.transition = 'none';
      if (typeof opts.finalize === 'function') {
        try { opts.finalize(); } catch (e) { }
        opts.finalize = null;
      }
      if (libEl) { void libEl.offsetWidth; libEl.style.transition = ''; }

      /* 反向也是 WAAPI：起点是页面封面、终点是卡片封面，文字同时往回缩并淡出 */
      var cm = moveTo(p.tgt.cover, p.coverRect);
      var T = { duration: dur, easing: ease, fill: 'forwards' };

      cover.animate([
        { transform: 'none', borderRadius: p.tgt.rad + 'px', opacity: 1 },
        { transform: cm.css, borderRadius: (p.cardRad / cm.s).toFixed(2) + 'px', opacity: 1 }
      ], T);
      cover.classList.add('grad-on');

      if (title) {
        title.animate([
          { transform: 'none', opacity: 1 },
          { transform: 'translate(' + (p.title.rect.left - p.tgt.name.left).toFixed(2) + 'px,'
            + (p.title.rect.top - p.tgt.name.top).toFixed(2) + 'px) scale(' + title._k.toFixed(4) + ')', opacity: 0 }
        ], T);
      }
      if (artist) {
        artist.animate([
          { transform: 'none', opacity: 1 },
          { transform: 'translate(' + (p.artist.rect.left - p.tgt.sub.left).toFixed(2) + 'px,'
            + (p.artist.rect.top - p.tgt.sub.top).toFixed(2) + 'px) scale(' + artist._k.toFixed(4) + ')', opacity: 0 }
        ], T);
      }

      /* 详情页让位：120ms 内退干净，剩下的时间只有快照在飞，下面是已经摆好的列表 */
      el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: 'linear', fill: 'forwards' });
      fade.forEach(function (n) {
        n.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 100, easing: 'linear', fill: 'forwards' });
      });

      setTimeout(function () {
        stage.remove();
        el.style.transition = 'none';
        el.style.opacity = '0';
        el.style.transform = '';
        el.style.willChange = '';
        var libR = document.getElementById('libView');
        if (libR) libR.style.transition = '';
        releasePanel(el, fade, opts.after);
        land.forEach(function (n) { n.style.opacity = ''; n.style.transition = ''; });
      }, dur + 30);
    });
    return true;
  }

  /* opts: { prepare:fn, fade:[selector], radius, dur, after:fn } */
  function openPanel(el, opts) {
    opts = opts || {};
    if (!el) return false;
    var s = snapSource(false);
    if (!s) return false;
    if (!ready()) return false;
    if (!clipSupported()) return false;

    srcEl = null; srcRect = null;
    lastSrc = s;
    busy = true;
    document.body.classList.add('zoom-playing');

    /* 先摆成一个"藏着"的状态，prepare 里加 .on 也不会闪 */
    el.style.transition = 'none';
    el.style.transform = 'none';
    el.style.opacity = '0';
    el.style.visibility = 'visible';

    var fade = pickFade(el, opts.fade);
    fade.forEach(function (n) { n.style.transition = 'none'; n.style.opacity = '0'; });

    if (typeof opts.prepare === 'function') opts.prepare();

    var tr = el.getBoundingClientRect();

    var radius = opts.radius != null ? opts.radius : s.radius;
    el.style.opacity = '1';
    el.style.clipPath = insetFromRect(s, tr, radius);

    var shell = makeShell(el);
    shell.style.transition = 'none';
    shell.style.opacity = '1';
    shell.style.borderRadius = radius + 'px';

    void el.offsetWidth;

    var dur = opts.dur || DUR;
    raf(function () {
      el.style.transition = 'clip-path ' + dur + 'ms ' + EASE;
      raf(function () {
        el.style.clipPath = 'inset(0px 0px 0px 0px round 0px)';

        shell.style.transition = 'border-radius ' + dur + 'ms ' + EASE + ', opacity 280ms ease 150ms';
        shell.style.borderRadius = '0px';
        shell.style.opacity = '0';

        fade.forEach(function (n) {
          n.style.transition = 'opacity 240ms ease ' + (opts.fadeDelay || 130) + 'ms';
          n.style.opacity = '1';
        });

        setTimeout(function () { releasePanel(el, fade, opts.after); }, dur + 80);
      });
    });
    return true;
  }

  /* opts: { finalize:fn, fade:[selector], hide:'hidden'|'', dur } */
  function closePanel(el, opts) {
    opts = opts || {};
    if (!el) return false;
    if (el.style.display === 'none') return false;
    if (!clipSupported() || reduced()) return false;
    var live = (el.classList.contains('on')) || el.style.visibility === 'visible';
    if (!live) return false;

    var s = snapSource(true);
    if (!s) return false;

    busy = true;
    document.body.classList.add('zoom-playing');

    el.style.transition = 'none';
    el.style.transform = 'none';
    el.style.opacity = '1';
    el.style.visibility = 'visible';
    el.style.clipPath = 'inset(0px 0px 0px 0px round 0px)';

    var fade = pickFade(el, opts.fade);
    fade.forEach(function (n) { n.style.transition = 'opacity 200ms ease'; n.style.opacity = '0'; });

    var shell = makeShell(el);
    shell.style.transition = 'none';
    shell.style.opacity = '0';
    shell.style.borderRadius = '0px';

    void el.offsetWidth;

    var dur = opts.dur || DUR;
    raf(function () {
      el.style.transition = 'clip-path ' + dur + 'ms ' + EASE;
      raf(function () {
        var tr = el.getBoundingClientRect();
        el.style.clipPath = insetFromRect(s, tr, s.radius);

        shell.style.transition = 'border-radius ' + dur + 'ms ' + EASE + ', opacity 240ms ease 90ms';
        shell.style.borderRadius = s.radius + 'px';
        shell.style.opacity = '1';

        setTimeout(function () {
          /* 先压成不可见再切状态，避免清 clip 时闪一帧全屏 */
          el.style.transition = 'none';
          el.style.opacity = '0';
          if (opts.hide === 'hidden') el.style.visibility = 'hidden';
          if (typeof opts.finalize === 'function') opts.finalize();
          releasePanel(el, fade, opts.after);
        }, dur);
      });
    });
    return true;
  }

  return { open: open, close: close, canAnimate: ready, openPanel: openPanel, closePanel: closePanel, openZoom: openZoom, closeZoom: closeZoom, capture: captureFrom };
})();
