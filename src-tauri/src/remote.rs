//! 手机遥控：局域网内开一个只读页面 + WebSocket 通道。
//! 扫码即用，不需要装 App；所有连接都要带本次随机的 6 位口令。

use std::collections::HashMap;
use std::sync::{Arc, Mutex, RwLock};

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State as AxumState};
use axum::http::header;
use axum::response::{Html, IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use futures_util::{SinkExt, StreamExt};
use rand::Rng;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;


#[derive(Serialize, Clone, Default)]
pub struct RemoteState {
    pub title: String,
    pub nid: String,
    pub artist: String,
    pub lyric: String,
    pub playing: bool,
    pub position: f64,
    pub duration: f64,
    pub volume: f64,
    pub mode: String,
    pub cover: String,
    pub next_title: String,
    pub next_artist: String,
    #[serde(default)]
    pub muted: bool,
}

#[derive(Serialize, Clone)]
pub struct RemoteStatus {
    pub running: bool,
    pub url: String,
    pub code: String,
    pub qr: String,
}

struct Server {
    shutdown: oneshot::Sender<()>,
    url: String,
    code: String,
    qr: String,
}

pub struct RemoteManager {
    server: Mutex<Option<Server>>,
    pub state: Arc<RwLock<RemoteState>>,
    /// 每台手机的出站通道，用来把搜索结果 / 推荐列表回给发起请求的那台
    peers: Arc<Mutex<HashMap<String, tokio::sync::mpsc::UnboundedSender<String>>>>,
    vol: crate::sysvol::SysVolume,
}

impl RemoteManager {
    pub fn new(vol: crate::sysvol::SysVolume) -> Self {
        Self {
            server: Mutex::new(None),
            state: Arc::new(RwLock::new(RemoteState::default())),
            peers: Arc::new(Mutex::new(HashMap::new())),
            vol,
        }
    }
}

struct Runtime {
    code: String,
    state: Arc<RwLock<RemoteState>>,
    app: AppHandle,
    peers: Arc<Mutex<HashMap<String, tokio::sync::mpsc::UnboundedSender<String>>>>,
    vol: crate::sysvol::SysVolume,
}

#[derive(Deserialize)]
struct AuthQuery {
    k: Option<String>,
}

#[tauri::command]
pub async fn remote_status(manager: tauri::State<'_, RemoteManager>) -> Result<RemoteStatus, String> {
    let guard = manager.server.lock().unwrap();
    Ok(match guard.as_ref() {
        Some(s) => RemoteStatus {
            running: true,
            url: s.url.clone(),
            code: s.code.clone(),
            qr: s.qr.clone(),
        },
        None => RemoteStatus {
            running: false,
            url: String::new(),
            code: String::new(),
            qr: String::new(),
        },
    })
}

#[tauri::command]
pub async fn remote_start(
    app: AppHandle,
    manager: tauri::State<'_, RemoteManager>,
) -> Result<RemoteStatus, String> {
    {
        let guard = manager.server.lock().unwrap();
        if let Some(s) = guard.as_ref() {
            return Ok(RemoteStatus {
                running: true,
                url: s.url.clone(),
                code: s.code.clone(),
                qr: s.qr.clone(),
            });
        }
    }

    let listener = std::net::TcpListener::bind(("0.0.0.0", 0)).map_err(|e| e.to_string())?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();

    let code = format!("{:06}", rand::thread_rng().gen_range(0..1_000_000));
    let ip = lan_ip().unwrap_or_else(|| "127.0.0.1".into());
    let url = format!("http://{ip}:{port}/?k={code}");
    let qr = make_qr(&url);

    let (tx, rx) = oneshot::channel::<()>();
    let runtime = Arc::new(Runtime {
        code: code.clone(),
        state: manager.state.clone(),
        app: app.clone(),
        peers: manager.peers.clone(),
        vol: manager.vol.clone(),
    });

    let router = Router::new()
        .route("/", get(page))
        .route("/ws", get(ws))
        .with_state(runtime);

    std::thread::Builder::new()
        .name("milayer-remote".into())
        .spawn(move || {
            let rt = tokio::runtime::Builder::new_multi_thread()
                .enable_all()
                .build()
                .expect("remote runtime");
            rt.block_on(async move {
                let listener = match tokio::net::TcpListener::from_std(listener) {
                    Ok(l) => l,
                    Err(_) => return,
                };
                let _ = axum::serve(listener, router)
                    .with_graceful_shutdown(async move {
                        let _ = rx.await;
                    })
                    .await;
            });
        })
        .map_err(|e| e.to_string())?;

    *manager.server.lock().unwrap() = Some(Server {
        shutdown: tx,
        url: url.clone(),
        code: code.clone(),
        qr: qr.clone(),
    });

    Ok(RemoteStatus {
        running: true,
        url,
        code,
        qr,
    })
}

/// 前端查完搜索结果后，用这个把列表回给发起请求的手机
#[tauri::command]
pub fn remote_reply(manager: tauri::State<'_, RemoteManager>, client: String, text: String) {
    if let Some(tx) = manager.peers.lock().unwrap().get(&client) {
        let _ = tx.send(text);
    }
}

#[tauri::command]
pub async fn remote_stop(manager: tauri::State<'_, RemoteManager>) -> Result<(), String> {
    if let Some(server) = manager.server.lock().unwrap().take() {
        let _ = server.shutdown.send(());
    }
    Ok(())
}

async fn page() -> impl IntoResponse {
    (
        [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
        Html(include_str!("../assets/remote.html")),
    )
}

async fn ws(
    ws: WebSocketUpgrade,
    Query(q): Query<AuthQuery>,
    AxumState(st): AxumState<Arc<Runtime>>,
) -> Response {
    if q.k.as_deref() != Some(st.code.as_str()) {
        return (axum::http::StatusCode::FORBIDDEN, "bad code").into_response();
    }
    ws.on_upgrade(move |socket| handle(socket, st))
}

async fn handle(socket: WebSocket, st: Arc<Runtime>) {
    let (mut sink, mut stream) = socket.split();
    let cid = format!("{:08x}", rand::thread_rng().gen::<u32>());
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    st.peers.lock().unwrap().insert(cid.clone(), tx);
    let mut tick = tokio::time::interval(std::time::Duration::from_millis(700));

    loop {
        tokio::select! {
            _ = tick.tick() => {
                let mut state = st.state.read().unwrap().clone();
                /* 音量以系统为准：手机上拖的就是电脑音量 */
                state.volume = st.vol.level();
                state.muted = st.vol.muted();
                let text = serde_json::json!({"type":"state","data":state}).to_string();
                if sink.send(Message::Text(text.into())).await.is_err() { break; }
            }
            out = rx.recv() => {
                let Some(text) = out else { continue };
                if sink.send(Message::Text(text.into())).await.is_err() { break; }
            }
            msg = stream.next() => {
                let Some(Ok(Message::Text(txt))) = msg else {
                    if msg.is_none() { break; }
                    continue;
                };
                let Ok(v) = serde_json::from_str::<serde_json::Value>(&txt) else { continue };
                let cmd = v.get("cmd").and_then(|x| x.as_str()).unwrap_or("").to_string();
                if cmd.is_empty() { continue; }
                let mut payload = v.clone();
                if let Some(obj) = payload.as_object_mut() {
                    obj.insert("client".into(), serde_json::json!(cid));
                }
                // 性能模式销毁主界面后：仅传输控制直接由 Rust 执行，保持手机遥控的播放键可用
                if st.app.get_webview_window("main").is_none() {
                    if let Some(engine) = st.app.try_state::<crate::audio_engine::AudioEngine>() {
                        match cmd.as_str() {
                            "toggle" => { let _ = engine.toggle(); }
                            "next" => { let _ = engine.skip(1); }
                            "prev" => { let _ = engine.skip(-1); }
                            "seek" => { if let Some(v) = v.get("value").and_then(|x| x.as_f64()) { let _ = engine.seek(v); } }
                            "volume" => { if let Some(v) = v.get("value").and_then(|x| x.as_f64()) { st.vol.set(v); } }
                            "mute" => { st.vol.set_mute(!st.vol.muted()); }
                            _ => {}
                        }
                    }
                    continue;
                }
                let _ = st.app.emit("milayer://remote", payload);
            }
        }
    }
    st.peers.lock().unwrap().remove(&cid);
}

fn lan_ip() -> Option<String> {
    if let Ok(ip) = local_ip_address::local_ip() {
        if let std::net::IpAddr::V4(v4) = ip {
            if !v4.is_loopback() {
                return Some(v4.to_string());
            }
        }
    }
    for (_, ip) in local_ip_address::list_afinet_netifas().ok()? {
        if let std::net::IpAddr::V4(v4) = ip {
            if !v4.is_loopback() && !v4.is_link_local() {
                return Some(v4.to_string());
            }
        }
    }
    Some("127.0.0.1".into())
}

fn make_qr(data: &str) -> String {
    use qrcode::render::svg;
    match qrcode::QrCode::new(data.as_bytes()) {
        Ok(code) => code
            .render::<svg::Color>()
            .min_dimensions(220, 220)
            .dark_color(svg::Color("#111114"))
            .light_color(svg::Color("#ffffff"))
            .build(),
        Err(_) => String::new(),
    }
}

pub fn update_state(manager: &RemoteManager, state: RemoteState) {
    if let Ok(mut g) = manager.state.write() {
        *g = state;
    }
}

pub fn port_of(url: &str) -> Option<u16> {
    url.rsplit(':')
        .next()
        .and_then(|p| p.split('/').next())
        .and_then(|p| p.parse().ok())
}
