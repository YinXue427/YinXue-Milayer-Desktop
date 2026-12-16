/* ============================================================
   设置 / 背景 / 主题
   ============================================================ */

/* ---------- 音质选择 ---------- */
var AUDIO_LEVELS = [
  { key: 'standard', label: '标准', sub: '128kbps' },
  { key: 'higher',   label: '较高', sub: '192kbps' },
  { key: 'exhigh',   label: '极高', sub: '320kbps' },
  { key: 'lossless', label: '无损', sub: 'FLAC' },
  { key: 'hires',    label: 'Hi-Res', sub: '高解析' }
];
var audioLevel = 'exhigh';
var autoplayOn = false;   /* 启动时自动续播，默认关闭 */
var mediaLyricTitleOn = true;   /* 系统媒体信息标题显示当前歌词，默认开启 */

function loadSettings() {
  try {
    API_BASE_NCM = Store.get('api_base', DEFAULT_API_BASE);
    API_BASE_QQ = Store.get('qq_api_base', DEFAULT_QQ_API_BASE);
    applyApiBaseForSource(musicSource);
    userCookie = Store.get(musicSource === 'qq' ? 'qq_cookie' : 'netease_cookie', '') || '';
    // 登录态验证与 UI 刷新统一由 boot.js 的 verifyCookie 处理

    const savedColor = Store.get('accent', '#ffffff');
    document.documentElement.style.setProperty('--accent', savedColor);
    document.querySelectorAll('.color-dot').forEach(d => d.classList.toggle('active', d.dataset.color === savedColor));
    const savedBlur = Store.get('blur', 50);
    $('sliderBlur').value = savedBlur; $('valBlur').textContent = savedBlur + 'px';
    document.documentElement.style.setProperty('--bg-blur', savedBlur + 'px');
    const savedDark = Store.get('dark', 25);
    $('sliderDark').value = savedDark; $('valDark').textContent = savedDark + '%';
    document.documentElement.style.setProperty('--bg-dark', (savedDark / 100).toFixed(2));
    const saved3D = Store.get('toggle3D', false);
    $('toggle3D').checked = saved3D; document.body.classList.toggle('no-3d', !saved3D);
    
    enableYrcChar = Store.get('enableYrcChar', true);
    $('toggleYrcChar').checked = enableYrcChar;

    /* 歌词字号/行距/放大 → 已移交 lyric-options.js（AMLL 与原版各一套参数） */
    audioLevel = Store.get('audio_level', 'exhigh') || 'exhigh';
    if (!AUDIO_LEVELS.some(l => l.key === audioLevel)) audioLevel = 'exhigh';
    updateAudioLevelUI();
    bgMode = Store.get('bg_mode', 'cover');
    updateBgModeUI(bgMode); toggleCustomBgUI(bgMode);
    customBgUrl = Store.get('custom_bg', '');
    autoplayOn = Store.get('autoplay', false) === true;
    var apSw = $('toggleAutoplay'); if (apSw) apSw.checked = autoplayOn;
    playMode = Store.get('play_mode', 'replace') === 'insert' ? 'insert' : 'replace';
    var qmt = $('queueModeTabs');
    if (qmt) qmt.querySelectorAll('[data-qmode]').forEach(function (b) { b.classList.toggle('active', b.dataset.qmode === playMode); });
    mediaLyricTitleOn = Store.get('media_lyric_title', true) !== false;
    var mlSw = $('toggleMediaLyric'); if (mlSw) mlSw.checked = mediaLyricTitleOn;
    var av = $('aboutVersion'); if (av && typeof APP_VERSION === 'string') av.textContent = 'v' + APP_VERSION;
  } catch(e) { console.warn(e); }
}
loadSettings();

/* 首屏背景：还没开始播放时，先用一张随机图垫底 */
updateGlobalBg('');

function updateAudioLevelUI() {
  document.querySelectorAll('#audioLevelGroup .audio-level-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.level === audioLevel);
  });
  const cur = AUDIO_LEVELS.find(l => l.key === audioLevel);
  const el = $('audioLevelDesc');
  if (el) el.textContent = cur ? `当前：${cur.label}（无损/Hi-Res 需会员或该级别可用，否则自动回退）` : '';
}

document.querySelectorAll('#audioLevelGroup .audio-level-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    audioLevel = btn.dataset.level;
    Store.set('audio_level', audioLevel);
    updateAudioLevelUI();
    // 已缓存的网易云歌曲清空播放地址，下次播放按新音质重新获取
    songs.forEach(s => {
      if (isOnlineSource(s.source)) { s.url = null; s.loading = false; s.level = null; }
    });
    toast('音质已切换为「' + (AUDIO_LEVELS.find(l => l.key === audioLevel) || {}).label + '」');
  });
});

