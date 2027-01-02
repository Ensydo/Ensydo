//! Both apps' meta values as one set, for a second move (`again.rs`): what waits to be done on
//! either side stays to be done, positions go back to where neither has missed anything.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::js::canonical_json;
use ensydo_kernel::sync::engine::meta as kept;
use serde_json::{Map, Value};

use super::NOT_COPIED;
use crate::{Result, failed};

/// Meta values by their key, opened.
pub(super) type Metas = BTreeMap<String, String>;

/// Text typed in the old app that no record has yet (the shell's, `Mover.TYPED`).
const TYPED: &str = "typedEdits";

/// The values that are lists: each entry counts by itself, and one the last move took already
/// is the native app's to keep or to have done.
pub(super) const LISTS: [&str; 19] = [
    kept::PURGES,
    kept::SPACE_DELETES,
    kept::FORGETS,
    kept::RESCUED,
    kept::MOVE_BASES,
    kept::MOVES_TO_CHECK,
    kept::MADE_TWICE,
    kept::FOLLOWING,
    kept::CARRIED_TEXTS,
    kept::CUT_MOVES,
    kept::TAKEN_BACK,
    kept::OWED_MARKS,
    kept::FILES_TO_CHECK,
    kept::BROUGHT,
    kept::REVIVING,
    kept::PURGE_LOG,
    kept::SPACE_DELETE_LOG,
    kept::SPACES,
    TYPED,
];

/// Marks of what was done once for the records then stored: it's done again unless both sides
/// had it done.
const DONE_ONCE: [&str; 5] = [
    kept::LOCAL_FORMAT,
    kept::TRASH_MARKS,
    kept::KEYED_IDS,
    kept::UNKNOWN_CLEARED,
    "keysSentAgain:v2",
];

/// Marks that count if either side has them.
const EITHER: [&str; 3] = [
    kept::PULLED,
    kept::FORGET_TOMBSTONES,
    kept::FILES_AFTER_RESTART,
];

/// What is made, asked for or sent again: it says what the server has or the records were.
const AGAIN: [&str; 3] = [kept::SHARES, kept::REMINDERS_UPLOADED, "keptScreens"];

/// A list value's entries; none for a value never set.
pub(super) fn entries(key: &str, value: Option<&String>) -> Result<Vec<Value>> {
    match value.filter(|v| !v.is_empty()) {
        None => Ok(Vec::new()),
        // (Never the parser's message: it may quote the value.)
        Some(v) => serde_json::from_str(v).map_err(|_| failed(format!("{key} isn't a list"))),
    }
}

/// Where a list's position starts again: everywhere, or for these.
#[derive(Default)]
pub(super) struct Restart {
    /// A record was left out, and nothing says of which list.
    pub all: bool,
    /// Lists with a record left out.
    pub spaces: BTreeSet<String>,
}

/// Both sides' values joined. `taken` says whether the last move took this entry of the list
/// `key`; `rescued` is what joining the records kept apart.
///
/// # Errors
/// A value that holds work doesn't read, or there's more to keep apart than the app keeps.
pub(super) fn join_metas(
    native: &Metas,
    old: &Metas,
    taken: impl Fn(&str, &Value) -> Result<bool>,
    restart: &Restart,
    rescued: &[Value],
) -> Result<Metas> {
    let own = |m: &Metas| -> Metas {
        let kept = m
            .iter()
            .filter(|(k, v)| !NOT_COPIED.contains(&k.as_str()) && !v.is_empty());
        kept.map(|(k, v)| (k.clone(), v.clone())).collect()
    };
    let (native, old) = (&own(native), &own(old));
    // The native app's, and what only the old one has.
    let mut out = old.clone();
    out.extend(native.clone());

    for key in LISTS {
        let mut list = entries(key, native.get(key))?;
        for entry in entries(key, old.get(key))? {
            if !taken(key, &entry)? {
                add(key, &mut list, entry);
            }
        }
        if key == kept::RESCUED {
            for entry in rescued {
                add(key, &mut list, entry.clone());
            }
        }
        set_list(&mut out, key, list);
    }
    for key in DONE_ONCE {
        if native.get(key) != old.get(key) {
            out.remove(key);
        }
    }
    for key in EITHER {
        if [native, old]
            .iter()
            .any(|m| m.get(key).is_some_and(|v| v == "1"))
        {
            out.insert(key.to_owned(), "1".to_owned());
        }
    }
    for key in AGAIN {
        out.remove(key);
    }
    later(&mut out, native, old);
    moves(&mut out, native, old)?;
    cursors(&mut out, native, old, restart)?;
    if !same_epoch(native, old) {
        // Neither server's: the engine starts over with whichever it meets, and sends all again.
        out.insert(kept::EPOCH.to_owned(), "joined".to_owned());
    }
    Ok(out)
}

