//! Port of the TS core's `repo/moved.ts`: the pure parts the engine uses ([`changed_since`],
//! [`rescued_ids`]), how a kept record merges into its moved copy ([`merge_into_moved`]) and
//! the IDs of moved copies ([`NewIds`]), and what brings a purged task's kept changes over to
//! where it moved ([`rejoin_moved`], [`move_comment`]), which the engine runs after a sync step
//! found what a move left behind.

mod carried;
mod join;
mod later;

pub use later::later_written;

pub(crate) use carried::{CarriedText, carried_once, names as carried_names};

use crate::sorted::{CollectSorted as _, sort_shared};
use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet, VecDeque};

use serde_json::{Value, json};

use crate::diff3::common_lines;
use crate::hlc::{format_hlc, parse_hlc};
use crate::js::{canonical_json, cmp_utf16};
use crate::keys::moved_record_id;
use crate::legacy_labels::old_moved_id;
use crate::merge::merge_payloads;
use crate::merge::{
    MERGE_STRATEGIES, MergeError, Obj, Strategy, max_t, merge_base, merge_entry, set_fields,
    time_of,
};
use crate::repo::habits::{log_payload, log_ref};
use crate::repo::items::{CopyIds, MAX_FORMER_IDS, NewIds, NoMoved, move_tree, update_item};
use crate::repo::write::{TRASH_DAYS, key_id_for, update_fields};
use crate::repo::{DAY_MS, fail, fields_of, str_field, truthy, type_of};
use crate::sync::engine::{EngineError, FileCheck, RecordRef, Rescued, SyncEngine, meta};
use crate::sync::shell::Shell;
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::{FileRef, FileTransport, Transport, TransportError};
use ensydo_types::protocol::SpaceRole;

/// What [`changed_since`] returns: a kept record for `mergeIntoMoved` and its synced version.
#[derive(Debug, Clone, PartialEq)]
pub struct Changed {
    /// The payload with only the changed values (and their times).
    pub payload: Obj,
    /// Its synced version, with no time: whatever is here counts.
    pub synced: Obj,
}

/// `MERGE_STRATEGIES[type][name]`, none (last write wins) if unlisted.
fn strategy_of(record_type: &str, name: &str) -> Option<Strategy> {
    MERGE_STRATEGIES
        .iter()
        .find(|(t, _)| *t == record_type)
        .and_then(|(_, s)| s.iter().find(|(n, _)| *n == name))
        .map(|(_, s)| *s)
}

/// `canonicalJson(a) !== canonicalJson(b)` where either may be `undefined`.
fn differs(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (a, b) {
        (None, None) => false,
        (Some(x), Some(y)) => canonical_json(x) != canonical_json(y),
        _ => true,
    }
}

/// `changedSince`: what a newer version of a record (`next`, from the server) brings that the
/// version a move here copied (`copied`, with `synced`, its last synced version) doesn't have, as
/// a kept record for `mergeIntoMoved`: values newer than the copied ones (last write wins, as a
/// merge would), text that differs, entries that differ; for a comment also what its copy is found
/// by. `None` when there's nothing, or for records moves don't rejoin.
///
/// # Errors
/// When `mergeBase` of `copied` refuses it.
pub fn changed_since(
    next: &Obj,
    copied: &Obj,
    synced: Option<&Obj>,
) -> Result<Option<Changed>, MergeError> {
    let kind = next.get("type").and_then(Value::as_str);
    if kind != copied.get("type").and_then(Value::as_str)
        || !matches!(kind, Some("item" | "comment" | "habit" | "habitLog"))
    {
        return Ok(None);
    }
    let kind = kind.unwrap_or_default();
    let empty = Obj::new();
    let fields_of = |p: &'_ Obj| -> Obj {
        p.get("fields")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default()
    };
    let copied_fields = fields_of(copied);
    let mut fields = Obj::new();
    let mut ts = Obj::new();
    for (name, value) in &fields_of(next) {
        if name == BROUGHT_AT {
            continue;
        }
        match strategy_of(kind, name) {
            Some(Strategy::Entries) => {
                let was = copied_fields
                    .get(name)
                    .and_then(Value::as_object)
                    .unwrap_or(&empty);
                let changed: Obj = value
                    .as_object()
                    .unwrap_or(&empty)
                    .iter()
                    .filter(|(id, e)| differs(Some(e), was.get(id.as_str())))
                    .map(|(id, e)| (id.clone(), e.clone()))
                    .collect();
                if !changed.is_empty() {
                    fields.insert(name.clone(), Value::Object(changed));
                }
            }
            strategy => {
                let newer = if strategy == Some(Strategy::Text) {
                    differs(Some(value), copied_fields.get(name))
                } else {
                    cmp_utf16(&time_of(next, name), &time_of(copied, name)).is_gt()
                };
                if !newer {
                    continue;
                }
                fields.insert(name.clone(), value.clone());
                ts.insert(name.clone(), Value::String(time_of(next, name)));
            }
        }
    }
    if fields.is_empty() {
        return Ok(None);
    }
    if let Some(at) = fields_of(next).get(BROUGHT_AT) {
        // When what changed was written, if it was brought over there itself.
        fields.insert(BROUGHT_AT.to_owned(), at.clone());
    }
    // What its copy is found by (`comment_copy`, `bring_days`).
    let found_by: &[&str] = match kind {
        "comment" => &["item", "author", "createdAt"],
        "habitLog" => &["habit", "user", "year"],
        _ => &[],
    };
    if !found_by.is_empty() {
        for &name in found_by {
            if let Some(value) = fields_of(next).get(name) {
                fields.insert(name.to_owned(), value.clone());
                ts.insert(name.to_owned(), Value::String(time_of(next, name)));
            }
        }
    }
    let mut payload = next.clone();
    payload.insert("ts".to_owned(), Value::Object(ts));
    payload.insert("fields".to_owned(), Value::Object(fields));
    // No time: whatever is here counts (mergeIntoMoved goes by what's newer than `synced.t`).
    let mut base = match synced {
        Some(s) if s.get("type").and_then(Value::as_str) == Some(kind) => s.clone(),
        _ => merge_base(copied)?,
    };
    base.insert("t".to_owned(), Value::String(String::new()));
    // Whether its changed lines are a checklist's there, though that isn't what changed: the copy
    // may have made it text (`with_mode`). And its notes when they read as before, which the merge
    // doesn't look at then: turned into a checklist and back into text, they have its lines.
    if let Some(Value::Object(base)) = base.get_mut("fields").filter(|_| kind == "item") {
        for name in [CHECKLIST_MODE, "body"] {
            let known = payload.get("fields").and_then(|f| f.get(name)).is_some();
            if let Some(value) = fields_of(next).get(name).filter(|_| !known) {
                base.insert(name.to_owned(), value.clone());
            }
        }
    }
    Ok(Some(Changed {
        payload,
        synced: base,
    }))
}

/// `rescuedIds`: the IDs a kept record is about: its own, and a comment's task or a check-in's
/// routine (what a move takes it to).
#[must_use]
pub fn rescued_ids(kept: &[Rescued]) -> Vec<String> {
    let mut ids = Vec::new();
    for k in kept {
        ids.push(k.id.clone());
        let about = match type_of(&k.payload) {
            "comment" => "item",
            "habitLog" => "habit",
            _ => continue,
        };
        if let Some(id) = str_field(fields_of(&k.payload), about) {
            ids.push(id.to_owned());
        }
    }
    ids
}

/// `MOVED_ITEM` and `MOVED_COMMENT`: values the move set for the copy, with the time of the
/// move: the old list's section, parent, order and people don't apply where it went, so changes
/// to them there are left out.
pub(crate) fn set_by_move(kind: &str, name: &str) -> bool {
    match kind {
        "item" => matches!(
            name,
            "section" | "parent" | "order" | "formerIds" | "assignee" | "assignedBy"
        ),
        // Whose check-ins count is chosen with the move; the rest is the old form of what's in
        // each user's habitPrefs and logs now.
        "habit" => matches!(
            name,
            "mode" | "formerIds" | "order" | "reminders" | "category" | "archivedAt" | "checkins"
        ),
        _ => name == "item",
    }
}

/// When a change written at `written` counts as made in a copy whose newest time is `newest`: one
/// step after both, by the device that wrote it. `None` where a time isn't an HLC's.
fn brought_at(written: &str, newest: &str) -> Option<String> {
    let last = if cmp_utf16(written, newest).is_gt() {
        written
    } else {
        newest
    };
    let mut at = parse_hlc(last).ok()?;
    if let Ok(by) = parse_hlc(written) {
        at.device = by.device;
    }
    at.tick();
    Some(format_hlc(&at))
}

/// The field of a task or comment that says when values brought over to it were written: per
/// field an entry with the time the value got in the copy and, as `at`, when it was written. It
/// holds as long as the value has that time, so whatever is written to the field later ends it.
/// Not so the one of a task's notes, which merge: that says which versions of them came here
/// ([`carried`]).
/// `over`: when the value it replaced there was written ([`later_written`]), '' where the
/// copy had none; missing from an app that didn't note it yet, or not for those.
pub(crate) const BROUGHT_AT: &str = "broughtAt";

/// The field of a task that says whether its lines are a checklist's.
const CHECKLIST_MODE: &str = "checklistMode";

/// The entry of [`BROUGHT_AT`] for a value with the time `t` in the copy.
fn brought_entry(t: &str, written: &str, over: Option<&str>) -> Value {
    match over {
        Some(over) => json!({ "t": t, "fields": { "at": written, "over": over } }),
        None => json!({ "t": t, "fields": { "at": written } }),
    }
}

/// What the entry of [`BROUGHT_AT`] for a value says. Entries merge property by property, so one
/// written by an app that doesn't know a property leaves the one of an earlier entry in place:
/// only what has the entry's own time is about this value.
fn noted(p: &Obj, name: &str, property: &str) -> Option<String> {
    if strategy_of(type_of(p), name) == Some(Strategy::Text) {
        return None;
    }
    let entry = fields_of(p).get(BROUGHT_AT)?.get(name)?.as_object()?;
    let t = time_of(p, name);
    if entry.get("t")?.as_str()? != t || time_of(entry, property) != t {
        return None;
    }
    Some(str_field(fields_of(entry), property)?.to_owned())
}

/// When a value that was brought over was written (`broughtAt`), `None` for any other.
fn brought(p: &Obj, name: &str) -> Option<String> {
    noted(p, name, "at")
}

/// When a value was written, brought over or not; '' for one never set.
fn written_at(p: &Obj, name: &str) -> String {
    brought(p, name).unwrap_or_else(|| time_of(p, name))
}

/// The oldest time of a payload's values (entries aside, which have their own). In a copy whose
/// values were all stamped when it was made, that's the stamp: nothing in it is older.
fn oldest(p: &Obj) -> String {
    let kind = type_of(p);
    fields_of(p)
        .keys()
        .filter(|name| strategy_of(kind, name) != Some(Strategy::Entries))
        .map(|name| time_of(p, name))
        .min_by(|a, b| cmp_utf16(a, b))
        .unwrap_or_default()
}

/// How many moves (and joins) a copy says it went through.
fn moves(copy: &Obj) -> usize {
    let former = fields_of(copy).get("formerIds").and_then(Value::as_array);
    former.map_or(0, Vec::len)
}

/// Whether the times of its values say when they were written. An app from before iTyjV347 stamped
/// them all anew when it moved a task: which of two such values is the user's can't be told.
fn has_own_times(p: &Obj) -> bool {
    oldest(p) != time_of(p, "formerIds")
}

/// The lines two texts have in common: merged from it, the lines of both stay.
fn lines_of_both(a: &str, b: &str) -> String {
    let (a, b): (Vec<&str>, Vec<&str>) = (a.split('\n').collect(), b.split('\n').collect());
    common_lines(&a, &b).join("\n")
}

/// Whether one device wrote at both times: the later one from what it had at the earlier.
fn by_one_device(a: &str, b: &str) -> bool {
    matches!((parse_hlc(a), parse_hlc(b)), (Ok(a), Ok(b)) if a.device == b.device)
}

/// Whether `text` has all the lines of `was`, in their order.
fn has_lines(text: &str, was: &str) -> bool {
    was.is_empty() || lines_of_both(was, text) == was
}

