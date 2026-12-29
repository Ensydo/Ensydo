//! The reading half of the TS core's `history.ts`: [`history_events`] and [`HistoryIndex`],
//! everything that happened (log chunks, comments, and what tasks and lists say about themselves
//! where no chunk tells it), newest first. Tests: packages/kernel/test `history-index.test.ts`,
//! the history tests of `sync/engine.test.ts`, and this module's own.
//!
//! An event is a JSON object (`HistoryEvent`) with TS's keys in TS's order, so it reaches JS as
//! the TS one does.

use crate::sorted::CollectSorted as _;
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};

use indexmap::IndexMap;
use serde_json::Value;

use super::snapshot;
use crate::hlc::parse_hlc;
use crate::js::{cmp_num, cmp_utf16, num_value, truthy};
use crate::merge::{Obj, time_of};
use crate::repo::parse_date;
use crate::sync::storage::LocalRecord;

/// `HistoryEvent`: one thing that happened, as the timeline shows it (`key`, `at`, `by`, `list`,
/// `item`, `kind` and the optional keys, in TS's order).
pub type HistoryEvent = Obj;

/// `HistoryOptions`: who this user is, and which lists are shared.
pub struct HistoryOptions {
    /// `me`: this user's ID: who did what happened in lists nobody else is in.
    pub me: String,
    /// `shared(listId)`: whether a list is shared (then older changes without an author are
    /// nobody's).
    pub shared: Box<dyn Fn(&str) -> bool>,
}

/// `KINDS`: an entry's `k` as the event's kind (`set` aside).
fn kind_of_entry(k: &str) -> Option<&'static str> {
    Some(match k {
        "created" => "created",
        "completed" => "completed",
        "cancelled" => "cancelled",
        "reopened" => "reopened",
        "deleted" => "deleted",
        "restored" => "restored",
        "archived" => "archived",
        "unarchived" => "unarchived",
        "moved" | "movedOut" => "moved",
        _ => return None,
    })
}

fn str_of<'a>(o: &'a Obj, key: &str) -> Option<&'a str> {
    o.get(key).and_then(Value::as_str)
}

fn truthy_key(o: &Obj, key: &str) -> bool {
    truthy(o.get(key))
}

/// An event's `at` (epoch ms).
fn at_of(e: &HistoryEvent) -> f64 {
    e.get("at").and_then(Value::as_f64).unwrap_or(f64::NAN)
}

fn key_of(e: &HistoryEvent) -> &str {
    str_of(e, "key").unwrap_or_default()
}

/// An event's task (or list) ID.
fn item_of(e: &HistoryEvent) -> &str {
    str_of(e, "item").unwrap_or_default()
}

/// `newestFirst`: newest first; events at the same moment by key, so the order is stable.
fn newest_first(a: &HistoryEvent, b: &HistoryEvent) -> Ordering {
    // An event without a time is the oldest, so the order stays total (`b.at - a.at` is NaN).
    let at = |e| {
        let at = at_of(e);
        if at.is_nan() { f64::NEG_INFINITY } else { at }
    };
    cmp_num(at(b), at(a))
        // `a.key < b.key ? 1 : -1`; keys are unique, so equal ones only meet themselves.
        .then_with(|| cmp_utf16(key_of(b), key_of(a)))
}

/// The wall-clock part of an HLC timestamp (epoch ms); 0 for one that isn't.
#[expect(
    clippy::cast_precision_loss,
    reason = "an HLC's wall time has at most 9 base-36 digits (under 2^47): exact in an f64"
)]
fn hlc_ms(t: &str) -> f64 {
    parse_hlc(t).map_or(0.0, |p| p.wall as f64)
}

/// `isoMs`: `Date.parse(iso) || 0` for a string, else 0.
fn iso_ms(iso: Option<&Value>) -> f64 {
    let ms = iso.and_then(Value::as_str).map_or(0.0, parse_date);
    if ms.is_nan() { 0.0 } else { ms }
}

