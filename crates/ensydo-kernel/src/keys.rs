//! `keys.ts`: the master key's slots (passphrase, login password, recovery key, passkeys), agent
//! pairing codes, API keys, sealed keys, the sharing identity, reminder tokens and derived record
//! IDs. Fixtures: `fixtures/keys.fixture.json` (written by `packages/kernel/test/rust-kernel-fixtures.test.ts`);
//! the TS tests are `keys.test.ts`.
//!
//! The post-quantum parts keys.ts loads and forwards to (X-Wing: device links, `sealForUser`,
//! `deriveKemIdentity`) are in [`crate::pq`], as `pq.ts`.

use ensydo_types::js::{Num, True};
use ensydo_types::keys::{
    KdfAlg, KdfParams, KeyBlob, LoginLabels as LabelsInUse, LoginParams, LoginSlot, PasskeySlot,
    PassphraseSlot, RecoverySlot, UnlockSlot,
};
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization as _;
use zeroize::Zeroizing;

use crate::encoding::{
    format_uuid, from_base64, from_base64_url, labelled, to_base64, to_base64_url, to_hex,
};
use crate::ids::new_id;
use crate::legacy_labels::{
    OLD_AAD_LOGIN, OLD_AAD_PASSPHRASE, OLD_AAD_RECOVERY, OLD_LABELS, open_old_passkey_slot,
};
use crate::random::Random;
use crate::sodium::{
    self, KDF_KEY_BYTES, Key, NONCE_BYTES, SALT_BYTES, SodiumError, aead_decrypt, aead_encrypt,
    box_seed_keypair, generichash16, generichash32, kdf_derive_from_key, pwhash,
};

/// `KEY_BYTES`: master keys, space keys and every derived key.
pub const KEY_BYTES: usize = 32;

/// keys.ts's errors, one variant per TS error class (`ts_name`), with the same messages.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum KeyError {
    /// `WrongPassphraseError`.
    #[error("Wrong passphrase")]
    WrongPassphrase,
    /// `WrongRecoveryKeyError`, the key doesn't open the slot.
    #[error("That recovery key doesn't match this account")]
    WrongRecoveryKey,
    /// `WrongRecoveryKeyError` from `parseRecoveryKey`: it can't be a recovery key.
    #[error("A recovery key has 32 letters and digits")]
    MalformedRecoveryKey,
    /// `WrongPasskeyError`.
    #[error("This passkey doesn't unlock this account")]
    WrongPasskey,
    /// `KdfMemoryError`.
    #[error("Not enough memory for Argon2id")]
    KdfMemory,
    /// `WrongAgentCodeError`.
    #[error("This code isn't valid (any more), or isn't for this agent")]
    WrongAgentCode,
    /// `WrongApiKeyError`.
    #[error("This isn't an API key of this account (any more)")]
    WrongApiKey,
    /// `WrongDeviceLinkError` (pq.ts's device links).
    #[error("This code didn't come from this account's other device")]
    WrongDeviceLink,
    /// `WrongSenderError` (pq.ts's share boxes).
    #[error("This wasn't sent with the sender's key, or was changed on the way")]
    WrongSender,
    /// What TS throws from libsodium or valibot: a malformed blob, base64 or key length.
    #[error("{0}")]
    Invalid(String),
}

impl KeyError {
    /// The TS error class's `name`, for the shim to throw the same class.
    #[must_use]
    pub fn ts_name(&self) -> &'static str {
        match self {
            KeyError::WrongPassphrase => "WrongPassphraseError",
            KeyError::WrongRecoveryKey | KeyError::MalformedRecoveryKey => "WrongRecoveryKeyError",
            KeyError::WrongPasskey => "WrongPasskeyError",
            KeyError::KdfMemory => "KdfMemoryError",
            KeyError::WrongAgentCode => "WrongAgentCodeError",
            KeyError::WrongApiKey => "WrongApiKeyError",
            KeyError::WrongDeviceLink => "WrongDeviceLinkError",
            KeyError::WrongSender => "WrongSenderError",
            KeyError::Invalid(_) => "Error",
        }
    }
}

impl From<SodiumError> for KeyError {
    fn from(err: SodiumError) -> Self {
        KeyError::Invalid(err.to_string())
    }
}

impl From<crate::encoding::DecodeError> for KeyError {
    fn from(err: crate::encoding::DecodeError) -> Self {
        KeyError::Invalid(err.to_string())
    }
}

const MIB: u64 = 1024 * 1024;

/// `DEFAULT_KDF`: Argon2id, 3 passes, 256 MiB.
pub const DEFAULT_KDF: KdfParams = KdfParams {
    alg: KdfAlg::Argon2id13,
    opslimit: 3,
    memlimit: 256 * MIB,
};

/// `KDF_FLOOR_MEMLIMIT`: the least memory a passphrase slot is wrapped with.
pub const KDF_FLOOR_MEMLIMIT: u64 = 64 * MIB;

/// `kdfFallbacks`: `target`, then half the memory and twice the passes, down to the floor.
///
/// Gap: TS halves a `number`, so a memlimit that isn't a power of two times the floor gets a
/// fraction there; this rounds down. Every caller passes [`DEFAULT_KDF`].
#[must_use]
pub fn kdf_fallbacks(target: KdfParams) -> Vec<KdfParams> {
    let mut out = Vec::new();
    let mut p = target;
    while p.memlimit >= KDF_FLOOR_MEMLIMIT {
        out.push(p);
        p = KdfParams {
            opslimit: p.opslimit.saturating_mul(2),
            memlimit: p.memlimit / 2,
            ..p
        };
    }
    if out.is_empty() {
        out.push(target);
    }
    out
}

/// `strongEnough`: as much work (passes × memory) as `target`, with at least the floor's memory.
#[must_use]
pub fn strong_enough(kdf: &KdfParams, target: &KdfParams) -> bool {
    kdf.memlimit >= KDF_FLOOR_MEMLIMIT
        && u128::from(kdf.opslimit) * u128::from(kdf.memlimit)
            >= u128::from(target.opslimit) * u128::from(target.memlimit)
}

const AAD_PASSPHRASE: &[u8] = b"ensydo key blob v2 passphrase";
const AAD_RECOVERY: &[u8] = b"ensydo key blob v2 recovery";
const AAD_LOGIN: &[u8] = b"ensydo key blob v2 login";

/// `oldSlot`: whether a slot was sealed with todo's labels (no `labels: 2`).
#[must_use]
pub fn old_slot(labels: Option<Num<2>>) -> bool {
    labels.is_none()
}

/// `generateKey`: a random 32-byte key.
pub fn generate_key(rng: &mut impl Random) -> Key {
    let mut key = Zeroizing::new([0u8; KEY_BYTES]);
    rng.fill(key.as_mut_slice());
    key
}

