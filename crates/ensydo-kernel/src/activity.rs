//! `activity.ts`: activity notifications, worked out on each device from what a sync brings in
//! (the server learns nothing new). Tests: `packages/kernel/test/activity.test.ts`
//! and the unit tests below.
//!
//! Payloads and tasks are JSON, as the TS has them; the view is read through [`ActivityView`],
//! so the shell keeps its own (the WASM shim reads the JS view's maps).

use serde_json::{Map, Value};

use crate::hlc::{HlcError, parse_hlc};
use crate::js::{num_value, truthy};
use crate::merge::{Obj, time_of};
use crate::repo::parse_date;
use crate::sync::shell::Received;
use crate::sync::storage::LocalRecord;

/// What of the view (`view.ts` `View`) the activity reads.
pub trait ActivityView {
    /// `view.tasks.get(id)`: the task as JSON.
    fn task(&self, id: &str) -> Option<Obj>;
    /// `view.follows.get(taskId)`: followed (or not) on purpose.
    fn follows(&self, task_id: &str) -> Option<bool>;
    /// `view.notifyLevels.get(listId)`: the list's notification level.
    fn notify_level(&self, list_id: &str) -> Option<String>;
}

/// `ActivityPrefs`: what this user wants to hear about, where a list doesn't say otherwise.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "the TS's four switches, one per kind"
)]
pub struct ActivityPrefs {
    /// `assigned`
    pub assigned: bool,
    /// `comments`
    pub comments: bool,
    /// `completed`
    pub completed: bool,
    /// `all`
    pub all: bool,
}

impl ActivityPrefs {
    /// The prefs as the TS object (`{ assigned, comments, completed, all }`).
    #[must_use]
    pub fn to_json(&self) -> Value {
        let mut o = Map::new();
        o.insert("assigned".into(), self.assigned.into());
        o.insert("comments".into(), self.comments.into());
        o.insert("completed".into(), self.completed.into());
        o.insert("all".into(), self.all.into());
        Value::Object(o)
    }

    /// The prefs from the TS object (JS truthiness of each key).
    #[must_use]
    pub fn from_json(v: &Value) -> Self {
        Self {
            assigned: truthy(v.get("assigned")),
            comments: truthy(v.get("comments")),
            completed: truthy(v.get("completed")),
            all: truthy(v.get("all")),
        }
    }
}

/// `activity.ts` `activityPrefs`: the defaults from the synced settings (`f`, the settings'
/// fields): everything but All activity is on.
#[must_use]
pub fn activity_prefs(f: Option<&Obj>) -> ActivityPrefs {
    let pref = |name: &str, default: bool| match f.and_then(|f| f.get(name)) {
        None | Some(Value::Null) => default,
        v => truthy(v),
    };
    ActivityPrefs {
        assigned: pref("notifyAssigned", true),
        comments: pref("notifyComments", true),
        completed: pref("notifyCompleted", true),
        all: pref("notifyAll", false),
    }
}

fn str_of<'a>(o: &'a Obj, name: &str) -> Option<&'a str> {
    o.get(name).and_then(Value::as_str)
}

fn is(o: &Obj, name: &str, me: &str) -> bool {
    str_of(o, name) == Some(me)
}

/// `activity.ts` `follows`: whether this user follows a task, on purpose (follow records), else
/// when it concerns them (assigned to them or by them, made by them, or they commented on it).
#[must_use]
pub fn follows(view: &impl ActivityView, task: &Obj, me: &str) -> bool {
    if let Some(chosen) = str_of(task, "id").and_then(|id| view.follows(id)) {
        return chosen;
    }
    is(task, "assignee", me)
        || is(task, "assignedBy", me)
        || is(task, "createdBy", me)
        || task
            .get("comments")
            .and_then(Value::as_array)
            .is_some_and(|cs| {
                cs.iter()
                    .any(|c| c.get("author").and_then(Value::as_str) == Some(me))
            })
}

