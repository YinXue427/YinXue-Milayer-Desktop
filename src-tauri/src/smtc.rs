//! Windows 系统媒体控件（SMTC / 媒体浮层）。
//!
//! 由 Rust 通过 `ISystemMediaTransportControlsInterop::GetForWindow` 绑定到主窗口，
//! 这样系统浮层显示的是 Milayer 本体，而不是 WebView2 的“未知应用”；
//! 同时由后端统一推送元数据、播放状态、进度，并把系统按钮回传给前端。

use crate::state::PlayerSnap;
use tauri::AppHandle;

pub fn sync(app: &AppHandle, snap: &PlayerSnap) {
    #[cfg(windows)]
    {
        let app = app.clone();
        let snap = snap.clone();
        /* WinRT 控件对象不要求跨线程共享，统一回到 Tauri 主线程创建与更新 */
        let _ = app.clone().run_on_main_thread(move || {
            windows_impl::sync_on_main(&app, &snap);
        });
    }
    #[cfg(not(windows))]
    {
        let _ = (app, snap);
    }
}

#[cfg(windows)]
mod windows_impl {
    use super::*;
    use std::cell::RefCell;
    use std::ffi::c_void;

    use windows::core::{factory, HSTRING};
    use windows::Foundation::{TimeSpan, TypedEventHandler};
    use windows::Media::{
        MediaPlaybackStatus, MediaPlaybackType, PlaybackPositionChangeRequestedEventArgs,
        SystemMediaTransportControls, SystemMediaTransportControlsButton,
        SystemMediaTransportControlsButtonPressedEventArgs,
        SystemMediaTransportControlsTimelineProperties,
    };
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::WinRT::ISystemMediaTransportControlsInterop;

    thread_local! {
        static SMTC: RefCell<Option<Smtc>> = const { RefCell::new(None) };
    }

    struct Smtc {
        controls: SystemMediaTransportControls,
        _btn_handler: TypedEventHandler<
            SystemMediaTransportControls,
            SystemMediaTransportControlsButtonPressedEventArgs,
        >,
        _seek_handler: TypedEventHandler<
            SystemMediaTransportControls,
            PlaybackPositionChangeRequestedEventArgs,
        >,
        last_meta: String,
        last_playing: Option<bool>,
    }

    pub fn sync_on_main(app: &AppHandle, snap: &PlayerSnap) {
        SMTC.with(|cell| {
            let mut slot = cell.borrow_mut();
            if slot.is_none() {
                use tauri::Manager;
                // 优先绑定到常驻的隐藏原生窗口：主界面 WebView 在性能模式下会被销毁重建，SMTC 不能跟着断
                let mut hwnd = None;
                if let Some(win) = app.get_window("smtc-host") {
                    hwnd = win.hwnd().ok();
                }
                if hwnd.is_none() {
                    if let Some(win) = app.get_webview_window("main") {
                        hwnd = win.hwnd().ok();
                    }
                }
                if let Some(h) = hwnd {
                    if let Ok(s) = Smtc::new(app, h.0 as isize) {
                        *slot = Some(s);
                    }
                }
            }
            if let Some(s) = slot.as_mut() {
                let _ = s.push(snap);
            }
        });
    }

