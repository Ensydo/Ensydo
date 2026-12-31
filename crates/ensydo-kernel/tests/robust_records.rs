//! Records as large as they may be, and records with a date nobody can read: merging, reminders
//! and routines still work with them, and with every other record beside them. The large ones have
//! a size at which work that grows with its square never ends, so these need no clock.
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::cast_possible_truncation,
    clippy::cast_precision_loss,
    reason = "tests"
)]

use std::collections::BTreeSet;

use ensydo_kernel::dates::{days_from_civil, iso_date};
use ensydo_kernel::habits::{HabitData, HabitRecord, first_day, resolve_habits};
use ensydo_kernel::merge::{Obj, merge_payloads, merge_set, merge_text, set_fields};
use ensydo_kernel::nudge::overdue_on;
use ensydo_kernel::reminders::{
    Scheduled, TimelineEntry, reminder_timeline, scheduled_reminders, tagged_occurrences,
};
use ensydo_kernel::routines::routine_of;
use ensydo_kernel::zone::Zone;
use ensydo_types::payload::{PAYLOAD_SCHEMA, parse_payload};
use serde_json::{Value, json};

/// 2025-12-23T10:13:20Z
const NOW: f64 = 1_766_484_800_000.0;
const DAY: f64 = 86_400_000.0;
const T: &str = "0mjiohngg0000aa";

struct Utc;

impl Zone for Utc {
    fn local_date(&self, ms: f64) -> String {
        iso_date((ms / DAY).floor() as i64)
    }
    fn local_ms(&self, date: &str, time: &str) -> f64 {
        let part = |s: &str, i: usize| s.split(['-', ':']).nth(i)?.parse::<i64>().ok();
        let ms = || {
            let days = days_from_civil(part(date, 0)?, part(date, 1)?, part(date, 2)?);
            let minutes = part(time, 0)? * 60 + part(time, 1)?;
            Some((days * 1440 + minutes) as f64 * 60_000.0)
        };
        ms().unwrap_or(f64::NAN)
    }
    fn local_time(&self, ms: f64) -> String {
        let minutes = (ms / 60_000.0).floor() as i64;
        format!("{:02}:{:02}", minutes / 60 % 24, minutes % 60)
    }
}

/// A record as a device reads it: these all pass the check.
fn record(kind: &str, fields: &Value) -> Obj {
    let v = json!({ "type": kind, "schema": PAYLOAD_SCHEMA, "t": T, "ts": {}, "fields": fields });
    parse_payload(&v.to_string(), NOW as i64).unwrap();
    v.as_object().unwrap().clone()
}

fn task(start: &str, reminders: &Value, repeat: &Value) -> Obj {
    let start = json!({ "date": start, "time": "09:00" });
    record(
        "item",
        &json!({ "title": "x", "order": "a0", "start": start, "reminders": reminders, "repeat": repeat }),
    )
}

fn habit(start: &str, often: &Value) -> Obj {
    let goal = json!({ "per": "day", "count": 1 });
    let mut fields = json!({
        "name": "h", "goal": goal, "order": "a0", "startDate": start,
    });
    if !often.is_null() {
        fields["often"] = often.clone();
    }
    record("habit", &fields)
}

/// This user's reminder for the habit `id`.
fn reminds(id: &str) -> Obj {
    record(
        "habitPrefs",
        &json!({ "habit": id, "reminders": ["09:00"] }),
    )
}

fn all(payloads: &[Obj]) -> Vec<HabitRecord<'_>> {
    const IDS: [&str; 4] = ["r0", "r1", "r2", "r3"];
    let with_id = payloads.iter().zip(IDS);
    with_id
        .map(|(p, id)| HabitRecord {
            id,
            space_id: "s",
            payload: Some(p),
        })
        .collect()
}

fn timeline(payloads: &[Obj]) -> Vec<TimelineEntry> {
    reminder_timeline(
        &all(payloads),
        NOW - DAY,
        NOW + 7.0 * DAY,
        NOW,
        1,
        &BTreeSet::new(),
        &Utc,
    )
    .unwrap()
}

fn schedule(payloads: &[Obj]) -> Vec<Scheduled> {
    let watched = BTreeSet::new();
    scheduled_reminders(&all(payloads), NOW, 100.0, 1, &[], &watched, &Utc).unwrap()
}

/// The reminders of the first record alone are there beside `other`.
fn beside(other: Obj) {
    let mine = task("2025-12-24", &json!([0]), &Value::Null);
    let alone = timeline(std::slice::from_ref(&mine));
    assert_eq!(alone.len(), 1);
    let scheduled = schedule(std::slice::from_ref(&mine));
    assert!(scheduled.iter().any(|s| s.item_id == "r0"));
    let both = [mine, other, reminds("r1")];
    let of_mine = timeline(&both).into_iter().filter(|e| e.id == "r0");
    assert_eq!(of_mine.collect::<Vec<_>>(), alone);
    assert!(schedule(&both).iter().any(|s| s.item_id == "r0"));
}

