//! Rust 原生音频播放引擎。
//!
//! 职责：
//! - 播放列表在 Rust 侧维护，自动切歌（无缝 / 交叉淡化）
//! - Symphonia 解码 MP3/AAC/M4A/FLAC/OGG/WAV 等，输出到 Windows WASAPI（cpal）
//! - 10 段均衡器 + 预增益 + 软限幅
//! - 在线曲目由后端解析 URL 后下载到本地缓存（带 Range 的代理不在关键路径上）
//!
//! 音频输出回调线程独占 Mixer；控制面通过 mpsc 下发命令，状态写入共享 EngineStatus，
//! 协调线程负责预下载当前/下一首、同步自动切歌后的索引并向前端广播状态事件。

mod deck;
mod eq;
mod mixer;
mod output;

use std::path::{Path, PathBuf};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use eq::EqConfig;
use mixer::{AudioCmd, Mixer};

#[derive(Clone, Debug)]
pub struct EngineStatus {
    pub supported: bool,
    pub ready: bool,
    pub playing: bool,
    pub buffering: bool,
    pub position: f64,
    pub duration: f64,
    pub current: i32,
    pub next: i32,
    pub volume: f64,
    pub crossfade: f64,
    pub ended: bool,
    pub error: String,
    pub title: String,
    pub sample_rate: u32,
    pub channels: u16,
}

impl Default for EngineStatus {
    fn default() -> Self {
        Self {
            supported: cfg!(windows),
            ready: false,
            playing: false,
            buffering: false,
            position: 0.0,
            duration: 0.0,
            current: -1,
            next: -1,
            volume: 0.8,
            crossfade: 0.0,
            ended: false,
            error: String::new(),
            title: String::new(),
            sample_rate: 0,
            channels: 0,
        }
    }
}

