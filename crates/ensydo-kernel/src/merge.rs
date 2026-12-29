//! Port of the TS core's `merge.ts`: per-field merging of record payloads (HLC last-write-wins,
//! `entries`, `text`, `max`), the stamped form and setting values. Fixtures:
//! `fixtures/merge.fixture.json`, made by `packages/kernel/test/rust-merge-fixtures.test.ts` from random
//! payloads run through the TS functions.
//!
//! Payloads are JSON objects (`serde_json::Value` with `preserve_order`), and key order follows
//! the TS object spreads, so `canonicalJson` and `JSON.stringify` of a result match TS byte for
//! byte. An absent key is JS `undefined` (JSON has no other).
//!
//! Objects built here get JS's key order ([`js_order`]: array-index keys first).
//!
//! Payloads the schemas reject may come out differently from TS (they never reach a merge:
//! `open.ts` validates every record): an `entries` field that isn't an object of objects, or a
//! record type without merge strategies, is a [`MergeError`]; a non-string time counts as
//! absent; a non-number `occurrence` as 0; a `repeat` that isn't an object as none; a record
//! without `t` gets `"t":""`.

use crate::sorted::CollectSorted as _;
use std::cmp::Ordering;
use std::collections::BTreeSet;

use indexmap::IndexMap;
use serde_json::{Map, Value, json};

use crate::diff3::{apply_change, common_lines};
use crate::hlc::just_after;
use crate::js::{ByValue, canonical_ge, canonical_json, cmp_utf16, distinct, js_order, truthy};
use crate::repo::field_defaults;

/// JSON object.
pub type Obj = Map<String, Value>;

/// How a field merges (`Strategy`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Strategy {
    /// Last write wins, ties by canonical JSON.
    Lww,
    /// Entry by entry, each entry property last-write-wins.
    Entries,
    /// Line by line against the synced base (`mergeText`).
    Text,
    /// The larger number.
    Max,
    /// A list of values without order or repeats: what each side added and took out since the
    /// synced base (`merge_set`).
    Set,
}

/// Why a merge failed.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum MergeError {
    /// `mergePayloads` of two record types: TS's message.
    #[error("Cannot merge records of different types")]
    DifferentTypes,
    /// A record type `MERGE_STRATEGIES` doesn't know (TS throws a `TypeError`).
    #[error("no merge strategies for record type {0:?}")]
    UnknownType(String),
    /// A payload or `entries` value that isn't an object where one must be.
    #[error("malformed payload: {0}")]
    Malformed(&'static str),
}

use Strategy::{Entries as E, Lww as L, Max as M, Set as S, Text as T};

/// `MERGE_STRATEGIES`: the merge strategy of each field, per record type. A field not listed
/// merges last-write-wins.
pub const MERGE_STRATEGIES: &[(&str, &[(&str, Strategy)])] = &[
    (
        "list",
        &[
            ("name", L),
            ("inbox", L),
            ("order", L),
            ("deletedAt", L),
            ("color", L),
            ("icon", L),
            ("tint", L),
            ("layout", L),
            ("archivedAt", L),
            ("parent", L),
            ("kind", L),
            ("view", L),
            ("description", T),
        ],
    ),
    (
        "item",
        &[
            ("kind", L),
            ("title", L),
            ("body", T),
            ("completedAt", L),
            ("order", L),
            ("deletedAt", L),
            ("start", L),
            ("due", L),
            ("reminders", L),
            ("snoozedUntil", L),
            ("repeat", L),
            ("repeatEnd", L),
            ("priority", L),
            ("tags", L),
            ("section", L),
            ("parent", L),
            ("checklistMode", L),
            ("checklist", E),
            ("pinnedAt", L),
            ("assignee", L),
            ("attachments", E),
            ("formerIds", L),
            ("broughtAt", E),
            ("duration", L),
            ("evening", L),
            ("createdBy", L),
            ("assignedBy", L),
            ("completedBy", L),
            ("occurrence", L),
        ],
    ),
    ("section", &[("name", L), ("order", L), ("deletedAt", L)]),
    (
        "settings",
        &[
            ("accent", L),
            ("inbox", L),
            ("tagColors", L),
            ("timeFormat", L),
            ("dateFormat", L),
            ("weekStart", L),
            ("showCounts", L),
            ("showProgress", L),
            ("swipeRight", L),
            ("swipeLeft", L),
            ("showDone", L),
            ("doneSection", L),
            ("notifyAssigned", L),
            ("notifyComments", L),
            ("notifyCompleted", L),
            ("notifyAll", L),
            ("notifyOwnDevices", L),
            ("linkTitles", L),
            ("defaultReminder", L),
            ("ownAvatar", L),
            ("providerAvatar", L),
            ("detailActions", L),
            ("tips", L),
            ("tipsSeen", L),
            ("showcases", L),
            ("started", L),
            ("calendarHidden", S),
            ("planHours", L),
            ("habitsHidden", S),
            ("lightBackground", L),
            ("darkBackground", L),
        ],
    ),
    (
        "contact",
        &[
            ("userId", L),
            ("email", L),
            ("publicKey", L),
            ("kemPublicKey", L),
            ("verified", L),
            ("profile", L),
            ("keyEpoch", L),
            ("profileApart", L),
        ],
    ),
    (
        "profile",
        &[
            ("name", L),
            ("initials", L),
            ("color", L),
            ("avatar", L),
            ("nameFromOidc", L),
            ("avatarFromOidc", L),
            ("avatarHash", L),
        ],
    ),
    ("placement", &[("list", L), ("parent", L)]),
    (
        "owner",
        &[
            ("list", L),
            ("user", L),
            ("next", L),
            ("prior", L),
            ("giver", L),
            ("seen", M),
        ],
    ),
    (
        "invited",
        &[("list", L), ("email", L), ("at", L), ("done", L)],
    ),
    (
        "expected",
        &[
            ("list", L),
            ("from", L),
            ("publicKey", L),
            ("at", L),
            ("done", L),
        ],
    ),
    (
        "inviteTimes",
        &[
            ("list", L),
            ("user", L),
            ("publicKey", L),
            ("invitedAt", M),
            ("goneAt", M),
            ("keyEpoch", L),
        ],
    ),
    (
        "viewLink",
        &[
            ("list", L),
            ("link", L),
            ("token", L),
            ("secret", L),
            ("expiresAt", L),
            ("off", L),
            ("rekeyed", L),
        ],
    ),
    (
        "member",
        &[
            ("user", L),
            ("publicKey", L),
            ("removed", L),
            ("keyVersion", M),
            ("rewrite", M),
            ("keyEpoch", L),
        ],
    ),
    (
        "agent",
        &[("agentId", L), ("name", L), ("key", L), ("deletedAt", L)],
    ),
    (
        "comment",
        &[
            ("item", L),
            ("body", L),
            ("author", L),
            ("createdAt", L),
            ("editedAt", L),
            ("deletedAt", L),
            ("attachments", E),
            ("broughtAt", E),
        ],
    ),
    ("read", &[("item", L), ("at", L)]),
    ("follow", &[("item", L), ("on", L)]),
    ("notify", &[("list", L), ("level", L)]),
    ("listLayout", &[("list", L), ("layout", L)]),
    ("seen", &[("space", L), ("seq", M)]),
    ("looked", &[("space", L), ("seq", M)]),
    ("reminderSeen", &[("item", L), ("at", M)]),
    ("device", &[("device", L), ("ua", L)]),
    (
        "habit",
        &[
            ("name", L),
            ("description", L),
            ("icon", L),
            ("color", L),
            ("goal", L),
            ("reminders", L),
            ("order", L),
            ("startDate", L),
            ("archivedAt", L),
            ("deletedAt", L),
            ("checkins", E),
            ("category", L),
            ("mode", L),
            ("joined", E),
            ("kind", L),
            ("often", L),
            ("amount", L),
            ("who", L),
            ("formerIds", L),
            ("broughtAt", E),
        ],
    ),
    (
        "habitLog",
        &[("habit", L), ("user", L), ("year", L), ("days", E)],
    ),
    (
        "habitPrefs",
        &[
            ("habit", L),
            ("reminders", L),
            ("order", L),
            ("category", L),
            ("archivedAt", L),
            ("formerIds", L),
        ],
    ),
    (
        "habitCategory",
        &[("name", L), ("order", L), ("deletedAt", L)],
    ),
    (
        "calendar",
        &[
            ("name", L),
            ("color", L),
            ("source", L),
            ("hidden", L),
            ("inToday", L),
            ("viaServer", L),
            ("order", L),
            ("deletedAt", L),
        ],
    ),
    (
        "filter",
        &[
            ("name", L),
            ("icon", L),
            ("order", L),
            ("rules", L),
            ("deletedAt", L),
        ],
    ),
    (
        "template",
        &[
            ("name", L),
            ("icon", L),
            ("order", L),
            ("content", L),
            ("deletedAt", L),
        ],
    ),
];

