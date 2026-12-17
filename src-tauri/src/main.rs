// 发布版不弹控制台窗口
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audio_engine;
mod backend;
mod download;
mod library;
mod media;
mod offline;
mod remote;
mod smtc;
mod state;
mod sysvol;
mod taskbar;
mod market;
mod theme;
mod winfx;

#[cfg(desktop)]
use std::sync::atomic::{AtomicBool, Ordering};

use state::{AppPaths, DesktopState, MediaInfo, PlayerSnap};
use std::sync::{Arc, RwLock};

/// 只有从托盘菜单点「退出」才真的退出；窗口上的 × 是收进托盘。
#[cfg(desktop)]
static QUITTING: AtomicBool = AtomicBool::new(false);

/// 性能模式：托盘菜单收起后直接销毁 WebView；关闭主界面也销毁主 WebView，下次打开再重建
#[cfg(desktop)]
static PERFORMANCE_MODE: AtomicBool = AtomicBool::new(false);

/// 性能模式销毁主窗口前记下位置 / 尺寸 / 最大化状态，重建时恢复
#[cfg(desktop)]
#[derive(Clone, Copy)]
struct MainGeometry {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    maximized: bool,
    fullscreen: bool,
}
#[cfg(desktop)]
static MAIN_GEOMETRY: std::sync::Mutex<Option<MainGeometry>> = std::sync::Mutex::new(None);

/// 主界面被销毁期间，托盘 / 系统媒体键触发的页面动作先存这里，重建页面加载完成后再派发
#[cfg(desktop)]
static PENDING_EMITS: std::sync::Mutex<Vec<(String, serde_json::Value)>> =
    std::sync::Mutex::new(Vec::new());

/// 自绘托盘菜单的外框尺寸（逻辑像素）。高 356 是按卡片内容估的，比内容略高 10 余像素，
/// 因为窗口本身透明，多出来的边看不出来，但少 10px 会把最下面「退出」裁掉
#[cfg(desktop)]
const MENU_W: f64 = 276.0;
#[cfg(desktop)]
const MENU_H: f64 = 356.0;

#[cfg(desktop)]
struct PlayerCache(std::sync::Mutex<PlayerSnap>);

