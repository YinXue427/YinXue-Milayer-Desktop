//! 网易云音乐接口的三种请求加密算法（weapi / eapi / linuxapi）与响应解密。
//!
//! 与 `util/crypto.js` 一一对应，算法常量保持一致：
//! - weapi: AES-128-CBC(presetKey) -> AES-128-CBC(随机 16 位密钥) + 裸 RSA
//! - eapi:  AES-128-ECB(eapiKey)，明文带 `-36cd479b6b5-` 分隔与 MD5 摘要
//! - linuxapi: AES-128-ECB(linuxapiKey)

use aes::cipher::{BlockDecryptMut, BlockEncryptMut, KeyInit};
use aes::Aes128;
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use md5::{Digest, Md5};
use num_bigint::BigUint;
use rand::Rng;

const IV: &[u8; 16] = b"0102030405060708";
const PRESET_KEY: &[u8; 16] = b"0CoJUm6Qyw8W8jud";
const LINUX_KEY: &[u8; 16] = b"rFgB&h#%2?^eDg:Q";
const EAPI_KEY: &[u8; 16] = b"e82ckenh8dichen8";
const BASE62: &[u8] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const SEPARATOR: &str = "-36cd479b6b5-";

const PUBLIC_KEY_PEM: &str = "-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDgtQn2JZ34ZC28NWYpAUd98iZ37BUrX/aKzmFbt7clFSs6sXqHauqKWqdtLkF2KexO40H1YTX8z2lSgBBOAxLsvaklV8k4cBFK9snQXE9/DDaFt6Rr7iVZMldczhC0JNgTz+SHXT6CBHuX3e9SdB1Ua44oncaTWz7OBGLbCiK45wIDAQAB
-----END PUBLIC KEY-----";

/// AES-128-CBC + PKCS7，输出 Base64（对应 CryptoJS `AES.encrypt` 默认输出）。
pub fn aes_cbc_base64(plain: &str, key: &[u8], iv: &[u8]) -> String {
    B64.encode(cbc_encrypt(key, iv, plain.as_bytes()))
}

/// AES-128-ECB + PKCS7，输出大写 Hex（对应 `ciphertext.toString().toUpperCase()`）。
pub fn aes_ecb_hex(plain: &str, key: &[u8]) -> String {
    let ct = ecb_encrypt(key, plain.as_bytes());
    hex_upper(&ct)
}

/// AES-128-ECB + PKCS7 解密。
pub fn aes_ecb_decrypt(key: &[u8], data: &[u8]) -> Option<Vec<u8>> {
    let cipher = Aes128::new_from_slice(key).ok()?;
    if data.is_empty() || data.len() % 16 != 0 {
        return None;
    }
    let mut buf = data.to_vec();
    let mut cipher = cipher;
    for chunk in buf.chunks_mut(16) {
        cipher.decrypt_block_mut(aes::cipher::generic_array::GenericArray::from_mut_slice(chunk));
    }
    // 去 PKCS7 填充
    let pad = *buf.last()? as usize;
    if pad == 0 || pad > 16 || pad > buf.len() {
        return None;
    }
    buf.truncate(buf.len() - pad);
    Some(buf)
}

fn pkcs7_pad(buf: &mut Vec<u8>) {
    let pad = 16 - (buf.len() % 16);
    buf.extend(std::iter::repeat(pad as u8).take(pad));
}

fn ecb_encrypt(key: &[u8], plain: &[u8]) -> Vec<u8> {
    use aes::cipher::generic_array::GenericArray;
    let mut cipher = Aes128::new_from_slice(key).expect("aes key length");
    let mut buf = plain.to_vec();
    pkcs7_pad(&mut buf);
    let mut out = buf.clone();
    for chunk in out.chunks_mut(16) {
        cipher.encrypt_block_mut(GenericArray::from_mut_slice(chunk));
    }
    out
}

