/* ============================================================
   歌单 / 专辑 / 歌手页
   ============================================================ */

var currentDetailItem = null;

async function loadDetailView(item) {
  currentDetailCover = item.cover;
  currentDetailItem = item;
  /* 先把页面的文字与封面写好再转场：转场要读标题/副标题的最终位置，
     晚一步写就会读到上一条内容的高度，落点会跳一下 */
  $('detailSub').textContent = '加载中...';
  $('detailName').textContent = item.name;
  $('detailNavTitle').textContent = item.name;
  $('detailDesc').textContent = item.artist;
  if (item.cover) $('detailCover').src = item.cover;
  else $('detailCover').removeAttribute('src');
  $('detailGridList').innerHTML = '';
  detailSongs = [];
  /* 新页面从顶部开始：残留的 scrollTop 会让标题/封面在转场里的落点和
     最终位置差一段，落定瞬间会看到内容往上跳 */
  var ds = document.querySelector('#detailView .detail-scroll');
  if (ds) ds.scrollTop = 0;
  setView('detail');
  if (typeof syncDetailFavBtn === 'function') syncDetailFavBtn();
  if (typeof syncDetailDownloadBtn === 'function') syncDetailDownloadBtn();

  if (bgMode === 'cover' || bgMode === 'fluid') updateGlobalBg(item.cover);
  
  const detailSource = item.apiSource || musicSource;
  try {
    let apiUrl = '';
    if (item.source === 'playlist') apiUrl = `${apiBaseFor(detailSource)}/playlist/track/all?id=${item.nid}&limit=1000`;
    else if (item.source === 'album') apiUrl = `${apiBaseFor(detailSource)}/album?id=${item.nid}`;
    
    if (!apiUrl) { toast('未知内容类型'); return; }
    
    const res = await API.fetch(apiUrl);
    const data = await res.json();
    let rawSongs = [];
    if (item.source === 'playlist' && data.songs) rawSongs = data.songs;
    else if (item.source === 'album' && data.songs) rawSongs = data.songs;
    
    if (!rawSongs || !rawSongs.length) {
      toast('该列表暂无歌曲'); $('detailSub').textContent = '0 首歌曲';
      if (typeof syncDetailDownloadBtn === 'function') syncDetailDownloadBtn();
      return;
    }
    
    detailSongs = rawSongs.map(s => {
      const artists = (s.ar || s.artists || []).map(a => a.name).join(' / ') || '未知';
      const albumName = (s.al && s.al.name) || (s.album && s.album.name) || '';
      let rawPic = (s.al && s.al.picUrl) || (s.album && s.album.picUrl) || '';
      const pic = normalizePic(rawPic);
      return {
        id: ++uid, nid: s.id, name: s.name || '未知歌曲',
        artist: albumName ? `${artists} · ${albumName}` : artists,
        _artists: artists, _album: albumName,
        url: null, cover: pic || null, hasExternalCover: !!pic,
        lyrics: [], dur: (s.dt || s.duration || 0) / 1000, base: '', source: detailSource
      };
    });
    
    /* 转场还在飞的时候先别塞几百张卡片：一次性布局会把动画挤掉帧 */
    if (document.body.classList.contains('zoom-playing')) {
      await new Promise(function (r) {
        window.addEventListener('zoom-done', r, { once: true });
        setTimeout(r, 900);
      });
    }
    $('detailSub').textContent = `${detailSongs.length} 首歌曲`;
    renderCards($('detailGridList'), detailSongs, true);
    
    const noPicSongs = detailSongs.filter(s => !s.cover);
    if (noPicSongs.length) fetchDetailCovers(noPicSongs, detailSource);
    
  } catch (e) {
    toast('加载详情失败：' + e.message);
    $('detailSub').textContent = '加载失败';
  }
}

var currentArtistId = null, currentArtistName = '', currentArtistCover = '', currentArtistSubs = '', currentArtistSource = 'netease';