/// `deriveKek`: Argon2id of the NFKC-normalized passphrase.
///
/// # Errors
/// [`KeyError::KdfMemory`] when the memory can't be allocated.
pub fn derive_kek(passphrase: &str, salt: &[u8], params: &KdfParams) -> Result<Key, KeyError> {
    // TS parses a key blob (KeyBlobSchema) before it gets here, which refuses parameters outside
    // these bounds; past them Argon2 would run for hours or ask for terabytes. libsodium's own
    // refusals are `KdfMemoryError` in TS, as here.
    if !kdf_in_schema(params) {
        return Err(KeyError::KdfMemory);
    }
    let normalized = Zeroizing::new(passphrase.nfkc().collect::<String>());
    pwhash(
        normalized.as_bytes(),
        salt,
        params.opslimit,
        params.memlimit,
    )
    .map_err(|err| match err {
        SodiumError::OutOfMemory | SodiumError::InvalidUsage if salt.len() == SALT_BYTES => {
            KeyError::KdfMemory
        }
        other => other.into(),
    })
}

/// `SealedKey` (and the nonce and ciphertext of every slot): both base64.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SealedKey {
    /// Base64.
    pub nonce: String,
    /// Base64.
    pub ciphertext: String,
}

/// `seal`: XChaCha20-Poly1305 with a random nonce.
///
/// # Errors
/// For a key that isn't 32 bytes.
pub fn seal(
    rng: &mut impl Random,
    key: &[u8],
    plaintext: &[u8],
    aad: &[u8],
) -> Result<SealedKey, KeyError> {
    let nonce: [u8; NONCE_BYTES] = rng.array();
    let ciphertext = aead_encrypt(plaintext, aad, &nonce, key)?;
    Ok(SealedKey {
        nonce: to_base64(&nonce),
        ciphertext: to_base64(&ciphertext),
    })
}

/// `open`: `None` if the key or the AAD don't match (or anything else fails, as TS's catch).
#[must_use]
pub fn open(key: &[u8], nonce: &str, ciphertext: &str, aad: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
    let ciphertext = from_base64(ciphertext).ok()?;
    let nonce = from_base64(nonce).ok()?;
    aead_decrypt(&ciphertext, aad, &nonce, key).ok()
}

fn open_sealed(key: &[u8], sealed: &SealedKey, aad: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
    open(key, &sealed.nonce, &sealed.ciphertext, aad)
}

/// `wrapMasterKey`: the master key sealed with the passphrase's Argon2id key, stepping down
/// (`kdfFallbacks`) on a device that can't allocate `params`' memory.
///
/// # Errors
/// [`KeyError::KdfMemory`] when not even the floor fits.
pub fn wrap_master_key(
    rng: &mut impl Random,
    master_key: &[u8],
    passphrase: &str,
    params: KdfParams,
) -> Result<PassphraseSlot, KeyError> {
    let salt: [u8; SALT_BYTES] = rng.array();
    let (kek, kdf) = step_down(params, |tried| derive_kek(passphrase, &salt, tried))?;
    let sealed = seal(rng, kek.as_slice(), master_key, AAD_PASSPHRASE)?;
    Ok(PassphraseSlot {
        kdf,
        salt: to_base64(&salt),
        nonce: sealed.nonce,
        ciphertext: sealed.ciphertext,
        labels: Some(Num),
    })
}

/// The loop of `wrapMasterKey` and `newLoginKeys`: `derive` on each of [`kdf_fallbacks`] until
/// one isn't refused for memory; any other error stops it.
fn step_down<T>(
    target: KdfParams,
    mut derive: impl FnMut(&KdfParams) -> Result<T, KeyError>,
) -> Result<(T, KdfParams), KeyError> {
    for tried in kdf_fallbacks(target) {
        match derive(&tried) {
            Ok(out) => return Ok((out, tried)),
            Err(KeyError::KdfMemory) => {}
            Err(other) => return Err(other),
        }
    }
    Err(KeyError::KdfMemory)
}

/// `LOGIN_KDF`: what every password login had before the login parameters (3 passes, 64 MiB).
pub const LOGIN_KDF: KdfParams = KdfParams {
    alg: KdfAlg::Argon2id13,
    opslimit: 3,
    memlimit: 64 * MIB,
};

/// `PARAMS_BEFORE`: what a server without POST /api/auth/password/params has for every account.
pub const PARAMS_BEFORE: LoginParams = LoginParams {
    kdf: LOGIN_KDF,
    labels: LabelsInUse::Legacy,
};

/// `sameKdf`.
#[must_use]
pub fn same_kdf(a: &KdfParams, b: &KdfParams) -> bool {
    a == b
}

/// `KdfParamsSchema`'s bounds: 1–64 passes, 8 KiB – 1 GiB.
#[must_use]
pub fn kdf_in_schema(kdf: &KdfParams) -> bool {
    (1..=64).contains(&kdf.opslimit) && (8192..=1024 * MIB).contains(&kdf.memlimit)
}

/// `acceptableLoginKdf`: within the schema's bounds and at least [`LOGIN_KDF`]'s work.
#[must_use]
pub fn acceptable_login_kdf(kdf: &KdfParams) -> bool {
    kdf_in_schema(kdf) && strong_enough(kdf, &LOGIN_KDF)
}

/// `checkedLoginParams`: a server's answer to POST /api/auth/password/params, if it's one to
/// derive with.
#[must_use]
pub fn checked_login_params(answer: &serde_json::Value) -> Option<LoginParams> {
    let parsed = LoginParams::deserialize(answer).ok()?;
    acceptable_login_kdf(&parsed.kdf).then_some(parsed)
}

/// `loginSlotKdf`: the parameters a login slot's wrapKey was derived with.
#[must_use]
pub fn login_slot_kdf(slot: &LoginSlot) -> KdfParams {
    slot.kdf.unwrap_or(LOGIN_KDF)
}

/// The two keys of a login password: `authKey` (base64, for the server) and `wrapKey`.
#[derive(Clone)]
pub struct LoginKeyPair {
    /// Goes to the server instead of the password (base64).
    pub auth_key: String,
    /// Seals the master key; stays on the device.
    pub wrap_key: Key,
}

/// `LoginLabels`: the salt and the two contexts of `deriveLoginKeys`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LoginLabels {
    /// Prefixes the email in the salt's hash.
    pub salt: &'static str,
    /// `crypto_kdf` context of the auth key.
    pub auth: &'static str,
    /// `crypto_kdf` context of the wrap key.
    pub wrap: &'static str,
}

const LOGIN_LABELS: LoginLabels = LoginLabels {
    salt: "ensydo login salt",
    auth: "ensyauth",
    wrap: "ensywrap",
};

/// `deriveLoginKeys`.
///
/// # Errors
/// [`KeyError::KdfMemory`].
pub fn derive_login_keys(
    email: &str,
    password: &str,
    kdf: &KdfParams,
) -> Result<LoginKeyPair, KeyError> {
    login_keys_with(email, password, LOGIN_LABELS, kdf)
}

/// `newLoginKeys`: keys for a new login password on `target`, stepping down as
/// [`wrap_master_key`]. Returns what ran.
///
/// # Errors
/// [`KeyError::KdfMemory`] when not even the floor fits.
pub fn new_login_keys(
    email: &str,
    password: &str,
    target: KdfParams,
) -> Result<(LoginKeyPair, KdfParams), KeyError> {
    step_down(target, |kdf| derive_login_keys(email, password, kdf))
}

