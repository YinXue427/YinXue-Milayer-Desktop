//! 电台（DJ）相关接口

use super::{Ctx, Fut, Route};
use crate::util::request::Crypto;
use crate::util::Params;
use serde_json::json;

pub fn dj_detail(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({ "id": p.req("rid")? });
        st.request("/api/djradio/v2/get", data, p.option(Crypto::Weapi))
            .await
    })
}

pub fn dj_program(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "radioId": p.req("rid")?,
            "limit": p.i64_or("limit", 30),
            "offset": p.i64_or("offset", 0),
            "asc": p.bool_or("asc", false),
        });
        st.request("/api/dj/program/byradio", data, p.option(Crypto::Weapi))
            .await
    })
}

pub fn dj_hot(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "limit": p.i64_or("limit", 30),
            "offset": p.i64_or("offset", 0),
        });
        st.request("/api/djradio/hot/v1", data, p.option(Crypto::Weapi))
            .await
    })
}

pub fn routes() -> Vec<Route> {
    vec![
        Route::new("/dj/detail", "电台详情", dj_detail),
        Route::new("/dj/program", "电台节目列表", dj_program),
        Route::new("/dj/hot", "热门电台", dj_hot),
    ]
}