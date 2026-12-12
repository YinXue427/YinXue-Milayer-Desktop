//! 搜索相关接口

use super::{Ctx, Fut, Route};
use crate::util::request::Crypto;
use crate::util::Params;
use serde_json::json;

pub fn search(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = if p.string("type") == "2000" {
            json!({
                "keyword": p.string("keywords"),
                "scene": "normal",
                "limit": p.i64_or("limit", 30),
                "offset": p.i64_or("offset", 0),
            })
        } else {
            json!({
                "s": p.string("keywords"),
                "type": p.i64_or("type", 1),
                "limit": p.i64_or("limit", 30),
                "offset": p.i64_or("offset", 0),
            })
        };
        let uri = if p.string("type") == "2000" {
            "/api/search/voice/get"
        } else {
            "/api/search/get"
        };
        st.request(uri, data, p.option(Crypto::Eapi)).await
    })
}

pub fn cloudsearch(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "s": p.string("keywords"),
            "type": p.i64_or("type", 1),
            "limit": p.i64_or("limit", 30),
            "offset": p.i64_or("offset", 0),
            "total": true,
        });
        st.request("/api/cloudsearch/pc", data, p.option(Crypto::Eapi))
            .await
    })
}

pub fn search_hot(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        st.request("/api/search/hot", json!({ "type": 1111 }), p.option(Crypto::Eapi))
            .await
    })
}

pub fn search_hot_detail(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        st.request(
            "/api/hotsearchlist/get",
            json!({}),
            p.option(Crypto::Weapi),
        )
        .await
    })
}

pub fn search_suggest(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let kind = if p.string("type") == "mobile" {
            "keyword"
        } else {
            "web"
        };
        st.request(
            &format!("/api/search/suggest/{}", kind),
            json!({ "s": p.string("keywords") }),
            p.option(Crypto::Weapi),
        )
        .await
    })
}

pub fn search_multimatch(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "type": p.i64_or("type", 1),
            "s": p.string("keywords"),
        });
        st.request(
            "/api/search/suggest/multimatch",
            data,
            p.option(Crypto::Weapi),
        )
        .await
    })
}

pub fn routes() -> Vec<Route> {
    vec![
        Route::new("/search", "搜索（type=2000 走语音搜索）", search),
        Route::new("/cloudsearch", "搜索（返回 total）", cloudsearch),
        Route::new("/search/hot", "热门搜索", search_hot),
        Route::new("/search/hot/detail", "热搜列表", search_hot_detail),
        Route::new("/search/suggest", "搜索建议", search_suggest),
        Route::new("/search/multimatch", "多类型搜索", search_multimatch),
    ]
}