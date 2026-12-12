//! xeapi 加密（网易云 Android 客户端新协议）。
//! 对应上游 `util/crypto.js` 的 xeapi / xeapiResDecrypt 与 `module/register_xeapikey.js`。
//!
//! 协议要点：
//! 1. `/api/bsr/sk/get` 用 HMAC-SHA256 签名换取服务端 X25519 公钥；
//! 2. 请求体 = C/S/R 三段：AES-ECB 双层包裹的明文 + X25519+AES-GCM 包裹的会话密钥 + 版本信息；
//! 3. 响应是 AES-ECB(eapiKey) 密文，可能是 gzip 后的 JSON。

use aes::cipher::{BlockDecryptMut, BlockEncryptMut, KeyInit};
use aes_gcm::aead::Aead;
use aes_gcm::{Aes128Gcm, Nonce};
use base64::engine::general_purpose::{STANDARD as B64, URL_SAFE_NO_PAD};
use base64::Engine;
use hmac::{Hmac, Mac};
use rand::RngCore;
use serde_json::{json, Map, Value};
use sha2::Sha256;
use x25519_dalek::{EphemeralSecret, PublicKey};

type HmacSha256 = Hmac<Sha256>;

const STATIC_KEY: [u8; 32] = [
    0xab, 0x1d, 0x5a, 0x43, 0x0f, 0x6b, 0xb0, 0x4a, 0x3f, 0x01, 0xe8, 0x1d, 0xdd, 0x72, 0xbd, 0x91,
    0x6d, 0x5c, 0xe5, 0x91, 0x24, 0x8a, 0xc1, 0x28, 0x71, 0x48, 0x06, 0xd7, 0xf8, 0xfb, 0x1b, 0x84,
];
const SIGN_KEY: &str = "mUHCwVNWJbunMqAHf5MImuirT6plvs6VSFW62MGHstFQxhBGdEoIhLItH3djc4+FB/OKty3+lL2rGeoFBpVe5g==";
const EAPI_KEY: &[u8; 16] = b"e82ckenh8dichen8";
const SK_URL: &str = "https://interface.music.163.com/api/bsr/sk/get";
const UA_ANDROID: &str =
    "NeteaseMusic/9.5.61.260802021928(9005061);Dalvik/2.1.0 (Linux; U; Android 12; HBN-AL00 Build/cd737a2.0)";
const SK_UA: &str =
    "NeteaseMusic/9.5.61.260802021928(9005061);Dalvik/2.1.0 (Linux; U; Android 12; HBN-AL00 Build/cd737a2.0)";

pub const UA: &str = UA_ANDROID;

#[derive(Clone, Debug)]
pub struct XeapiKey {
    pub version: String,
    pub public_key: [u8; 32],
    pub sk: String,
}

pub struct EncryptedBody {
    pub c: String,
    pub s: String,
    pub r: String,
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut mac = <HmacSha256 as Mac>::new_from_slice(key).expect("hmac key");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}

/// `xeapiSign(timestamp, nonce)`
pub fn sign(timestamp: &str, nonce: &str) -> String {
    let digest = hmac_sha256(SIGN_KEY.as_bytes(), format!("{}{}", timestamp, nonce).as_bytes());
    B64.encode(digest)
}

/// 按密钥长度选择 AES-128/192/256（static key 是 32 字节，走 AES-256）
enum AesEcb {
    K128(Box<aes::Aes128>),
    K192(Box<aes::Aes192>),
    K256(Box<aes::Aes256>),
}

impl AesEcb {
    fn new(key: &[u8]) -> Option<Self> {
        Some(match key.len() {
            16 => AesEcb::K128(Box::new(aes::Aes128::new_from_slice(key).ok()?)),
            24 => AesEcb::K192(Box::new(aes::Aes192::new_from_slice(key).ok()?)),
            32 => AesEcb::K256(Box::new(aes::Aes256::new_from_slice(key).ok()?)),
            _ => return None,
        })
    }

    fn encrypt_block(&mut self, block: &mut [u8]) {
        use aes::cipher::generic_array::GenericArray;
        let b = GenericArray::from_mut_slice(block);
        match self {
            AesEcb::K128(c) => c.encrypt_block_mut(b),
            AesEcb::K192(c) => c.encrypt_block_mut(b),
            AesEcb::K256(c) => c.encrypt_block_mut(b),
        }
    }

    fn decrypt_block(&mut self, block: &mut [u8]) {
        use aes::cipher::generic_array::GenericArray;
        let b = GenericArray::from_mut_slice(block);
        match self {
            AesEcb::K128(c) => c.decrypt_block_mut(b),
            AesEcb::K192(c) => c.decrypt_block_mut(b),
            AesEcb::K256(c) => c.decrypt_block_mut(b),
        }
    }
}

fn aes_ecb_encrypt(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut cipher = AesEcb::new(key).expect("aes key");
    let mut buf = data.to_vec();
    let pad = 16 - (buf.len() % 16);
    buf.extend(std::iter::repeat(pad as u8).take(pad));
    for chunk in buf.chunks_mut(16) {
        cipher.encrypt_block(chunk);
    }
    buf
}