/// `wallOf`: a stamp's wall time, 0 for none.
fn wall_of(ts: &str) -> Result<f64, HlcError> {
    if ts.is_empty() {
        return Ok(0.0);
    }
    #[expect(
        clippy::cast_precision_loss,
        reason = "ms since the epoch, within 2^53"
    )]
    Ok(parse_hlc(ts)?.wall as f64)
}

fn fields(p: &Obj) -> Obj {
    p.get("fields")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default()
}

fn kind(p: &Obj) -> Option<&str> {
    str_of(p, "type")
}

/// One event, built in the TS's key order: `key`, `kind`, (`cancelled`), `listId`, `itemId`,
/// (`commentId`), `by`, `at`, (`space`, `seq`).
struct Event {
    o: Obj,
    at: f64,
}

impl Event {
    fn new(key: String, kind: &str) -> Self {
        let mut o = Map::new();
        o.insert("key".into(), key.into());
        o.insert("kind".into(), kind.into());
        Self { o, at: 0.0 }
    }
    fn set(mut self, k: &str, v: Value) -> Self {
        self.o.insert(k.into(), v);
        self
    }
    fn done(mut self, by: impl Into<Option<Value>>, at: f64, r: &Received) -> Self {
        if let Some(by) = by.into() {
            self.o.insert("by".into(), by);
        }
        self.o.insert("at".into(), num_value(at));
        self.at = at;
        if let Some(seq) = r.seq.filter(|s| *s != 0) {
            self.o.insert("space".into(), r.space_id.clone().into());
            self.o.insert("seq".into(), seq.into());
        }
        self
    }
}

