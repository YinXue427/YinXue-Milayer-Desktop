//! ncm-api-rs —— 网易云音乐 API 的 Rust 重写版
//!
//! 既能编译成常驻 HTTP 服务（`src/main.rs`），也能编译成 Vercel 的 serverless 函数
//! （`api/index.rs`），两者共用同一个 `Router`。

pub mod config;
pub mod error;
pub mod modules;
pub mod qq;
pub mod server;
pub mod util;