/* 队列模式：替换队列 / 插播下一首 */
var qmtEl = $('queueModeTabs');
if (qmtEl) qmtEl.addEventListener('click', function (e) {
  var btn = e.target.closest('[data-qmode]');
  if (!btn) return;
  playMode = btn.dataset.qmode === 'insert' ? 'insert' : 'replace';
  Store.set('play_mode', playMode);
  qmtEl.querySelectorAll('[data-qmode]').forEach(function (b) { b.classList.toggle('active', b.dataset.qmode === playMode); });
  toast(playMode === 'insert' ? '点歌将插播到当前歌曲之后' : '点歌将替换整个播放队列');
});

function toggleCustomBgUI(mode) { $('customBgLabel').style.display = mode === 'custom' ? 'flex' : 'none'; }
function updateBgModeUI(mode) {
  const btns = document.querySelectorAll('.bg-mode-btn'); const indicator = $('bgModeIndicator');
  let idx = 0; btns.forEach((b, i) => { if (b.dataset.mode === mode) idx = i; b.classList.toggle('active', b.dataset.mode === mode); });
  indicator.style.transform = `translateX(${idx * 100}%)`;
}

function getRandomBgUrl() {
  if (!currentRandomBgUrl) currentRandomBgUrl = `https://api.yppp.net/pc.php?t=${Date.now()}`;
  return currentRandomBgUrl;
}


/* 换背景是瞬变（CSS 变量），落定那一刻整片背景会"啪"地换一张。
   拿一层影子顶住旧图、和新图交叉淡变，眼睛看到的是渐变。 */
function crossfadeBg(url) {
  var bg = document.getElementById('bgLayer');
  var gh = document.getElementById('bgGhost');
  var root = document.documentElement;
  if (!url) return;
  var cur = '';
  try { cur = bg ? (bg.style.backgroundImage || getComputedStyle(bg).backgroundImage) : ''; } catch (e) { }
  if (!bg || !gh || !cur || cur === 'none' || cur.indexOf('url(') !== 0) {
    root.style.setProperty('--current-bg', url);
    return;
  }
  gh.style.transition = 'none';
  gh.style.backgroundImage = cur;
  gh.style.opacity = '0.6';
  root.style.setProperty('--current-bg', url);
  bg.style.transition = 'none';
  bg.style.opacity = '0';
  void bg.offsetWidth;
  var ease = 'cubic-bezier(.22,1,.36,1)';
  bg.style.transition = 'opacity 360ms ' + ease;
  gh.style.transition = 'opacity 360ms ' + ease;
  bg.style.opacity = '0.6';
  gh.style.opacity = '0';
  setTimeout(function () {
    gh.style.transition = 'none';
    gh.style.backgroundImage = 'none';
  }, 400);
}

/* 封面亮度自适应：白底封面（如《光年之外》）模糊铺满后会把整页冲成灰雾，
   按封面平均亮度把 --bg-bright 压到 0.48~1，保证前景文字对比度。 */
function applyCoverBrightness(url) {
  if (!url) return;
  var img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = function () {
    try {
      var c = document.createElement('canvas'); c.width = 24; c.height = 24;
      var x = c.getContext('2d'); x.drawImage(img, 0, 0, 24, 24);
      var d = x.getImageData(0, 0, 24, 24).data, s = 0;
      for (var i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      var lum = s / (576 * 255);
      var b = Math.max(0.48, Math.min(1, 1.08 - lum * 0.8));
      document.documentElement.style.setProperty('--bg-bright', b.toFixed(2));
    } catch (e) { /* canvas 被污染时保持默认亮度 */ }
  };
  img.src = url;
}

function updateGlobalBg(coverUrl) {
  const fluidCanvas = $('fluidBg');
  
  if (bgMode === 'fluid') {
    // 流体模式下 --current-bg 仍需维护，供"设置/关于"子页复用同一张背景
    const u = coverUrl || getRandomBgUrl();
    document.documentElement.style.setProperty('--current-bg', `url("${u}")`);
    bgLayer.style.opacity = '0';
    fluidCanvas.style.opacity = '1';
    FluidBg.start();
    if (u) FluidBg.setImage(u);
    return;
  } else {
    bgLayer.style.opacity = '0.6';
    fluidCanvas.style.opacity = '0';
    FluidBg.stop();
  }

  let finalUrl = 'none', isRandom = false;
  // 封面模式：还没有歌时先用随机图垫底，有封面后自动换成封面
  if (bgMode === 'cover') { if (coverUrl) { finalUrl = `url("${coverUrl}")`; applyCoverBrightness(coverUrl); } else { finalUrl = `url("${getRandomBgUrl()}")`; isRandom = true; } }
  else if (bgMode === 'random') { finalUrl = `url("${getRandomBgUrl()}")`; isRandom = true; }
  else if (bgMode === 'custom' && customBgUrl) finalUrl = `url("${customBgUrl}")`;
  // 随机图通常比专辑封面亮，压一档亮度，保证前景文字对比度
  document.documentElement.style.setProperty('--bg-bright', isRandom ? '0.62' : '1');
  crossfadeBg(finalUrl);
}

document.querySelectorAll('.bg-mode-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    bgMode = btn.dataset.mode; Store.set('bg_mode', bgMode); updateBgModeUI(bgMode); toggleCustomBgUI(bgMode);
    if (bgMode === 'random' && !currentRandomBgUrl) currentRandomBgUrl = `https://api.yppp.net/pc.php?t=${Date.now()}`;
    if (detailView.classList.contains('on')) updateGlobalBg(currentDetailCover);
    else if (artistView.classList.contains('on') && $('aCover').src) updateGlobalBg($('aCover').src);
    else { const s = (cur >= 0 && songs[cur]) ? songs[cur] : null; updateGlobalBg(s ? s.cover : null); }
  });
});

