//! `streak-reminder.ts`: on the last day a Do routine's streak can still be kept, one reminder
//! at the time picked in Settings (synced settings `streakReminder`, `streakReminderTime`; on at
//! 18:00 for someone who never picked), unless it's done by then. The coming days are worked out
//! as if the routine is kept until then. The host's zone comes in as a [`Zone`].
//! Tests: `packages/core/src/streak-reminder.test.ts` (on the shim); `#[cfg(test)]` below.

use serde_json::Value;

use crate::habits::{HabitError, shift_date};
use crate::js::{cmp_utf16, truthy};
use crate::routines::{
    Kind, Often, Period, Routine, Track, add_interval, day_progress, days_between, is_due_on,
    next_due_date, period_progress, routine_stats,
};
use crate::zone::Zone;

type Result<T> = std::result::Result<T, HabitError>;

/// `streak-reminder.ts` `StreakSetting`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StreakSetting {
    /// On.
    pub on: bool,
    /// `HH:mm`, local wall-clock time.
    pub time: String,
}

/// `streak-reminder.ts` `DEFAULT_STREAK_REMINDER`'s time.
pub const DEFAULT_TIME: &str = "18:00";

/// `streak-reminder.ts` `STREAK_HORIZON_DAYS`: how far ahead streak reminders are worked out.
pub const STREAK_HORIZON_DAYS: i64 = 10;

/// `streak-reminder.ts` `streakSettingOf`: the setting from a settings record's fields (missing
/// or unknown: the default).
#[must_use]
pub fn streak_setting_of(fields: Option<&Value>) -> StreakSetting {
    let get = |k: &str| fields.and_then(|f| f.get(k));
    StreakSetting {
        on: get("streakReminder").and_then(Value::as_str) != Some("off"),
        time: get("streakReminderTime")
            .and_then(Value::as_str)
            .unwrap_or(DEFAULT_TIME)
            .to_owned(),
    }
}

/// `streak-reminder.ts` `streakSetting`: the setting from the records (`LocalRecord`s as
/// JSON; the first settings record's).
#[must_use]
pub fn streak_setting<'a>(records: impl IntoIterator<Item = &'a Value>) -> StreakSetting {
    for r in records {
        let payload = r.get("payload");
        if payload.and_then(|p| p.get("type")).and_then(Value::as_str) == Some("settings") {
            return streak_setting_of(payload.and_then(|p| p.get("fields")));
        }
    }
    streak_setting_of(None)
}

/// What the streak reminder reads of a `habits.ts` `ResolvedHabit`.
#[derive(Debug, Clone, PartialEq)]
pub struct StreakHabit {
    /// `routine`
    pub routine: Routine,
    /// `data`: the track this user sees.
    pub track: Track,
    /// `mine`: this user checks it in themselves.
    pub mine: bool,
    /// `takesPart`
    pub takes_part: bool,
    /// `archivedAt` set.
    pub archived: bool,
    /// `fields.deletedAt` set.
    pub deleted: bool,
}

impl StreakHabit {
    /// A `ResolvedHabit` as JSON.
    #[must_use]
    pub fn from_json(h: &Value) -> Self {
        let routine = h
            .get("routine")
            .map(Routine::from_json)
            .unwrap_or_else(|| Routine::from_json(&Value::Null));
        Self {
            routine,
            track: Track::from_json(h.get("data").unwrap_or(&Value::Null)),
            mine: truthy(h.get("mine")),
            takes_part: truthy(h.get("takesPart")),
            archived: truthy(h.get("archivedAt")),
            deleted: truthy(h.get("fields").and_then(|f| f.get("deletedAt"))),
        }
    }
}

/// `streak-reminder.ts` `streakEndsOn`: whether `date` (today or later) is the last day of a
/// routine's streak.
///
/// # Errors
/// When a date isn't one.
pub fn streak_ends_on(h: &StreakHabit, date: &str, today: &str, week_start: i64) -> Result<bool> {
    Ok(!cmp_utf16(date, today).is_lt()
        && streak_going(h, today, week_start)?
        && last_day(h, date, week_start)?)
}

/// `streakGoing`: whether a Do routine of this user's has a streak going today.
fn streak_going(h: &StreakHabit, today: &str, week_start: i64) -> Result<bool> {
    Ok(h.routine.kind == Kind::Build
        && h.mine
        && h.takes_part
        && !h.archived
        && !h.deleted
        && routine_stats(&h.track, today, week_start)?
            .streak
            .is_some_and(|s| s != 0.0 && !s.is_nan()))
}