type Strategies = &'static [(&'static str, Strategy)];

/// No strategies: an entry's properties, all last-write-wins.
const NONE: Strategies = &[];

/// `MERGE_STRATEGIES[type]`.
fn strategies_of(record_type: &str) -> Result<Strategies, MergeError> {
    MERGE_STRATEGIES
        .iter()
        .find(|(t, _)| *t == record_type)
        .map(|(_, s)| *s)
        .ok_or_else(|| MergeError::UnknownType(record_type.to_owned()))
}

/// The fields of a record type that merge by `strategy`; none for an unknown type.
pub fn fields_merged_by(
    record_type: &str,
    strategy: Strategy,
) -> impl Iterator<Item = &'static str> {
    strategies_of(record_type)
        .unwrap_or(NONE)
        .iter()
        .filter(move |(_, s)| *s == strategy)
        .map(|(name, _)| *name)
}

/// `strategies[name] ?? 'lww'`.
fn strategy(strategies: Strategies, name: &str) -> Strategy {
    strategies
        .iter()
        .find(|(n, _)| *n == name)
        .map_or(Strategy::Lww, |(_, s)| *s)
}

fn is_entries(strategies: Strategies, name: &str) -> bool {
    strategy(strategies, name) == Strategy::Entries
}

/// `p.type`.
fn type_of(p: &Obj) -> &str {
    p.get("type").and_then(Value::as_str).unwrap_or("")
}

/// Key and log records have no stamped fields.
fn is_whole(p: &Obj) -> bool {
    matches!(type_of(p), "key" | "log")
}

pub(crate) fn t_of(s: &Obj) -> &str {
    s.get("t").and_then(Value::as_str).unwrap_or("")
}

fn fields_of(s: &Obj) -> Result<&Obj, MergeError> {
    match s.get("fields") {
        Some(Value::Object(f)) => Ok(f),
        _ => Err(MergeError::Malformed("fields is not an object")),
    }
}

fn ts_of(s: &Obj) -> Option<&Obj> {
    s.get("ts").and_then(Value::as_object)
}

fn object(v: &Value) -> Result<&Obj, MergeError> {
    v.as_object()
        .ok_or(MergeError::Malformed("entries are not objects"))
}

/// `a > b` on strings, as JS compares them.
fn gt(a: &str, b: &str) -> bool {
    cmp_utf16(a, b) == Ordering::Greater
}

/// `a === b` for JSON values: primitives by value; objects and arrays never (they're distinct
/// references wherever merge.ts compares them, and where they aren't the result is the same).
fn strict_eq(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (a, b) {
        (None, None) | (Some(Value::Null), Some(Value::Null)) => true,
        (Some(Value::Bool(x)), Some(Value::Bool(y))) => x == y,
        (Some(Value::Number(x)), Some(Value::Number(y))) => x.as_f64() == y.as_f64(),
        (Some(Value::String(x)), Some(Value::String(y))) => x == y,
        _ => false,
    }
}

/// `canonicalJson(a) === canonicalJson(b)`, `undefined` included.
fn canonical_eq(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => canonical_json(x) == canonical_json(y),
        _ => false,
    }
}

/// `timeOf`: the time of a value, its `ts` or the record's `t`; '' for one never set.
#[must_use]
pub fn time_of(s: &Obj, name: &str) -> String {
    let set = s
        .get("fields")
        .and_then(Value::as_object)
        .is_some_and(|f| f.contains_key(name));
    if !set {
        return String::new();
    }
    ts_of(s)
        .and_then(|ts| ts.get(name))
        .and_then(Value::as_str)
        .unwrap_or_else(|| t_of(s))
        .to_owned()
}

