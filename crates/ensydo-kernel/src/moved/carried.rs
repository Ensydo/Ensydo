//! Which versions of a task's notes were brought over to it from where it was before (2YpxOSV5).
//!
//! Two devices may each bring the same version over and write on below it. The last version both had
//! synced doesn't have its lines then, so a merge from that one took them for written twice. The
//! task names what was brought over, by a hash; the text itself stays on the device that brought it
//! ([`CarriedText`]), until the task is synced.
//!
//! A name says that a version came here, never that its lines are still there: names merge by
//! themselves, while the text may come from one side whole. So a line counts as one both have only
//! if it's in both texts now, and what comes of it is checked against the merge without it
//! ([`merge_sharing`]): it may leave out a line that would be there twice, never one that would be
//! gone.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::{BROUGHT_AT, lines_of_both};
use crate::calendar::hash_of;
use crate::diff3::common_places;
use crate::hlc::parse_hlc;
use crate::js::cmp_utf16;
use crate::merge::{MergeError, Obj, lines_of, merge_entry, merge_text, texts_merged, time_of};
use crate::repo::{fields_of, str_field, type_of};
use crate::sorted::{CollectSorted as _, sort_shared};
use crate::sync::engine::{Result as EngineResult, SyncEngine, meta};
use crate::sync::shell::Shell;
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;

/// The text this is for. (A comment's is last write wins: it's never merged.)
pub(super) const NOTES: &str = "body";

/// How many versions a task names: the newest.
const MAX_NAMES: usize = 5;

/// How many texts a device keeps at most: the newest.
const MAX_TEXTS: usize = 20;

/// How many bytes they have at most, together.
const MAX_TEXT_BYTES: usize = 1_000_000;

/// How many lines [`turned_round`] compares with each other at most.
const MAX_TURNED: usize = 1_000;

/// A version of a task's notes that this device brought over to where the task is now. In the
/// device's own store only, as long as a task that isn't synced names it.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CarriedText {
    /// Its hash ([`hash_of`]), by which the task names it.
    hash: String,
    /// The list of the task it was brought to.
    pub(crate) space_id: String,
    /// The text.
    text: String,
}

/// As many of `texts` as a device keeps: the newest, which are the last.
fn newest_texts(mut texts: Vec<CarriedText>) -> Vec<CarriedText> {
    let mut bytes = 0_usize;
    let fits = |t: &&CarriedText| {
        bytes = bytes.saturating_add(t.text.len());
        bytes <= MAX_TEXT_BYTES
    };
    let kept = (texts.iter().rev().take(MAX_TEXTS))
        .take_while(fits)
        .count();
    texts.drain(..texts.len().saturating_sub(kept));
    texts
}

/// The versions of its notes that a task says were brought over to it: when each was written, by
/// its hash. They're properties of the notes' entry in [`BROUGHT_AT`], one each, so that the ones of
/// two versions of the task all stay in a merge.
pub(crate) fn names(p: &Obj) -> BTreeMap<&str, &str> {
    let entry = (type_of(p) == "item")
        .then(|| fields_of(p).get(BROUGHT_AT)?.get(NOTES)?.get("fields"))
        .flatten()
        .and_then(Value::as_object);
    entry
        .into_iter()
        .flatten()
        .filter(|(hash, _)| hash.len() == 32 && hash.bytes().all(|b| b.is_ascii_hexdigit()))
        .filter_map(|(hash, t)| Some((hash.as_str(), t.as_str()?)))
        .collect_map()
}

/// `entry` with its newest names only, the same ones on every device.
fn newest_names(mut entry: Obj, names: &BTreeMap<&str, &str>) -> Obj {
    let mut all: Vec<(&str, &str)> = names.iter().map(|(hash, t)| (*hash, *t)).collect();
    sort_shared(&mut all, |(h, t), (g, u)| {
        cmp_utf16(u, t).then_with(|| h.cmp(g))
    });
    for (hash, _) in all.iter().skip(MAX_NAMES) {
        for part in ["fields", "ts"] {
            if let Some(Value::Object(part)) = entry.get_mut(part) {
                part.shift_remove(*hash);
            }
        }
    }
    entry
}

