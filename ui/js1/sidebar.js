/* ============================================================
   Apple Music 风格侧边栏
   - 三个主 tab（主页 / 搜索 / 我的）
   - tab 下方：收藏的歌单 / 我的歌单（可折叠，全部显示）
   - 底部：网易云账号头像 + 名字 + 退出登录
   宽屏显示侧边栏，窄屏由 CSS 隐藏并回落到顶部胶囊 tab
   ============================================================ */

var sbCollapsed = Store.get('sb_collapsed', { fav: false, mine: false }) || {};

/* 当前是否为侧边栏模式：
   - 用户可手动设为 'side' 或 'top'
   - 'auto'（默认）时按窗口宽度自动判断 */
var sbMode = Store.get('sb_mode', 'side') || 'side';
if (sbMode === 'auto') sbMode = 'side';   // 兼容旧值

function sbIsWide() {
  return window.matchMedia('(min-width: 1000px)').matches;
}

function isSidebarMode() {
  if (sbMode === 'side') return true;
  if (sbMode === 'top') return false;
  return sbIsWide();
}

/* 应用模式到 body（驱动 CSS） */
function applySbMode() {
  const side = isSidebarMode();
  const body = document.body;
  body.classList.toggle('sb-side', side);
  body.classList.toggle('sb-top', !side);
  if (typeof applySbMini === 'function') applySbMini();

  // 顶部模式下显示"切回侧边栏"按钮（仅宽屏有意义）
  const btn = $('navSidebarBtn');
  if (btn) btn.style.display = (!side && sbIsWide()) ? '' : 'none';

  // 重排当前 tab：清掉残留内联位移，等浏览器完成重排后再按新模式重算位移
  const slider = $('tabSlider');
  if (slider) slider.style.transform = '';
  const idx = (typeof currentTabIndex === 'number') ? currentTabIndex : 0;
  if (typeof switchTab === 'function') {
    switchTab(idx);
    // 布局切换后宽度会变，下一帧再校准一次（避免拿到旧宽度）
    requestAnimationFrame(() => {
      requestAnimationFrame(() => switchTab(idx));
    });
  }
  applySbCollapsed();
}

var sbSwitchTimer = null;

function setSbMode(mode) {
  const next = (mode === 'top') ? 'top' : 'side';
  if (next === sbMode) return;
  sbMode = next;
  Store.set('sb_mode', sbMode);

  // 期间启用过渡（避免首次渲染时也播动画）
  document.body.classList.add('switching');
  applySbMode();

  clearTimeout(sbSwitchTimer);
  sbSwitchTimer = setTimeout(() => {
    document.body.classList.remove('switching');
  }, 480);

  toast(sbMode === 'top' ? '已切换为顶部导航' : '已切换为侧边导航');
}

/* 供按钮：在两个模式间来回切 */
function toggleSbMode() {
  setSbMode(isSidebarMode() ? 'top' : 'side');
}

/* ---------- 主 tab 高亮 ---------- */
function syncSidebarTabs(index) {
  document.querySelectorAll('#sbNav .sb-nav-item').forEach(el => {
    el.classList.toggle('active', +el.dataset.index === index);
  });
}

/* ---------- 折叠 ---------- */
/* 折叠态（只留图标的窄侧边栏），与分区折叠互不影响 */
var sbMini = !!Store.get('sb_mini', false);

function applySbMini() {
  document.body.classList.toggle('sb-mini', !!(sbMini && isSidebarMode()));
  var btn = $('sbCollapseBtn');
  if (btn) btn.title = sbMini ? '展开侧边栏' : '折叠侧边栏';
}

function setSbMini(v) {
  sbMini = !!v;
  Store.set('sb_mini', sbMini);
  applySbMini();
}