/// `oldProfileName`: the profile space a contact names the old way, if any.
#[must_use]
pub fn old_profile_name(p: &Obj) -> Option<String> {
    let fields = p.get("fields").and_then(Value::as_object)?;
    let profile = fields
        .get("profile")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())?;
    let apart = fields.get("profileApart");
    let same = apart.and_then(Value::as_str) == Some(profile)
        && time_of(p, "profile") == time_of(p, "profileApart");
    (!same).then(|| profile.to_owned())
}

/// The times of a record's or an entry's values by name, in order.
type Times = IndexMap<String, String>;

/// `stamp`: values with their times in stamped form; `t` is the most common time (the newest of
/// those), `ts` the others.
fn stamp(fields: Obj, times: &Times, fallback: &str) -> Obj {
    let mut counts: IndexMap<&str, usize> = IndexMap::new();
    for time in times.values() {
        *counts.entry(time).or_default() += 1;
    }
    let mut t = "";
    let mut most = 0;
    for (time, n) in counts {
        if n > most || (n == most && gt(time, t)) {
            t = time;
            most = n;
        }
    }
    if t.is_empty() {
        t = fallback;
    }
    let mut ts = Obj::new();
    for (name, time) in times {
        if time != t {
            ts.insert(name.clone(), Value::String(time.clone()));
        }
    }
    js_order(&mut ts);
    let mut fields = fields;
    js_order(&mut fields);
    let mut out = Obj::new();
    out.insert("t".to_owned(), Value::String(t.to_owned()));
    if !ts.is_empty() {
        out.insert("ts".to_owned(), Value::Object(ts));
    }
    out.insert("fields".to_owned(), Value::Object(fields));
    out
}

/// `{ ...rest, t, ts, fields }` with `rest` = `p` without `ts`: `t` and `fields` keep their
/// places, `ts` goes last.
fn with_stamped(p: &Obj, stamped: Obj) -> Obj {
    let mut out = p.clone();
    out.shift_remove("ts");
    for (k, v) in stamped {
        out.insert(k, v);
    }
    js_order(&mut out);
    out
}

/// `normalizeStamped`: a record or entry in its stamped form, entries included.
fn normalize_stamped(s: &Obj, strategies: Strategies) -> Result<Obj, MergeError> {
    let mut fields = Obj::new();
    let mut times = Times::new();
    for (name, value) in fields_of(s)? {
        if is_entries(strategies, name) {
            let mut entries = Obj::new();
            for (id, e) in object(value)? {
                entries.insert(
                    id.clone(),
                    Value::Object(normalize_stamped(object(e)?, NONE)?),
                );
            }
            js_order(&mut entries);
            fields.insert(name.clone(), Value::Object(entries));
        } else {
            fields.insert(name.clone(), value.clone());
            times.insert(name.clone(), time_of(s, name));
        }
    }
    Ok(stamp(fields, &times, t_of(s)))
}

/// `foldStart`: an item's `due` (the old name of `start`) folded into `start` when written later.
fn fold_start(s: &Obj) -> Result<Obj, MergeError> {
    let fields = fields_of(s)?;
    let Some(value) = fields.get("due") else {
        return Ok(s.clone());
    };
    let mut fields = fields.clone();
    fields.shift_remove("due");
    let mut ts = ts_of(s).cloned().unwrap_or_default();
    let time = ts.shift_remove("due");
    let time = time
        .as_ref()
        .and_then(Value::as_str)
        .unwrap_or_else(|| t_of(s))
        .to_owned();
    let mut out = Obj::new();
    out.insert("t".to_owned(), s.get("t").cloned().unwrap_or(Value::Null));
    if !(fields.contains_key("start") && !gt(&time, &time_of(s, "start"))) {
        ts.insert("start".to_owned(), Value::String(time));
        fields.insert("start".to_owned(), value.clone());
    }
    out.insert("ts".to_owned(), Value::Object(ts));
    out.insert("fields".to_owned(), Value::Object(fields));
    Ok(out)
}

/// `foldTemplateStarts`: a template's tasks with `start` only; a `due` there wins.
fn fold_template_starts(fields: &Obj) -> Obj {
    let tasks = fields
        .get("content")
        .and_then(Value::as_object)
        .and_then(|c| c.get("tasks"))
        .and_then(Value::as_array);
    let has_due = |task: &Value| {
        task.get("fields")
            .and_then(Value::as_object)
            .is_some_and(|f| f.contains_key("due"))
    };
    let Some(tasks) = tasks.filter(|tasks| tasks.iter().any(has_due)) else {
        return fields.clone();
    };
    let tasks: Vec<Value> = tasks
        .iter()
        .map(|task| {
            let (Some(t), Some(f)) = (
                task.as_object(),
                task.get("fields").and_then(Value::as_object),
            ) else {
                return task.clone();
            };
            let Some(start) = f.get("due") else {
                return task.clone();
            };
            let mut f = f.clone();
            let start = start.clone();
            f.shift_remove("due");
            f.insert("start".to_owned(), start);
            let mut t = t.clone();
            t.insert("fields".to_owned(), Value::Object(f));
            Value::Object(t)
        })
        .collect();
    let mut out = fields.clone();
    if let Some(Value::Object(content)) = out.get_mut("content") {
        content.insert("tasks".to_owned(), Value::Array(tasks));
    }
    out
}

/// `normalize`: a payload in its stamped form; writes and merges always produce it.
///
/// # Errors
/// An unknown record type or a malformed `entries` field.
pub fn normalize(p: &Obj) -> Result<Obj, MergeError> {
    if is_whole(p) {
        return Ok(p.clone());
    }
    let strategies = strategies_of(type_of(p))?;
    let s = match type_of(p) {
        "item" => fold_start(p)?,
        "template" => {
            let mut s = p.clone();
            let fields = fold_template_starts(fields_of(p)?);
            s.insert("fields".to_owned(), Value::Object(fields));
            s
        }
        _ => p.clone(),
    };
    Ok(with_stamped(p, normalize_stamped(&s, strategies)?))
}

/// A value with its time (`Timed`); `None` is `undefined`.
#[derive(Clone, Default)]
struct Timed<'v> {
    value: Option<&'v Value>,
    time: String,
}

