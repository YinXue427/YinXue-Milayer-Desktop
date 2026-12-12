/* ============================================================
   播放队列
   ============================================================ */

/* ============================================================
   播放队列
   - 拖拽排序（指针事件，行内位移 + 插入指示线）
   - 删除（图标旋转 90° 变红）
   - 圆角图标 + Material 3 的涟漪与状态层
   ============================================================ */

var QueueDrag = (function () {
  var list = null, row = null, startX = 0, startY = 0, lastY = 0;
  var fromIndex = -1, toIndex = -1, active = false, indicator = null, justMoved = false;

  function rows() {
    return Array.prototype.slice.call(list.querySelectorAll('.queue-item'));
  }

  function ensureIndicator() {
    if (!indicator) {
      indicator = document.createElement('div');
      indicator.className = 'queue-drop';
    }
    return indicator;
  }

  function placeIndicator(at) {
    var ind = ensureIndicator();
    var rs = rows();
    if (!rs.length) return;
    if (at >= rs.length) {
      rs[rs.length - 1].after(ind);
    } else {
      rs[at].before(ind);
    }
  }

  function indexAt(y) {
    var rs = rows();
    for (var i = 0; i < rs.length; i++) {
      var r = rs[i].getBoundingClientRect();
      if (y < r.top + r.height / 2) return i;
    }
    return rs.length;
  }

  function onDown(e) {
    if (!list || e.button !== 0) return;
    if (e.target.closest('[data-del]')) return;
    var r = e.target.closest('.queue-item');
    if (!r) return;
    row = r; fromIndex = rows().indexOf(r); toIndex = fromIndex;
    startX = e.clientX; startY = e.clientY; lastY = e.clientY;
    active = false;
    list.setPointerCapture && list.setPointerCapture(e.pointerId);
  }

  function onMove(e) {
    if (!row) return;
    var dy = e.clientY - startY;
    if (!active) {
      if (Math.abs(dy) < 6 && Math.abs(e.clientX - startX) < 6) return;
      active = true;
      row.classList.add('dragging');
      document.body.classList.add('queue-dragging');
    }
    row.style.transform = 'translateY(' + dy + 'px)';
    lastY = e.clientY;
    var at = indexAt(e.clientY);
    if (at !== toIndex) {
      toIndex = at;
      placeIndicator(at);
    }
  }

  function onUp() {
    if (!row) return;
    var r = row, from = fromIndex, to = toIndex, moved = active;
    row.style.transform = '';
    r.classList.remove('dragging');
    document.body.classList.remove('queue-dragging');
    if (indicator && indicator.parentNode) indicator.parentNode.removeChild(indicator);

    row = null; active = false; fromIndex = -1; toIndex = -1;
    if (moved) { justMoved = true; setTimeout(function () { justMoved = false; }, 80); }

    if (!moved) return;
    if (to === from) return;
    if (to > from) to -= 1;

    var item = songs.splice(from, 1)[0];
    songs.splice(to, 0, item);
    if (cur === from) cur = to;
    else if (from < cur && to >= cur) cur--;
    else if (from > cur && to <= cur) cur++;

    renderQueue();
    Store.savePlaylist();
    updateNowPlaying();
    /* 落定的那一行闪一下，告诉用户放到哪了 */
    requestAnimationFrame(function () {
      var rs = rows();
      var el = rs[to];
      if (el && el.animate) {
        el.animate([
          { transform: 'scale(1)', background: 'rgba(255,255,255,.22)' },
          { transform: 'scale(1)', background: 'rgba(255,255,255,.06)' }
        ], { duration: 420, easing: 'cubic-bezier(.2,0,0,1)' });
      }
    });
  }

  function bind(el) {
    if (!el || el === list) return;
    list = el;
    list.addEventListener('pointerdown', onDown);
    list.addEventListener('pointermove', onMove);
    list.addEventListener('pointerup', onUp);
    list.addEventListener('pointercancel', function () {
      if (row) {
        row.style.transform = '';
        row.classList.remove('dragging');
        document.body.classList.remove('queue-dragging');
        if (indicator && indicator.parentNode) indicator.parentNode.removeChild(indicator);
        row = null; active = false;
      }
    });
  }

  return { bind: bind, isDragging: function () { return justMoved; } };
})();

/* Material 3 涟漪：点在哪个按钮上就从哪儿扩散 */
function queueRipple(e) {
  var target = e.currentTarget;
  if (!target) return;
  var r = target.getBoundingClientRect();
  var size = Math.max(r.width, r.height) * 1.8;
  var s = document.createElement('span');
  s.className = 'md-ripple';
  s.style.width = s.style.height = size + 'px';
  s.style.left = (e.clientX - r.left - size / 2) + 'px';
  s.style.top = (e.clientY - r.top - size / 2) + 'px';
  target.appendChild(s);
  setTimeout(function () { s.remove(); }, 520);
}

function renderQueue() {
  $('queueCount').textContent = songs.length;
  const listEl = $('queueList');
  listEl.innerHTML = '';

  songs.forEach((s, i) => {
    const isCur = (i === cur);
    const el = document.createElement('div');
    el.className = 'queue-item' + (isCur ? ' on' : '') + (s._insert ? ' ins' : '');
    el.dataset.i = i;

    let coverHtml = s.cover
      ? `<img src="${esc(s.cover)}" referrerpolicy="no-referrer" alt="">`
      : `<svg class="ic" viewBox="0 0 24 24" style="width:16px;height:16px;opacity:.5;"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`;

    /* 当前播放行换成三根跳动的柱子，比一个三角更有"正在放"的实感 */
    const lead = isCur
      ? `<span class="queue-eq" aria-hidden="true"><i></i><i></i><i></i></span>`
      : `<span class="queue-handle" aria-hidden="true" title="拖动排序">
           <svg class="ic" viewBox="0 0 24 24"><circle cx="9" cy="7" r="1.6"/><circle cx="15" cy="7" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="17" r="1.6"/><circle cx="15" cy="17" r="1.6"/></svg>
         </span>`;

    el.innerHTML = `
      ${lead}
      <div class="queue-item-cover">${coverHtml}</div>
      <div class="queue-item-info">
        <div class="queue-item-name">${esc(s.name)}</div>
        <div class="queue-item-artist">${esc(s.artist)}</div>
      </div>
      <button class="queue-item-del" data-del="${i}" title="移除">
        <svg class="ic" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    `;

    const del = el.querySelector('[data-del]');
    del.addEventListener('pointerdown', queueRipple);
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      songs.splice(i, 1);
      if (cur === i) {
        audio.pause(); audio.removeAttribute('src'); cur = -1;
        if (songs.length > 0) playSong(Math.min(i, songs.length - 1), false);
        else { updateNowPlaying(); syncPlayIcon(); refreshAllGrids(); Store.savePlaylist(); }
      } else if (cur > i) { cur--; }
      renderQueue(); refreshAllGrids(); updateNowPlaying(); Store.savePlaylist();
    });

    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-del]')) return;
      if (typeof QueueDrag !== 'undefined' && QueueDrag.isDragging()) return;
      playSong(i, false);
    });

    listEl.appendChild(el);
  });

  QueueDrag.bind(listEl);
}

(function bindQueueChrome() {
  function go() {
    ['queueClear', 'queueClose'].forEach(function (id) {
      var b = document.getElementById(id);
      if (b && !b._rippled) {
        b._rippled = true;
        b.addEventListener('pointerdown', queueRipple);
      }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go);
  else go();
})();

function showSearchError(msg) { const el = $('searchError'); el.textContent = msg; el.classList.add('show'); }
function hideSearchError() { $('searchError').classList.remove('show'); }
