//! `calendar.ts` and `calendar-hash.ts`: read-only calendar subscriptions. This first step holds
//! ical.js's part, ported: `ics` (the reader), `recur` (RRULE) and `vtimezone` (a feed's own
//! zones), and `details` (attendees, alarms, join links). `parseCalendar` on top of them, and its
//! fixtures from ical.js, come next (n1fxWHCV); until then only the tests use them.
#![expect(
    dead_code,
    reason = "parseCalendar, the next step of n1fxWHCV, uses them; for now only tests do"
)]

mod details;
mod ics;
mod recur;
mod vtimezone;

pub use details::{Attachment, EventAttendee, EventPerson, Geo, MAX_ATTENDEES};

#[cfg(test)]
mod parts_tests;
