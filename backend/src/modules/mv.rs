//! MV 相关接口

use super::{Ctx, Fut, Route};
use crate::util::request::Crypto;
use crate::util::Params;
use serde_json::json;

pub fn mv_detail(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({ "id": p.req("mvid")? });
        st.request("/api/v1/mv/detail", data, p.option(Crypto::Weapi))
            .await
    })
}

pub fn mv_url(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "id": p.req("id")?,
            "r": p.i64_or("r", 1080),
        });
        st.request(
            "/api/song/enhance/play/mv/url",
            data,
            p.option(Crypto::Weapi),
        )
        .await
    })
}

pub fn mv_first(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "area": p.string("area"),
            "limit": p.i64_or("limit", 30),
            "total": true,
        });
        st.request("/api/mv/first", data, p.option(Crypto::Eapi))
            .await
    })
}

pub fn routes() -> Vec<Route> {
    vec![
        Route::new("/mv/detail", "MV 详情", mv_detail),
        Route::new("/mv/url", "MV 播放地址", mv_url),
        Route::new("/mv/first", "最新 MV", mv_first),
    ]
}