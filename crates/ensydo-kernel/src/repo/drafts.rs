//! Port of the TS core's `repo/drafts.ts` (W1W0v2AG): what this device changed in a task
//! that has nowhere to go any more, kept by the engine ([`Rescued`]), shown as drafts until the
//! user restores one or lets it go. Tests: `sync/engine.test.ts` on the shim.

use crate::sorted::CollectSorted as _;
use std::collections::{BTreeMap, BTreeSet};
use std::future::Future;
use std::pin::Pin;

use indexmap::IndexMap;
use serde_json::{Value, json};

use super::comments::{CommentValues, create_comment};
use super::gone::find_item;
use super::habits::restore_habit;
use super::items::{MAX_FORMER_IDS, create_item, live_entries};
use super::write::update_fields;
use super::{Result, fail, fields_of, str_field, truthy, type_of};
use crate::hlc::parse_hlc;
use crate::ids::new_id;
use crate::js::{cmp_utf16, num_value, number_to_string, to_number};
use crate::merge::{MERGE_STRATEGIES, Obj, Strategy};
use crate::moved::former_ids_in;
use crate::sync::engine::{Rescued, SyncEngine};
use crate::sync::shell::{Shell, ShellRandom};
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;
use ensydo_types::protocol::SpaceRole;

/// `DATES`: the fields a draft's row calls "dates".
const DATES: [&str; 10] = [
    "start",
    "deadline",
    "repeat",
    "repeatEnd",
    "reminders",
    "deadlineReminders",
    "someday",
    "evening",
    "duration",
    "snoozedUntil",
];

/// `ms`: an HLC timestamp's wall time, 0 when it isn't one.
#[expect(
    clippy::cast_precision_loss,
    reason = "an HLC wall time in ms, below 2^53 as in JS"
)]
fn ms(hlc: &str) -> f64 {
    parse_hlc(hlc).map_or(0.0, |p| p.wall as f64)
}

/// JS `a > b` of two strings.
fn gt(a: &str, b: &str) -> bool {
    cmp_utf16(a, b).is_gt()
}

/// `newest`: the newest time of an entry (a checklist line, an attachment); `None` where it has
/// no `t` (JS's `undefined`, which compares false with everything).
fn newest(e: &Value) -> Option<String> {
    let mut best = e.get("t").and_then(Value::as_str).map(str::to_owned);
    if let Some(Value::Object(ts)) = e.get("ts") {
        for v in ts.values() {
            if let (Some(b), Some(a)) = (v.as_str(), best.as_deref())
                && gt(b, a)
            {
                best = Some(b.to_owned());
            }
        }
    }
    best
}

/// `MERGE_STRATEGIES[type][name] === 'entries'`
fn is_entries(kind: &str, name: &str) -> bool {
    MERGE_STRATEGIES
        .iter()
        .find(|(t, _)| *t == kind)
        .and_then(|(_, s)| s.iter().find(|(n, _)| *n == name))
        .is_some_and(|(_, s)| *s == Strategy::Entries)
}

/// JS `String(x ?? '')`.
fn js_string(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => number_to_string(n.as_f64().unwrap_or(f64::NAN)),
        Some(Value::Array(a)) => a
            .iter()
            .map(|x| match x {
                Value::Null => String::new(),
                other => js_string(Some(other)),
            })
            .collect::<Vec<_>>()
            .join(","),
        Some(Value::Object(_)) => "[object Object]".to_owned(),
    }
}

