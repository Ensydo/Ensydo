//! Port of the TS core's `repo/settings.ts`: the user's synced settings and what's derived
//! from them (the automatic reminder, the own avatar). Tests: `sync/engine.test.ts` on the shim.

use serde_json::{Value, json};

use super::{Result, fields_of, type_of};
use crate::keys::record_ids;
use crate::merge::{Obj, set_fields};
use crate::sync::engine::{RecordRef, SyncEngine};
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;
use ensydo_types::payload::PAYLOAD_SCHEMA;

/// `DEFAULT_REMINDER`: the automatic reminder of someone who never picked one, at the task's
/// time. A `null` in the settings record is an explicit "None" and stays.
pub const DEFAULT_REMINDER: f64 = 0.0;

/// `settingsRecordId(engine)`: the ID of the user's settings record.
///
/// # Errors
/// The engine's (the ID key).
pub async fn settings_record_id<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
) -> Result<String> {
    Ok(record_ids::settings(engine.id_key().await?.as_slice())?)
}

/// `updateSettings`: changes the user's synced settings; the record is created on the first
/// change.
///
/// # Errors
/// The engine's.
pub async fn update_settings<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    changes: &Obj,
) -> Result<()> {
    update_settings_with(engine, |_| changes.clone()).await
}

/// [`update_settings`] with the changes made from the record's fields as the write finds them
/// (`{}` before the first change), so a read-modify-write of one field (a map that gains a key)
/// can't lose what a sync pull wrote in between.
///
/// # Errors
/// The engine's.
pub async fn update_settings_with<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    changes: impl FnMut(&Obj) -> Obj,
) -> Result<()> {
    write_settings(engine, changes, engine.edit_clock()).await
}

/// [`update_settings`] stamped by `next` instead of the clock.
///
/// # Errors
/// The engine's.
pub(crate) async fn update_settings_at<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    changes: &Obj,
    next: impl Fn(&str) -> String,
) -> Result<()> {
    write_settings(engine, |_| changes.clone(), next).await
}

async fn write_settings<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    mut changes: impl FnMut(&Obj) -> Obj,
    next: impl Fn(&str) -> String,
) -> Result<()> {
    let id = settings_record_id(engine).await?;
    let r = RecordRef {
        space_id: engine.personal_space().to_owned(),
        id,
        key_id: "master".into(),
    };
    engine
        .write(&r, |cur| {
            let prev = match cur {
                Some(c) if type_of(c) == "settings" => c.clone(),
                _ => {
                    let mut p = Obj::new();
                    p.insert("type".into(), json!("settings"));
                    p.insert("schema".into(), json!(PAYLOAD_SCHEMA));
                    p.insert("t".into(), Value::String(next("")));
                    p.insert("fields".into(), json!({}));
                    p
                }
            };
            let changes: Vec<(String, Option<Value>)> = changes(fields_of(&prev))
                .into_iter()
                .map(|(k, v)| (k, Some(v)))
                .collect();
            Ok(set_fields(&prev, &changes, &mut |p| next(p))?)
        })
        .await
}

/// `withDefaultReminder`: a change that gives a task a time when it had none gets the automatic
/// reminder (`minutes`), unless the task has reminders or the change sets some. `task` is the
/// task's `start` and `reminders` (`None` for a new task).
#[must_use]
pub fn with_default_reminder(task: Option<&Obj>, changes: &Obj, minutes: Option<&Value>) -> Obj {
    let Some(minutes) = minutes.filter(|m| !m.is_null()) else {
        return changes.clone();
    };
    let task_start = task.and_then(|t| t.get("start")).filter(|s| !s.is_null());
    let start = match changes.get("start") {
        Some(s) => Some(s).filter(|s| !s.is_null()),
        None => task_start,
    };
    let has_time = |s: Option<&Value>| super::truthy(s.and_then(|s| s.get("time")));
    if !has_time(start) || has_time(task_start) {
        return changes.clone();
    }
    // `changes.reminders ?? task?.reminders ?? []`
    let reminders = changes
        .get("reminders")
        .filter(|r| !r.is_null())
        .or_else(|| {
            task.and_then(|t| t.get("reminders"))
                .filter(|r| !r.is_null())
        });
    if reminders.is_some_and(|r| js_length(r) > 0.0) {
        return changes.clone();
    }
    let mut out = changes.clone();
    out.insert("reminders".into(), Value::Array(vec![minutes.clone()]));
    out
}

