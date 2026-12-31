//! The Reminders tool, the native app's alarms and the task card's details, checked against the web's
//! (`fixtures/reminders.fixture.json`, written by
//! `apps/web/src/lib/rust-reminders-fixtures.test.ts`) in Berlin at several moments.
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use ensydo_core::screens::alarms;
use ensydo_core::screens::reminders::{Kind, Note, Reminder, When, Why, build};
use ensydo_core::screens::row::DateFact;
use ensydo_core::screens::task::{self, evening_reminders};
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, Language};
use ensydo_kernel::habits::HabitRecord;
use ensydo_kernel::reminders::concerns_reminders;
use ensydo_kernel::view::{ListOwners, Record, ViewData, ViewOptions, project};
use indexmap::IndexMap;
use serde_json::{Value, json};

fn fixture() -> Value {
    serde_json::from_str(include_str!("../fixtures/reminders.fixture.json")).unwrap()
}

fn records(fx: &Value) -> Vec<Record> {
    fx["records"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| Record {
            id: r["id"].as_str().unwrap().into(),
            space_id: r["spaceId"].as_str().unwrap().into(),
            payload: r["payload"].as_object().cloned(),
        })
        .collect()
}

fn view(fx: &Value, records: &[Record]) -> ViewData {
    let watched = IndexMap::new();
    project(
        records.to_vec(),
        &ViewOptions {
            inbox_name: "Inbox",
            me: fx["me"].as_str(),
            watched: &watched,
            owners: &ListOwners::default(),
        },
    )
}

fn cx(fx: &Value, case: &Value) -> Cx {
    Cx {
        now: case["now"].as_f64().unwrap(),
        today: case["today"].as_str().unwrap().into(),
        tz: Tz::named(fx["zone"].as_str().unwrap()),
        me: fx["me"].as_str().map(str::to_owned),
        inbox_name: "Inbox".into(),
        language: Language::default(),
        week_start: 1,
        email: None,
        people: std::sync::Arc::default(),
        emails: std::sync::Arc::default(),
    }
}

fn row(r: &Reminder) -> Value {
    json!({
        "id": r.id,
        "at": r.at,
        "source": r.source,
        "occ": r.occ,
        "subject": r.subject,
        "kind": r.kind,
        "date": r.date,
        "note": said(&r.note, &r.date),
        "checkable": r.checkable,
        "snoozable": r.snoozable,
    })
}

/// A row's line as the fixture has it (`reminderNote`'s message and what it says): whether a day
/// is said, which (the reminder's own when none), and the time.
fn said(note: &Note, own_day: &str) -> Value {
    let when = |w: &When| {
        json!({
            "dated": w.day.is_some(),
            "date": w.day.as_ref().map_or(own_day.to_owned(), |d| d.date.clone()),
            "time": w.time,
        })
    };
    let day = |d: &DateFact, time: Option<&String>| json!({ "dated": true, "date": d.date, "time": time });
    let own = |time: &String| json!({ "dated": false, "date": own_day, "time": time });
    let (said, facts) = match note {
        Note::Source { source } => ("source", json!({ "source": source })),
        Note::Nothing => ("nothing", json!({})),
        Note::Overdue { when: w } => ("overdue", when(w)),
        Note::Deadline { when: w } => ("deadline", when(w)),
        Note::Snoozed => ("snoozed", json!({})),
        Note::SnoozedAt { time } => ("snoozedAt", own(time)),
        Note::SnoozedWas { when: w } => ("snoozedWas", when(w)),
        Note::Due { day: d } => ("due", day(d, None)),
        Note::At { time } => ("at", own(time)),
        Note::AtDay { day: d, time } => ("atDay", day(d, Some(time))),
        Note::Routine => ("routine", json!({})),
        Note::RoutineStreak => ("routineStreak", json!({})),
        Note::RoutineGoal { count, target } => {
            ("routineGoal", json!({ "count": count, "target": target }))
        }
        Note::RoutineOpen => ("routineOpen", json!({})),
    };
    let mut out = json!({ "said": said });
    out.as_object_mut()
        .unwrap()
        .extend(facts.as_object().unwrap().clone());
    out
}

/// Numbers compared as numbers (JSON keeps 0 and 0.0 apart).
fn n(v: &Value) -> Value {
    match v {
        Value::Number(x) => json!(x.as_f64().unwrap()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, v)| (k.clone(), n(v))).collect()),
        Value::Array(a) => Value::Array(a.iter().map(n).collect()),
        v => v.clone(),
    }
}

