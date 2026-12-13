//! Ensydo's crypto (docs/crypto-details.md, packages/core/src/keys.ts, record-crypto.ts), byte for
//! byte: libsodium's crypto_kdf / generichash (BLAKE2b), Argon2id login keys, XChaCha20-Poly1305
//! seals and format-3 records (raw deflate with a preset dictionary, then AEAD).

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use blake2b_simd::Params;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use unicode_normalization::UnicodeNormalization;

pub const RECORD_FORMAT: u8 = 3;
const NONCE: usize = 24;
const MAX_PAYLOAD_BYTES: u64 = 512 * 1024;
pub const RECORD_DICTIONARY: &[u8] = include_bytes!("record-dictionary.bin");

#[derive(Debug, thiserror::Error)]
pub enum CryptoError {
    #[error("wrong key or damaged data")]
    Decrypt,
    #[error("unknown record format")]
    Format,
    #[error("bad data: {0}")]
    Bad(String),
}

pub fn b64(b: &[u8]) -> String {
    B64.encode(b)
}

pub fn unb64(s: &str) -> Result<Vec<u8>, CryptoError> {
    B64.decode(s).map_err(|e| CryptoError::Bad(e.to_string()))
}

pub fn random<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    getrandom::getrandom(&mut b).expect("system randomness");
    b
}

/// libsodium crypto_kdf_derive_from_key: BLAKE2b keyed with the parent key, salt = LE64(id) ‖ 0^8,
/// personal = context (8 bytes) ‖ 0^8, empty message.
pub fn kdf(len: usize, id: u64, context: &str, key: &[u8]) -> Vec<u8> {
    assert_eq!(context.len(), 8);
    let mut salt = [0u8; 16];
    salt[..8].copy_from_slice(&id.to_le_bytes());
    let mut personal = [0u8; 16];
    personal[..8].copy_from_slice(context.as_bytes());
    Params::new()
        .hash_length(len)
        .key(key)
        .salt(&salt)
        .personal(&personal)
        .hash(&[])
        .as_bytes()
        .to_vec()
}

/// libsodium crypto_generichash: BLAKE2b, keyed or not.
pub fn generichash(len: usize, msg: &[u8], key: Option<&[u8]>) -> Vec<u8> {
    let mut p = Params::new();
    p.hash_length(len);
    if let Some(k) = key {
        p.key(k);
    }
    p.hash(msg).as_bytes().to_vec()
}

pub struct LoginKeys {
    /// Sent to the server as the password.
    pub auth_key: String,
    /// Opens the key blob's login slot; never leaves the device.
    pub wrap_key: Vec<u8>,
}

/// keys.ts loginKeysWith with the "ensydo" labels; `opslimit`/`memlimit` from the server (LOGIN_KDF
/// = 3 / 64 MiB).
pub fn login_keys(email: &str, password: &str, opslimit: u32, memlimit: u32) -> Result<LoginKeys, CryptoError> {
    let mut salt_in = b"ensydo login salt\0".to_vec();
    salt_in.extend_from_slice(email.trim().to_lowercase().as_bytes());
    let salt = generichash(16, &salt_in, None);
    let pw: String = password.nfkc().collect();
    let params = argon2::Params::new(memlimit / 1024, opslimit, 1, Some(32))
        .map_err(|e| CryptoError::Bad(e.to_string()))?;
    let argon = argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params);
    let mut stretched = [0u8; 32];
    argon
        .hash_password_into(pw.as_bytes(), &salt, &mut stretched)
        .map_err(|e| CryptoError::Bad(e.to_string()))?;
    let auth = kdf(32, 1, "ensyauth", &stretched);
    let wrap_key = kdf(32, 2, "ensywrap", &stretched);
    Ok(LoginKeys { auth_key: b64(&auth), wrap_key })
}

/// keys.ts seal: random nonce, XChaCha20-Poly1305; (nonce, ciphertext‖tag).
pub fn seal(key: &[u8], plain: &[u8], aad: &[u8]) -> (Vec<u8>, Vec<u8>) {
    let nonce = random::<NONCE>();
    let ct = XChaCha20Poly1305::new(key.into())
        .encrypt(XNonce::from_slice(&nonce), Payload { msg: plain, aad })
        .expect("encrypt");
    (nonce.to_vec(), ct)
}