function applySbCollapsed() {
  document.querySelectorAll('#sbLists .sb-section').forEach(sec => {
    const key = sec.dataset.section;
    const collapsed = !!sbCollapsed[key];
    sec.classList.toggle('collapsed', collapsed);
    const body = sec.querySelector('.sb-section-body');
    if (body) {
      if (collapsed) body.style.maxHeight = '0px';
      else body.style.maxHeight = body.scrollHeight + 24 + 'px';
    }
  });
}

function toggleSbSection(key) {
  sbCollapsed[key] = !sbCollapsed[key];
  Store.set('sb_collapsed', sbCollapsed);
  applySbCollapsed();
}

/* ---------- 歌单条目 ---------- */
function sbPlaylistRow(p) {
  const cover = p.cover
    ? `<img class="sb-pl-cover" src="${esc(p.cover)}" referrerpolicy="no-referrer" alt="">`
    : `<div class="sb-pl-cover-ph"><svg viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg></div>`;
  const sub = p.trackCount ? `${p.trackCount} 首` : (p.artist || '歌单');
  return `
    <button class="sb-pl" data-nid="${esc(String(p.nid))}" data-name="${esc(p.name)}"
            data-cover="${esc(p.cover || '')}" data-artist="${esc(p.artist || '歌单')}">
      ${cover}
      <span class="sb-pl-text">
        <span class="sb-pl-name">${esc(p.name)}</span>
        <span class="sb-pl-sub">${esc(sub)}</span>
      </span>
    </button>`;
}

/* ---------- 渲染歌单分组 ---------- */
function renderSidebarLists() {
  const favBody = $('sbFavBody'), mineBody = $('sbMineBody');
  if (!favBody || !mineBody) return;

  const favs = (typeof favPlaylists !== 'undefined' && Array.isArray(favPlaylists)) ? favPlaylists : [];
  const mine = (typeof myPlaylistItems !== 'undefined' && Array.isArray(myPlaylistItems)) ? myPlaylistItems : [];

  $('sbFavCount').textContent = favs.length ? favs.length : '';
  $('sbMineCount').textContent = mine.length ? mine.length : '';

  favBody.innerHTML = favs.length
    ? favs.map(sbPlaylistRow).join('')
    : `<div class="sb-empty">${isLoggedIn ? '还没有收藏的歌单' : '登录后显示'}</div>`;

  mineBody.innerHTML = mine.length
    ? mine.map(sbPlaylistRow).join('')
    : `<div class="sb-empty">${isLoggedIn ? '还没有创建的歌单' : '登录后显示'}</div>`;

  applySbCollapsed();
}

/* ---------- 底部账号（当前音源） ---------- */
var sbProfileBySource = { netease: null, qq: null };
var SB_BRAND_LOGOS = { netease: 'img/brand-netease.png', qq: 'img/brand-qqmusic.png' };

function renderSidebarAccount(profile) {
  const guest = $('sbGuest'), user = $('sbUser');
  if (!guest || !user) return;
  const activeSrc = isQqSource() ? 'qq' : 'netease';

  if (!isLoggedIn) {
    guest.style.display = 'flex';
    user.style.display = 'none';
    var gb = $('sbGuestBrand'); if (gb) gb.src = SB_BRAND_LOGOS[activeSrc];
    var lb = $('sbLoginBtn');
    if (lb) lb.textContent = isQqSource() ? '登录 QQ 音乐' : '登录网易云';
    return;
  }
  guest.style.display = 'none';
  user.style.display = 'flex';

  const p = profile || sbProfileBySource[activeSrc] || {};
  const avatar = $('sbUserAvatar');
  if (p.avatarUrl) avatar.src = normalizePic(p.avatarUrl, 120);
  else avatar.removeAttribute('src');
  const brand = $('sbUserBrand'); if (brand) brand.src = SB_BRAND_LOGOS[activeSrc];
  $('sbUserName').textContent = p.nickname || (isQqSource() ? 'QQ 音乐用户' : '网易云用户');

  const parts = [];
  if (p.vipType === 11 || p.vipType === 1 || p.vipType === 110) parts.push('VIP');
  if (p.followeds != null) parts.push(`${formatNum(p.followeds)} 粉丝`);
  if (p.follows != null) parts.push(`${formatNum(p.follows)} 关注`);
  $('sbUserSub').textContent = (isQqSource() ? 'QQ 音乐' : '网易云') + (parts.length ? ' · ' + parts.join(' · ') : '');
}

