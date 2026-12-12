//! 歌手相关接口

use super::{Ctx, Fut, Route};
use crate::util::request::Crypto;
use crate::util::Params;
use serde_json::{json, Map, Value};

pub fn artists(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let id = p.req("id")?;
        st.request(
            &format!("/api/v1/artist/{}", id),
            json!({}),
            p.option(Crypto::Weapi),
        )
        .await
    })
}

pub fn artist_detail(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({ "id": p.req("id")? });
        st.request("/api/artist/head/info/get", data, p.option(Crypto::Eapi))
            .await
    })
}

pub fn artist_songs(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "id": p.req("id")?,
            "private_cloud": "true",
            "work_type": 1,
            "order": p.string_or("order", "hot"),
            "offset": p.i64_or("offset", 0),
            "limit": p.i64_or("limit", 100),
        });
        st.request("/api/v1/artist/songs", data, p.option(Crypto::Eapi))
            .await
    })
}

pub fn artist_album(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let id = p.req("id")?;
        let data = json!({
            "limit": p.i64_or("limit", 30),
            "offset": p.i64_or("offset", 0),
            "total": true,
        });
        st.request(
            &format!("/api/artist/albums/{}", id),
            data,
            p.option(Crypto::Weapi),
        )
        .await
    })
}

pub fn artist_top_song(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({ "id": p.req("id")? });
        st.request("/api/artist/top/song", data, p.option(Crypto::Weapi))
            .await
    })
}

pub fn artist_list(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let mut data = Map::new();
        // initial 传字母时上游转成 charCode，传数字则原样透传
        if let Some(initial) = p.s("initial") {
            let value = if let Ok(num) = initial.parse::<u32>() {
                Some(Value::from(num))
            } else {
                initial
                    .chars()
                    .next()
                    .map(|c| Value::from(c.to_ascii_uppercase() as u32))
            };
            if let Some(v) = value {
                data.insert("initial".into(), v);
            }
        }
        data.insert("offset".into(), json!(p.i64_or("offset", 0)));
        data.insert("limit".into(), json!(p.i64_or("limit", 30)));
        data.insert("total".into(), json!(true));
        data.insert("type".into(), json!(p.string_or("type", "1")));
        if let Some(area) = p.s("area") {
            data.insert("area".into(), json!(area));
        }
        st.request("/api/v1/artist/list", Value::Object(data), p.option(Crypto::Weapi))
            .await
    })
}

pub fn artist_fans(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "id": p.req("id")?,
            "limit": p.i64_or("limit", 20),
            "offset": p.i64_or("offset", 0),
        });
        st.request("/api/artist/fans/get", data, p.option(Crypto::Weapi))
            .await
    })
}

pub fn artist_sub(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let action = if p.s("t").as_deref() == Some("1") {
            "sub"
        } else {
            "unsub"
        };
        let id = p.req("id")?;
        let data = json!({
            "artistId": id,
            "artistIds": format!("[{}]", id),
        });
        st.request(
            &format!("/api/artist/{}", action),
            data,
            p.option(Crypto::Weapi),
        )
        .await
    })
}

pub fn top_artists(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "limit": p.i64_or("limit", 50),
            "offset": p.i64_or("offset", 0),
            "total": true,
        });
        st.request("/api/artist/top", data, p.option(Crypto::Weapi))
            .await
    })
}

/// 歌手的 MV 列表（前端「歌手页」用）
pub fn artist_mv(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "artistId": p.req("id")?,
            "limit": p.i64_or("limit", 30),
            "offset": p.i64_or("offset", 0),
            "total": true,
        });
        st.request("/api/artist/mvs", data, p.option(Crypto::Weapi))
            .await
    })
}

/// 我关注（收藏）的歌手列表
pub fn artist_sublist(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "limit": p.i64_or("limit", 25),
            "offset": p.i64_or("offset", 0),
            "total": true,
        });
        st.request("/api/artist/sublist", data, p.option(Crypto::Weapi))
            .await
    })
}

pub fn routes() -> Vec<Route> {
    vec![
        Route::new("/artists", "歌手单曲 / 基本信息", artists),
        Route::new("/artist/detail", "歌手详情", artist_detail),
        Route::new("/artist/songs", "歌手歌曲", artist_songs),
        Route::new("/artist/album", "歌手专辑", artist_album),
        Route::new("/artist/top/song", "歌手热门 50 首", artist_top_song),
        Route::new("/artist/list", "歌手分类列表", artist_list),
        Route::new("/artist/fans", "歌手粉丝", artist_fans),
        Route::new("/artist/sub", "收藏 / 取消收藏歌手（t=1 收藏）", artist_sub),
        Route::new("/artist/mv", "歌手的 MV 列表", artist_mv),
        Route::new("/artist/sublist", "我关注的歌手列表", artist_sublist),
        Route::new("/top/artists", "热门歌手", top_artists),
    ]
}