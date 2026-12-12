//! 登录、验证码、二维码、游客 token 相关接口

use super::{Ctx, Fut, Route};
use crate::util::cookie::{current_millis, set_anonymous_token, Cookie};
use crate::util::crypto::md5_hex;
use crate::util::request::{ApiResponse, Crypto};
use crate::util::Params;
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use md5::{Digest, Md5};
use serde_json::json;

pub fn login_status(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let res = st
            .request("/api/w/nuser/account/get", json!({}), p.option(Crypto::Weapi))
            .await?;
        let body = if res.body.get("code").and_then(|c| c.as_i64()) == Some(200) {
            json!({ "data": res.body })
        } else {
            res.body
        };
        Ok(ApiResponse {
            status: res.status,
            body,
            cookies: res.cookies,
        })
    })
}

pub fn login_refresh(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let res = st
            .request("/api/login/token/refresh", json!({}), p.option(Crypto::Eapi))
            .await?;
        let mut body = res.body;
        if body.get("code").and_then(|c| c.as_i64()) == Some(200) {
            if let Some(obj) = body.as_object_mut() {
                obj.insert("cookie".into(), json!(res.cookies.join(";")));
            }
        }
        Ok(ApiResponse {
            status: res.status,
            body,
            cookies: res.cookies,
        })
    })
}

pub fn logout(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        st.request("/api/logout", json!({}), p.option(Crypto::Eapi))
            .await
    })
}

pub fn login_qr_key(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let res = st
            .request(
                "/api/login/qrcode/unikey",
                json!({ "type": 3 }),
                p.option(Crypto::Eapi),
            )
            .await?;
        Ok(ApiResponse::ok(json!({ "data": res.body, "code": 200 })).with_cookies(res.cookies))
    })
}

pub fn login_qr_create(_st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let key = p.req("key")?;
        let mut url = format!("https://music.163.com/login?codekey={}", key);
        if p.string_or("platform", "pc") == "web" {
            let device_id = p
                .cookie
                .get("sDeviceId")
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("unknown-{}", rand::random::<u32>() % 1_000_000));
            url = format!(
                "{}&chainId=v1_{}_web_login_{}",
                url,
                device_id,
                current_millis()
            );
        }

        let qrimg = if p.bool_or("qrimg", false) {
            qr_data_url(&url).unwrap_or_default()
        } else {
            String::new()
        };

        Ok(ApiResponse::ok(json!({
            "code": 200,
            "data": { "qrurl": url, "qrimg": qrimg }
        })))
    })
}

pub fn login_qr_check(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({ "key": p.req("key")?, "type": 3 });
        match st.request("/api/login/qrcode/client/login", data, p.option(Crypto::Eapi)).await {
            Ok(res) => {
                let mut body = res.body;
                if let Some(obj) = body.as_object_mut() {
                    obj.insert("cookie".into(), json!(res.cookies.join(";")));
                }
                Ok(ApiResponse {
                    status: 200,
                    body,
                    cookies: res.cookies,
                })
            }
            Err(_) => Ok(ApiResponse::ok(json!({}))),
        }
    })
}

pub fn login_cellphone(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let phone = p.req("phone")?;
        let captcha = p.s("captcha");
        let mut data = serde_json::Map::new();
        data.insert("type".into(), json!("1"));
        data.insert("https".into(), json!("true"));
        data.insert("phone".into(), json!(phone));
        data.insert(
            "countrycode".into(),
            json!(p.string_or("countrycode", "86")),
        );
        match &captcha {
            Some(code) => {
                data.insert("captcha".into(), json!(code));
            }
            None => {
                let password = p
                    .s("md5_password")
                    .unwrap_or_else(|| md5_hex(&p.string("password")));
                data.insert("password".into(), json!(password));
            }
        }
        data.insert("remember".into(), json!("true"));
        data.insert("secureCaptcha".into(), json!(p.string("sca")));
        let data = serde_json::Value::Object(data);
        let res = st
            .request("/api/w/login/cellphone", data, p.option(Crypto::Weapi))
            .await?;
        let mut body = crate::util::fix_avatar_img_id_str(res.body);
        if body.get("code").and_then(|c| c.as_i64()) == Some(200) {
            if let Some(obj) = body.as_object_mut() {
                obj.insert("cookie".into(), json!(res.cookies.join(";")));
            }
        }
        Ok(ApiResponse {
            status: res.status,
            body,
            cookies: res.cookies,
        })
    })
}

