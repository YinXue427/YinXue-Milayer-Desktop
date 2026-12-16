/* ============================================================
   随心听（Radio）
   - 起点 7 首（仅登录用户）：
       · 我喜欢的音乐 随机 1 首
       · 官方四个榜单 各随机 1 首
       · 每日推荐 随机 1 首
       · 私人雷达 随机 1 首
     每次「换一批」重新随机
   - 点任意一首开播 → 以它为种子取 5 首相似歌曲接在后面
   - 播到链尾 → 以链尾那首为种子再取 5 首，一直延伸
   - 列表播完（任意队列）也会自动接着取相似歌曲
   - 搜索里点歌（非插播模式）直接进入推荐模式
   ============================================================ */

var radioChain = Store.get('radio_chain', false) === true;
var radioSeeds = [];
var _radioLoading = false;
var _radioBusy = false;
var _radioRetried = false;
var _tailCache = { nid: null, src: null, list: null };

/* ---- 网易云歌曲对象 → 播放器歌曲对象（与搜索页同一套字段） ---- */
function radioMapSong(s, src) {
  const artists = (s.ar || s.artists || []).map(a => a.name).join(' / ') || '未知';
  const alb = s.al || s.album || {};
  const pic = normalizePic(alb.picUrl || s.picUrl || '');
  return {
    id: ++uid,
    nid: s.id,
    name: s.name || '未知歌曲',
    artist: alb.name ? `${artists} · ${alb.name}` : artists,
    url: null,
    cover: pic || null,
    hasExternalCover: !!pic,
    lyrics: [],
    dur: (s.dt || s.duration || 0) / 1000,
    base: '',
    source: src || musicSource
  };
}

function radioPick(arr) {
  if (!arr || !arr.length) return null;
  return arr[Math.floor(Math.random() * arr.length)];
}

