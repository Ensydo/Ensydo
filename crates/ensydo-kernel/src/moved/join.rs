//! Two devices moved the same task to the same list before hearing of each other's move: the two
//! copies become one (BN754RI5). The device whose copy isn't on the server yet when it hears of the
//! other one joins its own into that, and drops its own.

use super::{
    LocalRecord, Obj, RecordRef, SpaceRole, StorageAdapter, SyncEngine, Transport, attachments_of,
    brought_at, former_ids, merge_into_moved, oldest, ref_of,
};
use crate::diff3::common_lines;
use crate::js::cmp_utf16;
use crate::merge::{MergeError, max_t, set_fields, time_of};
use crate::repo::items::MAX_FORMER_IDS;
use crate::repo::{fail, fields_of, str_field, truthy, type_of};
use crate::sorted::CollectSorted as _;
use crate::sync::engine::EngineError;
use crate::sync::shell::Shell;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

/// The copies of a task in a list by whether they're only here, then by ID: the first one stays.
type Copies<'r> = BTreeMap<(bool, &'r str), &'r LocalRecord>;

/// The ID a move copied this task from, for one that isn't in the trash.
fn moved_from(p: &Obj) -> Option<&str> {
    if type_of(p) != "item" || truthy(fields_of(p).get("deletedAt")) {
        return None;
    }
    fields_of(p).get("formerIds")?.as_array()?.last()?.as_str()
}

/// Whether the times of its values say when they were written. An app from before iTyjV347 stamped
/// them all anew when it moved a task: which of two such values is the user's can't be told.
fn has_own_times(p: &Obj) -> bool {
    oldest(p) != time_of(p, "formerIds")
}

/// What `stays` is once it has taken over what `goes`, the other copy of the same task (or of the
/// same comment), has.
///
/// The newer value wins, as in any merge. A description keeps the lines of both: which version of
/// it both came from isn't known, and a wrong guess would delete lines. Where the task is in the
/// list and whose it is (which [`merge_into_moved`] leaves alone) comes from the copy where the
/// user set it; the move's own values, as old as its `formerIds`, only stand where neither has one.
/// `top_level`: it doesn't stay under its parent.
fn joined(
    stays: &Obj,
    goes: &Obj,
    goes_id: &str,
    top_level: impl Fn(&str) -> bool,
) -> Result<Obj, MergeError> {
    let body = |p: &Obj| str_field(fields_of(p), "body").unwrap_or("").to_owned();
    let (a, b) = (body(stays), body(goes));
    let (a, b): (Vec<&str>, Vec<&str>) = (a.split('\n').collect(), b.split('\n').collect());
    let mut both = Obj::new();
    both.insert("type".into(), json!(type_of(goes)));
    // Nothing counts as changed since a synced version: only what's newer than here.
    both.insert("t".into(), json!("\u{ffff}"));
    both.insert(
        "fields".into(),
        json!({ "body": common_lines(&a, &b).join("\n") }),
    );
    let mut no_clock = |previous: &str| previous.to_owned();
    let merged =
        merge_into_moved(stays, goes, Some(&both), &mut no_clock)?.unwrap_or_else(|| stays.clone());
    if type_of(stays) != "item" {
        return Ok(merged);
    }
    let mut changes: Vec<(String, Option<Value>)> = Vec::new();
    let set_here = |p: &Obj, name: &str| {
        let t = time_of(p, name);
        !t.is_empty() && t != time_of(p, "formerIds")
    };
    for name in ["section", "parent", "order", "assignee", "assignedBy"] {
        let newer = cmp_utf16(&time_of(goes, name), &time_of(stays, name)).is_gt();
        if set_here(goes, name) && (newer || !set_here(stays, name)) {
            let value = fields_of(goes).get(name).cloned().unwrap_or(Value::Null);
            changes.push((name.to_owned(), Some(value)));
        }
    }
    let parent = changes
        .iter()
        .find(|(name, _)| name == "parent")
        .map_or(fields_of(stays).get("parent"), |(_, v)| v.as_ref())
        .and_then(Value::as_str)
        .map(str::to_owned);
    if parent.is_some_and(|p| top_level(&p)) {
        changes.retain(|(name, _)| name != "parent");
        changes.push(("parent".to_owned(), Some(Value::Null)));
    }
    // First, not last: the last one is what a third copy is told by.
    let mut former = vec![json!(goes_id)];
    if let Some(Value::Array(had)) = fields_of(&merged).get("formerIds") {
        former.extend(had.iter().filter(|id| *id != goes_id).cloned());
    }
    changes.push(("formerIds".to_owned(), Some(Value::Array(former))));
    let written = time_of(goes, "formerIds");
    let at = brought_at(&written, &max_t(&merged)?);
    set_fields(&merged, &changes, &mut |previous| {
        at.clone().unwrap_or_else(|| previous.to_owned())
    })
}

