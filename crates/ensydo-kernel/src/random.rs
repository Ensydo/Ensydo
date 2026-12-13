//! Randomness as an input (crates/AGENTS.md, "Deterministic"): the shell fills the bytes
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
        let mut out = [0u8; N];
        self.fill(&mut out);
        out
    }
}

impl<R: Random + ?Sized> Random for &mut R {
    fn fill(&mut self, dest: &mut [u8]) {
        (**self).fill(dest);
    }
}
