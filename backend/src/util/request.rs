//! 请求编排层：加密、Cookie 注入、代理上游、响应解密与状态码归一化。
//! 对应上游 `util/request.js` + `util/option.js`。

use crate::config::Config;
use crate::error::{ApiError, ApiResult};
use crate::util::crypto;
use crate::util::cookie::Cookie;
use flate2::read::GzDecoder;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, CONTENT_TYPE, COOKIE, REFERER, USER_AGENT};
use serde_json::{json, Map, Value};
use std::io::Read;
use std::sync::Arc;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Crypto {
    Api,
    Eapi,
    Weapi,
    LinuxApi,
    Xeapi,
}

impl Crypto {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "api" => Some(Crypto::Api),
            "eapi" => Some(Crypto::Eapi),
            "weapi" => Some(Crypto::Weapi),
            "linuxapi" => Some(Crypto::LinuxApi),
            "xeapi" => Some(Crypto::Xeapi),
            // neapi 依赖另一套 zstd + chacha20 配置下发，暂未移植，回落到 eapi
            "neapi" => Some(Crypto::Eapi),
            _ => None,
        }
    }

    #[allow(dead_code)]
    pub fn as_str(&self) -> &'static str {
        match self {
            Crypto::Api => "api",
            Crypto::Eapi => "eapi",
            Crypto::Weapi => "weapi",
            Crypto::LinuxApi => "linuxapi",
            Crypto::Xeapi => "xeapi",
        }
    }
}

const UA_WEAPI: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.0.0";
const UA_LINUX: &str = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/60.0.3112.90 Safari/537.36";
const UA_IPHONE: &str = "NeteaseMusic 9.0.90/5038 (iPhone; iOS 16.2; zh_CN)";
const UA_OSX: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

#[derive(Clone, Debug)]
pub struct Options {
    pub crypto: Crypto,
    pub cookie: Option<Cookie>,
    pub ua: Option<String>,
    pub ip: Option<String>,
    pub domain: Option<String>,
    pub e_r: Option<bool>,
}

impl Options {
    #[allow(dead_code)]
    pub fn new(crypto: Crypto) -> Self {
        Self {
            crypto,
            cookie: None,
            ua: None,
            ip: None,
            domain: None,
            e_r: None,
        }
    }

    pub fn cookie(mut self, cookie: Cookie) -> Self {
        self.cookie = Some(cookie);
        self
    }

    pub fn domain(mut self, domain: impl Into<String>) -> Self {
        self.domain = Some(domain.into());
        self
    }

    #[allow(dead_code)]
    pub fn ua(mut self, ua: impl Into<String>) -> Self {
        self.ua = Some(ua.into());
        self
    }
}

#[derive(Clone, Debug)]
pub struct ApiResponse {
    pub status: u16,
    pub body: Value,
    pub cookies: Vec<String>,
}

impl ApiResponse {
    pub fn ok(body: Value) -> Self {
        Self {
            status: 200,
            body,
            cookies: Vec::new(),
        }
    }

    pub fn with_cookies(mut self, cookies: Vec<String>) -> Self {
        self.cookies = cookies;
        self
    }
}

/// 优先使用 IPv4：国内域名常只挂一条 AAAA 记录或 IPv6 不可达，
/// 直接走系统解析顺序会出现 "error sending request"。
struct PreferIpv4;

impl reqwest::dns::Resolve for PreferIpv4 {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        Box::pin(async move {
            let host = name.as_str().to_string();
            let addrs = tokio::net::lookup_host((host.as_str(), 0)).await?;
            let (mut v4, mut v6) = (Vec::new(), Vec::new());
            for addr in addrs {
                if addr.is_ipv4() {
                    v4.push(addr);
                } else {
                    v6.push(addr);
                }
            }
            let ordered: Vec<std::net::SocketAddr> = v4.into_iter().chain(v6).collect();
            let iter: reqwest::dns::Addrs = Box::new(ordered.into_iter());
            Ok(iter)
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MusicSource {
    Netease,
    Qq,
}

impl MusicSource {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "netease" | "ncm" | "wyy" => Some(Self::Netease),
            "qq" | "qqmusic" | "tencent" => Some(Self::Qq),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Netease => "netease",
            Self::Qq => "qq",
        }
    }
}

pub struct AppState {
    pub http: reqwest::Client,
    pub config: Config,
    pub music_source: tokio::sync::RwLock<MusicSource>,
    xeapi_key: tokio::sync::Mutex<Option<crate::util::xeapi::XeapiKey>>,
}

impl AppState {
    pub fn new(config: Config) -> Arc<Self> {
        let source = std::env::var("MILAYER_MUSIC_SOURCE")
            .ok()
            .and_then(|v| MusicSource::parse(&v))
            .unwrap_or(MusicSource::Netease);
        Self::new_with_source(config, source)
    }

