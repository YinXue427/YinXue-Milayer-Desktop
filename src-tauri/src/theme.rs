//! 主题包（Theme Pack）
//!
//! 用户把 zip 丢进 exe 同目录的 `themes/`，zip 里放 `theme.json` 和一份 CSS。
//! 这里负责：扫包 → 校验 → 解到数据目录 → 运行时把 CSS 交给页面注入。
//! 主题只改样式，不执行脚本；CSS 里的相对图片会内联成 data URI，避免额外协议。

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager};

const MAX_ZIP: usize = 12 * 1024 * 1024;
const MAX_FILES: usize = 300;
const MAX_TOTAL: usize = 40 * 1024 * 1024;
const MAX_ASSET: usize = 3 * 1024 * 1024;
const MAX_CSS: usize = 512 * 1024;

#[derive(Serialize, Clone, Default)]
pub struct ThemeInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub description: String,
    pub accent: String,
    pub cover: Option<String>,
    pub applied: bool,
    pub css_size: usize,
    pub source: String,
}

#[derive(Serialize, Clone, Default)]
pub struct ThemeBoot {
    pub id: String,
    pub name: String,
    pub css: String,
    pub accent: String,
}

#[derive(Deserialize, Clone, Default)]
struct Manifest {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    author: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    accent: String,
    #[serde(default)]
    cover: String,
    #[serde(default = "default_css")]
    css: String,
}

fn default_css() -> String {
    "theme.css".to_string()
}

struct ZipFile {
    name: String,
    data: Vec<u8>,
}

struct Pack {
    id: String,
    files: Vec<ZipFile>,
}

/// exe 同目录的 themes/：用户放 zip 的地方
fn pack_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join("themes")))
        .unwrap_or_else(|| PathBuf::from("themes"))
}

/// 数据目录里的解包缓存
fn cache_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("themes");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn active_file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("active-theme.txt"))
}

fn read_active(app: &AppHandle) -> Option<String> {
    let p = active_file(app).ok()?;
    let s = fs::read_to_string(p).ok()?;
    let s = s.trim().to_string();
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

fn write_active(app: &AppHandle, id: Option<&str>) -> Result<(), String> {
    let p = active_file(app)?;
    match id {
        Some(id) => fs::write(p, id).map_err(|e| e.to_string()),
        None => {
            let _ = fs::remove_file(p);
            Ok(())
        }
    }
}

fn sane_id(raw: &str) -> String {
    let mut out = String::new();
    for c in raw.chars() {
        let c = c.to_ascii_lowercase();
        if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
            out.push(c);
        } else if (c == ' ' || c == '.') && !out.ends_with('-') {
            out.push('-');
        }
        if out.len() >= 40 {
            break;
        }
    }
    out.trim_matches('-').to_string()
}

// ---------- 最小 zip 读取（stored / deflate） ----------

fn u16_at(b: &[u8], o: usize) -> Option<u16> {
    b.get(o..o + 2).map(|s| u16::from_le_bytes([s[0], s[1]]))
}

fn u32_at(b: &[u8], o: usize) -> Option<u32> {
    b.get(o..o + 4)
        .map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
}

fn find_eocd(b: &[u8]) -> Option<usize> {
    if b.len() < 22 {
        return None;
    }
    let floor = b.len().saturating_sub(65_557);
    let mut i = b.len() - 22;
    loop {
        if u32_at(b, i) == Some(0x0605_4b50) {
            return Some(i);
        }
        if i == floor {
            return None;
        }
        i -= 1;
    }
}

