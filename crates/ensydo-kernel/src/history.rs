//! Port of the TS core's `history.ts`: the activity history entries the engine writes into
//! `log` chunks (`itemEntries`, `listEntries`, `withVia`, `appendEntries`, `chunkRipe`,
//! `chunkOpen`), and reading them back (`historyEvents`, `HistoryIndex`, in `history/read.rs`).
//!
//! Entries are JSON objects (`LogEntry`); their key order is TS's object literal order, as the
//! records they end up in are compared byte for byte.

mod read;

pub use read::{HistoryEvent, HistoryIndex, HistoryOptions, Updated, history_events};

use serde_json::{Map, Value};

use crate::js::{canonical_json, stringify, truthy};
use crate::merge::Obj;

/// `HISTORY_HOLD_MS`: how long a chunk collects changes before it's pushed (unless flushed).
pub const HISTORY_HOLD_MS: i64 = 15 * 60_000;
/// `HISTORY_MAX_ENTRIES`: a chunk with this many entries is pushed and a new one started.
pub const HISTORY_MAX_ENTRIES: usize = 200;
/// `MAX_CHUNK_CHARS`: a chunk this big (JSON characters) is pushed and a new one started.
const MAX_CHUNK_CHARS: usize = 64 * 1024;
/// `COALESCE_MS`: changes of the same field by the same device within this time are one entry.
const COALESCE_MS: f64 = 10.0 * 60_000.0;
/// `CREATED_GRACE_MS`: changes right after creating a task are part of "created".
const CREATED_GRACE_MS: f64 = 60_000.0;
/// `MAX_VALUE_CHARS`: longer values (as JSON) aren't kept, only that the field changed.
const MAX_VALUE_CHARS: usize = 200;
/// `MAX_TITLE`: title snapshots are cut to this length.
const MAX_TITLE: usize = 120;

/// `TRACKED`: item fields whose changes are history, and whether their values are kept.
const TRACKED: [(&str, bool); 14] = [
    ("title", true),
    ("start", true),
    ("deadline", true),
    ("priority", true),
    ("tags", true),
    ("assignee", true),
    ("repeat", true),
    ("section", true),
    ("parent", true),
    ("kind", true),
    ("someday", true),
    ("body", false),
    ("checklist", false),
    ("attachments", false),
];

/// `DEFAULTS[name] ?? null`.
fn default_of(name: &str) -> Value {
    match name {
        "title" | "body" => Value::String(String::new()),
        "priority" => Value::from(0),
        "tags" => Value::Array(Vec::new()),
        "kind" => Value::String("task".into()),
        "someday" | "cancelled" => Value::Bool(false),
        "checklist" | "attachments" => Value::Object(Map::new()),
        _ => Value::Null,
    }
}

/// `same`: `canonicalJson(a ?? null) === canonicalJson(b ?? null)`.
fn same(a: &Value, b: &Value) -> bool {
    canonical_json(a) == canonical_json(b)
}

/// `valueOf`: a field's value, or its default.
fn value_of(f: Option<&Obj>, name: &str) -> Value {
    f.and_then(|f| f.get(name))
        .cloned()
        .unwrap_or_else(|| default_of(name))
}

/// `snapshot`: a title cut to [`MAX_TITLE`] UTF-16 units (`String.slice`); `None` for a
/// non-string. A cut through a surrogate pair drops the half (a Rust string can't hold it).
fn snapshot(title: Option<&Value>) -> Option<String> {
    let s = title?.as_str()?;
    let mut units = 0;
    let mut out = String::new();
    for c in s.chars() {
        units += c.len_utf16();
        if units > MAX_TITLE {
            break;
        }
        out.push(c);
    }
    Some(out)
}

/// `small`: a value short enough (as canonical JSON, in UTF-16 units) to be kept.
fn small(v: &Value) -> bool {
    canonical_json(v).encode_utf16().count() <= MAX_VALUE_CHARS
}

fn kind_of(p: &Obj) -> &str {
    p.get("type").and_then(Value::as_str).unwrap_or("")
}

