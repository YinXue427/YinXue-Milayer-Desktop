/* ============================================================
   新手引导 + 开场动画 + 重置播放器
   ============================================================ */
(function () {

  var TOUR_KEY = 'onboarded';

  /* ---------- 引导步骤 ---------- */
  var STEPS = [
    {
      target: null,
      icon: '<svg viewBox="0 0 24 24"><path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.6"/><circle cx="16.5" cy="16" r="2.6"/></svg>',
      title: '欢迎来到 YinXue Milayer',
      desc: '一个本地 + 网易云双音源的播放器。接下来大约一分钟，把这套播放器从头走到尾——导航、找歌、播放页、歌词、设置都会讲到。随时可以点右上角「跳过」。'
    },
    {
      target: ['#sbNav', '.sb-nav', '.nav-tab'],
      icon: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg>',
      title: '左侧导航',
      desc: '主页看推荐和榜单，搜索页找歌，我的页面管歌单和设置。下面两个分组「收藏的歌单 / 我的歌单」是快捷入口，点分组标题可以折叠；没登录时显示为占位。',
      descAlt: '顶部三个标签对应主页、搜索、我的。下面两个分组「收藏的歌单 / 我的歌单」是快捷入口，点标题可折叠；没登录时显示为占位。'
    },
    {
      target: ['#toplistGrid .card', '#homeGridList .card', '.card'],
      icon: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></svg>',
      title: '首页：榜单与推荐',
      desc: '上半屏是官方榜单——飙升、新歌、热歌、原创，各自按日/周更新；下面是每日推荐歌单。点任意封面直接开播，不用跳页。'
    },
    {
      target: ['#searchInput', '.nav-tab[data-index="1"]', '.sb-nav-item[data-index="1"]'],
      icon: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.6"/><path d="M20.2 20.2l-4.3-4.3"/></svg>',
      title: '搜索',
      desc: '支持歌名、歌手、专辑、歌单和 MV。输入后回车出结果，顶部可以在歌曲 / 歌单 / 专辑 / MV 之间切换，「播放全部」可以一次把整页加进队列。'
    },
    {
      target: ['#openImport', '.nav-right .btn.primary'],
      icon: '<svg viewBox="0 0 24 24"><path d="M12 3v12"/><path d="M7.5 10.5L12 15l4.5-4.5"/><path d="M4 20h16"/></svg>',
      title: '导入本地音乐',
      desc: '右上角「导入」支持拖拽或选择本地音频，会自动读取内嵌 ID3 封面，并匹配同目录同名的 .lrc 歌词。导入的歌只存在浏览器本地，不会上传。'
    },
    {
      target: ['.cover-card', '.p-left'],
      icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M10 8.4l6 3.6-6 3.6z"/></svg>',
      title: '播放页',
      desc: '开播后左半屏是封面。点封面会展开大图详情，再点一次收起；下面的控制区有上一首 / 播放 / 下一首、循环模式、音量。',
      descAlt: '开播后左半屏是封面，点封面能展开大图详情；下面是上一首 / 播放 / 下一首、循环模式和音量。先点一首歌试试，这一步就会高亮到封面。'
    },
    {
      target: ['.p-right', '#lyricWrap'],
      icon: '<svg viewBox="0 0 24 24"><path d="M4 6h16"/><path d="M4 12h10"/><path d="M4 18h13"/></svg>',
      title: '歌词：AMLL 引擎',
      desc: '默认用 AMLL（Apple Music 风格）渲染：逐字擦除高亮、弹性滚动、非当前行模糊、对唱双声部左右分列、和声小字、翻译和罗马音自动带上。设置里能一键切回原版逐行滚动，两套字号行距各自独立保存。',
      descAlt: '播放页右半屏是歌词，默认 AMLL（Apple Music 风格）：逐字擦除高亮、弹性滚动、非当前行模糊、对唱左右分列、翻译和罗马音自动带上。设置里能切回原版滚动。先点一首歌就能看到实际效果。'
    },
    {
      target: ['.progress', '#progress'],
      icon: '<svg viewBox="0 0 24 24"><path d="M2 12c2.5 0 2.5-6 5-6s2.5 12 5 12 2.5-12 5-12 2.5 6 5 6"/></svg>',
      title: '波浪进度条',
      desc: '进度条是单独写的：已播段是持续流动的正弦波，未播段是直线；播放时播放头是一根竖条，暂停会收成一个圆点，切换过程带缓动。拖动时实时预览时间。',
      descAlt: '播放页的进度条：已播段是流动的正弦波，未播段是直线；播放头播放时是竖条、暂停时收成圆点。先播一首歌就能看到它在动。'
    },
    {
      target: ['#mini', '.mini'],
      icon: '<svg viewBox="0 0 24 24"><rect x="2" y="15" width="20" height="6" rx="3"/><circle cx="6.5" cy="18" r="1.2"/></svg>',
      title: '迷你播放器',
      desc: '离开播放页后，底部会留一条迷你播放器：封面、歌名、上一首 / 播放 / 下一首都在，切页面不断歌，点条身回到播放页。',
      descAlt: '离开播放页后底部会留一条迷你播放器，封面、歌名、切歌和播放都在，切页面不断歌，点它回到播放页。'
    },
    {
      target: ['.sb-nav-item[data-index="3"]', '.nav-tab[data-index="3"]'],
      icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c.8-4 4-6 7.5-6s6.7 2 7.5 6"/></svg>',
      title: '我的',
      desc: '登录网易云后能看自己的收藏、自建歌单和最近播放；没登录也可以管理本地导入的歌单和本地播放记录。'
    },
    {
      target: ['#openSettingsPlayer', '.sb-nav-item[data-index="2"]'],
      icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 9 19.4a1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.6 1.6 0 0 0 4.6 9a1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 9 4.6a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/></svg>',
      title: '设置：几乎什么都能调',
      desc: '主题色、背景模式（专辑封面 / 流体 / 随机图 / 自定义图）、音质档位、歌词字号行距弹簧、模糊强度、翻译和罗马音开关、缓存管理、配置导入导出都在这里。底部还有「重置播放器」和「重新观看引导」。'
    },
    {
      target: null,
      icon: '<svg viewBox="0 0 24 24"><rect x="2" y="6" width="20" height="12" rx="3"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/></svg>',
      title: '几个快捷键',
      desc: '空格 播放 / 暂停，← → 快退 / 快进 5 秒，↑ ↓ 调音量，Esc 关掉弹窗或退出引导。到这里就全部讲完了——去点一首歌吧。'
    }
  ];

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
    var vw = window.innerWidth, vh = window.innerHeight;
    if (!el) {
      spot.style.left = '0px'; spot.style.top = '0px';
      spot.style.width = vw + 'px'; spot.style.height = vh + 'px';
      spot.style.borderRadius = '0px';
      spot.style.boxShadow = 'none';
      spot.style.background = 'rgba(0,0,0,.74)';
      return;
    }
    r = r || el.getBoundingClientRect();
    var pad = 8;
    var x = Math.max(0, r.left - pad), y = Math.max(0, r.top - pad);
    var w = Math.min(vw - x, r.width + pad * 2), h = Math.min(vh - y, r.height + pad * 2);
    spot.style.left = x + 'px'; spot.style.top = y + 'px';
    spot.style.width = w + 'px'; spot.style.height = h + 'px';
    spot.style.borderRadius = '14px';
    spot.style.boxShadow = '0 0 0 9999px rgba(0,0,0,.74)';
    spot.style.background = 'transparent';
  }

  function render() {
    var st = STEPS[idx];
    if (!document.getElementById('tourStep')) return; /* 引导层已被移除，避免空引用报错 */
    document.getElementById('tourStep').textContent = (idx + 1) + ' / ' + STEPS.length;
    document.getElementById('tourIcon').innerHTML = st.icon;
    document.getElementById('tourTitle').textContent = st.title;
    var el = pickVisible(st.target);
    var rect = el ? el.getBoundingClientRect() : null;
    /* 这一步本想指向播放页歌词区，但当前不在播放页（回退到了推荐卡）时，
       文案要换成「先点一首歌」，否则用户看到高亮的是卡片却读「右半屏是歌词」 */
    var onLyricPane = !!(el && el.closest && el.closest('.p-right'));
    document.getElementById('tourDesc').textContent = (st.descAlt && !onLyricPane) ? st.descAlt : st.desc;

    document.getElementById('tourNext').textContent = idx === STEPS.length - 1 ? '开始使用' : '下一步';

    /* 换步时让标题/描述重播一次淡入上浮动画（先摘掉再强制重排） */
    card.classList.remove('switching');
    void card.offsetWidth;
    card.classList.add('switching');

    var dots = document.getElementById('tourDots');
    dots.innerHTML = '';
    for (var i = 0; i < STEPS.length; i++) {
      var d = document.createElement('i');
      if (i === idx) d.className = 'on';
      dots.appendChild(d);
    }

    placeSpot(el, rect);

    /* 卡片：贴着目标放，别挡住高亮 */
    var vw = window.innerWidth, vh = window.innerHeight;
    card.style.transform = 'translateX(-50%)';
    card.style.left = '50%';

    if (el && rect) {
      var r = rect;
      card.style.bottom = 'auto';
      /* 侧边栏这类贴左边的目标：卡片放到它右边，而不是跑到屏幕中间 */
      if (r.right < vw * 0.36 && r.right + 440 < vw) {
        /* 贴左边的目标（侧栏）：卡片放它右侧 */
        card.style.transform = 'none';
        card.style.left = (r.right + 26) + 'px';
        card.style.top = Math.max(20, Math.min(vh - (card.offsetHeight || 260) - 20, r.top - 10)) + 'px';
      } else {
        /* 其他目标：优先放它下面，放不下放上面，都不行就贴底，别压住高亮区 */
        var cardH = card.offsetHeight || 250;
        if (vh - r.bottom > cardH + 26) {
          card.style.top = (r.bottom + 18) + 'px';
        } else if (r.top > cardH + 26) {
          card.style.top = 'auto';
          card.style.bottom = (vh - r.top + 18) + 'px';
        } else {
          card.style.top = 'auto';
          card.style.bottom = '28px';
        }
      }
    } else {
      card.style.top = 'auto';
      card.style.bottom = 'calc(50% - 150px)';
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
    host.classList.remove('on');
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
      if (e.key === 'ArrowRight' || e.key === 'Enter') next();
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