/// JS `String.prototype.trim` (ECMAScript WhiteSpace and LineTerminator) and `toLowerCase`.
fn normalize_email(email: &str) -> String {
    email.trim_matches(is_js_space).to_lowercase()
}

/// ECMAScript's WhiteSpace and LineTerminator: Unicode `Zs`, tab, VT, FF, BOM, LF, CR, LS, PS.
/// Rust's `char::is_whitespace` (White_Space) adds U+0085 and leaves out the BOM.
fn is_js_space(c: char) -> bool {
    c != '\u{85}' && c.is_whitespace() || c == '\u{feff}'
}

/// `loginKeysWith`: Argon2id of the password salted with the email, then two `crypto_kdf` keys.
///
/// # Errors
/// [`KeyError::KdfMemory`].
pub fn login_keys_with(
    email: &str,
    password: &str,
    labels: LoginLabels,
    kdf: &KdfParams,
) -> Result<LoginKeyPair, KeyError> {
    let salt = generichash16(&[&labelled(labels.salt, &normalize_email(email))], None)?;
    let stretched = derive_kek(password, &salt, kdf)?;
    let auth = kdf_derive_from_key(1, labels.auth, stretched.as_slice())?;
    let wrap_key = kdf_derive_from_key(2, labels.wrap, stretched.as_slice())?;
    Ok(LoginKeyPair {
        auth_key: to_base64(auth.as_slice()),
        wrap_key,
    })
}

/// `wrapWithLoginKey`: a slot on [`LOGIN_KDF`] doesn't say its parameters.
///
/// # Errors
/// For a wrap key that isn't 32 bytes.
pub fn wrap_with_login_key(
    rng: &mut impl Random,
    master_key: &[u8],
    wrap_key: &[u8],
    kdf: &KdfParams,
) -> Result<LoginSlot, KeyError> {
    let sealed = seal(rng, wrap_key, master_key, AAD_LOGIN)?;
    Ok(LoginSlot {
        login: True,
        kdf: (!same_kdf(kdf, &LOGIN_KDF)).then_some(*kdf),
        nonce: sealed.nonce,
        ciphertext: sealed.ciphertext,
        labels: Some(Num),
    })
}

/// `unwrapWithLoginKey`: a slot sealed with todo's labels opens with `old_wrap_key` only.
///
/// # Errors
/// [`KeyError::WrongPassphrase`] if it doesn't open (or the blob has a passphrase slot).
pub fn unwrap_with_login_key(
    blob: &KeyBlob,
    wrap_key: &[u8],
    old_wrap_key: Option<&[u8]>,
) -> Result<Zeroizing<Vec<u8>>, KeyError> {
    let UnlockSlot::Login(slot) = &blob.passphrase else {
        return Err(KeyError::WrongPassphrase);
    };
    let mk = if old_slot(slot.labels) {
        old_wrap_key.and_then(|k| open(k, &slot.nonce, &slot.ciphertext, OLD_AAD_LOGIN))
    } else {
        open(wrap_key, &slot.nonce, &slot.ciphertext, AAD_LOGIN)
    };
    mk.ok_or(KeyError::WrongPassphrase)
}

/// `usesLoginKey`.
#[must_use]
pub fn uses_login_key(blob: &KeyBlob) -> bool {
    matches!(blob.passphrase, UnlockSlot::Login(_))
}

/// `unwrapMasterKey`.
///
/// # Errors
/// [`KeyError::WrongPassphrase`].
pub fn unwrap_master_key(
    rng: &mut impl Random,
    blob: &KeyBlob,
    passphrase: &str,
) -> Result<Zeroizing<Vec<u8>>, KeyError> {
    Ok(open_passphrase_slot(rng, blob, passphrase)?.0)
}

/// A passphrase slot's wrapping key and the master key in it, sealed with either label.
fn open_slot(
    slot: &PassphraseSlot,
    passphrase: &str,
) -> Result<(Key, Zeroizing<Vec<u8>>), KeyError> {
    let kek = derive_kek(passphrase, &from_base64(&slot.salt)?, &slot.kdf)?;
    let aad = if old_slot(slot.labels) {
        OLD_AAD_PASSPHRASE
    } else {
        AAD_PASSPHRASE
    };
    let mk = open(kek.as_slice(), &slot.nonce, &slot.ciphertext, aad)
        .ok_or(KeyError::WrongPassphrase)?;
    Ok((kek, mk))
}

/// The master key in a passphrase slot, where nothing is sealed again ([`open_passphrase_slot`]).
///
/// # Errors
/// [`KeyError::WrongPassphrase`], [`KeyError::KdfMemory`].
pub fn open_passphrase(
    slot: &PassphraseSlot,
    passphrase: &str,
) -> Result<Zeroizing<Vec<u8>>, KeyError> {
    Ok(open_slot(slot, passphrase)?.1)
}

/// `openPassphraseSlot`: the master key, and for a slot sealed with todo's labels the same slot
/// sealed again with Ensydo's (checked by opening it), for the caller to save.
///
/// # Errors
/// [`KeyError::WrongPassphrase`], [`KeyError::KdfMemory`].
pub fn open_passphrase_slot(
    rng: &mut impl Random,
    blob: &KeyBlob,
    passphrase: &str,
) -> Result<(Zeroizing<Vec<u8>>, Option<PassphraseSlot>), KeyError> {
    let UnlockSlot::Passphrase(slot) = &blob.passphrase else {
        return Err(KeyError::WrongPassphrase);
    };
    let (kek, mk) = open_slot(slot, passphrase)?;
    let old = old_slot(slot.labels);
    if !old {
        return Ok((mk, None));
    }
    let sealed = seal(rng, kek.as_slice(), &mk, AAD_PASSPHRASE)?;
    let relabeled = PassphraseSlot {
        kdf: slot.kdf,
        salt: slot.salt.clone(),
        nonce: sealed.nonce,
        ciphertext: sealed.ciphertext,
        labels: Some(Num),
    };
    let check = open(
        kek.as_slice(),
        &relabeled.nonce,
        &relabeled.ciphertext,
        AAD_PASSPHRASE,
    );
    let ok = check.is_some_and(|c| sodium::memcmp(&c, &mk));
    Ok((mk, ok.then_some(relabeled)))
}

const RECOVERY_BYTES: usize = 20;

/// `@scure/base` `base32crockford`'s alphabet, without padding.
fn crockford() -> Result<data_encoding::Encoding, KeyError> {
    let mut spec = data_encoding::Specification::new();
    spec.symbols.push_str("0123456789ABCDEFGHJKMNPQRSTVWXYZ");
    spec.encoding()
        .map_err(|e| KeyError::Invalid(e.to_string()))
}

