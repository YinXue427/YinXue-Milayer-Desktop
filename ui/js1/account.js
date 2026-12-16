/* ============================================================
   账号页 —— 登录后用户功能
   我的歌单 / 我喜欢的音乐 / 每日推荐 / 私人雷达
   （接口基于 ncmapi enhanced，见 api.js）
   ============================================================ */

var myUid = null;
var myPlaylistItems = [];
var likedSongCount = 0;
var accountNeedsReload = true;   // 进入"我的"页且首次/失效时才真正拉取

/* 原始歌曲对象 → 统一 MediaItem 结构（与详情页一致） */
function mapRawSong(s) {
  const artists = (s.ar || s.artists || []).map(a => a.name).join(' / ') || '未知';
  const albumName = (s.al && s.al.name) || (s.album && s.album.name) || '';
  let rawPic = (s.al && s.al.picUrl) || (s.album && s.album.picUrl) || '';
  const pic = normalizePic(rawPic);
  return {
    id: ++uid, nid: s.id, name: s.name || '未知歌曲',
    artist: albumName ? `${artists} · ${albumName}` : artists,
    _artists: artists, _album: albumName,
    url: null, cover: pic || null, hasExternalCover: !!pic,
    lyrics: [], dur: (s.dt || s.duration || 0) / 1000, base: '', source: musicSource
  };
}

/* 把一组歌曲渲染到详情页（复用 detailView，可播放/播放全部） */
function showSongListDetail(title, subtitle, cover, rawSongs) {
  currentDetailCover = cover;
  setView('detail');
  $('detailSub').textContent = '加载中...';
  $('detailName').textContent = title;
  $('detailNavTitle').textContent = title;
  $('detailDesc').textContent = subtitle;
  if (cover) { $('detailCover').src = cover; }
  else { $('detailCover').removeAttribute('src'); }
  $('detailGridList').innerHTML = '';
  detailSongs = (rawSongs || []).map(mapRawSong);
  $('detailSub').textContent = `${detailSongs.length} 首歌曲`;
  renderCards($('detailGridList'), detailSongs, true);
  const noPic = detailSongs.filter(s => !s.cover);
  if (noPic.length) fetchDetailCovers(noPic);
}

/* 加载账号页：用户信息 + 我的歌单（进入"我的"页时才调用） */
async function loadAccountContent() {
  const guest = $('accountGuest'), content = $('accountContent');
  if (!guest || !content) return;
  if (!isLoggedIn) {
    guest.style.display = 'flex';
    content.style.display = 'none';
    // 未登录：清空云端数据，收藏模块随 accountContent 一起隐藏
    favArtists = []; favPlaylists = []; favPlaylistIds = new Set(); favLoadedFor = null;
    toggleFavSections(false);
    renderHomeQuick();
    if (typeof refreshSidebar === 'function') refreshSidebar(null);
    return;
  }
  toggleFavSections(true);
  guest.style.display = 'none';
  content.style.display = 'block';

  // 云端收藏数据（关注歌手 / 收藏歌单），进入"我的"页时同步
  favLoading = true;
  renderAccountFavArtists();
  renderAccountFavPlaylists();
  loadFavData(false).catch(() => {}).finally(() => { favLoading = false; renderAccountFavArtists(); renderAccountFavPlaylists(); });
  renderHomeQuick();

  // 已加载过则直接复用，避免每次切 tab 都请求
  if (!accountNeedsReload) return;
  accountNeedsReload = false;

  const grid = $('accountPlaylistGrid');
  const cnt = $('accountPlaylistCount');
  if (grid) grid.innerHTML = '<div class="account-loading">正在加载你的歌单…</div>';
  if (cnt) cnt.textContent = '';

  try {
    const { profile } = await API.getAccount();
    myUid = profile.userId || null;
    renderAccountProfile(profile);

    if (myUid) {
      const playlists = await API.getUserPlaylists(myUid);
      renderAccountPlaylists(playlists);
      // 喜欢歌曲数（异步补充，不阻塞主流程）
      API.getLikedSongs(myUid).then(songs => {
        likedSongCount = songs.length;
        const el = $('shortcutLikedSub');
        if (el) el.textContent = songs.length ? `${songs.length} 首` : '点击查看';
        if (typeof renderHomeQuick === 'function') renderHomeQuick();
      }).catch(() => {});
    } else {
      if (cnt) cnt.textContent = '';
      if (grid) grid.innerHTML = '';
    }
  } catch (e) {
    accountNeedsReload = true;  // 失败允许下次重试
    if (grid) grid.innerHTML = '<div class="account-loading">加载失败，请重新进入本页重试</div>';
    toast('加载账号信息失败：' + e.message);
  }
}

