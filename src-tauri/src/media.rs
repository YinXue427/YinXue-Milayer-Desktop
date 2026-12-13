//! 本机媒体服务：给 WebView 一个带 CORS 的同源音频地址。
//!
//! 为什么需要它：
//! 1) 网易云 CDN 不带 `Access-Control-Allow-Origin`，音频一旦接进 WebAudio
//!    （均衡器需要）就会被浏览器静音；
//! 2) 本地文件在 Tauri 里用 asset:// 协议同样是跨域，Range 行为也不稳定；
//! 3) 代理层还能统一处理 Range、缓存与失败重试。
//!
//! 只监听 127.0.0.1，所有请求都要带每次启动随机生成的 token。

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::Response;
use axum::routing::get;
use axum::Router;
use futures_util::TryStreamExt;
use rand::distributions::Alphanumeric;
use rand::Rng;
use serde::Deserialize;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;

use crate::state::{is_allowed, AllowedRoots, AppPaths, MediaInfo};

pub struct MediaRuntime {
    pub token: String,
    pub roots: AllowedRoots,
    pub client: reqwest::Client,
}

#[derive(Deserialize)]
struct TokenQuery {
    t: Option<String>,
    p: Option<String>,
}

#[derive(Deserialize)]
struct ProxyQuery {
    t: Option<String>,
    u: Option<String>,
}

/// 绑定一个随机端口并返回给前端；服务跑在独立线程里，不拖慢窗口启动。
pub fn start(paths: AppPaths, roots: AllowedRoots) -> MediaInfo {
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).expect("media: bind");
    listener.set_nonblocking(true).expect("media: nonblocking");
    let port = listener.local_addr().expect("media: addr").port();

    let token: String = rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .take(32)
        .map(char::from)
        .collect();

    {
        let mut r = roots.write().unwrap();
        if !r.iter().any(|p| p == &paths.covers) {
            r.push(paths.covers.clone());
        }
        if !r.iter().any(|p| p == &paths.offline) {
            r.push(paths.offline.clone());
        }
    }

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(60))
        .pool_idle_timeout(Duration::from_secs(30))
        .build()
        .expect("media: http client");

    let runtime = Arc::new(MediaRuntime {
        token: token.clone(),
        roots,
        client,
    });

    let app = Router::new()
        .route("/health", get(|| async { "ok" }))
        .route("/file", get(serve_file).options(cors_preflight))
        .route("/proxy", get(serve_proxy).options(cors_preflight))
        .with_state(runtime);

    std::thread::Builder::new()
        .name("milayer-media".into())
        .spawn(move || {
            let rt = tokio::runtime::Builder::new_multi_thread()
                .enable_all()
                .build()
                .expect("media runtime");
            rt.block_on(async move {
                let listener = tokio::net::TcpListener::from_std(listener).expect("media adopt");
                if let Err(err) = axum::serve(listener, app).await {
                    eprintln!("[milayer] 媒体服务退出: {err}");
                }
            });
        })
        .expect("media thread");

    MediaInfo {
        port,
        token,
        base: format!("http://127.0.0.1:{port}"),
    }
}

fn cors(mut resp: Response) -> Response {
    let h = resp.headers_mut();
    h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
    h.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, OPTIONS, HEAD"),
    );
    h.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Range, Content-Type"),
    );
    h.insert(
        header::ACCESS_CONTROL_EXPOSE_HEADERS,
        HeaderValue::from_static("Content-Length, Content-Range, Accept-Ranges"),
    );
    resp
}

async fn cors_preflight() -> Response {
    cors(Response::builder().status(StatusCode::NO_CONTENT).body(Body::empty()).unwrap())
}

fn text_error(status: StatusCode, msg: &str) -> Response {
    cors(
        Response::builder()
            .status(status)
            .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
            .body(Body::from(msg.to_owned()))
            .unwrap(),
    )
}

fn content_type(path: &std::path::Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("mp3") => "audio/mpeg",
        Some("flac") => "audio/flac",
        Some("wav") => "audio/wav",
        Some("m4a") | Some("mp4") => "audio/mp4",
        Some("aac") => "audio/aac",
        Some("ogg") | Some("oga") => "audio/ogg",
        Some("opus") => "audio/ogg",
        Some("webm") => "audio/webm",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("svg") => "image/svg+xml",
        _ => "application/octet-stream",
    }
}

#[derive(Clone, Copy)]
struct RangeSpec {
    start: u64,
    end: u64,
}

