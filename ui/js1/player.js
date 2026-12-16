/* ============================================================
   播放核心 playSong
   ============================================================ */

async function playSong(i, openUI, startAt, noFade) {
  if (i < 0 || i >= songs.length) return;
  if (!noFade && window.Fade) Fade.cancelCross();   /* 手动切歌：把交叉中的副元素收掉 */
  const song = songs[i];
  cur = i;
  
  if (bgMode === 'random') currentRandomBgUrl = `https://api.yppp.net/pc.php?t=${Date.now()}`;

  /* 切歌时 UI 分两拍换：先换文字/图标（便宜，立刻响应），
     封面与背景（换大图 + 重算毛玻璃）、歌词渲染都推到下一帧，
     避免交叉交接那一瞬间主线程被一起堵住，听起来"卡一下" */
  updateNowPlayingText();
  if (openUI) setView('player');
  if (window.markMoving) markMoving(620);       /* 换歌期间临时关毛玻璃 */
  requestAnimationFrame(function () {
    if (cur !== i) return;
    updateNowPlayingCover();
    renderLyrics();
  });
  /* 背景（全屏大图 + 毛玻璃重算）最贵，单独再晚一拍，
     躲开交接那一下，视觉上只是延迟 0.4 秒换背景，几乎察觉不到 */
  setTimeout(function () {
    if (cur !== i) return;
    var sg = songs[i];
    updateGlobalBg(sg && sg.cover);
  }, 400);

  if (isOnlineSource(song.source) && !song.url) {
    if (song.loading) return; 
    song.loading = true;
    lyricInner.innerHTML = '<div class="lyric-empty">正在获取播放链接...</div>';

    try {
      /* 先看离线缓存：命中就不请求网易云，断网也能播 */
      if (window.Offline) {
        const hit = await Offline.lookup(song.nid);
        if (cur !== i) { song.loading = false; return; }
        if (hit && hit.url) {
          song.url = hit.url;
          song._rawUrl = hit.url;
          song.level = hit.quality || song.level;
          song.offline = true;
        }
      }

      let rawUrl = null;
      if (!song.url) {
        const res = await API.fetchFor(song.source, `/song/url/v1?id=${song.nid}&level=${encodeURIComponent(audioLevel || 'exhigh')}`);
        const data = await res.json();
        if (cur !== i) { song.loading = false; return; }

        const info = data && data.data && data.data[0];
        if (!info || !info.url) {
          toast('该歌曲暂不可播放'); lyricInner.innerHTML = '<div class="lyric-empty">该歌曲暂不可播放</div>'; song.loading = false;
          Store.savePlaylist();
          return;
        }
        rawUrl = info.url.replace(/^http:/, 'https:');
        song._rawUrl = rawUrl;
        song.url = MediaAPI.wrap(rawUrl);
        song.level = info.level || audioLevel;
        if (info.time) song.dur = info.time / 1000;
        if (window.Offline && rawUrl) Offline.cache(song, rawUrl, song.level);
      }
      song.loading = false;
      loadNeteaseLyric(song).then(() => { if (songs[cur] === song) renderLyrics(); });
    } catch (e) {
      if (cur !== i) return;
      toast('获取播放链接失败：' + e.message); lyricInner.innerHTML = '<div class="lyric-empty">加载失败</div>'; song.loading = false;
      Store.savePlaylist();
      return;
    }
  }

  if (cur !== i) return;
  if (window.AudioEngine) AudioEngine.beforeSrc(audio, song.url);
  if (song.source === 'local' && song.libId && window.LocalLib) LocalLib.loadLyric(song);
  if (isOnlineSource(song.source)) { loadNeteaseLyric(song); }
  audio.src = song.url;
  if (startAt) seekWhenReady(startAt);
  /* 启动后的第一首歌：若命中上次进度，等元数据就绪先定位再播 */
  if (_launchResume) {
    var sameSong = (song.nid != null && _launchResume.nid != null)
      ? String(song.nid) === String(_launchResume.nid)
      : (!!song.name && song.name === _launchResume.name);
    if (sameSong) seekWhenReady(_launchResume.pos);
    _launchResume = null;
  }
  _advancing = false;
  audio.play().catch(()=>{});
  if (window.Fade && !noFade) { Fade.in(); Fade.preloadNext(); }
  updateNowPlaying();
  /* 重绘所有卡片网格要几十毫秒，放到切歌后的空闲帧里做：
     否则会卡住淡入的 rAF，开头出现一段"没声音"的空档 */
  scheduleGridRefresh();
  Store.savePlaylist();
  if (typeof Radio !== 'undefined') { Radio.maybeExtend(); Radio.render(); }
  if (typeof Radio !== 'undefined' && cur === songs.length - 1) Radio.prefetchTail();
}

