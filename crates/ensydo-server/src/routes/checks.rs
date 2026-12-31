//! The valibot checks the sharing, group, view-link and device-link routes read their paths and
//! bodies with (`@ensydo/kernel/protocol`, routes/context.ts `idParams`), by hand.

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

/// A list key's version as an app says it: a whole number from 1 that JSON names exactly (the
/// most a share message can hold too).
///
/// # Errors
/// Another number.
pub fn key_version(value: Option<f64>) -> Result<Option<i64>, ApiError> {
    const MOST: f64 = 9_007_199_254_740_991.0;
    match value {
        None => Ok(None),
        #[expect(clippy::cast_possible_truncation, reason = "whole and within 2^53")]
        Some(v) if v.fract() == 0.0 && (1.0..=MOST).contains(&v) => Ok(Some(v as i64)),
        Some(_) => Err(ApiError::Invalid("version: Invalid key version".into())),
    }
}

/// Someone's role in a list they're invited to, if the app says one.
///
/// # Errors
/// Another role.
pub fn role(value: Option<&str>) -> Result<Option<&'static str>, ApiError> {
    value
        .map(|r| pick(r, &["editor", "viewer"], "role"))
        .transpose()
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

/// An ISO time as the API reads one (`v.isoTimestamp()`, then `new Date`): `None` when valibot's `isoTimestamp`
/// refuses it (400), `Some(None)` when it passes but `new Date` makes it NaN (postgres.js
/// then fails: 500), else `Some(Some(ms))`, the milliseconds since 1970 JS reads from it
/// (a day past the month's end rolls over, fraction digits past the third are cut).
pub fn iso_timestamp(value: &str) -> Option<Option<i64>> {
    // valibot 1.5 ISO_TIMESTAMP_REGEX: `\d{4}-(?:0[1-9]|1[0-2])-(?:[12]\d|0[1-9]|3[01])[T ]
    // (?:0\d|1\d|2[0-3])(?::[0-5]\d){2}(?:\.\d{1,9})?(?:Z| ?[+-](?:0\d|1\d|2[0-3])(?::?[0-5]\d)?)`
    fn num(digits: &[u8]) -> Option<i64> {
        digits.iter().try_fold(0i64, |n, b| {
            b.is_ascii_digit().then(|| n * 10 + i64::from(b - b'0'))
        })
    }
    let bytes = value.as_bytes();
    let (head, rest) = bytes.split_at_checked(19)?;
    let [
        y1,
        y2,
        y3,
        y4,
        b'-',
        m1,
        m2,
        b'-',
        d1,
        d2,
        b'T' | b' ',
        h1,
        h2,
        b':',
        n1,
        n2,
        b':',
        s1,
        s2,
    ] = head
    else {
        return None;
    };
    let year = num(&[*y1, *y2, *y3, *y4])?;
    let month = num(&[*m1, *m2]).filter(|m| (1..=12).contains(m))?;
    let day = num(&[*d1, *d2]).filter(|d| (1..=31).contains(d))?;
    let hour = num(&[*h1, *h2]).filter(|h| (0..=23).contains(h))?;
    let minute = num(&[*n1, *n2]).filter(|m| (0..=59).contains(m))?;
    let second = num(&[*s1, *s2]).filter(|s| (0..=59).contains(s))?;
    let (millis, zone) = match rest {
        [b'.', fraction @ ..] => {
            let digits = fraction.iter().take_while(|b| b.is_ascii_digit()).count();
            if !(1..=9).contains(&digits) {
                return None;
            }
            let (fraction, zone) = fraction.split_at_checked(digits)?;
            let mut first = fraction.iter().copied().chain([b'0'; 3]).take(3);
            let ms = num(&[first.next()?, first.next()?, first.next()?])?;
            (ms, zone)
        }
        _ => (0, rest),
    };
    let hours = |h1: &u8, h2: &u8| num(&[*h1, *h2]).filter(|h| (0..=23).contains(h));
    let minutes = |m1: &u8, m2: &u8| num(&[*m1, *m2]).filter(|m| (0..=59).contains(m));
    // The offset in minutes, or `None` for one valibot takes and `new Date` doesn't (a space
    // before it, or hours alone).
    let offset: Option<i64> = match zone {
        [b'Z'] => Some(0),
        [b' ', b'+' | b'-', h1, h2] => {
            hours(h1, h2)?;
            None
        }
        [b' ', b'+' | b'-', h1, h2, m1, m2] | [b' ', b'+' | b'-', h1, h2, b':', m1, m2] => {
            hours(h1, h2)?;
            minutes(m1, m2)?;
            None
        }
        [b'+' | b'-', h1, h2] => {
            hours(h1, h2)?;
            None
        }
        [sign @ (b'+' | b'-'), h1, h2, m1, m2] | [sign @ (b'+' | b'-'), h1, h2, b':', m1, m2] => {
            let total = hours(h1, h2)? * 60 + minutes(m1, m2)?;
            Some(if *sign == b'-' { -total } else { total })
        }
        _ => return None,
    };
    let Some(offset) = offset else {
        return Some(None);
    };
    // Days from 1970-01-01 to the first of the month (Howard Hinnant's days_from_civil),
    // then the day added as JS does, past the month's end included.
    let (y, m) = if month <= 2 {
        (year - 1, month + 9)
    } else {
        (year, month - 3)
    };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * m + 2) / 5;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468 + (day - 1);
    let seconds = days * 86_400 + hour * 3_600 + (minute - offset) * 60 + second;
    Some(Some(seconds * 1_000 + millis))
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

    #[test]
    fn iso_timestamps_as_valibot_then_js_date() {
        // Node's `new Date(s).getTime()` for each.
        for (s, ms) in [
            ("2026-12-14T10:00:00Z", 1_797_242_400_000),
            ("2026-12-14 10:00:00Z", 1_797_242_400_000),
            ("2026-02-31T10:00:00Z", 1_772_532_000_000),
            ("2026-12-14T10:00:00+0100", 1_797_238_800_000),
            ("2026-12-14T10:00:00.123456789Z", 1_797_242_400_123),
            ("2026-12-14T10:00:00.5-01:30", 1_797_247_800_500),
            ("0000-01-01T00:00:00Z", -62_167_219_200_000),
            ("2026-04-31T23:59:59.9999Z", 1_777_679_999_999),
        ] {
            assert_eq!(iso_timestamp(s), Some(Some(ms)), "{s}");
        }
        // valibot takes them, `new Date` doesn't.
        for s in [
            "2026-12-14T10:00:00 +01:00",
            "2026-12-14T10:00:00+01",
            "2026-12-14T10:00:00 +01",
            "2026-12-14T10:00:00 -0130",
        ] {
            assert_eq!(iso_timestamp(s), Some(None), "{s}");
        }
        for bad in [
            "",
            "2026-12-14",
            "2026-12-14T10:00Z",
            "2026-13-14T10:00:00Z",
            "2026-12-00T10:00:00Z",
            "2026-12-14T24:00:00Z",
            "2026-12-14T10:00:00",
            "2026-12-14t10:00:00Z",
            "2026-12-14T10:00:00z",
            "2026-12-14T10:00:00,5Z",
            "2026-12-14T10:00:00.Z",
            "2026-12-14T10:00:00.1234567890Z",
            "2026-12-14T10:00:00+24:00",
            "2026-12-14T10:00:00+01:60",
            "x026-12-14T10:00:00Z",
        ] {
            assert_eq!(iso_timestamp(bad), None, "{bad}");
        }
    }
}
