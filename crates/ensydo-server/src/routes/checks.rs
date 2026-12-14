//! The valibot checks the sharing, group, view-link and device-link routes read their paths and
//! bodies with (`@ensydo/core/protocol`, routes/context.ts `idParams`), by hand.

use serde::{Deserialize, Deserializer};
use uuid::Uuid;

use crate::error::ApiError;

/// A field that may be left out but, when there, must be a `T` (`null` too is refused):
/// valibot's `v.optional(T)`. With `#[serde(default, deserialize_with = "present")]`.
///
/// # Errors
/// The value isn't a `T`.
pub fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

/// valibot's `UUID_REGEX` (`/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu`), lower-cased:
/// `UuidSchema`. Only the hyphenated form; `Uuid::parse_str` takes others too.
#[must_use]
pub fn uuid(value: &str) -> Option<Uuid> {
    let shape = value.len() == 36
        && value.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_hexdigit(),
        });
    if !shape {
        return None;
    }
    Uuid::parse_str(value).ok()
}

/// A path's ids, each a [`uuid`]: routes/context.ts `idParams`, which answers anything else
/// with 404 `not_found` (an id that can't exist is one that doesn't).
///
/// # Errors
/// One isn't a UUID.
pub fn path_id(value: &str) -> Result<Uuid, ApiError> {
    uuid(value).ok_or_else(not_found)
}

/// `{ error: 'not_found' }` (404)
#[must_use]
pub const fn not_found() -> ApiError {
    ApiError::refused(http::StatusCode::NOT_FOUND, "not_found")
}

/// A body field that must be a UUID (`UuidSchema` in a body: a 400, not a 404).
///
/// # Errors
/// It isn't one.
pub fn body_uuid(value: &str, what: &str) -> Result<Uuid, ApiError> {
    uuid(value).ok_or_else(|| ApiError::Invalid(format!("{what}: Invalid UUID")))
}

/// valibot's `BASE64_REGEX`: `/^(?:[\da-z+/]{4})*(?:[\da-z+/]{2}==|[\da-z+/]{3}=)?$/iu`. The
/// empty string is base64.
#[must_use]
pub fn base64(value: &str) -> bool {
    let bytes = value.as_bytes();
    if !bytes.len().is_multiple_of(4) {
        return false;
    }
    let digit = |b: u8| b.is_ascii_alphanumeric() || b == b'+' || b == b'/';
    let body = bytes.len().saturating_sub(4);
    let (head, last) = bytes.split_at(body);
    if !head.iter().all(|&b| digit(b)) {
        return false;
    }
    match last {
        [] => true,
        [a, b, b'=', b'='] => digit(*a) && digit(*b),
        [a, b, c, b'='] => digit(*a) && digit(*b) && digit(*c),
        rest => rest.iter().all(|&b| digit(b)),
    }
}

/// The first byte of a [`base64`] string (Node's `Buffer.from(s, 'base64')[0]`), `None` for "".
#[must_use]
pub fn first_byte(value: &str) -> Option<u8> {
    let sextet = |b: u8| -> Option<u8> {
        match b {
            b'A'..=b'Z' => Some(b - b'A'),
            b'a'..=b'z' => Some(b - b'a' + 26),
            b'0'..=b'9' => Some(b - b'0' + 52),
            b'+' | b'-' => Some(62),
            b'/' | b'_' => Some(63),
            _ => None,
        }
    };
    let mut chars = value.bytes();
    let a = sextet(chars.next()?)?;
    let b = sextet(chars.next()?)?;
    Some((a << 2) | (b >> 4))
}

/// `ProtocolSchema`: `v.optional(v.pipe(v.number(), v.integer(), v.minValue(0)))`.
///
/// # Errors
/// Not a whole number ≥ 0.
pub fn protocol(value: Option<f64>) -> Result<Option<f64>, ApiError> {
    match value {
        Some(p) if p.fract() != 0.0 || p < 0.0 || !p.is_finite() => {
            Err(ApiError::Invalid("protocol: Invalid integer".into()))
        }
        other => Ok(other),
    }
}

/// `v.picklist(options)` on a string.
///
/// # Errors
/// Another value.
pub fn pick<'a>(value: &str, options: &[&'a str], what: &str) -> Result<&'a str, ApiError> {
    options
        .iter()
        .find(|o| **o == value)
        .copied()
        .ok_or_else(|| ApiError::Invalid(format!("{what}: Invalid option")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uuids_as_valibot() {
        let id = "0F8FAD5B-D9CB-469F-A165-70867728950E";
        assert_eq!(
            uuid(id).map(|u| u.to_string()).as_deref(),
            Some("0f8fad5b-d9cb-469f-a165-70867728950e")
        );
        for bad in [
            "",
            "0f8fad5bd9cb469fa16570867728950e",
            "{0f8fad5b-d9cb-469f-a165-70867728950e}",
            "0f8fad5b-d9cb-469f-a165-70867728950g",
            "urn:uuid:0f8fad5b-d9cb-469f-a165-70867728950e",
        ] {
            assert!(uuid(bad).is_none(), "{bad}");
        }
        assert!(path_id("x").is_err());
    }

    #[test]
    fn base64_as_valibot() {
        for ok in ["", "AAAA", "AA==", "AAA=", "ab+/Cd12", "QUJD"] {
            assert!(base64(ok), "{ok}");
        }
        for bad in ["A", "AA=", "A===", "AA-_", "AAAA=", "AA==AAAA", "ä"] {
            assert!(!base64(bad), "{bad}");
        }
    }

    #[test]
    fn first_bytes() {
        assert_eq!(first_byte("AgAA"), Some(2));
        assert_eq!(first_byte("Aw=="), Some(3));
        assert_eq!(first_byte("/w=="), Some(255));
        assert_eq!(first_byte(""), None);
    }

    #[test]
    fn protocols() {
        assert!(protocol(None).is_ok());
        assert!(protocol(Some(5.0)).is_ok());
        assert!(protocol(Some(0.0)).is_ok());
        assert!(protocol(Some(-1.0)).is_err());
        assert!(protocol(Some(1.5)).is_err());
    }
}
