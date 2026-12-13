// 发布版不弹控制台窗口
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backend;

#[cfg(desktop)]
use std::sync::atomic::{AtomicBool, Ordering};

/// 只有从托盘菜单点「退出」才真的退出；窗口上的 × 是收进托盘。
#[cfg(desktop)]
static QUITTING: AtomicBool = AtomicBool::new(false);

/// 自绘托盘菜单的外框尺寸（逻辑像素）。高 356 是按卡片内容估的，比内容略高 10 余像素，
/// 因为窗口本身透明，多出来的边看不出来，但少 10px 会把最下面「退出」裁掉
#[cfg(desktop)]
const MENU_W: f64 = 276.0;
#[cfg(desktop)]
const MENU_H: f64 = 356.0;

/// 主窗口推给菜单窗口的播放快照，菜单弹出来时直接读，不用反过来问页面
#[cfg(desktop)]
#[derive(Clone, Default, serde::Serialize, serde::Deserialize)]
struct PlayerSnap {
    title: String,
    artist: String,
    cover: String,
    playing: bool,
    position: f64,
    duration: f64,
}

#[cfg(desktop)]
struct PlayerCache(std::sync::Mutex<PlayerSnap>);

fn main() {
    let port = backend::spawn();
    println!("[milayer] 内置 API 已启动: http://127.0.0.1:{port}");

    let builder = tauri::Builder::default();

    #[cfg(desktop)]
    let builder = builder
        .manage(PlayerCache(std::sync::Mutex::new(PlayerSnap::default())))
        .invoke_handler(tauri::generate_handler![
            tray_click,
            sync_player_state,
            get_player_state,
            set_window_fullscreen
        ])
        .setup(|app| {
            use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
            use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

            // 菜单窗口先建好并藏起来：右键时只做「定位 + 显示」，不用等 webview 冷启动
            let menu_win = WebviewWindowBuilder::new(
                app,
                "tray-menu",
                WebviewUrl::App("tray-menu.html".into()),
            )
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

            // 点到别处就收起菜单
            {
                let w = menu_win.clone();
                menu_win.on_window_event(move |e| {
                    if let tauri::WindowEvent::Focused(false) = e {
                        let _ = w.hide();
                    }
                });
            }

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
                                    let _ = w.hide();
                                } else {
                                    let _ = w.show();
                                    let _ = w.set_focus();
                                }
                            }
                        }
                        // 右键：弹自绘菜单，不再用系统原生菜单
                        TrayIconEvent::Click {
                            button: MouseButton::Right,
                            button_state: MouseButtonState::Up,
                            position,
                            ..
                        } => {
                            if let Some(w) = app.get_webview_window("tray-menu") {
                                show_menu_at(&w, position);
                            }
                        }
                        _ => {}
                    }
                })
                .build(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            // 只管主窗口；菜单窗口不参与「收进托盘」
            if window.label() != "main" {
                return;
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if !QUITTING.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        });

    builder
        .run(tauri::generate_context!())
        .expect("Milayer 启动失败");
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

    if let Some(w) = app.get_webview_window("tray-menu") {
        let _ = w.hide();
    }

    match id.as_str() {
        "show" => focus_main(&app),
        "fullscreen" => {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_fullscreen(true);
            }
            let _ = app.emit("milayer://tray", "player-full");
            focus_main(&app);
        }
        "settings" => {
            let _ = app.emit("milayer://tray", "settings");
            focus_main(&app);
        }
        "quit" => {
            QUITTING.store(true, Ordering::SeqCst);
            app.exit(0);
        }
        act @ ("toggle" | "prev" | "next" | "search" | "my") => {
            let _ = app.emit("milayer://tray", act);
            focus_main(&app);
        }
        _ => {}
    }
}

/// 主窗口播放状态变化时推过来
#[cfg(desktop)]
#[tauri::command]
fn sync_player_state(state: tauri::State<'_, PlayerCache>, snap: PlayerSnap) {
    if let Ok(mut g) = state.0.lock() {
        *g = snap;
    }
}

/// 菜单窗口弹出时读取
#[cfg(desktop)]
#[tauri::command]
fn get_player_state(state: tauri::State<'_, PlayerCache>) -> PlayerSnap {
    state.0.lock().map(|g| g.clone()).unwrap_or_default()
}

#[cfg(desktop)]
#[tauri::command]
fn set_window_fullscreen(app: tauri::AppHandle, on: bool) {
    use tauri::Manager;
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.set_fullscreen(on);
    }
}

fn focus_main(app: &tauri::AppHandle) {
    use tauri::Manager;
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}
