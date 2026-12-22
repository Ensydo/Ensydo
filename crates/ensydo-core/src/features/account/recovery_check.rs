//! The recovery key check's schedule (`recovery-check.ts`, iecX5ciS): now and then the app asks
//! people to type their recovery key, so a lost one is found while a new one can still be made.
//! Two weeks after the key was made, then two months, then every six months; Not now (or ✕, or
//! I can't find it) asks again in a week.
//!
//! The schedule lives in the synced `tipsSeen` (strings only), so a check on one device counts on
//! every one: [`SINCE`] when the key was made (or first seen by this feature), [`CHECKED`] the
//! last right answer, [`CHECKS`] how many, [`LATER`] until when it waits after Not now. These are
//! the web's functions over that map, with the same keys and ISO strings.

use ensydo_kernel::repo::{iso_string, parse_date};
use serde_json::{Map, Value};

/// When the key was made (or first seen).
pub const SINCE: &str = "recovery-since";
/// The last right answer.
pub const CHECKED: &str = "recovery-checked";
/// How many right answers.
pub const CHECKS: &str = "recovery-checks";
/// Until when it waits after Not now.
pub const LATER: &str = "recovery-later";

const DAY: f64 = 86_400_000.0;
/// After the key was made, after the first right answer, after every later one (`GAPS`).
pub const GAPS: [f64; 3] = [14.0 * DAY, 60.0 * DAY, 182.0 * DAY];
/// Not now, ✕, or I can't find it (`LATER_MS`).
pub const LATER_MS: f64 = 7.0 * DAY;

/// `tipsSeen` as stored: its string values by key.
pub type Seen = Map<String, Value>;

fn time(seen: &Seen, key: &str) -> Option<f64> {
    let t = parse_date(seen.get(key)?.as_str()?);
    (!t.is_nan()).then_some(t)
}

/// `Math.max(0, Number.parseInt(seen[CHECKS] ?? '0', 10) || 0)`: the leading digits, else 0.
fn checks(seen: &Seen) -> usize {
    let s = seen
        .get(CHECKS)
        .and_then(Value::as_str)
        .unwrap_or("0")
        .trim_start();
    if s.starts_with('-') {
        return 0;
    }
    let digits: String = s
        .trim_start_matches('+')
        .chars()
        .take_while(char::is_ascii_digit)
        .collect();
    if digits.is_empty() {
        return 0;
    }
    // Only too many digits fail: a count past any gap.
    digits.parse().unwrap_or(usize::MAX)
}

fn iso(ms: f64) -> Value {
    Value::String(iso_string(ms).unwrap_or_default())
}

/// `dueAt`: when it's due next (ms), or `None` until it knows when the key was made
/// ([`start_from`] first).
#[must_use]
pub fn due_at(seen: &Seen) -> Option<f64> {
    let since = time(seen, SINCE)?;
    let from = since.max(time(seen, CHECKED).unwrap_or(since));
    let gap = GAPS
        .get(checks(seen).min(GAPS.len() - 1))
        .copied()
        .unwrap_or(GAPS[2]);
    let at = from + gap;
    Some(at.max(time(seen, LATER).unwrap_or(at)))
}

/// `due`: whether to ask now.
#[must_use]
pub fn due(seen: &Seen, now: f64) -> bool {
    due_at(seen).is_some_and(|at| now >= at)
}

/// `startFrom`: the first time this account is seen with a recovery key, the schedule starts
/// now; `None` when it has started.
#[must_use]
pub fn start_from(seen: &Seen, now: f64) -> Option<Seen> {
    if time(seen, SINCE).is_some() {
        return None;
    }
    let mut next = seen.clone();
    next.insert(SINCE.to_owned(), iso(now));
    Some(next)
}

/// `madeNew`: a new recovery key, the schedule starts over.
#[must_use]
pub fn made_new(seen: &Seen, now: f64) -> Seen {
    let mut next = seen.clone();
    next.insert(SINCE.to_owned(), iso(now));
    next.remove(CHECKED);
    next.remove(CHECKS);
    next.remove(LATER);
    next
}

