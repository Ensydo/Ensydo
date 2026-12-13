//! `encoding.ts` and `uuid.ts`: base64 as libsodium writes it, hex, UTF-8 and UUID formatting.

use base64ct::{Base64, Base64UrlUnpadded, Encoding as _};

/// The input wasn't valid in the encoding asked for (libsodium.js throws "incomplete input").
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("incomplete input")]
pub struct DecodeError;

/// `encoding.ts` `toBase64`: libsodium's `base64_variants.ORIGINAL` (padded, `+/`).
#[must_use]
pub fn to_base64(bytes: &[u8]) -> String {
    Base64::encode_string(bytes)
}

/// `encoding.ts` `fromBase64`: strict, as libsodium's `from_base64` with `ORIGINAL`.
///
/// # Errors
/// [`DecodeError`] for anything but padded standard base64.
pub fn from_base64(text: &str) -> Result<Vec<u8>, DecodeError> {
    Base64::decode_vec(text).map_err(|_| DecodeError)
}

/// libsodium's `to_base64(b, URLSAFE_NO_PADDING)` (pairing codes, API keys).
#[must_use]
pub fn to_base64_url(bytes: &[u8]) -> String {
    Base64UrlUnpadded::encode_string(bytes)
}

/// libsodium's `from_base64(s, URLSAFE_NO_PADDING)`.
///
/// # Errors
/// [`DecodeError`] for anything but unpadded URL-safe base64.
pub fn from_base64_url(text: &str) -> Result<Vec<u8>, DecodeError> {
    Base64UrlUnpadded::decode_vec(text).map_err(|_| DecodeError)
}

/// libsodium's `to_hex`: lower case.
#[must_use]
pub fn to_hex(bytes: &[u8]) -> String {
    base16ct::lower::encode_string(bytes)
}

/// `uuid.ts` `formatUuid` of 16 bytes: `8-4-4-4-12` hex digits.
#[must_use]
pub fn format_uuid(bytes: &[u8; 16]) -> String {
    let hex = to_hex(bytes);
    let part = |from: usize, to: usize| hex.get(from..to).unwrap_or_default();
    format!(
        "{}-{}-{}-{}-{}",
        part(0, 8),
        part(8, 12),
        part(12, 16),
        part(16, 20),
        part(20, 32)
    )
}

/// `utf8(a) ‖ utf8(b)` with a NUL between: the `label\0input` most derivations hash.
#[must_use]
pub fn labelled(label: &str, input: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(label.len() + 1 + input.len());
    out.extend_from_slice(label.as_bytes());
    out.push(0);
    out.extend_from_slice(input.as_bytes());
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_is_strict_like_libsodium() {
        assert_eq!(to_base64(b"ab"), "YWI=");
        assert_eq!(from_base64("YWI=").unwrap(), b"ab");
        assert_eq!(from_base64("YWI"), Err(DecodeError));
        assert_eq!(from_base64("YW I="), Err(DecodeError));
        assert_eq!(to_base64_url(&[0xfb, 0xff]), "-_8");
        assert_eq!(from_base64_url("-_8").unwrap(), [0xfb, 0xff]);
        assert_eq!(from_base64_url("-_8="), Err(DecodeError));
    }

    #[test]
    fn formats_uuids() {
        let b: [u8; 16] = core::array::from_fn(|i| u8::try_from(i).unwrap() * 17);
        assert_eq!(format_uuid(&b), "00112233-4455-6677-8899-aabbccddeeff");
    }
}
