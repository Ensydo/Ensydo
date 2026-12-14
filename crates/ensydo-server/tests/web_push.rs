//! Web Push's crypto (web_push.rs) against RFC 8291's worked example (Appendix A, which web-push's
//! `http_ece` reproduces byte for byte), and a whole request read back as a browser would: its
//! body decrypted with the device's key, its VAPID JWT verified with the server's public key.

#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use aes_gcm::Aes128Gcm;
use aes_gcm::aead::{Aead, KeyInit};
use base64ct::{Base64UrlUnpadded, Encoding};
use ensydo_server::web_push::{
    PushError, Subscription, VapidKeys, encrypt, push_request, vapid_authorization,
};
use hkdf::Hkdf;
use http_body_util::BodyExt;
use p256::ecdsa::signature::Verifier;
use p256::ecdsa::{Signature, VerifyingKey};
use p256::{PublicKey, SecretKey};
use serde_json::{Value, json};
use sha2::Sha256;
use url::Url;

fn b64(text: &str) -> Vec<u8> {
    Base64UrlUnpadded::decode_vec(text).unwrap()
}

fn array<const N: usize>(text: &str) -> [u8; N] {
    b64(text).try_into().unwrap()
}

// RFC 8291, Appendix A.
const PLAINTEXT: &str = "When I grow up, I want to be a watermelon";
const AS_PRIVATE: &str = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw";
const AS_PUBLIC: &str =
    "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
const UA_PRIVATE: &str = "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94";
const UA_PUBLIC: &str =
    "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
const AUTH: &str = "BTBZMqHH6r4Tts7J_aSIgg";
const SALT: &str = "DGv6ra1nlYgDCS1FRnbzlw";
const BODY: &str = "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN";

/// A VAPID key pair as the database keeps it: RFC 8291's example sender pair, a valid P-256 pair.
fn vapid() -> VapidKeys {
    VapidKeys::from_json(&json!({ "publicKey": AS_PUBLIC, "privateKey": AS_PRIVATE }).to_string())
        .unwrap()
}

#[test]
fn encrypts_rfc_8291_s_example() {
    let body = encrypt(
        &b64(UA_PUBLIC),
        &b64(AUTH),
        PLAINTEXT.as_bytes(),
        &array(AS_PRIVATE),
        &array(SALT),
    )
    .unwrap();
    assert_eq!(Base64UrlUnpadded::encode_string(&body), BODY);
    // The header's key id is the sender's public key.
    assert_eq!(body[21..86], b64(AS_PUBLIC));
}

/// RFC 8291's decryption, on the device's side: the sender's key from the header, the shared
/// secret from the device's private key.
fn decrypt(body: &[u8], ua_private: &[u8], auth: &[u8]) -> Vec<u8> {
    let (salt, rest) = body.split_at(16);
    assert_eq!(u32::from_be_bytes(rest[..4].try_into().unwrap()), 4096);
    assert_eq!(rest[4], 65, "the key id is the sender's uncompressed point");
    let (as_public, sealed) = rest[5..].split_at(65);
    let ua = SecretKey::from_slice(ua_private).unwrap();
    let shared = p256::ecdh::diffie_hellman(
        ua.to_nonzero_scalar(),
        PublicKey::from_sec1_bytes(as_public).unwrap().as_affine(),
    );
    let ua_public = p256::elliptic_curve::sec1::ToSec1Point::to_sec1_point(&ua.public_key(), false);
    let info = [
        b"WebPush: info\0".as_slice(),
        ua_public.as_bytes(),
        as_public,
    ]
    .concat();
    let mut ikm = [0_u8; 32];
    Hkdf::<Sha256>::new(Some(auth), shared.raw_secret_bytes())
        .expand(&info, &mut ikm)
        .unwrap();
    let prk = Hkdf::<Sha256>::new(Some(salt), &ikm);
    let (mut cek, mut nonce) = ([0_u8; 16], [0_u8; 12]);
    prk.expand(b"Content-Encoding: aes128gcm\0", &mut cek)
        .unwrap();
    prk.expand(b"Content-Encoding: nonce\0", &mut nonce)
        .unwrap();
    let mut record = Aes128Gcm::new_from_slice(&cek)
        .unwrap()
        .decrypt(&nonce.into(), sealed)
        .unwrap();
    assert_eq!(record.pop(), Some(2), "one record, the last");
    record
}

#[test]
fn decrypts_back_with_the_device_s_key() {
    let body = encrypt(
        &b64(UA_PUBLIC),
        &b64(AUTH),
        PLAINTEXT.as_bytes(),
        &array(AS_PRIVATE),
        &array(SALT),
    )
    .unwrap();
    assert_eq!(
        decrypt(&body, &b64(UA_PRIVATE), &b64(AUTH)),
        PLAINTEXT.as_bytes()
    );
}

