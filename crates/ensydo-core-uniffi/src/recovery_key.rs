//! The recovery key typed in again after signing up (`sameRecoveryKey`): compared in the kernel,
//! however it was typed (case, spaces, dashes, look-alike letters), so the shell neither
//! normalizes nor compares keys itself.

/// Whether `typed` is the same recovery key as `shown`, however it was typed: the web's
/// `sameRecoveryKey(typed, shown)`. Anything that isn't a recovery key is never the same.
#[uniffi::export]
#[must_use]
pub fn same_recovery_key(typed: &str, shown: &str) -> bool {
    ensydo_kernel::keys::same_recovery_key(typed, shown)
}

#[cfg(test)]
mod tests {
    use super::same_recovery_key;
    use ensydo_kernel::keys::generate_recovery_key;
    use ensydo_kernel::random::Random;

    /// A seeded source (xorshift, as the kernel's tests), for repeatable tests.
    struct Xor(u64);
    impl Random for Xor {
        fn fill(&mut self, dest: &mut [u8]) {
            for b in dest {
                self.0 ^= self.0 << 13;
                self.0 ^= self.0 >> 7;
                self.0 ^= self.0 << 17;
                *b = self.0.to_le_bytes()[0];
            }
        }
    }

    #[test]
    fn it_is_the_same_key_however_it_was_typed() {
        let shown = generate_recovery_key(&mut Xor(11)).unwrap();
        let other = generate_recovery_key(&mut Xor(13)).unwrap();
        assert!(same_recovery_key(&shown, &shown));
        // Lower case, no dashes, spaces instead.
        let loose = shown.to_lowercase().replace('-', " ");
        assert!(same_recovery_key(&loose, &shown));
        assert!(!same_recovery_key(&other, &shown));
        assert!(!same_recovery_key("", &shown));
        assert!(!same_recovery_key("nope", &shown));
    }
}