/// `lastDay`: whether `date` is the last day its period's goal can be met, and it isn't yet.
fn last_day(h: &StreakHabit, date: &str, week_start: i64) -> Result<bool> {
    let t = &h.track;
    if t.data.checkins.get(date).is_some_and(|c| c.skipped) || day_progress(t, date).fraction >= 1.0
    {
        return Ok(false);
    }
    match &h.routine.often {
        Often::Every {
            n,
            unit,
            from_done: true,
        } => {
            // Due on its due date and, kept until then, every N after it.
            let Some(mut due) = next_due_date(t, None)? else {
                return Ok(false);
            };
            #[expect(
                clippy::cast_possible_truncation,
                reason = "a count of days, weeks or months, as routines.rs reads it"
            )]
            let n = *n as i64;
            while cmp_utf16(&due, date).is_lt() {
                let next = add_interval(&due, n, *unit)?;
                // (An interval of none would never get there.)
                if next == due {
                    return Ok(false);
                }
                due = next;
            }
            Ok(due == date)
        }
        Often::Times {
            per: Period::Day, ..
        } => is_due_on(t, date, week_start),
        _ => {
            // N times a week or month (once a block): a time a day at most, so the last day is
            // the one from which every day left is needed.
            let Some(before) = period_progress(t, date, week_start, Some(&shift_date(date, -1)?))?
            else {
                return Ok(false);
            };
            let left = before.need - before.times;
            #[expect(clippy::cast_precision_loss, reason = "days within a period")]
            let days_left = (days_between(date, &before.range.end)? + 1) as f64;
            #[expect(clippy::float_cmp, reason = "JS's `===`, exactly")]
            let last = left > 0.0 && left == days_left;
            Ok(last)
        }
    }
}