/// `checked`: they typed it right.
#[must_use]
pub fn checked(seen: &Seen, now: f64) -> Seen {
    let mut next = seen.clone();
    next.insert(CHECKED.to_owned(), iso(now));
    next.insert(
        CHECKS.to_owned(),
        Value::String(checks(seen).saturating_add(1).to_string()),
    );
    next.remove(LATER);
    next
}

/// `later`: Not now, ✕, or I can't find it: again in a week.
#[must_use]
pub fn later(seen: &Seen, now: f64) -> Seen {
    let mut next = seen.clone();
    next.insert(LATER.to_owned(), iso(now + LATER_MS));
    next
}

#[cfg(test)]
mod tests {
    //! `recovery-check.test.ts`, case by case.
    use super::*;
    use serde_json::json;

    const T0: f64 = 1_767_225_600_000.0; // 2026-01-01T00:00:00Z

    fn seen(v: &Value) -> Seen {
        v.as_object().unwrap().clone()
    }

    #[test]
    fn waits_until_it_knows_when_the_key_was_made() {
        assert_eq!(due_at(&Seen::new()), None);
        assert!(!due(&Seen::new(), T0 + 1000.0 * DAY));
    }

    #[test]
    fn starts_once_and_asks_two_weeks_after() {
        let s = start_from(&seen(&json!({"other": "x"})), T0).unwrap();
        assert_eq!(s["other"], "x");
        assert_eq!(s[SINCE], "2026-01-01T00:00:00.000Z");
        assert_eq!(start_from(&s, T0 + DAY), None);
        assert!(!due(&s, T0 + 14.0 * DAY - 1.0));
        assert!(due(&s, T0 + 14.0 * DAY));
    }

    #[test]
    fn asks_after_two_months_then_every_six_months_from_each_right_answer() {
        let mut s = start_from(&Seen::new(), T0).unwrap();
        let first = T0 + 20.0 * DAY;
        s = checked(&s, first);
        assert_eq!(due_at(&s), Some(first + 60.0 * DAY));
        let second = first + 61.0 * DAY;
        s = checked(&s, second);
        assert_eq!(due_at(&s), Some(second + 182.0 * DAY));
        let third = second + 200.0 * DAY;
        s = checked(&s, third);
        assert_eq!(due_at(&s), Some(third + 182.0 * DAY));
        assert_eq!(s[CHECKS], "3");
    }

    #[test]
    fn asks_again_a_week_after_not_now_and_a_right_answer_ends_the_wait() {
        let mut s = start_from(&Seen::new(), T0).unwrap();
        let asked = T0 + 15.0 * DAY;
        s = later(&s, asked);
        assert!(!due(&s, asked + 7.0 * DAY - 1.0));
        assert!(due(&s, asked + 7.0 * DAY));
        s = checked(&s, asked + 8.0 * DAY);
        assert_eq!(due_at(&s), Some(asked + 8.0 * DAY + 60.0 * DAY));
        assert!(!s.contains_key(LATER));
    }

    #[test]
    fn starts_over_with_a_new_key() {
        let mut s = checked(
            &checked(&start_from(&Seen::new(), T0).unwrap(), T0 + 20.0 * DAY),
            T0 + 90.0 * DAY,
        );
        s = later(&s, T0 + 300.0 * DAY);
        let made = T0 + 301.0 * DAY;
        s = made_new(&s, made);
        assert_eq!(due_at(&s), Some(made + 14.0 * DAY));
        assert!(!s.contains_key(CHECKS) && !s.contains_key(CHECKED) && !s.contains_key(LATER));
    }

    #[test]
    fn reads_damaged_values_as_missing() {
        assert_eq!(due_at(&seen(&json!({ SINCE: "nope" }))), None);
        let since = "2026-01-01T00:00:00.000Z";
        assert_eq!(
            due_at(&seen(&json!({ SINCE: since, CHECKS: "x" }))),
            Some(T0 + 14.0 * DAY)
        );
        // parseInt's leading digits.
        assert_eq!(checks(&seen(&json!({ CHECKS: "2x" }))), 2);
        assert_eq!(checks(&seen(&json!({ CHECKS: "-3" }))), 0);
        assert_eq!(checks(&seen(&json!({ CHECKS: 5 }))), 0);
    }
}
