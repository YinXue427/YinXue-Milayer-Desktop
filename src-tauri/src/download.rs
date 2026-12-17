//! 显式歌曲下载：解析直链 → 多并发下载音频 → 写入标签/封面 → 导出同名歌词。
//!
//! 下载目录固定在可执行文件根目录下的 `music/`，下载完成后自动触发本地音乐库刷新，
//! 与播放时的临时离线缓存（`data/offline/`、`cache/audio-cache/`）互不影响。

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::backend::{NCM_PORT, QQ_PORT};
use crate::library;
use crate::state::{AllowedRoots, AppPaths, DesktopState};

const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Milayer/2.79 Safari/537.36";
const DEFAULT_CONCURRENCY: usize = 4;
const MAX_CONCURRENCY: usize = 24;
const PROBE_CONCURRENCY: usize = 6;

/// 当前 / 最近一次下载任务快照，供独立「下载管理」窗口在错过事件后补状态。
static JOB_SNAPSHOT: std::sync::Mutex<Option<serde_json::Value>> = std::sync::Mutex::new(None);

fn init_job_snapshot(job: &str, tasks: &[DownloadTask], total: usize, concurrency: usize) {
    let items: Vec<serde_json::Value> = tasks
        .iter()
        .enumerate()
        .map(|(i, t)| {
            serde_json::json!({
                "index": i + 1,
                "title": if t.title.is_empty() { format!("歌曲 {}", i + 1) } else { t.title.clone() },
                "artist": t.artist,
                "album": t.album,
                "source": t.source,
                "nid": t.nid,
                "status": "queued",
                "received": 0i64,
                "total": 0i64,
                "percent": 0u32,
                "file": "",
                "lyric": false,
                "error": ""
            })
        })
        .collect();
    let snap = serde_json::json!({
        "job": job,
        "total": total,
        "done": 0,
        "ok": 0,
        "bad": 0,
        "lyricCount": 0,
        "activeCount": 0,
        "jobFrac": 0.0,
        "state": "running",
        "concurrency": concurrency,
        "items": items
    });
    if let Ok(mut guard) = JOB_SNAPSHOT.lock() {
        *guard = Some(snap);
    }
}

fn update_job_snapshot(p: &serde_json::Value) {
    let job_id = match p.get("job").and_then(|v| v.as_str()) {
        Some(s) => s,
        None => return,
    };
    let state = p.get("state").and_then(|v| v.as_str()).unwrap_or("");
    let Ok(mut guard) = JOB_SNAPSHOT.lock() else { return };
    let Some(snap) = guard.as_mut() else { return };
    if snap.get("job").and_then(|v| v.as_str()) != Some(job_id) {
        return;
    }
    let num = |k: &str| p.get(k).and_then(|v| v.as_i64()).unwrap_or(0);
    match state {
        "start" => {
            if let Some(total) = p.get("total").and_then(|v| v.as_i64()) {
                snap["total"] = serde_json::json!(total);
            }
            snap["state"] = serde_json::json!("running");
        }
        "downloading" => {
            let idx = num("index") as usize;
            let received = num("received");
            let total_bytes = num("total_bytes");
            let pct = if total_bytes > 0 {
                ((received as f64 / total_bytes as f64) * 100.0).clamp(0.0, 100.0) as u32
            } else {
                0
            };
            if let Some(items) = snap.get_mut("items").and_then(|v| v.as_array_mut()) {
                if let Some(item) = items.get_mut(idx.saturating_sub(1)) {
                    item["status"] = serde_json::json!("downloading");
                    if let Some(t) = p.get("title").and_then(|v| v.as_str()) {
                        if !t.is_empty() {
                            item["title"] = serde_json::json!(t);
                        }
                    }
                    item["received"] = serde_json::json!(received);
                    item["total"] = serde_json::json!(total_bytes);
                    item["percent"] = serde_json::json!(pct);
                }
            }
        }
        "done" => {
            let idx = num("index") as usize;
            if let Some(items) = snap.get_mut("items").and_then(|v| v.as_array_mut()) {
                if let Some(item) = items.get_mut(idx.saturating_sub(1)) {
                    item["status"] = serde_json::json!("done");
                    item["percent"] = serde_json::json!(100u32);
                    let total_val = item.get("total").and_then(|v| v.as_i64()).unwrap_or(0);
                    let cur_rec = item.get("received").and_then(|v| v.as_i64()).unwrap_or(0);
                    if total_val > 0 {
                        item["received"] = serde_json::json!(cur_rec.max(total_val));
                    }
                    item["file"] = p.get("file").cloned().unwrap_or(serde_json::json!(""));
                    item["lyric"] = p.get("lyric").cloned().unwrap_or(serde_json::json!(false));
                    item["error"] = serde_json::json!("");
                }
            }
        }
        "error" => {
            let idx = num("index") as usize;
            if let Some(items) = snap.get_mut("items").and_then(|v| v.as_array_mut()) {
                if let Some(item) = items.get_mut(idx.saturating_sub(1)) {
                    item["status"] = serde_json::json!("error");
                    item["error"] = p.get("error").cloned().unwrap_or(serde_json::json!("下载失败"));
                }
            }
        }
        "complete" => {
            snap["state"] = serde_json::json!("complete");
            snap["jobFrac"] = serde_json::json!(1.0);
            snap["done"] = snap.get("total").cloned().unwrap_or(serde_json::json!(0));
            snap["ok"] = p.get("succeeded").cloned().unwrap_or(serde_json::json!(0));
            snap["bad"] = p.get("failed").cloned().unwrap_or(serde_json::json!(0));
        }
        _ => {}
    }
    if state != "complete" {
        if let Some(items) = snap.get("items").and_then(|v| v.as_array()) {
            let total = snap.get("total").and_then(|v| v.as_i64()).unwrap_or(0).max(1);
            let mut done = 0i64;
            let mut ok = 0i64;
            let mut bad = 0i64;
            let mut lyric_count = 0i64;
            let mut active = 0i64;
            let mut frac = 0.0f64;
            for item in items {
                let st = item.get("status").and_then(|v| v.as_str()).unwrap_or("");
                match st {
                    "done" => {
                        done += 1;
                        ok += 1;
                        frac += 1.0;
                        let ly = item.get("lyric");
                        let has = match ly {
                            Some(serde_json::Value::Bool(b)) => *b,
                            Some(serde_json::Value::String(s)) => !s.is_empty(),
                            _ => false,
                        };
                        if has {
                            lyric_count += 1;
                        }
                    }
                    "error" => {
                        done += 1;
                        bad += 1;
                        frac += 1.0;
                    }
                    "downloading" => {
                        active += 1;
                        let pct = item.get("percent").and_then(|v| v.as_i64()).unwrap_or(0);
                        frac += pct as f64 / 100.0;
                    }
                    _ => {}
                }
            }
            snap["done"] = serde_json::json!(done);
            snap["ok"] = serde_json::json!(ok);
            snap["bad"] = serde_json::json!(bad);
            snap["lyricCount"] = serde_json::json!(lyric_count);
            snap["activeCount"] = serde_json::json!(active);
            snap["jobFrac"] = serde_json::json!((frac / total as f64).clamp(0.0, 1.0));
        }
    }
}

