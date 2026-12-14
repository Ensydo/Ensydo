//! The server's data key (`ENSYDO_DATA_KEY`): a port of `apps/server/src/data-key.ts`.
//!
//! What the server must know about people but shouldn't keep in plain (email addresses, login
//! IDs, two-step secrets) is stored sealed with it, and found again by a keyed hash (HMAC), so a
//! dump alone doesn't say who the users are. HKDF-SHA-256 makes three keys of the one secret:
//! AES-256-GCM for sealed values, HMAC-SHA-256 for lookups, and one for the check value the
//! database keeps (`data_key_check`). Every stored value starts with the key's ID (one byte).
//! Fixtures: computed with Node's `crypto` as data-key.ts does (the tests below).

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use base64ct::{Base64, Encoding};
use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use sha2::Sha256;
use zeroize::Zeroizing;

/// The ID the current key's values carry (their first byte): `DATA_KEY_ID`.
pub const DATA_KEY_ID: u8 = 1;
const IV_BYTES: usize = 12;
const TAG_BYTES: usize = 16;

/// How to make one, for the error messages and the docs: `MAKE_DATA_KEY`.
pub const MAKE_DATA_KEY: &str = "openssl rand -base64 32";

/// Why a key or a sealed value was refused: `DataKeyError`.
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
#[error("{0}")]
pub struct DataKeyError(pub String);

/// The three keys made from one secret: `DataKey`.
#[derive(Clone)]
pub struct DataKey {
    seal: Zeroizing<[u8; 32]>,
    lookup: Zeroizing<[u8; 32]>,
    check: Zeroizing<[u8; 32]>,
}

impl std::fmt::Debug for DataKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("DataKey(..)")
    }
}

fn derive(secret: &[u8], info: &str) -> Result<Zeroizing<[u8; 32]>, DataKeyError> {
    let mut out = Zeroizing::new([0u8; 32]);
    Hkdf::<Sha256>::new(Some(&[]), secret)
        .expand(format!("ensydo data key\0{info}").as_bytes(), out.as_mut())
        .map_err(|_| DataKeyError("can't derive".into()))?;
    Ok(out)
}

fn aad(context: &str) -> Vec<u8> {
    let mut aad = vec![DATA_KEY_ID];
    aad.extend_from_slice(context.as_bytes());
    aad
}

impl DataKey {
    /// The keys from a 32-byte secret: `new DataKey(secret)`.
    ///
    /// # Errors
    /// The secret isn't 32 bytes.
    pub fn new(secret: &[u8]) -> Result<Self, DataKeyError> {
        if secret.len() != 32 {
            return Err(DataKeyError("must be 32 bytes".into()));
        }
        Ok(Self {
            seal: derive(secret, "seal")?,
            lookup: derive(secret, "lookup")?,
            check: derive(secret, "check")?,
        })
    }

