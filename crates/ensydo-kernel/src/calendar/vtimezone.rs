//! A feed's own VTIMEZONE: `ICAL.Timezone#utcOffset` of ical.js 2.2, which `calendar.ts` prefers
//! to the host's zone of the same name. The observances' onsets are expanded (DTSTART, RDATE,
//! RRULE) up to five years past the time asked about, as ical.js does, and the offset in force
//! at a wall-clock time is looked up the way ical.js looks it up: in a gap the new offset, in an
//! overlap the standard one, before the first onset 0.

use std::cell::RefCell;

use super::Work;
use super::ics::{Component, ParseError, Value};
use super::recur::{Start, WallSecs, wall};

/// An onset: when it happens (UTC, as wall-clock seconds), the offsets before and after
#[derive(Debug, Clone, Copy)]
struct Change {
    utc: WallSecs,
    offset: i64,
    prev: i64,
    daylight: bool,
}

/// A VTIMEZONE and the onsets expanded so far
#[derive(Debug)]
pub(super) struct VTimezone {
    component: Component,
    /// (the last year covered, the onsets sorted)
    changes: RefCell<Option<(i64, Vec<Change>)>>,
}

/// Where the years an expansion covers are counted from
const FIRST_YEAR: i64 = 1970;
/// Onsets read from one observance's RRULE, at most
const MAX_CHANGES: usize = 10_000;

impl VTimezone {
    pub fn new(component: Component) -> Self {
        Self {
            component,
            changes: RefCell::new(None),
        }
    }

    /// `utcOffset(tt)` in seconds for a wall-clock time in year `year`. The onsets are kept from
    /// one call to the next; when a later year needs more, at least as many years are added as
    /// there were. Err when the work ends before the answer is known
    pub fn offset(&self, t: WallSecs, year: i64, work: &Work) -> Result<i64, ParseError> {
        let covered = self.changes.borrow().as_ref().map(|(y, _)| *y);
        if covered.is_none_or(|y| y < year) {
            if work.is_spent() {
                return Err(ParseError);
            }
            let until = covered.map_or(year + 5, |y| (y + (y - FIRST_YEAR).max(5)).max(year + 5));
            let mut changes = Vec::new();
            for c in &self.component.comps {
                expand(c, until, &mut changes, work)?;
            }
            // Onsets may be missing
            if work.is_spent() {
                return Err(ParseError);
            }
            // Stable, as JS's sort: equal onsets keep their order
            changes.sort_by_key(|c| c.utc);
            *self.changes.borrow_mut() = Some((until, changes));
        }
        let guard = self.changes.borrow();
        let changes = guard.as_ref().map(|(_, c)| c.as_slice()).unwrap_or(&[]);
        lookup(changes, t, work)
    }
}

fn offset_of(c: &Component, name: &str) -> Result<Option<i64>, ParseError> {
    Ok(
        match c.prop(name).map(super::ics::Property::first).transpose()? {
            Some(Some(Value::Offset(o))) => Some(o),
            _ => None,
        },
    )
}