/// `activity.ts` `activityFrom`: the events in records a sync brought in, for this user (`me`),
/// as of `view` (after them), at or after `since` (ms). Each is the TS's `Activity` as JSON.
///
/// # Errors
/// For a stamp that isn't an HLC timestamp (TS: `parseHlc` throws).
pub fn activity_from(
    received: &[Received],
    view: &impl ActivityView,
    me: &str,
    prefs: ActivityPrefs,
    since: f64,
) -> Result<Vec<Value>, HlcError> {
    let level_of = |list_id: &str| {
        view.notify_level(list_id)
            .unwrap_or_else(|| "default".to_owned())
    };
    let all = |level: &str| level == "all" || (level == "default" && prefs.all);
    let mut out: Vec<Event> = Vec::new();
    for r in received {
        let after = &r.after;
        let id = r.id.as_str();
        match kind(after) {
            Some("item") => {
                let Some(task) = view.task(id) else { continue };
                if truthy(task.get("deletedAt")) || str_of(&task, "listId") != Some(&r.space_id) {
                    continue;
                }
                let level = level_of(&r.space_id);
                if level == "off" {
                    continue;
                }
                let f = fields(after);
                let was = r.before.as_ref().filter(|b| kind(b) == Some("item"));
                let mut events: Vec<Event> = Vec::new();
                // Assigned to me by someone else (newly, or again).
                let assigned_at = time_of(after, "assignee");
                let assigned_before = was.map(|w| time_of(w, "assignee")).unwrap_or_default();
                if is(&f, "assignee", me)
                    && truthy(f.get("assignedBy"))
                    && !is(&f, "assignedBy", me)
                    && !truthy(f.get("completedAt"))
                    && assigned_at > assigned_before
                    && (level != "default" || prefs.assigned)
                {
                    let at = wall_of(&assigned_at)?;
                    events.push(
                        Event::new(format!("assigned:{id}:{assigned_at}"), "assigned")
                            .set("listId", r.space_id.clone().into())
                            .set("itemId", id.into())
                            .done(f.get("assignedBy").cloned().unwrap_or(Value::Null), at, r),
                    );
                }
                // Done by someone else: a task I follow, or any with All activity; newly done
                // here, or new and done already (a repeating task's occurrence, not a moved copy).
                let just_done = match was {
                    Some(w) => !truthy(fields(w).get("completedAt")),
                    None => !f
                        .get("formerIds")
                        .and_then(Value::as_array)
                        .is_some_and(|a| !a.is_empty()),
                };
                // `completedBy ?? (assignee && assignee !== me ? assignee : null)`: a falsy
                // assignee is itself the value (`None`: undefined, so `by` is left out).
                let done_by = match f.get("completedBy") {
                    Some(v) if !v.is_null() => Some(v.clone()),
                    _ => match f.get("assignee") {
                        a if !truthy(a) => a.cloned(),
                        _ if is(&f, "assignee", me) => Some(Value::Null),
                        a => a.cloned(),
                    },
                };
                if truthy(f.get("completedAt"))
                    && just_done
                    && done_by.as_ref().and_then(Value::as_str) != Some(me)
                {
                    let mine = follows(view, &task, me);
                    if (mine && (level != "default" || prefs.completed)) || all(&level) {
                        let completed_at = f.get("completedAt").and_then(Value::as_str);
                        let key = format!(
                            "completed:{id}:{}",
                            f.get("completedAt").map_or_else(String::new, value_text)
                        );
                        let mut e = Event::new(key, "completed");
                        if truthy(f.get("cancelled")) {
                            e = e.set("cancelled", true.into());
                        }
                        events.push(
                            e.set("listId", r.space_id.clone().into())
                                .set("itemId", id.into())
                                .done(done_by, completed_at.map_or(f64::NAN, parse_date), r),
                        );
                    }
                }
                // New, by someone else, with All activity (unless said already).
                if was.is_none()
                    && !truthy(f.get("completedAt"))
                    && truthy(f.get("createdBy"))
                    && !is(&f, "createdBy", me)
                    && all(&level)
                    && events.is_empty()
                {
                    let at = wall_of(&time_of(after, "createdBy"))?;
                    events.push(
                        Event::new(format!("added:{id}"), "added")
                            .set("listId", r.space_id.clone().into())
                            .set("itemId", id.into())
                            .done(f.get("createdBy").cloned().unwrap_or(Value::Null), at, r),
                    );
                }
                out.extend(events);
            }
            Some("comment") => {
                let f = fields(after);
                if r.before.is_some() || truthy(f.get("deletedAt")) || is(&f, "author", me) {
                    continue;
                }
                let Some(item) = str_of(&f, "item") else {
                    continue;
                };
                let Some(task) = view.task(item) else {
                    continue;
                };
                if truthy(task.get("deletedAt")) {
                    continue;
                }
                let list_id = str_of(&task, "listId").unwrap_or("").to_owned();
                let task_id = str_of(&task, "id").unwrap_or("").to_owned();
                let level = level_of(&list_id);
                let chosen = view.follows(&task_id);
                let wanted = level == "all"
                    || (level == "mine" && is(&task, "assignee", me))
                    || (level == "default"
                        && (prefs.all
                            || (follows(view, &task, me)
                                && (prefs.comments || chosen == Some(true)))));
                if !wanted || chosen == Some(false) {
                    continue;
                }
                let at = str_of(&f, "createdAt").map_or(f64::NAN, parse_date);
                out.push(
                    Event::new(format!("comment:{id}"), "comment")
                        .set("listId", list_id.into())
                        .set("itemId", task_id.into())
                        .set("commentId", id.into())
                        .done(f.get("author").cloned().unwrap_or(Value::Null), at, r),
                );
            }
            _ => {}
        }
    }
    Ok(out
        .into_iter()
        .filter(|e| e.at >= since)
        .map(|e| Value::Object(e.o))
        .collect())
}

/// A value as a template literal writes it (`${v}`), for the strings a key is made of.
fn value_text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        other => crate::js::stringify(other),
    }
}

