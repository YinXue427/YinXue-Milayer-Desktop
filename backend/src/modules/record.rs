//! 最近播放记录相关接口

use super::{Ctx, Fut, Route};
use crate::util::request::Crypto;
use crate::util::Params;

fn recent(st: Ctx, p: Params, uri: &'static str) -> Fut {
    Box::pin(async move {
        let data = serde_json::json!({ "limit": p.i64_or("limit", 100) });
        st.request(uri, data, p.option(Crypto::Weapi)).await
    })
}

pub fn recent_song(st: Ctx, p: Params) -> Fut {
    recent(st, p, "/api/play-record/song/list")
}

pub fn recent_playlist(st: Ctx, p: Params) -> Fut {
    recent(st, p, "/api/play-record/playlist/list")
}

pub fn recent_album(st: Ctx, p: Params) -> Fut {
    recent(st, p, "/api/play-record/album/list")
}

pub fn recent_dj(st: Ctx, p: Params) -> Fut {
    recent(st, p, "/api/play-record/djradio/list")
}

pub fn recent_video(st: Ctx, p: Params) -> Fut {
    recent(st, p, "/api/play-record/newvideo/list")
}

pub fn routes() -> Vec<Route> {
    vec![
        Route::new("/record/recent/song", "最近播放歌曲", recent_song),
        Route::new("/record/recent/playlist", "最近播放歌单", recent_playlist),
        Route::new("/record/recent/album", "最近播放专辑", recent_album),
        Route::new("/record/recent/dj", "最近播放电台", recent_dj),
        Route::new("/record/recent/video", "最近播放视频", recent_video),
    ]
}