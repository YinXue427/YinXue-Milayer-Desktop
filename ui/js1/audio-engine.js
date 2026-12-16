/* ============================================================
   高保真音频链（WebAudio）
   ------------------------------------------------------------
   <audio> → 10 段 Biquad EQ → 预增益 → 软限幅 → 输出
   - 全程 32-bit float，避免老式 gain 节点链的量化与削波
   - 网易云音频先经本机代理（MediaAPI），否则跨域会被静音
   - 关闭时走 dry 通路，不经过任何滤波，等于直通
   ============================================================ */

var AudioEngine = (function () {
  var FREQS = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  var LABELS = ['32', '63', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];
  var PRESETS = {
    flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    pop: [1.5, 2, 1, 0.5, 1.5, 2, 2, 1, 0.5, 0.5],
    rock: [3, 2.5, 1, -1, -1.5, 0.5, 2, 3, 4, 3.5],
    vocal: [-3, -2, -1, 1.5, 3, 3.5, 2.5, 0.5, -1.5, -2.5],
    classical: [2, 1.5, 0.5, 0, 0, -0.5, -1, -1.5, -2, -2.5],
    electronic: [4, 3, 1, -1, -0.5, 1, 2.5, 3.5, 4, 3],
    night: [-4, -3, -2, 0, 1, 1.5, 0.5, -1, -2, -3]
    };
  var PRESET_NAMES = { flat: '平直', pop: '流行', rock: '摇滚', vocal: '人声', classical: '古典', electronic: '电子', night: '深夜' };

  var ctx = null, input = null, preamp = null, wet = null, dry = null, limiter = null;
  var filters = [];
  var sources = new WeakMap();
  var enabled = false;
  var bands = PRESETS.flat.slice();
  var preDb = 0;
  var limiterOn = true;
  var preset = 'flat';
  var mounted = false;

  function nativeMode() { return !!(window.NativeAudio && window.NativeAudio.active); }

  function syncNative() {
    if (!nativeMode()) return;
    try {
      NativeAudio.setEq({ enabled: enabled, bands: bands, preamp: preDb, limiter: limiterOn });
    } catch (e) {}
  }

  function load() {
    enabled = Store.get('eq_on', false) === true;
    var saved = Store.get('eq_bands', null);
    if (Array.isArray(saved) && saved.length === 10) bands = saved.map(function (v) { return Number(v) || 0; });
    preDb = Number(Store.get('eq_preamp', 0)) || 0;
    limiterOn = Store.get('eq_limiter', true) !== false;
    preset = Store.get('eq_preset', 'flat') || 'flat';
  }

  function save() {
    Store.set('eq_on', enabled);
    Store.set('eq_bands', bands);
    Store.set('eq_preamp', preDb);
    Store.set('eq_limiter', limiterOn);
    Store.set('eq_preset', preset);
  }

  function ensureCtx() {
    if (ctx) return ctx;
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
    } catch (e) {
      try { ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' }); } catch (e2) { return null; }
    }
    input = ctx.createGain();
    input.gain.value = 1;

    dry = ctx.createGain();
    dry.gain.value = enabled ? 0 : 1;

    preamp = ctx.createGain();
    wet = ctx.createGain();
    wet.gain.value = enabled ? 1 : 0;

    filters = FREQS.map(function (f, i) {
      var bq = ctx.createBiquadFilter();
      bq.type = 'peaking';
      bq.frequency.value = f;
      bq.Q.value = 1.0;
      bq.gain.value = bands[i] || 0;
      return bq;
    });

    limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.004;
    limiter.release.value = 0.28;

    input.connect(dry);
    dry.connect(ctx.destination);

    var tail = preamp;
    filters.forEach(function (f) {
      tail.connect(f);
      tail = f;
    });
    tail.connect(limiter);
    limiter.connect(wet);
    wet.connect(ctx.destination);

    input.connect(preamp);
    apply();
    return ctx;
  }

  function apply() {
    syncNative();
    if (ctx && !nativeMode()) {
      if (preamp) preamp.gain.value = Math.pow(10, preDb / 20);
      filters.forEach(function (f, i) { f.gain.value = bands[i] || 0; });
      if (dry) dry.gain.value = enabled ? 0 : 1;
      if (wet) wet.gain.value = enabled ? 1 : 0;
      if (limiter) limiter.ratio.value = limiterOn ? 12 : 1;
    }
    var sw = document.getElementById('toggleEq');
    if (sw) sw.checked = enabled;
    var info = document.getElementById('eqInfo');
    if (info) {
      if (nativeMode()) {
        var nsr = Number(NativeAudio.sampleRate) || 0;
        info.textContent = enabled
          ? ('Rust WASAPI · ' + (nsr ? (nsr / 1000).toFixed(1) + ' kHz' : '设备默认') + ' · 10 段')
          : '直通 · Rust 引擎';
      } else {
        var sr = ctx ? (ctx.sampleRate / 1000).toFixed(1) + ' kHz' : '设备默认';
        info.textContent = enabled ? ('32-bit float · ' + sr + ' · 10 段') : '直通';
      }
    }
  }

  function attach(el) {
    if (nativeMode()) return;
    if (!el || !ctx) return;
    if (sources.has(el)) return;
    try {
      var src = ctx.createMediaElementSource(el);
      src.connect(input);
      sources.set(el, src);
    } catch (e) {
      /* 同一个元素只能建一次 source；重复调用忽略 */
    }
  }

  function resume() {
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(function () {});
  }

  /* 在设置 audio.src 之前调用：确保跨域属性和音频图都已就绪 */
  function beforeSrc(el, url) {
    if (nativeMode()) return;
    if (!el) return;
    MediaAPI.applyTo(el, url);
    if (!enabled) return;
    if (!MediaAPI.ready && /^https?:/i.test(url || '')) {
      /* 没有本地代理时接 WebAudio 会被浏览器静音，宁可临时直通 */
      return;
    }
    ensureCtx();
    resume();
    attach(el);
  }

  function setEnabled(on, silent) {
    if (nativeMode()) {
      enabled = !!on;
      apply();
      save();
      if (!silent) toast(enabled ? '高保真音频链已开启（Rust 引擎）' : '已切回直通输出');
      return true;
    }
    if (on && !MediaAPI.ready) {
      var swFail = document.getElementById('toggleEq');
      if (swFail) swFail.checked = false;
      if (!silent) toast('音频引擎需要桌面版与本地媒体服务');
      return false;
    }
    enabled = !!on;
    ensureCtx();
    resume();
    if (enabled) {
      attach(audio);
      if (window.Fade && typeof Fade.preAudio === 'function') attach(Fade.preAudio());
    }
    apply();
    save();
    if (!silent) toast(enabled ? '高保真音频链已开启' : '已切回直通输出');
    return true;
  }

  function setBand(i, db) {
    bands[i] = Math.max(-15, Math.min(15, Number(db) || 0));
    if (filters[i]) filters[i].gain.value = bands[i];
    preset = 'custom';
    save();
    syncNative();
    draw();
  }

  function setPreamp(db) {
    preDb = Math.max(-15, Math.min(15, Number(db) || 0));
    apply();
    save();
    draw();
  }

  function setLimiter(on) {
    limiterOn = !!on;
    apply();
    save();
  }

  function applyPreset(key) {
    preset = key;
    if (PRESETS[key]) bands = PRESETS[key].slice();
    filters.forEach(function (f, i) { f.gain.value = bands[i]; });
    save();
    syncNative();
    syncSliders();
    draw();
  }

  function resetFlat() {
    preset = 'flat';
    bands = PRESETS.flat.slice();
    preDb = 0;
    if (filters.length) filters.forEach(function (f) { f.gain.value = 0; });
    apply();
    save();
    syncSliders();
    draw();
  }

  /* ---------- 曲线：用真实 Biquad 的频率响应叠加 ---------- */
  function draw() {
    var canvas = document.getElementById('eqCanvas');
    if (!canvas) return;
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.clientWidth || 560, h = canvas.clientHeight || 150;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    var g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);

    var pad = 10;
    g.strokeStyle = 'rgba(255,255,255,.08)';
    g.lineWidth = 1;
    for (var i = 0; i <= 4; i++) {
      var y = pad + (h - pad * 2) * i / 4;
      g.beginPath(); g.moveTo(pad, y); g.lineTo(w - pad, y); g.stroke();
    }
    g.fillStyle = 'rgba(255,255,255,.34)';
    g.font = '10px -apple-system, system-ui';
    LABELS.forEach(function (lab, i) {
      var x = pad + (w - pad * 2) * i / 9;
      g.fillText(lab, x - 6, h - 1);
    });

    var freqs = [];
    var maxF = 20000;
    for (var k = 0; k < 220; k++) freqs.push(20 * Math.pow(maxF / 20, k / 219));
    var dbAt = function (f) {
      var sum = 0;
      bands.forEach(function (b, idx) {
        var fc = FREQS[idx];
        var oct = Math.log2(f / fc);
        sum += b * Math.exp(-(oct * oct) / 0.42);
      });
      return sum;
    };
    var maxDb = 18;
    g.beginPath();
    freqs.forEach(function (f, idx) {
      var x = pad + (w - pad * 2) * (Math.log(f / 20) / Math.log(maxF / 20));
      var db = dbAt(f) + preDb;
      var y = h / 2 - (db / maxDb) * (h / 2 - pad);
      if (idx === 0) g.moveTo(x, y); else g.lineTo(x, y);
    });
    var grad = g.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, 'rgba(126,150,255,.9)');
    grad.addColorStop(1, 'rgba(190,210,255,.95)');
    g.strokeStyle = grad;
    g.lineWidth = 2;
    g.stroke();
    g.lineTo(w - pad, h / 2);
    g.lineTo(pad, h / 2);
    g.fillStyle = 'rgba(126,150,255,.10)';
    g.fill();
  }

  function buildSliders() {
    var box = document.getElementById('eqBands');
    if (!box || box.childElementCount) return;
    FREQS.forEach(function (f, i) {
      var col = document.createElement('div');
      col.className = 'eq-band';
      col.innerHTML = '<span class="eq-db" data-db="' + i + '">0</span>' +
        '<input type="range" min="-15" max="15" step="0.5" value="0" data-band="' + i + '" aria-label="' + LABELS[i] + 'Hz">' +
        '<span class="eq-hz">' + LABELS[i] + '</span>';
      box.appendChild(col);
    });
    box.addEventListener('input', function (e) {
      var r = e.target.closest('input[data-band]');
      if (!r) return;
      var i = Number(r.dataset.band);
      setBand(i, r.value);
      var db = box.querySelector('[data-db="' + i + '"]');
      if (db) db.textContent = (Number(r.value) > 0 ? '+' : '') + Number(r.value).toFixed(1).replace('.0', '');
    });
    box.addEventListener('change', function () { draw(); });
  }

  function syncSliders() {
    var box = document.getElementById('eqBands');
    if (!box) return;
    box.querySelectorAll('input[data-band]').forEach(function (r) {
      var i = Number(r.dataset.band);
      r.value = String(bands[i] || 0);
      var db = box.querySelector('[data-db="' + i + '"]');
      if (db) db.textContent = (bands[i] > 0 ? '+' : '') + Number(bands[i]).toFixed(1).replace('.0', '');
    });
    var pre = document.getElementById('eqPreamp');
    if (pre) { pre.value = String(preDb); }
    var pv = document.getElementById('eqPreampVal');
    if (pv) pv.textContent = (preDb > 0 ? '+' : '') + preDb.toFixed(1).replace('.0', '') + ' dB';
    var lim = document.getElementById('eqLimiter');
    if (lim) lim.checked = limiterOn;
    var chips = document.getElementById('eqPresets');
    if (chips) chips.querySelectorAll('[data-preset]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.preset === preset);
    });
  }

  function openModal() {
    var modal = document.getElementById('eqModal');
    if (!modal) return;
    modal.classList.add('on');
    buildSliders();
    syncSliders();
    draw();
    window.dispatchEvent(new Event('resize'));
  }

  function closeModal() {
    var modal = document.getElementById('eqModal');
    if (modal) modal.classList.remove('on');
  }

  function mount() {
    if (mounted) return;
    mounted = true;
    load();
    var open = document.getElementById('btnEqOpen');
    if (open) open.addEventListener('click', openModal);
    var close = document.getElementById('eqClose');
    if (close) close.addEventListener('click', closeModal);
    var done = document.getElementById('eqApply');
    if (done) done.addEventListener('click', closeModal);
    var modal = document.getElementById('eqModal');
    if (modal) modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
    var sw = document.getElementById('toggleEq');
    if (sw) {
      sw.checked = enabled;
      sw.addEventListener('change', function () { setEnabled(sw.checked); });
    }
    if (typeof audio !== 'undefined' && audio) {
      audio.addEventListener('play', resume);
    }
    var presetBox = document.getElementById('eqPresets');
    if (presetBox) presetBox.addEventListener('click', function (e) {
      var b = e.target.closest('[data-preset]');
      if (!b) return;
      applyPreset(b.dataset.preset);
      syncSliders();
    });
    var pre = document.getElementById('eqPreamp');
    if (pre) {
      pre.value = String(preDb);
      pre.addEventListener('input', function () { setPreamp(pre.value); syncSliders(); });
    }
    var lim = document.getElementById('eqLimiter');
    if (lim) {
      lim.checked = limiterOn;
      lim.addEventListener('change', function () { setLimiter(lim.checked); });
    }
    var reset = document.getElementById('eqReset');
    if (reset) reset.addEventListener('click', function () { resetFlat(); });
    apply();
    window.addEventListener('resize', function () { if (modal && modal.classList.contains('on')) draw(); });
  }

  return {
    mount: mount,
    beforeSrc: beforeSrc,
    attach: attach,
    enabled: function () { return enabled; },
    setEnabled: setEnabled,
    open: openModal,
    close: closeModal,
    presetName: function () { return PRESET_NAMES[preset] || '自定义'; }
  };
})();