fn emit_progress(app: &AppHandle, payload: serde_json::Value) {
    update_job_snapshot(&payload);
    let _ = app.emit("download://progress", payload);
}

#[tauri::command]
pub fn download_job_snapshot() -> Option<serde_json::Value> {
    JOB_SNAPSHOT.lock().ok().and_then(|g| g.clone())
}

#[derive(Deserialize, Clone, Debug)]
pub struct DownloadTask {
    /// netease / qq
    pub source: String,
    /// 歌曲 id（网易云数字 id / QQ songmid）
    pub nid: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub cover: String,
    #[serde(default)]
    pub duration: f64,
    #[serde(default)]
    pub level: String,
    #[serde(default)]
    pub cookie: String,
    /// 本地内嵌后端地址；留空时按音源使用固定端口
    #[serde(default)]
    pub api: String,
    /// 歌单内序号，写入 track 标签
    #[serde(default)]
    pub track: Option<u32>,
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn api_base(task: &DownloadTask) -> String {
    if !task.api.trim().is_empty() {
        return task.api.trim().trim_end_matches('/').to_string();
    }
    if task.source == "qq" {
        format!("http://127.0.0.1:{QQ_PORT}")
    } else {
        format!("http://127.0.0.1:{NCM_PORT}")
    }
}

fn build_url(base: &str, path: &str, pairs: &[(&str, &str)]) -> Result<String, String> {
    let mut url = reqwest::Url::parse(&format!(
        "{}{}",
        base.trim_end_matches('/'),
        path
    ))
    .map_err(|e| format!("接口地址无效：{e}"))?;
    {
        let mut q = url.query_pairs_mut();
        for (k, v) in pairs {
            if !v.is_empty() {
                q.append_pair(k, v);
            }
        }
    }
    Ok(url.to_string())
}

#[tauri::command]
pub async fn download_batch(
    app: AppHandle,
    state: State<'_, DesktopState>,
    tasks: Vec<DownloadTask>,
    lyric_format: Option<String>,
    concurrency: Option<u32>,
) -> Result<usize, String> {
    if tasks.is_empty() {
        return Err("没有可下载的歌曲".into());
    }
    let paths = state.paths.clone();
    let roots = state.roots.clone();
    // 歌词选项：ttml（优先逐字，缺失时回退 LRC）/ lrc（强制普通歌词）/ none
    let fmt = match lyric_format.as_deref() {
        Some("none") => "none",
        Some("lrc") => "lrc",
        Some("ttml") => "ttml",
        Some("auto") => "ttml",
        _ => "ttml",
    }
    .to_string();
    let total = tasks.len();
    let job = format!("dl-{}", now_ms());
    let concurrency = (concurrency.unwrap_or(DEFAULT_CONCURRENCY as u32) as usize)
        .clamp(1, MAX_CONCURRENCY);
    init_job_snapshot(&job, &tasks, total, concurrency);
    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        run_job(app2, paths, roots, job, tasks, fmt, concurrency).await;
    });
    Ok(total)
}

#[derive(Serialize, Clone, Debug)]
pub struct ProbeResult {
    pub nid: String,
    pub source: String,
    pub size: u64,
    pub word_lyric: bool,
    pub level: String,
}

/// 下载弹窗预检：按所选音质解析直链并探测文件大小，同时检查是否有 QRC/YRC 逐字歌词（TTML 可用性）。
#[tauri::command]
pub async fn download_probe(
    tasks: Vec<DownloadTask>,
    level: Option<String>,
) -> Result<Vec<ProbeResult>, String> {
    if tasks.is_empty() {
        return Ok(Vec::new());
    }
    let level = level
        .filter(|x| !x.trim().is_empty())
        .unwrap_or_else(|| "exhigh".into());
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(16))
        .pool_idle_timeout(Duration::from_secs(30))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());
    let stream = futures_util::stream::iter(tasks.into_iter().map(|mut task| {
        let client = client.clone();
        let level = level.clone();
        async move {
            task.level = level.clone();
            let mut size = 0u64;
            if let Ok((url, _hint)) = resolve_audio_url(&client, &task).await {
                size = probe_size(&client, &url, &task.source).await.unwrap_or(0);
            }
            let word_lyric = probe_word_lyric(&client, &task).await;
            ProbeResult {
                nid: task.nid,
                source: task.source,
                size,
                word_lyric,
                level: task.level,
            }
        }
    }))
    .buffered(PROBE_CONCURRENCY);
    Ok(stream.collect().await)
}

async fn probe_size(client: &reqwest::Client, url: &str, source: &str) -> Option<u64> {
    let resp = client
        .head(url)
        .header(reqwest::header::USER_AGENT, USER_AGENT)
        .header(reqwest::header::REFERER, referer_for(source))
        .send()
        .await
        .ok()?;
    if resp.status().is_success() {
        if let Some(len) = resp.content_length() {
            if len > 0 {
                return Some(len);
            }
        }
    }
    let resp = client
        .get(url)
        .header(reqwest::header::USER_AGENT, USER_AGENT)
        .header(reqwest::header::REFERER, referer_for(source))
        .header(reqwest::header::RANGE, "bytes=0-0")
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() && resp.status().as_u16() != 206 {
        return None;
    }
    if let Some(total) = resp
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.rsplit('/').next())
        .and_then(|v| v.trim().parse::<u64>().ok())
    {
        if total > 0 {
            return Some(total);
        }
    }
    resp.content_length().filter(|n| *n > 0)
}

