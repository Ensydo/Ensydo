//! A value written to a moved task on one device while another brought an older change over to it.

use std::collections::VecDeque;

use serde_json::Value;

use super::{
    BROUGHT_AT, brought, brought_at, brought_entry, differs, noted, strategy_of, written_at,
};
use crate::js::cmp_utf16;
use crate::merge::{MergeError, Obj, Strategy, set_fields, time_of};
use crate::repo::{fields_of, truthy, type_of};

/// The fields that count together with `name` when one of them is taken from one version: a mix of
/// two would say something nobody wrote. `None`: which counts isn't decided here, but by how far
/// a repeating task has moved on (`keep_moved_on`).
fn written_with<'n>(name: &'n &'n str, a: &Obj, b: &Obj) -> Option<&'n [&'n str]> {
    const DONE: &[&str] = &["completedAt", "completedBy", "cancelled"];
    const WHEN: &[&str] = &["start", "evening"];
    const OCCURRENCE: &[&str] = &["occurrence", "start", "evening", "deadline", "repeatEnd"];
    if type_of(a) != "item" {
        return Some(std::slice::from_ref(name));
    }
    let repeats = |p: &Obj| truthy(fields_of(p).get("repeat"));
    if DONE.contains(name) {
        Some(DONE)
    } else if OCCURRENCE.contains(name) && (repeats(a) || repeats(b)) {
        let on = |p: &Obj| fields_of(p).get("occurrence").and_then(Value::as_f64);
        (on(a)
            .unwrap_or(0.0)
            .total_cmp(&on(b).unwrap_or(0.0))
            .is_eq())
        .then_some(OCCURRENCE)
    } else if WHEN.contains(name) {
        Some(WHEN)
    } else {
        Some(std::slice::from_ref(name))
    }
}