#[test]
fn the_reminders_tool_is_the_webs() {
    let fx = fixture();
    let records = records(&fx);
    let v = view(&fx, &records);
    let concerned: Vec<HabitRecord<'_>> = records
        .iter()
        .map(|r| HabitRecord {
            id: &r.id,
            space_id: &r.space_id,
            payload: r.payload.as_ref(),
        })
        .filter(|r| concerns_reminders(r.payload))
        .collect();
    for case in fx["cases"].as_array().unwrap() {
        let cx = cx(&fx, case);
        assert_eq!(cx.tz.local_hour(cx.now), case["hour"].as_i64().unwrap());
        let s = build(&concerned, &v, &cx, &[]);
        let missed: Vec<Value> = s
            .missed
            .iter()
            .map(|m| json!({ "last": row(&m.last), "occs": m.occs, "seen": m.seen, "today": m.today }))
            .collect();
        let at = case["today"].as_str().unwrap();
        assert_eq!(n(&json!(missed)), n(&case["missed"]), "missed {at}");
        assert_eq!(json!(s.unseen), case["unseen"], "unseen {at}");
        let coming: Vec<Value> = s.coming.iter().map(row).collect();
        assert_eq!(n(&json!(coming)), n(&case["coming"]), "coming {at}");
        // The next change: the first coming one, a missed one leaving the week, one coming into
        // it, or midnight (a routine's missed ones are today's), whichever is first.
        #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
        let midnight = cx.tz.next_midnight(cx.now).unwrap() as f64;
        let next = s.next_change_at.unwrap();
        assert!(next > cx.now && next <= midnight, "next change {at}");
        if let Some(first) = s.coming.first() {
            assert!(next <= first.at, "next change {at}");
        }
        assert!(s.coming.iter().all(|c| c.at <= cx.now + 7.0 * 86_400_000.0));
    }
}

/// For you's line under a missed one (`ReminderRow.svelte`'s `why`): a task's start or deadline,
/// whichever reminded, as the task has it; a routine's "open today"; nothing for a snooze.
#[test]
fn a_missed_one_says_why_it_waits() {
    let fx = fixture();
    let records = records(&fx);
    let v = view(&fx, &records);
    let concerned: Vec<HabitRecord<'_>> = records
        .iter()
        .map(|r| HabitRecord {
            id: &r.id,
            space_id: &r.space_id,
            payload: r.payload.as_ref(),
        })
        .filter(|r| concerns_reminders(r.payload))
        .collect();
    let mut said = std::collections::BTreeSet::new();
    for case in fx["cases"].as_array().unwrap() {
        let cx = cx(&fx, case);
        for m in build(&concerned, &v, &cx, &[]).missed {
            let r = &m.last;
            let task = v.tasks.get(&r.id);
            let date = |field: &str| {
                task.and_then(|t| t[field]["date"].as_str())
                    .map(str::to_owned)
            };
            match (&m.why, r.source.as_str()) {
                (Some(Why::Routine), _) => assert_eq!(r.kind, Kind::Habit, "{}", r.id),
                (Some(Why::Starts { day }), "start") => {
                    assert_eq!(Some(day.date.clone()), date("start"));
                }
                (Some(Why::Deadline { day }), "deadline") => {
                    assert_eq!(Some(day.date.clone()), date("deadline"));
                }
                (None, source) => {
                    assert!(source == "snooze" || task.is_none(), "{} {source}", r.id);
                }
                (why, source) => panic!("{}: {why:?} for {source}", r.id),
            }
            said.insert(match &m.why {
                Some(Why::Routine) => "routine",
                Some(Why::Starts { .. }) => "starts",
                Some(Why::Deadline { .. }) => "deadline",
                None => "none",
            });
        }
    }
    assert!(
        said.contains("routine") && said.contains("starts"),
        "{said:?}"
    );
}