/// `generateRecoveryKey`: 20 random bytes in Crockford base32, "ABCD-EFGH-…" (8 groups of 4).
///
/// # Errors
/// None in practice (the alphabet is fixed).
pub fn generate_recovery_key(rng: &mut impl Random) -> Result<String, KeyError> {
    let bytes = Zeroizing::new(rng.array::<RECOVERY_BYTES>());
    let chars = crockford()?.encode(bytes.as_slice());
    let groups: Vec<String> = chars
        .chars()
        .collect::<Vec<_>>()
        .chunks(4)
        .map(|g| g.iter().collect())
        .collect();
    Ok(groups.join("-"))
}

/// `parseRecoveryKey`: ignores case, white space and dashes, reads O, I and L as 0, 1 and 1.
///
/// # Errors
/// [`KeyError::MalformedRecoveryKey`] if it can't be one.
pub fn parse_recovery_key(input: &str) -> Result<Zeroizing<Vec<u8>>, KeyError> {
    let chars: String = input
        .to_uppercase()
        .chars()
        .filter(|&c| !(is_js_space(c) || c == '-'))
        .map(|c| match c {
            'O' => '0',
            'I' | 'L' => '1',
            c => c,
        })
        .collect();
    // `length` counts UTF-16 code units; anything outside ASCII fails the alphabet anyway.
    if chars.encode_utf16().count() != 32 {
        return Err(KeyError::MalformedRecoveryKey);
    }
    let bytes = crockford()?
        .decode(chars.as_bytes())
        .map_err(|_| KeyError::MalformedRecoveryKey)?;
    if bytes.len() != RECOVERY_BYTES {
        return Err(KeyError::MalformedRecoveryKey);
    }
    Ok(Zeroizing::new(bytes))
}

/// `sameRecoveryKey`: two inputs are the same recovery key, however they were typed.
#[must_use]
pub fn same_recovery_key(a: &str, b: &str) -> bool {
    match (parse_recovery_key(a), parse_recovery_key(b)) {
        (Ok(a), Ok(b)) => sodium::memcmp(&a, &b),
        _ => false,
    }
}

/// `recoveryWrappingKey`: BLAKE2b-256 of the recovery key's bytes, keyed with the label
/// (`ensydo recovery key v1`; todo's for an old slot).
///
/// # Errors
/// [`KeyError::MalformedRecoveryKey`].
pub fn recovery_wrapping_key(recovery_key: &str, label: &str) -> Result<Key, KeyError> {
    let bytes = parse_recovery_key(recovery_key)?;
    Ok(generichash32(&[&bytes], Some(label.as_bytes()))?)
}

/// `recoveryWrappingKey`'s default label.
pub const RECOVERY_LABEL: &str = "ensydo recovery key v1";

/// `wrapWithRecoveryKey`.
///
/// # Errors
/// [`KeyError::MalformedRecoveryKey`].
pub fn wrap_with_recovery_key(
    rng: &mut impl Random,
    master_key: &[u8],
    recovery_key: &str,
) -> Result<RecoverySlot, KeyError> {
    let key = recovery_wrapping_key(recovery_key, RECOVERY_LABEL)?;
    let sealed = seal(rng, key.as_slice(), master_key, AAD_RECOVERY)?;
    Ok(RecoverySlot {
        nonce: sealed.nonce,
        ciphertext: sealed.ciphertext,
        labels: Some(Num),
    })
}

/// `unwrapWithRecoveryKey`.
///
/// # Errors
/// [`KeyError::WrongRecoveryKey`], [`KeyError::MalformedRecoveryKey`].
pub fn unwrap_with_recovery_key(
    blob: &KeyBlob,
    recovery_key: &str,
) -> Result<Zeroizing<Vec<u8>>, KeyError> {
    unwrap_recovery_slot(&blob.recovery, recovery_key)
}

/// `unwrapRecoverySlot`: a slot sealed with todo's labels opens with them, for good.
///
/// # Errors
/// [`KeyError::WrongRecoveryKey`], [`KeyError::MalformedRecoveryKey`].
pub fn unwrap_recovery_slot(
    slot: &RecoverySlot,
    recovery_key: &str,
) -> Result<Zeroizing<Vec<u8>>, KeyError> {
    let mk = if old_slot(slot.labels) {
        let key = recovery_wrapping_key(recovery_key, OLD_LABELS.recovery_key)?;
        open(
            key.as_slice(),
            &slot.nonce,
            &slot.ciphertext,
            OLD_AAD_RECOVERY,
        )
    } else {
        let key = recovery_wrapping_key(recovery_key, RECOVERY_LABEL)?;
        open(key.as_slice(), &slot.nonce, &slot.ciphertext, AAD_RECOVERY)
    };
    mk.ok_or(KeyError::WrongRecoveryKey)
}

/// `PASSKEY_PRF_INPUT`: the input of every passkey's PRF.
pub const PASSKEY_PRF_INPUT: &[u8] = b"ensydo unlock v1";

/// `passkeyWrappingKey`: `crypto_kdf(prfOutput, 1, context)` (`ensypkey`; todo's for an old slot).
///
/// # Errors
/// [`KeyError::WrongPasskey`] unless the PRF output has 32 bytes.
pub fn passkey_wrapping_key(prf_output: &[u8], context: &str) -> Result<Key, KeyError> {
    if prf_output.len() != KDF_KEY_BYTES {
        return Err(KeyError::WrongPasskey);
    }
    Ok(kdf_derive_from_key(1, context, prf_output)?)
}

fn passkey_aad(credential_id: &str) -> Vec<u8> {
    labelled("ensydo key blob v2 passkey", credential_id)
}

/// `wrapWithPasskey`.
///
/// # Errors
/// [`KeyError::WrongPasskey`] for a PRF output that isn't 32 bytes.
pub fn wrap_with_passkey(
    rng: &mut impl Random,
    master_key: &[u8],
    prf_output: &[u8],
    credential_id: &str,
) -> Result<PasskeySlot, KeyError> {
    let key = passkey_wrapping_key(prf_output, "ensypkey")?;
    let sealed = seal(rng, key.as_slice(), master_key, &passkey_aad(credential_id))?;
    Ok(RecoverySlot {
        nonce: sealed.nonce,
        ciphertext: sealed.ciphertext,
        labels: Some(Num),
    })
}

/// `unwrapWithPasskey`: a slot sealed with todo's labels opens with `old_prf_output` only.
///
/// # Errors
/// [`KeyError::WrongPasskey`].
pub fn unwrap_with_passkey(
    slot: &PasskeySlot,
    prf_output: &[u8],
    credential_id: &str,
    old_prf_output: Option<&[u8]>,
) -> Result<Zeroizing<Vec<u8>>, KeyError> {
    if old_slot(slot.labels) {
        let old = old_prf_output.ok_or(KeyError::WrongPasskey)?;
        return open_old_passkey_slot(slot, old, credential_id);
    }
    let key = passkey_wrapping_key(prf_output, "ensypkey")?;
    open(
        key.as_slice(),
        &slot.nonce,
        &slot.ciphertext,
        &passkey_aad(credential_id),
    )
    .ok_or(KeyError::WrongPasskey)
}

