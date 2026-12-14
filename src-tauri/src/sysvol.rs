//! 系统音量：手机遥控调的是电脑本身的音量，不是播放器内部音量。
//! Windows 走 Core Audio（IAudioEndpointVolume），Linux 走 pactl/amixer，
//! macOS 走 osascript。轮询线程每 700ms 同步一次，外部改了音量手机也能看到。

use std::sync::{Arc, Mutex};

#[derive(Clone)]
pub struct SysVolume {
    level: Arc<Mutex<f64>>,
    muted: Arc<Mutex<bool>>,
}

impl SysVolume {
    pub fn new() -> Self {
        let me = Self {
            level: Arc::new(Mutex::new(0.8)),
            muted: Arc::new(Mutex::new(false)),
        };
        let bg = me.clone();
        std::thread::Builder::new()
            .name("milayer-sysvol".into())
            .spawn(move || loop {
                if let Some((v, m)) = platform::read() {
                    if let Ok(mut g) = bg.level.lock() {
                        *g = v;
                    }
                    if let Ok(mut g) = bg.muted.lock() {
                        *g = m;
                    }
                }
                std::thread::sleep(std::time::Duration::from_millis(700));
            })
            .ok();
        me
    }

    pub fn level(&self) -> f64 {
        self.level.lock().map(|g| *g).unwrap_or(0.8)
    }

    pub fn muted(&self) -> bool {
        self.muted.lock().map(|g| *g).unwrap_or(false)
    }

    pub fn set(&self, v: f64) {
        let v = v.clamp(0.0, 1.0);
        platform::write(v);
        /* 拖动音量就当作要出声：顺手把系统静音解开 */
        if v > 0.0 {
            platform::write_mute(false);
        }
        if let Ok(mut g) = self.level.lock() {
            *g = v;
        }
        if let Ok(mut g) = self.muted.lock() {
            *g = v <= 0.0;
        }
    }

    pub fn set_mute(&self, on: bool) {
        platform::write_mute(on);
        if let Ok(mut g) = self.muted.lock() {
            *g = on;
        }
    }
}

#[tauri::command]
pub fn system_volume(vol: tauri::State<'_, SysVolume>) -> serde_json::Value {
    serde_json::json!({ "level": vol.level(), "muted": vol.muted() })
}

#[tauri::command]
pub fn system_volume_set(vol: tauri::State<'_, SysVolume>, level: f64) {
    vol.set(level);
}

#[tauri::command]
pub fn system_volume_mute(vol: tauri::State<'_, SysVolume>, muted: bool) {
    vol.set_mute(muted);
}

#[cfg(windows)]
mod platform {
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{eMultimedia, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED};

    fn endpoint() -> Option<IAudioEndpointVolume> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let enumerator: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
            let device = enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia).ok()?;
            device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None).ok()
        }
    }

    pub fn read() -> Option<(f64, bool)> {
        let e = endpoint()?;
        unsafe {
            let v = e.GetMasterVolumeLevelScalar().ok()? as f64;
            let m = e.GetMute().ok()?.as_bool();
            Some((v, m))
        }
    }

    pub fn write(v: f64) {
        if let Some(e) = endpoint() {
            unsafe {
                let _ = e.SetMasterVolumeLevelScalar(v as f32, std::ptr::null());
            }
        }
    }

    pub fn write_mute(on: bool) {
        if let Some(e) = endpoint() {
            unsafe {
                let _ = e.SetMute(on, std::ptr::null());
            }
        }
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use std::process::Command;

    fn run(args: &[&str]) -> Option<String> {
        let out = Command::new(args[0]).args(&args[1..]).output().ok()?;
        if !out.status.success() {
            return None;
        }
        Some(String::from_utf8_lossy(&out.stdout).into_owned())
    }

    pub fn read() -> Option<(f64, bool)> {
        let text = run(&["pactl", "get-sink-volume", "@DEFAULT_SINK@"])?;
        let pct = text
            .split('%')
            .next()
            .and_then(|head| head.rsplit(' ').next())
            .and_then(|n| n.trim().parse::<f64>().ok())?;
        let mute = run(&["pactl", "get-sink-mute", "@DEFAULT_SINK@"])
            .map(|s| s.to_lowercase().contains("yes"))
            .unwrap_or(false);
        Some(((pct / 100.0).clamp(0.0, 1.0), mute))
    }

    pub fn write(v: f64) {
        let pct = (v * 100.0).round().clamp(0.0, 100.0) as i32;
        let _ = Command::new("pactl")
            .args(["set-sink-volume", "@DEFAULT_SINK@", &format!("{pct}%")])
            .status();
    }

    pub fn write_mute(on: bool) {
        let _ = Command::new("pactl")
            .args(["set-sink-mute", "@DEFAULT_SINK@", if on { "1" } else { "0" }])
            .status();
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use std::process::Command;

    pub fn read() -> Option<(f64, bool)> {
        let out = Command::new("osascript")
            .args(["-e", "output volume of (get volume settings)"])
            .output()
            .ok()?;
        let v = String::from_utf8_lossy(&out.stdout).trim().parse::<f64>().ok()?;
        let m = Command::new("osascript")
            .args(["-e", "output muted of (get volume settings)"])
            .output()
            .ok()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim() == "true")
            .unwrap_or(false);
        Some(((v / 100.0).clamp(0.0, 1.0), m))
    }

    pub fn write(v: f64) {
        let pct = (v * 100.0).round().clamp(0.0, 100.0) as i32;
        let _ = Command::new("osascript")
            .args(["-e", &format!("set volume output volume {pct}")])
            .status();
    }

    pub fn write_mute(on: bool) {
        let _ = Command::new("osascript")
            .args(["-e", &format!("set volume output muted {}", if on { "true" } else { "false" })])
            .status();
    }
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
mod platform {
    pub fn read() -> Option<(f64, bool)> {
        None
    }
    pub fn write(_v: f64) {}
    pub fn write_mute(_on: bool) {}
}