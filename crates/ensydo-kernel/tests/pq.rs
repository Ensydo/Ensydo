//! pq.rs and the libsodium calls it adds against what TS computes (`fixtures/pq.fixture.json`,
//! written by `packages/kernel/test/rust-pq-fixtures.test.ts`): X-Wing as @noble/post-quantum
//! computes it, and pq.ts's device links and share boxes sealed byte for byte from the same random
//! bytes. The behaviour `keys.test.ts` checks runs on the shim.

#![cfg(test)]

use ensydo_kernel::encoding::{to_base64, to_base64_url, to_hex};
use ensydo_kernel::keys::{self, KeyError};
use ensydo_kernel::pq::{self, Recipient};
use ensydo_kernel::random::Random;
use ensydo_kernel::sodium;
use serde_json::Value;

const FIXTURES: &str = include_str!("../fixtures/pq.fixture.json");

fn fixtures() -> Value {
    serde_json::from_str(FIXTURES).unwrap()
}

fn unhex(v: &Value) -> Vec<u8> {
    let s = v.as_str().unwrap().as_bytes();
    s.chunks(2)
        .map(|pair| u8::from_str_radix(std::str::from_utf8(pair).unwrap(), 16).unwrap())
        .collect()
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap()
}

/// Hands out the given byte strings in order; each draw must take exactly the next one.
struct Scripted(Vec<Vec<u8>>);
impl Random for Scripted {
    fn fill(&mut self, dest: &mut [u8]) {
        let next = self.0.remove(0);
        assert_eq!(next.len(), dest.len(), "unexpected draw");
        dest.copy_from_slice(&next);
    }
}

/// A seeded source (xorshift), for repeatable tests.
struct Seeded(u64);
impl Random for Seeded {
    fn fill(&mut self, dest: &mut [u8]) {
        for b in dest {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            *b = self.0.to_le_bytes()[0];
        }
    }
}

#[test]
fn xwing_keygen_matches_noble() {
    for case in fixtures()["xwing"]["keygen"].as_array().unwrap() {
        let pk = pq::kem_public_key(&unhex(&case["seed"])).unwrap();
        assert_eq!(to_hex(&pk), s(&case["publicKey"]));
    }
}

#[test]
fn xwing_encapsulate_and_decapsulate_match_noble() {
    for case in fixtures()["xwing"]["encapsulate"].as_array().unwrap() {
        let seed = unhex(&case["seed"]);
        let pk = pq::kem_public_key(&seed).unwrap();
        let rand: [u8; 64] = unhex(&case["rand"]).try_into().unwrap();
        let (ct, ss) = pq::kem_encapsulate(&pk, &rand).unwrap();
        assert_eq!(to_hex(&ct), s(&case["cipherText"]));
        assert_eq!(to_hex(ss.as_slice()), s(&case["sharedSecret"]));
        let back = pq::kem_decapsulate(&seed, &ct).unwrap();
        assert_eq!(to_hex(back.as_slice()), s(&case["sharedSecret"]));
    }
    let rejected = &fixtures()["xwing"]["decapsulateRejected"];
    let ss = pq::kem_decapsulate(&unhex(&rejected["seed"]), &unhex(&rejected["cipherText"]));
    assert_eq!(to_hex(ss.unwrap().as_slice()), s(&rejected["sharedSecret"]));
}

#[test]
fn xwing_refuses_what_noble_refuses() {
    let f = fixtures();
    for case in f["xwing"]["refusedEncapsulate"].as_array().unwrap() {
        let got = pq::kem_encapsulate(&unhex(&case["publicKey"]), &[5; 64]);
        assert_eq!(got.unwrap_err().to_string(), s(&case["error"]));
    }
    let case = &f["xwing"]["refusedDecapsulate"];
    let got = pq::kem_decapsulate(&unhex(&case["seed"]), &unhex(&case["cipherText"]));
    assert_eq!(got.unwrap_err().to_string(), s(&case["error"]));
}

#[test]
fn xwing_refuses_wrong_lengths() {
    // The fixture's own values, a byte short or long.
    let f = fixtures();
    let case = &f["xwing"]["encapsulate"][0];
    let (seed, rand, ct) = (
        unhex(&case["seed"]),
        unhex(&case["rand"]),
        unhex(&case["cipherText"]),
    );
    let pk = pq::kem_public_key(&seed).unwrap();
    let rand: [u8; 64] = rand.try_into().unwrap();
    let longer = |b: &[u8]| [b, &b[..1]].concat();
    assert!(pq::kem_public_key(&seed[1..]).is_err());
    assert!(pq::kem_encapsulate(&pk[1..], &rand).is_err());
    assert!(pq::kem_decapsulate(&seed, &ct[1..]).is_err());
    assert!(pq::kem_decapsulate(&longer(&seed), &ct).is_err());
}

