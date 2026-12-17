/* ============================================================
   视图切换 / 底部导航
   ============================================================ */

/* 转场期间挂 body.ui-moving：暂停全屏毛玻璃，转场结束自动摘掉
   （多次调用只保留最后一次的计时，避免提前恢复造成二次卡顿） */
var _movingTimer = null;
function markMoving(ms) {
  document.body.classList.add('ui-moving');
  if (_movingTimer) clearTimeout(_movingTimer);
  _movingTimer = setTimeout(function () {
    document.body.classList.remove('ui-moving');
    _movingTimer = null;
  }, ms || 460);
}

/* 视图切换的包装：
   · mini ↔ 播放器：zoom 转场
   · 卡片 → 歌单/专辑/歌手页：从被点的方块长成整页，返回时收回那块
   · 其余情况直接切 */
function setView(name) {
  var z = window.ZoomTransition;
  if (z && z.canAnimate && z.canAnimate()) {
    try {
      if (name === 'player' && z.open()) return;

      if (name === 'detail' || name === 'artist') {
        var ve = document.getElementById(name === 'detail' ? 'detailView' : 'artistView');
        if (ve && !ve.classList.contains('on') && z.openZoom(ve, {
          prepare: function () { setViewRaw(name, { quiet: true, skipBg: true, skipMini: true }); },
          fade: ['.detail-scroll', '.artist-scroll'],
          fadeDelay: 180,
          after: function () {
            /* 转场落定后再换背景、并让迷你条滑入，避免和面板形变抢戏 */
            applyViewBg(name);
            if (cur >= 0) mini.classList.add('show');
          }
        })) return;
      }

      if (name === 'lib') {
        var fromEl = document.querySelector('#detailView.on, #artistView.on');
        if (fromEl) {
          /* 背景在飞行开始就换掉（详情页还盖着，看不出切换），
             等落定再换会在列表上"啪"地跳一下 */
          applyViewBg('lib');
          if (z.closeZoom(fromEl, {
            finalize: function () { setViewRaw('lib', { quiet: true, skipBg: true }); },
            fade: []
          })) return;
        }
      }

      if (name !== 'player' && z.close(name)) return;
    } catch (e) { /* 动画失败就退回硬切，不阻塞交互 */ }
  }
  setViewRaw(name);
}
window.setViewRaw = setViewRaw;

/* 视图对应的背景图（bg-layer 用 CSS 变量切换，是瞬变的，
   所以转场期间先别切，等动画落定再换，否则窗口外的背景会"啪"地变一张） */
function applyViewBg(name) {
  if (bgMode !== 'cover' && bgMode !== 'fluid') return;
  if (name === 'lib') {
    const s = (cur >= 0 && songs[cur]) ? songs[cur] : null;
    updateGlobalBg(s ? s.cover : null);
  } else if (name === 'detail') {
    updateGlobalBg(currentDetailCover);
  } else if (name === 'artist') {
    const cov = $('aCover') ? $('aCover').src : '';
    updateGlobalBg(cov || ((cur >= 0 && songs[cur]) ? songs[cur].cover : null));
  }
}

function setViewRaw(name, opts) {
  /* 离开播放页就别留在全屏里 */
  if (name !== 'player' && typeof isFsAny === 'function' && isFsAny() &&
      typeof exitPlayFullscreen === 'function') {
    exitPlayFullscreen();
  }
  /* quiet：由 zoom 转场接管时不挂 ui-moving。
     ui-moving 会临时停掉侧栏/顶栏/迷你条的 backdrop-filter，
     挂在转场上就会看到毛玻璃"闪一下变清晰"，和形变叠在一起很乱 */
  if (!(opts && opts.quiet)) markMoving(500);
  if (name === 'player' || name === 'detail' || name === 'artist') {
    if (libView.classList.contains('on')) prevView = 'lib';
    else if (detailView.classList.contains('on')) prevView = 'detail';
    else if (artistView.classList.contains('on')) prevView = 'artist';
  }

  libView.classList.toggle('on', name === 'lib');
  detailView.classList.toggle('on', name === 'detail');
  artistView.classList.toggle('on', name === 'artist');
  playerView.classList.toggle('on', name === 'player');

  // 进入播放器（歌词全屏）时隐藏侧边栏，退出后恢复
  document.body.classList.toggle('player-open', name === 'player');
  
  if (name === 'player') {
    /* 从设置/关于里的迷你播放器进入播放页时，先收起子页面，
       否则退出播放页会停在设置上 */
    if (typeof closeMySubView === 'function') closeMySubView(true);
    mini.classList.remove('show');
    requestAnimationFrame(()=>{ if(lyricIdx>=0) scrollToLine(lyricIdx, currentGlobalOffset); else centerFirst(currentGlobalOffset); });
  } else {
    if (cur >= 0 && !(opts && opts.skipMini)) mini.classList.add('show');
    if (!(opts && opts.skipBg)) applyViewBg(name);
  }

  // 播放页沉浸模式：进入时重置计时，离开时清理
  if (typeof immersiveOnViewChange === 'function') immersiveOnViewChange(name);

  // 进入全屏播放器时，右下角圆形按钮直接收摊（不要动画）
  if (name === 'player' && window.MiniOrb) MiniOrb.onEnterPlayer();
  // 视图切换后重算 mini / 圆钮该不该出现（遥控器模式 / 播放页 / 子页）
  if (window.MiniOrb && MiniOrb.applyPolicy) setTimeout(() => MiniOrb.applyPolicy(), 0);
  if (window.RemoteMode && RemoteMode.isOn()) setTimeout(() => RemoteMode.refocus(), 380);
}