/// `_expandComponent`: an observance's onsets up to `until_year`
fn expand(
    c: &Component,
    until_year: i64,
    out: &mut Vec<Change>,
    work: &Work,
) -> Result<(), ParseError> {
    if !c.has("dtstart") || !c.has("tzoffsetto") || !c.has("tzoffsetfrom") {
        return Ok(());
    }
    let Some(Value::Time(start)) = c
        .prop("dtstart")
        .map(super::ics::Property::first)
        .transpose()?
        .flatten()
    else {
        return Ok(());
    };
    let (Some(offset), Some(prev)) = (offset_of(c, "tzoffsetto")?, offset_of(c, "tzoffsetfrom")?)
    else {
        return Ok(());
    };
    let daylight = c.name == "daylight";
    let change = |local: WallSecs, utc: bool| Change {
        utc: if utc { local } else { local - prev },
        offset,
        prev,
        daylight,
    };
    if !c.has("rrule") && !c.has("rdate") {
        out.push(change(wall(&start), false));
        return Ok(());
    }
    for p in c.props_named("rdate") {
        let Some(Value::Time(t) | Value::Period(t)) = p.first()? else {
            continue;
        };
        if t.is_date {
            let time = start.hour * 3_600 + start.minute * 60 + start.second;
            out.push(change(wall(&t) + time, start.utc));
        } else {
            out.push(change(wall(&t), t.utc));
        }
    }
    if let Some(Some(Value::Recur(rule))) = c
        .prop("rrule")
        .map(super::ics::Property::first)
        .transpose()?
    {
        let until = rule.until()?.map(|u| {
            // A UTC UNTIL is moved into the observance's local time
            if u.utc { wall(&u) + prev } else { wall(&u) }
        });
        let from = Start {
            year: start.year,
            month: start.month,
            day: start.day,
            hour: start.hour,
            minute: start.minute,
            second: start.second,
            is_date: start.is_date,
        };
        let last = wall(&super::ics::Time {
            year: until_year + 1,
            month: 1,
            day: 1,
            hour: 0,
            minute: 0,
            second: 0,
            is_date: false,
            utc: false,
        });
        // A rule changes the offset a few times a year: more is a hostile file
        for t in rule.iter(from, until, work).take(MAX_CHANGES) {
            if t >= last {
                break;
            }
            out.push(change(t, false));
        }
    }
    Ok(())
}

/// The offset in force at wall-clock `t` (`utcOffset` after `_ensureCoverage`)
fn lookup(changes: &[Change], t: WallSecs, work: &Work) -> Result<i64, ParseError> {
    let Some(last) = changes.len().checked_sub(1) else {
        return Ok(0);
    };
    // The onset as a wall-clock time: in the offset before it, or after it when it goes back
    let local = |c: &Change| c.utc + c.offset.min(c.prev);
    let get = |i: usize| changes.get(i).copied();
    let mut n = nearby(changes, t).min(last);
    let mut found: Option<usize> = None;
    let mut down = false;
    let mut looked = 0;
    while let Some(c) = get(n) {
        looked += 1;
        if looked > 16 {
            // A zone changes a few times a year: this many onsets at once are looked at only as
            // long as the file's work lasts
            if work.is_spent() {
                return Err(ParseError);
            }
            work.spend(3);
        }
        if t >= local(&c) {
            found = Some(n);
        } else {
            down = true;
        }
        if down && found.is_some() {
            break;
        }
        if down {
            let Some(m) = n.checked_sub(1) else {
                return Ok(0);
            };
            n = m;
        } else {
            n += 1;
            if n > last {
                break;
            }
        }
    }
    let Some(i) = found else { return Ok(0) };
    let Some(mut zone) = get(i) else {
        return Ok(0);
    };
    // Going back (an overlap): before the old wall-clock time of the onset, ical.js keeps the
    // previous observance only when this one is daylight and that one standard
    if zone.offset < zone.prev
        && i > 0
        && t < zone.utc + zone.prev
        && let Some(prev) = get(i - 1)
        && zone.daylight
        && !prev.daylight
    {
        zone = prev;
    }
    Ok(zone.offset)
}

/// `_findNearbyChange`: `binsearchInsert`'s index for `t` among the onsets (by UTC time)
fn nearby(changes: &[Change], t: WallSecs) -> usize {
    let (mut low, mut high) = (0_i64, i64::try_from(changes.len()).unwrap_or(0) - 1);
    let mut mid = 0_i64;
    let mut cmp = std::cmp::Ordering::Equal;
    while low <= high {
        mid = low + (high - low) / 2;
        let Some(c) = usize::try_from(mid).ok().and_then(|m| changes.get(m)) else {
            break;
        };
        cmp = t.cmp(&c.utc);
        match cmp {
            std::cmp::Ordering::Less => high = mid - 1,
            std::cmp::Ordering::Greater => low = mid + 1,
            std::cmp::Ordering::Equal => break,
        }
    }
    let idx = if cmp == std::cmp::Ordering::Greater {
        mid + 1
    } else {
        mid
    };
    usize::try_from(idx).unwrap_or(0)
}