#[test]
fn box_beforenm_and_scalarmult_base_match_libsodium() {
    let f = fixtures();
    for case in f["sodium"]["beforenm"].as_array().unwrap() {
        let key = sodium::box_beforenm(&unhex(&case["publicKey"]), &unhex(&case["secretKey"]));
        match case["key"].as_str() {
            Some(expected) => assert_eq!(to_hex(key.unwrap().as_slice()), expected),
            None => assert!(key.is_err(), "libsodium refuses {}", case["publicKey"]),
        }
    }
    for case in f["sodium"]["scalarmultBase"].as_array().unwrap() {
        let pk = sodium::scalarmult_base(&unhex(&case["secretKey"])).unwrap();
        assert_eq!(to_hex(&pk), s(&case["publicKey"]));
    }
    assert!(sodium::box_beforenm(&[9; 31], &[1; 32]).is_err());
    assert!(sodium::scalarmult_base(&[1; 33]).is_err());
}

#[test]
fn kem_identity_and_device_link_key_hash_match_ts() {
    let f = fixtures();
    let id = pq::derive_kem_identity(&unhex(&f["masterKey"])).unwrap();
    assert_eq!(id.public_key, s(&f["kemIdentity"]["kemPublicKey"]));
    assert_eq!(
        to_hex(id.secret_key.as_slice()),
        s(&f["kemIdentity"]["kemSecretKey"])
    );
    let link = &f["deviceLink"];
    let pk = pq::kem_public_key(&unhex(&link["seed"])).unwrap();
    assert_eq!(to_base64_url(&pk), s(&link["publicKey"]));
    assert_eq!(
        pq::device_link_key_hash(s(&link["publicKey"])).unwrap(),
        s(&link["keyHash"])
    );
    assert_eq!(
        pq::device_link_key_hash("not base64url!"),
        Err(KeyError::WrongDeviceLink)
    );
}

#[test]
fn device_links_seal_as_ts_and_open_what_it_sealed() {
    let f = fixtures();
    let mk = unhex(&f["masterKey"]);
    let link = &f["deviceLink"];
    let seed = unhex(&link["seed"]);
    let pk = s(&link["publicKey"]);
    for case in link["sealed"].as_array().unwrap() {
        let secret = case["secret"].as_str();
        let link_id = s(&case["linkId"]);
        let mut rng = Scripted(vec![unhex(&case["kemRand"]), unhex(&case["nonce"])]);
        let sealed = pq::seal_for_device(&mut rng, &mk, link_id, pk, None, secret).unwrap();
        assert_eq!(sealed, s(&case["sealed"]));
        let opened = pq::open_from_device(s(&case["sealed"]), link_id, pk, &seed, secret);
        assert_eq!(opened.unwrap().as_slice(), mk.as_slice());
        // Another link, or with/without the QR code's secret: it doesn't open.
        let wrong = pq::open_from_device(&sealed, "link-2", pk, &seed, secret);
        assert_eq!(wrong.unwrap_err(), KeyError::WrongDeviceLink);
        let other_secret = if secret.is_some() {
            None
        } else {
            Some("AAAAAAAAAAAAAAAAAAAAAA")
        };
        let wrong = pq::open_from_device(&sealed, link_id, pk, &seed, other_secret);
        assert_eq!(wrong.unwrap_err(), KeyError::WrongDeviceLink);
    }
}

#[test]
fn device_links_check_the_key_hash_and_secret() {
    let mut rng = Seeded(7);
    let key = pq::new_device_link_key(&mut rng).unwrap();
    let hash = pq::device_link_key_hash(&key.public_key).unwrap();
    assert_eq!(hash.len(), 43);
    let secret = pq::device_link_secret(&mut rng);
    assert_eq!(secret.len(), 22);
    let mk = [5u8; 32];
    let sealed = pq::seal_for_device(
        &mut rng,
        &mk,
        "l",
        &key.public_key,
        Some(&hash),
        Some(&secret),
    )
    .unwrap();
    let opened = pq::open_from_device(
        &sealed,
        "l",
        &key.public_key,
        key.secret_key.as_slice(),
        Some(&secret),
    );
    assert_eq!(opened.unwrap().as_slice(), mk);
    let other = pq::new_device_link_key(&mut rng).unwrap();
    for (pk, hash, secret) in [
        (key.public_key.as_str(), Some("x"), None),
        (other.public_key.as_str(), Some(hash.as_str()), None),
        ("AAAA", None, None),
        ("@", None, None),
        (key.public_key.as_str(), None, Some("AAAA")),
        (key.public_key.as_str(), None, Some("@@")),
    ] {
        let sealed = pq::seal_for_device(&mut rng, &mk, "l", pk, hash, secret);
        assert_eq!(sealed.unwrap_err(), KeyError::WrongDeviceLink);
    }
    for sealed in ["", "AAAA", "@", &to_base64(&[0; 1192])] {
        let opened = pq::open_from_device(
            sealed,
            "l",
            &key.public_key,
            key.secret_key.as_slice(),
            None,
        );
        assert_eq!(opened.unwrap_err(), KeyError::WrongDeviceLink);
    }
    let short = &key.secret_key[1..];
    let opened = pq::open_from_device(&sealed, "l", &key.public_key, short, Some(&secret));
    assert_eq!(opened.unwrap_err(), KeyError::WrongDeviceLink);
}