async fn probe_word_lyric(client: &reqwest::Client, task: &DownloadTask) -> bool {
    let base = api_base(task);
    if task.source == "qq" {
        if let Ok(url) = build_url(
            &base,
            "/lyric/ttml",
            &[
                ("id", task.nid.as_str()),
                ("cookie", task.cookie.as_str()),
            ],
        ) {
            if let Ok(v) = get_json(client, &url, &task.source).await {
                return ttml_from_value(&v).is_some();
            }
        }
        return false;
    }
    if let Ok(url) = build_url(
        &base,
        "/lyric/new",
        &[
            ("id", task.nid.as_str()),
            ("cookie", task.cookie.as_str()),
        ],
    ) {
        if let Ok(v) = get_json(client, &url, &task.source).await {
            if ttml_from_value(&v).is_some() {
                return true;
            }
            let yrc = v
                .pointer("/yrc/lyric")
                .and_then(|x| x.as_str())
                .unwrap_or("");
            if !yrc.trim().is_empty() && yrc_to_ttml(yrc).is_some() {
                return true;
            }
        }
    }
    false
}

#[tauri::command]
pub async fn download_music_dir(state: State<'_, DesktopState>) -> Result<String, String> {
    let _ = std::fs::create_dir_all(&state.paths.music);
    Ok(state.paths.music.to_string_lossy().to_string())
}

#[tauri::command]
pub fn download_open_music_dir(
    app: AppHandle,
    state: State<'_, DesktopState>,
) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let _ = std::fs::create_dir_all(&state.paths.music);
    app.opener()
        .open_path(state.paths.music.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| e.to_string())
}


/// 列出根目录 `music/` 中已下载的歌曲（带文件大小），供下载管理器管理。
#[tauri::command]
pub async fn download_music_tracks(state: State<'_, DesktopState>) -> Result<Vec<library::Track>, String> {
    let paths = state.paths.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let id = library::ensure_music_folder(&paths)?;
        library::tracks_in_folder(&paths, Some(id))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 删除 `music/` 中某首已下载歌曲（含同名歌词与索引记录），不允许删除其他文件夹的文件。
#[tauri::command]
pub async fn download_delete_track(
    app: AppHandle,
    state: State<'_, DesktopState>,
    id: i64,
) -> Result<(), String> {
    let paths = state.paths.clone();
    let roots = state.roots.clone();
    let music_root = paths
        .music
        .canonicalize()
        .unwrap_or_else(|_| paths.music.clone());
    let raw_path = library::track_path(&paths, id)?;
    let file_path = PathBuf::from(&raw_path);
    let canonical = file_path
        .canonicalize()
        .unwrap_or_else(|_| file_path.clone());
    if !canonical.starts_with(&music_root) {
        return Err("只能删除 music 文件夹中的下载歌曲".into());
    }
    if canonical.exists() {
        std::fs::remove_file(&canonical).map_err(|e| format!("删除歌曲失败：{e}"))?;
    }
    let _ = std::fs::remove_file(canonical.with_extension("lrc"));
    let _ = std::fs::remove_file(canonical.with_extension("ttml"));
    let _ = std::fs::remove_file(canonical.with_extension("jpg"));
    library::forget_track(&paths, id)?;
    library::rescan_music(&app, &paths, &roots);
    Ok(())
}

async fn run_job(
    app: AppHandle,
    paths: AppPaths,
    roots: AllowedRoots,
    job: String,
    tasks: Vec<DownloadTask>,
    fmt: String,
    concurrency: usize,
) {
    let total = tasks.len();
    emit_progress(
        &app,
        serde_json::json!({"job": job, "state": "start", "total": total}),
    );

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(900))
        .pool_idle_timeout(Duration::from_secs(30))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let succeeded = Arc::new(AtomicUsize::new(0));
    let failed = Arc::new(AtomicUsize::new(0));

    let stream = futures_util::stream::iter(tasks.into_iter().enumerate().map(|(idx, task)| {
        let app = app.clone();
        let paths = paths.clone();
        let client = client.clone();
        let job = job.clone();
        let fmt = fmt.clone();
        let succeeded = succeeded.clone();
        let failed = failed.clone();
        async move {
            let ctx = TaskCtx {
                app: &app,
                client: &client,
                paths: &paths,
                job: &job,
                index: idx,
                total,
            };
            let title = task.title.clone();
            let nid = task.nid.clone();
            let source = task.source.clone();
            emit_progress(
                &app,
                serde_json::json!({
                    "job": job, "state": "downloading", "index": idx + 1, "total": total,
                    "nid": nid, "source": source, "title": title, "received": 0i64, "total_bytes": 0i64
                }),
            );
            match process_task(&ctx, &task, &fmt).await {
                Ok(done) => {
                    succeeded.fetch_add(1, Ordering::SeqCst);
                    emit_progress(
                        &app,
                        serde_json::json!({
                            "job": job, "state": "done", "index": idx + 1, "total": total,
                            "nid": task.nid, "source": task.source, "title": task.title,
                            "file": done.file, "lyric": done.lyric
                        }),
                    );
                }
                Err(err) => {
                    failed.fetch_add(1, Ordering::SeqCst);
                    emit_progress(
                        &app,
                        serde_json::json!({
                            "job": job, "state": "error", "index": idx + 1, "total": total,
                            "nid": task.nid, "source": task.source, "title": task.title,
                            "error": err
                        }),
                    );
                }
            }
        }
    }))
    .buffer_unordered(concurrency);

    let _: Vec<()> = stream.collect().await;

    let ok = succeeded.load(Ordering::SeqCst);
    let bad = failed.load(Ordering::SeqCst);
    emit_progress(
        &app,
        serde_json::json!({
            "job": job, "state": "complete", "total": total,
            "succeeded": ok, "failed": bad
        }),
    );

    if ok > 0 {
        library::rescan_music(&app, &paths, &roots);
    }
}

struct TaskCtx<'a> {
    app: &'a AppHandle,
    client: &'a reqwest::Client,
    paths: &'a AppPaths,
    job: &'a str,
    index: usize,
    total: usize,
}

struct DoneInfo {
    file: String,
    lyric: bool,
}

fn referer_for(source: &str) -> &'static str {
    if source == "qq" {
        "https://y.qq.com/"
    } else {
        "https://music.163.com/"
    }
}

async fn get_json(
    client: &reqwest::Client,
    url: &str,
    source: &str,
) -> Result<serde_json::Value, String> {
    let resp = client
        .get(url)
        .header(reqwest::header::USER_AGENT, USER_AGENT)
        .header(reqwest::header::REFERER, referer_for(source))
        .send()
        .await
        .map_err(|e| format!("请求接口失败：{e}"))?;
    if !resp.status().is_success() {
        return Err(format!("接口返回 {}", resp.status()));
    }
    resp.json::<serde_json::Value>()
        .await
        .map_err(|e| format!("解析接口响应失败：{e}"))
}