fn fields_of(p: &Obj) -> Option<&Obj> {
    p.get("fields").and_then(Value::as_object)
}

fn at_value(at: i64) -> Value {
    Value::from(at)
}

/// `{ at, item, [on], k, [title] }`
fn entry(at: i64, id: &str, on_list: bool, k: &str, title: Option<String>) -> Obj {
    let mut e = Obj::new();
    e.insert("at".into(), at_value(at));
    e.insert("item".into(), id.into());
    if on_list {
        e.insert("on".into(), "list".into());
    }
    e.insert("k".into(), k.into());
    if let Some(title) = title {
        e.insert("title".into(), title.into());
    }
    e
}

/// `itemEntries`: the history entries of one local write of an item record (`before`: `None`
/// when new). Moves come out as "created" with `formerIds`; the engine turns them into
/// moved/movedOut.
#[must_use]
pub fn item_entries(id: &str, before: Option<&Obj>, after: &Obj, at: i64) -> Vec<Value> {
    if kind_of(after) != "item" {
        return Vec::new();
    }
    let a = fields_of(after);
    let title = snapshot(a.and_then(|a| a.get("title")));
    let Some(before) = before.filter(|b| kind_of(b) == "item") else {
        // A repeating task's done occurrence is made done: that's its completion.
        let completed = truthy(a.and_then(|a| a.get("completedAt")));
        let cancelled = truthy(a.and_then(|a| a.get("cancelled")));
        let k = if completed {
            if cancelled { "cancelled" } else { "completed" }
        } else {
            "created"
        };
        return vec![Value::Object(entry(at, id, false, k, title))];
    };
    let b = fields_of(before);
    let mut out = Vec::new();
    let was = |name: &str| value_of(b, name);
    let now = |name: &str| value_of(a, name);
    // Closed as done or as won't do, or turned from one into the other while closed.
    let closed = |f: &dyn Fn(&str) -> Value| -> Option<&'static str> {
        truthy(Some(&f("completedAt"))).then(|| {
            if truthy(Some(&f("cancelled"))) {
                "cancelled"
            } else {
                "completed"
            }
        })
    };
    if !same(&was("completedAt"), &now("completedAt")) || closed(&was) != closed(&now) {
        out.push(Value::Object(entry(
            at,
            id,
            false,
            closed(&now).unwrap_or("reopened"),
            None,
        )));
    }
    if !same(&was("deletedAt"), &now("deletedAt")) {
        let k = if truthy(Some(&now("deletedAt"))) {
            "deleted"
        } else {
            "restored"
        };
        out.push(Value::Object(entry(at, id, false, k, title)));
    }
    for (name, keep_values) in TRACKED {
        let old = was(name);
        let next = now(name);
        if same(&old, &next) {
            continue;
        }
        let mut e = entry(at, id, false, "set", None);
        e.insert("f".into(), name.into());
        if keep_values && small(&old) && small(&next) {
            e.insert("old".into(), old);
            e.insert("new".into(), next);
        }
        out.push(Value::Object(e));
    }
    out
}