// 用显式 Serialize 输出驼峰字段，前端直接消费
impl Serialize for EngineStatus {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        use serde::ser::SerializeStruct;
        let mut s = serializer.serialize_struct("EngineStatus", 15)?;
        s.serialize_field("supported", &self.supported)?;
        s.serialize_field("ready", &self.ready)?;
        s.serialize_field("playing", &self.playing)?;
        s.serialize_field("buffering", &self.buffering)?;
        s.serialize_field("position", &self.position)?;
        s.serialize_field("duration", &self.duration)?;
        s.serialize_field("current", &self.current)?;
        s.serialize_field("next", &self.next)?;
        s.serialize_field("volume", &self.volume)?;
        s.serialize_field("crossfade", &self.crossfade)?;
        s.serialize_field("ended", &self.ended)?;
        s.serialize_field("error", &self.error)?;
        s.serialize_field("title", &self.title)?;
        s.serialize_field("sampleRate", &self.sample_rate)?;
        s.serialize_field("channels", &self.channels)?;
        s.end()
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackItem {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub nid: String,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub duration: f64,
    #[serde(default)]
    pub insert: bool,
    #[serde(default)]
    pub radio: bool,
    #[serde(default)]
    pub cover: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueuePayload {
    #[serde(default)]
    pub tracks: Vec<TrackItem>,
    #[serde(default)]
    pub current: i32,
    #[serde(default)]
    pub mode: String,
    #[serde(default)]
    pub level: String,
    #[serde(default)]
    pub netease_cookie: String,
    #[serde(default)]
    pub qq_cookie: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EqPayload {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub bands: Vec<f32>,
    #[serde(default)]
    pub preamp: f32,
    #[serde(default = "default_true")]
    pub limiter: bool,
}

fn default_true() -> bool { true }

impl From<EqPayload> for EqConfig {
    fn from(p: EqPayload) -> Self {
        let mut bands = p.bands;
        bands.resize(10, 0.0);
        EqConfig { enabled: p.enabled, bands, preamp: p.preamp, limiter: p.limiter }
    }
}

/// 主界面重建时注入给前端的启动快照：让页面直接接上仍在后台运行的引擎。
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineBootState {
    pub status: EngineStatus,
    pub track: Option<TrackItem>,
    pub next: Option<TrackItem>,
    pub mode: String,
    pub volume: f64,
    pub queue_len: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct PrepKey {
    serial: u64,
    index: i32,
    loop_current: bool,
}

#[derive(Default)]
struct Desired {
    playlist: Vec<TrackItem>,
    current: i32,
    current_key: String,
    mode: String,
    level: String,
    ncm_cookie: String,
    qq_cookie: String,
    playing: bool,
    serial: u64,
    loading_current: Option<(u64, i32)>,
    loaded_current: Option<(u64, i32)>,
    loaded_path: Option<(u64, i32, PathBuf, f64)>,
    loading_next: Option<PrepKey>,
    preloaded_next: Option<PrepKey>,
    failed_current: Option<(u64, i32)>,
    failed_next: Option<PrepKey>,
    pending_seek: Option<f64>,
    volume: f64,
    crossfade: f64,
    eq: EqConfig,
    last_status_current: i32,
}

struct Inner {
    app: AppHandle,
    desired: Mutex<Desired>,
    status: Arc<Mutex<EngineStatus>>,
    tx: Mutex<Option<Sender<AudioCmd>>>,
    cache_dir: PathBuf,
    client: reqwest::Client,
}

pub struct AudioEngine {
    inner: Arc<Inner>,
}

impl AudioEngine {
    pub fn new(app: AppHandle) -> Self {
        let cache_dir = app
            .path()
            .app_cache_dir()
            .unwrap_or_else(|_| std::env::temp_dir().join("milayer"))
            .join("audio-cache");
        let _ = std::fs::create_dir_all(&cache_dir);
        cleanup_cache(&cache_dir);
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 Milayer/1.0")
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        let status = Arc::new(Mutex::new(EngineStatus::default()));
        let inner = Arc::new(Inner {
            app: app.clone(),
            desired: Mutex::new(Desired {
                mode: "loop".into(),
                level: "standard".into(),
                volume: 0.8,
                serial: 1,
                last_status_current: -2,
                ..Default::default()
            }),
            status,
            tx: Mutex::new(None),
            cache_dir,
            client,
        });
        let coord = inner.clone();
        let _ = std::thread::Builder::new()
            .name("milayer-audio-coord".into())
            .spawn(move || coordinator_loop(coord));
        Self { inner }
    }

    fn ensure_worker(&self) -> Result<Sender<AudioCmd>, String> {
        // 锁顺序约定：desired -> tx / status，任何地方都不能持有 tx 再等 desired
        let (vol, xf, eq) = {
            let d = self.inner.desired.lock().unwrap();
            (d.volume, d.crossfade, d.eq.clone())
        };
        let mut guard = self.inner.tx.lock().unwrap();
        if let Some(tx) = guard.as_ref() {
            return Ok(tx.clone());
        }
        let (tx, rx) = std::sync::mpsc::channel::<AudioCmd>();
        output::spawn_output(self.inner.status.clone(), rx)?;
        let _ = tx.send(AudioCmd::SetVolume(vol));
        let _ = tx.send(AudioCmd::SetCrossfade(xf));
        let _ = tx.send(AudioCmd::SetEq(eq));
        *guard = Some(tx.clone());
        Ok(tx)
    }

    fn set_queue(&self, payload: QueuePayload) -> Result<(), String> {
        let tracks = payload.tracks;
        let valid = payload.current >= 0 && (payload.current as usize) < tracks.len();
        let new_current = if valid { payload.current } else { -1 };
        let new_key = if valid { track_key(&tracks[new_current as usize]) } else { String::new() };
        let mut d = self.inner.desired.lock().unwrap();
        let same = new_current >= 0 && d.current == new_current && d.current_key == new_key;
        // 当前曲目身份没变、只是前面删了歌导致索引前移：保留正在播放的 Deck，不重新加载
        let shift = !same
            && new_current >= 0
            && new_current != d.current
            && new_key == d.current_key
            && d.loaded_current == Some((d.serial, d.current));
        let old_idx = d.current;
        d.playlist = tracks;
        d.mode = if payload.mode.is_empty() { "loop".into() } else { payload.mode };
        d.level = if payload.level.is_empty() { "standard".into() } else { payload.level };
        d.ncm_cookie = payload.netease_cookie;
        d.qq_cookie = payload.qq_cookie;
        if shift {
            d.current = new_current;
            d.loaded_current = Some((d.serial, new_current));
            if let Some((s, _, p, h)) = d.loaded_path.take() {
                if s == d.serial { d.loaded_path = Some((s, new_current, p, h)); }
            }
            if let Some((s, i)) = d.loading_current {
                if s == d.serial && i == old_idx { d.loading_current = Some((s, new_current)); }
            }
            if let Some(tx) = self.inner.tx.lock().unwrap().as_ref() {
                let _ = tx.send(AudioCmd::SetCurrentIndex(new_current));
            }
        } else if !same {
            d.serial = d.serial.wrapping_add(1);
            d.current = new_current;
            d.current_key = new_key;
            d.loading_current = None;
            d.loaded_current = None;
            d.loaded_path = None;
            d.loading_next = None;
            d.preloaded_next = None;
            d.failed_current = None;
            d.failed_next = None;
            d.pending_seek = None;
            if new_current < 0 {
                d.playing = false;
            }
            if let Ok(mut st) = self.inner.status.lock() {
                st.error.clear();
                st.ended = false;
                st.buffering = false;
                st.title = if new_current >= 0 {
                    // title filled below after locking again safely
                    String::new()
                } else {
                    String::new()
                };
            }
        }
        Ok(())
    }

    pub(crate) fn play(&self) -> Result<(), String> {
        let tx = self.ensure_worker()?;
        let mut d = self.inner.desired.lock().unwrap();
        // 上一次加载报错后重试：清掉错误标记，让协调线程重新准备
        let err = self.inner.status.lock().map(|s| !s.ready && !s.error.is_empty()).unwrap_or(false);
        if err {
            d.loaded_current = None;
            d.loaded_path = None;
            d.loading_current = None;
            d.failed_current = None;
            if let Ok(mut st) = self.inner.status.lock() {
                st.error.clear();
            }
        }
        d.playing = true;
        if d.current >= 0 {
            if let Some((s, i)) = d.failed_current {
                if s == d.serial && i == d.current {
                    d.failed_current = None;
                }
            }
        }
        let key = (d.serial, d.current);
        if d.current >= 0 && d.loaded_current == Some(key) {
            let _ = tx.send(AudioCmd::Play);
        }
        Ok(())
    }

    pub(crate) fn pause(&self) -> Result<(), String> {
        let mut d = self.inner.desired.lock().unwrap();
        d.playing = false;
        if let Some(tx) = self.inner.tx.lock().unwrap().as_ref() {
            let _ = tx.send(AudioCmd::Pause);
        }
        Ok(())
    }

    fn stop(&self) -> Result<(), String> {
        let mut d = self.inner.desired.lock().unwrap();
        d.playing = false;
        d.serial = d.serial.wrapping_add(1);
        d.current = -1;
        d.current_key.clear();
        d.playlist.clear();
        d.loading_current = None;
        d.loaded_current = None;
        d.loaded_path = None;
        d.loading_next = None;
        d.preloaded_next = None;
        d.failed_current = None;
        d.failed_next = None;
        d.pending_seek = None;
        if let Some(tx) = self.inner.tx.lock().unwrap().as_ref() {
            let _ = tx.send(AudioCmd::Stop);
        }
        if let Ok(mut st) = self.inner.status.lock() {
            st.ready = false;
            st.playing = false;
            st.buffering = false;
            st.position = 0.0;
            st.duration = 0.0;
            st.current = -1;
            st.next = -1;
            st.ended = false;
            st.error.clear();
            st.title.clear();
        }
        Ok(())
    }

    pub(crate) fn seek(&self, secs: f64) -> Result<(), String> {
        let secs = secs.max(0.0);
        let mut d = self.inner.desired.lock().unwrap();
        // 只有目标曲目已经下发过 Load 才能直接 seek；否则记成 pending_seek，等 Load 时作为 start_at
        let loaded = d.current >= 0 && d.loaded_current == Some((d.serial, d.current));
        let tx = self.inner.tx.lock().unwrap().clone();
        if loaded {
            if let Some(tx) = tx {
                let _ = tx.send(AudioCmd::Seek(secs));
                d.pending_seek = None;
            } else {
                d.pending_seek = Some(secs);
            }
        } else {
            d.pending_seek = Some(secs);
        }
        drop(d);
        if let Ok(mut st) = self.inner.status.lock() {
            st.position = secs;
        }
        Ok(())
    }

    fn set_volume(&self, volume: f64) -> Result<(), String> {
        let v = volume.clamp(0.0, 1.0);
        {
            let mut d = self.inner.desired.lock().unwrap();
            d.volume = v;
            if let Some(tx) = self.inner.tx.lock().unwrap().as_ref() {
                let _ = tx.send(AudioCmd::SetVolume(v));
            }
        }
        if let Ok(mut st) = self.inner.status.lock() {
            st.volume = v;
        }
        Ok(())
    }

    fn set_crossfade(&self, secs: f64) -> Result<(), String> {
        let s = secs.clamp(0.0, 30.0);
        {
            let mut d = self.inner.desired.lock().unwrap();
            d.crossfade = s;
            if let Some(tx) = self.inner.tx.lock().unwrap().as_ref() {
                let _ = tx.send(AudioCmd::SetCrossfade(s));
            }
        }
        if let Ok(mut st) = self.inner.status.lock() {
            st.crossfade = s;
        }
        Ok(())
    }

    fn set_eq(&self, cfg: EqConfig) -> Result<(), String> {
        let mut d = self.inner.desired.lock().unwrap();
        d.eq = cfg.clone();
        if let Some(tx) = self.inner.tx.lock().unwrap().as_ref() {
            let _ = tx.send(AudioCmd::SetEq(cfg));
        }
        Ok(())
    }

    fn get_status(&self) -> EngineStatus {
        self.inner
            .status
            .lock()
            .map(|s| s.clone())
            .unwrap_or_default()
    }

    /// 后台与主界面重建共用的公开快照（锁顺序：desired -> status）。
    pub fn boot_state(&self) -> EngineBootState {
        let d = self.inner.desired.lock().unwrap();
        let status = self
            .inner
            .status
            .lock()
            .map(|s| s.clone())
            .unwrap_or_default();
        let n = d.playlist.len();
        let idx = d.current;
        let track = if idx >= 0 && (idx as usize) < n {
            Some(d.playlist[idx as usize].clone())
        } else {
            None
        };
        let next = if idx >= 0 && (idx as usize) < n {
            match compute_next(&d.playlist, idx as usize, &d.mode) {
                NextAction::Track(j) | NextAction::LoopCurrent(j) if j >= 0 && (j as usize) < n => {
                    Some(d.playlist[j as usize].clone())
                }
                NextAction::None if n > 0 && d.mode != "one" => Some(d.playlist[0].clone()),
                _ => None,
            }
        } else {
            None
        };
        EngineBootState {
            status,
            track,
            next,
            mode: d.mode.clone(),
            volume: d.volume,
            queue_len: n,
        }
    }

    /// 托盘 / 系统媒体键在无主窗口时直接控制引擎：切播放暂停。
    pub(crate) fn toggle(&self) -> Result<(), String> {
        let active = self
            .inner
            .status
            .lock()
            .map(|s| s.playing || s.buffering)
            .unwrap_or(false);
        if active {
            self.pause()
        } else {
            self.play()
        }
    }

    /// 托盘 / 系统媒体键在无主窗口时直接切歌；行为对齐前端 step()。
    pub(crate) fn skip(&self, delta: i32) -> Result<(), String> {
        // 先确保输出线程已启动，否则后台切歌后 prepare_current 拿不到控制通道会卡住
        self.ensure_worker()?;
        let mut d = self.inner.desired.lock().unwrap();
        let n = d.playlist.len() as i32;
        if n <= 0 {
            return Ok(());
        }
        let cur = if d.current >= 0 && d.current < n { d.current } else { 0 };
        let target = if d.mode == "shuffle" && n > 1 {
            let mut j = cur;
            for _ in 0..8 {
                j = (rand::random::<u32>() % (n as u32)) as i32;
                if j != cur {
                    break;
                }
            }
            if j == cur { (cur + 1) % n } else { j }
        } else if delta >= 0 {
            (cur + 1) % n
        } else {
            (cur - 1 + n) % n
        };
        d.serial = d.serial.wrapping_add(1);
        d.current = target;
        d.current_key = track_key(&d.playlist[target as usize]);
        d.loading_current = None;
        d.loaded_current = None;
        d.loaded_path = None;
        d.loading_next = None;
        d.preloaded_next = None;
        d.failed_current = None;
        d.failed_next = None;
        d.pending_seek = None;
        d.playing = true;
        if let Ok(mut st) = self.inner.status.lock() {
            st.ended = false;
            st.error.clear();
        }
        if let Some(tx) = self.inner.tx.lock().unwrap().as_ref() {
            // 先静音旧曲，等协调线程准备好新曲再 Load（避免下载期间旧曲继续响）
            let _ = tx.send(AudioCmd::Pause);
            let _ = tx.send(AudioCmd::ClearNext);
        }
        Ok(())
    }
}

#[tauri::command]
pub fn audio_engine_supported() -> bool {
    cfg!(windows)
}

#[tauri::command]
pub fn audio_engine_set_queue(state: tauri::State<'_, AudioEngine>, payload: QueuePayload) -> Result<(), String> {
    state.set_queue(payload)
}

#[tauri::command]
pub fn audio_engine_play(state: tauri::State<'_, AudioEngine>) -> Result<(), String> {
    state.play()
}

#[tauri::command]
pub fn audio_engine_pause(state: tauri::State<'_, AudioEngine>) -> Result<(), String> {
    state.pause()
}

#[tauri::command]
pub fn audio_engine_stop(state: tauri::State<'_, AudioEngine>) -> Result<(), String> {
    state.stop()
}

#[tauri::command]
pub fn audio_engine_seek(state: tauri::State<'_, AudioEngine>, secs: f64) -> Result<(), String> {
    state.seek(secs)
}

#[tauri::command]
pub fn audio_engine_set_volume(state: tauri::State<'_, AudioEngine>, volume: f64) -> Result<(), String> {
    state.set_volume(volume)
}

#[tauri::command]
pub fn audio_engine_set_crossfade(state: tauri::State<'_, AudioEngine>, secs: f64) -> Result<(), String> {
    state.set_crossfade(secs)
}

#[tauri::command]
pub fn audio_engine_set_eq(state: tauri::State<'_, AudioEngine>, cfg: EqPayload) -> Result<(), String> {
    state.set_eq(cfg.into())
}

#[tauri::command]
pub fn audio_engine_get_status(state: tauri::State<'_, AudioEngine>) -> EngineStatus {
    state.get_status()
}

#[tauri::command]
pub fn audio_engine_boot_state(state: tauri::State<'_, AudioEngine>) -> EngineBootState {
    state.boot_state()
}

fn track_key(t: &TrackItem) -> String {
    if !t.id.is_empty() {
        return t.id.clone();
    }
    format!("{}|{}|{}", t.source, t.nid, t.url.as_deref().unwrap_or(""))
}

enum NextAction {
    None,
    LoopCurrent(i32),
    Track(i32),
}

fn compute_next(playlist: &[TrackItem], idx: usize, mode: &str) -> NextAction {
    let n = playlist.len();
    if n == 0 || idx >= n {
        return NextAction::None;
    }
    if mode == "one" {
        return NextAction::LoopCurrent(idx as i32);
    }
    let cur = &playlist[idx];
    if mode == "shuffle" {
        if n <= 1 {
            return if !cur.nid.is_empty() && !cur.insert { NextAction::None } else { NextAction::Track(0) };
        }
        let mut j = idx;
        for _ in 0..8 {
            j = rand::random::<usize>() % n;
            if j != idx {
                break;
            }
        }
        return NextAction::Track(j as i32);
    }
    // loop 模式
    if cur.insert {
        return NextAction::Track(if idx + 1 < n { (idx + 1) as i32 } else { 0 });
    }
    if idx + 1 >= n {
        // 普通队列末尾 / 随心听末尾交给前端 onEnded 去续尾巴（推荐链）
        if !cur.nid.is_empty() || cur.radio {
            return NextAction::None;
        }
        return NextAction::Track(0);
    }
    NextAction::Track((idx + 1) as i32)
}

enum PrepJob {
    Current { serial: u64, index: i32 },
    Next { key: PrepKey },
}

fn coordinator_loop(inner: Arc<Inner>) {
    let mut last_emit = Instant::now() - Duration::from_secs(1);
    loop {
        std::thread::sleep(Duration::from_millis(40));
        tick(&inner);
        if last_emit.elapsed() >= Duration::from_millis(90) {
            last_emit = Instant::now();
            let st = inner.status.lock().map(|s| s.clone()).unwrap_or_default();
            let _ = tauri::Emitter::emit(&inner.app, "milayer://audio-state", st);
        }
    }
}

fn tick(inner: &Arc<Inner>) {
    let st = inner
        .status
        .lock()
        .map(|s| s.clone())
        .unwrap_or_default();
    let mut jobs: Vec<PrepJob> = Vec::new();
    let mut cmds: Vec<AudioCmd> = Vec::new();
    let mut title_update: Option<String> = None;
    let mut current_done = false;

    let main_present = inner.app.get_webview_window("main").is_some();

    {
        let mut d = inner.desired.lock().unwrap();

        // 自动切歌同步：输出层 current 变成了下一首（交叉淡化交接 / 无缝切歌）
        if st.current != d.last_status_current {
            d.last_status_current = st.current;
            if st.current >= 0
                && st.current != d.current
                && (st.current as usize) < d.playlist.len()
                && d.loaded_current == Some((d.serial, d.current))
                && !st.buffering
            {
                let idx = st.current;
                d.current = idx;
                d.current_key = track_key(&d.playlist[idx as usize]);
                d.loaded_current = Some((d.serial, idx));
                d.loaded_path = None;
                d.loading_current = None;
                d.loading_next = None;
                d.preloaded_next = None;
                d.pending_seek = None;
                d.failed_current = None;
                d.failed_next = None;
                d.playing = st.playing;
                title_update = Some(d.playlist[idx as usize].name.clone());
            }
        }

        // 后台无主界面且下一首没来得及预加载：曲目自然播完后直接推进到下一首并重新加载
        if !main_present && d.playing && st.ended && !st.buffering && !d.playlist.is_empty() {
            let cur_idx = if d.current >= 0 && (d.current as usize) < d.playlist.len() {
                d.current as usize
            } else {
                0
            };
            let mut nx = compute_next(&d.playlist, cur_idx, &d.mode);
            if matches!(nx, NextAction::None) {
                nx = NextAction::Track(0);
            }
            let target = match nx {
                NextAction::Track(j) | NextAction::LoopCurrent(j) => j,
                NextAction::None => 0,
            };
            d.serial = d.serial.wrapping_add(1);
            d.current = target;
            d.current_key = track_key(&d.playlist[target as usize]);
            d.loading_current = None;
            d.loaded_current = None;
            d.loaded_path = None;
            d.loading_next = None;
            d.preloaded_next = None;
            d.failed_current = None;
            d.failed_next = None;
            d.pending_seek = None;
            d.playing = true;
            if let Some(tx) = inner.tx.lock().unwrap().as_ref() {
                let _ = tx.send(AudioCmd::Pause);
                let _ = tx.send(AudioCmd::ClearNext);
            }
            if let Ok(mut s2) = inner.status.lock() {
                s2.ended = false;
                s2.playing = false;
                s2.ready = false;
            }
        }

        let serial = d.serial;
        let idx = d.current;
        let valid = idx >= 0 && (idx as usize) < d.playlist.len();
        if valid && title_update.is_none() {
            let title = d.playlist[idx as usize].name.clone();
            if title != st.title {
                title_update = Some(title);
            }
        }

        if d.playing && valid {
            let key = (serial, idx);
            if d.loaded_current != Some(key)
                && d.loading_current != Some(key)
                && d.failed_current != Some(key)
            {
                d.loading_current = Some(key);
                jobs.push(PrepJob::Current { serial, index: idx });
            } else if d.loaded_current == Some(key) {
                let mut next = compute_next(&d.playlist, idx as usize, &d.mode);
                // 主界面已销毁时没有前端 onEnded 接管队列末尾：后台直接循环回开头保持音乐不断
                if !main_present && matches!(next, NextAction::None) && !d.playlist.is_empty() {
                    next = NextAction::Track(0);
                }
                let target: Option<PrepKey> = match next {
                    NextAction::None => None,
                    NextAction::LoopCurrent(i) => Some(PrepKey { serial, index: i, loop_current: true }),
                    NextAction::Track(j) => Some(PrepKey { serial, index: j, loop_current: false }),
                };
                if let Some(k) = d.preloaded_next {
                    if Some(k) != target {
                        cmds.push(AudioCmd::ClearNext);
                        d.preloaded_next = None;
                    }
                }
                if let Some(k) = d.loading_next {
                    if Some(k) != target {
                        d.loading_next = None;
                    }
                }
                if let Some(k) = target {
                    if d.preloaded_next == Some(k) {
                        // 已就绪
                    } else if d.loading_next == Some(k) {
                        // 准备中
                    } else if d.failed_next == Some(k) {
                        // 失败后不无限重试，由 onEnded / 下一首兜底
                    } else if k.loop_current {
                        if let Some((ls, li, path, dh)) = d.loaded_path.clone() {
                            if ls == serial && li == idx {
                                cmds.push(AudioCmd::PreloadNext {
                                    path,
                                    index: k.index,
                                    duration_hint: dh,
                                    loop_current: true,
                                });
                                d.preloaded_next = Some(k);
                            } else {
                                d.loading_next = Some(k);
                                jobs.push(PrepJob::Next { key: k });
                            }
                        } else {
                            d.loading_next = Some(k);
                            jobs.push(PrepJob::Next { key: k });
                        }
                    } else {
                        d.loading_next = Some(k);
                        jobs.push(PrepJob::Next { key: k });
                    }
                }
                current_done = true;
            }
        }
        let _ = current_done;
        if !cmds.is_empty() {
            if let Some(tx) = inner.tx.lock().unwrap().as_ref() {
                for c in cmds.drain(..) {
                    let _ = tx.send(c);
                }
            }
        }
    }

    if let Some(title) = title_update {
        if let Ok(mut s) = inner.status.lock() {
            s.title = title;
        }
    }

    for job in jobs {
        let inner2 = inner.clone();
        tauri::async_runtime::spawn(async move {
            match job {
                PrepJob::Current { serial, index } => prepare_current(inner2, serial, index).await,
                PrepJob::Next { key } => prepare_next(inner2, key).await,
            }
        });
    }
}

async fn prepare_current(inner: Arc<Inner>, serial: u64, index: i32) {
    let snap = {
        let d = inner.desired.lock().unwrap();
        if d.serial != serial || d.current != index {
            return;
        }
        let Some(track) = d.playlist.get(index as usize).cloned() else {
            return;
        };
        let cookie = if track.source == "qq" { d.qq_cookie.clone() } else { d.ncm_cookie.clone() };
        (track, cookie, d.level.clone())
    };
    if let Ok(mut st) = inner.status.lock() {
        st.buffering = true;
        st.error.clear();
    }
    match resolve_to_local(&inner, &snap.0, &snap.1, &snap.2).await {
        Ok((path, hint)) => {
            let mut sent = false;
            {
                let mut d = inner.desired.lock().unwrap();
                if d.serial != serial || d.current != index || d.loading_current != Some((serial, index)) {
                    return;
                }
                d.loading_current = None;
                d.loaded_current = Some((serial, index));
                d.loaded_path = Some((serial, index, path.clone(), hint));
                let start_at = d.pending_seek.take().unwrap_or(0.0);
                let play = d.playing;
                let tx = inner.tx.lock().unwrap().clone();
                if let Some(tx) = tx {
                    // 与 loaded_current 同一临界区发命令，避免下一首预加载命令抢在 Load 前面
                    let _ = tx.send(AudioCmd::Load {
                        path,
                        index,
                        start_at,
                        playing: play,
                        duration_hint: hint,
                    });
                    sent = true;
                } else if d.serial == serial && d.current == index {
                    // 输出线程尚未启动（例如队列在未播放时被同步），释放标记等待下次 play
                    d.loaded_current = None;
                    d.loaded_path = None;
                }
            }
            if sent {
                if let Ok(mut st) = inner.status.lock() {
                    st.buffering = false;
                    st.error.clear();
                }
            }
        }
        Err(e) => {
            {
                let mut d = inner.desired.lock().unwrap();
                if d.serial == serial && d.current == index {
                    d.loading_current = None;
                    d.failed_current = Some((serial, index));
                    d.playing = false;
                }
            }
            if let Ok(mut st) = inner.status.lock() {
                st.buffering = false;
                st.playing = false;
                st.ready = false;
                st.error = e;
            }
        }
    }
}

async fn prepare_next(inner: Arc<Inner>, key: PrepKey) {
    let snap = {
        let d = inner.desired.lock().unwrap();
        if d.loading_next != Some(key) || d.serial != key.serial {
            return;
        }
        let Some(track) = d.playlist.get(key.index as usize).cloned() else {
            return;
        };
        let cookie = if track.source == "qq" { d.qq_cookie.clone() } else { d.ncm_cookie.clone() };
        (track, cookie, d.level.clone())
    };
    match resolve_to_local(&inner, &snap.0, &snap.1, &snap.2).await {
        Ok((path, hint)) => {
            let mut d = inner.desired.lock().unwrap();
            if d.loading_next != Some(key) || d.serial != key.serial {
                return;
            }
            d.loading_next = None;
            d.preloaded_next = Some(key);
            let tx = inner.tx.lock().unwrap().clone();
            if let Some(tx) = tx {
                let _ = tx.send(AudioCmd::PreloadNext {
                    path,
                    index: key.index,
                    duration_hint: hint,
                    loop_current: key.loop_current,
                });
            } else if d.preloaded_next == Some(key) {
                d.preloaded_next = None;
            }
        }
        Err(_) => {
            let mut d = inner.desired.lock().unwrap();
            if d.loading_next == Some(key) {
                d.loading_next = None;
                d.failed_next = Some(key);
            }
        }
    }
}

async fn resolve_to_local(
    inner: &Arc<Inner>,
    track: &TrackItem,
    cookie: &str,
    level: &str,
) -> Result<(PathBuf, f64), String> {
    let mut raw = track.url.clone().unwrap_or_default();
    if !raw.is_empty() {
        raw = unwrap_proxy_url(&raw);
    }
    if raw.is_empty() {
        if track.nid.is_empty() {
            return Err("歌曲没有可用的播放地址".into());
        }
        raw = resolve_online_url(inner, track, cookie, level).await?;
    }
    if let Some(p) = parse_local_file(&raw) {
        if p.exists() {
            return Ok((p, track.duration));
        }
    }
    if let Some(rest) = raw.strip_prefix("file://") {
        let pb = PathBuf::from(percent_decode(rest));
        if pb.exists() {
            return Ok((pb, track.duration));
        }
        return Err(format!("本地文件不存在: {}", pb.display()));
    }
    if raw.starts_with("http://") || raw.starts_with("https://") {
        let path = download_cached(inner, &raw).await?;
        return Ok((path, track.duration));
    }
    let pb = PathBuf::from(&raw);
    if pb.exists() {
        return Ok((pb, track.duration));
    }
    Err(format!("无法打开音频地址: {raw}"))
}

async fn resolve_online_url(
    inner: &Arc<Inner>,
    track: &TrackItem,
    cookie: &str,
    level: &str,
) -> Result<String, String> {
    let base = if track.source == "qq" {
        "http://127.0.0.1:17891"
    } else {
        "http://127.0.0.1:17890"
    };
    let level = if level.is_empty() { "standard" } else { level };
    let resp = inner
        .client
        .get(format!("{base}/song/url/v1"))
        .query(&[("id", track.nid.as_str()), ("level", level), ("cookie", cookie)])
        .send()
        .await
        .map_err(|e| format!("请求音源接口失败: {e}"))?;
    let http_status = resp.status();
    let text = resp.text().await.map_err(|e| format!("读取音源接口失败: {e}"))?;
    let v: serde_json::Value = serde_json::from_str(&text)
        .map_err(|_| format!("音源接口返回异常（HTTP {http_status}）"))?;
    if let Some(url) = v.pointer("/data/0/url").and_then(|x| x.as_str()) {
        if !url.is_empty() {
            return Ok(url.to_string());
        }
    }
    let msg = v
        .get("message")
        .or_else(|| v.get("msg"))
        .and_then(|x| x.as_str())
        .unwrap_or("该歌曲暂无可用播放地址");
    Err(format!("{msg}（HTTP {http_status}）"))
}

async fn download_cached(inner: &Arc<Inner>, url: &str) -> Result<PathBuf, String> {
    let mut hasher = Sha256::new();
    hasher.update(url.as_bytes());
    let hash: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
    let dir = inner.cache_dir.clone();
    let prefix = hash.clone();
    // 已缓存过（任意扩展名）
    if let Ok(rd) = std::fs::read_dir(&dir) {
        for ent in rd.flatten() {
            let name = ent.file_name().to_string_lossy().to_string();
            if name.starts_with(&prefix) && !name.ends_with(".part") {
                let p = ent.path();
                if p.metadata().map(|m| m.len() > 0).unwrap_or(false) {
                    return Ok(p);
                }
            }
        }
    }
    let resp = inner
        .client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("下载音频失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("下载音频失败（HTTP {}）", resp.status()));
    }
    let ct = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let ext = guess_ext(url, &ct);
    let path = dir.join(format!("{hash}.{ext}"));
    let tmp = dir.join(format!("{hash}.part"));
    use futures_util::StreamExt;
    use tokio::io::AsyncWriteExt;
    let mut file = tokio::fs::File::create(&tmp)
        .await
        .map_err(|e| format!("创建缓存文件失败: {e}"))?;
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| format!("下载音频中断: {e}"))?;
        file.write_all(&bytes).await.map_err(|e| format!("写入缓存失败: {e}"))?;
    }
    file.flush().await.map_err(|e| format!("写入缓存失败: {e}"))?;
    drop(file);
    tokio::fs::rename(&tmp, &path)
        .await
        .map_err(|e| format!("保存缓存失败: {e}"))?;
    if let Ok(meta) = path.metadata() {
        if meta.len() == 0 {
            let _ = std::fs::remove_file(&path);
            return Err("下载的音频文件为空".into());
        }
    }
    Ok(path)
}

fn guess_ext(url: &str, content_type: &str) -> &'static str {
    let path = url.split('?').next().unwrap_or(url).to_ascii_lowercase();
    for ext in ["flac", "m4a", "mp3", "mp4", "aac", "wav", "ogg"] {
        if path.ends_with(&format!(".{ext}")) {
            return match ext {
                "flac" => "flac",
                "m4a" => "m4a",
                "mp3" => "mp3",
                "mp4" => "mp4",
                "aac" => "aac",
                "wav" => "wav",
                "ogg" => "ogg",
                _ => "mp3",
            };
        }
    }
    let ct = content_type.to_ascii_lowercase();
    if ct.contains("flac") {
        "flac"
    } else if ct.contains("mpeg") || ct.contains("mp3") {
        "mp3"
    } else if ct.contains("mp4") || ct.contains("m4a") || ct.contains("aac") {
        "m4a"
    } else if ct.contains("wav") {
        "wav"
    } else if ct.contains("ogg") {
        "ogg"
    } else {
        "mp3"
    }
}

fn query_param(url: &str, name: &str) -> Option<String> {
    let q = url.split_once('?')?.1;
    for pair in q.split('&') {
        if let Some(v) = pair.strip_prefix(&format!("{name}=")) {
            return Some(percent_decode(v));
        }
    }
    None
}

fn unwrap_proxy_url(url: &str) -> String {
    if url.contains("/proxy?") {
        if let Some(u) = query_param(url, "u") {
            if u.starts_with("http://") || u.starts_with("https://") {
                return u;
            }
        }
    }
    url.to_string()
}

fn parse_local_file(url: &str) -> Option<PathBuf> {
    if url.contains("/file?") {
        if let Some(p) = query_param(url, "p") {
            return Some(PathBuf::from(p));
        }
    }
    None
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let h = (bytes[i + 1] as char).to_digit(16);
            let l = (bytes[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (h, l) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn cleanup_cache(dir: &Path) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let now = SystemTime::now();
    for ent in rd.flatten() {
        let p = ent.path();
        let name = ent.file_name().to_string_lossy().to_string();
        let old = ent
            .metadata()
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| now.duration_since(t).ok())
            .map(|d| d.as_secs() > 3 * 24 * 3600)
            .unwrap_or(false);
        if old || name.ends_with(".part") {
            let _ = std::fs::remove_file(p);
        }
    }
}

// 供单元测试 / 调试使用：把输出中的混音核心导出
#[allow(dead_code)]
pub(crate) fn test_mixer(out_rate: u32) -> Mixer {
    Mixer::new(out_rate, Arc::new(Mutex::new(EngineStatus::default())))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(nid: &str, name: &str, insert: bool, radio: bool) -> TrackItem {
        TrackItem {
            id: String::new(),
            source: "netease".into(),
            nid: nid.into(),
            url: None,
            name: name.into(),
            artist: String::new(),
            duration: 0.0,
            insert,
            radio,
        }
    }

    #[test]
    fn next_index_matches_player_rules() {
        let list = vec![item("1", "a", false, false), item("2", "b", false, false)];
        assert!(matches!(compute_next(&list, 0, "loop"), NextAction::Track(1)));
        assert!(matches!(compute_next(&list, 1, "loop"), NextAction::None));
        assert!(matches!(compute_next(&list, 1, "one"), NextAction::LoopCurrent(1)));
        let ins = vec![item("1", "a", false, false), item("2", "ins", true, false), item("3", "c", false, false)];
        assert!(matches!(compute_next(&ins, 1, "loop"), NextAction::Track(2)));
        let last_ins = vec![item("1", "a", false, false), item("2", "ins", true, false)];
        assert!(matches!(compute_next(&last_ins, 1, "loop"), NextAction::Track(0)));
        let radio = vec![item("1", "a", false, false), item("2", "r", false, true)];
        assert!(matches!(compute_next(&radio, 1, "loop"), NextAction::None));
        for _ in 0..30 {
            match compute_next(&list, 0, "shuffle") {
                NextAction::Track(j) => assert_eq!(j, 1),
                _ => panic!("shuffle should advance"),
            }
        }
    }

    #[test]
    fn url_helpers() {
        assert_eq!(percent_decode("%2Fmusic%2F%E6%99%B4%E5%A4%A9.mp3"), "/music/晴天.mp3");
        let proxy = "http://127.0.0.1:54321/proxy?t=abc&u=https%3A%2F%2Fcdn.example.com%2Fa.flac%3Fx%3D1";
        assert_eq!(unwrap_proxy_url(proxy), "https://cdn.example.com/a.flac?x=1");
        assert_eq!(
            parse_local_file("http://127.0.0.1:1234/file?t=z&p=%2Ftmp%2Fa%20b.mp3").unwrap(),
            PathBuf::from("/tmp/a b.mp3")
        );
        assert_eq!(guess_ext("https://cdn.example.com/a.flac?token=1", ""), "flac");
        assert_eq!(guess_ext("https://cdn.example.com/stream?id=1", "audio/mpeg"), "mp3");
    }
}