/// `AgentPairingPayloadSchema.owner`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentOwner {
    /// User ID.
    pub id: String,
    /// Their email, if the server shows it.
    pub email: Option<String>,
    /// X25519 public key, base64.
    pub public_key: String,
    /// X-Wing public key, base64.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kem_public_key: Option<String>,
}

/// `AgentPairingPayload`: what a pairing hands an agent, in the schema's field order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentPairingPayload {
    /// Always 1.
    pub v: Num<1>,
    /// The agent's ID.
    pub agent_id: String,
    /// The agent's master key, base64.
    pub master_key: String,
    /// What its owner called it (at most 200 UTF-16 code units).
    pub name: String,
    /// Its owner.
    pub owner: AgentOwner,
}

/// A code's (or API key's) two keys: `auth` (base64, the server keeps its hash) and `key`.
struct CodeKeys {
    auth: String,
    key: Key,
}

fn code_keys(secret: &[u8], ctx: &str) -> Result<CodeKeys, KeyError> {
    let auth = kdf_derive_from_key(1, ctx, secret)?;
    let key = kdf_derive_from_key(2, ctx, secret)?;
    Ok(CodeKeys {
        auth: to_base64(auth.as_slice()),
        key,
    })
}

/// `agentCodeKeys`.
fn agent_code_keys(code: &str) -> Result<CodeKeys, KeyError> {
    let secret = Zeroizing::new(
        from_base64_url(code.trim_matches(is_js_space)).map_err(|_| KeyError::WrongAgentCode)?,
    );
    if secret.len() != KDF_KEY_BYTES {
        return Err(KeyError::WrongAgentCode);
    }
    code_keys(&secret, "ensypair")
}

fn agent_pairing_aad(agent_id: &str) -> Vec<u8> {
    labelled("ensydo agent pairing v1", agent_id)
}

/// What `newAgentPairing` returns.
#[derive(Clone)]
pub struct AgentPairing {
    /// The code for the agent's machine (base64url, 32 random bytes).
    pub code: String,
    /// For the server.
    pub auth: String,
    /// The payload, sealed with the code's other key.
    pub sealed: SealedKey,
}

/// `newAgentPairing`.
///
/// # Errors
/// Only if the payload can't be written as JSON.
pub fn new_agent_pairing(
    rng: &mut impl Random,
    payload: &AgentPairingPayload,
) -> Result<AgentPairing, KeyError> {
    let secret = Zeroizing::new(rng.array::<KDF_KEY_BYTES>());
    let code = to_base64_url(secret.as_slice());
    let CodeKeys { auth, key } = agent_code_keys(&code)?;
    let json =
        Zeroizing::new(serde_json::to_vec(payload).map_err(|e| KeyError::Invalid(e.to_string()))?);
    let sealed = seal(
        rng,
        key.as_slice(),
        &json,
        &agent_pairing_aad(&payload.agent_id),
    )?;
    Ok(AgentPairing { code, auth, sealed })
}

/// `agentPairingAuth`.
///
/// # Errors
/// [`KeyError::WrongAgentCode`] for a malformed code.
pub fn agent_pairing_auth(code: &str) -> Result<String, KeyError> {
    Ok(agent_code_keys(code)?.auth)
}

/// `openAgentPairing`.
///
/// # Errors
/// [`KeyError::WrongAgentCode`] unless it was sealed with this code for `agent_id`.
pub fn open_agent_pairing(
    code: &str,
    agent_id: &str,
    sealed: &SealedKey,
) -> Result<AgentPairingPayload, KeyError> {
    let CodeKeys { key, .. } = agent_code_keys(code)?;
    let plain = open_sealed(key.as_slice(), sealed, &agent_pairing_aad(agent_id))
        .ok_or(KeyError::WrongAgentCode)?;
    pairing_payload(&plain, agent_id).ok_or(KeyError::WrongAgentCode)
}

/// A pairing's payload for `agent_id` (`AgentPairingPayloadSchema`), or `None`.
fn pairing_payload(plain: &[u8], agent_id: &str) -> Option<AgentPairingPayload> {
    // TextDecoder drops a BOM; `email` may be null but not missing (`v.nullable`).
    let plain = plain.strip_prefix("\u{feff}".as_bytes()).unwrap_or(plain);
    let value: serde_json::Value = serde_json::from_slice(plain).ok()?;
    value.pointer("/owner/email")?;
    let payload: AgentPairingPayload = serde_json::from_value(value).ok()?;
    let valid =
        from_base64(&payload.master_key).is_ok() && payload.name.encode_utf16().count() <= 200;
    (valid && payload.agent_id == agent_id).then_some(payload)
}

/// Secrets never show in `{:?}` (nothing logs keys).
macro_rules! redacted_debug {
    ($name:ident) => {
        impl std::fmt::Debug for $name {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str(concat!(stringify!($name), " { .. }"))
            }
        }
    };
}
pub(crate) use redacted_debug;
redacted_debug!(LoginKeyPair);
redacted_debug!(Identity);
redacted_debug!(AgentPairing);
redacted_debug!(NewApiKey);

/// `API_KEY_PREFIX`.
pub const API_KEY_PREFIX: &str = "ensydo_key_";

/// `apiKeyKeys`.
fn api_key_keys(api_key: &str) -> Result<CodeKeys, KeyError> {
    let text = api_key.trim_matches(is_js_space);
    let rest = text
        .strip_prefix(API_KEY_PREFIX)
        .ok_or(KeyError::WrongApiKey)?;
    let secret = Zeroizing::new(from_base64_url(rest).map_err(|_| KeyError::WrongApiKey)?);
    if secret.len() != KDF_KEY_BYTES {
        return Err(KeyError::WrongApiKey);
    }
    code_keys(&secret, "ensyakey")
}

fn api_key_aad(user_id: &str, key_id: &str) -> Vec<u8> {
    let mut aad = labelled("ensydo api key v1", user_id);
    aad.push(0);
    aad.extend_from_slice(key_id.as_bytes());
    aad
}

fn api_key_name_aad(key_id: &str) -> Vec<u8> {
    labelled("ensydo api key name v1", key_id)
}

/// `apiKeyNameKey`: `crypto_kdf(MK, 2, "ensyakey")`.
fn api_key_name_key(master_key: &[u8]) -> Result<Key, KeyError> {
    Ok(kdf_derive_from_key(2, "ensyakey", master_key)?)
}

/// What `newApiKey` returns.
#[derive(Clone)]
pub struct NewApiKey {
    /// Shown once.
    pub api_key: String,
    /// Its ID.
    pub id: String,
    /// For the server.
    pub auth: String,
    /// The master key, sealed with the key's other half.
    pub sealed: SealedKey,
    /// The name, sealed with a key from the master key.
    pub name: SealedKey,
}