/// `listEntries`: the history entries of one local write of a list record (`before`: `None`
/// when new).
#[must_use]
pub fn list_entries(id: &str, before: Option<&Obj>, after: &Obj, at: i64) -> Vec<Value> {
    if kind_of(after) != "list" {
        return Vec::new();
    }
    let a = fields_of(after);
    let get = |f: Option<&Obj>, name: &str| f.and_then(|f| f.get(name)).cloned();
    let title = snapshot(a.and_then(|a| a.get("name")));
    // The Inbox comes with the account.
    let Some(before) = before.filter(|b| kind_of(b) == "list") else {
        return if truthy(get(a, "inbox").as_ref()) {
            Vec::new()
        } else {
            vec![Value::Object(entry(at, id, true, "created", title))]
        };
    };
    let b = fields_of(before);
    let flag = |f: Option<&Obj>, name: &str| truthy(get(f, name).as_ref());
    let mut out = Vec::new();
    if flag(b, "deletedAt") != flag(a, "deletedAt") {
        let k = if flag(a, "deletedAt") {
            "deleted"
        } else {
            "restored"
        };
        out.push(Value::Object(entry(at, id, true, k, title.clone())));
    }
    if flag(b, "archivedAt") != flag(a, "archivedAt") {
        let k = if flag(a, "archivedAt") {
            "archived"
        } else {
            "unarchived"
        };
        out.push(Value::Object(entry(at, id, true, k, title)));
    }
    let (old, new) = (get(b, "name"), get(a, "name"));
    if old != new {
        let mut e = entry(at, id, true, "set", None);
        e.insert("f".into(), "name".into());
        // A missing name is `undefined` in TS: `small` sees null, and JSON leaves the key out.
        let null = Value::Null;
        if small(old.as_ref().unwrap_or(&null)) && small(new.as_ref().unwrap_or(&null)) {
            if let Some(old) = old {
                e.insert("old".into(), old);
            }
            if let Some(new) = new {
                e.insert("new".into(), new);
            }
        }
        out.push(Value::Object(e));
    }
    out
}

/// `withVia`: the entries marked as coming through `via` (`SyncEngineOptions.via`); as they are
/// without one.
#[must_use]
pub fn with_via(entries: Vec<Value>, via: Option<&str>) -> Vec<Value> {
    // (`via ? …`: an empty one is none.)
    let Some(via) = via.filter(|v| !v.is_empty()) else {
        return entries;
    };
    entries
        .into_iter()
        .map(|mut e| {
            if let Value::Object(o) = &mut e {
                o.insert("via".into(), via.into());
            }
            e
        })
        .collect()
}

fn at_of(e: &Value) -> f64 {
    e.get("at").and_then(Value::as_f64).unwrap_or(f64::NAN)
}

fn str_of<'v>(e: &'v Value, key: &str) -> Option<&'v str> {
    e.get(key).and_then(Value::as_str)
}

/// `recent`: `x.item === e.item && x.via === e.via && e.at - x.at < ms`.
fn recent(x: &Value, e: &Value, ms: f64) -> bool {
    str_of(x, "item") == str_of(e, "item")
        && x.get("via") == e.get("via")
        && at_of(e) - at_of(x) < ms
}

fn last_index(out: &[Value], f: impl Fn(&Value) -> bool) -> Option<usize> {
    out.iter().rposition(f)
}

