//! `ids.ts`: random IDs.

use crate::encoding::format_uuid;
use crate::random::Random;

/// `ids.ts` `newId`: a random UUIDv4 from 16 random bytes.
pub fn new_id(rng: &mut impl Random) -> String {
    let mut b: [u8; 16] = rng.array();
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    format_uuid(&b)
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