#[test]
fn the_alarms_are_the_webs() {
    let fx = fixture();
    let records = records(&fx);
    let v = view(&fx, &records);
    let concerned: Vec<HabitRecord<'_>> = records
        .iter()
        .map(|r| HabitRecord {
            id: &r.id,
            space_id: &r.space_id,
            payload: r.payload.as_ref(),
        })
        .filter(|r| concerns_reminders(r.payload))
        .collect();
    let all: Vec<HabitRecord<'_>> = records
        .iter()
        .map(|r| HabitRecord {
            id: &r.id,
            space_id: &r.space_id,
            payload: r.payload.as_ref(),
        })
        .collect();
    let watched = std::collections::BTreeSet::new();
    let mut sources = std::collections::BTreeSet::new();
    for case in fx["cases"].as_array().unwrap() {
        let cx = cx(&fx, case);
        let a = alarms::build(&concerned, &all, &watched, &v, None, &cx, &|_, _| {
            Vec::new()
        });
        let got: Vec<Value> = a
            .reminders
            .iter()
            .map(|r| {
                sources.insert(r.source.clone());
                json!({ "id": r.id, "at": r.at, "source": r.source, "occ": r.occ, "local": r.local,
                    "note": said(&r.note, &ensydo_kernel::zone::Zone::local_date(&cx.tz, r.at)),
                    "until": r.until, "notes": r.notes, "checked": r.checked, "goal": r.goal })
            })
            .collect();
        let at = case["today"].as_str().unwrap();
        assert_eq!(n(&json!(got)), n(&case["alarms"]), "alarms {at}");
        // A subject for each, as the Reminders tool's.
        assert!(a.reminders.iter().all(|r| r.subject.is_some()), "{at}");
        // The overdue nudges, each morning's with what's overdue then.
        assert_eq!(json!(a.nudges), case["nudges"], "nudges {at}");
        // The next alarm: the first one still to come, a reminder or a nudge.
        #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
        let nudge = a.nudges.iter().map(|n| n.at as f64).find(|&t| t > cx.now);
        let reminder = a.reminders.iter().map(|r| r.at).find(|&t| t > cx.now);
        assert_eq!(
            a.next_change_at,
            reminder.into_iter().chain(nudge).min_by(f64::total_cmp),
            "{at}"
        );
    }
    // Its times are on the clock the settings say, else the phone's.
    let cx = cx(&fx, &fx["cases"][0]);
    let clock = |settings: Option<Value>| {
        let settings = settings.and_then(|s| s.as_object().cloned());
        alarms::build(
            &concerned,
            &all,
            &watched,
            &v,
            settings.as_ref(),
            &cx,
            &|_, _| Vec::new(),
        )
        .time_format
    };
    assert_eq!(clock(None), "auto");
    assert_eq!(clock(Some(json!({}))), "auto");
    assert_eq!(clock(Some(json!({ "timeFormat": "12" }))), "12");
    // Routines, the streak reminder, tasks' start and deadline reminders, a snooze.
    assert_eq!(
        sources.into_iter().collect::<Vec<_>>(),
        ["deadline", "habit", "snooze", "start", "streak"]
    );
}

#[test]
fn a_date_that_cant_be_read_leaves_every_other_reminder() {
    let fx = fixture();
    let sound = records(&fx);
    let me = fx["me"].as_str().unwrap();
    let record = |id: &str, kind: &str, fields: Value| Record {
        id: id.into(),
        space_id: me.into(),
        payload: json!({ "type": kind, "schema": 4, "t": "1", "fields": fields })
            .as_object()
            .cloned(),
    };
    let mut with = sound.clone();
    with.push(record(
        "unreadable-task",
        "item",
        json!({ "title": "x", "order": "a0", "start": { "date": "x", "time": "09:00" },
            "reminders": [0], "repeat": { "freq": "daily", "interval": 1 } }),
    ));
    with.push(record(
        "unreadable-habit",
        "habit",
        json!({ "name": "x", "order": "a0", "startDate": "!", "goal": { "per": "day", "count": 1 } }),
    ));
    let prefs = json!({ "habit": "unreadable-habit", "reminders": ["09:00"] });
    with.push(record("prefs", "habitPrefs", prefs));
    // What the alarms and the tool show of the other records.
    let shown = |records: &[Record], case: &Value| {
        let (v, cx) = (view(&fx, records), cx(&fx, case));
        let all: Vec<HabitRecord<'_>> = records
            .iter()
            .map(|r| HabitRecord {
                id: &r.id,
                space_id: &r.space_id,
                payload: r.payload.as_ref(),
            })
            .collect();
        let watched = std::collections::BTreeSet::new();
        let alarms = alarms::build(&all, &all, &watched, &v, None, &cx, &|_, _| Vec::new());
        let tool = build(&all, &v, &cx, &[]);
        let other = |id: &str| !id.starts_with("unreadable");
        let alarms: Vec<_> = alarms
            .reminders
            .into_iter()
            .filter(|a| other(&a.id))
            .collect();
        let coming: Vec<Value> = tool
            .coming
            .iter()
            .filter(|r| other(&r.id))
            .map(row)
            .collect();
        (alarms, coming)
    };
    for case in fx["cases"].as_array().unwrap() {
        let before = shown(&sound, case);
        assert!(!before.0.is_empty() && !before.1.is_empty());
        assert_eq!(shown(&with, case), before);
    }
}