/// `mergeIntoMoved`: a copy made by a move (`copy`) with the changes in `kept` that weren't
/// synced, a version of the record it was copied from: what's newer there than its last synced
/// version (`synced`, whose `t` is the newest time it had). `None` when there's nothing to bring (TS
/// returns `copy` itself then).
///
/// What's brought over is stamped just after the newest time in the copy ([`brought_at`]), not with
/// this device's clock: every device that brings the same change over to the same copy makes the
/// same record. With a time of each device's own, a text nobody touched since looked newer than a
/// line another device had added to it meanwhile, which was then lost (PRGjCC2M). Not with the time
/// it was written either: older than the rest of the copy, it was taken for synced or for a value
/// the move stamped, and lost with the next move.
///
/// The newer value wins, as in any merge: a copy keeps the times its values were written (iTyjV347),
/// so what's in `kept` and newer than the copy's is what the move didn't take along, whatever
/// `synced.t` is (a pull may have brought newer values of other fields since, BN754RI5). Where the
/// copy's time doesn't say when its value was written, a change from `kept` newer than `synced.t`
/// wins too: a value as old as the copy gets (`oldest`: stamped with all the others, by a move of
/// an app from before iTyjV347, maybe not the last move; not the done one of a repeating task, made
/// all at once on two devices: there the later one stays, AfgZ1ESQ), and one the copy doesn't have (a copy
/// made as a new record leaves out what's at its default, so a value cleared before would come
/// back). One the copy doesn't have though it has older values was never set in what the move
/// copied (a value cleared before is there, empty), so it comes over whatever `synced.t` is
/// (Le10P01t). A value that was itself brought over is compared by when it was written ([`BROUGHT_AT`]),
/// so of two changes made before the move the later one stays, whichever came here first
/// (BN754RI5). Text merges line by line against the synced version, if that's what the copy's text
/// started from: it has all its lines, or the move is later. Else, and without a synced version,
/// it keeps the lines of both, unless the older one is surely what the other was made from
/// (written before the task's only move, by the same device): a line that comes back can be taken out again, a lost
/// one can't be found. Entries keep their own times, so they merge as always. Tests: below, and
/// packages/kernel/test `sync/engine.test.ts` `mergeIntoMoved`.
///
/// # Errors
/// What `mergeEntry` and `setFields` fail with (an unknown record type, a malformed entry).
pub fn merge_into_moved(
    copy: &Obj,
    kept: &Obj,
    synced: Option<&Obj>,
    clock: &mut dyn FnMut(&str) -> String,
) -> Result<Option<Obj>, MergeError> {
    merge_into_moved_with(copy, kept, synced, &[], clock)
}

/// [`merge_into_moved`] on a device with these `texts` of versions it brought over before: the lines
/// of one that came to both are there once.
fn merge_into_moved_with(
    copy: &Obj,
    kept: &Obj,
    synced: Option<&Obj>,
    carried_here: &[CarriedText],
    clock: &mut dyn FnMut(&str) -> String,
) -> Result<Option<Obj>, MergeError> {
    let kind = kept.get("type").and_then(Value::as_str).unwrap_or_default();
    let is_item = kind == "item";
    let base = synced.filter(|s| s.get("type").and_then(Value::as_str) == Some(kind));
    let since = base
        .and_then(|b| b.get("t"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    let stamped = oldest(copy);
    // Whether `stamped` may be a move's. Not where this device never had a synced version: it made
    // the record itself, as another device did (the done one of a repeating task). Nor where the
    // copy's only move left the values their times: it stamped `formerIds` alone.
    let by_a_move = base.is_some() && (moves(copy) != 1 || !has_own_times(copy));
    // Whether what was written then is surely in what the move took along. Not known of a copy
    // that moved more than once (only the last move's time is there), nor of a task that is or was
    // done: of a repeating one, two devices may each have made it.
    let comment = kind == "comment";
    let moved_at = time_of(copy, if comment { "item" } else { "formerIds" });
    let done = |p: &Obj| fields_of(p).contains_key("completedAt");
    let once = comment || moves(copy) == 1 && !done(copy) && !done(kept);
    let taken = |t: &str| once && cmp_utf16(t, &moved_at).is_le();
    let empty = Obj::new();
    let fields = |p: &'_ Obj| -> Obj {
        p.get("fields")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default()
    };
    let (copy_fields, kept_fields) = (fields(copy), fields(kept));
    let base_fields = base.map(fields);
    let mut changes: Vec<(String, Option<Value>)> = Vec::new();
    let newest = max_t(copy)?;
    // The times of the changes other than entries', in their order; `None`: this device's.
    let mut times: VecDeque<Option<String>> = VecDeque::new();
    // Their `broughtAt`, by field.
    let mut marks = Obj::new();
    for (name, value) in &kept_fields {
        if set_by_move(kind, name) || name == BROUGHT_AT {
            continue;
        }
        // Who joined counts only in a list (a routine of one's own has no `mode`) and as Each of
        // us: moved as Together it took nobody along. A copy that has some did, and was changed to
        // Together since: they stay known, for when it's each of them again.
        if kind == "habit" && name == "joined" {
            let each = copy_fields.get("mode").map(|m| m.as_str() == Some("each"));
            if each.is_none_or(|each| !each && !copy_fields.contains_key("joined")) {
                continue;
            }
        }
        let strategy = strategy_of(kind, name);
        if strategy == Some(Strategy::Entries) {
            let there = copy_fields
                .get(name)
                .and_then(Value::as_object)
                .unwrap_or(&empty);
            let mut next: Option<Obj> = None;
            // Entry by entry and property by property, by their own times: what the copy has
            // newer stays, so all of them can go (a time filter would miss lines added here
            // before a pull brought newer changes from elsewhere).
            for (id, e) in value.as_object().unwrap_or(&empty) {
                let had = there.get(id);
                let merged = match (had.and_then(Value::as_object), e.as_object()) {
                    (Some(h), Some(e)) => Value::Object(merge_entry(h, e)?),
                    _ => e.clone(),
                };
                if differs(Some(&merged), had) {
                    next.get_or_insert_with(|| there.clone())
                        .insert(id.clone(), merged);
                }
            }
            if let Some(next) = next {
                changes.push((name.clone(), Some(Value::Object(next))));
            }
            continue;
        }
        let time = time_of(kept, name);
        let written = brought(kept, name).unwrap_or_else(|| time.clone());
        // `base && (base.fields[name] ?? '')`: text against the synced version, whatever its time.
        let was = base_fields.as_ref().map(|f| match f.get(name) {
            None | Some(Value::Null) => Value::String(String::new()),
            Some(v) => v.clone(),
        });
        let was_text = was.as_ref().and_then(Value::as_str);
        let theirs = copy_fields.get(name);
        let their_time = time_of(copy, name);
        // The two texts, the older first, with the one they merge from.
        let texts = match (strategy, theirs) {
            (Some(Strategy::Text), Some(Value::String(t))) => {
                let v = value.as_str().unwrap_or_default();
                let later = cmp_utf16(&their_time, &time).is_gt();
                let (old, new) = if later {
                    (v, t.as_str())
                } else {
                    (t.as_str(), v)
                };
                let was = match (was_text, base) {
                    (Some(was), Some(b)) if has_lines(t, was) || taken(&time_of(b, name)) => {
                        Some(Cow::Borrowed(was))
                    }
                    // Two devices may each have written one without the other's.
                    (None, _)
                        if taken(if later { &time } else { &their_time })
                            && by_one_device(&time, &their_time) =>
                    {
                        None
                    }
                    _ => Some(Cow::Owned(lines_of_both(old, new))),
                };
                was.map(|was| (old, was, new))
            }
            _ => None,
        };
        let merges = strategy == Some(Strategy::Text) && (was_text.is_some() || texts.is_some());
        // Of two changes brought over, the one written later, whichever got here first.
        let there = brought(copy, name);
        let newer = theirs.is_some()
            && match &there {
                Some(there) => cmp_utf16(&written, there).is_gt(),
                None => cmp_utf16(&time, &their_time).is_gt(),
            };
        let since_synced = cmp_utf16(&time, since).is_gt();
        let unsynced = match theirs {
            None => since_synced || cmp_utf16(&time, &stamped).is_gt(),
            Some(_) => by_a_move && there.is_none() && since_synced && their_time == stamped,
        };
        if !newer && !unsynced && !merges {
            continue;
        }
        let next = match texts {
            Some((old, was, new)) => {
                let versions = if is_item && name == carried::NOTES {
                    carried::shared(copy, kept, carried_here)
                } else {
                    Vec::new()
                };
                Value::String(carried::merge_sharing(old, &was, new, &versions))
            }
            None => value.clone(),
        };
        // Whether it's a checklist: its lines come over with their own times, so the switch they went
        // or came back with does too, else an older one made there meanwhile wins without them.
        let switched = is_item && newer && name == CHECKLIST_MODE;
        if switched || differs(Some(&next), theirs) {
            let at = brought_at(&time, &newest);
            if strategy != Some(Strategy::Text)
                && let Some(at) = &at
            {
                // '' where the copy has none: nothing was chosen there.
                let over = written_at(copy, name);
                marks.insert(name.clone(), brought_entry(at, &written, Some(&over)));
            }
            if name == carried::NOTES
                && let Some(entry) = carried::named(copy, kept, &time)?
            {
                marks.insert(name.clone(), Value::Object(entry));
            }
            changes.push((name.clone(), Some(next)));
            times.push_back(at);
        } else if newer && strategy != Some(Strategy::Text) {
            // The same value, written again later: an edit from in between doesn't win over it.
            let over = noted(copy, name, "over");
            let entry = brought_entry(&their_time, &written, over.as_deref());
            marks.insert(name.clone(), entry);
        }
    }
    // The IDs of copies joined into it (`join`), which a move of it elsewhere didn't know: what's
    // still changed under them is to find it. First, as the last one is what it was copied from.
    if let (true, Some(Value::Array(had)), Some(Value::Array(there))) = (
        is_item,
        kept_fields.get("formerIds"),
        copy_fields.get("formerIds"),
    ) {
        let mut all: Vec<Value> = had
            .iter()
            .filter(|id| !there.contains(id))
            .cloned()
            .collect();
        if !all.is_empty() && all.len() + there.len() <= MAX_FORMER_IDS {
            all.extend_from_slice(there);
            changes.push(("formerIds".to_owned(), Some(Value::Array(all))));
            times.push_back(brought_at(&time_of(kept, "formerIds"), &newest));
        }
    }
    if changes.is_empty() && marks.is_empty() {
        return Ok(None);
    }
    if !marks.is_empty() {
        let mut all = copy_fields
            .get(BROUGHT_AT)
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        all.extend(marks);
        changes.push((BROUGHT_AT.to_owned(), Some(Value::Object(all))));
    }
    let mut at = |previous: &str| {
        times
            .pop_front()
            .flatten()
            .unwrap_or_else(|| clock(previous))
    };
    // The switch counts as set anew, with its time, where the value is the same as well.
    let mut copy = Cow::Borrowed(copy);
    if changes.iter().any(|(name, _)| name == CHECKLIST_MODE)
        && let Some(Value::Object(fields)) = copy.to_mut().get_mut("fields")
    {
        fields.shift_remove(CHECKLIST_MODE);
    }
    set_fields(&copy, &changes, &mut at).map(Some)
}

/// Whether a look at what a move left behind made this copy: [`NewIds::Moved`] gave it its ID, from what
/// it was copied from and what it's under.
pub(crate) fn made_by_a_look(r: &LocalRecord) -> Result<bool, crate::keys::KeyError> {
    let Some(from) = former_ids(r).last() else {
        return Ok(false);
    };
    let under = ref_of(r).unwrap_or(&r.space_id);
    Ok(r.id == moved_record_id(from, under)? || r.id == old_moved_id(from, under)?)
}

/// `copyFiles`: copies files to another list's space (under `item` there). One the server doesn't
/// copy (404: its list was left, or it was cleaned up a day after its task's purge) keeps its
/// entry in the record all the same: it's put on the list of files to look for (`filesToCheck`),
/// so `restoreFiles` uploads this device's own copy after the sync. Without one here, the entry
/// says which file is missing, rather than nothing (8cg0xMcF).
///
/// # Errors
/// The engine's; a file copy's other than a 404.
pub(crate) async fn copy_files<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    from: &str,
    to: &str,
    item: &str,
    file_ids: impl IntoIterator<Item = &String>,
) -> crate::repo::Result<()> {
    let mut left = Vec::new();
    for id in file_ids {
        let file = FileRef {
            space: from.to_owned(),
            id: id.clone(),
        };
        match engine.files()?.copy(&file, to, item, None).await {
            Ok(()) => {}
            Err(e) if not_there(&e) => left.push(check(engine, to, id, item)),
            Err(e) => return Err(e.into()),
        }
    }
    engine.look_for_files(left).await
}

/// Whether the server doesn't have the file to copy (or doesn't say so to someone who left its
/// list). One with attachments off (`files_off`) may have them all again tomorrow: that's an error,
/// so nothing is purged meanwhile.
pub(crate) fn not_there(e: &TransportError) -> bool {
    matches!(e, TransportError::Http { status: 404, .. }) && !files_off(e)
}

fn files_off(e: &TransportError) -> bool {
    matches!(e, TransportError::Http { code: Some(code), .. } if code == "files_off")
}

/// File `id` of `item` in list `space`, to look for on the server once `item` is written.
fn check<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space: &str,
    id: &str,
    item: &str,
) -> FileCheck {
    FileCheck {
        file: FileRef {
            space: space.to_owned(),
            id: id.to_owned(),
        },
        item: item.to_owned(),
        since: Some(engine.wall()),
        give: false,
    }
}

/// A payload's attachments, empty if none.
fn attachments_of(p: &Obj) -> Obj {
    fields_of(p)
        .get("attachments")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default()
}

/// The IDs of a payload's attachments that weren't removed.
pub(crate) fn live_files(p: &Obj) -> Vec<String> {
    attachments_of(p)
        .iter()
        .filter(|(_, a)| !truthy(a.get("fields").and_then(|f| f.get("deletedAt"))))
        .map(|(id, _)| id.clone())
        .collect()
}