/// `appendEntries`: turns entries that cancel out or repeat into fewer: what a chunk keeps. Only
/// entries that came the same way (`via`) fold together, so an AI app's change never hides inside
/// the person's own.
#[must_use]
pub fn append_entries(entries: &[Value], add: &[Value]) -> Vec<Value> {
    let mut out: Vec<Value> = entries.to_vec();
    for e in add {
        let k = str_of(e, "k").unwrap_or("");
        if k == "set" {
            let f = str_of(e, "f");
            // Edits right after creating it are part of creating it (a new title is its title),
            // but assigning it is news of its own.
            let made = if f == Some("assignee") {
                None
            } else {
                last_index(&out, |x| {
                    str_of(x, "k") == Some("created") && recent(x, e, CREATED_GRACE_MS)
                })
            };
            // Another device's title won in between: the one it was made with lost to that, and is only
            // here (as below).
            let made = made.filter(|&i| {
                let was = out.get(i).and_then(|x| str_of(x, "title"));
                !matches!(f, Some("title" | "name"))
                    || was.is_none()
                    || e.get("old").is_none()
                    || [e.get("old"), e.get("new")]
                        .iter()
                        .any(|t| snapshot(*t).as_deref() == was)
            });
            if let Some(made) = made {
                if matches!(f, Some("title" | "name"))
                    && let Some(new) = e.get("new").filter(|n| n.is_string())
                    && let Some(Value::Object(m)) = out.get_mut(made)
                {
                    match snapshot(Some(new)) {
                        Some(t) => {
                            m.insert("title".into(), t.into());
                        }
                        None => {
                            m.shift_remove("title");
                        }
                    }
                }
                continue;
            }
            let found = last_index(&out, |x| {
                str_of(x, "k") == Some("set") && str_of(x, "f") == f && recent(x, e, COALESCE_MS)
            })
            // Another device changed it in between: what this one had written lost to that, and is
            // only here. Two entries, or it would be nowhere (wfgdxuBA).
            .filter(|&i| {
                let last = out.get(i).and_then(|x| x.get("new"));
                last.is_none() || e.get("old").is_none() || [e.get("old"), e.get("new")].contains(&last)
            });
            if let Some(i) = found {
                let mut merged = out
                    .get(i)
                    .and_then(Value::as_object)
                    .cloned()
                    .unwrap_or_default();
                merged.insert("at".into(), e.get("at").cloned().unwrap_or(Value::Null));
                if merged.contains_key("old") && e.get("new").is_some() {
                    merged.insert("new".into(), e.get("new").cloned().unwrap_or(Value::Null));
                } else {
                    merged.shift_remove("old");
                    merged.shift_remove("new");
                }
                // Changed back: nothing happened.
                let back = match (merged.get("old"), merged.get("new")) {
                    (Some(o), Some(n)) => same(o, n),
                    _ => false,
                };
                if back {
                    out.remove(i);
                } else if let Some(slot) = out.get_mut(i) {
                    *slot = Value::Object(merged);
                }
                continue;
            }
        }
        // Ticked off, then turned into won't do (or back): one closing, the last one.
        if k == "completed" || k == "cancelled" {
            let found = last_index(&out, |x| {
                matches!(str_of(x, "k"), Some("completed" | "cancelled"))
                    && recent(x, e, COALESCE_MS)
            });
            if let Some(i) = found {
                if let Some(Value::Object(m)) = out.get_mut(i) {
                    m.insert("k".into(), k.into());
                    m.insert("at".into(), e.get("at").cloned().unwrap_or(Value::Null));
                }
                continue;
            }
        }
        // Ticked and unticked, deleted and undone: nothing happened.
        let undoes: &[&str] = match k {
            "reopened" => &["completed", "cancelled"],
            "restored" => &["deleted"],
            "unarchived" => &["archived"],
            _ => &[],
        };
        if !undoes.is_empty() {
            let found = last_index(&out, |x| {
                str_of(x, "k").is_some_and(|xk| undoes.contains(&xk)) && recent(x, e, COALESCE_MS)
            });
            if let Some(i) = found {
                out.remove(i);
                continue;
            }
        }
        out.push(e.clone());
    }
    out
}

fn entries_of(p: &Obj) -> &[Value] {
    p.get("entries")
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

/// `chunkRipe`: whether a chunk not pushed yet should go with the next push.
#[must_use]
pub fn chunk_ripe(p: &Obj, now: i64, hold_ms: i64) -> bool {
    let entries = entries_of(p);
    let Some(first) = entries.first() else {
        return false;
    };
    if entries.len() >= HISTORY_MAX_ENTRIES {
        return true;
    }
    #[expect(
        clippy::cast_precision_loss,
        reason = "epoch ms and hold times are far below 2^53"
    )]
    let (now, hold) = (now as f64, hold_ms as f64);
    now - at_of(first) >= hold
}

