//! 本地音乐库：文件夹 → 扫描标签/封面/歌词 → SQLite 索引。
//! 扫描放在独立线程里跑，几万首也不会卡住界面。

use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use lofty::file::TaggedFileExt;
use lofty::prelude::{Accessor, AudioFile, ItemKey};
use rusqlite::{params, Connection};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::state::{add_root, AllowedRoots, AppPaths, DesktopState};

const AUDIO_EXT: &[&str] = &[
    "mp3", "flac", "wav", "m4a", "aac", "ogg", "oga", "opus", "webm", "aiff", "aif",
];

#[derive(Serialize, Clone)]
pub struct Folder {
    pub id: i64,
    pub path: String,
    pub count: i64,
}

#[derive(Serialize, Clone)]
pub struct Track {
    pub id: i64,
    pub folder_id: i64,
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration: f64,
    pub cover: String,
    pub lrc: String,
    pub codec: String,
    pub bitrate: i64,
    pub sample_rate: i64,
    pub bit_depth: i64,
    pub channels: i64,
    pub size: i64,
}

pub fn init_db(path: &Path) -> rusqlite::Result<()> {
    let conn = Connection::open(path)?;
    conn.pragma_update(None, "journal_mode", "WAL").ok();
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS folders(
            id INTEGER PRIMARY KEY,
            path TEXT NOT NULL UNIQUE,
            added INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS tracks(
            id INTEGER PRIMARY KEY,
            folder_id INTEGER NOT NULL,
            path TEXT NOT NULL UNIQUE,
            title TEXT NOT NULL DEFAULT '',
            artist TEXT NOT NULL DEFAULT '',
            album TEXT NOT NULL DEFAULT '',
            duration REAL NOT NULL DEFAULT 0,
            cover TEXT NOT NULL DEFAULT '',
            lrc TEXT NOT NULL DEFAULT '',
            codec TEXT NOT NULL DEFAULT '',
            bitrate INTEGER NOT NULL DEFAULT 0,
            sample_rate INTEGER NOT NULL DEFAULT 0,
            bit_depth INTEGER NOT NULL DEFAULT 0,
            channels INTEGER NOT NULL DEFAULT 0,
            size INTEGER NOT NULL DEFAULT 0,
            mtime INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_tracks_folder ON tracks(folder_id);",
    )?;
    Ok(())
}

fn db(path: &Path) -> Result<Connection, String> {
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    conn.busy_timeout(std::time::Duration::from_secs(5)).ok();
    Ok(conn)
}

fn load_roots(paths: &AppPaths, roots: &AllowedRoots) {
    if let Ok(conn) = db(&paths.db) {
        if let Ok(mut stmt) = conn.prepare("SELECT path FROM folders") {
            if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
                for p in rows.flatten() {
                    add_root(roots, Path::new(&p));
                }
            }
        }
    }
}

pub fn boot(paths: &AppPaths, roots: &AllowedRoots) -> Result<(), String> {
    init_db(&paths.db).map_err(|e| e.to_string())?;
    load_roots(paths, roots);
    add_root(roots, &paths.covers);
    add_root(roots, &paths.offline);
    add_root(roots, &paths.music);
    let _ = ensure_music_folder(paths);
    Ok(())
}

/// 确保根目录 `music/` 作为固定音乐库文件夹存在，返回其 folder id。
pub fn ensure_music_folder(paths: &AppPaths) -> Result<i64, String> {
    let _ = std::fs::create_dir_all(&paths.music);
    let canonical = paths.music.canonicalize().unwrap_or_else(|_| paths.music.clone());
    let path_str = canonical.to_string_lossy().to_string();
    let conn = db(&paths.db)?;
    let added = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    conn.execute(
        "INSERT INTO folders(path, added) VALUES(?1, ?2) ON CONFLICT(path) DO NOTHING",
        params![path_str, added],
    )
    .map_err(|e| e.to_string())?;
    conn.query_row(
        "SELECT id FROM folders WHERE path=?1",
        params![path_str],
        |r| r.get(0),
    )
    .map_err(|e| e.to_string())
}