/// The JWT's parts, checked against the VAPID public key: (header, claims).
fn verify_jwt(authorization: &str, keys: &VapidKeys) -> (Value, Value) {
    let rest = authorization.strip_prefix("vapid t=").unwrap();
    let (jwt, k) = rest.split_once(", k=").unwrap();
    assert_eq!(k, keys.public_key);
    let (input, signature) = jwt.rsplit_once('.').unwrap();
    let key = VerifyingKey::from_sec1_bytes(&b64(&keys.public_key)).unwrap();
    let signature = Signature::from_slice(&b64(signature)).unwrap();
    key.verify(input.as_bytes(), &signature).unwrap();
    let (header, claims) = input.split_once('.').unwrap();
    // The exact text web-push's `jws` writes, key order included.
    let header = String::from_utf8(b64(header)).unwrap();
    assert_eq!(header, r#"{"typ":"JWT","alg":"ES256"}"#);
    let claims = String::from_utf8(b64(claims)).unwrap();
    let parsed: Value = serde_json::from_str(&claims).unwrap();
    (serde_json::from_str(&header).unwrap(), parsed)
}

#[test]
fn signs_a_vapid_jwt_for_the_push_service_s_origin() {
    let keys = vapid();
    let endpoint = Url::parse("https://push.example.com:8443/wpush/v2/abc?x=1").unwrap();
    let auth =
        vapid_authorization(&endpoint, "mailto:ops@example.com", &keys, 1_800_000_000).unwrap();
    let (header, claims) = verify_jwt(&auth, &keys);
    assert_eq!(header["alg"], "ES256");
    // web-push's claims: the origin (with a port that isn't the default), 12 hours, the subject.
    assert_eq!(
        claims.to_string(),
        r#"{"aud":"https://push.example.com:8443","exp":1800043200,"sub":"mailto:ops@example.com"}"#
    );
    // The default port isn't part of the origin.
    let endpoint = Url::parse("https://fcm.googleapis.com:443/fcm/send/abc").unwrap();
    let auth = vapid_authorization(&endpoint, "https://app.test", &keys, 0).unwrap();
    assert_eq!(
        verify_jwt(&auth, &keys).1["aud"],
        "https://fcm.googleapis.com"
    );
}

#[tokio::test]
async fn a_push_request_as_web_push_sends_it() {
    let keys = vapid();
    // Padding and the standard alphabet, as Node's base64url reading takes them.
    let p256dh = base64ct::Base64::encode_string(&b64(UA_PUBLIC));
    let subscription = Subscription {
        endpoint: "https://push.example.com/send/xyz".into(),
        p256dh,
        auth: format!("{AUTH}=="),
    };
    let payload =
        br#"{"type":"reminder","userId":"u","fireAt":"2026-12-14T09:00:00.000Z","token":"t"}"#;
    let req = push_request(
        &subscription,
        payload,
        "mailto:ops@example.com",
        &keys,
        1_800_000_000,
        &array(AS_PRIVATE),
        &array(SALT),
    )
    .unwrap();
    assert_eq!(req.method(), http::Method::POST);
    assert_eq!(req.uri(), "https://push.example.com/send/xyz");
    let header = |name: &str| req.headers()[name].to_str().unwrap().to_owned();
    assert_eq!(header("TTL"), "3600");
    assert_eq!(header("Urgency"), "high");
    assert_eq!(header("Content-Encoding"), "aes128gcm");
    assert_eq!(header("Content-Type"), "application/octet-stream");
    let (_, claims) = verify_jwt(&header("Authorization"), &keys);
    assert_eq!(claims["aud"], "https://push.example.com");
    let length = header("Content-Length");
    let body = req.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(length, body.len().to_string());
    assert_eq!(decrypt(&body, &b64(UA_PRIVATE), &b64(AUTH)), payload);
}

#[test]
fn refuses_keys_and_payloads_web_push_refuses() {
    let (ua, auth, secret, salt) = (b64(UA_PUBLIC), b64(AUTH), array(AS_PRIVATE), array(SALT));
    // A compressed point, a short secret, a point not on the curve.
    let compressed = PublicKey::from_sec1_bytes(&ua).unwrap();
    let compressed = p256::elliptic_curve::sec1::ToSec1Point::to_sec1_point(&compressed, true);
    for (ua, auth) in [
        (compressed.as_bytes().to_vec(), auth.clone()),
        (ua.clone(), auth[..15].to_vec()),
        ([&[4_u8][..], &[1_u8; 64]].concat(), auth.clone()),
    ] {
        assert!(matches!(
            encrypt(&ua, &auth, b"x", &secret, &salt),
            Err(PushError::Keys(_))
        ));
    }
    // One record of 4096 bytes: the plaintext, its delimiter and the tag.
    assert!(encrypt(&ua, &auth, &[b'x'; 4079], &secret, &salt).is_ok());
    assert!(matches!(
        encrypt(&ua, &auth, &[b'x'; 4080], &secret, &salt),
        Err(PushError::TooLarge)
    ));
}

#[test]
fn vapid_keys_as_web_push_writes_them() {
    let keys = VapidKeys::generate().unwrap();
    let point = b64(&keys.public_key);
    assert_eq!((point.len(), point[0]), (65, 4));
    let stored: Value = serde_json::from_str(&keys.to_json().unwrap()).unwrap();
    assert_eq!(stored["publicKey"], keys.public_key.as_str());
    assert_eq!(b64(stored["privateKey"].as_str().unwrap()).len(), 32);
    // What's stored reads back as the same pair: it signs for its public key.
    let read = VapidKeys::from_json(&keys.to_json().unwrap()).unwrap();
    let endpoint = Url::parse("https://push.example.com/x").unwrap();
    verify_jwt(
        &vapid_authorization(&endpoint, "mailto:a@b.c", &read, 0).unwrap(),
        &keys,
    );
    for bad in ["", "{}", r#"{"publicKey":"x","privateKey":"AAAA"}"#] {
        assert!(VapidKeys::from_json(bad).is_err(), "{bad}");
    }
}
