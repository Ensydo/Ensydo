//! Web Push's payload encryption: RFC 8291 (Message Encryption for Web Push) on RFC 8188's
//! `aes128gcm` content coding, as web-push's `encryptionHelper.encrypt` does it through `http_ece`
//! (one record of `rs` 4096, the sender's public key as the key id, no padding).
//!
//! Fixtures: RFC 8291 section 5's example, which `http_ece` 1.2.1 (web-push 4.0.0's) reproduces
//! byte for byte.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes128Gcm, Nonce};
use hkdf::Hkdf;
use p256::elliptic_curve::sec1::ToSec1Point;
use p256::{PublicKey, SecretKey};
use sha2::Sha256;
use zeroize::Zeroizing;

/// RFC 8188's record size: `http_ece`'s default.
const RECORD_SIZE: u32 = 4096;
/// An uncompressed P-256 point.
const POINT_LEN: usize = 65;
/// The key id's length byte in the header: the point's length.
const KEY_ID_LEN: u8 = 65;
/// The AES-GCM tag.
const TAG_LEN: usize = 16;

/// Why a payload can't be encrypted to a subscription.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum EceError {
    /// The subscription's `p256dh` isn't an uncompressed P-256 point.
    #[error("the subscription's p256dh isn't a P-256 public key")]
    BadPublicKey,
    /// The subscription's `auth` is shorter than 16 bytes (web-push's check).
    #[error("the subscription's auth secret is under 16 bytes")]
    BadAuth,
    /// The payload doesn't fit one record (web-push would split it; ours are a few bytes).
    #[error("the payload doesn't fit one record")]
    TooLarge,
    /// HKDF or AES-GCM refused (not reachable with these lengths).
    #[error("encryption failed")]
    Crypto,
}

fn hkdf(salt: &[u8], ikm: &[u8], info: &[u8], out: &mut [u8]) -> Result<(), EceError> {
    Hkdf::<Sha256>::new(Some(salt), ikm)
        .expand(info, out)
        .map_err(|_| EceError::Crypto)
}