fn aes_ecb_decrypt(key: &[u8], data: &[u8]) -> Option<Vec<u8>> {
    if data.is_empty() || data.len() % 16 != 0 {
        return None;
    }
    let mut cipher = AesEcb::new(key)?;
    let mut buf = data.to_vec();
    for chunk in buf.chunks_mut(16) {
        cipher.decrypt_block(chunk);
    }
    let pad = *buf.last()? as usize;
    if pad == 0 || pad > 16 || pad > buf.len() {
        return None;
    }
    buf.truncate(buf.len() - pad);
    Some(buf)
}

/// 先做 16 字节随机异或 + 轮转，再用 dynamicKey 包一层
fn mid_transform(ciphertext: &[u8]) -> Vec<u8> {
    let mut random = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut random);
    let xored: Vec<u8> = ciphertext
        .iter()
        .enumerate()
        .map(|(i, b)| b ^ random[i & 0x0f])
        .collect();
    let rot = if xored.is_empty() {
        0
    } else {
        (random[0] & 0x0f) as usize % xored.len()
    };
    let mut out = Vec::with_capacity(16 + xored.len());
    out.extend_from_slice(&random);
    out.extend_from_slice(&xored[rot..]);
    out.extend_from_slice(&xored[..rot]);
    out
}

fn derive_aes_key(shared: &[u8], ephemeral_pub: &[u8]) -> Vec<u8> {
    let prk = hmac_sha256(&[0u8; 32], shared);
    let mut input = ephemeral_pub.to_vec();
    input.push(1);
    let okm = hmac_sha256(&prk, &input);
    okm[..16].to_vec()
}

/// 组装明文：等价于 `buildXeapiPlaintext`
pub fn build_plaintext(uri: &str, data: &Map<String, Value>) -> String {
    let mut fields = Map::new();
    let content_type = "application/x-www-form-urlencoded;charset=utf-8";

    let query = uri
        .split_once('?')
        .map(|(_, q)| q.to_string())
        .filter(|q| !q.is_empty());
    if let Some(q) = &query {
        fields.insert("queryString".into(), json!(q));
    }

    let mut body_data = data.clone();
    body_data.remove("e_r");
    let body = form_body(&body_data);
    if !body.is_empty() {
        fields.insert("content".into(), json!(body));
    }

    let query_string = match &query {
        Some(existing) => format!("{}&e_r=true", existing),
        None => "e_r=true".to_string(),
    };
    fields.insert("queryString".into(), json!(query_string));
    let _ = content_type;

    // 保持与 JS 对象一致：contentType / method 不写时由服务端按默认值处理
    Value::Object(fields).to_string()
}

fn form_body(map: &Map<String, Value>) -> String {
    let pairs: Vec<(String, String)> = map
        .iter()
        .map(|(k, v)| {
            let value = match v {
                Value::String(s) => s.clone(),
                Value::Null => String::new(),
                other => other.to_string(),
            };
            (k.clone(), value)
        })
        .collect();
    serde_urlencoded::to_string(&pairs).unwrap_or_default()
}

/// `xeapiEncryptS`：X25519 派生密钥 + AES-128-GCM
fn encrypt_s(dynamic_key: &[u8; 16], key: &XeapiKey, os: &str) -> String {
    let peer = PublicKey::from(key.public_key);
    let ephemeral_secret = EphemeralSecret::random_from_rng(rand::thread_rng());
    let ephemeral_pub = PublicKey::from(&ephemeral_secret);
    let shared = ephemeral_secret.diffie_hellman(&peer);
    let aes_key = derive_aes_key(shared.as_bytes(), ephemeral_pub.as_bytes());

    let plaintext = format!(
        "{}|{}|{}",
        B64.encode(dynamic_key),
        os,
        key.sk
    );

    let cipher = Aes128Gcm::new_from_slice(&aes_key).expect("aes-gcm key");
    let mut iv = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut iv);
    let sealed = cipher
        .encrypt(Nonce::from_slice(&iv), plaintext.as_bytes())
        .expect("aes-gcm encrypt");

    let mut out = Vec::with_capacity(32 + 12 + sealed.len());
    out.extend_from_slice(ephemeral_pub.as_bytes());
    out.extend_from_slice(&iv);
    out.extend_from_slice(&sealed);
    B64.encode(out)
}

pub fn encrypt(uri: &str, data: &Map<String, Value>, key: &XeapiKey) -> EncryptedBody {
    let mut dynamic_key = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut dynamic_key);
    let session_id = "";

    let plaintext = build_plaintext(uri, data);
    let inner = aes_ecb_encrypt(&STATIC_KEY, plaintext.as_bytes());
    let mid = mid_transform(&inner);
    let c = aes_ecb_encrypt(&dynamic_key, &mid);
    let s = encrypt_s(&dynamic_key, key, "android");
    let r = aes_ecb_encrypt(
        &STATIC_KEY,
        format!("{}|{}", key.version, session_id).as_bytes(),
    );

    EncryptedBody {
        c: URL_SAFE_NO_PAD.encode(c),
        s,
        r: B64.encode(r),
    }
}