/// `newApiKey`.
///
/// # Errors
/// For a master key that isn't 32 bytes.
pub fn new_api_key(
    rng: &mut impl Random,
    user_id: &str,
    master_key: &[u8],
    name: &str,
) -> Result<NewApiKey, KeyError> {
    let id = new_id(rng);
    let secret = Zeroizing::new(rng.array::<KDF_KEY_BYTES>());
    let api_key = format!("{API_KEY_PREFIX}{}", to_base64_url(secret.as_slice()));
    let CodeKeys { auth, key } = api_key_keys(&api_key)?;
    let sealed = seal(rng, key.as_slice(), master_key, &api_key_aad(user_id, &id))?;
    let name = seal_api_key_name(rng, master_key, &id, name)?;
    Ok(NewApiKey {
        api_key,
        id,
        auth,
        sealed,
        name,
    })
}

/// `apiKeyAuth`.
///
/// # Errors
/// [`KeyError::WrongApiKey`] for a malformed key.
pub fn api_key_auth(api_key: &str) -> Result<String, KeyError> {
    Ok(api_key_keys(api_key)?.auth)
}

/// `openApiKey`.
///
/// # Errors
/// [`KeyError::WrongApiKey`] unless it was sealed with this key for `user_id` and `key_id`.
pub fn open_api_key(
    api_key: &str,
    user_id: &str,
    key_id: &str,
    sealed: &SealedKey,
) -> Result<Zeroizing<Vec<u8>>, KeyError> {
    let CodeKeys { key, .. } = api_key_keys(api_key)?;
    match open_sealed(key.as_slice(), sealed, &api_key_aad(user_id, key_id)) {
        Some(mk) if mk.len() == KEY_BYTES => Ok(mk),
        _ => Err(KeyError::WrongApiKey),
    }
}

/// `sealApiKeyName`.
///
/// # Errors
/// For a master key that isn't 32 bytes.
pub fn seal_api_key_name(
    rng: &mut impl Random,
    master_key: &[u8],
    key_id: &str,
    name: &str,
) -> Result<SealedKey, KeyError> {
    let key = api_key_name_key(master_key)?;
    seal(
        rng,
        key.as_slice(),
        name.as_bytes(),
        &api_key_name_aad(key_id),
    )
}

/// `openApiKeyName`: `None` if it doesn't open.
///
/// Decoded as `TextDecoder` does: a leading BOM dropped, invalid UTF-8 as U+FFFD.
#[must_use]
pub fn open_api_key_name(master_key: &[u8], key_id: &str, sealed: &SealedKey) -> Option<String> {
    let key = api_key_name_key(master_key).ok()?;
    let plain = open_sealed(key.as_slice(), sealed, &api_key_name_aad(key_id))?;
    let plain = plain.strip_prefix("\u{feff}".as_bytes()).unwrap_or(&plain);
    Some(String::from_utf8_lossy(plain).into_owned())
}

/// `AGENT_KEY_PREFIX`.
pub const AGENT_KEY_PREFIX: &str = "ensydo_agent_";

/// `agentKeyKeys`.
fn agent_key_keys(agent_key: &str) -> Result<CodeKeys, KeyError> {
    let text = agent_key.trim_matches(is_js_space);
    let rest = text
        .strip_prefix(AGENT_KEY_PREFIX)
        .ok_or(KeyError::WrongApiKey)?;
    let secret = Zeroizing::new(from_base64_url(rest).map_err(|_| KeyError::WrongApiKey)?);
    if secret.len() != KDF_KEY_BYTES {
        return Err(KeyError::WrongApiKey);
    }
    code_keys(&secret, "ensyagky")
}

fn agent_key_aad(agent_id: &str, key_id: &str) -> Vec<u8> {
    let mut aad = labelled("ensydo agent key v1", agent_id);
    aad.push(0);
    aad.extend_from_slice(key_id.as_bytes());
    aad
}

/// What `newAgentKey` returns.
#[derive(Clone)]
pub struct NewAgentKey {
    /// Shown once.
    pub agent_key: String,
    /// Its ID.
    pub id: String,
    /// For the server.
    pub auth: String,
    /// The pairing payload, sealed with the key's other half.
    pub sealed: SealedKey,
    /// The name, sealed with a key from the agent's master key.
    pub name: SealedKey,
}
redacted_debug!(NewAgentKey);

/// `newAgentKey`: an agent key carrying `payload` (as a pairing does), named `name`.
///
/// # Errors
/// For a payload whose master key isn't 32 bytes of base64.
pub fn new_agent_key(
    rng: &mut impl Random,
    payload: &AgentPairingPayload,
    name: &str,
) -> Result<NewAgentKey, KeyError> {
    let id = new_id(rng);
    let secret = Zeroizing::new(rng.array::<KDF_KEY_BYTES>());
    let agent_key = format!("{AGENT_KEY_PREFIX}{}", to_base64_url(secret.as_slice()));
    let CodeKeys { auth, key } = agent_key_keys(&agent_key)?;
    let master_key = Zeroizing::new(from_base64(&payload.master_key)?);
    let json =
        Zeroizing::new(serde_json::to_vec(payload).map_err(|e| KeyError::Invalid(e.to_string()))?);
    let sealed = seal(
        rng,
        key.as_slice(),
        &json,
        &agent_key_aad(&payload.agent_id, &id),
    )?;
    let name = seal_api_key_name(rng, &master_key, &id, name)?;
    Ok(NewAgentKey {
        agent_key,
        id,
        auth,
        sealed,
        name,
    })
}

/// `agentKeyAuth`.
///
/// # Errors
/// [`KeyError::WrongApiKey`] for a malformed key.
pub fn agent_key_auth(agent_key: &str) -> Result<String, KeyError> {
    Ok(agent_key_keys(agent_key)?.auth)
}

/// `openAgentKey`.
///
/// # Errors
/// [`KeyError::WrongApiKey`] unless it was sealed with this key for `agent_id` and `key_id`.
pub fn open_agent_key(
    agent_key: &str,
    agent_id: &str,
    key_id: &str,
    sealed: &SealedKey,
) -> Result<AgentPairingPayload, KeyError> {
    let CodeKeys { key, .. } = agent_key_keys(agent_key)?;
    let plain = open_sealed(key.as_slice(), sealed, &agent_key_aad(agent_id, key_id))
        .ok_or(KeyError::WrongApiKey)?;
    pairing_payload(&plain, agent_id).ok_or(KeyError::WrongApiKey)
}

/// `sealKey`: a key sealed with another, bound to a context.
///
/// # Errors
/// For a wrapping key that isn't 32 bytes.
pub fn seal_key(
    rng: &mut impl Random,
    wrapping_key: &[u8],
    key: &[u8],
    context: &str,
) -> Result<SealedKey, KeyError> {
    seal(
        rng,
        wrapping_key,
        key,
        &labelled("ensydo sealed key v1", context),
    )
}

/// `openKey`.
#[must_use]
pub fn open_key(
    wrapping_key: &[u8],
    sealed: &SealedKey,
    context: &str,
) -> Option<Zeroizing<Vec<u8>>> {
    open_key_labelled(wrapping_key, sealed, context).map(|(key, _)| key)
}

