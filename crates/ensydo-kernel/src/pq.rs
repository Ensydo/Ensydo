//! `pq.ts`: the post-quantum parts of sharing (oy3ABmLw, docs/crypto.md): the user's X-Wing key
//! pair (ML-KEM-768 + X25519; RustCrypto's `x-wing`, the draft @noble/post-quantum 0.7.1's
//! `ml_kem768_x25519` implements), share box v2 (list and profile keys to another user) and
//! device link v2 (the master key to a new device). Fixtures: `fixtures/pq.fixture.json` (written
//! by `packages/kernel/test/rust-pq-fixtures.test.ts`); the TS tests are `keys.test.ts`.
//!
//! The KEM's encapsulation randomness comes in through [`Random`] like every other random byte
//! (TS: noble's own `randomBytes`), first its 64 bytes, then the nonce. The base64 variants are
//! pq.ts's: libsodium's default (URL-safe, unpadded) for device link keys, hashes and secrets,
//! the original alphabet for KEM identity keys and everything sealed.

use kem_api::{Decapsulator as _, KeyExport as _, KeyInit as _, TryDecapsulate as _};
use x_wing::kem as kem_api;
use zeroize::{Zeroize as _, Zeroizing};

use crate::encoding::{from_base64, from_base64_url, to_base64, to_base64_url};
use crate::keys::{KEY_BYTES, KeyError};
use crate::random::Random;
use crate::sodium::{
    self, Key, NONCE_BYTES, aead_decrypt, aead_encrypt, box_beforenm, generichash32,
    kdf_derive_from_key, scalarmult_base,
};

/// `KEM_PUBLIC_KEY_BYTES`: X-Wing's public key.
pub const KEM_PUBLIC_KEY_BYTES: usize = x_wing::ENCAPSULATION_KEY_SIZE;
/// `KEM_CIPHERTEXT_BYTES`: X-Wing's ciphertext.
pub const KEM_CIPHERTEXT_BYTES: usize = x_wing::CIPHERTEXT_SIZE;
/// `KEM_SEED_BYTES`: X-Wing's seed, which is its secret key.
pub const KEM_SEED_BYTES: usize = x_wing::DECAPSULATION_KEY_SIZE;
/// The random bytes one encapsulation takes: ML-KEM's message, then the X25519 ephemeral key.
pub const KEM_RANDOM_BYTES: usize = x_wing::ENCAPSULATION_RANDOMNESS_SIZE;
/// `DEVICE_LINK_SECRET_BYTES`: the QR code's secret.
const DEVICE_LINK_SECRET_BYTES: usize = 16;
/// Poly1305's tag.
const TAG_BYTES: usize = 16;
/// `SHARE_V2`: share box v2's first byte.
const SHARE_V2: u8 = 2;

fn invalid(message: &str) -> KeyError {
    KeyError::Invalid(message.to_owned())
}

/// noble's `ml_kem768_x25519.keygen(seed).publicKey`.
///
/// # Errors
/// For a seed that isn't 32 bytes.
pub fn kem_public_key(seed: &[u8]) -> Result<Vec<u8>, KeyError> {
    Ok(decapsulation_key(seed)?
        .encapsulation_key()
        .to_bytes()
        .to_vec())
}

/// The X-Wing key of a seed. It refuses a ciphertext whose X25519 part is of low order (an
/// all-zero shared secret), as noble does.
fn decapsulation_key(seed: &[u8]) -> Result<x_wing::DecapsulationKeyRejectNonContrib, KeyError> {
    x_wing::DecapsulationKeyRejectNonContrib::new_from_slice(seed)
        .map_err(|_| invalid("Wrong KEM secret key"))
}

/// noble's error for an X25519 key or ciphertext part of low order.
const LOW_ORDER: &str = "invalid private or public key received";