async function loadArtistData(id, source) {
  currentArtistSource = (source === 'qq' || source === 'netease') ? source : musicSource;
  var as = document.querySelector('#artistView .artist-scroll');
  if (as) as.scrollTop = 0;
  setView('artist');
  currentArtistId = id; currentArtistName = ''; currentArtistCover = ''; currentArtistSubs = '';
  if (typeof syncArtistFavBtn === 'function') syncArtistFavBtn();
  
  $('aName').textContent = '加载中...';
  $('aSongList').innerHTML = ''; $('aAlbumList').innerHTML = ''; $('aMvList').innerHTML = '';

  try {
    // allSettled：任一接口失败不影响其他数据与歌手信息
    const settled = await Promise.allSettled([
      API.fetchFor(currentArtistSource, `/artist/detail?id=${id}`).then(r=>r.json()),
      API.fetchFor(currentArtistSource, `/artists?id=${id}`).then(r=>r.json()),
      API.fetchFor(currentArtistSource, `/artist/album?id=${id}&limit=50`).then(r=>r.json()),
      API.fetchFor(currentArtistSource, `/artist/mv?id=${id}&limit=30`).then(r=>r.json())
    ]);
    const pick = i => (settled[i].status === 'fulfilled' ? settled[i].value : {}) || {};
    const detail = pick(0), sRes = pick(1), aRes = pick(2), mRes = pick(3);

    if (detail.code === 200 && detail.data && detail.data.artist) {
      const art = detail.data.artist;
      $('aName').textContent = art.name;
      const cov = normalizePic(art.cover || (sRes.artist && sRes.artist.img1v1Url), 800);
      $('aCover').src = cov;
      currentArtistName = art.name;
      currentArtistCover = cov;
      currentArtistSubs = (art.alias || []).join(' / ');
      if (typeof updateGlobalBg === 'function') updateGlobalBg(cov);
      if (currentArtistId === id && typeof syncArtistFavBtn === 'function') syncArtistFavBtn();
    } else if (sRes.artist) {
      // 兜底：artist/detail 不可用时用 artists 接口的信息
      $('aName').textContent = sRes.artist.name;
      currentArtistName = sRes.artist.name;
      currentArtistCover = normalizePic(sRes.artist.img1v1Url, 800);
      $('aCover').src = currentArtistCover;
      $('aCover').style.display = '';
      if (typeof updateGlobalBg === 'function') updateGlobalBg(currentArtistCover);
      if (currentArtistId === id && typeof syncArtistFavBtn === 'function') syncArtistFavBtn();
    }

    if (!currentArtistName) {
      const shown = ($('aName') && $('aName').textContent || '').trim();
      if (shown && shown !== '加载中...') currentArtistName = shown;
      if (currentArtistId === id && typeof syncArtistFavBtn === 'function') syncArtistFavBtn();
    }

    artistSongs = sRes.hotSongs || [];
    artistAlbums = aRes.hotAlbums || [];
    artistMVs = mRes.mvs || [];

    $('aStatSongs').textContent = `${artistSongs.length} 首热歌`;
    $('aStatAlbums').textContent = `${artistAlbums.length} 张专辑`;

    // 热门歌曲：两列卡片
    $('aSongList').innerHTML = artistSongs.slice(0, 6).map((s, i) => `
      <div class="artist-song-card" data-song-index="${i}">
        <img src="${normalizePic(s.al?.picUrl, 120)}" alt="">
        <div class="as-info">
          <div class="as-title">${esc(s.name)}</div>
          <div class="as-artist">${esc((s.ar || []).map(a => a.name).join(' / '))}</div>
        </div>
      </div>
    `).join('');

    $('aAlbumList').innerHTML = artistAlbums.slice(0, 15).map((a, i) => `
      <div class="a-album-card" data-album-index="${i}">
        <img class="a-album-cover" src="${normalizePic(a.picUrl, 300)}">
        <div class="a-album-title">${esc(a.name)}</div>
        <div class="a-album-year">${a.publishTime ? new Date(a.publishTime).getFullYear() : ''}</div>
      </div>
    `).join('');

    $('aMvList').innerHTML = artistMVs.slice(0, 10).map((m, i) => `
      <div class="a-mv-card" data-mv-index="${i}">
        <img class="a-mv-cover" src="${normalizePic(m.imgurl16v9, 400)}">
        <div class="a-mv-info"><div class="a-mv-title">${esc(m.name)}</div></div>
      </div>
    `).join('');

  } catch(e) {
    console.error(e);
  }
}