fn main() {
    #[cfg(windows)]
    winfx::set_app_user_model_id();
    let (ncm_port, qq_port) = backend::spawn();
    println!("[milayer] 内置 API 已启动: 网易云 http://127.0.0.1:{ncm_port} / QQ http://127.0.0.1:{qq_port}");

    let sysvol = sysvol::SysVolume::new();
    let builder = tauri::Builder::default();

    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            focus_main(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        handle_hotkey(app, &shortcut.into_string());
                    }
                })
                .build(),
        )
        .manage(PlayerCache(std::sync::Mutex::new(PlayerSnap::default())))
        .manage(sysvol.clone())
        .manage(remote::RemoteManager::new(sysvol))
        .invoke_handler(tauri::generate_handler![
            tray_click,
            set_performance_mode,
            sync_player_state,
            get_player_state,
            set_window_fullscreen,
            media_info,
            set_autostart,
            autostart_enabled,
            set_global_hotkeys,
            open_external,
            pick_music_folder,
            library::library_folders,
            library::library_add_folder,
            library::library_remove_folder,
            library::library_rescan,
            library::library_tracks,
            library::library_lrc,
            download::download_batch,
            download::download_probe,
            download::download_music_dir,
            download::download_open_music_dir,
            download::download_music_tracks,
            download::download_delete_track,
            download::download_job_snapshot,
            offline::offline_lookup,
            offline::offline_list,
            offline::offline_stats,
            offline::offline_set_limit,
            offline::offline_remove,
            offline::offline_clear,
            offline::offline_enqueue,
            remote::remote_status,
            remote::remote_start,
            remote::remote_stop,
            remote::remote_reply,
            sysvol::system_volume,
            sysvol::system_volume_set,
            sysvol::system_volume_mute,
            taskbar::taskbar_lyrics_supported,
            taskbar::taskbar_lyrics_set_enabled,
            taskbar::taskbar_lyrics_enabled,
            open_app_window,
            open_main_page,
            focus_main_window,
            market::market_list,
            market::market_install,
            theme::theme_list,
            theme::theme_boot,
            theme::theme_apply,
            theme::theme_clear,
            theme::theme_remove,
            theme::theme_install,
            theme::theme_install_base64,
            theme::theme_install_dialog,
            theme::theme_install_path,
            theme::theme_open_folder,
            theme::theme_folder,
            audio_engine::audio_engine_supported,
            audio_engine::audio_engine_set_queue,
            audio_engine::audio_engine_play,
            audio_engine::audio_engine_pause,
            audio_engine::audio_engine_stop,
            audio_engine::audio_engine_seek,
            audio_engine::audio_engine_set_volume,
            audio_engine::audio_engine_set_crossfade,
            audio_engine::audio_engine_set_eq,
            audio_engine::audio_engine_get_status,
            audio_engine::audio_engine_boot_state
        ])
        .on_page_load(|webview, payload| {
            // 每次页面加载时给所在窗口去掉 Windows 原生小圆角与 DWM 边框，避免与自绘大圆角叠成双边框
            #[cfg(windows)]
            {
                if let Ok(h) = webview.window().hwnd() {
                    winfx::strip_native_frame(h.0 as isize);
                }
            }
            #[cfg(desktop)]
            {
                use tauri::Manager;
                if webview.window().label() == "main"
                    && matches!(payload.event(), tauri::webview::PageLoadEvent::Finished)
                {
                    flush_pending_emits(webview.app_handle());
                }
            }
        })
        .setup(|app| {
            use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
            use tauri::Manager;

            // 数据目录 + 本机媒体服务（代理/本地文件 Range）
            let data = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data)?;
            let paths = AppPaths::new(data)?;
            let roots: state::AllowedRoots = Arc::new(RwLock::new(Vec::new()));
            library::boot(&paths, &roots).map_err(std::io::Error::other)?;
            offline::init_db(&paths.db).map_err(std::io::Error::other)?;
            library::auto_scan(app.handle().clone(), paths.clone(), roots.clone());
            let info = media::start(paths.clone(), roots.clone());
            app.manage(audio_engine::AudioEngine::new(app.handle().clone()));
            app.manage(DesktopState {
                paths,
                media: info,
                roots,
            });

            // 系统媒体控件（SMTC）绑定在一个隐藏的原生宿主窗口上：
            // 性能模式销毁主界面 WebView 后，SMTC 仍保持在线，不会从系统媒体浮层消失。
            match tauri::WindowBuilder::new(app.handle(), "smtc-host")
                .title("Milayer")
                .inner_size(1.0, 1.0)
                .decorations(false)
                .shadow(false)
                .resizable(false)
                .skip_taskbar(true)
                .visible(false)
                .build()
            {
                Ok(_) => {}
                Err(e) => eprintln!("[milayer] 创建 SMTC 宿主窗口失败: {e}"),
            }
            spawn_background_bridge(app.handle().clone());

            // 托盘菜单与任务栏歌词都改为按需创建：
            // - 普通模式由前端 boot 调 set_performance_mode(false) 预热隐藏菜单；
            // - 性能模式不预热，右键才创建，收起即销毁；
            // - 任务栏歌词关闭时不创建任何 WebView。
            TrayIconBuilder::with_id("main")
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Milayer")
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    let app = tray.app_handle();
                    match event {
                        // 左键：主窗口开关
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } => {
                            if let Some(w) = app.get_webview_window("main") {
                                if w.is_visible().unwrap_or(false) {
                                    send_main_to_background(app, &w);
                                } else {
                                    let _ = w.show();
                                    let _ = w.unminimize();
                                    let _ = w.set_focus();
                                }
                            } else {
                                focus_main(app);
                            }
                        }
                        // 右键：弹自绘菜单；性能模式下现建现用
                        TrayIconEvent::Click {
                            button: MouseButton::Right,
                            button_state: MouseButtonState::Up,
                            position,
                            ..
                        } => {
                            show_tray_menu(app, position);
                        }
                        _ => {}
                    }
                })
                .build(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            use tauri::Manager;
            // 只管主窗口；任务栏歌词 / 菜单窗口不参与「收进托盘」
            if window.label() != "main" {
                return;
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if !QUITTING.load(Ordering::SeqCst) {
                    api.prevent_close();
                    if performance_mode() {
                        if let Some(w) = window.app_handle().get_webview_window("main") {
                            send_main_to_background(window.app_handle(), &w);
                        }
                    } else {
                        let _ = window.hide();
                    }
                }
            }
        });

    builder
        .run(tauri::generate_context!())
        .expect("Milayer 启动失败");
}

