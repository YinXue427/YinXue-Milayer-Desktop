/* ============================================================
   启动初始化
   ============================================================ */

/* 主页那行大字：先用本地克制文案占位，再异步换成当天的音乐句子（见 home-quote.js） */
var mainLineEl = $('mainLine');
if (mainLineEl) {
  if (window.HomeQuote) mainLineEl.textContent = HomeQuote.localPick();
  else mainLineEl.textContent = '把今天调成你喜欢的音量。';
  if (window.HomeQuote) { try { HomeQuote.load(mainLineEl); } catch (e) {} }
}

audio.volume = 0.8;
/* 恢复登录态与喜欢列表 */
musicSource = Store.get('music_source', 'netease') === 'qq' ? 'qq' : 'netease';
searchSource = Store.get('search_source', musicSource) === 'qq' ? 'qq' : (Store.get('search_source', musicSource) === 'netease' ? 'netease' : musicSource);
applyApiBaseForSource(musicSource);
if (typeof syncSearchSourceUI === 'function') syncSearchSourceUI();
userCookie = Store.get(musicSource === 'qq' ? 'qq_cookie' : 'netease_cookie', '') || '';
likedNids = new Set(Store.get('liked_nids', []) || []);
/* 音源状态在后端是全局的，先把本地选择同步过去，再拉首页和登录态 */
API.setSource(musicSource).catch(function () {}).finally(function () {
  if (userCookie) verifyCookie();
  else if (typeof updateLoginUI === 'function') updateLoginUI();
  loadHomeContent();
});

syncMode(); syncPlayIcon(); updateFsIcon();
MediaSession.init();

var hasRestored = Store.restorePlaylist();
/* 性能模式销毁主界面后，后台 Rust 引擎仍在播放：重建页面时直接接上引擎当前曲目与进度 */
var _bootReattach = window.__milayerBootReattach || null;
var _reattached = false;
if (hasRestored && _bootReattach && _bootReattach.status && typeof _bootReattach.status.current === 'number') {
  var _ri = _bootReattach.status.current | 0;
  if (_ri >= 0 && _ri < songs.length) {
    var _rt = _bootReattach.track || {};
    var _rs = songs[_ri];
    var _match = true;
    if (_rt.nid && _rs.nid && String(_rt.nid) !== String(_rs.nid)) _match = false;
    if (_rt.source && _rs.source && _rt.source !== _rs.source) _match = false;
    if (_rt.name && _rs.name && _rt.name !== _rs.name) _match = false;
    if (_match) {
      cur = _ri;
      _reattached = true;
      window.__milayerReattached = true;
      if (window.NativeAudio && typeof NativeAudio.adopt === 'function') {
        NativeAudio.adopt(cur, _bootReattach.status);
      }
    }
  }
}
if (hasRestored) {
  syncMode();
  updateNowPlaying();
  renderQueue();
  switchTab(0);
  if (typeof switchSearchTab === 'function') switchSearchTab(0);
  if (_reattached) {
    var _bsong = songs[cur];
    if (typeof syncPlayIcon === 'function') syncPlayIcon();
    if (typeof updateProgress === 'function') updateProgress();
    if (_bsong) {
      if (isOnlineSource(_bsong.source)) {
        loadNeteaseLyric(_bsong).then(function () { if (songs[cur] === _bsong) renderLyrics(); });
      } else if (_bsong.source === 'local' && _bsong.libId && window.LocalLib) {
        LocalLib.loadLyric(_bsong);
      }
    }
  }
} else {
  switchTab(0);
  if (typeof switchSearchTab === 'function') switchSearchTab(0);
}

renderSearchGrid();

/* 上次进度：先记下位置；是否开机就出声由「启动时自动播放」开关决定（默认关） */
if (hasRestored && !_reattached) {
  if (typeof armLaunchResume === 'function') armLaunchResume();
  if (autoplayOn) {
    setTimeout(function () { if (typeof resumeLastPlayback === 'function') resumeLastPlayback(); }, 600);
  }
}

var searchBtnEl = $('searchBtn');
if (searchBtnEl) searchBtnEl.addEventListener('click', doSearch);

var metaLine = $('metaLine'), weatherLine = $('weatherLine');
var locText = $('locText'), tempText = $('tempText'), descText = $('descText'), iconText = $('iconText');

function reveal(el, delay) { if(el) setTimeout(() => el.classList.add('show'), delay); }
function parseWeather(code) {
  if (code === 0) return { desc: '晴朗无云', icon: '☀️', rain: false };
  if (code >= 1 && code <= 3) return { desc: '多云转晴', icon: '⛅', rain: false };
  if (code >= 45 && code <= 48) return { desc: '有雾', icon: '🌫️', rain: false };
  if (code >= 51 && code <= 67) return { desc: '有雨', icon: '🌧️', rain: true };
  if (code >= 71 && code <= 77) return { desc: '下雪', icon: '❄️', rain: false };
  if (code >= 80 && code <= 82) return { desc: '阵雨', icon: '🌦️', rain: true };
  if (code >= 95) return { desc: '雷阵雨', icon: '⛈️', rain: true };
  return { desc: '宜听歌', icon: '🎵', rain: false };
}

async function initWeather() {
  reveal(metaLine, 100); reveal($('mainLine'), 200); reveal(weatherLine, 400);
  if (hasRestored && cur >= 0) reveal($('resumeCard'), 500);

  try {
    const ipRes = await fetch('https://api.ip.sb/geoip');
    if (!ipRes.ok) throw new Error('IP failed');
    const ipData = await ipRes.json();
    let city = ipData.city || ipData.region || '远方';
    city = city.replace('市', '').replace('省', '');

    const wRes = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${ipData.latitude}&longitude=${ipData.longitude}&daily=temperature_2m_max,temperature_2m_min,weather_code&timezone=auto`);
    if (!wRes.ok) throw new Error('Weather failed');
    const wData = await wRes.json();
    const maxT = Math.round(wData.daily.temperature_2m_max[0]);
    const minT = Math.round(wData.daily.temperature_2m_min[0]);
    const code = wData.daily.weather_code[0];
    const wInfo = parseWeather(code);

    locText.classList.remove('skeleton'); locText.textContent = city;
    tempText.classList.remove('skeleton'); tempText.textContent = `${minT}° ~ ${maxT}°`;
    descText.classList.remove('skeleton'); descText.textContent = `${wInfo.desc} · ${wInfo.rain ? '记得带伞' : '适合听歌'}`;
    iconText.textContent = wInfo.icon;
  } catch (e) {
    locText.classList.remove('skeleton'); locText.textContent = '地球';
    tempText.classList.remove('skeleton'); tempText.textContent = '舒适';
    descText.classList.remove('skeleton'); descText.textContent = '信号不好，但音乐还在';
  }
}
initWeather();


/* ---------- 桌面增强初始化 ---------- */
if (window.NativeBridge && NativeBridge.tauri) {
  /* 启动时把本地保存的性能模式同步给 Rust：开启则销毁预热菜单，关闭则预热隐藏菜单 */
  NativeBridge.invoke('set_performance_mode', { on: Store.get('performance_mode', false) === true }).catch(function () {});
}
if (window.AudioEngine && AudioEngine.mount) AudioEngine.mount();
if (window.LocalLib && LocalLib.boot) LocalLib.boot();
if (window.DownloadManager && DownloadManager.mount) DownloadManager.mount();
if (window.DesktopPanel && DesktopPanel.boot) DesktopPanel.boot();
