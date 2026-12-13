/* ============================================================
   桌面增强页：任务栏歌词 / 手机遥控 / 开机自启 / 全局快捷键
   ============================================================ */

var DesktopPanel = (function () {
  var T = NativeBridge.tauri;
  var remoteOn = false;
  var mounted = false;
  var hotkeysOn = true;
  var taskbarSupported = true;

  function invoke(cmd, args) { return NativeBridge.invoke(cmd, args); }

  function isSupportedTaskbar(cb) {
    if (!T) return cb(false);
    invoke('taskbar_lyrics_supported').then(cb).catch(function () { cb(false); });
  }

  function setTaskbarUI(on) {
    var sw = document.getElementById('toggleTaskbar');
    if (sw) sw.checked = on;
    var state = document.getElementById('taskbarState');
    if (state) state.textContent = on ? '已开启 · 跟随任务栏' : '未开启';
    var prev = document.getElementById('taskbarPreview');
    if (prev) prev.classList.toggle('on', on);
  }

  function applyTaskbar(on, persist) {
    Store.set('taskbar_lyrics', on);
    setTaskbarUI(on);
    if (T) invoke('taskbar_lyrics_set_enabled', { on: on }).catch(function () {});
    if (persist) toast(on ? '任务栏歌词已开启' : '任务栏歌词已关闭');
    syncTaskbarPreviewText();
  }

  function syncTaskbarPreviewText() {
    var el = document.getElementById('taskbarPreviewText');
    if (!el) return;
    var s = (typeof songs !== 'undefined' && cur >= 0 && songs[cur]) ? songs[cur] : null;
    var lyric = (window.__nativeLyric || '').trim();
    el.textContent = lyric || (s ? '♪ ' + s.name : '♪ Milayer · 任务栏歌词');
  }

  function setRemoteUI(status) {
    remoteOn = !!(status && status.running);
    var sw = document.getElementById('toggleRemote');
    if (sw) sw.checked = remoteOn;
    var box = document.getElementById('remoteBox');
    if (box) box.classList.toggle('on', remoteOn);
    var qr = document.getElementById('remoteQr');
    if (qr) qr.innerHTML = remoteOn ? (status.qr || '') : '';
    var url = document.getElementById('remoteUrl');
    if (url) url.textContent = remoteOn ? status.url : '';
    var state = document.getElementById('remoteState');
    if (state) state.textContent = remoteOn ? '已开启 · 手机扫码即可控制' : '未开启';
  }

  function toggleRemote(on) {
    if (!T) {
      var sw0 = document.getElementById('toggleRemote');
      if (sw0) sw0.checked = false;
      toast('手机遥控只在桌面版可用');
      return;
    }
    var sw = document.getElementById('toggleRemote');
    if (sw) sw.checked = on;
    if (on) {
      invoke('remote_start').then(function (st) {
        setRemoteUI(st);
        toast('手机遥控已开启');
      }).catch(function (e) { toast('开启失败：' + e); if (sw) sw.checked = false; });
    } else {
      invoke('remote_stop').then(function () {
        setRemoteUI({ running: false });
        toast('手机遥控已关闭');
      }).catch(function () {});
    }
  }

  function loadFlags() {
    var taskbar = Store.get('taskbar_lyrics', false) === true;
    if (!T) taskbar = false;
    isSupportedTaskbar(function (ok) {
      taskbarSupported = !!ok;
      var card = document.getElementById('taskbarCard');
      if (card) card.classList.toggle('unsupported', !ok);
      if (!ok) {
        applyTaskbar(false, false);
        var hint = document.getElementById('taskbarHint');
        if (hint) hint.textContent = '当前系统暂不支持，仅 Windows 任务栏可用。';
      } else if (taskbar) {
        applyTaskbar(true, false);
      } else {
        setTaskbarUI(false);
      }
    });

    var auto = Store.get('autostart_on', false) === true;
    var ap = document.getElementById('toggleAutostart');
    if (ap) ap.checked = auto;
    if (T) {
      invoke('autostart_enabled').then(function (v) {
        if (ap) ap.checked = !!v;
        Store.set('autostart_on', !!v);
      }).catch(function () {});
    }

    hotkeysOn = Store.get('hotkeys_on', true) !== false;
    var hk = document.getElementById('toggleHotkeys');
    if (hk) hk.checked = hotkeysOn;
    if (T && hotkeysOn) invoke('set_global_hotkeys', { on: true }).catch(function () {});
  }

  function boot() {
    if (mounted) return;
    mounted = true;
    loadFlags();
    if (T) {
      MediaAPI.init().then(function () {
        var el = document.getElementById('mediaState');
        if (el) el.textContent = MediaAPI.ready ? ('本机代理 · 端口 ' + (MediaAPI.base.split(':').pop() || '')) : '未启动';
      });
    } else {
      var el = document.getElementById('mediaState');
      if (el) el.textContent = '浏览器预览';
    }
    var ver = document.getElementById('dpVersion');
    if (ver) ver.textContent = 'v' + APP_VERSION;

    var taskbar = document.getElementById('toggleTaskbar');
    if (taskbar) taskbar.addEventListener('change', function () {
      if (!taskbarSupported) { taskbar.checked = false; toast('任务栏歌词仅支持 Windows 任务栏'); return; }
      applyTaskbar(taskbar.checked, true);
    });

    var remote = document.getElementById('toggleRemote');
    if (remote) remote.addEventListener('change', function () { toggleRemote(remote.checked); });

    var copy = document.getElementById('btnRemoteCopy');
    if (copy) copy.addEventListener('click', function () {
      var u = (document.getElementById('remoteUrl') || {}).textContent || '';
      if (!u) return;
      try { navigator.clipboard.writeText(u); toast('遥控地址已复制'); } catch (e) {}
    });

    var auto = document.getElementById('toggleAutostart');
    if (auto) auto.addEventListener('change', function () {
      if (!T) { auto.checked = false; return; }
      invoke('set_autostart', { on: auto.checked }).then(function () {
        Store.set('autostart_on', auto.checked);
        toast(auto.checked ? '已设置为开机启动' : '已关闭开机启动');
      }).catch(function (e) { auto.checked = !auto.checked; toast('设置失败：' + e); });
    });

    var hk = document.getElementById('toggleHotkeys');
    if (hk) hk.addEventListener('change', function () {
      hotkeysOn = hk.checked;
      Store.set('hotkeys_on', hotkeysOn);
      if (T) invoke('set_global_hotkeys', { on: hotkeysOn }).catch(function () {});
      toast(hotkeysOn ? '全局快捷键已开启' : '全局快捷键已关闭');
    });

    var check = document.getElementById('btnCheckUpdate');
    if (check) check.addEventListener('click', checkUpdate);

    var oa = document.getElementById('offlineAuto');
    if (oa) {
      oa.checked = Store.get('offline_auto', true) !== false;
      oa.addEventListener('change', function () {
        Offline.setAuto(oa.checked);
        toast(oa.checked ? '播放时自动缓存到本地' : '已关闭自动缓存');
      });
    }
    var ol = document.getElementById('offlineLimit');
    if (ol) ol.addEventListener('change', function () { Offline.setLimit(ol.value); });
    var oc = document.getElementById('offlineClear');
    if (oc) oc.addEventListener('click', function () { Offline.clear(); });

    Offline.refreshStats();


    if (T) {
      NativeBridge.listen('milayer://hotkey', function (e) {
        var k = String(e.payload || '').toLowerCase();
        if (k.indexOf('alt+p') >= 0) { if (typeof togglePlay === 'function') togglePlay(); }
        else if (k.indexOf('alt+right') >= 0) { if (typeof step === 'function') step(1); }
        else if (k.indexOf('alt+left') >= 0) { if (typeof step === 'function') step(-1); }
        else if (k.indexOf('alt+l') >= 0) {
          var on = Store.get('taskbar_lyrics', false) !== true;
          applyTaskbar(on, true);
        }
      });
      NativeBridge.listen('milayer://remote', function (e) {
        var p = e.payload || {};
        var cmd = p.cmd;
        try {
          if (cmd === 'toggle' && typeof togglePlay === 'function') togglePlay();
          else if (cmd === 'next' && typeof step === 'function') step(1);
          else if (cmd === 'prev' && typeof step === 'function') step(-1);
          else if (cmd === 'seek' && typeof audio !== 'undefined') {
            audio.currentTime = Math.max(0, Number(p.value) || 0);
          } else if (cmd === 'volume' && typeof audio !== 'undefined') {
            var v = Math.max(0, Math.min(1, Number(p.value) || 0));
            Store.set('volume', v);
            if (window.Fade) { Fade.readSettings(); Fade.setVolumeNow(); }
            else audio.volume = v;
          }
        } catch (err) { console.warn('[remote]', err); }
      });
    }
  }

  function checkUpdate() {
    var btn = document.getElementById('btnCheckUpdate');
    var out = document.getElementById('updateState');
    if (out) out.textContent = '正在检查…';
    if (btn) btn.disabled = true;
    var repos = ['YinXue427/YinXue-Milayer-Desktop', 'YinXue427/YinXue-Milayer'];
    function latestOf(i) {
      if (i >= repos.length) throw new Error('no release');
      return fetch('https://api.github.com/repos/' + repos[i] + '/releases/latest', { headers: { Accept: 'application/vnd.github+json' } })
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .catch(function () { return latestOf(i + 1); });
    }
    function semver(v) {
      var p = String(v || '').replace(/^v/, '').split('-')[0].split('.');
      while (p.length < 3) p.push('0');
      return p.slice(0, 3).map(function (x) { return String(Number(x) || 0); }).join('.');
    }
    latestOf(0)
      .then(function (d) {
        var latest = semver(d.tag_name || '');
        var cur = semver(APP_VERSION || '');
        if (out) out.textContent = latest ? ('当前 ' + cur + ' · 最新 ' + latest) : '暂无发布版本';
        if (latest && latest !== cur) toast('发现新版本 ' + latest);
      })
      .catch(function () { if (out) out.textContent = '暂无发布版本'; })
      .then(function () { if (btn) btn.disabled = false; });
  }

  function refresh() {
    syncTaskbarPreviewText();
    if (T) {
      invoke('remote_status').then(setRemoteUI).catch(function () {});
      Offline.refreshStats();
    }
  }

  return { boot: boot, refresh: refresh, setTaskbar: applyTaskbar };
})();