/// A merged value: borrowed from a side, or made of both, with its time.
enum Won<'v> {
    Side(Timed<'v>),
    Both(Value, String),
}

/// `lww`: last write wins, equal times by canonical JSON.
fn lww<'v>(a: &Timed<'v>, b: &Timed<'v>) -> Timed<'v> {
    if lww_picks_a(a, b) {
        a.clone()
    } else {
        b.clone()
    }
}

/// `max`: the larger number; anything else as last-write-wins.
fn max<'v>(a: &Timed<'v>, b: &Timed<'v>) -> Timed<'v> {
    if let (Some(Value::Number(x)), Some(Value::Number(y))) = (a.value, b.value) {
        let (x, y) = (x.as_f64(), y.as_f64());
        if x != y {
            return if x > y { a.clone() } else { b.clone() };
        }
    }
    lww(a, b)
}

/// The side that changed where only one did (the other has the synced base's value), unless its
/// value is older than the base: an old version the server brings back undoes nothing. `since` is
/// the base's time. A side that changed and went back changed nothing, however new that makes its
/// time: what's written on the other meanwhile stays (AfgZ1ESQ), with the newer time, so it holds
/// on a device that has the version gone back to as its base.
fn only_changed<'v>(
    a: &Timed<'v>,
    b: &Timed<'v>,
    since: &str,
    is_base: impl Fn(Option<&Value>) -> bool,
) -> Option<Timed<'v>> {
    let (same, other) = if is_base(a.value) {
        (a, b)
    } else if is_base(b.value) {
        (b, a)
    } else {
        return None;
    };
    // (A base from before those times were kept has only the record's newest.)
    if gt(&same.time, &other.time) && gt(since, &other.time) {
        return Some(same.clone());
    }
    let newer = if gt(&same.time, &other.time) {
        same
    } else {
        other
    };
    Some(Timed {
        value: other.value,
        time: newer.time.clone(),
    })
}

/// `text`: a three-way merge against the synced base.
fn text<'v>(a: &Timed<'v>, b: &Timed<'v>, base: &Timed<'_>) -> Won<'v> {
    let Some(Value::String(was)) = base.value else {
        return Won::Side(lww(a, b));
    };
    if strict_eq(a.value, b.value) {
        return Won::Side(lww(a, b));
    }
    let is_base = |v: Option<&Value>| v.and_then(Value::as_str) == Some(was.as_str());
    if let Some(side) = only_changed(a, b, &base.time, is_base) {
        return Won::Side(side);
    }
    let (Some(Value::String(_)), Some(Value::String(_))) = (a.value, b.value) else {
        return Won::Side(lww(a, b));
    };
    let newer = lww(a, b);
    // `newer === b`: lww returns one of its arguments.
    let newer_is_b = !lww_picks_a(a, b);
    let (first, second) = if newer_is_b { (a, b) } else { (b, a) };
    let (Some(Value::String(first)), Some(Value::String(second))) = (first.value, second.value)
    else {
        return Won::Side(newer);
    };
    Won::Both(Value::String(merge_text(first, was, second)), newer.time)
}

/// `set`: a three-way merge against the synced base; anything but lists as last-write-wins.
fn set<'v>(a: &Timed<'v>, b: &Timed<'v>, base: &Timed<'_>) -> Won<'v> {
    let (older, newer) = if lww_picks_a(a, b) { (b, a) } else { (a, b) };
    let (Some(Value::Array(first)), Some(Value::Array(was)), Some(Value::Array(now))) =
        (base.value, older.value, newer.value)
    else {
        return Won::Side(newer.clone());
    };
    if was == now {
        return Won::Side(newer.clone());
    }
    let is_base = |v: Option<&Value>| v.and_then(Value::as_array) == Some(first);
    if let Some(side) = only_changed(a, b, &base.time, is_base) {
        return Won::Side(side);
    }
    Won::Both(Value::Array(merge_set(was, first, now)), newer.time.clone())
}

/// Two versions of a list of values that both changed from `base`: the newer's order, without
/// what the older took out, then what the older added.
#[must_use]
pub fn merge_set(older: &[Value], base: &[Value], newer: &[Value]) -> Vec<Value> {
    let (was, before): (BTreeSet<ByValue<'_>>, BTreeSet<ByValue<'_>>) = (
        older.iter().map(ByValue).collect_set(),
        base.iter().map(ByValue).collect_set(),
    );
    let new = |v: &&Value| !before.contains(&ByValue(v));
    let kept = newer.iter().filter(|v| was.contains(&ByValue(v)) || new(v));
    let added = older.iter().filter(new);
    distinct(kept.chain(added)).into_iter().cloned().collect()
}

/// Whether `lww(a, b)` returns `a`.
fn lww_picks_a(a: &Timed<'_>, b: &Timed<'_>) -> bool {
    if a.time != b.time {
        return gt(&a.time, &b.time);
    }
    match (a.value, b.value) {
        (Some(x), Some(y)) => canonical_ge(x, y),
        // `undefined >= …` is false in JS.
        _ => false,
    }
}

/// `mergeText`: two versions of a text that both changed from `base`, merged line by line
/// ([`apply_change`]): what either wrote stays and what either took out is gone, also in lines
/// right beside each other; where both changed the same lines, the older's come first.
#[must_use]
pub fn merge_text(older: &str, base: &str, newer: &str) -> String {
    if older == newer || older == base {
        return newer.to_owned();
    }
    if newer == base {
        return older.to_owned();
    }
    let (lines, _) = apply_change(&lines_of(older), &lines_of(base), &lines_of(newer));
    lines.join("\n")
}

/// What typing `text` over `was` makes of `stored`, which has what was typed before and may have
/// more (another device's lines, not shown where it's typed); and in how many places both wrote
/// something else for the same lines. Only for text that's being typed: versions of a record
/// merge with [`merge_text`].
#[must_use]
pub fn merge_typed(stored: &str, was: &str, text: &str) -> (String, usize) {
    if stored == was || stored == text {
        return (text.to_owned(), 0);
    }
    let (out, clashes) = apply_change(&lines_of(stored), &lines_of(was), &lines_of(text));
    (out.join("\n"), clashes)
}