/// `bringFiles`: a kept record's attachments that the copy (`to`) lacks: their files are in the
/// old list's space. Copied over to the copy's (under `item`, [`copy_files`]).
async fn bring_files<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    kept: &Obj,
    from: &str,
    to: &LocalRecord,
    item: &str,
) -> crate::repo::Result<Obj> {
    let there = to.payload.as_ref().map(attachments_of).unwrap_or_default();
    let (had, added): (Vec<String>, Vec<String>) = live_files(kept)
        .into_iter()
        .partition(|id| there.contains_key(id));
    // Another device may have brought an entry over without its file, which this one has.
    let had = had
        .iter()
        .map(|id| check(engine, &to.space_id, id, item))
        .collect();
    engine.look_for_files(had).await?;
    if from == to.space_id {
        return own_files(engine, kept, &added, to, item).await;
    }
    copy_files(engine, from, &to.space_id, item, &added).await?;
    Ok(kept.clone())
}

/// `kept` with a file of its own for each of `added`, in the list both are in: the other copy of
/// the task had them, which is gone since it was joined ([`join`]), and the server deletes its files
/// with it. Under IDs every device derives the same. One the server doesn't have (or a server from
/// before new IDs) stays as it is, and is looked for ([`copy_files`]).
async fn own_files<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    kept: &Obj,
    added: &[String],
    to: &LocalRecord,
    item: &str,
) -> crate::repo::Result<Obj> {
    if added.is_empty() {
        return Ok(kept.clone());
    }
    let mut attachments = attachments_of(kept);
    let mut left = Vec::new();
    for id in added {
        let own = moved_record_id(id, item)?;
        let file = FileRef {
            space: to.space_id.clone(),
            id: id.clone(),
        };
        match engine
            .files()?
            .copy(&file, &to.space_id, item, Some(&own))
            .await
        {
            Ok(()) => {
                if let Some(entry) = attachments.shift_remove(id) {
                    attachments.insert(own, entry);
                }
            }
            Err(e) if not_there(&e) => left.push(check(engine, &to.space_id, id, item)),
            Err(e) => return Err(e.into()),
        }
    }
    engine.look_for_files(left).await?;
    let mut out = kept.clone();
    if let Some(Value::Object(fields)) = out.get_mut("fields") {
        fields.insert("attachments".into(), Value::Object(attachments));
    }
    Ok(out)
}

/// A kept record with whether its lines are a checklist's and with its notes, which one with only
/// what changed ([`changed_since`]) has in its synced version when these didn't.
fn with_mode<'a>(kept: &'a Obj, synced: Option<&Obj>) -> Cow<'a, Obj> {
    let Some(synced) = synced else {
        return Cow::Borrowed(kept);
    };
    let mut out = Cow::Borrowed(kept);
    for name in [CHECKLIST_MODE, "body"] {
        if let (Some(value), None) = (fields_of(synced).get(name), fields_of(kept).get(name))
            && let Some(Value::Object(fields)) = out.to_mut().get_mut("fields")
        {
            fields.insert(name.to_owned(), value.clone());
        }
    }
    out
}

/// `kept` without the texts a restore brought (`restored`: the newest time in the backup) that
/// weren't edited since and are older than the ones in its moved copy `cur`: like any older
/// version, those are known there already. Two texts written apart are merged with the lines of
/// both, and what was taken out since the backup would be back (YhUkYKgJ).
fn without_known<'a>(cur: &Obj, kept: &'a Obj, restored: Option<&str>) -> Cow<'a, Obj> {
    // (Stamped by its move, the copy's text may be older than it says.)
    let Some(restored) = restored.filter(|_| has_own_times(cur)) else {
        return Cow::Borrowed(kept);
    };
    let kind = type_of(kept);
    let known = |name: &String| {
        let t = time_of(kept, name);
        strategy_of(kind, name) == Some(Strategy::Text)
            && cmp_utf16(&t, restored).is_le()
            && cmp_utf16(&t, &time_of(cur, name)).is_lt()
    };
    let mut out = kept.clone();
    if let Some(Value::Object(fields)) = out.get_mut("fields") {
        fields.retain(|name, _| !known(name));
    }
    Cow::Owned(out)
}

/// `mergeKept`: merges a kept record into its moved copy `to` (`mergeIntoMoved`), as an edit
/// made here.
async fn merge_kept<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    kept: &Rescued,
    to: &LocalRecord,
) -> crate::repo::Result<()> {
    let kind = type_of(&kept.payload).to_owned();
    let ready = bring_files(engine, &kept.payload, &kept.space_id, to, &to.id).await?;
    let key_id = engine
        .current_key_id(&to.space_id)
        .await?
        .unwrap_or_else(|| to.key_id.clone());
    engine.clock_past(std::iter::once(&ready)).await?;
    let clock = engine.edit_clock();
    let mut next = |previous: &str| clock(previous);
    // Before the task names it: one that isn't named goes again with the next sync.
    let texts = engine.carry_text(&ready, to).await?;
    let r = RecordRef {
        space_id: to.space_id.clone(),
        id: to.id.clone(),
        key_id,
    };
    engine
        .write_brought(&r, |cur| {
            let Some(cur) = cur.filter(|c| type_of(c) == kind) else {
                return Err(fail(format!("No {kind} {}", to.id)));
            };
            let news = without_known(cur, &ready, kept.restored.as_deref());
            let merged =
                merge_into_moved_with(cur, &news, kept.synced.as_ref(), &texts, &mut next)?
                    .unwrap_or_else(|| cur.clone());
            let theirs = with_mode(&ready, kept.synced.as_ref());
            let merged = engine.late_lines(merged, cur, &theirs)?;
            // The time computed for it may be ahead of the clock here (`brought_at`): an edit
            // made next would get one older than the copy's, and be taken for synced.
            engine.hlc_receive(&max_t(&merged)?)?;
            Ok(merged)
        })
        .await
}

/// `moveComment`: puts a comment under the task it was moved to (`to_id`, in `to_space`), in
/// that task's list: a copy, then a purge.
///
/// # Errors
/// The engine's; a file copy's other than a 404.
pub async fn move_comment<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    r: &LocalRecord,
    to_id: &str,
    to_space: &str,
) -> crate::repo::Result<()> {
    bring_comment_files(engine, r, to_id, to_space).await?;
    move_brought_comment(engine, r, to_id, to_space).await
}

/// Copies the files [`move_comment`] takes along, which can be before the task it goes to is there.
pub(crate) async fn bring_comment_files<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    r: &LocalRecord,
    to_id: &str,
    to_space: &str,
) -> crate::repo::Result<()> {
    let id = NewIds::Moved(engine).copy_id(&r.id, to_id).await?;
    let files = r.payload.as_ref().map(live_files).unwrap_or_default();
    copy_files(engine, &r.space_id, to_space, &id, &files).await
}

/// [`move_comment`] once its files are there ([`bring_comment_files`]).
pub(crate) async fn move_brought_comment<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    r: &LocalRecord,
    to_id: &str,
    to_space: &str,
) -> crate::repo::Result<()> {
    let Some(p) = r.payload.as_ref() else {
        return Err(fail(format!("No comment {}", r.id)));
    };
    let id = NewIds::Moved(engine).copy_id(&r.id, to_id).await?;
    let clock = engine.edit_clock();
    let next = set_fields(
        p,
        &[("item".to_owned(), Some(json!(to_id)))],
        &mut |previous: &str| clock(previous),
    )?;
    let key_id = key_id_for(engine, to_space).await?;
    let target = RecordRef {
        space_id: to_space.to_owned(),
        id: id.clone(),
        key_id,
    };
    // Another device may have made it already: one record, merged.
    engine
        .write(&target, |cur| match cur {
            Some(cur) if type_of(cur) == "comment" => {
                Ok(engine.later_written(merge_payloads(cur, &next, None)?, cur, &next)?)
            }
            _ => Ok(next.clone()),
        })
        .await?;
    engine
        .purge(std::slice::from_ref(&r.id), std::slice::from_ref(r), &[id])
        .await
}

/// The copy a move made of the comment `kept` on one of the tasks `items` (the likeliest first),
/// among `records`: with the same author and time of creation, which was also written at the same
/// moment (its HLC time, one per write, comes along with a move). Author and time alone also fit
/// another comment of the same millisecond (an import's, an agent's), whose text the kept one
/// would replace.
///
/// Without one on any of them, a copy whose values were all stamped anew, later (by the move of an
/// app from before iTyjV347, or by restoring a draft): the only one there is on a task, or of
/// several the one with the same text.
fn comment_copy<'r>(
    kept: &Obj,
    items: &[&str],
    records: &'r [LocalRecord],
) -> Option<&'r LocalRecord> {
    let f = fields_of(kept);
    let written = time_of(kept, "createdAt");
    // Per task: the copy written at the same moment, or those stamped later.
    let on = |item: &str| -> (Option<&'r LocalRecord>, Vec<(&'r LocalRecord, bool)>) {
        let mut stamped = Vec::new();
        for r in records {
            let Some(p) = r.payload.as_ref().filter(|p| type_of(p) == "comment") else {
                continue;
            };
            let rf = fields_of(p);
            if str_field(rf, "item") != Some(item)
                || rf.get("author") != f.get("author")
                || rf.get("createdAt") != f.get("createdAt")
            {
                continue;
            }
            let there = time_of(p, "createdAt");
            if there == written {
                return (Some(r), stamped);
            }
            if there == time_of(p, "item") && cmp_utf16(&there, &written).is_gt() {
                stamped.push((r, rf.get("body") == f.get("body")));
            }
        }
        (None, stamped)
    };
    let mut later: Option<&LocalRecord> = None;
    for item in items {
        let (same, stamped) = on(item);
        if same.is_some() {
            return same;
        }
        later = later.or_else(|| match stamped.as_slice() {
            [(only, _)] => Some(*only),
            several => several.iter().find(|(_, same)| *same).map(|(r, _)| *r),
        });
    }
    later
}

/// The tasks a comment of `item` may be on after a move: the ones `item` was moved to (`copies`,
/// by former ID), itself, and the other copies of what it was copied from. Two devices moving a
/// task at once make two copies, and the comment may be on the one its change doesn't name: the
/// other was made before the comment got there, or a device put it under that one.
///
/// Last, the IDs all of these had before: a task moved on while a sync was bringing the comment
/// over leaves it under the ID in between, until [`rejoin_moved`] takes it along.
fn copies_of<'r>(
    item: &'r str,
    by_id: &BTreeMap<&str, &'r LocalRecord>,
    copies: &BTreeMap<String, Vec<&'r LocalRecord>>,
) -> Vec<&'r str> {
    let mut found: Vec<&LocalRecord> = copies.get(item).cloned().unwrap_or_default();
    if let Some(here) = by_id.get(item).copied() {
        found.push(here);
        for id in former_ids(here) {
            if let Some(more) = copies.get(id) {
                found.extend_from_slice(more);
            }
        }
    }
    let mut ids: Vec<&str> = Vec::new();
    for r in &found {
        ids.push(&r.id);
    }
    for r in &found {
        for id in former_ids(r) {
            ids.push(id);
        }
    }
    ids
}

/// The IDs a task had before it was moved (`formerIds`).
pub(crate) fn former_ids(r: &LocalRecord) -> impl Iterator<Item = &str> {
    r.payload.iter().flat_map(former_ids_in)
}

pub(crate) fn former_ids_in(p: &Obj) -> impl Iterator<Item = &str> {
    fields_of(p)
        .get("formerIds")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
}

/// The task or parent a comment or subtask names.
pub(crate) fn ref_of(r: &LocalRecord) -> Option<&str> {
    let p = r.payload.as_ref()?;
    match type_of(p) {
        "comment" => str_field(fields_of(p), "item"),
        "item" => str_field(fields_of(p), "parent"),
        _ => None,
    }
}

/// `mayHaveLeftBehind`: whether a move may have left something behind around these IDs (what a
/// sync purged, a moved task's former IDs, tasks missing here, kept records): a kept record of
/// one of them, or a comment or subtask of one that isn't here. Reads those by index
/// (`children_of`), not every record: most syncs that bring a move bring the whole tree along,
/// and nothing is left behind (QzSMKMke).
async fn may_have_left_behind<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    ids: &[String],
) -> crate::repo::Result<bool> {
    if rescued_ids(&engine.rescued().await?)
        .iter()
        .any(|id| ids.contains(id))
    {
        return Ok(true);
    }
    if checkins_left_behind(engine, ids).await? {
        return Ok(true);
    }
    let kids = engine.storage.children_of(ids).await?;
    let mut refs: Vec<String> = Vec::new();
    for r in &kids {
        if let Some(id) = ref_of(r).filter(|id| !id.is_empty())
            && !refs.iter().any(|x| x == id)
        {
            refs.push(id.to_owned());
        }
    }
    Ok(!refs.is_empty()
        && engine
            .storage
            .get_many(&refs)
            .await?
            .iter()
            .any(Option::is_none))
}

fn type_of_record(r: &LocalRecord) -> &str {
    r.payload.as_ref().map_or("", type_of)
}