/// The comments two copies of a task both brought along (`stays`' and `goes`' one): of the same
/// author and time, written at the same moment (its HLC time comes along with a move). Not where
/// one of the two has several such: those all follow.
fn shared_comments<'r>(
    stays: &str,
    goes: &str,
    all: &'r [LocalRecord],
) -> Vec<(&'r LocalRecord, &'r LocalRecord)> {
    let mut found: BTreeMap<String, [Vec<&LocalRecord>; 2]> = BTreeMap::new();
    for r in all {
        let side = match ref_of(r) {
            Some(id) if id == stays => 0,
            Some(id) if id == goes => 1,
            _ => continue,
        };
        let Some(p) = r.payload.as_ref().filter(|p| type_of(p) == "comment") else {
            continue;
        };
        let f = fields_of(p);
        let key = json!([f.get("author"), f.get("createdAt"), time_of(p, "createdAt")]);
        if let Some(on) = found.entry(key.to_string()).or_default().get_mut(side) {
            on.push(r);
        }
    }
    found
        .values()
        .filter_map(|[a, b]| match (a.as_slice(), b.as_slice()) {
            ([a], [b]) => Some((*a, *b)),
            _ => None,
        })
        .collect()
}

/// Which task is under which, as the joins so far have left it.
struct Tree {
    parents: BTreeMap<String, String>,
    /// What the copies that went were joined into
    into: BTreeMap<String, String>,
}

impl Tree {
    fn new(all: &[LocalRecord]) -> Self {
        let parents = all
            .iter()
            .filter(|r| r.payload.as_ref().is_some_and(|p| type_of(p) == "item"))
            .filter_map(|r| Some((r.id.clone(), ref_of(r)?.to_owned())))
            .collect_map();
        Self {
            parents,
            into: BTreeMap::new(),
        }
    }

    /// Whether `parent` is one of the two copies `a` and `b`, or somewhere under them.
    fn under(&self, parent: &str, a: &str, b: &str) -> bool {
        let mut seen: BTreeSet<&str> = BTreeSet::new();
        let mut cur = Some(parent);
        while let Some(id) = cur {
            let id = self.into.get(id).map_or(id, String::as_str);
            if id == a || id == b {
                return true;
            }
            cur = seen
                .insert(id)
                .then(|| self.parents.get(id).map(String::as_str))
                .flatten();
        }
        false
    }

    fn joined(&mut self, stays: &str, goes: &str, parent: Option<&str>) {
        self.into.insert(goes.to_owned(), stays.to_owned());
        match parent {
            Some(parent) => self.parents.insert(stays.to_owned(), parent.to_owned()),
            None => self.parents.remove(stays),
        };
    }
}

