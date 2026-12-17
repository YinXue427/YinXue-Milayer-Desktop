/* ============================================================
   扫码登录：网易云音乐 / QQ 音乐
   ============================================================ */

var LOGIN_BRAND_LOGOS = {
  qqmusic: 'img/brand-qqmusic.png',
  netease: 'img/brand-netease.png'
};
var loginTargetSource = '';
function currentLoginSource() {
  if (loginTargetSource === 'qq' || loginTargetSource === 'netease') return loginTargetSource;
  return (typeof musicSource !== 'undefined' && musicSource === 'qq') ? 'qq' : 'netease';
}
function setLoginBrand(platform) {
  var key = platform === 'netease' ? 'netease' : 'qqmusic';
  var icon = $('loginBrandIcon');
  if (icon) { icon.src = LOGIN_BRAND_LOGOS[key]; icon.alt = ''; }
  var text = $('loginBrand');
  if (text) text.textContent = key === 'netease' ? '网易云音乐' : 'QQ 音乐';
}

function updateLoginUI() {
  const qq = isQqSource();                 // 页面/当前音源展示
  const modalQq = currentLoginSource() === 'qq'; // 登录弹窗目标平台（可从任一账号卡片打开）
  const lm = $('loginMask');
  const nextBrand = modalQq ? 'qq' : 'netease';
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
  const lt = $('loginTitle'); if (lt) lt.textContent = modalQq ? '登录 QQ 音乐' : '登录网易云音乐';
  const ls = $('loginSub'); if (ls) ls.textContent = modalQq ? '扫码同步歌单、喜欢和每日推荐' : '登录后同步你的音乐资料';
  setLoginBrand(modalQq ? 'qqmusic' : 'netease');
  const sbl = $('sbLoginBtn'); if (sbl) sbl.textContent = qq ? '登录 QQ 音乐' : '登录网易云';
  const gb = $('sbGuestBrand'); if (gb) gb.src = qq ? LOGIN_BRAND_LOGOS.qqmusic : LOGIN_BRAND_LOGOS.netease;
  const btn = $('navLoginBtn');
  if (btn) {
    // 已登录不在主页显示"退出登录"，退出入口统一放在"我的"页
    btn.style.display = isLoggedIn ? 'none' : '';
    btn.textContent = '登录';
    btn.classList.remove('primary');
  }
  var rld = $('radioLoginDesc'), rlb = $('radioLoginBtn');
  if (rld) rld.textContent = qq
    ? '扫码登录后，同步喜欢的歌、每日推荐和更高音质。榜单和搜索不受影响。'
    : '要读到你喜欢的歌、每日推荐和私人雷达，得先连上网易云账号。榜单部分登录后才一起混进来。';
  if (rlb) rlb.textContent = qq ? '登录 QQ 音乐' : '登录网易云音乐';
  if (typeof syncLikeBtn === 'function') syncLikeBtn();
}

/* 统一入口：打开指定平台的登录弹窗（不改当前音源） */
function openLoginFor(source) {
  loginTargetSource = source === 'qq' ? 'qq' : 'netease';
  updateLoginUI();
  var lm = $('loginMask');
  if (lm) lm.classList.add('on');
  startQrLogin();
}

function closeLoginModal() {
  var lm = $('loginMask');
  if (lm) lm.classList.remove('on');
  stopQrPolling();
  if (typeof stopQqPolling === 'function') stopQqPolling();
  loginTargetSource = '';
  updateLoginUI();
}