async fn resolve_audio_url(
    client: &reqwest::Client,
    task: &DownloadTask,
) -> Result<(String, String), String> {
    let base = api_base(task);
    let level = if task.level.trim().is_empty() {
        "exhigh"
    } else {
        task.level.trim()
    };
    let url = build_url(
        &base,
        "/song/url/v1",
        &[
            ("id", task.nid.as_str()),
            ("level", level),
            ("cookie", task.cookie.as_str()),
        ],
    )?;
    let v = get_json(client, &url, &task.source).await?;
    let info = v
        .get("data")
        .and_then(|d| d.get(0))
        .ok_or_else(|| "接口没有返回播放地址".to_string())?;
    let raw = info
        .get("url")
        .and_then(|u| u.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if raw.is_empty() {
        let msg = v
            .get("message")
            .or_else(|| v.get("msg"))
            .and_then(|m| m.as_str())
            .unwrap_or("暂无版权或需要登录");
        return Err(format!("无法获取播放地址：{msg}"));
    }
    let url = if let Some(rest) = raw.strip_prefix("http://") {
        format!("https://{rest}")
    } else {
        raw
    };
    let encode = info
        .get("encode")
        .or_else(|| info.get("type"))
        .and_then(|e| e.as_str())
        .unwrap_or("")
        .to_string();
    Ok((url, encode))
}

fn ext_for(content_type: &str, url: &str, hint: &str) -> &'static str {
    let ct = content_type.to_ascii_lowercase();
    if ct.contains("flac") {
        return "flac";
    }
    if ct.contains("mpeg") || ct.contains("mp3") {
        return "mp3";
    }
    if ct.contains("mp4") || ct.contains("m4a") || ct.contains("aac") {
        return "m4a";
    }
    if ct.contains("wav") || ct.contains("wave") {
        return "wav";
    }
    if ct.contains("ogg") || ct.contains("opus") {
        return "ogg";
    }
    let path = reqwest::Url::parse(url)
        .map(|u| u.path().to_ascii_lowercase())
        .unwrap_or_default();
    for ext in ["flac", "mp3", "m4a", "aac", "wav", "ogg"] {
        if path.ends_with(&format!(".{ext}")) {
            return match ext {
                "flac" => "flac",
                "mp3" => "mp3",
                "m4a" | "aac" => "m4a",
                "wav" => "wav",
                _ => "ogg",
            };
        }
    }
    match hint.to_ascii_lowercase().as_str() {
        "flac" | "lossless" | "hires" => "flac",
        "m4a" | "aac" => "m4a",
        _ => "mp3",
    }
}

/// 清洗单个文件名片段：去掉 Windows 非法字符、结尾的点/空格，并限制长度。
fn clean_part(raw: &str, max_chars: usize) -> String {
    let mut out = String::new();
    for c in raw.chars() {
        if c.is_control() || matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
            out.push('_');
        } else {
            out.push(c);
        }
    }
    let mut s = out.trim().trim_matches('.').trim().to_string();
    while s.chars().count() > max_chars {
        s.pop();
    }
    let upper = s.to_ascii_uppercase();
    let reserved = matches!(
        upper.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "COM1" | "COM2" | "COM3" | "COM4" | "COM5" | "COM6"
            | "COM7" | "COM8" | "COM9" | "LPT1" | "LPT2" | "LPT3" | "LPT4" | "LPT5" | "LPT6"
            | "LPT7" | "LPT8" | "LPT9"
    );
    if reserved {
        format!("_{s}")
    } else {
        s
    }
}

fn file_base(task: &DownloadTask, fallback: &str) -> String {
    let title = clean_part(
        if task.title.trim().is_empty() {
            fallback
        } else {
            task.title.trim()
        },
        80,
    );
    let artist = clean_part(task.artist.trim(), 60);
    let full = if artist.is_empty() {
        title
    } else {
        format!("{artist} - {title}")
    };
    if full.trim().is_empty() {
        "未命名".into()
    } else {
        full
    }
}

async fn download_audio(
    ctx: &TaskCtx<'_>,
    task: &DownloadTask,
    url: &str,
    hint_ext: &str,
    received_floor: i64,
) -> Result<(PathBuf, String, i64), String> {
    let resp = ctx
        .client
        .get(url)
        .header(reqwest::header::USER_AGENT, USER_AGENT)
        .header(reqwest::header::REFERER, referer_for(&task.source))
        .send()
        .await
        .map_err(|e| format!("连接音频服务器失败：{e}"))?;
    if !resp.status().is_success() {
        return Err(format!("音频服务器返回 {}", resp.status()));
    }
    let ct = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let total_bytes = resp.content_length().unwrap_or(0) as i64;
    let ext = ext_for(&ct, url, hint_ext).to_string();
    let tmp_path = ctx.paths.music.join(format!(
        ".dl-{}-{}.part.{}",
        ctx.job, ctx.index, ext
    ));

    let mut file = tokio::fs::File::create(&tmp_path)
        .await
        .map_err(|e| format!("无法创建下载文件：{e}"))?;
    let mut stream = resp.bytes_stream();
    let mut received: i64 = 0;
    let mut emitted = Instant::now() - Duration::from_secs(5);
    let mut last_received = 0i64;

    while let Some(chunk) = stream.next().await {
        let bytes = match chunk {
            Ok(b) => b,
            Err(e) => {
                let _ = tokio::fs::remove_file(&tmp_path).await;
                return Err(format!("下载中断：{e}"));
            }
        };
        if let Err(e) = tokio::io::AsyncWriteExt::write_all(&mut file, &bytes).await {
            let _ = tokio::fs::remove_file(&tmp_path).await;
            return Err(format!("写入下载文件失败：{e}"));
        }
        received += bytes.len() as i64;
        if emitted.elapsed() >= Duration::from_millis(220) {
            emitted = Instant::now();
            last_received = received;
            emit_progress(
                ctx.app,
                serde_json::json!({
                    "job": ctx.job, "state": "downloading",
                    "index": ctx.index + 1, "total": ctx.total,
                    "nid": task.nid, "source": task.source, "title": task.title,
                    "received": received_floor + received,
                    "total_bytes": if total_bytes > 0 { received_floor + total_bytes } else { 0 }
                }),
            );
        }
    }
    if total_bytes > 0 && last_received < received {
        emit_progress(
            ctx.app,
            serde_json::json!({
                "job": ctx.job, "state": "downloading",
                "index": ctx.index + 1, "total": ctx.total,
                "nid": task.nid, "source": task.source, "title": task.title,
                "received": received_floor + received,
                "total_bytes": received_floor + total_bytes
            }),
        );
    }
    let _ = tokio::io::AsyncWriteExt::flush(&mut file).await;
    drop(file);
    if received < 1024 {
        let _ = std::fs::remove_file(&tmp_path);
        return Err("下载的文件为空或不完整".into());
    }
    Ok((tmp_path, ext, received))
}