/// noble's `ml_kem768_x25519.encapsulate(publicKey, randomness)`: `(cipherText, sharedSecret)`.
/// Like noble, it refuses a public key whose X25519 part is of low order.
///
/// # Errors
/// For a public key that isn't X-Wing's (length, an ML-KEM key out of range, a low-order X25519
/// part), with noble's messages.
pub fn kem_encapsulate(
    public_key: &[u8],
    randomness: &[u8; KEM_RANDOM_BYTES],
) -> Result<(Vec<u8>, Key), KeyError> {
    if public_key.len() != KEM_PUBLIC_KEY_BYTES {
        return Err(invalid("Not a KEM public key"));
    }
    let key = x_wing::EncapsulationKey::try_from(public_key)
        .map_err(|_| invalid("ML-KEM.encapsulate: wrong publicKey modulus"))?;
    // X25519's half: the ephemeral key is the randomness's second 32 bytes (x-wing's split).
    let (_, ephemeral) = randomness.split_at(32);
    let (_, pk_x) = public_key.split_at(1184);
    box_shared_nonzero(ephemeral, pk_x)?;
    let (cipher_text, mut shared) = key.encapsulate_deterministic(randomness.into());
    let out = to_key(&shared);
    shared.as_mut_slice().zeroize();
    Ok((cipher_text.to_vec(), out?))
}

/// Whether X25519 of a secret and a public key isn't all zeros (a low-order public key).
fn box_shared_nonzero(secret: &[u8], public: &[u8]) -> Result<(), KeyError> {
    use subtle::ConstantTimeEq as _;
    let secret: Zeroizing<[u8; 32]> =
        Zeroizing::new(secret.try_into().map_err(|_| invalid(LOW_ORDER))?);
    let public: [u8; 32] = public.try_into().map_err(|_| invalid(LOW_ORDER))?;
    let shared = x25519_dalek::StaticSecret::from(*secret)
        .diffie_hellman(&x25519_dalek::PublicKey::from(public));
    if bool::from(shared.as_bytes().ct_eq(&[0u8; 32])) {
        return Err(invalid(LOW_ORDER));
    }
    Ok(())
}

/// noble's `ml_kem768_x25519.decapsulate(cipherText, secretKey)`. A ciphertext made for another
/// key gives a shared secret all the same (ML-KEM's implicit rejection), as noble's does.
///
/// # Errors
/// For a secret key that isn't 32 bytes, a ciphertext that isn't 1120, or one whose X25519 part
/// is of low order (noble's message).
pub fn kem_decapsulate(secret_key: &[u8], cipher_text: &[u8]) -> Result<Key, KeyError> {
    let key = decapsulation_key(secret_key)?;
    let cipher_text =
        x_wing::Ciphertext::try_from(cipher_text).map_err(|_| invalid("Wrong KEM ciphertext"))?;
    let mut shared = key
        .try_decapsulate(&cipher_text)
        .map_err(|_| invalid(LOW_ORDER))?;
    let out = to_key(&shared);
    shared.as_mut_slice().zeroize();
    out
}

fn to_key(bytes: &[u8]) -> Result<Key, KeyError> {
    let mut key = Zeroizing::new([0u8; KEY_BYTES]);
    if bytes.len() != KEY_BYTES {
        return Err(invalid("Wrong key length"));
    }
    key.copy_from_slice(bytes);
    Ok(key)
}

fn wrong_link<E>(_: E) -> KeyError {
    KeyError::WrongDeviceLink
}

fn wrong_sender<E>(_: E) -> KeyError {
    KeyError::WrongSender
}

fn concat(parts: &[&[u8]]) -> Zeroizing<Vec<u8>> {
    Zeroizing::new(parts.concat())
}

/// A KEM key pair: the public key base64 (pq.ts's variant for it) and the seed.
#[derive(Clone)]
pub struct KemKeyPair {
    /// The public key, base64.
    pub public_key: String,
    /// The secret key: X-Wing's seed.
    pub secret_key: Key,
}