#[cfg(desktop)]
fn performance_mode() -> bool {
    PERFORMANCE_MODE.load(Ordering::SeqCst)
}

#[cfg(desktop)]
fn build_tray_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::WebviewWindow> {
    use tauri::{WebviewUrl, WebviewWindowBuilder};

    let win = WebviewWindowBuilder::new(app, "tray-menu", WebviewUrl::App("tray-menu.html".into()))
        .title("Milayer")
        .inner_size(MENU_W, MENU_H)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .closable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .visible(false)
        .build()?;

    // 点到别处收起：普通模式隐藏复用；性能模式直接销毁
    let handle = app.clone();
    let w = win.clone();
    win.on_window_event(move |e| {
        if let tauri::WindowEvent::Focused(false) = e {
            if performance_mode() {
                let _ = w.destroy();
            } else {
                let _ = w.hide();
            }
        }
    });
    let _ = handle;
    Ok(win)
}

#[cfg(desktop)]
fn ensure_tray_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::WebviewWindow> {
    use tauri::Manager;
    if let Some(w) = app.get_webview_window("tray-menu") {
        return Ok(w);
    }
    build_tray_menu(app)
}

#[cfg(desktop)]
fn destroy_tray_menu(app: &tauri::AppHandle) {
    use tauri::Manager;
    if let Some(w) = app.get_webview_window("tray-menu") {
        let _ = w.destroy();
    }
}

#[cfg(desktop)]
fn hide_tray_menu(app: &tauri::AppHandle) {
    use tauri::Manager;
    if let Some(w) = app.get_webview_window("tray-menu") {
        if performance_mode() {
            let _ = w.destroy();
        } else {
            let _ = w.hide();
        }
    }
}

#[cfg(desktop)]
fn show_tray_menu(app: &tauri::AppHandle, cursor: tauri::PhysicalPosition<f64>) {
    match ensure_tray_menu(app) {
        Ok(win) => show_menu_at(&win, cursor),
        Err(e) => eprintln!("[milayer] 创建托盘菜单失败: {e}"),
    }
}

/// 性能模式开关：on 时销毁常驻隐藏菜单；off 时重新预热一个隐藏菜单
#[cfg(desktop)]
#[tauri::command]
fn set_performance_mode(app: tauri::AppHandle, on: bool) -> Result<(), String> {
    use tauri::Manager;
    PERFORMANCE_MODE.store(on, Ordering::SeqCst);
    if on {
        destroy_tray_menu(&app);
        // 在普通模式已经把主窗口藏进托盘的情况下打开性能模式：顺手销毁隐藏的主 WebView
        if let Some(w) = app.get_webview_window("main") {
            if !w.is_visible().unwrap_or(false) {
                send_main_to_background(&app, &w);
            }
        }
    } else if let Err(e) = ensure_tray_menu(&app) {
        return Err(e.to_string());
    }
    Ok(())
}

/// 把菜单摆在光标左上方（任务栏贴屏幕底部时的习惯位置），并收在屏幕内
#[cfg(desktop)]
fn show_menu_at(win: &tauri::WebviewWindow, cursor: tauri::PhysicalPosition<f64>) {
    use tauri::PhysicalPosition;

    let scale = win.scale_factor().unwrap_or(1.0);
    let size = win
        .outer_size()
        .unwrap_or_else(|_| tauri::PhysicalSize::new((MENU_W * scale) as u32, (MENU_H * scale) as u32));
    let w = size.width as f64;
    let h = size.height as f64;

    let mut x = cursor.x - w + 10.0 * scale;
    let mut y = cursor.y - h - 8.0 * scale;

    if let Ok(Some(mon)) = win.current_monitor() {
        let mx = mon.position().x as f64;
        let my = mon.position().y as f64;
        let mw = mon.size().width as f64;
        let mh = mon.size().height as f64;
        x = x.max(mx + 4.0).min(mx + mw - w - 4.0);
        y = y.max(my + 4.0).min(my + mh - h - 4.0);
    }

    let _ = win.set_position(PhysicalPosition::new(x as i32, y as i32));
    let _ = win.show();
    let _ = win.set_focus();
    // 让菜单页重新拉一次当前歌曲（窗口是预创建的，不会自动刷新）
    use tauri::Emitter;
    let _ = win.emit("tray-menu-show", ());
}

