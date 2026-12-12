//! 相似歌曲 / 歌单 / 歌手

use super::{Ctx, Fut, Route};
use crate::util::request::Crypto;
use crate::util::Params;
use serde_json::json;

pub fn simi_song(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "songid": p.req("id")?,
            "limit": p.i64_or("limit", 50),
            "offset": p.i64_or("offset", 0),
        });
        st.request(
            "/api/v1/discovery/simiSong",
            data,
            p.option(Crypto::Weapi),
        )
        .await
    })
}

pub fn simi_playlist(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "songid": p.req("id")?,
            "limit": p.i64_or("limit", 50),
            "offset": p.i64_or("offset", 0),
        });
        st.request(
            "/api/discovery/simiPlaylist",
            data,
            p.option(Crypto::Weapi),
        )
        .await
    })
}

pub fn simi_artist(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({ "artistid": p.req("id")? });
        st.request(
            "/api/discovery/simiArtist",
            data,
            p.option(Crypto::Weapi),
        )
        .await
    })
}

pub fn routes() -> Vec<Route> {
    vec![
        Route::new("/simi/song", "相似歌曲", simi_song),
        Route::new("/simi/playlist", "相似歌单", simi_playlist),
        Route::new("/simi/artist", "相似歌手", simi_artist),
    ]
}