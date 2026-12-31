//! files.rs and sodium's secretstream against libsodium (`fixtures/files.fixture.json`, written by
//! `packages/kernel/test/rust-files-fixtures.test.ts`): the same bytes from the same key and header,
//! and the same errors for changed files.
#![cfg(test)]

use ensydo_kernel::encoding::{from_base64, to_hex};
use ensydo_kernel::files::{
    FILE_CHUNK, FileError, FileOpener, FileSealer, SEALED_HEAD, check_sealed, decrypt_file,
    encrypt_file, encrypted_size,
};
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

/// A random stream that repeats, to draw the same key and header twice.
struct Stream(u8);
impl Random for Stream {
    fn fill(&mut self, dest: &mut [u8]) {
        for b in dest {
            self.0 = self.0.wrapping_mul(167).wrapping_add(13);
            *b = self.0;
        }
    }
}

/// `data` sealed by a [`FileSealer`], fed in pieces of the given (uneven) sizes, held back the
/// way a shell does: whole chunks first, the tail with `last`.
fn sealed_in_pieces(data: &[u8], pieces: &[usize]) -> (String, Vec<u8>) {
    let (mut sealer, key, header) = FileSealer::new(&mut Stream(1)).unwrap();
    let mut out = header;
    let mut held: Vec<u8> = Vec::new();
    let mut rest = data;
    for n in pieces.iter().cycle() {
        let (piece, tail) = rest.split_at((*n).min(rest.len()));
        rest = tail;
        held.extend_from_slice(piece);
        if rest.is_empty() {
            break;
        }
        let whole = held.len() / FILE_CHUNK * FILE_CHUNK;
        // Keep the last chunk until the end is known.
        let take = if whole == held.len() {
            whole.saturating_sub(FILE_CHUNK)
        } else {
            whole
        };
        let head: Vec<u8> = held.drain(..take).collect();
        out.extend(sealer.push(&head, false).unwrap());
    }
    out.extend(sealer.push(&held, true).unwrap());
    (key.to_string(), out)
}

const SIZES: [usize; 8] = [
    0,
    1,
    65_535,
    65_536,
    65_537,
    3 * 65_536,
    1 << 20,
    (1 << 20) + 5,
];

#[test]
fn a_sealer_makes_what_encrypt_file_makes() {
    for size in SIZES {
        let plain = bytes(size, 3);
        let whole = encrypt_file(&plain, &mut Stream(1)).unwrap();
        for pieces in [
            vec![size.max(1)],
            vec![1000, 70_000, 5],
            vec![65_536],
            vec![100_000, 3],
        ] {
            let (key, data) = sealed_in_pieces(&plain, &pieces);
            assert_eq!(key, whole.key, "size {size}");
            assert!(data == whole.data, "size {size} pieces {pieces:?}");
        }
        assert_eq!(decrypt_file(&whole.data, &whole.key).unwrap(), plain);
    }
}

#[test]
fn an_opener_opens_what_encrypt_file_made_in_uneven_runs_of_chunks() {
    for size in SIZES {
        let plain = bytes(size, 9);
        let made = encrypt_file(&plain, &mut Stream(5)).unwrap();
        let (header, body) = made.data.split_at(24);
        for run in [1, 2, 16] {
            let mut opener = FileOpener::new(&made.key, header).unwrap();
            let mut out = Vec::new();
            for part in body.chunks(run * (FILE_CHUNK + 17)) {
                out.extend(opener.pull(part).unwrap());
            }
            opener.finish().unwrap();
            assert!(out == plain, "size {size} run {run}");
        }
    }
}

