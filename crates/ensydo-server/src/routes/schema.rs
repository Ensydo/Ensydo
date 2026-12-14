//! The bits of the routes' valibot schemas the Rust routes check by hand (routes/context.ts and
//! @ensydo/core's protocol): what a body field must look like, and the message for one that
//! doesn't.

use ensydo_types::keys::PutKeys;
use serde::Deserialize;

use crate::error::ApiError;

/// A JS string's `length`: UTF-16 code units, which valibot's `minLength`/`maxLength` count.
#[must_use]
pub fn js_len(value: &str) -> usize {
    value.encode_utf16().count()
}

/// valibot's `EMAIL_REGEX`:
/// `/^[\w+-]+(?:\.[\w+-]+)*@[\da-zA-Z]+(?:[.-][\da-zA-Z]+)*\.[a-zA-Z]{2,}$/u`.
fn valid_email(value: &str) -> bool {
    let Some((local, domain)) = value.split_once('@') else {
        return false;
    };
    let word = |c: char| c.is_ascii_alphanumeric() || matches!(c, '_' | '+' | '-');
    let local_ok = local
        .split('.')
        .all(|part| !part.is_empty() && part.chars().all(word));
    let Some((head, tld)) = domain.rsplit_once('.') else {
        return false;
    };
    // `[\da-zA-Z]+(?:[.-][\da-zA-Z]+)*`: alphanumeric runs joined by single dots or hyphens.
    let head_ok = head
        .split(['.', '-'])
        .all(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_alphanumeric()));
    let tld_ok = tld.len() >= 2 && tld.chars().all(|c| c.is_ascii_alphabetic());
    local_ok && head_ok && tld_ok
}

/// `EmailSchema`: trimmed, lower-cased, at most 254 characters, an address.
///
/// # Errors
/// Not an address.
pub fn email(value: &str) -> Result<String, ApiError> {
    let email = crate::config::js::trim(value).to_lowercase();
    if js_len(&email) > 254 || !valid_email(&email) {
        return Err(ApiError::Invalid("Invalid email".into()));
    }
    Ok(email)
}

/// `LocaleSchema`: `'en' | 'de'`.
///
/// # Errors
/// Another value.
pub fn locale(value: Option<&str>) -> Result<Option<&str>, ApiError> {
    match value {
        None => Ok(None),
        Some(l @ ("en" | "de")) => Ok(Some(l)),
        Some(_) => Err(ApiError::Invalid(
            "Invalid type: Expected (\"en\" | \"de\")".into(),
        )),
    }
}

/// `v.pipe(v.string(), v.maxLength(max))`
///
/// # Errors
/// Longer than `max`.
pub fn at_most(value: &str, max: usize, what: &str) -> Result<(), ApiError> {
    if js_len(value) > max {
        return Err(ApiError::Invalid(format!("{what}: Invalid length")));
    }
    Ok(())
}

