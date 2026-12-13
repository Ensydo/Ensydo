//! `ids.ts`: random IDs, device IDs, the Android app's login secret and the Base62 spelling of
//! IDs. The TS tests are `misc.test.ts` and `short-id.test.ts`.

use sha2::{Digest as _, Sha256};

use crate::encoding::{format_uuid, to_base64_url};
use crate::random::Random;

/// `ids.ts` `newId`: a random UUIDv4 from 16 random bytes.
pub fn new_id(rng: &mut impl Random) -> String {
    let mut b: [u8; 16] = rng.array();
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    format_uuid(&b)
}

/// `DEVICE_ID_LENGTH`: length of a device ID: 10 base-36 digits, about 52 random bits.
pub const DEVICE_ID_LENGTH: usize = 10;

/// `newDeviceId`: a random device ID used in HLC timestamps. It only breaks ties between
/// timestamps of the same millisecond and counter, but must not repeat among the devices of
/// everyone sharing a list.
pub fn new_device_id(rng: &mut impl Random) -> String {
    let n = u64::from_be_bytes(rng.array::<8>());
    // 36^10
    let mut n = n % 3_656_158_440_062_976;
    let mut digits = [b'0'; DEVICE_ID_LENGTH];
    for d in digits.iter_mut().rev() {
        *d = digit(n % 36);
        n /= 36;
    }
    String::from_utf8_lossy(&digits).into_owned()
}

/// The base-36 digit `d` (below 36), as `Number#toString(36)` writes it.
fn digit(d: u64) -> u8 {
    b"0123456789abcdefghijklmnopqrstuvwxyz"
        .get(usize::try_from(d).unwrap_or(usize::MAX))
        .copied()
        .unwrap_or(b'0')
}

/// `appLoginSecret`: a secret for the Android app's login and the hash it sends first
/// (base64url, like PKCE's S256): `(verifier, challenge)`.
pub fn app_login_secret(rng: &mut impl Random) -> (String, String) {
    let verifier = to_base64_url(&rng.array::<32>());
    let challenge = to_base64_url(&Sha256::digest(verifier.as_bytes()));
    (verifier, challenge)
}

const B62: &str = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/// The 128 bits of a UUID in lower-case hex (`UUID` in ids.ts), `None` for anything else.
fn uuid_bits(id: &str) -> Option<u128> {
    let b = id.as_bytes();
    let shape = b.len() == 36
        && b.iter().enumerate().all(|(i, &c)| match i {
            8 | 13 | 18 | 23 => c == b'-',
            _ => c.is_ascii_digit() || (b'a'..=b'f').contains(&c),
        });
    if !shape {
        return None;
    }
    u128::from_str_radix(&id.replace('-', ""), 16).ok()
}

/// `shortId`: a UUID in Base62, always 22 characters (how IDs show in URLs and the CLI); other
/// input stays.
#[must_use]
pub fn short_id(id: &str) -> String {
    let Some(mut n) = uuid_bits(id) else {
        return id.to_owned();
    };
    let mut out = [b'0'; 22];
    for c in out.iter_mut().rev() {
        let d = u64::try_from(n % 62).unwrap_or(0);
        *c = B62
            .as_bytes()
            .get(usize::try_from(d).unwrap_or(0))
            .copied()
            .unwrap_or(b'0');
        n /= 62;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// `fromShortId`: the UUID a Base62 ID stands for, `None` if it isn't one.
#[must_use]
pub fn from_short_id(s: &str) -> Option<String> {
    if s.len() != 22 || !s.bytes().all(|c| c.is_ascii_alphanumeric()) {
        return None;
    }
    let mut n: u128 = 0;
    for c in s.bytes() {
        let d = B62.bytes().position(|x| x == c)?;
        n = n.checked_mul(62)?.checked_add(u128::try_from(d).ok()?)?;
    }
    Some(format_uuid(&n.to_be_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixed(u8);
    impl Random for Fixed {
        fn fill(&mut self, dest: &mut [u8]) {
            dest.fill(self.0);
        }
    }

    #[test]
    fn device_ids_are_ten_base36_digits() {
        assert_eq!(new_device_id(&mut Fixed(0)), "0000000000");
        // `((2n ** 64n - 1n) % 36n ** 10n).toString(36)`
        assert_eq!(new_device_id(&mut Fixed(0xff)), "e11264sgsf");
    }

    #[test]
    fn login_secrets_hash_the_verifier() {
        let (verifier, challenge) = app_login_secret(&mut Fixed(0));
        assert_eq!(verifier, "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
        // base64url(SHA-256(verifier)), as `crypto_hash_sha256` in TS (and node:crypto).
        assert_eq!(challenge, "DwBzhbb51LfusnSGBa_hqYSgo7-j8BTQnip4TOnlzRo");
    }

    #[test]
    fn short_ids_spell_uuids_in_base62() {
        let max = "ffffffff-ffff-ffff-ffff-ffffffffffff";
        assert_eq!(from_short_id(&short_id(max)).as_deref(), Some(max));
        let zero = "00000000-0000-0000-0000-000000000000";
        assert_eq!(short_id(zero), "0".repeat(22));
        assert_eq!(
            short_id("00000000-0000-0000-0000-00000000003e"),
            "0000000000000000000010"
        );
        assert_eq!(short_id("list-1"), "list-1");
        assert_eq!(short_id("FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF").len(), 36);
        assert_eq!(from_short_id("short"), None);
        assert_eq!(from_short_id(&"z".repeat(22)), None);
        assert_eq!(from_short_id("6d025c95-96c4-4679-847a-13b7daf514cb"), None);
    }

    #[test]
    fn is_a_v4_uuid() {
        assert_eq!(
            new_id(&mut Fixed(0xff)),
            "ffffffff-ffff-4fff-bfff-ffffffffffff"
        );
        assert_eq!(
            new_id(&mut Fixed(0)),
            "00000000-0000-4000-8000-000000000000"
        );
    }
}
