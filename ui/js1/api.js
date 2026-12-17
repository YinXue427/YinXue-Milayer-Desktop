/* ============================================================
   接口封装 API
   ============================================================ */

var API = {
  /* 新 API（wyy.4z.ink）鉴权：X-API-Token + X-Registered-Origin
     Token 由用户在设置里填写，存本地，不写死在代码中 */
  token() { return Store.get('wyy_api_token', '') || ''; },
  origin() { return Store.get('wyy_origin', '') || location.origin; },

  /* 接口类型：auto 按地址判断；legacy / v2 由开发者模式手动指定 */
  apiKind() { return Store.get('api_kind', 'auto') || 'auto'; },

  /* 仅新版 API（wyy.4z.ink）才需要自定义鉴权头；
     给旧版 API 加这些头会触发 CORS 预检并失败 */
  isNewApi() {
    const k = this.apiKind();
    if (k === 'v2') return true;
    if (k === 'legacy') return false;
    return /wyy\.4z\.ink/.test(API_BASE);
  },

  /* 开发者模式里手填的额外请求头（JSON），解析失败就当没填 */
  extraHeaders() {
    try {
      const raw = Store.get('api_headers', '') || '';
      if (!raw.trim()) return {};
      const o = JSON.parse(raw);
      return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
    } catch (e) { return {}; }
  },

  authHeaders() {
    if (!this.isNewApi()) return {};
    const h = { Accept: 'application/json' };
    const tk = this.token();
    if (tk) h['X-API-Token'] = tk;
    const or = this.origin();
    if (or) h['X-Registered-Origin'] = or;
    return h;
  },

  _send(finalUrl, options, cookie) {
    if (cookie) {
      const sep = finalUrl.includes('?') ? '&' : '?';
      finalUrl += `${sep}cookie=${encodeURIComponent(cookie)}`;
    }
    const sep2 = finalUrl.includes('?') ? '&' : '?';
    finalUrl += `${sep2}timestamp=${Date.now()}`;

    const opts = Object.assign({}, options);
    /* 额外请求头（开发者模式）先铺底，鉴权头与调用方自带的头优先级更高 */
    const merged = Object.assign({}, this.extraHeaders(), this.authHeaders(), options.headers || {});
    if (Object.keys(merged).length) opts.headers = merged;
    return fetch(finalUrl, opts);
  },
  fetch(url, options = {}) {
    // 按目标端口取对应音源的 Cookie：网易云与 QQ 现在是两个独立后端
    const isQqUrl = typeof API_BASE_QQ !== 'undefined' && url.indexOf(API_BASE_QQ) === 0;
    let ck = userCookie;
    if (isQqUrl) ck = (typeof Store !== 'undefined' && Store.get('qq_cookie', '')) || '';
    else if (typeof API_BASE_NCM !== 'undefined' && url.indexOf(API_BASE_NCM) === 0) {
      ck = (typeof Store !== 'undefined' && Store.get('netease_cookie', '')) || userCookie;
    }
    return this._send(url, options, ck);
  },
  /* 跨音源请求：播放混合队列里的 QQ 歌时，即使当前主音源是网易云也走 QQ 端口 + QQ Cookie */
  fetchFor(source, pathOrUrl, options = {}) {
    const src = source === 'qq' ? 'qq' : 'netease';
    const url = /^https?:/i.test(pathOrUrl || '') ? pathOrUrl : (apiBaseFor(src) + pathOrUrl);
    const ck = (typeof Store !== 'undefined' && Store.get(src === 'qq' ? 'qq_cookie' : 'netease_cookie', ''))
      || (src === musicSource ? userCookie : '');
    return this._send(url, options, ck);
  },
  /* 双端口架构下切换音源 = 切换前端请求端口，不再改写后端全局状态 */
  async setSource(source) {
    const want = source === 'qq' ? 'qq' : 'netease';
    this._source = want;
    applyApiBaseForSource(want);
    return { code: 200, data: { source: want } };
  },
  async getToplist() {
    const res = await this.fetch(`${API_BASE}/toplist`);
    const data = await res.json();
    return data.list || [];
  },
  async getRecommend() {
    const res = await this.fetch(`${API_BASE}/personalized?limit=30`);
    const data = await res.json();
    return data.result || [];
  },

  /* ============================================================
     登录用户接口（ncmapi enhanced）
     ============================================================ */

  // 当前登录账号信息：返回 { profile, account }
  async getAccount() {
    const res = await this.fetch(`${API_BASE}/user/account`);
    const data = await res.json();
    const profile = (data && (data.profile || (data.data && data.data.profile))) || {};
    const account = (data && (data.account || (data.data && data.data.account))) || {};
    return { profile, account };
  },

  // 用户创建/收藏的歌单列表：返回 [{ id, name, coverImgUrl, trackCount, playCount, ... }]
  async getUserPlaylists(uid) {
    const res = await this.fetch(`${API_BASE}/user/playlist?uid=${uid}&limit=1000`);
    const data = await res.json();
    return (data && (data.playlist || (data.data && data.data.playlist))) || [];
  },

  // 我喜欢的音乐：likelist 拿 id → song/detail 拿完整歌曲
  async getLikedSongs(uid) {
    const res = await this.fetch(`${API_BASE}/likelist?uid=${uid}`);
    const data = await res.json();
    let ids = (data && (data.ids || (data.data && data.data.ids))) || [];
    ids = ids.map(x => (typeof x === 'object' ? x.id : x)).filter(Boolean);
    if (!ids.length) return [];
    const detailRes = await this.fetch(`${API_BASE}/song/detail?ids=${ids.slice(0, 1000).join(',')}`);
    const detailData = await detailRes.json();
    return (detailData && (detailData.songs || (detailData.data && detailData.data.songs))) || [];
  },

  // 每日推荐歌曲（QQ 走账号专属的每日 30 首）
  async getDailyRecommend() {
    const path = musicSource === 'qq' ? '/user/daily-songs' : '/recommend/songs';
    const res = await this.fetch(`${API_BASE}${path}`);
    const data = await res.json();
    const d = data && (data.data || data);
    return (d && (d.dailySongs || d.songs)) || (data && data.songs) || [];
  },

  // QQ 猜你喜欢：每次返回一批个性化歌曲
  async getGuessYouLike() {
    const res = await this.fetch(`${API_BASE}/user/guess-you-like`);
    const data = await res.json();
    return (data && (data.songs || (data.data && data.data.songs))) || [];
  },

  // 私人雷达（固定动态歌单，每日更新）
  async getRadarSongs() {
    const res = await this.fetch(`${API_BASE}/playlist/detail?id=3136952023`);
    const data = await res.json();
    const playlist = (data && (data.playlist || (data.data && data.data.playlist))) || {};
    return playlist.tracks || [];
  },

  // 喜欢 / 取消喜欢歌曲（ncmapi enhanced：like=true 喜欢，false 取消）
  async likeSong(id, like) {
    const res = await this.fetch(`${API_BASE}/like?id=${id}&like=${like}`);
    const data = await res.json();
    return data;
  },

  // 收藏 / 取消收藏歌单：t=1 收藏，t=2 取消（云端同步，App 可见）
  async subscribePlaylist(id, t) {
    const res = await this.fetch(`${API_BASE}/playlist/subscribe?id=${id}&t=${t}`);
    return res.json();
  },

  // 关注 / 取消关注歌手：t=1 关注，t=2 取消（云端同步，App 可见）
  async subArtist(id, t) {
    const res = await this.fetch(`${API_BASE}/artist/sub?id=${id}&t=${t}`);
    return res.json();
  },

  // 关注的歌手列表（云端）
  // 实际返回：{ code:200, hasMore, count, data:[{ id, name, picUrl, alias, ... }] }
  async getSubArtists() {
    const res = await this.fetch(`${API_BASE}/artist/sublist?limit=200&offset=0`);
    const data = await res.json();
    const box = (data && data.data != null) ? data.data : null;
    if (!box) return [];
    if (Array.isArray(box)) return box;
    return box.artists || [];
  },

  // 歌单 / 专辑歌曲（供详情页与账号页复用）
  async getPlaylistTracks(id, isAlbum) {
    const apiUrl = isAlbum
      ? `${API_BASE}/album?id=${id}`
      : `${API_BASE}/playlist/track/all?id=${id}&limit=1000`;
    const res = await this.fetch(apiUrl);
    const data = await res.json();
    return (data && data.songs) || [];
  }
};
