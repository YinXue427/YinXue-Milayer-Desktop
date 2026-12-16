//! 内置后端：把 ncm-api-rs 的 axum 应用分别挂在两个固定的本地端口上。
//!
//! - 17890：网易云音源
//! - 17891：QQ 音乐音源
//!
//! 两个服务状态完全独立（Cookie / 音源 / 上游客户端互不影响），
//! 前端按歌曲或搜索源选择对应端口，实现网易云与 QQ 的混合队列。
//! 监听器在 Tauri 启动前就用同步 API 绑定好，保证窗口出现时服务已经可用。

use std::net::TcpListener;
use ncm_api_rs::util::request::MusicSource;

pub const NCM_PORT: u16 = 17890;
pub const QQ_PORT: u16 = 17891;

fn spawn_on(port: u16, source: MusicSource, thread_name: &str) -> u16 {
    let listener = TcpListener::bind(("127.0.0.1", port))
        .unwrap_or_else(|e| panic!("端口 {port} 绑定失败（可能已被其他实例占用）：{e}"));
    listener.set_nonblocking(true).expect("set_nonblocking failed");

    let name = thread_name.to_string();
    std::thread::Builder::new()
        .name(name)
        .spawn(move || {
            let rt = tokio::runtime::Builder::new_multi_thread()
                .enable_all()
                .build()
                .expect("tokio runtime");
            rt.block_on(async move {
                let mut config = ncm_api_rs::config::Config::from_env();
                config.host = "127.0.0.1".into();
                config.port = port;
                if config.cors_allow_origin.is_none() {
                    config.cors_allow_origin = Some(vec!["*".into()]);
                }
                let state = ncm_api_rs::util::request::AppState::new_with_source(config, source);
                let app = ncm_api_rs::server::build_router(state);
                let listener = tokio::net::TcpListener::from_std(listener).expect("adopt listener");
                if let Err(err) = axum::serve(listener, app).await {
                    eprintln!("[milayer] 内置服务 {source:?} 退出: {err}");
                }
            });
        })
        .expect("spawn backend thread");

    port
}

pub fn spawn() -> (u16, u16) {
    let ncm = spawn_on(NCM_PORT, MusicSource::Netease, "ncm-api");
    let qq = spawn_on(QQ_PORT, MusicSource::Qq, "qq-api");
    (ncm, qq)
}
