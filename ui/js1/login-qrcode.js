/* ============================================================
   网易云扫码登录
   ============================================================ */

function updateLoginUI() {
  const btn = $('navLoginBtn');
  if (btn) {
    // 已登录不在主页显示"退出登录"，退出入口统一放在"我的"页
    btn.style.display = isLoggedIn ? 'none' : '';
    btn.textContent = '登录';
    btn.classList.remove('primary');
  }
  if (typeof syncLikeBtn === 'function') syncLikeBtn();
}
async function verifyCookie() {
  try {
    const res = await API.fetch(`${API_BASE}/login/status`);
    const data = await res.json();
    if (data.data?.profile?.userId || data.profile?.userId) {
      isLoggedIn = true;
    } else {
      isLoggedIn = false; userCookie = ''; Store.set('netease_cookie', '');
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
  $('loginMask').classList.add('on'); startQrLogin();
});
var loginCloseEl = $('loginClose');
if (loginCloseEl) loginCloseEl.addEventListener('click', () => { $('loginMask').classList.remove('on'); stopQrPolling(); });
var loginMaskEl = $('loginMask');
if (loginMaskEl) loginMaskEl.addEventListener('click', e => { if (e.target === $('loginMask')) { $('loginMask').classList.remove('on'); stopQrPolling(); } });
var qrRefreshBtnEl = $('qrRefreshBtn');
if (qrRefreshBtnEl) qrRefreshBtnEl.addEventListener('click', startQrLogin);
function stopQrPolling() { if (qrTimer) { clearInterval(qrTimer); qrTimer = null; } }

async function startQrLogin() {
  stopQrPolling();
  $('qrStatus').textContent = '正在获取二维码...'; $('qrStatus').className = ''; $('qrRefreshBtn').style.display = 'none';
  $('qrContainer').innerHTML = '<span style="color:#999;font-size:14px;">加载中...</span>';
  try {
    const keyRes = await API.fetch(`${API_BASE}/login/qr/key`);
    const keyData = await keyRes.json();
    if (!keyData.data || !keyData.data.unikey) throw new Error('获取 key 失败');
    qrKey = keyData.data.unikey;
    const createRes = await API.fetch(`${API_BASE}/login/qr/create?key=${qrKey}&qrimg=true`);
    const createData = await createRes.json();
    if (!createData.data || !createData.data.qrimg) throw new Error('生成二维码失败');
    $('qrContainer').innerHTML = `<img src="${createData.data.qrimg}" alt="QR" style="width:100%;height:100%;object-fit:contain;">`;
    $('qrStatus').textContent = '请使用网易云音乐 App 扫码';
    startQrPolling();
  } catch (e) {
    $('qrStatus').textContent = '加载失败，请重试'; $('qrStatus').className = 'error'; $('qrRefreshBtn').style.display = 'inline-flex';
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
        stopQrPolling(); $('qrStatus').textContent = '二维码已过期，请刷新'; $('qrStatus').className = 'error'; $('qrRefreshBtn').style.display = 'inline-flex';
      } else if (code === 801) {
        $('qrStatus').textContent = '等待扫码...';
      } else if (code === 802) {
        $('qrStatus').textContent = '已扫码，请在手机上确认'; $('qrStatus').className = 'success';
      } else if (code === 803) {
        stopQrPolling(); $('qrStatus').textContent = '登录成功！'; $('qrStatus').className = 'success';
        const ck = data.cookie || data.body?.cookie;
        if (ck) {
          userCookie = Array.isArray(ck) ? ck.join('; ') : ck;
          Store.set('netease_cookie', userCookie); isLoggedIn = true;
          if (typeof resetAccountState === 'function') resetAccountState();
          updateLoginUI();
          toast('登录成功');
          setTimeout(() => {
            $('loginMask').classList.remove('on');
            loadHomeContent();
            // 若用户正停留在"我的"页，登录后立即加载账号内容
            if (typeof currentTabIndex !== 'undefined' && currentTabIndex === 3 && typeof loadAccountContent === 'function') loadAccountContent();
          }, 1000);
        }
      }
    } catch(e) {}
  }, 2000);
}