/// Takes the deletions of these `records` and `lists` out of what waits to be sent. A move's of the
/// version it copied stays: what changed since goes to its copy.
pub(super) fn take_back(
    out: &mut Metas,
    records: &BTreeSet<String>,
    lists: &BTreeSet<String>,
) -> Result<()> {
    let id = |e: &Value| e.get("id").and_then(Value::as_str).map(str::to_owned);
    let (mut purges, mut dropped) = (Vec::new(), BTreeSet::new());
    for e in entries(kept::PURGES, out.get(kept::PURGES))? {
        match id(&e).filter(|id| records.contains(id)) {
            Some(id) if e.get("base_seq").is_none_or(Value::is_null) => {
                dropped.insert(id);
            }
            _ => purges.push(e),
        }
    }
    set_list(out, kept::PURGES, purges);
    let mut bases = entries(kept::MOVE_BASES, out.get(kept::MOVE_BASES))?;
    bases.retain(|e| id(e).is_none_or(|id| !dropped.contains(&id)));
    set_list(out, kept::MOVE_BASES, bases);
    let mut deletes = entries(kept::SPACE_DELETES, out.get(kept::SPACE_DELETES))?;
    deletes.retain(|e| e.as_str().is_none_or(|id| !lists.contains(id)));
    set_list(out, kept::SPACE_DELETES, deletes);
    Ok(())
}

/// Whether both sides counted on the same server data: one that never synced is no other.
pub(super) fn same_epoch(native: &Metas, old: &Metas) -> bool {
    let epoch = |m: &Metas| m.get(kept::EPOCH).filter(|v| !v.is_empty()).cloned();
    match (epoch(native), epoch(old)) {
        (Some(n), Some(o)) => n == o,
        _ => true,
    }
}

fn set_list(out: &mut Metas, key: &str, list: Vec<Value>) {
    if list.is_empty() {
        out.remove(key);
    } else {
        out.insert(key.to_owned(), Value::Array(list).to_string());
    }
}

/// What makes two entries of the list `key` the same one.
fn same_as(key: &str, e: &Value) -> String {
    let part = |k: &str| canonical_json(e.get(k).unwrap_or(&Value::Null));
    match key {
        kept::PURGES | kept::PURGE_LOG | kept::SPACE_DELETE_LOG | kept::SPACES => part("id"),
        kept::FORGETS => format!("{}{}", part("space_id"), part("id")),
        kept::MOVE_BASES => format!("{}{}", part("spaceId"), part("id")),
        kept::BROUGHT => part("from"),
        // When it was kept and what the move made don't make it another one.
        kept::RESCUED => {
            let mut e = e.clone();
            if let Some(e) = e.as_object_mut() {
                e.shift_remove("at");
                e.shift_remove("copies");
            }
            canonical_json(&e)
        }
        _ => canonical_json(e),
    }
}

