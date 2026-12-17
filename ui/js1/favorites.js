/* ============================================================
   收藏 / 关注 —— 全部云端同步（网易云账号）
   歌单收藏：/playlist/subscribe   t=1 收藏, t=2 取消
   歌手关注：/artist/sub            t=1 关注, t=2 取消
   列表拉取：/artist/sublist（关注歌手）
             /user/playlist（uid 取当前账号，subscribed=true 的即收藏歌单）
   ============================================================ */

var favArtists = [];      // 云端关注歌手 [{ nid, name, cover, subs }]
var favPlaylists = [];    // 云端收藏歌单 [{ nid, name, cover, artist, trackCount }]
var favPlaylistIds = new Set();  // 已收藏歌单 id，用于按钮状态（O(1) 判断）
var favLoadedFor = null;         // 已拉取收藏数据的 uid，避免重复请求
var favLoading = false;          // 云端收藏数据加载中
var favBusy = {};                // 防止同一目标重复提交（按 id 锁）

var ICON_HEART_HOLLOW = '<svg class="ic" viewBox="0 0 24 24"><path d="M12 20.3s-6.9-4.3-9.2-8.6C.9 8.1 2.6 4.4 6 4.4c2 0 3.4 1.1 6 3.5 2.6-2.4 4-3.5 6-3.5 3.4 0 5.1 3.7 3.2 7.3-2.3 4.3-9.2 8.6-9.2 8.6z"/></svg>';
var ICON_HEART_SOLID  = '<svg class="ic" viewBox="0 0 24 24"><path d="M12 20.3s-6.9-4.3-9.2-8.6C.9 8.1 2.6 4.4 6 4.4c2 0 3.4 1.1 6 3.5 2.6-2.4 4-3.5 6-3.5 3.4 0 5.1 3.7 3.2 7.3-2.3 4.3-9.2 8.6-9.2 8.6z" fill="currentColor" stroke="none"/></svg>';

/* 取一个可用的歌手名：过滤 undefined / null / 空 / 加载中 */
function safeArtistName(info) {
  const cands = [info && info.name, currentArtistName,
    ($('aName') && $('aName').textContent)];
  for (const c of cands) {
    const v = String(c == null ? '' : c).trim();
    if (v && v !== 'undefined' && v !== 'null' && v !== '加载中...') return v;
  }
  return '该歌手';
}

function isPlaylistFav(nid) { return favPlaylistIds.has(String(nid)); }
function isArtistFav(nid)   { return favArtists.some(a => String(a.nid) === String(nid)); }

/* 所有「收藏」相关 UI 的刷新入口 */
function refreshFavViews() {
  try { if (typeof syncDetailFavBtn === 'function') syncDetailFavBtn(); } catch (e) {}
  try { if (typeof syncArtistFavBtn === 'function') syncArtistFavBtn(); } catch (e) {}
  try { if (typeof renderAccountFavArtists === 'function') renderAccountFavArtists(); } catch (e) {}
  try { if (typeof renderAccountFavPlaylists === 'function') renderAccountFavPlaylists(); } catch (e) {}
  try { if (typeof renderSidebarLists === 'function') renderSidebarLists(); } catch (e) {}
}

/* 清除登录用户相关的收藏缓存 */
function resetFavState() {
  favArtists = []; favPlaylists = []; favPlaylistIds = new Set(); favLoadedFor = null;
  // 清理旧版本遗留的本地收藏数据（现改为纯云端）
  try { localStorage.removeItem('yin_fav_artists'); localStorage.removeItem('yin_fav_playlists'); } catch (e) {}
  refreshFavViews();
}

/* 需要登录的操作统一入口 */
function requireLogin(actionName) {
  if (isLoggedIn && userCookie) return true;
  if (isQqSource()) {
    toast('请先在「设置 → 音质」里粘贴 QQ 音乐 Cookie');
    return false;
  }
  toast(`请先登录网易云账号（${actionName}会同步到云端）`);
  if (typeof openLoginFor === 'function') openLoginFor(musicSource);
  else { const mask = $('loginMask'); if (mask) mask.classList.add('on'); if (typeof startQrLogin === 'function') startQrLogin(); }
  return false;
}