/// (An empty text has no lines, not an empty one: that would stay beside the other's.)
fn lines_of(text: &str) -> Vec<&str> {
    if text.is_empty() {
        Vec::new()
    } else {
        text.split('\n').collect()
    }
}

/// `mergeStamped`: two versions of a record or entry, value by value.
fn merge_stamped(
    a: &Obj,
    b: &Obj,
    strategies: Strategies,
    base: Option<&Obj>,
) -> Result<Obj, MergeError> {
    let (fa, fb) = (fields_of(a)?, fields_of(b)?);
    let mut fields = Obj::new();
    let mut times = Times::new();
    let names = fa.keys().chain(fb.keys().filter(|k| !fa.contains_key(*k)));
    let empty = Obj::new();
    for name in names {
        let (x, y) = (fa.get(name), fb.get(name));
        let strategy = strategy(strategies, name);
        if strategy == Strategy::Entries {
            let ea = x.map_or(Ok(&empty), object)?;
            let eb = y.map_or(Ok(&empty), object)?;
            let mut merged = Obj::new();
            for id in ea.keys().chain(eb.keys().filter(|k| !ea.contains_key(*k))) {
                let e = match (ea.get(id), eb.get(id)) {
                    (Some(x), Some(y)) => merge_stamped(object(x)?, object(y)?, NONE, None)?,
                    (Some(e), None) | (None, Some(e)) => normalize_stamped(object(e)?, NONE)?,
                    (None, None) => continue,
                };
                merged.insert(id.clone(), Value::Object(e));
            }
            js_order(&mut merged);
            fields.insert(name.clone(), Value::Object(merged));
            continue;
        }
        let tx = Timed {
            value: x,
            time: time_of(a, name),
        };
        let ty = Timed {
            value: y,
            time: time_of(b, name),
        };
        // A text missing from the synced base had its default, ''. A set missing from it is
        // unknown (a base kept by a version from before sets, `merge_base`): no base.
        let empty_text = Value::String(String::new());
        let was = match base.map(|b| (b, b.get("fields").and_then(|f| f.get(name)))) {
            None => Timed::default(),
            Some((_, None | Some(Value::Null))) => Timed {
                value: (strategy != Strategy::Set).then_some(&empty_text),
                time: String::new(),
            },
            Some((base, value)) => Timed {
                value,
                time: time_of(base, name),
            },
        };
        let won = if x.is_none() {
            Won::Side(ty)
        } else if y.is_none() {
            Won::Side(tx)
        } else {
            match strategy {
                Strategy::Text => text(&tx, &ty, &was),
                Strategy::Set => set(&tx, &ty, &was),
                Strategy::Max => Won::Side(max(&tx, &ty)),
                _ => Won::Side(lww(&tx, &ty)),
            }
        };
        let (value, time) = match won {
            Won::Side(Timed { value, time }) => (value.cloned(), time),
            Won::Both(value, time) => (Some(value), time),
        };
        if let Some(value) = value {
            fields.insert(name.clone(), value);
        }
        times.insert(name.clone(), time);
    }
    let t = if gt(t_of(a), t_of(b)) {
        t_of(a)
    } else {
        t_of(b)
    };
    Ok(stamp(fields, &times, t))
}

/// `mergeEntry`: two versions of an entry (a checklist line, an attachment), property by property.
///
/// # Errors
/// A malformed entry.
pub fn merge_entry(a: &Obj, b: &Obj) -> Result<Obj, MergeError> {
    merge_stamped(a, b, NONE, None)
}

/// `maxT`: the newest HLC timestamp in a payload.
///
/// # Errors
/// An unknown record type or a malformed `entries` field.
pub fn max_t(p: &Obj) -> Result<String, MergeError> {
    if is_whole(p) {
        return Ok(t_of(p).to_owned());
    }
    newest(p, strategies_of(type_of(p))?)
}

fn newest(s: &Obj, strategies: Strategies) -> Result<String, MergeError> {
    let mut max = t_of(s).to_owned();
    for time in ts_of(s)
        .into_iter()
        .flat_map(|ts| ts.values())
        .filter_map(Value::as_str)
    {
        if gt(time, &max) {
            max = time.to_owned();
        }
    }
    for (name, value) in fields_of(s)? {
        if is_entries(strategies, name) && truthy(Some(value)) {
            for e in object(value)?.values() {
                let m = newest(object(e)?, NONE)?;
                if gt(&m, &max) {
                    max = m;
                }
            }
        }
    }
    Ok(max)
}

/// `mergePayloads`: two versions of a record, field by field. Commutative, associative and
/// idempotent; `base` is the version both started from (for `text` and `set` fields).
///
/// # Errors
/// Different record types, an unknown one, or a malformed `entries` field.
pub fn merge_payloads(a: &Obj, b: &Obj, base: Option<&Obj>) -> Result<Obj, MergeError> {
    if type_of(a) != type_of(b) {
        return Err(MergeError::DifferentTypes);
    }
    if type_of(a) == "log" {
        let len = |p: &Obj| {
            p.get("entries")
                .and_then(Value::as_array)
                .map_or(0, Vec::len)
        };
        if len(a) != len(b) {
            return Ok(if len(a) > len(b) { a } else { b }.clone());
        }
    }
    let (va, vb) = (Value::Object(a.clone()), Value::Object(b.clone()));
    if is_whole(a) {
        return Ok(if canonical_ge(&va, &vb) { a } else { b }.clone());
    }
    let base = base.filter(|base| {
        type_of(base) == type_of(a) && base.get("fields").is_some_and(Value::is_object)
    });
    let mut merged = merge_stamped(a, b, strategies_of(type_of(a))?, base)?;
    if type_of(a) == "contact" {
        merged = verified_with_key(merged, a, b)?;
    }
    let (ta, tb) = (max_t(a)?, max_t(b)?);
    let top = if ta != tb {
        if gt(&ta, &tb) { a } else { b }
    } else if canonical_ge(&va, &vb) {
        a
    } else {
        b
    };
    normalize(&with_stamped(top, merged))
}

