//! The libsodium calls the TS core makes (`sodium.ts`, libsodium-wrappers-sumo), on RustCrypto,
//! byte for byte as libsodium: fixtures `fixtures/keys.fixture.json`, its `sodium` section (written by
//! `packages/kernel/test/rust-kernel-fixtures.test.ts`).
//!
//! Keys come in as slices, as the TS functions take any `Uint8Array`: a wrong length is an error
//! where libsodium.js throws one.

use argon2::{Algorithm, Argon2, Block, Params, Version};
use blake2::Blake2bMac;
use blake2::digest::array::ArraySize;
use blake2::digest::consts::{U16, U32, U64};
use blake2::digest::typenum::{IsLessOrEqual, True};
use blake2::digest::{FixedOutput, Update};
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use sha2::{Digest, Sha512};
use zeroize::{Zeroize, Zeroizing};

pub mod secretstream;

/// A 32-byte key, wiped when dropped.
pub type Key = Zeroizing<[u8; 32]>;

/// `crypto_aead_xchacha20poly1305_ietf_NPUBBYTES`.
pub const NONCE_BYTES: usize = 24;
/// `crypto_pwhash_SALTBYTES`.
pub const SALT_BYTES: usize = 16;
/// `crypto_kdf_KEYBYTES`.
pub const KDF_KEY_BYTES: usize = 32;

/// What libsodium refuses.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum SodiumError {
    /// A key, nonce or context of the wrong length, or parameters out of range ("invalid usage").
    #[error("invalid usage")]
    InvalidUsage,
    /// The ciphertext didn't open with this key, nonce and AAD.
    #[error("ciphertext cannot be decrypted using that key")]
    Decrypt,
    /// Argon2id's memory couldn't be allocated.
    #[error("out of memory")]
    OutOfMemory,
    /// A secretstream ciphertext shorter than its tag and MAC.
    #[error("cipher is too short")]
    TooShort,
}

fn blake2b<N>(
    key: Option<&[u8]>,
    salt: &[u8],
    personal: &[u8],
    parts: &[&[u8]],
) -> Result<Vec<u8>, SodiumError>
where
    N: ArraySize + IsLessOrEqual<U64, Output = True>,
{
    // libsodium reads an empty key as none, and refuses one over 64 bytes (blake2 checks only
    // the block size, 128, and then asserts).
    let key = key.filter(|k| !k.is_empty());
    if key.is_some_and(|k| k.len() > 64) {
        return Err(SodiumError::InvalidUsage);
    }
    let mut mac = Blake2bMac::<N>::new_with_salt_and_personal(key, salt, personal)
        .map_err(|_| SodiumError::InvalidUsage)?;
    for part in parts {
        mac.update(part);
    }
    Ok(mac.finalize_fixed().to_vec())
}

/// `crypto_generichash(16, input, key)`: BLAKE2b-128, keyed when `key` is given (and not empty).
///
/// # Errors
/// [`SodiumError::InvalidUsage`] for a key longer than 64 bytes.
pub fn generichash16(parts: &[&[u8]], key: Option<&[u8]>) -> Result<[u8; 16], SodiumError> {
    let out = blake2b::<U16>(key, &[], &[], parts)?;
    out.try_into().map_err(|_| SodiumError::InvalidUsage)
}

/// `crypto_generichash(32, input, key)`: BLAKE2b-256.
///
/// # Errors
/// [`SodiumError::InvalidUsage`] for a key longer than 64 bytes.
pub fn generichash32(parts: &[&[u8]], key: Option<&[u8]>) -> Result<Key, SodiumError> {
    let mut out = blake2b::<U32>(key, &[], &[], parts)?;
    let key = to_key(&out);
    out.zeroize();
    key
}

