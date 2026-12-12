pub mod cookie;
pub mod crypto;
pub mod params;
pub mod request;
pub mod xeapi;

pub use params::Params;

use serde_json::Value;

/// 上游对部分响应做的字段改名：`avatarImgId_str` -> `avatarImgIdStr`
pub fn rename_key(value: &mut Value, from: &str, to: &str) {
    match value {
        Value::Object(map) => {
            if map.contains_key(from) {
                if let Some(v) = map.remove(from) {
                    map.insert(to.to_string(), v);
                }
            }
            for (_, v) in map.iter_mut() {
                rename_key(v, from, to);
            }
        }
        Value::Array(items) => {
            for item in items {
                rename_key(item, from, to);
            }
        }
        _ => {}
    }
}

pub fn fix_avatar_img_id_str(mut value: Value) -> Value {
    rename_key(&mut value, "avatarImgId_str", "avatarImgIdStr");
    value
}