    pub fn new_with_source(config: Config, source: MusicSource) -> Arc<Self> {
        // 自定义解析器只为解决容器内 DNS 只返回 IPv6 的问题；Vercel 的 network 里可能反而卡住，
        // 因此 serverless 环境下用系统默认解析器。
        let in_lambda = std::env::var("AWS_LAMBDA_RUNTIME_API").is_ok();
        let mut builder = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(5))
            .timeout(std::time::Duration::from_secs(if in_lambda {
                config.timeout_secs.min(8)
            } else {
                config.timeout_secs
            }))
            .user_agent(UA_IPHONE);
        if !in_lambda {
            builder = builder.dns_resolver(std::sync::Arc::new(PreferIpv4));
        }
        let http = builder.build().expect("build reqwest client");
        Arc::new(Self {
            http,
            config,
            music_source: tokio::sync::RwLock::new(source),
            xeapi_key: tokio::sync::Mutex::new(None),
        })
    }

    /// 上游 `createRequest(uri, data, options)`
    pub async fn request(&self, uri: &str, data: Value, opt: Options) -> ApiResult<ApiResponse> {
        let crypto_kind = opt.crypto;
        let cookie = opt
            .cookie
            .clone()
            .unwrap_or_else(|| Cookie::new())
            .with_defaults(crypto_kind);
        let csrf = cookie.get("__csrf").unwrap_or("").to_string();

        let mut payload: Map<String, Value> = match data {
            Value::Object(map) => map,
            Value::Null => Map::new(),
            other => {
                let mut map = Map::new();
                map.insert("data".into(), other);
                map
            }
        };
        let encrypt_response = opt.e_r.unwrap_or(self.config.encrypt_response);
        payload.insert("e_r".into(), Value::Bool(encrypt_response));

        let mut headers = HeaderMap::new();
        headers.insert(
            CONTENT_TYPE,
            HeaderValue::from_static("application/x-www-form-urlencoded;charset=utf-8"),
        );
        if let Some(ip) = &opt.ip {
            if let (Ok(name), Ok(value)) = (
                HeaderName::from_bytes(b"X-Real-IP"),
                HeaderValue::from_str(ip),
            ) {
                headers.insert(name, value);
            }
            if let (Ok(name), Ok(value)) = (
                HeaderName::from_bytes(b"X-Forwarded-For"),
                HeaderValue::from_str(ip),
            ) {
                headers.insert(name, value);
            }
        }

        let domain = opt
            .domain
            .clone()
            .unwrap_or_else(|| self.config.domain.clone());
        let url: String;
        let body: String;
        let mut response_mode = RespMode::Plain;

        match crypto_kind {
            Crypto::Weapi => {
                headers.insert(REFERER, HeaderValue::from_str(&domain).unwrap_or(HeaderValue::from_static("https://music.163.com")));
                headers.insert(
                    USER_AGENT,
                    HeaderValue::from_str(opt.ua.as_deref().unwrap_or(UA_WEAPI))
                        .unwrap_or(HeaderValue::from_static("ncm-api-rs")),
                );
                payload.insert("csrf_token".into(), Value::String(csrf));
                let json = Value::Object(payload).to_string();
                let (params, sec_key) = crypto::weapi(&json);
                headers.insert(COOKIE, HeaderValue::from_str(&cookie.to_header()).unwrap_or(HeaderValue::from_static("")));
                body = form_encode(&[("params", params.as_str()), ("encSecKey", sec_key.as_str())]);
                url = format!("{}/weapi/{}", domain, strip_api_prefix(uri));
                if encrypt_response {
                    response_mode = RespMode::Hex;
                }
            }
            Crypto::LinuxApi => {
                headers.insert(
                    USER_AGENT,
                    HeaderValue::from_str(opt.ua.as_deref().unwrap_or(UA_LINUX))
                        .unwrap_or(HeaderValue::from_static("ncm-api-rs")),
                );
                let wrapper = json!({
                    "method": "POST",
                    "url": format!("{}{}", domain, uri),
                    "params": Value::Object(payload),
                });
                let eparams = crypto::linuxapi(&wrapper.to_string());
                headers.insert(COOKIE, HeaderValue::from_str(&cookie.to_header()).unwrap_or(HeaderValue::from_static("")));
                body = form_encode(&[("eparams", eparams.as_str())]);
                url = format!("{}/api/linux/forward", domain);
            }
            Crypto::Eapi | Crypto::Api => {
                let client_header = cookie_header_object(&cookie, &csrf);
                let cookie_string = client_header.to_header();
                headers.insert(COOKIE, HeaderValue::from_str(&cookie_string).unwrap_or(HeaderValue::from_static("")));
                let ua = opt
                    .ua
                    .clone()
                    .unwrap_or_else(|| {
                        if cookie.get("os") == Some("osx") {
                            UA_OSX.to_string()
                        } else {
                            UA_IPHONE.to_string()
                        }
                    });
                headers.insert(
                    USER_AGENT,
                    HeaderValue::from_str(&ua).unwrap_or(HeaderValue::from_static(UA_IPHONE)),
                );

                if crypto_kind == Crypto::Eapi {
                    payload.insert("header".into(), client_header.to_json());
                    let params = crypto::eapi(uri, &Value::Object(payload).to_string());
                    body = form_encode(&[("params", params.as_str())]);
                    url = format!(
                        "{}/eapi/{}",
                        self.config.eapi_domain,
                        strip_api_prefix(uri)
                    );
                    if encrypt_response {
                        response_mode = RespMode::Hex;
                    }
                } else {
                    url = format!("{}{}", self.config.api_domain, uri);
                    body = form_encode_json(&payload);
                }
            }
            Crypto::Xeapi => {
                let key = self.xeapi_key(&cookie).await?;
                let mut xc = cookie.clone();
                let raw_device = cookie
                    .get("deviceId")
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| "undefined".to_string());
                xc.set("deviceId", &raw_device);
                // 对齐上游：只有显式声明 android 时才沿用其 appver/osver，否则固定 9.1.65 / 16
                let android = cookie.get("os") == Some("android");
                let appver = if android {
                    cookie.get("appver").unwrap_or("9.1.65")
                } else {
                    "9.1.65"
                };
                let osver = if android {
                    cookie.get("osver").unwrap_or("16")
                } else {
                    "16"
                };
                xc.set("os", "android");
                xc.set("appver", appver);
                xc.set("osver", osver);
                let buildver = cookie
                    .get("buildver")
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| crate::util::cookie::current_millis().to_string()[..10].to_string());
                xc.set("buildver", &buildver);
                xc.set(
                    "sDeviceId",
                    cookie
                        .get("sDeviceId")
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| cookie.get("deviceId").unwrap_or("").to_string()),
                );

