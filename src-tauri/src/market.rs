//! GitHub 主题市场：只读 index.json，按 id 下载并校验 zip，再交给 theme 模块安装。
//! 索引与资源都在 raw.githubusercontent.com；客户端不调用 GitHub API，避免限流。

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::time::Duration;
use tauri::AppHandle;

use crate::theme::{self, ThemeInfo};

const INDEX_URL: &str =
    "https://raw.githubusercontent.com/YinXue427/YinXue-Milayer-Themes/main/index.json";
const MAX_INDEX: usize = 512 * 1024;
const MAX_ZIP: usize = 12 * 1024 * 1024;
const BUILTIN_ID: &str = "noir";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct MarketTheme {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub accent: String,
    #[serde(default)]
    pub cover: String,
    #[serde(default)]
    pub download: String,
    #[serde(default)]
    pub sha256: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub css_size: u64,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub min_app: String,
    #[serde(default)]
    pub updated: String,
}

#[derive(Debug, Deserialize)]
struct MarketIndex {
    schema: u32,
    #[serde(default)]
    themes: Vec<MarketTheme>,
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("Milayer/2.79 (+https://milayer.kesug.com)")
        .build()
        .map_err(|e| format!("网络初始化失败：{e}"))
}

async fn fetch_index() -> Result<MarketIndex, String> {
    let res = client()?
        .get(INDEX_URL)
        .send()
        .await
        .map_err(|e| format!("市场连接失败：{e}"))?;
    if !res.status().is_success() {
        return Err(format!("市场返回 HTTP {}", res.status()));
    }
    if let Some(len) = res.content_length() {
        if len as usize > MAX_INDEX {
            return Err("市场索引异常：文件过大".into());
        }
    }
    let body = res
        .bytes()
        .await
        .map_err(|e| format!("市场读取失败：{e}"))?;
    if body.len() > MAX_INDEX {
        return Err("市场索引异常：文件过大".into());
    }
    let index: MarketIndex =
        serde_json::from_slice(&body).map_err(|e| format!("市场索引格式错误：{e}"))?;
    if index.schema != 1 {
        return Err(format!("市场索引版本不支持：{}", index.schema));
    }
    Ok(index)
}

fn resolve_url(base: &str, rel: &str) -> Result<String, String> {
    if rel.is_empty() {
        return Ok(String::new());
    }
    let parsed = reqwest::Url::parse(rel).or_else(|_| {
        reqwest::Url::parse(base).and_then(|b| b.join(rel))
    });
    let url = parsed.map_err(|e| format!("资源地址错误：{e}"))?;
    if url.scheme() != "https" {
        return Err("市场资源必须使用 HTTPS".into());
    }
    let host = url.host_str().unwrap_or("");
    if host != "raw.githubusercontent.com" && host != "github.com" {
        return Err(format!("市场资源域名不受信任：{host}"));
    }
    Ok(url.to_string())
}

fn normalize(mut theme: MarketTheme) -> Result<MarketTheme, String> {
    theme.cover = resolve_url(INDEX_URL, &theme.cover)?;
    theme.download = resolve_url(INDEX_URL, &theme.download)?;
    if theme.download.is_empty() {
        return Err(format!("主题 {} 缺少下载地址", theme.id));
    }
    Ok(theme)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[tauri::command]
pub async fn market_list() -> Result<Vec<MarketTheme>, String> {
    let index = fetch_index().await?;
    let mut out = Vec::new();
    for theme in index.themes {
        if theme.id.is_empty() {
            continue;
        }
        out.push(normalize(theme)?);
    }
    Ok(out)
}

#[tauri::command]
pub async fn market_install(app: AppHandle, id: String) -> Result<ThemeInfo, String> {
    if id == BUILTIN_ID {
        return Err("Noir 夜黑是内置主题，无需安装".into());
    }
    if id.is_empty()
        || id.len() > 32
        || !id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    {
        return Err("主题 id 不合法".into());
    }
    let index = fetch_index().await?;
    let theme = index
        .themes
        .into_iter()
        .find(|t| t.id == id)
        .ok_or_else(|| "市场里找不到这个主题".to_string())?;
    let theme = normalize(theme)?;

    let res = client()?
        .get(&theme.download)
        .send()
        .await
        .map_err(|e| format!("主题下载失败：{e}"))?;
    if !res.status().is_success() {
        return Err(format!("主题下载返回 HTTP {}", res.status()));
    }
    if let Some(len) = res.content_length() {
        if len as usize > MAX_ZIP {
            return Err("主题包超过 12 MB".into());
        }
    }
    let bytes = res
        .bytes()
        .await
        .map_err(|e| format!("主题下载失败：{e}"))?;
    if bytes.len() > MAX_ZIP {
        return Err("主题包超过 12 MB".into());
    }
    if theme.size > 0 && bytes.len() as u64 != theme.size {
        return Err("主题包大小与索引不一致".into());
    }
    if !theme.sha256.is_empty() {
        let digest = hex(&Sha256::digest(&bytes));
        if digest != theme.sha256.to_ascii_lowercase() {
            return Err("主题包校验失败，已拒绝安装".into());
        }
    }
    theme::theme_install(app, theme.id, bytes.to_vec())
}
