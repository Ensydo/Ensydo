//! How search by meaning picks related tasks and when it asks (`apps/web/src/lib/meaning/rules.ts`,
//! `MEANING_RULES`; tuned in ult3oach).

/// At least this, whatever the others score.
pub const FLOOR: f64 = 0.73;
/// At least this far above the median of all tasks' scores.
pub const LIFT: f64 = 0.0;
/// Within this of the best.
pub const SPREAD: f64 = 0.3;
/// How much less a task's rows after its title count.
pub const DROP: f64 = 0.01;
/// Related tasks after rows the words found, at most.
pub const WITH_WORDS: usize = 3;
/// Related tasks when the words found nothing, at most.
pub const ALONE: usize = 5;
/// Milliseconds after typing stops before the model is asked (the shell's).
pub const PAUSE_MS: u64 = 100;
/// Milliseconds the list waits for the related tasks before it shows without them (the shell's).
pub const HOLD_MS: u64 = 400;
/// How many related tasks a search returns at most (`meaning.search`'s `k`).
pub const K: usize = 30;
/// A query shorter than this (in characters, trimmed) isn't asked about.
pub const MIN_QUERY: usize = 3;