/// `deriveKemIdentity`: the user's X-Wing key pair, `seed = crypto_kdf(MK, 4, "ensyiden")`; the
/// public key in the original base64 alphabet (`kemPublicKey`).
///
/// # Errors
/// For a master key that isn't 32 bytes.
pub fn derive_kem_identity(master_key: &[u8]) -> Result<KemKeyPair, KeyError> {
    let seed = kdf_derive_from_key(4, "ensyiden", master_key)?;
    Ok(KemKeyPair {
        public_key: to_base64(&kem_public_key(seed.as_slice())?),
        secret_key: seed,
    })
}

/// `newDeviceLinkKey`: a one-time X-Wing key pair for a new device, the public key base64url.
///
/// # Errors
/// Never in practice (the seed is 32 bytes).
pub fn new_device_link_key(rng: &mut impl Random) -> Result<KemKeyPair, KeyError> {
    let seed = Zeroizing::new(rng.array::<KEM_SEED_BYTES>());
    Ok(KemKeyPair {
        public_key: to_base64_url(&kem_public_key(seed.as_slice())?),
        secret_key: seed,
    })
}

/// `deviceLinkKeyHash`: what the QR code carries of a device link key, BLAKE2b-256 of it,
/// base64url (43 characters).
///
/// # Errors
/// [`KeyError::WrongDeviceLink`] for a key that isn't base64url.
pub fn device_link_key_hash(public_key: &str) -> Result<String, KeyError> {
    let pk = from_base64_url(public_key).map_err(|_| KeyError::WrongDeviceLink)?;
    Ok(to_base64_url(
        generichash32(&[b"ensydo device link key v2\0", &pk], None)?.as_slice(),
    ))
}

/// `deviceLinkSecret`: the QR code's secret, base64url (22 characters).
#[must_use]
pub fn device_link_secret(rng: &mut impl Random) -> String {
    to_base64_url(&rng.array::<DEVICE_LINK_SECRET_BYTES>())
}

/// `linkSecretBytes`.
fn link_secret_bytes(secret: Option<&str>) -> Result<Option<Zeroizing<Vec<u8>>>, KeyError> {
    let Some(secret) = secret else {
        return Ok(None);
    };
    let bytes = Zeroizing::new(from_base64_url(secret).map_err(|_| KeyError::WrongDeviceLink)?);
    if bytes.len() != DEVICE_LINK_SECRET_BYTES {
        return Err(KeyError::WrongDeviceLink);
    }
    Ok(Some(bytes))
}

/// `deviceLinkLabel`: v3 with the QR code's secret, v2 without.
fn device_link_label(secret: Option<&[u8]>) -> &'static str {
    if secret.is_some() {
        "ensydo device link v3"
    } else {
        "ensydo device link v2"
    }
}

/// `deviceLinkKey`: the key the master key is sealed under.
fn device_link_key(
    link_id: &str,
    shared: &[u8],
    cipher_text: &[u8],
    public_key: &[u8],
    secret: Option<&[u8]>,
) -> Result<Key, KeyError> {
    let label = format!("{}\0{link_id}\0", device_link_label(secret));
    Ok(generichash32(
        &[
            label.as_bytes(),
            shared,
            cipher_text,
            public_key,
            secret.unwrap_or_default(),
        ],
        None,
    )?)
}

fn device_link_aad(link_id: &str, secret: Option<&[u8]>) -> String {
    format!("{}\0{link_id}", device_link_label(secret))
}