#[test]
fn an_opener_refuses_what_decrypt_file_refuses() {
    let plain = bytes(3 * FILE_CHUNK + 10, 1);
    let made = encrypt_file(&plain, &mut Stream(2)).unwrap();
    let (header, body) = made.data.split_at(24);
    let open = |body: &[u8], key: &str| -> Result<Vec<u8>, FileError> {
        let mut opener = FileOpener::new(key, header)?;
        let out = opener.pull(body)?;
        opener.finish()?;
        Ok(out)
    };
    assert_eq!(open(body, &made.key).unwrap(), plain);
    // Cut off after a whole chunk, and after part of one.
    assert_eq!(
        open(&body[..FILE_CHUNK + 17], &made.key),
        Err(FileError::Incomplete)
    );
    assert_eq!(
        open(&body[..FILE_CHUNK + 40], &made.key),
        Err(FileError::Undecryptable)
    );
    assert_eq!(
        open(&body[..FILE_CHUNK + 17 + 5], &made.key),
        Err(FileError::TooShort)
    );
    // Data after the end.
    let mut more = body.to_vec();
    more.extend([0xaa; 40]);
    let mut opener = FileOpener::new(&made.key, header).unwrap();
    opener.pull(body).unwrap();
    assert_eq!(
        opener.pull(&more[body.len()..]),
        Err(FileError::DataAfterEnd)
    );
    // A flipped byte, in the first and the last chunk.
    for at in [10, body.len() - 3] {
        let mut flipped = body.to_vec();
        flipped[at] ^= 1;
        assert_eq!(open(&flipped, &made.key), Err(FileError::Undecryptable));
    }
    // Another key, a key that isn't one, a header of the wrong length.
    let other = encrypt_file(&[], &mut Stream(9)).unwrap().key;
    assert_eq!(open(body, &other), Err(FileError::Undecryptable));
    assert!(matches!(
        FileOpener::new("not base64!", header),
        Err(FileError::Base64(_))
    ));
    assert_eq!(
        FileOpener::new(&made.key, &header[..23]).err(),
        Some(FileError::KeyLength)
    );
}

#[test]
fn a_sealer_refuses_a_misuse() {
    let (mut sealer, _, _) = FileSealer::new(&mut Stream(1)).unwrap();
    // A part that isn't whole chunks must be the last.
    assert!(sealer.push(&[1, 2, 3], false).is_err());
    assert!(sealer.push(&[], false).unwrap().is_empty());
    assert_eq!(sealer.push(&[], true).unwrap().len(), 17);
    // Nothing after the final chunk.
    assert!(sealer.push(&[], true).is_err());
    assert!(sealer.push(&[1], false).is_err());
}

/// Draws bytes that differ from one call to the next, so two files get two keys.
struct Counting(u8);
impl Random for Counting {
    fn fill(&mut self, dest: &mut [u8]) {
        for b in dest {
            self.0 = self.0.wrapping_add(7);
            *b = self.0;
        }
    }
}

#[test]
fn a_file_sealed_elsewhere_goes_up_only_with_its_own_key_and_size() {
    let mut random = Counting(1);
    let check = |data: &[u8], key: &str, size: usize| {
        let head = &data[..data.len().min(SEALED_HEAD)];
        check_sealed(head, data.len() as u64, key, size as u64)
    };
    for size in [
        0,
        1,
        FILE_CHUNK - 1,
        FILE_CHUNK,
        FILE_CHUNK + 1,
        2 * FILE_CHUNK,
        3 * FILE_CHUNK + 5,
    ] {
        let plain = bytes(size, 3);
        let a = encrypt_file(&plain, &mut random).unwrap();
        let b = encrypt_file(&plain, &mut random).unwrap();
        assert_eq!(check(&a.data, &a.key, size), Ok(()), "{size}");
        // Another file's key, another size, a cut-off file, a key that isn't one.
        let refused = Err(FileError::Mismatch);
        assert_eq!(check(&a.data, &b.key, size), refused, "{size}");
        assert_eq!(check(&a.data, &a.key, size + 1), refused, "{size}");
        assert_eq!(
            check(&a.data[..a.data.len() - 1], &a.key, size),
            refused,
            "{size}"
        );
        assert_eq!(check(&a.data, "", size), refused, "{size}");
        assert_eq!(
            check(&a.data, a.key.get(..20).unwrap(), size),
            refused,
            "{size}"
        );
        // Plaintext, also as long as the ciphertext would be.
        assert_eq!(check(&plain, &a.key, size), refused, "{size}");
        assert_eq!(check(&bytes(a.data.len(), 3), &a.key, size), refused);
        // Less of the file than it says.
        assert_eq!(
            check_sealed(&a.data[..10], a.data.len() as u64, &a.key, size as u64),
            refused
        );
    }
    // As long as two chunks, but the first says it's the last.
    let one = encrypt_file(&bytes(FILE_CHUNK, 3), &mut random).unwrap();
    let mut longer = one.data.clone();
    longer.extend_from_slice(&bytes(ABYTES + 1, 3));
    assert_eq!(
        check(&longer, &one.key, FILE_CHUNK + 1),
        Err(FileError::Mismatch)
    );
}