/// The entry of `copy`'s notes in [`BROUGHT_AT`] once `kept`'s, written at `written`, are brought over
/// to it: with what either names already. `None` where that time isn't an HLC's.
///
/// Its own time is that of the version, which is never the one the notes get in the copy (a step
/// later): an app from before this would take the notes for a value brought over, and what was
/// written elsewhere meanwhile for older than it is.
pub(super) fn named(copy: &Obj, kept: &Obj, written: &str) -> Result<Option<Obj>, MergeError> {
    let text = str_field(fields_of(kept), NOTES).unwrap_or_default();
    if type_of(kept) != "item" || text.is_empty() || parse_hlc(written).is_err() {
        return Ok(None);
    }
    let mut fields = Obj::new();
    fields.insert("at".to_owned(), json!(written));
    fields.insert(hash_of(text), json!(written));
    let mut entry = Obj::new();
    entry.insert("t".to_owned(), json!(written));
    entry.insert("fields".to_owned(), Value::Object(fields));
    for p in [kept, copy] {
        let there = fields_of(p).get(BROUGHT_AT).and_then(|b| b.get(NOTES));
        if let Some(there) = there.and_then(Value::as_object) {
            entry = merge_entry(there, &entry)?;
        }
    }
    let mut p = Obj::new();
    p.insert("type".to_owned(), json!("item"));
    p.insert(
        "fields".to_owned(),
        json!({ BROUGHT_AT: { NOTES: entry.clone() } }),
    );
    Ok(Some(newest_names(entry, &names(&p))))
}

/// The versions that both `a` and `b` name, the newest first, as far as their text is known here:
/// as one of `texts`, or as what one of the two has now, unchanged.
pub(super) fn shared<'t>(a: &'t Obj, b: &'t Obj, texts: &'t [CarriedText]) -> Vec<&'t str> {
    let (in_a, in_b) = (names(a), names(b));
    if in_a.is_empty() && in_b.is_empty() {
        return Vec::new();
    }
    let own = |p: &'t Obj| {
        let text = str_field(fields_of(p), NOTES).unwrap_or_default();
        (hash_of(text), text)
    };
    let (own_a, own_b) = (own(a), own(b));
    let has = |names: &BTreeMap<&str, &str>, own: &(String, &str), hash: &str| {
        names.contains_key(hash) || own.0 == hash
    };
    let mut both: Vec<(&str, &str)> = (in_a.iter().chain(&in_b))
        .filter(|(hash, _)| has(&in_a, &own_a, hash) && has(&in_b, &own_b, hash))
        .map(|(hash, t)| (*hash, *t))
        .collect();
    sort_shared(&mut both, |(h, t), (g, u)| {
        cmp_utf16(u, t).then_with(|| h.cmp(g))
    });
    both.dedup_by_key(|(hash, _)| *hash);
    let known = |hash: &str| {
        let of = |own: &(String, &'t str)| (own.0 == hash).then_some(own.1);
        let kept = texts.iter().find(|t| t.hash == hash);
        of(&own_a)
            .or_else(|| of(&own_b))
            .or_else(|| kept.map(|t| t.text.as_str()))
    };
    both.iter().filter_map(|(hash, _)| known(hash)).collect()
}

/// Where a line is in a text.
struct Place {
    times: usize,
    first: usize,
    last: usize,
}

/// Where each line of a text is.
fn places(text: &str) -> BTreeMap<&str, Place> {
    let mut out = BTreeMap::new();
    for (i, line) in lines_of(text).into_iter().enumerate() {
        let place = out.entry(line).or_insert(Place {
            times: 0,
            first: i,
            last: i,
        });
        place.times = place.times.saturating_add(1);
        place.last = i;
    }
    out
}

/// Whether two lines, each there once in `text` and in the merge (`now`), stand the other way round
/// than in `text`, though the merge without the versions (`today`) has them in its order too.
fn turned_round(
    now: &BTreeMap<&str, Place>,
    today: &BTreeMap<&str, Place>,
    text: &str,
    side: &BTreeMap<&str, Place>,
) -> bool {
    let once = |of: &BTreeMap<&str, Place>, line: &str| {
        (of.get(line).filter(|p| p.times == 1)).map(|p| p.first)
    };
    let mut lines: Vec<(usize, &Place)> = Vec::new();
    for line in lines_of(text) {
        if let (Some(_), Some(here), Some(was)) =
            (once(side, line), once(now, line), today.get(line))
        {
            lines.push((here, was));
        }
    }
    if lines.is_sorted_by_key(|(here, _)| *here) {
        return false;
    }
    // (Each with each: a longer one counts as turned round.)
    lines.len() > MAX_TURNED
        || lines.iter().enumerate().any(|(i, (x, was_x))| {
            let mut after = lines.iter().skip(i);
            after.any(|(y, was_y)| x > y && was_x.first < was_y.last)
        })
}

/// The lines of `version` that `both` sides or `was` have. (Those of `was` say where the others
/// belong, also where one side has them no more.)
fn still_there(version: &str, both: &str, was: &str) -> String {
    let lines = lines_of(version);
    let mut there = vec![false; lines.len()];
    for of in [both, was] {
        for i in common_places(&lines, &lines_of(of)) {
            if let Some(there) = there.get_mut(i) {
                *there = true;
            }
        }
    }
    let mut kept = Vec::new();
    for (line, there) in lines.into_iter().zip(there) {
        if there {
            kept.push(line);
        }
    }
    kept.join("\n")
}