pub fn open(key: &[u8], nonce: &[u8], ct: &[u8], aad: &[u8]) -> Result<Vec<u8>, CryptoError> {
    if key.len() != 32 || nonce.len() != NONCE {
        return Err(CryptoError::Decrypt);
    }
    XChaCha20Poly1305::new(key.into())
        .decrypt(XNonce::from_slice(nonce), Payload { msg: ct, aad })
        .map_err(|_| CryptoError::Decrypt)
}

pub const AAD_LOGIN: &[u8] = b"ensydo key blob v2 login";
pub const AAD_RECOVERY: &[u8] = b"ensydo key blob v2 recovery";

/// keys.ts hashId: BLAKE2b-128 of `label\0input`, as a UUIDv8 with variant bits.
fn hash_id(key: Option<&[u8]>, label: &str, input: &str, variant: u8, keep: u8) -> String {
    let mut msg = label.as_bytes().to_vec();
    msg.push(0);
    msg.extend_from_slice(input.as_bytes());
    let mut b = generichash(16, &msg, key);
    b[6] = (b[6] & 0x0f) | 0x80;
    b[8] = (b[8] & keep) | variant;
    format_uuid(&b)
}

pub fn derived_id(label: &str, input: &str) -> String {
    hash_id(None, label, input, 0x80, 0x3f)
}

pub fn keyed_id(id_key: &[u8], label: &str, input: &str) -> String {
    hash_id(Some(id_key), label, input, 0xc0, 0x1f)
}

pub fn id_key(master: &[u8]) -> Vec<u8> {
    kdf(32, 1, "ensyrcid", master)
}

pub fn key_record_id(id_key: &[u8], space_id: &str, version: u32) -> String {
    keyed_id(id_key, "ensydo key record", &format!("{space_id}:{version}"))
}

pub fn owner_record_id(id_key: &[u8], list_id: &str) -> String {
    keyed_id(id_key, "ensydo owner record", list_id)
}

pub fn settings_record_id(id_key: &[u8]) -> String {
    keyed_id(id_key, "ensydo settings record", "")
}

pub fn list_id_key(id_key: &[u8], list_id: &str) -> Vec<u8> {
    generichash(32, format!("ensydo list id key\0{list_id}").as_bytes(), Some(id_key))
}

pub fn format_uuid(b: &[u8]) -> String {
    let h = hex(b);
    format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..32])
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// ids.ts newId: a random UUIDv4.
pub fn new_id() -> String {
    let mut b = random::<16>();
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    format_uuid(&b)
}

/// ids.ts newDeviceId: 8 random bytes mod 36^10, base 36, 10 digits.
pub fn new_device_id() -> String {
    let n = u64::from_le_bytes(random::<8>()) % 36u64.pow(10);
    let s = radix36(n);
    format!("{s:0>10}")
}

pub fn radix36(mut n: u64) -> String {
    const D: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if n == 0 {
        return "0".into();
    }
    let mut out = Vec::new();
    while n > 0 {
        out.push(D[(n % 36) as usize]);
        n /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap()
}

pub fn record_aad(space_id: &str, id: &str, key_id: &str) -> Vec<u8> {
    let mut a = vec![RECORD_FORMAT];
    a.extend_from_slice(space_id.as_bytes());
    a.push(0);
    a.extend_from_slice(id.as_bytes());
    a.push(0);
    a.extend_from_slice(key_id.as_bytes());
    a
}

/// record-crypto.ts encryptJson: raw deflate (level 6, preset dictionary), then
/// 0x03 ‖ nonce ‖ XChaCha20-Poly1305(…, aad).
pub fn encrypt_record(space_id: &str, id: &str, key_id: &str, key: &[u8], json: &str) -> Vec<u8> {
    let mut c = flate2::Compress::new(flate2::Compression::new(6), false);
    c.set_dictionary(RECORD_DICTIONARY).expect("dictionary");
    let mut deflated = Vec::with_capacity(json.len() / 2 + 64);
    loop {
        let before = c.total_in() as usize;
        let status = c
            .compress_vec(&json.as_bytes()[before..], &mut deflated, flate2::FlushCompress::Finish)
            .expect("deflate");
        if status == flate2::Status::StreamEnd {
            break;
        }
        deflated.reserve(deflated.capacity().max(256));
    }
    let (nonce, ct) = seal(key, &deflated, &record_aad(space_id, id, key_id));
    let mut out = Vec::with_capacity(1 + NONCE + ct.len());
    out.push(RECORD_FORMAT);
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&ct);
    out
}