/// `activity.ts` `recentActivity`: the events since `since` (ms) in the records as they are now,
/// newest first. Each record counts as just arrived, and a done task as just done.
///
/// # Errors
/// As [`activity_from`].
pub fn recent_activity(
    records: &[LocalRecord],
    view: &impl ActivityView,
    me: &str,
    prefs: ActivityPrefs,
    since: f64,
) -> Result<Vec<Value>, HlcError> {
    let mut arrived = Vec::new();
    let mut done = Vec::new();
    for rec in records {
        let Some(p) = rec.payload.as_ref() else {
            continue;
        };
        let k = kind(p);
        if k != Some("item") && k != Some("comment") {
            continue;
        }
        let received = |before: Option<Obj>| Received {
            space_id: rec.space_id.clone(),
            id: rec.id.clone(),
            before,
            after: p.clone(),
            seq: Some(rec.seq),
        };
        arrived.push(received(None));
        if k == Some("item") && truthy(fields(p).get("completedAt")) {
            let mut open = p.clone();
            if let Some(Value::Object(f)) = open.get_mut("fields") {
                f.insert("completedAt".into(), Value::Null);
            }
            done.push(received(Some(open)));
        }
    }
    let mut events = activity_from(&arrived, view, me, prefs, since)?;
    events.extend(
        activity_from(&done, view, me, prefs, since)?
            .into_iter()
            .filter(|e| e.get("kind").and_then(Value::as_str) == Some("completed")),
    );
    // A done task can count in both: `new Map(…)` keeps the first place and the last event.
    let mut by_key: indexmap::IndexMap<String, Value> = indexmap::IndexMap::new();
    for e in events {
        let key = e
            .get("key")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_owned();
        by_key.insert(key, e);
    }
    let mut out: Vec<Value> = by_key.into_values().collect();
    let at = |e: &Value| e.get("at").and_then(Value::as_f64).unwrap_or(f64::NAN);
    out.sort_by(|a, b| at(b).total_cmp(&at(a)));
    Ok(out)
}

