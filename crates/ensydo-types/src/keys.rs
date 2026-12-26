//! Key blobs and their slots (`packages/kernel/src/data/protocol.ts`), JSON, in their valibot schema's
//! field order: as the client writes them (PUT /api/keys) and as they're sealed. GET /api/keys
//! answers with the blob as Postgres' `jsonb` stored it, which reorders keys (shorter first):
//! the same values, other bytes.

use serde::de::{Error as _, Unexpected};
use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::js::{Num, True};

/// `KdfParamsSchema.alg`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum KdfAlg {
    /// Argon2id, version 1.3 (libsodium's `crypto_pwhash` default).
    #[serde(rename = "argon2id13")]
    Argon2id13,
}

/// `KdfParamsSchema`: Argon2id parameters of a slot.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct KdfParams {
    /// The algorithm.
    pub alg: KdfAlg,
    /// Passes (1–64).
    pub opslimit: u32,
    /// Memory in bytes (8 KiB – 1 GiB).
    pub memlimit: u64,
}

/// `PassphraseSlotSchema`: the master key encrypted with a key derived from the passphrase.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PassphraseSlot {
    /// How the key was derived.
    pub kdf: KdfParams,
    /// Base64.
    pub salt: String,
    /// Base64.
    pub nonce: String,
    /// Base64.
    pub ciphertext: String,
    /// 2: sealed with Ensydo's labels; none: todo's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub labels: Option<Num<2>>,
}

/// `RecoverySlotSchema`: the master key encrypted with a key derived from the recovery key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecoverySlot {
    /// Base64.
    pub nonce: String,
    /// Base64.
    pub ciphertext: String,
    /// 2: sealed with Ensydo's labels; none: todo's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub labels: Option<Num<2>>,
}

/// `PasskeySlotSchema`: the master key encrypted with a key from a passkey's PRF output.
pub type PasskeySlot = RecoverySlot;

/// `LoginSlotSchema`: password accounts' slot, opened with the login password's wrapKey.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoginSlot {
    /// Always `true`.
    pub login: True,
    /// The Argon2id parameters the wrapKey was derived with; none: `LOGIN_KDF`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kdf: Option<KdfParams>,
    /// Base64.
    pub nonce: String,
    /// Base64.
    pub ciphertext: String,
    /// 2: sealed with Ensydo's labels; none: todo's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub labels: Option<Num<2>>,
}

/// `KeyBlobSchema.passphrase`: `v.union([PassphraseSlotSchema, LoginSlotSchema])`, tried in
/// that order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum UnlockSlot {
    /// A passphrase (accounts from before login passwords unlocked).
    Passphrase(PassphraseSlot),
    /// The login password.
    Login(LoginSlot),
}

/// `KeyBlobSchema`: the passphrase (or login password) or the recovery key unlocks the master
/// key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyBlob {
    /// Always 2.
    pub v: Num<2>,
    /// The everyday slot.
    pub passphrase: UnlockSlot,
    /// The recovery key's slot.
    pub recovery: RecoverySlot,
}

/// `KeysResponse`: GET /api/keys (its values; see the module doc for its key order).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeysResponse {
    /// The blob.
    pub blob: KeyBlob,
    /// Counts updates; pass it back to update the blob.
    pub rev: u64,
}

/// `PutKeysSchema`: PUT /api/keys, byte for byte. `rev` 0 creates the blob, otherwise it must
/// match.
pub type PutKeys = KeysResponse;

/// `LoginParamsSchema.labels`: `v.picklist([1, 2])`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum LoginLabels {
    /// The server's hash or the login slot may be from todo's labels: derive both.
    Legacy,
    /// Ensydo's labels only.
    Ensydo,
}

impl Serialize for LoginLabels {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_u8(match self {
            LoginLabels::Legacy => 1,
            LoginLabels::Ensydo => 2,
        })
    }
}

impl<'de> Deserialize<'de> for LoginLabels {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        match u64::deserialize(d)? {
            1 => Ok(LoginLabels::Legacy),
            2 => Ok(LoginLabels::Ensydo),
            n => Err(D::Error::invalid_value(Unexpected::Unsigned(n), &"1 or 2")),
        }
    }
}

/// `LoginParamsSchema`: POST /api/auth/password/params.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct LoginParams {
    /// What the login keys are derived with.
    pub kdf: KdfParams,
    /// Which labels the server's hash and the login slot may be from.
    pub labels: LoginLabels,
}
