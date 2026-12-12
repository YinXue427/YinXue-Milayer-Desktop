//! 歌曲、歌词、播放链接、听歌打卡相关接口

use super::{Ctx, Fut, Route};
use crate::util::request::{ApiResponse, Crypto};
use crate::util::Params;
use serde_json::{json, Map, Value};

pub fn song_detail(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let ids = p.id_list("ids");
        let c = ids
            .iter()
            .map(|id| format!("{{\"id\":{}}}", id))
            .collect::<Vec<_>>()
            .join(",");
        let data = json!({ "c": format!("[{}]", c) });
        st.request("/api/v3/song/detail", data, p.option(Crypto::Weapi))
            .await
    })
}

pub fn song_url(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let id = p.req("id")?;
        let ids: Vec<String> = id
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        let data = json!({
            "ids": Value::Array(ids.iter().cloned().map(Value::String).collect()),
            "br": p.i64_or("br", 999000),
        });
        // 上游这里把数组当字符串发过去，保持同样形态
        let mut data = data;
        data["ids"] = Value::String(serde_json::to_string(&ids).unwrap_or_default());

        let res = st.request("/api/song/enhance/player/url", data, p.option(Crypto::Eapi)).await?;
        let mut body = res.body;
        if let Some(arr) = body.get_mut("data").and_then(|d| d.as_array_mut()) {
            arr.sort_by_key(|item| {
                let id = item
                    .get("id")
                    .map(|v| v.as_str().map(|s| s.to_string()).unwrap_or_else(|| v.to_string()))
                    .unwrap_or_default();
                ids.iter().position(|x| *x == id).unwrap_or(usize::MAX)
            });
        }
        Ok(ApiResponse::ok(json!({ "code": 200, "data": body.get("data").cloned().unwrap_or(Value::Null) }))
            .with_cookies(res.cookies))
    })
}

pub fn song_url_v1(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let id = p.req("id")?;
        let level = p.string_or("level", "standard");
        let mut data = Map::new();
        data.insert("ids".into(), json!(format!("[{}]", id)));
        data.insert("level".into(), json!(level));
        data.insert("encodeType".into(), json!("flac"));
        if level == "sky" {
            data.insert(
                "immerseType".into(),
                json!(p.string_or("immerseType", "c51")),
            );
        }

        let mut opt = p.option(Crypto::Xeapi);
        if level == "vivid" {
            data.insert("encodeType".into(), json!("mp3"));
            let mut cookie = p.cookie.clone();
            cookie.set("os", "android");
            cookie.set("appver", "9.5.61");
            opt.cookie = Some(cookie);
        }
        st.request(
            "/api/song/enhance/player/url/v1",
            Value::Object(data),
            opt,
        )
        .await
    })
}

pub fn lyric(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "id": p.req("id")?,
            "tv": -1,
            "lv": -1,
            "rv": -1,
            "kv": -1,
            "_nmclfl": 1,
        });
        st.request("/api/song/lyric", data, p.option(Crypto::Eapi))
            .await
    })
}

pub fn lyric_new(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "id": p.req("id")?,
            "cp": false,
            "tv": 0,
            "lv": 0,
            "rv": 0,
            "kv": 0,
            "yv": 0,
            "ytv": 0,
            "yrv": 0,
        });
        st.request("/api/song/lyric/v1", data, p.option(Crypto::Eapi))
            .await
    })
}

pub fn check_music(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let id = p.req("id")?;
        let data = json!({
            "ids": format!("[{}]", id),
            "br": p.i64_or("br", 999000),
        });
        let res = st
            .request("/api/song/enhance/player/url", data, p.option(Crypto::Weapi))
            .await?;
        let playable = res
            .body
            .get("data")
            .and_then(|d| d.get(0))
            .and_then(|d| d.get("code"))
            .and_then(|c| c.as_i64())
            == Some(200);
        let body = if playable {
            json!({ "code": 200, "success": true, "message": "ok" })
        } else {
            json!({ "code": 200, "success": false, "message": "亲爱的,暂无版权" })
        };
        Ok(ApiResponse::ok(body).with_cookies(res.cookies))
    })
}

pub fn like(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let like_flag = p.s("like").as_deref() != Some("false");
        let data = json!({
            "alg": "itembased",
            "trackId": p.req("id")?,
            "like": like_flag,
            "time": "3",
        });
        st.request("/api/radio/like", data, p.option(Crypto::Weapi))
            .await
    })
}

pub fn song_like(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let like_flag = p.s("like").as_deref() != Some("false");
        let data = json!({
            "trackId": p.req("id")?,
            "userid": p.string("uid"),
            "like": like_flag,
        });
        st.request("/api/song/like", data, p.option(Crypto::Eapi))
            .await
    })
}

pub fn likelist(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({ "uid": p.req("uid")? });
        st.request("/api/song/like/get", data, p.option(Crypto::Eapi))
            .await
    })
}

pub fn scrobble(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let id = p.req("id")?;
        let source_id = p.string_or("sourceid", &id);
        let time = p.i64_or("time", 0);

        // 打卡接口要求 os=osx 的客户端
        let mut cookie = p.cookie.clone();
        cookie.set("os", "osx");
        let opt = p
            .option(Crypto::Eapi)
            .cookie(cookie)
            .domain("https://clientlog.music.163.com");

        let start = json!({
            "logs": serde_json::to_string(&json!([{
                "action": "startplay",
                "json": {
                    "id": id,
                    "type": "song",
                    "mainsite": "1",
                    "mainsiteWeb": "1",
                    "content": format!("id={}", source_id),
                }
            }])).unwrap_or_default(),
        });
        let play = json!({
            "logs": serde_json::to_string(&json!([{
                "action": "play",
                "json": {
                    "download": 0,
                    "end": "playend",
                    "id": id,
                    "sourceId": source_id,
                    "time": time,
                    "type": "song",
                    "wifi": 0,
                    "source": "list",
                    "mainsite": "1",
                    "mainsiteWeb": "1",
                    "content": format!("id={}", source_id),
                }
            }])).unwrap_or_default(),
        });

        let first = st
            .request("/api/feedback/weblog", start, opt.clone())
            .await?;
        let second = st.request("/api/feedback/weblog", play, opt).await?;
        Ok(ApiResponse::ok(json!({
            "code": 200,
            "data": "success",
            "details": { "startplay": first.body, "play": second.body }
        }))
        .with_cookies(second.cookies))
    })
}

pub fn routes() -> Vec<Route> {
    vec![
        Route::new("/song/detail", "歌曲详情（最多 1000 首）", song_detail),
        Route::new("/song/url", "歌曲播放链接（br 码率）", song_url),
        Route::new("/song/url/v1", "歌曲播放链接（level 音质）", song_url_v1),
        Route::new("/lyric", "歌词", lyric),
        Route::new("/lyric/new", "新版歌词（含逐字）", lyric_new),
        Route::new("/check/music", "歌曲是否可播放", check_music),
        Route::new("/like", "红心 / 取消红心", like),
        Route::new("/song/like", "喜欢歌曲", song_like),
        Route::new("/likelist", "喜欢的歌曲 id 列表", likelist),
        Route::new("/scrobble", "听歌打卡", scrobble),
    ]
}