var navTabs = document.querySelectorAll('.nav-tab');
var tabSlider = $('tabSlider');
var navIndicator = $('navIndicator');

function switchTab(index) {
  markMoving(460);
  if (window.MiniOrb && MiniOrb.applyPolicy) MiniOrb.applyPolicy();
  // 从歌单详情 / 歌手页切 tab：直接回到 tab 首页，不保留上次打开的详情
  /* 切 tab 时直接切视图，不跑反向转场：否则面板收缩会和 tab 交叉淡变同时发生 */
  if (detailView.classList.contains('on') || artistView.classList.contains('on')) setViewRaw('lib');
  // 设置 / 关于子页同理，切 tab 视为离开
  if (typeof closeMySubView === 'function' && $('mySubView') && $('mySubView').classList.contains('on')) closeMySubView(true);
  currentTabIndex = index;
  navTabs.forEach(t => t.classList.toggle('active', +t.dataset.index === index));

  /* 离屏 tab 跳过布局与绘制：
     宽屏是"叠放 + 交叉淡变"，非活动页本来 opacity:0/visibility:hidden，但仍会参与样式重算与布局；
     给它们挂 content-visibility:hidden 后彻底不渲染，切页开销从"4 页全算"降到"1 页"。
     淡出动画需要旧页继续可见，所以等过渡跑完（320ms）再挂上。 */
  const wideNow = window.matchMedia('(min-width: 1000px)').matches;
  const tabPages = document.querySelectorAll('.tab-content');
  tabPages.forEach(el => { el.style.contentVisibility = 'visible'; });

  tabPages.forEach((el, i) => {
    el.classList.toggle('tab-active', i === index);
  });

  clearTimeout(switchTab._cvTimer);
  if (wideNow) {
    switchTab._cvTimer = setTimeout(() => {
      tabPages.forEach((el, i) => {
        if (i !== currentTabIndex) el.style.contentVisibility = 'hidden';
      });
    }, 320);
  } else {
    tabPages.forEach(el => { el.style.contentVisibility = ''; });
  }

  // 宽屏（侧边 / 顶部两种模式）：淡入淡出叠放，不依赖宽度位移计算
  // 窄屏：保留横向滑动
  const wide = window.matchMedia('(min-width: 1000px)').matches;
  tabSlider.style.transform = wide
    ? 'none'
    : `translateX(-${index * 100 / Math.max(1, navTabs.length)}%)`;
  const activeTab = document.querySelector(`.nav-tab[data-index="${index}"]`);
  if (activeTab) {
    navIndicator.style.width = activeTab.offsetWidth + 'px';
    navIndicator.style.transform = `translateX(${activeTab.offsetLeft}px)`;
  }
  // 侧边栏 tab 高亮同步
  if (typeof syncSidebarTabs === 'function') syncSidebarTabs(index);
  // "我的"页：进入界面时才加载账号内容（延迟加载）
  if (index === 3 && typeof loadAccountContent === 'function') loadAccountContent();
  if (index === 1 && typeof loadRadioSeeds === 'function') loadRadioSeeds();
  if (window.LocalLib && LocalLib.openTab) {
    if (index === 4) LocalLib.openTab();
    else if (LocalLib.closeTab) LocalLib.closeTab();
  }
}