/// `chunkEvents`: a log chunk's events (entries of kinds the timeline doesn't show left out).
/// Entries whose `item` isn't a string are left out too (the schema has it a string).
fn chunk_events(r: &LocalRecord, p: &Obj) -> Vec<HistoryEvent> {
    let Some(entries) = p.get("entries").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (i, e) in entries.iter().enumerate() {
        let Some(e) = e.as_object() else { continue };
        let k = str_of(e, "k").unwrap_or_default();
        let kind = if k == "set" {
            if e.get("f").and_then(Value::as_str) == Some("assignee") {
                "assigned"
            } else {
                "edited"
            }
        } else {
            match kind_of_entry(k) {
                Some(kind) => kind,
                None => continue,
            }
        };
        let Some(item) = str_of(e, "item") else {
            continue;
        };
        let mut ev = HistoryEvent::new();
        ev.insert("key".into(), format!("{}:{i}", r.id).into());
        ev.insert("at".into(), e.get("at").cloned().unwrap_or(Value::Null));
        if let Some(by) = p.get("by") {
            ev.insert("by".into(), by.clone());
        }
        ev.insert("list".into(), r.space_id.clone().into());
        ev.insert("item".into(), item.into());
        ev.insert("kind".into(), kind.into());
        if str_of(e, "on") == Some("list") {
            ev.insert("on".into(), "list".into());
        }
        if truthy_key(e, "f") {
            ev.insert("field".into(), e.get("f").cloned().unwrap_or(Value::Null));
        }
        for (from, to) in [("old", "old"), ("new", "new"), ("title", "title")] {
            if let Some(v) = e.get(from) {
                ev.insert(to.into(), v.clone());
            }
        }
        for key in ["from", "to", "via"] {
            if truthy_key(e, key) {
                ev.insert(key.into(), e.get(key).cloned().unwrap_or(Value::Null));
            }
        }
        out.push(ev);
    }
    out
}

/// "Made when its oldest value was set": the smallest wall time of the fields' times, `None`
/// for no fields (`Infinity`).
fn made_at(p: &Obj, f: &Obj) -> Option<f64> {
    f.keys()
        .map(|name| hlc_ms(&time_of(p, name)))
        .fold(None, |m: Option<f64>, t| Some(m.map_or(t, |m| m.min(t))))
}

/// `x ?? solo`
fn or_solo(v: Option<&Value>, solo: &Value) -> Value {
    match v {
        Some(v) if !v.is_null() => v.clone(),
        _ => solo.clone(),
    }
}

/// `derivedEvents`: what a task says about itself (who made, assigned and completed it, when it
/// was trashed), each only where no chunk tells it (`logged`).
fn derived_events(
    r: &LocalRecord,
    p: &Obj,
    f: &Obj,
    logged: &BTreeMap<String, i64>,
    solo: &Value,
) -> Vec<HistoryEvent> {
    let former: Vec<&str> = f
        .get("formerIds")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let mut out = Vec::new();
    let mut add = |kind: &str, at: f64, by: Value, extra: &[(&str, Value)]| {
        let told = std::iter::once(r.id.as_str())
            .chain(former.iter().copied())
            .any(|id| logged.contains_key(&format!("{id}:{kind}")));
        if at == 0.0 || at.is_nan() || told {
            return;
        }
        let mut ev = HistoryEvent::new();
        ev.insert("key".into(), format!("{}:~{kind}", r.id).into());
        ev.insert("at".into(), num_value(at));
        ev.insert("by".into(), by);
        ev.insert("list".into(), r.space_id.clone().into());
        ev.insert("item".into(), r.id.clone().into());
        ev.insert("kind".into(), kind.into());
        for (k, v) in extra {
            ev.insert((*k).into(), v.clone());
        }
        out.push(ev);
    };
    // A moved copy was made by the move; the task was made before (in its first list).
    if let Some(made) = made_at(p, f)
        && f.get("formerIds")
            .and_then(Value::as_array)
            .is_none_or(Vec::is_empty)
    {
        add("created", made, or_solo(f.get("createdBy"), solo), &[]);
    }
    if truthy_key(f, "completedAt") {
        let kind = if truthy_key(f, "cancelled") {
            "cancelled"
        } else {
            "completed"
        };
        add(
            kind,
            iso_ms(f.get("completedAt")),
            or_solo(f.get("completedBy"), solo),
            &[],
        );
    }
    if truthy_key(f, "assignee") && truthy_key(f, "assignedBy") {
        add(
            "assigned",
            hlc_ms(&time_of(p, "assignedBy")),
            f.get("assignedBy").cloned().unwrap_or(Value::Null),
            &[
                ("field", "assignee".into()),
                ("new", f.get("assignee").cloned().unwrap_or(Value::Null)),
            ],
        );
    }
    if truthy_key(f, "deletedAt") {
        add("deleted", iso_ms(f.get("deletedAt")), solo.clone(), &[]);
    }
    out
}

