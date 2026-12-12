//! 内置后端：把 ncm-api-rs 的 axum 应用挂在 127.0.0.1 的固定端口上。
//!
//! 端口固定为 17890，前端 `js1/core.js` 里的 DEFAULT_API_BASE 与之一致。
//! 监听器在 Tauri 启动前就用同步 API 绑定好，保证窗口出现时服务已经可用。

use std::net::TcpListener;

pub const PORT: u16 = 17890;

pub fn spawn() -> u16 {
    let listener = TcpListener::bind(("127.0.0.1", PORT))
        .unwrap_or_else(|e| panic!("端口 {PORT} 绑定失败（可能已被其他实例占用）：{e}"));
    listener.set_nonblocking(true).expect("set_nonblocking failed");

    std::thread::Builder::new()
        .name("ncm-api".into())
        .spawn(move || {
            let rt = tokio::runtime::Builder::new_multi_thread()
                .enable_all()
                .build()
                .expect("tokio runtime");
            rt.block_on(async move {
                let mut config = ncm_api_rs::config::Config::from_env();
                config.host = "127.0.0.1".into();
                config.port = PORT;
                if config.cors_allow_origin.is_none() {
                    config.cors_allow_origin = Some(vec!["*".into()]);
                }
                let state = ncm_api_rs::util::request::AppState::new(config);
                let app = ncm_api_rs::server::build_router(state);
                let listener = tokio::net::TcpListener::from_std(listener).expect("adopt listener");
                if let Err(err) = axum::serve(listener, app).await {
                    eprintln!("[milayer] 内置服务退出: {err}");
                }
            });
        })
        .expect("spawn backend thread");

    PORT
}
