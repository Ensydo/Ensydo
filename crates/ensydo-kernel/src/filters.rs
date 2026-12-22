//! `filters.ts`: saved filters, rules over a task's tags, list, priority, dates, assignee and
//! status. Kinds of rules all have to hold; within one kind any value does (tags: every one with
//! `tagsAll`). Which tasks of the view (`filterTasks`) is the shell's `Picks` over
//! [`matches_filter`].

use serde_json::{Map, Value};

use crate::dates::add_days;
use crate::js::{cmp_utf16, truthy};
use crate::tags::has_tag_within;

type Obj = Map<String, Value>;

/// `NOBODY`: the key for "nobody" in an assignee filter
pub const NOBODY: &str = "none";

/// `AssigneePick`: someone's tasks only, or everything but theirs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pick {
    /// `'in'`
    In,
    /// `'out'`
    Out,
}

impl Pick {
    /// As the TS spells it.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::In => "in",
            Self::Out => "out",
        }
    }

    /// From the TS's spelling.
    #[must_use]
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "in" => Some(Self::In),
            "out" => Some(Self::Out),
            _ => None,
        }
    }
}

/// Picks by key, in the order the keys were first set (a JS `Map`).
pub type Picks = Vec<(String, Pick)>;

/// `map.set(key, pick)`
fn set_pick(picks: &mut Picks, key: String, pick: Pick) {
    match picks.iter_mut().find(|(k, _)| *k == key) {
        Some(e) => e.1 = pick,
        None => picks.push((key, pick)),
    }
}

/// `dateMatches`: a date against a preset ("next7" is today through the sixth day after).
#[must_use]
pub fn date_matches(date: Option<&str>, preset: &str, today: &str) -> bool {
    use std::cmp::Ordering::{Greater, Less};
    if preset == "none" {
        return date.is_none();
    }
    let Some(date) = date else { return false };
    let c = |a: &str, b: &str| cmp_utf16(a, b);
    match preset {
        "any" => true,
        "overdue" => c(date, today) == Less,
        "today" => date == today,
        "tomorrow" => date == add_days(today, 1.0),
        "next7" => c(date, today) != Less && c(date, &add_days(today, 6.0)) != Greater,
        "later" => c(date, &add_days(today, 6.0)) == Greater,
        // An unknown preset: the TS's switch falls through to `undefined`.
        _ => false,
    }
}

/// The non-empty array a rule has (`rules.x?.length`).
fn rule<'a>(rules: &'a Obj, key: &str) -> Option<&'a Vec<Value>> {
    rules
        .get(key)
        .and_then(Value::as_array)
        .filter(|a| !a.is_empty())
}

/// `hasRules`: the rules narrow something.
#[must_use]
pub fn has_rules(rules: &Obj) -> bool {
    [
        "tags",
        "lists",
        "priorities",
        "assignees",
        "start",
        "deadline",
    ]
    .iter()
    .any(|k| rule(rules, k).is_some())
        || (truthy(rules.get("status"))
            && rules.get("status").and_then(Value::as_str) != Some("open"))
}

/// `assigneeMatches`: whether a task assigned to `assignee` (`None`: nobody) passes the picks.
#[must_use]
pub fn assignee_matches(assignee: Option<&str>, picks: &[(String, Pick)]) -> bool {
    let key = assignee.unwrap_or(NOBODY);
    let any_in = picks.iter().any(|(_, p)| *p == Pick::In);
    let pick = picks.iter().find(|(k, _)| k == key).map(|(_, p)| *p);
    if pick == Some(Pick::Out) {
        return false;
    }
    !any_in || pick == Some(Pick::In)
}

/// `parseAssignees`: `me`, `none` or a user ID, `!` in front to leave them out; the later of two
/// entries for one key wins.
#[must_use]
pub fn parse_assignees(entries: &[String]) -> Picks {
    let mut out = Picks::new();
    for e in entries {
        match e.strip_prefix('!') {
            Some(id) => set_pick(&mut out, id.to_owned(), Pick::Out),
            None => set_pick(&mut out, e.clone(), Pick::In),
        }
    }
    out
}

/// `formatAssignees`: picks as a saved filter's assignees.
#[must_use]
pub fn format_assignees(picks: &[(String, Pick)]) -> Vec<String> {
    picks
        .iter()
        .map(|(id, p)| match p {
            Pick::Out => format!("!{id}"),
            Pick::In => id.clone(),
        })
        .collect()
}

/// `cyclePick`: off → in → out → off.
#[must_use]
pub const fn cycle_pick(p: Option<Pick>) -> Option<Pick> {
    match p {
        None => Some(Pick::In),
        Some(Pick::In) => Some(Pick::Out),
        Some(Pick::Out) => None,
    }
}

/// JS `SameValueZero`, as `includes` compares.
fn same_value_zero(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => {
            let (x, y) = (x.as_f64(), y.as_f64());
            x == y || (x.is_some_and(f64::is_nan) && y.is_some_and(f64::is_nan))
        }
        // Objects are equal only as the same object, which JSON can't tell: never.
        (Value::Array(_) | Value::Object(_), _) => false,
        _ => a == b,
    }
}

/// `includes`
fn includes(list: &[Value], v: Option<&Value>) -> bool {
    v.is_some_and(|v| list.iter().any(|x| same_value_zero(x, v)))
}