/* ---------- 我的 → 设置 / 关于 子视图 ---------- */
/* 真正的状态切换（无动画）；动画由下面的 openMySubView 包一层 */
function openMySubViewRaw(type) {
  const sub = $('mySubView');
  if (!sub) return;
  const settings = $('mySubSettings');
  const about = $('mySubAbout');
  const dev = $('mySubDev');
  const desk = $('mySubDesktop');
  if (settings) settings.style.display = type === 'settings' ? '' : 'none';
  if (about) about.style.display = type === 'about' ? '' : 'none';
  if (dev) dev.style.display = type === 'dev' ? '' : 'none';
  if (desk) desk.style.display = type === 'desktop' ? '' : 'none';
  const title = $('mySubTitle');
  if (title) title.textContent = type === 'about' ? '关于' : (type === 'dev' ? '开发者' : (type === 'desktop' ? '桌面增强' : '设置'));
  sub.querySelectorAll('.my-subview-body').forEach(b => { b.scrollTop = 0; });
  // 设置 / 关于页不显示播放器（用户要求），也就不需要底部留白
  sub.classList.remove('has-mini');
  // 兜底：老浏览器不支持 overflow:clip 时，聚焦会把 .app 滚动 100px，导致迷你播放器错位
  const appBox = document.querySelector('.app');
  if (appBox && appBox.scrollTop) appBox.scrollTop = 0;
  sub.classList.add('on');
  document.body.classList.add('subview-open');
  if (window.RemoteMode && RemoteMode.isOn()) setTimeout(() => RemoteMode.refocus(), 360);
}

function closeMySubViewRaw() {
  const sub = $('mySubView');
  if (sub) sub.classList.remove('on');
  document.body.classList.remove('subview-open');
  if (window.MiniOrb && MiniOrb.applyPolicy) setTimeout(() => MiniOrb.applyPolicy(), 0);
}

/* 设置 / 关于 / 开发者：从被点的那一行长成整页 */
function openMySubView(type) {
  const sub = $('mySubView');
  if (!sub || sub.classList.contains('on')) return;
  const z = window.ZoomTransition;
  if (z && z.openPanel && !document.body.classList.contains('zoom-playing') && z.canAnimate && z.canAnimate()) {
    try {
      if (z.openPanel(sub, {
        prepare: () => openMySubViewRaw(type),
        fade: ['.my-subview-head', '.my-subview-body'],
        radius: 16
      })) return;
    } catch (e) { /* 退回硬切 */ }
  }
  openMySubViewRaw(type);
}

function closeMySubView(instant) {
  const sub = $('mySubView');
  if (!sub || !sub.classList.contains('on')) return;
  const z = window.ZoomTransition;
  if (!instant && z && z.closePanel) {
    try {
      if (z.closePanel(sub, {
        finalize: () => closeMySubViewRaw(),
        fade: ['.my-subview-head', '.my-subview-body'],
        hide: 'hidden'
      })) return;
    } catch (e) { /* 退回硬切 */ }
  }
  closeMySubViewRaw();
}

navTabs.forEach(tab => tab.addEventListener('click', () => switchTab(+tab.dataset.index)));
if ($('mySubBack')) $('mySubBack').addEventListener('click', closeMySubView);

/* 设置 / 主题包 / 关于：桌面版开独立无边框窗口；浏览器里退回页内子视图，方便预览 */
function openToolWindow(page, fallback) {
  var T = window.__TAURI__;
  if (T && T.core && T.core.invoke) {
    T.core.invoke('open_app_window', { page: page }).catch(function () { openMySubView(fallback); });
  } else {
    openMySubView(fallback);
  }
}
if ($('mySettingEntry')) $('mySettingEntry').addEventListener('click', function () { openToolWindow('settings', 'settings'); });
if ($('myThemeEntry')) $('myThemeEntry').addEventListener('click', function () { openToolWindow('themes', 'settings'); });
if ($('myAboutEntry')) $('myAboutEntry').addEventListener('click', function () { openToolWindow('about', 'about'); });
if ($('myDesktopEntry')) $('myDesktopEntry').addEventListener('click', () => openMySubView('desktop'));
if ($('btnOpenDesktop')) $('btnOpenDesktop').addEventListener('click', () => {
  const sub = $('mySubView');
  if (sub && sub.classList.contains('on')) openMySubViewRaw('desktop');
  else openMySubView('desktop');
});
$('openSettingsPlayer').addEventListener('click', () => { setView('lib'); switchTab(3); openMySubView('settings'); });
window.addEventListener('resize', () => switchTab(currentTabIndex));
