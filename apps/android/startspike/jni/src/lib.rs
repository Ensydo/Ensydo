//! The native start spike's JNI entry (MAUZHD3D): opens the sealed store, carries out one storage
//! request and closes it, in one call from Kotlin (`com.ensydo.startspike.Jni.read`). The same
//! work as `ensydo-core-uniffi`'s `SqliteStore.open` + `answer`, without JNA in between.

use ensydo_kernel::local_crypto::LocalKey;
use ensydo_types::parts::{from_parts, to_parts};
use jni::JNIEnv;
use jni::objects::{JByteArray, JClass, JString};
use jni::sys::jstring;
use zeroize::Zeroizing;

/// `Jni.read(path, key, seed, json)`: the answer's JSON, or `{"error": …}`.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_ensydo_startspike_Jni_read<'a>(
    mut env: JNIEnv<'a>,
    _class: JClass<'a>,
    path: JString<'a>,
    key: JString<'a>,
    seed: JByteArray<'a>,
    json: JString<'a>,
) -> jstring {
    let out = read(&mut env, &path, &key, &seed, &json).unwrap_or_else(|e| {
        format!("{{\"error\":{}}}", serde_json_string(&e))
    });
    env.new_string(out)
        .map(jni::objects::JString::into_raw)
        .unwrap_or(std::ptr::null_mut())
}

fn read(
    env: &mut JNIEnv<'_>,
    path: &JString<'_>,
    key: &JString<'_>,
    seed: &JByteArray<'_>,
    json: &JString<'_>,
) -> Result<String, String> {
    let path: String = env.get_string(path).map_err(|e| e.to_string())?.into();
    let key = Zeroizing::new(String::from(env.get_string(key).map_err(|e| e.to_string())?));
    let seed = Zeroizing::new(env.convert_byte_array(seed).map_err(|e| e.to_string())?);
    let json: String = env.get_string(json).map_err(|e| e.to_string())?.into();
    let key = LocalKey::from_stored(&key).map_err(|e| e.to_string())?;
    let seed = Zeroizing::new(
        <[u8; 32]>::try_from(seed.as_slice()).map_err(|_| "the seed isn't 32 bytes".to_owned())?,
    );
    let store = ensydo_store_sqlite::SqliteStore::open(&path, key, &seed).map_err(|e| e.0)?;
    let op = match from_parts(&json, &[]) {
        Ok(ensydo_core::Effect::Storage(op)) => op,
        Ok(_) => return Err("not a storage request".to_owned()),
        Err(e) => return Err(e.to_string()),
    };
    let answer = store.answer(op);
    to_parts(&answer).map(|(json, _)| json).map_err(|e| e.to_string())
}

fn serde_json_string(s: &str) -> String {
    let escaped: String = s.chars().filter(|c| *c != '"' && *c != '\\' && !c.is_control()).collect();
    format!("\"{escaped}\"")
}
