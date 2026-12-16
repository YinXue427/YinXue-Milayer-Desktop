/* ============================================================
   扫码登录：网易云音乐 / QQ 音乐
   ============================================================ */

var LOGIN_BRAND_LOGOS = {
  qqmusic: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="#31c27c"/><path d="M9 18V6.8c0-.5.3-.9.8-1l8-1.7c.6-.1 1.2.3 1.2 1v11.1a3.1 3.1 0 1 1-1.6-2.7V7.1L10.6 8.3v8.9A3.1 3.1 0 1 1 9 14.5V18Z" fill="#fff"/></svg>',
  qq: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="#12B7F5"/><ellipse cx="12" cy="14" rx="5.4" ry="6" fill="#fff"/><circle cx="12" cy="7.7" r="4" fill="#fff"/><ellipse cx="10.4" cy="7.5" rx=".68" ry=".95" fill="#17171a"/><ellipse cx="13.6" cy="7.5" rx=".68" ry=".95" fill="#17171a"/><path d="M10.9 9.1h2.2c.32 0 .5.34.32.6l-.8 1.03c-.32.42-.92.42-1.24 0l-.8-1.03c-.18-.26 0-.6.32-.6Z" fill="#F7A600"/><path d="M7.2 11.6c1.2.8 3 .45 4.8.45s3.6.35 4.8-.45" fill="none" stroke="#E5484D" stroke-width="1.35" stroke-linecap="round"/></svg>',
  wechat: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="#07C160"/><path d="M10.2 5.6c-3.4 0-6.1 2.2-6.1 4.9 0 1.5.86 2.85 2.2 3.73l-.56 1.9 2.15-1.08c.72.2 1.5.32 2.31.32.27 0 .54-.015.8-.04-.2-.55-.3-1.14-.3-1.76 0-2.5 2.5-4.5 5.6-4.5.17 0 .34 0 .5.02-.74-1.9-3.04-3.24-5.8-3.24Z" fill="#fff"/><circle cx="8.1" cy="9.2" r=".72" fill="#07C160"/><circle cx="12.3" cy="9.2" r=".72" fill="#07C160"/><path d="M19.8 14.7c0-2.1-2.2-3.8-4.9-3.8s-4.9 1.7-4.9 3.8 2.2 3.8 4.9 3.8c.64 0 1.25-.09 1.82-.26l1.75.9-.45-1.58c1.1-.7 1.78-1.77 1.78-2.86Z" fill="#fff"/><circle cx="13.5" cy="14.5" r=".6" fill="#07C160"/><circle cx="17.1" cy="14.5" r=".6" fill="#07C160"/></svg>',
  netease: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="#e13a3a"/><path d="M9.6 18V6.9c0-.5.3-.9.8-1l7.3-1.55c.6-.13 1.2.3 1.2 1V15.2a2.9 2.9 0 1 1-1.6-2.5V7.2l-6 1.3v8.2A2.9 2.9 0 1 1 9.6 14.5V18Z" fill="#fff"/></svg>'
};
function setLoginBrand(platform) {
  var key = LOGIN_BRAND_LOGOS[platform] ? platform : 'qqmusic';
  var icon = $('loginBrandIcon');
  if (icon) icon.innerHTML = LOGIN_BRAND_LOGOS[key];
  var text = $('loginBrand');
  if (text) text.textContent = key === 'netease' ? '网易云音乐' : key === 'qqmusic' ? 'QQ 音乐' : key === 'qq' ? 'QQ' : '微信';
}