async fn fetch_cover(ctx: &TaskCtx<'_>, source: &str, url: &str) -> Option<Vec<u8>> {
    if url.trim().is_empty() {
        return None;
    }
    let resp = ctx
        .client
        .get(url.trim())
        .timeout(Duration::from_secs(15))
        .header(reqwest::header::USER_AGENT, USER_AGENT)
        .header(reqwest::header::REFERER, referer_for(source))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let bytes = resp.bytes().await.ok()?;
    if bytes.len() < 64 || bytes.len() > 12 * 1024 * 1024 {
        return None;
    }
    Some(bytes.to_vec())
}

fn write_tags(path: &Path, task: &DownloadTask, cover: Option<Vec<u8>>) -> Result<(), String> {
    use lofty::config::WriteOptions;
    use lofty::file::TaggedFileExt;
    use lofty::picture::{MimeType, Picture, PictureType};
    use lofty::tag::{Accessor, ItemKey, Tag, TagExt};

    let mut tagged = lofty::read_from_path(path).map_err(|e| format!("读取音频标签失败：{e}"))?;
    let tag_type = tagged.primary_tag_type();
    if tagged.primary_tag().is_none() && tagged.first_tag().is_none() {
        tagged.insert_tag(Tag::new(tag_type));
    }
    let has_primary = tagged.primary_tag().is_some();
    let tag = if has_primary {
        tagged.primary_tag_mut().unwrap()
    } else {
        tagged
            .first_tag_mut()
            .ok_or_else(|| "无法创建音频标签".to_string())?
    };

    let fallback_title = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("未命名");
    let title = if task.title.trim().is_empty() {
        fallback_title
    } else {
        task.title.trim()
    };
    tag.set_title(title.to_string());
    if !task.artist.trim().is_empty() {
        tag.set_artist(task.artist.trim().to_string());
        tag.insert_text(
            ItemKey::AlbumArtist,
            task.artist.trim().to_string(),
        );
    }
    if !task.album.trim().is_empty() {
        tag.set_album(task.album.trim().to_string());
    }
    if let Some(no) = task.track {
        if no > 0 {
            tag.set_track(no);
        }
    }
    if let Some(data) = cover {
        let mime = if data.starts_with(&[0x89, 0x50, 0x4E, 0x47]) {
            MimeType::Png
        } else if data.starts_with(b"RIFF")
            && data.len() > 12
            && &data[8..12] == b"WEBP"
        {
            MimeType::Unknown("image/webp".into())
        } else {
            MimeType::Jpeg
        };
        let pic = Picture::new_unchecked(PictureType::CoverFront, Some(mime), None, data);
        tag.remove_picture_type(PictureType::CoverFront);
        tag.push_picture(pic);
    }

    tag.save_to_path(path, WriteOptions::default())
        .map_err(|e| format!("写入音频标签失败：{e}"))
}

/* ============================================================
   歌词：抓取 + LRC / TTML 互相转换
   ============================================================ */

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn xml_unescape(s: &str) -> String {
    s.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
        .replace("&#39;", "'")
        .replace("&amp;", "&")
}

/// LRC 时间戳 `mm:ss[.xx|:xx]` → 毫秒
fn parse_lrc_stamp(inner: &str) -> Option<u64> {
    let inner = inner.trim();
    let (mm, rest) = inner.split_once(':')?;
    let mm: u64 = mm.trim().parse().ok()?;
    let (ss_part, frac_part) = if let Some((a, b)) = rest.split_once('.') {
        (a, Some(b))
    } else if let Some((a, b)) = rest.split_once(':') {
        (a, Some(b))
    } else {
        (rest, None)
    };
    let ss: u64 = ss_part.trim().parse().ok()?;
    if ss >= 60 {
        return None;
    }
    let ms = frac_part
        .map(|f| {
            let digits: String = f.chars().filter(|c| c.is_ascii_digit()).take(3).collect();
            if digits.is_empty() {
                0
            } else {
                let padded = format!("{:0<3}", digits);
                padded.parse::<u64>().unwrap_or(0)
            }
        })
        .unwrap_or(0);
    Some(mm * 60_000 + ss * 1000 + ms)
}

fn parse_lrc_lines(lrc: &str) -> Vec<(u64, String)> {
    let mut out: Vec<(u64, String)> = Vec::new();
    for raw in lrc.lines() {
        let mut rest = raw.trim_start();
        let mut stamps: Vec<u64> = Vec::new();
        while rest.starts_with('[') {
            let Some(end) = rest.find(']') else { break };
            let inside = &rest[1..end];
            match parse_lrc_stamp(inside) {
                Some(ms) => {
                    stamps.push(ms);
                    rest = &rest[end + 1..];
                }
                None => break,
            }
        }
        if stamps.is_empty() {
            continue;
        }
        let text = rest.trim();
        if text.is_empty() {
            continue;
        }
        for ms in stamps {
            out.push((ms, text.to_string()));
        }
    }
    out.sort_by_key(|(ms, _)| *ms);
    out
}

fn format_ttml_time(ms: u64) -> String {
    let h = ms / 3_600_000;
    let m = (ms % 3_600_000) / 60_000;
    let s = (ms % 60_000) / 1000;
    let f = ms % 1000;
    format!("{h:02}:{m:02}:{s:02}.{f:03}")
}

fn lrc_to_ttml(lrc: &str) -> String {
    let parsed = parse_lrc_lines(lrc);
    let mut out = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<tt xmlns=\"http://www.w3.org/ns/ttml\" xmlns:itunes=\"http://music.apple.com/lyric-ttml-internal\" xmlns:ttm=\"http://www.w3.org/ns/ttml#metadata\" xmlns:tts=\"http://www.w3.org/ns/ttml#styling\" xml:lang=\"zh-CN\">\n  <head>\n    <metadata>\n      <ttm:agent type=\"person\" xml:id=\"v1\"/>\n      <ttm:agent type=\"other\" xml:id=\"v2\"/>\n    </metadata>\n  </head>\n  <body>\n    <div>\n",
    );
    let last_end = parsed
        .last()
        .map(|(t, _)| t.saturating_add(5000))
        .unwrap_or(0);
    for (i, (start, text)) in parsed.iter().enumerate() {
        let end = parsed
            .get(i + 1)
            .map(|(t, _)| *t)
            .filter(|t| *t > *start)
            .unwrap_or_else(|| start.saturating_add(5000).min(last_end.max(start + 1000)));
        out.push_str(&format!(
            "      <p begin=\"{}\" end=\"{}\">{}</p>\n",
            format_ttml_time(*start),
            format_ttml_time(end.max(start + 200)),
            xml_escape(text)
        ));
    }
    out.push_str("    </div>\n  </body>\n</tt>\n");
    out
}

