//! 桌面端共享状态：数据目录、媒体服务地址、本地库允许访问的根目录。

use std::path::PathBuf;
use std::sync::{Arc, RwLock};

#[derive(Clone, Debug, serde::Serialize)]
pub struct MediaInfo {
    pub port: u16,
    pub token: String,
    pub base: String,
}

#[derive(Clone, Debug)]
pub struct AppPaths {
    pub data: PathBuf,
    pub db: PathBuf,
    pub covers: PathBuf,
    pub offline: PathBuf,
    /// 可执行文件根目录下的显式下载 / 本地音乐库目录
    pub music: PathBuf,
}

impl AppPaths {
    pub fn new(data: PathBuf) -> std::io::Result<Self> {
        let covers = data.join("covers");
        let offline = data.join("offline");
        let root = data
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| data.clone());
        let music = root.join("music");
        std::fs::create_dir_all(&covers)?;
        std::fs::create_dir_all(&offline)?;
        std::fs::create_dir_all(&music)?;
        Ok(Self {
            db: data.join("milayer.db"),
            data,
            covers,
            offline,
            music,
        })
    }
}

/// 媒体服务只允许读取这些目录里的文件（本地库文件夹、封面缓存、离线缓存）。
pub type AllowedRoots = Arc<RwLock<Vec<PathBuf>>>;

pub fn add_root(roots: &AllowedRoots, path: &std::path::Path) {
    let Ok(canon) = path.canonicalize() else { return };
    let mut list = roots.write().unwrap();
    if !list.iter().any(|p| p == &canon) {
        list.push(canon);
    }
}

pub fn is_allowed(roots: &AllowedRoots, path: &std::path::Path) -> bool {
    let Ok(canon) = path.canonicalize() else { return false };
    roots.read().unwrap().iter().any(|root| canon.starts_with(root))
}

/// Tauri 托管状态：所有模块共用同一份路径、媒体服务信息与授权目录。
pub struct DesktopState {
    pub paths: AppPaths,
    pub media: MediaInfo,
    pub roots: AllowedRoots,
}

/// 主窗口每 700ms 推给 Rust 的播放快照。托盘菜单、任务栏歌词、
/// 手机遥控与系统媒体控制共用这一份数据，避免各自反向问页面。
#[derive(Clone, Default, serde::Serialize, serde::Deserialize)]
pub struct PlayerSnap {
    pub title: String,
    #[serde(default)]
    pub nid: String,
    pub artist: String,
    pub cover: String,
    pub playing: bool,
    pub position: f64,
    pub duration: f64,
    #[serde(default)]
    pub lyric: String,
    #[serde(default)]
    pub volume: f64,
    #[serde(default)]
    pub mode: String,
    #[serde(default)]
    pub next_title: String,
    #[serde(default)]
    pub next_artist: String,
    #[serde(default)]
    pub lyric_title: bool,
}
