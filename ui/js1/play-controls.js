/* ============================================================
   播放控制条（模式 / 进度 / 音量）
   ============================================================ */

var MODES = [{key:'loop',icon:ICON.loop,title:'列表循环'},{key:'one',icon:ICON.one,title:'单曲循环'},{key:'shuffle',icon:ICON.shuffle,title:'随机播放'}];
function syncMode(){
  const m=MODES.find(x=>x.key===mode),btn=$('modeBtn');
  btn.innerHTML=m.icon;btn.title=m.title;btn.classList.toggle('on',mode!=='loop');
}
$('modeBtn').addEventListener('click',()=>{
  const idx=MODES.findIndex(x=>x.key===mode);
  mode=MODES[(idx+1)%MODES.length].key;
  syncMode();
  Store.savePlaylist();
});

var progressEl = $('progress');
function seekAt(clientX){
  const r=progressEl.getBoundingClientRect(),p=Math.min(1,Math.max(0,(clientX-r.left)/r.width));
  barFill.style.width=(p*100)+'%';barDot.style.left=(p*100)+'%';
  $('curTime').textContent=fmt(p*(audio.duration||0));
  if(audio.duration)audio.currentTime=p*audio.duration;
}
/* 拖动进度时把已唱行重新显示出来（配合「隐藏已唱过的行」），
   松手再淡回去——这样拖到歌中间还能看见上下文 */
function setScrubbing(on){
  document.body.classList.toggle('la-scrubbing', !!on);
  if (window.LyricEngine && LyricEngine.collectNow) { try { LyricEngine.collectNow(); } catch(e){} }
}
progressEl.addEventListener('pointerdown',e=>{if(!audio.duration)return;dragging=true;setScrubbing(true);progressEl.setPointerCapture(e.pointerId);seekAt(e.clientX);});
progressEl.addEventListener('pointermove',e=>{if(dragging)seekAt(e.clientX);});
progressEl.addEventListener('pointerup',e=>{dragging=false;setScrubbing(false);try{progressEl.releasePointerCapture(e.pointerId);}catch{}});
progressEl.addEventListener('pointercancel',()=>{dragging=false;setScrubbing(false);});
window.addEventListener('pointerup',()=>{if(dragging){dragging=false;setScrubbing(false);}});

/* 点赞 / 喜欢歌曲 */
function syncLikeBtn(){
  const btn = $('likeBtn');
  if (!btn) return;
  const s = (cur >= 0 && cur < songs.length) ? songs[cur] : null;
  const canLike = isLoggedIn && s && s.source === musicSource && s.nid;
  if (!canLike) {
    btn.innerHTML = ICON.heart;
    btn.classList.remove('on');
    btn.style.opacity = '0.45';
    btn.title = '喜欢（需登录当前音源账号）';
    return;
  }
  const liked = likedNids.has(s.nid);
  btn.innerHTML = liked ? ICON.heartFill : ICON.heart;
  btn.classList.toggle('on', liked);
  btn.style.opacity = '1';
  btn.title = liked ? '取消喜欢' : '喜欢';
}

var likeBtnEl = $('likeBtn');
if (likeBtnEl) likeBtnEl.addEventListener('click', async () => {
  if (!isLoggedIn) { toast('请先登录当前音源账号'); if (typeof openLoginFor === 'function') openLoginFor(musicSource); else { $('loginMask').classList.add('on'); startQrLogin(); } return; }
  const s = (cur >= 0 && cur < songs.length) ? songs[cur] : null;
  if (!s || s.source !== musicSource || !s.nid) { toast('当前歌曲不支持点赞'); return; }
  const target = !likedNids.has(s.nid);
  try {
    const res = await API.likeSong(s.nid, target);
    if (res && (res.code === 200 || res.code === 0)) {
      if (target) likedNids.add(s.nid); else likedNids.delete(s.nid);
      Store.set('liked_nids', [...likedNids]);
      syncLikeBtn();
      toast(target ? '已添加到「我喜欢的音乐」' : '已取消喜欢');
    } else {
      toast('操作失败，请重试');
    }
  } catch(e) { toast('操作失败：' + e.message); }
});