/// `s.trim() === ''`: JS's whitespace is Unicode's (without U+0085) and the BOM.
fn blank(s: &str) -> bool {
    s.chars()
        .all(|c| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
}

/// One thing changed here, as a draft's row tells it (`DraftChange`), as JSON.
type Change = Value;

/// `changesOf`: a kept record's own changes since its last synced version, and when the newest
/// was made (an HLC timestamp, '' for none).
fn changes_of(kept: &Rescued) -> (Vec<Change>, String) {
    let p = &kept.payload;
    let kind = type_of(p);
    let was = kept.synced.as_ref().filter(|s| type_of(s) == kind);
    let since = was
        .and_then(|w| w.get("t"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let f = fields_of(p);
    let empty = Obj::new();
    let before = was.map_or(&empty, |w| fields_of(w));
    let s_t = p.get("t").and_then(Value::as_str).unwrap_or("");
    let ts = p.get("ts").and_then(Value::as_object);
    let mut at = String::new();
    let mut changed: Vec<&str> = Vec::new();
    let mut entries: BTreeMap<&str, u32> = BTreeMap::new();
    if !kept.context.unwrap_or(false) {
        for (name, value) in f {
            if is_entries(kind, name) {
                let mut n = 0;
                if let Value::Object(es) = value {
                    for e in es.values() {
                        let t = newest(e);
                        // `t <= since`: an undefined `t` never is (nor `> at`).
                        if let Some(t) = &t
                            && !gt(t, since)
                        {
                            continue;
                        }
                        n += 1;
                        if let Some(t) = t
                            && gt(&t, &at)
                        {
                            at = t;
                        }
                    }
                }
                if n > 0 {
                    entries.insert(name, n);
                }
                continue;
            }
            let t = ts
                .and_then(|ts| ts.get(name))
                .and_then(Value::as_str)
                .unwrap_or(s_t);
            if !gt(t, since) {
                continue;
            }
            if gt(t, &at) {
                t.clone_into(&mut at);
            }
            changed.push(name);
        }
    }
    let mut out: Vec<Change> = Vec::new();
    let field = |name: &str| f.get(name).cloned();
    let with = |what: &str, key: &str, v: Option<Value>| {
        let mut o = Obj::new();
        o.insert("what".into(), json!(what));
        if let Some(v) = v {
            o.insert(key.into(), v);
        }
        Value::Object(o)
    };
    let count = |what: &str, n: u32| json!({ "what": what, "count": n });
    if kind == "comment" {
        out.push(with("comment", "body", field("body")));
        if let Some(n) = entries.get("attachments") {
            out.push(count("files", *n));
        }
        return (out, at);
    }
    // A routine's name and description are its title and body. Of a new one, the rest is what it
    // is, not what was changed.
    let (title, text) = match kind {
        "habit" => ("name", "description"),
        _ => ("title", "body"),
    };
    if kind == "habit" && was.is_none() {
        changed.retain(|n| *n == text);
        entries.clear();
    }
    let has = |name: &str| changed.contains(&name);
    if has(title) {
        out.push(with("title", "title", field(title)));
    }
    if has(text) {
        let old = js_string(before.get(text));
        let now = js_string(f.get(text));
        // How many of each line are left to find in the new text.
        let mut pool: BTreeMap<&str, usize> = BTreeMap::new();
        for line in old.split('\n') {
            *pool.entry(line).or_default() += 1;
        }
        let mut added: Vec<Value> = Vec::new();
        for line in now.split('\n') {
            if let Some(left) = pool.get_mut(line).filter(|left| **left > 0) {
                *left -= 1;
            } else if !blank(line) {
                added.push(json!(line));
            }
        }
        let removed: usize = pool.iter().filter(|(l, _)| !blank(l)).map(|(_, n)| n).sum();
        out.push(json!({ "what": "body", "added": added, "removed": removed }));
    }
    if let Some(n) = entries.get("checklist") {
        out.push(count("checklist", *n));
    }
    if let Some(n) = entries.get("attachments") {
        out.push(count("files", *n));
    }
    if has("completedAt") {
        let what = if truthy(f.get("completedAt")) {
            "completed"
        } else {
            "reopened"
        };
        out.push(json!({ "what": what }));
    }
    if changed.iter().any(|n| DATES.contains(n)) {
        out.push(json!({ "what": "dates" }));
    }
    if has("tags") {
        out.push(json!({ "what": "tags" }));
    }
    if has("priority") {
        out.push(json!({ "what": "priority" }));
    }
    // (Who completed it goes with completing it.)
    let told = |n: &str| {
        [
            title,
            text,
            "completedAt",
            "completedBy",
            "cancelled",
            "tags",
            "priority",
        ]
        .contains(&n)
            || DATES.contains(&n)
    };
    // (Who's in a routine is one of its entries.)
    if changed.iter().any(|n| !told(n)) || entries.contains_key("joined") {
        out.push(json!({ "what": "other" }));
    }
    (out, at)
}

/// `Draft`: a kept task or routine (or a comment kept without its task) as History's Drafts tab
/// shows it.
#[derive(Debug, Clone, PartialEq)]
pub struct Draft {
    /// The kept task's or routine's ID, or a comment's when only that was kept.
    pub id: String,
    /// `item`, `habit` or `comment`.
    pub kind: String,
    /// The list it was in (a routine's: or the personal space).
    pub space_id: String,
    /// The task's title, or the routine's name (`None`: the record has none). A comment's: its task's, here or where it was
    /// moved to, else ''.
    pub title: Option<Value>,
    /// When this device kept it (ms).
    pub at: f64,
    /// When it was last changed here (ms), if known.
    pub changed_at: Option<f64>,
    /// What changed here, as `DraftChange` JSON objects.
    pub changes: Vec<Value>,
    /// The kept records that go with it.
    pub with: Vec<String>,
    /// Comments on it that are still here.
    pub left: Vec<String>,
    /// A comment's task, by ID (`None`: undefined).
    pub item: Option<Value>,
}

impl Draft {
    /// As TS builds the object (`item` only for a comment).
    #[must_use]
    pub fn to_json(&self) -> Value {
        let mut o = Obj::new();
        o.insert("id".into(), json!(self.id));
        o.insert("type".into(), json!(self.kind));
        o.insert("spaceId".into(), json!(self.space_id));
        if let Some(t) = &self.title {
            o.insert("title".into(), t.clone());
        }
        o.insert("at".into(), num_value(self.at));
        o.insert(
            "changedAt".into(),
            self.changed_at.map_or(Value::Null, num_value),
        );
        o.insert("changes".into(), Value::Array(self.changes.clone()));
        o.insert("with".into(), json!(self.with));
        o.insert("left".into(), json!(self.left));
        if self.kind == "comment"
            && let Some(item) = &self.item
        {
            o.insert("item".into(), item.clone());
        }
        Value::Object(o)
    }
}

/// `drafts`: the drafts in what the engine kept, newest first: one per kept task with its kept
/// comments and subtasks and the comments left on it in `records` (the local ones), one per kept
/// routine with its kept check-ins, and one per comment kept without its task.
#[must_use]
pub fn drafts(rescued: &[Rescued], records: &[LocalRecord]) -> Vec<Draft> {
    // Changes from elsewhere on their way to a moved copy are no task of their own.
    let mut kept: Vec<&Rescued> = rescued
        .iter()
        .filter(|k| !k.partial.unwrap_or(false))
        .collect();
    if kept.is_empty() {
        return Vec::new();
    }
    let mut by_id: IndexMap<&str, &Rescued> = kept.iter().map(|k| (k.id.as_str(), *k)).collect();
    // Kept of a task that's still here (its changes didn't fit): the comments stay on that one.
    let mut here: BTreeSet<&str> = BTreeSet::new();
    // Still here just as it was kept: that's done before it's written over, and the sync ended
    // in between. Nothing of it is gone, and the next sync goes on.
    let mut unchanged: BTreeSet<&str> = BTreeSet::new();
    for r in records {
        if let Some(k) = by_id.get(r.id.as_str())
            && k.space_id == r.space_id
        {
            here.insert(r.id.as_str());
            if r.payload.as_ref() == Some(&k.payload) {
                unchanged.insert(r.id.as_str());
            }
        }
    }
    kept.retain(|k| !unchanged.contains(k.id.as_str()));
    by_id.retain(|id, _| !unchanged.contains(id));
    if kept.is_empty() {
        return Vec::new();
    }
    let mut left: BTreeMap<&str, Vec<String>> = BTreeMap::new();
    // The tasks that were moved: their copy is here.
    let mut moved: BTreeMap<&str, &LocalRecord> = BTreeMap::new();
    for r in records {
        let Some(p) = r.payload.as_ref() else {
            continue;
        };
        if type_of(p) == "item" {
            // (Of several the same one on every device, one in the trash last.)
            let of = |r: &LocalRecord| {
                let trashed = |p| truthy(fields_of(p).get("deletedAt"));
                (r.payload.as_ref().is_some_and(trashed), r.id.clone())
            };
            for id in former_ids_in(p) {
                let to = moved.entry(id).or_insert(r);
                if of(r) < of(to) {
                    *to = r;
                }
            }
        }
        if type_of(p) != "comment" || truthy(fields_of(p).get("deletedAt")) {
            continue;
        }
        let Some(on) = str_field(fields_of(p), "item").and_then(|i| by_id.get(i)) else {
            continue;
        };
        if type_of(&on.payload) == "item"
            && on.space_id == r.space_id
            && !here.contains(on.id.as_str())
        {
            left.entry(on.id.as_str()).or_default().push(r.id.clone());
        }
    }
    // Only kept for a comment, and moved: with another draft it would be restored a second time.
    let elsewhere = |k: &Rescued| k.context == Some(true) && moved.contains_key(k.id.as_str());
    let parent_of = |k: &Rescued| -> Option<String> {
        if elsewhere(k) {
            return None;
        }
        let p = &k.payload;
        let id = match type_of(p) {
            "item" => str_field(fields_of(p), "parent"),
            "comment" => str_field(fields_of(p), "item"),
            // Those of a routine that's still here stay that one's.
            "habitLog" => str_field(fields_of(p), "habit").filter(|id| !here.contains(id)),
            _ => None,
        }?;
        let on = by_id.get(id)?;
        let under = if type_of(p) == "habitLog" {
            "habit"
        } else {
            "item"
        };
        (type_of(&on.payload) == under && !elsewhere(on)).then(|| id.to_owned())
    };
    let mut under: IndexMap<String, Vec<&Rescued>> = IndexMap::new();
    for k in &kept {
        if let Some(parent) = parent_of(k) {
            under.entry(parent).or_default().push(k);
        }
    }
    let mut out: Vec<Draft> = Vec::new();
    // Each draft's newest change here (HLC, so ordered even within a millisecond).
    let mut newest_here: BTreeMap<String, String> = BTreeMap::new();
    for k in &kept {
        let kind = type_of(&k.payload);
        // (Check-ins alone are no draft: there's no routine to restore them to.)
        if !matches!(kind, "item" | "comment" | "habit") || parent_of(k).is_some() {
            continue;
        }
        // Everything below it (a loop of parents is cut where it closes).
        let mut all: Vec<&Rescued> = Vec::new();
        let mut seen: BTreeSet<&str> = BTreeSet::from([k.id.as_str()]);
        let mut i = 0;
        let mut next: Vec<&Rescued> = under.get(&k.id).cloned().unwrap_or_default();
        loop {
            for c in next {
                if seen.insert(c.id.as_str()) {
                    all.push(c);
                }
            }
            let Some(c) = all.get(i) else {
                break;
            };
            next = under.get(&c.id).cloned().unwrap_or_default();
            i += 1;
        }
        let left_on: Vec<String> = std::iter::once(*k)
            .chain(all.iter().copied())
            .flat_map(|c| left.get(c.id.as_str()).cloned().unwrap_or_default())
            .collect();
        // Only a comment's task (or several, with their subtasks), and the comment let go: nothing
        // of it was changed here. Or the task isn't gone but in a list this user may only view: the
        // comment can't follow it there, and is a draft once that copy goes too.
        let nothing_of = |c: &Rescued| {
            c.context.unwrap_or(false)
                && (!left.contains_key(c.id.as_str()) || moved.contains_key(c.id.as_str()))
        };
        if nothing_of(k) && all.iter().all(|c| nothing_of(c)) {
            continue;
        }
        let (own, mut at) = changes_of(k);
        let mut comments = left_on.len();
        let mut subtasks = 0_usize;
        let mut checked_in = false;
        for c in &all {
            let (_, t) = changes_of(c);
            if gt(&t, &at) {
                at = t;
            }
            match type_of(&c.payload) {
                "comment" => comments += 1,
                "habitLog" => checked_in = true,
                _ => subtasks += 1,
            }
        }
        let mut changes = own;
        let other = json!({ "what": "other" });
        if checked_in && !changes.contains(&other) {
            changes.push(other);
        }
        if subtasks > 0 {
            changes.push(json!({ "what": "subtasks", "count": subtasks }));
        }
        if comments > 0 {
            changes.push(json!({ "what": "comments", "count": comments }));
        }
        let changed_at = if at.is_empty() {
            None
        } else {
            Some(ms(&at)).filter(|m| *m != 0.0)
        };
        newest_here.insert(k.id.clone(), at);
        let f = fields_of(&k.payload);
        out.push(Draft {
            id: k.id.clone(),
            kind: kind.to_owned(),
            space_id: k.space_id.clone(),
            title: if kind != "comment" {
                let name = if kind == "habit" { "name" } else { "title" };
                f.get(name).cloned()
            } else {
                let to = str_field(f, "item").and_then(|item| {
                    let here = records.iter().find(|r| r.id == item && r.payload.is_some());
                    here.or_else(|| moved.get(item).copied())
                });
                let title = to.and_then(|r| fields_of(r.payload.as_ref()?).get("title"));
                Some(title.cloned().unwrap_or_else(|| json!("")))
            },
            at: k.at,
            changed_at,
            changes,
            with: all.iter().map(|c| c.id.clone()).collect(),
            left: left_on,
            item: if kind == "comment" {
                f.get("item").cloned()
            } else {
                None
            },
        });
    }
    // Kept in the same sync: the one changed last first.
    let changed = |d: &Draft| newest_here.get(&d.id).cloned().unwrap_or_default();
    out.sort_by(|a, b| {
        let by_at = b.at - a.at;
        if by_at != 0.0 && !by_at.is_nan() {
            return if by_at > 0.0 {
                core::cmp::Ordering::Greater
            } else {
                core::cmp::Ordering::Less
            };
        }
        let (ca, cb) = (changed(a), changed(b));
        if ca == cb {
            cmp_utf16(&a.id, &b.id)
        } else if gt(&ca, &cb) {
            core::cmp::Ordering::Less
        } else {
            core::cmp::Ordering::Greater
        }
    });
    out
}

/// `draftFate`: what happened to a draft's task, from the history in its list's records:
/// `{ how: 'moved', by, to? }` or `{ how: 'deleted', by }`. `kind`, `id`, `item` and `space_id`
/// are the draft's.
#[must_use]
pub fn draft_fate(
    records: &[LocalRecord],
    kind: &str,
    id: &str,
    item: Option<&str>,
    space_id: &str,
) -> Value {
    let id = if kind == "comment" { item } else { Some(id) };
    // (at, by, to)
    let mut moved: Option<(f64, Option<Value>, Option<String>)> = None;
    let mut deleted: Option<(f64, Option<Value>)> = None;
    for r in records {
        let Some(p) = r.payload.as_ref() else {
            continue;
        };
        if type_of(p) != "log" || r.space_id != space_id {
            continue;
        }
        let Some(Value::Array(entries)) = p.get("entries") else {
            continue;
        };
        for e in entries {
            if e.get("item").and_then(Value::as_str) != id || truthy(e.get("on")) {
                continue;
            }
            let at = to_number(e.get("at"));
            let by = p.get("by").cloned();
            match e.get("k").and_then(Value::as_str) {
                Some("movedOut") if moved.as_ref().is_none_or(|m| at > m.0) => {
                    let to = e.get("to").and_then(Value::as_str).map(str::to_owned);
                    moved = Some((at, by, to));
                }
                Some("deleted") if deleted.as_ref().is_none_or(|d| at > d.0) => {
                    deleted = Some((at, by));
                }
                _ => {}
            }
        }
    }
    let mut o = Obj::new();
    if let Some((_, by, to)) = moved {
        o.insert("how".into(), json!("moved"));
        if let Some(by) = by {
            o.insert("by".into(), by);
        }
        if let Some(to) = to.filter(|t| !t.is_empty()) {
            o.insert("to".into(), json!(to));
        }
    } else {
        o.insert("how".into(), json!("deleted"));
        let by = deleted.and_then(|d| d.1).unwrap_or(Value::Null);
        o.insert("by".into(), if by.is_null() { Value::Null } else { by });
    }
    Value::Object(o)
}

/// `live`: a list, section or task that's here and not in the trash.
fn live(r: Option<&LocalRecord>, kind: &str, space_id: &str) -> bool {
    r.is_some_and(|r| {
        r.space_id == space_id
            && r.payload.as_ref().is_some_and(|p| {
                type_of(p) == kind
                    && p.contains_key("fields")
                    && !truthy(fields_of(p).get("deletedAt"))
            })
    })
}

/// `draftOf`: a draft as `drafts` makes it, with what's left of it in its list.
async fn draft_of<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    kept: &[Rescued],
    id: &str,
) -> Result<Option<Draft>> {
    // All: the task may have been moved to another list.
    let records = engine.storage.all().await?;
    Ok(drafts(kept, &records).into_iter().find(|d| d.id == id))
}

/// What [`restore_draft`] works with.
struct Restore<'e, St: StorageAdapter, T: Transport, Sh: Shell> {
    engine: &'e SyncEngine<St, T, Sh>,
    kept: Vec<Rescued>,
    draft: Draft,
    left: IndexMap<String, Vec<LocalRecord>>,
    there: bool,
    space_id: String,
    now: String,
    /// The IDs of the tasks here.
    here: BTreeSet<String>,
    /// What each kept record is restored as, by its old ID.
    ids: BTreeMap<String, String>,
    /// The kept record that's restored.
    k: Rescued,
    /// The task it goes under, or a comment on its own goes on, and that one's list.
    on: Option<(String, String)>,
}

/// Whether kept record `c` is restored with task `k` of `draft`: a comment on it, or its subtask.
fn goes_with(draft: &Draft, c: &Rescued, k: &Rescued) -> bool {
    let of = |name| str_field(fields_of(&c.payload), name) == Some(k.id.as_str());
    match type_of(&c.payload) {
        "comment" => of("item"),
        "item" => of("parent") && draft.with.contains(&c.id),
        _ => false,
    }
}

type Boxed<'a, T> = Pin<Box<dyn Future<Output = Result<T>> + 'a>>;

impl<St: StorageAdapter, T: Transport, Sh: Shell> Restore<'_, St, T, Sh> {
    /// Whether nothing has changed that `other`, made earlier, goes by.
    fn goes_as(&self, other: &Self) -> bool {
        let left = |r: &Self| -> Vec<(String, Option<Obj>)> {
            let all = r.left.values().flatten();
            all.map(|r| (r.id.clone(), r.payload.clone())).collect()
        };
        let kept = |r: &Self| -> Vec<Obj> {
            let with = |k: &&Rescued| k.id == r.k.id || r.draft.with.contains(&k.id);
            r.kept
                .iter()
                .filter(with)
                .map(|k| k.payload.clone())
                .collect()
        };
        self.space_id == other.space_id
            && self.on == other.on
            && left(self) == left(other)
            && kept(self) == kept(other)
    }

    /// Gives what's restored its new IDs, and copies the files over to those, also the ones of
    /// comments left in a list it doesn't go back to, as a move does
    /// ([`crate::moved::copy_files`]). Before anything is written: without a connection the
    /// restore fails here, with the draft as it was, and trying again doesn't make the task twice.
    async fn bring_files(&mut self) -> Result<()> {
        let to = match &self.on {
            Some((_, space_id)) => space_id.clone(),
            None => self.space_id.clone(),
        };
        let to = to.as_str();
        let mut next = vec![self.k.clone()];
        while let Some(k) = next.pop() {
            let id = new_id(&mut ShellRandom(&self.engine.shell));
            let files = live_entries(fields_of(&k.payload), "attachments");
            crate::moved::copy_files(self.engine, &k.space_id, to, &id, files.keys()).await?;
            // (Only a task has comments left on it.)
            for r in self.left.get(&k.id).into_iter().flatten() {
                if r.space_id != to {
                    crate::moved::bring_comment_files(self.engine, r, &id, to).await?;
                }
            }
            self.ids.insert(k.id.clone(), id);
            if type_of(&k.payload) == "item" {
                let with =
                    |c: &&Rescued| !self.ids.contains_key(&c.id) && goes_with(&self.draft, c, &k);
                next.extend(self.kept.iter().filter(with).cloned());
            }
        }
        Ok(())
    }

    /// `restoreItem`: a kept task again, under `parent`, with its comments and subtasks.
    fn item<'a>(&'a self, k: &'a Rescued, parent: Option<String>) -> Boxed<'a, String> {
        Box::pin(async move {
            let engine = self.engine;
            let f = fields_of(&k.payload);
            let section = match str_field(f, "section") {
                Some(s) if !s.is_empty() && self.there => {
                    let r = engine.storage.get(s).await?;
                    live(r.as_ref(), "section", &self.space_id).then(|| s.to_owned())
                }
                _ => None,
            };
            let mut values = f.clone();
            values.insert("attachments".into(), json!({}));
            values.insert("section".into(), section.map_or(Value::Null, Value::String));
            values.insert("parent".into(), parent.map_or(Value::Null, Value::String));
            values.insert("deletedAt".into(), Value::Null);
            // Links to it go on working.
            let mut former: Vec<Value> = match f.get("formerIds") {
                Some(Value::Array(a)) => a.clone(),
                _ => Vec::new(),
            };
            former.push(json!(k.id));
            // (None where the task is still here: its links lead to that one.)
            if self.here.contains(&k.id) {
                former.clear();
            }
            let skip = former.len().saturating_sub(MAX_FORMER_IDS);
            values.insert(
                "formerIds".into(),
                Value::Array(former.into_iter().skip(skip).collect()),
            );
            if !self.there {
                values.insert("assignee".into(), Value::Null);
                values.insert("assignedBy".into(), Value::Null);
            }
            let id = self.ids.get(&k.id).cloned();
            let copy = create_item(engine, &self.space_id, &values, id).await?;
            let attachments = live_entries(f, "attachments");
            if !attachments.is_empty() {
                let mut changes = Obj::new();
                changes.insert("attachments".into(), Value::Object(attachments));
                update_fields(engine, "item", &copy, changes).await?;
            }
            // Those left behind come along: under it in the same list, or copied over to another.
            for r in self.left.get(&k.id).into_iter().flatten() {
                if r.space_id == self.space_id {
                    let mut changes = Obj::new();
                    changes.insert("item".into(), json!(copy));
                    update_fields(engine, "comment", &r.id, changes).await?;
                } else {
                    crate::moved::move_brought_comment(engine, r, &copy, &self.space_id).await?;
                }
            }
            for c in &self.kept {
                if !goes_with(&self.draft, c, k) {
                    continue;
                }
                if type_of(&c.payload) == "comment" {
                    self.comment(c, &copy).await?;
                } else {
                    self.item(c, Some(copy.clone())).await?;
                }
            }
            Ok(copy)
        })
    }

    /// A kept routine again, with the check-ins kept with it: in the list it was in, or the user's
    /// own where that's gone or can't be written.
    async fn habit(&self, k: &Rescued) -> Result<String> {
        let logs: Vec<&Obj> = self
            .kept
            .iter()
            .filter(|c| self.draft.with.contains(&c.id))
            .map(|c| &c.payload)
            .collect();
        let list = self.there.then_some(self.space_id.as_str());
        // (Of one that's still here: its links and check-ins are that one's.)
        let gone = self.engine.storage.get(&k.id).await?.is_none();
        restore_habit(self.engine, k, &logs, list, gone).await
    }

    /// `restoreComment`: a kept comment, again: a new one on task `on_id`, with its files.
    async fn comment(&self, k: &Rescued, on_id: &str) -> Result<()> {
        let engine = self.engine;
        let f = fields_of(&k.payload);
        let values = CommentValues {
            body: f.get("body").cloned(),
            author: f.get("author").cloned(),
            created_at: str_field(f, "createdAt").map(str::to_owned),
            via: (str_field(f, "via") == Some("mcp")).then(|| json!("mcp")),
            attachments: None,
            id: self.ids.get(&k.id).cloned(),
            uploaded: Vec::new(),
            uploaded_in: None,
        };
        let id = create_comment(engine, on_id, values, &self.now).await?;
        let attachments = live_entries(f, "attachments");
        let edited = f.get("editedAt").filter(|e| truthy(Some(e)));
        if !attachments.is_empty() || edited.is_some() {
            let mut changes = Obj::new();
            if !attachments.is_empty() {
                changes.insert("attachments".into(), Value::Object(attachments));
            }
            if let Some(e) = edited {
                changes.insert("editedAt".into(), e.clone());
            }
            update_fields(engine, "comment", &id, changes).await?;
        }
        Ok(())
    }
}

