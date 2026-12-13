//! The core's random bytes: ChaCha20's keystream from a seed the shell hands each core
//! ([`crate::Secrets`]). The seed and the stream never reach a request, a trace or `Debug`: a
//! stored seed would re-derive every key and nonce made with it. A replay given the same seed
//! draws the same bytes, so the requests it makes (ciphertexts with their nonces) are the same.

use chacha20::ChaCha20;
use chacha20::cipher::{KeyIvInit, StreamCipher};

/// The stream. Its key is wiped when it's dropped (chacha20's `zeroize`).
pub struct Stream(ChaCha20);

impl Stream {
    /// A stream from `seed` (nonce 0: one stream per seed, and each core gets a fresh seed).
    #[must_use]
    pub fn new(seed: &[u8; 32]) -> Self {
        Self(ChaCha20::new(seed.into(), &[0u8; 12].into()))
    }

    /// The next `dest.len()` bytes.
    pub fn fill(&mut self, dest: &mut [u8]) {
        dest.fill(0);
        self.0.apply_keystream(dest);
    }
}

impl std::fmt::Debug for Stream {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Stream(..)")
    }
}

#[cfg(test)]
mod tests {
    use super::Stream;

    #[test]
    fn a_seed_gives_one_stream_and_another_seed_another() {
        let (mut a, mut b, mut c) = (
            Stream::new(&[1; 32]),
            Stream::new(&[1; 32]),
            Stream::new(&[2; 32]),
        );
        let (mut x, mut y, mut z) = ([0u8; 40], [0u8; 40], [0u8; 40]);
        a.fill(&mut x);
        b.fill(&mut y[..17]);
        b.fill(&mut y[17..]);
        c.fill(&mut z);
        assert_eq!(x, y, "drawn in pieces or at once, the same bytes");
        assert_ne!(x, z);
        let mut next = [0u8; 40];
        a.fill(&mut next);
        assert_ne!(x, next, "never the same bytes twice");
    }
}