var _gridRefreshTimer = null;
function scheduleGridRefresh() {
  if (_gridRefreshTimer) clearTimeout(_gridRefreshTimer);
  _gridRefreshTimer = setTimeout(function () {
    _gridRefreshTimer = null;
    refreshAllGrids();
  }, 180);
}

/* 原生引擎自动切到下一首（交叉淡化交接 / 无缝切歌）后，同步前端队列与界面 */
function onNativeTrackChange(idx) {
  if (idx < 0 || idx >= songs.length) return;
  var prev = cur;
  if (prev === idx) return;
  /* 插播曲被引擎切走后摘掉，后续索引相应前移 */
  if (prev >= 0 && songs[prev] && songs[prev]._insert) {
    songs.splice(prev, 1);
    if (prev < idx) idx = idx - 1;
    if (!songs.length) {
      cur = -1;
      updateNowPlaying();
      renderQueue();
      syncPlayIcon();
      refreshAllGrids();
      Store.savePlaylist();
      return;
    }
    if (idx < 0 || idx >= songs.length) idx = 0;
  } else if (mode === 'shuffle' && prev >= 0 && prev < songs.length) {
    playHistory.push(prev);
    if (playHistory.length > 100) playHistory.shift();
  }
  cur = idx;
  var song = songs[cur];
  if (!song) return;
  _advancing = false;
  updateNowPlayingText();
  updateNowPlayingCover();
  renderLyrics();
  updateGlobalBg(song.cover);
  if (song.source === 'local' && song.libId && window.LocalLib) LocalLib.loadLyric(song);
  if (isOnlineSource(song.source)) {
    loadNeteaseLyric(song).then(function () { if (songs[cur] === song) renderLyrics(); });
  }
  syncPlayIcon();
  renderQueue();
  if (typeof Radio !== 'undefined') { Radio.maybeExtend(); Radio.render(); }
  if (typeof Radio !== 'undefined' && cur === songs.length - 1) Radio.prefetchTail();
  Store.savePlaylist();
  scheduleGridRefresh();
  setTimeout(function () { if (cur === idx) updateGlobalBg(song.cover); }, 300);
}
window.onNativeTrackChange = onNativeTrackChange;

function updateNowPlayingText(){
  const s = (cur >= 0 && cur < songs.length) ? songs[cur] : null;
  $('sideName').textContent = s ? s.name : '未播放';
  $('sideArtist').textContent = s ? s.artist : sourceName();
  $('miniName').textContent = s ? s.name : '未播放';
  $('miniArtist').textContent = s ? s.artist : sourceName();
  $('outroCredit').textContent = s ? `${s.name} - ${s.artist}` : '';
  MediaSession.update(s);
  if (typeof syncLikeBtn === 'function') syncLikeBtn();
}

function updateNowPlayingCover(){
  const s = (cur >= 0 && cur < songs.length) ? songs[cur] : null;
  const cov = s && s.cover;

  $('coverImg').style.backgroundImage = cov ? `url("${cov}")` : '';
  $('coverFallback').style.display = cov ? 'none' : 'grid';

  const mc = $('miniCover');
  mc.style.backgroundImage = cov ? `url("${cov}")` : '';
  mc.innerHTML = cov ? '' : '<svg class="ic" viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';
  if (!playerView.classList.contains('on') && s) mini.classList.add('show');
  if (window.MiniOrb) { try { MiniOrb.sync(); } catch (e) {} }

  updateResumeCard();
}

