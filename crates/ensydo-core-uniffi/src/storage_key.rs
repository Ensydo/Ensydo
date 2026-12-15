//! The device's storage key (`SqliteStore.open`'s `key`), made in the kernel from the shell's
//! random bytes, so the native shell never makes or encodes a key itself.

use ensydo_core::features::sync::random::Stream;
use ensydo_kernel::local_crypto::LocalKey;
use ensydo_kernel::random::Random;
use zeroize::Zeroizing;

/// A refused storage-key call.
#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum KeyError {
    /// The seed isn't 32 bytes.
    #[error("the seed must be 32 bytes")]
    Seed,
}

/// A new storage key for a device that has none (`SqliteStore.open`'s `key`, as stored), made
/// from `seed`: 32 fresh bytes from `SecureRandom`, used once.
///
/// # Errors
/// [`KeyError::Seed`].
#[uniffi::export]
pub fn new_storage_key(seed: Vec<u8>) -> Result<String, KeyError> {
    let seed = Zeroizing::new(seed);
    let seed: Zeroizing<[u8; 32]> =
        Zeroizing::new(seed.as_slice().try_into().map_err(|_| KeyError::Seed)?);
    let mut stream = Seeded(Stream::new(&seed));
    Ok(LocalKey::new_stored(&mut stream).to_string())
}

/// The core's ChaCha20 stream as the kernel's [`Random`].
struct Seeded(Stream);

impl Random for Seeded {
    fn fill(&mut self, dest: &mut [u8]) {
        self.0.fill(dest);
    }
}

#[cfg(test)]
mod tests {
    use super::{KeyError, new_storage_key};
    use ensydo_kernel::local_crypto::LocalKey;
    use ensydo_kernel::random::Random;

    /// A seeded source (xorshift, as the kernel's tests), for repeatable tests: no byte literal
    /// reaches a key (code scanning takes one for a hard-coded key).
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
    fn a_storage_key_opens_and_differs_per_seed() {
        let a = new_storage_key(Xor(11).array::<32>().to_vec()).unwrap();
        let b = new_storage_key(Xor(13).array::<32>().to_vec()).unwrap();
        assert_ne!(a, b);
        assert!(LocalKey::from_stored(&a).is_ok());
        assert!(matches!(new_storage_key(vec![]), Err(KeyError::Seed)));
    }
}