/// 解密 xeapi 响应（AES-ECB + 可能的 gzip）
pub fn decrypt_response(body: &[u8]) -> Option<Vec<u8>> {
    let mut plain = aes_ecb_decrypt(EAPI_KEY, body)?;
    if plain.starts_with(&[0x1f, 0x8b]) {
        use flate2::read::GzDecoder;
        use std::io::Read;
        let mut out = Vec::new();
        GzDecoder::new(&plain[..]).read_to_end(&mut out).ok()?;
        plain = out;
    }
    Some(plain)
}

/// 向服务端申请 xeapi 公钥（`/api/bsr/sk/get`）
pub async fn fetch_key(client: &reqwest::Client, device_id: &str) -> Result<XeapiKey, String> {
    let nonce: String = {
        let mut rng = rand::thread_rng();
        (0..16)
            .map(|_| (b'0' + (rng.next_u32() % 10) as u8) as char)
            .collect()
    };
    let timestamp = crate::util::cookie::current_millis().to_string();
    let signature = sign(&timestamp, &nonce);

    let form = [
        ("appVersion", "9.5.61".to_string()),
        ("currentKeyVersion", String::new()),
        ("deviceId", device_id.to_string()),
        ("nonce", nonce.clone()),
        ("os", "android".to_string()),
        ("requestType", "active".to_string()),
        ("signature", signature),
        ("t1", String::new()),
        ("t2", String::new()),
        ("timestamp", timestamp),
        ("uid", String::new()),
    ];

    let resp = client
        .post(SK_URL)
        .header(reqwest::header::USER_AGENT, SK_UA)
        .header(
            reqwest::header::COOKIE,
            if device_id.is_empty() {
                String::new()
            } else {
                format!("deviceId={}", device_id)
            },
        )
        .form(&form)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    let payload: Value = resp.json().await.map_err(|e| e.to_string())?;
    let data = payload
        .get("data")
        .ok_or_else(|| format!("sk/get 返回异常: {}", payload))?;
    let encrypted = data
        .get("encryptedData")
        .and_then(|v| v.as_str())
        .ok_or_else(|| format!("sk/get 缺少 encryptedData: {}", payload))?;

    if let (Some(ts), Some(sig)) = (
        data.get("timestamp").and_then(|v| v.as_str()),
        data.get("signature").and_then(|v| v.as_str()),
    ) {
        if sign(ts, &nonce) != sig {
            return Err("sk/get 响应签名校验失败".into());
        }
    }

    let raw = B64.decode(encrypted).map_err(|e| e.to_string())?;
    let plain = aes_ecb_decrypt(&STATIC_KEY, &raw).ok_or("sk/get 解密失败")?;
    let key_json: Value = serde_json::from_slice(&plain).map_err(|e| e.to_string())?;

    let version = key_json
        .get("version")
        .map(|v| v.to_string().trim_matches('"').to_string())
        .unwrap_or_default();
    let public_key_b64 = key_json
        .get("publicKey")
        .and_then(|v| v.as_str())
        .ok_or("sk/get 缺少 publicKey")?;
    let sk = key_json
        .get("sk")
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .to_string();

    let raw_key = B64
        .decode(public_key_b64)
        .map_err(|e| e.to_string())?;
    let mut public_key = [0u8; 32];
    if raw_key.len() != 32 {
        return Err(format!("publicKey 长度异常: {}", raw_key.len()));
    }
    public_key.copy_from_slice(&raw_key);

    Ok(XeapiKey {
        version,
        public_key,
        sk,
    })
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn r_segment_decrypts_to_version() {
        // 取自上游 Node 真实请求的 R 段
        let r = B64.decode("3LCoCTuHo/mDfZ1x3PtHsQ==").unwrap();
        let plain = aes_ecb_decrypt(&STATIC_KEY, &r).unwrap();
        assert_eq!(String::from_utf8(plain).unwrap(), "1000000000000|");
    }

    #[test]
    fn r_segment_roundtrip() {
        let key = XeapiKey {
            public_key: [7u8; 32],
            version: "1000000000000".into(),
            sk: String::new(),
        };
        let mut data = Map::new();
        data.insert("ids".into(), serde_json::json!("[186016]"));
        let body = encrypt("/api/song/enhance/player/url/v1", &data, &key);
        let raw = B64.decode(&body.r).unwrap();
        let plain = aes_ecb_decrypt(&STATIC_KEY, &raw).unwrap();
        assert_eq!(String::from_utf8(plain).unwrap(), "1000000000000|");
    }

    #[test]
    fn plaintext_contains_query_string() {
        let mut data = Map::new();
        data.insert("ids".into(), serde_json::json!("[1]"));
        data.insert("level".into(), serde_json::json!("standard"));
        let plain = build_plaintext("/api/song/enhance/player/url/v1", &data);
        assert!(plain.contains("level=standard"));
        assert!(plain.contains("\"queryString\":\"e_r=true\""));
    }
}
