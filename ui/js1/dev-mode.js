/* ============================================================
   开发者模式
   - 关于页连点版本号 5 次开启（安卓那套）
   - 开启后「我的 → 更多」里多一个「开发者」入口
   - 页面里可以改接口地址 / 接口类型 / 额外请求头
   - 可以粘贴 cookie 登录，也可以查看当前 cookie
   - 最下面的开关可以直接关掉开发者模式
   ============================================================ */

(function () {
  var KEY = 'dev_mode';
  var TAPS = 5;
  var WINDOW_MS = 1600;

  function q(id) { return document.getElementById(id); }
  function on() { return !!Store.get(KEY, false); }
  function setOn(v) { Store.set(KEY, !!v); syncEntry(); }

  /* ---------- 「我的」里的入口显隐 ---------- */
  function syncEntry() {
    var e = q('myDevEntry');
    if (e) e.style.display = on() ? '' : 'none';
    var sw = q('devModeSwitch');
    if (sw) sw.checked = on();
  }

  /* ---------- 版本号 5 连击 ---------- */
  var taps = 0, lastAt = 0;
  function bindVersionTap() {
    var ver = q('aboutVersion');
    if (!ver || ver.__devBound) return;
    ver.__devBound = true;
    ver.style.cursor = 'pointer';
    ver.addEventListener('click', function () {
      var now = Date.now();
      if (now - lastAt > WINDOW_MS) taps = 0;
      lastAt = now;
      taps++;
      if (taps < TAPS) return;
      taps = 0;
      if (on()) { toast('开发者模式已开启'); return; }
      setOn(true);
      toast('开发者模式已开启，可在「我的 → 更多 → 开发者」里设置');
    });
  }

  /* ---------- 接口 ---------- */
  function refreshApi() {
    var base = q('devApiBase');
    if (base) base.value = Store.get('api_base', '') || API_BASE;
    var kind = Store.get('api_kind', 'auto') || 'auto';
    var group = q('devApiKind');
    if (group) {
      Array.prototype.forEach.call(group.querySelectorAll('.audio-level-btn'), function (b) {
        b.classList.toggle('active', b.getAttribute('data-kind') === kind);
      });
    }
    var hd = Store.get('api_headers', '') || '';
    var ta = q('devHeaders');
    if (ta) ta.value = hd;
    var st = q('devHeadersState');
    if (st) {
      var n = 0;
      try { n = Object.keys(JSON.parse(hd) || {}).length; } catch (e) { n = hd.trim() ? -1 : 0; }
      st.textContent = n > 0 ? n + ' 项' : (n < 0 ? '格式有误' : '未启用');
    }
  }

  /* ---------- Cookie ---------- */
  function refreshCookie() {
    var cur = Store.get('netease_cookie', '') || '';
    var show = q('devCookieShow');
    if (show) show.value = cur;
    var st = q('devCookieState');
    if (st) st.textContent = cur ? '已登录' : '未登录';
    var input = q('devCookieInput');
    if (input && cur && !input.value) input.placeholder = 'MUSIC_U=...（当前已有一份，粘贴新的可覆盖）';
  }

  function bindAll() {
    /* 接口地址 */
    var base = q('devApiBase');
    if (base) base.addEventListener('change', function () {
      var v = base.value.trim().replace(/\/+$/, '');
      if (!v) { toast('地址不能为空'); base.value = API_BASE; return; }
      API_BASE = v;
      API_BASE_NCM = v;
      API_BASE_QQ = v;
      Store.set('api_base', v);
      toast('接口地址已保存');
    });
    var reset = q('devResetApi');
    if (reset) reset.addEventListener('click', function () {
      API_BASE = DEFAULT_API_BASE;
      API_BASE_NCM = DEFAULT_API_BASE;
      API_BASE_QQ = DEFAULT_QQ_API_BASE;
      Store.set('api_base', API_BASE);
      refreshApi();
      toast('已恢复默认接口');
    });

    /* 接口类型 */
    var kindGroup = q('devApiKind');
    if (kindGroup) kindGroup.addEventListener('click', function (e) {
      var b = e.target.closest('.audio-level-btn');
      if (!b) return;
      var k = b.getAttribute('data-kind');
      Store.set('api_kind', k);
      refreshApi();
      toast(k === 'v2' ? '改用 v2 鉴权头' : (k === 'legacy' ? '改用旧版 cookie 传参' : '按地址自动判断'));
    });

    /* 额外请求头 */
    var save = q('devHeadersSave');
    if (save) save.addEventListener('click', function () {
      var ta = q('devHeaders');
      var raw = ta ? ta.value.trim() : '';
      if (!raw) { Store.set('api_headers', ''); refreshApi(); toast('请求头已清空'); return; }
      var obj;
      try { obj = JSON.parse(raw); } catch (e) {
        toast('JSON 格式有误，检查一下引号');
        return;
      }
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) { toast('需要是一个对象'); return; }
      Store.set('api_headers', JSON.stringify(obj));
      refreshApi();
      toast('请求头已保存');
    });
    var clear = q('devHeadersClear');
    if (clear) clear.addEventListener('click', function () {
      Store.set('api_headers', '');
      refreshApi();
      toast('请求头已清空');
    });

    /* Cookie 登录 */
    var cSave = q('devCookieSave');
    if (cSave) cSave.addEventListener('click', function () {
      var input = q('devCookieInput');
      var v = input ? input.value.trim() : '';
      if (!v) { toast('先粘贴 cookie'); return; }
      if (!/MUSIC_U=/.test(v)) { toast('看起来不是网易云 cookie（缺少 MUSIC_U）'); return; }
      userCookie = v;
      Store.set('netease_cookie', v);
      if (typeof isLoggedIn !== 'undefined') isLoggedIn = true;
      if (typeof updateLoginUI === 'function') { try { updateLoginUI(); } catch (e) {} }
      if (typeof resetAccountState === 'function') { try { resetAccountState(); } catch (e) {} }
      if (typeof verifyCookie === 'function') { try { verifyCookie(); } catch (e) {} }
      refreshCookie();
      toast('已使用该 cookie 登录');
    });
    var cClear = q('devCookieClear');
    if (cClear) cClear.addEventListener('click', function () {
      userCookie = '';
      Store.set('netease_cookie', '');
      if (typeof isLoggedIn !== 'undefined') isLoggedIn = false;
      if (typeof updateLoginUI === 'function') { try { updateLoginUI(); } catch (e) {} }
      if (typeof resetAccountState === 'function') { try { resetAccountState(); } catch (e) {} }
      refreshCookie();
      toast('已退出登录');
    });
    var cCopy = q('devCookieCopy');
    if (cCopy) cCopy.addEventListener('click', function () {
      var v = Store.get('netease_cookie', '') || '';
      if (!v) { toast('当前没有 cookie'); return; }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(v).then(function () { toast('已复制'); }, function () { toast('复制失败'); });
      } else {
        var show = q('devCookieShow');
        if (show) { show.select(); document.execCommand('copy'); toast('已复制'); }
      }
    });

    /* 开发者模式开关 */
    var sw = q('devModeSwitch');
    if (sw) sw.addEventListener('change', function () {
      setOn(sw.checked);
      if (!sw.checked) {
        toast('开发者模式已关闭');
        if (typeof closeMySubView === 'function') closeMySubView();
      } else {
        toast('开发者模式已开启');
      }
    });

    var entry = q('myDevEntry');
    if (entry) entry.addEventListener('click', function () {
      if (typeof openMySubView === 'function') openMySubView('dev');
    });
  }

  function refreshAll() {
    syncEntry();
    refreshApi();
    refreshCookie();
  }

  function boot() {
    bindVersionTap();
    bindAll();
    refreshAll();
    /* 关于页每次打开都重新绑一次（DOM 结构不变，这里只是兜底） */
    var sub = q('mySubView');
    if (sub) {
      var ob = new MutationObserver(function () {
        if (sub.classList.contains('on')) { refreshAll(); }
      });
      ob.observe(sub, { attributes: true, attributeFilter: ['class'] });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