/// `derivedListEvents`: what a list says about itself (made, archived, trashed), for lists
/// older than their history.
fn derived_list_events(
    r: &LocalRecord,
    p: &Obj,
    f: &Obj,
    logged: &BTreeMap<String, i64>,
    solo: &Value,
) -> Vec<HistoryEvent> {
    let title = snapshot(f.get("name"));
    let mut out = Vec::new();
    let mut add = |kind: &str, at: f64| {
        if at == 0.0 || at.is_nan() || logged.contains_key(&format!("{}:{kind}", r.id)) {
            return;
        }
        let mut ev = HistoryEvent::new();
        ev.insert("key".into(), format!("{}:~{kind}", r.id).into());
        ev.insert("at".into(), num_value(at));
        ev.insert("by".into(), solo.clone());
        ev.insert("list".into(), r.space_id.clone().into());
        ev.insert("item".into(), r.id.clone().into());
        ev.insert("on".into(), "list".into());
        ev.insert("kind".into(), kind.into());
        if let Some(title) = &title {
            ev.insert("title".into(), title.clone().into());
        }
        out.push(ev);
    };
    if let Some(made) = made_at(p, f)
        && !truthy_key(f, "inbox")
    {
        add("created", made);
    }
    if truthy_key(f, "archivedAt") {
        add("archived", iso_ms(f.get("archivedAt")));
    }
    if truthy_key(f, "deletedAt") {
        add("deleted", iso_ms(f.get("deletedAt")));
    }
    out
}