/// `restoreDraft`: makes a draft a task (or a routine) again (a new one): in the list it was in if that's still
/// there and this user can write it, else in the Inbox (`inbox_id`), with the comments and
/// subtasks kept with it. A comment kept on its own goes back on its task if that's still here
/// or in a list it was moved to (not in the trash), else on a task made for it, called the same where that's known.
/// A routine goes back to its list the same way, else to the user's own.
/// Then the draft is gone. `now`: the ISO time comments without one get. Returns the ID of the
/// task or routine.
///
/// # Errors
/// `No draft …`, also of one being restored already; the engine's; a file copy's other than a 404.
pub async fn restore_draft<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    inbox_id: &str,
    now: &str,
) -> Result<String> {
    // Restore tapped twice: the draft is there until the first is through, and would be two tasks.
    if !engine.st().restoring.insert(id.to_owned()) {
        return Err(fail(format!("No draft {id}")));
    }
    let restored = restore_once(engine, id, inbox_id, now).await;
    engine.st().restoring.remove(id);
    restored
}

/// Whether draft `id` is here to restore: not restored already, or just now.
///
/// # Errors
/// The storage's.
pub async fn is_draft<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<bool> {
    let kept = engine.rescued().await?.iter().any(|k| k.id == id);
    Ok(kept && !engine.st().restoring.contains(id))
}