fn cbc_encrypt(key: &[u8], iv: &[u8], plain: &[u8]) -> Vec<u8> {
    use aes::cipher::generic_array::GenericArray;
    let mut cipher = Aes128::new_from_slice(key).expect("aes key length");
    let mut buf = plain.to_vec();
    pkcs7_pad(&mut buf);
    let mut prev = [0u8; 16];
    prev.copy_from_slice(&iv[..16]);
    for chunk in buf.chunks_mut(16) {
        for i in 0..16 {
            chunk[i] ^= prev[i];
        }
        cipher.encrypt_block_mut(GenericArray::from_mut_slice(chunk));
        prev.copy_from_slice(chunk);
    }
    buf
}

fn hex_upper(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push_str(&format!("{:02X}", b));
    }
    s
}

fn hex_decode_loose(s: &str) -> Option<Vec<u8>> {
    let s = s.trim();
    if s.len() % 2 != 0 {
        return None;
    }
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).ok())
        .collect()
}

/// 从 PEM 公钥里取出 (n, e)。只做最小 ASN.1 解析，避免引入完整 RSA 依赖。
fn rsa_public_numbers() -> (BigUint, BigUint) {
    let body: String = PUBLIC_KEY_PEM
        .lines()
        .filter(|l| !l.starts_with("-----"))
        .collect();
    let der = B64.decode(body.trim()).expect("pem base64");

    fn read_tlv<'a>(data: &'a [u8], pos: &mut usize) -> (u8, &'a [u8]) {
        let tag = data[*pos];
        *pos += 1;
        let mut len = data[*pos] as usize;
        *pos += 1;
        if len & 0x80 != 0 {
            let n = len & 0x7f;
            len = 0;
            for _ in 0..n {
                len = (len << 8) | data[*pos] as usize;
                *pos += 1;
            }
        }
        let value = &data[*pos..*pos + len];
        *pos += len;
        (tag, value)
    }

    let mut pos = 0;
    let (_, spki) = read_tlv(&der, &mut pos); // SubjectPublicKeyInfo
    let mut inner = 0;
    let (_, _alg) = read_tlv(spki, &mut inner); // AlgorithmIdentifier
    let (_, bitstring) = read_tlv(spki, &mut inner); // BIT STRING
    let key_der = &bitstring[1..]; // 去掉 unused-bits 字节

    let mut kpos = 0;
    let (_, seq) = read_tlv(key_der, &mut kpos);
    let mut spos = 0;
    let (_, n_bytes) = read_tlv(seq, &mut spos);
    let (_, e_bytes) = read_tlv(seq, &mut spos);
    (
        BigUint::from_bytes_be(n_bytes),
        BigUint::from_bytes_be(e_bytes),
    )
}

/// 裸 RSA（NoPadding）加密，输出 128 字节的大写 Hex —— 对应 forge 的 `encrypt(str, 'NONE')`。
pub fn rsa_encrypt_hex(message: &str) -> String {
    let (n, e) = rsa_public_numbers();
    let k = 128usize;
    let bytes = message.as_bytes();
    let mut block = vec![0u8; k.saturating_sub(bytes.len())];
    block.extend_from_slice(bytes);
    let m = BigUint::from_bytes_be(&block);
    let c = m.modpow(&e, &n);
    let hex = c.to_str_radix(16);
    format!("{:0>width$}", hex, width = k * 2)
}

/// weapi：(params, encSecKey)
pub fn weapi(json: &str) -> (String, String) {
    let secret: String = {
        let mut rng = rand::thread_rng();
        (0..16)
            .map(|_| BASE62[rng.gen_range(0..BASE62.len())] as char)
            .collect()
    };
    let once = aes_cbc_base64(json, PRESET_KEY, IV);
    let params = aes_cbc_base64(&once, secret.as_bytes(), IV);
    let reversed: String = secret.chars().rev().collect();
    (params, rsa_encrypt_hex(&reversed))
}

/// eapi：`params`（Hex）
pub fn eapi(uri: &str, json: &str) -> String {
    let message = format!("nobody{}use{}md5forencrypt", uri, json);
    let digest = format!("{:x}", Md5::digest(message.as_bytes()));
    let data = format!("{}{}{}{}{}", uri, SEPARATOR, json, SEPARATOR, digest);
    aes_ecb_hex(&data, EAPI_KEY)
}