/* 登录态切换时清空缓存，下次进入"我的"页重新加载 */
/* 关注歌手 / 收藏歌单 两个区块的显示控制（仅登录后显示） */
function toggleFavSections(show) {
  ['accountFavArtistsBlock', 'accountFavPlaylistsBlock'].forEach(function (id) {
    var el = $(id);
    if (el) el.style.display = show ? '' : 'none';
  });
}

/* ============================================================
   关注的歌手 / 收藏的歌单 —— 渲染（云端数据，仅登录后显示）
   ============================================================ */

function renderAccountFavArtists() {
  const row = $('accountFavArtistRow');
  if (!row) return;
  const empty = $('accountFavArtistEmpty'), cnt = $('accountFavArtistCount');
  const list = (typeof favArtists !== 'undefined' && Array.isArray(favArtists)) ? favArtists : [];

  if (cnt) cnt.textContent = list.length ? `${list.length} 位` : '';
  if (empty) {
    empty.style.display = list.length ? 'none' : 'block';
    empty.textContent = list.length ? '' : (typeof favLoading !== 'undefined' && favLoading
      ? '正在同步云端关注歌手…'
      : '还没有关注的歌手 · 在歌手页点「关注」，会同步到网易云');
  }

  row.innerHTML = list.map((a, i) => {
    const name = esc(a && a.name ? a.name : '未知歌手');
    const sub = esc((a && a.subs) ? a.subs : '歌手');
    const avatar = (a && a.cover)
      ? `<img class="fav-artist-avatar" src="${esc(a.cover)}" referrerpolicy="no-referrer" alt="">`
      : `<div class="fav-artist-avatar" style="display:grid;place-items:center;"><svg class="ic" viewBox="0 0 24 24" style="width:34px;height:34px;opacity:.6"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-6 8-6s8 2 8 6"/></svg></div>`;
    return `
      <div class="fav-artist-wrap">
        <button class="fav-artist-card" data-fav-artist="${i}">
          ${avatar}
          <div class="fav-artist-name">${name}</div>
          <div class="fav-artist-sub">${sub}</div>
        </button>
        <button class="fav-remove" data-fav-artist-remove="${i}" title="取消关注">${ICON.trash}</button>
      </div>`;
  }).join('');
}

function renderAccountFavPlaylists() {
  const grid = $('accountFavPlaylistGrid');
  if (!grid) return;
  const empty = $('accountFavPlaylistEmpty'), cnt = $('accountFavPlaylistCount');
  const list = (typeof favPlaylists !== 'undefined' && Array.isArray(favPlaylists)) ? favPlaylists : [];

  if (cnt) cnt.textContent = list.length ? `${list.length} 个歌单` : '';
  if (empty) {
    empty.style.display = list.length ? 'none' : 'block';
    empty.textContent = list.length ? '' : (typeof favLoading !== 'undefined' && favLoading
      ? '正在同步云端收藏歌单…'
      : '还没有收藏的歌单 · 在歌单页点「收藏」，会同步到网易云');
  }
  if (!list.length) { grid.innerHTML = ''; return; }

  const items = list.map(p => ({
    id: ++uid, nid: p.nid, name: p.name, artist: p.artist || '歌单',
    cover: p.cover || null, hasExternalCover: !!p.cover,
    lyrics: [], dur: 0, source: 'playlist'
  }));
  renderCards(grid, items, false);
  if (typeof renderSidebarLists === 'function') renderSidebarLists();
}