$('aSongList').addEventListener('click', (e) => {
  const row = e.target.closest('[data-song-index]');
  if (row) playArtistSong(+row.dataset.songIndex);
});
$('aAlbumList').addEventListener('click', (e) => {
  const card = e.target.closest('[data-album-index]');
  if (card) {
    const a = artistAlbums[+card.dataset.albumIndex];
    if (a) loadDetailView({ source: 'album', apiSource: currentArtistSource, nid: a.id, name: a.name, artist: '专辑', cover: normalizePic(a.picUrl) });
  }
});
$('aMvList').addEventListener('click', (e) => {
  const card = e.target.closest('[data-mv-index]');
  if (card) {
    const m = artistMVs[+card.dataset.mvIndex];
    if (m) playMV({ nid: m.id, name: m.name });
  }
});

$('aPlayAll').addEventListener('click', () => {
  if (artistSongs.length) playArtistSong(0);
});

$('artistView').addEventListener('click', (e) => {
  const more = e.target.closest('[data-modal]');
  if (more) openArtistModal(more.dataset.modal);
});

$('closeArtistModal').addEventListener('click', () => $('artistModal').classList.remove('on'));
$('artistModal').addEventListener('click', (e) => { if (e.target === $('artistModal')) $('artistModal').classList.remove('on'); });

window.openArtistModal = function(type) {
  const modal = $('artistModal'), title = $('artistModalTitle'), content = $('artistModalContent');
  
  if (type === 'songs') {
    title.textContent = '全部热门歌曲';
    content.innerHTML = `<div class="table-list">${artistSongs.map((s, i) => `
      <div class="table-row" data-song-index="${i}">
        <div class="table-index">${i + 1}</div>
        <div class="table-title-wrap">
          <img class="table-cover" src="${normalizePic(s.al?.picUrl, 100)}">
          <div style="min-width:0">
            <div class="table-title">${esc(s.name)}</div>
            <div class="table-artist">${esc(s.ar.map(a=>a.name).join(' / '))}</div>
          </div>
        </div>
        <div class="table-album">${esc(s.al?.name || '')}</div>
        <div class="table-time">${fmt(s.dt/1000)}</div>
      </div>
    `).join('')}</div>`;
    content.onclick = (ev) => {
      const row = ev.target.closest('[data-song-index]');
      if (row) { playArtistSong(+row.dataset.songIndex); modal.classList.remove('on'); }
    };
  } else if (type === 'albums') {
    title.textContent = '全部专辑';
    content.innerHTML = `<div class="grid-albums">${artistAlbums.map((a, i) => `
      <div class="a-album-card" style="width:100%" data-album-index="${i}">
        <img class="a-album-cover" src="${normalizePic(a.picUrl, 300)}">
        <div class="a-album-title">${esc(a.name)}</div>
      </div>
    `).join('')}</div>`;
    content.onclick = (ev) => {
      const card = ev.target.closest('[data-album-index]');
      if (card) {
        const a = artistAlbums[+card.dataset.albumIndex];
        modal.classList.remove('on');
        if (a) loadDetailView({ source: 'album', apiSource: currentArtistSource, nid: a.id, name: a.name, artist: '专辑', cover: normalizePic(a.picUrl) });
      }
    };
  } else if (type === 'mvs') {
    title.textContent = '全部音乐视频';
    content.innerHTML = `<div class="grid-mvs">${artistMVs.map((m, i) => `
      <div class="a-mv-card" style="width:100%" data-mv-index="${i}">
        <img class="a-mv-cover" src="${normalizePic(m.imgurl16v9, 400)}">
        <div class="a-mv-info"><div class="a-mv-title">${esc(m.name)}</div></div>
      </div>
    `).join('')}</div>`;
    content.onclick = (ev) => {
      const card = ev.target.closest('[data-mv-index]');
      if (card) {
        const m = artistMVs[+card.dataset.mvIndex];
        modal.classList.remove('on');
        if (m) playMV({ nid: m.id, name: m.name });
      }
    };
  }
  content.scrollTop = 0;
  modal.classList.add('on');
};

window.playArtistSong = function(i) {
  if (!artistSongs[i]) return;
  songs = artistSongs.map(s => ({
    nid: s.id, name: s.name, artist: s.ar.map(a=>a.name).join(' / '),
    cover: normalizePic(s.al?.picUrl), source: currentArtistSource, lyrics: [], url: null, dur: (s.dt || 0) / 1000
  }));
  playSong(i, true);
};