/// Joins `goes` into `stays`, two copies of a task. Whether it did.
async fn join<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    stays: &LocalRecord,
    goes: &LocalRecord,
    all: &[LocalRecord],
    tree: &mut Tree,
    pulled: Option<u64>,
) -> crate::repo::Result<bool> {
    // Room for all their former IDs, or what comes late under one of them finds nothing.
    if former_ids(stays).count() + former_ids(goes).count() >= MAX_FORMER_IDS {
        return Ok(false);
    }
    let mut pairs = vec![(stays, goes)];
    pairs.extend(shared_comments(&stays.id, &goes.id, all));
    let mut going: BTreeMap<&str, (&str, &Obj)> = BTreeMap::new();
    let mut refs: Vec<RecordRef> = Vec::new();
    for (s, g) in &pairs {
        let (Some(_), Some(p)) = (&s.payload, &g.payload) else {
            return Ok(false);
        };
        // (Its files belong to it on the server, which deletes them with it.)
        if g.seq != 0 || !attachments_of(p).is_empty() {
            return Ok(false);
        }
        going.insert(&s.id, (&g.id, p));
        refs.push(RecordRef {
            space_id: s.space_id.clone(),
            id: s.id.clone(),
            key_id: engine
                .current_key_id(&s.space_id)
                .await?
                .unwrap_or_else(|| s.key_id.clone()),
        });
    }
    let under_itself = |parent: &str| tree.under(parent, &stays.id, &goes.id);
    let was = goes.payload.as_ref().and_then(moved_from);
    engine
        .write_many(
            &refs,
            |cur, r| {
                let (Some(cur), Some((id, p))) = (cur, going.get(r.id.as_str())) else {
                    return Err(fail(format!("No record {}", r.id)));
                };
                if r.id == stays.id && moved_from(cur) != was {
                    return Err(fail(format!("{} was changed meanwhile", r.id)));
                }
                let next = joined(cur, p, id, under_itself)?;
                engine.hlc_receive(&max_t(&next)?)?;
                Ok(next)
            },
            false,
        )
        .await?;
    // Its other comments and its subtasks follow it, as after any move: noted before it goes.
    engine.look_at_moves(std::slice::from_ref(&goes.id)).await?;
    let gone: Vec<(&LocalRecord, &str)> = pairs.iter().map(|(s, g)| (*g, s.id.as_str())).collect();
    engine.drop_joined(&gone, pulled).await?;
    let now = engine.storage.get(&stays.id).await?;
    tree.joined(&stays.id, &goes.id, now.as_ref().and_then(ref_of));
    Ok(true)
}