fn share_box_keys() -> (keys::Identity, keys::Identity, pq::KemKeyPair) {
    let f = fixtures();
    let sender = keys::derive_identity(&unhex(&f["shareBox"]["senderMasterKey"])).unwrap();
    let recipient = keys::derive_identity(&unhex(&f["masterKey"])).unwrap();
    let kem = pq::derive_kem_identity(&unhex(&f["masterKey"])).unwrap();
    (sender, recipient, kem)
}

#[test]
fn share_boxes_seal_as_ts_and_open_what_it_sealed() {
    let f = fixtures();
    let case = &f["shareBox"];
    let (sender, recipient, kem) = share_box_keys();
    assert_eq!(sender.public_key, s(&case["senderPublicKey"]));
    assert_eq!(recipient.public_key, s(&case["recipientPublicKey"]));
    let mut rng = Scripted(vec![unhex(&case["kemRand"]), unhex(&case["nonce"])]);
    let sealed = pq::seal_for_user(
        &mut rng,
        s(&case["json"]).as_bytes(),
        &recipient.public_key,
        Some(&kem.public_key),
        sender.secret_key.as_slice(),
    )
    .unwrap();
    assert_eq!(sealed, s(&case["sealed"]));
    let to = Recipient {
        public_key: &recipient.public_key,
        secret_key: recipient.secret_key.as_slice(),
        kem_public_key: &kem.public_key,
        kem_secret_key: kem.secret_key.as_slice(),
    };
    let opened = pq::open_from_user(s(&case["sealed"]), &sender.public_key, &to).unwrap();
    assert_eq!(opened.as_slice(), s(&case["json"]).as_bytes());
    // Not from that sender: the static part differs.
    let wrong = pq::open_from_user(&sealed, &recipient.public_key, &to);
    assert_eq!(wrong.unwrap_err(), KeyError::WrongSender);
}

#[test]
fn share_boxes_refuse_what_isnt_one() {
    let (sender, recipient, kem) = share_box_keys();
    let mut rng = Seeded(3);
    let no_kem = pq::seal_for_user(&mut rng, b"{}", &recipient.public_key, None, &[1; 32]);
    assert_eq!(
        no_kem.unwrap_err().to_string(),
        "No KEM public key to seal to"
    );
    let empty = pq::seal_for_user(&mut rng, b"{}", &recipient.public_key, Some(""), &[1; 32]);
    assert_eq!(
        empty.unwrap_err().to_string(),
        "No KEM public key to seal to"
    );
    let short = pq::seal_for_user(
        &mut rng,
        b"{}",
        &recipient.public_key,
        Some("AAAA"),
        &[1; 32],
    );
    assert_eq!(short.unwrap_err().to_string(), "Not a KEM public key");
    let sealed = pq::seal_for_user(
        &mut rng,
        b"[1]",
        &recipient.public_key,
        Some(&kem.public_key),
        sender.secret_key.as_slice(),
    )
    .unwrap();
    let to = Recipient {
        public_key: &recipient.public_key,
        secret_key: recipient.secret_key.as_slice(),
        kem_public_key: &kem.public_key,
        kem_secret_key: kem.secret_key.as_slice(),
    };
    let mut bytes = ensydo_kernel::encoding::from_base64(&sealed).unwrap();
    bytes[0] = 1;
    let mut flipped = ensydo_kernel::encoding::from_base64(&sealed).unwrap();
    *flipped.last_mut().unwrap() ^= 1;
    let short = to_base64(&[2; 1160]);
    for bad in [
        "",
        "@",
        short.as_str(),
        &to_base64(&bytes),
        &to_base64(&flipped),
    ] {
        let opened = pq::open_from_user(bad, &sender.public_key, &to);
        assert_eq!(opened.unwrap_err(), KeyError::WrongSender);
    }
    let opened = pq::open_from_user(&sealed, &sender.public_key, &to).unwrap();
    assert_eq!(opened.as_slice(), b"[1]");
}