/// 自绘菜单里点的一项：先收起菜单，再按 id 派活
#[cfg(desktop)]
#[tauri::command]
fn tray_click(app: tauri::AppHandle, id: String) {
    use tauri::{Emitter, Manager};

    hide_tray_menu(&app);

    match id.as_str() {
        "show" => focus_main(&app),
        "fullscreen" => {
            if app.get_webview_window("main").is_none() {
                push_pending(&app, "milayer://tray", serde_json::json!("player-full"));
                if let Ok(w) = ensure_main_window(&app) {
                    let _ = w.set_fullscreen(true);
                }
                focus_main(&app);
            } else {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.set_fullscreen(true);
                }
                let _ = app.emit("milayer://tray", "player-full");
                focus_main(&app);
            }
        }
        "settings" => {
            let _ = open_app_window(app.clone(), "settings".into(), None);
            focus_main(&app);
        }
        "quit" => {
            QUITTING.store(true, Ordering::SeqCst);
            app.exit(0);
        }
        "toggle" | "prev" | "next" => {
            if app.get_webview_window("main").is_some() {
                let _ = app.emit("milayer://tray", id.as_str());
                focus_main(&app);
            } else if let Some(engine) = app.try_state::<audio_engine::AudioEngine>() {
                if engine.boot_state().status.current < 0 {
                    // 没有后台播放会话：左键/播放键直接把主界面重新拉起来
                    focus_main(&app);
                } else {
                    match id.as_str() {
                        "toggle" => { let _ = engine.toggle(); }
                        "next" => { let _ = engine.skip(1); }
                        "prev" => { let _ = engine.skip(-1); }
                        _ => {}
                    }
                    sync_background_from_engine(&app);
                }
            }
        }
        act @ ("search" | "my") => {
            if app.get_webview_window("main").is_none() {
                push_pending(&app, "milayer://tray", serde_json::json!(act));
            } else {
                let _ = app.emit("milayer://tray", act);
            }
            focus_main(&app);
        }
        _ => {}
    }
}

/// 主窗口播放状态变化时推过来：托盘缓存 / 任务栏歌词 / 手机遥控共用
#[cfg(desktop)]
#[tauri::command]
fn sync_player_state(
    app: tauri::AppHandle,
    cache: tauri::State<'_, PlayerCache>,
    remote: tauri::State<'_, remote::RemoteManager>,
    snap: PlayerSnap,
) {
    if let Ok(mut g) = cache.0.lock() {
        *g = snap.clone();
    }
    taskbar::sync(&app, &snap);
    smtc::sync(&app, &snap);
    remote::update_state(
        &remote,
        remote::RemoteState {
            title: snap.title.clone(),
            nid: snap.nid.clone(),
            artist: snap.artist.clone(),
            lyric: snap.lyric.clone(),
            playing: snap.playing,
            position: snap.position,
            duration: snap.duration,
            volume: snap.volume,
            mode: snap.mode.clone(),
            cover: snap.cover.clone(),
            next_title: snap.next_title.clone(),
            next_artist: snap.next_artist.clone(),
            muted: false,
        },
    );
}

/// 菜单窗口弹出时读取
#[cfg(desktop)]
#[tauri::command]
fn get_player_state(cache: tauri::State<'_, PlayerCache>) -> PlayerSnap {
    cache.0.lock().map(|g| g.clone()).unwrap_or_default()
}

#[cfg(desktop)]
#[tauri::command]
fn set_window_fullscreen(app: tauri::AppHandle, on: bool) {
    use tauri::Manager;
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.set_fullscreen(on);
    }
}