function updateLoginUI() {
  const qq = isQqSource();
  const lm = $('loginMask');
  const nextBrand = qq ? 'qq' : 'netease';
  const brandChanged = !lm || lm.dataset.brand !== nextBrand;
  const closed = !lm || !lm.classList.contains('on');
  if (lm) lm.dataset.brand = nextBrand;
  if (brandChanged || closed) {
    var modal = document.querySelector('.qq-login');
    if (modal) modal.classList.remove('qq-login--phone');
    ncmLoginMode = 'qr';
    document.querySelectorAll('.qq-mode-list-ncm .qq-mode').forEach(function (b) {
      var on = b.dataset.ncmMode === 'qr';
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }
  const lt = $('loginTitle'); if (lt) lt.textContent = qq ? '登录 QQ 音乐' : '登录网易云音乐';
  const ls = $('loginSub'); if (ls) ls.textContent = qq ? '扫码同步歌单、喜欢和每日推荐' : '登录后同步你的音乐资料';
  setLoginBrand(qq ? (qqLoginMode === 'qq' ? 'qq' : qqLoginMode === 'wx' ? 'wechat' : 'qqmusic') : 'netease');
  const sbl = $('sbLoginBtn'); if (sbl) sbl.textContent = qq ? '登录 QQ 音乐' : '登录网易云音乐';
  const btn = $('navLoginBtn');
  if (btn) {
    // 已登录不在主页显示"退出登录"，退出入口统一放在"我的"页
    btn.style.display = isLoggedIn ? 'none' : '';
    btn.textContent = '登录';
    btn.classList.remove('primary');
  }
  var agt = $('accountGuestTitle'), agd = $('accountGuestDesc');
  if (agt) agt.textContent = qq ? '连接 QQ 音乐' : '登录网易云音乐';
  if (agd) agd.textContent = qq
    ? '扫码登录，同步歌单、喜欢的歌曲和每日推荐'
    : '登录后同步你的歌单、我喜欢的音乐、每日推荐与私人雷达';
  var rld = $('radioLoginDesc'), rlb = $('radioLoginBtn');
  if (rld) rld.textContent = qq
    ? '扫码登录后，同步喜欢的歌、每日推荐和更高音质。榜单和搜索不受影响。'
    : '要读到你喜欢的歌、每日推荐和私人雷达，得先连上网易云账号。榜单部分登录后才一起混进来。';
  if (rlb) rlb.textContent = qq ? '登录 QQ 音乐' : '登录网易云音乐';
  if (typeof syncLikeBtn === 'function') syncLikeBtn();
}
async function verifyCookie() {
  try {
    const res = await API.fetch(`${API_BASE}/login/status`);
    const data = await res.json();
    if (data.data?.profile?.userId || data.profile?.userId) {
      isLoggedIn = true;
    } else {
      isLoggedIn = false; userCookie = ''; Store.set(musicSource === 'qq' ? 'qq_cookie' : 'netease_cookie', '');
    }
  } catch(e) { isLoggedIn = false; }
  updateLoginUI();
  if (typeof renderHomeQuick === 'function') renderHomeQuick();

  // 启动即加载用户数据（歌单、关注歌手、收藏、侧边栏账号）
  if (isLoggedIn) {
    accountNeedsReload = true;
    if (typeof loadAccountContent === 'function') loadAccountContent();
  } else {
    if (typeof renderAccountFavArtists === 'function') renderAccountFavArtists();
    if (typeof renderAccountFavPlaylists === 'function') renderAccountFavPlaylists();
    if (typeof refreshSidebar === 'function') refreshSidebar(null);
  }
}
var navLoginBtnEl = $('navLoginBtn');
if (navLoginBtnEl) navLoginBtnEl.addEventListener('click', () => {
  $('loginMask').classList.add('on');
  startQrLogin();
});
var loginCloseEl = $('loginClose');
if (loginCloseEl) loginCloseEl.addEventListener('click', () => { var lm = document.getElementById('loginMask'); if (lm) lm.classList.remove('on'); stopQrPolling(); stopQqPolling(); });
var loginMaskEl = $('loginMask');
if (loginMaskEl) loginMaskEl.addEventListener('click', e => { if (e.target === $('loginMask')) { $('loginMask').classList.remove('on'); stopQrPolling(); stopQqPolling(); } });
var qrRefreshBtnEl = qrEl('.qr-refresh','qrRefreshBtn');
if (qrRefreshBtnEl) qrRefreshBtnEl.addEventListener('click', function () { startQrLogin(qrScope); });
function stopQrPolling() { if (qrTimer) { clearInterval(qrTimer); qrTimer = null; } }


/* 引导里的二维码和登录弹窗不是同一份 DOM：允许传入容器，找不到再退回原 id */
var qrScope = null;
function qrEl(cls, id) {
  if (qrScope && qrScope.querySelector) {
    var n = qrScope.querySelector(cls);
    if (n) return n;
  }
  return document.getElementById(id);
}

async function startQrLogin(scope) {
  qrScope = scope || null;
  if (musicSource !== 'qq' && ncmLoginMode === 'phone') {
    ncmLoginMode = 'qr';
    var modal = document.querySelector('.qq-login'); if (modal) modal.classList.remove('qq-login--phone');
    document.querySelectorAll('.qq-mode-list-ncm .qq-mode').forEach(function (b) {
      var on = b.dataset.ncmMode === 'qr';
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }
  if (musicSource === 'qq') {
    startQqQrLogin(qrScope);
    return;
  }
  stopQrPolling();
  qrEl('.qr-status','qrStatus').textContent = '正在获取二维码...'; qrEl('.qr-status','qrStatus').className = 'qr-status'; qrEl('.qr-refresh','qrRefreshBtn').style.display = 'none';
  qrEl('.qr-img','qrContainer').innerHTML = '<span style="color:#999;font-size:14px;">加载中...</span>';
  try {
    const keyRes = await API.fetch(`${API_BASE}/login/qr/key`);
    const keyData = await keyRes.json();
    if (!keyData.data || !keyData.data.unikey) throw new Error('获取 key 失败');
    qrKey = keyData.data.unikey;
    const createRes = await API.fetch(`${API_BASE}/login/qr/create?key=${qrKey}&qrimg=true`);
    const createData = await createRes.json();
    if (!createData.data || !createData.data.qrimg) throw new Error('生成二维码失败');
    qrEl('.qr-img','qrContainer').innerHTML = `<img src="${createData.data.qrimg}" alt="QR" style="width:100%;height:100%;object-fit:contain;">`;
    qrEl('.qr-status','qrStatus').textContent = '请使用网易云音乐 App 扫码';
    startQrPolling();
  } catch (e) {
    qrEl('.qr-status','qrStatus').textContent = '加载失败，请重试'; qrEl('.qr-status','qrStatus').className = 'qr-status error'; qrEl('.qr-refresh','qrRefreshBtn').style.display = 'inline-flex';
  }
}

function startQrPolling() {
  stopQrPolling();
  qrTimer = setInterval(async () => {
    if (!qrKey) return;
    try {
      const res = await API.fetch(`${API_BASE}/login/qr/check?key=${qrKey}`);
      const data = await res.json();
      const code = data.code || data.body?.code;
      if (code === 800) {
        stopQrPolling(); qrEl('.qr-status','qrStatus').textContent = '二维码已过期，请刷新'; qrEl('.qr-status','qrStatus').className = 'qr-status error'; qrEl('.qr-refresh','qrRefreshBtn').style.display = 'inline-flex';
      } else if (code === 801) {
        qrEl('.qr-status','qrStatus').textContent = '等待扫码...';
      } else if (code === 802) {
        qrEl('.qr-status','qrStatus').textContent = '已扫码，请在手机上确认'; qrEl('.qr-status','qrStatus').className = 'qr-status success';
      } else if (code === 803) {
        stopQrPolling(); qrEl('.qr-status','qrStatus').textContent = '登录成功！'; qrEl('.qr-status','qrStatus').className = 'qr-status success';
        const ck = data.cookie || data.body?.cookie;
        if (ck) {
          userCookie = Array.isArray(ck) ? ck.join('; ') : ck;
          Store.set('netease_cookie', userCookie); isLoggedIn = true;
          if (typeof resetAccountState === 'function') resetAccountState();
          updateLoginUI();
          toast('登录成功');
          setTimeout(() => {
            var lm2 = document.getElementById('loginMask'); if (lm2) lm2.classList.remove('on');
            loadHomeContent();
            // 若用户正停留在"我的"页，登录后立即加载账号内容
            if (typeof currentTabIndex !== 'undefined' && currentTabIndex === 3 && typeof loadAccountContent === 'function') loadAccountContent();
          }, 1000);
        }
      }
    } catch(e) {}
  }, 2000);
}


/* ============================================================
   QQ 音乐扫码登录
   ============================================================ */

var qqQrKey = '';
var qqQrTimer = null;
var qqLoginMode = 'app';
var ncmLoginMode = 'qr';
var QQ_MODE_COPY = {
  app: { sub: '扫码同步歌单、喜欢和每日推荐', status: '打开 QQ 音乐 App 扫一扫' },
  qq: { sub: '扫码同步歌单、喜欢和每日推荐', status: '打开手机 QQ 扫一扫' },
  wx: { sub: '扫码同步歌单、喜欢和每日推荐', status: '打开微信扫一扫' }
};

function stopQqPolling() {
  if (qqQrTimer) { clearInterval(qqQrTimer); qqQrTimer = null; }
}

function qqLoginEl(cls, id) {
  if (qrScope && qrScope.querySelector) {
    var n = qrScope.querySelector(cls);
    if (n) return n;
  }
  return document.getElementById(id);
}

function setQqMode(mode) {
  qqLoginMode = QQ_MODE_COPY[mode] ? mode : 'app';
  var copy = QQ_MODE_COPY[qqLoginMode];
  if (typeof musicSource !== 'undefined' && musicSource === 'qq') {
    setLoginBrand(qqLoginMode === 'qq' ? 'qq' : qqLoginMode === 'wx' ? 'wechat' : 'qqmusic');
  }
  var sub = $('loginSub'); if (sub) sub.textContent = copy.sub;
  document.querySelectorAll('.qq-mode-list-qq .qq-mode').forEach(function (b) {
    var on = b.dataset.mode === qqLoginMode;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  if (!qqQrKey) return;
  var st = qqLoginEl('.qr-status', 'qrStatus');
  if (st && st.textContent.indexOf('扫码') >= 0) st.textContent = copy.status;
}

function setQqStatus(text, state) {
  var st = qqLoginEl('.qr-status', 'qrStatus');
  if (st) st.textContent = text;
  var row = qqLoginEl('.qq-login-status', 'qrStatusRow');
  if (row) {
    row.className = 'qq-login-status' + (state ? ' ' + state : '');
  }
  var rf = qqLoginEl('.qr-refresh', 'qrRefreshBtn');
  if (rf) rf.style.display = state === 'error' ? 'inline-flex' : 'none';
  var box = qqLoginEl('.qr-img', 'qrContainer');
  if (box) box.style.opacity = state === 'error' ? '.4' : '1';
}

async function startQqQrLogin(scope) {
  qrScope = scope || null;
  stopQrPolling();
  stopQqPolling();
  qqQrKey = '';
  var copy = QQ_MODE_COPY[qqLoginMode] || QQ_MODE_COPY.app;
  setQqStatus('正在获取二维码…', '');
  var box = qqLoginEl('.qr-img', 'qrContainer');
  if (box) box.innerHTML = '<span class="qq-qr-loading">正在获取二维码</span>';
  try {
    const res = await API.fetch(`${API_BASE}/login/qr/create?channel=${encodeURIComponent(qqLoginMode)}`);
    const data = await res.json();
    if (!data.data || !data.data.qrimg || !data.data.key) throw new Error('生成二维码失败');
    qqQrKey = data.data.key;
    if (box) box.innerHTML = `<img src="${data.data.qrimg}" alt="QQ 音乐登录二维码">`;
    setQqStatus(copy.status, '');
    startQqPolling();
  } catch (e) {
    if (box) box.innerHTML = '<span class="qq-qr-error">二维码未加载</span>';
    setQqStatus('二维码加载失败，请重试', 'error');
  }
}

function startQqPolling() {
  stopQqPolling();
  qqQrTimer = setInterval(async () => {
    if (!qqQrKey) return;
    try {
      const res = await API.fetch(`${API_BASE}/login/qr/check?key=${qqQrKey}`);
      const data = await res.json();
      const code = data.code;
      if (code === 800) {
        stopQqPolling();
        setQqStatus('二维码已过期，请刷新', 'error');
      } else if (code === 801) {
        setQqStatus(QQ_MODE_COPY[qqLoginMode].status, '');
      } else if (code === 802) {
        const nick = data.data && data.data.nickname ? data.data.nickname : '';
        setQqStatus(nick ? `${nick}，请在手机上确认` : '已扫码，请在手机上确认', 'scanned');
      } else if (code === 804) {
        stopQqPolling();
        setQqStatus('已取消登录', 'error');
      } else if (code === 803) {
        stopQqPolling();
        setQqStatus('登录成功', 'success');
        const ck = data.cookie || (data.data && data.data.cookie);
        if (ck) {
          userCookie = Array.isArray(ck) ? ck.join('; ') : ck;
          Store.set('qq_cookie', userCookie);
          isLoggedIn = true;
          if (typeof resetAccountState === 'function') resetAccountState();
          updateLoginUI();
          toast('登录成功');
          setTimeout(() => {
            var lm = document.getElementById('loginMask'); if (lm) lm.classList.remove('on');
            if (typeof loadHomeContent === 'function') loadHomeContent();
            if (typeof currentTabIndex !== 'undefined' && currentTabIndex === 3 && typeof loadAccountContent === 'function') loadAccountContent();
          }, 900);
        }
      }
    } catch (e) {}
  }, 1600);
}

document.querySelectorAll('.qq-mode-list-qq .qq-mode').forEach(function (b) {
  b.addEventListener('click', function () {
    setQqMode(b.dataset.mode);
    if (musicSource === 'qq') startQqQrLogin(qrScope);
  });
});

document.querySelectorAll('.qq-mode-list-ncm .qq-mode').forEach(function (b) {
  b.addEventListener('click', function () {
    if (musicSource !== 'qq') setNcmMode(b.dataset.ncmMode);
  });
});

function setNcmMode(mode) {
  ncmLoginMode = mode === 'phone' ? 'phone' : 'qr';
  document.querySelectorAll('.qq-mode-list-ncm .qq-mode').forEach(function (b) {
    var on = b.dataset.ncmMode === ncmLoginMode;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  var modal = document.querySelector('.qq-login'); if (modal) modal.classList.toggle('qq-login--phone', ncmLoginMode === 'phone');
  var err = $('ncmPhoneError'); if (err) err.textContent = '';
  if (ncmLoginMode === 'phone') {
    stopQrPolling();
    var phoneInput = $('ncmPhone');
    if (phoneInput) setTimeout(function () { phoneInput.focus(); }, 60);
  } else {
    startQrLogin(qrScope);
  }
}

async function submitNcmPhone(e) {
  e.preventDefault();
  var phone = ($('ncmPhone') && $('ncmPhone').value || '').trim();
  var password = $('ncmPassword') && $('ncmPassword').value || '';
  var err = $('ncmPhoneError');
  var btn = $('ncmPhoneSubmit');
  function fail(msg) { if (err) err.textContent = msg; }
  if (err) err.textContent = '';
  if (!/^\d{6,14}$/.test(phone)) return fail('请输入正确的手机号');
  if (!password) return fail('请输入密码');
  if (btn) { btn.disabled = true; btn.textContent = '登录中…'; }
  try {
    const res = await API.fetch(`${API_BASE}/login/cellphone`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: phone, password: password, countrycode: '86' })
    });
    const data = await res.json();
    const ck = data.cookie || (data.body && data.body.cookie) || (data.data && data.data.cookie);
    if (!ck) {
      fail(data.message || data.msg || (data.body && data.body.message) || '手机号或密码不正确');
    } else {
      userCookie = Array.isArray(ck) ? ck.join('; ') : ck;
      Store.set('netease_cookie', userCookie);
      isLoggedIn = true;
      if (typeof resetAccountState === 'function') resetAccountState();
      updateLoginUI();
      toast('登录成功');
      setTimeout(function () {
        var lm = document.getElementById('loginMask'); if (lm) lm.classList.remove('on');
        if (typeof loadHomeContent === 'function') loadHomeContent();
        if (typeof currentTabIndex !== 'undefined' && currentTabIndex === 3 && typeof loadAccountContent === 'function') loadAccountContent();
      }, 900);
    }
  } catch (err2) {
    fail('登录失败，请稍后重试');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '登录'; }
  }
}

var ncmPhoneForm = $('ncmPhoneForm');
if (ncmPhoneForm) ncmPhoneForm.addEventListener('submit', submitNcmPhone);

setQqMode('app');
