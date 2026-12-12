//! 专辑相关接口

use super::{Ctx, Fut, Route};
use crate::util::request::Crypto;
use crate::util::Params;
use serde_json::json;

pub fn album(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let id = p.req("id")?;
        st.request(
            &format!("/api/v1/album/{}", id),
            json!({}),
            p.option(Crypto::Weapi),
        )
        .await
    })
}

pub fn album_newest(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        st.request("/api/discovery/newAlbum", json!({}), p.option(Crypto::Weapi))
            .await
    })
}

pub fn album_sub(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let action = if p.s("t").as_deref() == Some("1") {
            "sub"
        } else {
            "unsub"
        };
        let data = json!({ "id": p.req("id")? });
        st.request(
            &format!("/api/album/{}", action),
            data,
            p.option(Crypto::Weapi),
        )
        .await
    })
}

pub fn routes() -> Vec<Route> {
    vec![
        Route::new("/album", "专辑详情", album),
        Route::new("/album/newest", "最新专辑", album_newest),
        Route::new("/album/sub", "收藏 / 取消收藏专辑（t=1 收藏）", album_sub),
    ]
}