/* ---------- 拉取云端收藏数据 ---------- */
async function loadFavData(force) {
  if (!isLoggedIn) { resetFavState(); return; }
  if (!myUid) {
    try {
      const { profile } = await API.getAccount();
      myUid = profile.userId || null;
    } catch (e) {}
  }
  if (!myUid) { refreshFavViews(); return; }
  if (favLoadedFor === myUid && !force) { refreshFavViews(); return; }
  favLoadedFor = myUid;

  const [artists, playlists] = await Promise.all([
    API.getSubArtists().catch(() => null),
    API.getUserPlaylists(myUid).catch(() => null)
  ]);

  if (artists) {
    favArtists = artists.map(a => ({
      nid: a.id, name: String(a.name == null ? '' : a.name).trim() || '未知歌手',
      cover: normalizePic(a.picUrl || a.img1v1Url, 300),
      subs: (Array.isArray(a.alias) ? a.alias : []).filter(Boolean).join(' / ') || '',
      followCount: a.followersCount || a.follows || a.fansCount || 0
    }));
  }
  if (playlists) {
    // user/playlist 同时返回「我创建的」和「我收藏的」，这里只要真正收藏的（subscribed === true），
    // 避免与「我的歌单」重复
    favPlaylists = playlists
      .filter(p => p.subscribed === true && String(p.id) !== String(myUid))
      .map(p => ({
        nid: p.id, name: p.name || '未命名歌单',
        cover: normalizePic(p.coverImgUrl, 300),
        artist: p.creator ? `歌单 · ${p.creator.nickname}` : '歌单',
        trackCount: p.trackCount || 0
      }));
    favPlaylistIds = new Set(favPlaylists.map(p => String(p.nid)));
  }
  refreshFavViews();
  if (typeof renderAccountFavArtists === 'function') renderAccountFavArtists();
  if (typeof renderAccountFavPlaylists === 'function') renderAccountFavPlaylists();
}

/* ---------- 收藏 / 取消收藏歌单 ---------- */
async function toggleFavPlaylist(item) {
  if (!item || !item.nid) return null;
  if (!requireLogin('收藏歌单')) return null;
  const nid = String(item.nid);
  if (favBusy[nid]) return null;
  const on = isPlaylistFav(nid);
  const t = on ? 2 : 1;   // 1 = 收藏, 2 = 取消
  favBusy[nid] = true;
  try {
    const res = await API.subscribePlaylist(item.nid, t);
    const msg = (res && (res.message || res.msg)) || '';

    if (res && (res.code === 200 || res.code === 0)) {
      // 回读校验：确认云端真的变了，避免"返回成功但没生效"
      const applied = await verifyPlaylistSub(item.nid, !on);
      if (!applied) {
        toast(sourceName() + '未实际生效（可能触发风控），请稍后在 App 内操作一次后重试');
        return null;
      }
      if (on) {
        favPlaylistIds.delete(nid);
        favPlaylists = favPlaylists.filter(p => String(p.nid) !== nid);
      } else {
        favPlaylistIds.add(nid);
        favPlaylists.unshift({
          nid: item.nid, name: item.name || '未命名歌单', cover: item.cover || '',
          artist: item.artist || '歌单', trackCount: item.trackCount || 0
        });
      }
      refreshFavViews();
      toast(on ? '已取消收藏（云端已同步）' : ('已收藏，可在 ' + sourceName() + ' App 查看'));
      return !on;
    }

    if (res && res.code === 405) {
      toast(sourceName() + '风控拦截了收藏操作：请先在 App 里手动收藏任意歌单一次，再回来重试');
    } else if (res && res.code === 301) {
      toast('登录已失效，请重新登录');
    } else {
      toast('操作失败：' + (msg || '请稍后重试'));
    }
    return null;
  } catch (e) {
    toast('操作失败：' + e.message);
    return null;
  } finally {
    favBusy[nid] = false;
  }
}

/* ---------- 关注 / 取消关注歌手 ---------- */
async function toggleFavArtist(info) {
  if (!info || !info.nid) return null;
  if (!requireLogin('关注歌手')) return null;
  const nid = String(info.nid);
  if (favBusy[nid]) return null;
  const on = isArtistFav(nid);
  const t = on ? 2 : 1;
  favBusy[nid] = true;
  try {
    const res = await API.subArtist(info.nid, t);
    if (res && (res.code === 200 || res.code === 0)) {
      // 回读校验：以云端关注列表为准
      const applied = await verifyArtistSub(info.nid, !on);
      if (!applied) {
        toast('云端未生效，请稍后重试');
        return null;
      }
      if (on) {
        favArtists = favArtists.filter(a => String(a.nid) !== nid);
      } else {
        const cov = info.cover || currentArtistCover || (($('aCover') && $('aCover').getAttribute('src')) || '');
        favArtists.unshift({
          nid: info.nid,
          name: safeArtistName(info),
          cover: cov || '', subs: info.subs || ''
        });
      }
      refreshFavViews();
      const safeName = safeArtistName(info);
      toast(on ? `已取消关注「${safeName}」（云端已同步）` : `已关注「${safeName}」（云端已同步）`);
      return !on;
    }
    const msg = (res && (res.message || res.msg)) || '';
    if (res && res.code === 405) {
      toast(sourceName() + '提示操作过于频繁，请稍等 1 分钟后再试');
    } else {
      toast('操作失败：' + (msg || '请稍后重试'));
    }
    return null;
  } catch (e) {
    toast('操作失败：' + e.message);
    return null;
  } finally {
    favBusy[nid] = false;
  }
}

