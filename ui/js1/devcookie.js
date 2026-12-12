/* ============================================================
   彩蛋：关于页连点头像 5 次 → 手动输入脚本路径 → 动态加载
   ------------------------------------------------------------
   用途：把含登录 cookie 的脚本放在服务器上，
   前端不写死任何 cookie 值，由用户手动输入路径按需加载。

   被加载的脚本需要提供 window.NC_COOKIE，格式：
     window.NC_COOKIE = "MUSIC_U=xxx; __csrf=xxx";   // 字符串
     或 window.NC_COOKIE = { MUSIC_U: "xxx", __csrf: "xxx" }; // 对象
   ============================================================ */

(function () {
  var CLICK_NEED = 5;       // 需要连点次数
  var CLICK_WINDOW = 1500;  // 连点时间窗口（毫秒）
  var clicks = 0;
  var lastClickAt = 0;
  var loadSeq = 0;

  function q(id) { return document.getElementById(id); }

  /* ---------- 从 window.NC_COOKIE 中取出 cookie 字符串 ---------- */
  function extractCookie() {
    var raw = window.NC_COOKIE;
    if (!raw) return '';
    if (typeof raw === 'object') {
      var obj = (raw.cookie && typeof raw.cookie === 'object') ? raw.cookie : raw;
      return Object.keys(obj)
        .filter(function (k) { return k && obj[k] != null && String(obj[k]) !== ''; })
        .map(function (k) { return k + '=' + obj[k]; })
        .join('; ');
    }
    return String(raw);
  }

  /* 只保留关键字段，避免脚本里夹带登录无关的噪音 */
  function normalizeCookie(str) {
    var keep = { MUSIC_U: 1, MUSIC_A: 1, __csrf: 1, MUSIC_R_U: 1, MUSIC_SNS: 1 };
    var parts = String(str).split(/;\s*/).map(function (p) { return p.trim(); }).filter(Boolean);
    var picked = parts.filter(function (p) {
      var k = p.split('=')[0];
      return keep[k];
    });
    // 没有可识别字段时原样返回（兼容其他格式）
    return picked.length ? picked.join('; ') : parts.join('; ');
  }

  /* ---------- 应用登录态 ---------- */
  function applyCookie(cookie) {
    userCookie = cookie;
    isLoggedIn = true;
    Store.set('netease_cookie', cookie);
    if (typeof resetAccountState === 'function') resetAccountState();
    if (typeof updateLoginUI === 'function') updateLoginUI();
  }

  /* ---------- 动态加载脚本（可重复加载，带缓存穿透） ---------- */
  function loadScript(path, cb) {
    var clean = String(path || '').trim().replace(/^\.?\//, '');
    if (!clean) { cb(new Error('路径为空')); return; }
    if (!/\.js$/i.test(clean)) { cb(new Error('请输入 .js 文件路径')); return; }

    // 移除上一次加载的同类脚本，保证重新加载能生效
    var old = document.querySelector('script[data-devscript="1"]');
    if (old && old.parentNode) old.parentNode.removeChild(old);

    var seq = ++loadSeq;
    var s = document.createElement('script');
    s.src = clean + (clean.indexOf('?') > -1 ? '&' : '?') + '_t=' + Date.now();
    s.async = false;
    s.setAttribute('data-devscript', '1');
    s.onload = function () {
      if (seq !== loadSeq) return;
      cb(null);
    };
    s.onerror = function () {
      if (seq !== loadSeq) return;
      cb(new Error('加载失败：找不到 ' + clean));
    };
    document.body.appendChild(s);
  }

  /* ---------- 执行：加载 + 解析 + 登录 ---------- */
  function runLoad(path) {
    toast('正在加载 ' + path + ' ...');
    loadScript(path, function (err) {
      if (err) { toast(err.message); return; }
      var cookie = extractCookie();
      if (!cookie) {
        toast('文件已加载，但未找到 NC_COOKIE');
        return;
      }
      cookie = normalizeCookie(cookie);
      applyCookie(cookie);

      // 用 login/status 校验，确认真实有效
      API.fetch(API_BASE + '/login/status')
        .then(function (r) { return r.json(); })
        .then(function (data) {
          var uid = (data && data.data && data.data.profile && data.data.profile.userId) ||
                    (data && data.profile && data.profile.userId);
          if (uid) {
            toast('登录成功');
            if (typeof loadHomeContent === 'function') loadHomeContent();
            if (typeof currentTabIndex !== 'undefined' && currentTabIndex === 3 &&
                typeof loadAccountContent === 'function') loadAccountContent();
          } else {
            isLoggedIn = false;
            userCookie = '';
            Store.set('netease_cookie', '');
            if (typeof updateLoginUI === 'function') updateLoginUI();
            toast('cookie 无效或已过期');
          }
        })
        .catch(function () { toast('已载入 cookie，校验失败请稍后重试'); });
    });
  }

  /* ---------- UI ---------- */
  function openDialog() {
    var mask = q('cookieMask');
    var input = q('cookiePathInput');
    if (!mask) return;
    if (input && !input.value) input.value = '';
    mask.classList.add('on');
    setTimeout(function () { if (input) { input.focus(); input.select(); } }, 50);
  }

  function closeDialog() {
    var mask = q('cookieMask');
    if (mask) mask.classList.remove('on');
  }

  (function bind() {
    var avatar = q('aboutAvatar');
    var input = q('cookiePathInput');
    var confirmBtn = q('cookieConfirm');
    var cancelBtn = q('cookieCancel');
    var mask = q('cookieMask');

    if (avatar) {
      avatar.addEventListener('click', function (e) {
        var now = Date.now();
        if (now - lastClickAt > CLICK_WINDOW) clicks = 0;
        clicks++;
        lastClickAt = now;
        if (clicks >= CLICK_NEED) {
          clicks = 0;
          openDialog();
        }
      });
    }

    if (confirmBtn) {
      confirmBtn.addEventListener('click', function () {
        var p = (input && input.value || '').trim();
        if (!p) { toast('请输入文件路径'); return; }
        closeDialog();
        runLoad(p);
      });
    }
    if (cancelBtn) cancelBtn.addEventListener('click', closeDialog);
    if (mask) mask.addEventListener('click', function (e) { if (e.target === mask) closeDialog(); });
    if (input) {
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); if (confirmBtn) confirmBtn.click(); }
        if (e.key === 'Escape') closeDialog();
      });
    }
  })();

  // 清理旧版本遗留的"上次路径"记录
  try { localStorage.removeItem('yin_devscript_path'); } catch (e) {}
})();
