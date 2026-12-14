//! Port of `packages/core/src/repo.ts` and the core of `repo/`: local edits on top of the sync
//! engine, every changed field with a fresh HLC timestamp. One module per TS module: [`write`]
//! (`repo/write.ts`), [`lists`] (`repo/lists.ts`), [`items`] (`repo/items.ts`), [`complete`]
//! (`repo/complete.ts`), [`comments`], [`trash`], [`settings`], [`marks`], [`calendars`],
//! [`filters`], [`shown`], [`subtask_sections`], [`drafts`], [`templates`], and what those call
//! of [`habits`] (`habitRecordsOf`). The other modules of `repo/` (attachments, habits, moved)
//! aren't ported yet.
//!
//! Tested by `packages/core/src/sync/engine.test.ts` and the repo's tests on the WASM shim.
//! Payloads are JSON objects ([`Obj`]), as the engine keeps them; values a TS caller leaves
//! `undefined` are simply absent.

pub mod calendars;
pub mod comments;
pub mod complete;
pub mod drafts;
pub mod filters;
pub mod habits;
pub mod items;
pub mod lists;
pub mod marks;
pub mod settings;
pub mod shown;
pub mod subtask_sections;
pub mod templates;
pub mod trash;
pub mod write;

use serde_json::{Value, json};

use crate::dates::civil_from_days;
use crate::merge::Obj;
use crate::sync::engine::EngineError;

/// What a repo call fails with: the engine's errors, and TS's plain `Error`s as
/// [`EngineError::Other`] with their message (`No item …`).
pub type Result<T, E = EngineError> = core::result::Result<T, E>;

/// A plain `Error(message)`.
pub(crate) fn fail(message: impl Into<String>) -> EngineError {
    EngineError::Other(message.into())
}

/// The milliseconds in a day.
pub(crate) const DAY_MS: f64 = 86_400_000.0;

/// `new Date(ms).toISOString()`: `YYYY-MM-DDTHH:MM:SS.sssZ` (`±YYYYYY` outside years 0–9999).
///
/// # Errors
/// A `RangeError` (`Invalid time value`) for NaN or a time out of JS's range, as JS throws.
pub fn iso_string(ms: f64) -> Result<String> {
    if !ms.is_finite() || ms.abs() > 8.64e15 {
        return Err(EngineError::Other("Invalid time value".to_owned()));
    }
    #[expect(
        clippy::cast_possible_truncation,
        reason = "finite and within ±8.64e15, and truncated first"
    )]
    // TimeClip (`new Date(ms)`) truncates toward zero.
    let ms = ms.trunc() as i64;
    let days = ms.div_euclid(86_400_000);
    let rest = ms.rem_euclid(86_400_000);
    let (y, m, d) = civil_from_days(days);
    let year = if (0..=9999).contains(&y) {
        format!("{y:04}")
    } else if y < 0 {
        format!("-{:06}", -y)
    } else {
        format!("+{y:06}")
    };
    Ok(format!(
        "{year}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z",
        rest / 3_600_000,
        rest / 60_000 % 60,
        rest / 1000 % 60,
        rest % 1000
    ))
}

/// `Date.parse` of what `toISOString` writes, or of a `YYYY-MM-DD` date; NaN for anything else.
#[must_use]
pub fn parse_date(s: &str) -> f64 {
    crate::sync::engine::parse_iso_ms(s).unwrap_or(f64::NAN)
}

