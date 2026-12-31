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
//!   The core picks the time: [`Snooze::Short`] is 15 minutes on, [`Snooze::Hour`] an hour (a
//!   reminder that keeps asking, BgjFBfdv), [`Snooze::Morning`] the next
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
use ensydo_kernel::reminders::coming_events;
use ensydo_kernel::repo::complete::complete_item;
use ensydo_kernel::repo::gone::{habit_here, id_here};
use ensydo_kernel::repo::habits::{check_in_once, checkin_log_id};
use ensydo_kernel::repo::items::update_item;
use ensydo_kernel::repo::marks::mark_reminder_seen;
use ensydo_kernel::repo::{iso_string, parse_date};
use ensydo_kernel::sync::engine::meta;
use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_kernel::sync::transport::Method;
use ensydo_kernel::zone::Zone as _;
use ensydo_types::protocol::SYNC_PROTOCOL;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::account::api::Api;
use crate::features::routine::Checkins;
use crate::features::sync::{self, Call, Engine};
use crate::screens::Screens;
use crate::screens::alarms::{MAX_SCHEDULED, Schedule};
use crate::screens::calendars::collate;
use crate::screens::zone::Tz;

/// A short snooze, in ms (`Reminders.SNOOZE_MINUTES`).
pub const SHORT_MS: i64 = 15 * 60_000;
/// How long a reminder that keeps asking is put off, in ms.
pub const HOUR_MS: i64 = 60 * 60_000;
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
    /// [`HOUR_MS`].
    Hour,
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
        /// When the reminder was due (ms): it's seen up to then, not up to this device's `now`,
        /// so a clock that runs ahead hides no later one on other devices. 0: not known, `now`.
        #[serde(default)]
        at: i64,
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
    /// Tells the server when this user's reminders fire (a1jkqT0O, `reminders.ts`
    /// `uploadReminders`), for its pushes and reminder emails: after a sync, as the web's sync
    /// loop does, so a schedule from stale data doesn't replace a newer one. Only times and
    /// tokens made with the reminder key go, never which task; sent only when it changed since
    /// the last one sent (`META_REMINDERS_UPLOADED`). Ends in [`Call::RemindersUploaded`].
    Upload {
        /// The time (ms).
        now: i64,
    },
}

/// When a snooze taken at `now` (ms) ends, in `tz`.
#[must_use]
pub fn snooze_until(now: i64, until: Snooze, tz: &Tz) -> i64 {
    match until {
        Snooze::Short => now + SHORT_MS,
        Snooze::Hour => now + HOUR_MS,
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
        Event::Upload { now } => return upload(screens, host, *now, fx),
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

/// [`Event::Upload`]: the schedule from the screens' records now, then the upload on the engine
/// (the reminder key, the last fingerprint).
fn upload(screens: &Screens, host: &mut sync::Host, now: i64, fx: &mut Effects<'_>) {
    let Some(schedule) = screens.reminder_schedule(now) else {
        // Not every record read yet: the next sync's upload has them.
        fx.tell(Effect::Sync(SyncOp::Done {
            call: Call::RemindersUploaded { sent: false },
            error: Some("the records aren't read yet".to_owned()),
        }));
        return;
    };
    let api = Api::new(host.bridge());
    host.run_task(now, fx, move |engine| async move {
        let done = match engine {
            Some(engine) => send_schedule(&engine, &api, &schedule, now).await,
            None => Err("the engine isn't open".to_owned()),
        };
        let (sent, error) = match done {
            Ok(sent) => (sent, None),
            Err(e) => (false, Some(e)),
        };
        vec![Effect::Sync(SyncOp::Done {
            call: Call::RemindersUploaded { sent },
            error,
        })]
    });
}

/// The body of `PUT /api/reminders` (`putReminders`): each reminder's token and time, `again` on
/// those that ask once more, and the
/// event reminders' when this device works them out (`events`; left out, the server keeps its).
///
/// # Errors
/// When locked (no reminder key) or a time isn't one.
pub fn schedule_body(key: &[u8], s: &Schedule, now: i64) -> Result<Value, String> {
    let token = |id: &str, at: f64| -> Result<Value, String> {
        #[expect(clippy::cast_possible_truncation, reason = "ms of a date, whole")]
        let ms = at as i64;
        let token = ensydo_kernel::keys::reminder_token(key, id, ms).map_err(|e| e.to_string())?;
        let fire_at = iso_string(at).map_err(|e| e.to_string())?;
        Ok(serde_json::json!({ "token": token, "fire_at": fire_at }))
    };
    let reminders = s
        .reminders
        .iter()
        .map(|r| {
            let mut one = token(&r.item_id, parse_date(&r.fire_at))?;
            // One that asks again: the server pushes it, but mails only the first.
            if let (true, Some(o)) = (r.again, one.as_object_mut()) {
                o.insert("again".to_owned(), Value::Bool(true));
            }
            Ok(one)
        })
        .collect::<Result<Vec<Value>, String>>()?;
    let mut body = serde_json::Map::new();
    body.insert("reminders".to_owned(), Value::Array(reminders));
    body.insert("protocol".to_owned(), serde_json::json!(SYNC_PROTOCOL));
    if let Some(events) = &s.events {
        // `eventSchedule`: the coming ones, nearest first, ties by id, at most as many as the
        // server takes.
        #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
        let at = now as f64;
        let coming = coming_events(events, at, MAX_SCHEDULED, &collate);
        let events = coming
            .iter()
            .map(|(id, at)| token(id, *at))
            .collect::<Result<Vec<Value>, String>>()?;
        body.insert("events".to_owned(), Value::Array(events));
    }
    Ok(Value::Object(body))
}

/// `reminders.ts` `fingerprint`: FNV-1a over the body, to send it only when it changed.
#[must_use]
pub fn fingerprint(text: &str) -> String {
    let mut h: u32 = 0x811c_9dc5;
    for unit in text.encode_utf16() {
        h = (h ^ u32::from(unit)).wrapping_mul(0x0100_0193);
    }
    format!("{}:{h:x}", text.encode_utf16().count())
}

/// Sends `s` unless it's what was sent last; whether it was sent.
async fn send_schedule(engine: &Engine, api: &Api, s: &Schedule, now: i64) -> Result<bool, String> {
    let key = engine.reminder_key().map_err(|e| e.to_string())?;
    let body = schedule_body(key.as_slice(), s, now)?;
    let fp = fingerprint(&body.to_string());
    let last = engine
        .storage
        .get_meta(meta::REMINDERS_UPLOADED)
        .await
        .map_err(|e| e.to_string())?;
    if last.as_deref() == Some(fp.as_str()) {
        return Ok(false);
    }
    api.ok(Method::Put, "/reminders", Some(&body))
        .await
        .map_err(|f| f.code)?;
    engine
        .storage
        .set_meta(meta::REMINDERS_UPLOADED, &fp)
        .await
        .map_err(|e| e.to_string())?;
    Ok(true)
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
            let id = id_here(engine, &id).await.map_err(|e| e.to_string())?;
            let id = habit_here(engine, &id).await.map_err(|e| e.to_string())?;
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
        Event::Snooze { now, id, until, at } => {
            let id = id_here(engine, &id).await.map_err(|e| e.to_string())?;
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
                let due = if at > 0 { at.min(now) } else { now };
                #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
                seen(engine, &id, due as f64, wrote).await?;
            }
        }
        // (Not a write: [`upload`].)
        Event::Upload { .. } => {}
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
