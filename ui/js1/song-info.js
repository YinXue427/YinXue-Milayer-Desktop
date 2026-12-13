/* ============================================================
   歌曲详情
   数据源（网易云）：
     1. /song/detail?ids=   歌名 / 别名 / 歌手 / 专辑 / 时长 / 热度 / 发行时间
     2. /album?id=          专辑类型 / 发行公司 / 专辑介绍（含创作背景）
     3. /lyric/new?id=      歌词头部里的 作词 / 作曲 / 编曲 / 制作人
   三个请求互不阻塞失败，拿到什么显示什么
   ============================================================ */

var SongInfo = (function () {
  var cache = {};          /* nid -> {detail, album, credit} */
  var openNid = null;
  var expanded = false;

  function $(id) { return document.getElementById(id); }

  function fmtDate(ms) {
    if (!ms) return '';
    var d = new Date(Number(ms));
    if (isNaN(d.getTime())) return '';
    var m = d.getMonth() + 1, day = d.getDate();
    return d.getFullYear() + '年' + m + '月' + day + '日';
  }

  function fmtDur(ms) {
    var s = Math.round((Number(ms) || 0) / 1000);
    if (!s) return '';
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  /* 这个接口的 lrc.lyric 有两种形态：普通 LRC 文本，或「每行一个 JSON」的富文本 */
  function lyricToText(raw) {
    if (!raw) return '';
    if (raw.trim().charAt(0) !== '{') return raw;
    return raw.split(/\r?\n/).map(function (line) {
      try {
        var o = JSON.parse(line);
        return (o.c || []).map(function (x) { return x.tx || ''; }).join('');
      } catch (e) { return ''; }
    }).join('\n');
  }

  /* 从歌词头里抠出 作词/作曲/编曲/制作人 */
  function parseCredit(text) {
    var out = [];
    if (!text) return out;
    var re = /^\s*(作词|作曲|编曲|制作人|词|曲|OP|SP|出品)\s*[:：]\s*(.+?)\s*$/;
    text.split(/\r?\n/).slice(0, 30).forEach(function (line) {
      var m = line.match(re);
      if (m) {
        var k = m[1] === '词' ? '作词' : (m[1] === '曲' ? '作曲' : m[1]);
        if (!out.some(function (x) { return x.k === k; })) out.push({ k: k, v: m[2] });
      }
    });
    return out;
  }

  function row(label, value) {
    if (!value) return '';
    return '<div class="si-row"><span class="si-k">' + label + '</span><span class="si-v">' + esc(String(value)) + '</span></div>';
  }

  function renderShell() {
    var body = $('siBody');
    if (!body) return;
    body.innerHTML = '<div class="si-loading"><div class="si-spin"></div></div>';
  }

  function render(data) {
    var body = $('siBody');
    if (!body) return;
    var d = data.detail || {}, al = data.album || {}, credit = data.credit || [];

    var cover = normalizePic(d.cover, 600);
    var name = d.name || '';
    var alias = (d.alia && d.alia.length ? d.alia : (d.tns || [])).filter(Boolean).join(' / ');
    var artists = (d.artists || []);
    var artistsHtml = artists.map(function (a) {
      return '<button class="si-artist" data-artist-id="' + a.id + '">' + esc(a.name) + '</button>';
    }).join('');

    var meta = [
      row('专辑', al.name || d.albumName),
      row('专辑类型', al.subType),
      row('发行公司', al.company),
      row('发行日期', fmtDate(al.publishTime || d.publishTime)),
      row('时长', fmtDur(d.duration)),
      row('热度', d.pop ? d.pop + ' / 100' : '')
    ].join('');

    var creditHtml = credit.length
      ? '<div class="si-credits">' + credit.map(function (c) {
          return '<div class="si-credit"><span class="si-k">' + esc(c.k) + '</span><span class="si-v">' + esc(c.v) + '</span></div>';
        }).join('') + '</div>'
      : '';

    var desc = (al.description || '').replace(/^\uFEFF/, '').trim();
    var descHtml = desc
      ? '<div class="si-section"><div class="si-section-title">专辑介绍</div>' +
        '<div class="si-desc' + (expanded ? ' open' : '') + '" id="siDesc">' + esc(desc).replace(/\n/g, '<br>') + '</div>' +
        '<button class="si-more" id="siMore">' + (expanded ? '收起' : '展开全文') + '</button></div>'
      : '';

    body.innerHTML =
      '<div class="si-hero">' +
        '<div class="si-cover">' + (cover ? '<img src="' + cover + '" referrerpolicy="no-referrer">' : '') + '</div>' +
        '<div class="si-head">' +
          '<div class="si-eyebrow">歌曲</div>' +
          '<h2 class="si-name">' + esc(name) + '</h2>' +
          (alias ? '<div class="si-alias">' + esc(alias) + '</div>' : '') +
          '<div class="si-artists">' + artistsHtml + '</div>' +
          '<div class="si-meta">' + meta + '</div>' +
        '</div>' +
      '</div>' +
      creditHtml +
      descHtml;

    var moreBtn = $('siMore');
    if (moreBtn) moreBtn.addEventListener('click', function () {
      expanded = !expanded;
      var el = $('siDesc');
      if (el) el.classList.toggle('open', expanded);
      moreBtn.textContent = expanded ? '收起' : '展开全文';
    });

    body.querySelectorAll('.si-artist').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = Number(btn.dataset.artistId);
        close();
        if (id && typeof loadArtistData === 'function') loadArtistData(id);
      });
    });
  }

  /* 接口没响应时别一直转圈：8 秒拿不到就按空详情渲染 */
  function withTimeout(p, ms) {
    return Promise.race([
      p,
      new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, ms); })
    ]);
  }

  async function load(nid) {
    if (cache[nid]) { render(cache[nid]); return; }
    renderShell();

    var detail = null, album = null, credit = [];

    try {
      var r = await withTimeout(API.fetch(API_BASE + '/song/detail?ids=' + nid), 8000);
      var j = await r.json();
      var s = (j.songs || (j.data && j.data.songs) || [])[0];
      if (s) {
        detail = {
          name: s.name,
          alia: s.alia || [],
          tns: s.tns || [],
          artists: (s.ar || []).map(function (a) { return { id: a.id, name: a.name }; }),
          albumName: s.al && s.al.name,
          albumId: s.al && s.al.id,
          cover: s.al && (s.al.picUrl || ''),
          duration: s.dt,
          publishTime: s.publishTime,
          pop: s.pop
        };
      }
    } catch (e) {}

    if (detail && detail.albumId) {
      try {
        var ar = await withTimeout(API.fetch(API_BASE + '/album?id=' + detail.albumId), 8000);
        var aj = await ar.json();
        var a = aj.album || aj;
        album = {
          name: a.name,
          description: a.description,
          company: a.company,
          subType: a.subType || a.type,
          publishTime: a.publishTime
        };
      } catch (e) {}
    }

    try {
      var lr = await withTimeout(API.fetch(API_BASE + '/lyric/new?id=' + nid), 8000);
      var lj = await lr.json();
      credit = parseCredit(lyricToText((lj.lrc && lj.lrc.lyric) || ''));
    } catch (e) {}

    var data = { detail: detail || {}, album: album || {}, credit: credit };
    cache[nid] = data;
    if (openNid === nid) render(data);
  }

  function open(song) {
    if (!song || !song.nid) { toast('本地歌曲没有在线详情'); return; }
    openNid = song.nid;
    expanded = false;
    var el = $('songInfo');
    if (!el) return;
    el.classList.add('on');
    /* 先用列表里的信息占位，避免大片空白 */
    $('siBody').innerHTML =
      '<div class="si-hero">' +
        '<div class="si-cover">' + (song.cover ? '<img src="' + normalizePic(song.cover, 600) + '" referrerpolicy="no-referrer">' : '') + '</div>' +
        '<div class="si-head"><div class="si-eyebrow">歌曲</div><h2 class="si-name">' + esc(song.name) + '</h2>' +
        '<div class="si-artists"><span class="si-artist-static">' + esc(song.artist || '') + '</span></div></div>' +
      '</div>' +
      '<div class="si-loading"><div class="si-spin"></div></div>';
    load(song.nid);
  }

  function close() {
    var el = $('songInfo');
    if (el) el.classList.remove('on');
    openNid = null;
  }

  return { open: open, close: close };
})();

/* 入口：播放页的「歌曲信息」按钮 */
(function () {
  var btn = $('songInfoBtn');
  if (btn) btn.addEventListener('click', function () {
    if (cur < 0 || !songs[cur]) { toast('还没有正在播放的歌曲'); return; }
    SongInfo.open(songs[cur]);
  });
  var closeBtn = $('songInfoClose');
  if (closeBtn) closeBtn.addEventListener('click', SongInfo.close);
  var mask = $('songInfo');
  if (mask) mask.addEventListener('click', function (e) { if (e.target === mask) SongInfo.close(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && mask && mask.classList.contains('on')) SongInfo.close();
  });
})();
