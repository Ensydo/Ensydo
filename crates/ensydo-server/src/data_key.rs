//! The server's data key (`ENSYDO_DATA_KEY`).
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

/// The ID a database's first key has: the first byte of its values. A key that replaces another
/// gets the next one (`data_key_change.rs`).
pub const FIRST_KEY_ID: u8 = 1;
const IV_BYTES: usize = 12;
const TAG_BYTES: usize = 16;

/// How to make one, for the error messages and the docs: `MAKE_DATA_KEY`.
pub const MAKE_DATA_KEY: &str = "openssl rand -base64 32";

/// Why a key or a sealed value was refused: `DataKeyError`.
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
#[error("{0}")]
pub struct DataKeyError(pub String);

/// The three keys made from one secret: `DataKey`; with the ID the database gave it, and the
/// lookup subkeys of the keys it had before (`data_key_check.rs` reads both at start).
#[derive(Clone)]
pub struct DataKey {
    id: u8,
    retired: Vec<RetiredLookup>,
    seal: Zeroizing<[u8; 32]>,
    lookup: Zeroizing<[u8; 32]>,
    check: Zeroizing<[u8; 32]>,
}

/// The lookup subkey of a key the database had before: only for the values that can't be computed
/// again ([`DataKey::lookup_all`]). It opens nothing.
#[derive(Clone)]
pub(crate) struct RetiredLookup {
    /// The ID that key's values had.
    pub(crate) id: u8,
    /// Its lookup subkey.
    pub(crate) key: Zeroizing<[u8; 32]>,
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

fn aad(id: u8, context: &str) -> Vec<u8> {
    let mut aad = vec![id];
    aad.extend_from_slice(context.as_bytes());
    aad
}

fn mac(id: u8, key: &[u8; 32], data: &[u8]) -> Result<Vec<u8>, DataKeyError> {
    let mut mac =
        Hmac::<Sha256>::new_from_slice(key).map_err(|_| DataKeyError("bad key".into()))?;
    mac.update(data);
    let mut out = vec![id];
    out.extend_from_slice(&mac.finalize().into_bytes());
    Ok(out)
}

/// A value hashed under an earlier key, hashed once more (its own domain, `rekeyed`).
fn rekey(id: u8, key: &[u8; 32], stored: &[u8]) -> Result<Vec<u8>, DataKeyError> {
    let mut data = b"rekeyed\0".to_vec();
    data.extend_from_slice(stored);
    mac(id, key, &data)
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
            id: FIRST_KEY_ID,
            retired: Vec::new(),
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

    /// This key as the database knows it: its ID, and the keys used before it (oldest first).
    pub(crate) fn in_database(&self, id: u8, retired: Vec<RetiredLookup>) -> Self {
        Self {
            id,
            retired,
            ..self.clone()
        }
    }

    /// The ID its values start with.
    #[must_use]
    pub fn id(&self) -> u8 {
        self.id
    }

    /// The keys used before this one, oldest first.
    pub(crate) fn retired(&self) -> &[RetiredLookup] {
        &self.retired
    }

    /// This key's lookup subkey, to be kept once another key replaces it.
    pub(crate) fn retire(&self) -> RetiredLookup {
        RetiredLookup {
            id: self.id,
            key: self.lookup.clone(),
        }
    }

    /// Whether both were made from the same secret.
    #[must_use]
    pub fn same_secret(&self, other: &Self) -> bool {
        self.check == other.check
    }

    /// `value` sealed under `context` with a random IV: key ID, IV, ciphertext, tag (`seal`).
    ///
    /// # Errors
    /// Only if AES-GCM refuses (it doesn't for these sizes).
    pub fn seal(&self, context: &str, value: &[u8]) -> Result<Vec<u8>, DataKeyError> {
        let iv: [u8; IV_BYTES] = crate::random::bytes();
        let cipher = Aes256Gcm::new_from_slice(self.seal.as_ref())
            .map_err(|_| DataKeyError("bad key".into()))?;
        let aad = aad(self.id, context);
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
        out.push(self.id);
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
        if sealed.len() < 1 + IV_BYTES + TAG_BYTES || sealed.first() != Some(&self.id) {
            return Err(refused());
        }
        let iv = sealed.get(1..=IV_BYTES).ok_or_else(refused)?;
        let body = sealed.get(1 + IV_BYTES..).ok_or_else(refused)?;
        let cipher = Aes256Gcm::new_from_slice(self.seal.as_ref())
            .map_err(|_| DataKeyError("bad key".into()))?;
        let nonce: [u8; IV_BYTES] = iv.try_into().map_err(|_| refused())?;
        let aad = aad(self.id, context);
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

    /// The lookup value of `value` in `domain` (`email`, `sub`, `trial`, `limit`, `backup`): key
    /// ID + HMAC. `lookup`.
    ///
    /// # Errors
    /// Never in practice (HMAC takes any key length).
    pub fn lookup(&self, domain: &str, value: &str) -> Result<Vec<u8>, DataKeyError> {
        mac(
            self.id,
            &self.lookup,
            format!("{domain}\0{value}").as_bytes(),
        )
    }

    /// Every form the lookup value of `value` can have in a column whose values can't be computed
    /// again: this key's, and what each key used before left, hashed again by every key after it.
    ///
    /// # Errors
    /// As [`DataKey::lookup`].
    pub fn lookup_all(&self, domain: &str, value: &str) -> Result<Vec<Vec<u8>>, DataKeyError> {
        let mut all = vec![self.lookup(domain, value)?];
        let mut rest = self.retired.as_slice();
        while let Some((first, later)) = rest.split_first() {
            let old = mac(
                first.id,
                &first.key,
                format!("{domain}\0{value}").as_bytes(),
            )?;
            all.push(self.rekeyed_through(later, old)?);
            rest = later;
        }
        Ok(all)
    }

    /// What `stored`, a value from before the first key, is now: hashed by every key a change
    /// brought. The value itself while the key was never changed.
    ///
    /// # Errors
    /// As [`DataKey::lookup`].
    pub fn rekeyed_unkeyed(&self, stored: Vec<u8>) -> Result<Vec<u8>, DataKeyError> {
        match self.retired.split_first() {
            None => Ok(stored),
            Some((_, later)) => self.rekeyed_through(later, stored),
        }
    }

    fn rekeyed_through(
        &self,
        later: &[RetiredLookup],
        stored: Vec<u8>,
    ) -> Result<Vec<u8>, DataKeyError> {
        let mut value = stored;
        for key in later {
            value = rekey(key.id, &key.key, &value)?;
        }
        self.rekeyed(&value)
    }

    /// A stored value of the key before this one, hashed again with this one.
    ///
    /// # Errors
    /// As [`DataKey::lookup`].
    pub fn rekeyed(&self, stored: &[u8]) -> Result<Vec<u8>, DataKeyError> {
        rekey(self.id, &self.lookup, stored)
    }

    /// The value `data_key_check` keeps: an HMAC of a constant, never the key. `check`.
    ///
    /// # Errors
    /// Never in practice.
    pub fn check(&self) -> Result<Vec<u8>, DataKeyError> {
        mac(self.id, &self.check, b"ensydo data key check")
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
    fn another_id_is_another_value() {
        let first = key();
        let second = key().in_database(2, Vec::new());
        let sealed = second.seal_email("a@example.test").unwrap();
        assert_eq!(sealed.first(), Some(&2));
        assert_eq!(second.open_email(&sealed).unwrap(), "a@example.test");
        assert!(first.open_email(&sealed).is_err());
        // The ID is authenticated, not only compared.
        let mut relabelled = sealed;
        if let Some(id) = relabelled.first_mut() {
            *id = 1;
        }
        assert!(first.open_email(&relabelled).is_err());
        assert_eq!(second.check().unwrap().first(), Some(&2));
        assert_eq!(second.check().unwrap()[1..], first.check().unwrap()[1..]);
    }

    #[test]
    fn values_hashed_again_at_each_change_are_found() {
        let a = DataKey::new(&[1; 32]).unwrap();
        let b = DataKey::new(&[2; 32])
            .unwrap()
            .in_database(2, vec![a.retire()]);
        // Back to the first key, with its old ID.
        let again = a.in_database(1, vec![a.retire(), b.retire()]);
        let from_a = a.lookup("backup", "x").unwrap();
        let from_b = b.lookup("backup", "x").unwrap();
        let unkeyed = vec![9; 32];

        assert_eq!(a.lookup_all("backup", "x").unwrap(), vec![from_a.clone()]);
        assert_eq!(a.rekeyed_unkeyed(unkeyed.clone()).unwrap(), unkeyed);
        assert_eq!(
            b.lookup_all("backup", "x").unwrap(),
            vec![from_b.clone(), b.rekeyed(&from_a).unwrap()]
        );
        assert_eq!(
            again.lookup_all("backup", "x").unwrap(),
            vec![
                from_a.clone(),
                again.rekeyed(&b.rekeyed(&from_a).unwrap()).unwrap(),
                again.rekeyed(&from_b).unwrap(),
            ]
        );
        assert_eq!(
            again.rekeyed_unkeyed(unkeyed.clone()).unwrap(),
            again.rekeyed(&b.rekeyed(&unkeyed).unwrap()).unwrap()
        );
        assert!(!b.lookup_all("trial", "x").unwrap().contains(&from_b));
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