function radioDedupe(list, pool) {
  const seen = new Set(pool.map(s => String(s.nid)));
  return list.filter(s => {
    if (!s || !s.nid) return false;
    const k = String(s.nid);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/* ---- 相似 5 首 ---- */
async function radioFetchSimi(nid, src) {
  const s = (src === 'qq' || src === 'netease') ? src : musicSource;
  const res = await API.fetchFor(s, `/simi/song?id=${nid}&limit=5`);
  const j = await res.json();
  return (j.songs || []).map(function (x) { return radioMapSong(x, s); });
}

/* ============================================================
   起点 7 首
   ============================================================ */
async function radioSeedLiked() {
  let id = (typeof myUid !== 'undefined' && myUid) ? myUid : null;
  if (!id) {
    try { const { profile } = await API.getAccount(); id = profile.userId || null; } catch (e) {}
  }
  if (!id) return [];
  const list = await API.getLikedSongs(id);
  if (!list || !list.length) return [];
  const pool = list.slice();
  const out = [];
  for (let i = 0; i < 5 && pool.length; i++) {
    const one = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
    out.push(Object.assign(radioMapSong(one), { _from: '我喜欢的音乐' }));
  }
  return out;
}

async function radioSeedToplists() {
  const targets = [19723756, 3779629, 3778678, 2884035];
  let boards = (typeof toplistData !== 'undefined' ? toplistData : []).slice(0, 4);
  if (boards.length < 4) {
    try {
      const list = await API.getToplist();
      const picked = targets.map(id => list.find(x => x.id === id)).filter(Boolean);
      boards = (picked.length === 4 ? picked : list.slice(0, 4)).map(t => ({
        nid: t.id, name: t.name, artist: t.updateFrequency || '官方榜单'
      }));
    } catch (e) { return []; }
  }

  const results = await Promise.all(boards.slice(0, 4).map(async b => {
    try {
      const tracks = await API.getPlaylistTracks(b.nid, false);
      if (!tracks || !tracks.length) return [];
      const pool = tracks.slice();
      const out = [];
      for (let i = 0; i < 2 && pool.length; i++) {
        const one = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
        out.push(Object.assign(radioMapSong(one), { _from: b.name || '官方榜单' }));
      }
      return out;
    } catch (e) { return []; }
  }));
  return [].concat.apply([], results);
}

async function radioSeedDaily() {
  try {
    const list = await API.getDailyRecommend();
    if (!list || !list.length) return [];
    const pool = list.slice();
    const out = [];
    for (let i = 0; i < 5 && pool.length; i++) {
      const one = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
      out.push(Object.assign(radioMapSong(one), { _from: '每日推荐' }));
    }
    return out;
  } catch (e) { return []; }
}

async function radioSeedRadar() {
  try {
    const list = await API.getRadarSongs();
    if (!list || !list.length) return [];
    const pool = list.slice();
    const out = [];
    for (let i = 0; i < 5 && pool.length; i++) {
      const one = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
      out.push(Object.assign(radioMapSong(one), { _from: '私人雷达' }));
    }
    return out;
  } catch (e) { return []; }
}

/* ============================================================
   候选池：一次请求攒够 20+ 首，本地缓存一天
   「换一换」只重抽，不再打接口
   ============================================================ */
var RADIO_POOL_TTL = 24 * 60 * 60 * 1000;

function radioReadPool() {
  try {
    const p = Store.get('radio_pool', null);
    if (!p || !p.items || !p.items.length) return null;
    if (!p.t || (Date.now() - p.t) > RADIO_POOL_TTL) return null;
    return p.items;
  } catch (e) { return null; }
}

function radioWritePool(items) {
  try {
    Store.set('radio_pool', { t: Date.now(), items: items.map(x => ({
      nid: x.nid, name: x.name, artist: x.artist, cover: x.cover,
      hasExternalCover: x.hasExternalCover, dur: x.dur, source: x.source, _from: x._from
    })) });
  } catch (e) { }
}

/* 从池子里凑 7 首：榜单各来源各 1 首，其余来源各 1 首，不够再用剩下的补 */
function radioPickSeven(pool) {
  const bySrc = {};
  pool.forEach(s => {
    if (!s || !s.nid) return;
    const k = s._from || '其它';
    (bySrc[k] = bySrc[k] || []).push(s);
  });
  const used = new Set();
  const take = (key) => {
    const arr = bySrc[key];
    if (!arr || !arr.length) return null;
    let tries = 0;
    while (tries++ < arr.length) {
      const one = arr[Math.floor(Math.random() * arr.length)];
      if (!used.has(String(one.nid))) { used.add(String(one.nid)); return one; }
    }
    return null;
  };

  const out = [];
  const keys = Object.keys(bySrc);
  const boardKeys = keys.filter(k => /榜/.test(k));
  const otherKeys = keys.filter(k => !/榜/.test(k));
  /* 榜单最多要 4 个不同榜单 */
  boardKeys.slice(0, 4).forEach(k => { const one = take(k); if (one) out.push(one); });
  otherKeys.forEach(k => { const one = take(k); if (one) out.push(one); });

  const rest = pool.filter(s => s && s.nid && !used.has(String(s.nid)));
  while (out.length < 7 && rest.length) {
    const i = Math.floor(Math.random() * rest.length);
    const one = rest.splice(i, 1)[0];
    if (used.has(String(one.nid))) continue;
    used.add(String(one.nid));
    out.push(one);
  }
  /* 池子里的 id 可能是上次会话发的，重新编号避免和当前列表撞 */
  return out.slice(0, 7).map(s => Object.assign({}, s, { id: ++uid, lyrics: s.lyrics || [], url: s.url || null, base: s.base || '' }));
}

async function loadRadioSeeds(force) {
  if (!isLoggedIn) { radioSeeds = []; renderRadio(); return; }
  if (_radioLoading && !force) return;

  /* 先看缓存：一天内的池子直接抽，换一换也走这里，零请求 */
  const cached = radioReadPool();
  if (cached && cached.length >= 7) {
    radioSeeds = radioPickSeven(cached);
    renderRadio();
    return;
  }

  if (radioSeeds.length && !force) { renderRadio(); return; }
  _radioLoading = true;
  const empty = $('radioSeedEmpty');
  if (empty) { empty.style.display = 'flex'; empty.textContent = '正在从你的口味里挑 7 首…'; }

  const parts = await Promise.all([
    radioSeedLiked().catch(() => []),
    radioSeedToplists().catch(() => []),
    radioSeedDaily().catch(() => []),
    radioSeedRadar().catch(() => [])
  ]);

  const pool = radioDedupe([].concat.apply([], parts), []);
  _radioLoading = false;

  if (!pool.length && !_radioRetried) {
    _radioRetried = true;
    setTimeout(() => loadRadioSeeds(true), 1200);
    return;
  }
  _radioRetried = false;
  if (pool.length) radioWritePool(pool);
  radioSeeds = radioPickSeven(pool.length ? pool : []);
  renderRadio();
}

/* ============================================================
   链路
   ============================================================ */
async function radioStart(seed) {
  if (!seed || !seed.nid) return;
  if (window.Fade) Fade.cancelCross();
  const start = Object.assign({}, seed, { _radio: true });
  songs = [start];
  cur = -1;
  radioChain = true;
  Store.set('radio_chain', true);
  playSong(0, false);        /* 留在随心听页看链路，不强行跳全屏播放页 */
  toast('随心听开始：' + start.name);

  try {
    const simi = await radioFetchSimi(seed.nid, seed.source);
    const add = radioDedupe(simi, songs).slice(0, 5).map(s => Object.assign(s, { _radio: true }));
    songs = songs.concat(add);
  } catch (e) {}
  renderQueue();
  renderRadio();
  Store.savePlaylist();
}

/* 搜索点歌（非插播）直接进入推荐模式 */
function radioStartFromSong(item) {
  radioStart(item);
}

/* 链尾续接：以链尾那首为种子再取 5 首 */
function radioNext(cb) {
  if (_radioBusy) return;
  const tail = songs[songs.length - 1];
  if (!tail || !tail.nid) { cb && cb(-1); return; }
  _radioBusy = true;
  const cached = (_tailCache.nid === tail.nid && _tailCache.src === tail.source && _tailCache.list) ? _tailCache.list : null;
  const job = cached ? Promise.resolve(cached) : radioFetchSimi(tail.nid, tail.source);
  job.then(list => {
    const add = radioDedupe(list, songs).slice(0, 5).map(s => Object.assign(s, { _radio: true }));
    songs = songs.concat(add);
    renderQueue();
    renderRadio();
    Store.savePlaylist();
    _radioBusy = false;
    cb && cb(add.length ? songs.length - add.length : -1);
  }).catch(() => {
    _radioBusy = false;
    cb && cb(-1);
  });
}

function radioMaybeExtend() {
  if (!radioChain || _radioBusy) return;
  if (cur < 0 || !songs[cur] || !songs[cur]._radio) return;
  if (songs.length - 1 - cur > 1) return;
  radioNext(null);
}

/* 普通队列播到最后一首：提前把相似结果取好 */
function radioPrefetchTail() {
  if (radioChain) return;
  if (typeof mode !== 'undefined' && mode === 'one') return;
  const last = songs[songs.length - 1];
  if (!last || !last.nid) return;
  if (_tailCache.nid === last.nid && _tailCache.src === last.source) return;
  _tailCache = { nid: last.nid, src: last.source, list: null };
  radioFetchSimi(last.nid, last.source).then(l => {
    if (_tailCache.nid === last.nid && _tailCache.src === last.source) _tailCache.list = l;
  }).catch(() => {});
}

/* 列表播完：接着取相似歌曲，进入推荐模式 */
async function radioEnterTail() {
  const last = songs[songs.length - 1];
  if (!last || !last.nid) return -1;
  const cached = (_tailCache.nid === last.nid && _tailCache.src === last.source && _tailCache.list) ? _tailCache.list : null;
  let list = cached;
  if (!list) {
    try { list = await radioFetchSimi(last.nid, last.source); } catch (e) { return -1; }
  }
  const add = radioDedupe(list, songs).slice(0, 5).map(s => Object.assign(s, { _radio: true }));
  if (!add.length) return -1;
  const at = songs.length;
  songs = songs.concat(add);
  radioChain = true;
  Store.set('radio_chain', true);
  renderQueue();
  renderRadio();
  Store.savePlaylist();
  return at;
}

function radioStop() {
  radioChain = false;
  Store.set('radio_chain', false);
  renderRadio();
  toast('已停止随心听');
}

/* ============================================================
   渲染
   ============================================================ */
function renderRadio() {
  const grid = $('radioSeeds');
  const empty = $('radioSeedEmpty');
  const login = $('radioLogin');
  const title = $('radioSeedTitle');

  /* 未登录：只给登录入口 */
  if (!isLoggedIn) {
    if (title) title.textContent = '登录后为你挑 7 首';
    if (login) login.style.display = 'flex';
    if (grid) grid.innerHTML = '';
    if (empty) empty.style.display = 'none';
  } else {
    if (login) login.style.display = 'none';
    if (grid && typeof renderCards === 'function') {
      renderCards(grid, radioSeeds, true);
      /* 来源角标 */
      Array.from(grid.querySelectorAll('.card')).forEach((c, i) => {
        const f = radioSeeds[i] && radioSeeds[i]._from;
        if (f) {
          const b = document.createElement('span');
          b.className = 'rc-src';
          b.textContent = f;
          c.appendChild(b);
        }
      });
    }
    if (title) title.textContent = radioSeeds.length ? `为你挑的 ${radioSeeds.length} 首` : '为你挑的 7 首';
    if (empty) {
      empty.style.display = radioSeeds.length ? 'none' : 'flex';
      if (!radioSeeds.length && !_radioLoading) empty.textContent = '点右上角「换一批」重新挑';
    }
  }

  const block = $('radioChainBlock');
  const listEl = $('radioChainList');
  if (!block || !listEl) return;

  const inChain = radioChain && cur >= 0 && songs[cur] && songs[cur]._radio;
  block.style.display = inChain ? '' : 'none';
  if (!inChain) { listEl.innerHTML = ''; return; }

  const from = Math.max(0, cur);
  const view = songs.slice(from, from + 12);
  listEl.innerHTML = view.map((s, k) => {
    const idx = from + k;
    return `<div class="rc-row${idx === cur ? ' on' : ''}" data-idx="${idx}">
      <div class="rc-no">${idx === cur ? '<span class="rc-eq"><i></i><i></i><i></i></span>' : (k + 1)}</div>
      <div class="rc-cover" style="${s.cover ? `background-image:url(&quot;${s.cover}&quot;)` : ''}"></div>
      <div class="rc-meta">
        <div class="rc-name">${esc(s.name)}</div>
        <div class="rc-artist">${esc(s.artist)}</div>
      </div>
      <div class="rc-dur">${s.dur ? fmt(s.dur) : ''}</div>
    </div>`;
  }).join('');
}

/* ---- 交互 ---- */
(function () {
  const grid = $('radioSeeds');
  if (grid) grid.addEventListener('click', e => {
    const card = e.target.closest('.card');
    if (!card) return;
    const item = radioSeeds[+card.dataset.i];
    if (item) radioStart(item);
  });

  const refresh = $('radioRefresh');
  if (refresh) refresh.addEventListener('click', () => {
    if (!isLoggedIn) { toast(isQqSource() ? '先在设置里粘贴 QQ Cookie' : '登录后才能挑推荐'); openRadioLogin(); return; }
    radioSeeds = [];
    loadRadioSeeds(true);
  });

  const stop = $('radioStop');
  if (stop) stop.addEventListener('click', radioStop);

  const listEl = $('radioChainList');
  if (listEl) listEl.addEventListener('click', e => {
    const row = e.target.closest('.rc-row');
    if (!row) return;
    const idx = +row.dataset.idx;
    if (idx >= 0 && idx < songs.length) playSong(idx, true);
  });

  const loginBtn = $('radioLoginBtn');
  if (loginBtn) loginBtn.addEventListener('click', openRadioLogin);
})();

function openRadioLogin() {
  if (isQqSource()) { toast('请在「设置 → 音质」里粘贴 QQ 音乐 Cookie'); return; }
  const mask = $('loginMask');
  if (mask) mask.classList.add('on');
  if (typeof startQrLogin === 'function') startQrLogin();
}

/* 登录成功后由 login-qrcode / devcookie 兜底刷新 */
setInterval(function () {
  if (isLoggedIn && !radioSeeds.length && !_radioLoading && currentTabIndex === 1) loadRadioSeeds();
}, 4000);

var Radio = {
  start: radioStart,
  startFromSong: radioStartFromSong,
  next: radioNext,
  maybeExtend: radioMaybeExtend,
  prefetchTail: radioPrefetchTail,
  enterTail: radioEnterTail,
  stop: radioStop,
  render: renderRadio,
  reload: function () { radioSeeds = []; loadRadioSeeds(true); }
};