/// What restoring draft `id` goes by, as things are now.
async fn look<'e, St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &'e SyncEngine<St, T, Sh>,
    id: &str,
    inbox_id: &str,
    now: &str,
) -> Result<Restore<'e, St, T, Sh>> {
    // (Others' changes on their way to a moved copy have only part of the task.)
    let mut kept = engine.rescued().await?;
    kept.retain(|k| k.partial != Some(true));
    let Some(draft) = draft_of(engine, &kept, id).await? else {
        return Err(fail(format!("No draft {id}")));
    };
    let mut left: IndexMap<String, Vec<LocalRecord>> = IndexMap::new();
    for r in engine.storage.by_space(&draft.space_id).await? {
        let Some(item) = r
            .payload
            .as_ref()
            .filter(|p| type_of(p) == "comment" && draft.left.contains(&r.id))
            .and_then(|p| str_field(fields_of(p), "item"))
            .map(str::to_owned)
        else {
            continue;
        };
        left.entry(item).or_default().push(r);
    }
    let roles: BTreeMap<String, SpaceRole> = engine
        .spaces()
        .await?
        .into_iter()
        .map(|s| (s.id, s.role))
        .collect_map();
    let viewer = |space: &str| roles.get(space) == Some(&SpaceRole::Viewer);
    let list = engine.storage.get(&draft.space_id).await?;
    let there = live(list.as_ref(), "list", &draft.space_id) && !viewer(&draft.space_id);
    let space_id = if there {
        draft.space_id.clone()
    } else {
        inbox_id.to_owned()
    };
    let Some(k) = kept.iter().find(|k| k.id == id).cloned() else {
        return Err(fail(format!("No draft {id}")));
    };
    let f = fields_of(&k.payload);
    let on = match (draft.kind.as_str(), draft.item.as_ref()) {
        ("item", _) => str_field(f, "parent").filter(|p| !p.is_empty() && there),
        (_, item) => item.and_then(Value::as_str),
    };
    let on = match on {
        Some(on) if draft.kind == "item" => engine.storage.get(on).await?,
        // Or where it was moved to.
        Some(on) => find_item(engine, on).await?,
        None => None,
    };
    let on = on
        .filter(|on| {
            if draft.kind == "item" {
                live(Some(on), "item", &space_id)
            } else {
                live(Some(on), "item", &on.space_id) && !viewer(&on.space_id)
            }
        })
        .map(|on| (on.id, on.space_id));
    let here: BTreeSet<String> = engine
        .storage
        .all()
        .await?
        .into_iter()
        .filter(|r| r.payload.as_ref().is_some_and(|p| type_of(p) == "item"))
        .map(|r| r.id)
        .collect_set();
    Ok(Restore {
        engine,
        kept,
        draft,
        left,
        there,
        space_id,
        now: now.to_owned(),
        here,
        ids: BTreeMap::new(),
        k,
        on,
    })
}