fn zip_entries(buf: &[u8]) -> Result<Vec<ZipFile>, String> {
    let eocd = find_eocd(buf).ok_or("不是有效的 zip：找不到目录结尾")?;
    let count = u16_at(buf, eocd + 10).ok_or("zip 目录损坏")? as usize;
    let cd_off = u32_at(buf, eocd + 16).ok_or("zip 目录损坏")? as usize;
    if count == 0 || count > MAX_FILES {
        return Err("zip 里文件数量不合适".into());
    }

    let mut files = Vec::new();
    let mut total = 0usize;
    let mut p = cd_off;

    for _ in 0..count {
        if u32_at(buf, p) != Some(0x0201_4b50) {
            break;
        }
        let flags = u16_at(buf, p + 8).ok_or("zip 条目损坏")?;
        let method = u16_at(buf, p + 10).ok_or("zip 条目损坏")?;
        let comp = u32_at(buf, p + 20).ok_or("zip 条目损坏")? as usize;
        let name_len = u16_at(buf, p + 28).ok_or("zip 条目损坏")? as usize;
        let extra_len = u16_at(buf, p + 30).ok_or("zip 条目损坏")? as usize;
        let comment_len = u16_at(buf, p + 32).ok_or("zip 条目损坏")? as usize;
        let local = u32_at(buf, p + 42).ok_or("zip 条目损坏")? as usize;

        let name_bytes = buf.get(p + 46..p + 46 + name_len).ok_or("zip 条目损坏")?;
        let name = String::from_utf8_lossy(name_bytes).to_string();

        p += 46 + name_len + extra_len + comment_len;

        if flags & 0x0001 != 0 {
            return Err("不支持加密的 zip".into());
        }
        if name.ends_with('/') || name.ends_with('\\') {
            continue;
        }
        if u32_at(buf, local) != Some(0x0403_4b50) {
            continue;
        }
        let ln = u16_at(buf, local + 26).ok_or("zip 条目损坏")? as usize;
        let le = u16_at(buf, local + 28).ok_or("zip 条目损坏")? as usize;
        let start = local + 30 + ln + le;
        let end = start.checked_add(comp).ok_or("zip 条目损坏")?;
        let raw = buf.get(start..end).ok_or("zip 条目越界")?;

        let data = match method {
            0 => raw.to_vec(),
            8 => {
                // 解压也要有上限：12 MB 的 deflate 可以膨胀到几个 GB
                let cap = (MAX_ASSET * 4 + 1) as u64;
                let mut out = Vec::new();
                let mut d = flate2::read::DeflateDecoder::new(raw).take(cap);
                d.read_to_end(&mut out).map_err(|e| e.to_string())?;
                if out.len() > MAX_ASSET * 4 {
                    return Err("主题包里有超大文件".into());
                }
                out
            }
            _ => continue,
        };

        if data.len() > MAX_ASSET * 4 {
            return Err("主题包里有超大文件".into());
        }
        total += data.len();
        if total > MAX_TOTAL {
            return Err("主题包解压后过大".into());
        }
        files.push(ZipFile { name, data });
    }

    if files.is_empty() {
        return Err("zip 里没有可读文件".into());
    }
    Ok(files)
}

fn norm(name: &str) -> Option<String> {
    let mut n = name.replace('\\', "/");
    while n.starts_with("./") {
        n = n[2..].to_string();
    }
    if n.starts_with('/') || n.contains(':') {
        return None;
    }
    for part in n.split('/') {
        if part == ".." {
            return None;
        }
    }
    Some(n)
}

