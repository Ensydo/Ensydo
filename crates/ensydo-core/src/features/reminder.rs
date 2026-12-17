//! A reminder's buttons (9XB7nBy1): Done, Snooze, and swiping it away, from a native app's
//! notification, written through the engine without the app's screens. The web's `native/queue.ts`
//! `apply` (what the Capacitor app's notification queued: `done`, `snooze`, `reminderSeen`), as a
//! flow on the engine like [`crate::features::batch`]:
//!
//! - Done on a task completes it (a repeating one moves on to its next occurrence, as a tick does:
//!   the kernel's `complete_item`), unless it already moved past the occurrence the reminder was
//!   for (done on another device): then nothing, so it never skips one. Done on a routine checks
//!   in once more that day, up to the day's goal (`check_in_once`).
//! - Snooze sets the task's `snoozedUntil` and marks its reminder seen (it goes on other devices).
//!   The core picks the time: [`Snooze::Short`] is 15 minutes on, [`Snooze::Morning`] the next
//!   morning at 9:00 in the zone the screens were given (before 4:00 this morning's), as the
//!   Capacitor app's `Reminders.snoozeUntil`.
//! - Seen marks the reminders seen (`markReminderSeen`): other devices drop theirs.
//!
//! Each ends in one [`SyncOp::Done`] for [`Call::Reminder`] with the records it wrote (the screens
//! read those again, the alarms among them), then a push soon when it wrote any.

use std::rc::Rc;

use ensydo_kernel::habits::shift_date;
use ensydo_kernel::js::truthy;
use ensydo_kernel::keys::record_ids;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::repo::complete::complete_item;
use ensydo_kernel::repo::habits::{check_in_once, checkin_log_id};
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::repo::items::update_item;
use ensydo_kernel::repo::marks::mark_reminder_seen;
use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_kernel::zone::Zone as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::routine::Checkins;
use crate::features::sync::{self, Call, Engine};
use crate::screens::Screens;
use crate::screens::zone::Tz;

/// A short snooze, in ms (`Reminders.SNOOZE_MINUTES`).
pub const SHORT_MS: i64 = 15 * 60_000;
/// A snooze until the morning ends at this time (`Reminders.MORNING_HOUR`).
pub const MORNING: &str = "09:00";
/// Before this hour, "the morning" is this one: up at 2 a.m., tomorrow means after sleeping
/// (`Reminders.MORNING_CUTOFF`).
pub const MORNING_CUTOFF: i64 = 4;

/// How long a snooze lasts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Snooze {
    /// [`SHORT_MS`].
    Short,
    /// Until [`MORNING`].
    Morning,
}

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// Done on the reminder of task or routine `id`.
    Done {
        /// The time (ms).
        now: i64,
        /// The task or the routine.
        id: String,
        /// The occurrence the reminder was for (the alarm's `occ`): a task's start date, a
        /// routine's day; empty: the task's current one, a routine's today.
        #[serde(default)]
        occ: String,
    },
    /// Snooze on the reminder of task `id`.
    Snooze {
        /// The time (ms).
        now: i64,
        /// The task.
        id: String,
        /// For how long.
        until: Snooze,
    },
    /// The reminders of `ids` due at `at` were seen (swiped away).
    Seen {
        /// The time (ms).
        now: i64,
        /// The tasks or routines.
        ids: Vec<String>,
        /// When they were due (ms).
        at: i64,
    },
}

/// When a snooze taken at `now` (ms) ends, in `tz`.
#[must_use]
pub fn snooze_until(now: i64, until: Snooze, tz: &Tz) -> i64 {
    match until {
        Snooze::Short => now + SHORT_MS,
        Snooze::Morning => {
            #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
            let at = now as f64;
            let today = tz.local_date(at);
            let day = if tz.local_hour(at) >= MORNING_CUTOFF {
                shift_date(&today, 1).unwrap_or(today)
            } else {
                today
            };
            let ms = tz.local_ms(&day, MORNING);
            #[expect(clippy::cast_possible_truncation, reason = "ms of a date, < 2^53")]
            let ms = ms as i64;
            if ms > now { ms } else { now + SHORT_MS }
        }
    }
}

/// Handles an [`Event`]: starts its flow on the engine.
pub fn update(
    checkins: &Checkins,
    screens: &Screens,
    host: &mut sync::Host,
    event: Event,
    fx: &mut Effects<'_>,
) {
    let now = match &event {
        Event::Done { now, .. } | Event::Snooze { now, .. } | Event::Seen { now, .. } => *now,
    };
    let tz = screens.cx_at(now).tz.clone();
    // A Done may check a routine in: in line with the routine's taps, so neither misses the other.
    let turn = matches!(event, Event::Done { .. }).then(|| checkins.turn());
    host.run_task(now, fx, move |engine| async move {
        if let Some(turn) = &turn {
            turn.wait().await;
        }
        let mut wrote = Vec::new();
        let done = match engine {
            Some(engine) => run(&engine, event, &tz, &mut wrote).await,
            None => Err("the engine isn't open".to_owned()),
        };
        let pushes = !wrote.is_empty();
        let mut out = vec![Effect::Sync(SyncOp::Done {
            call: Call::Reminder { ids: wrote },
            error: done.err(),
        })];
        if pushes {
            out.push(Effect::Sync(SyncOp::PushSoon));
        }
        out
    });
}

