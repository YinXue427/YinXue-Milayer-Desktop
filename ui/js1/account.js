/* ============================================================
   账号页 —— 登录后用户功能
   我的歌单 / 我喜欢的音乐 / 每日推荐 / 私人雷达
   （接口基于 ncmapi enhanced，见 api.js）
   ============================================================ */

var myUid = null;
var myPlaylistItems = [];
var likedSongCount = 0;
var accountNeedsReload = true;   // 进入"我的"页且首次/失效时才真正拉取

/* ============================================================
   双平台账号：网易云 + QQ 音乐
   两个后端各存一份 Cookie，账号页同时展示两边资料。
   ============================================================ */
var ACCOUNT_BRAND_LOGOS = { netease: 'img/brand-netease.png', qq: 'img/brand-qqmusic.png' };
var accountProfiles = { netease: null, qq: null };
var accountProfileState = { netease: 'idle', qq: 'idle' }; // idle | loading | ready | guest | error
var accountProfilesPromise = null;

function accountPlatformName(src) {
  return src === 'qq' ? 'QQ 音乐' : '网易云音乐';
}

function accountCookieFor(src) {
  var key = src === 'qq' ? 'qq_cookie' : 'netease_cookie';
  var ck = '';
  try { ck = Store.get(key, '') || ''; } catch (e) {}
  if (!ck && src === (typeof musicSource !== 'undefined' ? musicSource : 'netease') && typeof userCookie !== 'undefined') ck = userCookie || '';
  return ck;
}

function extractAccountProfile(data) {
  var root = (data && data.data) || data || {};
  var profile = root.profile || (data && data.profile) || null;
  var account = root.account || (data && data.account) || null;
  if (!profile && !account) return null;
  var uid = (profile && (profile.userId || profile.userIdStr || profile.id)) || (account && account.id) || '';
  if (!uid) return null;
  var out = {};
  if (profile && typeof profile === 'object') {
    for (var k in profile) { if (Object.prototype.hasOwnProperty.call(profile, k)) out[k] = profile[k]; }
  }
  if (!out.userId) out.userId = uid;
  return out;
}

function setAccountProfile(src, profile) {
  src = src === 'qq' ? 'qq' : 'netease';
  accountProfiles[src] = profile || null;
  accountProfileState[src] = profile ? 'ready' : 'guest';
}

function invalidateAccountProfile(src) {
  if (src === 'netease' || src === 'qq') {
    accountProfiles[src] = null;
    accountProfileState[src] = 'idle';
  } else {
    accountProfiles = { netease: null, qq: null };
    accountProfileState = { netease: 'idle', qq: 'idle' };
  }
}

function loadAccountProfileFor(src) {
  if (!accountCookieFor(src)) {
    accountProfiles[src] = null;
    accountProfileState[src] = 'guest';
    return Promise.resolve(null);
  }
  accountProfileState[src] = 'loading';
  return API.fetchFor(src, '/login/status')
    .then(function (res) { return res.json(); })
    .then(function (data) {
      var p = extractAccountProfile(data);
      accountProfiles[src] = p;
      accountProfileState[src] = p ? 'ready' : 'guest';
      return p;
    })
    .catch(function () {
      accountProfiles[src] = null;
      accountProfileState[src] = 'error';
      return null;
    });
}

function loadAccountProfiles(force) {
  if (accountProfilesPromise && !force) return accountProfilesPromise;
  var tasks = ['netease', 'qq'].map(function (src) {
    if (!force && accountProfileState[src] !== 'idle') return Promise.resolve(accountProfiles[src]);
    return loadAccountProfileFor(src);
  });
  renderAccountCards();
  accountProfilesPromise = Promise.all(tasks).then(function () {
    accountProfilesPromise = null;
    renderAccountCards();
    // 当前音源若已登录，顺手刷新侧栏头像/昵称
    if (typeof isLoggedIn !== 'undefined' && isLoggedIn && accountProfiles[musicSource] && typeof refreshSidebar === 'function') {
      refreshSidebar(accountProfiles[musicSource]);
    }
    return accountProfiles;
  });
  return accountProfilesPromise;
}

