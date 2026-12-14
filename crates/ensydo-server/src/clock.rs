//! The wall clock. The server is a shell: unlike the core, it reads the time itself (VAPID
//! tokens' expiry, the reminder scheduler's ticks), here and nowhere else.

use std::time::{SystemTime, UNIX_EPOCH};

#[expect(
    clippy::disallowed_methods,
    reason = "the server is a shell: it reads the clock (crates/AGENTS.md)"
)]
fn since_epoch() -> std::time::Duration {
    // A clock before 1970 is a broken machine: read it as the epoch.
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
}

/// Whole seconds since the Unix epoch.
#[must_use]
pub fn now_secs() -> u64 {
    since_epoch().as_secs()
}

/// Whole milliseconds since the Unix epoch: JavaScript's `Date.now()`.
#[must_use]
pub fn now_ms() -> i64 {
    i64::try_from(since_epoch().as_millis()).unwrap_or(i64::MAX)
}