fn attr_value(tag: &str, name: &str) -> Option<String> {
    let needle = format!("{name}=");
    let idx = tag.find(&needle)?;
    let rest = &tag[idx + needle.len()..];
    let quote = rest.chars().next()?;
    if quote != '"' && quote != '\'' {
        return None;
    }
    let rest = &rest[1..];
    let end = rest.find(quote)?;
    Some(rest[..end].to_string())
}

fn parse_ttml_time(raw: &str) -> Option<u64> {
    let raw = raw.trim();
    if raw.contains(':') {
        let parts: Vec<&str> = raw.split(':').collect();
        let (h, m, s) = match parts.len() {
            3 => (
                parts[0].parse::<f64>().ok()?,
                parts[1].parse::<f64>().ok()?,
                parts[2].parse::<f64>().ok()?,
            ),
            2 => (
                0.0,
                parts[0].parse::<f64>().ok()?,
                parts[1].parse::<f64>().ok()?,
            ),
            _ => return None,
        };
        return Some(((h * 3600.0 + m * 60.0 + s) * 1000.0).max(0.0) as u64);
    }
    raw.parse::<f64>()
        .ok()
        .map(|sec| (sec.max(0.0) * 1000.0) as u64)
}

fn strip_ttml_inner(inner: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for c in inner.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    xml_unescape(&out).trim().to_string()
}

fn ttml_lines(ttml: &str) -> Vec<(u64, u64, String)> {
    let mut out = Vec::new();
    let mut rest = ttml;
    while let Some(pos) = rest.find("<p") {
        let after = &rest[pos + 2..];
        if !after.is_empty() && !after.starts_with(|c: char| c.is_whitespace() || c == '>') {
            rest = after;
            continue;
        }
        let Some(open_end) = after.find('>') else { break };
        let open_tag = &after[..open_end];
        let body_start = &after[open_end + 1..];
        let (inner, next) = match body_start.find("</p>") {
            Some(end) => (&body_start[..end], &body_start[end + 4..]),
            None => (body_start, ""),
        };
        let begin = attr_value(open_tag, "begin")
            .and_then(|v| parse_ttml_time(&v))
            .unwrap_or(0);
        let end = attr_value(open_tag, "end")
            .and_then(|v| parse_ttml_time(&v))
            .unwrap_or(begin + 5000);
        let text = strip_ttml_inner(inner);
        if !text.is_empty() {
            out.push((begin, end.max(begin + 200), text));
        }
        rest = next;
    }
    out.sort_by_key(|(s, _, _)| *s);
    out
}

fn format_lrc_time(ms: u64) -> String {
    let m = ms / 60_000;
    let s = (ms % 60_000) / 1000;
    let cs = (ms % 1000) / 10;
    format!("[{m:02}:{s:02}.{cs:02}]")
}

fn ttml_to_lrc(ttml: &str) -> String {
    let lines = ttml_lines(ttml);
    let mut out = String::new();
    for (start, _end, text) in lines {
        out.push_str(&format!("{}{}\n", format_lrc_time(start), text));
    }
    out
}

/// 把混合格式的歌词统一成标准 LRC：
/// - 网易云新版 `/lyric/new` 的 `lrc.lyric` 会在前面混入 JSON 逐行歌词（带 `t` 与 `c[].tx`），转换成 `[mm:ss.xx]文本`
/// - 丢弃无法识别的非时间行，保留 `[ti:]` 等元信息
fn normalize_lrc(raw: &str) -> String {
    let mut out = String::new();
    for line in raw.lines() {
        let t = line.trim();
        if t.is_empty() {
            continue;
        }
        if t.starts_with('{') {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(t) {
                let ms = v.get("t").and_then(|x| x.as_u64());
                let text: String = v
                    .get("c")
                    .and_then(|x| x.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|x| x.get("tx").and_then(|tx| tx.as_str()))
                            .collect::<String>()
                    })
                    .unwrap_or_default();
                if let Some(ms) = ms {
                    let text = text.trim();
                    if !text.is_empty() {
                        out.push_str(&format!("{}{}\n", format_lrc_time(ms), text));
                    }
                }
            }
            continue;
        }
        if !t.starts_with('[') {
            continue;
        }
        if !parse_lrc_lines(t).is_empty() {
            out.push_str(t);
            out.push('\n');
            continue;
        }
        // 保留 [ti:xxx] 这类元信息；跳过其他无意义内容
        if let Some(end) = t.find(']') {
            let inside = &t[1..end];
            let is_meta = inside.contains(':')
                && !inside.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(true);
            if is_meta {
                out.push_str(t);
                out.push('\n');
            }
        }
    }
    out
}

/// YRC 行级歌词兜底：`[start,dur](t,dur,type)字...` → LRC
fn yrc_to_lrc(raw: &str) -> String {
    let mut out = String::new();
    for line in raw.lines() {
        let t = line.trim();
        if !t.starts_with('[') {
            continue;
        }
        let Some(close) = t.find(']') else { continue };
        let inside = &t[1..close];
        let start = inside
            .split(',')
            .next()
            .and_then(|x| x.trim().parse::<u64>().ok());
        let Some(start) = start else { continue };
        let body = &t[close + 1..];
        let mut text = String::new();
        let mut rest = body;
        while let Some(open) = rest.find('(') {
            let after = &rest[open + 1..];
            let Some(end) = after.find(')') else { break };
            let marker = &after[..end];
            let mut it = marker.split(',');
            let _s = it.next();
            let _d = it.next();
            let ty = it.next().and_then(|x| x.trim().parse::<u32>().ok()).unwrap_or(0);
            let tail = &after[end + 1..];
            let next_open = tail.find('(').unwrap_or(tail.len());
            if ty == 0 {
                text.push_str(&tail[..next_open]);
            }
            rest = &tail[next_open..];
        }
        let text = text.trim();
        if !text.is_empty() {
            out.push_str(&format!("{}{}\n", format_lrc_time(start), text));
        }
    }
    out
}