function accountCardHTML(src) {
  var active = musicSource === src;
  var state = accountProfileState[src];
  var p = accountProfiles[src];
  var loading = state === 'loading' || state === 'idle';
  var failed = state === 'error';
  var logo = ACCOUNT_BRAND_LOGOS[src];
  var label = accountPlatformName(src);
  var cls = 'acct-card' + (active ? ' is-active' : '') + (src === 'qq' ? ' is-qq' : '') + (loading ? ' is-loading' : '');
  var head = '<div class="acct-card-head">' +
    '<div class="acct-brand"><img class="acct-brand-logo" src="' + logo + '" alt=""><span class="acct-brand-name">' + label + '</span></div>' +
    (active ? '<span class="acct-chip is-current">当前音源</span>' : '') +
    '</div>';

  if (!p) {
    var gname = loading ? '正在读取账号…' : (failed ? '暂时无法读取' : '未登录');
    var actions = failed
      ? '<button class="acct-btn tonal" data-acct-action="refresh" data-source="' + src + '">重试</button>'
      : (loading ? '<button class="acct-btn primary" disabled>扫码登录</button>'
                 : '<button class="acct-btn primary" data-acct-action="login" data-source="' + src + '">扫码登录</button>');
    return '<div class="' + cls + '" data-source="' + src + '">' + head +
      '<div class="acct-guest">' +
        '<div class="acct-avatar-ph"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-6 8-6s8 2 8 6"/></svg></div>' +
        '<div><div class="acct-guest-name">' + gname + '</div></div>' +
      '</div>' +
      '<div class="acct-actions">' + actions + '</div>' +
    '</div>';
  }

  var avatarUrl = p.avatarUrl ? normalizePic(p.avatarUrl, 200) : '';
  var avatar = '<div class="acct-avatar-wrap">' +
    (avatarUrl ? '<img class="acct-avatar" src="' + esc(avatarUrl) + '" referrerpolicy="no-referrer" alt="">'
               : '<div class="acct-avatar-ph"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-6 8-6s8 2 8 6"/></svg></div>') +
    '<img class="acct-avatar-logo" src="' + logo + '" alt=""></div>';

  var badges = '';
  if (p.level != null) badges += '<span class="acct-badge">Lv.' + esc(p.level) + '</span>';
  if (p.vipType && Number(p.vipType) !== 0) badges += '<span class="acct-badge vip">VIP</span>';

  var sub = p.signature ? '<div class="acct-sub">' + esc(p.signature) + '</div>' : '';

  var meta = [];
  if (p.userId) meta.push('<span class="acct-uid">' + (src === 'qq' ? 'QQ 号 ' : 'UID ') + esc(p.userId) + '</span>');
  if (p.follows != null) meta.push('<span>' + formatNum(p.follows) + ' 关注</span>');
  if (p.followeds != null) meta.push('<span>' + formatNum(p.followeds) + ' 粉丝</span>');
  if (p.eventCount != null) meta.push('<span>' + formatNum(p.eventCount) + ' 动态</span>');

  var btns = '';
  if (!active) btns += '<button class="acct-btn primary" data-acct-action="switch" data-source="' + src + '">设为当前音源</button>';
  btns += '<button class="acct-btn text" data-acct-action="logout" data-source="' + src + '">退出登录</button>';

  return '<div class="' + cls + '" data-source="' + src + '">' + head +
    '<div class="acct-identity">' + avatar +
      '<div class="acct-info">' +
        '<div class="acct-name-row"><div class="acct-name">' + esc(p.nickname || label + '用户') + '</div>' + badges + '</div>' +
        sub +
      '</div>' +
    '</div>' +
    (meta.length ? '<div class="acct-meta">' + meta.join('') + '</div>' : '') +
    '<div class="acct-actions">' + btns + '</div>' +
  '</div>';
}

function renderAccountCards() {
  var box = $('accountCards');
  if (!box) return;
  box.innerHTML = accountCardHTML('netease') + accountCardHTML('qq');
}

function logoutSourceAccount(src) {
  src = src === 'qq' ? 'qq' : 'netease';
  if (!confirm('确定要退出' + accountPlatformName(src) + '账号吗？')) return;
  try { Store.set(src === 'qq' ? 'qq_cookie' : 'netease_cookie', ''); } catch (e) {}
  invalidateAccountProfile(src);
  accountProfileState[src] = 'guest';
  if (src === musicSource) {
    userCookie = ''; isLoggedIn = false;
    resetAccountState();
    updateLoginUI();
    toast('已退出' + accountPlatformName(src) + '账号');
    if (typeof loadHomeContent === 'function') loadHomeContent();
    if (typeof renderSidebarLists === 'function') renderSidebarLists();
    if (typeof refreshSidebar === 'function') refreshSidebar(null);
    renderAccountCards();
    loadAccountContent();
  } else {
    renderAccountCards();
    toast('已退出' + accountPlatformName(src) + '账号');
  }
}

function switchAccountSource(src) {
  src = src === 'qq' ? 'qq' : 'netease';
  if (src === musicSource) return;
  if (typeof window !== 'undefined' && typeof window.MilayerApplyMusicSource === 'function') {
    window.MilayerApplyMusicSource(src);
  } else {
    try { Store.set('music_source', src); } catch (e) {}
    musicSource = src;
    userCookie = accountCookieFor(src);
    isLoggedIn = !!userCookie;
    applyApiBaseForSource(musicSource);
    resetAccountState();
    updateLoginUI();
    renderAccountCards();
    loadAccountContent();
  }
}

var accountCardsEl = $('accountCards');
if (accountCardsEl) accountCardsEl.addEventListener('click', function (e) {
  var btn = e.target.closest('[data-acct-action]');
  if (!btn) return;
  var src = btn.dataset.source === 'qq' ? 'qq' : 'netease';
  var act = btn.dataset.acctAction;
  if (act === 'login') {
    if (typeof openLoginFor === 'function') openLoginFor(src);
    else { $('loginMask').classList.add('on'); startQrLogin(); }
  } else if (act === 'switch') {
    switchAccountSource(src);
  } else if (act === 'logout') {
    logoutSourceAccount(src);
  } else if (act === 'refresh') {
    invalidateAccountProfile(src);
    accountProfileState[src] = 'idle';
    loadAccountProfiles(true);
  }
});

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