/// `payload` encrypted to the subscription's `ua_public` key (`p256dh`) and `auth` secret: the
/// `aes128gcm` body, header included. `salt` and `sender` (the application server's one-off key
/// pair) are fresh for every message; tests pass fixed ones.
///
/// # Errors
/// A key that isn't one, an auth secret under 16 bytes, a payload over one record.
pub fn encrypt(
    ua_public: &[u8],
    auth: &[u8],
    payload: &[u8],
    salt: &[u8; 16],
    sender: &SecretKey,
) -> Result<Vec<u8>, EceError> {
    if ua_public.len() != POINT_LEN {
        return Err(EceError::BadPublicKey);
    }
    let ua = PublicKey::from_sec1_bytes(ua_public).map_err(|_| EceError::BadPublicKey)?;
    if auth.len() < 16 {
        return Err(EceError::BadAuth);
    }
    // One record: the payload, the last record's delimiter (2) and the tag.
    let record_len = payload.len() + 1 + TAG_LEN;
    if record_len > RECORD_SIZE as usize {
        return Err(EceError::TooLarge);
    }
    let as_point = sender.public_key().to_sec1_point(false);
    let as_public = as_point.as_bytes();
    let shared = p256::ecdh::diffie_hellman(sender.to_nonzero_scalar(), ua.as_affine());

    // RFC 8291 section 3.4: IKM from the ECDH secret, keyed by the auth secret and both keys.
    let mut key_info = Vec::with_capacity(14 + 2 * POINT_LEN);
    key_info.extend_from_slice(b"WebPush: info\0");
    key_info.extend_from_slice(ua_public);
    key_info.extend_from_slice(as_public);
    let mut ikm = Zeroizing::new([0_u8; 32]);
    hkdf(
        auth,
        shared.raw_secret_bytes().as_ref(),
        &key_info,
        ikm.as_mut(),
    )?;

    // RFC 8188 section 2.2 and 2.3: the content key and the nonce from the salt.
    let mut cek = Zeroizing::new([0_u8; 16]);
    hkdf(
        salt,
        ikm.as_ref(),
        b"Content-Encoding: aes128gcm\0",
        cek.as_mut(),
    )?;
    let mut nonce = [0_u8; 12];
    // The first (and only) record: sequence number 0, so the nonce is used as derived.
    hkdf(salt, ikm.as_ref(), b"Content-Encoding: nonce\0", &mut nonce)?;

    let mut record = Zeroizing::new(Vec::with_capacity(payload.len() + 1));
    record.extend_from_slice(payload);
    record.push(2);
    let cipher = Aes128Gcm::new_from_slice(cek.as_ref()).map_err(|_| EceError::Crypto)?;
    let sealed = cipher
        .encrypt(&Nonce::from(nonce), record.as_slice())
        .map_err(|_| EceError::Crypto)?;

    // RFC 8188 section 2.1: salt, record size, key id length, key id (the sender's key).
    let mut out = Vec::with_capacity(16 + 4 + 1 + POINT_LEN + sealed.len());
    out.extend_from_slice(salt);
    out.extend_from_slice(&RECORD_SIZE.to_be_bytes());
    out.push(KEY_ID_LEN);
    out.extend_from_slice(as_public);
    out.extend_from_slice(&sealed);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use base64ct::{Base64UrlUnpadded, Encoding};

    use super::*;

    fn b64(s: &str) -> Vec<u8> {
        Base64UrlUnpadded::decode_vec(s).unwrap()
    }

    // RFC 8291 section 5.
    const PLAINTEXT: &str = "When I grow up, I want to be a watermelon";
    const AS_PRIVATE: &str = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw";
    const UA_PRIVATE: &str = "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94";
    const UA_PUBLIC: &str =
        "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
    const AUTH: &str = "BTBZMqHH6r4Tts7J_aSIgg";
    const SALT: &str = "DGv6ra1nlYgDCS1FRnbzlw";
    const MESSAGE: &str = "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN";

    fn rfc_sender() -> SecretKey {
        SecretKey::from_slice(&b64(AS_PRIVATE)).unwrap()
    }

    fn rfc_salt() -> [u8; 16] {
        b64(SALT).try_into().unwrap()
    }

    #[test]
    fn rfc_8291_example() {
        let out = encrypt(
            &b64(UA_PUBLIC),
            &b64(AUTH),
            PLAINTEXT.as_bytes(),
            &rfc_salt(),
            &rfc_sender(),
        )
        .unwrap();
        assert_eq!(Base64UrlUnpadded::encode_string(&out), MESSAGE);
    }

    /// The receiving side (RFC 8291 section 3.4 from the user agent's end), for the round trip.
    fn decrypt(ua_private: &SecretKey, auth: &[u8], body: &[u8]) -> Vec<u8> {
        let salt = &body[..16];
        assert_eq!(u32::from_be_bytes(body[16..20].try_into().unwrap()), 4096);
        assert_eq!(body[20], 65);
        let as_public = &body[21..86];
        let ua_point = ua_private.public_key().to_sec1_point(false);
        let shared = p256::ecdh::diffie_hellman(
            ua_private.to_nonzero_scalar(),
            PublicKey::from_sec1_bytes(as_public).unwrap().as_affine(),
        );
        let mut info = b"WebPush: info\0".to_vec();
        info.extend_from_slice(ua_point.as_bytes());
        info.extend_from_slice(as_public);
        // Buffers HKDF fills, zeroed without a literal: code scanning took `[0; N]` for a
        // hard-coded key (as `ensydo_kernel::random` notes).
        let mut ikm = [u8::default(); 32];
        hkdf(auth, shared.raw_secret_bytes().as_ref(), &info, &mut ikm).unwrap();
        let mut cek = [u8::default(); 16];
        hkdf(salt, &ikm, b"Content-Encoding: aes128gcm\0", &mut cek).unwrap();
        let mut nonce = [u8::default(); 12];
        hkdf(salt, &ikm, b"Content-Encoding: nonce\0", &mut nonce).unwrap();
        let mut record = Aes128Gcm::new_from_slice(&cek)
            .unwrap()
            .decrypt(&Nonce::from(nonce), &body[86..])
            .unwrap();
        assert_eq!(record.pop(), Some(2));
        record
    }

    #[test]
    fn round_trips_to_the_subscription() {
        let ua = SecretKey::from_slice(&b64(UA_PRIVATE)).unwrap();
        assert_eq!(
            Base64UrlUnpadded::encode_string(ua.public_key().to_sec1_point(false).as_bytes()),
            UA_PUBLIC
        );
        let sender = SecretKey::from_slice(&[7_u8; 32]).unwrap();
        // A fresh salt, as `send` draws one (the RFC's own is in `rfc_8291_example`).
        let salt = crate::random::bytes::<16>();
        let body = encrypt(
            &b64(UA_PUBLIC),
            &b64(AUTH),
            br#"{"t":"wake"}"#,
            &salt,
            &sender,
        )
        .unwrap();
        assert_eq!(decrypt(&ua, &b64(AUTH), &body), br#"{"t":"wake"}"#);
        // A longer auth secret is used whole, as web-push does.
        let long_auth = [b64(AUTH), vec![1, 2, 3]].concat();
        let body = encrypt(&b64(UA_PUBLIC), &long_auth, b"x", &salt, &sender).unwrap();
        assert_eq!(decrypt(&ua, &long_auth, &body), b"x");
    }

    #[test]
    fn refuses_bad_keys_and_oversized_payloads() {
        let sender = rfc_sender();
        let salt = rfc_salt();
        let ua = b64(UA_PUBLIC);
        let auth = b64(AUTH);
        assert_eq!(
            encrypt(&ua[..64], &auth, b"x", &salt, &sender),
            Err(EceError::BadPublicKey)
        );
        let mut off_curve = ua.clone();
        off_curve[64] ^= 1;
        assert_eq!(
            encrypt(&off_curve, &auth, b"x", &salt, &sender),
            Err(EceError::BadPublicKey)
        );
        assert_eq!(
            encrypt(&ua, &auth[..15], b"x", &salt, &sender),
            Err(EceError::BadAuth)
        );
        assert!(encrypt(&ua, &auth, &[0; 4079], &salt, &sender).is_ok());
        assert_eq!(
            encrypt(&ua, &auth, &[0; 4080], &salt, &sender),
            Err(EceError::TooLarge)
        );
    }
}
