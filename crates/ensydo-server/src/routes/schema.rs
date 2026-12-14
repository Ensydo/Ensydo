//! The bits of the routes' valibot schemas the Rust routes check by hand (routes/context.ts and
//! @ensydo/core's protocol): what a body field must look like, and the message for one that
//! doesn't.

use serde::{Deserialize, Deserializer};

use crate::error::ApiError;

/// valibot's `v.optional`: a field may be left out, but `null` isn't a value it takes. For
/// `#[serde(default, deserialize_with = "present")]`.
///
/// # Errors
/// The value isn't a `T` (`null` included).
pub fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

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

/// valibot's `uuid()` (`/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu`), as `UuidSchema` reads
/// it (lower case). `uuid::Uuid::parse_str` alone also takes forms valibot refuses (no hyphens,
/// braces, `urn:uuid:`).
#[must_use]
pub fn uuid(value: &str) -> Option<uuid::Uuid> {
    let shaped = value.len() == 36
        && value.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        });
    if shaped {
        uuid::Uuid::parse_str(value).ok()
    } else {
        None
    }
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
    fn uuids_as_valibot_reads_them() {
        let id = "0E8F6C1A-7a4b-4c1d-9e2f-0123456789ab";
        assert_eq!(
            uuid(id).map(|u| u.to_string()).as_deref(),
            Some("0e8f6c1a-7a4b-4c1d-9e2f-0123456789ab")
        );
        for bad in [
            "0e8f6c1a7a4b4c1d9e2f0123456789ab",
            "{0e8f6c1a-7a4b-4c1d-9e2f-0123456789ab}",
            "urn:uuid:0e8f6c1a-7a4b-4c1d-9e2f-0123456789ab",
            "0e8f6c1a-7a4b-4c1d-9e2f-0123456789ag",
            "",
        ] {
            assert!(uuid(bad).is_none(), "{bad}");
        }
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
}