/// `sealForDevice`: the master key for the device whose link key is `public_key` (base64url),
/// base64 of X-Wing ciphertext ‖ nonce ‖ XChaCha20-Poly1305(master key). With `key_hash` (the QR
/// code's) the key must match it; with `secret` (the QR code's) only a device that has it opens it.
///
/// # Errors
/// [`KeyError::WrongDeviceLink`] for a key that isn't one, or doesn't match `key_hash`, or a
/// malformed `secret`.
pub fn seal_for_device(
    rng: &mut impl Random,
    master_key: &[u8],
    link_id: &str,
    public_key: &str,
    key_hash: Option<&str>,
    secret: Option<&str>,
) -> Result<String, KeyError> {
    let pk = from_base64_url(public_key).map_err(|_| KeyError::WrongDeviceLink)?;
    if pk.len() != KEM_PUBLIC_KEY_BYTES {
        return Err(KeyError::WrongDeviceLink);
    }
    if let Some(expected) = key_hash
        && !sodium::memcmp(
            device_link_key_hash(public_key)?.as_bytes(),
            expected.as_bytes(),
        )
    {
        return Err(KeyError::WrongDeviceLink);
    }
    let link_secret = link_secret_bytes(secret)?;
    let link_secret = link_secret.as_ref().map(|s| s.as_slice());
    let randomness = Zeroizing::new(rng.array::<KEM_RANDOM_BYTES>());
    let (cipher_text, shared) = kem_encapsulate(&pk, &randomness)?;
    let key = device_link_key(link_id, shared.as_slice(), &cipher_text, &pk, link_secret)?;
    let nonce = rng.array::<NONCE_BYTES>();
    let aad = device_link_aad(link_id, link_secret);
    let sealed = aead_encrypt(master_key, aad.as_bytes(), &nonce, key.as_slice())?;
    Ok(to_base64(&concat(&[&cipher_text, &nonce, &sealed])))
}

/// `openFromDevice`: opens [`seal_for_device`]'s output with the device's link key pair
/// (`public_key` base64url, `secret_key` its seed).
///
/// # Errors
/// [`KeyError::WrongDeviceLink`] if it isn't for this link, key and secret (sealed with the same
/// one, or both without), or is malformed.
pub fn open_from_device(
    sealed: &str,
    link_id: &str,
    public_key: &str,
    secret_key: &[u8],
    secret: Option<&str>,
) -> Result<Zeroizing<Vec<u8>>, KeyError> {
    let bytes = from_base64(sealed).map_err(wrong_link)?;
    if bytes.len() != KEM_CIPHERTEXT_BYTES + NONCE_BYTES + KEY_BYTES + TAG_BYTES {
        return Err(KeyError::WrongDeviceLink);
    }
    let link_secret = link_secret_bytes(secret)?;
    let link_secret = link_secret.as_ref().map(|s| s.as_slice());
    let (cipher_text, rest) = bytes
        .split_at_checked(KEM_CIPHERTEXT_BYTES)
        .ok_or(KeyError::WrongDeviceLink)?;
    let (nonce, boxed) = rest
        .split_at_checked(NONCE_BYTES)
        .ok_or(KeyError::WrongDeviceLink)?;
    let shared = kem_decapsulate(secret_key, cipher_text).map_err(wrong_link)?;
    let pk = from_base64_url(public_key).map_err(wrong_link)?;
    let key = device_link_key(link_id, shared.as_slice(), cipher_text, &pk, link_secret)
        .map_err(wrong_link)?;
    let aad = device_link_aad(link_id, link_secret);
    aead_decrypt(boxed, aad.as_bytes(), nonce, key.as_slice()).map_err(wrong_link)
}

/// `shareKey`: share box v2's key, X-Wing's secret and the X25519 static-static one bound to the
/// ciphertext and all three public keys.
fn share_key(
    kem_shared: &[u8],
    static_shared: &[u8],
    cipher_text: &[u8],
    sender_pk: &[u8],
    recipient_pk: &[u8],
    recipient_kem_pk: &[u8],
) -> Result<Key, KeyError> {
    Ok(generichash32(
        &[
            b"ensydo share v2\0",
            kem_shared,
            static_shared,
            cipher_text,
            sender_pk,
            recipient_pk,
            recipient_kem_pk,
        ],
        None,
    )?)
}