/// [`merge_text`] of two texts that both came from each of `versions` too: what's still in both of
/// it is there once, wherever each has put it ([`first_only`]).
pub(super) fn merge_sharing(older: &str, was: &str, newer: &str, versions: &[&str]) -> String {
    let today = merge_text(older, was, newer);
    if versions.is_empty() {
        return today;
    }
    let sides = [&places(older), &places(newer)];
    let merged = merge_from(older, was, newer, versions, &today, sides);
    merged.unwrap_or_else(|| first_only(&today, sides, versions))
}

/// The two texts merged from what's still in both of `versions`. Only if that loses nothing and
/// brings nothing back: each line is there no more often than without this (`today`), and no less
/// often than in the text that has it more often (or than without this); and none are turned round
/// by it ([`turned_round`]).
fn merge_from(
    older: &str,
    was: &str,
    newer: &str,
    versions: &[&str],
    today: &str,
    sides: [&BTreeMap<&str, Place>; 2],
) -> Option<String> {
    let both = lines_of_both(older, newer);
    let mut from = was.to_owned();
    for version in versions {
        let still = still_there(version, &both, was);
        from = merge_text(&from, &lines_of_both(&from, &still), &still);
    }
    if from == was {
        return None;
    }
    let merged = first_only(&merge_text(older, &from, newer), sides, versions);
    let [a, b] = sides;
    let (now, before) = (places(&merged), places(today));
    let of = |n: &BTreeMap<&str, Place>, line: &str| n.get(line).map_or(0, |p| p.times);
    let kept = (before.iter())
        .all(|(line, n)| of(&now, line) >= n.times.min(of(a, line).max(of(b, line))));
    let brought_back = now.iter().any(|(line, n)| n.times > of(&before, line));
    let ok = kept
        && !brought_back
        && !turned_round(&now, &before, older, a)
        && !turned_round(&now, &before, newer, b);
    ok.then_some(merged)
}

/// `merged` without the second one of each line of `versions` that both `sides` have once and that
/// is there twice: each side put it somewhere else, and it stays where it comes first. All else
/// stays as and where it is (also a `---`).
fn first_only(merged: &str, sides: [&BTreeMap<&str, Place>; 2], versions: &[&str]) -> String {
    let brought = versions.iter().flat_map(|v| lines_of(v)).collect_set();
    let once =
        |side: &&BTreeMap<&str, Place>, line: &str| side.get(line).is_some_and(|p| p.times == 1);
    let there = places(merged);
    let mut kept = Vec::new();
    for (i, line) in lines_of(merged).into_iter().enumerate() {
        let second = there
            .get(line)
            .is_some_and(|p| p.times == 2 && p.first != i)
            && line.contains(char::is_alphanumeric)
            && sides.iter().all(|side| once(side, line))
            && brought.contains(line);
        if !second {
            kept.push(line);
        }
    }
    kept.join("\n")
}

