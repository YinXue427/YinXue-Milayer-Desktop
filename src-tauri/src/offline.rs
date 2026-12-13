//! 离线缓存：把正在播放的网易云音频落到本机，下次直接读本地文件。
//!
//! 下载与播放互不阻塞：播放走代理流，后台同时写盘；进度通过事件推给前端。

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use futures_util::StreamExt;
use tokio::io::AsyncWriteExt;
use rusqlite::{params, Connection};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::state::DesktopState;

static ACTIVE: Mutex<Option<HashSet<String>>> = Mutex::new(None);

fn active() -> std::sync::MutexGuard<'static, Option<HashSet<String>>> {
    ACTIVE.lock().unwrap()
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[derive(Serialize, Clone)]
pub struct OfflineItem {
    pub nid: String,
    pub path: String,
    pub title: String,
    pub artist: String,
    pub cover: String,
    pub quality: String,
    pub size: i64,
    pub created: i64,
}

#[derive(Serialize, Clone)]
pub struct OfflineStats {
    pub count: i64,
    pub size: i64,
    pub limit_gb: f64,
}

fn db(path: &Path) -> Result<Connection, String> {
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    conn.busy_timeout(std::time::Duration::from_secs(5)).ok();
    Ok(conn)
}

pub fn init_db(path: &Path) -> Result<(), String> {
    let conn = db(path)?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS offline(
            nid TEXT PRIMARY KEY,
            path TEXT NOT NULL,
            title TEXT NOT NULL DEFAULT '',
            artist TEXT NOT NULL DEFAULT '',
            cover TEXT NOT NULL DEFAULT '',
            quality TEXT NOT NULL DEFAULT '',
            size INTEGER NOT NULL DEFAULT 0,
            created INTEGER NOT NULL DEFAULT 0,
            accessed INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS media_settings(
            k TEXT PRIMARY KEY,
            v TEXT NOT NULL
        );",
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn limit_gb(path: &Path) -> f64 {
    db(path)
        .ok()
        .and_then(|c| {
            c.query_row(
                "SELECT v FROM media_settings WHERE k='offline_limit_gb'",
                [],
                |r| r.get::<_, String>(0),
            )
            .ok()
        })
        .and_then(|v| v.parse::<f64>().ok())
        .filter(|v| *v > 0.2)
        .unwrap_or(2.0)
}

fn total_size(path: &Path) -> i64 {
    db(path)
        .ok()
        .and_then(|c| {
            c.query_row("SELECT COALESCE(SUM(size),0) FROM offline", [], |r| {
                r.get::<_, i64>(0)
            })
            .ok()
        })
        .unwrap_or(0)
}

fn evict_if_needed(path: &Path) -> Result<(), String> {
    let limit = (limit_gb(path) * 1024.0 * 1024.0 * 1024.0) as i64;
    let mut total = total_size(path);
    if total <= limit {
        return Ok(());
    }
    let conn = db(path)?;
    let mut stmt = conn
        .prepare("SELECT nid, path, size FROM offline ORDER BY accessed ASC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    for item in rows.flatten() {
        if total <= limit {
            break;
        }
        let _ = std::fs::remove_file(&item.1);
        let _ = conn.execute("DELETE FROM offline WHERE nid=?1", params![item.0]);
        total -= item.2;
    }
    Ok(())
}

#[tauri::command]
pub async fn offline_lookup(
    state: State<'_, DesktopState>,
    nid: String,
) -> Result<Option<OfflineItem>, String> {
    let paths = state.paths.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db(&paths.db)?;
        let item = conn
            .query_row(
                "SELECT nid, path, title, artist, cover, quality, size, created FROM offline WHERE nid=?1",
                params![nid],
                |r| {
                    Ok(OfflineItem {
                        nid: r.get(0)?,
                        path: r.get(1)?,
                        title: r.get(2)?,
                        artist: r.get(3)?,
                        cover: r.get(4)?,
                        quality: r.get(5)?,
                        size: r.get(6)?,
                        created: r.get(7)?,
                    })
                },
            )
            .ok();
        if let Some(ref it) = item {
            if !Path::new(&it.path).is_file() {
                let _ = conn.execute("DELETE FROM offline WHERE nid=?1", params![it.nid]);
                return Ok(None);
            }
            let _ = conn.execute(
                "UPDATE offline SET accessed=?1 WHERE nid=?2",
                params![now(), it.nid],
            );
        }
        Ok(item)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn offline_list(state: State<'_, DesktopState>) -> Result<Vec<OfflineItem>, String> {
    let paths = state.paths.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db(&paths.db)?;
        let mut stmt = conn
            .prepare(
                "SELECT nid, path, title, artist, cover, quality, size, created
                 FROM offline ORDER BY created DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(OfflineItem {
                    nid: r.get(0)?,
                    path: r.get(1)?,
                    title: r.get(2)?,
                    artist: r.get(3)?,
                    cover: r.get(4)?,
                    quality: r.get(5)?,
                    size: r.get(6)?,
                    created: r.get(7)?,
                })
            })
            .map_err(|e| e.to_string())?;
        Ok::<Vec<OfflineItem>, String>(rows.flatten().collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn offline_stats(state: State<'_, DesktopState>) -> Result<OfflineStats, String> {
    let paths = state.paths.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let count = db(&paths.db)
            .ok()
            .and_then(|c| {
                c.query_row("SELECT COUNT(*) FROM offline", [], |r| r.get::<_, i64>(0))
                    .ok()
            })
            .unwrap_or(0);
        Ok(OfflineStats {
            count,
            size: total_size(&paths.db),
            limit_gb: limit_gb(&paths.db),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn offline_set_limit(
    state: State<'_, DesktopState>,
    gb: f64,
) -> Result<(), String> {
    let paths = state.paths.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db(&paths.db)?;
        conn.execute(
            "INSERT INTO media_settings(k,v) VALUES('offline_limit_gb',?1)
             ON CONFLICT(k) DO UPDATE SET v=excluded.v",
            params![format!("{gb:.1}")],
        )
        .map_err(|e| e.to_string())?;
        evict_if_needed(&paths.db)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn offline_remove(state: State<'_, DesktopState>, nid: String) -> Result<(), String> {
    let paths = state.paths.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db(&paths.db)?;
        let p: Option<String> = conn
            .query_row("SELECT path FROM offline WHERE nid=?1", params![nid], |r| {
                r.get(0)
            })
            .ok();
        if let Some(p) = p {
            let _ = std::fs::remove_file(p);
        }
        conn.execute("DELETE FROM offline WHERE nid=?1", params![nid])
            .map_err(|e| e.to_string())?;
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn offline_clear(state: State<'_, DesktopState>) -> Result<(), String> {
    let paths = state.paths.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db(&paths.db)?;
        if let Ok(mut stmt) = conn.prepare("SELECT path FROM offline") {
            if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
                for p in rows.flatten() {
                    let _ = std::fs::remove_file(p);
                }
            }
        }
        conn.execute("DELETE FROM offline", []).map_err(|e| e.to_string())?;
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(serde::Deserialize, Clone)]
pub struct OfflineTask {
    pub nid: String,
    pub url: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub cover: String,
    #[serde(default)]
    pub quality: String,
}

#[tauri::command]
pub async fn offline_enqueue(
    app: AppHandle,
    state: State<'_, DesktopState>,
    task: OfflineTask,
) -> Result<(), String> {
    if !(task.url.starts_with("http://") || task.url.starts_with("https://")) {
        return Err("bad url".into());
    }
    {
        let mut guard = active();
        let set = guard.get_or_insert_with(HashSet::new);
        if !set.insert(task.nid.clone()) {
            return Ok(());
        }
    }
    let paths = state.paths.clone();
    let nid = task.nid.clone();

    tauri::async_runtime::spawn(async move {
        let result = download_one(&app, &paths, &task).await;
        match result {
            Ok((path, size, quality)) => {
                if let Ok(conn) = db(&paths.db) {
                    let _ = conn.execute(
                        "INSERT INTO offline(nid,path,title,artist,cover,quality,size,created,accessed)
                         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?8)
                         ON CONFLICT(nid) DO UPDATE SET path=excluded.path, title=excluded.title,
                            artist=excluded.artist, cover=excluded.cover, quality=excluded.quality,
                            size=excluded.size, created=excluded.created, accessed=excluded.accessed",
                        params![
                            nid,
                            path.to_string_lossy().to_string(),
                            task.title,
                            task.artist,
                            task.cover,
                            quality,
                            size,
                            now()
                        ],
                    );
                    let _ = evict_if_needed(&paths.db);
                }
                let _ = app.emit(
                    "offline://progress",
                    serde_json::json!({"nid": nid, "state": "done", "received": size, "total": size}),
                );
            }
            Err(err) => {
                let _ = app.emit(
                    "offline://progress",
                    serde_json::json!({"nid": nid, "state": "error", "error": err}),
                );
            }
        }
        if let Some(set) = active().as_mut() {
            set.remove(&nid);
        }
    });
    Ok(())
}

async fn download_one(
    app: &AppHandle,
    paths: &crate::state::AppPaths,
    task: &OfflineTask,
) -> Result<(PathBuf, i64, String), String> {
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get(&task.url)
        .header(reqwest::header::USER_AGENT, "Mozilla/5.0 Milayer/2.79")
        .header(reqwest::header::REFERER, "https://music.163.com/")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("上游返回 {}", resp.status()));
    }
    let total = resp.content_length().unwrap_or(0) as i64;

    let ct = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let ext = ext_for(task, &ct);
    let safe_nid: String = task
        .nid
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let final_path = paths.offline.join(format!("{safe_nid}.{ext}"));
    let tmp_path = paths.offline.join(format!("{safe_nid}.part"));

    let mut file = tokio::fs::File::create(&tmp_path)
        .await
        .map_err(|e| e.to_string())?;
    let mut stream = resp.bytes_stream();
    let mut received: i64 = 0;
    let mut last_emit = 0i64;

    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| e.to_string())?;
        file.write_all(&bytes).await.map_err(|e| e.to_string())?;
        received += bytes.len() as i64;
        if received - last_emit > 900_000 || (total > 0 && received >= total) {
            last_emit = received;
            let _ = app.emit(
                "offline://progress",
                serde_json::json!({"nid": task.nid, "state": "downloading", "received": received, "total": total}),
            );
        }
    }
    file.flush().await.ok();
    drop(file);
    tokio::fs::rename(&tmp_path, &final_path)
        .await
        .map_err(|e| e.to_string())?;
    let quality = if task.quality.is_empty() {
        ct.to_string()
    } else {
        task.quality.clone()
    };
    Ok((final_path, received, quality))
}

fn ext_for(task: &OfflineTask, ct: &str) -> &'static str {
    if ct.contains("flac") {
        return "flac";
    }
    if ct.contains("mpeg") || ct.contains("mp3") {
        return "mp3";
    }
    if ct.contains("mp4") || ct.contains("m4a") || ct.contains("aac") {
        return "m4a";
    }
    if ct.contains("ogg") || ct.contains("opus") {
        return "ogg";
    }
    if ct.contains("wav") {
        return "wav";
    }
    let lower = task.url.to_ascii_lowercase();
    for ext in ["flac", "mp3", "m4a", "ogg", "wav"] {
        if lower.contains(&format!(".{ext}")) {
            return match ext {
                "flac" => "flac",
                "mp3" => "mp3",
                "m4a" => "m4a",
                "ogg" => "ogg",
                _ => "wav",
            };
        }
    }
    "mp3"
}
