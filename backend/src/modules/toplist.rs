//! 榜单相关接口

use super::{Ctx, Fut, Route};
use crate::error::ApiError;
use crate::util::request::Crypto;
use crate::util::Params;
use serde_json::json;

pub fn toplist(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        st.request("/api/toplist", json!({}), p.option(Crypto::Eapi))
            .await
    })
}

pub fn toplist_artist(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "type": p.i64_or("type", 1),
            "limit": 100,
            "offset": 0,
            "total": true,
        });
        st.request("/api/toplist/artist", data, p.option(Crypto::Weapi))
            .await
    })
}

pub fn top_list(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        if p.has("idx") {
            return Err(ApiError::new(
                500,
                json!({ "code": 500, "msg": "不支持此方式调用,只支持id调用" }),
            ));
        }
        let data = json!({
            "id": p.req("id")?,
            "n": "500",
            "s": "0",
        });
        st.request("/api/playlist/v4/detail", data, p.option(Crypto::Eapi))
            .await
    })
}

pub fn routes() -> Vec<Route> {
    vec![
        Route::new("/toplist", "所有榜单介绍", toplist),
        Route::new("/toplist/artist", "歌手榜", toplist_artist),
        Route::new("/top/list", "排行榜歌单（按 id）", top_list),
    ]
}