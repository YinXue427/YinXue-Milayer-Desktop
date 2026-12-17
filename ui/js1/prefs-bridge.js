/* ============================================================
   设置窗口 → 主窗口：把改动应用到正在运行的界面
   设置窗口只写 localStorage + 发一条事件，真正的落地都在这里做，
   避免两个窗口各自维护一套播放器状态。
   ============================================================ */
(function () {
  var T = window.__TAURI__ || null;
  if (!T || !T.event || !T.event.listen) return;

  function set(key, val) { try { Store.set(key, val); } catch (e) {} }

  function applyMusicSource(value) {
    var want = value === 'qq' ? 'qq' : 'netease';
    if (want === musicSource) {
      if (typeof renderAccountCards === 'function') renderAccountCards();
      return;
    }
    set('music_source', want);
    musicSource = want;
    userCookie = Store.get(musicSource === 'qq' ? 'qq_cookie' : 'netease_cookie', '') || '';
    likedNids = new Set(Store.get('liked_nids', []) || []);
    if (typeof resetAccountState === 'function') resetAccountState();
    if (typeof songs !== 'undefined') songs.forEach(function (s) {
      if (isOnlineSource(s.source)) { s.url = null; s.loading = false; s.level = null; }
    });
    try { applyApiBaseForSource(musicSource); } catch (e) {}
    API.setSource(musicSource).then(function () {
      if (userCookie) {
        verifyCookie();
      } else {
        isLoggedIn = false;
        if (typeof updateLoginUI === 'function') updateLoginUI();
        if (typeof renderAccountFavArtists === 'function') renderAccountFavArtists();
        if (typeof renderAccountFavPlaylists === 'function') renderAccountFavPlaylists();
        if (typeof refreshSidebar === 'function') refreshSidebar(null);
        if (typeof loadAccountContent === 'function') loadAccountContent();
      }
      if (typeof renderAccountCards === 'function') renderAccountCards();
      if (typeof loadHomeContent === 'function') loadHomeContent();
      toast(musicSource === 'qq' ? '已切换到 QQ 音乐' : '已切换到网易云音乐');
    }).catch(function (e) {
      toast('切换失败：' + (e.message || '当前接口不支持音源切换'));
    });
  }
  window.MilayerApplyMusicSource = applyMusicSource;

  T.event.listen('milayer://setting-changed', function (ev) {
    var p = (ev && ev.payload) || {};
    var key = p.key, value = p.value;
    try {
      switch (key) {
        case 'accent':
          document.documentElement.style.setProperty('--accent', value);
          set('accent', value);
          break;
        case 'blur':
          document.documentElement.style.setProperty('--bg-blur', value + 'px');
          set('blur', value);
          {
            var sb = document.getElementById('sliderBlur'), vb = document.getElementById('valBlur');
            if (sb) sb.value = value;
            if (vb) vb.textContent = value + 'px';
          }
          break;
        case 'dark':
          document.documentElement.style.setProperty('--bg-dark', (value / 100).toFixed(2));
          set('dark', value);
          {
            var sd = document.getElementById('sliderDark'), vd = document.getElementById('valDark');
            if (sd) sd.value = value;
            if (vd) vd.textContent = value + '%';
          }
          break;
        case 'toggle3D':
          document.body.classList.toggle('no-3d', !value);
          set('toggle3D', value);
          { var t3 = document.getElementById('toggle3D'); if (t3) t3.checked = !!value; }
          break;
        case 'enableYrcChar':
          window.enableYrcChar = !!value;
          set('enableYrcChar', !!value);
          { var ty = document.getElementById('toggleYrcChar'); if (ty) ty.checked = !!value; }
          if (typeof renderLyrics === 'function') { try { renderLyrics(); } catch (e) {} }
          break;
        case 'ui_scale':
          if (typeof applyUiScale === 'function') applyUiScale(value, true);
          break;
        case 'bg_mode':
          if (typeof bgMode !== 'undefined') bgMode = value;
          set('bg_mode', value);
          if (typeof updateBgModeUI === 'function') updateBgModeUI(value);
          if (typeof toggleCustomBgUI === 'function') toggleCustomBgUI(value);
          if (typeof updateGlobalBg === 'function') {
            var s = (typeof cur !== 'undefined' && cur >= 0 && songs[cur]) ? songs[cur] : null;
            updateGlobalBg(s ? s.cover : null);
          }
          break;
        case 'custom_bg':
          if (typeof customBgUrl !== 'undefined') customBgUrl = value;
          try { set('custom_bg', value); } catch (e) {}
          if (typeof bgMode !== 'undefined' && bgMode === 'custom' && typeof updateGlobalBg === 'function') {
            var s2 = (typeof cur !== 'undefined' && cur >= 0 && songs[cur]) ? songs[cur] : null;
            updateGlobalBg(s2 ? s2.cover : null);
          }
          break;
        case 'audio_level':
          if (typeof audioLevel !== 'undefined') audioLevel = value;
          set('audio_level', value);
          if (typeof updateAudioLevelUI === 'function') updateAudioLevelUI();
          if (typeof songs !== 'undefined') songs.forEach(function (s) {
            if (isOnlineSource(s.source)) { s.url = null; s.loading = false; s.level = null; }
          });
          break;
        case 'music_source':
          applyMusicSource(value);
          break;
        case 'qq_cookie':
          set('qq_cookie', value);
          if (typeof invalidateAccountProfile === 'function') invalidateAccountProfile('qq');
          if (musicSource === 'qq') {
            userCookie = value || '';
            if (userCookie) verifyCookie();
            else {
              isLoggedIn = false;
              if (typeof updateLoginUI === 'function') updateLoginUI();
            }
          } else if (typeof loadAccountProfiles === 'function') {
            loadAccountProfiles(true);
          }
          break;
        case 'play_mode':
          if (typeof playMode !== 'undefined') playMode = value;
          set('play_mode', value);
          break;
        case 'autoplay':
          if (typeof autoplayOn !== 'undefined') autoplayOn = !!value;
          set('autoplay', !!value);
          break;
        case 'media_lyric_title':
          if (typeof mediaLyricTitleOn !== 'undefined') mediaLyricTitleOn = !!value;
          set('media_lyric_title', !!value);
          if (typeof MediaSession !== 'undefined') { try { MediaSession.refresh(); } catch (e) {} }
          break;
        case 'fade_on':
          set('fade_on', !!value);
          if (window.Fade) { try { Fade.setVolumeNow(); } catch (e) {} }
          break;
        case 'fade_ms':
          set('fade_ms', value);
          if (window.Fade) { try { Fade.setVolumeNow(); } catch (e) {} }
          break;
        case 'lyric_engine':
          if (window.LyricEngine) { try { LyricEngine.set(value); } catch (e) {} }
          break;
        case 'lyric_opt':
          if (window.LyricOpts && p.engine && p.opt) {
            try { LyricOpts.set(p.engine, p.opt, value); } catch (e) {}
          }
          break;
        case 'lyric_reset':
          if (window.LyricOpts && p.engine) { try { LyricOpts.reset(p.engine); } catch (e) {} }
          break;
        default: break;
      }
    } catch (e) { console.warn('[prefs]', key, e); }
  });

  /* 子窗口只能看不能动的东西（桌面增强、开发者）交回主窗口打开 */
  T.event.listen('milayer://open-page', function (ev) {
    var page = ev && ev.payload;
    if (typeof openMySubView === 'function' && (page === 'desktop' || page === 'dev' || page === 'settings-old')) {
      openMySubView(page === 'settings-old' ? 'settings' : page);
    }
  });

  /* 主窗口改了主题色这类设置，同步给设置窗口（同源 localStorage 不会自动重绘） */
  window.addEventListener('storage', function (e) {
    if (!e.key) return;
    if (e.key === 'yin_accent') {
      try { document.documentElement.style.setProperty('--accent', e.newValue || '#ffffff'); } catch (err) {}
    }
  });
})();