fn parse_range(raw: &str, len: u64) -> Option<RangeSpec> {
    let s = raw.strip_prefix("bytes=")?;
    if s.contains(',') {
        return None;
    }
    let (a, b) = s.split_once('-')?;
    if a.is_empty() {
        let suffix: u64 = b.parse().ok()?;
        if suffix == 0 || len == 0 {
            return None;
        }
        let start = len.saturating_sub(suffix);
        return Some(RangeSpec { start, end: len - 1 });
    }
    let start: u64 = a.parse().ok()?;
    if start >= len {
        return None;
    }
    let end = if b.is_empty() {
        len - 1
    } else {
        b.parse::<u64>().ok()?.min(len - 1)
    };
    if end < start {
        return None;
    }
    Some(RangeSpec { start, end })
}

async fn serve_file(
    State(st): State<Arc<MediaRuntime>>,
    Query(q): Query<TokenQuery>,
    headers: HeaderMap,
) -> Response {
    if q.t.as_deref() != Some(st.token.as_str()) {
        return text_error(StatusCode::FORBIDDEN, "bad token");
    }
    let Some(raw) = q.p else {
        return text_error(StatusCode::BAD_REQUEST, "missing path");
    };
    let path = PathBuf::from(raw);
    if !is_allowed(&st.roots, &path) {
        return text_error(StatusCode::FORBIDDEN, "path not allowed");
    }
    let Ok(meta) = tokio::fs::metadata(&path).await else {
        return text_error(StatusCode::NOT_FOUND, "not found");
    };
    if !meta.is_file() {
        return text_error(StatusCode::NOT_FOUND, "not a file");
    }
    let len = meta.len();
    let range = headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| parse_range(v, len));

    let mut file = match tokio::fs::File::open(&path).await {
        Ok(f) => f,
        Err(_) => return text_error(StatusCode::NOT_FOUND, "open failed"),
    };

    let (status, start, end) = match range {
        Some(r) => {
            if file.seek(std::io::SeekFrom::Start(r.start)).await.is_err() {
                return text_error(StatusCode::INTERNAL_SERVER_ERROR, "seek failed");
            }
            (StatusCode::PARTIAL_CONTENT, r.start, r.end)
        }
        None => (StatusCode::OK, 0, len.saturating_sub(1)),
    };
    let count = if len == 0 { 0 } else { end - start + 1 };
    let stream = ReaderStream::new(file.take(count));

    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type(&path))
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, count.to_string())
        .header(header::CACHE_CONTROL, "no-store");
    if status == StatusCode::PARTIAL_CONTENT {
        builder = builder.header(
            header::CONTENT_RANGE,
            format!("bytes {start}-{end}/{len}"),
        );
    }
    cors(builder.body(Body::from_stream(stream)).unwrap())
}

async fn serve_proxy(
    State(st): State<Arc<MediaRuntime>>,
    Query(q): Query<ProxyQuery>,
    headers: HeaderMap,
) -> Response {
    if q.t.as_deref() != Some(st.token.as_str()) {
        return text_error(StatusCode::FORBIDDEN, "bad token");
    }
    let Some(url) = q.u else {
        return text_error(StatusCode::BAD_REQUEST, "missing url");
    };
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return text_error(StatusCode::BAD_REQUEST, "unsupported url");
    }

    let mut req = st
        .client
        .get(&url)
        .header(header::USER_AGENT, "Mozilla/5.0 Milayer/2.79")
        .header(header::REFERER, "https://music.163.com/");
    if let Some(r) = headers.get(header::RANGE) {
        req = req.header(header::RANGE, r);
    }

    let upstream = match req.send().await {
        Ok(r) => r,
        Err(err) => return text_error(StatusCode::BAD_GATEWAY, &format!("upstream: {err}")),
    };
    let status = upstream.status();
    if !(status.is_success() || status.as_u16() == 206) {
        return text_error(
            StatusCode::BAD_GATEWAY,
            &format!("upstream status {}", status.as_u16()),
        );
    }

    let mut builder = Response::builder().status(status.as_u16());
    for name in [
        header::CONTENT_TYPE,
        header::CONTENT_LENGTH,
        header::CONTENT_RANGE,
        header::ACCEPT_RANGES,
        header::ETAG,
        header::LAST_MODIFIED,
    ] {
        if let Some(v) = upstream.headers().get(&name) {
            builder = builder.header(&name, v);
        }
    }
    builder = builder.header(header::CACHE_CONTROL, "no-store");
    let body = Body::from_stream(upstream.bytes_stream().map_err(|e| {
        std::io::Error::new(std::io::ErrorKind::Other, e.to_string())
    }));
    cors(builder.body(body).unwrap())
}