/// `openKeyLabelled`: also says whether it was sealed with todo's label.
#[must_use]
pub fn open_key_labelled(
    wrapping_key: &[u8],
    sealed: &SealedKey,
    context: &str,
) -> Option<(Zeroizing<Vec<u8>>, bool)> {
    if let Some(key) = open_sealed(
        wrapping_key,
        sealed,
        &labelled("ensydo sealed key v1", context),
    ) {
        return Some((key, false));
    }
    open_sealed(
        wrapping_key,
        sealed,
        &labelled(OLD_LABELS.sealed_key, context),
    )
    .map(|key| (key, true))
}

/// `hashId`: BLAKE2b-128 of `label\0input`, keyed with `key` (or not), as a UUIDv8 with
/// `variant` in the top bits of its 9th byte (`keep` the bits left of the hash).
///
/// # Errors
/// For a key longer than 64 bytes.
pub fn hash_id(
    key: Option<&[u8]>,
    label: &str,
    input: &str,
    variant: u8,
    keep: u8,
) -> Result<String, KeyError> {
    let mut b = generichash16(&[&labelled(label, input)], key)?;
    b[6] = (b[6] & 0x0f) | 0x80;
    b[8] = (b[8] & keep) | variant;
    Ok(format_uuid(&b))
}

/// `derivedId`: an unkeyed derived UUID (variant 10).
///
/// # Errors
/// None in practice.
pub fn derived_id(label: &str, input: &str) -> Result<String, KeyError> {
    hash_id(None, label, input, 0x80, 0x3f)
}

/// `keyedId`: a derived UUID keyed with a secret (variant 110).
fn keyed_id(key: &[u8], label: &str, input: &str) -> Result<String, KeyError> {
    hash_id(Some(key), label, input, 0xc0, 0x1f)
}

fn with_epoch(space_id: &str, epoch: Option<&str>) -> String {
    match epoch {
        Some(e) if !e.is_empty() => format!("{space_id}:{e}"),
        _ => space_id.to_owned(),
    }
}

/// The record IDs of the personal space (`personalId`), keyed with the user's ID key
/// ([`derive_id_key`]); `keys.ts`'s `…RecordId` functions. `IdKeySource`'s engine form is the
/// caller's: pass the key.
pub mod record_ids {
    use super::{KeyError, keyed_id, with_epoch};

    /// `agentRecordId`.
    ///
    /// # Errors
    /// For an ID key longer than 64 bytes (as every function here).
    pub fn agent(id_key: &[u8], agent_id: &str) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo agent record", agent_id)
    }
    /// `keyRecordId`.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn key(id_key: &[u8], space_id: &str, version: u64) -> Result<String, KeyError> {
        keyed_id(
            id_key,
            "ensydo key record",
            &format!("{space_id}:{version}"),
        )
    }
    /// `profileKeyRecordId`.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn profile_key(id_key: &[u8], space_id: &str) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo profile key record", space_id)
    }
    /// A shopping list's section for a group of the shop, the `round`th time the list is one: the
    /// same on every member's device (MwduwHc4). `id_key`: the list's.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn shopping_section(id_key: &[u8], group: &str, round: u64) -> Result<String, KeyError> {
        keyed_id(
            id_key,
            "ensydo shopping section record",
            &format!("{group}:{round}"),
        )
    }
    /// `settingsRecordId`.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn settings(id_key: &[u8]) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo settings record", "")
    }
    /// `contactRecordId`.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn contact(id_key: &[u8], user_id: &str) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo contact record", user_id)
    }
    /// `readRecordId`.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn read(id_key: &[u8], item_id: &str) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo read record", item_id)
    }
    /// `followRecordId`.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn follow(id_key: &[u8], item_id: &str) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo follow record", item_id)
    }
    /// `notifyRecordId`.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn notify(id_key: &[u8], list_id: &str) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo notify record", list_id)
    }
    /// `listLayoutRecordId`: the view type this user picked for a list (6zRmgfRH).
    ///
    /// # Errors
    /// As [`agent`].
    pub fn list_layout(id_key: &[u8], list_id: &str) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo list layout record", list_id)
    }
    /// `seenRecordId` (an empty epoch counts as none, as TS's falsy check).
    ///
    /// # Errors
    /// As [`agent`].
    pub fn seen(id_key: &[u8], space_id: &str, epoch: Option<&str>) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo seen record", &with_epoch(space_id, epoch))
    }
    /// `lookedRecordId`.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn looked(id_key: &[u8], space_id: &str, epoch: Option<&str>) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo looked record", &with_epoch(space_id, epoch))
    }
    /// `reminderSeenRecordId`.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn reminder_seen(id_key: &[u8], item_id: &str) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo reminder seen record", item_id)
    }
    /// `deviceRecordId`.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn device(id_key: &[u8], device_id: &str) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo device record", device_id)
    }
    /// `habitLogRecordId`: keyed with the user's ID key or a list's.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn habit_log(
        key: &[u8],
        habit_id: &str,
        user_id: &str,
        year: i64,
    ) -> Result<String, KeyError> {
        keyed_id(
            key,
            "ensydo habit log record",
            &format!("{habit_id}:{user_id}:{year}"),
        )
    }
    /// `habitPrefsRecordId`.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn habit_prefs(id_key: &[u8], habit_id: &str) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo habit prefs record", habit_id)
    }
    /// `ownerRecordId`.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn owner(id_key: &[u8], list_id: &str) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo owner record", list_id)
    }
    /// `invitedRecordId`.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn invited(id_key: &[u8], list_id: &str, email: &str) -> Result<String, KeyError> {
        keyed_id(
            id_key,
            "ensydo invited record",
            &format!("{list_id}:{email}"),
        )
    }
    /// `expectedRecordId`.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn expected(id_key: &[u8], list_id: &str, from: &str) -> Result<String, KeyError> {
        keyed_id(
            id_key,
            "ensydo expected record",
            &format!("{list_id}:{from}"),
        )
    }
    /// What the user, as a list's owner, said of a person with this public key: when they invited
    /// them and when they were gone (`invite_times.rs`). `epoch`: of the identity keys.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn invite_times(
        id_key: &[u8],
        list_id: &str,
        user_id: &str,
        public_key: &str,
        epoch: u32,
    ) -> Result<String, KeyError> {
        keyed_id(
            id_key,
            "ensydo invite times record",
            &format!("{list_id}:{user_id}:{public_key}:{epoch}"),
        )
    }
    /// `viewLinkRecordId`.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn view_link(id_key: &[u8], list_id: &str) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo view link record", list_id)
    }
    /// `memberRecordId`: keyed with the list's ID key.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn member(list_id_key: &[u8], user_id: &str) -> Result<String, KeyError> {
        keyed_id(list_id_key, "ensydo member record", user_id)
    }
    /// `foldedAreaId`.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn folded_area(id_key: &[u8], list_id: &str) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo folded area record", list_id)
    }
    /// `personalAreaId`.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn personal_area(id_key: &[u8], personal_space: &str) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo personal area record", personal_space)
    }
    /// The list a restored one comes back as when the server deleted it meanwhile
    /// (`sync/engine/restored.rs`): the same on each of the user's devices.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn restored_list(id_key: &[u8], list_id: &str) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo restored list", list_id)
    }
    /// What a personal record deleted for good comes back as from a backup
    /// (`sync/engine/revived.rs`): the same on each of the user's devices.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn revived(id_key: &[u8], record_id: &str) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo revived record", record_id)
    }
    /// `placementRecordId`.
    ///
    /// # Errors
    /// As [`agent`].
    pub fn placement(id_key: &[u8], list_id: &str) -> Result<String, KeyError> {
        keyed_id(id_key, "ensydo placement record", list_id)
    }
}

