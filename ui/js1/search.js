/* ============================================================
   搜索 & 联想
   ============================================================ */

function escSuggest(str) {
  return String(str || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function highlight(text, keyword) {
  if (!keyword) return escSuggest(text);
  const regex = new RegExp(`(${keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
  return escSuggest(text).replace(regex, '<span class="match">$1</span>');
}

var fetchSuggestions = async function(kw) {
  const suggestBox = $('suggestBox');
  if (!kw) { suggestBox.classList.remove('show'); return; }
  if (suggestAbort) suggestAbort.abort();
  suggestAbort = new AbortController();

  try {
    const res = await API.fetchFor(searchSource, `/search/suggest?keywords=${encodeURIComponent(kw)}`, { signal: suggestAbort.signal });
    const data = await res.json();
    if (data && data.result) {
      renderSuggestions(data.result, kw);
    } else {
      suggestBox.innerHTML = `<div class="suggest-empty">未找到相关结果</div>`;
      suggestBox.classList.add('show');
      flatSuggestList = [];
    }
  } catch (e) {
    if (e.name !== 'AbortError') suggestBox.classList.remove('show');
  }
};

function renderSuggestions(result, keyword) {
  const suggestBox = $('suggestBox');
  suggestBox.innerHTML = '';
  flatSuggestList = [];
  activeSuggestIndex = -1;

  let hasData = false;

  if (result.artists && result.artists.length > 0) {
    hasData = true;
    const group = document.createElement('div');
    group.className = 'suggest-group';
    group.innerHTML = `<div class="group-title">歌手</div>`;
    
    result.artists.slice(0, 4).forEach(artist => {
      const item = createSuggestItem('artist', artist.name, '歌手', artist.id, artist.picUrl || artist.img1v1Url, keyword);
      group.appendChild(item);
      flatSuggestList.push({ el: item, type: 'artist', data: artist });
    });
    suggestBox.appendChild(group);
  }

  if (result.songs && result.songs.length > 0) {
    hasData = true;
    const group = document.createElement('div');
    group.className = 'suggest-group';
    group.innerHTML = `<div class="group-title">单曲</div>`;
    
    result.songs.slice(0, 4).forEach(song => {
      const artists = song.artists ? song.artists.map(a => a.name).join(' / ') : '未知';
      const item = createSuggestItem('song', song.name, artists, song.id, song.album ? song.album.picUrl : null, keyword);
      group.appendChild(item);
      flatSuggestList.push({ el: item, type: 'song', data: song });
    });
    suggestBox.appendChild(group);
  }

  if (hasData) suggestBox.classList.add('show');
  else {
    suggestBox.innerHTML = `<div class="suggest-empty">未找到相关结果</div>`;
    suggestBox.classList.add('show');
  }
}

function createSuggestItem(type, title, subtitle, id, pic, keyword) {
  const div = document.createElement('div');
  div.className = 'suggest-item';
  
  let iconHtml = '';
  if (pic) {
    iconHtml = `<img src="${normalizePic(pic, 64)}" referrerpolicy="no-referrer" onerror="this.style.display='none'">`;
  } else {
    iconHtml = type === 'artist' ? '👤' : '♪';
  }

  div.innerHTML = `
    <div class="suggest-icon">${iconHtml}</div>
    <div class="suggest-text">${highlight(title, keyword)}<span class="suggest-sub">${escSuggest(subtitle)}</span></div>
  `;

  div.addEventListener('click', () => {
    $('searchInput').value = '';
    $('suggestBox').classList.remove('show');
    $('searchInput').blur();
    if (type === 'artist') {
      loadArtistData(id, searchSource);
    } else {
      $('searchInput').value = title;
      doSearch();
    }
  });

  return div;
}

$('searchInput').addEventListener('input', (e) => {
  const kw = e.target.value.trim();
  clearTimeout(suggestDebounce);
  suggestDebounce = setTimeout(() => { fetchSuggestions(kw); }, 300);
});

$('searchInput').addEventListener('keydown', (e) => {
  const suggestBox = $('suggestBox');
  if (!suggestBox.classList.contains('show') || flatSuggestList.length === 0) {
    if (e.key === 'Enter') { e.preventDefault(); doSearch(); }
    return;
  }

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    activeSuggestIndex = (activeSuggestIndex + 1) % flatSuggestList.length;
    flatSuggestList.forEach((item, i) => item.el.classList.toggle('active', i === activeSuggestIndex));
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    activeSuggestIndex = (activeSuggestIndex - 1 + flatSuggestList.length) % flatSuggestList.length;
    flatSuggestList.forEach((item, i) => item.el.classList.toggle('active', i === activeSuggestIndex));
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (activeSuggestIndex >= 0 && activeSuggestIndex < flatSuggestList.length) {
      flatSuggestList[activeSuggestIndex].el.click();
    } else {
      suggestBox.classList.remove('show');
      doSearch();
    }
  } else if (e.key === 'Escape') {
    suggestBox.classList.remove('show');
  }
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.search-hero')) $('suggestBox').classList.remove('show');
});

var searchTabs = document.querySelectorAll('.search-tab');
var searchTabIndicator = $('searchTabIndicator');
var searchSlider = $('searchSlider');

function switchSearchTab(index) {
  currentSearchIndex = index;
  searchTabs.forEach((t, i) => t.classList.toggle('active', i === index));
  
  const tab = searchTabs[index];
  if (tab) {
    searchTabIndicator.style.width = tab.offsetWidth + 'px';
    searchTabIndicator.style.transform = `translateX(${tab.offsetLeft}px)`;
  }
  
  searchSlider.style.transform = `translateX(-${index * 20}%)`;
  searchType = searchTabs[index].dataset.type;
}

searchTabs.forEach((tab, i) => {
  tab.addEventListener('click', () => switchSearchTab(i));
});

/* 搜索源切换：独立于播放音源，可以把 QQ 和网易云的歌搜出来混进同一个队列 */
var searchSourceBtns = document.querySelectorAll('#searchSourceTabs button');
function syncSearchSourceUI() {
  searchSourceBtns.forEach(function (b) {
    var on = b.dataset.source === searchSource;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
}
searchSourceBtns.forEach(function (b) {
  b.addEventListener('click', function () {
    var next = b.dataset.source === 'qq' ? 'qq' : 'netease';
    if (next === searchSource) return;
    searchSource = next;
    Store.set('search_source', next);
    syncSearchSourceUI();
    if ($('searchInput').value.trim()) doSearch();
  });
});
syncSearchSourceUI();

/* 每个 tab 一个请求，谁先回来先渲染谁 —— 当前选中的 tab 最先发，看起来快很多 */
var SEARCH_TYPE_DEF = {
  song: { api: 1, key: 'song' },
  playlist: { api: 1000, key: 'playlist' },
  album: { api: 10, key: 'album' },
  artist: { api: 100, key: 'artist' },
  mv: { api: 1004, key: 'mv' }
};

async function fetchSearchType(key, kw) {
  const def = SEARCH_TYPE_DEF[key];
  if (!def) return;
  const res = await API.fetchFor(searchSource, `/cloudsearch?keywords=${encodeURIComponent(kw)}&type=${def.api}&limit=30`);
  const data = await res.json();
  const r = data.result || {};

  if (key === 'song') {
    const list = r.songs || r.song || [];
    searchResults.song = list.map(s => {
      const artists = (s.ar || s.artists || []).map(a => a.name).join(' / ') || '未知';
      const albumName = (s.al && s.al.name) || (s.album && s.album.name) || '';
      const pic = normalizePic((s.al && s.al.picUrl) || (s.album && s.album.picUrl) || '');
      return {
        id: ++uid, nid: s.id, name: s.name || '未知歌曲', artist: albumName ? `${artists} · ${albumName}` : artists,
        _artists: artists, _album: albumName,
        url: null, cover: pic || null, hasExternalCover: !!pic, lyrics: [], dur: (s.dt || s.duration || 0) / 1000, base: '', source: searchSource
      };
    });
  } else if (key === 'playlist') {
    searchResults.playlist = (r.playlists || []).map(p => ({
      id: ++uid, nid: p.id, name: p.name, artist: `歌单 · ${(p.creator && p.creator.nickname) || '未知'}`,
      cover: normalizePic(p.coverImgUrl), hasExternalCover: true, lyrics: [], dur: 0, source: 'playlist', apiSource: searchSource
    }));
  } else if (key === 'album') {
    searchResults.album = (r.albums || []).map(p => ({
      id: ++uid, nid: p.id, name: p.name, artist: `专辑 · ${(p.artist && p.artist.name) || '未知'}`,
      cover: normalizePic(p.picUrl), hasExternalCover: true, lyrics: [], dur: 0, source: 'album', apiSource: searchSource
    }));
  } else if (key === 'artist') {
    searchResults.artist = (r.artists || []).map(p => ({
      id: ++uid, nid: p.id, name: p.name, artist: `歌手 · ${(p.alias || []).join(' / ') || '热门歌曲'}`,
      cover: normalizePic(p.picUrl || p.img1v1Url), hasExternalCover: true, lyrics: [], dur: 0, source: 'artist', apiSource: searchSource
    }));
  } else if (key === 'mv') {
    searchResults.mv = (r.mvs || r.mv || []).map(p => ({
      id: ++uid, nid: p.id, name: p.name, artist: `MV · ${p.artistName || '未知'}`,
      cover: normalizePic(p.cover || p.imgurl16v9 || p.picUrl), hasExternalCover: true, lyrics: [], dur: (p.duration || 0) / 1000, source: 'mv', apiSource: searchSource
    }));
  }
}

async function doSearch() {
  const kw = $('searchInput').value.trim();
  if (!kw) { hideSearchError(); searchResults = { song: [], playlist: [], album: [], artist: [], mv: [] }; renderSearchGrid(); return; }
  hideSearchError();
  const btn = $('searchBtn'); btn.disabled = true; const oldText = btn.textContent; btn.textContent = '搜索中...';

  const order = [searchType].concat(Object.keys(SEARCH_TYPE_DEF).filter(k => k !== searchType));

  try {
    /* 当前 tab 单独先发、先渲染 */
    await fetchSearchType(order[0], kw);
    renderSearchGrid();

    /* 其余并行，回一批刷一批 */
    await Promise.all(order.slice(1).map(k => fetchSearchType(k, kw).then(() => renderSearchGrid()).catch(() => {})));

    renderSearchGrid();
    const noPicSongs = searchResults.song.filter(s => !s.cover);
    if (noPicSongs.length > 0) fetchSongDetails(noPicSongs);
  } catch (e) {
    showSearchError('搜索失败：' + e.message);
  } finally {
    btn.disabled = false; btn.textContent = oldText;
  }
}

async function fetchSongDetails(songsToUpdate) {
  if (!songsToUpdate.length) return;
  const ids = songsToUpdate.slice(0, 50).map(s => s.nid).join(',');
  const src = (songsToUpdate[0] && songsToUpdate[0].source) || searchSource;
  try {
    const res = await API.fetchFor(src, `/song/detail?ids=${ids}`);
    const data = await res.json();
    if (data && data.songs && data.songs.length) {
      let updated = false;
      data.songs.forEach(ds => {
        const target = searchResults.song.find(s => s.nid === ds.id);
        if (target && !target.cover) {
          let rawPic = (ds.al && ds.al.picUrl) || (ds.album && ds.album.picUrl) || '';
          const pic = normalizePic(rawPic);
          if (pic) { target.cover = pic; updated = true; }
        }
      });
      if (updated) renderSearchGrid();
    }
  } catch(e) {}
}

async function fetchDetailCovers(songsToUpdate, src) {
  const ids = songsToUpdate.slice(0, 50).map(s => s.nid).join(',');
  const useSrc = src || (songsToUpdate[0] && songsToUpdate[0].source) || musicSource;
  try {
    const res = await API.fetchFor(useSrc, `/song/detail?ids=${ids}`);
    const data = await res.json();
    if (data && data.songs && data.songs.length) {
      let updated = false;
      data.songs.forEach(ds => {
        const target = detailSongs.find(s => s.nid === ds.id);
        if (target && !target.cover) {
          let rawPic = (ds.al && ds.al.picUrl) || (ds.album && ds.album.picUrl) || '';
          const pic = normalizePic(rawPic);
          if (pic) { target.cover = pic; updated = true; }
        }
      });
      if (updated) renderCards($('detailGridList'), detailSongs, true);
    }
  } catch(e) {}
}