function updateNowPlayingArt(){
  const s = (cur >= 0 && cur < songs.length) ? songs[cur] : null;
  updateNowPlayingCover();
  updateGlobalBg(s && s.cover);
}

function updateNowPlaying(){
  updateNowPlayingText();
  updateNowPlayingArt();
}

function syncPlayIcon(){
  const playing = !audio.paused && audio.src;
  const icon = playing ? ICON.pause : ICON.play;
  $('playBtn').innerHTML = icon;
  $('miniPlay').innerHTML = icon;
  MediaSession.setPlayState(playing);
}

function togglePlay(){
  if(cur < 0){ if(songs.length) playSong(0,false); return; }
  if(!audio.src){ playSong(cur,false); return; }
  if (audio.paused) {
    audio.play().catch(()=>{});
    if (window.Fade) Fade.in(true);      /* 恢复播放：快速淡入 */
  } else {
    if (window.Fade) Fade.outPause(function () { audio.pause(); });
    else audio.pause();
  }
}

function step(dir){
  if(!songs.length) return;
  if(mode==='shuffle'){
    if(dir > 0){
      if(songs.length===1){ playSong(cur,false); return; }
      let n; do { n = Math.floor(Math.random()*songs.length); } while(n===cur);
      playHistory.push(cur);
      if (playHistory.length > 100) playHistory.shift();
      playSong(n,false);
    } else {
      const prev = playHistory.pop();
      if (prev != null && prev >= 0 && prev < songs.length) playSong(prev, false);
      else playSong(cur, false);
    }
    return;
  }
  let n = cur + dir;
  if(n >= songs.length) n = 0;
  if(n < 0) n = songs.length - 1;
  playSong(n,false);
}

/* ============================================================
   每帧盯一次剩余时间：
   - 驱动尾端淡出（比 timeupdate 的 4Hz 准得多）
   - 在剩最后 ~40ms 就先切下一首，把 "ended → 载入新源" 的静音缝压到最小
   ============================================================ */
var _endWatch = null;
var _advancing = false;

function stopEndWatch() {
  if (_endWatch) { cancelAnimationFrame(_endWatch); _endWatch = null; }
}

function startEndWatch() {
  stopEndWatch();
  _advancing = false;
  /* 原生引擎自己负责尾端交叉淡化 / 自动切歌，前端不再按剩余时间抢跑 */
  if (window.NativeAudio && window.NativeAudio.active) return;
  function loop() {
    if (!audio.paused && audio.duration) {
      var remain = audio.duration - audio.currentTime;
      if (window.Fade) Fade.tick(remain);
      if (remain <= 0.045 && !_advancing) { _advancing = true; onEnded(); return; }
    }
    _endWatch = requestAnimationFrame(loop);
  }
  _endWatch = requestAnimationFrame(loop);
}

audio.addEventListener('play', startEndWatch);
audio.addEventListener('ended', function () { _advancing = false; stopEndWatch(); });

function onEnded(){
  /* 正在交叉淡化：由交接流程换源 + seek 到副元素位置，两路互补推完 */
  if (window.Fade && Fade.isCrossing()) { Fade.handover(); return; }
  /* 随心听链：末尾时先补一批相似歌曲再往下播 */
  if (typeof radioChain !== 'undefined' && radioChain && songs[cur] && songs[cur]._radio) {
    if (cur < songs.length - 1) { playSong(cur + 1, false); return; }
    if (typeof Radio !== 'undefined') {
      Radio.next(function (idx) {
        if (idx >= 0) playSong(idx, false);
        else { toast('随心听取不到相似歌曲了'); Radio.stop(); }
      });
    }
    return;
  }
  /* 普通队列播完最后一首：以它作种子接着取相似歌曲，进入推荐模式 */
  if (mode !== 'one' && cur === songs.length - 1 && songs[cur] && songs[cur].nid
      && typeof Radio !== 'undefined' && !(songs[cur]._insert)) {
    Radio.enterTail().then(function (idx) {
      if (idx >= 0) { toast('继续为你播相似歌曲'); playSong(idx, false); }
      else playSong(0, false);
    });
    return;
  }
  if(mode==='one'){
    audio.currentTime=0; audio.play().catch(()=>{});
    if (window.Fade) Fade.in(true);
    return;
  }
  if(!songs.length) return;
  /* 插播进来的歌：播完就摘掉，顺位回到原来的下一首（不参与随机） */
  if (songs[cur] && songs[cur]._insert) {
    songs.splice(cur, 1);
    if (!songs.length) { cur = -1; updateNowPlaying(); renderQueue(); syncPlayIcon(); refreshAllGrids(); Store.savePlaylist(); return; }
    var n = cur >= songs.length ? 0 : cur;
    cur = -1;
    renderQueue();
    playSong(n, false);
    Store.savePlaylist();
    return;
  }
  if(mode==='shuffle'){ step(1); return; }
  playSong(cur===songs.length-1?0:cur+1,false);
}