#[cfg(desktop)]
#[tauri::command]
fn media_info(state: tauri::State<'_, DesktopState>) -> MediaInfo {
    state.media.clone()
}

#[cfg(desktop)]
#[tauri::command]
fn set_autostart(app: tauri::AppHandle, on: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;
    let mgr = app.autolaunch();
    if on {
        mgr.enable().map_err(|e| e.to_string())
    } else {
        mgr.disable().map_err(|e| e.to_string())
    }
}

#[cfg(desktop)]
#[tauri::command]
fn autostart_enabled(app: tauri::AppHandle) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

const HOTKEYS: [&str; 4] = [
    "CommandOrControl+Alt+P",
    "CommandOrControl+Alt+Right",
    "CommandOrControl+Alt+Left",
    "CommandOrControl+Alt+L",
];

#[cfg(desktop)]
#[tauri::command]
fn set_global_hotkeys(app: tauri::AppHandle, on: bool) -> Result<(), String> {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let gs = app.global_shortcut();
    if on {
        let _ = gs.unregister_all();
        gs.register_multiple(HOTKEYS).map_err(|e| e.to_string())
    } else {
        gs.unregister_all().map_err(|e| e.to_string())
    }
}

#[cfg(desktop)]
#[tauri::command]
fn open_external(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

/// 用系统对话框选音乐文件夹；返回绝对路径。
#[cfg(desktop)]
#[tauri::command]
fn pick_music_folder(app: tauri::AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    app.dialog()
        .file()
        .set_title("选择音乐文件夹")
        .blocking_pick_folder()
        .and_then(|p| p.into_path().ok())
        .map(|p| p.to_string_lossy().to_string())
}

/// 打开无边框子窗口：设置 / 主题包 / 关于
#[cfg(desktop)]
#[tauri::command]
fn open_app_window(
    app: tauri::AppHandle,
    page: String,
    tab: Option<String>,
) -> Result<(), String> {
    use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

    let (label, title, url, w, h, minw, minh) = match page.as_str() {
        "settings" => ("settings", "设置", "settings.html", 900.0, 660.0, 780.0, 560.0),
        "themes" => ("themes", "主题包", "themes.html", 940.0, 380.0, 780.0, 340.0),
        "about" => ("about", "关于 Milayer", "about.html", 520.0, 560.0, 460.0, 520.0),
        "downloads" => ("downloads", "下载管理", "downloads.html", 640.0, 720.0, 520.0, 520.0),
        _ => return Err("未知窗口".into()),
    };

    if let Some(win) = app.get_webview_window(label) {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        if label == "downloads" {
            let _ = win.emit("downloads://tab", tab.unwrap_or_default());
        }
        return Ok(());
    }

    let url = if label == "downloads" && tab.as_deref() == Some("done") {
        "downloads.html?tab=done"
    } else {
        url
    };

    WebviewWindowBuilder::new(&app, label, WebviewUrl::App(url.into()))
        .title(title)
        .inner_size(w, h)
        .min_inner_size(minw, minh)
        .decorations(false)
        .transparent(true)
        .shadow(true)
        .resizable(true)
        .center()
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// 把主窗口带到前台（下载管理里点播放时用）
#[cfg(desktop)]
#[tauri::command]
fn focus_main_window(app: tauri::AppHandle) {
    focus_main(&app);
}

/// 子窗口里点「桌面增强」这类只有主窗口才有的页面：聚焦主窗口并翻到对应页
#[cfg(desktop)]
#[tauri::command]
fn open_main_page(app: tauri::AppHandle, page: String) {
    use tauri::Manager;
    if app.get_webview_window("main").is_some() {
        let _ = tauri::Emitter::emit(&app, "milayer://open-page", page);
    } else {
        push_pending(&app, "milayer://open-page", serde_json::json!(page));
    }
    focus_main(&app);
}

#[cfg(desktop)]
fn focus_main(app: &tauri::AppHandle) {
    if let Ok(w) = ensure_main_window(app) {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

#[cfg(desktop)]
fn push_pending(_app: &tauri::AppHandle, event: &str, payload: serde_json::Value) {
    if let Ok(mut q) = PENDING_EMITS.lock() {
        q.push((event.to_string(), payload));
    }
}

#[cfg(desktop)]
fn flush_pending_emits(app: &tauri::AppHandle) {
    let items = PENDING_EMITS.lock().map(|mut q| std::mem::take(&mut *q)).unwrap_or_default();
    for (event, payload) in items {
        let _ = tauri::Emitter::emit(app, event.as_str(), payload);
    }
}

/// 主界面被销毁后按需重建，并把后台仍在播放的状态注入给新页面
#[cfg(desktop)]
fn ensure_main_window(app: &tauri::AppHandle) -> tauri::Result<tauri::WebviewWindow> {
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

    if let Some(w) = app.get_webview_window("main") {
        return Ok(w);
    }

    let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("Milayer")
        .inner_size(1360.0, 860.0)
        .min_inner_size(1000.0, 660.0)
        .resizable(true)
        .center()
        .theme(Some(tauri::Theme::Dark))
        .visible(false)
        .decorations(false)
        .transparent(true)
        .shadow(true);

    if let Some(engine) = app.try_state::<audio_engine::AudioEngine>() {
        let info = engine.boot_state();
        if info.status.current >= 0
            && info.track.is_some()
            && (info.status.ready || info.status.playing || info.status.buffering)
        {
            if let Ok(json) = serde_json::to_string(&info) {
                builder = builder.initialization_script(format!(
                    "window.__milayerBootReattach = {json};"
                ));
            }
        }
    }

    let win = builder.build()?;

    // 恢复上次关闭时的窗口位置 / 尺寸 / 最大化状态
    if let Some(g) = MAIN_GEOMETRY.lock().ok().and_then(|g| *g) {
        use tauri::{PhysicalPosition, PhysicalSize};
        if g.w > 0 && g.h > 0 && !g.maximized && !g.fullscreen {
            let _ = win.set_size(PhysicalSize::new(g.w, g.h));
            let _ = win.set_position(PhysicalPosition::new(g.x, g.y));
        }
        if g.fullscreen {
            let _ = win.set_fullscreen(true);
        } else if g.maximized {
            let _ = win.maximize();
        }
    }
    let _ = win.show();
    let _ = win.set_focus();
    Ok(win)
}

/// 性能模式：关闭 / 收起主窗口时销毁主 WebView；正在用前端回退 `<audio>` 播放本地文件时只隐藏，避免中断播放
#[cfg(desktop)]
fn send_main_to_background(app: &tauri::AppHandle, window: &tauri::WebviewWindow) {
    use tauri::Manager;

    if performance_mode() {
        let fallback_playing = app
            .try_state::<PlayerCache>()
            .and_then(|c| c.0.lock().ok().map(|s| (s.playing, s.duration)))
            .map(|(p, _)| p)
            .unwrap_or(false);
        let native_active = app
            .try_state::<audio_engine::AudioEngine>()
            .map(|e| {
                let st = e.boot_state().status;
                st.current >= 0 && (st.ready || st.playing || st.buffering)
            })
            .unwrap_or(false);
        if fallback_playing && !native_active {
            let _ = window.hide();
            return;
        }
        if let (Ok(pos), Ok(size)) = (window.outer_position(), window.inner_size()) {
            if let Ok(mut g) = MAIN_GEOMETRY.lock() {
                *g = Some(MainGeometry {
                    x: pos.x,
                    y: pos.y,
                    w: size.width,
                    h: size.height,
                    maximized: window.is_maximized().unwrap_or(false),
                    fullscreen: window.is_fullscreen().unwrap_or(false),
                });
            }
        }
        let _ = window.destroy();
    } else {
        let _ = window.hide();
    }
}

/// 托盘 / 系统媒体控制 / 全局快捷键在无主界面时直接驱动 Rust 音频引擎
#[cfg(desktop)]
fn handle_hotkey(app: &tauri::AppHandle, key: &str) {
    use tauri::Manager;
    if app.get_webview_window("main").is_some() {
        let _ = tauri::Emitter::emit(app, "milayer://hotkey", key);
        return;
    }
    let k = key.to_lowercase();
    if let Some(engine) = app.try_state::<audio_engine::AudioEngine>() {
        if engine.boot_state().status.current < 0 {
            if k.contains("alt+p") || k.contains("alt+right") || k.contains("alt+left") {
                focus_main(app);
            }
            return;
        }
        if k.contains("alt+p") {
            let _ = engine.toggle();
        } else if k.contains("alt+right") {
            let _ = engine.skip(1);
        } else if k.contains("alt+left") {
            let _ = engine.skip(-1);
        }
        sync_background_from_engine(app);
    }
}

#[cfg(desktop)]
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn handle_media_action(app: &tauri::AppHandle, action: &str, position: Option<f64>) {
    use tauri::Manager;
    if app.get_webview_window("main").is_some() {
        let payload = match position {
            Some(p) => serde_json::json!({ "action": action, "position": p }),
            None => serde_json::json!(action),
        };
        let _ = tauri::Emitter::emit(app, "milayer://media-action", payload);
        return;
    }
    if let Some(engine) = app.try_state::<audio_engine::AudioEngine>() {
        match action {
            "play" => { let _ = engine.play(); }
            "pause" => { let _ = engine.pause(); }
            "next" => { let _ = engine.skip(1); }
            "prev" => { let _ = engine.skip(-1); }
            "seek" => { if let Some(p) = position { let _ = engine.seek(p); } }
            _ => {}
        }
        sync_background_from_engine(app);
    }
}

/// 主界面不在时每 500ms 用引擎状态刷新托盘缓存 / 任务栏歌词 / SMTC / 手机遥控
#[cfg(desktop)]
fn spawn_background_bridge(app: tauri::AppHandle) {
    let _ = std::thread::Builder::new()
        .name("milayer-bg-state".into())
        .spawn(move || loop {
            std::thread::sleep(std::time::Duration::from_millis(500));
            sync_background_from_engine(&app);
        });
}

#[cfg(desktop)]
fn sync_background_from_engine(app: &tauri::AppHandle) {
    use tauri::Manager;

    if app.get_webview_window("main").is_some() {
        return;
    }
    let Some(engine) = app.try_state::<audio_engine::AudioEngine>() else { return; };
    let info = engine.boot_state();
    if info.status.current < 0 && !info.status.playing && !info.status.buffering {
        return;
    }
    let Some(cache) = app.try_state::<PlayerCache>() else { return; };
    let mut snap = match cache.0.lock() {
        Ok(g) => g.clone(),
        Err(_) => return,
    };
    if let Some(t) = &info.track {
        if !t.name.is_empty() {
            snap.title = t.name.clone();
            snap.artist = t.artist.clone();
            snap.nid = t.nid.clone();
            snap.cover = t.cover.clone();
        }
    }
    if let Some(nx) = &info.next {
        snap.next_title = nx.name.clone();
        snap.next_artist = nx.artist.clone();
    } else {
        snap.next_title.clear();
        snap.next_artist.clear();
    }
    // 没有前端歌词同步了：清空逐行歌词，任务栏歌词退回显示歌名
    snap.lyric.clear();
    snap.playing = info.status.playing || info.status.buffering;
    snap.position = info.status.position;
    snap.duration = info.status.duration;
    if !info.mode.is_empty() {
        snap.mode = info.mode;
    }
    if info.volume > 0.0 {
        snap.volume = info.volume;
    }
    if let Ok(mut g) = cache.0.lock() {
        *g = snap.clone();
    }
    taskbar::sync(app, &snap);
    smtc::sync(app, &snap);
    if let Some(remote) = app.try_state::<remote::RemoteManager>() {
        remote::update_state(
            &remote,
            remote::RemoteState {
                title: snap.title.clone(),
                nid: snap.nid.clone(),
                artist: snap.artist.clone(),
                lyric: String::new(),
                playing: snap.playing,
                position: snap.position,
                duration: snap.duration,
                volume: snap.volume,
                mode: snap.mode.clone(),
                cover: snap.cover.clone(),
                next_title: snap.next_title.clone(),
                next_artist: snap.next_artist.clone(),
                muted: false,
            },
        );
    }
}