async fn restore_once<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    inbox_id: &str,
    now: &str,
) -> Result<String> {
    let mut tries = 3;
    let restore = loop {
        let mut restore = look(engine, id, inbox_id, now).await?;
        restore.bring_files().await?;
        // Copying takes a while: a list, a comment or the draft itself may be gone since.
        if look(engine, id, inbox_id, now).await?.goes_as(&restore) {
            break restore;
        }
        tries -= 1;
        if tries == 0 {
            return Err(fail(format!("Draft {id} keeps changing")));
        }
    };
    let k = &restore.k;
    let on = restore.on.as_ref().map(|(id, _)| id.clone());
    let task = if restore.draft.kind == "item" {
        restore.item(k, on).await?
    } else if restore.draft.kind == "habit" {
        restore.habit(k).await?
    } else {
        let on = if let Some(on) = on {
            on
        } else {
            // (Its task may be in a list that can only be viewed: called the same.)
            let title = restore.draft.title.clone().unwrap_or_else(|| json!(""));
            let values = json!({ "title": title, "order": "a0" });
            let values = values.as_object().cloned().unwrap_or_default();
            create_item(engine, &restore.space_id, &values, None).await?
        };
        restore.comment(k, &on).await?;
        on
    };
    let forget: Vec<String> = std::iter::once(id.to_owned())
        .chain(restore.draft.with.iter().cloned())
        .collect();
    engine.forget_rescued(&forget).await?;
    look_at_task(engine, &restore.draft).await?;
    Ok(task)
}