    /// The key from its setting's value (base64, standard or URL-safe, of 32 bytes):
    /// `parseDataKey`.
    ///
    /// # Errors
    /// Not base64, or not 32 bytes; the message is TS's.
    pub fn parse(value: &str) -> Result<Self, DataKeyError> {
        let text = value.trim();
        let body = text.trim_end_matches('=');
        let valid = !body.is_empty()
            && text.len() - body.len() <= 2
            && body
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'_' | b'-'));
        if !valid {
            return Err(DataKeyError("is not base64".into()));
        }
        let standard: String = body
            .chars()
            .map(|c| match c {
                '-' => '+',
                '_' => '/',
                c => c,
            })
            .collect();
        // Node's Buffer.from(…, 'base64') is lenient about padding: decode without it.
        let bytes = base64ct::Base64Unpadded::decode_vec(&standard)
            .map_err(|_| DataKeyError("is not base64".into()))?;
        if bytes.len() != 32 {
            return Err(DataKeyError(format!(
                "must be 32 bytes in base64, this one is {}",
                bytes.len()
            )));
        }
        Self::new(&bytes)
    }

    /// `value` sealed under `context` with a random IV: key ID, IV, ciphertext, tag (`seal`).
    ///
    /// # Errors
    /// Only if AES-GCM refuses (it doesn't for these sizes).
    pub fn seal(&self, context: &str, value: &[u8]) -> Result<Vec<u8>, DataKeyError> {
        let iv: [u8; IV_BYTES] = crate::random::bytes();
        let cipher = Aes256Gcm::new_from_slice(self.seal.as_ref())
            .map_err(|_| DataKeyError("bad key".into()))?;
        let aad = aad(context);
        let sealed = cipher
            .encrypt(
                &Nonce::from(iv),
                Payload {
                    msg: value,
                    aad: &aad,
                },
            )
            .map_err(|_| DataKeyError("can't seal".into()))?;
        let mut out = Vec::with_capacity(1 + IV_BYTES + sealed.len());
        out.push(DATA_KEY_ID);
        out.extend_from_slice(&iv);
        out.extend_from_slice(&sealed);
        Ok(out)
    }

    /// `value` sealed with a random IV: `seal`.
    ///
    /// # Errors
    /// What `seal` sealed: `open`.
    ///
    /// # Errors
    /// Another key, another context or a changed value.
    pub fn open(&self, context: &str, sealed: &[u8]) -> Result<Vec<u8>, DataKeyError> {
        let refused = || DataKeyError("not sealed with this key".into());
        if sealed.len() < 1 + IV_BYTES + TAG_BYTES || sealed.first() != Some(&DATA_KEY_ID) {
            return Err(refused());
        }
        let iv = sealed.get(1..=IV_BYTES).ok_or_else(refused)?;
        let body = sealed.get(1 + IV_BYTES..).ok_or_else(refused)?;
        let cipher = Aes256Gcm::new_from_slice(self.seal.as_ref())
            .map_err(|_| DataKeyError("bad key".into()))?;
        let nonce: [u8; IV_BYTES] = iv.try_into().map_err(|_| refused())?;
        let aad = aad(context);
        cipher
            .decrypt(
                &Nonce::from(nonce),
                Payload {
                    msg: body,
                    aad: &aad,
                },
            )
            .map_err(|_| DataKeyError("unsupported state or unable to authenticate data".into()))
    }

    /// What `seal` sealed, as text: `openText`.
    ///
    /// # Errors
    /// As [`DataKey::open`], or not UTF-8.
    pub fn open_text(&self, context: &str, sealed: &[u8]) -> Result<String, DataKeyError> {
        String::from_utf8(self.open(context, sealed)?).map_err(|_| DataKeyError("not UTF-8".into()))
    }

    fn mac(key: &[u8; 32], data: &[u8]) -> Result<Vec<u8>, DataKeyError> {
        let mut mac =
            Hmac::<Sha256>::new_from_slice(key).map_err(|_| DataKeyError("bad key".into()))?;
        mac.update(data);
        let mut out = vec![DATA_KEY_ID];
        out.extend_from_slice(&mac.finalize().into_bytes());
        Ok(out)
    }

    /// The lookup value of `value` in `domain` (`email`, `sub`, `trial`, `limit`, `backup`): key
    /// ID + HMAC. `lookup`.
    ///
    /// # Errors
    /// Never in practice (HMAC takes any key length).
    pub fn lookup(&self, domain: &str, value: &str) -> Result<Vec<u8>, DataKeyError> {
        Self::mac(&self.lookup, format!("{domain}\0{value}").as_bytes())
    }

    /// The value `data_key_check` keeps: an HMAC of a constant, never the key. `check`.
    ///
    /// # Errors
    /// Never in practice.
    pub fn check(&self) -> Result<Vec<u8>, DataKeyError> {
        Self::mac(&self.check, b"ensydo data key check")
    }

    /// `users.email_hmac` and the other email lookup columns: `emailLookup` (lower case,
    /// trimmed: `lookupEmail`).
    ///
    /// # Errors
    /// As [`DataKey::lookup`].
    pub fn email_lookup(&self, email: &str) -> Result<Vec<u8>, DataKeyError> {
        self.lookup("email", &email.trim().to_lowercase())
    }

    /// A sealed email for an `email_enc` column: `sealEmail`.
    ///
    /// # Errors
    /// As [`DataKey::seal`].
    pub fn seal_email(&self, email: &str) -> Result<Vec<u8>, DataKeyError> {
        self.seal("email", email.as_bytes())
    }

    /// The email back from an `email_enc` column: `openEmail`.
    ///
    /// # Errors
    /// As [`DataKey::open_text`].
    pub fn open_email(&self, sealed: &[u8]) -> Result<String, DataKeyError> {
        self.open_text("email", sealed)
    }
}

/// Base64 of bytes (Node's `toString('base64')`), for tests and logs of non-secrets.
#[must_use]
pub fn base64(bytes: &[u8]) -> String {
    Base64::encode_string(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    /// test/env.ts's TEST_DATA_KEY: 32 bytes of 7.
    fn key() -> DataKey {
        DataKey::parse(&base64(&[7; 32])).unwrap()
    }

    #[test]
    fn lookups_and_the_check_value_are_node_s() {
        let k = key();
        assert_eq!(
            hex(&k.email_lookup(" A@Example.test ").unwrap()),
            "012e5ac6a6426a9630547bc14ce4969a2b234ead0d495daef1eef67d1b3ab7be1d"
        );
        assert_eq!(
            hex(&k.check().unwrap()),
            "0194a3ee210bb88d1289081e12b4b960c6f5806a891dbcea9e3689b472a9c003be"
        );
    }

    #[test]
    fn seals_as_node_and_opens_what_node_sealed() {
        let k = key();
        // Sealed by data-key.ts with this key: Rust opens it (same key, layout and AAD).
        let node = "01010101010101010101010101feec8316784461acfb992bc284e23be3e9c059158d54699bbee4126203b8";
        let node: Vec<u8> = node
            .as_bytes()
            .chunks(2)
            .map(|pair| u8::from_str_radix(std::str::from_utf8(pair).unwrap(), 16).unwrap())
            .collect();
        assert_eq!(k.open_email(&node).unwrap(), "a@example.test");
        assert!(k.open_text("other", &node).is_err());
        let sealed = k.seal_email("a@example.test").unwrap();
        assert_eq!(k.open_email(&sealed).unwrap(), "a@example.test");
        assert!(k.open_text("totp:x", &sealed).is_err());
        let mut changed = sealed.clone();
        if let Some(last) = changed.last_mut() {
            *last ^= 1;
        }
        assert!(k.open_email(&changed).is_err());
        assert!(k.open_email(&sealed[..20]).is_err());
    }

    #[test]
    fn parses_keys_as_parse_data_key() {
        assert!(DataKey::parse("CQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQk=").is_ok());
        // URL-safe, unpadded.
        assert!(DataKey::parse("CQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQk").is_ok());
        assert_eq!(
            DataKey::parse("not base64!").unwrap_err().0,
            "is not base64"
        );
        assert_eq!(
            DataKey::parse("CQkJ").unwrap_err().0,
            "must be 32 bytes in base64, this one is 3"
        );
    }
}