/// `formerIds` of an item record: the IDs a moved task had.
fn former_ids(r: Option<&LocalRecord>) -> Vec<Value> {
    r.and_then(|r| r.payload.as_ref())
        .filter(|p| str_of(p, "type") == Some("item"))
        .and_then(|p| p.get("fields"))
        .and_then(|f| f.get("formerIds"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}

/// What an [`HistoryIndex::update`] changed: which `of(item)` lists (and with any, `events`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Updated {
    /// Nothing: `events` and every `of(item)` are as they were.
    Nothing,
    /// `events`, and the events of these tasks and lists.
    Items(BTreeSet<String>),
    /// Everything (started over).
    All,
}

/// `HistoryIndex`: [`history_events`], kept up to date change by change (BEzRHnfq): a change
/// works out again only the records that changed (and the tasks whose own events a changed chunk
/// now tells, or no longer does), not every record with its history.
///
/// Where TS goes by object identity (a record passed again, a record's events against its
/// earlier ones), this goes by value: a record read again unchanged changes nothing here (no
/// `built`, the same lists), where TS works it out again. Stale events go by key, unique as
/// record IDs hold no `:`.
pub struct HistoryIndex {
    opts: HistoryOptions,
    /// The records, in the order they came (a JS `Map`'s).
    records: IndexMap<String, LocalRecord>,
    /// Each record's events, their tasks' IDs as they are now.
    parts: BTreeMap<String, Vec<HistoryEvent>>,
    /// "<item>:<kind>" told by chunks, with how many tell it.
    logged: BTreeMap<String, i64>,
    /// Former IDs of moved tasks → their ID then (the last task that names it).
    moved: BTreeMap<String, String>,
    /// Former IDs → every task that names it.
    claims: BTreeMap<String, Vec<String>>,
    events: Vec<HistoryEvent>,
    /// Records whose events were worked out, all told (for tests and benches).
    pub built: f64,
}

impl HistoryIndex {
    /// `new HistoryIndex(opts)`: empty.
    #[must_use]
    pub fn new(opts: HistoryOptions) -> Self {
        Self {
            opts,
            records: IndexMap::new(),
            parts: BTreeMap::new(),
            logged: BTreeMap::new(),
            moved: BTreeMap::new(),
            claims: BTreeMap::new(),
            events: Vec::new(),
            built: 0.0,
        }
    }

    /// `events`: every event, newest first.
    #[must_use]
    pub fn events(&self) -> &[HistoryEvent] {
        &self.events
    }

    /// `of(item)`: a task's (or list's) events, newest first.
    #[must_use]
    pub fn of(&self, item: &str) -> Vec<HistoryEvent> {
        self.events
            .iter()
            .filter(|e| item_of(e) == item)
            .cloned()
            .collect()
    }

    /// `reset(records)`: starts over with these records.
    pub fn reset(&mut self, records: impl IntoIterator<Item = LocalRecord>) -> &mut Self {
        self.records.clear();
        self.parts.clear();
        self.logged.clear();
        self.moved.clear();
        self.claims.clear();
        for r in records {
            let id = r.id.clone();
            self.note(&r, true, None);
            for old in former_ids(Some(&r)) {
                let Some(old) = old.as_str() else { continue };
                self.moved.insert(old.to_owned(), id.clone());
                self.claims
                    .entry(old.to_owned())
                    .or_default()
                    .push(id.clone());
            }
            self.records.insert(id, r);
        }
        let mut events = Vec::new();
        let ids: Vec<String> = self.records.keys().cloned().collect();
        for id in ids {
            let part = self.build(&id);
            events.extend(part.iter().cloned());
            if !part.is_empty() {
                self.parts.insert(id, part);
            }
        }
        events.sort_by(newest_first);
        self.events = events;
        self
    }

    /// `update(changed, removed)`: these records changed (or came), those went. Says what
    /// changed, so a binding knows which lists it handed out stay the same.
    pub fn update(&mut self, changed: Vec<LocalRecord>, removed: &[String]) -> Updated {
        let mut before: IndexMap<String, Option<LocalRecord>> = IndexMap::new();
        let mut flipped = BTreeSet::new();
        let mut remap = false;
        let takes = changed
            .into_iter()
            .map(|r| (r.id.clone(), Some(r)))
            .chain(removed.iter().map(|id| (id.clone(), None)));
        for (id, r) in takes {
            let old = self.records.get(&id).cloned();
            // `old === r`: the same record (by value here) changes nothing.
            if old == r {
                continue;
            }
            before.entry(id.clone()).or_insert_with(|| old.clone());
            if former_ids(old.as_ref()) != former_ids(r.as_ref()) {
                remap = true;
            }
            if let Some(old) = &old {
                self.note(old, false, Some(&mut flipped));
            }
            if let Some(r) = r {
                self.note(&r, true, Some(&mut flipped));
                self.records.insert(id, r);
            } else {
                self.records.shift_remove(&id);
            }
        }
        if before.is_empty() {
            return Updated::Nothing;
        }
        // A task moved again (or a move undone): every event's task ID may be another now.
        if remap {
            let records: Vec<LocalRecord> = self.records.values().cloned().collect();
            self.reset(records);
            return Updated::All;
        }
        // What tasks and lists say about themselves goes by what chunks tell.
        let mut touched: IndexMap<String, ()> = before.keys().map(|k| (k.clone(), ())).collect();
        for key in &flipped {
            let item = key.rfind(':').map_or("", |i| key.get(..i).unwrap_or(""));
            touched.insert(item.to_owned(), ());
            for id in self.claims.get(item).into_iter().flatten() {
                touched.insert(id.clone(), ());
            }
        }
        let mut stale: Vec<HistoryEvent> = Vec::new();
        let mut fresh: Vec<HistoryEvent> = Vec::new();
        for id in touched.keys() {
            let old = self.parts.get(id).cloned().unwrap_or_default();
            let part = if self.records.contains_key(id) {
                self.build(id)
            } else {
                Vec::new()
            };
            // Unchanged (a title edited, a chunk telling something else): the same events stay.
            if old == part {
                continue;
            }
            stale.extend(old);
            fresh.extend(part.iter().cloned());
            if part.is_empty() {
                self.parts.remove(id);
            } else {
                self.parts.insert(id.clone(), part);
            }
        }
        if stale.is_empty() && fresh.is_empty() {
            return Updated::Nothing;
        }
        let items: BTreeSet<String> = stale
            .iter()
            .chain(&fresh)
            .map(|e| item_of(e).to_owned())
            .collect_set();
        fresh.sort_by(newest_first);
        // Each record's events have keys of their own, so the stale ones go by key.
        let gone: BTreeSet<&str> = stale.iter().map(key_of).collect_set();
        let kept: Vec<HistoryEvent> = std::mem::take(&mut self.events)
            .into_iter()
            .filter(|e| !gone.contains(key_of(e)))
            .collect();
        self.events = merge(kept, fresh);
        Updated::Items(items)
    }

    /// `#note`: counts what a chunk tells in (`add`) or out; `flipped`: what's told now and
    /// wasn't, or the other way.
    fn note(&mut self, r: &LocalRecord, add: bool, mut flipped: Option<&mut BTreeSet<String>>) {
        let Some(p) = r
            .payload
            .as_ref()
            .filter(|p| str_of(p, "type") == Some("log"))
        else {
            return;
        };
        for e in chunk_events(r, p) {
            let key = format!("{}:{}", item_of(&e), str_of(&e, "kind").unwrap_or_default());
            let had = self.logged.get(&key).copied().unwrap_or(0);
            let n = if add { had + 1 } else { had - 1 };
            if n > 0 {
                self.logged.insert(key.clone(), n);
            } else {
                self.logged.remove(&key);
            }
            if (n == 0 || (n == 1 && add))
                && let Some(f) = flipped.as_deref_mut()
            {
                f.insert(key);
            }
        }
    }

    /// `#build`: a record's events, their tasks' IDs as they are now.
    fn build(&mut self, id: &str) -> Vec<HistoryEvent> {
        let Some(r) = self.records.get(id) else {
            return Vec::new();
        };
        let Some(p) = &r.payload else {
            return Vec::new();
        };
        self.built += 1.0;
        let solo = || {
            if (self.opts.shared)(&r.space_id) {
                Value::Null
            } else {
                Value::String(self.opts.me.clone())
            }
        };
        let empty = Obj::new();
        let f = p.get("fields").and_then(Value::as_object).unwrap_or(&empty);
        let events = match str_of(p, "type") {
            Some("log") => chunk_events(r, p),
            Some("item") => derived_events(r, p, f, &self.logged, &solo()),
            Some("list") => derived_list_events(r, p, f, &self.logged, &solo()),
            Some("comment") if !truthy_key(f, "deletedAt") => {
                let mut ev = HistoryEvent::new();
                ev.insert("key".into(), r.id.clone().into());
                ev.insert("at".into(), num_value(iso_ms(f.get("createdAt"))));
                if let Some(by) = f.get("author") {
                    ev.insert("by".into(), by.clone());
                }
                ev.insert("list".into(), r.space_id.clone().into());
                if let Some(item) = f.get("item") {
                    ev.insert("item".into(), item.clone());
                }
                ev.insert("kind".into(), "comment".into());
                ev.insert("comment".into(), r.id.clone().into());
                if truthy_key(f, "via") {
                    ev.insert("via".into(), f.get("via").cloned().unwrap_or(Value::Null));
                }
                vec![ev]
            }
            _ => Vec::new(),
        };
        events
            .into_iter()
            .map(|mut e| {
                if !e.contains_key("on") {
                    let item = self.current(item_of(&e));
                    if item != item_of(&e) {
                        e.insert("item".into(), item.into());
                    }
                }
                e
            })
            .collect()
    }

    /// `#current`: a task's newest ID (a move's copy's, up to 20 moves on).
    fn current(&self, id: &str) -> String {
        let mut id = id.to_owned();
        for _ in 0..20 {
            match self.moved.get(&id) {
                Some(next) => id = next.clone(),
                None => break,
            }
        }
        id
    }
}

/// `merge`: two lists newest first, as one.
fn merge(a: Vec<HistoryEvent>, b: Vec<HistoryEvent>) -> Vec<HistoryEvent> {
    let mut out = Vec::with_capacity(a.len() + b.len());
    let mut a = a.into_iter().peekable();
    let mut b = b.into_iter().peekable();
    loop {
        let take_a = match (a.peek(), b.peek()) {
            (Some(x), Some(y)) => newest_first(x, y) != Ordering::Greater,
            (Some(_), None) => true,
            (None, Some(_)) => false,
            (None, None) => break,
        };
        out.extend(if take_a { a.next() } else { b.next() });
    }
    out
}

/// `historyEvents`: everything that happened, newest first: the log chunks, the comments, and
/// what tasks say about themselves where no chunk tells it (from before history was kept).
#[must_use]
pub fn history_events(
    records: impl IntoIterator<Item = LocalRecord>,
    opts: HistoryOptions,
) -> Vec<HistoryEvent> {
    let mut index = HistoryIndex::new(opts);
    index.reset(records);
    index.events
}

#[cfg(test)]
#[expect(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    clippy::cast_precision_loss,
    clippy::needless_pass_by_value,
    reason = "test data: small whole numbers, and json! literals handed over"
)]
mod tests {
    use serde_json::json;