#[test]
fn a_task_whose_date_cant_be_read_leaves_the_other_reminders() {
    for repeat in [Value::Null, json!({ "freq": "daily", "interval": 1 })] {
        for date in ["x", "", "2026-13-01", "2026-1-1", "9999-99-99"] {
            beside(task(date, &json!([0]), &repeat));
        }
    }
}

#[test]
fn a_habit_whose_start_cant_be_read_leaves_the_other_reminders() {
    for start in ["!", "", "2026-13-01", "-0001-01-01"] {
        beside(habit(start, &Value::Null));
    }
    // It keeps its own too: only where its history starts isn't known.
    let own = |start: &str| timeline(&[habit(start, &Value::Null), reminds("r0")]);
    assert!(own("2025-12-01").len() > 7);
    assert_eq!(own("!"), own("2025-12-01"));
}

#[test]
fn only_the_date_that_cant_be_read_has_no_reminder() {
    let mut fields = json!({
        "title": "x", "order": "a0", "reminders": [0], "deadlineReminders": [0],
        "start": { "date": "x", "time": "09:00" },
        "deadline": { "date": "2025-12-25", "time": "09:00" },
    });
    let sources = |f: &Value| -> Vec<&str> {
        let entries = timeline(&[record("item", f)]);
        entries.iter().map(|e| e.source.name()).collect()
    };
    assert_eq!(sources(&fields), ["deadline"]);
    fields["start"]["date"] = json!("2025-12-24");
    fields["deadline"]["date"] = json!("x");
    assert_eq!(sources(&fields), ["start"]);
}

#[test]
fn a_task_with_very_many_reminders_fires_its_first_ones() {
    // Minutes from the start; the record keeps every one.
    let minutes: Vec<u32> = (0..60_000).collect();
    let daily = json!({ "freq": "daily", "interval": 1 });
    let p = task("2025-12-24", &json!(minutes), &daily);
    let before = p.clone();
    let fields = p["fields"].as_object().unwrap();
    let occurrences = tagged_occurrences(fields, NOW, NOW + 7.0 * DAY, 37.0, &Utc);
    assert!(occurrences.len() > 7);
    for (date, fires) in occurrences {
        let at = Utc.local_ms(&date, "09:00");
        let expected: Vec<f64> = (0..200).map(|m| at + f64::from(m) * 60_000.0).collect();
        assert_eq!(fires.iter().map(|f| f.at).collect::<Vec<_>>(), expected);
    }
    assert_eq!(p, before);
    beside(p);
}

#[test]
fn a_reminder_twice_fires_once() {
    let p = task("2025-12-24", &json!([10, 0, 10, 0]), &Value::Null);
    assert_eq!(timeline(&[p]).len(), 2);
}

#[test]
fn a_habits_history_starts_in_1970_at_the_earliest() {
    let from = |start: &str, days: &Value| {
        HabitData::from_json(&json!({ "startDate": start, "checkins": days }))
    };
    for start in ["0100-01-01", "1969-12-31"] {
        assert_eq!(first_day(&from(start, &json!({}))), "1970-01-01", "{start}");
    }
    for start in ["1970-01-01", "2026-02-03"] {
        assert_eq!(first_day(&from(start, &json!({}))), start);
    }
    // A check-in under something that isn't a date is none; an old one doesn't start it earlier.
    let day = json!({ "count": 1 });
    let days = json!({ "soon": day, "0100-01-01": day, "2026-02-01": day });
    let h = from("2026-02-03", &days);
    assert_eq!(h.checkins.len(), 2);
    assert_eq!(first_day(&h), "1970-01-01");
}

#[test]
fn a_routine_every_none_is_every_one() {
    let often = |n: u32| json!({ "type": "every", "n": n, "unit": "day", "from": "schedule" });
    let (none, one) = (
        habit("2025-12-01", &often(0)),
        habit("2025-12-01", &often(1)),
    );
    let routine = |p: &Obj| routine_of(p["fields"].as_object().unwrap(), None);
    assert_eq!(routine(&none), routine(&one));
    assert_eq!(
        timeline(&[none.clone(), reminds("r0")]),
        timeline(&[one, reminds("r0")])
    );
    beside(none);
}

