/* ============================================================
   交叉淡化（crossfade）/ 无缝衔接
   - 当前歌曲最后 N 秒渐弱，同时下一首从 0 渐强，两首叠在一起过
   - 0 秒 = 关闭交叉（退化成尾端轻淡出）
   - 实现：主 <audio> 照常播到尾，另起一个隐藏 <audio id="preAudio">
     提前缓冲下一首；交叉开始时它从 0 开始播并渐强
   - 交接：主元素换源并 seek 到副元素当前位置，两路同时把音量互补推完，
     同一段音频两路同相位相加，总响度恒定，不会有"砰"也不会有空档
   ============================================================ */

var Fade = (function () {
  var on = true;
  var xf = 3;              /* 交叉淡化秒数，0 = 关闭 */
  var base = 0.8;

  var timer = 0;
  var crossing = null;      /* { i, t0, dur } */

  var preAudio = null;
  var preKey = null;

  function now() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function nativeMode() { return !!(window.NativeAudio && window.NativeAudio.active); }
  function stopTimer() { if (timer) { clearInterval(timer); timer = 0; } }
  function apply(v) { try { audio.volume = Math.max(0, Math.min(1, v)); } catch (e) {} }

  function rampEl(el, to, ms, cb) {
    var from = el.volume, t0 = now();
    var iv = setInterval(function () {
      var p = Math.min(1, (now() - t0) / ms);
      try { el.volume = from + (to - from) * p; } catch (e) {}
      if (p >= 1) { clearInterval(iv); try { el.volume = to; } catch (e) {} cb && cb(); }
    }, 40);
  }

  function readSettings() {
    on = Store.get('fade_on', true) !== false;
    var ms = Number(Store.get('fade_ms', 3000));
    if (!isFinite(ms) || ms < 0) ms = 3000;
    if (ms > 12000) ms = 12000;
    xf = Math.round(ms / 100) / 10;
    base = Number(Store.get('volume', 0.8));
    if (!(base >= 0.02)) base = 0.8;
    if (nativeMode()) {
      /* Rust 引擎接管交叉淡化：秒数直接下发给后端 */
      try { NativeAudio.setCrossfade(on && xf > 0 ? xf : 0); } catch (e) {}
    }
  }

  /* ---------- 开播淡入（手动切歌 / 恢复播放用） ---------- */
  function fadeIn(quick) {
    readSettings();
    cancelCross();
    if (!on) { stopTimer(); apply(base); return; }
    var dur = quick ? 220 : 320;
    apply(0);
    rampEl(audio, base, dur);
  }

  function fadeOutPause(cb) {
    readSettings();
    cancelCross();
    if (!on) { stopTimer(); apply(base); cb && cb(); return; }
    var d = Math.min(220, 800);
    rampEl(audio, 0, d, cb);
  }

  /* ---------- 下一首是谁 ---------- */
  function nextIndex() {
    if (nativeMode()) return -1;
    if (typeof songs === 'undefined' || !songs.length || cur < 0) return -1;
    if (typeof mode !== 'undefined' && mode === 'one') return -1;
    if (songs[cur] && songs[cur]._insert) return -1;     /* 插播曲不做交叉，保持原逻辑 */
    if (songs[cur] && songs[cur]._radio) return cur === songs.length - 1 ? -1 : cur + 1;
    if (typeof mode !== 'undefined' && mode === 'shuffle') {
      if (songs.length < 2) return -1;
      var n, guard = 0;
      do { n = Math.floor(Math.random() * songs.length); guard++; } while (n === cur && guard < 30);
      return n;
    }
    return cur === songs.length - 1 ? 0 : cur + 1;
  }

  /* ---------- 预热下一首 ---------- */
  function ensurePre() {
    if (preAudio) return preAudio;
    preAudio = document.createElement('audio');
    preAudio.preload = 'auto';
    preAudio.muted = true;
    preAudio.volume = 0;
    preAudio.style.display = 'none';
    preAudio.id = 'preAudio';
    preAudio.crossOrigin = 'anonymous';
    document.body.appendChild(preAudio);
    if (window.AudioEngine) AudioEngine.attach(preAudio);
    return preAudio;
  }

  function warm(s) {
    ensurePre();
    /* 顺手把下一首封面解码到内存，交接后换背景时不用现解码，少一次卡顿 */
    if (s.cover) {
      try {
        var im = new Image();
        im.decoding = 'async';
        im.src = s.cover;
        if (im.decode) im.decode().catch(function () {});
      } catch (e) {}
    }
    var key = String(s.nid != null ? s.nid : s.id) + '|' + s.url;
    if (preKey === key) return;
    preKey = key;
    try {
      if (window.AudioEngine) AudioEngine.beforeSrc(preAudio, s.url);
      preAudio.src = s.url;
      preAudio.load();
    } catch (e) {}
  }

  function preloadNext() {
    readSettings();
    if (nativeMode()) return;
    var i = nextIndex();
    if (i < 0) return;
    var s = songs[i];
    if (!s) return;

    if (isOnlineSource(s.source) && !s.url && !s.loading) {
      s.loading = true;
      API.fetchFor(s.source, '/song/url/v1?id=' + s.nid + '&level=' + encodeURIComponent(audioLevel || 'exhigh'))
        .then(function (r) { return r.json(); })
        .then(function (j) {
          var info = j && j.data && j.data[0];
          if (info && info.url) {
            s.url = MediaAPI.wrap(info.url.replace(/^http:/, 'https:'));
            s.level = info.level || audioLevel;
            if (info.time) s.dur = info.time / 1000;
            warm(s);
          }
          s.loading = false;
        })
        .catch(function () { s.loading = false; });
      return;
    }
    if (s.url) warm(s);
  }

  /* ---------- 交叉开始 ---------- */
  function startCross(remain) {
    readSettings();
    if (nativeMode()) return false;
    var i = nextIndex();
    if (i < 0) return false;
    var s = songs[i];
    if (!s || !s.url) { preloadNext(); fallbackEndFade(remain); return false; }

    var key = String(s.nid != null ? s.nid : s.id) + '|' + s.url;
    if (!preAudio || preKey !== key || preAudio.readyState < 2) {
      preloadNext();
      fallbackEndFade(remain);
      return false;
    }

    try {
      preAudio.pause();
      preAudio.currentTime = 0;
      preAudio.muted = false;
      preAudio.volume = 0;
      var pr = preAudio.play();
      if (pr && pr.catch) pr.catch(function () {});
    } catch (e) { fallbackEndFade(remain); return false; }

    crossing = { i: i, t0: now(), dur: Math.max(500, xf * 1000) };
    stopTimer();
    timer = setInterval(function () {
      if (!crossing) { stopTimer(); return; }
      var p = Math.min(1, (now() - crossing.t0) / crossing.dur);
      apply(base * (1 - p));
      try { preAudio.volume = base * p; } catch (e) {}
      if (p >= 1) stopTimer();
    }, 40);
    return true;
  }

  /* 预热没就绪时的兜底：尾巴轻淡出 */
  function fallbackEndFade(remain) {
    if (!on) return;
    var d = Math.max(150, Math.min(remain * 1000, 700));
    stopTimer();
    rampEl(audio, 0, d);
  }

  function tick(remain) {
    if (nativeMode()) return;
    if (!on || xf <= 0 || crossing) return;
    if (!(remain > 0) || audio.paused) return;
    if (remain <= xf) startCross(remain);
  }

  /* ---------- 交接 ---------- */
  function handover() {
    if (nativeMode()) return false;
    if (!crossing) return false;
    var i = crossing.i;
    var at = preAudio ? (preAudio.currentTime || 0) : 0;
    crossing = null;
    stopTimer();

    if (mode === 'shuffle' && typeof playHistory !== 'undefined') {
      playHistory.push(cur);
      if (playHistory.length > 100) playHistory.shift();
    }

    playSong(i, false, at, true);      /* 换源并 seek 到副元素位置，自己管音量 */

    var done = false;
    function go() {
      if (done) return; done = true;
      audio.removeEventListener('playing', go);
      if (preAudio && !preAudio.paused) {
        try {
          if (Math.abs((audio.currentTime || 0) - preAudio.currentTime) > 0.2) audio.currentTime = preAudio.currentTime;
        } catch (e) {}
        /* 两路互补推：主元素 0→base，副元素 base→0，同段音频同相位相加，总响度不变 */
        audio.volume = 0;
        rampEl(audio, base, 360);
        rampEl(preAudio, 0, 360, function () {
          try { preAudio.pause(); preAudio.muted = true; } catch (e) {}
        });
      } else {
        audio.volume = base;
      }
      setTimeout(function () { preloadNext(); }, 500);
    }
    audio.addEventListener('playing', go);
    setTimeout(function () {
      if (done) return;
      done = true;
      audio.removeEventListener('playing', go);
      if (preAudio && !preAudio.paused) { try { preAudio.pause(); preAudio.muted = true; } catch (e) {} }
      audio.volume = base;
      preloadNext();
    }, 2600);
    return true;
  }

  function cancelCross() {
    crossing = null;
    stopTimer();
    if (preAudio) {
      try { preAudio.pause(); preAudio.muted = true; preAudio.volume = 0; } catch (e) {}
    }
  }

  /* ---------- 开关 UI 用 ---------- */
  function setCrossEnabled(v) {
    readSettings();
    if (nativeMode()) { apply(base); return; }
    if (v) { apply(base); preloadNext(); }
    else { cancelCross(); apply(base); }
  }

  return {
    in: fadeIn,
    outPause: fadeOutPause,
    tick: tick,
    handover: handover,
    isCrossing: function () { return !!crossing; },
    cancelCross: cancelCross,
    preloadNext: preloadNext,
    preAudio: function () { return preAudio; },
    readSettings: readSettings,
    crossSeconds: function () { readSettings(); return xf; },
    baseVolume: function () { return base; },
    usingGain: function () { return false; },
    setVolumeNow: function () { readSettings(); cancelCross(); apply(base); }
  };
})();

