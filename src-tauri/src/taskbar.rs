//! Windows 任务栏歌词。
//!
//! 做法：一个透明、无边框、不可聚焦、点击穿透的小窗口，按 `Shell_TrayWnd`
//! 的实际矩形贴在任务栏空白区（托盘左侧），而不是屏幕底部随便盖一层。
//! 任务栏自动隐藏、全屏应用、窗口被关闭时自动收起。

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
#[cfg(target_os = "windows")]
use tauri::{PhysicalPosition, PhysicalSize};

use crate::state::PlayerSnap;

static ENABLED: AtomicBool = AtomicBool::new(false);

pub fn enabled() -> bool {
    ENABLED.load(Ordering::Relaxed)
}

pub fn set_enabled(on: bool) {
    ENABLED.store(on, Ordering::Relaxed);
}

pub fn create(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let win = WebviewWindowBuilder::new(
        app,
        "taskbar-lyrics",
        WebviewUrl::App("taskbar-lyrics.html".into()),
    )
    .title("Milayer 任务栏歌词")
    .inner_size(420.0, 40.0)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .resizable(false)
    .maximizable(false)
    .minimizable(false)
    .closable(false)
    .skip_taskbar(true)
    .always_on_top(true)
    .focusable(false)
    .focused(false)
    .visible(false)
    .build()?;

    let _ = win.set_ignore_cursor_events(true);
    Ok(win)
}

#[tauri::command]
pub fn taskbar_lyrics_supported() -> bool {
    cfg!(target_os = "windows")
}

#[tauri::command]
pub fn taskbar_lyrics_set_enabled(app: AppHandle, on: bool) {
    set_enabled(on);
    if !on {
        // 关闭时直接销毁 WebView，彻底释放渲染进程；下次开启再重新创建
        if let Some(win) = app.get_webview_window("taskbar-lyrics") {
            let _ = win.destroy();
        }
        return;
    }
    if app.get_webview_window("taskbar-lyrics").is_none() {
        let _ = create(&app);
    }
    if let Some(win) = app.get_webview_window("taskbar-lyrics") {
        let _ = win.emit("taskbar://enabled", true);
    }
}

#[tauri::command]
pub fn taskbar_lyrics_enabled() -> bool {
    enabled()
}

/// 每次播放快照更新时调用：决定显示/隐藏 + 重新贴靠任务栏。
pub fn sync(app: &AppHandle, snap: &PlayerSnap) {
    if !enabled() {
        if let Some(win) = app.get_webview_window("taskbar-lyrics") {
            let _ = win.destroy();
        }
        return;
    }
    let Some(win) = app.get_webview_window("taskbar-lyrics") else {
        return;
    };

    #[cfg(target_os = "windows")]
    {
        match win_geometry(&win) {
            Some(geo) if geo.visible => {
                let _ = win.set_size(PhysicalSize::new(geo.width, geo.height));
                let _ = win.set_position(PhysicalPosition::new(geo.x, geo.y));
                let _ = win.emit("taskbar://state", snap);
                if !win.is_visible().unwrap_or(false) {
                    let _ = win.show();
                }
            }
            _ => {
                let _ = win.hide();
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = win.hide();
    }
}

struct Geometry {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    visible: bool,
}

#[cfg(target_os = "windows")]
fn win_geometry(win: &WebviewWindow) -> Option<Geometry> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::UI::Shell::{
        SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE,
        QUNS_RUNNING_D3D_FULL_SCREEN,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        FindWindowExW, FindWindowW, GetWindowRect, IsWindowVisible,
    };

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(Some(0)).collect()
    }
    unsafe fn hwnd_by_class(class: &str) -> Option<HWND> {
        let w = wide(class);
        FindWindowW(PCWSTR(w.as_ptr()), PCWSTR::null()).ok()
    }

    let scale = win.scale_factor().unwrap_or(1.0);
    unsafe {
        // 全屏游戏 / 会议演示时任务栏本身不可见，歌词也不该出来
        if let Ok(state) = SHQueryUserNotificationState() {
            if state == QUNS_BUSY
                || state == QUNS_RUNNING_D3D_FULL_SCREEN
                || state == QUNS_PRESENTATION_MODE
            {
                return Some(Geometry {
                    x: 0,
                    y: 0,
                    width: 1,
                    height: 1,
                    visible: false,
                });
            }
        }

        let tray = hwnd_by_class("Shell_TrayWnd")?;
        if !IsWindowVisible(tray).as_bool() {
            return Some(Geometry { x: 0, y: 0, width: 1, height: 1, visible: false });
        }
        let mut bar = RECT::default();
        GetWindowRect(tray, &mut bar).ok()?;
        let bar_w = bar.right - bar.left;
        let bar_h = bar.bottom - bar.top;
        // 自动隐藏时任务栏只剩一条几像素的边；侧边任务栏暂不适配
        if bar_w <= 0 || bar_h <= 0 || bar_h < bar_w || bar_h < 20 {
            return Some(Geometry { x: 0, y: 0, width: 1, height: 1, visible: false });
        }

        let notify = FindWindowExW(
            Some(tray),
            None,
            PCWSTR(wide("TrayNotifyWnd").as_ptr()),
            PCWSTR::null(),
        )
        .ok();
        let right_limit = if let Some(n) = notify {
            let mut r = RECT::default();
            if GetWindowRect(n, &mut r).is_ok() {
                r.left
            } else {
                bar.right - (120.0 * scale) as i32
            }
        } else {
            bar.right - (120.0 * scale) as i32
        };

        // 放在托盘左侧的空白区：Win10/7 图标在左，Win11 图标居中，右侧都留有空位
        let gap_left = bar.left + (280.0 * scale) as i32;
        let avail = right_limit - gap_left - (16.0 * scale) as i32;
        if avail < (220.0 * scale) as i32 {
            return Some(Geometry { x: 0, y: 0, width: 1, height: 1, visible: false });
        }
        let width = ((420.0 * scale) as i32).min(avail) as u32;
        let height = ((bar_h as f64) - 6.0 * scale).max(24.0) as u32;
        let x = right_limit - width as i32 - (10.0 * scale) as i32;
        let y = bar.top + ((bar_h - height as i32) / 2).max(0);

        Some(Geometry {
            x,
            y,
            width,
            height,
            visible: true,
        })
    }
}