/// Whether check-ins around these IDs (moved routines, check-ins whose routine wasn't here) still
/// name a routine that isn't here.
async fn checkins_left_behind<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    ids: &[String],
) -> crate::repo::Result<bool> {
    let mut habits: BTreeSet<String> = BTreeSet::new();
    let mut named: Vec<String> = Vec::new();
    for r in engine.storage.get_many(ids).await?.iter().flatten() {
        match type_of_record(r) {
            "habit" | "habitPrefs" => habits.extend(former_ids(r).map(str::to_owned)),
            "habitLog" => named.extend(
                r.payload
                    .as_ref()
                    .and_then(|p| str_field(fields_of(p), "habit"))
                    .map(str::to_owned),
            ),
            _ => {}
        }
    }
    if engine
        .storage
        .get_many(&named)
        .await?
        .iter()
        .any(Option::is_none)
    {
        return Ok(true);
    }
    if habits.is_empty() {
        return Ok(false);
    }
    let mut spaces: Vec<String> = engine.spaces().await?.into_iter().map(|s| s.id).collect();
    if !spaces.iter().any(|s| s == engine.personal_space()) {
        spaces.push(engine.personal_space().to_owned());
    }
    for habit in &habits {
        if engine.storage.get(habit).await?.is_some() {
            continue;
        }
        for space in &spaces {
            let logs = engine.storage.habit_logs(space, habit).await?;
            if logs.iter().any(|r| {
                r.payload.as_ref().is_some_and(|p| {
                    type_of(p) == "habitLog" && str_field(fields_of(p), "habit") == Some(habit)
                })
            }) {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// Brings check-ins (`log`, a habitLog of the space `from`, or the days of one that changed) to
/// the routine a move made of theirs, `to`: into the log there of the same user and year. Day by
/// day, the newer one stays, as in any merge: a copied day keeps the time it was written.
///
/// Out of a list into the personal space only this user's own come along, as with the move. A day
/// there may hold everyone's together, which the user's own count alone must not lower: the higher
/// count stays. (Adding what the user's went up by would be closer, but couldn't be told from
/// having been added already.)
///
/// Every device that brings the same days over makes the same record. Returns its ID, `None` for
/// days that don't come along.
async fn bring_days<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    log: &Obj,
    from: &str,
    to: &LocalRecord,
) -> crate::repo::Result<Option<String>> {
    let me = engine.personal_space();
    let f = fields_of(log);
    let (Some(user), Some(year)) = (str_field(f, "user"), f.get("year").and_then(Value::as_i64))
    else {
        return Ok(None);
    };
    let leaves_list = to.space_id == me && from != me;
    // The personal space's are this user's, whatever they say.
    let user = if from == me { me } else { user };
    if leaves_list && user != me {
        return Ok(None);
    }
    let days = f.get("days").and_then(Value::as_object);
    let Some(days) = days.filter(|days| !days.is_empty()) else {
        return Ok(None);
    };
    let (id, key_id) = log_ref(engine, &to.space_id, &to.id, user, year).await?;
    let target = RecordRef {
        space_id: to.space_id.clone(),
        id: id.clone(),
        key_id,
    };
    engine.clock_past(std::iter::once(log)).await?;
    engine
        .write(&target, |cur| {
            let cur = cur.filter(|c| type_of(c) == "habitLog");
            let there = cur.and_then(|c| fields_of(c).get("days")?.as_object());
            let days: Obj = days
                .iter()
                .map(|(date, day)| {
                    let day = if leaves_list {
                        higher_count(day, there.and_then(|t| t.get(date)))
                    } else {
                        day.clone()
                    };
                    (date.clone(), day)
                })
                .collect();
            let next = log_payload(&to.id, user, year, &days);
            let merged = match cur {
                Some(cur) => merge_payloads(cur, &next, None)?,
                None => next,
            };
            // As in `merge_kept`.
            engine.hlc_receive(&max_t(&merged)?)?;
            Ok(merged)
        })
        .await?;
    Ok(Some(id))
}

/// `day`, brought out of a list, so that merging it with `had`, the day there, leaves the higher
/// count of the two. Whom it was for only means something in a list.
fn higher_count(day: &Value, had: Option<&Value>) -> Value {
    let Value::Object(e) = day else {
        return day.clone();
    };
    let count = |e: &Obj| {
        let count = fields_of(e).get("count");
        count.and_then(Value::as_f64).unwrap_or(0.0)
    };
    let mut fields = fields_of(e).clone();
    let mut ts = e
        .get("ts")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    fields.shift_remove("for");
    ts.shift_remove("for");
    if let Some(Value::Object(had)) = had {
        if count(had) >= count(e) {
            fields.shift_remove("count");
            ts.shift_remove("count");
        } else if let Some(at) = brought_at(&time_of(e, "count"), &time_of(had, "count")) {
            ts.insert("count".into(), Value::String(at));
        }
    }
    let mut out = e.clone();
    out.insert("ts".into(), Value::Object(ts));
    out.insert("fields".into(), Value::Object(fields));
    Value::Object(out)
}

/// `rejoinMoved`: brings what moves left behind over to where it went (see `repo/moved.ts`):
/// - merges the edits kept of a purged task ([`SyncEngine::rescued`]) into the live task whose
///   `formerIds` name it, and those of a purged comment into the comment's moved copy;
/// - puts comments and subtasks whose task is gone but named in a live task's `formerIds` under
///   that task: moved into its list under IDs every device derives the same, so two devices
///   doing it make one record;
/// - brings a moved routine's check-ins that the move didn't know to the new one ([`bring_days`]);
/// - joins two copies of one task in the same list ([`join`]).
///
/// With `ids` (what a sync found to look at), it reads everything only when something around
/// them was left behind ([`may_have_left_behind`]). Tests: `repo/moved-reads.test.ts` and the
/// move cases of `sync/engine.test.ts`, on the kernel.
///
/// # Errors
/// The engine's; a file copy's other than a 404.
pub async fn rejoin_moved<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    ids: Option<&[String]>,
) -> crate::repo::Result<()> {
    if let Some(ids) = ids {
        // First, so that what the copy that goes leaves behind follows below.
        let mut around = join::join_copies(engine, Some(ids)).await?;
        around.extend_from_slice(ids);
        if !may_have_left_behind(engine, &around).await? {
            return Ok(());
        }
    }
    let all = engine.storage.all().await?;
    let here: BTreeSet<&str> = all.iter().map(|r| r.id.as_str()).collect_set();
    let by_id: BTreeMap<&str, &LocalRecord> = all.iter().map(|r| (r.id.as_str(), r)).collect_map();
    // The live tasks each former ID went to, in the same order on every device. Routines apart:
    // everyone who can edit a list can write any ID into `formerIds`, a task's into a routine's
    // too, and nothing of a task may go to a routine.
    let mut copies: BTreeMap<String, Vec<&LocalRecord>> = BTreeMap::new();
    let mut routines: BTreeMap<String, Vec<&LocalRecord>> = BTreeMap::new();
    for r in &all {
        let of = match type_of_record(r) {
            "item" => &mut copies,
            "habit" => &mut routines,
            _ => continue,
        };
        for id in former_ids(r) {
            // Kept in order while they come in: the only sort of records here would cost 7 KB of WASM.
            let to = of.entry(id.to_owned()).or_default();
            let at = to.partition_point(|x| cmp_utf16(&x.id, &r.id).is_le());
            to.insert(at, r);
        }
    }
    let rescued = engine.rescued().await?;
    // A task another was joined into here (`join`), moved on elsewhere before it heard of that:
    // only what's kept of it names the one that went, which is now where it went. Each round finds
    // those a step further on.
    for _ in 0..rescued.len() {
        let mut found = false;
        for kept in rescued.iter().filter(|k| type_of(&k.payload) == "item") {
            let Some(to) = copies.get(&kept.id).cloned() else {
                continue;
            };
            for id in former_ids_in(&kept.payload) {
                if id != kept.id && !here.contains(id) && !copies.contains_key(id) {
                    copies.insert(id.to_owned(), to.clone());
                    found = true;
                }
            }
        }
        if !found {
            break;
        }
    }
    // The live task that a task went to, for a record in `space`: of two (moved at once on two
    // devices, or a move that was cut off), the one in that list. In the other's list, others would
    // see the record, and it would go with that list. Else the same one on every device.
    let moved_to = |id: &str, space: &str| -> Option<&LocalRecord> {
        let to = copies.get(id)?;
        let own = to.iter().find(|r| r.space_id == space);
        own.or(to.first()).copied()
    };
    let roles: BTreeMap<String, SpaceRole> = engine
        .spaces()
        .await?
        .into_iter()
        .map(|s| (s.id, s.role))
        .collect_map();
    // A list the server doesn't know (not synced yet) is this user's own.
    let writable = |s: &str| roles.get(s) != Some(&SpaceRole::Viewer);

    // Where a move took a task (one of `copies`) or a routine (one of `routines`) of `space`: as
    // `moved_to`, but one that can be written.
    let gone_to = |id: &str, space: &str, routine: bool| -> Option<&LocalRecord> {
        let to = if routine { &routines } else { &copies }.get(id)?;
        let mut can = to.iter().filter(|r| writable(&r.space_id));
        let own = can.clone().find(|r| r.space_id == space);
        own.or_else(|| can.next()).or(to.first()).copied()
    };
    let me = engine.personal_space();
    // Whether `r` is what this device's own move made of what `kept` is of (`Rescued.copies`), or
    // where that went since (moved on, joined). Another live copy may be left from a move that was
    // cut off, or be another device's, and go with its list. Of a routine of the personal space only
    // the copy itself: anyone in a list can write its ID into `formerIds` there (`routine_gone_to`).
    let made_here = |kept: &Rescued, r: &LocalRecord| -> bool {
        let made = kept.copies.as_deref().unwrap_or_default();
        let anyone = type_of_record(r) == "habit" && kept.space_id == me;
        made.contains(&r.id) || !anyone && former_ids(r).any(|id| made.iter().any(|m| m == id))
    };
    // Where this device's own move took it, unless a copy is in its own space (`gone_to`): the copy
    // itself, and only when that's gone one that names it.
    let own_move = |kept: &Rescued, id: &str, routine: bool| -> Option<&LocalRecord> {
        let to = if routine { &routines } else { &copies }.get(id)?;
        let mut can = to.iter().filter(|r| writable(&r.space_id));
        if can.clone().any(|r| r.space_id == kept.space_id) {
            return None;
        }
        let itself = |r: &LocalRecord| kept.copies.iter().flatten().any(|m| *m == r.id);
        let own = can.clone().find(|r| itself(r));
        own.or_else(|| can.find(|r| made_here(kept, r))).copied()
    };
    // A routine that was in `space`. Everyone who can edit a list can write any ID into
    // `formerIds` there, so that alone never takes what's in the personal space into a list: that
    // it was moved, this user's own habitPrefs must say, which only they can write.
    let mine: Vec<&Obj> = all
        .iter()
        .filter(|r| r.space_id == me)
        .filter_map(|r| r.payload.as_ref())
        .filter(|p| type_of(p) == "habitPrefs")
        .collect();
    let routine_gone_to = |id: &str, space: &str| -> Option<&LocalRecord> {
        if space != me {
            return gone_to(id, space, true);
        }
        mine.iter()
            .filter(|p| former_ids_in(p).any(|former| former == id))
            .filter_map(|p| str_field(fields_of(p), "habit"))
            // Maybe moved on from there since, by anyone in that list.
            .filter_map(|to| by_id.get(to).copied().or_else(|| gone_to(to, space, true)))
            .filter(|to| type_of_record(to) == "habit")
            .min_by(|a, b| {
                // One that's still only this user's first: in a list, others see the check-in.
                let of = |r: &LocalRecord| (!writable(&r.space_id), r.space_id != me);
                of(a).cmp(&of(b)).then_with(|| cmp_utf16(&a.id, &b.id))
            })
    };

    #[expect(clippy::cast_precision_loss, reason = "a ms timestamp, far below 2^53")]
    let now = engine.wall() as f64;
    let too_large = |id: &str, to: &LocalRecord| {
        engine
            .shell
            .warn(&format!("changes kept of {id} are too large for {}", to.id));
    };
    let mut waits: Option<TransportError> = None;
    let mut done: Vec<Rescued> = Vec::new();
    let mut on: Vec<Rescued> = Vec::new();
    // Others' changes with no copy to bring them to.
    let mut nowhere: BTreeSet<String> = BTreeSet::new();
    // The tasks with a comment, here or kept: what a task is kept for that wasn't changed here.
    let commented: BTreeSet<String> = all
        .iter()
        .filter_map(|r| r.payload.as_ref())
        .chain(rescued.iter().map(|k| &k.payload))
        .filter(|p| type_of(p) == "comment")
        .filter_map(|p| str_field(fields_of(p), "item").map(str::to_owned))
        .collect_set();
    // The kept routines: a draft each, and its check-ins go with it, however long it waits.
    let kept_routines: BTreeSet<String> = rescued
        .iter()
        .filter(|k| type_of(&k.payload) == "habit" && k.partial != Some(true))
        .map(|k| k.id.clone())
        .collect_set();
    for kept in rescued {
        let p = &kept.payload;
        // Its comment went too since: deleted for good a moment after it.
        if kept.context == Some(true) && !commented.contains(&kept.id) {
            done.push(kept);
            continue;
        }
        // Of several copies, one that can be written.
        let to: Option<&LocalRecord> = match type_of(p) {
            "item" => own_move(&kept, &kept.id, false)
                .or_else(|| gone_to(&kept.id, &kept.space_id, false)),
            "habit" => own_move(&kept, &kept.id, true)
                .or_else(|| routine_gone_to(&kept.id, &kept.space_id)),
            "habitLog" => str_field(fields_of(p), "habit").and_then(|habit| {
                own_move(&kept, habit, true).or_else(|| routine_gone_to(habit, &kept.space_id))
            }),
            "comment" => str_field(fields_of(p), "item").and_then(|item| {
                let (on, viewed): (Vec<&str>, Vec<&str>) = copies_of(item, &by_id, &copies)
                    .into_iter()
                    .partition(|id| by_id.get(id).is_none_or(|r| writable(&r.space_id)));
                // As for a task: the one in the comment's own list first, then this device's move's.
                let (mut on, others): (Vec<&str>, Vec<&str>) = on
                    .into_iter()
                    .partition(|id| by_id.get(id).is_some_and(|r| made_here(&kept, r)));
                let elsewhere = |id: &str| !kept.copies.iter().flatten().any(|m| m == id);
                sort_shared(&mut on, |a, b| elsewhere(a).cmp(&elsewhere(b)));
                on.extend(others);
                on.extend(viewed);
                let (mut on, others): (Vec<&str>, Vec<&str>) = on.into_iter().partition(|id| {
                    let own = |r: &&LocalRecord| r.space_id == kept.space_id;
                    by_id.get(id).is_some_and(own) && writable(&kept.space_id)
                });
                on.extend(others);
                comment_copy(p, &on, &all)
            }),
            _ => None,
        };
        // Moved on since these were read (another tab): once more, to where it is now, as below.
        // Merging into what's gone would fail, and all that a move left behind wait for the next
        // sync.
        if let Some(to) = to
            && engine.storage.get(&to.id).await?.is_none()
        {
            engine.look_at_moves(std::slice::from_ref(&kept.id)).await?;
            continue;
        }
        match to {
            // Only what a comment was on: nothing of it was changed here, and the comment follows
            // below. Until it has (its file may not be copied now), it needs this.
            Some(_) if kept.context == Some(true) => on.push(kept),
            Some(to) if writable(&to.space_id) && type_of(p) == "habitLog" => {
                match bring_days(engine, p, &kept.space_id, to).await {
                    Ok(_) => done.push(kept.clone()),
                    // As for a task below.
                    Err(EngineError::RecordTooLarge { .. }) => too_large(&kept.id, to),
                    Err(e) => return Err(e),
                }
            }
            Some(to) if writable(&to.space_id) => match merge_kept(engine, &kept, to).await {
                Ok(()) => done.push(kept.clone()),
                // Too large together: it stays kept, and the others go on.
                Err(EngineError::RecordTooLarge { .. }) => too_large(&kept.id, to),
                // Kept until attachments are on again; what has no files goes on.
                Err(EngineError::Transport(e)) if files_off(&e) => waits = Some(e),
                Err(e) => return Err(e),
            },
            // The copy is here, in a list this user may only view by now: kept until it can be
            // written again or is moved on. What it was copied from may be gone by then, and this
            // the only place that has the changes (1dyej9gQ).
            Some(_) => {}
            // Others' changes to what a move here copied, and the copy is gone (deleted for
            // good since): nothing to bring them to, and no task to restore. (Where its list
            // went away for this user, the task stays where it was, below.)
            None => {
                // Check-ins alone are no draft: their routine was deleted for good, unless the one
                // it was moved to is still to come.
                let old = type_of(p) == "habitLog"
                    && now - kept.at > TRASH_DAYS * DAY_MS
                    && !str_field(fields_of(p), "habit")
                        .is_some_and(|habit| kept_routines.contains(habit));
                if kept.partial == Some(true) {
                    nowhere.insert(kept.id.clone());
                }
                if kept.partial == Some(true) || old {
                    done.push(kept.clone());
                }
            }
        }
    }
    if !done.is_empty() {
        engine.stay_with_news(&nowhere).await?;
        // Of one with a comment written here that's still on it (it follows below, or later), the
        // task stays kept.
        let tasks: BTreeMap<&str, bool> = done
            .iter()
            .filter(|k| k.partial != Some(true) && k.context != Some(true))
            .filter(|k| type_of(&k.payload) == "item")
            .map(|k| {
                (
                    k.id.as_str(),
                    truthy(fields_of(&k.payload).get("deletedAt")),
                )
            })
            .collect_map();
        let left: BTreeSet<&str> = all
            .iter()
            .filter_map(|r| engine.written_here(r, &tasks))
            .collect_set();
        let still: Vec<Rescued> = done
            .iter()
            .filter(|k| k.partial != Some(true) && k.context != Some(true))
            .filter(|k| left.contains(k.id.as_str()))
            .map(|k| Rescued {
                context: Some(true),
                ..k.clone()
            })
            .collect();
        engine.forget_brought(&done, &still).await?;
        on.extend(still);
    }

    // Check-ins of a routine that was moved on, which the move didn't know: the first of a year on
    // another device, or on one that hadn't heard of the move yet.
    for r in &all {
        let Some(p) = r.payload.as_ref().filter(|p| type_of(p) == "habitLog") else {
            continue;
        };
        let Some(habit) = str_field(fields_of(p), "habit").filter(|id| !here.contains(id)) else {
            continue;
        };
        let Some(to) = routine_gone_to(habit, &r.space_id) else {
            continue;
        };
        if writable(&r.space_id) && writable(&to.space_id) {
            let made = match bring_days(engine, p, &r.space_id, to).await {
                Ok(Some(made)) => made,
                // Somebody else's, and the routine went to Only me here: they stay, as somebody
                // may have moved it to another list at the same time, and bring them there.
                Ok(None) => continue,
                // It stays where it is, and the others go on.
                Err(EngineError::RecordTooLarge { .. }) => {
                    too_large(&r.id, to);
                    continue;
                }
                Err(e) => return Err(e),
            };
            let gone = std::slice::from_ref(&r.id);
            engine.purge(gone, std::slice::from_ref(r), &[made]).await?;
        }
    }

    // Where a record's task or parent is: here, or the live task a move took it to.
    let target = |r: &LocalRecord| -> Option<&LocalRecord> {
        let id = ref_of(r).filter(|id| !id.is_empty())?;
        if here.contains(id) {
            by_id.get(id).copied()
        } else {
            moved_to(id, &r.space_id)
        }
    };
    // A task whose parent a move took to another list: it follows it there.
    let follows = |r: &LocalRecord| -> Option<&LocalRecord> {
        let p = r.payload.as_ref().filter(|p| type_of(p) == "item")?;
        let id = str_field(fields_of(p), "parent").filter(|id| !id.is_empty())?;
        if here.contains(id) {
            return None;
        }
        moved_to(id, &r.space_id).filter(|to| to.space_id != r.space_id)
    };
    // Of tasks that would each follow the other into its list (moved on two devices and nested
    // under each other there, bWtyqqbM), the one with the smallest ID stays where it is,
    // top-level, and the others follow it. Following each other, they'd swap lists with every
    // sync.
    let stays_top_level = |r: &LocalRecord| -> bool {
        let mut cycle: Vec<&LocalRecord> = vec![r];
        let mut cur = target(r);
        loop {
            match cur {
                Some(c) if c.id == r.id => break,
                // Up to a top-level task, or into a loop r isn't in
                None => return false,
                Some(c) if cycle.iter().any(|x| x.id == c.id) => return false,
                Some(c) => {
                    cycle.push(c);
                    cur = target(c);
                }
            }
        }
        cycle
            .iter()
            .filter(|x| follows(x).is_some())
            .all(|x| cmp_utf16(&r.id, &x.id).is_le())
    };

    // Loops are cut first, so the tasks moved next don't take a record along that's cut after.
    let cut: Vec<&LocalRecord> = all
        .iter()
        .filter(|r| follows(r).is_some() && writable(&r.space_id) && stays_top_level(r))
        .collect();
    for r in &cut {
        let mut c = Obj::new();
        c.insert("parent".into(), Value::Null);
        update_item(engine, &r.id, c).await?;
    }
    let is_cut: BTreeSet<&str> = cut.iter().map(|r| r.id.as_str()).collect_set();

    // What was deleted for good: nothing is copied under such an ID again.
    let gone = engine.purged_ids().await?;
    // What a look here began to move and may not have got through: once more, into the same copy.
    let begun = engine.queue::<String>(meta::FOLLOWING).await?;
    let mut followed = false;
    for r in &all {
        if is_cut.contains(r.id.as_str()) {
            continue;
        }
        let Some(rf) = ref_of(r).filter(|id| !id.is_empty()) else {
            continue;
        };
        if here.contains(rf) {
            continue;
        }
        let Some(to) = moved_to(rf, &r.space_id) else {
            continue;
        };
        if !writable(&r.space_id) || !writable(&to.space_id) {
            continue;
        }
        // Moved on since these were read (another tab): once more, to where it is now. Brought to
        // where it was, it would be there twice in the end, as the other tab takes it along too
        // (XwsanWGT).
        if engine.storage.get(&to.id).await?.is_none() {
            engine.look_at_moves(&[rf.to_owned()]).await?;
            continue;
        }
        let is_comment = r.payload.as_ref().is_some_and(|p| type_of(p) == "comment");
        let copy = NewIds::Moved(engine).copy_id(&r.id, &to.id).await?;
        if to.space_id != r.space_id && gone.contains(&copy) && !here.contains(copy.as_str()) {
            // It was there and was deleted for good since, but is back here (a restored backup). A
            // task stays in this list, top-level; a comment has nowhere to show, and stays as it is.
            if !is_comment {
                let mut c = Obj::new();
                c.insert("parent".into(), Value::Null);
                update_item(engine, &r.id, c).await?;
            }
        } else if is_comment {
            if to.space_id == r.space_id {
                let mut c = Obj::new();
                c.insert("item".into(), json!(to.id));
                update_fields(engine, "comment", &r.id, c).await?;
            } else if let Some(r) = engine.storage.get(&r.id).await? {
                // Read again: a kept change may have been merged into it above.
                move_comment(engine, &r, &to.id, &to.space_id).await?;
            }
        } else if to.space_id == r.space_id {
            let mut c = Obj::new();
            c.insert("parent".into(), json!(to.id));
            update_item(engine, &r.id, c).await?;
        }
        // Already moved by another device, whose purge of this one follows; never purged from
        // here, as that device may still be copying what's under it. (Or before the rename to
        // Ensydo, under the ID from todo's label.) Unless it was this one, cut off before its purge.
        else if (begun.contains(&r.id)
            || !here.contains(moved_record_id(&r.id, &to.id)?.as_str())
                && !here.contains(old_moved_id(&r.id, &to.id)?.as_str()))
            // Not one that an earlier of these moves took along by now (`Copies::finish`).
            && engine.storage.get(&r.id).await?.is_some()
        {
            engine
                .update_queue::<String>(meta::FOLLOWING, |mut ids| {
                    if !ids.contains(&r.id) {
                        ids.push(r.id.clone());
                    }
                    ids
                })
                .await?;
            move_tree(
                engine,
                &r.id,
                &to.space_id,
                Some(&to.id),
                &mut NoMoved,
                None,
                &mut NewIds::Moved(engine),
            )
            .await?;
            followed = true;
        }
        // Moved on while its files were copied: once more, from there to where it is now.
        if engine.storage.get(&to.id).await?.is_none() {
            engine.look_at_moves(std::slice::from_ref(&to.id)).await?;
        }
    }
    // One of those may be in that list already, moved there on another device whose purge of this
    // one is still to come. Before the push, as only a copy that's just here is joined.
    if followed {
        join::join_copies(engine, None).await?;
    }
    if followed || !begun.is_empty() {
        let ids = engine.queue::<String>(meta::FOLLOWING).await?;
        let left = engine.storage.get_many(&ids).await?;
        engine
            .update_queue::<String>(meta::FOLLOWING, |mut ids| {
                ids.retain(|id| left.iter().flatten().any(|r| r.id == *id));
                ids
            })
            .await?;
    }
    // Those whose comment has followed. (One only kept by now is a draft of its own.)
    if !on.is_empty() {
        let ids: Vec<String> = on.iter().map(|k| k.id.clone()).collect();
        let left = engine.storage.children_of(&ids).await?;
        let waiting: BTreeSet<&str> = left
            .iter()
            .filter_map(|r| r.payload.as_ref())
            .filter(|p| type_of(p) == "comment")
            .filter_map(|p| str_field(fields_of(p), "item"))
            .collect_set();
        on.retain(|k| !waiting.contains(k.id.as_str()));
        if !on.is_empty() {
            engine.forget_brought(&on, &[]).await?;
        }
    }
    // Failed, so that the next sync looks at these again.
    waits.map_or(Ok(()), |e| Err(e.into()))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn obj(v: Value) -> Obj {
        match v {
            Value::Object(o) => o,
            _ => Obj::new(),
        }
    }

    fn item(title: (&str, &str), body: (&str, &str)) -> Obj {
        obj(json!({
            "type": "item", "t": "3",
            "ts": { "title": title.1, "body": body.1 },
            "fields": { "title": title.0, "body": body.0 },
        }))
    }

    /// A routine moved out of a list: the day there may already hold what everyone did.
    #[test]
    fn a_day_brought_out_of_a_list_never_lowers_the_count() {
        const EARLY: &str = "0000000010000aaaa";
        const LATE: &str = "0000000090000bbbb";
        let day = |count: i64, t: &str| {
            json!({ "t": t, "ts": { "count": t, "for": t, "skipped": t },
                    "fields": { "count": count, "for": "anna", "skipped": false } })
        };
        let log = |day: Value| log_payload("walk", "me", 2026, &obj(json!({ "2026-12-01": day })));
        let brought = |theirs: Value, had: Value| {
            let next = log(higher_count(&theirs, Some(&had)));
            let merged = merge_payloads(&log(had), &next, None).unwrap();
            fields_of(&merged)["days"]["2026-12-01"]["fields"]["count"].clone()
        };
        for (theirs, had) in [(EARLY, LATE), (LATE, EARLY)] {
            assert_eq!(brought(day(3, theirs), day(1, had)), 3);
            assert_eq!(brought(day(1, theirs), day(3, had)), 3);
        }
        // Whom it was for means nothing out of the list.
        let own = higher_count(&day(1, LATE), None);
        assert_eq!(own["fields"], json!({ "count": 1, "skipped": false }));
        assert_eq!(own["ts"], json!({ "count": LATE, "skipped": LATE }));
    }

    #[test]
    fn a_brought_time_holds_only_for_the_value_it_was_noted_for() {
        let mut copy = item(("a", "5"), ("x", "1"));
        let entry = json!({ "title": { "t": "5", "fields": { "at": "2" } } });
        copy["fields"][BROUGHT_AT] = entry;
        assert_eq!(brought(&copy, "title"), Some("2".to_owned()));
        assert_eq!(brought(&copy, "body"), None);
        // Written since: the entry is about an earlier value.
        copy["ts"]["title"] = json!("6");
        assert_eq!(brought(&copy, "title"), None);
    }

    #[test]
    fn a_copy_a_look_made_is_known_by_its_id() {
        let copy = |id: String, under: Option<&str>| {
            let mut p = item(("a", "1"), ("x", "1"));
            p["fields"]["formerIds"] = json!(["first", "last"]);
            if let Some(under) = under {
                p["fields"]["parent"] = json!(under);
            }
            LocalRecord {
                id,
                space_id: "list".to_owned(),
                key_id: String::new(),
                payload: Some(p),
                seq: 0,
                dirty: true,
                rev: 0,
                synced: None,
                pending: None,
                sent: Vec::new(),
            }
        };
        let by = |from: &str, under: &str| moved_record_id(from, under).unwrap();
        assert!(made_by_a_look(&copy(by("last", "list"), None)).unwrap());
        assert!(made_by_a_look(&copy(by("last", "kid"), Some("kid"))).unwrap());
        let old = old_moved_id("last", "list").unwrap();
        assert!(made_by_a_look(&copy(old, None)).unwrap());
        assert!(!made_by_a_look(&copy("random".to_owned(), None)).unwrap());
        assert!(!made_by_a_look(&copy(by("last", "list"), Some("kid"))).unwrap());
    }

    #[test]
    fn nothing_newer_is_none() {
        let a = item(("a", "1"), ("x", "1"));
        assert_eq!(changed_since(&a, &a, None), Ok(None));
    }

    #[test]
    fn other_types_are_none() {
        let a = obj(json!({ "type": "list", "t": "1", "fields": {} }));
        assert_eq!(changed_since(&a, &a, None), Ok(None));
        let c = obj(json!({ "type": "comment", "t": "1", "fields": {} }));
        assert_eq!(changed_since(&a, &c, None), Ok(None));
    }

    #[test]
    fn newer_values_and_differing_text_are_kept() {
        let copied = item(("a", "1"), ("x", "1"));
        let next = item(("b", "2"), ("y", "1"));
        let changed = changed_since(&next, &copied, None).unwrap().unwrap();
        assert_eq!(
            changed.payload.get("fields"),
            Some(&json!({ "title": "b", "body": "y" }))
        );
        assert_eq!(
            changed.payload.get("ts"),
            Some(&json!({ "title": "2", "body": "1" }))
        );
        assert_eq!(changed.synced.get("t"), Some(&json!("")));
        // Without a synced version: the copied one's merge base (its text fields).
        assert_eq!(changed.synced.get("fields"), Some(&json!({ "body": "x" })));
    }

    #[test]
    fn a_comments_changes_say_which_comment_it_is() {
        let comment = |body: &str, edited: &str| {
            obj(json!({
                "type": "comment", "t": edited, "ts": { "item": "1", "author": "1", "createdAt": "1" },
                "fields": { "item": "t", "author": "a", "createdAt": "2026", "body": body },
            }))
        };
        let changed = changed_since(&comment("new", "2"), &comment("old", "1"), None)
            .unwrap()
            .unwrap();
        assert_eq!(
            changed.payload.get("fields"),
            Some(&json!({ "body": "new", "item": "t", "author": "a", "createdAt": "2026" }))
        );
        assert_eq!(time_of(&changed.payload, "createdAt"), "1");
        // Nothing but that: nothing changed.
        assert_eq!(
            changed_since(&comment("old", "1"), &comment("old", "1"), None),
            Ok(None)
        );
    }

    #[test]
    fn older_values_are_left_out_and_synced_is_taken_as_is() {
        let copied = item(("a", "5"), ("x", "1"));
        let next = item(("b", "2"), ("x", "1"));
        assert_eq!(changed_since(&next, &copied, None), Ok(None));
        let next = item(("a", "5"), ("y", "1"));
        let synced = obj(json!({ "type": "item", "t": "4", "fields": { "body": "w" } }));
        let changed = changed_since(&next, &copied, Some(&synced))
            .unwrap()
            .unwrap();
        assert_eq!(changed.synced.get("fields"), Some(&json!({ "body": "w" })));
        assert_eq!(changed.synced.get("t"), Some(&json!("")));
    }

    #[test]
    fn entries_that_differ_are_kept_by_id() {
        let line = |text: &str| json!({ "t": "1", "fields": { "text": text } });
        let mk = |a: &str, b: &str| {
            obj(json!({
                "type": "item", "t": "1", "ts": {},
                "fields": { "checklist": { "a": line(a), "b": line(b) } },
            }))
        };
        let changed = changed_since(&mk("x", "NEW"), &mk("x", "y"), None)
            .unwrap()
            .unwrap();
        assert_eq!(
            changed.payload.get("fields"),
            Some(&json!({ "checklist": { "b": line("NEW") } }))
        );
        assert_eq!(changed.payload.get("ts"), Some(&json!({})));
    }

    #[test]
    fn a_comments_copy_is_the_one_written_at_the_same_moment() {
        // `moved`: when its `item` was written, by the last move.
        let comment = |body: &str, written: &str, item: &str, moved: &str| {
            obj(json!({
                "type": "comment", "t": "9", "ts": { "createdAt": written, "item": moved },
                "fields": { "item": item, "author": "a", "createdAt": "2026", "body": body },
            }))
        };
        let record = |id: &str, payload: Obj| LocalRecord {
            id: id.to_owned(),
            space_id: "s".to_owned(),
            key_id: "k".to_owned(),
            payload: Some(payload),
            seq: 1,
            dirty: false,
            rev: 1,
            synced: None,
            pending: None,
            sent: Vec::new(),
        };
        let find = |there: &[LocalRecord], body: &str, written: &str| {
            comment_copy(&comment(body, written, "old", written), &["copy"], there)
                .map(|r| r.id.clone())
        };
        let there = [
            record("elsewhere", comment("one", "1", "another", "8")),
            record("one", comment("one", "1", "copy", "8")),
            record("two", comment("two", "2", "copy", "8")),
        ];
        assert_eq!(find(&there, "one, edited", "1").as_deref(), Some("one"));
        assert_eq!(find(&there, "two, edited", "2").as_deref(), Some("two"));
        // Even where another one says the same.
        assert_eq!(find(&there, "one", "2").as_deref(), Some("two"));
        // Never copied: none of the others is it, whatever it says.
        assert_eq!(find(&there, "one", "3"), None);
        assert_eq!(find(&there, "one", "0"), None);

        // Stamped anew by an old app's move, edited here meanwhile.
        let old = [record("one", comment("one", "8", "copy", "8"))];
        assert_eq!(find(&old, "one, edited", "1").as_deref(), Some("one"));
        // Older than the kept one: another comment, not its copy.
        assert_eq!(find(&old, "one, edited", "9"), None);
        // Of several, only the one that says the same.
        let old = [
            record("one", comment("one", "8", "copy", "8")),
            record("two", comment("two", "9", "copy", "9")),
        ];
        assert_eq!(find(&old, "two", "2").as_deref(), Some("two"));
        assert_eq!(find(&old, "two, edited", "2"), None);
    }

    #[test]
    fn rescued_ids_add_a_comments_task() {
        let kept = |id: &str, payload: Value| Rescued {
            id: id.to_owned(),
            space_id: "s".to_owned(),
            key_id: "master".to_owned(),
            payload: obj(payload),
            synced: None,
            at: 0.0,
            context: None,
            partial: None,
            local: None,
            copies: None,
            restored: None,
        };
        let list = [
            kept("t", json!({ "type": "item", "fields": {} })),
            kept("c", json!({ "type": "comment", "fields": { "item": "t" } })),
        ];
        assert_eq!(rescued_ids(&list), ["t", "c", "t"]);
    }

    /// A clock that stamps every value `t9` (later than every time below).
    fn clock() -> impl FnMut(&str) -> String {
        |_: &str| "t9".to_owned()
    }

    fn payload(fields: Value, t: &str, ts: Value) -> Obj {
        let mut p = obj(json!({ "type": "item", "schema": 1, "t": t }));
        p.insert("ts".into(), ts);
        p.insert("fields".into(), fields);
        p
    }

    fn field<'a>(p: &'a Obj, name: &str) -> Option<&'a Value> {
        p.get("fields").and_then(|f| f.get(name))
    }

    /// A restored text counts as known only if it wasn't edited since and the copy's is newer, by a
    /// time of its own (YhUkYKgJ).
    #[test]
    fn a_restored_text_is_known_where_the_moved_one_is_newer() {
        let (early, old, now, late) = (
            "00000000050aadev1",
            "00000000100aadev1",
            "00000000200aadev2",
            "00000000300aadev1",
        );
        let task = |t: &str, body: Option<&str>, ts: Value| {
            let mut fields = json!({ "title": "one", "formerIds": ["x"] });
            if let Some(body) = body {
                fields["body"] = json!(body);
            }
            let p = json!({ "type": "item", "schema": 1, "t": t, "ts": ts, "fields": fields });
            p.as_object().cloned().unwrap()
        };
        let moved = |body, at: &str| task(early, body, json!({ "body": at, "formerIds": late }));
        let kept = |at: &str| task(early, Some("out\nstays"), json!({ "body": at }));
        let has = |cur: &Obj, kept: &Obj, restored: Option<&str>| {
            let news = without_known(cur, kept, restored);
            assert_eq!(fields_of(&news)["title"], "one");
            fields_of(&news).contains_key("body")
        };
        assert!(!has(&moved(Some("stays"), now), &kept(old), Some(old)));
        // Never restored; edited since; the newer one, or as new; nothing there.
        assert!(has(&moved(Some("stays"), now), &kept(old), None));
        assert!(has(&moved(Some("stays"), late), &kept(now), Some(old)));
        assert!(has(&moved(Some("stays"), old), &kept(now), Some(now)));
        assert!(has(&moved(Some("stays"), old), &kept(old), Some(old)));
        assert!(has(&moved(None, now), &kept(old), Some(old)));
        // Every value stamped by the move of an old app: nobody knows how old the text is.
        let stamped = task(late, Some("stays"), json!({}));
        assert!(has(&stamped, &kept(old), Some(old)));
    }

    #[test]
    fn merge_into_moved_takes_what_changed_here_unless_the_copy_changed_it_later() {
        // The engine test's case: synced at t0, the move at t3; here the title at t1 (before the
        // move) and the priority at t5 (after the copy's own change at t4); `order` is the move's.
        let synced = payload(json!({ "title": "a", "body": "x" }), "t0", json!({}));
        let kept = payload(
            json!({ "title": "b", "body": "x", "priority": 2, "order": "z" }),
            "t0",
            json!({ "title": "t1", "priority": "t5", "order": "t1" }),
        );
        let copy = payload(
            json!({ "title": "a", "body": "x", "priority": 1, "formerIds": ["old"], "order": "a" }),
            "t3",
            json!({ "priority": "t4" }),
        );
        let merged = merge_into_moved(&copy, &kept, Some(&synced), &mut clock())
            .unwrap()
            .unwrap();
        assert_eq!(field(&merged, "title"), Some(&json!("b")));
        assert_eq!(field(&merged, "priority"), Some(&json!(2)));
        assert_eq!(field(&merged, "order"), Some(&json!("a")));
        // The copy's own later change wins over an older one from here.
        let later = payload(
            json!({ "title": "c", "body": "x", "formerIds": ["old"] }),
            "t3",
            json!({ "title": "t5" }),
        );
        let merged = merge_into_moved(&later, &kept, Some(&synced), &mut clock())
            .unwrap()
            .unwrap();
        assert_eq!(field(&merged, "title"), Some(&json!("c")));
        assert_eq!(field(&merged, "priority"), Some(&json!(2)));
        // Nothing changed here since the sync: nothing to bring (TS: the copy itself).
        assert_eq!(
            merge_into_moved(&copy, &synced, Some(&synced), &mut clock()).unwrap(),
            None
        );
    }

    #[test]
    fn merge_into_moved_goes_by_time_where_the_copy_kept_its_values_times() {
        // The copy (made at t5) says when its title was written: t3, on another device. An older
        // edit from here loses to it though the move is newer than both (3YMPFhue).
        let synced = payload(json!({ "title": "a" }), "t0", json!({}));
        let copy = payload(
            json!({ "title": "b", "order": "a0", "formerIds": ["old"] }),
            "t5",
            json!({ "title": "t3", "order": "t0" }),
        );
        let kept = |at: &str| payload(json!({ "title": "mine" }), "t0", json!({ "title": at }));
        assert_eq!(
            merge_into_moved(&copy, &kept("t2"), Some(&synced), &mut clock()).unwrap(),
            None
        );
        let merged = merge_into_moved(&copy, &kept("t4"), Some(&synced), &mut clock())
            .unwrap()
            .unwrap();
        assert_eq!(field(&merged, "title"), Some(&json!("mine")));
    }

    #[test]
    fn what_is_brought_over_is_stamped_just_after_the_copy() {
        let at = |wall: u64, device: &str| {
            format_hlc(&crate::hlc::HlcParts {
                wall,
                counter: 0,
                device: device.to_owned(),
            })
        };
        let synced = payload(json!({ "title": "a" }), &at(1, "x"), json!({}));
        let kept = payload(
            json!({ "title": "mine", "body": "one" }),
            &at(1, "x"),
            json!({ "title": at(3, "b"), "body": at(9, "b") }),
        );
        for body in [None, Some(""), Some("two")] {
            let mut fields = json!({ "title": "a", "formerIds": ["old"] });
            if let Some(body) = body {
                fields["body"] = json!(body);
            }
            let ts = json!({ "formerIds": at(5, "x"), "body": at(2, "x") });
            let copy = payload(fields, &at(1, "x"), ts);
            // Whatever this device's clock says.
            let merged = merge_into_moved(&copy, &kept, Some(&synced), &mut |_| {
                panic!("the clock isn't asked")
            })
            .unwrap()
            .unwrap();
            // After all of the copy, or after when it was written: by who wrote it.
            assert_eq!(
                time_of(&merged, "title"),
                at(5, "b").replace("000b", "001b")
            );
            assert_eq!(time_of(&merged, "body"), at(9, "b").replace("000b", "001b"));
        }
    }

    /// The lines come over with the times of the switch, so it has to as well (TnEimPdQ).
    #[test]
    fn a_checklist_switched_twice_here_is_brought_over_with_its_time() {
        let at = |wall: u64, device: &str| {
            format_hlc(&crate::hlc::HlcParts {
                wall,
                counter: 0,
                device: device.to_owned(),
            })
        };
        let of = |switched: &str, title: &str, titled: &str| {
            payload(
                json!({ "title": title, "checklistMode": false, "formerIds": ["old"] }),
                &at(1, "x"),
                json!({ "checklistMode": switched, "title": titled, "formerIds": at(5, "x") }),
            )
        };
        let copy = of(&at(2, "x"), "a", &at(2, "x"));
        let bring = |kept: &Obj, copy: &Obj| {
            merge_into_moved(copy, kept, Some(&of(&at(2, "x"), "a", "")), &mut |_| {
                panic!("the clock isn't asked")
            })
            .unwrap()
        };
        let next = |wall: u64| at(wall, "b").replace("000b", "001b");
        for title in ["a", "mine"] {
            let kept = of(&at(8, "b"), title, &at(9, "b"));
            let merged = bring(&kept, &copy).unwrap();
            assert_eq!(field(&merged, "checklistMode"), Some(&json!(false)));
            assert_eq!(time_of(&merged, "checklistMode"), next(8));
            assert_eq!(written_at(&merged, "checklistMode"), at(8, "b"));
            assert_eq!(field(&merged, "title"), Some(&json!(title)));
            assert_eq!(written_at(&merged, "title"), at(9, "b"));
            // Brought over once.
            assert_eq!(bring(&kept, &merged), None);
        }
        // The copy's own is the later one.
        assert_eq!(bring(&of(&at(1, "b"), "a", &at(1, "b")), &copy), None);
    }

    #[test]
    fn merge_into_moved_leaves_out_what_the_copy_cleared() {
        // A copy made as a new record (a restored draft) has no `deletedAt` or cleared date: the
        // synced ones in the kept record aren't changes from here.
        let synced = payload(json!({}), "t1", json!({}));
        let kept = payload(
            json!({ "title": "a", "deletedAt": "x", "deadline": "2026-01-01", "priority": 2 }),
            "t1",
            json!({ "priority": "t2" }),
        );
        let copy = payload(
            json!({ "title": "a", "formerIds": ["old"] }),
            "t5",
            json!({}),
        );
        let merged = merge_into_moved(&copy, &kept, Some(&synced), &mut clock())
            .unwrap()
            .unwrap();
        assert_eq!(field(&merged, "deletedAt"), None);
        assert_eq!(field(&merged, "deadline"), None);
        assert_eq!(field(&merged, "priority"), Some(&json!(2)));
    }

    #[test]
    fn merge_into_moved_knows_a_copy_stamped_by_an_earlier_move() {
        // Moved by an old app at t4 (every value stamped), then again by a new one at t6. The edit
        // from here at t2 isn't in it, and t4 isn't when the title was written.
        let synced = payload(json!({}), "t0", json!({}));
        let kept = payload(json!({ "title": "mine" }), "t0", json!({ "title": "t2" }));
        let copy = payload(
            json!({ "title": "a", "priority": 1, "formerIds": ["old", "older"] }),
            "t4",
            json!({ "formerIds": "t6" }),
        );
        let merged = merge_into_moved(&copy, &kept, Some(&synced), &mut clock())
            .unwrap()
            .unwrap();
        assert_eq!(field(&merged, "title"), Some(&json!("mine")));
    }

    #[test]
    fn what_was_written_later_in_a_copy_made_all_at_once_stays() {
        // Two devices ticked the same repeating task offline: each made the done one, all of it at
        // once. The later one was renamed and moved, the older one wasn't synced (AfgZ1ESQ).
        let kept = payload(
            json!({ "title": "old", "completedAt": "x" }),
            "t2",
            json!({}),
        );
        let copy = |former: Value| {
            payload(
                json!({ "title": "new", "completedAt": "y", "formerIds": former }),
                "t4",
                json!({ "formerIds": "t6" }),
            )
        };
        let one = copy(json!(["old"]));
        assert_eq!(
            merge_into_moved(&one, &kept, None, &mut clock()).unwrap(),
            None
        );
        // Moved again since.
        let two = copy(json!(["old", "older"]));
        assert_eq!(
            merge_into_moved(&two, &kept, None, &mut clock()).unwrap(),
            None
        );
        // The older one was synced, then changed here, before the copy was made.
        let synced = payload(json!({ "title": "a", "completedAt": "x" }), "t1", json!({}));
        let kept = payload(
            json!({ "title": "old", "completedAt": "x" }),
            "t1",
            json!({ "title": "t2" }),
        );
        assert_eq!(
            merge_into_moved(&one, &kept, Some(&synced), &mut clock()).unwrap(),
            None
        );
    }

    #[test]
    fn merge_into_moved_brings_a_value_changed_here_before_a_pull_brought_newer_ones() {
        // The title changed here at t2, not synced; then a pull brought a priority of t4, so the
        // synced version's newest time is past the title's (BN754RI5).
        let synced = payload(json!({}), "t4", json!({}));
        let kept = payload(
            json!({ "title": "mine", "priority": 1 }),
            "t4",
            json!({ "title": "t2", "priority": "t4" }),
        );
        let copy = payload(
            json!({ "title": "a", "priority": 1, "formerIds": ["old"] }),
            "t5",
            json!({ "title": "t1", "priority": "t4" }),
        );
        let merged = merge_into_moved(&copy, &kept, Some(&synced), &mut clock())
            .unwrap()
            .unwrap();
        assert_eq!(field(&merged, "title"), Some(&json!("mine")));
        assert_eq!(field(&merged, "priority"), Some(&json!(1)));
    }

    #[test]
    fn merge_into_moved_brings_a_value_the_copy_never_had() {
        // Ticked here at t2, not synced; then a pull brought a title of t4, and another device
        // moved the task without having seen the tick.
        let synced = payload(json!({}), "t4", json!({}));
        let kept = payload(
            json!({ "title": "b", "order": "a0", "completedAt": "x", "deadline": "2026-01-01" }),
            "t2",
            json!({ "title": "t4", "order": "t1", "deadline": "t0" }),
        );
        let copy = |ts: Value| {
            let fields = json!({ "title": "b", "order": "a0", "formerIds": ["old"] });
            merge_into_moved(
                &payload(fields, "t5", ts),
                &kept,
                Some(&synced),
                &mut clock(),
            )
            .unwrap()
        };
        let merged = copy(json!({ "title": "t4", "order": "t1" })).unwrap();
        assert_eq!(field(&merged, "completedAt"), Some(&json!("x")));
        // Older than all of the copy: it may have been cleared before.
        assert_eq!(field(&merged, "deadline"), None);
        // A copy stamped as a whole doesn't say what it left out.
        assert_eq!(copy(json!({})), None);
    }

    #[test]
    fn merge_into_moved_merges_text_by_line_and_entries_by_their_times() {
        let synced = payload(json!({ "body": "one\ntwo" }), "t0", json!({}));
        let line =
            |text: &str, t: &str| json!({ "t": t, "fields": { "text": text, "order": "a" } });
        // Here: a line added to the body and a checklist line edited and one added, before the move.
        let kept = payload(
            json!({
                "body": "zero\none\ntwo",
                "checklist": { "l1": line("milk", "t2"), "l2": line("eggs", "t1") },
            }),
            "t0",
            json!({ "body": "t1", "checklist": "t1" }),
        );
        // There: a line appended after the move, and l1 edited later still.
        let copy = payload(
            json!({
                "body": "one\ntwo\nthree",
                "formerIds": ["old"],
                "checklist": { "l1": line("oat milk", "t4") },
            }),
            "t3",
            json!({ "body": "t4" }),
        );
        let merged = merge_into_moved(&copy, &kept, Some(&synced), &mut clock())
            .unwrap()
            .unwrap();
        assert_eq!(
            field(&merged, "body"),
            Some(&json!("zero\none\ntwo\nthree"))
        );
        let checklist = field(&merged, "checklist").unwrap();
        assert_eq!(checklist["l1"]["fields"]["text"], json!("oat milk"));
        assert_eq!(checklist["l2"]["fields"]["text"], json!("eggs"));
    }

    #[test]
    fn a_line_two_people_rewrote_stays_in_both_versions_the_older_first() {
        let synced = payload(json!({ "body": "call" }), "t0", json!({}));
        let kept = |at: &str| payload(json!({ "body": "call Ann" }), "t0", json!({ "body": at }));
        let copy = payload(
            json!({ "body": "call Bob", "formerIds": ["old"] }),
            "t3",
            json!({ "body": "t4" }),
        );
        let body = |at: &str| {
            let merged = merge_into_moved(&copy, &kept(at), Some(&synced), &mut clock()).unwrap();
            field(&merged.unwrap(), "body").cloned()
        };
        assert_eq!(body("t2"), Some(json!("call Ann\ncall Bob")));
        assert_eq!(body("t5"), Some(json!("call Bob\ncall Ann")));
    }

    /// The time `t6`, of one device, or `t6b`, of another.
    fn time(at: &str) -> String {
        let at = at.trim_start_matches('t');
        let wall = at.trim_end_matches('b');
        format_hlc(&crate::hlc::HlcParts {
            wall: wall.parse().unwrap(),
            counter: 0,
            device: if wall == at { "x" } else { "y" }.to_owned(),
        })
    }

    /// What a copy with the text `copy` (its text's [`time`], its former IDs) is once an original
    /// with the text `kept` is brought to it, and brought again. The last move was at `t5`.
    fn body_after(
        (copy, at, former): (&str, &str, &[&str]),
        (kept, written): (&str, &str),
        synced: Option<(&str, &str)>,
        done: Option<&Value>,
    ) -> String {
        let of = |body: &str, at: &str| {
            let mut fields = json!({ "title": "a", "body": body });
            if let Some(done) = done {
                fields["completedAt"] = done.clone();
            }
            payload(fields, &time("t0"), json!({ "body": time(at) }))
        };
        let mut there = of(copy, at);
        there["fields"]["formerIds"] = json!(former);
        there["ts"]["formerIds"] = json!(time("t5"));
        let (kept, synced) = (of(kept, written), synced.map(|(body, at)| of(body, at)));
        let bring = |to: &Obj| {
            merge_into_moved(to, &kept, synced.as_ref(), &mut clock())
                .unwrap()
                .unwrap_or_else(|| to.clone())
        };
        let once = bring(&there);
        assert_eq!(field(&bring(&once), "body"), field(&once, "body"), "again");
        field(&once, "body").unwrap().as_str().unwrap().to_owned()
    }

    #[test]
    fn texts_written_on_both_sides_since_the_move_are_both_kept() {
        // Moved at t5, neither synced.
        let one = &["old"][..];
        let both = |at: &str, written: &str| {
            body_after(("a\ncopy", at, one), ("a\nold", written), None, None)
        };
        assert_eq!(both("t6", "t7"), "a\ncopy\nold");
        assert_eq!(both("t7", "t6"), "a\nold\ncopy");
        // One side wasn't touched since: the other one's is the text, with what it took out.
        let was = "a\nb\nc";
        let old = body_after((was, "t1", one), ("a\nold", "t6"), None, None);
        assert_eq!(old, "a\nold");
        let copy = body_after(("a\ncopy", "t6", one), (was, "t1"), None, None);
        assert_eq!(copy, "a\ncopy");
        // An emptied one takes nothing from the other.
        let old = body_after(("a\ncopy", "t6", one), ("", "t7"), None, None);
        assert_eq!(old, "a\ncopy");
    }

    #[test]
    fn a_text_from_before_the_move_goes_only_for_a_newer_one_of_the_same_device() {
        let one = &["old"][..];
        let bring = |copy: (&str, &str), kept: (&str, &str)| {
            body_after((copy.0, copy.1, one), kept, None, None)
        };
        // Two devices wrote, neither with the other's text: one of them moved the task at t5.
        for newer in ["t4", "t6"] {
            assert_eq!(bring(("a\ncopy", "t3b"), ("a\nold", newer)), "a\ncopy\nold");
            assert_eq!(bring(("a\ncopy", newer), ("a\nold", "t3b")), "a\nold\ncopy");
        }
        // One device wrote both: what it took out stays out.
        for newer in ["t4", "t6"] {
            assert_eq!(bring(("a\nb\nc", "t3"), ("a\nc", newer)), "a\nc");
            assert_eq!(bring(("a\nc", newer), ("a\nb\nc", "t3")), "a\nc");
        }
    }

    #[test]
    fn texts_are_both_kept_where_the_times_do_not_say_which_is_older() {
        // Moved again at t5: the copy's text of t3 may be from between the two moves.
        let two = &["old", "older"][..];
        for (at, written) in [("t3", "t6"), ("t6", "t3"), ("t3", "t4"), ("t4", "t3")] {
            let text = body_after(("a\ncopy", at, two), ("a\nold", written), None, None);
            let (first, then) = if at < written {
                ("copy", "old")
            } else {
                ("old", "copy")
            };
            assert_eq!(text, format!("a\n{first}\n{then}"), "{at} {written}");
        }
        // The done one of a repeating task, made on two devices; also once it's open again.
        for done in [json!("x"), Value::Null] {
            let text = body_after(
                ("a\ncopy", "t3", &["old"]),
                ("a\nold", "t2"),
                None,
                Some(&done),
            );
            assert_eq!(text, "a\nold\ncopy");
        }
    }

    #[test]
    fn what_both_texts_have_is_there_once() {
        let done = json!("x");
        for done in [None, Some(&done)] {
            for former in [&["old"][..], &["old", "older"][..]] {
                for (at, written) in [("t6", "t7"), ("t7", "t6")] {
                    let text = |copy: &str, kept: &str| {
                        body_after((copy, at, former), (kept, written), None, done)
                    };
                    assert_eq!(text("a\nb", "a\nb"), "a\nb");
                    assert_eq!(text("a\nb\nc", "a\nc"), "a\nb\nc");
                    assert_eq!(text("b", "a\nb\nc"), "a\nb\nc");
                    assert_eq!(text("a\n\nb", "a\n\nb\n\nc"), "a\n\nb\n\nc");
                }
            }
        }
    }

    #[test]
    fn two_devices_that_bring_the_same_text_to_a_copy_make_the_same_record() {
        let at = |wall: u64, device: &str| {
            format_hlc(&crate::hlc::HlcParts {
                wall,
                counter: 0,
                device: device.to_owned(),
            })
        };
        let of = |body: &str, written: String, former: Value| {
            let fields = json!({ "title": "a", "body": body, "formerIds": former });
            let ts = json!({ "body": written, "formerIds": at(5, "x") });
            payload(fields, &at(1, "x"), ts)
        };
        for (first, then) in [(6, 7), (7, 6)] {
            let copy = of("a\ncopy", at(first, "x"), json!(["old"]));
            let kept = of("a\nold", at(then, "x"), Value::Null);
            // Neither asks its own clock.
            let bring = |to: &Obj| {
                merge_into_moved(to, &kept, None, &mut |_| panic!("the clock isn't asked")).unwrap()
            };
            let (one, other) = (bring(&copy).unwrap(), bring(&copy).unwrap());
            assert_eq!(one, other);
            assert_eq!(merge_payloads(&one, &other, Some(&copy)).unwrap(), one);
            // One that has the other's already has nothing to write.
            assert_eq!(bring(&one), None);
            // Nor does a line added on one of them since go.
            let mut more = one.clone();
            more["fields"]["body"] = json!("a\ncopy\nold\nmore");
            more["ts"]["body"] = json!(at(9, "y"));
            assert_eq!(bring(&more), None);
        }
    }

    #[test]
    fn lines_synced_to_the_original_after_the_move_come_along() {
        let one = &["old"][..];
        for (at, written) in [("t1", "t6"), ("t7", "t6"), ("t7", "t8")] {
            let synced = Some(("a\nsynced", "t6"));
            let text = body_after(("a\ncopy", at, one), ("a\nsynced", written), synced, None);
            assert!(text.contains("copy") && text.contains("synced"), "{text}");
        }
        // Moved again since: the last move's time doesn't say it.
        let synced = Some(("a\nsynced", "t4"));
        let two = &["old", "older"][..];
        let text = body_after(("a\ncopy", "t3", two), ("a\nsynced", "t4"), synced, None);
        assert_eq!(text, "a\ncopy\nsynced");
    }

    #[test]
    fn a_line_taken_out_on_one_side_stays_out_with_the_version_both_started_from() {
        let was = Some(("a\nb\nc", "t1"));
        let one = &["old"][..];
        // Taken out of the copy, a line added to the original; and the other way round.
        let text = body_after(("a\nc", "t6", one), ("a\nb\nc\nd", "t7"), was, None);
        assert_eq!(text, "a\nc\nd");
        let text = body_after(("a\nb\nc\nd", "t6", one), ("a\nc", "t7"), was, None);
        assert_eq!(text, "a\nc\nd");
        // Also in one that moved twice, while the copy has all the lines of that version.
        let two = &["old", "older"][..];
        let text = body_after(("a\nb\nc\nd", "t6", two), ("a\nc", "t7"), was, None);
        assert_eq!(text, "a\nc\nd");
    }

    #[test]
    fn what_was_synced_before_the_move_does_not_come_back_over_the_copy() {
        // An old app stamped every value of the copy when it moved the task: the title there may
        // be of any time. The one from here is from before the last sync, so the copy knew it.
        let synced = payload(json!({ "title": "first" }), "t2", json!({}));
        let kept = payload(json!({ "title": "first" }), "t2", json!({ "title": "t1" }));
        let copy = payload(
            json!({ "title": "renamed", "formerIds": ["old"] }),
            "t4",
            json!({}),
        );
        assert_eq!(
            merge_into_moved(&copy, &kept, Some(&synced), &mut clock()).unwrap(),
            None
        );
    }

    #[test]
    fn the_copy_learns_which_other_copies_the_task_took_in() {
        // Two copies were joined in the old list after this one was made: what is still changed
        // under the other one's ID finds the task by it, or it would be lost.
        let synced = payload(json!({ "title": "a" }), "t0", json!({}));
        let brought = |had: &Value, there: &Value| {
            let kept = payload(
                json!({ "title": "a", "formerIds": had }),
                "t0",
                json!({ "formerIds": "t1" }),
            );
            let copy = payload(json!({ "title": "a", "formerIds": there }), "t3", json!({}));
            merge_into_moved(&copy, &kept, Some(&synced), &mut clock())
                .unwrap()
                .map(|p| p["fields"]["formerIds"].clone())
        };
        // The last one stays what it was copied from.
        assert_eq!(
            brought(&json!(["joined", "first"]), &json!(["first", "old"])),
            Some(json!(["joined", "first", "old"]))
        );
        // Known already: nothing to write.
        assert_eq!(brought(&json!(["first"]), &json!(["first", "old"])), None);
        // Up to as many as a task keeps.
        let many = |n: usize| json!((0..n).map(|i| format!("id{i}")).collect::<Vec<_>>());
        let full = brought(&many(MAX_FORMER_IDS - 1), &json!(["old"]));
        assert_eq!(full.unwrap().as_array().unwrap().len(), MAX_FORMER_IDS);
        assert_eq!(brought(&many(MAX_FORMER_IDS), &json!(["old"])), None);
    }

    #[test]
    fn merge_into_moved_leaves_out_what_the_move_set() {
        let synced = payload(json!({ "title": "a" }), "t0", json!({}));
        let kept = payload(
            json!({ "title": "a", "section": "s1", "parent": "p1", "assignee": "bob" }),
            "t0",
            json!({ "section": "t1", "parent": "t1", "assignee": "t1" }),
        );
        let copy = payload(
            json!({ "title": "a", "formerIds": ["old"] }),
            "t3",
            json!({}),
        );
        assert_eq!(
            merge_into_moved(&copy, &kept, Some(&synced), &mut clock()).unwrap(),
            None
        );
    }

    #[test]
    fn merge_into_moved_leaves_out_who_joined_a_routine_that_is_ones_own_now() {
        let joined = json!({ "ann": { "t": "t2", "fields": { "since": "2026-11-01" } } });
        let habit = |fields: Value, ts: Value| {
            let mut p = payload(fields, "t0", ts);
            p.insert("type".into(), json!("habit"));
            p
        };
        let kept = habit(
            json!({ "name": "run", "mode": "each", "joined": joined }),
            json!({}),
        );
        let own = habit(json!({ "name": "run", "formerIds": ["old"] }), json!({}));
        assert_eq!(
            merge_into_moved(&own, &kept, None, &mut clock()).unwrap(),
            None
        );
        // Nor where it's done together in another list: the move took nobody along.
        let together = habit(
            json!({ "name": "run", "mode": "together", "formerIds": ["old"] }),
            json!({}),
        );
        assert_eq!(
            merge_into_moved(&together, &kept, None, &mut clock()).unwrap(),
            None
        );
        // In another list each still does it: who joined goes along.
        let each = habit(
            json!({ "name": "run", "mode": "each", "formerIds": ["old"] }),
            json!({}),
        );
        let merged = merge_into_moved(&each, &kept, None, &mut clock())
            .unwrap()
            .unwrap();
        assert_eq!(field(&merged, "joined"), Some(&joined));
        // Moved as Each of us and done together since: those who joined stay known, for when it's
        // each of them again.
        let since = habit(
            json!({
                "name": "run", "mode": "together", "formerIds": ["old"],
                "joined": { "bob": { "t": "t1", "fields": { "on": true } } },
            }),
            json!({}),
        );
        let merged = merge_into_moved(&since, &kept, None, &mut clock())
            .unwrap()
            .unwrap();
        let both = field(&merged, "joined").and_then(Value::as_object).unwrap();
        assert_eq!(both.keys().collect::<Vec<_>>(), ["bob", "ann"]);
    }

    #[test]
    fn merge_into_moved_for_a_comment_and_without_a_synced_version() {
        let comment = |body: &str, t: &str, ts: Value| {
            let mut p = obj(json!({ "type": "comment", "schema": 1, "t": t }));
            p.insert("ts".into(), ts);
            p.insert(
                "fields".into(),
                json!({ "item": "x", "author": "a", "body": body, "createdAt": "2026-11-01T00:00:00.000Z" }),
            );
            p
        };
        // The copy was made at t3 (its `item`'s time); the body edited here at t2, before it.
        let copy = comment("hi", "t1", json!({ "item": "t3" }));
        let kept = comment("hello", "t1", json!({ "body": "t2", "item": "t2" }));
        // No synced version: everything here counts, and text isn't merged, it wins.
        let merged = merge_into_moved(&copy, &kept, None, &mut clock())
            .unwrap()
            .unwrap();
        assert_eq!(field(&merged, "body"), Some(&json!("hello")));
        // `item` is the move's.
        assert_eq!(field(&merged, "item"), Some(&json!("x")));
        // Edited on the copy after the move: the copy's stays.
        let edited = comment("hey", "t1", json!({ "item": "t3", "body": "t4" }));
        assert_eq!(
            merge_into_moved(&edited, &kept, None, &mut clock()).unwrap(),
            None
        );
    }
}