/// `movedRecordId`: unkeyed, both IDs are the list's own.
///
/// # Errors
/// None in practice.
pub fn moved_record_id(record_id: &str, under_id: &str) -> Result<String, KeyError> {
    derived_id("ensydo moved record", &format!("{record_id}:{under_id}"))
}

/// What a list's record deleted for good comes back as from a backup
/// (`sync/engine/revived.rs`): the same for everyone in the list, so unkeyed.
///
/// # Errors
/// None in practice.
pub fn revived_id(record_id: &str, space_id: &str) -> Result<String, KeyError> {
    derived_id("ensydo revived record", &format!("{record_id}:{space_id}"))
}

/// `occurrenceRecordId`.
///
/// # Errors
/// None in practice.
pub fn occurrence_record_id(item_id: &str, date: &str, due_time: &str) -> Result<String, KeyError> {
    derived_id(
        "ensydo occurrence record",
        &format!("{item_id}:{date}:{due_time}"),
    )
}

/// The user's X25519 sharing key pair.
#[derive(Clone)]
pub struct Identity {
    /// Base64.
    pub public_key: String,
    /// libsodium's secret key (the hashed seed).
    pub secret_key: Key,
}

/// `deriveIdentity`: `crypto_box_seed_keypair(crypto_kdf(MK, 3, "ensyiden"))`.
///
/// # Errors
/// For a master key that isn't 32 bytes.
pub fn derive_identity(master_key: &[u8]) -> Result<Identity, KeyError> {
    let seed = kdf_derive_from_key(3, "ensyiden", master_key)?;
    let (public, secret_key) = box_seed_keypair(seed.as_slice())?;
    Ok(Identity {
        public_key: to_base64(&public),
        secret_key,
    })
}

/// `deriveReminderKey`: `crypto_kdf(MK, 1, "ensyrmnd")`.
///
/// # Errors
/// For a master key that isn't 32 bytes.
pub fn derive_reminder_key(master_key: &[u8]) -> Result<Key, KeyError> {
    Ok(kdf_derive_from_key(1, "ensyrmnd", master_key)?)
}

/// `reminderTokenWith`: BLAKE2b-128 keyed with the reminder key over the task's ID and the fire
/// time, in hex. `fire_at` is in milliseconds: a fire time given as text is the caller's
/// `Date.parse` (the shell parses dates).
///
/// # Errors
/// For a key longer than 64 bytes.
pub fn reminder_token(key: &[u8], item_id: &str, fire_at: i64) -> Result<String, KeyError> {
    let msg = format!("ensydo reminder\0{item_id}\0{fire_at}");
    Ok(to_hex(&generichash16(&[msg.as_bytes()], Some(key))?))
}

/// `fingerprint`: 32 hex digits in groups of 4, v2 over both keys, v1 over the X25519 key alone.
///
/// # Errors
/// For keys that aren't base64.
pub fn fingerprint(public_key: &str, kem_public_key: Option<&str>) -> Result<String, KeyError> {
    let public = from_base64(public_key)?;
    let hash = match kem_public_key.filter(|k| !k.is_empty()) {
        Some(kem) => generichash16(
            &[b"ensydo fingerprint v2\0", &public, &from_base64(kem)?],
            None,
        )?,
        None => generichash16(&[b"ensydo fingerprint\0", &public], None)?,
    };
    let hex = to_hex(&hash);
    let groups: Vec<&str> = (0..8).filter_map(|i| hex.get(i * 4..i * 4 + 4)).collect();
    Ok(groups.join(" "))
}

/// `deriveIdKey`: `crypto_kdf(MK, 1, "ensyrcid")`.
///
/// # Errors
/// For a master key that isn't 32 bytes.
pub fn derive_id_key(master_key: &[u8]) -> Result<Key, KeyError> {
    Ok(kdf_derive_from_key(1, "ensyrcid", master_key)?)
}

/// `listIdKeyFor`: a list's ID key as one of its members first sets it.
///
/// # Errors
/// For an ID key longer than 64 bytes.
pub fn list_id_key_for(id_key: &[u8], list_id: &str) -> Result<Key, KeyError> {
    Ok(generichash32(
        &[&labelled("ensydo list id key", list_id)],
        Some(id_key),
    )?)
}

/// `keyBlob`.
#[must_use]
pub fn key_blob(passphrase: UnlockSlot, recovery: RecoverySlot) -> KeyBlob {
    KeyBlob {
        v: Num,
        passphrase,
        recovery,
    }
}

#[cfg(test)]
mod tests {
    // TS spies on `crypto_pwhash` for these (keys.test.ts, "a device that can't allocate
    // 256 MiB"); the kernel can't make libsodium refuse, so they run the loop with a fake derive.
    use super::{DEFAULT_KDF, KdfParams, KeyError, MIB, step_down};

    fn device_with(mib: u64) -> impl FnMut(&KdfParams) -> Result<(u32, u64), KeyError> {
        move |kdf| {
            if kdf.memlimit > mib * MIB {
                Err(KeyError::KdfMemory)
            } else {
                Ok((kdf.opslimit, kdf.memlimit / MIB))
            }
        }
    }

    #[test]
    fn steps_down_on_a_device_that_cant_allocate_256_mib() {
        assert_eq!(
            step_down(DEFAULT_KDF, device_with(256)).unwrap().0,
            (3, 256)
        );
        let (ran, kdf) = step_down(DEFAULT_KDF, device_with(200)).unwrap();
        assert_eq!(ran, (6, 128));
        assert_eq!((kdf.opslimit, kdf.memlimit), (6, 128 * MIB));
        assert_eq!(step_down(DEFAULT_KDF, device_with(64)).unwrap().0, (12, 64));
    }

    #[test]
    fn fails_for_memory_when_not_even_the_floor_fits() {
        let mut tried = Vec::new();
        let out = step_down(DEFAULT_KDF, |kdf| {
            tried.push(kdf.memlimit / MIB);
            Err::<(), _>(KeyError::KdfMemory)
        });
        assert_eq!(out.err(), Some(KeyError::KdfMemory));
        assert_eq!(tried, [256, 128, 64]);
    }

    #[test]
    fn lets_other_errors_through() {
        let mut calls = 0;
        let out = step_down(DEFAULT_KDF, |_| {
            calls += 1;
            Err::<(), _>(KeyError::WrongPassphrase)
        });
        assert_eq!(out.err(), Some(KeyError::WrongPassphrase));
        assert_eq!(calls, 1);
    }
}
