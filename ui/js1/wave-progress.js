/* ============================================================
   波浪线进度条 v2（Google 风）
   —— 已播段：波浪；未播段：直线
   —— 播放头：白色圆点，贴着波形走
   —— 暂停：振幅缓动到 0（波浪被“抚平”成直线），继续播放再立起来
   —— #barFill 仍是唯一进度来源，这里只读它的百分比
   ============================================================ */
(function () {
  var host = document.getElementById('progress');
  if (!host || host.dataset.wave === '1') return;
  host.dataset.wave = '1';

  var fillEl = document.getElementById('barFill');
  var oldBar = host.querySelector('.bar');
  if (oldBar) oldBar.classList.add('wave-hidden');

  var H = 22, MID = 11, AMP = 2.4, PERIOD = 36;

  var wrap = document.createElement('div');
  wrap.className = 'wavebar';
  wrap.innerHTML =
    '<svg class="wave-svg" xmlns="http://www.w3.org/2000/svg">' +
      '<defs><clipPath id="waveClip"><rect x="0" y="0" width="0" height="' + H + '"></rect></clipPath></defs>' +
      '<path class="wave-base"></path>' +
      '<g clip-path="url(#waveClip)"><g class="wave-flow"><path class="wave-fill"></path></g></g>' +
      '<rect class="wave-head" x="0" y="0" width="6.2" height="6.2" rx="3.1" opacity="0"></rect>' +
    '</svg>';
  host.appendChild(wrap);

  var svg  = wrap.querySelector('svg');
  var base = wrap.querySelector('.wave-base');
  var fill = wrap.querySelector('.wave-fill');
  var clip = wrap.querySelector('#waveClip rect');
  var head = wrap.querySelector('.wave-head');

  var W = 0;
  var curAmp = 0;
  var lastAmpDrawn = -1;
  /* 播放头：播放=竖条(3×15)，暂停=圆点(6.2×6.2)，两者按同一时间常数互相变形 */
  var HEAD_W_PLAY = 3, HEAD_H_PLAY = 15, HEAD_DOT = 6.2;
  var curHeadW = HEAD_DOT, curHeadH = HEAD_DOT;

  function waveD(w, amp) {
    var d = '', x, y;
    for (x = -PERIOD; x <= w + PERIOD; x += 2) {
      y = MID + Math.sin((x / PERIOD) * Math.PI * 2) * amp;
      d += (x <= -PERIOD ? 'M' : 'L') + x.toFixed(1) + ' ' + y.toFixed(1);
    }
    return d;
  }

  function isPlaying() {
    try { return !!(audio && !audio.paused && !audio.ended); } catch (e) { return false; }
  }

  function paint() {
    var p = 0;
    if (fillEl) {
      var v = parseFloat(fillEl.style.width);
      if (!isNaN(v)) p = Math.max(0, Math.min(1, v / 100));
    }
    var pw = p * W;
    clip.setAttribute('width', pw.toFixed(1));
    if (head) {
      var hx = Math.min(W, Math.max(0, pw));
      var hy = MID;
      head.setAttribute('x', (hx - curHeadW / 2).toFixed(2));
      head.setAttribute('y', (hy - curHeadH / 2).toFixed(2));
      head.setAttribute('width', curHeadW.toFixed(2));
      head.setAttribute('height', curHeadH.toFixed(2));
      head.setAttribute('rx', (Math.min(curHeadW, curHeadH) / 2).toFixed(2));
      head.setAttribute('opacity', p > 0.002 ? '1' : '0');
    }
  }

  function resize() {
    var w = Math.max(1, Math.round(host.clientWidth || 300));
    if (w === W) { paint(); return; }
    W = w;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    base.setAttribute('d', 'M0 ' + MID + ' L' + W + ' ' + MID);
    fill.setAttribute('d', waveD(W, curAmp));
    lastAmpDrawn = curAmp;
    paint();
  }

  /* 缓动目标：播放 = AMP，暂停 = 0。按时间常数衰减，掉帧也不会拖长；
     稳态下不重算 path，只有 CSS 在流动 */
  var lastT = 0;
  function loop(now) {
    now = now || (window.performance ? performance.now() : Date.now());
    var dt = lastT ? Math.min(64, now - lastT) : 16;
    lastT = now;

    var playing = isPlaying();
    var target = playing ? AMP : 0;
    var diff = target - curAmp;
    var k = 1 - Math.exp(-dt / 95);

    if (Math.abs(diff) > 0.006) {
      curAmp += diff * k;
      if (Math.abs(curAmp - lastAmpDrawn) > 0.015) {
        fill.setAttribute('d', waveD(W, curAmp));
        lastAmpDrawn = curAmp;
      }
    } else if (curAmp !== target) {
      curAmp = target;
      fill.setAttribute('d', waveD(W, curAmp));
      lastAmpDrawn = curAmp;
    }

    var tW = playing ? HEAD_W_PLAY : HEAD_DOT;
    var tH = playing ? HEAD_H_PLAY : HEAD_DOT;
    if (Math.abs(tW - curHeadW) > 0.02 || Math.abs(tH - curHeadH) > 0.02) {
      curHeadW += (tW - curHeadW) * k;
      curHeadH += (tH - curHeadH) * k;
    } else {
      curHeadW = tW;
      curHeadH = tH;
    }

    if (svg.classList.contains('wave-paused') === playing) {
      svg.classList.toggle('wave-paused', !playing);
    }
    paint();
    requestAnimationFrame(loop);
  }

  var playing0 = isPlaying();
  curAmp = playing0 ? AMP : 0;
  curHeadW = playing0 ? HEAD_W_PLAY : HEAD_DOT;
  curHeadH = playing0 ? HEAD_H_PLAY : HEAD_DOT;
  resize();
  window.addEventListener('resize', resize);
  if (window.ResizeObserver) {
    try { new ResizeObserver(resize).observe(host); } catch (e) {}
  }
  requestAnimationFrame(loop);
})();