/// Adds the old app's `entry` to `list`, into the one that's the same thing if there is one.
fn add(key: &str, list: &mut Vec<Value>, entry: Value) {
    let id = same_as(key, &entry);
    let Some(there) = list.iter_mut().find(|e| same_as(key, e) == id) else {
        list.push(entry);
        return;
    };
    let num = |e: &Value, k: &str| e.get(k).and_then(Value::as_f64).unwrap_or_default();
    match key {
        kept::MOVE_BASES if num(&entry, "seq") > num(there, "seq") => *there = entry,
        kept::PURGE_LOG | kept::SPACE_DELETE_LOG if num(&entry, "at") > num(there, "at") => {
            *there = entry;
        }
        kept::PURGES => {
            union(there, &entry, "copies");
            union(there, &entry, "joined");
        }
        kept::RESCUED => union(there, &entry, "copies"),
        kept::BROUGHT => union(there, &entry, "ids"),
        _ => {}
    }
}

/// `into[name]` with what only `from[name]` has.
fn union(into: &mut Value, from: &Value, name: &str) {
    let Some(more) = from.get(name).and_then(Value::as_array) else {
        return;
    };
    let Some(into) = into.as_object_mut() else {
        return;
    };
    let list = into.entry(name).or_insert_with(|| Value::Array(Vec::new()));
    if let Some(list) = list.as_array_mut() {
        for v in more {
            if !list.contains(v) {
                list.push(v.clone());
            }
        }
    }
}

/// The later clock and identity step.
fn later(out: &mut Metas, native: &Metas, old: &Metas) {
    // Times compare as text (`hlc.ts`).
    if let Some(clock) = native.get(kept::CLOCK).max(old.get(kept::CLOCK)) {
        out.insert(kept::CLOCK.to_owned(), clock.clone());
    }
    let step = |m: &Metas| m.get(kept::IDENTITY).and_then(|v| v.parse::<u32>().ok());
    if let Some(step) = step(native).max(step(old)) {
        out.insert(kept::IDENTITY.to_owned(), step.to_string());
    }
}

/// Where a backup's or a local profile's lists went, by whose they were.
fn moves(out: &mut Metas, native: &Metas, old: &Metas) -> Result<()> {
    let read = |m: &Metas| object(kept::MOVES, m);
    let (mut all, more) = (read(native)?, read(old)?);
    for (from, ids) in more {
        match (all.get_mut(&from).and_then(Value::as_object_mut), &ids) {
            (Some(there), Value::Object(ids)) => {
                for (id, to) in ids {
                    there.entry(id.clone()).or_insert_with(|| to.clone());
                }
            }
            _ => {
                all.entry(from).or_insert(ids);
            }
        }
    }
    if !all.is_empty() {
        out.insert(kept::MOVES.to_owned(), Value::Object(all).to_string());
    }
    Ok(())
}

/// How far each list is pulled: as far as both sides are, or from its start where one never
/// pulled it or a record of it was left out. Each stays named: only a list with a position is
/// noticed as gone (`pull.rs`).
fn cursors(out: &mut Metas, native: &Metas, old: &Metas, restart: &Restart) -> Result<()> {
    let (n, o) = (object(kept::CURSORS, native)?, object(kept::CURSORS, old)?);
    let at = |m: &Map<String, Value>, id: &str| m.get(id).and_then(Value::as_u64).unwrap_or(0);
    let ids: BTreeSet<&String> = n.keys().chain(o.keys()).collect();
    let joined: Map<String, Value> = ids
        .into_iter()
        .map(|id| {
            let again = restart.all || restart.spaces.contains(id);
            let to = if again { 0 } else { at(&n, id).min(at(&o, id)) };
            (id.clone(), to.into())
        })
        .collect();
    if !joined.is_empty() {
        out.insert(kept::CURSORS.to_owned(), Value::Object(joined).to_string());
    }
    Ok(())
}

pub(super) fn object(key: &str, m: &Metas) -> Result<Map<String, Value>> {
    match m.get(key).filter(|v| !v.is_empty()) {
        None => Ok(Map::new()),
        Some(v) => serde_json::from_str(v).map_err(|_| failed(format!("{key} isn't an object"))),
    }
}
