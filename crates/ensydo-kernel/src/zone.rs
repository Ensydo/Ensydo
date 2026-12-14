//! The host's time zone, as the TS core reads it through `Date`'s local methods (`getFullYear`,
//! `new Date('2026-10-19T09:00')`). The kernel bundles no zone database yet: the shell hands in
//! a [`Zone`] (the WASM shim's reads JS's `Date`, which follows the process's `TZ`).

/// Local dates and times in the host's zone.
pub trait Zone {
    /// `dates.ts` `localDate(new Date(ms))`: the local calendar date of `ms`, `YYYY-MM-DD`.
    fn local_date(&self, ms: f64) -> String;
    /// `+new Date(\`${date}T${time}\`)`: the time in ms of a local date and time (`HH:MM`), NaN
    /// when JS can't read it.
    fn local_ms(&self, date: &str, time: &str) -> f64;
    /// The local wall-clock time of `ms`, `HH:MM` (`getHours`, `getMinutes`, padded), as
    /// `streak-reminder.ts` `isStreakReminder` writes it.
    fn local_time(&self, ms: f64) -> String;
}