/// 启动时后台扫描根目录 `music/`（不阻塞窗口创建）。
pub fn auto_scan(app: AppHandle, paths: AppPaths, roots: AllowedRoots) {
    if let Ok(id) = ensure_music_folder(&paths) {
        add_root(&roots, &paths.music);
        start_scan(app, paths, roots, Some(id));
    }
}

/// 下载完成后只重扫根目录 `music/`。
pub fn rescan_music(app: &AppHandle, paths: &AppPaths, roots: &AllowedRoots) {
    if let Ok(id) = ensure_music_folder(paths) {
        add_root(roots, &paths.music);
        start_scan(app.clone(), paths.clone(), roots.clone(), Some(id));
    }
}

#[tauri::command]
pub async fn library_folders(state: State<'_, DesktopState>) -> Result<Vec<Folder>, String> {
    let paths = state.paths.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db(&paths.db)?;
        let mut stmt = conn
            .prepare("SELECT f.id, f.path, (SELECT COUNT(*) FROM tracks t WHERE t.folder_id=f.id) FROM folders f ORDER BY f.id")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(Folder {
                    id: r.get(0)?,
                    path: r.get(1)?,
                    count: r.get(2)?,
                })
            })
            .map_err(|e| e.to_string())?;
        Ok(rows.flatten().collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn library_add_folder(
    app: AppHandle,
    state: State<'_, DesktopState>,
    path: String,
) -> Result<Folder, String> {
    let canonical = PathBuf::from(&path)
        .canonicalize()
        .map_err(|e| format!("无法访问该文件夹：{e}"))?;
    let path_str = canonical.to_string_lossy().to_string();
    let paths = state.paths.clone();
    let roots = state.roots.clone();
    add_root(&roots, &canonical);

    let folder = {
        let paths = paths.clone();
        let path_str = path_str.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let conn = db(&paths.db)?;
            let added = std::time::SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            conn.execute(
                "INSERT INTO folders(path, added) VALUES(?1, ?2)
                 ON CONFLICT(path) DO UPDATE SET added=excluded.added",
                params![path_str, added as i64],
            )
            .map_err(|e| e.to_string())?;
            let id: i64 = conn
                .query_row(
                    "SELECT id FROM folders WHERE path=?1",
                    params![path_str],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            Ok::<Folder, String>(Folder {
                id,
                path: path_str,
                count: 0,
            })
        })
        .await
        .map_err(|e| e.to_string())??
    };

    start_scan(app, paths, roots, Some(folder.id));
    Ok(folder)
}