/* 点击关注的歌手 → 进入歌手页 */
var favArtistRowEl = $('accountFavArtistRow');
if (favArtistRowEl) favArtistRowEl.addEventListener('click', e => {
  const rm = e.target.closest('[data-fav-artist-remove]');
  if (rm) {
    e.stopPropagation();
    const a = favArtists[+rm.dataset.favArtistRemove];
    if (a && confirm(`取消关注歌手「${a.name}」？会同步到网易云账号。`)) toggleFavArtist({ nid: a.nid });
    return;
  }
  const card = e.target.closest('[data-fav-artist]');
  if (card) {
    const a = favArtists[+card.dataset.favArtist];
    if (a) loadArtistData(a.nid);
  }
});

/* 点击收藏的歌单 → 打开歌单详情 */
var favPlaylistGridEl = $('accountFavPlaylistGrid');
if (favPlaylistGridEl) favPlaylistGridEl.addEventListener('click', e => {
  const card = e.target.closest('.card');
  if (!card) return;
  const p = favPlaylists[+card.dataset.i];
  if (p) loadDetailView({ source: 'playlist', nid: p.nid, name: p.name, artist: p.artist || '歌单', cover: p.cover });
});

function resetAccountState() {
  myUid = null; myPlaylistItems = []; likedSongCount = 0;
  accountNeedsReload = true;
  resetFavState();
  const grid = $('accountPlaylistGrid');
  if (grid) grid.innerHTML = '';
  const cnt = $('accountPlaylistCount');
  if (cnt) cnt.textContent = '';
  const el = $('shortcutLikedSub');
  if (el) el.textContent = '点击查看';
}

function renderAccountProfile(p) {
  if (typeof refreshSidebar === 'function') refreshSidebar(p);
  const avatar = $('accountAvatar');
  if (p.avatarUrl) avatar.src = normalizePic(p.avatarUrl, 200);
  else avatar.style.display = 'none';

  let badges = '';
  if (p.level != null) badges += `<span class="account-level">Lv.${p.level}</span>`;
  if (p.vipType === 11 || p.vipType === 1) badges += `<span class="account-level" style="background:rgba(255,160,160,.16);color:#ff9d9d;">VIP</span>`;
  $('accountNickname').innerHTML = `${esc(p.nickname || (isQqSource() ? 'QQ 音乐用户' : '网易云用户'))} ${badges}`;

  const sign = $('accountSign');
  if (p.signature) { sign.textContent = p.signature; sign.style.display = 'block'; }
  else sign.style.display = 'none';

  const parts = [];
  if (p.follows != null) parts.push(`${formatNum(p.follows)} 关注`);
  if (p.followeds != null) parts.push(`${formatNum(p.followeds)} 粉丝`);
  if (p.eventCount != null) parts.push(`${formatNum(p.eventCount)} 动态`);
  if (p.gender === 1) parts.push('男');
  if (p.gender === 2) parts.push('女');
  $('accountMeta').textContent = parts.join(' · ') || sourceName() + '用户';
}

function renderAccountPlaylists(playlists) {
  // 「我的歌单」只显示自己创建的歌单；收藏的走下面「收藏的歌单」区块，避免重复
  myPlaylistItems = (playlists || [])
    .filter(p => p.subscribed !== true && (!p.creator || String(p.creator.userId) === String(myUid)))
    .map(p => ({
      id: ++uid, nid: p.id, name: p.name,
      artist: `${p.trackCount || 0} 首 · ${formatNum(p.playCount || 0)} 播放`,
      cover: normalizePic(p.coverImgUrl), hasExternalCover: true, lyrics: [], dur: 0, source: 'playlist'
    }));
  renderCards($('accountPlaylistGrid'), myPlaylistItems, false);
  $('accountPlaylistCount').textContent = myPlaylistItems.length ? `${myPlaylistItems.length} 个歌单` : '';
  if (typeof renderSidebarLists === 'function') renderSidebarLists();
}