/* 加载账号页：双平台账号卡片 + 当前音源内容（进入"我的"页时才调用） */
async function loadAccountContent() {
  const content = $('accountContent');
  if (!content) return;
  renderAccountCards();

  // 双平台资料并行加载（已缓存则直接复用）
  try { await loadAccountProfiles(false); } catch (e) {}

  if (!isLoggedIn) {
    content.style.display = 'none';
    favArtists = []; favPlaylists = []; favPlaylistIds = new Set(); favLoadedFor = null;
    toggleFavSections(false);
    renderHomeQuick();
    if (typeof refreshSidebar === 'function') refreshSidebar(null);
    renderAccountCards();
    return;
  }
  toggleFavSections(true);
  content.style.display = 'block';

  // 云端收藏数据（关注歌手 / 收藏歌单），进入"我的"页时同步
  favLoading = true;
  renderAccountFavArtists();
  renderAccountFavPlaylists();
  loadFavData(false).catch(() => {}).finally(() => { favLoading = false; renderAccountFavArtists(); renderAccountFavPlaylists(); });
  renderHomeQuick();

  // 已加载过则直接复用，避免每次切 tab 都请求
  if (!accountNeedsReload) { renderAccountCards(); return; }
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
  if (p) {
    accountProfiles[musicSource] = p;
    accountProfileState[musicSource] = 'ready';
  }
  renderAccountCards();
  if (typeof refreshSidebar === 'function') refreshSidebar(p);
}

function renderAccountPlaylists(playlists) {
  // 「我的歌单」只显示自己创建的歌单；收藏的走下面「收藏的歌单」区块，避免重复
  myPlaylistItems = (playlists || [])
    .filter(p => p.subscribed !== true && (isQqSource() || !p.creator || p.creator.userId == null || String(p.creator.userId) === String(myUid)))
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
  if (!isLoggedIn) { if (typeof openLoginFor === 'function') openLoginFor(musicSource); else { $('loginMask').classList.add('on'); startQrLogin(); } return; }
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
  const isQQ = musicSource === 'qq';
  const title = isQQ ? '每日30首' : '每日推荐';
  openListDetailSkeleton(title, isQQ ? 'QQ 音乐为你精选的 30 首' : '根据你的口味为你精选');
  try {
    const songs = await API.getDailyRecommend();
    if ($('detailName').textContent !== title) return;
    fillDetailWithSongs(songs, isQQ ? '每天 0 点更新' : '每日更新');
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
/* 账号卡片事件已在上方以委托方式统一绑定 */

/* 统一快捷入口分发（账号页 + 首页共用） */
function openShortcut(type) {
  if (!isLoggedIn) { if (typeof openLoginFor === 'function') openLoginFor(musicSource); else { $('loginMask').classList.add('on'); startQrLogin(); } return; }
  if (type === 'liked') openLikedSongs();
  else if (type === 'daily') openDailyRecommend();
  else if (type === 'guess') { if (typeof openGuessYouLike === 'function') openGuessYouLike(); }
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
  const isQQ = musicSource === 'qq';
  const SVG = {
    liked: '<svg viewBox="0 0 24 24"><path d="M12 20.3s-6.9-4.3-9.2-8.6C.9 8.1 2.6 4.4 6 4.4c2 0 3.4 1.1 6 3.5 2.6-2.4 4-3.5 6-3.5 3.4 0 5.1 3.7 3.2 7.3-2.3 4.3-9.2 8.6-9.2 8.6z"/></svg>',
    daily: '<svg viewBox="0 0 24 24"><path d="M12 3.2l1.9 4.9 4.9 1.9-4.9 1.9L12 16.8l-1.9-4.9L5.2 10l4.9-1.9z"/><path d="M18.4 15.6l.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7z"/></svg>',
    guess: '<svg viewBox="0 0 24 24"><path d="M11 3.5l2 5.2 5.2 2-5.2 2-2 5.2-2-5.2-5.2-2 5.2-2z"/><path d="M18.5 15l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"/></svg>',
    radar: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.6"/><circle cx="12" cy="12" r="4.2"/><path d="M12 12l5.4-5.4"/><circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none"/></svg>'
  };
  const items = isQQ ? [
    { key: 'daily', icon: SVG.daily, name: '每日30首', sub: '每天 0 点更新' },
    { key: 'guess', icon: SVG.guess, name: '猜你喜欢', sub: '越听越懂你' },
    { key: 'liked', icon: SVG.liked, name: '我喜欢的音乐', sub: likedSongCount ? `${likedSongCount} 首` : '点击查看' }
  ] : [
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

/* 账号卡片首次渲染（实际资料在进入「我的」或登录后刷新） */
try { renderAccountCards(); } catch (e) { console.warn(e); }