/// `activity.ts` `isSeen`: whether the event's record is at or before the seen mark of its space
/// (`seen`). Events without a sync position aren't covered.
#[must_use]
pub fn is_seen(space: Option<&str>, seq: Option<f64>, seen: impl Fn(&str) -> Option<f64>) -> bool {
    match (space.filter(|s| !s.is_empty()), seq) {
        (Some(space), Some(seq)) if seq != 0.0 && !seq.is_nan() => {
            seq <= seen(space).unwrap_or(0.0)
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use serde_json::json;

    use super::*;

    #[derive(Default)]
    struct View {
        tasks: BTreeMap<String, Obj>,
        follows: BTreeMap<String, bool>,
        levels: BTreeMap<String, String>,
    }

    impl ActivityView for View {
        fn task(&self, id: &str) -> Option<Obj> {
            self.tasks.get(id).cloned()
        }
        fn follows(&self, task_id: &str) -> Option<bool> {
            self.follows.get(task_id).copied()
        }
        fn notify_level(&self, list_id: &str) -> Option<String> {
            self.levels.get(list_id).cloned()
        }
    }

    const ME: &str = "me";
    fn stamp(wall: u64) -> String {
        crate::hlc::format_hlc(&crate::hlc::HlcParts {
            wall,
            counter: 0,
            device: "dev1".into(),
        })
    }

    fn obj(v: Value) -> Obj {
        match v {
            Value::Object(o) => o,
            _ => Map::new(),
        }
    }

    fn view() -> View {
        let mut v = View::default();
        v.tasks.insert(
            "t".into(),
            obj(json!({ "id": "t", "listId": "L", "createdBy": "me", "comments": [] })),
        );
        v
    }

    fn item(fields: &Value, t: &str) -> Obj {
        obj(json!({ "type": "item", "fields": fields, "t": t }))
    }

    fn recv(after: Obj, before: Option<Obj>, seq: Option<u64>) -> Received {
        Received {
            space_id: "L".into(),
            id: "t".into(),
            before,
            after,
            seq,
        }
    }

    fn prefs() -> ActivityPrefs {
        activity_prefs(None)
    }

    #[test]
    fn prefs_default_to_all_but_all_activity() {
        assert_eq!(
            prefs(),
            ActivityPrefs {
                assigned: true,
                comments: true,
                completed: true,
                all: false
            }
        );
        let f = obj(json!({ "notifyComments": false, "notifyAll": null }));
        assert!(!activity_prefs(Some(&f)).comments);
        assert!(!activity_prefs(Some(&f)).all);
    }

    #[test]
    fn assigned_to_me_by_someone_else() {
        let after = item(
            &json!({ "title": "x", "assignee": "me", "assignedBy": "bob" }),
            &stamp(2000),
        );
        let before = item(&json!({ "title": "x" }), &stamp(1000));
        let out = activity_from(
            &[recv(after, Some(before), Some(7))],
            &view(),
            ME,
            prefs(),
            0.0,
        )
        .unwrap();
        assert_eq!(
            out,
            vec![json!({
                "key": format!("assigned:t:{}", stamp(2000)), "kind": "assigned", "listId": "L",
                "itemId": "t", "by": "bob", "at": 2000.0, "space": "L", "seq": 7,
            })]
        );
        // Too old for `since`, and turned off for the list.
        let after = item(
            &json!({ "title": "x", "assignee": "me", "assignedBy": "bob" }),
            &stamp(2000),
        );
        assert!(
            activity_from(
                &[recv(after.clone(), None, None)],
                &view(),
                ME,
                prefs(),
                3000.0
            )
            .unwrap()
            .is_empty()
        );
        let mut off = view();
        off.levels.insert("L".into(), "off".into());
        assert!(
            activity_from(&[recv(after, None, None)], &off, ME, prefs(), 0.0)
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn done_by_someone_else_on_a_task_i_made_newest_first_in_recent() {
        let done = item(
            &json!({ "title": "x", "completedAt": "2026-01-01T00:00:00.000Z", "completedBy": "bob", "cancelled": true }),
            &stamp(2000),
        );
        let records = [LocalRecord {
            id: "t".into(),
            space_id: "L".into(),
            payload: Some(done),
            seq: 3,
            key_id: "master".into(),
            dirty: false,
            rev: 0,
            synced: None,
            pending: None,
            sent: Vec::new(),
        }];
        let out = recent_activity(&records, &view(), ME, prefs(), 0.0).unwrap();
        assert_eq!(
            out,
            vec![json!({
                "key": "completed:t:2026-01-01T00:00:00.000Z", "kind": "completed",
                "cancelled": true, "listId": "L", "itemId": "t", "by": "bob",
                "at": 1_767_225_600_000.0, "space": "L", "seq": 3,
            })]
        );
    }

    #[test]
    fn an_older_done_task_without_assignee_or_completer_has_no_by() {
        let done = item(
            &json!({ "title": "x", "completedAt": "2026-01-01T00:00:00.000Z" }),
            &stamp(2000),
        );
        let before = item(&json!({ "title": "x", "completedAt": null }), &stamp(1000));
        let out =
            activity_from(&[recv(done, Some(before), None)], &view(), ME, prefs(), 0.0).unwrap();
        assert_eq!(out.len(), 1);
        assert!(out[0].get("by").is_none());
    }

    #[test]
    fn comments_follow_the_level_and_follows() {
        let c = obj(json!({ "type": "comment", "t": &stamp(1000),
            "fields": { "item": "t", "author": "bob", "createdAt": "2026-01-01T00:00:00.000Z" } }));
        let r = Received {
            space_id: "L".into(),
            id: "c".into(),
            before: None,
            after: c,
            seq: None,
        };
        let out = activity_from(std::slice::from_ref(&r), &view(), ME, prefs(), 0.0).unwrap();
        assert_eq!(out.len(), 1);
        assert_eq!(out[0]["commentId"], "c");
        let mut unfollowed = view();
        unfollowed.follows.insert("t".into(), false);
        assert!(
            activity_from(&[r], &unfollowed, ME, prefs(), 0.0)
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn seen_marks_cover_events_with_a_position() {
        let seen = |s: &str| (s == "L").then_some(5.0);
        assert!(is_seen(Some("L"), Some(5.0), seen));
        assert!(!is_seen(Some("L"), Some(6.0), seen));
        assert!(!is_seen(None, Some(1.0), seen));
        assert!(!is_seen(Some("M"), Some(1.0), seen));
    }
}
