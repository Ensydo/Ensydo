//! How long ago (the web's `timeAgo`, `apps/web/src/lib/devices.ts`): the largest whole unit of
//! days, hours and minutes, for the shell to word in the user's language. Search's comments and
//! Settings › Devices say it.

use serde::{Deserialize, Serialize};

/// How long ago, in the largest whole unit (`timeAgo`: days, hours, minutes), for the shell to
/// word in the user's language.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ago {
    /// How many (at least 1).
    pub count: u32,
    /// Of what.
    pub unit: AgoUnit,
}

/// [`Ago`]'s unit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AgoUnit {
    /// Days.
    Day,
    /// Hours.
    Hour,
    /// Minutes.
    Minute,
}

/// `timeAgo(iso, now)`: the largest whole unit since `iso`; none under a minute (or unreadable).
#[must_use]
pub fn ago(iso: &str, now: f64) -> Option<Ago> {
    let at = ensydo_kernel::repo::parse_date(iso);
    if at.is_nan() {
        return None;
    }
    ago_ms(at, now)
}

/// [`ago`] from a time in ms.
#[must_use]
pub fn ago_ms(at: f64, now: f64) -> Option<Ago> {
    let secs = ((now - at) / 1000.0).max(0.0);
    [
        (86_400.0, AgoUnit::Day),
        (3_600.0, AgoUnit::Hour),
        (60.0, AgoUnit::Minute),
    ]
    .into_iter()
    .find_map(|(size, unit)| {
        let n = (secs / size).floor();
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "a whole, positive count, capped"
        )]
        let count = n.min(f64::from(u32::MAX)) as u32;
        (n >= 1.0).then_some(Ago { count, unit })
    })
}
