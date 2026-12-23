//! A zone of the host, asked as seldom as possible: on the web every question goes to `Intl`,
//! which takes far longer than the rest of an occurrence. The offsets at the ends of short spans
//! are remembered, and what's between two equal ones needs no question.

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::rc::Rc;

use super::Work;
use crate::dates::{civil_from_days, days_from_civil};
use crate::quickadd::{Offsets, Zone};

const DAY: i64 = 86_400;
/// How long a span is (seconds). No zone of the database changes its offset twice within it (the
/// closest two are four days apart: Freetown, September 1939), so equal offsets at both ends hold
/// for all of it, and different ones mean one change (`a_span_holds_one_change_at_most`)
pub(super) const SPAN: i64 = 2 * DAY;
/// What a question costs ([`Work`]): `Intl.DateTimeFormat.formatToParts` and reading its parts
pub(super) const ASK_WORK: u64 = 17_000;
/// No zone's offset changed before this year
const FIRST_YEAR: i64 = 1800;
/// From this year on a zone's offsets follow from the calendar alone: a year is like any other
/// that starts on the same weekday and is as long. The next 28 years have one of each kind
const REPEATS_FROM: i64 = 2101;

/// Around the one change in a span: a second before it, and one at or after it
#[derive(Debug, Clone, Copy)]
struct Change {
    last: i64,
    next: i64,
}

/// A zone of the host with the offsets asked for so far
pub(super) struct HostZone {
    zone: Zone,
    work: Rc<Work>,
    /// The offsets at the starts of spans, by the span's number
    edges: RefCell<BTreeMap<i64, f64>>,
    /// The spans with a change
    changes: RefCell<BTreeMap<i64, Change>>,
}

impl HostZone {
    /// `zone`, with its questions counted in `work`. When that's used up, an offset that isn't
    /// known yet is refused ([`Work::refused`])
    pub fn counted(zone: Zone, work: &Rc<Work>) -> Zone {
        Zone::new(Self {
            zone,
            work: Rc::clone(work),
            edges: RefCell::new(BTreeMap::new()),
            changes: RefCell::new(BTreeMap::new()),
        })
    }

    /// Asks the host, None when there's no work left for it
    fn ask(&self, second: i64) -> Option<f64> {
        if self.work.is_spent() {
            return None;
        }
        self.work.spend(ASK_WORK);
        #[expect(clippy::cast_precision_loss, reason = "within the years 1799 to 2129")]
        Some(self.zone.offset_at(second as f64 * 1000.0))
    }

    fn edge(&self, span: i64) -> Option<f64> {
        if let Some(offset) = self.edges.borrow().get(&span) {
            return Some(*offset);
        }
        let offset = self.ask(span * SPAN)?;
        self.edges.borrow_mut().insert(span, offset);
        Some(offset)
    }

    fn offset(&self, second: i64) -> Option<f64> {
        let second = like(second);
        let span = second.div_euclid(SPAN);
        let (before, after) = (self.edge(span)?, self.edge(span + 1)?);
        let same = |a: f64, b: f64| a.total_cmp(&b).is_eq();
        if same(before, after) {
            return Some(before);
        }
        let known = self.changes.borrow().get(&span).copied();
        let mut change = known.unwrap_or(Change {
            last: span * SPAN,
            next: (span + 1) * SPAN,
        });
        // Halving the time around the change: a span's questions end after some twenty
        while change.last < second && second < change.next {
            let middle = change.last + (change.next - change.last) / 2;
            let offset = self.ask(middle)?;
            if same(offset, before) {
                change.last = middle;
            } else if same(offset, after) {
                change.next = middle;
            } else {
                // A host whose zones change more often than that
                return self.ask(second);
            }
            self.changes.borrow_mut().insert(span, change);
        }
        Some(if second <= change.last { before } else { after })
    }
}

impl Offsets for HostZone {
    fn offset_ms(&self, t: f64) -> f64 {
        #[expect(
            clippy::cast_possible_truncation,
            reason = "`Zone` clamps `t` to ±8.64e15 ms"
        )]
        let second = (t / 1000.0).floor() as i64;
        self.offset(second).unwrap_or_else(|| {
            self.work.refuse();
            0.0
        })
    }
}

/// A second between 1799 and 2129 at which every zone has the offset it has at `second`
fn like(second: i64) -> i64 {
    let first = days_from_civil(FIRST_YEAR, 1, 1) * DAY;
    if second < first {
        return first - DAY;
    }
    if second < days_from_civil(REPEATS_FROM, 1, 1) * DAY {
        return second;
    }
    let (year, _, _) = civil_from_days(second.div_euclid(DAY));
    let kind = |year: i64| {
        let start = days_from_civil(year, 1, 1);
        (start.rem_euclid(7), days_from_civil(year + 1, 1, 1) - start)
    };
    let wanted = kind(year);
    let alike = (REPEATS_FROM..REPEATS_FROM + 28)
        .find(|y| kind(*y) == wanted)
        .unwrap_or(year);
    second - (days_from_civil(year, 1, 1) - days_from_civil(alike, 1, 1)) * DAY
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::quickadd::tzdb;
    use jiff::{Timestamp, tz};

    /// Every zone of the database, at every change and between them: the same offsets as asking
    #[test]
    fn a_span_holds_one_change_at_most() {
        let second = |year: i64| days_from_civil(year, 1, 1) * DAY;
        let from = Timestamp::from_second(second(1)).unwrap();
        for name in tz::db().available() {
            let zone = tzdb::named(name.as_str());
            let work = Rc::new(Work::new(u64::MAX));
            let remembered = HostZone::counted(zone.clone(), &work);
            #[expect(clippy::cast_precision_loss, reason = "a date's seconds")]
            let same = |second: i64| {
                let ms = second as f64 * 1000.0;
                let (is, wanted) = (remembered.offset_at(ms), zone.offset_at(ms));
                assert!(
                    is.total_cmp(&wanted).is_eq(),
                    "{name} {second}: {is} {wanted}"
                );
            };
            let rules = tz::db().get(name.as_str()).unwrap();
            let mut last = i64::MIN;
            for change in rules.following(from) {
                let at = change.timestamp().as_second();
                if at > second(2110) {
                    break;
                }
                assert!(last == i64::MIN || at - last > SPAN, "{name}");
                last = at;
                for by in [0, 1, 2, 3_600, DAY, SPAN, 5 * DAY] {
                    same(at - by);
                    same(at + by);
                }
            }
            // Long ago and far ahead too
            for i in 0..200 {
                same(second(1) + i * 1_577_847_601);
            }
            same(second(1800) - 1);
            same(second(2101) - 1);
        }
        assert!(tz::db().available().count() > 400);
    }

    #[test]
    fn what_was_asked_isnt_asked_again() {
        let work = Rc::new(Work::new(u64::MAX));
        let zone = HostZone::counted(tzdb::named("Europe/Berlin"), &work);
        // 2026-03-29T01:00:00Z, and every minute of the days around it
        let ask = || {
            for minute in -2_000..2_000 {
                let _ = zone.offset_at((1_774_746_000 + minute * 60) as f64 * 1000.0);
            }
            (u64::MAX - work.left.get()) / ASK_WORK
        };
        let asked = ask();
        assert!((3..=25).contains(&asked), "{asked}");
        assert_eq!(ask(), asked);
    }
}