/// Joins a copy a move here made (of one of `ids`, or of any) into another one of the same
/// task in the same list, neither in the trash nor moved again since; copies in different lists
/// stay, and so do those in a list this user can't write to. Returns the IDs that went.
///
/// Only a copy that never got to the server goes, and only after a pull has shown that: no other
/// device ever saw the task twice, so none can have deleted the one that stays as one too many.
/// Reads only what moves here just made, unless one of those is a copy of `ids`.
pub(super) async fn join_copies<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    ids: Option<&[String]>,
) -> crate::repo::Result<Vec<String>> {
    let mut gone: Vec<String> = Vec::new();
    let made: Vec<String> = engine.made_here().await?.into_iter().collect();
    if made.is_empty() {
        return Ok(gone);
    }
    // Before that: one sent from now on comes after these.
    let cursors = engine.cursors().await?;
    let records = engine.storage.get_many(&made).await?;
    let new = records.iter().flatten().filter(|r| r.seq == 0);
    let waiting: BTreeSet<&str> = new.clone().map(|r| r.id.as_str()).collect_set();
    engine.forget_made(&made, &waiting).await?;
    // Only here still, by ID: what each is a copy of.
    let ours: BTreeMap<&str, &str> = new
        .filter_map(|r| Some((r.id.as_str(), moved_from(r.payload.as_ref()?)?)))
        .filter(|(_, from)| ids.is_none_or(|ids| ids.iter().any(|id| id == from)))
        .collect_map();
    if ours.is_empty() {
        return Ok(gone);
    }
    let from: BTreeSet<&str> = ours.values().copied().collect_set();
    let all = engine.storage.all().await?;
    let mut copies: BTreeMap<(&str, &str), Copies<'_>> = BTreeMap::new();
    for r in &all {
        if let Some(p) = &r.payload
            && let Some(id) = moved_from(p).filter(|id| from.contains(*id))
            && has_own_times(p)
        {
            copies
                .entry((id, &r.space_id))
                .or_default()
                .insert((r.seq == 0, &r.id), r);
        }
    }
    let viewed: Vec<String> = engine
        .spaces()
        .await?
        .into_iter()
        .filter(|s| s.role == SpaceRole::Viewer)
        .map(|s| s.id)
        .collect();
    let mut tree = Tree::new(&all);
    for ((_, space), copies) in &copies {
        let pulled = cursors.get(*space).and_then(Value::as_u64);
        let mut copies = copies.values();
        let Some(stays) = copies.next() else {
            continue;
        };
        if viewed.iter().any(|v| v == space) {
            continue;
        }
        for goes in copies.filter(|r| r.seq == 0 && ours.contains_key(r.id.as_str())) {
            match join(engine, stays, goes, &all, &mut tree, pulled).await {
                Ok(true) => gone.push(goes.id.clone()),
                Ok(false) => {}
                Err(EngineError::RecordTooLarge { .. }) => engine.shell.warn(&format!(
                    "{} and {} are too large to become one",
                    stays.id, goes.id
                )),
                Err(e) => return Err(e),
            }
        }
    }
    Ok(gone)
}

#[cfg(test)]
mod tests {
    use super::*;

    const MOVED: &str = "0000000050000aaaa";
    const EARLY: &str = "0000000010000aaaa";
    const LATE: &str = "0000000090000bbbb";

    /// A copy as a move writes it, with values set at other times.
    fn copy(fields: &[(&str, Value, &str)]) -> Obj {
        let mut all = json!({ "title": "x", "formerIds": ["old"] });
        let mut ts = json!({ "formerIds": MOVED });
        for (name, value, t) in fields {
            all[name] = value.clone();
            ts[name] = json!(t);
        }
        let v = json!({ "type": "item", "schema": 4, "t": EARLY, "fields": all, "ts": ts });
        v.as_object().cloned().unwrap()
    }

    fn join(stays: &Obj, goes: &Obj) -> Obj {
        joined(stays, goes, "goes", |_| false).unwrap()
    }

    #[test]
    fn two_joins_make_no_loop() {
        let mut tree = Tree {
            parents: BTreeMap::from([("a1".into(), "b1".into()), ("b2".into(), "a2".into())]),
            into: BTreeMap::new(),
        };
        // a2 into a1, which is under b1: b2 into b1 can't bring its parent a2 along.
        assert!(!tree.under("b1", "a1", "a2"));
        assert!(!tree.under("a2", "b1", "b2"));
        tree.joined("a1", "a2", Some("b1"));
        assert!(tree.under("a2", "b1", "b2"));
    }

    #[test]
    fn keeps_the_newer_value_and_every_line() {
        let a = copy(&[
            ("body", json!("one\nfrom a"), LATE),
            ("title", json!("new"), LATE),
        ]);
        let b = copy(&[
            ("body", json!("one\nfrom b"), LATE),
            ("priority", json!(2), LATE),
        ]);
        for (stays, goes) in [(&a, &b), (&b, &a)] {
            let p = join(stays, goes);
            let f = fields_of(&p);
            assert_eq!(f["title"], "new");
            assert_eq!(f["priority"], 2);
            let mut lines: Vec<&str> = f["body"].as_str().unwrap().split('\n').collect();
            lines.sort_unstable();
            assert_eq!(lines, ["from a", "from b", "one"]);
        }
    }

