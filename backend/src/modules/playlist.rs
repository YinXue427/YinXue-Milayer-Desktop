//! 歌单相关接口

use super::{Ctx, Fut, Route};
use crate::util::request::{ApiResponse, Crypto};
use crate::util::{fix_avatar_img_id_str, Params};
use serde_json::{json, Value};

pub fn playlist_detail(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "id": p.req("id")?,
            "n": 100000,
            "s": p.i64_or("s", 8),
        });
        st.request("/api/v6/playlist/detail", data, p.option(Crypto::Eapi))
            .await
    })
}

pub fn playlist_detail_dynamic(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "id": p.req("id")?,
            "n": 100000,
            "s": p.i64_or("s", 8),
        });
        st.request("/api/playlist/detail/dynamic", data, p.option(Crypto::Eapi))
            .await
    })
}

pub fn playlist_track_all(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let id = p.req("id")?;
        let limit = p.i64_or("limit", 1000).max(0) as usize;
        let offset = p.i64_or("offset", 0).max(0) as usize;
        let data = json!({ "id": id, "n": 100000, "s": p.i64_or("s", 8) });
        let detail = st
            .request("/api/v6/playlist/detail", data, p.option(Crypto::Eapi))
            .await?;

        let track_ids = detail
            .body
            .get("playlist")
            .and_then(|pl| pl.get("trackIds"))
            .and_then(|ids| ids.as_array())
            .cloned()
            .unwrap_or_default();

        let ids = track_ids
            .iter()
            .skip(offset)
            .take(limit)
            .filter_map(|item| item.get("id").map(|id| id.to_string()))
            .collect::<Vec<_>>()
            .join(",");
        let c = ids
            .split(',')
            .filter(|s| !s.is_empty())
            .map(|id| format!("{{\"id\":{}}}", id))
            .collect::<Vec<_>>()
            .join(",");
        let data = json!({ "c": format!("[{}]", c) });
        st.request("/api/v3/song/detail", data, p.option(Crypto::Eapi))
            .await
    })
}

pub fn playlist_create(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "name": p.string("name"),
            "privacy": p.string_or("privacy", "0"),
            "type": p.string_or("type", "NORMAL"),
        });
        st.request("/api/playlist/create", data, p.option(Crypto::Weapi))
            .await
    })
}

pub fn playlist_track_add(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let tracks = track_list(&p.string("ids"));
        let data = json!({
            "id": p.req("pid")?,
            "tracks": serde_json::to_string(&tracks).unwrap_or_default(),
        });
        st.request("/api/playlist/track/add", data, p.option(Crypto::Weapi))
            .await
    })
}

pub fn playlist_track_delete(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let tracks = track_list(&p.string("ids"));
        let data = json!({
            "id": p.req("id")?,
            "tracks": serde_json::to_string(&tracks).unwrap_or_default(),
        });
        st.request(
            "/api/playlist/track/delete",
            data,
            p.option(Crypto::Weapi),
        )
        .await
    })
}

pub fn playlist_tracks(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let tracks = p.id_list("tracks");
        let op = p.string_or("op", "add");
        let pid = p.req("pid")?;
        let mut data = json!({
            "op": op,
            "pid": pid,
            "trackIds": serde_json::to_string(&tracks).unwrap_or_default(),
            "imme": "true",
        });

        match st
            .request("/api/playlist/manipulate/tracks", data.clone(), p.option(Crypto::Eapi))
            .await
        {
            Ok(res) => Ok(ApiResponse::ok(json!({
                "status": 200,
                "body": res.body,
                "cookie": res.cookies,
            }))),
            Err(err) => {
                if err.body.get("code").and_then(|c| c.as_i64()) == Some(512) {
                    let mut doubled = tracks.clone();
                    doubled.extend(tracks);
                    data["trackIds"] = Value::String(
                        serde_json::to_string(&doubled).unwrap_or_default(),
                    );
                    st.request("/api/playlist/manipulate/tracks", data, p.option(Crypto::Eapi))
                        .await
                } else {
                    Ok(ApiResponse {
                        status: 200,
                        body: err.body,
                        cookies: err.cookies,
                    })
                }
            }
        }
    })
}

fn track_list(raw: &str) -> Vec<Value> {
    raw.split(',')
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|id| json!({ "type": 3, "id": id }))
        .collect()
}

pub fn top_playlist(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "cat": p.string_or("cat", "全部"),
            "order": p.string_or("order", "hot"),
            "limit": p.i64_or("limit", 50),
            "offset": p.i64_or("offset", 0),
            "total": true,
        });
        let res = st
            .request("/api/playlist/list", data, p.option(Crypto::Weapi))
            .await?;
        Ok(ApiResponse {
            status: res.status,
            body: fix_avatar_img_id_str(res.body),
            cookies: res.cookies,
        })
    })
}

/// 收藏 / 取消收藏歌单（t=1 收藏，t=2 取消）
///
/// 上游这里会先调易盾 Watchman SDK 取一个反作弊 token 放进 `X-antiCheatToken`，
/// 这一步依赖 jsdom + 浏览器 SDK，Rust 侧无法等价实现；仅带上静态 `checkToken` 参数，
/// 因此可能被服务端判为「操作过于频繁」。上游 Node 在同样条件下也会返回 405。
pub fn playlist_subscribe(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let t = p.i64_or("t", 1);
        let path = if t == 1 { "subscribe" } else { "unsubscribe" };
        let mut data = serde_json::Map::new();
        data.insert("id".into(), json!(p.req("id")?));
        if t == 1 {
            data.insert("checkToken".into(), json!(CHECK_TOKEN));
        }
        st.request(
            &format!("/api/playlist/{}", path),
            Value::Object(data),
            p.option(Crypto::Eapi),
        )
        .await
    })
}

/// 上游 `util/config.json` 里的静态 checkToken（APP_CONF.checkToken）
const CHECK_TOKEN: &str = "9ca17ae2e6ffcda170e2e6ee8af14fbabdb988f225b3868eb2c15a879b9a83d274a790ac8ff54a97b889d5d42af0feaec3b92af58cff99c470a7eafd88f75e839a9ea7c14e909da883e83fb692a3abdb6b92adee9e";

pub fn routes() -> Vec<Route> {
    vec![
        Route::new("/playlist/detail", "歌单详情", playlist_detail),
        Route::new(
            "/playlist/detail/dynamic",
            "歌单动态信息",
            playlist_detail_dynamic,
        ),
        Route::new("/playlist/track/all", "歌单所有歌曲", playlist_track_all),
        Route::new("/playlist/create", "创建歌单", playlist_create),
        Route::new("/playlist/track/add", "歌单添加歌曲", playlist_track_add),
        Route::new(
            "/playlist/track/delete",
            "歌单删除歌曲",
            playlist_track_delete,
        ),
        Route::new("/playlist/tracks", "歌单歌曲增删（op=add/del）", playlist_tracks),
        Route::new("/top/playlist", "分类歌单列表", top_playlist),
        Route::new("/playlist/subscribe", "收藏 / 取消收藏歌单（t=1 收藏）", playlist_subscribe),
    ]
}