/// The invitation tokens' and join handles' shape: 32 random bytes, base64url (43 characters).
#[must_use]
pub fn token43(value: &str) -> bool {
    value.len() == 43
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// core's `SIGNUP_REF`: `/^[a-z0-9][a-z0-9-]{0,39}$/`.
#[must_use]
pub fn signup_ref(value: &str) -> bool {
    let mut bytes = value.bytes();
    bytes
        .next()
        .is_some_and(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        && value.len() <= 40
        && bytes.all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// `UuidSchema`: valibot's `uuid` (`/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i`), the
/// hyphenated form only.
///
/// # Errors
/// Not one.
pub fn uuid(value: &str, what: &str) -> Result<uuid::Uuid, ApiError> {
    let shaped = value.len() == 36
        && value.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_hexdigit(),
        });
    shaped
        .then(|| uuid::Uuid::parse_str(value).ok())
        .flatten()
        .ok_or_else(|| ApiError::Invalid(format!("{what}: Invalid UUID")))
}

/// 32 bytes as 43 base64 (or base64url) characters, with `=` after them in base64
/// (`/^[A-Za-z0-9+/]{43}=$/`) and none in base64url. Read as Node's `Buffer.from` does: the last
/// character's two spare bits are ignored, where a strict decoder refuses them.
#[must_use]
pub fn base64_key32(value: &str, url: bool) -> Option<[u8; 32]> {
    use base64ct::{Base64, Base64UrlUnpadded, Encoding};
    const STD: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const URL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let alphabet = if url { URL } else { STD };
    let chars = if url { value } else { value.strip_suffix('=')? };
    if chars.len() != 43 {
        return None;
    }
    let (head, last) = chars.split_at(42);
    let last = alphabet.iter().position(|&c| last.as_bytes() == [c])?;
    // The last character holds 4 bits of the 32nd byte and 2 spare ones, which Node drops.
    let canonical = char::from(*alphabet.get(last & !0b11)?);
    let mut out = [0u8; 32];
    let text = format!("{head}{canonical}");
    let decoded = if url {
        Base64UrlUnpadded::decode(&text, &mut out).map(<[u8]>::len)
    } else {
        Base64::decode(format!("{text}="), &mut out).map(<[u8]>::len)
    };
    (decoded.ok()? == 32).then_some(out)
}

/// `PutKeysSchema` (protocol.ts) nested in a body: the key blob and the rev it was made from,
/// checked by PUT /api/keys' own schema (`keys::put_keys_blob`).
///
/// # Errors
/// [`ApiError::Invalid`] when it isn't one.
pub fn put_keys(value: &serde_json::Value, what: &str) -> Result<PutKeys, ApiError> {
    let body = super::keys::PutKeysBody::deserialize(value)
        .map_err(|err| ApiError::Invalid(format!("{what}: {err}")))?;
    let blob = super::keys::put_keys_blob(body.blob)?;
    Ok(PutKeys {
        blob,
        rev: body.rev,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn emails_as_valibot_reads_them() {
        assert_eq!(
            email(" A.B+c@Example.test ").ok().as_deref(),
            Some("a.b+c@example.test")
        );
        assert!(email("a@b-c.d.example").is_ok());
        for bad in [
            "a",
            "a@b",
            "a@b.c",
            "a..b@x.test",
            ".a@x.test",
            "a@-x.test",
            "a@x..test",
            "ä@x.test",
            "a@x.t3st",
        ] {
            assert!(email(bad).is_err(), "{bad}");
        }
        assert!(email(&format!("{}@x.test", "a".repeat(250))).is_err());
    }

    #[test]
    fn refs_and_tokens() {
        assert!(signup_ref("ensydo-com"));
        assert!(!signup_ref("-x"));
        assert!(!signup_ref("A"));
        assert!(!signup_ref(&"a".repeat(41)));
        assert!(token43(
            &"a_-".repeat(14).chars().chain(['x']).collect::<String>()
        ));
        assert!(!token43("short"));
    }

    #[test]
    fn uuids_as_valibot_reads_them() {
        let id = "0190A6B2-7C1D-7E3F-8A9B-0C1D2E3F4A5B";
        assert_eq!(uuid(id, "id").unwrap().to_string(), id.to_lowercase());
        for bad in [
            "0190a6b27c1d7e3f8a9b0c1d2e3f4a5b",
            "{0190a6b2-7c1d-7e3f-8a9b-0c1d2e3f4a5b}",
            "0190a6b2-7c1d-7e3f-8a9b-0c1d2e3f4a5",
            "0190a6b2-7c1d-7e3f-8a9b_0c1d2e3f4a5b",
        ] {
            assert!(uuid(bad, "id").is_err(), "{bad}");
        }
    }

    #[test]
    fn keys_read_as_node_reads_them() {
        // Buffer.alloc(32, 0xff).toString('base64'): '/' last, which holds 2 spare bits.
        let ff = format!("{}8=", "/".repeat(42));
        assert_eq!(base64_key32(&ff, false), Some([0xff; 32]));
        // The spare bits set: Node ignores them (Buffer.from(…, 'base64') gives the same bytes).
        let spare = format!("{}/=", "/".repeat(42));
        assert_eq!(base64_key32(&spare, false), Some([0xff; 32]));
        let url = format!("{}_", "_".repeat(42));
        assert_eq!(base64_key32(&url, true), Some([0xff; 32]));
        assert_eq!(base64_key32(ff.trim_end_matches('='), false), None);
        assert_eq!(base64_key32(&format!("{}=", "_".repeat(43)), false), None);
        assert_eq!(base64_key32("short", true), None);
    }
}