function updateProgress(){
  const d=audio.duration||0,t=audio.currentTime||0,p=d?Math.min(1,t/d):0;
  if(!dragging){ barFill.style.width=(p*100)+'%'; barDot.style.left=(p*100)+'%'; }
  $('curTime').textContent = fmt(t);
  $('durTime').textContent = d ? fmt(d) : '0:00';
  if (window.Fade && d && !audio.paused) Fade.tick(d - t);
  savePlayProgress();
}


/* ============================================================
   播放进度记忆：每秒节流写入，启动时恢复并继续播放
   ============================================================ */

var _progressSavedAt = 0;

function savePlayProgress(force) {
  if (typeof cur !== 'number' || cur < 0 || !songs[cur]) return;
  var s = songs[cur];
  var pos = audio.currentTime || 0;
  if (pos < 3) return;                      /* 片头几秒不记账，避免一打开就"恢复"到 0.5s */
  var total = audio.duration || s.dur || 0;
  if (total && pos > total - 5) return;     /* 已经播到尾了，下次从头开始 */
  var now = Date.now();
  if (!force && now - _progressSavedAt < 3000) return;
  _progressSavedAt = now;
  Store.set('last_progress', {
    nid: s.nid != null ? String(s.nid) : null,
    name: s.name || '',
    pos: Math.round(pos * 10) / 10,
    dur: Math.round((audio.duration || s.dur || 0) * 10) / 10,
    at: now
  });
}

/* 启动时预先“装填”上次进度；用户点播放时才真正定位（自动播放由设置开关决定） */
var _launchResume = null;

function armLaunchResume() {
  var last = Store.get('last_progress', null);
  if (!last || !(last.pos > 0) || cur < 0 || !songs[cur]) { _launchResume = null; return; }
  var s = songs[cur];
  var same = (last.nid != null && s.nid != null)
    ? String(s.nid) === String(last.nid)
    : (!!s.name && s.name === last.name);
  _launchResume = same ? { nid: last.nid, name: last.name, pos: last.pos } : null;
}

function seekWhenReady(pos) {
  function apply() { try { audio.currentTime = pos; } catch (e) {} }
  if (window.NativeAudio && window.NativeAudio.active) { apply(); return; }
  if (audio.readyState >= 1) { apply(); return; }
  var once = function () { audio.removeEventListener('loadedmetadata', once); apply(); };
  audio.addEventListener('loadedmetadata', once);
}

/* 自动播放开启时，启动后取回链接并接着上次进度播 */
async function resumeLastPlayback() {
  if (!audio.paused || (audio.currentTime || 0) > 0) return;   /* 用户已经手动开播就别抢 */
  armLaunchResume();
  if (!_launchResume) return;

  var last = Store.get('last_progress', null);
  var i = -1;
  if (last.nid != null) i = songs.findIndex(function (x) { return String(x.nid) === String(last.nid); });
  if (i < 0 && last.name) i = songs.findIndex(function (x) { return x.name === last.name; });
  if (i < 0) { _launchResume = null; return; }

  await playSong(i, false);
}

audio.addEventListener('pause', function () { savePlayProgress(true); });
window.addEventListener('pagehide', function () { savePlayProgress(true); });