/// `chunkOpen`: whether a chunk can take more entries (else a new one is started).
#[must_use]
pub fn chunk_open(p: &Obj) -> bool {
    let entries = entries_of(p);
    entries.len() < HISTORY_MAX_ENTRIES
        && stringify(&Value::Array(entries.to_vec()))
            .encode_utf16()
            .count()
            < MAX_CHUNK_CHARS
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const AT: i64 = 1_796_000_000_000;

    fn title(old: &str, new: &str, ms: i64) -> Value {
        json!({ "at": AT + ms, "item": "a", "k": "set", "f": "title", "old": old, "new": new })
    }

    fn olds(entries: &[Value]) -> Vec<(Option<String>, Option<String>, Option<String>)> {
        let s = |e: &Value, k: &str| e.get(k).and_then(Value::as_str).map(str::to_owned);
        entries
            .iter()
            .map(|e| (s(e, "old"), s(e, "new"), s(e, "via")))
            .collect()
    }

    #[test]
    fn never_folds_via_into_own_changes() {
        let mine = title("Milk", "Oat milk", 0);
        let ai = with_via(vec![title("Oat milk", "Soy milk", 60_000)], Some("mcp"));
        let back = title("Soy milk", "Oat milk", 120_000);
        let out = append_entries(&append_entries(&[mine], &ai), &[back]);
        assert_eq!(out.len(), 2);
        assert_eq!(
            olds(&out),
            vec![
                (Some("Milk".into()), Some("Oat milk".into()), None),
                (
                    Some("Oat milk".into()),
                    Some("Soy milk".into()),
                    Some("mcp".into())
                ),
            ]
        );
    }

    #[test]
    fn folds_changes_that_came_the_same_way() {
        let ai = with_via(
            vec![title("A", "B", 0), title("B", "C", 60_000)],
            Some("mcp"),
        );
        assert_eq!(
            olds(&append_entries(&[], &ai)),
            vec![(Some("A".into()), Some("C".into()), Some("mcp".into()))]
        );
    }

    #[test]
    fn a_title_that_lost_to_another_devices_stays_in_the_history() {
        // Written here, then another device's won, then a third one written over that here.
        let out = append_entries(
            &[title("Milk", "Oat milk", 0)],
            &[
                title("Rice milk", "Soy milk", 60_000),
                title("Soy milk", "Nut milk", 61_000),
            ],
        );
        assert_eq!(
            olds(&out),
            vec![
                (Some("Milk".into()), Some("Oat milk".into()), None),
                (Some("Rice milk".into()), Some("Nut milk".into()), None),
            ]
        );
    }

    #[test]
    fn a_title_made_here_that_lost_at_once_stays_in_the_history() {
        let made = json!({ "at": AT, "item": "a", "k": "created", "title": "Milk" });
        // Another device's won within the minute, then it was written over here, twice.
        let out = append_entries(
            std::slice::from_ref(&made),
            &[
                title("Rice milk", "Soy milk", 20_000),
                title("Soy milk", "Nut milk", 21_000),
            ],
        );
        assert_eq!(out.first(), Some(&made));
        assert_eq!(
            olds(out.get(1..).unwrap_or_default()),
            vec![(Some("Rice milk".into()), Some("Nut milk".into()), None)]
        );
        // Written on here: still its title from the start.
        let out = append_entries(&[made], &[title("Milk", "Oat milk", 20_000)]);
        assert_eq!(out.len(), 1);
        assert_eq!(
            out.first().and_then(|e| str_of(e, "title")),
            Some("Oat milk")
        );
    }

    #[test]
    fn created_entry_keys_in_literal_order() {
        let after = json!({ "type": "item", "fields": { "title": "Milk" } });
        let after = after.as_object().cloned().unwrap_or_default();
        let out = item_entries("x", None, &after, AT);
        assert_eq!(
            stringify(&Value::Array(out)),
            format!(r#"[{{"at":{AT},"item":"x","k":"created","title":"Milk"}}]"#)
        );
    }

    #[test]
    fn changed_title_and_completion() {
        let before = json!({ "type": "item", "fields": { "title": "A" } });
        let after =
            json!({ "type": "item", "fields": { "title": "B", "completedAt": "2026-01-01" } });
        let (b, a) = (before.as_object().cloned(), after.as_object().cloned());
        let out = item_entries("x", b.as_ref(), &a.clone().unwrap_or_default(), AT);
        assert_eq!(
            stringify(&Value::Array(out)),
            format!(
                r#"[{{"at":{AT},"item":"x","k":"completed"}},{{"at":{AT},"item":"x","k":"set","f":"title","old":"A","new":"B"}}]"#
            )
        );
    }

    #[test]
    fn empty_via_is_none() {
        let e = vec![json!({ "at": AT, "item": "a", "k": "created" })];
        assert_eq!(with_via(e.clone(), Some("")), e);
    }

    #[test]
    fn list_named_without_a_name_before_keeps_no_old() {
        // TS sets `old: undefined`, which JSON leaves out.
        let before = json!({ "type": "list", "fields": {} });
        let after = json!({ "type": "list", "fields": { "name": "Home" } });
        let (b, a) = (before.as_object().cloned(), after.as_object().cloned());
        let out = list_entries("l", b.as_ref(), &a.unwrap_or_default(), AT);
        assert_eq!(
            stringify(&Value::Array(out)),
            format!(r#"[{{"at":{AT},"item":"l","on":"list","k":"set","f":"name","new":"Home"}}]"#)
        );
    }

    #[test]
    fn ticked_and_unticked_cancels_out() {
        let done = json!({ "at": AT, "item": "a", "k": "completed" });
        let reopen = json!({ "at": AT + 1000, "item": "a", "k": "reopened" });
        assert!(append_entries(&[done], &[reopen]).is_empty());
    }

    /// What happened, as the timeline tells it: `(what, field, old, new)`.
    fn told(entries: &[Value]) -> Vec<Value> {
        let of = |e: &Value, k: &str| e.get(k).cloned().unwrap_or(Value::Null);
        entries
            .iter()
            .map(|e| json!([of(e, "k"), of(e, "f"), of(e, "old"), of(e, "new")]))
            .collect()
    }

    fn step(k: &str, ms: i64) -> Value {
        json!({ "at": AT + ms, "item": "a", "k": k })
    }

    const MIN: i64 = 60_000;

    #[test]
    fn a_list_tells_when_it_was_trashed_archived_and_renamed() {
        let list = |fields: Value| {
            let p = json!({ "type": "list", "fields": fields });
            p.as_object().cloned().unwrap_or_default()
        };
        let there = list(json!({ "name": "Work" }));
        let trashed = list(json!({ "name": "Work", "deletedAt": "2026-11-30" }));
        let archived = list(json!({ "name": "Work", "archivedAt": "2026-11-30" }));
        for (before, after, k) in [
            (&there, &trashed, "deleted"),
            (&trashed, &there, "restored"),
            (&there, &archived, "archived"),
            (&archived, &there, "unarchived"),
        ] {
            assert_eq!(
                list_entries("l", Some(before), after, AT),
                vec![json!({ "at": AT, "item": "l", "on": "list", "k": k, "title": "Work" })]
            );
        }
        let renamed = list(json!({ "name": "Job" }));
        assert_eq!(
            told(&list_entries("l", Some(&there), &renamed, AT)),
            vec![json!(["set", "name", "Work", "Job"])]
        );
        // A name too long to keep: only that it changed.
        let long = list(json!({ "name": "x".repeat(MAX_VALUE_CHARS) }));
        assert_eq!(
            told(&list_entries("l", Some(&there), &long, AT)),
            vec![json!(["set", "name", null, null])]
        );
    }

    #[test]
    fn a_field_an_older_app_left_out_is_no_change() {
        let item = |fields: Value| {
            let p = json!({ "type": "item", "fields": fields });
            p.as_object().cloned().unwrap_or_default()
        };
        let bare = item(json!({}));
        let spelled = item(json!({
            "title": "", "body": "", "priority": 0, "tags": [], "kind": "task",
            "someday": false, "cancelled": false, "checklist": {}, "attachments": {},
        }));
        assert_eq!(item_entries("a", Some(&bare), &spelled, AT), [0_u8; 0]);
        // The first tag, and one taken off again.
        let tagged = item(json!({ "tags": ["home"] }));
        assert_eq!(
            told(&item_entries("a", Some(&bare), &tagged, AT)),
            vec![json!(["set", "tags", [], ["home"]])]
        );
        assert_eq!(
            told(&item_entries("a", Some(&tagged), &bare, AT)),
            vec![json!(["set", "tags", ["home"], []])]
        );
    }

    #[test]
    fn a_repeating_tasks_closed_day_is_told_as_done_or_wont_do() {
        // The day closed is a task of its own, made closed.
        for (cancelled, k) in [(false, "completed"), (true, "cancelled")] {
            let p = json!({ "type": "item", "fields": {
                "title": "Water", "completedAt": "2026-11-30", "cancelled": cancelled,
            } });
            let made = item_entries("a", None, &p.as_object().cloned().unwrap_or_default(), AT);
            assert_eq!(told(&made), vec![json!([k, null, null, null])]);
        }
    }

    #[test]
    fn what_was_taken_back_soon_never_happened() {
        assert!(append_entries(&[title("A", "B", 0)], &[title("B", "A", MIN)]).is_empty());
        for (k, undone) in [
            ("completed", "reopened"),
            ("cancelled", "reopened"),
            ("deleted", "restored"),
            ("archived", "unarchived"),
        ] {
            assert!(append_entries(&[step(k, 0)], &[step(undone, MIN)]).is_empty());
            // Ten minutes later is no slip any more: both are told.
            let late = append_entries(&[step(k, 0)], &[step(undone, 10 * MIN)]);
            assert_eq!(late.len(), 2, "{k}");
        }
        // Another change just before stays.
        let out = append_entries(
            &[title("A", "B", 0)],
            &[step("deleted", 1), step("restored", MIN)],
        );
        assert_eq!(told(&out), vec![json!(["set", "title", "A", "B"])]);
    }

    #[test]
    fn typing_on_and_on_is_one_change_at_its_last_moment() {
        // Each within ten minutes of the last, over more than ten.
        let out = append_entries(
            &[],
            &[
                title("A", "B", 0),
                title("B", "C", 8 * MIN),
                title("C", "D", 16 * MIN),
            ],
        );
        assert_eq!(told(&out), vec![json!(["set", "title", "A", "D"])]);
        assert_eq!(
            out.first().map(at_of),
            title("", "", 16 * MIN).get("at").and_then(Value::as_f64)
        );
        // A text too long to keep on the way: it says that it changed, not from what to what
        // it never was.
        let unkept = json!({ "at": AT + MIN, "item": "a", "k": "set", "f": "title" });
        let out = append_entries(&[title("A", "B", 0)], std::slice::from_ref(&unkept));
        assert_eq!(told(&out), vec![json!(["set", "title", null, null])]);
        let out = append_entries(&[unkept], &[title("B", "C", 2 * MIN)]);
        assert_eq!(told(&out), vec![json!(["set", "title", null, null])]);
        // Done, then won't do: closed once, when it was last.
        let out = append_entries(&[step("completed", 0)], &[step("cancelled", MIN)]);
        assert_eq!(out, vec![step("cancelled", MIN)]);
    }

    #[test]
    fn a_full_chunk_goes_out_and_takes_no_more() {
        let chunk = |n: usize, new: &str| {
            let entries: Vec<Value> = (0..n).map(|_| title("", new, 0)).collect();
            let p = json!({ "entries": entries });
            p.as_object().cloned().unwrap_or_default()
        };
        let (full, room) = (
            chunk(HISTORY_MAX_ENTRIES, ""),
            chunk(HISTORY_MAX_ENTRIES - 1, ""),
        );
        assert!(chunk_ripe(&full, AT, HISTORY_HOLD_MS) && !chunk_open(&full));
        assert!(!chunk_ripe(&room, AT, HISTORY_HOLD_MS) && chunk_open(&room));
        // Few entries, but long ones.
        assert!(!chunk_open(&chunk(1, &"x".repeat(MAX_CHUNK_CHARS))));
    }

    #[test]
    fn ripeness_and_openness() {
        let p = json!({ "entries": [{ "at": AT, "item": "a", "k": "created" }] });
        let p = p.as_object().cloned().unwrap_or_default();
        assert!(!chunk_ripe(&p, AT + 1000, HISTORY_HOLD_MS));
        assert!(chunk_ripe(&p, AT + HISTORY_HOLD_MS, HISTORY_HOLD_MS));
        assert!(chunk_open(&p));
    }
}