pub fn captcha_sent(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "ctcode": p.string_or("ctcode", "86"),
            "secrete": "music_middleuser_pclogin",
            "cellphone": p.req("phone")?,
        });
        st.request("/api/sms/captcha/sent", data, p.option(Crypto::Weapi))
            .await
    })
}

pub fn captcha_verify(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let data = json!({
            "ctcode": p.string_or("ctcode", "86"),
            "cellphone": p.req("phone")?,
            "captcha": p.req("captcha")?,
        });
        st.request("/api/sms/captcha/verify", data, p.option(Crypto::Weapi))
            .await
    })
}

/// 游客登录：生成设备指纹并换回 MUSIC_A
pub fn register_anonimous(st: Ctx, p: Params) -> Fut {
    Box::pin(async move {
        let device_id = crate::util::cookie::random_hex(52).to_uppercase();
        let encoded_id = B64.encode(format!(
            "{} {}",
            device_id,
            cloudmusic_dll_encode_id(&device_id)
        ));
        let data = json!({ "username": encoded_id });
        let res = st
            .request("/api/register/anonimous", data, p.option(Crypto::Eapi))
            .await?;

        if res.body.get("code").and_then(|c| c.as_i64()) == Some(200) {
            let jar = Cookie::parse(&res.cookies.join(";"));
            if let Some(token) = jar.get("MUSIC_A") {
                set_anonymous_token(token);
            }
            let mut body = res.body.clone();
            if let Some(obj) = body.as_object_mut() {
                obj.insert("cookie".into(), json!(res.cookies.join(";")));
            }
            return Ok(ApiResponse {
                status: 200,
                body,
                cookies: res.cookies,
            });
        }
        Ok(ApiResponse {
            status: res.status,
            body: res.body,
            cookies: res.cookies,
        })
    })
}

/// 对应上游 `cloudmusic_dll_encode_id`
fn cloudmusic_dll_encode_id(some_id: &str) -> String {
    const KEY: &[u8] = b"3go8&$8*3*3h0k(2)2";
    let xored: Vec<u8> = some_id
        .as_bytes()
        .iter()
        .enumerate()
        .map(|(i, b)| b ^ KEY[i % KEY.len()])
        .collect();
    B64.encode(Md5::digest(&xored))
}

fn qr_data_url(content: &str) -> Option<String> {
    let code = qrcode::QrCode::new(content.as_bytes()).ok()?;
    let svg = code
        .render::<qrcode::render::svg::Color>()
        .min_dimensions(200, 200)
        .build();
    Some(format!(
        "data:image/svg+xml;base64,{}",
        B64.encode(svg)
    ))
}

pub fn routes() -> Vec<Route> {
    vec![
        Route::new("/login/status", "登录状态", login_status),
        Route::new("/login/refresh", "刷新登录", login_refresh),
        Route::new("/logout", "退出登录", logout),
        Route::new("/login/qr/key", "二维码 key", login_qr_key),
        Route::new("/login/qr/create", "生成二维码内容 / 图片", login_qr_create),
        Route::new("/login/qr/check", "二维码扫码状态", login_qr_check),
        Route::new("/login/cellphone", "手机号登录（密码或验证码）", login_cellphone),
        Route::new("/captcha/sent", "发送短信验证码", captcha_sent),
        Route::new("/captcha/verify", "校验短信验证码", captcha_verify),
        Route::new("/register/anonimous", "游客登录（MUSIC_A）", register_anonimous),
    ]
}