/// `crypto_kdf_derive_from_key(32, id, ctx, key)`: BLAKE2b-256 keyed with `key`, the subkey ID
/// little-endian as its salt and the 8-byte context as its personalization.
///
/// # Errors
/// [`SodiumError::InvalidUsage`] unless `key` has 32 bytes and `ctx` 8.
pub fn kdf_derive_from_key(id: u64, ctx: &str, key: &[u8]) -> Result<Key, SodiumError> {
    if key.len() != KDF_KEY_BYTES || ctx.len() != 8 {
        return Err(SodiumError::InvalidUsage);
    }
    let mut salt = [0u8; 16];
    let mut personal = [0u8; 16];
    for (to, from) in salt.iter_mut().zip(id.to_le_bytes()) {
        *to = from;
    }
    for (to, from) in personal.iter_mut().zip(ctx.bytes()) {
        *to = from;
    }
    let mut out = blake2b::<U32>(Some(key), &salt, &personal, &[])?;
    let key = to_key(&out);
    out.zeroize();
    key
}

fn to_key(bytes: &[u8]) -> Result<Key, SodiumError> {
    let mut key = Zeroizing::new([0u8; 32]);
    if bytes.len() != 32 {
        return Err(SodiumError::InvalidUsage);
    }
    key.copy_from_slice(bytes);
    Ok(key)
}

/// `crypto_aead_xchacha20poly1305_ietf_encrypt(plaintext, aad, null, nonce, key)`: the
/// ciphertext with its 16-byte tag at the end.
///
/// # Errors
/// [`SodiumError::InvalidUsage`] unless the key has 32 bytes and the nonce 24.
pub fn aead_encrypt(
    plaintext: &[u8],
    aad: &[u8],
    nonce: &[u8],
    key: &[u8],
) -> Result<Vec<u8>, SodiumError> {
    let cipher = XChaCha20Poly1305::new_from_slice(key).map_err(|_| SodiumError::InvalidUsage)?;
    let nonce = XNonce::try_from(nonce).map_err(|_| SodiumError::InvalidUsage)?;
    cipher
        .encrypt(
            &nonce,
            Payload {
                msg: plaintext,
                aad,
            },
        )
        .map_err(|_| SodiumError::InvalidUsage)
}

/// `crypto_aead_xchacha20poly1305_ietf_decrypt(null, ciphertext, aad, nonce, key)`.
///
/// # Errors
/// [`SodiumError::Decrypt`] when it doesn't open (libsodium.js throws), [`SodiumError::InvalidUsage`]
/// for a key or nonce of the wrong length.
pub fn aead_decrypt(
    ciphertext: &[u8],
    aad: &[u8],
    nonce: &[u8],
    key: &[u8],
) -> Result<Zeroizing<Vec<u8>>, SodiumError> {
    let cipher = XChaCha20Poly1305::new_from_slice(key).map_err(|_| SodiumError::InvalidUsage)?;
    let nonce = XNonce::try_from(nonce).map_err(|_| SodiumError::InvalidUsage)?;
    cipher
        .decrypt(
            &nonce,
            Payload {
                msg: ciphertext,
                aad,
            },
        )
        .map(Zeroizing::new)
        .map_err(|_| SodiumError::Decrypt)
}

/// `crypto_pwhash(32, password, salt, opslimit, memlimit, ALG_ARGON2ID13)`: Argon2id v1.3, one
/// lane, `memlimit` bytes. The memory is reserved up front, so a device that can't allocate it gets
/// [`SodiumError::OutOfMemory`] instead of an abort (libsodium.js: "invalid usage", keys.ts
/// `KdfMemoryError`).
///
/// # Errors
/// [`SodiumError::OutOfMemory`] when the memory can't be had, [`SodiumError::InvalidUsage`] for a
/// salt other than 16 bytes or parameters out of Argon2's range.
pub fn pwhash(
    password: &[u8],
    salt: &[u8],
    opslimit: u32,
    memlimit: u64,
) -> Result<Key, SodiumError> {
    if salt.len() != SALT_BYTES {
        return Err(SodiumError::InvalidUsage);
    }
    let m_cost = u32::try_from(memlimit / 1024).map_err(|_| SodiumError::InvalidUsage)?;
    let params =
        Params::new(m_cost, opslimit, 1, Some(32)).map_err(|_| SodiumError::InvalidUsage)?;
    let blocks = params.block_count();
    let mut memory: Vec<Block> = Vec::new();
    memory
        .try_reserve_exact(blocks)
        .map_err(|_| SodiumError::OutOfMemory)?;
    memory.resize(blocks, Block::new());
    let mut out = Zeroizing::new([0u8; 32]);
    let result = Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into_with_memory(password, salt, out.as_mut_slice(), memory.as_mut_slice());
    memory.zeroize();
    result.map_err(|_| SodiumError::InvalidUsage)?;
    Ok(out)
}

