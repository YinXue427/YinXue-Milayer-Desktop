//! 配置读取（环境变量），与上游 `.env` 变量保持同名。

#[derive(Clone, Debug)]
pub struct Config {
    pub port: u16,
    pub host: String,
    pub cors_allow_origin: Option<Vec<String>>,
    pub netease_cookie: Option<String>,
    pub domain: String,
    pub api_domain: String,
    pub eapi_domain: String,
    pub xeapi_domain: String,
    pub encrypt_response: bool,
    pub timeout_secs: u64,
}

impl Config {
    pub fn from_env() -> Self {
        let cors = std::env::var("CORS_ALLOW_ORIGIN")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(|s| {
                s.split(',')
                    .map(|v| v.trim().to_string())
                    .filter(|v| !v.is_empty())
                    .collect::<Vec<_>>()
            });

        Self {
            port: std::env::var("PORT")
                .ok()
                .and_then(|p| p.parse().ok())
                .unwrap_or(3000),
            host: std::env::var("HOST").unwrap_or_else(|_| "0.0.0.0".into()),
            cors_allow_origin: cors,
            netease_cookie: std::env::var("NETEASE_COOKIE")
                .ok()
                .filter(|s| !s.trim().is_empty()),
            domain: std::env::var("NCM_DOMAIN")
                .unwrap_or_else(|_| "https://music.163.com".into()),
            api_domain: std::env::var("NCM_API_DOMAIN")
                .unwrap_or_else(|_| "https://interface.music.163.com".into()),
            eapi_domain: std::env::var("NCM_EAPI_DOMAIN")
                .unwrap_or_else(|_| "https://interfacepc.music.163.com".into()),
            xeapi_domain: std::env::var("NCM_XEAPI_DOMAIN")
                .unwrap_or_else(|_| "https://interface3.music.163.com".into()),
            encrypt_response: std::env::var("NCM_ENCRYPT_RESPONSE")
                .map(|v| v == "true" || v == "1")
                .unwrap_or(false),
            timeout_secs: std::env::var("NCM_TIMEOUT")
                .ok()
                .and_then(|v| v.parse().ok())
                .unwrap_or(30),
        }
    }
}