$('customBgInput').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(f);
    });
    const maxW = 1920;
    const ratio = Math.min(1, maxW / img.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * ratio);
    canvas.height = Math.round(img.height * ratio);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    try {
      Store.set('custom_bg', dataUrl);
      customBgUrl = dataUrl;
    } catch (storageErr) {
      toast('背景过大无法持久保存，仅本次有效');
      customBgUrl = URL.createObjectURL(f);
    }
    if (bgMode !== 'custom') { bgMode = 'custom'; Store.set('bg_mode', bgMode); updateBgModeUI(bgMode); toggleCustomBgUI(bgMode); }
    updateGlobalBg((cur >= 0 && songs[cur]) ? songs[cur].cover : null);
    toast('背景图片已应用');
  } catch (err) { toast('图片加载失败'); }
});

document.querySelectorAll('.color-dot').forEach(dot => {
  dot.addEventListener('click', () => {
    document.querySelectorAll('.color-dot').forEach(d => d.classList.remove('active'));
    dot.classList.add('active'); document.documentElement.style.setProperty('--accent', dot.dataset.color);
    Store.set('accent', dot.dataset.color);
  });
});

$('extractColor').addEventListener('click', () => {
  if (cur < 0 || !songs[cur] || !songs[cur].cover) { toast('当前播放歌曲暂无封面'); return; }
  const img = new Image(); img.crossOrigin = 'Anonymous';
  img.onload = () => {
    try {
      const canvas = document.createElement('canvas'); canvas.width = 1; canvas.height = 1;
      const ctx = canvas.getContext('2d'); ctx.drawImage(img, 0, 0, 1, 1);
      const data = ctx.getImageData(0, 0, 1, 1).data;
      let r = data[0] / 255, g = data[1] / 255, b = data[2] / 255;
      let max = Math.max(r, g, b), min = Math.min(r, g, b);
      let h, s, l = (max + min) / 2;
      if (max === min) h = s = 0;
      else {
        let d = max - min; s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        switch (max) { case r: h = (g - b) / d + (g < b ? 6 : 0); break; case g: h = (b - r) / d + 2; break; case b: h = (r - g) / d + 4; break; }
        h /= 6;
      }
      l = 0.8; s = Math.min(s, 0.6);
      const hue2rgb = (p, q, t) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1/6) return p + (q - p) * 6 * t; if (t < 1/2) return q; if (t < 2/3) return p + (q - p) * (2/3 - t) * 6; return p; };
      let newR, newG, newB;
      if (s === 0) newR = newG = newB = l;
      else { let q = l < 0.5 ? l * (1 + s) : l + s - l * s; let p = 2 * l - q; newR = hue2rgb(p, q, h + 1/3); newG = hue2rgb(p, q, h); newB = hue2rgb(p, q, h - 1/3); }
      const hex = '#' + [newR, newG, newB].map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
      document.querySelectorAll('.color-dot').forEach(d => d.classList.remove('active'));
      document.documentElement.style.setProperty('--accent', hex); Store.set('accent', hex); toast('已提取并提亮主题色');
    } catch(e) { toast('无法提取颜色'); }
  };
  img.onerror = () => toast('提取颜色失败'); img.src = songs[cur].cover;
});

$('toggle3D').addEventListener('change', (e) => { document.body.classList.toggle('no-3d', !e.target.checked); Store.set('toggle3D', e.target.checked); });