/// `crypto_box_seed_keypair(seed)`: the secret key is the first half of SHA-512(seed), the public
/// key its X25519 base point multiple. Returns `(public, secret)`.
///
/// # Errors
/// [`SodiumError::InvalidUsage`] unless `seed` has 32 bytes.
pub fn box_seed_keypair(seed: &[u8]) -> Result<([u8; 32], Key), SodiumError> {
    if seed.len() != 32 {
        return Err(SodiumError::InvalidUsage);
    }
    let mut hash = Sha512::digest(seed);
    let secret = to_key(hash.get(..32).ok_or(SodiumError::InvalidUsage)?);
    hash.as_mut_slice().zeroize();
    let secret = secret?;
    // StaticSecret wipes its copy on drop.
    let public = x25519_dalek::PublicKey::from(&x25519_dalek::StaticSecret::from(*secret));
    Ok((public.to_bytes(), secret))
}

/// `sodium.memcmp`: constant-time equality of two byte strings (false for different lengths).
#[must_use]
pub fn memcmp(a: &[u8], b: &[u8]) -> bool {
    use subtle::ConstantTimeEq as _;
    a.len() == b.len() && bool::from(a.ct_eq(b))
}

/// `crypto_scalarmult_base(secretKey)`: the X25519 public key of a secret key (clamped).
///
/// # Errors
/// [`SodiumError::InvalidUsage`] unless `secret_key` has 32 bytes.
pub fn scalarmult_base(secret_key: &[u8]) -> Result<[u8; 32], SodiumError> {
    let secret = to_key(secret_key)?;
    // StaticSecret wipes its copy on drop.
    let public = x25519_dalek::PublicKey::from(&x25519_dalek::StaticSecret::from(*secret));
    Ok(public.to_bytes())
}

/// `crypto_box_beforenm(publicKey, secretKey)`: HSalsa20 (zero input) of the X25519 shared
/// secret, the key crypto_box uses between two key pairs. pq.ts's share box v2 (its static part).
///
/// # Errors
/// [`SodiumError::InvalidUsage`] unless both keys have 32 bytes, and when the shared secret is
/// all zeros (a small-order public key), which libsodium refuses.
pub fn box_beforenm(public_key: &[u8], secret_key: &[u8]) -> Result<Key, SodiumError> {
    use subtle::ConstantTimeEq as _;
    let public: [u8; 32] = public_key
        .try_into()
        .map_err(|_| SodiumError::InvalidUsage)?;
    let secret = to_key(secret_key)?;
    let shared = x25519_dalek::StaticSecret::from(*secret)
        .diffie_hellman(&x25519_dalek::PublicKey::from(public));
    if bool::from(shared.as_bytes().ct_eq(&[0u8; 32])) {
        return Err(SodiumError::InvalidUsage);
    }
    let mut shared = salsa20::Key::from(*shared.as_bytes());
    let mut out = salsa20::hsalsa::<salsa20::cipher::consts::U10>(&shared, &[0u8; 16].into());
    shared.as_mut_slice().zeroize();
    let key = to_key(out.as_slice());
    out.as_mut_slice().zeroize();
    key
}