    use super::*;

    const T0: f64 = 1_793_491_200_000.0; // 2026-11-01
    /// An HLC stamp at `ms`.
    fn hlc(ms: f64) -> String {
        crate::hlc::format_hlc(&crate::hlc::HlcParts {
            wall: ms as u64,
            counter: 0,
            device: "aa".into(),
        })
    }
    fn iso(ms: f64) -> String {
        crate::repo::iso_string(ms).unwrap()
    }
    fn rec(id: &str, space: &str, payload: Value) -> LocalRecord {
        LocalRecord {
            id: id.into(),
            space_id: space.into(),
            key_id: format!("{space}:1"),
            payload: payload.as_object().cloned(),
            seq: 1,
            dirty: false,
            rev: 1,
            synced: None,
            pending: None,
            sent: Vec::new(),
        }
    }
    fn item(id: &str, space: &str, f: Value, at: f64) -> LocalRecord {
        let mut fields = json!({ "kind": "task", "title": id, "order": "a", "deletedAt": null });
        for (k, v) in f.as_object().unwrap() {
            fields[k] = v.clone();
        }
        rec(
            id,
            space,
            json!({ "type": "item", "schema": 4, "t": hlc(at), "fields": fields }),
        )
    }
    fn list(id: &str, f: Value) -> LocalRecord {
        let mut fields = json!({ "name": id, "order": "a", "deletedAt": null });
        for (k, v) in f.as_object().unwrap() {
            fields[k] = v.clone();
        }
        rec(
            id,
            id,
            json!({ "type": "list", "schema": 4, "t": hlc(T0), "fields": fields }),
        )
    }
    fn comment(id: &str, space: &str, on: &str, at: f64, deleted: bool) -> LocalRecord {
        let fields = json!({
            "item": on, "author": "bob", "body": "hi", "createdAt": iso(at),
            "deletedAt": if deleted { json!(iso(at)) } else { Value::Null },
        });
        rec(
            id,
            space,
            json!({ "type": "comment", "schema": 4, "t": hlc(at), "fields": fields }),
        )
    }
    fn chunk(id: &str, space: &str, entries: Value) -> LocalRecord {
        let p =
            json!({ "type": "log", "schema": 4, "by": "bob", "t": hlc(T0), "entries": entries });
        rec(id, space, p)
    }
    fn opts() -> HistoryOptions {
        HistoryOptions {
            me: "me".into(),
            shared: Box::new(|id| id == "L2"),
        }
    }
    fn kinds(events: &[HistoryEvent]) -> Vec<String> {
        events
            .iter()
            .map(|e| format!("{}:{}", item_of(e), str_of(e, "kind").unwrap()))
            .collect()
    }