pub fn decrypt_record(space_id: &str, id: &str, key_id: &str, key: &[u8], data: &[u8]) -> Result<String, CryptoError> {
    if data.len() < 1 + NONCE || data[0] != RECORD_FORMAT {
        return Err(CryptoError::Format);
    }
    let plain = open(key, &data[1..1 + NONCE], &data[1 + NONCE..], &record_aad(space_id, id, key_id))?;
    let mut d = flate2::Decompress::new(false);
    d.set_dictionary(RECORD_DICTIONARY).map_err(|e| CryptoError::Bad(e.to_string()))?;
    let mut json: Vec<u8> = Vec::with_capacity(plain.len() * 4 + 64);
    loop {
        let before = d.total_in() as usize;
        let status = d
            .decompress_vec(&plain[before..], &mut json, flate2::FlushDecompress::Finish)
            .map_err(|e| CryptoError::Bad(e.to_string()))?;
        if status == flate2::Status::StreamEnd {
            break;
        }
        if json.len() as u64 > MAX_PAYLOAD_BYTES {
            break;
        }
        if json.len() == json.capacity() {
            json.reserve(json.capacity());
        } else if d.total_in() as usize >= plain.len() {
            return Err(CryptoError::Bad("truncated record".into()));
        }
    }
    if json.len() as u64 > MAX_PAYLOAD_BYTES {
        return Err(CryptoError::Bad("record too large".into()));
    }
    String::from_utf8(json).map_err(|_| CryptoError::Bad("not utf-8".into()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn vectors() -> Value {
        serde_json::from_str(include_str!("../tests/vectors.fixture.json")).unwrap()
    }
    fn s<'a>(v: &'a Value, k: &str) -> &'a str {
        v[k].as_str().unwrap()
    }

    #[test]
    fn login_keys_match_ts() {
        let v = vectors();
        let k = login_keys(s(&v, "email"), s(&v, "password"), 3, 64 * 1024 * 1024).unwrap();
        assert_eq!(k.auth_key, s(&v, "authKey"));
        assert_eq!(b64(&k.wrap_key), s(&v, "wrapKey"));
        let slot = &v["loginSlot"];
        let mk = open(&k.wrap_key, &unb64(s(slot, "nonce")).unwrap(), &unb64(s(slot, "ciphertext")).unwrap(), AAD_LOGIN).unwrap();
        assert_eq!(b64(&mk), s(&v, "mk"));
    }

    #[test]
    fn derived_ids_match_ts() {
        let v = vectors();
        let mk = unb64(s(&v, "mk")).unwrap();
        let idk = id_key(&mk);
        assert_eq!(b64(&idk), s(&v, "idKey"));
        let list = s(&v, "listId");
        assert_eq!(key_record_id(&idk, list, 1), s(&v, "keyRecordId"));
        assert_eq!(owner_record_id(&idk, list), s(&v, "ownerRecordId"));
        assert_eq!(settings_record_id(&idk), s(&v, "settingsRecordId"));
        assert_eq!(derived_id("ensydo test", "x"), s(&v, "derivedId"));
        assert_eq!(b64(&list_id_key(&idk, list)), s(&v, "listIdKey"));
    }

    #[test]
    fn records_round_trip_with_ts() {
        let v = vectors();
        let r = &v["record"];
        let key = unb64(s(&v, "listKey")).unwrap();
        let (sp, id, kid) = (s(r, "spaceId"), s(r, "id"), s(r, "keyId"));
        assert_eq!(b64(&record_aad(sp, id, kid)), s(r, "aad"));
        // Written by the TS code, read here.
        let json = decrypt_record(sp, id, kid, &key, &unb64(s(r, "ciphertext")).unwrap()).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&json).unwrap(), r["payload"]);
        // Written here, read here (the TS side reads it in the end-to-end run).
        let ct = encrypt_record(sp, id, kid, &key, &json);
        assert_eq!(decrypt_record(sp, id, kid, &key, &ct).unwrap(), json);
        assert!(decrypt_record(sp, id, "other:1", &key, &ct).is_err());
    }

    #[test]
    fn ids_have_their_shape() {
        let id = new_id();
        assert_eq!(id.len(), 36);
        assert_eq!(&id[14..15], "4");
        assert_eq!(new_device_id().len(), 10);
    }
}
