//! Windows 原生窗口外观修正。
//!
//! 应用使用无边框窗口 + 前端自绘大圆角；Windows 10/11 的 DWM 仍会给窗口补上
//! 自己的小圆角与 1px 边框，尤其在白色或浅色背景上会看到一圈双层描边。这里通过
//! `DWMWA_WINDOW_CORNER_PREFERENCE = DONOTROUND` 关掉系统圆角，并把 DWM 边框色设为
//! 透明的 `DWMWA_COLOR_NONE`，主窗口、子窗口和自绘托盘菜单都统一走这一处理。

#[cfg(windows)]
pub fn strip_native_frame(hwnd: isize) {
    use std::ffi::c_void;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_WINDOW_CORNER_PREFERENCE,
        DWMWCP_DONOTROUND,
    };

    if hwnd == 0 {
        return;
    }
    let h = HWND(hwnd as *mut c_void);
    unsafe {
        let corner = DWMWCP_DONOTROUND;
        let _ = DwmSetWindowAttribute(
            h,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &corner as *const _ as *const c_void,
            std::mem::size_of::<windows::Win32::Graphics::Dwm::DWM_WINDOW_CORNER_PREFERENCE>() as u32,
        );
        // 0xFFFFFFFE = DWMWA_COLOR_NONE：不绘制 DWM 边框
        let border: u32 = 0x00FF_FFFE;
        let _ = DwmSetWindowAttribute(
            h,
            DWMWA_BORDER_COLOR,
            &border as *const _ as *const c_void,
            std::mem::size_of::<u32>() as u32,
        );
    }
}

#[cfg(not(windows))]
pub fn strip_native_frame(_hwnd: isize) {}

/// 给当前进程一个稳定的 AppUserModelID，系统媒体浮层与任务栏分组都认这个名字。
#[cfg(windows)]
pub fn set_app_user_model_id() {
    use windows::core::PCWSTR;
    use windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;

    let wide: Vec<u16> = "Milayer.Desktop\0".encode_utf16().collect();
    unsafe {
        let _ = SetCurrentProcessExplicitAppUserModelID(PCWSTR(wide.as_ptr()));
    }
}
