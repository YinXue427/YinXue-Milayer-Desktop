//! 评论相关接口（音乐 / 专辑 / 歌单 / MV / 电台共用一套模板）

use super::{Ctx, Fut, Route};
use crate::util::request::Crypto;
use crate::util::Params;
use serde_json::json;

fn comment(st: Ctx, p: Params, prefix: &'static str) -> Fut {
    Box::pin(async move {
        let id = p.req("id")?;
        let data = json!({
            "rid": id,
            "limit": p.i64_or("limit", 20),
            "offset": p.i64_or("offset", 0),
            "beforeTime": p.i64_or("before", 0),
        });
        st.request(
            &format!("/api/v1/resource/comments/{}{}", prefix, id),
            data,
            p.option(Crypto::Weapi),
        )
        .await
    })
}

pub fn comment_music(st: Ctx, p: Params) -> Fut {
    comment(st, p, "R_SO_4_")
}

pub fn comment_album(st: Ctx, p: Params) -> Fut {
    comment(st, p, "R_AL_3_")
}

pub fn comment_playlist(st: Ctx, p: Params) -> Fut {
    comment(st, p, "A_PL_0_")
}

pub fn comment_mv(st: Ctx, p: Params) -> Fut {
    comment(st, p, "R_MV_5_")
}

pub fn comment_dj(st: Ctx, p: Params) -> Fut {
    comment(st, p, "A_DJ_1_")
}

pub fn routes() -> Vec<Route> {
    vec![
        Route::new("/comment/music", "歌曲评论", comment_music),
        Route::new("/comment/album", "专辑评论", comment_album),
        Route::new("/comment/playlist", "歌单评论", comment_playlist),
        Route::new("/comment/mv", "MV 评论", comment_mv),
        Route::new("/comment/dj", "电台评论", comment_dj),
    ]
}