fn parse_pack(buf: &[u8], fallback_id: &str) -> Result<Pack, String> {
    let files = zip_entries(buf)?;

    let mut hit: Option<(usize, String)> = None;
    for f in &files {
        let Some(n) = norm(&f.name) else { continue };
        if n == "theme.json" || n.ends_with("/theme.json") {
            let depth = n.matches('/').count();
            let better = match &hit {
                Some((d, _)) => depth < *d,
                None => true,
            };
            if better {
                hit = Some((depth, n));
            }
        }
    }
    let (_, manifest_path) = hit.ok_or("主题包缺少 theme.json")?;
    let prefix = manifest_path
        .rsplit_once('/')
        .map(|(p, _)| format!("{p}/"))
        .unwrap_or_default();

    let manifest_raw = files
        .iter()
        .find(|f| norm(&f.name).as_deref() == Some(manifest_path.as_str()))
        .map(|f| f.data.clone())
        .ok_or("读取 theme.json 失败")?;
    let manifest: Manifest =
        serde_json::from_slice(&manifest_raw).map_err(|e| format!("theme.json 格式错误：{e}"))?;

    let mut id = sane_id(&manifest.id);
    if id.is_empty() {
        id = sane_id(fallback_id);
    }
    if id.is_empty() {
        return Err("主题 id 不合法".into());
    }

    let css_rel = manifest.css.trim_start_matches("./").to_string();
    let css_path = format!("{prefix}{css_rel}");
    if !files
        .iter()
        .any(|f| norm(&f.name).as_deref() == Some(css_path.as_str()))
    {
        return Err(format!("主题包缺少 {css_rel}"));
    }

    let mut kept = Vec::new();
    for f in files {
        let Some(n) = norm(&f.name) else { continue };
        if !n.starts_with(&prefix) {
            continue;
        }
        let rel = n[prefix.len()..].to_string();
        if rel.is_empty() {
            continue;
        }
        kept.push(ZipFile {
            name: rel,
            data: f.data,
        });
    }

    Ok(Pack { id, files: kept })
}

