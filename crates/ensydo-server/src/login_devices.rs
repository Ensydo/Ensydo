//! Device tokens for password login (a "device cookie"): a port of
//! `apps/server/src/login-devices.ts`. `<nonce>.<mac>`, the mac by the data key's lookup HMAC
//! over the address and nonce, so the server keeps no state. A token only says "this device
//! knew the password once": it signs nobody in.

use base64ct::{Base64UrlUnpadded, Encoding};
use subtle::ConstantTimeEq as _;

use crate::data_key::{DataKey, DataKeyError};

fn mac(key: &DataKey, email: &str, nonce: &str) -> Result<String, DataKeyError> {
    let value = format!("{}\0{nonce}", email.to_lowercase());
    Ok(Base64UrlUnpadded::encode_string(
        &key.lookup("login-device", &value)?,
    ))
}

fn token_with(key: &DataKey, email: &str, nonce: [u8; 16]) -> Result<String, DataKeyError> {
    let nonce = Base64UrlUnpadded::encode_string(&nonce);
    let mac = mac(key, email, &nonce)?;
    Ok(format!("{nonce}.{mac}"))
}

/// A new device token for `email`: `newLoginDevice`.
///
/// # Errors
/// The data key can't make the mac (never in practice).
pub fn new_login_device(key: &DataKey, email: &str) -> Result<String, DataKeyError> {
    token_with(key, email, crate::random::bytes())
}

/// Whether `token` is a device token for `email`: `isLoginDevice`.
#[must_use]
pub fn is_login_device(key: &DataKey, email: &str, token: Option<&str>) -> bool {
    let mut parts = token.unwrap_or("").split('.');
    let (Some(nonce), Some(given), None) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    if nonce.is_empty() || given.is_empty() {
        return false;
    }
    let Ok(want) = mac(key, email, nonce) else {
        return false;
    };
    bool::from(want.as_bytes().ct_eq(given.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// test/env.ts's TEST_DATA_KEY: 32 bytes of 7.
    fn key() -> DataKey {
        DataKey::new(&[7; 32]).unwrap()
    }

    // Node: HKDF-SHA-256 and HMAC as data-key.ts does, with the nonce bytes 0..16.
    const NODE: &str = "AAECAwQFBgcICQoLDA0ODw.AQ_0f4TYiIiaVs0UVOyVCDStwHJNRyDhV25phZWcOFH3";

    #[test]
    fn a_token_made_in_node_verifies() {
        assert!(is_login_device(&key(), "a@example.test", Some(NODE)));
        // The address counts lower-cased.
        assert!(is_login_device(&key(), "A@Example.test", Some(NODE)));
        assert!(!is_login_device(&key(), "b@example.test", Some(NODE)));
        let nonce: [u8; 16] = core::array::from_fn(|i| u8::try_from(i).unwrap());
        assert_eq!(token_with(&key(), "a@example.test", nonce).unwrap(), NODE);
    }

    #[test]
    fn new_tokens_verify_and_malformed_ones_do_not() {
        let token = new_login_device(&key(), "a@example.test").unwrap();
        assert!(is_login_device(&key(), "a@example.test", Some(&token)));
        assert_ne!(token, new_login_device(&key(), "a@example.test").unwrap());
        assert!(!is_login_device(&key(), "a@example.test", None));
        assert!(!is_login_device(&key(), "a@example.test", Some("")));
        assert!(!is_login_device(&key(), "a@example.test", Some("x.")));
        assert!(!is_login_device(&key(), "a@example.test", Some(".y")));
        assert!(!is_login_device(
            &key(),
            "a@example.test",
            Some(&format!("{token}.z"))
        ));
        assert!(!is_login_device(&key(), "a@example.test", Some("x.y")));
    }
}