$('toggleYrcChar').addEventListener('change', (e) => { enableYrcChar = e.target.checked; Store.set('enableYrcChar', enableYrcChar); renderLyrics(); });

$('sliderBlur').addEventListener('input', e => { $('valBlur').textContent = e.target.value + 'px'; document.documentElement.style.setProperty('--bg-blur', e.target.value + 'px'); Store.set('blur', e.target.value); });
$('sliderDark').addEventListener('input', e => { $('valDark').textContent = e.target.value + '%'; document.documentElement.style.setProperty('--bg-dark', (e.target.value / 100).toFixed(2)); Store.set('dark', e.target.value); });
/* 歌词外观滑块已由 js1/lyric-options.js 统一接管（两套参数隔离） */


/* ---------- 启动时自动播放 ---------- */
var _apSw = $('toggleAutoplay');
if (_apSw) _apSw.addEventListener('change', function (e) {
  autoplayOn = e.target.checked;
  Store.set('autoplay', autoplayOn);
  toast(autoplayOn ? '已开启：打开播放器自动续播' : '已关闭：打开后点播放才出声');
});

/* ---------- 系统媒体信息显示歌词 ---------- */
var _mlSw = $('toggleMediaLyric');
if (_mlSw) _mlSw.addEventListener('change', function (e) {
  mediaLyricTitleOn = e.target.checked;
  Store.set('media_lyric_title', mediaLyricTitleOn);
  if (typeof MediaSession !== 'undefined' && typeof songs !== 'undefined' && cur >= 0 && songs[cur]) {
    if (mediaLyricTitleOn) {
      var s = songs[cur];
      var t = (typeof lyricIdx !== 'undefined' && lyricIdx >= 0 && s.lyrics && s.lyrics[lyricIdx]) ? s.lyrics[lyricIdx].text : '';
      MediaSession.setLyric(t);
    }
    MediaSession.refresh();
  }
  toast(mediaLyricTitleOn ? '已开启：系统媒体信息显示当前歌词' : '已关闭：系统媒体信息显示歌曲名');
});

/* ---------- 界面缩放 ----------
   用 .app 的 transform 缩放而不是 CSS zoom：
   zoom 会让 100vh 跟着放大、把底部顶出屏幕，transform 只要把宽高补回去就一致。
   整体尺寸写在 --ui-scale 上，转场等地方要换算时读它即可。 */
function applyUiScale(v, save) {
  v = Math.max(0.75, Math.min(1.3, (parseInt(v, 10) || 100) / 100));
  var app = document.querySelector('.app');
  var root = document.documentElement;
  if (app) {
    app.style.transformOrigin = '0 0';
    app.style.transform = (v === 1 ? '' : 'scale(' + v + ')');
    app.style.width = (v === 1 ? '' : (100 / v) + 'vw');
    app.style.height = (v === 1 ? '' : (100 / v) + 'vh');
  }
  root.style.setProperty('--ui-scale', String(v));
  if (save !== false) Store.set('ui_scale', Math.round(v * 100));
  return Math.round(v * 100);
}

(function initUiScale() {
  var saved = 100;
  try { saved = Store.get('ui_scale', 100) || 100; } catch (e) { }
  applyUiScale(saved, false);
  function bindScale() {
    var sl = document.getElementById('sliderScale');
    var lb = document.getElementById('valScale');
    var cur = applyUiScale(saved, false);
    if (lb) lb.textContent = cur + '%';
    if (!sl) return;
    sl.value = cur;
    sl.addEventListener('input', function () {
      var got = applyUiScale(this.value);
      if (lb) lb.textContent = got + '%';
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindScale);
  else bindScale();
})();

/* ---------- 歌曲展示模式 ---------- */
function applyViewMode(v, save) {
  viewMode = (v === 'list') ? 'list' : 'grid';
  if (save !== false) Store.set('view_mode', viewMode);
  var seg = document.getElementById('viewModeSeg');
  if (seg) {
    seg.querySelectorAll('.seg-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.vm === viewMode);
    });
  }
  document.querySelectorAll('.grid-list').forEach(function (el) {
    el.classList.toggle('mode-list', viewMode === 'list');
  });
  if (typeof refreshAllGrids === 'function') { try { refreshAllGrids(); } catch (e) { } }
}

(function initViewMode() {
  var saved = 'grid';
  try { saved = Store.get('view_mode', 'grid') || 'grid'; } catch (e) { }
  viewMode = saved === 'list' ? 'list' : 'grid';
  function bind() {
    var seg = document.getElementById('viewModeSeg');
    if (!seg) return;
    seg.querySelectorAll('.seg-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.vm === viewMode);
      b.addEventListener('click', function () { applyViewMode(b.dataset.vm); });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
