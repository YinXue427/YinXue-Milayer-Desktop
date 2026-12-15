/* ============================================================
   网易云扫码登录
   ============================================================ */

function updateLoginUI() {
  const lt = $('loginTitle'); if (lt) lt.textContent = isQqSource() ? 'QQ 音乐登录' : '扫码登录网易云';
  const sbl = $('sbLoginBtn'); if (sbl) sbl.textContent = isQqSource() ? '去设置粘贴 Cookie' : '登录网易云';
  const btn = $('navLoginBtn');
  if (btn) {
    // 已登录不在主页显示"退出登录"，退出入口统一放在"我的"页
    btn.style.display = isLoggedIn ? 'none' : '';
    btn.textContent = '登录';
    btn.classList.remove('primary');
  }
  var agt = $('accountGuestTitle'), agd = $('accountGuestDesc');
  if (agt) agt.textContent = isQqSource() ? '连接 QQ 音乐' : '登录网易云音乐';
  if (agd) agd.textContent = isQqSource()
    ? '在设置 → 音质里粘贴 Cookie，同步歌单、喜欢的歌曲和播放权限'
    : '登录后同步你的歌单、我喜欢的音乐、每日推荐与私人雷达';
  var rld = $('radioLoginDesc'), rlb = $('radioLoginBtn');
  if (rld) rld.textContent = isQqSource()
    ? '要读到你喜欢的歌和更高音质，先在设置里粘贴 QQ 音乐 Cookie。榜单和搜索不受影响。'
    : '要读到你喜欢的歌、每日推荐和私人雷达，得先连上网易云账号。榜单部分登录后才一起混进来。';
  if (rlb) rlb.textContent = isQqSource() ? '去设置粘贴 Cookie' : '登录网易云';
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
  if (musicSource === 'qq') {
    toast('QQ 音源请在「设置 → 音质」里粘贴 Cookie');
    return;
  }
  $('loginMask').classList.add('on'); startQrLogin();
});
var loginCloseEl = $('loginClose');
if (loginCloseEl) loginCloseEl.addEventListener('click', () => { var lm = document.getElementById('loginMask'); if (lm) lm.classList.remove('on'); stopQrPolling(); });
var loginMaskEl = $('loginMask');
if (loginMaskEl) loginMaskEl.addEventListener('click', e => { if (e.target === $('loginMask')) { $('loginMask').classList.remove('on'); stopQrPolling(); } });
var qrRefreshBtnEl = qrEl('.qr-refresh','qrRefreshBtn');
if (qrRefreshBtnEl) qrRefreshBtnEl.addEventListener('click', function () { startQrLogin(); });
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
  if (musicSource === 'qq') {
    toast('QQ 音源请在「设置 → 音质」里粘贴 Cookie');
    return;
  }
  qrScope = scope || null;
  stopQrPolling();
  qrEl('.qr-status','qrStatus').textContent = '正在获取二维码...'; qrEl('.qr-status','qrStatus').className = ''; qrEl('.qr-refresh','qrRefreshBtn').style.display = 'none';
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
    qrEl('.qr-status','qrStatus').textContent = '加载失败，请重试'; qrEl('.qr-status','qrStatus').className = 'error'; qrEl('.qr-refresh','qrRefreshBtn').style.display = 'inline-flex';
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
        stopQrPolling(); qrEl('.qr-status','qrStatus').textContent = '二维码已过期，请刷新'; qrEl('.qr-status','qrStatus').className = 'error'; qrEl('.qr-refresh','qrRefreshBtn').style.display = 'inline-flex';
      } else if (code === 801) {
        qrEl('.qr-status','qrStatus').textContent = '等待扫码...';
      } else if (code === 802) {
        qrEl('.qr-status','qrStatus').textContent = '已扫码，请在手机上确认'; qrEl('.qr-status','qrStatus').className = 'success';
      } else if (code === 803) {
        stopQrPolling(); qrEl('.qr-status','qrStatus').textContent = '登录成功！'; qrEl('.qr-status','qrStatus').className = 'success';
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