fn extract(pack: &Pack, dir: &Path) -> Result<(), String> {
    let _ = fs::remove_dir_all(dir);
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    for f in &pack.files {
        let target = dir.join(&f.name);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::write(&target, &f.data).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn read_manifest(dir: &Path) -> Option<Manifest> {
    let raw = fs::read(dir.join("theme.json")).ok()?;
    serde_json::from_slice(&raw).ok()
}

fn mime_of(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        _ => "application/octet-stream",
    }
}

fn data_uri(path: &Path) -> Option<String> {
    let meta = fs::metadata(path).ok()?;
    if meta.len() > MAX_ASSET as u64 {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    Some(format!(
        "data:{};base64,{}",
        mime_of(path),
        B64.encode(bytes)
    ))
}

/// 把 CSS 里的 url(相对路径) 换成 data URI；远程地址原样保留
fn inline_assets(css: &str, base: &Path) -> String {
    let mut out = String::with_capacity(css.len());
    let mut rest = css;
    while let Some(pos) = rest.find("url(") {
        out.push_str(&rest[..pos + 4]);
        let after = &rest[pos + 4..];
        let Some(end) = after.find(')') else {
            out.push_str(after);
            return out;
        };
        let raw = after[..end].trim();
        let quote = raw.starts_with('"') || raw.starts_with('\'');
        let inner = raw.trim_matches(|c| c == '"' || c == '\'').trim();

        let keep = inner.is_empty()
            || inner.starts_with("data:")
            || inner.starts_with("http:")
            || inner.starts_with("https:")
            || inner.starts_with("//")
            || inner.starts_with('/')
            || inner.starts_with('#');

        if keep {
            out.push_str(&after[..end]);
        } else {
            let file = base.join(inner.split('?').next().unwrap_or(inner));
            match data_uri(&file) {
                Some(uri) => {
                    if quote {
                        out.push('"');
                        out.push_str(&uri);
                        out.push('"');
                    } else {
                        out.push_str(&uri);
                    }
                }
                None => out.push_str(&after[..end]),
            }
        }
        out.push(')');
        rest = &after[end + 1..];
    }
    out.push_str(rest);
    out
}

fn load_boot(app: &AppHandle, id: &str) -> Option<ThemeBoot> {
    let dir = cache_root(app).ok()?.join(id);
    let m = read_manifest(&dir)?;
    let css_rel = m.css.trim_start_matches("./");
    let css_path = dir.join(css_rel);
    let raw = fs::read_to_string(&css_path).ok()?;
    if raw.len() > MAX_CSS {
        return None;
    }
    Some(ThemeBoot {
        id: id.to_string(),
        name: if m.name.is_empty() {
            id.to_string()
        } else {
            m.name
        },
        css: inline_assets(&raw, css_path.parent()?),
        accent: m.accent,
    })
}

fn info_of(dir: &Path, id: &str, active: Option<&str>) -> Option<ThemeInfo> {
    let m = read_manifest(dir)?;
    let cover = if m.cover.is_empty() {
        None
    } else {
        data_uri(&dir.join(m.cover.trim_start_matches("./")))
    };
    let css_size = fs::metadata(dir.join(m.css.trim_start_matches("./")))
        .map(|x| x.len() as usize)
        .unwrap_or(0);
    Some(ThemeInfo {
        id: id.to_string(),
        name: if m.name.is_empty() {
            id.to_string()
        } else {
            m.name
        },
        version: m.version,
        author: m.author,
        description: m.description,
        accent: m.accent,
        cover,
        applied: active.map(|a| a == id).unwrap_or(false),
        css_size,
        source: dir.to_string_lossy().to_string(),
    })
}

fn scan_cache(app: &AppHandle) -> Vec<ThemeInfo> {
    let active = read_active(app);
    let root = match cache_root(app) {
        Ok(d) => d,
        Err(_) => return Vec::new(),
    };
    let mut list = Vec::new();
    let Ok(rd) = fs::read_dir(&root) else {
        return list;
    };
    for e in rd.flatten() {
        let dir = e.path();
        if !dir.is_dir() {
            continue;
        }
        let Some(id) = dir.file_name().and_then(|x| x.to_str()) else {
            continue;
        };
        if let Some(info) = info_of(&dir, id, active.as_deref()) {
            list.push(info);
        }
    }
    list.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    list
}

/// 把 themes/ 里新丢进去的 zip 解出来（同 id 的 zip 更新后会覆盖）
fn sync_packs(app: &AppHandle) {
    let dir = pack_dir();
    let Ok(rd) = fs::read_dir(&dir) else { return };
    for e in rd.flatten() {
        let path = e.path();
        if path
            .extension()
            .and_then(|x| x.to_str())
            .map(|x| x.eq_ignore_ascii_case("zip"))
            != Some(true)
        {
            continue;
        }
        let Ok(meta) = fs::metadata(&path) else {
            continue;
        };
        if meta.len() as usize > MAX_ZIP {
            continue;
        }
        let Ok(buf) = fs::read(&path) else { continue };
        let stem = path.file_stem().and_then(|x| x.to_str()).unwrap_or("theme");
        let Ok(pack) = parse_pack(&buf, stem) else {
            continue;
        };
        let Ok(root) = cache_root(app) else { continue };
        let target = root.join(&pack.id);
        let fresh = match fs::metadata(&target) {
            Ok(t) => t.modified().ok() < meta.modified().ok(),
            Err(_) => true,
        };
        if fresh {
            let _ = extract(&pack, &target);
        }
    }
}

// ---------- 命令 ----------

#[tauri::command]
pub fn theme_list(app: AppHandle) -> Vec<ThemeInfo> {
    sync_packs(&app);
    scan_cache(&app)
}

#[tauri::command]
pub fn theme_boot(app: AppHandle) -> Option<ThemeBoot> {
    let id = read_active(&app)?;
    match load_boot(&app, &id) {
        Some(b) => Some(b),
        None => {
            let _ = write_active(&app, None);
            None
        }
    }
}

#[tauri::command]
pub fn theme_apply(app: AppHandle, id: String) -> Result<ThemeBoot, String> {
    let boot = load_boot(&app, &id).ok_or("主题文件不完整，重新装一次试试")?;
    write_active(&app, Some(&id))?;
    let _ = app.emit("milayer://theme-changed", boot.id.clone());
    Ok(boot)
}

#[tauri::command]
pub fn theme_clear(app: AppHandle) -> Result<(), String> {
    write_active(&app, None)?;
    let _ = app.emit("milayer://theme-changed", String::new());
    Ok(())
}

#[tauri::command]
pub fn theme_remove(app: AppHandle, id: String) -> Result<Vec<ThemeInfo>, String> {
    if sane_id(&id) != id {
        return Err("主题 id 不合法".into());
    }
    let root = cache_root(&app)?;
    let _ = fs::remove_dir_all(root.join(&id));
    // zip 可能被用户改过名，按 manifest 里的 id 找，而不是按文件名找
    if let Ok(rd) = fs::read_dir(pack_dir()) {
        for e in rd.flatten() {
            let path = e.path();
            if path
                .extension()
                .and_then(|x| x.to_str())
                .map(|x| x.eq_ignore_ascii_case("zip"))
                != Some(true)
            {
                continue;
            }
            let hit = fs::read(&path).ok().and_then(|buf| {
                let stem = path.file_stem().and_then(|x| x.to_str()).unwrap_or("theme");
                parse_pack(&buf, stem).ok().map(|p| p.id == id.as_str())
            });
            if hit == Some(true) {
                let _ = fs::remove_file(&path);
            }
        }
    }
    if read_active(&app).as_deref() == Some(id.as_str()) {
        let _ = write_active(&app, None);
        let _ = app.emit("milayer://theme-changed", String::new());
    }
    Ok(scan_cache(&app))
}

#[tauri::command]
pub fn theme_install(app: AppHandle, id: String, data: Vec<u8>) -> Result<ThemeInfo, String> {
    install_bytes(&app, &id, &data)
}

#[tauri::command]
pub fn theme_install_base64(app: AppHandle, id: String, data: String) -> Result<ThemeInfo, String> {
    if data.len() > MAX_ZIP * 2 {
        return Err("主题包太大（上限 12 MB）".into());
    }
    let bytes = B64.decode(data.as_bytes()).map_err(|_| "主题包数据损坏")?;
    install_bytes(&app, &id, &bytes)
}

fn install_bytes(app: &AppHandle, name: &str, bytes: &[u8]) -> Result<ThemeInfo, String> {
    if bytes.len() > MAX_ZIP {
        return Err("主题包太大（上限 12 MB）".into());
    }
    let stem = Path::new(name)
        .file_stem()
        .and_then(|x| x.to_str())
        .unwrap_or("theme");
    let pack = parse_pack(bytes, stem)?;
    let root = cache_root(app)?;
    let target = root.join(&pack.id);
    extract(&pack, &target)?;

    // 顺手把 zip 留一份到 exe/themes，方便下次重装
    let dir = pack_dir();
    if fs::create_dir_all(&dir).is_ok() {
        let _ = fs::write(dir.join(format!("{}.zip", pack.id)), bytes);
    }

    let active = read_active(app);
    info_of(&target, &pack.id, active.as_deref()).ok_or("主题解包失败".into())
}

#[tauri::command]
pub fn theme_install_path(app: AppHandle, path: String) -> Result<ThemeInfo, String> {
    let file = PathBuf::from(&path);
    let bytes = fs::read(&file).map_err(|e| e.to_string())?;
    let name = file
        .file_name()
        .and_then(|x| x.to_str())
        .unwrap_or("theme.zip")
        .to_string();
    install_bytes(&app, &name, &bytes)
}

#[tauri::command]
pub fn theme_install_dialog(app: AppHandle) -> Result<Option<ThemeInfo>, String> {
    use tauri_plugin_dialog::DialogExt;
    let picked = app
        .dialog()
        .file()
        .set_title("选择主题包")
        .add_filter("Milayer 主题包", &["zip"])
        .blocking_pick_file();
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    let name = path
        .file_name()
        .and_then(|x| x.to_str())
        .unwrap_or("theme.zip")
        .to_string();
    install_bytes(&app, &name, &bytes).map(Some)
}

#[tauri::command]
pub fn theme_open_folder() -> Result<String, String> {
    let dir = pack_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
pub fn theme_folder() -> String {
    pack_dir().to_string_lossy().to_string()
}