/// linuxapi：`eparams`（Hex）
pub fn linuxapi(json: &str) -> String {
    aes_ecb_hex(json, LINUX_KEY)
}

/// 解密 `e_r=true` 的响应体（Hex 编码的 AES-ECB）。
pub fn decrypt_eapi_response(cipher_hex: &str) -> Option<Vec<u8>> {
    let raw = hex_decode_loose(cipher_hex)?;
    aes_ecb_decrypt(EAPI_KEY, &raw)
}

/// 解密 eapi 请求密文，主要给测试和调试用。
#[allow(dead_code)]
pub fn decrypt_eapi_params(params_hex: &str) -> Option<String> {
    let raw = hex_decode_loose(params_hex)?;
    let plain = aes_ecb_decrypt(EAPI_KEY, &raw)?;
    String::from_utf8(plain).ok()
}

pub fn md5_hex(text: &str) -> String {
    format!("{:x}", Md5::digest(text.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    // 以下向量由上游 util/crypto.js 在 Node 22 下生成，用于保证算法逐字节一致。
    const TEXT: &str = r#"{"s":"周杰伦","type":1,"limit":"30"}"#;

    #[test]
    fn weapi_matches_node() {
        let once = aes_cbc_base64(TEXT, PRESET_KEY, IV);
        let params = aes_cbc_base64(&once, b"0123456789abcdef", IV);
        assert_eq!(
            params,
            "DxVOVqI5w4fJyAFk0z/oxO9nOWgFu1HsnlZgdXIUunfgBZ1PpQ8SRFbPHAtaRMmjgSbA0Id6zVlEEXrUdVzBG2deQAaQERI5lw/6J2TLs8Q="
        );
    }

    #[test]
    fn rsa_matches_node() {
        assert_eq!(
            rsa_encrypt_hex("fedcba9876543210"),
            "35701388baf89fed412e11269b9c76625d095ecaf17f03fa018abe19ea2d38b949debf242ee39a71ca1f6cda71b1b86a45aa909ee27f7e78e267d34e732f0de948206c3340a788d0003372183e2f753c1f78b66ac23d134ac1fc9b993156520ea826b8aa89a962d4491b4b8d7e08738e1da9b07aa39bf4a7ef0b1c210728cd52"
        );
        assert_eq!(rsa_encrypt_hex("fedcba9876543210").len(), 256);
    }

    #[test]
    fn eapi_matches_node() {
        assert_eq!(
            eapi("/api/search/get", TEXT),
            "1AF0E93B0E3EA03CE4E7F1B6AD7BD32BC198D7B70109AB343E0FC0C4A8F27C961571CE0B0B83772535D0B42745D985CDAF0A407A3626930CA79B98CF509C7482BF8BF25CDB2F4DDECAB3298C4EC04E93F4BB06238D5818044C7395AC6661876197554AB7CFC210979016412E8C9D8EA96AA3B102FBE7296AB0DB9EA5C46AD12B"
        );
    }

    #[test]
    fn eapi_roundtrip() {
        let plain = decrypt_eapi_params(&eapi("/api/test", r#"{"a":1}"#)).unwrap();
        assert!(plain.starts_with("/api/test-36cd479b6b5-{\"a\":1}-36cd479b6b5-"));
    }

    #[test]
    fn linuxapi_matches_node() {
        let json = r#"{"method":"POST","url":"https://music.163.com/api/test","params":{"a":1}}"#;
        assert_eq!(
            linuxapi(json),
            "A0D9583F4C5FF68DE851D2893A49DE98FAFB24399F27B4F7E74C64B6FC49A965CFA972FA5EA3D6247CD6247C8198CB870BA9CD10AFCB560B2CA37358E4B3EE0F8F1B045745B7102760E8CAE4EB9B3C8B"
        );
    }

    #[test]
    fn response_decrypt_matches_node() {
        let cipher = "DCC52B3013E9B66C038F8E027E580ECE44433064DBF9E480F0B9CB5BDABEA4C1";
        let plain = decrypt_eapi_response(cipher).unwrap();
        assert_eq!(
            String::from_utf8(plain).unwrap(),
            r#"{"code":200,"data":"ok"}"#
        );
    }
}