/// `schema.ts` `FIELD_DEFAULTS[kind]`: what a missing value reads as, for a record type or an
/// entry kind (`checklist`, `attachments`, `checkins`, `days`, `joined`). `None` for others.
#[must_use]
pub fn field_defaults(kind: &str) -> Option<Obj> {
    let v = match kind {
        "list" => json!({
            "inbox": false, "deletedAt": null, "color": null, "tint": null, "icon": null,
            "layout": "list", "archivedAt": null, "parent": null, "kind": "list", "view": null,
            "description": "", "idKey": null, "forRoutine": false,
        }),
        "item" => json!({
            "kind": "task", "body": "", "completedAt": null, "deletedAt": null, "start": null,
            "due": null, "reminders": [], "snoozedUntil": null, "repeat": null,
            "repeatEnd": null, "priority": 0, "tags": [], "checklistMode": false,
            "checklist": {}, "section": null, "parent": null, "pinnedAt": null,
            "assignee": null, "attachments": {}, "deadline": null, "deadlineReminders": [],
            "someday": false, "formerIds": [], "duration": null, "evening": false,
            "createdBy": null, "assignedBy": null, "completedBy": null, "cancelled": false,
        }),
        "section" | "habitCategory" => json!({ "deletedAt": null }),
        "settings" => json!({
            "tagColors": {}, "timeFormat": "auto", "dateFormat": "auto", "weekStart": "auto",
        }),
        "contact" => json!({ "email": null, "verified": false, "profile": null }),
        "profile" => json!({
            "name": null, "initials": null, "color": null, "avatar": null,
            "nameFromOidc": false, "avatarFromOidc": false, "avatarHash": null,
        }),
        "placement" => json!({ "parent": null }),
        "owner" => json!({ "next": null, "prior": null }),
        "invited" | "expected" => json!({ "done": false }),
        "viewLink" => json!({ "expiresAt": null, "off": false, "rekeyed": false }),
        "member" => json!({ "removed": false }),
        "agent" | "attachments" => json!({ "deletedAt": null }),
        "comment" => json!({ "editedAt": null, "deletedAt": null, "attachments": {} }),
        "read" | "follow" | "notify" | "seen" | "looked" | "reminderSeen" | "device" => json!({}),
        "habit" => json!({
            "description": "", "icon": null, "color": null, "reminders": [],
            "archivedAt": null, "deletedAt": null, "checkins": {}, "category": null,
            "mode": "together", "joined": {},
        }),
        "habitLog" => json!({ "days": {} }),
        "habitPrefs" => json!({ "reminders": [], "category": null, "archivedAt": null }),
        "calendar" => json!({
            "hidden": false, "deletedAt": null, "notify": "off", "viaServer": true,
        }),
        "filter" => json!({ "icon": null, "description": "", "deletedAt": null }),
        "template" => json!({ "icon": null, "deletedAt": null }),
        "checklist" => json!({ "text": "", "done": null, "deletedAt": null }),
        "checkins" | "days" => json!({ "count": 0, "skipped": false }),
        "joined" => json!({ "on": false }),
        _ => return None,
    };
    match v {
        Value::Object(o) => Some(o),
        _ => None,
    }
}

/// A payload's `type`.
pub(crate) fn type_of(p: &Obj) -> &str {
    p.get("type").and_then(Value::as_str).unwrap_or("")
}

/// A payload's `fields`, empty if it has none.
pub(crate) fn fields_of(p: &Obj) -> &Obj {
    static EMPTY: std::sync::OnceLock<Obj> = std::sync::OnceLock::new();
    match p.get("fields") {
        Some(Value::Object(f)) => f,
        _ => EMPTY.get_or_init(Obj::new),
    }
}

/// A field's value as a string, `None` if missing, null or not a string.
pub(crate) fn str_field<'a>(f: &'a Obj, name: &str) -> Option<&'a str> {
    f.get(name).and_then(Value::as_str)
}

/// JS truthiness of a JSON value (`undefined` is `None`).
pub(crate) fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `a !== b` of two values a TS caller reads off objects (`undefined` as `None`): objects and
/// arrays are never the same object, other values compare by value.
pub(crate) fn strict_ne(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (a, b) {
        (None, None) => false,
        (Some(x), Some(y)) => match (x, y) {
            (Value::Object(_) | Value::Array(_), _) | (_, Value::Object(_) | Value::Array(_)) => {
                true
            }
            (Value::Number(p), Value::Number(q)) => p.as_f64() != q.as_f64(),
            _ => x != y,
        },
        _ => true,
    }
}

#[cfg(test)]
mod tests {
    use super::{iso_string, parse_date};

    #[test]
    fn iso_string_as_js() {
        assert_eq!(iso_string(0.0).unwrap(), "1970-01-01T00:00:00.000Z");
        assert_eq!(
            iso_string(1_714_557_600_123.0).unwrap(),
            "2024-05-01T10:00:00.123Z"
        );
        assert_eq!(iso_string(-1.0).unwrap(), "1969-12-31T23:59:59.999Z");
        assert_eq!(iso_string(-0.5).unwrap(), "1970-01-01T00:00:00.000Z");
        assert_eq!(
            iso_string(253_402_300_800_000.0).unwrap(),
            "+010000-01-01T00:00:00.000Z"
        );
        assert!(iso_string(f64::NAN).is_err());
        assert!(iso_string(8.64e15 + 1.0).is_err());
    }

    #[test]
    fn parse_date_reads_what_iso_string_writes() {
        let ms = 1_714_557_600_123.0;
        assert!((parse_date(&iso_string(ms).unwrap()) - ms).abs() < 0.5);
        assert!(parse_date("nope").is_nan());
    }
}
