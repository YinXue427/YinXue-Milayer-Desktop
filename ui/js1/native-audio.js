/* ============================================================
   原生音频适配层（Rust 引擎）
   ------------------------------------------------------------
   Windows 桌面端下把全局 audio 替换为一个与 HTMLAudioElement 接口兼容的代理：
   - 解码 / 输出 / 10 段 EQ / 无缝切歌 / 交叉淡化全部由 Rust audio_engine 完成
   - 前端原有 player / lyrics / SMTC / 托盘逻辑照常读写 audio.src/currentTime/play/pause
   - 进度和状态通过 milayer://audio-state 事件同步；自动切歌时回调 onNativeTrackChange
   - 非 Tauri / 非 Windows 环境保持原生 <audio> + WebAudio 实现
   ============================================================ */

var NativeAudio = (function () {
  var T = window.__TAURI__ || null;
  var isWin = /Windows|Win32/i.test((navigator && (navigator.userAgent || navigator.platform)) || '');
  var canNative = !!(T && T.core && T.core.invoke) && isWin;
  if (!canNative) {
    return { active: false };
  }

  function invoke(cmd, args) {
    return T.core.invoke(cmd, args || {});
  }
  function now() { return (window.performance && performance.now) ? performance.now() : Date.now(); }

  var listeners = {};
  var active = true;
  var _src = '';
  var _paused = true;
  var _ended = false;
  var _endedSent = false;
  var _duration = 0;
  var _ready = false;
  var _buffering = false;
  var _wantPlaying = false;
  var _lastPlayReq = -1e9;
  var _lastPauseReq = -1e9;
  var _posBase = 0;
  var _stateAt = now();
  var _playing = false;
  var _volume = 0.8;
  var _lastVolumeSent = -1;
  var _current = -2;
  var _lastError = '';
  var _sampleRate = 0;
  var _seekTarget = null;
  var _seekUntil = 0;
  var _preSeek = null;
  var _currentForced = false;
  var _lastPlayChain = Promise.resolve();
  var _usingOrig = false;      /* 拖拽导入的 blob: 本地歌曲缓存文件不在 Rust 可见路径，退回原 <audio> */
  var _orig = null;
  var _origBound = false;

  function isBlobUrl(u) { return typeof u === 'string' && u.indexOf('blob:') === 0; }
  function currentSongUrl(idx) {
    var s = songOf(typeof idx === 'number' ? idx : cur);
    return s ? String(s._rawUrl || s.url || '') : '';
  }
  function extOfUrl(u) {
    if (!u || typeof u !== 'string') return '';
    if (isBlobUrl(u)) return 'blob';
    if (u.indexOf('/file?') >= 0) {
      var m = /[?&]p=([^&]+)/.exec(u);
      if (m) { try { u = decodeURIComponent(m[1]); } catch (e) {} }
    }
    u = u.split('?')[0];
    var i = u.lastIndexOf('.');
    return i >= 0 ? u.slice(i + 1).toLowerCase() : '';
  }
  function isUnsupportedLocalExt(ext) {
    /* Symphonia 未启用的容器/编码，交给系统 <audio> 解码 */
    return ext === 'blob' || ext === 'opus' || ext === 'webm' || ext === 'aiff' || ext === 'aif';
  }
  function shouldUseOrig() {
    var cs = songOf(cur);
    if (cs && cs.source === 'local' && isUnsupportedLocalExt(extOfUrl(cs._rawUrl || cs.url))) return true;
    if (isBlobUrl(_src)) return true;
    if (cs && cs.source === 'local' && isUnsupportedLocalExt(extOfUrl(_src))) return true;
    return false;
  }
  function bindOrig() {
    if (_origBound) return;
    if (!_orig) _orig = document.getElementById('audio');
    if (!_orig) return;
    _origBound = true;
    ['timeupdate', 'loadedmetadata', 'ended', 'error'].forEach(function (type) {
      _orig.addEventListener(type, function () {
        if (!_usingOrig) return;
        if (type === 'timeupdate') {
          _posBase = _orig.currentTime || 0; _stateAt = now(); fire('timeupdate');
        } else if (type === 'loadedmetadata') {
          _duration = _orig.duration || 0; fire('loadedmetadata');
        } else if (type === 'ended') {
          _ended = true; _endedSent = true; _wantPlaying = false;
          if (!_paused) { _paused = true; fire('pause'); }
          fire('ended'); fire('timeupdate');
        } else if (type === 'error') {
          _lastError = '本地音频播放失败'; fire('error');
        }
      });
    });
  }

  function fire(type, detail) {
    var list = listeners[type];
    if (!list || !list.length) return;
    var ev = detail || { type: type, target: NativeAudio };
    list.slice().forEach(function (entry) {
      if (!entry) return;
      if (entry.once) removeListener(type, entry.fn);
      try { entry.fn.call(NativeAudio, ev); } catch (e) { console.error('[native-audio]', type, e); }
    });
  }

  function addListener(type, fn, opts) {
    if (!fn) return;
    if (!listeners[type]) listeners[type] = [];
    var once = !!(opts && opts.once);
    for (var i = 0; i < listeners[type].length; i++) {
      if (listeners[type][i].fn === fn) return;
    }
    listeners[type].push({ fn: fn, once: once });
  }
  function removeListener(type, fn) {
    var list = listeners[type];
    if (!list) return;
    for (var i = list.length - 1; i >= 0; i--) {
      if (list[i].fn === fn) list.splice(i, 1);
    }
  }

  function songOf(idx) {
    return (typeof songs !== 'undefined' && idx >= 0 && idx < songs.length) ? songs[idx] : null;
  }

  function buildQueuePayload() {
    var list = (typeof songs !== 'undefined' && Array.isArray(songs)) ? songs : [];
    var tracks = list.map(function (s) {
      var nid = s && s.nid != null ? String(s.nid) : '';
      var src = (s && s.source) || 'netease';
      var url = '';
      if (s) {
        if (s._rawUrl) url = s._rawUrl;
        else if (s.url) url = s.url;
      }
      return {
        id: nid ? (src + '|' + nid) : '',
        source: src,
        nid: nid,
        url: url,
        name: (s && s.name) || '',
        artist: (s && s.artist) || '',
        duration: Number(s && s.dur) || 0,
        insert: !!(s && s._insert),
        radio: !!(s && s._radio),
        cover: (s && typeof s.cover === 'string') ? s.cover : ''
      };
    });
    var ck = '';
    try {
      ck = (typeof Store !== 'undefined') ? (Store.get('netease_cookie', '') || '') : '';
      if (!ck && typeof userCookie !== 'undefined' && typeof musicSource !== 'undefined' && musicSource !== 'qq') ck = userCookie || '';
    } catch (e) {}
    var qq = '';
    try { qq = (typeof Store !== 'undefined') ? (Store.get('qq_cookie', '') || '') : ''; } catch (e) {}
    var modeVal = (typeof mode !== 'undefined') ? mode : 'loop';
    var levelVal = (typeof audioLevel !== 'undefined' && audioLevel) ? audioLevel : 'exhigh';
    return {
      tracks: tracks,
      current: (typeof cur !== 'undefined') ? cur : -1,
      mode: modeVal || 'loop',
      level: levelVal,
      neteaseCookie: ck || '',
      qqCookie: qq || ''
    };
  }

  function syncQueue() {
    if (!active) return Promise.resolve();
    if (_usingOrig || shouldUseOrig()) {
      _usingOrig = true;
      return invoke('audio_engine_stop').catch(function () {});
    }
    var payload = buildQueuePayload();
    return invoke('audio_engine_set_queue', { payload: payload }).catch(function (e) {
      console.warn('[native-audio] set_queue', e);
    });
  }

  function applyVolume(v) {
    v = Math.max(0, Math.min(1, Number(v)));
    if (!isFinite(v)) v = 0.8;
    _volume = v;
    if (_usingOrig && _orig) { try { _orig.volume = v; } catch (e) {} }
    if (Math.abs(v - _lastVolumeSent) < 0.002) return;
    _lastVolumeSent = v;
    invoke('audio_engine_set_volume', { volume: v }).catch(function () {});
  }

  function currentPosition() {
    if (!_paused && _playing) {
      var t = _posBase + (now() - _stateAt) / 1000;
      if (_duration > 0) t = Math.min(t, _duration);
      return Math.max(0, t);
    }
    return Math.max(0, _posBase);
  }

  function setSrcForIndex(idx) {
    var s = songOf(idx);
    if (!s) return;
    if (s.url) _src = s.url;
    else _src = 'native://' + ((s.source || 'netease') + '_' + (s.nid != null ? s.nid : idx));
  }

  function onEngineTrackIndex(idx) {
    if (idx < 0) return;
    setSrcForIndex(idx);
    _currentForced = true;
    if (typeof cur !== 'undefined' && idx !== cur && typeof window.onNativeTrackChange === 'function') {
      try { window.onNativeTrackChange(idx); } catch (e) { console.error('[native-audio] track change', e); }
    }
  }

  function onState(st) {
    if (!st || typeof st !== 'object') return;
    if (_usingOrig) return;
    var prevDuration = _duration;
    var prevCurrent = _current;
    var wasPaused = _paused;
    var wasPlayingFlag = _playing;
    var prevReady = _ready;
    var prevSr = _sampleRate;
    var nowMs = now();

    _sampleRate = Number(st.sampleRate) || _sampleRate || 0;
    if (_sampleRate && _sampleRate !== prevSr) {
      var infoEl = document.getElementById('eqInfo');
      if (infoEl && window.AudioEngine && typeof AudioEngine.enabled === 'function') {
        infoEl.textContent = AudioEngine.enabled()
          ? ('Rust WASAPI · ' + (_sampleRate / 1000).toFixed(1) + ' kHz · 10 段')
          : '直通 · Rust 引擎';
      }
    }
    _ready = !!st.ready;
    _buffering = !!st.buffering;
    _duration = Number(st.duration) || 0;
    _playing = !!st.playing;

    if (st.current != null) {
      _current = Number(st.current) | 0;
    }
    if (prevCurrent !== _current && _current >= 0) {
      if (!_currentForced && (_current !== cur || !_src)) {
        onEngineTrackIndex(_current);
      } else if (_current !== prevCurrent && _current !== cur) {
        onEngineTrackIndex(_current);
      }
      _currentForced = false;
    }

    // position：seek 后短暂忽略旧状态，避免歌词/进度条回跳
    var pos = Number(st.position) || 0;
    if (_seekTarget != null) {
      if (Math.abs(pos - _seekTarget) < 0.8 || nowMs > _seekUntil) {
        _seekTarget = null;
        _posBase = pos;
        _stateAt = nowMs;
      }
    } else {
      _posBase = pos;
      _stateAt = nowMs;
    }

    var err = st.error ? String(st.error) : '';
    if (err !== _lastError) {
      if (err) {
        _lastError = err;
        fire('error');
      } else {
        _lastError = '';
      }
    }

    // ended / 自动切歌
    if (st.ended) {
      if (!_endedSent) {
        _endedSent = true;
        _ended = true;
        _wantPlaying = false;
        if (!_paused) { _paused = true; }
        fire('pause');
        fire('ended');
        fire('timeupdate');
      }
    } else {
      _ended = false;
      _endedSent = false;
    }

    // 播放 / 暂停态（考虑请求后的短暂窗口，避免旧状态事件来回抖动）
    var uiPlaying = _playing || (_buffering && _wantPlaying);
    if (_wantPlaying && !uiPlaying && !err && !st.ended && (nowMs - _lastPlayReq < 1100)) uiPlaying = true;
    if (_wantPlaying && _buffering) uiPlaying = true;
    if (!_wantPlaying && (nowMs - _lastPauseReq < 800)) uiPlaying = false;

    _paused = !uiPlaying;
    if (_paused !== wasPaused) {
      if (_paused) fire('pause'); else fire('play');
    }

    // 元数据 / 长度变化
    if (_ready && (!prevReady || _duration !== prevDuration || prevCurrent !== _current) && _duration > 0) {
      fire('loadedmetadata');
    }
    if (!st.ended && (uiPlaying || wasPlayingFlag || _duration !== prevDuration)) {
      fire('timeupdate');
    }
  }

  var adapter = {
    addEventListener: function (type, fn, opts) { addListener(type, fn, opts); },
    removeEventListener: function (type, fn) { removeListener(type, fn); },
    load: function () {},
    canPlayType: function () { return 'probably'; },
    get src() { return _src; },
    set src(v) {
      var nv = (v == null) ? '' : String(v);
      if (nv !== _src) _preSeek = null;
      _src = nv;
    },
    get currentSrc() { return _src; },
    get paused() { return _usingOrig && _orig ? !!_orig.paused : _paused; },
    get ended() { return _usingOrig && _orig ? !!_orig.ended : _ended; },
    get duration() { return (_usingOrig && _orig) ? (_orig.duration || 0) : (_duration || 0); },
    get currentTime() {
      if (_usingOrig && _orig && isFinite(_orig.currentTime)) return _orig.currentTime || 0;
      return currentPosition();
    },
    set currentTime(v) {
      v = Math.max(0, Number(v) || 0);
      if (_usingOrig && _orig) {
        try { _orig.currentTime = v; } catch (e) {}
        _posBase = v; _stateAt = now();
        fire('timeupdate');
        return;
      }
      _seekTarget = v;
      _seekUntil = now() + 800;
      _posBase = v;
      _stateAt = now();
      /* 新歌尚未 set_queue / Load：先暂存，play() 链里在 set_queue 之后补发 */
      var sameLoaded = _ready && _current === ((typeof cur !== 'undefined') ? cur : -1);
      if (sameLoaded) {
        _preSeek = null;
        invoke('audio_engine_seek', { secs: v }).catch(function () {});
      } else {
        _preSeek = v;
      }
      fire('timeupdate');
    },
    get volume() { return _volume; },
    set volume(v) { applyVolume(v); },
    get readyState() { return (_usingOrig && _orig) ? _orig.readyState : (_ready ? 4 : (_duration > 0 ? 2 : 0)); },
    get sampleRate() { return _sampleRate; },
    play: function () {
      _src = _src || (songOf(cur) && (songOf(cur)._rawUrl || songOf(cur).url)) || ('native://' + (typeof cur !== 'undefined' ? cur : -1));
      if (shouldUseOrig()) {
        if (!_orig) _orig = document.getElementById('audio');
        bindOrig();
        if (!_orig) return Promise.resolve();
        _wantPlaying = true; _lastPlayReq = now(); _ended = false; _endedSent = false;
        if (!_usingOrig) {
          _usingOrig = true;
          _playing = false;
          invoke('audio_engine_stop').catch(function () {});
        }
        var url = _src;
        try {
          if (_orig.getAttribute('src') !== url) { _orig.src = url; _orig.load(); }
          _orig.volume = _volume;
        } catch (e) {}
        if (_paused) { _paused = false; fire('play'); }
        try {
          if (_orig.ended) _orig.currentTime = 0;
          var pr = _orig.play();
          if (pr && pr.catch) pr.catch(function (e) {
            _lastError = String((e && e.message) || e);
            _paused = true; fire('error');
          });
        } catch (e) {
          _lastError = String(e && e.message || e); _paused = true; fire('error');
        }
        return Promise.resolve();
      }
      if (_usingOrig) {
        _usingOrig = false;
        try { _orig.pause(); _orig.removeAttribute('src'); _orig.load(); } catch (e) {}
      }
      _wantPlaying = true;
      _lastPlayReq = now();
      _ended = false;
      _endedSent = false;
      if (_paused) { _paused = false; fire('play'); }
      var p = _lastPlayChain || Promise.resolve();
      _lastPlayChain = p.then(function () {
        return syncQueue();
      }).then(function () {
        if (_preSeek != null) {
          var target = _preSeek;
          _preSeek = null;
          return invoke('audio_engine_seek', { secs: target });
        }
      }).then(function () {
        return invoke('audio_engine_play');
      }).catch(function (e) {
        _lastError = String((e && e.message) || e);
        _paused = true;
        fire('error');
      });
      return Promise.resolve();
    },
    pause: function () {
      _wantPlaying = false;
      _lastPauseReq = now();
      if (!_paused) { _paused = true; fire('pause'); }
      if (_usingOrig) { try { _orig.pause(); } catch (e) {} return; }
      invoke('audio_engine_pause').catch(function () {});
    },
    removeAttribute: function (name) {
      if (String(name).toLowerCase() === 'src') {
        this.stop();
      }
    },
    stop: function () {
      if (_usingOrig && _orig) {
        try { _orig.pause(); _orig.removeAttribute('src'); _orig.load(); } catch (e) {}
      }
      _usingOrig = false;
      _src = '';
      _wantPlaying = false;
      _paused = true;
      _ended = false;
      _endedSent = false;
      _ready = false;
      _buffering = false;
      _duration = 0;
      _posBase = 0;
      _stateAt = now();
      _playing = false;
      _current = -1;
      _seekTarget = null;
      _preSeek = null;
      _lastError = '';
      invoke('audio_engine_stop').catch(function () {});
      fire('timeupdate');
    },
    syncQueue: syncQueue,
    /* 主界面按引导快照重建：直接把适配器接到后台引擎当前曲目与状态，不触发 syncQueue / 重播 */
    adopt: function (idx, st) {
      idx = Number(idx);
      if (!(idx >= 0)) return;
      setSrcForIndex(idx);
      _current = idx;
      _currentForced = true;
      _endedSent = false;
      if (st) {
        _ready = !!st.ready || Number(st.duration) > 0;
        _buffering = !!st.buffering;
        _duration = Number(st.duration) || 0;
        _posBase = Number(st.position) || 0;
        _stateAt = now();
        _playing = !!st.playing && !_buffering;
        _paused = !(_playing || _buffering);
        _ended = !!st.ended;
        _endedSent = !!st.ended;
        _wantPlaying = !!st.playing;
      }
    },
    setCrossfade: function (secs) {
      secs = Math.max(0, Number(secs) || 0);
      invoke('audio_engine_set_crossfade', { secs: secs }).catch(function () {});
    },
    setEq: function (cfg) {
      cfg = cfg || {};
      var bands = Array.isArray(cfg.bands) ? cfg.bands.slice(0, 10).map(function (v) { return Number(v) || 0; }) : [];
      invoke('audio_engine_set_eq', {
        cfg: {
          enabled: !!cfg.enabled,
          bands: bands,
          preamp: Number(cfg.preamp) || 0,
          limiter: cfg.limiter !== false
        }
      }).catch(function () {});
    },
    crossOrigin: '',
    preload: 'auto'
  };

  // 绑定到全局 audio（后续 player/fade/lyrics/lyrics-engine 等脚本都会使用它）
  try {
    window.audio = adapter;
    if (typeof audio !== 'undefined') { audio = adapter; }
    var orig = document.getElementById('audio');
    if (orig) { try { orig.pause(); } catch (e) {} }
  } catch (e) {}

  bindOrig();

  // 监听 Rust 状态事件
  try {
    T.event.listen('milayer://audio-state', function (ev) {
      onState(ev && ev.payload);
    }).catch(function () {});
  } catch (e) {}
  invoke('audio_engine_get_status').then(onState).catch(function () {});

  adapter.active = true;
  adapter.__onState = onState; // 测试 / 调试
  return adapter;
})();

window.NativeAudio = NativeAudio;
