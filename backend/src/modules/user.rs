//! 用户相关接口

use super::{Ctx, Fut, Route};
use crate::util::request::{ApiResponse, Crypto};
use crate::util::{fix_avatar_img_id_str, Params};
use serde_json::json;

pub fn user_detail(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let uid = p.req("uid")?;
        let res = st
            .request(
                &format!("/api/v1/user/detail/{}", uid),
                json!({}),
                p.option(Crypto::Weapi),
            )
            .await?;
        Ok(ApiResponse {
            status: res.status,
            body: fix_avatar_img_id_str(res.body),
            cookies: res.cookies,
        })
    })
}

pub fn user_account(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        st.request("/api/nuser/account/get", json!({}), p.option(Crypto::Weapi))
            .await
    })
}

pub fn user_playlist(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "uid": p.req("uid")?,
            "limit": p.i64_or("limit", 30),
            "offset": p.i64_or("offset", 0),
            "includeVideo": true,
        });
        st.request("/api/user/playlist", data, p.option(Crypto::Weapi))
            .await
    })
}

pub fn user_subcount(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        st.request("/api/subcount", json!({}), p.option(Crypto::Weapi))
            .await
    })
}

pub fn user_level(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        st.request("/api/user/level", json!({}), p.option(Crypto::Weapi))
            .await
    })
}

pub fn user_cloud(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "limit": p.i64_or("limit", 30),
            "offset": p.i64_or("offset", 0),
        });
        st.request("/api/v1/cloud/get", data, p.option(Crypto::Weapi))
            .await
    })
}

pub fn user_follows(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let uid = p.req("uid")?;
        let data = json!({
            "offset": p.i64_or("offset", 0),
            "limit": p.i64_or("limit", 30),
            "order": true,
        });
        st.request(
            &format!("/api/user/getfollows/{}", uid),
            data,
            p.option(Crypto::Weapi),
        )
        .await
    })
}

pub fn user_followeds(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let uid = p.req("uid")?;
        let data = json!({
            "userId": uid,
            "time": "0",
            "limit": p.i64_or("limit", 20),
            "offset": p.i64_or("offset", 0),
            "getcounts": "true",
        });
        st.request(
            &format!("/api/user/getfolloweds/{}", uid),
            data,
            p.option(Crypto::Eapi),
        )
        .await
    })
}

pub fn follow(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let action = if p.s("t").as_deref() == Some("1") {
            "follow"
        } else {
            "delfollow"
        };
        let id = p.req("id")?;
        st.request(
            &format!("/api/user/{}/{}", action, id),
            json!({}),
            p.option(Crypto::Weapi),
        )
        .await
    })
}

pub fn routes() -> Vec<Route> {
    vec![
        Route::new("/user/detail", "用户详情", user_detail),
        Route::new("/user/account", "当前登录账号信息", user_account),
        Route::new("/user/playlist", "用户歌单", user_playlist),
        Route::new("/user/subcount", "收藏计数", user_subcount),
        Route::new("/user/level", "用户等级", user_level),
        Route::new("/user/cloud", "云盘数据", user_cloud),
        Route::new("/user/follows", "TA 关注的人", user_follows),
        Route::new("/user/followeds", "TA 的粉丝", user_followeds),
        Route::new("/follow", "关注 / 取消关注用户（t=1 关注）", follow),
    ]
}