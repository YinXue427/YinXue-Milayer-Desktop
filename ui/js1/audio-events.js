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
}
function toggleFullscreen(){
  if(!isFs()){
    const el = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen;
    if (req) {
      Promise.resolve(req.call(el)).catch(()=>{});
    }
    // 无论原生全屏是否成功，都让播放器铺满并盖住侧边栏
    syncLyricsFull();
  } else {
    const ex = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
    if (ex) Promise.resolve(ex.call(document)).catch(()=>{});
    const pv = $('playerView');
    if (pv) pv.classList.remove('lyrics-full');
  }
}
$('fsBtn').addEventListener('click', toggleFullscreen);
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
  if (s && s.source === 'netease' && audio.src) {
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