/* ============================================================
   快捷入口：我喜欢的音乐 / 每日推荐 / 私人雷达
   交互与歌单详情一致 —— 先进入详情页并显示"加载中"，再异步填充内容；
   封面取列表第一首歌的封面。
   ============================================================ */

/* 进入详情页骨架（参照 loadDetailView 的首屏行为） */
function openListDetailSkeleton(title, desc) {
  currentDetailItem = null;           // 这几类列表不支持"收藏歌单"
  currentDetailCover = '';
  setView('detail');
  if (typeof syncDetailFavBtn === 'function') syncDetailFavBtn();

  $('detailSub').textContent = '加载中...';
  $('detailName').textContent = title;
  $('detailNavTitle').textContent = title;
  $('detailDesc').textContent = desc || '';
  $('detailCover').removeAttribute('src');
  $('detailGridList').innerHTML = '';
  detailSongs = [];
  if (typeof syncDetailDownloadBtn === 'function') syncDetailDownloadBtn();
  if (bgMode === 'cover' || bgMode === 'fluid') updateGlobalBg('');

  // 骨架屏：占位卡片，避免空白页
  $('detailGridList').innerHTML = Array.from({ length: 8 })
    .map(() => '<div class="card detail-skel" style="background:rgba(255,255,255,0.06);"></div>').join('');
}

/* 填充歌曲到详情页（封面 = 第一首歌封面） */
function fillDetailWithSongs(rawSongs, subtitle) {
  detailSongs = (rawSongs || []).map(mapRawSong);
  if (!detailSongs.length) {
    $('detailSub').textContent = '0 首歌曲';
    $('detailGridList').innerHTML = '<div class="account-loading">暂无内容</div>';
    if (typeof syncDetailDownloadBtn === 'function') syncDetailDownloadBtn();
    return;
  }

  const first = detailSongs[0];
  const cover = first.cover || '';
  currentDetailCover = cover;
  if (cover) $('detailCover').src = cover;
  else $('detailCover').removeAttribute('src');
  if (bgMode === 'cover' || bgMode === 'fluid') updateGlobalBg(cover);

  $('detailSub').textContent = subtitle ? `${detailSongs.length} 首歌曲 · ${subtitle}` : `${detailSongs.length} 首歌曲`;
  renderCards($('detailGridList'), detailSongs, true);

  const noPic = detailSongs.filter(s => !s.cover);
  if (noPic.length) fetchDetailCovers(noPic);
}

async function openLikedSongs() {
  if (!isLoggedIn) { $('loginMask').classList.add('on'); startQrLogin(); return; }
  if (!myUid) {
    try { const { profile } = await API.getAccount(); myUid = profile.userId || null; } catch (e) {}
  }
  if (!myUid) { toast('请先登录'); return; }

  openListDetailSkeleton('我喜欢的音乐', '你在网易云红心的歌曲');
  try {
    const songs = await API.getLikedSongs(myUid);
    if (!$('detailName').textContent.includes('我喜欢的音乐')) return; // 用户已离开
    fillDetailWithSongs(songs);
    likedSongCount = songs.length;
    const el = $('shortcutLikedSub');
    if (el && songs.length) el.textContent = `${songs.length} 首`;
  } catch (e) {
    $('detailSub').textContent = '加载失败';
    $('detailGridList').innerHTML = '<div class="account-loading">加载失败，请返回重试</div>';
    toast('加载失败：' + e.message);
  }
}

async function openDailyRecommend() {
  openListDetailSkeleton('每日推荐', '根据你的口味为你精选');
  try {
    const songs = await API.getDailyRecommend();
    if ($('detailName').textContent !== '每日推荐') return;
    fillDetailWithSongs(songs, '每日更新');
  } catch (e) {
    $('detailSub').textContent = '加载失败';
    $('detailGridList').innerHTML = '<div class="account-loading">加载失败，请返回重试</div>';
    toast('加载失败：' + e.message);
  }
}

