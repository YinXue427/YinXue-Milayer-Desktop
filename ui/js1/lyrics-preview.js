/* ============================================================
   设置页歌词预览：跟随 AMLL / 原版引擎与参数实时变化
   ============================================================ */

var LyricsPreview = (function () {

  var LINES = [
    { text: '也许世界就这样', tr: 'Maybe this is how the world is' },
    { text: '我也还在路上',   tr: 'I am still on the road' },
    { text: '没有人能诉说',   tr: 'No one to tell' },
    { text: '也许我只能沉默', tr: 'Maybe I can only stay silent' },
    { text: '眼泪湿润眼眶',   tr: 'Tears wet my eyes' }
  ];

  var stage = null;
  var idx = 0;
  var timer = null;
  var sig = '';

  function engine() {
    return (window.LyricEngine && LyricEngine.get) ? LyricEngine.get() : 'amll';
  }

  function opts() {
    if (window.LyricOpts && LyricOpts.all) return LyricOpts.all(engine()) || {};
    return {};
  }

  function isOpen() {
    var sub = document.getElementById('mySubView');
    var panel = document.getElementById('mySubSettings');
    return !!(sub && sub.classList.contains('on') && panel && panel.style.display !== 'none');
  }

  function build() {
    stage = document.getElementById('previewStage');
    if (!stage) return;

    var e = engine(), o = opts();
    sig = e + ':' + (o.trans ? 1 : 0) + ':' + (o.center ? 1 : 0);

    stage.innerHTML = '';
    stage.classList.toggle('center', e === 'amll' && !!o.center);

    var hint = document.getElementById('previewEngine');
    if (hint) hint.textContent = e === 'amll' ? 'AMLL' : '原版滚动';

    LINES.forEach(function (l) {
      var row = document.createElement('div');
      row.className = 'pl-row';
      var line = document.createElement('div');
      line.className = 'pl-line ' + (e === 'amll' ? 'pl-amll' : 'pl-classic');
      line.textContent = l.text;
      row.appendChild(line);
      if (o.trans) {
        var tr = document.createElement('div');
        tr.className = 'pl-tr';
        tr.textContent = l.tr;
        row.appendChild(tr);
      }
      stage.appendChild(row);
    });

    applyStyle();
    idx = 0;
    paint();
    startTimer();
  }

  function applyStyle() {
    if (!stage) return;
    var e = engine(), o = opts(), r = stage.style;
    r.setProperty('--pl-size', (o.size || 32) + 'px');
    r.setProperty('--pl-gap', o.gap || (e === 'amll' ? 1.2 : 1.5));

    if (e === 'classic') {
      r.setProperty('--pl-scale', o.scale || 1.05);
      r.setProperty('--pl-ease', 'cubic-bezier(.25,.46,.45,.94)');
      r.setProperty('--pl-wipe', '0s');
    } else {
      r.setProperty('--pl-scale', o.scale === false ? 1 : 1.06);
      r.setProperty('--pl-ease', o.spring === false ? 'ease' : 'cubic-bezier(.34,1.56,.64,1)');
      var soft = Math.max(2, Math.round((o.fade == null ? 0.5 : o.fade) * 26));
      r.setProperty('--pl-soft', soft + '%');
      r.setProperty('--pl-wipe', o.spring === false ? '1.2s' : '1.6s');
    }
  }

  function paint() {
    if (!stage) return;
    var e = engine(), o = opts();
    var rows = stage.children;

    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var line = row.firstElementChild;
      var d = i - idx;
      var passed = d < 0;
      var active = d === 0;
      var hidden = !!o.hide && passed;

      row.style.opacity = hidden ? '0' : '';
      row.style.filter = (!hidden && e === 'amll' && o.blur && !active)
        ? 'blur(' + Math.min(7, Math.abs(d) * 2 + 1.5) + 'px)' : '';
      line.style.opacity = (!hidden && passed) ? '0.3' : '';

      line.classList.toggle('active', active);
      row.classList.toggle('active', active);

      if (active && e === 'amll') {
        /* 重播一次逐字擦除：摘掉类 → 强制重排 → 加回 */
        line.classList.remove('active');
        void line.offsetWidth;
        line.classList.add('active');
      }
    }
  }

  function startTimer() {
    if (timer) clearInterval(timer);
    timer = setInterval(function () {
      if (!stage || !isOpen()) return;
      idx = (idx + 1) % LINES.length;
      paint();
    }, 2600);
  }

  function refresh() {
    if (!stage) { build(); return; }
    var e = engine(), o = opts();
    var s = e + ':' + (o.trans ? 1 : 0) + ':' + (o.center ? 1 : 0);
    if (s !== sig) { build(); return; }
    applyStyle();
    paint();
  }

  /* 参数变化（滑块、开关、恢复默认、切引擎）都由 lyric-options 广播 */
  document.addEventListener('lyric-opts-change', refresh);

  /* 打开设置页时重建一次，避免页面隐藏期间状态过期 */
  document.addEventListener('click', function (ev) {
    var t = ev.target;
    if (!t || !t.closest) return;
    if (t.closest('#mySettingEntry, #openSettingsPlayer')) setTimeout(refresh, 40);
  });

  function init() {
    build();
    window.addEventListener('resize', function () { if (stage) applyStyle(); });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  return { refresh: refresh, rebuild: build };
})();