/// `dateOk`: no presets, or the date (`due?.date ?? null`) matches one.
fn date_ok(due: Option<&Value>, presets: Option<&Vec<Value>>, today: &str) -> bool {
    let Some(presets) = presets else { return true };
    let date = due
        .and_then(Value::as_object)
        .and_then(|d| d.get("date"))
        .and_then(Value::as_str);
    presets
        .iter()
        .any(|p| p.as_str().is_some_and(|p| date_matches(date, p, today)))
}

/// `matchesFilter`: whether a task satisfies the rules (the parent of a subtask isn't looked
/// at). `me`: the user ID of whoever looks (`ctx.me`).
#[must_use]
pub fn matches_filter(task: &Obj, rules: &Obj, today: &str, me: Option<&str>) -> bool {
    let status = match rules.get("status") {
        None | Some(Value::Null) => Some("open"),
        Some(s) => s.as_str(),
    };
    let completed = truthy(task.get("completedAt"));
    let cancelled = truthy(task.get("cancelled"));
    match status {
        Some("open") if completed => return false,
        Some("done") if !completed || cancelled => return false,
        Some("wontdo") if !cancelled => return false,
        _ => {}
    }
    if let Some(tags) = rule(rules, "tags") {
        let task_tags: Vec<String> = task
            .get("tags")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|t| t.as_str().map(str::to_owned))
            .collect();
        let test = |tag: &Value| tag.as_str().is_some_and(|t| has_tag_within(&task_tags, t));
        let ok = if truthy(rules.get("tagsAll")) {
            tags.iter().all(test)
        } else {
            tags.iter().any(test)
        };
        if !ok {
            return false;
        }
    }
    if let Some(lists) = rule(rules, "lists")
        && !includes(lists, task.get("listId"))
    {
        return false;
    }
    if let Some(priorities) = rule(rules, "priorities")
        && !includes(
            priorities,
            task.get("priority").or(Some(&Value::Number(0.into()))),
        )
    {
        return false;
    }
    if let Some(assignees) = rule(rules, "assignees") {
        let entries: Vec<String> = assignees
            .iter()
            .filter_map(|a| a.as_str().map(str::to_owned))
            .collect();
        // (Without a known user, "me" stays "me": nobody's ID.)
        let mut resolved = Picks::new();
        for (id, p) in parse_assignees(&entries) {
            let id = if id == "me" {
                me.map_or(id, str::to_owned)
            } else {
                id
            };
            set_pick(&mut resolved, id, p);
        }
        let assignee = task.get("assignee").and_then(Value::as_str);
        if !assignee_matches(assignee, &resolved) {
            return false;
        }
    }
    date_ok(task.get("start"), rule(rules, "start"), today)
        && date_ok(task.get("deadline"), rule(rules, "deadline"), today)
}

/// Which of a list's tasks `filterTasks` looks at for the rules' status: `"open"`, `"all"` or
/// `"done"`.
#[must_use]
pub fn status_from(rules: &Obj) -> &'static str {
    match rules.get("status") {
        None | Some(Value::Null) => "open",
        Some(s) => match s.as_str() {
            Some("open") => "open",
            Some("all") => "all",
            _ => "done",
        },
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn obj(v: &Value) -> Obj {
        v.as_object().cloned().unwrap_or_default()
    }

    #[test]
    fn as_the_ts() {
        let today = "2026-10-18";
        assert!(date_matches(Some("2026-10-17"), "overdue", today));
        assert!(date_matches(Some("2026-10-24"), "next7", today));
        assert!(!date_matches(Some("2026-10-25"), "next7", today));
        assert!(date_matches(Some("2026-10-25"), "later", today));
        assert!(date_matches(None, "none", today));
        assert!(!date_matches(Some(today), "bogus", today));
        let picks = parse_assignees(&["me".into(), "!u2".into(), "!me".into()]);
        assert_eq!(
            picks,
            vec![("me".into(), Pick::Out), ("u2".into(), Pick::Out)]
        );
        assert_eq!(format_assignees(&picks), vec!["!me", "!u2"]);
        assert!(assignee_matches(None, &picks));
        assert!(!assignee_matches(Some("u2"), &picks));
        let task = obj(&json!({"tags": ["work/a"], "listId": "l1", "priority": 2,
            "assignee": "u1", "completedAt": null, "start": {"date": today}}));
        assert!(matches_filter(
            &task,
            &obj(&json!({"tags": ["work"]})),
            today,
            None
        ));
        assert!(!matches_filter(
            &task,
            &obj(&json!({"lists": ["l2"]})),
            today,
            None
        ));
        assert!(matches_filter(
            &task,
            &obj(&json!({"priorities": [2]})),
            today,
            None
        ));
        assert!(matches_filter(
            &task,
            &obj(&json!({"assignees": ["me"]})),
            today,
            Some("u1")
        ));
        assert!(!matches_filter(
            &task,
            &obj(&json!({"assignees": ["me"]})),
            today,
            None
        ));
        assert!(matches_filter(
            &task,
            &obj(&json!({"start": ["today"]})),
            today,
            None
        ));
        assert!(!matches_filter(
            &task,
            &obj(&json!({"status": "done"})),
            today,
            None
        ));
        assert!(has_rules(&obj(&json!({"status": "all"}))));
        assert!(!has_rules(&obj(&json!({"status": "open", "tags": []}))));
        assert_eq!(cycle_pick(Some(Pick::Out)), None);
    }
}