/// A record's payload type and fields, when it's there.
async fn stored(engine: &Engine, id: &str) -> Result<Option<(String, Obj)>, String> {
    let record = engine.storage.get(id).await.map_err(|e| e.to_string())?;
    Ok(record.and_then(|r| r.payload).map(|p| {
        let kind = p
            .get("type")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_owned();
        let fields = p
            .get("fields")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        (kind, fields)
    }))
}

/// Marks the reminder of `id` due at `at` seen; `wrote` gets its record.
async fn seen(engine: &Engine, id: &str, at: f64, wrote: &mut Vec<String>) -> Result<(), String> {
    if at <= 0.0 {
        return Ok(());
    }
    mark_reminder_seen(engine, id, at)
        .await
        .map_err(|e| e.to_string())?;
    let key = engine.id_key().await.map_err(|e| e.to_string())?;
    wrote.push(record_ids::reminder_seen(key.as_slice(), id).map_err(|e| e.to_string())?);
    Ok(())
}

/// The engine task; `wrote` gets the ids of the records written, also those written before a
/// failure (the screens read them again, and they're pushed).
async fn run(
    engine: &Rc<Engine>,
    event: Event,
    tz: &Tz,
    wrote: &mut Vec<String>,
) -> Result<(), String> {
    let engine = engine.as_ref();
    match event {
        Event::Done { now, id, occ } => {
            #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
            let at = now as f64;
            match stored(engine, &id).await? {
                Some((kind, _)) if kind == "habit" => {
                    let day = if occ.is_empty() {
                        tz.local_date(at)
                    } else {
                        occ
                    };
                    if check_in_once(engine, &id, &day)
                        .await
                        .map_err(|e| e.to_string())?
                    {
                        wrote.push(
                            checkin_log_id(engine, &id, &day)
                                .await
                                .map_err(|e| e.to_string())?,
                        );
                    }
                }
                Some((kind, f)) if kind == "item" => {
                    // A repeating task already past this occurrence: not moved on once more.
                    let start = f
                        .get("start")
                        .and_then(|s| s.get("date"))
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    let past = truthy(f.get("repeat"))
                        && !occ.is_empty()
                        && !start.is_empty()
                        && start > occ.as_str();
                    let open = !truthy(f.get("completedAt")) && !truthy(f.get("deletedAt"));
                    if open && !past {
                        let copy = complete_item(engine, &id, at, false, tz)
                            .await
                            .map_err(|e| e.to_string())?;
                        wrote.push(id);
                        wrote.extend(copy);
                    }
                }
                // Not here (yet), or not a task or a routine: nothing to do.
                _ => {}
            }
        }
        Event::Snooze { now, id, until } => {
            let open = stored(engine, &id).await?.is_some_and(|(kind, f)| {
                kind == "item" && !truthy(f.get("completedAt")) && !truthy(f.get("deletedAt"))
            });
            if open {
                #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
                let until = snooze_until(now, until, tz) as f64;
                let mut changes = Obj::new();
                changes.insert(
                    "snoozedUntil".into(),
                    Value::String(iso_string(until).map_err(|e| e.to_string())?),
                );
                update_item(engine, &id, changes)
                    .await
                    .map_err(|e| e.to_string())?;
                wrote.push(id.clone());
                #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
                seen(engine, &id, now as f64, wrote).await?;
            }
        }
        Event::Seen { ids, at, .. } => {
            for id in ids {
                #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
                seen(engine, &id, at as f64, wrote).await?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 2026-12-16 12:00 in Berlin.
    const NOON: i64 = 1_797_418_800_000;
    const HOUR: i64 = 3_600_000;

    #[test]
    fn a_snooze_ends_in_15_minutes_or_the_next_morning_at_nine() {
        let tz = Tz::named("Europe/Berlin");
        assert_eq!(snooze_until(NOON, Snooze::Short, &tz), NOON + SHORT_MS);
        // Noon: tomorrow at 9:00.
        assert_eq!(snooze_until(NOON, Snooze::Morning, &tz), NOON + 21 * HOUR);
        // 2 a.m.: this morning's.
        assert_eq!(
            snooze_until(NOON - 10 * HOUR, Snooze::Morning, &tz),
            NOON - 3 * HOUR
        );
        // 4 a.m.: tomorrow's.
        assert_eq!(
            snooze_until(NOON - 8 * HOUR, Snooze::Morning, &tz),
            NOON + 21 * HOUR
        );
        // In another zone, its own morning: 6:00 in New York, so tomorrow's 9:00 there.
        let ny = Tz::named("America/New_York");
        assert_eq!(snooze_until(NOON, Snooze::Morning, &ny), NOON + 27 * HOUR);
    }
}