/// A comment's draft is gone: what its task was kept for may be, too.
async fn look_at_task<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    draft: &Draft,
) -> Result<()> {
    match draft.item.as_ref().and_then(Value::as_str) {
        Some(item) => engine.look_at_moves(&[item.to_owned()]).await,
        None => Ok(()),
    }
}

/// `letGoDraft`: lets a draft go, with what was kept along with it: gone from this device for
/// good. The user's own comments left on it are deleted for good everywhere; somebody else's are
/// theirs to let go of.
///
/// # Errors
/// The engine's.
pub async fn let_go_draft<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<()> {
    let draft = draft_of(engine, &engine.rescued().await?, id).await?;
    let mut forget = vec![id.to_owned()];
    if let Some(d) = &draft {
        forget.extend(d.with.iter().cloned());
    }
    engine.forget_rescued(&forget).await?;
    if let Some(d) = &draft {
        look_at_task(engine, d).await?;
    }
    let left = draft.map(|d| d.left).unwrap_or_default();
    let me = engine.personal_space();
    let own: Vec<String> = (engine.storage.get_many(&left).await?.into_iter().flatten())
        .filter(|r| {
            let author = r
                .payload
                .as_ref()
                .and_then(|p| str_field(fields_of(p), "author"));
            author.is_none_or(|a| a == me)
        })
        .map(|r| r.id)
        .collect();
    if !own.is_empty() {
        engine.purge(&own, &[], &[]).await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::{blank, draft_fate, drafts};
    use crate::merge::Obj;
    use crate::sync::engine::Rescued;
    use crate::sync::storage::LocalRecord;

    fn obj(v: Value) -> Obj {
        match v {
            Value::Object(o) => o,
            _ => panic!("not an object"),
        }
    }

    fn kept(id: &str, payload: Value, synced: Option<Value>, at: f64) -> Rescued {
        Rescued {
            id: id.into(),
            space_id: "l".into(),
            key_id: "l:1".into(),
            payload: obj(payload),
            synced: synced.map(obj),
            at,
            context: None,
            partial: None,
            local: None,
            copies: None,
            restored: None,
        }
    }

    fn record(id: &str, space: &str, payload: Value) -> LocalRecord {
        LocalRecord {
            id: id.into(),
            space_id: space.into(),
            key_id: "l:1".into(),
            payload: Some(obj(payload)),
            seq: 1,
            dirty: false,
            rev: 1,
            synced: None,
            pending: None,
            sent: Vec::new(),
        }
    }

    // HLC timestamps: 9 digits of wall, 4 of counter, then the device.
    const T1: &str = "0000000010000aa";
    const T2: &str = "0000000020000aa";

    #[test]
    fn tells_what_changed_since_the_synced_version() {
        let task = kept(
            "t",
            json!({ "type": "item", "t": T1, "ts": { "title": T2, "body": T2, "priority": T2, "start": T2, "color": T2 },
                    "fields": { "title": "New", "body": "a\nb\nc", "priority": 2, "start": null, "color": "x", "order": "a0" } }),
            Some(
                json!({ "type": "item", "t": T1, "fields": { "title": "Old", "body": "a\nz\n " } }),
            ),
            5.0,
        );
        let comment = kept(
            "c",
            json!({ "type": "comment", "t": T2, "fields": { "item": "t", "body": "hi" } }),
            None,
            5.0,
        );
        let out = drafts(&[task, comment], &[]);
        assert_eq!(out.len(), 1);
        let d = out[0].to_json();
        assert_eq!(d["id"], json!("t"));
        assert_eq!(d["with"], json!(["c"]));
        assert_eq!(
            d["changes"],
            json!([
                { "what": "title", "title": "New" },
                { "what": "body", "added": ["b", "c"], "removed": 1 },
                { "what": "dates" },
                { "what": "priority" },
                { "what": "other" },
                { "what": "comments", "count": 1 },
            ])
        );
        assert!(d.get("item").is_none());
    }

    #[test]
    fn newest_first_then_last_changed() {
        let a = kept(
            "a",
            json!({ "type": "item", "t": T1, "fields": { "title": "A" } }),
            None,
            1.0,
        );
        let b = kept(
            "b",
            json!({ "type": "item", "t": T2, "fields": { "title": "B" } }),
            None,
            1.0,
        );
        let c = kept(
            "c",
            json!({ "type": "item", "t": T1, "fields": { "title": "C" } }),
            None,
            2.0,
        );
        let ids: Vec<String> = drafts(&[a, b, c], &[]).into_iter().map(|d| d.id).collect();
        assert_eq!(ids, ["c", "b", "a"]);
    }

    #[test]
    fn partial_ones_and_a_lone_context_are_no_drafts() {
        let mut p = kept(
            "p",
            json!({ "type": "item", "t": T1, "fields": {} }),
            None,
            1.0,
        );
        p.partial = Some(true);
        let mut ctx = kept(
            "x",
            json!({ "type": "item", "t": T1, "fields": {} }),
            None,
            1.0,
        );
        ctx.context = Some(true);
        assert!(drafts(&[p, ctx.clone()], &[]).is_empty());
        // With a comment left on it here, it is one.
        let left = record(
            "lc",
            "l",
            json!({ "type": "comment", "t": T1, "fields": { "item": "x", "body": "b" } }),
        );
        let out = drafts(&[ctx], &[left]);
        assert_eq!(out[0].left, ["lc"]);
    }

    #[test]
    fn fate_reads_the_lists_log() {
        let log = record(
            "log",
            "l",
            json!({ "type": "log", "by": "u1", "entries": [
                { "item": "t", "k": "movedOut", "at": 1, "to": "l2" },
                { "item": "t", "k": "deleted", "at": 2 },
                { "item": "t", "k": "movedOut", "at": 3, "on": true },
            ] }),
        );
        assert_eq!(
            draft_fate(std::slice::from_ref(&log), "item", "t", None, "l"),
            json!({ "how": "moved", "by": "u1", "to": "l2" })
        );
        assert_eq!(
            draft_fate(&[log], "item", "other", None, "l"),
            json!({ "how": "deleted", "by": null })
        );
    }

    #[test]
    fn fate_names_whoever_did_it_last() {
        let log = |by: &str, at: u32, to: &str| {
            let payload = json!({ "type": "log", "by": by, "entries": [
                { "item": "gone", "k": "deleted", "at": at },
                { "item": "went", "k": "movedOut", "at": at, "to": to },
            ] });
            record(by, "l", payload)
        };
        let (ann, ben) = (log("ann", 1, "l2"), log("ben", 2, "l3"));
        // Whichever log is read first.
        for logs in [[ann.clone(), ben.clone()], [ben, ann]] {
            assert_eq!(
                draft_fate(&logs, "item", "gone", None, "l"),
                json!({ "how": "deleted", "by": "ben" })
            );
            assert_eq!(
                draft_fate(&logs, "item", "went", None, "l"),
                json!({ "how": "moved", "by": "ben", "to": "l3" })
            );
        }
    }

    #[test]
    fn counts_only_the_lines_and_files_changed_here() {
        let entry = |changed: bool| {
            let ts = if changed {
                json!({ "x": T2 })
            } else {
                json!({})
            };
            json!({ "t": T1, "ts": ts, "fields": { "x": "y" } })
        };
        let fields = |changed: bool| {
            json!({
                "title": "T",
                "checklist": { "a": entry(changed), "b": entry(false) },
                "attachments": { "f": entry(changed), "g": entry(false) },
            })
        };
        let was = json!({ "type": "item", "t": T1, "fields": fields(false) });
        let task = |changed: bool| {
            let now = json!({ "type": "item", "t": T1, "fields": fields(changed) });
            kept("t", now, Some(was.clone()), 1.0)
        };
        let out = drafts(&[task(true)], &[]);
        assert_eq!(
            out[0].to_json()["changes"],
            json!([{ "what": "checklist", "count": 1 }, { "what": "files", "count": 1 }])
        );
        // Changed when that line was.
        assert_eq!(out[0].changed_at, Some(2.0));
        assert_eq!(drafts(&[task(false)], &[])[0].changes, Vec::<Value>::new());
        // A comment's file, too.
        let comment = json!({ "type": "comment", "t": T1,
            "fields": { "item": "t", "body": "b", "attachments": { "f": entry(true) } } });
        let out = drafts(&[kept("c", comment, None, 1.0)], &[]);
        assert_eq!(
            out[0].to_json()["changes"],
            json!([{ "what": "comment", "body": "b" }, { "what": "files", "count": 1 }])
        );
    }

    /// Someone moved a task with its subtask to a list this user may only view, with a comment
    /// written here on each: nothing is gone, so nothing asks to be restored.
    #[test]
    fn a_task_moved_with_its_subtask_is_no_draft_until_one_is_gone() {
        let context = |id: &str, parent: Option<&str>| {
            let p = json!({ "type": "item", "t": T1, "fields": { "parent": parent } });
            let mut k = kept(id, p, None, 1.0);
            k.context = Some(true);
            k
        };
        let on = |id: &str, item: &str| {
            let p = json!({ "type": "comment", "t": T1, "fields": { "item": item, "body": "b" } });
            record(id, "l", p)
        };
        let copy = |id: &str, of: &str| {
            let p = json!({ "type": "item", "t": T1, "fields": { "formerIds": [of] } });
            record(id, "viewed", p)
        };
        let kept = [context("x", None), context("y", Some("x"))];
        let (cx, cy) = (on("cx", "x"), on("cy", "y"));
        let (x2, y2) = (copy("x2", "x"), copy("y2", "y"));
        let all = [cx.clone(), cy.clone(), x2.clone(), y2];
        assert!(drafts(&kept, &all).is_empty());
        // The moved subtask was deleted there: its comment shows nowhere else any more.
        let out = drafts(&kept, &[cx, cy, x2]);
        assert_eq!(out.len(), 1);
        assert!(out[0].left.contains(&"cy".to_owned()));
        // The comments let go: two tasks kept only for them are no draft either.
        assert!(drafts(&kept, &[]).is_empty());
    }

    #[test]
    fn a_task_still_here_as_it_was_kept_is_no_draft() {
        let task = json!({ "type": "item", "t": T1, "fields": { "title": "A" } });
        let comment = json!({ "type": "comment", "t": T1, "fields": { "item": "t", "body": "b" } });
        let all = [
            kept("t", task.clone(), None, 1.0),
            kept("c", comment, None, 1.0),
        ];
        let out = drafts(&all, &[record("t", "l", task)]);
        // Its comment, which isn't here any more, is one of its own.
        let ids: Vec<&str> = out.iter().map(|d| d.id.as_str()).collect();
        assert_eq!(ids, ["c"]);
    }

    #[test]
    fn counts_no_comment_that_was_deleted() {
        let task = json!({ "type": "item", "t": T1, "fields": { "title": "A" } });
        let deleted = json!({ "type": "comment", "t": T1,
            "fields": { "item": "t", "body": "", "deletedAt": "2026-12-01T10:00:00.000Z" } });
        let out = drafts(&[kept("t", task, None, 1.0)], &[record("c", "l", deleted)]);
        assert!(out[0].left.is_empty());
    }

    #[test]
    fn blank_as_js_trims() {
        assert!(blank(" \t\u{a0}\u{2028}\u{feff}"));
        assert!(!blank("\u{85}"));
        assert!(!blank(" x "));
    }
}
