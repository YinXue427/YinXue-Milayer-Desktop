/* ============================================================
   设置窗口
   —— 只负责读写 localStorage 和把改动广播给主窗口，
      不做预览、不持有播放器状态
   ============================================================ */
(function () {
  var T = window.__TAURI__ || null;
  var has = !!(T && T.core && T.core.invoke);
  if (has) document.documentElement.classList.add('is-tauri');

  function $(id) { return document.getElementById(id); }
  function invoke(cmd, args) {
    if (!has) return Promise.reject(new Error('not tauri'));
    return T.core.invoke(cmd, args || {});
  }
  function emit(name, payload) {
    if (T && T.event) { try { T.event.emit(name, payload); } catch (e) {} }
  }

  var Store = {
    get: function (k, d) {
      try {
        var v = localStorage.getItem('yin_' + k);
        if (v === null) return d;
        try { return JSON.parse(v); } catch (e) { return v; }
      } catch (e) { return d; }
    },
    set: function (k, v) {
      try { localStorage.setItem('yin_' + k, typeof v === 'string' ? v : JSON.stringify(v)); } catch (e) {}
    }
  };
  window.Store = Store;

  function toast(msg) {
    var el = $('toast'), tx = $('toastText');
    if (!el) return;
    tx.textContent = msg;
    el.classList.add('on');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove('on'); }, 1800);
  }

  function broadcast(key, value, extra) {
    var p = { key: key, value: value };
    if (extra) for (var k in extra) p[k] = extra[k];
    emit('milayer://setting-changed', p);
  }

  /* ---------- 分类切换 ---------- */
  var nav = $('sideNav');
  function showPane(name) {
    nav.querySelectorAll('.side-item').forEach(function (b) {
      b.classList.toggle('on', b.dataset.pane === name);
    });
    document.querySelectorAll('.pane').forEach(function (p) {
      p.classList.toggle('on', p.dataset.pane === name);
    });
    var wrap = $('paneWrap');
    if (wrap) wrap.scrollTop = 0;
  }
  if (nav) nav.addEventListener('click', function (e) {
    var b = e.target.closest('.side-item');
    if (b) showPane(b.dataset.pane);
  });

  /* ---------- 关闭 ---------- */
  function closeWin() {
    try {
      var W = T && (T.window || T.Window);
      var cur = W && W.getCurrentWindow && W.getCurrentWindow();
      if (cur) { cur.close(); return; }
    } catch (e) {}
    window.close();
  }
  var closeBtn = $('winClose');
  if (closeBtn) closeBtn.addEventListener('click', closeWin);
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeWin();
  });

  /* ---------- 外观 ---------- */
  var accent = Store.get('accent', '#ffffff') || '#ffffff';
  function paintAccent(v) {
    accent = v;
    document.documentElement.style.setProperty('--accent', v);
    var val = $('accentVal'); if (val) val.textContent = v;
    var pick = $('accentPick'); if (pick) pick.value = /^#[0-9a-f]{6}$/i.test(v) ? v : '#ffffff';
    document.querySelectorAll('#swatches button').forEach(function (b) {
      b.classList.toggle('on', (b.dataset.c || '').toLowerCase() === v.toLowerCase());
    });
  }
  paintAccent(accent);

  var sw = $('swatches');
  if (sw) sw.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-c]');
    if (!b) return;
    paintAccent(b.dataset.c);
    Store.set('accent', b.dataset.c);
    broadcast('accent', b.dataset.c);
  });
  var ap = $('accentPick');
  if (ap) ap.addEventListener('input', function () {
    paintAccent(this.value);
    Store.set('accent', this.value);
    broadcast('accent', this.value);
  });

  /* 背景模式 */
  var bgSeg = $('bgModeSeg');
  function paintBg(mode) {
    if (!bgSeg) return;
    bgSeg.querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b.dataset.v === mode); });
    var row = $('customBgRow');
    if (row) row.style.opacity = '1';
  }
  var bgMode = Store.get('bg_mode', 'cover') || 'cover';
  paintBg(bgMode);
  if (bgSeg) bgSeg.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-v]');
    if (!b) return;
    bgMode = b.dataset.v;
    paintBg(bgMode);
    Store.set('bg_mode', bgMode);
    broadcast('bg_mode', bgMode);
  });

  /* 自定义背景 */
  function paintBgState() {
    var v = Store.get('custom_bg', '');
    var el = $('customBgState');
    if (el) el.textContent = v ? '已设置，切换模式后生效' : '未选择';
  }
  paintBgState();
  var pick = $('pickBg'), file = $('bgFile');
  if (pick && file) {
    pick.addEventListener('click', function () { file.click(); });
    file.addEventListener('change', function () {
      var f = this.files && this.files[0];
      this.value = '';
      if (!f) return;
      var img = new Image();
      img.onload = function () {
        try {
          var maxW = 1920, ratio = Math.min(1, maxW / img.width);
          var c = document.createElement('canvas');
          c.width = Math.round(img.width * ratio);
          c.height = Math.round(img.height * ratio);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          var url = c.toDataURL('image/jpeg', 0.82);
          Store.set('custom_bg', url);
          Store.set('bg_mode', 'custom');
          bgMode = 'custom';
          paintBg('custom');
          paintBgState();
          broadcast('custom_bg', url);
          broadcast('bg_mode', 'custom');
          toast('背景已更新');
        } catch (e) { toast('这张图处理不了，换一张试试'); }
      };
      img.onerror = function () { toast('图片读取失败'); };
      img.src = URL.createObjectURL(f);
    });
  }

  /* 界面 */
  function bindSlider(id, out, fmt, key, save) {
    var el = $(id), lab = $(out);
    if (!el) return;
    var saved = Store.get(key, parseInt(el.value, 10));
    if (saved != null && saved !== '') el.value = saved;
    if (lab) lab.textContent = fmt(el.value);
    el.addEventListener('input', function () {
      if (lab) lab.textContent = fmt(this.value);
      if (save) save(this.value);
      broadcast(key, Number(this.value));
    });
  }
  bindSlider('scale', 'valScale', function (v) { return v + '%'; }, 'ui_scale');
  bindSlider('blur', 'valBlur', function (v) { return v + 'px'; }, 'blur');
  bindSlider('dark', 'valDark', function (v) { return v + '%'; }, 'dark');

  /* ---------- 音源 ---------- */
  var sourceSeg = $('sourceSeg');
  var qqRow = $('qqCookieRow');
  var qqInput = $('qqCookie');
  var source = Store.get('music_source', 'netease') === 'qq' ? 'qq' : 'netease';

  function paintSource(v) {
    source = v === 'qq' ? 'qq' : 'netease';
    if (sourceSeg) sourceSeg.querySelectorAll('button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.v === source);
    });
    var state = $('sourceState');
    if (state) state.textContent = '已启用';
    if (qqRow) qqRow.classList.toggle('on', source === 'qq');
    var hint = $('sourceHint');
    if (hint) hint.textContent = source === 'qq'
      ? (Store.get('qq_cookie', '') ? 'QQ 音乐已启用；切换后重新加载首页和搜索结果。' : 'QQ 音乐未填写 Cookie，只能播放免费歌曲。')
      : '切换后重新加载首页和搜索结果；播放中的歌曲不受影响。';
  }
  if (qqInput) qqInput.value = Store.get('qq_cookie', '') || '';
  paintSource(source);

  if (sourceSeg) sourceSeg.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-v]');
    if (!b) return;
    paintSource(b.dataset.v);
    Store.set('music_source', source);
    broadcast('music_source', source);
    toast(source === 'qq' ? '已切换到 QQ 音乐' : '已切换到网易云音乐');
  });

  var saveQq = $('saveQqCookie');
  if (saveQq) saveQq.addEventListener('click', function () {
    var v = (qqInput && qqInput.value.trim()) || '';
    Store.set('qq_cookie', v);
    broadcast('qq_cookie', v);
    paintSource(source);
    toast(v ? 'QQ Cookie 已保存' : 'QQ Cookie 已清空');
  });

  var clearQq = $('clearQqCookie');
  if (clearQq) clearQq.addEventListener('click', function () {
    if (qqInput) qqInput.value = '';
    Store.set('qq_cookie', '');
    broadcast('qq_cookie', '');
    paintSource(source);
    toast('QQ Cookie 已清除');
  });

  /* ---------- 音质 ---------- */
  var audioSeg = $('audioSeg');
  var AUDIO = {
    standard: '标准 · 128kbps',
    higher: '较高 · 192kbps',
    exhigh: '极高 · 320kbps',
    lossless: '无损 · FLAC',
    hires: 'Hi-Res · 高解析'
  };
  function paintAudio(v) {
    if (!audioSeg) return;
    audioSeg.querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b.dataset.v === v); });
    var h = $('audioHint');
    if (h) h.textContent = (AUDIO[v] || AUDIO.exhigh) + '。会员级别不够时会自动回退到可用档位。';
  }
  var lvl = Store.get('audio_level', 'exhigh') || 'exhigh';
  if (!AUDIO[lvl]) lvl = 'exhigh';
  paintAudio(lvl);
  if (audioSeg) audioSeg.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-v]');
    if (!b) return;
    lvl = b.dataset.v;
    paintAudio(lvl);
    Store.set('audio_level', lvl);
    broadcast('audio_level', lvl);
    toast('音质已切换为「' + (AUDIO[lvl] || '').split(' · ')[0] + '」');
  });

  /* ---------- 播放 ---------- */
  var qSeg = $('queueSeg');
  function paintQueue(v) {
    if (!qSeg) return;
    qSeg.querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b.dataset.v === v); });
  }
  var qmode = Store.get('play_mode', 'replace') === 'insert' ? 'insert' : 'replace';
  paintQueue(qmode);
  if (qSeg) qSeg.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-v]');
    if (!b) return;
    qmode = b.dataset.v;
    paintQueue(qmode);
    Store.set('play_mode', qmode);
    broadcast('play_mode', qmode);
  });

  function bindSwitch(id, key, initial, after) {
    var el = $(id);
    if (!el) return;
    el.checked = !!initial;
    el.addEventListener('change', function () {
      Store.set(key, this.checked);
      broadcast(key, this.checked);
      if (after) after(this.checked);
    });
  }
  bindSwitch('fadeOn', 'fade_on', Store.get('fade_on', true) !== false);
  bindSwitch('autoplay', 'autoplay', Store.get('autoplay', false) === true);
  bindSwitch('mediaLyric', 'media_lyric_title', Store.get('media_lyric_title', true) !== false);

  var fadeEl = $('fadeMs'), fadeLab = $('valFade');
  var fadeSec = Math.round(Number(Store.get('fade_ms', 3000)) / 100) / 10;
  if (fadeEl) {
    fadeEl.value = String(fadeSec);
    if (fadeLab) fadeLab.textContent = fadeSec.toFixed(1) + 's';
    fadeEl.addEventListener('input', function () {
      var v = Number(this.value);
      if (fadeLab) fadeLab.textContent = v.toFixed(1) + 's';
      Store.set('fade_ms', Math.round(v * 1000));
      Store.set('fade_on', v > 0);
      var sw = $('fadeOn'); if (sw) sw.checked = v > 0;
      broadcast('fade_ms', Math.round(v * 1000));
      broadcast('fade_on', v > 0);
    });
  }

  /* ---------- 歌词 ---------- */
  var DEF = {
    amll: { size: 32, gap: 1.4, spring: true, blur: true, scale: true, hide: false, fade: 0.5, trans: true, roman: true, center: false },
    classic: { size: 32, gap: 1.5, scale: 1.05, hide: true, trans: true }
  };
  function readOpts(eng) {
    var saved = Store.get('lyric_opt_' + eng, null) || {};
    var d = DEF[eng], o = {};
    for (var k in d) o[k] = (typeof saved[k] === typeof d[k]) ? saved[k] : d[k];
    return o;
  }
  var engine = Store.get('lyricEngine', 'amll') === 'classic' ? 'classic' : 'amll';
  var opts = { amll: readOpts('amll'), classic: readOpts('classic') };

  var engineSeg = $('engineSeg');
  function paintEngine() {
    if (engineSeg) engineSeg.querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b.dataset.v === engine); });
    var amll = engine === 'amll';
    ['fadeWidthRow', 'romanRow', 'centerRow'].forEach(function (id) {
      var el = $(id); if (el) el.style.display = amll ? '' : 'none';
    });
    var sp = $('optSpring'); if (sp && sp.closest('.row')) sp.closest('.row').style.display = amll ? '' : 'none';
    var bl = $('optBlur'); if (bl && bl.closest('.row')) bl.closest('.row').style.display = amll ? '' : 'none';
    paintOpts();
  }
  function paintOpts() {
    var o = opts[engine];
    var size = $('lySize'), sizeLab = $('valSize');
    var gap = $('lyGap'), gapLab = $('valGap');
    var fade = $('lyFade'), fadeLab = $('valFadeW');
    if (size) { size.value = o.size; if (sizeLab) sizeLab.textContent = o.size + 'px'; }
    if (gap) { gap.value = o.gap; if (gapLab) gapLab.textContent = Number(o.gap).toFixed(2); }
    if (fade) { fade.value = o.fade != null ? o.fade : 0.5; if (fadeLab) fadeLab.textContent = Number(fade.value).toFixed(2); }
    var map = { optScale: 'scale', optBlur: 'blur', optSpring: 'spring', optHide: 'hide', optTrans: 'trans', optRoman: 'roman', optCenter: 'center' };
    Object.keys(map).forEach(function (id) {
      var el = $(id);
      if (el) el.checked = !!o[map[id]];
    });
    if (engine === 'classic') {
      var sc = $('optScale'); if (sc) sc.checked = Number(o.scale) > 1;
    }
  }
  function setOpt(k, v) {
    if (engine === 'classic' && k === 'scale') v = v ? 1.05 : 1;
    opts[engine][k] = v;
    Store.set('lyric_opt_' + engine, opts[engine]);
    broadcast('lyric_opt', v, { engine: engine, opt: k });
  }
  if (engineSeg) engineSeg.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-v]');
    if (!b) return;
    engine = b.dataset.v;
    Store.set('lyricEngine', engine);
    paintEngine();
    broadcast('lyric_engine', engine);
  });
  paintEngine();

  function bindOpts() {
    function num(id, key, fmt, out) {
      var el = $(id);
      if (!el) return;
      el.addEventListener('input', function () {
        var v = Number(this.value);
        setOpt(key, v);
        var lab = $(out); if (lab) lab.textContent = fmt(v);
      });
    }
    num('lySize', 'size', function (v) { return v + 'px'; }, 'valSize');
    num('lyGap', 'gap', function (v) { return v.toFixed(2); }, 'valGap');
    num('lyFade', 'fade', function (v) { return v.toFixed(2); }, 'valFadeW');
    [['optScale', 'scale'], ['optBlur', 'blur'], ['optSpring', 'spring'], ['optHide', 'hide'], ['optTrans', 'trans'], ['optRoman', 'roman'], ['optCenter', 'center']].forEach(function (pair) {
      var el = $(pair[0]);
      if (!el) return;
      el.addEventListener('change', function () { setOpt(pair[1], this.checked); });
    });
  }
  bindOpts();

  var yrc = $('yrc');
  if (yrc) {
    yrc.checked = Store.get('enableYrcChar', true) !== false;
    yrc.addEventListener('change', function () {
      Store.set('enableYrcChar', this.checked);
      broadcast('enableYrcChar', this.checked);
    });
  }
  var three = $('threeD');
  if (three) {
    three.checked = Store.get('toggle3D', false) === true;
    three.addEventListener('change', function () {
      Store.set('toggle3D', this.checked);
      broadcast('toggle3D', this.checked);
    });
  }
  var resetLy = $('resetLyric');
  if (resetLy) resetLy.addEventListener('click', function () {
    var d = DEF[engine];
    opts[engine] = {};
    for (var k in d) opts[engine][k] = d[k];
    Store.set('lyric_opt_' + engine, opts[engine]);
    paintOpts();
    broadcast('lyric_reset', true, { engine: engine });
    toast('已恢复默认');
  });

  /* ---------- 桌面 ---------- */
  var auto = $('autostart');
  if (auto && has) {
    invoke('autostart_enabled').then(function (on) { auto.checked = !!on; }).catch(function () {});
    auto.addEventListener('change', function () {
      var on = this.checked;
      invoke('set_autostart', { on: on }).then(function () {
        Store.set('autostart_on', on);
        toast(on ? '已加入开机启动' : '已取消开机启动');
      }).catch(function (e) { toast('设置失败：' + e); auto.checked = !on; });
    });
  }
  var hk = $('hotkeys');
  if (hk) {
    hk.checked = Store.get('hotkeys_on', true) !== false;
    hk.addEventListener('change', function () {
      var on = this.checked;
      Store.set('hotkeys_on', on);
      invoke('set_global_hotkeys', { on: on }).catch(function () {});
      toast(on ? '全局快捷键已开启' : '全局快捷键已关闭');
    });
  }
  /* 性能模式：托盘菜单收起即销毁，右键时重建；关闭则预热常驻 */
  var perf = $('perfMode');
  if (perf) {
    perf.checked = Store.get('performance_mode', false) === true;
    if (!has) {
      var perfRow = $('perfModeRow');
      if (perfRow) perfRow.classList.add('disabled');
      perf.disabled = true;
    } else {
      perf.addEventListener('change', function () {
        var on = this.checked;
        Store.set('performance_mode', on);
        invoke('set_performance_mode', { on: on }).then(function () {
          toast(on ? '性能模式已开启' : '性能模式已关闭');
        }).catch(function (e) {
          perf.checked = !on;
          Store.set('performance_mode', !on);
          toast('设置失败：' + e);
        });
      });
    }
  }
  var openDesk = $('openDesktop');
  if (openDesk) openDesk.addEventListener('click', function () {
    invoke('open_main_page', { page: 'desktop' }).then(function () { closeWin(); }).catch(function () {});
  });

  /* ---------- 关于 ---------- */
  document.querySelectorAll('[data-url]').forEach(function (b) {
    b.addEventListener('click', function () {
      var url = b.dataset.url;
      if (has) invoke('open_external', { url: url }).catch(function () { window.open(url, '_blank'); });
      else window.open(url, '_blank');
    });
  });
  var reset = $('openReset');
  if (reset) reset.addEventListener('click', function () {
    invoke('open_main_page', { page: 'settings-old' }).then(function () { closeWin(); }).catch(function () {});
  });
  var docs = $('openDocs');
  if (docs) docs.addEventListener('click', function () {
    var url = 'https://milayer.kesug.com/docs.html';
    if (has) invoke('open_external', { url: url }).catch(function () {});
    else window.open(url, '_blank');
  });

  /* ---------- 主题包状态 ---------- */
  function paintTheme() {
    if (!has) return;
    invoke('theme_boot').then(function (b) {
      var el = $('themeState');
      if (el) el.textContent = b && b.name ? b.name : 'Noir 夜黑';
    }).catch(function () {});
  }
  paintTheme();
  var openThemes = $('openThemes');
  if (openThemes) openThemes.addEventListener('click', function () {
    invoke('open_app_window', { page: 'themes' }).catch(function () {});
  });
  if (T && T.event) {
    try { T.event.listen('milayer://theme-changed', paintTheme); } catch (e) {}
  }

  /* M3 滑杆：把已播段画到 --p */
  function paintSlider(sl) {
    var min = parseFloat(sl.min) || 0;
    var max = parseFloat(sl.max) || 100;
    var v = parseFloat(sl.value) || 0;
    var p = max > min ? ((v - min) / (max - min)) * 100 : 0;
    sl.style.setProperty('--p', Math.max(0, Math.min(100, p)).toFixed(2) + '%');
  }
  Array.prototype.forEach.call(document.querySelectorAll('.slider'), function (sl) {
    paintSlider(sl);
    sl.addEventListener('input', function () { paintSlider(sl); });
  });

  /* 版本号 */
  try {
    if (has && T.app && T.app.getVersion) {
      T.app.getVersion().then(function (v) {
        var a = $('aboutVer'); if (a) a.textContent = v;
        var s = $('sideVersion'); if (s) s.textContent = 'Milayer ' + v;
      }).catch(function () {});
    }
  } catch (e) {}
})();