#[tauri::command]
pub async fn library_remove_folder(
    state: State<'_, DesktopState>,
    id: i64,
) -> Result<(), String> {
    let paths = state.paths.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db(&paths.db)?;
        conn.execute("DELETE FROM tracks WHERE folder_id=?1", params![id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM folders WHERE id=?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn library_rescan(
    app: AppHandle,
    state: State<'_, DesktopState>,
    folder_id: Option<i64>,
) -> Result<(), String> {
    start_scan(app, state.paths.clone(), state.roots.clone(), folder_id);
    Ok(())
}

pub fn tracks_in_folder(paths: &AppPaths, folder_id: Option<i64>) -> Result<Vec<Track>, String> {
    let conn = db(&paths.db)?;
    let sql = "SELECT id, folder_id, path, title, artist, album, duration, cover, lrc,
                      codec, bitrate, sample_rate, bit_depth, channels, size
               FROM tracks WHERE (?1 IS NULL OR folder_id=?1)
               ORDER BY artist COLLATE NOCASE, album COLLATE NOCASE, title COLLATE NOCASE";
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![folder_id], |r| {
            Ok(Track {
                id: r.get(0)?,
                folder_id: r.get(1)?,
                path: r.get(2)?,
                title: r.get(3)?,
                artist: r.get(4)?,
                album: r.get(5)?,
                duration: r.get(6)?,
                cover: r.get(7)?,
                lrc: r.get(8)?,
                codec: r.get(9)?,
                bitrate: r.get(10)?,
                sample_rate: r.get(11)?,
                bit_depth: r.get(12)?,
                channels: r.get(13)?,
                size: r.get(14)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.flatten().collect())
}

#[tauri::command]
pub async fn library_tracks(
    state: State<'_, DesktopState>,
    folder_id: Option<i64>,
) -> Result<Vec<Track>, String> {
    let paths = state.paths.clone();
    tauri::async_runtime::spawn_blocking(move || tracks_in_folder(&paths, folder_id))
        .await
        .map_err(|e| e.to_string())?
}

pub fn track_path(paths: &AppPaths, id: i64) -> Result<String, String> {
    let conn = db(&paths.db)?;
    conn.query_row("SELECT path FROM tracks WHERE id=?1", params![id], |r| {
        r.get::<_, String>(0)
    })
    .map_err(|e| format!("找不到歌曲：{e}"))
}

pub fn forget_track(paths: &AppPaths, id: i64) -> Result<(), String> {
    let conn = db(&paths.db)?;
    conn.execute("DELETE FROM tracks WHERE id=?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn library_lrc(state: State<'_, DesktopState>, id: i64) -> Result<String, String> {
    let paths = state.paths.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db(&paths.db)?;
        let p: String = conn
            .query_row("SELECT lrc FROM tracks WHERE id=?1", params![id], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        if p.is_empty() {
            return Ok(String::new());
        }
        std::fs::read_to_string(p).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize, Clone)]
struct ScanEvent {
    folder: i64,
    done: i64,
    total: i64,
    phase: &'static str,
}

pub fn start_scan(app: AppHandle, paths: AppPaths, roots: AllowedRoots, only: Option<i64>) {
    std::thread::Builder::new()
        .name("milayer-library".into())
        .spawn(move || {
            let folders: Vec<(i64, String)> = match db(&paths.db) {
                Ok(conn) => {
                    let sql = if only.is_some() {
                        "SELECT id, path FROM folders WHERE id=?1"
                    } else {
                        "SELECT id, path FROM folders WHERE ?1 IS NULL"
                    };
                    conn.prepare(sql)
                        .and_then(|mut s| {
                            let rows = s.query_map(params![only], |r| {
                                Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
                            })?;
                            Ok(rows.flatten().collect())
                        })
                        .unwrap_or_default()
                }
                Err(_) => return,
            };

            for (fid, fpath) in folders {
                add_root(&roots, Path::new(&fpath));
                if let Err(err) = scan_one(&app, &paths, fid, Path::new(&fpath)) {
                    eprintln!("[library] scan {fpath}: {err}");
                    let _ = app.emit(
                        "library://scan",
                        ScanEvent {
                            folder: fid,
                            done: 0,
                            total: 0,
                            phase: "error",
                        },
                    );
                }
            }
            let _ = app.emit("library://done", ());
        })
        .ok();
}

fn scan_one(app: &AppHandle, paths: &AppPaths, folder_id: i64, root: &Path) -> Result<(), String> {
    let mut files: Vec<PathBuf> = Vec::new();
    for entry in walkdir::WalkDir::new(root)
        .follow_links(false)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let ext = entry
            .path()
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default();
        if AUDIO_EXT.contains(&ext.as_str()) {
            files.push(entry.into_path());
        }
    }

    let total = files.len() as i64;
    let _ = app.emit(
        "library://scan",
        ScanEvent {
            folder: folder_id,
            done: 0,
            total,
            phase: "start",
        },
    );

    let mut conn = db(&paths.db)?;
    conn.execute("DELETE FROM tracks WHERE folder_id=?1", params![folder_id])
        .map_err(|e| e.to_string())?;

    for (i, file) in files.iter().enumerate() {
        if i % 12 == 0 {
            let _ = app.emit(
                "library://scan",
                ScanEvent {
                    folder: folder_id,
                    done: i as i64,
                    total,
                    phase: "scan",
                },
            );
        }
        if let Ok(t) = read_track(paths, folder_id, file) {
            conn.execute(
                "INSERT INTO tracks(folder_id, path, title, artist, album, duration, cover, lrc,
                                    codec, bitrate, sample_rate, bit_depth, channels, size, mtime)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)
                 ON CONFLICT(path) DO UPDATE SET
                    folder_id=excluded.folder_id, title=excluded.title, artist=excluded.artist,
                    album=excluded.album, duration=excluded.duration, cover=excluded.cover,
                    lrc=excluded.lrc, codec=excluded.codec, bitrate=excluded.bitrate,
                    sample_rate=excluded.sample_rate, bit_depth=excluded.bit_depth,
                    channels=excluded.channels, size=excluded.size, mtime=excluded.mtime",
                params![
                    t.folder_id,
                    t.path,
                    t.title,
                    t.artist,
                    t.album,
                    t.duration,
                    t.cover,
                    t.lrc,
                    t.codec,
                    t.bitrate,
                    t.sample_rate,
                    t.bit_depth,
                    t.channels,
                    t.size,
                    t.mtime
                ],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    let _ = app.emit(
        "library://scan",
        ScanEvent {
            folder: folder_id,
            done: total,
            total,
            phase: "done",
        },
    );
    Ok(())
}

struct ParsedTrack {
    folder_id: i64,
    path: String,
    title: String,
    artist: String,
    album: String,
    duration: f64,
    cover: String,
    lrc: String,
    codec: String,
    bitrate: i64,
    sample_rate: i64,
    bit_depth: i64,
    channels: i64,
    size: i64,
    mtime: i64,
}

fn read_track(paths: &AppPaths, folder_id: i64, path: &Path) -> Result<ParsedTrack, String> {
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("未命名")
        .to_string();
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_uppercase();
    let meta = std::fs::metadata(path).map_err(|e| e.to_string())?;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let size = meta.len() as i64;

    let mut title = stem.clone();
    let mut artist = String::new();
    let mut album = String::new();
    let mut duration = 0.0;
    let mut cover = String::new();
    let mut bitrate = 0i64;
    let mut sample_rate = 0i64;
    let mut bit_depth = 0i64;
    let mut channels = 0i64;

    if let Ok(tagged) = lofty::read_from_path(path) {
        duration = tagged.properties().duration().as_secs_f64();
        bitrate = tagged.properties().audio_bitrate().unwrap_or(0) as i64;
        sample_rate = tagged.properties().sample_rate().unwrap_or(0) as i64;
        bit_depth = tagged.properties().bit_depth().unwrap_or(0) as i64;
        channels = tagged.properties().channels().unwrap_or(0) as i64;

        if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
            if let Some(v) = tag.title() {
                if !v.trim().is_empty() {
                    title = v.trim().to_string();
                }
            }
            if let Some(v) = tag.artist() {
                artist = v.trim().to_string();
            }
            if let Some(v) = tag.album() {
                album = v.trim().to_string();
            }
            if let Some(v) = tag.get_string(&ItemKey::AlbumArtist) {
                if artist.is_empty() {
                    artist = v.trim().to_string();
                }
            }
            if let Some(pic) = tag.pictures().first() {
                let ext = match pic.mime_type().map(|m| m.as_str()) {
                    Some("image/png") => "png",
                    Some("image/webp") => "webp",
                    _ => "jpg",
                };
                let name = cover_name(path, mtime, ext);
                let out = paths.covers.join(&name);
                if !out.exists() {
                    if std::fs::write(&out, pic.data()).is_ok() {
                        cover = out.to_string_lossy().to_string();
                    }
                } else {
                    cover = out.to_string_lossy().to_string();
                }
            }
        }
    } else {
        // 标签读取失败也先把文件收进库，至少能播
        duration = 0.0;
    }

    if artist.is_empty() {
        artist = "本地音乐".into();
    }

    if cover.is_empty() {
        for ext in ["jpg", "jpeg", "png", "webp"] {
            let p = path.with_extension(ext);
            if p.exists() {
                cover = p.to_string_lossy().to_string();
                break;
            }
        }
    }

    let lrc_path = path.with_extension("lrc");
    let ttml_path = path.with_extension("ttml");
    let lrc = if lrc_path.exists() {
        lrc_path.to_string_lossy().to_string()
    } else if ttml_path.exists() {
        ttml_path.to_string_lossy().to_string()
    } else {
        String::new()
    };

    Ok(ParsedTrack {
        folder_id,
        path: path.to_string_lossy().to_string(),
        title,
        artist,
        album,
        duration,
        cover,
        lrc,
        codec: ext,
        bitrate,
        sample_rate,
        bit_depth,
        channels,
        size,
        mtime,
    })
}

fn cover_name(path: &Path, mtime: i64, ext: &str) -> String {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    let mut h = DefaultHasher::new();
    path.to_string_lossy().hash(&mut h);
    mtime.hash(&mut h);
    format!("{:x}.{}", h.finish(), ext)
}
