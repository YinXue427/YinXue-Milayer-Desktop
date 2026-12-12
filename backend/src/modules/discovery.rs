//! 推荐 / 私人 FM 相关接口

use super::{Ctx, Fut, Route};
use crate::util::request::Crypto;
use crate::util::Params;
use serde_json::json;

pub fn personalized(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "limit": p.i64_or("limit", 30),
            "total": true,
            "n": 1000,
        });
        st.request(
            "/api/personalized/playlist",
            data,
            p.option(Crypto::Weapi),
        )
        .await
    })
}

pub fn personalized_newsong(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "type": "recommend",
            "limit": p.i64_or("limit", 10),
            "areaId": p.i64_or("areaId", 0),
        });
        st.request("/api/personalized/newsong", data, p.option(Crypto::Weapi))
            .await
    })
}

pub fn personal_fm(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        st.request("/api/v1/radio/get", json!({}), p.option(Crypto::Weapi))
            .await
    })
}

pub fn recommend_resource(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        st.request(
            "/api/v1/discovery/recommend/resource",
            json!({}),
            p.option(Crypto::Weapi),
        )
        .await
    })
}

pub fn recommend_songs(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let mut data = serde_json::Map::new();
        if let Some(afresh) = p.s("afresh") {
            data.insert("afresh".into(), json!(afresh));
        }
        st.request(
            "/api/v3/discovery/recommend/songs",
            serde_json::Value::Object(data),
            p.option(Crypto::Weapi),
        )
        .await
    })
}

pub fn routes() -> Vec<Route> {
    vec![
        Route::new("/personalized", "推荐歌单", personalized),
        Route::new("/personalized/newsong", "推荐新歌", personalized_newsong),
        Route::new("/personal/fm", "私人 FM", personal_fm),
        Route::new("/recommend/resource", "每日推荐歌单", recommend_resource),
        Route::new("/recommend/songs", "每日推荐歌曲", recommend_songs),
    ]
}