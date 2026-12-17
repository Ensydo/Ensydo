//! The When picker's "Other…" reminder (`ReminderPanel.svelte`'s wheel): which columns the wheel
//! has, the offset its position stands for, when that fires and whether it may be added. The
//! shell draws the wheel and says the words; the `when` feature's reminder edit adds it.

use ensydo_kernel::reminders::reminder_at;
use ensydo_kernel::zone::Zone as _;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::Cx;
use super::row::{DateFact, fact_on};
use super::task::{MAX_REMINDERS, ReminderWord, reminder_word};

const MINUTE: i64 = 1;
const HOUR: i64 = 60;
const DAY: i64 = 24 * HOUR;
const WEEK: i64 = 7 * DAY;

/// The days an all-day wheel goes back (`DAYS`): the day itself, a week of days, two weeks.
pub const DAYS: [i64; 9] = [0, 1, 2, 3, 4, 5, 6, 7, 14];
/// The units a timed wheel has, in minutes, in order.
pub const UNITS: [i64; 4] = [MINUTE, HOUR, DAY, WEEK];

/// How many of `unit` the amount column goes up to (`MOST`).
#[must_use]
pub fn most(unit: i64) -> i64 {
    match unit {
        HOUR => 48,
        DAY => 31,
        WEEK => 52,
        _ => 60,
    }
}

/// Where the wheel stands (`wheel`): an all-day date's `day` before it, `hour` and `minute`; a
/// timed date's `amount` of `unit` (minutes) before it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Wheel {
    /// Days before the date (one of [`DAYS`]).
    pub day: i64,
    /// The hour on that day.
    pub hour: i64,
    /// The minute on that day (a multiple of 5).
    pub minute: i64,
    /// How many [`Self::unit`]s before.
    pub amount: i64,
    /// The unit, in minutes (one of [`UNITS`]).
    pub unit: i64,
}

impl Default for Wheel {
    fn default() -> Self {
        Self {
            day: 0,
            hour: 9,
            minute: 0,
            amount: 15,
            unit: MINUTE,
        }
    }
}

/// What the shell sends: the date the reminders are before, the wheel, what's set.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtherInput {
    /// `YYYY-MM-DD` of the date.
    pub date: String,
    /// Its `HH:MM`, none for all day.
    #[serde(default)]
    pub time: Option<String>,
    /// Where the wheel stands.
    #[serde(default)]
    pub wheel: Wheel,
    /// The offsets set (minutes).
    #[serde(default)]
    pub set: Vec<i64>,
    /// The time (ms), for the context before a start.
    pub now: i64,
}

/// The wheel's columns and what its position adds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtherReminder {
    /// A timed date: amount and unit; all day: day, hour and minute.
    pub timed: bool,
    /// The all-day wheel's days ([`DAYS`]).
    pub days: Vec<i64>,
    /// The timed wheel's units ([`UNITS`]).
    pub units: Vec<i64>,
    /// How far the amount column goes for the wheel's unit.
    pub most: i64,
    /// The amount, at most [`Self::most`].
    pub amount: i64,
    /// The offset the wheel stands for (minutes).
    pub minutes: i64,
    /// How long before it is.
    pub word: ReminderWord,
    /// When it fires; none when it can't be worked out.
    pub fires: Option<DateFact>,
    /// Neither set already nor one too many.
    pub can_add: bool,
}

/// The "Other…" wheel for `input` in `cx`.
#[must_use]
pub fn other(cx: &Cx, input: &OtherInput) -> OtherReminder {
    let time = input.time.clone().filter(|t| !t.is_empty());
    let timed = time.is_some();
    let w = input.wheel;
    let most = most(w.unit);
    let amount = w.amount.clamp(1, most);
    let minutes = if timed {
        -amount * w.unit
    } else {
        -w.day * DAY + w.hour * HOUR + w.minute
    };
    let due =
        json!({ "date": input.date, "time": time.clone().map_or(Value::Null, Value::String) });
    #[expect(clippy::cast_precision_loss, reason = "minutes, far below 2^53")]
    let at = reminder_at(&due, minutes as f64, &cx.tz);
    let fires = at
        .is_finite()
        .then(|| fact_on(&cx.tz.local_date(at), Some(cx.tz.local_time(at)), &cx.today))
        .flatten();
    let taken = input.set.contains(&minutes);
    OtherReminder {
        timed,
        days: DAYS.to_vec(),
        units: UNITS.to_vec(),
        most,
        amount,
        minutes,
        word: reminder_word(minutes, timed),
        fires,
        can_add: !taken && input.set.len() < MAX_REMINDERS,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::screens::fallback_cx;

    fn cx() -> Cx {
        // 2026-12-17 12:00 UTC
        fallback_cx(1_797_508_800_000)
    }

    #[test]
    fn all_day_wheel_is_days_before_at_a_time() {
        let r = other(
            &cx(),
            &OtherInput {
                date: "2026-12-20".into(),
                time: None,
                wheel: Wheel {
                    day: 2,
                    hour: 8,
                    minute: 30,
                    ..Wheel::default()
                },
                set: vec![],
                now: 0,
            },
        );
        assert!(!r.timed);
        assert_eq!(r.minutes, -2 * DAY + 8 * HOUR + 30);
        let f = r.fires.expect("fires");
        assert_eq!(
            (f.date.as_str(), f.time.as_deref()),
            ("2026-12-18", Some("08:30"))
        );
        assert!(r.can_add);
    }

    #[test]
    fn timed_wheel_is_an_amount_of_a_unit_capped_by_the_unit() {
        let r = other(
            &cx(),
            &OtherInput {
                date: "2026-12-20".into(),
                time: Some("15:00".into()),
                wheel: Wheel {
                    amount: 50,
                    unit: HOUR,
                    ..Wheel::default()
                },
                set: vec![],
                now: 0,
            },
        );
        assert!(r.timed);
        assert_eq!((r.most, r.amount, r.minutes), (48, 48, -48 * HOUR));
        let f = r.fires.expect("fires");
        assert_eq!(
            (f.date.as_str(), f.time.as_deref()),
            ("2026-12-18", Some("15:00"))
        );
    }

    #[test]
    fn a_set_offset_or_a_full_list_cannot_be_added() {
        let input = OtherInput {
            date: "2026-12-20".into(),
            time: Some("15:00".into()),
            wheel: Wheel::default(),
            set: vec![-15],
            now: 0,
        };
        assert!(!other(&cx(), &input).can_add);
        let full = OtherInput {
            set: (1..=10).collect(),
            ..input
        };
        assert!(!other(&cx(), &full).can_add);
    }
}
