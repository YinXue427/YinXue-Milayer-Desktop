/* ============================================================
   audio 事件 & 全屏
   ============================================================ */

function updateFsIcon(){
  const on = !!document.fullscreenElement;
  $('fsBtn').innerHTML = on ? ICON.fsExit : ICON.fs;
}
function isFs(){
  return !!(document.fullscreenElement || document.webkitFullscreenElement);
}
function syncLyricsFull(){
  const pv = $('playerView');
  if (pv) pv.classList.toggle('lyrics-full', isFs());
  const hint = $('coverHintText');
  if (hint) hint.textContent = isFs() ? '退出全屏' : '全屏播放';
}
/* Tauri 原生窗口全屏：走 Rust 命令，不依赖 Fullscreen API 的用户手势，
   所以托盘菜单也能直接把主窗拉成全屏 */
var tauriFull = false;
function noteTauriFull(on){ tauriFull = !!on; }
function isFsAny(){ return isFs() || tauriFull; }

function applyFullLayout(on){
  const pv = $('playerView');
  if (pv) pv.classList.toggle('lyrics-full', on);
  const hint = $('coverHintText');
  if (hint) hint.textContent = on ? '退出全屏' : '全屏播放';
}

function tauriSetFull(on){
  try {
    const T = window.__TAURI__;
    if (!T || !T.core) return false;
    T.core.invoke('set_window_fullscreen', { on: on }).then(function () {
      noteTauriFull(on);
    }).catch(function () {});
    return true;
  } catch (e) { return false; }
}

function enterPlayFullscreen(){ applyFullLayout(true); if (tauriSetFull(true)) return; }
function exitPlayFullscreen(){ applyFullLayout(false); tauriSetFull(false); }

function toggleFullscreen(){
  if (isFsAny()) exitPlayFullscreen();
  else enterPlayFullscreen();
}

/* Esc 退出全屏统一交给 hotkeys.js 处理（避免两个监听器抢事件、状态被异步改掉） */
$('fsBtn').addEventListener('click', toggleFullscreen);

/* 点击封面 = 进入 / 退出全屏播放页 */
var pCoverEl = document.getElementById('pCover');
if (pCoverEl) {
  pCoverEl.addEventListener('click', function (e) {
    e.stopPropagation();
    toggleFullscreen();
  });
}
document.addEventListener('fullscreenchange', () => { updateFsIcon(); syncLyricsFull(); });
document.addEventListener('webkitfullscreenchange', () => { updateFsIcon(); syncLyricsFull(); });
updateFsIcon();

var rafId = null;
audio.addEventListener('timeupdate', () => {
  if (rafId) return;
  rafId = requestAnimationFrame(() => { updateProgress(); updateLyric(); rafId = null; });
});
audio.addEventListener('loadedmetadata',()=>{$('durTime').textContent=fmt(audio.duration);});
audio.addEventListener('play',()=>{ syncPlayIcon(); });
audio.addEventListener('pause',()=>{ syncPlayIcon(); });
audio.addEventListener('ended',onEnded);
audio.addEventListener('error', () => {
  const s = (cur >= 0 && cur < songs.length) ? songs[cur] : null;
  if (s && isOnlineSource(s.source) && audio.src) {
    toast('音频加载失败，1 秒后自动跳过');
    setTimeout(() => { if (songs[cur] === s) step(1); }, 1000);
  }
});

/* ============================================================
   播放页沉浸模式：鼠标/触摸静止 5s 自动收起顶部菜单，
   移动鼠标、触摸、滚轮或按键立即恢复
   ============================================================ */
var _immTimer = null;
var IMMERSIVE_DELAY = 5000;

function immersiveClearTimer() {
  if (_immTimer) { clearTimeout(_immTimer); _immTimer = null; }
}
function immersiveReveal() {
  var pv = $('playerView');
  if (!pv) return;
  pv.classList.remove('immersive-idle');
  immersiveClearTimer();
  if (!pv.classList.contains('on')) return;
  _immTimer = setTimeout(function () {
    // 指针仍停在顶栏上时不隐藏，避免点不到按钮
    var top = pv.querySelector('.p-top');
    if (top && top.matches(':hover')) return;
    pv.classList.add('immersive-idle');
  }, IMMERSIVE_DELAY);
}
function immersiveOnViewChange(name) {
  var pv = $('playerView');
  if (!pv) return;
  if (name === 'player') {
    immersiveReveal();
  } else {
    immersiveClearTimer();
    pv.classList.remove('immersive-idle');
  }
}
['mousemove', 'mousedown', 'touchstart', 'wheel', 'keydown'].forEach(function (ev) {
  document.addEventListener(ev, immersiveReveal, { passive: true });
});
document.addEventListener('fullscreenchange', immersiveReveal);
document.addEventListener('webkitfullscreenchange', immersiveReveal);
(function () {
  var top = document.querySelector('#playerView .p-top');
  if (!top) return;
  top.addEventListener('mouseenter', function () {
    immersiveClearTimer();
    $('playerView').classList.remove('immersive-idle');
  });
  top.addEventListener('mouseleave', immersiveReveal);
})();