/// `merged`, made of the version `here` and the server's (`there`) from `base`, with the lines of a
/// version of the notes that both had brought over once, not twice.
///
/// Of two texts of the same time that name the same version, one was merged by a device that knew
/// its text and one by a device that didn't, from the same two: what's in both is there once.
///
/// # Errors
/// A malformed payload.
pub(crate) fn carried_once(
    mut merged: Obj,
    here: &Obj,
    there: &Obj,
    base: Option<&Obj>,
    texts: &[CarriedText],
) -> Result<Obj, MergeError> {
    let all = names(&merged);
    if all.is_empty() {
        return Ok(merged);
    }
    let texts = base.and_then(|base| {
        let [older, was, newer] = texts_merged(here, there, base, NOTES)?;
        let (in_here, in_there) = (names(here), names(there));
        let again = time_of(here, NOTES) == time_of(there, NOTES)
            && in_here.keys().any(|hash| in_there.contains_key(hash));
        let both;
        let versions = if again {
            both = lines_of_both(older, newer);
            vec![both.as_str()]
        } else {
            shared(here, there, texts)
        };
        Some(merge_sharing(older, was, newer, &versions))
    });
    // Only in what is sent anyway: a task that is as the server has it stays that.
    let entry = |p: &Obj| fields_of(p).get(BROUGHT_AT)?.get(NOTES).cloned();
    let trimmed = match entry(&merged) {
        Some(Value::Object(e)) if all.len() > MAX_NAMES && names(there) != all => {
            Some(newest_names(e, &all))
        }
        _ => None,
    };
    if let Some(Value::Object(fields)) = merged.get_mut("fields") {
        if let Some(text) = texts {
            fields.insert(NOTES.to_owned(), Value::String(text));
        }
        if let (Some(e), Some(Value::Object(marks))) = (trimmed, fields.get_mut(BROUGHT_AT)) {
            marks.insert(NOTES.to_owned(), Value::Object(e));
        }
    }
    Ok(merged)
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// The texts of versions this device brought over ([`CarriedText`]).
    pub(crate) async fn carried_texts(&self) -> EngineResult<Vec<CarriedText>> {
        self.queue(meta::CARRIED_TEXTS).await
    }

    /// Keeps the notes of `kept`, about to be brought over to `to`, if `to` has others. Returns all
    /// that are kept.
    pub(super) async fn carry_text(
        &self,
        kept: &Obj,
        to: &LocalRecord,
    ) -> EngineResult<Vec<CarriedText>> {
        let notes = |p: &'_ Obj| {
            let text = (type_of(p) == "item").then(|| str_field(fields_of(p), NOTES));
            text.flatten().unwrap_or_default().to_owned()
        };
        let text = notes(kept);
        if !text.is_empty() && to.payload.as_ref().map(notes).as_ref() != Some(&text) {
            let new = CarriedText {
                hash: hash_of(&text),
                space_id: to.space_id.clone(),
                text,
            };
            self.update_queue::<CarriedText>(meta::CARRIED_TEXTS, |mut list| {
                list.retain(|t| t.hash != new.hash || t.space_id != new.space_id);
                list.push(new.clone());
                newest_texts(list)
            })
            .await?;
        }
        self.carried_texts().await
    }

    /// Drops the texts brought over that no task still to be synced names.
    pub(crate) async fn drop_carried_texts(&self) -> EngineResult<()> {
        if self.carried_texts().await?.is_empty() {
            return Ok(());
        }
        let dirty = self.storage.dirty().await?;
        let named: BTreeSet<&str> = dirty
            .iter()
            .filter_map(|r| r.payload.as_ref())
            .flat_map(|p| names(p).into_keys())
            .collect_set();
        self.update_queue::<CarriedText>(meta::CARRIED_TEXTS, |mut list| {
            list.retain(|t| named.contains(t.hash.as_str()));
            list
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::merge::{merge_payloads, merge_restored, payloads_equal};
    use crate::moved::{brought, merge_into_moved};

    const T1: &str = "0000000010000aaaa";
    const T2: &str = "0000000020000bbbb";
    const T3: &str = "0000000030000cccc";
    const T4: &str = "0000000040000dddd";

    fn obj(v: Value) -> Obj {
        match v {
            Value::Object(o) => o,
            _ => Obj::new(),
        }
    }

    /// A task with `body`, written at `t`, that names `versions` (text and time).
    fn item(body: &str, t: &str, versions: &[(&str, &str)]) -> Obj {
        let mut p = obj(json!({
            "type": "item", "t": t,
            "ts": { "title": T1 },
            "fields": { "title": "x", "body": body },
        }));
        let mut entry = Obj::new();
        for (text, written) in versions {
            let fields = json!({ "at": written, hash_of(text): written });
            let new = obj(json!({ "t": written, "fields": fields }));
            entry = if entry.is_empty() {
                new
            } else {
                merge_entry(&entry, &new).unwrap()
            };
        }
        if !entry.is_empty() {
            p["fields"][BROUGHT_AT] = json!({ NOTES: entry });
        }
        p
    }

    fn here(texts: &[&str]) -> Vec<CarriedText> {
        let of = |text: &&str| CarriedText {
            hash: hash_of(text),
            space_id: "s".to_owned(),
            text: (*text).to_owned(),
        };
        texts.iter().map(of).collect()
    }

    /// How often each line is in a text.
    fn count(text: &str) -> BTreeMap<&str, usize> {
        places(text)
            .into_iter()
            .map(|(l, p)| (l, p.times))
            .collect()
    }

    fn body(p: &Obj) -> &str {
        str_field(fields_of(p), NOTES).unwrap_or_default()
    }

    /// The two versions merged on a device with `texts`, the same whichever is its own.
    fn meet(a: &Obj, b: &Obj, base: &Obj, texts: &[CarriedText]) -> Obj {
        let one = |x: &Obj, y: &Obj| {
            let merged = merge_payloads(x, y, Some(base)).unwrap();
            carried_once(merged, x, y, Some(base), texts).unwrap()
        };
        let (ab, ba) = (one(a, b), one(b, a));
        assert!(payloads_equal(&ab, &ba), "{ab:?}\n{ba:?}");
        ab
    }

    #[test]
    fn a_version_both_brought_over_is_there_once() {
        let (base, v) = (item("", T1, &[]), [("one", T2)]);
        let (a, b) = (item("one\ntwo", T3, &v), item("one\nthree", T4, &v));
        assert_eq!(
            body(&meet(&a, &b, &base, &here(&["one"]))),
            "one\ntwo\nthree"
        );
        // Without its text (dropped since, or another device's), or where one doesn't name it: as
        // without this.
        let today = body(&meet(&a, &b, &base, &[])).to_owned();
        assert_eq!(today, "one\ntwo\none\nthree");
        let unnamed = item("one\nthree", T4, &[]);
        assert_eq!(body(&meet(&a, &unnamed, &base, &here(&["one"]))), today);
        // One that has just the version itself knows its text.
        let own = item("one", T4, &v);
        assert_eq!(body(&meet(&a, &own, &base, &[])), "one\ntwo");
    }

    #[test]
    fn a_line_only_one_of_them_has_stays() {
        let base = item("", T1, &[]);
        let v = [("one\ntwo", T2)];
        // It names the version, and its text never had the line, or no longer has it.
        let (a, b) = (item("one\ntwo\nthree", T3, &v), item("one\nfour", T4, &v));
        let texts = here(&["one\ntwo"]);
        for merged in [meet(&a, &b, &base, &texts), meet(&a, &b, &base, &[])] {
            for line in ["one", "two", "three", "four"] {
                assert!(lines_of(body(&merged)).contains(&line), "{line}");
            }
        }
        let gone = item("four", T4, &v);
        assert_eq!(
            meet(&a, &gone, &base, &texts),
            meet(&a, &gone, &base, &[]),
            "with no line of it in both, as without this"
        );
    }

    #[test]
    fn a_line_both_wrote_themselves_stays_twice() {
        let (base, v) = (item("", T1, &[]), [("one", T2)]);
        let a = item("one\nmilk\neggs", T3, &v);
        let b = item("one\nmilk\nbread", T4, &v);
        let merged = meet(&a, &b, &base, &here(&["one"]));
        let today = meet(&a, &b, &base, &[]);
        assert_eq!(count(body(&merged)).get("one"), Some(&1));
        assert_eq!(
            count(body(&merged)).get("milk"),
            count(body(&today)).get("milk")
        );
    }

    /// The same two versions, merged by a device that knows what was brought over and by one that
    /// doesn't: both sync, and have the same with nothing lost.
    #[test]
    fn devices_that_do_and_don_t_know_the_text_end_up_with_the_same() {
        let (base, v) = (item("", T1, &[]), [("one", T2)]);
        let (a, b) = (item("one\ntwo", T3, &v), item("one\nthree", T4, &v));
        let (knows, doesn_t) = (
            meet(&a, &b, &base, &here(&["one"])),
            meet(&a, &b, &base, &[]),
        );
        for base in [&base, &a, &b] {
            let end = meet(&knows, &doesn_t, base, &[]);
            assert_eq!(
                body(&end),
                body(&meet(&knows, &doesn_t, base, &here(&["one"])))
            );
            for line in ["one", "two", "three"] {
                assert!(lines_of(body(&end)).contains(&line), "{line}");
            }
            assert!(count(body(&end))["one"] <= 2);
        }
    }

    /// An app from before this keeps the names when it edits the notes or merges two versions.
    #[test]
    fn an_app_from_before_in_between_loses_nothing() {
        let (base, v) = (item("", T1, &[]), [("one", T2)]);
        let (a, b) = (item("one\ntwo", T3, &v), item("one\nthree", T4, &v));
        // Edits it, the line of the version included.
        let edited = item("ONE\nthree", T4, &v);
        let merged = meet(&a, &edited, &base, &here(&["one"]));
        assert_eq!(merged, meet(&a, &edited, &base, &[]));
        // Merges the two its way; the other is merged here.
        let theirs = merge_payloads(&a, &b, Some(&base)).unwrap();
        assert_eq!(names(&theirs).len(), 1);
        let ours = meet(&a, &b, &base, &here(&["one"]));
        let end = meet(&ours, &theirs, &a, &here(&["one"]));
        assert_eq!(body(&merged), "one\ntwo\nONE\nthree");
        assert_eq!(body(&ours), "one\ntwo\nthree");
        // (The older app sent it twice, and that stays: it can't be told from one written again.)
        for text in [body(&theirs), body(&end)] {
            assert_eq!(text, "one\ntwo\none\nthree");
        }
    }

    /// A backup restored in between: there's no version to merge from, so the names count for nothing.
    #[test]
    fn a_restored_task_merges_as_without_this() {
        let v = [("one", T2)];
        let (a, b) = (item("one\ntwo", T3, &v), item("one\nthree", T4, &v));
        for (x, y) in [(&a, &b), (&b, &a)] {
            let restored = merge_restored(x, y, None).unwrap();
            let merged = carried_once(restored.clone(), x, y, None, &here(&["one"])).unwrap();
            assert_eq!(merged, restored);
        }
    }

    #[test]
    fn what_is_brought_over_is_named_and_an_older_app_reads_no_time_from_it() {
        let copy = item("two", T1, &[("zero", T1)]);
        let kept = item("one", T3, &[("before", T2)]);
        let mut clock = |_: &str| T4.to_owned();
        let merged = merge_into_moved(&copy, &kept, Some(&item("", T1, &[])), &mut clock);
        let merged = merged.unwrap().unwrap();
        let named = names(&merged);
        assert_eq!(named.len(), 3, "what either named already comes along");
        for (text, t) in [("one", T3), ("before", T2), ("zero", T1)] {
            assert_eq!(named.get(hash_of(text).as_str()), Some(&t));
        }
        let entry = merged["fields"][BROUGHT_AT][NOTES].as_object().unwrap();
        assert!(parse_hlc(entry["fields"]["at"].as_str().unwrap()).is_ok());
        assert_ne!(entry["t"].as_str().unwrap(), time_of(&merged, NOTES));
        assert_eq!(brought(&merged, NOTES), None);
        // Nor from one that has the time of the notes.
        let same = item("one", T3, &[("one", T3)]);
        assert_eq!(brought(&same, NOTES), None);
    }

    #[test]
    fn a_task_names_the_newest_versions_and_one_as_the_server_has_it_stays_so() {
        let texts: Vec<(String, String)> = (0..8)
            .map(|i| (format!("v{i}"), format!("00000000{}0000aaaa", 10 + i)))
            .collect();
        let v: Vec<(&str, &str)> = texts
            .iter()
            .map(|(a, b)| (a.as_str(), b.as_str()))
            .collect();
        let base = item("", T1, &[]);
        let (a, b) = (item("a", T3, &v[..5]), item("b", T4, &v[3..]));
        let merged = meet(&a, &b, &base, &[]);
        let mut newest: Vec<String> = v[3..].iter().map(|(text, _)| hash_of(text)).collect();
        newest.sort_unstable();
        assert_eq!(names(&merged).into_keys().collect::<Vec<_>>(), newest);
        // The server's version, with more names than that, taken as it is.
        let all = item("b", T4, &v);
        let taken = merge_payloads(&a, &all, Some(&a)).unwrap();
        let taken = carried_once(taken, &a, &all, Some(&a), &[]).unwrap();
        assert!(payloads_equal(&taken, &all), "{taken:?}\n{all:?}");
    }

    /// What the other side edited or took out stays that way, with the version's lines there once.
    #[test]
    fn a_line_one_side_edited_or_took_out_does_not_come_back() {
        let v = "Call Anna\nBuy bread";
        for (was, older, newer, then) in [
            ("Buy bread", v, "Call Anna\nBuy milk", "Call Anna\nBuy milk"),
            ("Buy bread", "Call Anna\nBuy milk", v, "Call Anna\nBuy milk"),
            (
                "Buy bread",
                "Call Anna\nBuy bread\nx",
                "Call Anna",
                "Call Anna\nx",
            ),
            (
                "Buy bread",
                "Call Anna",
                "Call Anna\nBuy bread\nx",
                "Call Anna\nx",
            ),
        ] {
            assert_eq!(
                merge_sharing(older, was, newer, &[v]),
                then,
                "{older:?} {newer:?}"
            );
            let named = [(v, T2)];
            let (a, b) = (item(older, T3, &named), item(newer, T4, &named));
            assert_eq!(body(&meet(&a, &b, &item(was, T1, &[]), &here(&[v]))), then);
        }
    }

    /// Each device put the line brought over on another side of what was there: of the six runs of
    /// the test with three devices (`random-together.spec.ts`) that had it twice, each was this.
    #[test]
    fn a_line_each_put_somewhere_else_is_there_once() {
        let v = "Qugax";
        for (was, older, newer, then) in [
            (
                "Qupax",
                "Qupax\nQugax\nQusax",
                "Qugax\nQupax\n\n- [ ] Qumax\n\nQutax",
                "Qugax\nQupax\nQusax\n\n- [ ] Qumax\n\nQutax",
            ),
            (
                "Qupax",
                "Qupax\nQugax",
                "Qugax\nQupax\n\n- [ ] Qumax\n\n\n\nQusax",
                "Qugax\nQupax\n\n- [ ] Qumax\n\n\n\nQusax",
            ),
            (
                "- [ ] Qulax\nQupax",
                "Qugax\n- [ ] Qulax\nQupax",
                "- [ ] Qulax\nQupax\nQugax",
                "Qugax\n- [ ] Qulax\nQupax",
            ),
            (
                "- [ ] Qulax\nQupax",
                "- [ ] Qulax\nQupax\nQugax",
                "Qugax\n- [ ] Qulax\nQupax\n\n- [ ] Qulax\n- [x] Qurax",
                "Qugax\n- [ ] Qulax\nQupax\n\n- [ ] Qulax\n- [x] Qurax",
            ),
        ] {
            let base = item(was, T1, &[]);
            let (a, b) = (item(older, T3, &[(v, T2)]), item(newer, T4, &[(v, T2)]));
            assert_eq!(body(&meet(&a, &b, &base, &here(&[v]))), then);
        }
    }

    /// Only a line both have once, as it was brought over, is taken for one: `then` with the
    /// version known, `without` else. Whichever merges first, and merged again it stays.
    #[test]
    fn what_is_not_the_same_line_put_elsewhere_stays_as_without_this() {
        for (v, was, older, newer, then, without) in [
            ("v", "p", "v\np", "p\nv", "v\np", "v\np\nv"),
            // In the version both come from too: put elsewhere by both, or taken out by one.
            ("v", "p\nv\nq", "v\np\nq", "p\nq\nv", "p\nq\nv", "p\nq\nv"),
            ("v", "p\nv", "p", "p\nv\nx", "p\nx", "p\nx"),
            ("v", "p\nv", "p\nv\nx", "p", "p\nx", "p\nx"),
            ("v", "p\nv", "p", "v\np", "p", "p"),
            // Twice on one side.
            ("v", "p", "v\np\nv", "p\nv", "v\np\nv", "v\np\nv"),
            ("v", "p", "v\np", "p\nv\nv", "v\np\nv\nv", "v\np\nv\nv"),
            // Reworded on one side.
            ("v", "p", "v\np", "p\nw", "v\np\nw", "v\np\nw"),
            ("v", "p", "w\np", "p\nv", "w\np\nv", "w\np\nv"),
            // Ticked on one side, and on neither.
            (
                "- [ ] v",
                "p",
                "- [ ] v\np",
                "p\n- [x] v",
                "- [ ] v\np\n- [x] v",
                "- [ ] v\np\n- [x] v",
            ),
            (
                "- [ ] v",
                "p",
                "- [ ] v\np",
                "p\n- [ ] v",
                "- [ ] v\np",
                "- [ ] v\np\n- [ ] v",
            ),
            // Empty lines and dividers are never "the same".
            (
                "v\n\n---",
                "p",
                "v\n\n---\np",
                "p\n\n---\nv",
                "v\n\n---\np\n\n---",
                "v\n\n---\np\n\n---\nv",
            ),
        ] {
            let base = item(was, T1, &[]);
            let (a, b) = (item(older, T3, &[(v, T2)]), item(newer, T4, &[(v, T2)]));
            let merged = meet(&a, &b, &base, &here(&[v]));
            let today = meet(&a, &b, &base, &[]);
            assert_eq!(body(&merged), then, "{older:?} {newer:?}");
            assert_eq!(body(&today), without, "{older:?} {newer:?}");
            for side in [&a, &b] {
                let again = meet(&merged, side, side, &here(&[v]));
                assert_eq!(body(&again), body(&merged), "{older:?} {newer:?}");
            }
        }
    }

    #[test]
    fn lines_do_not_change_places() {
        let (was, older, newer) = ("b", "b\n---\nc\nd", "---\nb");
        let today = merge_text(older, was, newer);
        assert_eq!(today, "---\nb\n---\nc\nd");
        assert_eq!(merge_sharing(older, was, newer, &["b\n---\nc"]), today);
    }

    #[test]
    fn a_device_keeps_the_newest_texts_only_and_not_too_much_of_them() {
        let few: Vec<String> = (0..25).map(|i| format!("v{i}")).collect();
        let few: Vec<&str> = few.iter().map(String::as_str).collect();
        assert!(newest_texts(here(&few)) == here(&few[5..]));
        let long: Vec<String> = ["a", "b", "c", "d"]
            .iter()
            .map(|c| c.repeat(400_000))
            .collect();
        let long: Vec<&str> = long.iter().map(String::as_str).collect();
        assert!(newest_texts(here(&long)) == here(&long[2..]));
        assert!(newest_texts(here(&["x", long[0], long[1], long[2]])) == here(&long[1..3]));
    }

    /// Long notes of lines that are mostly the same: finding the common ones has its bounds
    /// (`diff3.rs`), so this has them too.
    #[test]
    #[expect(
        clippy::disallowed_methods,
        clippy::disallowed_types,
        reason = "how long it takes is the test"
    )]
    fn long_notes_of_lines_that_repeat_take_no_time() {
        let v = "- [ ] a\nb\n\n".repeat(10_000);
        assert!(v.len() > 100_000);
        let (older, newer) = (format!("x\n{v}y"), format!("{v}z\n{v}"));
        let start = std::time::Instant::now();
        let merged = merge_sharing(
            &older,
            "b",
            &newer,
            &[&v, "b\n", &v.repeat(2), &older, &newer],
        );
        let took = start.elapsed();
        assert!(lines_of(&merged).contains(&"x") && lines_of(&merged).contains(&"z"));
        assert!(took.as_secs() < 10, "{took:?}");
    }

    /// Whether two lines that `side` and `merged` have once each stand the other way round in
    /// `merged`, and not in `today`. Of one that was twice in `today` the first one stays, which may
    /// be where the other side put it: so only of lines that were there once.
    fn changed_places(merged: &str, today: &str, side: &str) -> bool {
        let all = |text: &str, line: &str| -> Vec<usize> {
            let lines = lines_of(text).into_iter().enumerate();
            lines.filter(|(_, l)| *l == line).map(|(i, _)| i).collect()
        };
        let lines = lines_of(side);
        lines.iter().enumerate().any(|(i, x)| {
            lines.iter().skip(i + 1).any(|y| {
                let once = |line| all(side, line).len() == 1 && all(merged, line).len() == 1;
                let before = |text| {
                    all(text, x)
                        .iter()
                        .any(|a| all(text, y).iter().any(|b| a < b))
                };
                let single = |line| all(today, line).len() == 1;
                let stays = single(x) && single(y);
                once(x) && once(y) && !before(merged) && before(today) && stays
            })
        })
    }

    /// Any texts, also ones that say of a version they never had that it was brought over: no line
    /// is lost by it, none comes back or changes places, what both have of a version is there once, and
    /// the order they meet in makes no difference.
    #[test]
    fn no_line_of_any_texts_is_lost_whatever_they_name() {
        let mut seed = 0x9e37_79b9_7f4a_7c15_u64;
        let mut random = |n: u64| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed % n
        };
        let (mut shorter, mut once) = (0, 0);
        for _ in 0..2_000 {
            let mut text = |from: Option<&str>| {
                let mut lines: Vec<String> = from
                    .map(|t| lines_of(t).into_iter().map(str::to_owned).collect())
                    .unwrap_or_default();
                for _ in 0..random(5) {
                    let at = usize::try_from(random(6)).unwrap().min(lines.len());
                    let what = random(6);
                    if what == 0 && at < lines.len() {
                        lines.remove(at);
                    } else if what == 1 && at < lines.len() {
                        lines[at] = ["e", "f"][usize::try_from(random(2)).unwrap()].to_owned();
                    } else {
                        let line = ["a", "b", "c", "d", ""][usize::try_from(random(5)).unwrap()];
                        lines.insert(at, line.to_owned());
                    }
                }
                lines.join("\n")
            };
            let was = text(None);
            let (v, w) = (text(Some(&was)), text(None));
            // From what was brought over, or (a false claim) from anything else.
            let (a, b) = (text(Some(&v)), text(Some(&v)));
            let (c, d) = (text(Some(&was)), text(None));
            for (older, newer) in [(&a, &b), (&a, &c), (&d, &b), (&c, &d)] {
                let today = merge_text(older, &was, newer);
                for versions in [vec![v.as_str()], vec![w.as_str(), v.as_str()]] {
                    let merged = merge_sharing(older, &was, newer, &versions);
                    let (now, before) = (count(&merged), count(&today));
                    let (x, y) = (count(older), count(newer));
                    let of = |n: &BTreeMap<&str, usize>, l: &str| n.get(l).copied().unwrap_or(0);
                    for (line, n) in &before {
                        let least = (*n).min(of(&x, line).max(of(&y, line)));
                        assert!(of(&now, line) >= least, "{older:?} {was:?} {newer:?}");
                    }
                    for (line, n) in &now {
                        assert!(*n <= of(&before, line), "{older:?} {was:?} {newer:?}");
                    }
                    // What both have of a version is there once.
                    for line in lines_of(&v).into_iter().filter(|l| !l.is_empty()) {
                        if of(&x, line) == 1 && of(&y, line) == 1 {
                            let n = of(&before, line).min(1);
                            assert_eq!(of(&now, line), n, "{older:?} {was:?} {newer:?}");
                            once += 1;
                        }
                    }
                    for side in [older, newer] {
                        assert!(
                            !changed_places(&merged, &today, side),
                            "{older:?} {was:?} {newer:?}"
                        );
                    }
                    shorter += usize::from(lines_of(&merged).len() < lines_of(&today).len());
                }
                let names = [(v.as_str(), T2), (w.as_str(), T2)];
                let (p, q) = (item(older, T3, &names), item(newer, T4, &names));
                meet(&p, &q, &item(&was, T1, &[]), &here(&[&v, &w]));
            }
        }
        assert!(shorter > 500, "only {shorter} were different");
        assert!(once > 500, "only {once} lines in both");
    }
}