    #[test]
    fn chunks_tell_what_tasks_would_say_of_themselves() {
        let events = history_events(
            [
                list("L1", json!({})),
                item("t1", "L1", json!({ "completedAt": iso(T0 + 5000.0) }), T0),
                chunk(
                    "log1",
                    "L1",
                    json!([
                        { "at": T0 + 1000.0, "item": "t1", "k": "created", "title": "t1" },
                        { "at": T0 + 2000.0, "item": "t1", "k": "set", "f": "assignee", "new": "me" },
                        { "at": T0 + 3000.0, "item": "t1", "k": "set", "f": "title", "old": "a", "new": "b" },
                        { "at": T0 + 4000.0, "item": "t1", "k": "unknown" },
                    ]),
                ),
            ],
            opts(),
        );
        assert_eq!(
            kinds(&events),
            [
                "t1:completed",
                "t1:edited",
                "t1:assigned",
                "t1:created",
                "L1:created"
            ]
        );
        // The chunk's "created", not the task's own: key and author are the chunk's.
        let created = events.iter().find(|e| key_of(e) == "log1:0").unwrap();
        assert_eq!(created.get("by"), Some(&json!("bob")));
        let edited = &events[1];
        assert_eq!(
            Value::Object(edited.clone()),
            json!({
                "key": "log1:2", "at": T0 + 3000.0, "by": "bob", "list": "L1", "item": "t1",
                "kind": "edited", "field": "title", "old": "a", "new": "b",
            })
        );
        // Unshared list: what the task says about itself is this user's.
        assert_eq!(events[0].get("by"), Some(&json!("me")));
        assert_eq!(events[4].get("on"), Some(&json!("list")));
    }

    #[test]
    fn every_kind_of_entry_shows_under_its_name() {
        let said = [
            ("created", "created"),
            ("completed", "completed"),
            ("cancelled", "cancelled"),
            ("reopened", "reopened"),
            ("deleted", "deleted"),
            ("restored", "restored"),
            ("archived", "archived"),
            ("unarchived", "unarchived"),
            ("moved", "moved"),
            ("movedOut", "moved"),
        ];
        for (k, shown) in said {
            let entries = json!([{ "at": T0, "item": "t1", "k": k }]);
            let events = history_events([chunk("log1", "L2", entries)], opts());
            assert_eq!(kinds(&events), [format!("t1:{shown}")]);
        }
    }

    #[test]
    fn a_task_from_before_the_history_tells_who_did_what_when() {
        let fields = json!({
            "createdBy": "ann", "assignee": "me", "assignedBy": "bob",
            "completedAt": iso(T0 + 5000.0), "completedBy": "ann",
            "deletedAt": iso(T0 + 9000.0),
        });
        let event = |kind: &str, at: f64, by: Value, list: &str| {
            json!({
                "key": format!("t1:~{kind}"), "at": at, "by": by, "list": list, "item": "t1",
                "kind": kind,
            })
        };
        let told = |list: &str, fields: Value| -> Vec<Value> {
            history_events([item("t1", list, fields, T0)], opts())
                .into_iter()
                .map(Value::Object)
                .collect()
        };
        let mut assigned = event("assigned", T0, "bob".into(), "L2");
        assigned["field"] = "assignee".into();
        assigned["new"] = "me".into();
        let events = told("L2", fields);
        assert_eq!(events.len(), 4, "{events:?}");
        for want in [
            // In a shared list nobody knows who trashed it.
            event("deleted", T0 + 9000.0, Value::Null, "L2"),
            event("completed", T0 + 5000.0, "ann".into(), "L2"),
            assigned,
            event("created", T0, "ann".into(), "L2"),
        ] {
            assert!(events.contains(&want), "{want} in {events:?}");
        }
        // Assigned by nobody known: nothing to tell. In a list of one's own it was oneself.
        assert_eq!(
            told(
                "L1",
                json!({ "assignee": "me", "createdBy": null, "deletedAt": iso(T0 + 1.0) })
            ),
            [
                event("deleted", T0 + 1.0, "me".into(), "L1"),
                event("created", T0, "me".into(), "L1"),
            ]
        );
    }

