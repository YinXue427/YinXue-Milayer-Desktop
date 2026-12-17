/* ============================================================
   新手引导 + 开场动画 + 重置播放器
   ============================================================ */
(function () {

  var TOUR_KEY = 'onboarded';

  /* ---------- 引导步骤 ---------- */
  var STEPS = [
    {
      target: null,
      kicker: '欢迎',
      icon: '<svg viewBox="0 0 24 24"><path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.6"/><circle cx="16.5" cy="16" r="2.6"/></svg>',
      title: '欢迎来到 YinXue Milayer',
      desc: '本地曲库、网易云与 QQ 音乐，一个播放器就够了。先花一分钟，把它调成你喜欢的样子。'
    },
    {
      target: null,
      kicker: '歌词',
      icon: '<svg viewBox="0 0 24 24"><path d="M4 7h16"/><path d="M4 12h11"/><path d="M4 17h14"/></svg>',
      title: '选一种歌词动效',
      desc: '之后在设置里随时能改。',
      extra: 'lyric'
    },
    {
      target: null,
      kicker: '账号',
      icon: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M8 12h8M12 9v6"/></svg>',
      title: '登录网易云音乐',
      desc: '扫码同步歌单、每日推荐和喜欢的歌曲。也可以先跳过，之后在「我的」里登录。',
      extra: 'login'
    },
    {
      target: null,
      kicker: '外观',
      icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.4"/><path d="M12 3.6v16.8"/></svg>',
      title: '调一下质感',
      desc: '换主题色，或调整毛玻璃的模糊程度。',
      extra: 'look'
    },
    {
      target: ['#toplistGrid', '#homeGridList', '.grid-list'],
      kicker: '主界面',
      icon: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></svg>',
      title: '主页与导航',
      desc: '官方榜单和推荐歌单都在这里。左侧依次是主页、随心听、音乐库、搜索和我的。'
    },
    {
      target: ['.cover-card', '.p-left'],
      kicker: '播放',
      icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M10 8.4l6 3.6-6 3.6z"/></svg>',
      title: '播放页与歌词',
      desc: '左侧封面、右侧逐字歌词，底部是流动的声波进度条。离开播放页后，迷你播放器会接着放。',
      descAlt: '开播后左侧是封面，右侧是逐字歌词；底部始终保留迷你播放器。先点一首歌就能看到。'
    },
    {
      target: null,
      kicker: '快捷键',
      icon: '<svg viewBox="0 0 24 24"><rect x="2" y="6" width="20" height="12" rx="3"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/></svg>',
      title: '几个快捷键',
      desc: '空格 播放 / 暂停 · ← → 快退 / 快进 5 秒 · ↑ ↓ 音量 · Esc 关闭弹窗。'
    }
  ];

  if (typeof isQqSource === 'function' && isQqSource()) {
    STEPS[2].title = '登录 QQ 音乐';
    STEPS[2].desc = '扫码同步歌单、每日推荐和喜欢的歌曲。也可以先跳过，之后在「我的」里登录。';
  }

  var idx = 0, host = null, spot = null, card = null;

  /* 元素是否真的画在屏幕上：只看自身的 display/opacity 不够，
     播放页的 .p-right 在首页是「display:block 但祖先被隐藏」，
     会被误判成可见，高亮框就套在一片空白上。checkVisibility 能沿祖先链判断。 */
  function reallyVisible(n) {
    if (typeof n.checkVisibility === 'function') {
      try { return n.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }); } catch (e) {}
    }
    var el = n;
    while (el && el !== document.documentElement) {
      var cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < .05) return false;
      el = el.parentElement;
    }
    return true;
  }

  function pickVisible(selectors) {
    if (!selectors) return null;
    for (var i = 0; i < selectors.length; i++) {
      var sel = selectors[i];
      var nodes = document.querySelectorAll(sel);
      for (var j = 0; j < nodes.length; j++) {
        var n = nodes[j];
        var r = n.getBoundingClientRect();
        if (r.width > 4 && r.height > 4 && r.bottom > 0 && r.top < window.innerHeight && reallyVisible(n)) {
          return n;
        }
      }
    }
    return null;
  }

  function placeSpot(el, r) {
    if (!el) {
      spot.style.boxShadow = 'none';
      return;
    }
    var vw = window.innerWidth, vh = window.innerHeight;
    r = r || el.getBoundingClientRect();
    var pad = 8;
    var x = Math.max(0, r.left - pad), y = Math.max(0, r.top - pad);
    var w = Math.min(vw - x, r.width + pad * 2), h = Math.min(vh - y, r.height + pad * 2);
    spot.style.left = x + 'px'; spot.style.top = y + 'px';
    spot.style.width = w + 'px'; spot.style.height = h + 'px';
    spot.style.borderRadius = '22px';
    spot.style.boxShadow = '0 0 0 9999px rgba(4,5,9,.80), 0 0 0 1px rgba(255,255,255,.22) inset';
    spot.style.background = 'transparent';
  }

  /* ---------- 引导里的配置块 ---------- */
  function renderExtra(st) {
    var box = document.getElementById('tourExtra');
    if (!box) return;
    if (typeof stopQrPolling === 'function') stopQrPolling();  /* 离开登录步骤就别再轮询了 */
    box.className = 'tour-extra' + (st.extra ? ' on' : '');
    box.innerHTML = '';
    card.classList.toggle('tall', !!st.extra);
    if (st.extra === 'lyric') buildLyricOpts(box);
    else if (st.extra === 'login') buildLoginBox(box);
    else if (st.extra === 'look') buildLookOpts(box);
  }

  function buildLyricOpts(box) {
    var cur = (window.LyricEngine && LyricEngine.get) ? LyricEngine.get() : 'amll';
    var flat = !Store.get('toggle3D', true);
    var pick = cur === 'classic' ? 'classic' : (flat ? 'amll-flat' : 'amll');
    var items = [
      ['amll', '弹簧逐字', '逐字擦除 · 3D 透视'],
      ['amll-flat', '逐字 · 平视', '逐字擦除 · 无倾斜'],
      ['classic', '经典滚动', '整行切换 · 更轻']
    ];
    var html = '<div class="tour-opts">';
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var ic = it[0] === 'classic'
        ? '<svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h12M4 17h16"/></svg>'
        : '<svg viewBox="0 0 24 24"><path d="M4 7h9M4 12h16M4 17h11"/></svg>';
      html += '<div class="tour-opt' + (it[0] === pick ? ' on' : '') + '" data-lyr="' + it[0] + '">'
            + '<div class="tour-opt-ic">' + ic + '</div>'
            + '<div><b>' + it[1] + '</b><small>' + it[2] + '</small></div></div>';
    }
    html += '</div>';
    box.innerHTML = html;

    var opts = box.querySelectorAll('.tour-opt');
    for (var k = 0; k < opts.length; k++) {
      (function (n) {
        n.addEventListener('click', function () {
          var v = n.dataset.lyr;
          if (v === 'classic') {
            if (window.LyricEngine && LyricEngine.set) LyricEngine.set('classic');
            Store.set('toggle3D', true); document.body.classList.remove('no-3d');
          } else if (v === 'amll-flat') {
            if (window.LyricEngine && LyricEngine.set) LyricEngine.set('amll');
            Store.set('toggle3D', false); document.body.classList.add('no-3d');
          } else {
            if (window.LyricEngine && LyricEngine.set) LyricEngine.set('amll');
            Store.set('toggle3D', true); document.body.classList.remove('no-3d');
          }
          for (var m = 0; m < opts.length; m++) opts[m].classList.toggle('on', opts[m] === n);
        });
      })(opts[k]);
    }
  }

  function buildLoginBox(box) {
    var qq = typeof isQqSource === 'function' && isQqSource();
    box.innerHTML = '<div class="tour-login">'
      + '<div class="qr-box">'
      +   '<div class="qr-img"><span class="qr-hint">正在获取…</span></div>'
      +   '<div class="qr-status"></div>'
      +   '<button class="qr-refresh">刷新二维码</button>'
      + '</div>'
      + '<div class="qr-tip"><b>登录后自动同步</b>歌单、每日推荐和喜欢的歌曲。<br>也可以稍后再登，在「我的」里随时扫码。</div>'
      + '</div>';
    var scope = box.querySelector('.tour-login');
    var rf = box.querySelector('.qr-refresh');
    if (rf) rf.addEventListener('click', function () { startQrLogin(scope); });
    if (typeof startQrLogin === 'function') startQrLogin(scope);
  }

  function buildLookOpts(box) {
    var acc = Store.get('accent', '#ffffff');
    var blur = +Store.get('blur', 50);
    var colors = ['#ffffff', '#9fb4cf', '#a9c4b1', '#bcaecf', '#d3a3a3', '#e0c2a8'];
    var html = '<div class="tour-look"><div class="tour-row"><label>主题色</label><div class="tour-swatches">';
    for (var i = 0; i < colors.length; i++) {
      html += '<i class="tour-sw' + (colors[i].toLowerCase() === String(acc).toLowerCase() ? ' on' : '')
            + '" data-c="' + colors[i] + '" style="background:' + colors[i] + '"></i>';
    }
    html += '</div></div><div class="tour-row"><label>背景模糊</label><div class="tour-seg">';
    var segs = [[20, '低'], [50, '中'], [80, '高']];
    for (var j = 0; j < segs.length; j++) {
      html += '<button class="tour-seg-btn' + (Math.abs(blur - segs[j][0]) < 12 ? ' on' : '') + '" data-b="' + segs[j][0] + '">' + segs[j][1] + '</button>';
    }
    html += '</div></div></div>';
    box.innerHTML = html;

    var sws = box.querySelectorAll('.tour-sw');
    for (var a = 0; a < sws.length; a++) {
      (function (n) {
        n.addEventListener('click', function () {
          document.documentElement.style.setProperty('--accent', n.dataset.c);
          Store.set('accent', n.dataset.c);
          for (var m = 0; m < sws.length; m++) sws[m].classList.toggle('on', sws[m] === n);
        });
      })(sws[a]);
    }
    var bs = box.querySelectorAll('.tour-seg-btn');
    for (var b = 0; b < bs.length; b++) {
      (function (n) {
        n.addEventListener('click', function () {
          document.documentElement.style.setProperty('--bg-blur', n.dataset.b + 'px');
          Store.set('blur', n.dataset.b);
          for (var m = 0; m < bs.length; m++) bs[m].classList.toggle('on', bs[m] === n);
        });
      })(bs[b]);
    }
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function render() {
    var st = STEPS[idx];
    if (!document.getElementById('tourStep')) return; /* 引导层已被移除，避免空引用报错 */
    document.getElementById('tourStep').textContent = pad2(idx + 1) + ' / ' + pad2(STEPS.length);
    var kicker = document.getElementById('tourKicker');
    if (kicker) kicker.textContent = st.kicker || '';
    document.getElementById('tourIcon').innerHTML = st.icon;
    document.getElementById('tourTitle').textContent = st.title;
    var el = pickVisible(st.target);
    var rect = el ? el.getBoundingClientRect() : null;
    /* 这一步本想指向播放页歌词区，但当前不在播放页（回退到了推荐卡）时，
       文案要换成「先点一首歌」，否则用户看到高亮的是卡片却读「右半屏是歌词」 */
    var onLyricPane = !!(el && el.closest && el.closest('.p-right'));
    document.getElementById('tourDesc').textContent = (st.descAlt && !onLyricPane) ? st.descAlt : st.desc;
    renderExtra(st);

    var nextLabel = document.getElementById('tourNextLabel');
    var nextText = idx === 0 ? '开始设置' : (idx === STEPS.length - 1 ? '开始使用' : '下一步');
    if (nextLabel) nextLabel.textContent = nextText;
    else document.getElementById('tourNext').textContent = nextText;
    var pv = document.getElementById('tourPrev');
    if (pv) pv.classList.toggle('hide', idx === 0);

    /* 换步时让图标 / 标题 / 描述重播一次淡入上浮动画（先摘掉再强制重排） */
    card.classList.remove('switching');
    void card.offsetWidth;
    card.classList.add('switching');

    var dots = document.getElementById('tourDots');
    dots.innerHTML = '';
    for (var i = 0; i < STEPS.length; i++) {
      var d = document.createElement('i');
      if (i < idx) d.className = 'done';
      else if (i === idx) d.className = 'on';
      dots.appendChild(d);
    }

    host.classList.toggle('spot-on', !!el);
    placeSpot(el, rect);

    if (!el) {
      /* 设置类步骤：卡片居中 */
      card.classList.add('center');
      card.style.top = ''; card.style.bottom = ''; card.style.left = ''; card.style.transform = '';
      return;
    }

    /* 功能导览步骤：贴着目标放，不挡住高亮区域 */
    card.classList.remove('center');
    var vw = window.innerWidth, vh = window.innerHeight;
    card.style.transform = 'translateX(-50%)';
    card.style.left = '50%';
    card.style.bottom = 'auto';
    var r = rect;
    /* 侧边栏这类贴左边的目标：卡片放到它右边，而不是跑到屏幕中间 */
    if (r.right < vw * 0.36 && r.right + 620 < vw) {
      card.style.transform = 'none';
      card.style.left = (r.right + 28) + 'px';
      card.style.top = Math.max(20, Math.min(vh - (card.offsetHeight || 320) - 20, r.top - 10)) + 'px';
    } else {
      var cardH = card.offsetHeight || 320;
      if (vh - r.bottom > cardH + 26) {
        card.style.top = (r.bottom + 20) + 'px';
      } else if (r.top > cardH + 26) {
        card.style.top = 'auto';
        card.style.bottom = (vh - r.top + 20) + 'px';
      } else {
        card.style.top = 'auto';
        card.style.bottom = '24px';
      }
    }
  }

  /* ---------- 开场动画 ---------- */
  function playIntro(done) {
    var el = document.getElementById('intro');
    if (!el) { if (done) done(); return; }

    el.style.display = '';
    el.setAttribute('aria-hidden', 'false');

    /* 首屏的内联脚本可能已经开播：接着算，不把动画从头再放一遍 */
    var already = el.classList.contains('play') && window.__introStart;
    if (!already) {
      el.classList.remove('out', 'play');
      void el.offsetWidth;
      el.classList.add('play');
      window.__introStart = performance.now();
    }

    var settled = false;
    function cleanup() {
      el.style.display = 'none';
      el.setAttribute('aria-hidden', 'true');
      el.classList.remove('play', 'out');
      document.removeEventListener('keydown', onKey);
      if (done) done();
    }
    function finish() {
      if (settled) return;
      settled = true;
      el.classList.add('out');
      setTimeout(cleanup, 560);
    }
    function onKey(e) {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); finish(); }
    }

    el.addEventListener('click', finish);
    document.addEventListener('keydown', onKey);
    /* 动画总长约 2.6s，留到 3s 再收尾，让最后一行字读得完；
       若内联脚本早已开播，按已播时长扣减 */
    var elapsed = already ? (performance.now() - window.__introStart) : 0;
    setTimeout(finish, Math.max(1100, 3000 - elapsed));
  }

  function open() {
    host = document.getElementById('tour');
    if (!host) return;
    spot = document.getElementById('tourSpot');
    card = document.getElementById('tourCard');
    if (!host || !spot || !card) return;
    idx = 0;
    document.body.classList.add('tour-open');
    host.classList.add('on');
    host.setAttribute('aria-hidden', 'false');
    render();
  }

  function close(markDone) {
    if (!host) return;
    host.classList.remove('on', 'spot-on');
    host.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('tour-open');
    if (markDone) Store.set(TOUR_KEY, true);
  }

  function next() {
    if (idx >= STEPS.length - 1) { close(true); return; }
    idx++;
    render();
  }

  function bind() {
    var pvBtn = document.getElementById('tourPrev');
  if (pvBtn) pvBtn.addEventListener('click', function () {
    if (idx > 0) { idx--; render(); }
  });
  var n = document.getElementById('tourNext');
    var s = document.getElementById('tourSkip');
    if (n) n.addEventListener('click', next);
    if (s) s.addEventListener('click', function () { close(true); });

    var replay = document.getElementById('btnReplayTour');
    if (replay) replay.addEventListener('click', function () {
      if (typeof closeMySubView === 'function') closeMySubView();
      playIntro(function () { open(); });
    });

    window.addEventListener('resize', function () {
      if (host && host.classList.contains('on')) render();
    });
    document.addEventListener('keydown', function (e) {
      if (!host || !host.classList.contains('on')) return;
      if (e.key === 'Escape') close(true);
      if (e.key === 'ArrowLeft') {
        if (idx > 0) { idx--; render(); }
      }
      if (e.key === 'ArrowRight' || e.key === 'Enter') {
        if (e.key === 'Enter' && e.target && (e.target.tagName === 'BUTTON' || e.target.tagName === 'INPUT')) return;
        next();
      }
    });

    /* 首次打开：先播开场动画，结束再进引导 */
    if (!Store.get(TOUR_KEY, false)) {
      playIntro(function () { open(); });
    }
  }

  /* ---------- 重置播放器 ---------- */
  function resetAll() {
    try { if (typeof audio !== 'undefined' && audio) { audio.pause(); audio.removeAttribute('src'); } } catch (e) {}
    try {
      var keys = [];
      for (var i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
      for (var k = 0; k < keys.length; k++) {
        var key = keys[k];
        if (key && key.indexOf('yin_') === 0) localStorage.removeItem(key);
      }
      sessionStorage.clear();
    } catch (e) {}
    /* 重新加载：storage 已空，首屏会重新弹引导 */
    location.replace(location.pathname + location.search);
  }

  function bindReset() {
    var btn = document.getElementById('btnResetAll');
    var mask = document.getElementById('resetMask');
    var cancel = document.getElementById('resetCancel');
    var ok = document.getElementById('resetConfirm');
    if (!btn || !mask) return;

    btn.addEventListener('click', function () { mask.classList.add('on'); });
    if (cancel) cancel.addEventListener('click', function () { mask.classList.remove('on'); });
    mask.addEventListener('click', function (e) { if (e.target === mask) mask.classList.remove('on'); });
    if (ok) ok.addEventListener('click', function () {
      ok.disabled = true;
      ok.textContent = '正在重置…';
      resetAll();
    });
  }

  function init() {
    bind();
    bindReset();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.PlayerTour = { open: open, close: close, next: next, intro: playIntro };

})();
