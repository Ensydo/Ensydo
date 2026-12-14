//! Randomness from the operating system. The server is a shell: unlike the core, it makes its
//! own random bytes (session tokens, IVs, codes), here and nowhere else.

/// `N` random bytes (Node's `randomBytes`).
#[must_use]
#[expect(
    clippy::disallowed_methods,
    reason = "the server is a shell: it takes randomness from the OS (crates/AGENTS.md)"
)]
pub fn bytes<const N: usize>() -> [u8; N] {
    let mut out = [0u8; N];
    // The OS's generator doesn't fail on Linux once booted; if it ever did, a zero token must
    // never be handed out, so the process stops.
    if getrandom::fill(&mut out).is_err() {
        std::process::abort();
    }
    out
}

/// A random whole number below `max` without bias (Node's `randomInt(0, max)`).
#[must_use]
pub fn below(max: u32) -> u32 {
    if max <= 1 {
        return 0;
    }
    // Rejection sampling: drop the top values that would skew the remainder.
    let zone = u32::MAX - (u32::MAX % max);
    loop {
        let n = u32::from_le_bytes(bytes::<4>());
        if n < zone {
            return n % max;
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn below_stays_below() {
        for _ in 0..1000 {
            assert!(super::below(1_000_000) < 1_000_000);
        }
        assert_eq!(super::below(1), 0);
    }
}