/// [`merge_payloads`] of what's `here` and a `backup`'s version of it.
///
/// A text or a set that two devices changed merges into one with the newer change's time, so the
/// backup of a device that hadn't heard of the other's change has another value of the same time.
/// Neither came after the other: what's in only one of them stays (zrVb0iBW).
///
/// # Errors
/// As [`merge_payloads`].
pub fn merge_restored(here: &Obj, backup: &Obj, base: Option<&Obj>) -> Result<Obj, MergeError> {
    let mut merged = merge_payloads(here, backup, base)?;
    if is_whole(here) {
        return Ok(merged);
    }
    let strategies = strategies_of(type_of(here))?;
    for (name, strategy) in strategies {
        let (Some(x), Some(y)) = (here.get("fields"), backup.get("fields")) else {
            break;
        };
        let (Some(x), Some(y)) = (x.get(name), y.get(name)) else {
            continue;
        };
        let (a, b) = (time_of(here, name), time_of(backup, name));
        if a != b || x == y {
            continue;
        }
        // The same order whichever of the two is here.
        let (first, second) = if canonical_ge(x, y) { (y, x) } else { (x, y) };
        let both = match (strategy, first, second) {
            (Strategy::Text, Value::String(first), Value::String(second)) => {
                let (f, s): (Vec<&str>, Vec<&str>) =
                    (first.split('\n').collect(), second.split('\n').collect());
                Value::String(merge_text(first, &common_lines(&f, &s).join("\n"), second))
            }
            (Strategy::Set, Value::Array(first), Value::Array(second)) => {
                let shared: Vec<Value> = first
                    .iter()
                    .filter(|v| second.contains(v))
                    .cloned()
                    .collect();
                Value::Array(merge_set(first, &shared, second))
            }
            _ => continue,
        };
        if let Some(Value::Object(fields)) = merged.get_mut("fields") {
            fields.insert((*name).to_owned(), both);
        }
    }
    Ok(merged)
}

/// `verifiedWithKey`: a contact's `verified` comes from the side whose key won.
fn verified_with_key(merged: Obj, a: &Obj, b: &Obj) -> Result<Obj, MergeError> {
    let (fa, fb, fm) = (fields_of(a)?, fields_of(b)?, fields_of(&merged)?);
    if strict_eq(fa.get("publicKey"), fb.get("publicKey")) {
        return Ok(merged);
    }
    let from = if strict_eq(fm.get("publicKey"), fa.get("publicKey")) {
        a
    } else {
        b
    };
    let mut fields = fm.clone();
    // `times[name] = …` in TS: for `__proto__` that's the prototype setter, so its time is lost.
    let mut times: Times = fields
        .keys()
        .filter(|name| name.as_str() != "__proto__")
        .map(|name| (name.clone(), time_of(&merged, name)))
        .collect();
    match fields_of(from)?.get("verified") {
        None => {
            fields.shift_remove("verified");
            times.shift_remove("verified");
        }
        Some(v) => {
            fields.insert("verified".to_owned(), v.clone());
            times.insert("verified".to_owned(), time_of(from, "verified"));
        }
    }
    Ok(stamp(fields, &times, t_of(&merged)))
}

/// `MOVES_ON`: a repeating task's values that move on to the next occurrence together.
const MOVES_ON: [&str; 4] = ["occurrence", "start", "deadline", "repeatEnd"];

/// `keepMovedOn`: after merging two versions of a repeating task, sets the values of the one that
/// had moved on further back, stamped newer (`clock`, called only then).
///
/// # Errors
/// A malformed payload.
#[expect(clippy::float_cmp, reason = "JS `===` on the occurrence counts")]
pub fn keep_moved_on<N: FnMut(&str) -> String>(
    merged: Obj,
    a: &Obj,
    b: &Obj,
    clock: impl FnOnce() -> N,
) -> Result<Obj, MergeError> {
    if type_of(&merged) != "item" || type_of(a) != "item" || type_of(b) != "item" {
        return Ok(merged);
    }
    let occurrence = |p: &Obj| -> Result<f64, MergeError> {
        Ok(fields_of(p)?
            .get("occurrence")
            .and_then(Value::as_f64)
            .unwrap_or(0.0))
    };
    let (ca, cb) = (occurrence(a)?, occurrence(b)?);
    if ca == cb {
        return Ok(merged);
    }
    let ahead = fields_of(if ca > cb { a } else { b })?;
    let fields = fields_of(&merged)?;
    let mut changes: Vec<(String, Option<Value>)> = MOVES_ON
        .iter()
        .filter_map(|name| {
            let v = ahead.get(*name)?;
            (!canonical_eq(Some(v), fields.get(*name)))
                .then(|| ((*name).to_owned(), Some(v.clone())))
        })
        .collect();
    // Only the rule's day of month comes back.
    if let (Some(Value::Object(ar)), Some(Value::Object(mr))) =
        (ahead.get("repeat"), fields.get("repeat"))
        && !strict_eq(ar.get("day"), mr.get("day"))
    {
        let rest = |r: &Obj| {
            let mut r = r.clone();
            r.shift_remove("day");
            canonical_json(&Value::Object(r))
        };
        if rest(ar) == rest(mr) {
            changes.push(("repeat".to_owned(), Some(Value::Object(ar.clone()))));
        }
    }
    if changes.is_empty() {
        return Ok(merged);
    }
    let mut next = clock();
    set_fields(&merged, &changes, &mut next)
}

/// `setStamped`.
fn set_stamped(
    s: &Obj,
    changes: &[(String, Option<Value>)],
    next: &mut dyn FnMut(&str) -> String,
    strategies: Strategies,
) -> Result<Obj, MergeError> {
    // TS takes an object: a name once, the last value, in the place of the first.
    let unique: IndexMap<&String, &Option<Value>> = changes.iter().map(|(n, v)| (n, v)).collect();
    let mut fields = fields_of(s)?.clone();
    let mut changed = Times::new();
    // TS reads `fields[name]`: without an own `__proto__`, that's `Object.prototype`, as JSON `{}`.
    let prototype = Value::Object(Map::new());
    for (name, value) in unique {
        let current = fields
            .get(name)
            .or_else(|| (name == "__proto__").then_some(&prototype));
        if canonical_eq(current, value.as_ref()) {
            continue;
        }
        if !is_entries(strategies, name) {
            let time = next(&time_of(s, name));
            changed.insert(name.clone(), time);
        }
        match value {
            None => {
                fields.shift_remove(name);
            }
            Some(v) => {
                fields.insert(name.clone(), v.clone());
            }
        }
    }
    let times: Times = fields
        .keys()
        .filter(|name| !is_entries(strategies, name))
        .map(|name| {
            let time = changed
                .get(name)
                .cloned()
                .unwrap_or_else(|| time_of(s, name));
            (name.clone(), time)
        })
        .collect();
    Ok(with_stamped(s, stamp(fields, &times, t_of(s))))
}

