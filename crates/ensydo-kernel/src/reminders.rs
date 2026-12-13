//! `reminders.ts`, the part the view needs: which records the reminders are worked out from.

use serde_json::{Map, Value};

use crate::js::truthy;

/// `reminders.ts` `concernsReminders`: whether a record with this payload has a part in reminders
/// (habits and their logs and prefs, reminderSeen and settings records, lists in the trash or the
/// archive, and open tasks with a start, deadline or snooze).
#[must_use]
pub fn concerns_reminders(payload: Option<&Map<String, Value>>) -> bool {
    let Some(p) = payload else {
        return false;
    };
    let f = p.get("fields");
    let field = |k: &str| f.and_then(|f| f.get(k));
    match p.get("type").and_then(Value::as_str) {
        Some("habit" | "habitLog" | "habitPrefs" | "reminderSeen" | "settings") => true,
        Some("list") => truthy(field("deletedAt")) || truthy(field("archivedAt")),
        Some("item") => {
            let task = match field("kind") {
                None | Some(Value::Null) => true,
                Some(kind) => kind.as_str() == Some("task"),
            };
            task && !truthy(field("completedAt"))
                && !truthy(field("deletedAt"))
                && (truthy(field("start"))
                    || truthy(field("deadline"))
                    || truthy(field("snoozedUntil")))
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn concerns(v: &Value) -> bool {
        concerns_reminders(v.as_object())
    }

    #[test]
    fn as_the_ts() {
        assert!(concerns(&json!({"type": "habit", "fields": {}})));
        assert!(!concerns(
            &json!({"type": "list", "fields": {"deletedAt": null}})
        ));
        assert!(concerns(
            &json!({"type": "list", "fields": {"archivedAt": "x"}})
        ));
        assert!(concerns(
            &json!({"type": "item", "fields": {"start": {"date": "2026-01-01"}}})
        ));
        assert!(!concerns(
            &json!({"type": "item", "fields": {"kind": "note", "start": {}}})
        ));
        assert!(!concerns(
            &json!({"type": "item", "fields": {"start": {}, "completedAt": "x"}})
        ));
        assert!(!concerns(&json!({"type": "comment", "fields": {}})));
        assert!(!concerns_reminders(None));
    }
}