/* ---------- 事件绑定 ---------- */
(function bindSidebar() {
  const nav = $('sbNav');
  if (nav) {
    nav.addEventListener('click', e => {
      const item = e.target.closest('.sb-nav-item');
      if (!item) return;
      switchTab(+item.dataset.index);
    });
  }

  const lists = $('sbLists');
  if (lists) {
    lists.addEventListener('click', e => {
      // 折叠开关
      const head = e.target.closest('.sb-section-head');
      if (head) { toggleSbSection(head.dataset.toggle); return; }

      // 打开歌单
      const row = e.target.closest('.sb-pl');
      if (row) {
        loadDetailView({
          source: 'playlist',
          nid: row.dataset.nid,
          name: row.dataset.name,
          artist: row.dataset.artist || '歌单',
          cover: row.dataset.cover || ''
        });
      }
    });
  }

  const collapseBtn = $('sbCollapseBtn');
  if (collapseBtn) collapseBtn.addEventListener('click', (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    setSbMini(!sbMini);
  });

  const modeBtn = $('sbModeToggle');
  if (modeBtn) modeBtn.addEventListener('click', (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    setSbMode('top');
  });

  const navSideBtn = $('navSidebarBtn');
  if (navSideBtn) navSideBtn.addEventListener('click', (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    setSbMode('side');
  });

  const loginBtn = $('sbLoginBtn');
  if (loginBtn) loginBtn.addEventListener('click', () => {
    if (typeof openLoginFor === 'function') openLoginFor(musicSource);
    else { $('loginMask').classList.add('on'); startQrLogin(); }
  });

  const logoutBtn = $('sbLogoutBtn');
  if (logoutBtn) logoutBtn.addEventListener('click', () => {
    if (typeof logoutSourceAccount === 'function') { logoutSourceAccount(musicSource); return; }
    if (!confirm('确定要退出当前' + sourceName() + '账号吗？')) return;
    userCookie = ''; isLoggedIn = false; Store.set(musicSource === 'qq' ? 'qq_cookie' : 'netease_cookie', '');
    if (typeof resetAccountState === 'function') resetAccountState();
    if (typeof updateLoginUI === 'function') updateLoginUI();
    toast('已退出登录');
    loadHomeContent();
    if (typeof loadAccountContent === 'function') loadAccountContent();
    renderSidebarLists();
    renderSidebarAccount(null);
  });

  // 窗口跨度变化时重算折叠高度
  let rz = null;
  window.addEventListener('resize', () => {
    clearTimeout(rz);
    rz = setTimeout(() => {
      if (sbMode === 'auto') applySbMode();
      applySbCollapsed();
    }, 150);
  });
})();

/* 供其它模块调用：登录态/数据变化后刷新侧边栏（按音源缓存资料，互不串号） */
function refreshSidebar(profile) {
  const src = (typeof isQqSource === 'function' && isQqSource()) ? 'qq' : 'netease';
  if (profile) sbProfileBySource[src] = profile;
  else if (profile === null) sbProfileBySource[src] = null;
  renderSidebarLists();
  renderSidebarAccount(sbProfileBySource[src]);
}

/* 初始渲染（首屏不播动画） */
try { renderSidebarLists(); renderSidebarAccount(null); } catch (e) { console.warn(e); }
try {
  document.body.classList.add('sb-init');
  applySbMode();
  applySbMini();
  requestAnimationFrame(() => {
    requestAnimationFrame(() => document.body.classList.remove('sb-init'));
  });
} catch (e) { console.warn(e); }
