//! `evening.ts`: "This Evening" in Today, on tasks as JSON.
//! Tests: `packages/core/src/evening.test.ts` (on the shim).

use serde_json::{Map, Value};

/// A task's `start.date`, when it has one.
fn start_date(task: &Value) -> Option<&Value> {
    task.get("start")?.get("date")
}

/// JS truthiness of a task's `evening` (a boolean in practice).
fn flagged(task: &Value) -> bool {
    crate::js::truthy(task.get("evening"))
}

/// `evening.ts` `isEvening`: a task with the evening flag and a start date of `today`.
#[must_use]
pub fn is_evening(task: &Value, today: &str) -> bool {
    flagged(task) && start_date(task).and_then(Value::as_str) == Some(today)
}

/// `evening.ts` `eveningCleared`: the `{ evening: false }` to add to `changes` when moving the
/// task ends its evening, else `{}`. `changes.start` absent differs from `null`.
#[must_use]
pub fn evening_cleared(task: &Value, changes: &Value) -> Value {
    let mut out = Map::new();
    let Some(start) = changes.get("start") else {
        return Value::Object(out);
    };
    if !flagged(task) || changes.get("evening").is_some() {
        return Value::Object(out);
    }
    if start.get("date") != start_date(task) {
        out.insert("evening".to_owned(), Value::Bool(false));
    }
    Value::Object(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const TODAY: &str = "2026-10-29";

    fn task(id: &str, evening: bool, date: Option<&str>) -> Value {
        json!({ "id": id, "evening": evening, "start": date.map(|d| json!({"date": d, "time": null})) })
    }

    #[test]
    fn reads_the_flag_as_js_truthiness() {
        let t = serde_json::json!({ "evening": 1, "start": { "date": TODAY } });
        assert!(is_evening(&t, TODAY));
        let t = serde_json::json!({ "evening": "", "start": { "date": TODAY } });
        assert!(!is_evening(&t, TODAY));
    }

    #[test]
    fn holds_tasks_flagged_for_the_evening_that_start_today() {
        assert!(is_evening(&task("a", true, Some(TODAY)), TODAY));
        assert!(!is_evening(&task("a", true, Some("2026-10-28")), TODAY));
        assert!(!is_evening(&task("a", true, None), TODAY));
        assert!(!is_evening(&task("a", false, Some(TODAY)), TODAY));
        assert!(!is_evening(&json!({"start": {"date": TODAY}}), TODAY));
    }

    #[test]
    fn ends_when_the_task_moves_to_another_day_or_loses_its_date() {
        let t = task("a", true, Some(TODAY));
        let cleared = json!({ "evening": false });
        assert_eq!(
            evening_cleared(&t, &json!({"start": {"date": "2026-10-30"}})),
            cleared
        );
        assert_eq!(evening_cleared(&t, &json!({"start": null})), cleared);
        let none = json!({});
        assert_eq!(
            evening_cleared(&t, &json!({"start": {"date": TODAY}})),
            none
        );
        assert_eq!(evening_cleared(&t, &json!({})), none);
        assert_eq!(
            evening_cleared(&t, &json!({"start": null, "evening": true})),
            none
        );
        let off = task("a", false, Some(TODAY));
        assert_eq!(evening_cleared(&off, &json!({"start": null})), none);
    }
}
