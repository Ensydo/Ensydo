//! record_crypto.rs against records record-crypto.ts encrypted (`fixtures/records.fixture.json`,
//! written by `packages/kernel/test/rust-record-fixtures.test.ts`).
#![cfg(test)]

use ensydo_kernel::encoding::{from_base64, to_hex};
use ensydo_kernel::js::stringify;
use ensydo_kernel::random::Random;
use ensydo_kernel::record_crypto::{
    self, DecryptionError, RECORD_DICTIONARY, RECORD_FORMAT_VERSION, RecordAddress,
};
use serde_json::Value;

fn fixtures() -> Value {
    serde_json::from_str(include_str!("../fixtures/records.fixture.json")).unwrap()
}

fn address(v: &Value) -> RecordAddress<'_> {
    RecordAddress {
        space_id: v["spaceId"].as_str().unwrap(),
        id: v["id"].as_str().unwrap(),
        key_id: v["keyId"].as_str().unwrap(),
    }
}

struct Counter(u8);
impl Random for Counter {
    fn fill(&mut self, dest: &mut [u8]) {
        for b in dest {
            self.0 = self.0.wrapping_add(1);
            *b = self.0;
        }
    }
}

/// What a record decrypts to, as the fixture writes it.
fn decrypted(key: &[u8], c: &Value) -> Value {
    let at = c.get("open").unwrap_or(&c["address"]);
    let data = from_base64(c["data"].as_str().unwrap()).unwrap();
    match record_crypto::decrypt_json(&address(at), key, &data) {
        Err(e) => serde_json::json!({ "error": e.to_string() }),
        Ok(v) => {
            let json = stringify(&v);
            let units: Vec<u16> = json.encode_utf16().collect();
            if units.len() <= 200 {
                serde_json::json!({ "json": json })
            } else {
                let head = String::from_utf16(&units[..100]).unwrap();
                let tail = String::from_utf16(&units[units.len() - 100..]).unwrap();
                serde_json::json!({ "length": units.len(), "head": head, "tail": tail })
            }
        }
    }
}

#[test]
fn has_the_dictionary_ts_has() {
    let f = fixtures();
    assert_eq!(
        RECORD_DICTIONARY,
        f["dictionary"].as_str().unwrap().as_bytes()
    );
}

#[test]
fn builds_the_aad_ts_builds() {
    let f = fixtures();
    for c in f["aad"].as_array().unwrap() {
        let aad = record_crypto::record_aad(&address(&c["address"]), RECORD_FORMAT_VERSION);
        assert_eq!(to_hex(&aad), c["hex"].as_str().unwrap());
    }
}

#[test]
fn decrypts_what_ts_encrypted_to_the_same_json_or_error() {
    let f = fixtures();
    let key = from_base64(f["key"].as_str().unwrap()).unwrap();
    for c in f["records"].as_array().unwrap() {
        let mut want = c.as_object().unwrap().clone();
        for k in ["address", "data", "open"] {
            want.shift_remove(k);
        }
        assert_eq!(decrypted(&key, c), Value::Object(want), "{}", c["address"]);
    }
}

#[test]
fn what_rust_encrypts_decrypts_again() {
    let f = fixtures();
    let key = from_base64(f["key"].as_str().unwrap()).unwrap();
    let at = RecordAddress {
        space_id: "s",
        id: "r",
        key_id: "master",
    };
    let other = RecordAddress {
        space_id: "s",
        id: "r2",
        key_id: "master",
    };
    for c in f["records"].as_array().unwrap() {
        let data = from_base64(c["data"].as_str().unwrap()).unwrap();
        let Ok(value) = record_crypto::decrypt_json(&address(&c["address"]), &key, &data) else {
            continue;
        };
        let sealed = record_crypto::encrypt_json(&mut Counter(0), &at, &key, &value).unwrap();
        assert_eq!(sealed.first(), Some(&RECORD_FORMAT_VERSION));
        let back = record_crypto::decrypt_json(&at, &key, &sealed).unwrap();
        assert_eq!(stringify(&back), stringify(&value));
        assert_eq!(
            record_crypto::decrypt_json(&other, &key, &sealed),
            Err(DecryptionError::Decrypt)
        );
    }
}

#[test]
fn refuses_records_too_large_to_write() {
    let key = [9u8; 32];
    let at = RecordAddress {
        space_id: "s",
        id: "r",
        key_id: "master",
    };
    // Deflate shrinks this a lot; what counts is the JSON's size once unpacked.
    let big = Value::String("x".repeat(512 * 1024));
    let sealed = record_crypto::encrypt_json(&mut Counter(0), &at, &key, &big).unwrap();
    assert_eq!(
        record_crypto::decrypt_json(&at, &key, &sealed),
        Err(DecryptionError::TooLarge)
    );
}
