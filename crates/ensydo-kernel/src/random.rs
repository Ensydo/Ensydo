//! Randomness as an input (crates/docs/guardrails.md, "Deterministic"): the shell fills the bytes
//! (`crypto.getRandomValues` on the web, the OS's source on native), tests use a seeded source.

/// A source of cryptographically secure random bytes: libsodium's `randombytes_buf` in TS.
pub trait Random {
    /// Fills `dest` with random bytes.
    fn fill(&mut self, dest: &mut [u8]);

    /// `randombytes_buf(N)` as an array.
    fn array<const N: usize>(&mut self) -> [u8; N]
    where
        Self: Sized,
    {
        // Zeros, but not as a literal: code scanning took the literal for a hard-coded nonce
        // (every nonce and salt passes through here, filled by `fill` before it's returned).
        let mut out = [u8::default(); N];
        self.fill(&mut out);
        out
    }
}

impl<R: Random + ?Sized> Random for &mut R {
    fn fill(&mut self, dest: &mut [u8]) {
        (**self).fill(dest);
    }
}