/// The times of a record's values by name, without the values; of entries, those of each by ID.
pub(crate) fn times_in(p: &Obj) -> Obj {
    times_of(p, strategies_of(type_of(p)).unwrap_or(NONE))
}

fn times_of(s: &Obj, strategies: Strategies) -> Obj {
    let fields = s.get("fields").and_then(Value::as_object);
    fields
        .into_iter()
        .flatten()
        .map(|(name, value)| {
            let times = match value.as_object().filter(|_| is_entries(strategies, name)) {
                Some(entries) => Value::Object(
                    entries
                        .iter()
                        .filter_map(|(id, e)| {
                            Some((id.clone(), Value::Object(times_of(e.as_object()?, NONE))))
                        })
                        .collect(),
                ),
                None => Value::String(time_of(s, name)),
            };
            (name.clone(), times)
        })
        .collect()
}

/// What [`set_over`] leaves to the merge: who made it, which nobody edits (its time says when,
/// `take_back_copy`), and the IDs it had, where the later version knows of more.
const NOT_SET_OVER: [&str; 2] = ["createdBy", "formerIds"];

/// A record over a version of it whose values had the times `known` ([`times_in`]): its values that
/// are older than those win over them, just so, what was set later than that version still wins. A
/// value only that version had is set to what a missing one reads as. (An entry only it had stays.)
///
/// # Errors
/// An unknown record type, a payload without fields or a time that isn't one.
pub(crate) fn set_over(p: &Obj, known: &Obj, device: &str) -> Result<Obj, MergeError> {
    let kind = type_of(p);
    let over = over(p, known, strategies_of(kind)?, kind, device)?;
    normalize(&with_stamped(p, over))
}

/// [`set_over`]'s stamped form, of a record or an entry (`kind` as in `field_defaults`).
fn over(
    s: &Obj,
    known: &Obj,
    strategies: Strategies,
    kind: &str,
    device: &str,
) -> Result<Obj, MergeError> {
    let mut fields = fields_of(s)?.clone();
    for (name, default) in field_defaults(kind).unwrap_or_default() {
        let only_there = known.contains_key(&name) && !fields.contains_key(&name);
        if only_there && !is_entries(strategies, &name) && !NOT_SET_OVER.contains(&name.as_str()) {
            fields.insert(name, default);
        }
    }
    let mut times = Times::new();
    for (name, value) in &mut fields {
        if is_entries(strategies, name) {
            for (id, e) in value.as_object_mut().into_iter().flatten() {
                let known = known.get(name).and_then(|of| of.get(id.as_str()));
                if let (Some(entry), Some(Value::Object(known))) = (e.as_object(), known) {
                    let set = over(entry, known, NONE, name, device)?;
                    *e = Value::Object(with_stamped(entry, set));
                }
            }
            continue;
        }
        let mine = time_of(s, name);
        let theirs = known.get(name).and_then(Value::as_str).unwrap_or("");
        let time = if gt(theirs, &mine) && !NOT_SET_OVER.contains(&name.as_str()) {
            just_after(theirs, device).map_err(|_| MergeError::Malformed("not a time"))?
        } else {
            mine
        };
        times.insert(name.clone(), time);
    }
    Ok(stamp(fields, &times, t_of(s)))
}

/// Which times [`set_over`] changed (`now`, of `was`): by name, the new one and the one before,
/// '' for a value that wasn't there; of entries, those of each by ID. For [`times_back`].
pub(crate) fn times_changed(was: &Obj, now: &Obj) -> Obj {
    changed_times(&times_in(was), &times_in(now))
}

fn changed_times(was: &Obj, now: &Obj) -> Obj {
    let mut out = Obj::new();
    for (name, time) in now {
        let before = was.get(name);
        let changed = match time {
            Value::Object(of) => {
                let none = Obj::new();
                let before = before.and_then(Value::as_object).unwrap_or(&none);
                Value::Object(changed_times(before, of))
            }
            _ if before == Some(time) => continue,
            _ => json!([time, before.and_then(Value::as_str).unwrap_or("")]),
        };
        if changed.as_object().is_none_or(|of| !of.is_empty()) {
            out.insert(name.clone(), changed);
        }
    }
    out
}

/// A record as it was before [`set_over`], with what was set in it since: a value that still has
/// the time from there gets its own back (`changed`, from [`times_changed`]).
///
/// # Errors
/// An unknown record type or a payload without fields.
pub(crate) fn times_back(p: &Obj, changed: &Obj) -> Result<Obj, MergeError> {
    let back = back(p, changed, strategies_of(type_of(p))?)?;
    normalize(&with_stamped(p, back))
}

fn back(s: &Obj, changed: &Obj, strategies: Strategies) -> Result<Obj, MergeError> {
    let mut fields = Obj::new();
    let mut times = Times::new();
    for (name, value) in fields_of(s)? {
        let mut value = value.clone();
        if is_entries(strategies, name) {
            for (id, e) in value.as_object_mut().into_iter().flatten() {
                let changed = changed.get(name).and_then(|of| of.get(id.as_str()));
                if let (Some(entry), Some(Value::Object(changed))) = (e.as_object(), changed) {
                    *e = Value::Object(with_stamped(entry, back(entry, changed, NONE)?));
                }
            }
        } else {
            let mut time = time_of(s, name);
            let of = |i: usize| changed.get(name)?.get(i)?.as_str();
            if of(0) == Some(time.as_str()) {
                match of(1) {
                    Some("") => continue,
                    Some(was) => was.clone_into(&mut time),
                    None => {}
                }
            }
            times.insert(name.clone(), time);
        }
        fields.insert(name.clone(), value);
    }
    Ok(stamp(fields, &times, t_of(s)))
}