/// BgjFBfdv: a task that keeps asking has an alarm for each time, which say where they stand; of
/// those gone by, only the newest is left (a phone that was off rings once), and none once the task
/// is finished, deleted, put off or no longer here.
#[test]
fn an_asking_tasks_alarms_come_back_until_its_over() {
    let fx = fixture();
    let me = fx["me"].as_str().unwrap();
    let alarms_at = |fields: &Value, now: f64| -> Vec<alarms::Alarm> {
        let mut own = json!({ "title": "Take the tablets", "order": "a0",
            "start": { "date": "2026-12-16", "time": "08:00" }, "reminders": [0], "askEvery": 10 });
        for (k, v) in fields.as_object().unwrap() {
            own[k] = v.clone();
        }
        let records = [Record {
            id: "tablets".into(),
            space_id: me.into(),
            payload: json!({ "type": "item", "schema": 4, "t": "1", "fields": own })
                .as_object()
                .cloned(),
        }];
        let all: Vec<HabitRecord<'_>> = records
            .iter()
            .map(|r| HabitRecord {
                id: &r.id,
                space_id: &r.space_id,
                payload: r.payload.as_ref(),
            })
            .collect();
        let mut cx = cx(&fx, &fx["cases"][0]);
        cx.now = now;
        cx.today = "2026-12-16".into();
        let v = view(&fx, &records);
        let watched = std::collections::BTreeSet::new();
        alarms::build(&all, &all, &watched, &v, None, &cx, &|_, _| Vec::new()).reminders
    };
    // 8:00 in Berlin.
    let eight = 1_797_404_400_000.0;
    let minute = 60_000.0;
    let hhmm = |a: &alarms::Alarm| a.asked.clone().map(|a| (a.times, a.now, a.next));

    let before = alarms_at(&json!({}), eight - minute);
    assert_eq!(before.len(), 13);
    assert_eq!(
        hhmm(&before[0]),
        Some((1, "08:00".into(), Some("08:10".into())))
    );
    assert_eq!(hhmm(&before[12]), Some((13, "10:00".into(), None)));
    assert!(
        before
            .iter()
            .all(|a| a.asked.as_ref().unwrap().first == "08:00")
    );

    // Twenty-five minutes in: the one of 8:20 waits, the older two are gone.
    let during = alarms_at(&json!({}), eight + 25.0 * minute);
    assert_eq!(
        hhmm(&during[0]),
        Some((3, "08:20".into(), Some("08:30".into())))
    );
    assert_eq!(
        during[0].asked.as_ref().unwrap().next_in,
        Some(10.0 * minute)
    );
    // The phone was off until the afternoon: the last one, once.
    assert_eq!(alarms_at(&json!({}), eight + 300.0 * minute).len(), 1);

    // Off, it comes once and says nothing of asking.
    let once = alarms_at(&json!({ "askEvery": null }), eight - minute);
    assert_eq!(once.len(), 1);
    assert_eq!(once[0].asked, None);

    // Over: finished, deleted.
    let now = eight + 25.0 * minute;
    let done = json!({ "completedAt": "2026-12-16T07:24:00.000Z" });
    assert_eq!(alarms_at(&done, now), []);
    let deleted = json!({ "deletedAt": "2026-12-16T07:24:00.000Z" });
    assert_eq!(alarms_at(&deleted, now), []);
    // Put off for an hour: quiet until then, and then it asks on.
    let later = alarms_at(&json!({ "snoozedUntil": "2026-12-16T08:25:00.000Z" }), now);
    let next: Vec<_> = later.iter().filter(|a| a.at > now).map(hhmm).collect();
    assert_eq!(next[0], Some((1, "09:25".into(), Some("09:35".into()))));
}