async function openRadarSongs() {
  openListDetailSkeleton('私人雷达', '每日更新的专属雷达歌单');
  try {
    const songs = await API.getRadarSongs();
    if ($('detailName').textContent !== '私人雷达') return;
    fillDetailWithSongs(songs, '每日更新');
  } catch (e) {
    $('detailSub').textContent = '加载失败';
    $('detailGridList').innerHTML = '<div class="account-loading">加载失败，请返回重试</div>';
    toast('加载失败：' + e.message);
  }
}

/* 事件绑定（元素缺失时跳过，避免整页脚本中断） */
var accountLoginBtn = $('accountLoginBtn');
if (accountLoginBtn) accountLoginBtn.addEventListener('click', () => {
  $('loginMask').classList.add('on');
  startQrLogin();
});

var accountLogoutBtn = $('accountLogoutBtn');
if (accountLogoutBtn) accountLogoutBtn.addEventListener('click', () => {
  if (confirm('确定要退出当前' + sourceName() + '账号吗？')) {
    userCookie = ''; isLoggedIn = false; Store.set('netease_cookie', '');
    resetAccountState();
    updateLoginUI(); toast('已退出登录');
    loadHomeContent(); loadAccountContent();
  }
});

/* 统一快捷入口分发（账号页 + 首页共用） */
function openShortcut(type) {
  if (!isLoggedIn) { $('loginMask').classList.add('on'); startQrLogin(); return; }
  if (type === 'liked') openLikedSongs();
  else if (type === 'daily') openDailyRecommend();
  else if (type === 'radar') openRadarSongs();
}

/* 首页「为你推荐」快捷入口（登录后显示） */
function renderHomeQuick() {
  const section = $('homeQuickSection');
  if (!section) return;
  const box = $('homeQuick');
  if (!isLoggedIn) { section.style.display = 'none'; return; }
  section.style.display = 'block';
  box.innerHTML = '';
  const SVG = {
    liked: '<svg viewBox="0 0 24 24"><path d="M12 20.3s-6.9-4.3-9.2-8.6C.9 8.1 2.6 4.4 6 4.4c2 0 3.4 1.1 6 3.5 2.6-2.4 4-3.5 6-3.5 3.4 0 5.1 3.7 3.2 7.3-2.3 4.3-9.2 8.6-9.2 8.6z"/></svg>',
    daily: '<svg viewBox="0 0 24 24"><path d="M12 3.2l1.9 4.9 4.9 1.9-4.9 1.9L12 16.8l-1.9-4.9L5.2 10l4.9-1.9z"/><path d="M18.4 15.6l.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7z"/></svg>',
    radar: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.6"/><circle cx="12" cy="12" r="4.2"/><path d="M12 12l5.4-5.4"/><circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none"/></svg>'
  };
  const items = [
    { key: 'liked', icon: SVG.liked, name: '我喜欢的音乐', sub: likedSongCount ? `${likedSongCount} 首` : '点击查看' },
    { key: 'daily', icon: SVG.daily, name: '每日推荐', sub: '为你精选' },
    { key: 'radar', icon: SVG.radar, name: '私人雷达', sub: '每日更新' }
  ];
  items.forEach(it => {
    const b = document.createElement('button');
    b.className = 'account-shortcut';
    b.dataset.shortcut = it.key;
    b.innerHTML = `<span class="shortcut-icon">${it.icon}</span><span class="shortcut-name">${it.name}</span><span class="shortcut-sub">${it.sub}</span>`;
    box.appendChild(b);
  });
}

/* 事件委托：所有 .account-shortcut（含动态渲染的首页入口） */
document.addEventListener('click', e => {
  const btn = e.target.closest('.account-shortcut');
  if (btn) openShortcut(btn.dataset.shortcut);
});

var accountPlaylistGridEl = $('accountPlaylistGrid');
if (accountPlaylistGridEl) accountPlaylistGridEl.addEventListener('click', e => {
  const card = e.target.closest('.card'); if (!card) return;
  const i = +card.dataset.i;
  const item = myPlaylistItems[i];
  if (item) loadDetailView(item);
});
