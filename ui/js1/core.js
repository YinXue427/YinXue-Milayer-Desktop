/* ============================================================
   全局引用 & 状态（$ / audio / 状态变量 / ICON / 工具函数）
   ============================================================ */

var $ = id => document.getElementById(id);
var audio = $('audio');
var APP_VERSION = '2.79-1211';
/* 双端口内嵌后端：17890 网易云 / 17891 QQ 音乐，前端按歌曲或搜索源路由 */
var DEFAULT_API_BASE = 'http://127.0.0.1:17890';
var DEFAULT_QQ_API_BASE = 'http://127.0.0.1:17891';
var API_BASE_NCM = DEFAULT_API_BASE;
var API_BASE_QQ = DEFAULT_QQ_API_BASE;
var API_BASE = DEFAULT_API_BASE;
var userCookie = '';
var musicSource = 'netease';
var searchSource = 'netease';
function isQqSource(){ return musicSource === 'qq'; }
function isOnlineSource(src){ return src === 'netease' || src === 'qq'; }
function apiBaseFor(src){ return src === 'qq' ? API_BASE_QQ : API_BASE_NCM; }
function applyApiBaseForSource(src){ API_BASE = apiBaseFor(src); }
function sourceName(){ return isQqSource() ? 'QQ 音乐' : '网易云音乐'; }
function sourceShortName(src){ return src === 'qq' ? 'QQ' : '网易云'; }

var playMode = 'replace';   /* replace 替换队列（默认） / insert 插播下一首 */
var songs = [], cur = -1, mode = 'loop', targetSongId = null, dragging = false, lyricIdx = -1, uid = 0;
var currentGlobalOffset = 0;
var currentTabIndex = 0;
var bgMode = 'cover';
var viewMode = 'grid';   /* grid 封面板块 / list 传统板块 */
var customBgUrl = '';
var searchType = 'song';
var currentSearchIndex = 0;
var currentRandomBgUrl = '';
var currentDetailCover = '';
var enableYrcChar = true; 

var homeList = [];
var toplistData = [];
var searchResults = { song: [], playlist: [], album: [], artist: [], mv: [] };

var detailSongs = [];
var prevView = 'lib';
var qrKey = null, qrTimer = null, isLoggedIn = false;
var likedNids = new Set();
var flatSuggestList = [];
var activeSuggestIndex = -1;
var suggestDebounce = null;
var suggestAbort = null;
var artistSongs = [], artistAlbums = [], artistMVs = [];
var playHistory = [];

var ICON = {
  play:'<svg viewBox="0 0 24 24"><path d="M7 6.5v11a1.5 1.5 0 0 0 2.3 1.3l8.5-5.5a1.5 1.5 0 0 0 0-2.6L9.3 5.2A1.5 1.5 0 0 0 7 6.5z" fill="currentColor"/></svg>',
  pause:'<svg viewBox="0 0 24 24"><rect x="7" y="5" width="3.6" height="14" rx="1.5" fill="currentColor"/><rect x="13.4" y="5" width="3.6" height="14" rx="1.5" fill="currentColor"/></svg>',
  next:'<svg viewBox="0 0 24 24"><path d="M6.5 6.6v10.8a1.5 1.5 0 0 0 2.3 1.28l7.6-5.4a1.5 1.5 0 0 0 0-2.56L8.8 5.32A1.5 1.5 0 0 0 6.5 6.6z" fill="currentColor"/><rect x="17.1" y="4.8" width="2.8" height="14.4" rx="1.4" fill="currentColor"/></svg>',  lyric:'<svg class="ic" viewBox="0 0 24 24"><path d="M4 6.5h11M4 12h16M4 17.5h8"/></svg>',
  image:'<svg class="ic" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="M21 15.5l-5-5L5 20"/></svg>',
  trash:'<svg class="ic" viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/></svg>',
  loop:'<svg class="ic" viewBox="0 0 24 24"><path d="M17 2.5l3.5 3.5L17 9.5"/><path d="M3.5 12V9.5A3.5 3.5 0 0 1 7 6h13.5"/><path d="M7 21.5L3.5 18 7 14.5"/><path d="M20.5 12v2.5a3.5 3.5 0 0 1-3.5 3.5H3.5"/></svg>',
  one:'<svg class="ic" viewBox="0 0 24 24"><path d="M17 2.5l3.5 3.5L17 9.5"/><path d="M3.5 12V9.5A3.5 3.5 0 0 1 7 6h13.5"/><path d="M7 21.5L3.5 18 7 14.5"/><path d="M20.5 12v2.5a3.5 3.5 0 0 1-3.5 3.5H3.5"/><text x="12" y="15.2" font-size="8.5" font-weight="700" fill="currentColor" stroke="none" text-anchor="middle">1</text></svg>',
  shuffle:'<svg class="ic" viewBox="0 0 24 24"><path d="M3 6.5h3.4c2 0 3.1 1.3 4.5 3.6l2 3.3c1.4 2.3 2.5 3.6 4.5 3.6H21"/><path d="M17.5 3.5L21 6.5l-3.5 3"/><path d="M3 17.5h3.4c2 0 3.1-1.3 4.5-3.6"/><path d="M17.5 13.5L21 17.5l-3.5 3"/></svg>',
  mute:'<svg class="ic" viewBox="0 0 24 24"><path d="M4 9.5v5h3l4 3.5v-12L7 9.5H4z" fill="currentColor" stroke="none"/><path d="M15 9.5l5 5M20 9.5l-5 5"/></svg>',
  sound:'<svg class="ic" viewBox="0 0 24 24"><path d="M4 9.5v5h3l4 3.5v-12L7 9.5H4z" fill="currentColor" stroke="none"/><path d="M14.5 9a4 4 0 0 1 0 6"/></svg>',
  heart:'<svg class="ic" viewBox="0 0 24 24"><path d="M12 21s-7.5-4.6-10-9.2C.5 8.5 2.3 4.5 6 4.5c2.2 0 3.6 1.2 6 3.8 2.4-2.6 3.8-3.8 6-3.8 3.7 0 5.5 4 4 7.3C19.5 16.4 12 21 12 21z" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
  heartFill:'<svg class="ic" viewBox="0 0 24 24"><path d="M12 21s-7.5-4.6-10-9.2C.5 8.5 2.3 4.5 6 4.5c2.2 0 3.6 1.2 6 3.8 2.4-2.6 3.8-3.8 6-3.8 3.7 0 5.5 4 4 7.3C19.5 16.4 12 21 12 21z" fill="currentColor" stroke="none"/></svg>',
  fs:'<svg class="ic" viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  fsExit:'<svg class="ic" viewBox="0 0 24 24"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>'
};