/* 回读校验：确认歌单收藏状态真的变成 want */
async function verifyPlaylistSub(nid, want) {
  if (isQqSource()) return true;
  try {
    const res = await API.fetch(`${API_BASE}/playlist/detail?id=${nid}`);
    const data = await res.json();
    const pl = data && data.playlist;
    if (!pl) return false;
    return pl.subscribed === true ? !!want : !want;
  } catch (e) {
    return false;
  }
}

/* 回读校验：确认歌手关注状态真的变成 want */
async function verifyArtistSub(nid, want) {
  try {
    const list = await API.getSubArtists();
    const has = list.some(a => String(a.id) === String(nid));
    return want ? has : !has;
  } catch (e) {
    return false;
  }
}

/* 按钮外观 */
function paintFavBtn(btn, on, onText, offText) {
  if (!btn) return;
  btn.innerHTML = (on ? ICON_HEART_SOLID : ICON_HEART_HOLLOW) + `<span>${on ? onText : offText}</span>`;
  btn.classList.toggle('on', !!on);
}

/* ---------- 歌单详情页按钮 ---------- */
function syncDetailFavBtn() {
  const btn = $('detailFavBtn');
  if (!btn) return;
  const item = currentDetailItem;
  const supported = item && item.source === 'playlist' && item.nid;
  btn.style.display = supported ? '' : 'none';
  if (!supported) return;
  paintFavBtn(btn, isPlaylistFav(item.nid), '已收藏', '收藏');
}

$('detailFavBtn') && $('detailFavBtn').addEventListener('click', async (e) => {
  e.stopPropagation();
  const item = currentDetailItem;
  if (!item || !item.nid || item.source !== 'playlist') { toast('当前内容不支持收藏'); return; }
  const btn = $('detailFavBtn');
  if (btn) btn.style.opacity = '.5';
  await toggleFavPlaylist(item);
  if (btn) btn.style.opacity = '1';
});

/* ---------- 歌手页按钮 ---------- */
function syncArtistFavBtn() {
  const btn = $('aFavBtn');
  if (!btn) return;
  paintFavBtn(btn, currentArtistId ? isArtistFav(currentArtistId) : false, '已关注', '关注');
}

$('aFavBtn') && $('aFavBtn').addEventListener('click', async (e) => {
  e.stopPropagation();
  if (!currentArtistId) return;
  const btn = $('aFavBtn');
  if (btn) btn.style.opacity = '.5';

  // 歌手信息可能还没拉回来（详情接口慢/失败），点关注时补一次，保证名字不是 undefined
  if (!currentArtistName || currentArtistName === '加载中...') {
    await ensureArtistInfo(currentArtistId);
  }

  await toggleFavArtist({
    nid: currentArtistId,
    name: currentArtistName || undefined,
    cover: currentArtistCover || undefined,
    subs: currentArtistSubs || undefined
  });
  if (btn) btn.style.opacity = '1';
});

/* 补拉歌手基础信息（仅当缺失时） */
async function ensureArtistInfo(id) {
  if (!id) return;
  try {
    const r = await API.fetch(`${API_BASE}/artist/detail?id=${id}`);
    const d = await r.json();
    const art = d && d.data && d.data.artist;
    if (art) {
      currentArtistName = art.name || currentArtistName;
      currentArtistCover = currentArtistCover || normalizePic(art.cover, 800);
      currentArtistSubs = ((art.alias || []).join(' / ')) || currentArtistSubs;
      if (currentArtistId === id) syncArtistFavBtn();
      return;
    }
  } catch (err) {}
  try {
    const r2 = await API.fetch(`${API_BASE}/artists?id=${id}`);
    const d2 = await r2.json();
    if (d2 && d2.artist) {
      currentArtistName = currentArtistName || d2.artist.name;
      currentArtistCover = currentArtistCover || normalizePic(d2.artist.img1v1Url, 800);
    }
  } catch (err) {}
}