/// `merged`, made of `a` and `b`, two versions of one record, with the values that were written
/// later than one brought over ([`merge_into_moved`]) which won by its time in the copy.
///
/// That time is one step after everything its device had of the copy, so it also beat what another
/// device had written there meanwhile, unsynced, however much older the change brought over was
/// (P2AEICml). When both were written says which is the later one: `at` for a value that was
/// brought over, else its time. It wins only if it's also later than what the other replaced
/// (`over`): else the other's device had it, or a later one, and chose. It gets the step after the
/// one it wins over, by the device that wrote it, so every device that merges the two makes the
/// same record, and one with an app from before this takes it too. `seen` is told that time: it may
/// be ahead of the clock here.
///
/// Before `keep_moved_on`, which has the last word on a repeating task's days.
///
/// # Errors
/// What `setFields` fails with.
pub fn later_written(
    merged: Obj,
    a: &Obj,
    b: &Obj,
    seen: &mut dyn FnMut(&str),
) -> Result<Obj, MergeError> {
    let Some(marks) = fields_of(&merged)
        .get(BROUGHT_AT)
        .and_then(Value::as_object)
    else {
        return Ok(merged);
    };
    let kind = type_of(&merged);
    // One that isn't there says the same as one that was cleared.
    let value = |p: &'_ Obj, name: &str| fields_of(p).get(name).cloned().unwrap_or(Value::Null);
    let same = |p: &Obj, name: &str| !differs(Some(&value(p, name)), Some(&value(&merged, name)));
    // For what is taken together, one that is off says the same as one that isn't there: a later
    // date without `evening` is still later than one with it off. Only to compare them.
    let on = |p: &Obj, name: &str| match value(p, name) {
        Value::Bool(false) if matches!(name, "evening" | "cancelled") => Value::Null,
        Value::Number(n) if name == "occurrence" && n.as_f64() == Some(0.0) => Value::Null,
        v => v,
    };
    let as_good = |p: &Obj, name: &str| !differs(Some(&on(p, name)), Some(&on(&merged, name)));
    // The fields to take from `from`, where `other` has won: all of them were written later.
    let taken = |from: &Obj, other: &Obj, names: &[&str]| -> Vec<String> {
        let mut later = Vec::new();
        let mut unheard = false;
        for name in names.iter().filter(|name| !as_good(from, name)) {
            let written = written_at(from, name);
            if !cmp_utf16(&written, &written_at(other, name)).is_gt() {
                return Vec::new();
            }
            unheard |= brought(other, name).is_some()
                && noted(other, name, "over").is_some_and(|o| cmp_utf16(&written, &o).is_gt());
            later.push((*name).to_owned());
        }
        if unheard { later } else { Vec::new() }
    };
    let mut changes: Vec<(String, Option<Value>)> = Vec::new();
    let mut times: VecDeque<String> = VecDeque::new();
    let mut entries = marks.clone();
    let mut noted_anew = false;
    for name in marks.keys() {
        if strategy_of(kind, name).is_some_and(|s| s != Strategy::Lww)
            || changes.iter().any(|(n, _)| n == name)
        {
            continue;
        }
        if same(a, name) && same(b, name) {
            // The same value, written on both sides: the later time counts, whichever was merged
            // in first.
            let (x, y) = (written_at(a, name), written_at(b, name));
            let last = if cmp_utf16(&x, &y).is_gt() { x } else { y };
            if brought(&merged, name).is_some_and(|at| cmp_utf16(&last, &at).is_gt()) {
                let over = noted(&merged, name, "over");
                let entry = brought_entry(&time_of(&merged, name), &last, over.as_deref());
                entries.insert(name.clone(), entry);
                noted_anew = true;
            }
        }
        let own = name.as_str();
        let Some(names) = written_with(&own, a, b) else {
            continue;
        };
        let (from_a, from_b) = (taken(a, b, names), taken(b, a, names));
        let (from, other, names) = match (from_a.is_empty(), from_b.is_empty()) {
            (false, true) => (a, b, from_a),
            (true, false) => (b, a, from_b),
            _ => continue,
        };
        for name in names {
            let written = written_at(from, &name);
            let Some(at) = brought_at(&written, &time_of(&merged, &name)) else {
                continue;
            };
            seen(&at);
            let over = written_at(other, &name);
            entries.insert(name.clone(), brought_entry(&at, &written, Some(&over)));
            changes.push((name.clone(), Some(value(from, &name))));
            times.push_back(at);
        }
    }
    if changes.is_empty() && !noted_anew {
        return Ok(merged);
    }
    changes.push((BROUGHT_AT.to_owned(), Some(Value::Object(entries))));
    set_fields(&merged, &changes, &mut |previous: &str| {
        times.pop_front().unwrap_or_else(|| previous.to_owned())
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::hlc::{HlcParts, format_hlc, parse_hlc};
    use crate::merge::{keep_moved_on, max_t, merge_payloads, payloads_equal};
    use crate::moved::merge_into_moved;

    fn at(wall: u64, device: &str) -> String {
        let device = device.to_owned();
        format_hlc(&HlcParts {
            wall,
            counter: 0,
            device,
        })
    }

    /// A moved task whose values were written by `x` at 1, but `set`: name, value, when, by whom.
    fn copy(set: &[(&str, Value, u64, &str)]) -> Obj {
        let mut p = json!({ "type": "item", "schema": 1, "t": at(1, "x"),
            "ts": { "formerIds": at(3, "x") },
            "fields": { "title": "was", "completedAt": null, "formerIds": ["old"] } });
        for (name, value, wall, device) in set {
            p["fields"][*name] = value.clone();
            p["ts"][*name] = json!(at(*wall, device));
        }
        p.as_object().unwrap().clone()
    }

    fn title(value: &str, wall: u64, device: &str) -> Obj {
        copy(&[("title", json!(value), wall, device)])
    }

    /// `to` with what `kept` changed in the original brought over.
    fn bring(to: &Obj, kept: &[(&str, Value, u64, &str)]) -> Obj {
        let mut kept = copy(kept);
        for map in ["fields", "ts"] {
            kept[map].as_object_mut().unwrap().shift_remove("formerIds");
        }
        let mut base = kept.clone();
        base["t"] = json!("");
        merge_into_moved(to, &kept, Some(&base), &mut |_| panic!("no clock"))
            .unwrap()
            .unwrap()
    }

    /// As an app from before this merges.
    fn old(a: &Obj, b: &Obj) -> Obj {
        merge_payloads(a, b, None).unwrap()
    }

    fn new(a: &Obj, b: &Obj) -> Obj {
        let one = later_written(old(a, b), a, b, &mut |_| {}).unwrap();
        let other = later_written(old(b, a), b, a, &mut |_| {}).unwrap();
        assert!(payloads_equal(&one, &other), "{one:?}\n{other:?}");
        // Merged again with either, it stays.
        assert!(payloads_equal(
            &later_written(old(&one, a), &one, a, &mut |_| {}).unwrap(),
            &one
        ));
        assert!(payloads_equal(
            &later_written(old(&one, b), &one, b, &mut |_| {}).unwrap(),
            &one
        ));
        one
    }

    fn get<'p>(p: &'p Obj, name: &str) -> &'p Value {
        &p["fields"][name]
    }

    /// The copy with another field written at 20, and an older title (written at `wall`) brought
    /// over to that.
    fn older(value: &str, wall: u64, device: &str) -> Obj {
        bring(
            &copy(&[("priority", json!(1), 20, "d")]),
            &[("title", json!(value), wall, device)],
        )
    }

    #[test]
    fn the_one_written_later_wins() {
        let brought = older("older", 5, "c");
        assert_eq!(
            get(&brought, BROUGHT_AT)["title"]["fields"],
            json!({ "at": at(5, "c"), "over": at(1, "x") })
        );
        let mine = title("newer", 10, "a");
        assert_eq!(get(&old(&brought, &mine), "title"), "older");
        let merged = new(&brought, &mine);
        assert_eq!(get(&merged, "title"), "newer");
        assert_eq!(get(&merged, "priority"), 1);
        // One step after the one it won over, by the device that wrote it.
        let (was, now) = (time_of(&brought, "title"), time_of(&merged, "title"));
        assert_eq!(brought_at(&at(10, "a"), &was), Some(now.clone()));
        assert_eq!(parse_hlc(&now).unwrap().device, "a");
        assert_eq!(
            get(&merged, BROUGHT_AT)["title"],
            json!({ "t": now,
            "fields": { "at": at(10, "a"), "over": at(5, "c") } })
        );
        // An app from before this takes it.
        assert_eq!(old(&merged, &brought), merged);
        assert_eq!(old(&merged, &mine), merged);
    }

    #[test]
    fn a_value_set_back_in_the_copy_wins_too() {
        let back = title("was", 12, "a");
        assert_eq!(get(&new(&older("older", 5, "c"), &back), "title"), "was");
    }

    #[test]
    fn one_that_was_known_or_is_older_does_not_come_back() {
        let brought = older("later", 9, "c");
        // Written before the change that was brought over, and nobody's change at all.
        assert_eq!(
            get(&new(&brought, &title("mine", 7, "a")), "title"),
            "later"
        );
        assert_eq!(get(&new(&brought, &copy(&[])), "title"), "later");
        // Written after the change, but what it replaced is as new: its device had chosen.
        let knew = bring(&title("mine", 7, "a"), &[("title", json!("later"), 9, "c")]);
        let mut chosen = knew.clone();
        chosen["fields"][BROUGHT_AT]["title"]["fields"]["at"] = json!(at(6, "c"));
        assert_eq!(get(&new(&chosen, &title("mine", 7, "a")), "title"), "later");
        // Edited since it was brought over: by its time, as any other.
        let mut edited = older("older", 5, "c");
        edited["fields"]["title"] = json!("edited");
        edited["ts"]["title"] = json!(at(30, "d"));
        assert_eq!(
            get(&new(&edited, &title("mine", 25, "a")), "title"),
            "edited"
        );
    }

    #[test]
    fn two_brought_over_values_go_by_when_they_were_written() {
        let late = older("late", 9, "c");
        let first = {
            let to = copy(&[("priority", json!(2), 30, "d")]);
            bring(&to, &[("title", json!("first"), 5, "b")])
        };
        assert_eq!(get(&old(&late, &first), "title"), "first");
        assert_eq!(get(&new(&late, &first), "title"), "late");
        // Written at the same time: the one with the newer time in the copy stays.
        let mut tie = late;
        tie["fields"][BROUGHT_AT]["title"]["fields"]["at"] = json!(at(5, "b"));
        assert_eq!(get(&new(&tie, &first), "title"), "first");
    }

    #[test]
    fn a_note_counts_only_for_the_value_it_was_written_with() {
        let brought = older("older", 5, "c");
        let mine = title("newer", 10, "a");
        // An app that doesn't know `over` brings another one over: the entry merges property by
        // property, and the `over` of the value before stays in it.
        let mut again = brought.clone();
        let t = at(40, "b");
        again["fields"]["title"] = json!("again");
        again["ts"]["title"] = json!(t);
        again["fields"][BROUGHT_AT]["title"] = json!({ "t": t, "fields": { "at": at(6, "b") } });
        let merged = old(&brought, &again);
        assert_eq!(
            get(&merged, BROUGHT_AT)["title"]["fields"]["over"],
            json!(at(1, "x"))
        );
        assert_eq!(noted(&merged, "title", "over"), None);
        assert_eq!(super::super::brought(&merged, "title"), Some(at(6, "b")));
        // So it's as before this.
        assert_eq!(get(&new(&merged, &mine), "title"), "again");
        // The same for `at`.
        let mut stale = brought.clone();
        stale["fields"][BROUGHT_AT]["title"]["ts"] = json!({ "at": at(2, "c") });
        assert_eq!(super::super::brought(&stale, "title"), None);
        assert_eq!(get(&new(&stale, &mine), "title"), "older");
        // One without it at all.
        let mut without = brought;
        without["fields"][BROUGHT_AT]["title"]["fields"]
            .as_object_mut()
            .unwrap()
            .shift_remove("over");
        assert_eq!(get(&new(&without, &mine), "title"), "older");
    }

    #[test]
    fn who_did_it_goes_with_when_it_was_done() {
        let start = [
            ("completedAt", json!("d0"), 2, "x"),
            ("completedBy", json!("xenia"), 2, "x"),
        ];
        let on = |more: &[(&str, Value, u64, &str)]| copy(&[&start[..], more].concat());
        let undone = [
            ("completedAt", Value::Null, 5, "c"),
            ("completedBy", Value::Null, 5, "c"),
        ];
        let brought = bring(&on(&[("priority", json!(1), 20, "d")]), &undone);
        let both = [
            ("completedAt", json!("d1"), 10, "a"),
            ("completedBy", json!("anna"), 10, "a"),
        ];
        let merged = new(&brought, &on(&both));
        assert_eq!(
            (get(&merged, "completedAt"), get(&merged, "completedBy")),
            (&json!("d1"), &json!("anna"))
        );
        // Only one of the two was written later: neither is taken.
        let one = new(&brought, &on(&both[..1]));
        assert_eq!(
            (get(&one, "completedAt"), get(&one, "completedBy")),
            (&Value::Null, &Value::Null)
        );
        // The copy didn't say who (`over` is '' for that one).
        let bare = copy(&[
            ("completedAt", json!("d0"), 2, "x"),
            ("priority", json!(1), 20, "d"),
        ]);
        let by = [
            ("completedAt", json!("d2"), 5, "c"),
            ("completedBy", json!("carl"), 5, "c"),
        ];
        let merged = new(&bring(&bare, &by), &on(&both));
        assert_eq!(
            (get(&merged, "completedAt"), get(&merged, "completedBy")),
            (&json!("d1"), &json!("anna"))
        );
    }

    #[test]
    fn start_and_evening_stay_together() {
        let day = |d: &str| json!({ "date": d });
        let start = [
            ("start", day("2026-12-01"), 2, "x"),
            ("evening", json!(false), 2, "x"),
        ];
        let on = |more: &[(&str, Value, u64, &str)]| copy(&[&start[..], more].concat());
        let brought = bring(
            &on(&[("priority", json!(1), 20, "d")]),
            &[
                ("start", day("2026-12-05"), 5, "c"),
                ("evening", json!(true), 5, "c"),
            ],
        );
        let merged = new(&brought, &on(&[("start", day("2026-12-09"), 10, "a")]));
        assert_eq!(
            (get(&merged, "start"), get(&merged, "evening")),
            (&day("2026-12-05"), &json!(true))
        );
        let mine = on(&[
            ("start", day("2026-12-09"), 10, "a"),
            ("evening", json!(false), 10, "a"),
        ]);
        let merged = new(&brought, &mine);
        assert_eq!(
            (get(&merged, "start"), get(&merged, "evening")),
            (&day("2026-12-09"), &json!(false))
        );
    }

    /// The copy had no such value when an older one was brought over: one set there meanwhile, but
    /// later, wins (P2AEICml).
    #[test]
    fn a_first_value_written_later_wins() {
        let to = copy(&[("title", json!("other"), 20, "d")]);
        let brought = bring(&to, &[("priority", json!(3), 5, "c")]);
        assert_eq!(
            get(&brought, BROUGHT_AT)["priority"]["fields"],
            json!({ "at": at(5, "c"), "over": "" })
        );
        let mine = copy(&[("priority", json!(1), 10, "a")]);
        assert_eq!(get(&old(&brought, &mine), "priority"), 3);
        assert_eq!(get(&new(&brought, &mine), "priority"), 1);
        // An older one doesn't.
        let mine = copy(&[("priority", json!(1), 4, "a")]);
        assert_eq!(get(&new(&brought, &mine), "priority"), 3);
    }

    /// A value that is off says the same as one that isn't there, but the record keeps the one it
    /// has (P2AEICml).
    #[test]
    fn one_that_is_off_does_not_hold_back_what_goes_with_it() {
        let day = |d: &str| json!({ "date": d });
        let days = |d: &str, t: u64, by| copy(&[("start", day(d), t, by)]);
        let with = |p: &Obj, name: &str, v: Value| {
            let mut p = p.clone();
            p["fields"][name] = v;
            p["ts"][name] = json!(at(2, "x"));
            p
        };
        let older = |p: &Obj| {
            let mut to = with(p, "priority", json!(1));
            to["ts"]["priority"] = json!(at(20, "d"));
            to
        };
        let (was, mine) = (days("2026-12-01", 2, "x"), days("2026-12-09", 10, "a"));
        let kept = [("start", day("2026-12-05"), 5, "c")];
        // On either side, or neither.
        for (brought, mine, evening) in [
            (with(&was, "evening", json!(false)), mine.clone(), true),
            (was.clone(), with(&mine, "evening", json!(false)), true),
            (was.clone(), mine.clone(), false),
        ] {
            let merged = new(&bring(&older(&brought), &kept), &mine);
            assert_eq!(get(&merged, "start"), &day("2026-12-09"));
            let left = merged["fields"].get("evening");
            assert_eq!(left, evening.then_some(&json!(false)));
        }
        // On is a choice of its own: neither is taken without the other.
        let brought = bring(&older(&with(&was, "evening", json!(true))), &kept);
        assert_eq!(get(&new(&brought, &mine), "start"), &day("2026-12-05"));

        // The same for `cancelled` with when it was done, and the first `occurrence`.
        let done = |d: &str, t: u64, by| copy(&[("completedAt", json!(d), t, by)]);
        let to = older(&with(&done("d0", 2, "x"), "cancelled", json!(false)));
        let brought = bring(&to, &[("completedAt", json!("d1"), 5, "c")]);
        let merged = new(&brought, &done("d2", 10, "a"));
        assert_eq!(get(&merged, "completedAt"), "d2");
        assert_eq!(get(&merged, "cancelled"), false);

        let repeat = |p: &Obj| with(p, "repeat", json!({ "every": 1, "unit": "day" }));
        let to = older(&with(&repeat(&was), "occurrence", json!(0)));
        let merged = new(&bring(&to, &kept), &repeat(&mine));
        assert_eq!(get(&merged, "start"), &day("2026-12-09"));
        assert_eq!(get(&merged, "occurrence"), 0);
    }

    #[test]
    fn a_repeating_task_that_moved_on_further_keeps_its_days() {
        let day = |d: &str| json!({ "date": d });
        let task = |n: u64, start: &str, deadline: &str, t: u64, by: &str| {
            copy(&[
                ("repeat", json!({ "every": 1, "unit": "day" }), 2, "x"),
                ("occurrence", json!(n), t, by),
                ("start", day(start), t, by),
                ("deadline", day(deadline), t, by),
            ])
        };
        let of = |p: &Obj| {
            (
                get(p, "occurrence").clone(),
                get(p, "start").clone(),
                get(p, "deadline").clone(),
            )
        };
        let days = |n: u64, start: &str, deadline: &str| (json!(n), day(start), day(deadline));
        let both = |a: &Obj, b: &Obj| {
            let mut wall = 100;
            keep_moved_on(new(a, b), a, b, || {
                |_: &str| {
                    wall += 1;
                    at(wall, "z")
                }
            })
            .unwrap()
        };
        let mut to = task(1, "2026-12-02", "2026-12-03", 2, "x");
        to["fields"]["priority"] = json!(1);
        to["ts"]["priority"] = json!(at(20, "d"));
        let moved = |n: u64, start: &str, deadline: &str| {
            let set = [
                ("occurrence", json!(n), 5, "c"),
                ("start", day(start), 5, "c"),
                ("deadline", day(deadline), 5, "c"),
            ];
            bring(&to, &set)
        };
        // Brought over further on: an edit of an earlier day, though later, doesn't take it back.
        let further = moved(3, "2026-12-04", "2026-12-05");
        let mine = task(2, "2026-12-08", "2026-12-09", 10, "a");
        for (a, b) in [(&further, &mine), (&mine, &further)] {
            assert_eq!(of(&both(a, b)), days(3, "2026-12-04", "2026-12-05"));
        }
        // The other way round.
        let mine = task(4, "2026-12-08", "2026-12-09", 10, "a");
        for (a, b) in [(&further, &mine), (&mine, &further)] {
            assert_eq!(of(&both(a, b)), days(4, "2026-12-08", "2026-12-09"));
        }
        // On the same one: all of the later one's, or none.
        let mine = task(3, "2026-12-08", "2026-12-09", 10, "a");
        assert_eq!(
            of(&both(&further, &mine)),
            days(3, "2026-12-08", "2026-12-09")
        );
        let mut one = task(3, "2026-12-08", "2026-12-03", 10, "a");
        one["ts"]["deadline"] = json!(at(2, "x"));
        assert_eq!(
            of(&both(&further, &one)),
            days(3, "2026-12-04", "2026-12-05")
        );
    }

    #[test]
    fn the_time_it_gets_is_told_the_clock() {
        let (a, b) = (older("older", 5, "c"), title("newer", 10, "a"));
        let mut told = Vec::new();
        let merged = later_written(old(&a, &b), &a, &b, &mut |t| told.push(t.to_owned())).unwrap();
        assert_eq!(told, [time_of(&merged, "title")]);
        assert_eq!(max_t(&merged).unwrap(), told[0]);
        assert!(told[0] > max_t(&a).unwrap());
    }

    /// Versions of one title that different devices have at once.
    fn versions() -> Vec<Obj> {
        vec![
            older("c", 5, "c"),
            older("d", 8, "d"),
            title("a", 7, "a"),
            title("b", 10, "b"),
            title("c", 9, "e"),
            title("was", 6, "f"),
            copy(&[("priority", json!(3), 40, "g")]),
        ]
    }

    #[test]
    fn three_versions_end_the_same_in_every_order() {
        let all = versions();
        for a in &all {
            for b in &all {
                for c in &all {
                    let ends =
                        [(a, b, c), (a, c, b), (b, c, a)].map(|(x, y, z)| new(&new(x, y), z));
                    for end in &ends[1..] {
                        assert_eq!(
                            get(end, "title"),
                            get(&ends[0], "title"),
                            "{a:?}\n{b:?}\n{c:?}"
                        );
                    }
                    // Merged with each other, all the same record.
                    let [x, y, z] = &ends;
                    let one = new(&new(x, y), z);
                    for (p, q, r) in [(x, z, y), (y, z, x)] {
                        assert!(payloads_equal(&new(&new(p, q), r), &one));
                    }
                }
            }
        }
    }

    /// Devices with their own version each, some with an app from before this, sync in turns with
    /// a server that only stores: they all end with one record, and nobody pushes any more.
    #[test]
    fn devices_with_old_and_new_apps_come_to_rest() {
        let all = versions();
        for picked in 0..all.len().pow(3) {
            // Which device has which: the orders below.
            let nth = |n: u32| picked / all.len().pow(n) % all.len();
            if nth(0) > nth(1) || nth(1) > nth(2) {
                continue;
            }
            let pick = |n: u32| all[nth(n)].clone();
            for apps in 0..8_u32 {
                for order in [
                    [0, 1, 2],
                    [0, 2, 1],
                    [1, 0, 2],
                    [1, 2, 0],
                    [2, 0, 1],
                    [2, 1, 0],
                ] {
                    let mut devices = [pick(0), pick(1), pick(2)];
                    let mut server = copy(&[]);
                    let mut pushed = 0;
                    loop {
                        let before = pushed;
                        for i in order {
                            let mine = &devices[i];
                            let merged = if apps >> i & 1 == 1 {
                                new(mine, &server)
                            } else {
                                old(mine, &server)
                            };
                            if !payloads_equal(&merged, &server) {
                                server = merged.clone();
                                pushed += 1;
                            }
                            devices[i] = merged;
                        }
                        if pushed == before {
                            break;
                        }
                        assert!(pushed < 12, "{picked} {apps} {order:?}");
                    }
                    if apps == 7 {
                        let last = (0..3).map(|n| written_at(&pick(n), "title")).max();
                        assert_eq!(Some(written_at(&server, "title")), last);
                    }
                    for device in &devices {
                        assert!(payloads_equal(device, &server));
                    }
                }
            }
        }
    }
}