/// The choices as the web's fixture has them.
fn choices(c: &task::ReminderChoices) -> Value {
    json!({ "chips": c.chips, "tonight": c.tonight, "full": c.full })
}

#[test]
fn task_details_are_the_webs() {
    let fx = fixture();
    let records = records(&fx);
    let v = view(&fx, &records);
    let mut checked = 0;
    for case in fx["cases"].as_array().unwrap() {
        let cx = cx(&fx, case);
        for want in case["tasks"].as_array().unwrap() {
            let id = want["id"].as_str().unwrap();
            let c = task::build(&v, &cx, id).unwrap();
            let got = json!({
                "id": id,
                // (The chip's words have their own tests: `screens_list_task.rs`.)
                "when": { "day": c.when.day, "tone": c.when.tone },
                "section": c.section.as_ref().map(|s| s.id.clone()),
                "sections": c.sections.iter().map(|s| s.id.clone()).collect::<Vec<_>>(),
                "following": c.following,
                // (Their words have their own tests: `when.rs`.)
                "reminderChoices": choices(&c.reminder_choices),
                "deadlineReminderChoices": choices(&c.deadline_reminder_choices),
            });
            assert_eq!(got, *want, "{id} at {}", case["today"]);
            // Tonight's chips lose an hour at the next full hour: the card asks for a tick then.
            let tonight = c.reminder_choices.tonight && !c.reminder_choices.chips.is_empty();
            #[expect(clippy::cast_possible_truncation, reason = "ms, < 2^53")]
            let now = cx.now as i64;
            assert_eq!(
                c.next_change_at
                    .map(|at| at > now && at <= now + 3_600_000 && at % 3_600_000 == 0),
                tonight.then_some(true),
                "{id} at {}",
                case["today"]
            );
            checked += 1;
        }
    }
    assert!(checked >= 40, "{checked}");
}

#[test]
fn the_evenings_hours_are_the_webs() {
    let fx = fixture();
    for (hour, want) in fx["evening"].as_array().unwrap().iter().enumerate() {
        let hour = i64::try_from(hour).unwrap();
        assert_eq!(json!(evening_reminders(hour)), *want, "{hour}");
    }
}

/// The page as `RemindersPage.svelte` lays it out: the filter's chips, the missed of the chosen
/// kinds, and coming up by day, today first; with none chosen and with routines.
#[test]
fn the_reminders_page_is_the_webs() {
    let fx = fixture();
    let records = records(&fx);
    let v = view(&fx, &records);
    let concerned: Vec<HabitRecord<'_>> = records
        .iter()
        .map(|r| HabitRecord {
            id: &r.id,
            space_id: &r.space_id,
            payload: r.payload.as_ref(),
        })
        .filter(|r| concerns_reminders(r.payload))
        .collect();
    let mut pages = 0;
    for case in fx["cases"].as_array().unwrap() {
        let cx = cx(&fx, case);
        let at = case["today"].as_str().unwrap();
        let all = build(&concerned, &v, &cx, &[]);
        for want in case["pages"].as_array().unwrap() {
            let chosen: Vec<Kind> = serde_json::from_value(want["chosen"].clone()).unwrap();
            let s = build(&concerned, &v, &cx, &chosen);
            let got = json!({
                "chosen": want["chosen"],
                "kinds": s.kinds,
                "missed": s.missed.iter().map(|m| m.last.id.clone()).collect::<Vec<_>>(),
                "days": s.days.iter().map(|d| json!({
                    "date": d.date,
                    "today": d.today,
                    "reminders": d.reminders.iter().map(|r| format!("{} {}", r.id, r.at)).collect::<Vec<_>>(),
                })).collect::<Vec<_>>(),
            });
            assert_eq!(got, *want, "{at} {chosen:?}");
            // The bell counts every kind.
            assert_eq!(s.unseen, all.unseen, "{at}");
            pages += 1;
        }
        // A task's row has its list's mark, a routine's none (it draws its own icon).
        for r in all.missed.iter().map(|m| &m.last).chain(&all.coming) {
            let list = r.subject.as_ref().is_some_and(|s| s.list_id.is_some());
            assert_eq!(r.mark.is_some(), list, "{} {at}", r.id);
        }
        // The shell reads the days: coming up isn't sent twice.
        let sent = serde_json::to_value(&all).unwrap();
        assert!(sent.get("coming").is_none());
        assert!(sent["days"].is_array());
    }
    assert_eq!(pages, 8);
}
