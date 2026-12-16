/* ============================================================
   歌词引擎：AMLL / 经典 yxm 双模式
   ------------------------------------------------------------
   · amll    —— @applemusic-like-lyrics/core 的 LyricPlayer 渲染，
                逐字擦除、弹性滚动、上下行模糊缩放。
                歌词优先取 Apple Music 格式（TTML）：
                https://amll-ttml-db.stevexmh.net/ncm/{网易云歌曲ID}
                拿不到 TTML 时，自动退回本项目的 LRC / YRC。
   · classic —— 项目原有的滚动 + 逐字高亮实现。
   ============================================================ */
(function () {
  if (!window.AMLLCore || !window.AMLLCore.LyricPlayer) return;

  /* TTML 源，按顺序尝试：
       1) GBCLStudio 镜像 —— 有 CORS（回显 Origin），路径带 .ttml
       2) stevexmh 原库    —— CORS *，无后缀，作为备用
     两处是同一份数据，镜像挂了会自动落到原库。 */
  var TTML_SOURCES = [
    { name: 'gbcl', build: function (id) { return 'https://amll-ttml-db.gbclstudio.cn/ncm-lyrics/' + id + '.ttml'; } },
    { name: 'stevexmh', build: function (id) { return 'https://amll-ttml-db.stevexmh.net/ncm/' + id; } }
  ];
  var QQ_TTML_SOURCE = {
    name: 'qq-qrc',
    json: true,
    build: function (id) { return apiBaseFor('qq') + '/lyric/ttml?id=' + encodeURIComponent(id); }
  };
  /* 第三方只读库：AMLL TTML DB。不是实时转换，只覆盖库里已有的 QQ 歌曲；
     本地 QRC 转换失败时兜底。 */
  var QQ_TTML_DB = {
    name: 'amll-qq-db',
    build: function (id) { return 'https://amll-ttml-db.stevexmh.net/qq/' + encodeURIComponent(id); }
  };
  var TTML_TIMEOUT = 6000;
  var MODE_KEY = 'lyricEngine';
  var engine = 'amll';

  var host = null, player = null;
  var raf = 0, lastT = 0, collectTick = 0, lastCt = -1;
  var seq = 0;                     /* 切歌竞态令牌 */
  var ttmlCache = Object.create(null);
  var cacheOrder = [];             /* 简单 LRU：最多留 60 首，避免内存无限涨 */
  var srcLines = null;
  var loading = false;

  /* 原始实现，切回 classic 时还原 */
  var _render = window.renderLyrics;
  var _apply = window.applyLineEffects;
  var _scroll = window.scrollToLine;
  var _center = window.centerFirst;

  /* ---------- 工具 ---------- */
  function store_get(k, d) {
    try { return (typeof Store !== 'undefined' && Store.get) ? Store.get(k, d) : d; }
    catch (e) { return d; }
  }
  function store_set(k, v) {
    try { if (typeof Store !== 'undefined' && Store.set) Store.set(k, v); } catch (e) {}
  }

  /* 把一整行拆成"视觉单元"，用于伪造逐字：中文逐字、英文整词、空格与标点并入前一个单元 */
  function segment(text) {
    var segs = [], buf = '';
    var CJK = /[\u2e80-\u9fff\u3000-\u303f\uff00-\uffef\u3040-\u30ff]/;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (ch === ' ' || ch === '\t' || ch === '\u00A0') {
        if (buf) { segs.push(buf + ch); buf = ''; }
        else if (segs.length) segs[segs.length - 1] += ch;
        continue;
      }
      if (CJK.test(ch)) {
        if (buf) { segs.push(buf); buf = ''; }
        segs.push(ch);
      } else {
        buf += ch;
      }
    }
    if (buf) segs.push(buf);
    /* 纯标点/空段并到前一个单元，避免出现 0.2 秒的孤立逗号 */
    var out = [];
    for (var k = 0; k < segs.length; k++) {
      var s = segs[k];
      if (/^[\s\p{P}]*$/u.test(s) && out.length) out[out.length - 1] += s;
      else out.push(s);
    }
    return out.filter(function (x) { return x.replace(/^\s+|\s+$/g, '') !== ''; });
  }

  /* 只有行时间的 LRC → 按字符长度均分，伪造逐字时间轴 */
  function fakeWords(line, nextStartMs) {
    var ls = Math.round(line.t * 1000);
    var le = (line.endT != null) ? Math.round(line.endT * 1000) : -1;
    if (nextStartMs != null && nextStartMs > ls) {
      var room = nextStartMs - 80;
      if (le < 0 || le > room) le = room;
    }
    if (!(le > ls)) le = ls + Math.max(1200, (line.text || '').length * 170);
    var segs = segment(line.text || '');
    if (!segs.length) segs = ['\u00A0'];
    var total = segs.length, span = le - ls, words = [];
    for (var i = 0; i < total; i++) {
      var ws = ls + Math.round(span * i / total);
      var we = ls + Math.round(span * (i + 1) / total);
      if (we <= ws) we = ws + 40;
      words.push({ startTime: ws, endTime: we, word: segs[i] });
    }
    return words;
  }

  /* 网易云歌词里常用「男 :」「女 :」「合 :」单独一行标注演唱者。
     本地 LRC 本来没有对唱信息，靠这些标记还原：
     女 → 对唱（右侧），男/合 → 主唱（左侧），标记行本身不显示。 */
  function splitDuet(src) {
    var out = [], curDuet = false, saw = false;
    for (var i = 0; i < src.length; i++) {
      var line = src[i];
      if (!line) continue;
      var text = line.text == null ? '' : String(line.text);
      var m = text.match(/^\s*(男|女|合|合唱|对唱)\s*[:：]\s*(.*)$/);
      if (m) {
        saw = true;
        curDuet = (m[1] === '女');
        var rest = m[2].trim();
        if (!rest) continue;                 /* 纯标记行，丢掉 */
        out.push({ t: line.t, text: rest, endT: line.endT, chars: line.chars, duet: curDuet, tr: line.tr, ro: line.ro });
        continue;
      }
      out.push({ t: line.t, text: text, endT: line.endT, chars: line.chars, duet: curDuet, tr: line.tr, ro: line.ro });
    }
    return { lines: out, hasDuet: saw };
  }

  /* yxm 的秒制歌词 → AMLL 的毫秒 LyricLine */
  function fromYxm(raw) {
    var pre = splitDuet(raw);
    var src = pre.lines;
    var out = [], guard = 0;
    for (var i = 0; i < src.length; i++) {
      var l = src[i], words = [], flat = false;
      var nextMs = (i + 1 < src.length) ? Math.round(src[i + 1].t * 1000) : null;
      if (l.chars && l.chars.length) {
        for (var j = 0; j < l.chars.length; j++) {
          var c = l.chars[j];
          var cs = Math.round(c.start * 1000);
          var ce = Math.round((c.start + c.dur) * 1000);
          if (!(ce > cs)) ce = cs + 40;
          words.push({ startTime: cs, endTime: ce, word: (c.text && c.text.trim() !== '') ? c.text : '\u00A0' });
        }
      } else {
        /* 没有字符时间就整行当一个 word：交给 AMLL 做整行过渡，不再伪造逐字 */
        var ls = Math.round(l.t * 1000);
        var le = (l.endT != null) ? Math.round(l.endT * 1000) : -1;
        if (nextMs != null && nextMs > ls) {
          var room = nextMs - 80;
          if (le < 0 || le > room) le = room;
        }
        if (!(le > ls)) le = ls + Math.max(1200, (l.text || '').length * 170);
        words = [{ startTime: ls, endTime: le, word: l.text || '\u00A0' }];
        flat = true;
      }
      for (var k = 0; k < words.length; k++) {
        if (words[k].startTime < guard) words[k].startTime = guard;
        if (words[k].endTime <= words[k].startTime) words[k].endTime = words[k].startTime + 40;
        guard = words[k].endTime;
      }
      out.push({
        _flat: !!flat,
        words: words,
        translatedLyric: l.tr || '',
        romanLyric: l.ro || '',
        startTime: words[0].startTime, endTime: words[words.length - 1].endTime,
        isBG: false, isDuet: !!l.duet
      });
    }
    return out;
  }

  /* TTML 清洗：去掉空行、修正非递增时间，避免 AMLL 布局出错 */
  function sanitize(lines) {
    var out = [], prev = -1;
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      if (!l || !l.words || !l.words.length) continue;
      var hasText = false;
      for (var j = 0; j < l.words.length; j++) {
        if (l.words[j].word && l.words[j].word.replace(/\s/g, '') !== '') { hasText = true; break; }
      }
      if (!hasText && !(l.translatedLyric || '').replace(/\s/g, '')) continue;

      /* 和声行（x-bg）本来就是和主行重叠着唱的，不能按"下一行必须晚于上一行"
         往后推——之前正是这里把 33.1s 的和声推成了 37.6s，主行唱完才亮。 */
      var ws = l.words, g = l.isBG ? -1 : prev + 1;
      for (var m = 0; m < ws.length; m++) {
        if (ws[m].startTime < g) ws[m].startTime = g;
        if (!(ws[m].endTime > ws[m].startTime)) ws[m].endTime = ws[m].startTime + 40;
        g = ws[m].endTime;
      }
      var st = l.startTime, en = l.endTime;
      if (!(st >= 0)) st = ws[0].startTime;
      if (!(en > st)) en = ws[ws.length - 1].endTime;
      l.startTime = st; l.endTime = en;
      if (!l.isBG) prev = en;
      out.push(l);
    }
    return out;
  }

  /* TTML 来自 Apple Music 版本，前奏常与网易云音源差几秒：用本地歌词做整体偏移校正 */
  function alignTtml(ttml, local) {
    if (!ttml || !ttml.length || !local || local.length < 4) return ttml;

    function anchorT(arr) {
      for (var i = 0; i < arr.length; i++) if (arr[i].startTime >= 8000) return arr[i].startTime;
      return null;
    }
    function anchorL(arr) {
      for (var i = 0; i < arr.length; i++) if (arr[i].t >= 8) return Math.round(arr[i].t * 1000);
      return null;
    }
    var at = anchorT(ttml), al = anchorL(local);
    if (at == null || al == null) return ttml;
    var d = al - at;
    if (Math.abs(d) < 200 || Math.abs(d) > 5000) return ttml; /* 太小不用修，太大说明不是同一版本 */
    if (d < 0 && ttml[0].startTime + d < 0) d = -ttml[0].startTime + 10;

    document.documentElement.setAttribute('data-lyric-align', String(d));
    return ttml.map(function (l) {
      return {
        words: l.words.map(function (w) {
          return { startTime: w.startTime + d, endTime: w.endTime + d, word: w.word };
        }),
        translatedLyric: l.translatedLyric || '',
        romanLyric: l.romanLyric || '',
        startTime: l.startTime + d,
        endTime: l.endTime + d,
        isBG: !!l.isBG, isDuet: !!l.isDuet
      };
    });
  }

  /* TTML 常有对唱 / 逐字 / 背景和声，但没有翻译（中文歌尤其常见）。
     网易云 lrc 那侧往往带 tlyric / romalrc，按时间就近补齐空着的副行。 */
  function fillSubFromLocal(lines, local) {
    if (!lines || !lines.length || !local || !local.length) return lines;
    var hasTr = 0, hasRo = 0, i;
    for (i = 0; i < lines.length; i++) {
      if (lines[i].translatedLyric) hasTr++;
      if (lines[i].romanLyric) hasRo++;
    }
    if (hasTr && hasRo) return lines;
    for (i = 0; i < lines.length; i++) {
      var l = lines[i];
      if ((hasTr || l.translatedLyric) && (hasRo || l.romanLyric)) continue;
      var best = null, bd = 900;
      for (var k = 0; k < local.length; k++) {
        var d = Math.abs(local[k].t * 1000 - l.startTime);
        if (d < bd) { bd = d; best = local[k]; }
      }
      if (!best) continue;
      if (!hasTr && !l.translatedLyric && best.tr) l.translatedLyric = best.tr;
      if (!hasRo && !l.romanLyric && best.ro) l.romanLyric = best.ro;
    }
    return lines;
  }

  /* ---------- AMLL 挂载 ---------- */
  function ensureHost() {
    if (host) return true;
    var view = (window.lyricInner && lyricInner.closest && lyricInner.closest('.p-right')) || (lyricInner && lyricInner.parentNode);
    if (!view) return false;

    host = document.createElement('div');
    host.className = 'amll-host';
    view.appendChild(host);

    player = new AMLLCore.LyricPlayer();
    var el = player.getElement();
    el.classList.add('amll-in-yxm');
    host.appendChild(el);

    player.setAlignAnchor('center');
    player.setEnableSpring(true);
    player.setEnableBlur(true);
    player.setEnableScale(true);
    player.setHidePassedLines(false);
    player.setWordFadeWidth(0.28);
    player.setOverscanPx(480);

    host.addEventListener('click', onHostClick);
    /* 新建 player 后把外观参数（弹簧/模糊/放大/行高…）刷进去 */
    if (window.LyricOpts) try { LyricOpts.apply('amll'); } catch (e) {}
    window.__amll = { get player() { return player; }, get host() { return host; } };
    start();
    return true;
  }

  /* AMLL 的逐字遮罩是 Web Animations 动画，内部 isPlaying 为 false 时会被 pause() 住。
     只推进度不告诉它“正在播放”，逐字就会停在第一帧——表现就是自动播放不擦字、
     只有拖动进度条（isSeek=true 走强制跳转分支）时才闪一下。 */
  var lastPlaying = null;
  function syncPlayState() {
    if (!player) return;
    var playing = !!(audio && !audio.paused && !audio.ended);
    if (playing === lastPlaying) return;
    lastPlaying = playing;
    try { playing ? player.resume() : player.pause(); } catch (e) {}
  }

  var lastLines = null;
  var flatStarts = [];

  function applyLines(lines) {
    if (!player) return;
    lastLines = lines || null;
    flatStarts = [];
    for (var fi = 0; lines && fi < lines.length; fi++) {
      if (lines[fi] && lines[fi]._flat) flatStarts.push(lines[fi].startTime);
    }
    lastCt = audio.currentTime;
    player.setLyricLines(lines, audio.currentTime * 1000);
    player.setAlignPosition(0.44);
    player.update(0);
    lastPlaying = null;
    syncPlayState();
    collectTick = 0;
    /* 行刚插入时字宽可能还没量出来（逐字擦除会算成 NaN），布局稳定后重建一次 */
    requestAnimationFrame(function () {
      try { player.rebuildLyricLines(); player.update(0); } catch (e) {}
      try { fixBgMasks(); } catch (e) {}
      collect();
    });
  }

  /* 给每行打上起始时间，供点击跳转；顺便标记“已唱过”的行 */
  function collect() {
    if (!player) return;
    var groups = player.currentLyricGroups || [];
    var i, g, activeStart = Infinity;

    /* 先找当前被点亮的行（AMLL 会把 FmKaba_active 打在行元素上） */
    for (i = 0; i < groups.length; i++) {
      g = groups[i];
      if (!g || !g.element) continue;
      var act = g.element.querySelector ? g.element.querySelector('[class*="FmKaba_active"]') : null;
      if (act && g.startTime < activeStart) activeStart = g.startTime;
    }
    var curMs = (audio && audio.currentTime ? audio.currentTime * 1000 : 0);
    if (activeStart === Infinity) activeStart = curMs;
    var bound = Math.min(activeStart, curMs) - 600;

    for (i = 0; i < groups.length; i++) {
      g = groups[i];
      if (!g || !g.element || !g.element.isConnected) continue;
      g.element.setAttribute('data-st', Math.round(g.startTime));
      /* 伪逐字已取消：整行行标记出来，CSS 去掉逐字遮罩，让它整行浮现 */
      /* AMLL 会微调内部行时间（实测能差 600ms），取最近的一行判断，不用固定阈值 */
      var isFlat = false;
      if (flatStarts.length) {
        var bestD = Infinity;
        for (var fk = 0; fk < flatStarts.length; fk++) {
          var dk = Math.abs(flatStarts[fk] - g.startTime);
          if (dk < bestD) bestD = dk;
        }
        isFlat = bestD < 1200;
      }
      if (g.element.getAttribute('data-flat') !== (isFlat ? '1' : '0')) {
        g.element.setAttribute('data-flat', isFlat ? '1' : '0');
      }
      var past = g.startTime <= bound;
      var val = past ? '1' : '0';
      if (g.element.getAttribute('data-past') !== val) g.element.setAttribute('data-past', val);
    }
  }

  function onHostClick(e) {
    var el = e.target;
    while (el && el !== host) {
      if (el.hasAttribute && el.hasAttribute('data-st')) break;
      el = el.parentNode;
    }
    if (!el || el === host) return;
    var ms = parseInt(el.getAttribute('data-st'), 10);
    if (!isFinite(ms)) return;
    audio.currentTime = ms / 1000;
  }

  /* ---------- 翻译/音译逐字遮罩 ----------
     AMLL 的 lyricSubLine 是整行静态文本，本身没有逐字能力。
     这里按主行 word 时间轴算一个字符进度，写进 --sub-p，
     由 CSS 的 linear-gradient + background-clip:text 把翻译行“擦”出来。 */
  function lineAt(ms) {
    if (!lastLines || !lastLines.length) return null;
    var lo = 0, hi = lastLines.length - 1, best = -1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (lastLines[mid].startTime <= ms) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return best >= 0 ? lastLines[best] : null;
  }

  function wordProgress(line, ms) {
    var ws = line.words || [], total = 0, i;
    for (i = 0; i < ws.length; i++) total += (ws[i].word || '').length;
    if (!total) return 0;
    var acc = 0;
    for (i = 0; i < ws.length; i++) {
      var w = ws[i], len = (w.word || '').length;
      if (ms >= w.endTime) { acc += len; continue; }
      if (ms > w.startTime) acc += len * (ms - w.startTime) / Math.max(1, w.endTime - w.startTime);
      break;
    }
    return Math.max(0, Math.min(1, acc / total));
  }

  function advanceSubMask(ctMs) {
    if (!player || !lastLines) return;
    var groups = player.currentLyricGroups || [], i, act = null;
    /* 先按时间区间命中当前行（零 DOM 查询，每帧都跑也不心疼） */
    for (i = 0; i < groups.length; i++) {
      var g0 = groups[i];
      if (g0 && g0.element && ctMs >= g0.startTime && ctMs < g0.endTime) { act = g0; break; }
    }
    /* 落在行间空隙时再回退到 DOM 的 active 标记 */
    if (!act) {
      for (i = 0; i < groups.length; i++) {
        var g1 = groups[i];
        if (g1 && g1.element && g1.element.querySelector
            && g1.element.querySelector('[class*="FmKaba_active"]')) { act = g1; break; }
      }
    }
    if (!act || !act.element || !act.element.querySelectorAll) return;
    var subs = act.element.querySelectorAll('[class*="lyricSubLine"]');
    if (!subs.length) return;
    /* AMLL 内部会把行时间微调（如 18000 变 17995），按 act.startTime 查会落到上一行，
       直接用当前播放时间定位更稳 */
    var line = lineAt(ctMs);
    if (!line) line = lineAt(act.startTime);
    var p = line ? wordProgress(line, ctMs) : 0;
    var v = (p * 100).toFixed(1) + '%';
    for (i = 0; i < subs.length; i++) {
      if (subs[i].style.getPropertyValue('--sub-p') !== v) subs[i].style.setProperty('--sub-p', v);
    }
  }

  /* ---------- 和声（x-bg）逐字修正 ----------
     AMLL 这版把和声行的逐字关键帧按「主行整段时长」归一化（实测一句 6.7s），
     33.13s 就该亮完的"那又怎样"被摊到接近 34.5s 才走完，
     看起来就是和声比主行慢半拍、要等主行快唱完才擦。
     这里把每个和声字的起点/宽度/位移写进自定义属性，
     由 CSS 的 clamp(--amll-player-time) 时间轴精确驱动（作者样式 !important 优先于动画层）。 */
  function fixBgMasks() {
    if (!player) return;
    var groups = player.currentLyricGroups || [], gi, wi;
    for (gi = 0; gi < groups.length; gi++) {
      var bgl = groups[gi] && groups[gi].bgLine;
      var sw = bgl && bgl.splittedWords;
      if (!sw || !sw.length) continue;
      for (wi = 0; wi < sw.length; wi++) {
        var w = sw[wi], el = w.mainElement;
        if (!el) continue;
        /* 和声字的原生逐字动画已被 CSS 时间轴接管，留着只会白跑合成层 → 直接取消 */
        try {
          var ans = el.getAnimations ? el.getAnimations() : [];
          for (var ai = 0; ai < ans.length; ai++) {
            var kfs = ans[ai].effect && ans[ai].effect.getKeyframes ? ans[ai].effect.getKeyframes() : null;
            if (kfs && kfs[0] && ('maskPosition' in kfs[0])) ans[ai].cancel();
          }
        } catch (e) {}
        var st = w.startTime, en = Math.max(w.endTime, st + 1);
        var width = w.width > 0 ? w.width : 24;
        var pad = w.padding || 0;
        var fh = w.height || 24;
        var fade = fh * 0.28;
        var rate = width / Math.max(en - st, 1);
        var f = pad - (width + pad * 2) - fade / 2;
        var lo = -(width + pad * 2 + fade);
        if (el.getAttribute('data-bgfix') === st + '|' + width.toFixed(1)) continue;
        el.style.setProperty('--bg-st', String(st));
        el.style.setProperty('--bg-rate', rate.toFixed(4) + 'px');
        el.style.setProperty('--bg-f', f.toFixed(1) + 'px');
        el.style.setProperty('--bg-lo', lo.toFixed(1) + 'px');
        el.setAttribute('data-bgfix', st + '|' + width.toFixed(1));
      }
    }
  }

  function tick(now) {
    var dt = lastT ? now - lastT : 16;
    lastT = now;
    if (dt > 120) dt = 120;
    if (player && host && host.style.display !== 'none') {
      syncPlayState();
      var ct = audio.currentTime;
      /* 拖动进度条或跳转时时间是突变的，要告诉 AMLL 这是 seek，
         否则它会从旧位置一路“弹”过去，看起来像歌词在狂奔 */
      var isSeek = lastCt >= 0 && Math.abs(ct - lastCt) > 0.4;
      lastCt = ct;
      try {
        player.setCurrentTime(ct * 1000, isSeek);
        player.update(dt);
        /* 和声逐字的 CSS 时间轴：clamp() 表达式里的 (var(--amll-player-time) - 字起点)
           只写在当前和声行上——写在播放器根节点会让整棵歌词树每帧重算样式，直接卡顿 */
        var ms = String(Math.round(ct * 1000));
        var gs = player.currentLyricGroups || [];
        for (var gi2 = 0; gi2 < gs.length; gi2++) {
          var bl = gs[gi2] && gs[gi2].bgLine;
          if (bl && bl.element && bl.element.style.getPropertyValue('--amll-player-time') !== ms) {
            bl.element.style.setProperty('--amll-player-time', ms);
          }
        }
      } catch (e) {}
      if (++collectTick % 24 === 0) collect();
      if (collectTick % 30 === 0) fixBgMasks();
    }
    raf = requestAnimationFrame(tick);
  }
  function start() { if (!raf) { lastT = 0; raf = requestAnimationFrame(tick); } }

  /* ---------- TTML ---------- */
  function loadTTML(nid, songSource) {
    var cacheKey = (songSource === 'qq' ? 'qq:' : 'netease:') + nid;
    if (ttmlCache[cacheKey]) return Promise.resolve(ttmlCache[cacheKey]);
    loading = true;
    var sources = (songSource === 'qq')
      ? [QQ_TTML_SOURCE, QQ_TTML_DB]
      : TTML_SOURCES;
    var idx = 0, lastErr = null;

    function attempt() {
      if (idx >= sources.length) return Promise.reject(lastErr || new Error('no source'));
      var src = sources[idx++];
      var ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = ctl ? setTimeout(function () { try { ctl.abort(); } catch (e) {} }, TTML_TIMEOUT) : 0;

      return fetch(src.build(nid), { mode: 'cors', signal: ctl ? ctl.signal : undefined })
        .then(function (r) {
          if (!r.ok) {
            var he = new Error('HTTP ' + r.status);
            he.httpStatus = r.status;
            throw he;
          }
          return src.json ? r.json().then(function (d) { return (d && d.ttml) || ''; }) : r.text();
        })
        .then(function (txt) {
          if (!txt || txt.indexOf('<tt') === -1) throw new Error('not ttml');
          var res = AMLLCore.parseTTML(txt);
          var lines = sanitize((res && res.lines) || []);
          if (!lines.length) throw new Error('empty');

          /* 记录这一首的 AMLL 特色统计，排查时一眼能看出是解析丢了还是源里就没有 */
          var info = { source: src.name, lines: lines.length, duet: 0, bg: 0, trans: 0, roman: 0 };
          for (var i = 0; i < lines.length; i++) {
            if (lines[i].isDuet) info.duet++;
            if (lines[i].isBG) info.bg++;
            if (lines[i].translatedLyric) info.trans++;
            if (lines[i].romanLyric) info.roman++;
          }
          window.LyricEngine && (window.LyricEngine.lastTtml = info);

          document.documentElement.setAttribute('data-lyric-ttml', 'ok');
          document.documentElement.setAttribute('data-lyric-ttml-src', src.name);
          return lines;
        })
        .catch(function (e) {
          lastErr = e;
          /* 404/410 = 库里确实没这首，备用源是同一份数据，再打一次只会在控制台刷一条 CORS 红字 */
          if (e && (e.httpStatus === 404 || e.httpStatus === 410)
              && (sources.length === 1 || src.name !== 'qq-qrc')) throw e;
          return attempt();
        })
        .then(
          function (v) { if (timer) clearTimeout(timer); return v; },
          function (e) { if (timer) clearTimeout(timer); throw e; }
        );
    }

    return attempt()
      .then(function (lines) {
        ttmlCache[cacheKey] = lines;
        cacheOrder.push(cacheKey);
        while (cacheOrder.length > 60) { delete ttmlCache[cacheOrder.shift()]; }
        loading = false;
        return lines;
      })
      .catch(function (e) {
        /* 排查用：<html data-lyric-ttml="fail:xxx"> 说明这次没取到 TTML */
        document.documentElement.setAttribute('data-lyric-ttml', 'fail:' + String((e && e.message) || 'x').slice(0, 48));
        window.LyricEngine && (window.LyricEngine.lastTtml = null);
        document.documentElement.removeAttribute('data-lyric-ttml-src');
        loading = false;
        return null;
      });
  }

  /* ---------- 渲染入口 ---------- */
  function amllRender() {
    var s = (typeof cur === 'number' && cur >= 0 && cur < songs.length) ? songs[cur] : null;
    var hasLocal = !!(s && s.lyrics && s.lyrics.length);
    var nid = s && (s.nid || s.ncmId || s.id);
    var canTtml = !!(s && isOnlineSource(s.source) && nid);

    if (!s || (!hasLocal && !canTtml)) {
      showClassic();
      return _render.apply(this, arguments);
    }

    lyricIdx = -1; currentGlobalOffset = 0;
    document.documentElement.removeAttribute('data-lyric-align');
    var breath = $('breathAnim'), outro = $('outroCredit');
    if (breath) breath.classList.remove('on');
    if (outro) outro.classList.remove('show');

    if (!ensureHost()) return _render.apply(this, arguments);
    if (lyricInner) lyricInner.style.display = 'none';
    host.style.display = '';

    srcLines = hasLocal ? s.lyrics : null;
    if (window.LyricEngine) window.LyricEngine.lastTtml = null;
    var mySeq = ++seq;

    /* 本地歌词先顶上，避免等网络时空白 */
    if (hasLocal) applyLines(fromYxm(s.lyrics));

    if (canTtml) {
      loadTTML(nid, s.source).then(function (lines) {
        if (mySeq !== seq) return;                 /* 已切歌 */
        if (lines && lines.length) {
          var merged = alignTtml(lines, hasLocal ? s.lyrics : null);
          merged = fillSubFromLocal(merged, hasLocal ? s.lyrics : null);
          applyLines(merged);
          document.documentElement.setAttribute('data-lyric-src', 'ttml');
          return;
        }
        /* 库里没有这首 TTML：优先用网易云 yrc（自带字级时间），没有再退 lrc，最后交给经典模式 */
        function fallbackLocal() {
          if (s.lyrics && s.lyrics.length) {
            applyLines(fromYxm(s.lyrics));
            document.documentElement.setAttribute('data-lyric-src', s.lyricsType === 'yrc' ? 'yrc' : 'lrc');
          } else {
            document.documentElement.setAttribute('data-lyric-src', 'none');
            showClassic();
            _render.apply(window, []);
          }
        }
        var retry = (typeof loadNeteaseLyric === 'function' && isOnlineSource(s.source) && !(s.lyrics && s.lyrics.length));
        if (retry) {
          s._lyricLoaded = false;                  /* 之前可能以失败状态缓存过，允许重取一次 */
          loadNeteaseLyric(s).then(function () {
            if (mySeq !== seq) return;
            fallbackLocal();
          });
        } else {
          fallbackLocal();
        }
      });
    } else {
      document.documentElement.setAttribute('data-lyric-src', hasLocal ? (s.lyricsType === 'yrc' ? 'yrc' : 'lrc') : 'none');
    }
  }

  function showClassic() {
    if (host) host.style.display = 'none';
    if (lyricInner) lyricInner.style.display = '';
  }

  function syncHooks() {
    if (engine === 'amll') {
      window.applyLineEffects = function () {};
      window.scrollToLine = function () {};
      window.centerFirst = function () {};
    } else {
      window.applyLineEffects = _apply;
      window.scrollToLine = _scroll;
      window.centerFirst = _center;
    }
  }

  window.renderLyrics = function () {
    try {
      if (engine === 'amll') return amllRender.apply(this, arguments);
    } catch (err) {
      console.warn('[lyrics] AMLL 渲染失败，回退经典模式', err);
    }
    showClassic();
    return _render.apply(this, arguments);
  };

  /* ---------- 对外 API ---------- */
  window.LyricEngine = {
    get: function () { return engine; },
    set: function (v) {
      engine = (v === 'classic') ? 'classic' : 'amll';
      store_set(MODE_KEY, engine);
      document.documentElement.setAttribute('data-lyric-engine', engine);
      syncHooks();
      if (window.LyricOpts) try { LyricOpts.apply(engine); } catch (e) {}
      if (engine === 'classic') { seq++; showClassic(); }
      if (typeof lyricIdx !== 'undefined') lyricIdx = -1;
      if (typeof renderLyrics === 'function') renderLyrics();
      /* renderLyrics 只铺 DOM，不会自己跳到当前行；切完补一次同步，
         否则暂停状态下会停在全暗的“间奏”姿态 */
      if (engine === 'classic') {
        /* renderLyrics 内部还有一帧 rAF 会把状态重置成“间奏”，
           这里在它之后补几次同步（幂等），保证切换后立刻停在正确的行 */
        var syncClassic = function () {
          /* 先把行号打回 -1，强制 updateLyric 重新应用一次行状态；
             否则若 renderLyrics 的 rAF 后跑，会把刚点亮的状态又刷成“间奏” */
          if (typeof lyricIdx !== 'undefined') lyricIdx = -1;
          if (typeof updateLyric === 'function') { try { updateLyric(); } catch (e) {} }
        };
        requestAnimationFrame(function () { requestAnimationFrame(syncClassic); });
        setTimeout(syncClassic, 90);
        setTimeout(syncClassic, 260);
      }
    },
    isTTMLLoading: function () { return loading; },
    /* 供外部（拖动进度条）强制刷新一次“已唱/未唱”标记 */
    collectNow: function () { try { collect(); } catch (e) {} },
    clearCache: function () { ttmlCache = Object.create(null); cacheOrder = []; }
  };

  engine = (store_get(MODE_KEY, 'amll') === 'classic') ? 'classic' : 'amll';
  document.documentElement.setAttribute('data-lyric-engine', engine);
  syncHooks();
})();