#[test]
fn every_habit_is_worked_out_beside_one_with_a_date_that_cant_be_read() {
    let payloads = [habit("!", &Value::Null), habit("2025-12-01", &Value::Null)];
    let records = all(&payloads);
    assert_eq!(resolve_habits(&records, None).len(), 2);
    let overdue = overdue_on(&records, "2025-12-23", 1, &BTreeSet::new()).unwrap();
    assert!(overdue.routines.iter().any(|r| r.id == "r1"));
}

#[test]
fn a_habit_whose_start_cant_be_read_starts_with_its_first_check_in() {
    let from = |start: &str, days: &Value| {
        HabitData::from_json(&json!({ "startDate": start, "checkins": days }))
    };
    let days = json!({
        "2025-12-20": { "count": 1 }, "2025-12-18": { "count": 0, "skipped": true },
        "2025-12-10": { "count": 0 },
    });
    for start in ["!", "", "-0001-01-01", "2026-13-01"] {
        let h = from(start, &days);
        assert_eq!(h.start_date, "2025-12-18", "{start}");
        assert_eq!(first_day(&h), "2025-12-18", "{start}");
        assert!(!h.start_unknown());
        assert!(from(start, &json!({})).start_unknown());
    }
}

#[test]
fn a_habit_whose_start_cant_be_read_is_overdue_only_after_its_first_check_in() {
    let entry = |count: u32| json!({ "t": T, "fields": { "count": count } });
    let overdue = |days: Value| {
        let log = record(
            "habitLog",
            &json!({ "habit": "r0", "user": "me", "year": 2025, "days": days }),
        );
        let payloads = [habit("!", &Value::Null), log];
        let o = overdue_on(&all(&payloads), "2025-12-23", 1, &BTreeSet::new()).unwrap();
        o.routines.iter().map(|r| r.days).collect::<Vec<_>>()
    };
    assert!(overdue(json!({})).is_empty());
    // Done yesterday, and never before: nothing was missed.
    assert!(overdue(json!({ "2025-12-22": entry(1) })).is_empty());
    // Done once, then not for five days.
    assert_eq!(overdue(json!({ "2025-12-17": entry(1) })), [5]);
}

#[test]
fn a_large_checklist_merges_by_line() {
    // 12,000 lines of which two in three are the same two. One device rewrote every other line of
    // the middle, about 3,000; the other changed two lines there and added three at the end.
    let base: Vec<String> = (0..12_000)
        .map(|i| match i % 3 {
            0 => "- [ ] milk".to_owned(),
            1 => String::new(),
            _ => format!("- [ ] task {i}"),
        })
        .collect();
    let (mut older, mut newer, mut both) = (base.clone(), base.clone(), base.clone());
    let changed = [5_000, 7_001];
    let apart = |i: &usize| changed.iter().all(|c| i.abs_diff(*c) > 3);
    for i in (3_000..9_000).step_by(2).filter(apart) {
        older[i] = format!("- [x] done {i}");
        both[i].clone_from(&older[i]);
    }
    for text in [&mut newer, &mut both] {
        for i in changed {
            text[i] = format!("- [ ] changed {i}");
        }
        text.extend(["- [ ] a".into(), "- [ ] b".into(), "- [ ] c".into()]);
    }
    let merged = merge_text(&older.join("\n"), &base.join("\n"), &newer.join("\n"));
    assert_eq!(merged.split('\n').count(), 12_003);
    assert!(merged == both.join("\n"));
}

/// `lines` lines of only seven different ones, in an order `step` decides.
fn repetitive(step: usize, lines: usize) -> Vec<String> {
    (0..lines).map(|i| (i * step % 7).to_string()).collect()
}

fn count(text: &[String], line: &str) -> usize {
    text.iter().filter(|l| *l == line).count()
}

#[test]
fn large_repetitive_texts_merge_and_keep_what_both_wrote() {
    // 160 KB, quite different from each other, each with a line of its own.
    let base = repetitive(1, 80_000);
    let mut older = repetitive(3, 82_000);
    let mut newer = repetitive(5, 81_000);
    older.insert(40_000, "the older's line".into());
    newer.insert(20_000, "the newer's line".into());
    let merge =
        |a: &[String], b: &[String]| merge_text(&a.join("\n"), &base.join("\n"), &b.join("\n"));
    let merged = merge(&older, &newer);
    let lines: Vec<String> = merged.split('\n').map(str::to_owned).collect();
    assert_eq!(count(&lines, "the older's line"), 1);
    assert_eq!(count(&lines, "the newer's line"), 1);
    // The same again, on another device.
    assert_eq!(merged, merge(&older, &newer));
}