/// `sealForUser`: `plaintext` (TS: `JSON.stringify(message)`'s UTF-8) for another user, share box
/// v2: base64 of `0x02 ‖ X-Wing ciphertext ‖ nonce ‖ XChaCha20-Poly1305(plaintext)`.
/// `recipient_kem_public_key` is `kemPublicKey` (none or empty: the user has none yet).
///
/// # Errors
/// `No KEM public key to seal to`, `Not a KEM public key`, or libsodium's for malformed keys.
pub fn seal_for_user(
    rng: &mut impl Random,
    plaintext: &[u8],
    recipient_public_key: &str,
    recipient_kem_public_key: Option<&str>,
    sender_secret_key: &[u8],
) -> Result<String, KeyError> {
    let Some(kem_public_key) = recipient_kem_public_key.filter(|k| !k.is_empty()) else {
        return Err(invalid("No KEM public key to seal to"));
    };
    let recipient_pk = from_base64(recipient_public_key)?;
    let recipient_kem_pk = from_base64(kem_public_key)?;
    if recipient_kem_pk.len() != KEM_PUBLIC_KEY_BYTES {
        return Err(invalid("Not a KEM public key"));
    }
    let randomness = Zeroizing::new(rng.array::<KEM_RANDOM_BYTES>());
    let (cipher_text, kem_shared) = kem_encapsulate(&recipient_kem_pk, &randomness)?;
    let static_shared = box_beforenm(&recipient_pk, sender_secret_key)?;
    let key = share_key(
        kem_shared.as_slice(),
        static_shared.as_slice(),
        &cipher_text,
        &scalarmult_base(sender_secret_key)?,
        &recipient_pk,
        &recipient_kem_pk,
    )?;
    let header = [SHARE_V2];
    let nonce = rng.array::<NONCE_BYTES>();
    let sealed = aead_encrypt(plaintext, &header, &nonce, key.as_slice())?;
    Ok(to_base64(&concat(&[
        &header,
        &cipher_text,
        &nonce,
        &sealed,
    ])))
}

/// The recipient's keys [`open_from_user`] takes: both public keys base64, both secret keys.
#[derive(Clone, Copy)]
pub struct Recipient<'a> {
    /// `publicKey`, the X25519 one.
    pub public_key: &'a str,
    /// `secretKey`, the X25519 one.
    pub secret_key: &'a [u8],
    /// `kemPublicKey`.
    pub kem_public_key: &'a str,
    /// `kemSecretKey`, X-Wing's seed.
    pub kem_secret_key: &'a [u8],
}

/// `openFromUser`: opens [`seal_for_user`]'s output, the plaintext (TS parses it as JSON).
///
/// # Errors
/// [`KeyError::WrongSender`] if it wasn't from that key, isn't v2 or is malformed.
pub fn open_from_user(
    sealed: &str,
    sender_public_key: &str,
    recipient: &Recipient<'_>,
) -> Result<Zeroizing<Vec<u8>>, KeyError> {
    let bytes = from_base64(sealed).map_err(wrong_sender)?;
    let (header, rest) = bytes.split_at_checked(1).ok_or(KeyError::WrongSender)?;
    if header != [SHARE_V2] || rest.len() < KEM_CIPHERTEXT_BYTES + NONCE_BYTES + TAG_BYTES {
        return Err(KeyError::WrongSender);
    }
    let (cipher_text, rest) = rest
        .split_at_checked(KEM_CIPHERTEXT_BYTES)
        .ok_or(KeyError::WrongSender)?;
    let (nonce, boxed) = rest
        .split_at_checked(NONCE_BYTES)
        .ok_or(KeyError::WrongSender)?;
    let sender_pk = from_base64(sender_public_key).map_err(wrong_sender)?;
    let kem_shared =
        kem_decapsulate(recipient.kem_secret_key, cipher_text).map_err(wrong_sender)?;
    let static_shared = box_beforenm(&sender_pk, recipient.secret_key).map_err(wrong_sender)?;
    let key = share_key(
        kem_shared.as_slice(),
        static_shared.as_slice(),
        cipher_text,
        &sender_pk,
        &from_base64(recipient.public_key).map_err(wrong_sender)?,
        &from_base64(recipient.kem_public_key).map_err(wrong_sender)?,
    )
    .map_err(wrong_sender)?;
    aead_decrypt(boxed, header, nonce, key.as_slice()).map_err(wrong_sender)
}