/// `x.length` of a JSON value, as a truthiness check reads it (0 where there's none).
fn js_length(v: &Value) -> f64 {
    match v {
        Value::Array(a) => usize_f64(a.len()),
        Value::String(s) => usize_f64(s.encode_utf16().count()),
        Value::Object(o) => o.get("length").map_or(0.0, |l| l.as_f64().unwrap_or(0.0)),
        _ => 0.0,
    }
}

#[expect(
    clippy::cast_precision_loss,
    reason = "a length, far below 2^53, as JS holds it"
)]
const fn usize_f64(n: usize) -> f64 {
    n as f64
}

/// `defaultReminderOf`: the user's automatic reminder from their settings' fields: null is none,
/// missing the default.
#[must_use]
pub fn default_reminder_of(fields: Option<&Obj>) -> Value {
    match fields.and_then(|f| f.get("defaultReminder")) {
        None => crate::js::num_value(DEFAULT_REMINDER),
        Some(v) => v.clone(),
    }
}

/// `settingsFields`: the user's synced settings as stored now (`None`: no settings record yet).
///
/// # Errors
/// The engine's.
pub async fn settings_fields<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
) -> Result<Option<Obj>> {
    let id = settings_record_id(engine).await?;
    let r = engine.personal_record(&id).await?;
    Ok(r.and_then(|r| r.payload)
        .filter(|p| type_of(p) == "settings")
        .map(|p| fields_of(&p).clone()))
}

/// `defaultReminder`: the user's automatic reminder, from their settings record.
///
/// # Errors
/// The engine's.
pub async fn default_reminder<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
) -> Result<Value> {
    Ok(default_reminder_of(settings_fields(engine).await?.as_ref()))
}

/// `ownAvatar`: the profile picture the user uploaded (settings' `ownAvatar`), `Null` if none.
///
/// # Errors
/// The engine's.
pub async fn own_avatar<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
) -> Result<Value> {
    Ok(settings_fields(engine)
        .await?
        .and_then(|f| f.get("ownAvatar").cloned())
        .unwrap_or(Value::Null))
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::{default_reminder_of, with_default_reminder};
    use crate::merge::Obj;

    fn obj(v: Value) -> Obj {
        match v {
            Value::Object(o) => o,
            _ => panic!("not an object"),
        }
    }

    #[test]
    fn a_change_that_gives_a_time_gets_the_default_reminder() {
        let changes = obj(json!({ "start": { "date": "2025-01-01", "time": "09:00" } }));
        let out = with_default_reminder(None, &changes, Some(&json!(15)));
        assert_eq!(out.get("reminders"), Some(&json!([15])));
        // None picked: unchanged.
        assert_eq!(
            with_default_reminder(None, &changes, Some(&Value::Null)),
            changes
        );
        assert_eq!(with_default_reminder(None, &changes, None), changes);
    }

    #[test]
    fn a_task_with_a_time_or_reminders_keeps_them() {
        let changes = obj(json!({ "start": { "date": "2025-01-01", "time": "09:00" } }));
        let timed =
            obj(json!({ "start": { "date": "2025-01-01", "time": "08:00" }, "reminders": [] }));
        assert_eq!(
            with_default_reminder(Some(&timed), &changes, Some(&json!(5))),
            changes
        );
        let reminded = obj(json!({ "start": null, "reminders": [30] }));
        assert_eq!(
            with_default_reminder(Some(&reminded), &changes, Some(&json!(5))),
            changes
        );
        // The change's own reminders win, an empty list too (as `??` reads it).
        let own =
            obj(json!({ "start": { "date": "2025-01-01", "time": "09:00" }, "reminders": [] }));
        let out = with_default_reminder(Some(&reminded), &own, Some(&json!(5)));
        assert_eq!(out.get("reminders"), Some(&json!([5])));
        // A date without a time: none.
        let dated = obj(json!({ "start": { "date": "2025-01-01", "time": null } }));
        assert_eq!(with_default_reminder(None, &dated, Some(&json!(5))), dated);
    }

    #[test]
    fn default_reminder_of_reads_null_as_none_and_missing_as_the_default() {
        assert_eq!(default_reminder_of(None), json!(0.0));
        assert_eq!(default_reminder_of(Some(&obj(json!({})))), json!(0.0));
        assert_eq!(
            default_reminder_of(Some(&obj(json!({ "defaultReminder": null })))),
            Value::Null
        );
        assert_eq!(
            default_reminder_of(Some(&obj(json!({ "defaultReminder": 10 })))),
            json!(10)
        );
    }
}