                headers.insert(
                    USER_AGENT,
                    HeaderValue::from_str(opt.ua.as_deref().unwrap_or(crate::util::xeapi::UA))
                        .unwrap_or(HeaderValue::from_static("NeteaseMusic")),
                );
                headers.insert(COOKIE, HeaderValue::from_str(&xc.to_header()).unwrap_or(HeaderValue::from_static("")));
                let add = |name: &'static str, value: String| (HeaderName::from_static(name), value);
                for (name, value) in [
                    add("x-client-enc-state", "ENCRYPTED".into()),
                    add("x-aeapi", "true".into()),
                    add("x-deviceid", raw_device.clone()),
                    add("x-os", "android".into()),
                    add("x-osver", xc.get("osver").unwrap_or("14").to_string()),
                    add("x-appver", xc.get("appver").unwrap_or("9.5.61").to_string()),
                    add("x-sdeviceid", xc.get("sDeviceId").unwrap_or("").to_string()),
                    add("x-buildver", buildver.clone()),
                    add("content-type", "application/x-www-form-urlencoded;charset=utf-8".into()),
                ] {
                    if let Ok(hv) = HeaderValue::from_str(&value) {
                        headers.insert(name, hv);
                    }
                }
                if let Some(music_u) = cookie.get("MUSIC_U") {
                    if let Ok(hv) = HeaderValue::from_str(music_u) {
                        headers.insert(HeaderName::from_static("x-music-u"), hv);
                    }
                }