var libView = $('libView'), detailView=$('detailView'), artistView=$('artistView'), playerView=$('playerView'), mini=$('mini');
var lyricInner = $('lyricInner'), lyricWrap=$('lyricWrap');
var barFill = $('barFill'), barDot=$('barDot'), bgLayer=$('bgLayer'), outroCredit=$('outroCredit');

function fmt(s){if(!s||!isFinite(s)||s<0)return '0:00';s=Math.floor(s);return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');}
function esc(str){return String(str).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function baseName(n){return n.replace(/\.[^.]+$/,'').trim().toLowerCase();}
function formatNum(n) { if (!n) return '0'; if (n >= 100000000) return (n / 100000000).toFixed(1) + '亿'; if (n >= 10000) return (n / 10000).toFixed(1) + '万'; return n.toString(); }
function normalizePic(url, size = 300) { if (!url) return ''; let u = url.replace(/^http:/, 'https:'); if (u.startsWith('//')) u = 'https:' + u; return u + (u.includes('?') ? '&' : '?') + `param=${size}y${size}`; }

var toastTimer = null;
function toast(msg){
  let el=document.querySelector('.toast');
  if(!el){ el=document.createElement('div'); el.className='toast'; document.body.appendChild(el); }
  el.textContent=msg; requestAnimationFrame(()=>el.classList.add('on'));
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.classList.remove('on'),2000);
}

/* ============================================================
   全局脚本错误兜底
   单个脚本出错时不再静默失败：控制台完整打印，页面顶部提示一次
   ============================================================ */
(function () {
  var reported = {};
  function show(msg, src, line) {
    var file = src ? String(src).split('/').pop() : '';
    var key = msg + '|' + file + '|' + line;
    if (reported[key]) return;
    reported[key] = 1;
    try { console.error('[脚本错误] ' + msg + (file ? ' @ ' + file + ':' + line : '')); } catch (e) {}
    try {
      var bar = document.getElementById('scriptErrorBar');
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'scriptErrorBar';
        bar.style.cssText = 'position:fixed;left:12px;right:12px;top:12px;z-index:99999;padding:10px 14px;border-radius:12px;background:rgba(180,30,50,.92);color:#fff;font-size:12.5px;line-height:1.45;font-family:system-ui,-apple-system,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.4);cursor:pointer;word-break:break-all;';
        bar.title = '点击关闭（详细信息见控制台）';
        bar.onclick = function () { bar.remove(); };
        (document.body || document.documentElement).appendChild(bar);
      }
      bar.textContent = '脚本错误：' + msg + (file ? '（' + file + (line ? ':' + line : '') + '）' : '');
    } catch (e) {}
  }
  window.addEventListener('error', function (e) {
    if (e && e.target && e.target !== window && e.target.tagName) return; // 资源加载失败（图片等）不提示
    if (!e) return;
    show(e.message || '未知错误', e.filename, e.lineno);
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason;
    var msg = (r && (r.message || r.msg)) || String(r || '');
    if (/Failed to fetch|NetworkError|Load failed|AbortError|Network request failed/i.test(msg)) return; // 网络类不提示
    show('Promise: ' + (msg || '未知异常'), '', 0);
  });
})();

/* 顶栏渐变模糊：88px 以下用 12 条同强度、透明度递减的横带叠出羽化
   （这个 Chromium 里 mask 会直接让 backdrop-filter 失效，只能用分层近似） */
(function buildFrostFeather(){
  var N = 11, H = 4, TOP = 88;
  document.querySelectorAll('.frost').forEach(function(f){
    if (f.querySelector('.frost-step')) return;
    for (var i = 0; i < N; i++) {
      var d = document.createElement('div');
      d.className = 'frost-step';
      d.style.top = (TOP + i * H) + 'px';
      d.style.height = H + 'px';
      d.style.opacity = (0.92 * Math.pow(1 - i / N, 1.35)).toFixed(3);
      f.appendChild(d);
    }
  });
})();

/* ============================================================
   图片加载兜底：任何 <img> 失败都换成透明占位 + 底纹，
   避免浏览器画出灰色裂图图标 / 把 alt 文本当成图片撑开布局
   ============================================================ */
(function () {
  var PH = "data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/%3E";
  document.addEventListener('error', function (e) {
    var t = e.target;
    if (!t || t.tagName !== 'IMG' || t.dataset.imgfb === '1') return;
    t.dataset.imgfb = '1';
    t.removeAttribute('srcset');
    t.src = PH;
    t.classList.add('img-fallback');
  }, true);
})();