    #[test]
    fn a_list_tells_when_it_was_made_and_put_away_and_a_move_from_where_to_where() {
        let put_away = json!({ "archivedAt": iso(T0 + 1.0), "deletedAt": iso(T0 + 2.0) });
        let moved = json!([
            { "at": T0 + 3.0, "item": "t1", "k": "moved", "from": "L2", "to": "L1", "via": "mcp" },
            { "at": T0 + 4.0, "item": "L1", "on": "list", "k": "unarchived" },
        ]);
        let events: Vec<Value> =
            history_events([list("L1", put_away), chunk("log1", "L1", moved)], opts())
                .into_iter()
                .map(Value::Object)
                .collect();
        let own = |kind: &str, at: f64| {
            json!({
                "key": format!("L1:~{kind}"), "at": at, "by": "me", "list": "L1", "item": "L1",
                "on": "list", "kind": kind, "title": "L1",
            })
        };
        assert_eq!(
            events,
            [
                json!({
                    "key": "log1:1", "at": T0 + 4.0, "by": "bob", "list": "L1", "item": "L1",
                    "on": "list", "kind": "unarchived",
                }),
                json!({
                    "key": "log1:0", "at": T0 + 3.0, "by": "bob", "list": "L1", "item": "t1",
                    "kind": "moved", "from": "L2", "to": "L1", "via": "mcp",
                }),
                own("deleted", T0 + 2.0),
                own("archived", T0 + 1.0),
                own("created", T0),
            ]
        );
    }

    #[test]
    fn moved_tasks_events_go_to_their_newest_id() {
        let events = history_events(
            [
                item("new", "L2", json!({ "formerIds": ["old"] }), T0),
                chunk(
                    "log1",
                    "L1",
                    json!([{ "at": T0, "item": "old", "k": "created" }]),
                ),
                comment("c1", "L1", "old", T0 + 10.0, false),
                comment("c2", "L1", "old", T0 + 20.0, true),
            ],
            opts(),
        );
        // The copy says nothing of its making (the move made it); a deleted comment is gone.
        assert_eq!(kinds(&events), ["new:comment", "new:created"]);
    }

    #[test]
    fn an_inbox_and_events_at_the_same_moment() {
        let events = history_events(
            [
                list("Inbox", json!({ "inbox": true, "archivedAt": iso(T0) })),
                comment("b", "Inbox", "t", T0, false),
                comment("a", "Inbox", "t", T0, false),
            ],
            opts(),
        );
        // No "created" for the inbox; at the same moment, the larger key first.
        let keys: Vec<&str> = events.iter().map(key_of).collect();
        assert_eq!(keys, ["b", "a", "Inbox:~archived"]);
    }

    #[test]
    fn update_works_out_only_what_a_change_touches() {
        let mut records = vec![list("L1", json!({}))];
        for i in 0..20 {
            records.push(item(&format!("t{i}"), "L1", json!({}), T0));
        }
        let mut index = HistoryIndex::new(opts());
        index.reset(records);
        assert!((index.built - 21.0).abs() < f64::EPSILON);
        index.built = 0.0;
        let renamed = item("t7", "L1", json!({ "title": "Renamed" }), T0);
        assert_eq!(index.update(vec![renamed.clone()], &[]), Updated::Nothing);
        assert!((index.built - 1.0).abs() < f64::EPSILON);
        // The same record again: nothing at all.
        assert_eq!(index.update(vec![renamed], &[]), Updated::Nothing);
        let done = item("t5", "L1", json!({ "completedAt": iso(T0 + 5000.0) }), T0);
        assert_eq!(
            index.update(vec![done], &[]),
            Updated::Items(["t5".to_owned()].into())
        );
        assert_eq!(kinds(&index.events()[..1]), ["t5:completed"]);
        // A chunk that tells t9's making: t9's own "created" goes.
        index.built = 0.0;
        let told = chunk(
            "log1",
            "L1",
            json!([{ "at": T0 + 9000.0, "item": "t9", "k": "created" }]),
        );
        assert_eq!(
            index.update(vec![told], &[]),
            Updated::Items(["t9".to_owned()].into())
        );
        assert!((index.built - 2.0).abs() < f64::EPSILON);
        assert_eq!(kinds(&index.of("t9")), ["t9:created"]);
        assert_eq!(key_of(&index.of("t9")[0]), "log1:0");
        // Moved: everything is worked out again.
        let moved = item("t30", "L1", json!({ "formerIds": ["t3"] }), T0);
        assert_eq!(index.update(vec![moved], &["t3".to_owned()]), Updated::All);
    }