fn lyric_is_placeholder(text: &str) -> bool {
    let lines = parse_lrc_lines(text);
    if lines.is_empty() {
        return true;
    }
    lines.iter().all(|(_, t)| {
        let s = t.trim();
        s.is_empty()
            || s == "暂无歌词"
            || s == "暂无歌词。"
            || s == "暂无歌词,请欣赏"
            || s == "暂无歌词，请欣赏"
            || s == "纯音乐，请欣赏"
    })
}

fn usable_lrc(raw: &str) -> Option<String> {
    let norm = normalize_lrc(raw);
    if !lyric_is_placeholder(&norm) {
        return Some(norm);
    }
    let y = yrc_to_lrc(raw);
    if !lyric_is_placeholder(&y) && !parse_lrc_lines(&y).is_empty() {
        return Some(y);
    }
    None
}

struct YrcWord {
    start: u64,
    end: u64,
    text: String,
}

struct YrcLine {
    start: u64,
    end: u64,
    words: Vec<YrcWord>,
}

/// 解析 YRC 单行：`[start,dur](wordStart,wordDur,type)字...`
fn parse_yrc_line(line: &str) -> Option<YrcLine> {
    let t = line.trim();
    if !t.starts_with('[') {
        return None;
    }
    let close = t.find(']')?;
    let inside = &t[1..close];
    let mut meta = inside.split(',');
    let start = meta.next()?.trim().parse::<u64>().ok()?;
    let dur = meta
        .next()
        .and_then(|x| x.trim().parse::<u64>().ok())
        .unwrap_or(0);
    let mut line_end = start.saturating_add(dur.max(200));
    let body = &t[close + 1..];
    let mut words = Vec::new();

    if !body.contains('(') {
        let text = xml_unescape(body.trim());
        if !text.is_empty() {
            words.push(YrcWord {
                start,
                end: line_end,
                text,
            });
        }
    } else {
        let mut rest = body;
        while let Some(open) = rest.find('(') {
            let after = &rest[open + 1..];
            let Some(end) = after.find(')') else { break };
            let marker = &after[..end];
            let mut mit = marker.split(',');
            let ws = mit
                .next()
                .and_then(|x| x.trim().parse::<u64>().ok())
                .unwrap_or(start);
            let wd = mit
                .next()
                .and_then(|x| x.trim().parse::<u64>().ok())
                .unwrap_or(0);
            let ty = mit
                .next()
                .and_then(|x| x.trim().parse::<u32>().ok())
                .unwrap_or(0);
            let tail = &after[end + 1..];
            let next_open = tail.find('(').unwrap_or(tail.len());
            let text = &tail[..next_open];
            if ty == 0 && !text.is_empty() {
                let w_end = if wd > 0 { ws.saturating_add(wd) } else { ws };
                words.push(YrcWord {
                    start: ws,
                    end: w_end.max(ws),
                    text: text.to_string(),
                });
                line_end = line_end.max(w_end);
            }
            rest = &tail[next_open..];
        }
    }

    if words.is_empty() {
        return None;
    }
    Some(YrcLine {
        start,
        end: line_end.max(start + 200),
        words,
    })
}

/// YRC 逐字歌词直接转 TTML（保留 `<span>` 逐字时间轴）
fn yrc_to_ttml(raw: &str) -> Option<String> {
    let mut lines: Vec<YrcLine> = raw.lines().filter_map(parse_yrc_line).collect();
    if lines.is_empty() {
        return None;
    }
    lines.sort_by_key(|l| l.start);
    let mut out = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<tt xmlns=\"http://www.w3.org/ns/ttml\" xmlns:itunes=\"http://music.apple.com/lyric-ttml-internal\" xmlns:ttm=\"http://www.w3.org/ns/ttml#metadata\" xmlns:tts=\"http://www.w3.org/ns/ttml#styling\" itunes:timing=\"Word\" xml:lang=\"zh-CN\">\n  <head>\n    <metadata>\n      <ttm:agent type=\"person\" xml:id=\"v1\"/>\n      <ttm:agent type=\"other\" xml:id=\"v2\"/>\n    </metadata>\n  </head>\n  <body>\n    <div>\n",
    );
    for line in &lines {
        let inner = if line.words.len() > 1 || line.words.iter().any(|w| w.end > w.start) {
            line.words
                .iter()
                .map(|w| {
                    format!(
                        "<span begin=\"{}\" end=\"{}\">{}</span>",
                        format_ttml_time(w.start),
                        format_ttml_time(w.end.max(w.start + 10)),
                        xml_escape(&w.text)
                    )
                })
                .collect::<String>()
        } else {
            xml_escape(
                &line
                    .words
                    .iter()
                    .map(|w| w.text.as_str())
                    .collect::<String>(),
            )
        };
        out.push_str(&format!(
            "      <p begin=\"{}\" end=\"{}\">{}</p>\n",
            format_ttml_time(line.start),
            format_ttml_time(line.end.max(line.start + 200)),
            inner
        ));
    }
    out.push_str("    </div>\n  </body>\n</tt>\n");
    Some(out)
}

fn ttml_from_value(v: &serde_json::Value) -> Option<String> {
    let raw = v
        .get("ttml")
        .and_then(|x| x.as_str())
        .or_else(|| v.pointer("/ttml/lyric").and_then(|x| x.as_str()))
        .unwrap_or("")
        .trim();
    if raw.contains("<tt") && raw.contains("<p") {
        Some(raw.to_string())
    } else {
        None
    }
}

async fn fetch_lrc_only(ctx: &TaskCtx<'_>, task: &DownloadTask) -> Result<String, String> {
    let base = api_base(task);
    if let Ok(url) = build_url(
        &base,
        "/lyric/new",
        &[
            ("id", task.nid.as_str()),
            ("cookie", task.cookie.as_str()),
        ],
    ) {
        if let Ok(v) = get_json(ctx.client, &url, &task.source).await {
            let lrc = v
                .pointer("/lrc/lyric")
                .and_then(|x| x.as_str())
                .unwrap_or("");
            if let Some(text) = usable_lrc(lrc) {
                return Ok(text);
            }
            let yrc = v
                .pointer("/yrc/lyric")
                .and_then(|x| x.as_str())
                .unwrap_or("");
            if !yrc.trim().is_empty() {
                let y = yrc_to_lrc(yrc);
                if !lyric_is_placeholder(&y) && !parse_lrc_lines(&y).is_empty() {
                    return Ok(y);
                }
            }
        }
    }
    if let Ok(url) = build_url(
        &base,
        "/lyric",
        &[
            ("id", task.nid.as_str()),
            ("cookie", task.cookie.as_str()),
        ],
    ) {
        if let Ok(v) = get_json(ctx.client, &url, &task.source).await {
            let lrc = v
                .pointer("/lrc/lyric")
                .and_then(|x| x.as_str())
                .unwrap_or("");
            if let Some(text) = usable_lrc(lrc) {
                return Ok(text);
            }
        }
    }
    Err("暂无歌词".into())
}