/* 设置面板 */
(function () {
  function secOf() {
    var ms = Number(Store.get('fade_ms', 3000));
    if (!isFinite(ms) || ms < 0) ms = 3000;
    if (ms > 12000) ms = 12000;
    return Math.round(ms / 100) / 10;
  }
  function label(sec) { return sec <= 0 ? '关闭' : sec.toFixed(1) + 's'; }

  function syncUI() {
    var t = document.getElementById('toggleFade');
    var sl = document.getElementById('sliderFade');
    var out = document.getElementById('valFade');
    var sec = secOf();
    if (t) t.checked = Store.get('fade_on', true) !== false && sec > 0;
    if (sl) sl.value = sec;
    if (out) out.textContent = label(sec);
  }
  syncUI();
  /* 每次打开设置页都重新读一遍存档，避免显示旧值 */
  ['mySettingEntry', 'openSettingsPlayer'].forEach(function (id) {
    var b = document.getElementById(id);
    if (b) b.addEventListener('click', function () { setTimeout(syncUI, 60); });
  });

  var t = document.getElementById('toggleFade');
  if (t) t.addEventListener('change', function () {
    if (t.checked) {
      var sec = secOf();
      if (sec <= 0) { Store.set('fade_ms', 3000); sec = 3; }
      Store.set('fade_on', true);
      Fade.setVolumeNow();
      Fade.readSettings();
      setTimeout(function () { Fade.preloadNext(); }, 60);
      toast('已开启交叉淡化（' + sec.toFixed(1) + 's）');
    } else {
      Store.set('fade_on', false);
      Fade.setVolumeNow();
      toast('已关闭交叉淡化');
    }
    syncUI();
  });

  var sl = document.getElementById('sliderFade');
  if (sl) sl.addEventListener('input', function () {
    var v = Math.round(parseFloat(sl.value) * 10) / 10;
    Store.set('fade_ms', Math.round(v * 1000));
    Store.set('fade_on', v > 0);
    var out = document.getElementById('valFade');
    if (out) out.textContent = label(v);
    var t2 = document.getElementById('toggleFade');
    if (t2) t2.checked = v > 0;
    Fade.readSettings();
    if (v > 0) Fade.preloadNext();
  });
})();