    #[test]
    fn names_the_other_copy_first_and_what_both_came_from_last() {
        let p = join(&copy(&[]), &copy(&[]));
        assert_eq!(fields_of(&p)["formerIds"], json!(["goes", "old"]));
        assert_eq!(moved_from(&p), Some("old"));
        // Joined again (cut off before the other one went): the same.
        assert_eq!(join(&p, &copy(&[])), p);
    }

    #[test]
    fn takes_the_place_the_user_set_over_the_moves_own() {
        let moved = copy(&[("section", json!("m"), MOVED)]);
        let set = copy(&[("section", json!("s"), LATE)]);
        for (stays, goes) in [(&moved, &set), (&set, &moved)] {
            assert_eq!(fields_of(&join(stays, goes))["section"], "s");
        }
        assert_eq!(fields_of(&join(&moved, &moved))["section"], "m");
    }

    #[test]
    fn of_two_places_the_user_set_the_later_one_holds() {
        let first = copy(&[("section", json!("first"), EARLY)]);
        let last = copy(&[("section", json!("last"), LATE)]);
        for (stays, goes) in [(&first, &last), (&last, &first)] {
            assert_eq!(fields_of(&join(stays, goes))["section"], "last");
        }
    }

    #[test]
    fn stays_where_the_move_put_it_if_the_user_set_no_place() {
        let here = copy(&[("section", json!("here"), MOVED)]);
        let there = copy(&[("section", json!("there"), MOVED)]);
        for goes in [&there, &copy(&[])] {
            assert_eq!(fields_of(&join(&here, goes))["section"], "here");
        }
    }

    #[test]
    fn the_newer_title_holds_however_old_both_are() {
        // Written before the move, one on a device the other copy's hadn't heard of.
        let old = copy(&[("title", json!("old"), "0000000010000aaaa")]);
        let new = copy(&[("title", json!("new"), "0000000030000bbbb")]);
        for (stays, goes) in [(&old, &new), (&new, &old)] {
            assert_eq!(fields_of(&join(stays, goes))["title"], "new");
        }
    }

    #[test]
    fn a_task_knows_what_it_is_under() {
        let record = |id: &str, payload: Value| LocalRecord {
            id: id.to_owned(),
            space_id: "s".to_owned(),
            key_id: "k".to_owned(),
            payload: payload.as_object().cloned(),
            seq: 1,
            dirty: false,
            rev: 1,
            synced: None,
            pending: None,
        };
        let task = |id: &str, parent: Option<&str>| {
            record(
                id,
                json!({ "type": "item", "fields": { "parent": parent } }),
            )
        };
        let comment = json!({ "type": "comment", "fields": { "item": "a" } });
        let tree = Tree::new(&[
            task("a", None),
            task("sub", Some("a")),
            task("subsub", Some("sub")),
            record("comment", comment),
        ]);
        // Else joining two copies could put a task under its own subtask, where nobody sees it.
        assert!(tree.under("subsub", "a", "b"));
        assert!(!tree.under("a", "sub", "b"));
        assert!(!tree.under("comment", "a", "b"));
    }

    #[test]
    fn never_goes_under_itself() {
        let under = copy(&[("parent", json!("goes"), LATE)]);
        let p = joined(&copy(&[]), &under, "goes", |id| id == "goes").unwrap();
        assert!(!truthy(fields_of(&p).get("parent")));
        // Nor stays there, if it was the one that stays which was put under the other; and the
        // rest of its place still comes along.
        let placed = copy(&[("section", json!("s"), LATE)]);
        let p = joined(&under, &placed, "goes", |id| id == "goes").unwrap();
        assert!(!truthy(fields_of(&p).get("parent")));
        assert_eq!(fields_of(&p)["section"], "s");
    }

    #[test]
    fn a_task_in_the_trash_is_no_copy() {
        assert_eq!(moved_from(&copy(&[("deletedAt", json!(1), LATE)])), None);
        assert_eq!(moved_from(&copy(&[])), Some("old"));
    }
}