#[test]
fn an_edit_in_a_large_repetitive_text_merges_by_line() {
    let base = repetitive(1, 80_000);
    let (mut older, mut newer, mut both) = (base.clone(), base.clone(), base.clone());
    older.insert(100, "the older's line".into());
    newer.remove(70_000);
    newer.insert(70_000, "the newer's line".into());
    both.remove(70_000);
    both.insert(70_000, "the newer's line".into());
    both.insert(100, "the older's line".into());
    let merged = merge_text(&older.join("\n"), &base.join("\n"), &newer.join("\n"));
    assert!(merged == both.join("\n"));
}

#[test]
fn a_large_ordinary_note_merges_by_line() {
    // 512 KB: every other line empty, as Markdown's paragraphs.
    let base: Vec<String> = (0..24_000)
        .map(|i| match i % 2 {
            0 => format!("Paragraph {i} of a long note, some words."),
            _ => String::new(),
        })
        .collect();
    assert!(base.join("\n").len() > 500_000);
    let (mut older, mut newer, mut both) = (base.clone(), base.clone(), base.clone());
    for i in [10, 9_000, 23_990] {
        older[i] = format!("The older's {i}");
        both[i].clone_from(&older[i]);
    }
    for i in [500, 9_002, 20_000] {
        newer[i] = format!("The newer's {i}");
        both[i].clone_from(&newer[i]);
    }
    let merged = merge_text(&older.join("\n"), &base.join("\n"), &newer.join("\n"));
    assert!(merged == both.join("\n"));
}

#[test]
fn large_sets_merge_as_small_ones() {
    let values =
        |from: usize, to: usize| (from..to).map(|i| json!(i.to_string())).collect::<Vec<_>>();
    // The older took out the first 10,000 and added 30,000; the newer added 30,000 others.
    let base = values(0, 40_000);
    let older = values(10_000, 70_000);
    let newer: Vec<Value> = [base.clone(), values(100_000, 130_000)].concat();
    let expected = [
        values(10_000, 40_000),
        values(100_000, 130_000),
        values(40_000, 70_000),
    ];
    assert!(merge_set(&older, &base, &newer) == expected.concat());
}

#[test]
fn a_sets_values_are_the_same_as_before() {
    // `1` and `1.0` are two values, an object's keys may be in any order, and each comes once.
    let older = [json!(1), json!({ "a": 1, "b": [null] }), json!("1")];
    let newer = [
        json!(1.0),
        json!(true),
        json!({ "b": [null], "a": 1 }),
        json!(1.0),
    ];
    assert_eq!(
        merge_set(&older, &[], &newer),
        [
            json!(1.0),
            json!(true),
            json!({ "a": 1, "b": [null] }),
            json!(1),
            json!("1")
        ]
    );
}

#[test]
fn a_record_with_very_many_fields_merges_and_changes() {
    let fields = |side: &str| -> Obj {
        let own = (0..30_000).map(|i| (format!("{side}{i}"), json!(i)));
        own.collect()
    };
    let payload = |side: &str, t: &str| -> Obj {
        let v = json!({ "type": "item", "schema": 4, "t": t, "ts": {}, "fields": fields(side) });
        v.as_object().unwrap().clone()
    };
    let (a, b) = (payload("a", "1"), payload("b", "2"));
    let merged = merge_payloads(&a, &b, None).unwrap();
    assert_eq!(merged["fields"].as_object().unwrap().len(), 60_000);
    assert_eq!(merged["ts"].as_object().unwrap().len(), 30_000);
    let changes: Vec<(String, Option<Value>)> =
        fields("c").into_iter().map(|(k, v)| (k, Some(v))).collect();
    let mut next = |_: &str| "3".to_owned();
    let changed = set_fields(&a, &changes, &mut next).unwrap();
    assert_eq!(changed["fields"].as_object().unwrap().len(), 60_000);
}

#[test]
fn tasks_in_a_list_one_may_only_look_at_remind_of_nothing() {
    let task = task("2025-12-23", &json!([0]), &Value::Null);
    let records = [task, habit("2025-12-01", &Value::Null), reminds("r1")];
    let kinds = |watched: &BTreeSet<String>| {
        let at = reminder_timeline(&all(&records), NOW - DAY, NOW + DAY, NOW, 1, watched, &Utc);
        let kinds: BTreeSet<&str> = at.unwrap().iter().map(|e| e.kind).collect();
        kinds
    };
    assert_eq!(kinds(&BTreeSet::new()), BTreeSet::from(["habit", "item"]));
    // (One's own reminders of a routine watched there stay.)
    let seen = BTreeSet::from(["s".to_owned()]);
    assert_eq!(kinds(&seen), BTreeSet::from(["habit"]));
    let schedule = scheduled_reminders(&all(&records), NOW, 100.0, 1, &[], &seen, &Utc).unwrap();
    assert!(schedule.iter().all(|s| s.item_id != "r0"));
}