                let encrypted = crate::util::xeapi::encrypt(uri, &payload, &key);
                body = form_encode(&[
                    ("C", encrypted.c.as_str()),
                    ("S", encrypted.s.as_str()),
                    ("R", encrypted.r.as_str()),
                ]);
                url = format!(
                    "{}/xeapi/{}",
                    self.config.xeapi_domain,
                    strip_api_prefix(uri)
                );
                response_mode = RespMode::Binary;
            }
        }

        let resp = self
            .http
            .post(&url)
            .headers(headers)
            .body(body)
            .send()
            .await
            .map_err(ApiError::from)?;

        let http_status = resp.status().as_u16();
        let aeapi = resp
            .headers()
            .get("x-aeapi")
            .and_then(|v| v.to_str().ok())
            .map(|v| v.eq_ignore_ascii_case("true"))
            .unwrap_or(false);
        let cookies = collect_cookies(resp.headers());
        let bytes = resp
            .bytes()
            .await
            .map_err(ApiError::from)?;

        let mut body_value = match response_mode {
            RespMode::Plain => parse_body_loose(&bytes),
            RespMode::Hex => {
                let hex_text = String::from_utf8_lossy(&bytes).to_string();
                match crypto::decrypt_eapi_response(hex_text.trim()) {
                    Some(mut plain) => {
                        if aeapi || plain.starts_with(&[0x1f, 0x8b]) {
                            plain = gunzip(&plain).unwrap_or(plain);
                        }
                        parse_body_loose(&plain)
                    }
                    None => parse_body_loose(&bytes),
                }
            }
            RespMode::Binary => match crate::util::xeapi::decrypt_response(&bytes) {
                Some(plain) => parse_body_loose(&plain),
                None => parse_body_loose(&bytes),
            },
        };

        normalize_code(&mut body_value);
        normalize_numbers(&mut body_value);

        let mut status = body_value
            .get("code")
            .and_then(|c| c.as_i64())
            .filter(|c| *c != 0)
            .map(|c| c as i64)
            .unwrap_or(http_status as i64);

        // 上游把这些业务码当作正常响应返回
        const SPECIAL: [i64; 8] = [201, 302, 400, 502, 800, 801, 802, 803];
        if let Some(code) = body_value.get("code").and_then(|c| c.as_i64()) {
            if SPECIAL.contains(&code) {
                status = 200;
            }
        }
        if !(101..600).contains(&status) {
            status = 400;
        }
        let status = status as u16;

        if status == 200 {
            Ok(ApiResponse {
                status,
                body: body_value,
                cookies,
            })
        } else {
            Err(ApiError {
                status,
                body: body_value,
                cookies,
            })
        }
    }

    async fn xeapi_key(&self, cookie: &Cookie) -> ApiResult<crate::util::xeapi::XeapiKey> {
        let mut guard = self.xeapi_key.lock().await;
        if let Some(key) = guard.as_ref() {
            return Ok(key.clone());
        }
        let device_id = cookie
            .get("deviceId")
            .map(|s| s.to_string())
            .unwrap_or_else(|| crate::util::cookie::device_id().to_string());
        let key = crate::util::xeapi::fetch_key(&self.http, &device_id)
            .await
            .map_err(ApiError::upstream)?;
        *guard = Some(key.clone());
        Ok(key)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum RespMode {
    Plain,
    Hex,
    Binary,
}

/// eapi / api 请求里 `header` 字段的内容（会写进 Cookie 头）
fn cookie_header_object(cookie: &Cookie, csrf: &str) -> Cookie {
    let mut header = Cookie::new();
    header.set("osver", cookie.get("osver").unwrap_or(""));
    header.set("deviceId", cookie.get("deviceId").unwrap_or(""));
    header.set("os", cookie.get("os").unwrap_or(""));
    header.set("appver", cookie.get("appver").unwrap_or(""));
    header.set("versioncode", cookie.get("versioncode").unwrap_or("140"));
    header.set("mobilename", cookie.get("mobilename").unwrap_or(""));
    header.set(
        "buildver",
        cookie
            .get("buildver")
            .map(|s| s.to_string())
            .unwrap_or_else(|| crate::util::cookie::current_millis().to_string()[..10].to_string()),
    );
    header.set("resolution", cookie.get("resolution").unwrap_or("1920x1080"));
    header.set("__csrf", csrf);
    header.set("channel", cookie.get("channel").unwrap_or(""));
    header.set("requestId", request_id());
    if let Some(music_u) = cookie.get("MUSIC_U") {
        header.set("MUSIC_U", music_u);
    }
    if let Some(music_a) = cookie.get("MUSIC_A") {
        header.set("MUSIC_A", music_a);
    }
    if let Some(nmtid) = cookie.get("NMTID") {
        header.set("NMTID", nmtid);
    }
    header
}

/// Node 的 JSON.parse 会把 `100.0` 变成 `100`，这里保持一致
fn normalize_numbers(value: &mut Value) {
    match value {
        Value::Number(n) => {
            if let Some(f) = n.as_f64() {
                if f.fract() == 0.0 && f.abs() < 9.007_199_254_740_992e15 {
                    let i = f as i64;
                    if n.to_string() != i.to_string() {
                        *value = Value::from(i);
                    }
                }
            }
        }
        Value::Array(items) => items.iter_mut().for_each(normalize_numbers),
        Value::Object(map) => map.values_mut().for_each(normalize_numbers),
        _ => {}
    }
}

fn request_id() -> String {
    use rand::Rng;
    format!(
        "{}_{:04}",
        crate::util::cookie::current_millis(),
        rand::thread_rng().gen_range(0..1000)
    )
}

fn strip_api_prefix(uri: &str) -> &str {
    uri.strip_prefix("/api/").unwrap_or_else(|| uri.trim_start_matches('/'))
}

fn form_encode(pairs: &[(&str, &str)]) -> String {
    serde_urlencoded::to_string(pairs).unwrap_or_default()
}

/// 把 JSON 对象平铺成 `a=1&b=2`，对象/数组按 JSON 字符串处理
fn form_encode_json(map: &Map<String, Value>) -> String {
    let mut pairs: Vec<(String, String)> = Vec::with_capacity(map.len());
    for (k, v) in map {
        let value = match v {
            Value::String(s) => s.clone(),
            Value::Null => String::new(),
            Value::Bool(b) => b.to_string(),
            Value::Number(n) => n.to_string(),
            other => other.to_string(),
        };
        pairs.push((k.clone(), value));
    }
    serde_urlencoded::to_string(&pairs).unwrap_or_default()
}

fn collect_cookies(headers: &HeaderMap) -> Vec<String> {
    headers
        .get_all(reqwest::header::SET_COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .map(crate::util::cookie::clean_set_cookie)
        .collect()
}

fn gunzip(data: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    GzDecoder::new(data).read_to_end(&mut out).ok()?;
    Some(out)
}

fn parse_body_loose(bytes: &[u8]) -> Value {
    let text = String::from_utf8_lossy(bytes);
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Value::Null;
    }
    if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
        return v;
    }
    // 有些错误响应会把同一份 JSON 重复拼接两次
    if let Some(idx) = trimmed.find("}{") {
        if let Ok(v) = serde_json::from_str::<Value>(&trimmed[..idx + 1]) {
            return v;
        }
    }
    Value::String(trimmed.to_string())
}

fn normalize_code(body: &mut Value) {
    if let Some(code) = body.get("code").cloned() {
        let parsed = match &code {
            Value::String(s) => s.parse::<i64>().ok().map(|n| json!(n)),
            Value::Number(n) => Some(Value::Number(n.clone())),
            _ => None,
        };
        if let Some(value) = parsed {
            if let Some(obj) = body.as_object_mut() {
                obj.insert("code".into(), value);
            }
        }
    }
}