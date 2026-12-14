//! files.rs and sodium's secretstream against libsodium (`fixtures/files.fixture.json`, written by
//! `packages/core/src/rust-files-fixtures.test.ts`): the same bytes from the same key and header,
//! and the same errors for changed files.
#![cfg(test)]

use ensydo_kernel::encoding::{from_base64, to_hex};
use ensydo_kernel::files::{FILE_CHUNK, FileError, decrypt_file, encrypt_file, encrypted_size};
use ensydo_kernel::random::Random;
use ensydo_kernel::sodium::SodiumError;
use ensydo_kernel::sodium::secretstream::{self, ABYTES, TAG_FINAL, TAG_MESSAGE, TAG_PUSH};
use serde_json::Value;
use sha2::{Digest, Sha256};

fn fixtures() -> Value {
    serde_json::from_str(include_str!("../fixtures/files.fixture.json")).unwrap()
}

fn b64(v: &Value) -> Vec<u8> {
    from_base64(v.as_str().unwrap()).unwrap()
}

/// `bytes(n)` of the TS test.
fn bytes(n: usize, seed: usize) -> Vec<u8> {
    (0..n)
        .map(|i| u8::try_from((i * 31 + seed) % 256).unwrap())
        .collect()
}

/// Hands out the given bytes, in order.
struct Given(Vec<u8>);
impl Random for Given {
    fn fill(&mut self, dest: &mut [u8]) {
        let rest = self.0.split_off(dest.len());
        dest.copy_from_slice(&self.0);
        self.0 = rest;
    }
}

#[test]
fn pushes_what_libsodium_pushes_and_pulls_it() {
    let f = fixtures();
    for stream in f["streams"].as_array().unwrap() {
        let key = b64(&stream["key"]);
        let header = b64(&stream["header"]);
        let (mut push, drawn) = secretstream::init_push(&key, &mut Given(header.clone())).unwrap();
        assert_eq!(drawn.to_vec(), header);
        let mut pull = secretstream::init_pull(&header, &key).unwrap();
        for m in stream["messages"].as_array().unwrap() {
            let message = b64(&m["m"]);
            let ad = (!m["ad"].is_null()).then(|| b64(&m["ad"]));
            let tag = u8::try_from(m["tag"].as_u64().unwrap()).unwrap();
            let c = push.push(&message, ad.as_deref(), tag);
            assert_eq!(c, b64(&m["c"]));
            // A changed byte doesn't open, and leaves the state as it was.
            let mut changed = c.clone();
            *changed.last_mut().unwrap() ^= 1;
            assert_eq!(
                pull.pull(&changed, ad.as_deref()).unwrap_err(),
                SodiumError::Decrypt
            );
            assert_eq!(pull.pull(&c, ad.as_deref()).unwrap(), (message, tag));
        }
    }
}

#[test]
fn makes_the_files_files_ts_makes() {
    let f = fixtures();
    assert_eq!(f["chunk"].as_u64().unwrap(), FILE_CHUNK as u64);
    for case in f["files"].as_array().unwrap() {
        let size = usize::try_from(case["size"].as_u64().unwrap()).unwrap();
        let plain = bytes(size, 7);
        let mut drawn = b64(&case["key"]);
        drawn.extend(b64(&case["header"]));
        let made = encrypt_file(&plain, &mut Given(drawn)).unwrap();
        assert_eq!(made.key, case["key"].as_str().unwrap());
        let js = |n: usize| f64::from(u32::try_from(n).unwrap());
        assert_eq!(js(made.data.len()), encrypted_size(js(size)));
        match case.get("data") {
            Some(data) => assert_eq!(made.data, b64(data), "size {size}"),
            None => assert_eq!(
                to_hex(&Sha256::digest(&made.data)),
                case["sha256"].as_str().unwrap(),
                "size {size}"
            ),
        }
        assert_eq!(decrypt_file(&made.data, &made.key).unwrap(), plain);
    }
}

#[test]
fn refuses_changed_files_as_files_ts_does() {
    let f = fixtures();
    let files = f["files"].as_array().unwrap();
    for b in f["broken"].as_array().unwrap() {
        let case = &files[usize::try_from(b["file"].as_u64().unwrap()).unwrap()];
        let size = usize::try_from(case["size"].as_u64().unwrap()).unwrap();
        let mut drawn = b64(&case["key"]);
        drawn.extend(b64(&case["header"]));
        let made = encrypt_file(&bytes(size, 7), &mut Given(drawn)).unwrap();
        let (mut data, mut key) = (made.data, made.key);
        let change = &b["change"];
        if let Some(at) = change.get("flip") {
            data[usize::try_from(at.as_u64().unwrap()).unwrap()] ^= 1;
        } else if let Some(n) = change.get("cut") {
            data.truncate(usize::try_from(n.as_u64().unwrap()).unwrap());
        } else if let Some(n) = change.get("append") {
            data.resize(
                data.len() + usize::try_from(n.as_u64().unwrap()).unwrap(),
                0xaa,
            );
        } else if let Some(k) = change.get("key").or_else(|| change.get("keyBase64")) {
            key = k.as_str().unwrap().to_owned();
        }
        let err = decrypt_file(&data, &key).unwrap_err();
        assert_eq!(err.to_string(), b["error"].as_str().unwrap(), "{change}");
    }
}

#[test]
fn edges_the_fixtures_dont_reach() {
    let key = [7u8; 32];
    // A chunk shorter than a tag, and a key of the wrong length.
    let mut state = secretstream::init_pull(&[1; 24], &key).unwrap();
    assert_eq!(
        state.pull(&[0; ABYTES - 1], None).unwrap_err(),
        SodiumError::TooShort
    );
    assert_eq!(state.pull(&[], None).unwrap_err(), SodiumError::TooShort);
    assert!(secretstream::init_pull(&[1; 23], &key).is_err());
    assert!(secretstream::init_push(&key[..31], &mut Given(vec![0; 24])).is_err());
    // A last chunk not tagged final is incomplete; tagged PUSH (not FINAL) too.
    let key64 = ensydo_kernel::encoding::to_base64(&key);
    for (tag, want) in [
        (TAG_MESSAGE, Err(FileError::Incomplete)),
        (TAG_PUSH, Err(FileError::Incomplete)),
        (TAG_FINAL, Ok(vec![1, 2, 3])),
    ] {
        let (mut push, header) = secretstream::init_push(&key, &mut Given(vec![3; 24])).unwrap();
        let mut data = header.to_vec();
        data.extend(push.push(&[1, 2, 3], None, tag));
        assert_eq!(decrypt_file(&data, &key64), want);
    }
    // Not base64.
    let data = [0u8; 41];
    assert!(matches!(
        decrypt_file(&data, "not base64!"),
        Err(FileError::Base64(_))
    ));
    // Sizes as encryptedSize gives them.
    assert_eq!(encrypted_size(0.0), 41.0);
    assert_eq!(encrypted_size(65_536.0), 24.0 + 65_536.0 + 17.0);
    assert_eq!(encrypted_size(65_537.0), 24.0 + 65_537.0 + 34.0);
}
