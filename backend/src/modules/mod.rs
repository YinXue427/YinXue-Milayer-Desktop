//! 路由注册表：每个业务模块通过 `routes()` 声明自己的路径，集中在这里汇总。

use crate::error::ApiResult;
use crate::util::request::{ApiResponse, AppState};
use crate::util::Params;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

pub mod album;
pub mod artist;
pub mod comment;
pub mod discovery;
pub mod dj;
pub mod login;
pub mod mv;
pub mod playlist;
pub mod record;
pub mod search;
pub mod simi;
pub mod song;
pub mod toplist;
pub mod user;

pub type Ctx = Arc<AppState>;
pub type Fut = Pin<Box<dyn Future<Output = ApiResult<ApiResponse>> + Send>>;

#[derive(Clone, Copy)]
pub struct Route {
    pub path: &'static str,
    pub desc: &'static str,
    pub handler: fn(Ctx, Params) -> Fut,
}

impl Route {
    pub const fn new(path: &'static str, desc: &'static str, handler: fn(Ctx, Params) -> Fut) -> Self {
        Self {
            path,
            desc,
            handler,
        }
    }
}

/// 汇总所有已移植接口
pub fn registry() -> Vec<Route> {
    let mut routes = Vec::new();
    routes.extend(search::routes());
    routes.extend(song::routes());
    routes.extend(playlist::routes());
    routes.extend(album::routes());
    routes.extend(artist::routes());
    routes.extend(mv::routes());
    routes.extend(dj::routes());
    routes.extend(toplist::routes());
    routes.extend(comment::routes());
    routes.extend(user::routes());
    routes.extend(login::routes());
    routes.extend(discovery::routes());
    routes.extend(record::routes());
    routes.extend(simi::routes());
    routes.sort_by(|a, b| a.path.cmp(b.path));
    routes.dedup_by(|a, b| a.path == b.path);
    routes
}