/// 自动歌词优先级：
/// 1. 直接 TTML（QQ 后端 `/lyric/ttml` 内部已做 QRC 解密转 TTML）
/// 2. QRC / YRC 转 TTML（网易云 `/lyric/new` 的 yrc 逐字歌词保留词级时间轴）
/// 3. 以上都没有时回退 LRC
async fn fetch_best_lyric(
    ctx: &TaskCtx<'_>,
    task: &DownloadTask,
) -> Result<(String, &'static str), String> {
    let base = api_base(task);

    // 1. 直接 TTML（QQ：/lyric/ttml = QRC → TTML）
    if task.source == "qq" {
        if let Ok(url) = build_url(
            &base,
            "/lyric/ttml",
            &[
                ("id", task.nid.as_str()),
                ("cookie", task.cookie.as_str()),
            ],
        ) {
            if let Ok(v) = get_json(ctx.client, &url, &task.source).await {
                if let Some(t) = ttml_from_value(&v) {
                    return Ok((t, "ttml"));
                }
            }
        }
    }

    // 2. /lyric/new：先看是否直接带 TTML；其次 YRC → TTML；最后暂存 LRC 兜底
    let mut lrc_fallback: Option<String> = None;
    if let Ok(url) = build_url(
        &base,
        "/lyric/new",
        &[
            ("id", task.nid.as_str()),
            ("cookie", task.cookie.as_str()),
        ],
    ) {
        if let Ok(v) = get_json(ctx.client, &url, &task.source).await {
            if let Some(t) = ttml_from_value(&v) {
                return Ok((t, "ttml"));
            }
            let yrc = v
                .pointer("/yrc/lyric")
                .and_then(|x| x.as_str())
                .unwrap_or("");
            if !yrc.trim().is_empty() {
                if let Some(t) = yrc_to_ttml(yrc) {
                    return Ok((t, "ttml"));
                }
                let y = yrc_to_lrc(yrc);
                if !lyric_is_placeholder(&y) && !parse_lrc_lines(&y).is_empty() {
                    return Ok((lrc_to_ttml(&y), "ttml"));
                }
            }
            let lrc = v
                .pointer("/lrc/lyric")
                .and_then(|x| x.as_str())
                .unwrap_or("");
            if let Some(text) = usable_lrc(lrc) {
                lrc_fallback = Some(text);
            }
        }
    }
    if let Some(text) = lrc_fallback {
        return Ok((text, "lrc"));
    }

    // 3. 兜底旧 /lyric 接口
    if let Ok(url) = build_url(
        &base,
        "/lyric",
        &[
            ("id", task.nid.as_str()),
            ("cookie", task.cookie.as_str()),
        ],
    ) {
        if let Ok(v) = get_json(ctx.client, &url, &task.source).await {
            let lrc = v
                .pointer("/lrc/lyric")
                .and_then(|x| x.as_str())
                .unwrap_or("");
            if let Some(text) = usable_lrc(lrc) {
                return Ok((text, "lrc"));
            }
        }
    }

    Err("暂无歌词".into())
}

fn write_lyric_file(audio_path: &Path, fmt: &str, text: &str) -> Result<(), String> {
    if text.trim().is_empty() {
        return Err("歌词为空".into());
    }
    let ext = if fmt == "ttml" { "ttml" } else { "lrc" };
    let path = audio_path.with_extension(ext);
    let other = if ext == "lrc" { "ttml" } else { "lrc" };
    let _ = std::fs::remove_file(audio_path.with_extension(other));
    std::fs::write(&path, text).map_err(|e| format!("写入歌词失败：{e}"))
}

async fn process_task(ctx: &TaskCtx<'_>, task: &DownloadTask, fmt: &str) -> Result<DoneInfo, String> {
    let _ = std::fs::create_dir_all(&ctx.paths.music);
    let (audio_url, encode_hint) = resolve_audio_url(ctx.client, task).await?;
    let (tmp_path, ext, _size) = download_audio(ctx, task, &audio_url, &encode_hint, 0).await?;

    let cover = fetch_cover(ctx, &task.source, &task.cover).await;
    if let Err(err) = write_tags(&tmp_path, task, cover) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(err);
    }

    let fallback = reqwest::Url::parse(&audio_url)
        .ok()
        .and_then(|u| {
            u.path_segments()
                .and_then(|mut s| s.next_back().map(|x| x.to_string()))
        })
        .unwrap_or_else(|| "未命名".into());
    let base = file_base(task, &fallback);
    let final_path = ctx.paths.music.join(format!("{base}.{ext}"));
    if final_path.exists() {
        let _ = std::fs::remove_file(&final_path);
    }
    std::fs::rename(&tmp_path, &final_path)
        .map_err(|e| format!("保存下载文件失败：{e}"))?;

    let mut has_lyric = false;
    if fmt != "none" {
        let lyric_result = if fmt == "lrc" {
            fetch_lrc_only(ctx, task).await.map(|t| (t, "lrc"))
        } else {
            fetch_best_lyric(ctx, task).await
        };
        match lyric_result {
            Ok((text, actual_fmt)) => {
                if write_lyric_file(&final_path, actual_fmt, &text).is_ok() {
                    has_lyric = true;
                }
            }
            Err(_) => {
                // 纯音乐或暂无歌词：保留音频，不视为下载失败
            }
        }
    }

    Ok(DoneInfo {
        file: final_path.to_string_lossy().to_string(),
        lyric: has_lyric,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lrc_parse_and_ttml_roundtrip() {
        let lrc = "[ti:测试]\n[00:01.50]第一句\n[00:03.20][00:06.00]副歌\n[00:09.12]最后一句\n";
        let lines = parse_lrc_lines(lrc);
        assert_eq!(lines.len(), 4);
        assert_eq!(lines[0], (1500, "第一句".into()));
        let ttml = lrc_to_ttml(lrc);
        assert!(ttml.contains("<p begin=\"00:00:01.500\""));
        let back = ttml_lines(&ttml);
        assert_eq!(back.len(), 4);
        assert_eq!(back[0].2, "第一句");
        let lrc2 = ttml_to_lrc(&ttml);
        assert!(lrc2.contains("[00:01.50]第一句"));
    }
}