/// `setFields`: sets values of a record with fresh times from `next` (given the value's previous
/// time, '' if none); unchanged values are skipped, `None` removes one.
///
/// # Errors
/// An unknown record type or a payload without fields.
pub fn set_fields(
    p: &Obj,
    changes: &[(String, Option<Value>)],
    next: &mut dyn FnMut(&str) -> String,
) -> Result<Obj, MergeError> {
    set_stamped(p, changes, next, strategies_of(type_of(p))?)
}

/// `setEntry`: [`set_fields`] for an entry.
///
/// # Errors
/// An entry without fields.
pub fn set_entry(
    e: &Obj,
    changes: &[(String, Option<Value>)],
    next: &mut dyn FnMut(&str) -> String,
) -> Result<Obj, MergeError> {
    set_stamped(e, changes, next, NONE)
}

/// `mergeBase`: what a record keeps of its last synced version (its `text` and `set` fields, `t` the
/// newest time in it). A `set` field it doesn't have is kept as empty, so that one missing from a
/// base says the base is from before sets. Of the fields' times it keeps theirs and the
/// `deletedAt`'s, unless it's `t`: which version of a text is older than the base
/// (`only_changed`), and whether the record was trashed or restored since
/// (`deleted_at_set_here`).
///
/// # Errors
/// An unknown record type or a malformed `entries` field.
pub fn merge_base(p: &Obj) -> Result<Obj, MergeError> {
    if is_whole(p) {
        return Ok(p.clone());
    }
    let strategies = strategies_of(type_of(p))?;
    let mut fields: Obj = fields_of(p)?
        .iter()
        .filter(|(k, _)| matches!(strategy(strategies, k), Strategy::Text | Strategy::Set))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    for (name, _) in strategies.iter().filter(|(_, s)| *s == Strategy::Set) {
        let set = fields.entry(*name).or_insert(Value::Null);
        if set.is_null() {
            *set = Value::Array(Vec::new());
        }
    }
    let newest = max_t(p)?;
    let kept = fields.keys().map(String::as_str).chain(["deletedAt"]);
    let ts: Obj = kept
        .map(|name| (name.to_owned(), time_of(p, name)))
        .filter(|(_, time)| !time.is_empty() && *time != newest)
        .map(|(name, time)| (name, Value::String(time)))
        .collect();
    let mut out = p.clone();
    out.shift_remove("ts");
    if !ts.is_empty() {
        out.insert("ts".to_owned(), Value::Object(ts));
    }
    out.insert("t".to_owned(), Value::String(newest));
    out.insert("fields".to_owned(), Value::Object(fields));
    Ok(out)
}

/// `payloadsEqual`.
#[must_use]
pub fn payloads_equal(a: &Obj, b: &Obj) -> bool {
    canonical_json(&Value::Object(a.clone())) == canonical_json(&Value::Object(b.clone()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const T1: &str = "0000000rs000aa";
    const T2: &str = "0000000rt000aa";
    const T3: &str = "0000000ru000bb";

    fn obj(v: &Value) -> Obj {
        v.as_object().cloned().unwrap()
    }

    #[test]
    fn set_over_wins_over_the_version_known_and_loses_to_later_changes() {
        let file = |t: &str, deleted: Value| json!({ "f": { "t": t, "fields": { "name": "a", "deletedAt": deleted } } });
        let backup = obj(&json!({
            "type": "item", "schema": 4, "t": T1,
            "fields": { "title": "old", "priority": 1, "attachments": file(T1, Value::Null) },
        }));
        let deleted = obj(&json!({
            "type": "item", "schema": 4, "t": T1, "ts": { "title": T2, "deletedAt": T2 },
            "fields": {
                "title": "secret", "priority": 1, "deletedAt": "x",
                "completedAt": "x", "createdBy": "me", "formerIds": ["a"],
                "attachments": file(T2, json!("x")),
            },
        }));
        let known = times_in(&deleted);
        assert!(!Value::Object(known.clone()).to_string().contains("secret"));
        let back = set_over(&backup, &known, "cc").unwrap();
        let merged = merge_payloads(&back, &deleted, None).unwrap();
        assert_eq!(merged["fields"]["title"], json!("old"));
        assert_eq!(merged["fields"]["deletedAt"], Value::Null);
        assert_eq!(
            merged["fields"]["attachments"]["f"]["fields"]["deletedAt"],
            Value::Null
        );
        assert_eq!(merged["fields"]["completedAt"], Value::Null);
        assert_eq!(merged["fields"]["createdBy"], json!("me"));
        assert_eq!(merged["fields"]["formerIds"], json!(["a"]));
        // What hadn't changed keeps its time.
        assert_eq!(time_of(&back, "priority"), T1);
        // Another device's change of the title, which wasn't known here
        let mut theirs = deleted.clone();
        theirs["ts"]["title"] = json!(T3);
        theirs["fields"]["title"] = json!("theirs");
        let merged = merge_payloads(&back, &theirs, None).unwrap();
        assert_eq!(merged["fields"]["title"], json!("theirs"));
        assert_eq!(merged["fields"]["deletedAt"], Value::Null);
    }

    #[test]
    fn times_back_undoes_set_over_apart_from_what_was_set_since() {
        let line = |t: &str, text: &str| json!({ "l": { "t": t, "fields": { "text": text } } });
        let backup = obj(&json!({
            "type": "item", "schema": 4, "t": T1,
            "fields": { "title": "old", "body": "x", "checklist": line(T1, "a") },
        }));
        let deleted = obj(&json!({
            "type": "item", "schema": 4, "t": T2,
            "fields": { "title": "new", "body": "y", "priority": 2, "checklist": line(T2, "b") },
        }));
        let over = set_over(&backup, &times_in(&deleted), "cc").unwrap();
        assert_eq!(over["fields"]["priority"], json!(0));
        let changed = times_changed(&backup, &over);
        assert_eq!(
            times_back(&over, &changed).unwrap(),
            normalize(&backup).unwrap()
        );
        let edited = set_fields(&over, &[("body".to_owned(), Some(json!("z")))], &mut |_| {
            T3.to_owned()
        })
        .unwrap();
        let back = times_back(&edited, &changed).unwrap();
        assert_eq!(time_of(&back, "title"), T1);
        assert_eq!(
            (time_of(&back, "body"), &back["fields"]["body"]),
            (T3.to_owned(), &json!("z"))
        );
    }
}