    /// A small random generator (xorshift), so a failing seed can be run again.
    struct Rng(u32);
    impl Rng {
        fn next(&mut self) -> f64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 17;
            self.0 ^= self.0 << 5;
            f64::from(self.0) / 4_294_967_296.0
        }
        fn pick<'a>(&mut self, xs: &[&'a str]) -> &'a str {
            xs[(self.next() * xs.len() as f64) as usize]
        }
    }

    fn random(r: &mut Rng) -> LocalRecord {
        const ITEMS: [&str; 6] = ["i1", "i2", "i3", "i4", "i5", "i6"];
        let at = T0 + (r.next() * 50.0).floor() * 60_000.0;
        let space = r.pick(&["L1", "L2"]);
        match (r.next() * 5.0) as u32 {
            0 | 1 => {
                let id = r.pick(&ITEMS);
                let mut f = json!({});
                if r.next() < 0.4 {
                    f["completedAt"] = json!(iso(at + 1000.0));
                }
                if r.next() < 0.3 {
                    f["assignee"] = json!("me");
                }
                if r.next() < 0.3 {
                    f["assignedBy"] = json!("bob");
                }
                if r.next() < 0.2 {
                    f["deletedAt"] = json!(iso(at + 2000.0));
                }
                if r.next() < 0.15 {
                    let others: Vec<&str> = ITEMS.iter().copied().filter(|i| *i != id).collect();
                    f["formerIds"] = json!([r.pick(&others)]);
                }
                item(id, space, f, at)
            }
            2 => {
                let id = format!("c{}", (r.next() * 4.0) as u32);
                let on = r.pick(&ITEMS);
                comment(&id, space, on, at, r.next() < 0.2)
            }
            3 => {
                let n = 1 + (r.next() * 3.0) as usize;
                let entries: Vec<Value> = (0..n)
                    .map(|_| {
                        let at = at + (r.next() * 9999.0).floor();
                        let item = r.pick(&ITEMS);
                        let k = r.pick(&[
                            "created",
                            "completed",
                            "deleted",
                            "moved",
                            "set",
                            "reopened",
                        ]);
                        let mut e = json!({ "at": at, "item": item, "k": k });
                        if k == "set" {
                            e["f"] = json!(r.pick(&["title", "assignee"]));
                            e["new"] = json!("x");
                        }
                        e
                    })
                    .collect();
                chunk(
                    &format!("log{}", (r.next() * 4.0) as u32),
                    space,
                    json!(entries),
                )
            }
            _ => {
                let archived = r.next() < 0.3;
                list(
                    space,
                    if archived {
                        json!({ "archivedAt": iso(at) })
                    } else {
                        json!({})
                    },
                )
            }
        }
    }

    #[test]
    fn update_says_what_history_events_says_however_records_come_and_go() {
        for seed in 1..=40 {
            let mut r = Rng(seed);
            let mut records: IndexMap<String, LocalRecord> = IndexMap::new();
            for _ in 0..10 {
                let x = random(&mut r);
                records.insert(x.id.clone(), x);
            }
            let mut index = HistoryIndex::new(opts());
            index.reset(records.values().cloned());
            for step in 0..40 {
                let mut changed = Vec::new();
                let mut removed: Vec<String> = Vec::new();
                for _ in 0..1 + (r.next() * 3.0) as usize {
                    if r.next() < 0.2 && !records.is_empty() {
                        let i = (r.next() * records.len() as f64) as usize;
                        let id = records.keys().nth(i).unwrap().clone();
                        records.shift_remove(&id);
                        removed.push(id);
                    } else {
                        let x = random(&mut r);
                        if removed.contains(&x.id) {
                            continue;
                        }
                        records.insert(x.id.clone(), x.clone());
                        changed.push(x);
                    }
                }
                let changed = changed
                    .into_iter()
                    .filter(|x| records.get(&x.id) == Some(x))
                    .collect();
                index.update(changed, &removed);
                let want = history_events(records.values().cloned(), opts());
                assert_eq!(index.events(), want, "seed {seed}, step {step}");
                for id in ["i1", "i2", "i3", "i4", "i5", "i6"] {
                    let of: Vec<_> = want.iter().filter(|e| item_of(e) == id).cloned().collect();
                    assert_eq!(index.of(id), of, "seed {seed}, step {step}, {id}");
                }
            }
        }
    }
}
