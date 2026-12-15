//! 本地调试入口：cargo run --example serve
use ncm_api_rs::config::Config;
use ncm_api_rs::server::build_router;
use ncm_api_rs::util::request::AppState;

#[tokio::main]
async fn main() {
    let config = Config::from_env();
    let host = config.host.clone();
    let port = config.port;
    let state = AppState::new(config);
    let app = build_router(state);
    let listener = tokio::net::TcpListener::bind((host.as_str(), port))
        .await
        .expect("bind");
    println!("listening on http://{host}:{port}");
    axum::serve(listener, app).await.expect("serve");
}