/* 登录成功：写入对应平台 Cookie；只有登录当前音源才切换全局登录态 */
function handleSourceLoginSuccess(src, cookie) {
  src = src === 'qq' ? 'qq' : 'netease';
  var ck = Array.isArray(cookie) ? cookie.join('; ') : (cookie || '');
  if (!ck) return;
  try { Store.set(src === 'qq' ? 'qq_cookie' : 'netease_cookie', ck); } catch (e) {}
  if (typeof invalidateAccountProfile === 'function') invalidateAccountProfile(src);
  var isActive = src === musicSource;
  if (isActive) {
    userCookie = ck;
    isLoggedIn = true;
    if (typeof resetAccountState === 'function') resetAccountState();
  }
  updateLoginUI();
  if (isActive) {
    if (typeof loadHomeContent === 'function') loadHomeContent();
    if (typeof renderHomeQuick === 'function') renderHomeQuick();
    if (typeof refreshSidebar === 'function') refreshSidebar(null);
  }
  if (typeof loadAccountProfiles === 'function') loadAccountProfiles(true);
  toast(isActive ? '登录成功' : accountPlatformName(src) + '登录成功');
  setTimeout(function () {
    var lm = document.getElementById('loginMask');
    if (lm) lm.classList.remove('on');
    loginTargetSource = '';
    updateLoginUI();
    if (typeof currentTabIndex !== 'undefined' && currentTabIndex === 3 && typeof loadAccountContent === 'function') loadAccountContent();
  }, 900);
}
async function verifyCookie() {
  try {
    const res = await API.fetch(`${API_BASE}/login/status`);
    const data = await res.json();
    const p = (data.data && data.data.profile) || (data && data.profile) || null;
    if (p && p.userId) {
      isLoggedIn = true;
      if (typeof setAccountProfile === 'function') setAccountProfile(musicSource, p);
      if (typeof loadHomeContent === 'function') loadHomeContent();
    } else {
      isLoggedIn = false; userCookie = ''; Store.set(musicSource === 'qq' ? 'qq_cookie' : 'netease_cookie', '');
      if (typeof invalidateAccountProfile === 'function') invalidateAccountProfile(musicSource);
      if (typeof renderAccountCards === 'function') renderAccountCards();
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
  openLoginFor(musicSource);
});
var loginCloseEl = $('loginClose');
if (loginCloseEl) loginCloseEl.addEventListener('click', closeLoginModal);
var loginMaskEl = $('loginMask');
if (loginMaskEl) loginMaskEl.addEventListener('click', e => { if (e.target === $('loginMask')) closeLoginModal(); });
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
  var targetSrc = scope ? musicSource : currentLoginSource();
  if (targetSrc !== 'qq' && ncmLoginMode === 'phone') {
    ncmLoginMode = 'qr';
    var modal = document.querySelector('.qq-login'); if (modal) modal.classList.remove('qq-login--phone');
    document.querySelectorAll('.qq-mode-list-ncm .qq-mode').forEach(function (b) {
      var on = b.dataset.ncmMode === 'qr';
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }
  if (targetSrc === 'qq') {
    startQqQrLogin(qrScope);
    return;
  }
  stopQrPolling();
  qrEl('.qr-status','qrStatus').textContent = '正在获取二维码...'; qrEl('.qr-status','qrStatus').className = 'qr-status'; qrEl('.qr-refresh','qrRefreshBtn').style.display = 'none';
  qrEl('.qr-img','qrContainer').innerHTML = '<span style="color:#999;font-size:14px;">加载中...</span>';
  try {
    const keyRes = await API.fetchFor('netease', '/login/qr/key');
    const keyData = await keyRes.json();
    if (!keyData.data || !keyData.data.unikey) throw new Error('获取 key 失败');
    qrKey = keyData.data.unikey;
    const createRes = await API.fetchFor('netease', '/login/qr/create?key=' + encodeURIComponent(qrKey) + '&qrimg=true');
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
      const res = await API.fetchFor('netease', '/login/qr/check?key=' + encodeURIComponent(qrKey));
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
        if (ck) handleSourceLoginSuccess('netease', ck);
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
    const res = await API.fetchFor('qq', '/login/qr/create?channel=' + encodeURIComponent(qqLoginMode));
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
      const res = await API.fetchFor('qq', '/login/qr/check?key=' + encodeURIComponent(qqQrKey));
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
        if (ck) handleSourceLoginSuccess('qq', ck);
      }
    } catch (e) {}
  }, 1600);
}

document.querySelectorAll('.qq-mode-list-qq .qq-mode').forEach(function (b) {
  b.addEventListener('click', function () {
    setQqMode(b.dataset.mode);
    if (currentLoginSource() === 'qq') startQqQrLogin(qrScope);
  });
});

document.querySelectorAll('.qq-mode-list-ncm .qq-mode').forEach(function (b) {
  b.addEventListener('click', function () {
    if (currentLoginSource() !== 'qq') setNcmMode(b.dataset.ncmMode);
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
    const res = await API.fetchFor('netease', '/login/cellphone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: phone, password: password, countrycode: '86' })
    });
    const data = await res.json();
    const ck = data.cookie || (data.body && data.body.cookie) || (data.data && data.data.cookie);
    if (!ck) {
      fail(data.message || data.msg || (data.body && data.body.message) || '手机号或密码不正确');
    } else {
      handleSourceLoginSuccess('netease', ck);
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