/// `streak-reminder.ts` `streakFireTimes`: when a routine's streak reminders fire after `now`
/// (ms), over the next `days` days (at most [`STREAK_HORIZON_DAYS`]), as times in ms. `today`:
/// the day the streak is worked out on.
///
/// # Errors
/// When a date isn't one.
pub fn streak_fire_times(
    h: &StreakHabit,
    setting: &StreakSetting,
    now: f64,
    week_start: i64,
    days: f64,
    today: &str,
    zone: &dyn Zone,
) -> Result<Vec<f64>> {
    if !setting.on || !streak_going(h, today, week_start)? {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    let mut i = 0_i64;
    #[expect(clippy::cast_precision_loss, reason = "a few days")]
    while (i as f64) < days && i < STREAK_HORIZON_DAYS {
        let date = shift_date(today, i)?;
        i += 1;
        if !last_day(h, &date, week_start)? {
            continue;
        }
        let at = zone.local_ms(&date, &setting.time);
        if !at.is_nan() && at > now {
            out.push(at);
        }
    }
    Ok(out)
}

/// `streak-reminder.ts` `isStreakReminder`: whether a routine's reminder firing at `at` (ms) is
/// its streak reminder: at the setting's time, today, and the streak still ends today.
///
/// # Errors
/// When a date isn't one.
pub fn is_streak_reminder(
    h: &StreakHabit,
    at: f64,
    setting: &StreakSetting,
    today: &str,
    week_start: i64,
    zone: &dyn Zone,
) -> Result<bool> {
    Ok(setting.on
        && zone.local_time(at) == setting.time
        && zone.local_date(at) == today
        && streak_ends_on(h, today, today, week_start)?)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    /// UTC, as a host in UTC reads `Date`.
    struct Utc;

    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_precision_loss,
        reason = "times in 2026, in ms"
    )]
    impl Zone for Utc {
        fn local_date(&self, ms: f64) -> String {
            crate::dates::iso_date((ms / 86_400_000.0).floor() as i64)
        }
        fn local_ms(&self, date: &str, time: &str) -> f64 {
            let day = crate::habits::parse(date).unwrap();
            let (h, m) = time.split_once(':').unwrap();
            let min = h.parse::<i64>().unwrap() * 60 + m.parse::<i64>().unwrap();
            ((day * 1440 + min) * 60_000) as f64
        }
        fn local_time(&self, ms: f64) -> String {
            let min = ((ms / 60_000.0).floor() as i64).rem_euclid(1440);
            format!("{:02}:{:02}", min / 60, min % 60)
        }
    }

    fn at(date: &str, time: &str) -> f64 {
        Utc.local_ms(date, time)
    }

    /// A daily Do routine of this user's, done `done` (dates), started 2026-10-01.
    fn daily(done: &[&str]) -> StreakHabit {
        let routine = json!({
            "kind": "build",
            "often": { "type": "times", "per": "day", "count": 1 },
            "amount": { "target": 1, "unit": "times", "step": 1 },
            "who": null,
        });
        let checkins: serde_json::Map<String, Value> = done
            .iter()
            .map(|d| ((*d).to_owned(), json!({ "count": 1, "skipped": false })))
            .collect();
        StreakHabit::from_json(&json!({
            "routine": routine,
            "mine": true,
            "takesPart": true,
            "archivedAt": null,
            "fields": {},
            "data": {
                "goal": { "per": "day", "count": 1 },
                "startDate": "2026-10-01",
                "checkins": checkins,
                "routine": routine,
            },
        }))
    }

    #[test]
    fn settings_default_to_on_at_six() {
        assert_eq!(
            streak_setting_of(None),
            StreakSetting {
                on: true,
                time: "18:00".into()
            }
        );
        let records = [
            json!({ "payload": { "type": "task", "fields": {} } }),
            json!({ "payload": { "type": "settings", "fields": { "streakReminder": "off", "streakReminderTime": "07:30" } } }),
        ];
        assert_eq!(
            streak_setting(&records),
            StreakSetting {
                on: false,
                time: "07:30".into()
            }
        );
    }

    #[test]
    fn a_weekly_goal_reminds_on_the_last_day_it_can_be_met() {
        let routine = json!({
            "kind": "build",
            "often": { "type": "times", "per": "week", "count": 3 },
            "amount": { "target": 1, "unit": "times", "step": 1 },
            "who": null,
        });
        // Week of Mon 2026-10-05 met; the next one has one done by Friday.
        let checkins = json!({
            "2026-10-05": { "count": 1, "skipped": false },
            "2026-10-06": { "count": 1, "skipped": false },
            "2026-10-07": { "count": 1, "skipped": false },
            "2026-10-12": { "count": 1, "skipped": false },
        });
        let h = StreakHabit::from_json(&json!({
            "routine": routine, "mine": true, "takesPart": true, "archivedAt": null, "fields": {},
            "data": { "goal": { "per": "week", "count": 3 }, "startDate": "2026-10-05",
                      "checkins": checkins, "routine": routine },
        }));
        // Two left: Saturday is the last day both still fit.
        assert!(!streak_ends_on(&h, "2026-10-16", "2026-10-13", 1).unwrap());
        assert!(streak_ends_on(&h, "2026-10-17", "2026-10-13", 1).unwrap());
        assert!(!streak_ends_on(&h, "2026-10-12", "2026-10-13", 1).unwrap());
        // Someone else's (only watched), or archived: none.
        let mut other = h.clone();
        other.mine = false;
        assert!(!streak_ends_on(&other, "2026-10-17", "2026-10-13", 1).unwrap());
        let mut archived = h;
        archived.archived = true;
        assert!(!streak_ends_on(&archived, "2026-10-17", "2026-10-13", 1).unwrap());
    }

    #[test]
    fn a_daily_streak_reminds_each_evening_until_done() {
        let h = daily(&["2026-10-01", "2026-10-02"]);
        let setting = streak_setting_of(None);
        let now = at("2026-10-03", "09:00");
        let times = streak_fire_times(&h, &setting, now, 1, 3.0, "2026-10-03", &Utc).unwrap();
        assert_eq!(
            times,
            [
                at("2026-10-03", "18:00"),
                at("2026-10-04", "18:00"),
                at("2026-10-05", "18:00")
            ]
        );
        assert!(
            is_streak_reminder(
                &h,
                at("2026-10-03", "18:00"),
                &setting,
                "2026-10-03",
                1,
                &Utc
            )
            .unwrap()
        );
        assert!(
            !is_streak_reminder(
                &h,
                at("2026-10-03", "18:01"),
                &setting,
                "2026-10-03",
                1,
                &Utc
            )
            .unwrap()
        );
        // Done today: tomorrow on.
        let h = daily(&["2026-10-01", "2026-10-02", "2026-10-03"]);
        assert!(!streak_ends_on(&h, "2026-10-03", "2026-10-03", 1).unwrap());
        assert!(streak_ends_on(&h, "2026-10-04", "2026-10-03", 1).unwrap());
        // No streak going: nothing.
        let h = daily(&[]);
        assert_eq!(
            streak_fire_times(&h, &setting, now, 1, 10.0, "2026-10-03", &Utc).unwrap(),
            [] as [f64; 0]
        );
    }
}