    impl Smtc {
        fn new(app: &AppHandle, hwnd: isize) -> windows::core::Result<Self> {
            unsafe {
                let interop: ISystemMediaTransportControlsInterop = factory::<SystemMediaTransportControls, ISystemMediaTransportControlsInterop>()?;
                let controls: SystemMediaTransportControls =
                    interop.GetForWindow(HWND(hwnd as *mut c_void))?;

                controls.SetIsEnabled(true)?;
                controls.SetIsPlayEnabled(true)?;
                controls.SetIsPauseEnabled(true)?;
                controls.SetIsNextEnabled(true)?;
                controls.SetIsPreviousEnabled(true)?;
                controls.SetIsStopEnabled(false)?;
                controls.SetIsFastForwardEnabled(false)?;
                controls.SetIsRewindEnabled(false)?;

                let app_btn = app.clone();
                let btn_handler = TypedEventHandler::<
                    SystemMediaTransportControls,
                    SystemMediaTransportControlsButtonPressedEventArgs,
                >::new(move |_sender, args| {
                    if let Some(args) = args.as_ref() {
                        let b = args.Button()?;
                        let act = if b == SystemMediaTransportControlsButton::Play {
                            "play"
                        } else if b == SystemMediaTransportControlsButton::Pause
                            || b == SystemMediaTransportControlsButton::Stop
                        {
                            "pause"
                        } else if b == SystemMediaTransportControlsButton::Next {
                            "next"
                        } else if b == SystemMediaTransportControlsButton::Previous {
                            "prev"
                        } else {
                            ""
                        };
                        if !act.is_empty() {
                            crate::handle_media_action(&app_btn, act, None);
                        }
                    }
                    Ok(())
                });
                controls.ButtonPressed(&btn_handler)?;

                let app_seek = app.clone();
                let seek_handler = TypedEventHandler::<
                    SystemMediaTransportControls,
                    PlaybackPositionChangeRequestedEventArgs,
                >::new(move |_sender, args| {
                    if let Some(args) = args.as_ref() {
                        let ts = args.RequestedPlaybackPosition()?;
                        let secs = ts.Duration as f64 / 10_000_000.0;
                        crate::handle_media_action(&app_seek, "seek", Some(secs));
                    }
                    Ok(())
                });
                controls.PlaybackPositionChangeRequested(&seek_handler)?;

                Ok(Self {
                    controls,
                    _btn_handler: btn_handler,
                    _seek_handler: seek_handler,
                    last_meta: String::new(),
                    last_playing: None,
                })
            }
        }

        fn push(&mut self, snap: &PlayerSnap) -> windows::core::Result<()> {
            let use_lyric = snap.lyric_title && !snap.lyric.trim().is_empty();
            let title = if use_lyric {
                snap.lyric.trim().to_string()
            } else if snap.title.trim().is_empty() {
                "Milayer".to_string()
            } else {
                snap.title.clone()
            };
            let artist = if use_lyric {
                format!("{}-{}", snap.title.trim(), snap.artist.trim())
            } else if snap.artist.trim().is_empty() {
                "YinXue Milayer".to_string()
            } else {
                snap.artist.clone()
            };
            let meta_key = format!("{title}\u{1f}{artist}");
            if meta_key != self.last_meta {
                self.last_meta = meta_key;
                let updater = self.controls.DisplayUpdater()?;
                updater.SetType(MediaPlaybackType::Music)?;
                updater.SetAppMediaId(&HSTRING::from("Milayer.Desktop"))?;
                let props = updater.MusicProperties()?;
                props.SetTitle(&HSTRING::from(title.as_str()))?;
                props.SetArtist(&HSTRING::from(artist.as_str()))?;
                props.SetAlbumTitle(&HSTRING::from("YinXue Milayer"))?;
                updater.Update()?;
            }

            if self.last_playing != Some(snap.playing) {
                self.last_playing = Some(snap.playing);
                self.controls.SetPlaybackStatus(if snap.playing {
                    MediaPlaybackStatus::Playing
                } else {
                    MediaPlaybackStatus::Paused
                })?;
            }

            let dur = if snap.duration.is_finite() && snap.duration > 0.0 { snap.duration } else { 0.0 };
            let pos = if snap.position.is_finite() && snap.position > 0.0 {
                snap.position.min(dur.max(snap.position))
            } else { 0.0 };
            let to_ticks = |s: f64| TimeSpan { Duration: (s * 10_000_000.0) as i64 };
            if let Ok(tl) = SystemMediaTransportControlsTimelineProperties::new() {
                let _ = tl.SetStartTime(TimeSpan { Duration: 0 });
                let _ = tl.SetMinSeekTime(TimeSpan { Duration: 0 });
                let _ = tl.SetEndTime(to_ticks(dur));
                let _ = tl.SetMaxSeekTime(to_ticks(dur));
                let _ = tl.SetPosition(to_ticks(pos));
                let _ = self.controls.UpdateTimelineProperties(&tl);
            }
            Ok(())
        }
    }
}