$('detailBackBtn').addEventListener('click', () => setView('lib'));
$('artistBackBtn').addEventListener('click', () => setView('lib'));
$('queueBtn').addEventListener('click', () => { renderQueue(); $('queueMask').classList.add('on'); });
$('queueClose').addEventListener('click', () => $('queueMask').classList.remove('on'));
$('queueMask').addEventListener('click', e => { if (e.target === $('queueMask')) $('queueMask').classList.remove('on'); });
$('queueClear').addEventListener('click', () => {
  songs = []; cur = -1; audio.pause(); audio.removeAttribute('src');
  renderQueue(); updateNowPlaying(); refreshAllGrids(); syncPlayIcon(); Store.savePlaylist(); toast('已清空队列');
});

var handleHomeGridClick = (e, list) => {
  const card = e.target.closest('.card'); if (!card) return;
  const i = +card.dataset.i; const item = list[i];
  if (!item) return;
  if (item.source === 'playlist' || item.source === 'album') loadDetailView(item);
};
$('homeGridList').addEventListener('click', e => handleHomeGridClick(e, homeList));
$('toplistGrid').addEventListener('click', e => handleHomeGridClick(e, toplistData));

$('searchSlider').addEventListener('click', e => {
  const card = e.target.closest('.card'); if (!card) return;
  const pane = card.closest('.search-pane'); if (!pane) return;
  const type = pane.id.replace('pane-', '');
  const i = +card.dataset.i; const item = searchResults[type][i];
  if (!item) return;
  
  const actEl = e.target.closest('[data-act]');
  if (actEl) {
    e.stopPropagation();
    const act = actEl.dataset.act;
    if (act === 'del') { searchResults[type].splice(i, 1); renderSearchGrid(); }
    else if (act === 'download') { if (window.DownloadManager) DownloadManager.openDialog([item]); }
    else if (act === 'queue') {
      /* 加入播放队列而不打断当前播放：网易云和 QQ 的歌可以同时留在同一个队列 */
      const dup = songs.some(s => String(s.nid) === String(item.nid) && s.source === item.source);
      if (dup) { toast('队列里已经有这首歌了'); return; }
      songs.push(Object.assign({}, item, { id: ++uid, url: null, lyrics: [], _lyricLoaded: false, loading: false }));
      renderQueue(); Store.savePlaylist();
      toast('已加入队列：' + item.name);
    }
    else if (act === 'lyric') { targetSongId = item.id; $('lyricInput').click(); }
    else if (act === 'cover') { targetSongId = item.id; $('coverInput').click(); }
    return;
  }
  
  if (item.source === 'mv') {
    playMV(item);
  } else if (item.source === 'artist') {
    if (!item.nid) return;
    loadArtistData(item.nid, item.apiSource || searchSource);
  } else if (item.source === 'playlist' || item.source === 'album') {
    loadDetailView(item);
  } else if (isOnlineSource(item.source) || item.source === 'local') {
    /* 非插播模式：从这首歌进入推荐模式，接着播相似歌曲 */
    if (playMode !== 'insert' && isOnlineSource(item.source) && typeof Radio !== 'undefined' && item.nid) {
      Radio.startFromSong(item);
      toast('已进入随心听：' + item.name);
      return;
    }
    /* 插播模式：只塞到当前歌曲后面，播完回原列表（Apple Music 的 Play Next） */
    if (playMode === 'insert' && cur >= 0 && songs.length && songs[cur]) {
      const s = Object.assign({}, item, { _insert: true, loading: false });
      songs.splice(cur + 1, 0, s);
      renderQueue();
      playSong(cur + 1, true);
      if ($('queueMask').classList.contains('on')) renderQueue();
      Store.savePlaylist();
      toast('已插播：' + s.name);
      return;
    }
    const songList = searchResults.song;
    const playIdx = songList.findIndex(x => x.nid === item.nid && x.source === item.source);
    if (playIdx !== -1) {
      songs = songList; playSong(playIdx, true);
      if ($('queueMask').classList.contains('on')) renderQueue();
    }
  }
});

$('detailGridList').addEventListener('click', e => {
  const card = e.target.closest('.card'); if (!card) return;
  const i = +card.dataset.i;
  songs = [...detailSongs]; playSong(i, true);
  if ($('queueMask').classList.contains('on')) renderQueue();
});

$('detailPlayAll').addEventListener('click', () => {
  if (!detailSongs.length) return;
  songs = [...detailSongs]; playSong(0, true);
  if ($('queueMask').classList.contains('on')) renderQueue();
});
