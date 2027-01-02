//! The calendar's month (`screens/calendar_page.rs`, the web's `CalendarPhone.svelte` month): the
//! weeks of the month, each day's items in the web's order (deadlines, open tasks, done tasks,
//! repeats, then timed ones by start), bars for what covers whole days, the layers the settings
//! hide, and which task changes reach it.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    clippy::needless_pass_by_value,
    reason = "the helpers outside #[test] fns; a panic fails the test"
)]

use ensydo_core::screens::calendar_days::CalendarDays;
use ensydo_core::screens::calendar_layers::{CalendarLayers, Changes, Mark};
use ensydo_core::screens::calendar_page::{CalendarMonth, ItemKind, MonthDay, MonthItem};
use ensydo_core::screens::{self, Language, Screen, ScreenKey};
use ensydo_core::{Answer, CachedCalendar, Core, Effect, Event, Request, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};

/// 2026-12-15 12:00 in Berlin, a Tuesday.
const NOON: i64 = 1_797_332_400_000;
const URL: &str = "https://cal.example/home.ics";

fn record(id: &str, space: &str, kind: &str, fields: Value) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: space.into(),
        key_id: "k1".into(),
        payload: json!({ "type": kind, "schema": 4, "t": "0000000070000dev1", "fields": fields })
            .as_object()
            .cloned(),
        seq: 1,
        dirty: false,
        rev: 1,
        synced: None,
        pending: None,
        sent: Vec::new(),
    }
}

fn list(id: &str, color: Option<&str>) -> LocalRecord {
    record(
        id,
        id,
        "list",
        json!({ "name": id, "order": id, "deletedAt": null, "inbox": id == "u1", "color": color }),
    )
}

fn task(id: &str, list: &str, extra: Value) -> LocalRecord {
    let mut fields = json!({ "kind": "task", "title": id, "order": id });
    let obj = fields.as_object_mut().unwrap();
    for (k, v) in extra.as_object().unwrap() {
        obj.insert(k.clone(), v.clone());
    }
    record(id, list, "item", fields)
}

fn day(date: &str) -> Value {
    json!({ "date": date, "time": null })
}

fn calendar() -> LocalRecord {
    named_calendar("Home")
}

fn named_calendar(name: &str) -> LocalRecord {
    record(
        "home",
        "u1",
        "calendar",
        json!({ "name": name, "color": "green", "order": "a0",
                "source": { "kind": "ics", "url": URL }, "hidden": false, "inToday": false }),
    )
}

fn settings(hidden: &[&str]) -> LocalRecord {
    record("set", "u1", "settings", json!({ "calendarHidden": hidden }))
}

fn ics() -> String {
    [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "BEGIN:VEVENT\r\nUID:lunch\r\nSUMMARY:Lunch\r\nDTSTART:20261215T110000Z\r\nDTEND:20261215T120000Z\r\nEND:VEVENT",
        "BEGIN:VEVENT\r\nUID:early\r\nSUMMARY:Early\r\nDTSTART:20261215T060000Z\r\nDTEND:20261215T063000Z\r\nEND:VEVENT",
        "BEGIN:VEVENT\r\nUID:trip\r\nSUMMARY:Trip\r\nDTSTART;VALUE=DATE:20261214\r\nDTEND;VALUE=DATE:20261217\r\nEND:VEVENT",
        "BEGIN:VEVENT\r\nUID:off\r\nSUMMARY:Off\r\nSTATUS:CANCELLED\r\nDTSTART:20261215T080000Z\r\nDTEND:20261215T090000Z\r\nEND:VEVENT",
        "BEGIN:VEVENT\r\nUID:no\r\nSUMMARY:Declined\r\nDTSTART:20261216T080000Z\r\nDTEND:20261216T090000Z\r\nATTENDEE;PARTSTAT=DECLINED:mailto:ME@example.com\r\nEND:VEVENT",
        "BEGIN:VEVENT\r\nUID:long\r\nSUMMARY:Retreat\r\nDTSTART:20261227T160000Z\r\nDTEND:20261229T100000Z\r\nEND:VEVENT",
        "END:VCALENDAR",
    ]
    .join("\r\n")
}

fn kept(body: String) -> CachedCalendar {
    CachedCalendar {
        id: "home".into(),
        url: URL.into(),
        hash: Some(ensydo_kernel::calendar::content_hash(&body)),
        body: body.into_bytes(),
        etag: None,
        last_modified: None,
        fetched_at: NOON,
        checked_at: NOON,
        error: None,
    }
}

fn storage(requests: &[Request]) -> Vec<(u32, StorageOp)> {
    requests
        .iter()
        .filter_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(op), Some(id)) => Some((id, op.clone())),
            _ => None,
        })
        .collect()
}

fn told(requests: &[Request]) -> Vec<ScreenKey> {
    requests
        .iter()
        .filter_map(|r| match &r.effect {
            Effect::Screens { changed } => Some(changed.clone()),
            _ => None,
        })
        .flatten()
        .collect()
}

fn key(month: Option<&str>) -> ScreenKey {
    ScreenKey::Calendar {
        month: month.map(str::to_owned),
    }
}

/// Started at noon (Monday-first weeks unless `sunday`), the month shown, these records loaded
/// and the calendar's kept file read.
fn loaded(records: Vec<LocalRecord>, sunday: bool) -> Core {
    loaded_from(records, sunday, ics(), Some("me@example.com"))
}

/// [loaded], with this feed in the calendar's kept file.
fn loaded_from(records: Vec<LocalRecord>, sunday: bool, feed: String, email: Option<&str>) -> Core {
    loaded_at(NOON, records, sunday, feed, email)
}

/// [`loaded_from`] with the clock at [now].
fn loaded_at(
    now: i64,
    records: Vec<LocalRecord>,
    sunday: bool,
    feed: String,
    email: Option<&str>,
) -> Core {
    let mut core = Core::new();
    let out = core.update(Event::Screens(screens::Event::Start {
        now,
        zone: "Europe/Berlin".into(),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language {
            language: "en".into(),
            day_first: true,
        },
        week_starts_on: sunday.then_some(0),
        server: None,
        email: email.map(str::to_owned),
    }));
    // No screens kept from before.
    let [(id, StorageOp::GetMeta { .. })] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    let out = core.resolve(id, Answer::Meta { value: None }).unwrap();
    let [(_, StorageOp::GetMeta { .. }), (id, StorageOp::All)] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    core.update(Event::Screens(screens::Event::Show { key: key(None) }));
    let out = core.resolve(id, Answer::Records { records }).unwrap();
    if let [(id, StorageOp::Calendars)] = storage(&out)[..] {
        core.resolve(
            id,
            Answer::Calendars {
                calendars: vec![kept(feed)],
            },
        )
        .unwrap();
    }
    core
}

fn month(core: &Core, month: Option<&str>) -> CalendarMonth {
    match core.screen(&key(month)) {
        Some(Screen::Calendar(m)) => (**m).clone(),
        other => panic!("{other:?}"),
    }
}

fn on<'a>(m: &'a CalendarMonth, date: &str) -> &'a MonthDay {
    m.weeks
        .iter()
        .flat_map(|w| &w.days)
        .find(|d| d.date == date)
        .unwrap()
}

fn items(d: &MonthDay) -> Vec<(&str, ItemKind)> {
    d.items.iter().map(|i| (i.key.as_str(), i.kind)).collect()
}

fn base() -> Vec<LocalRecord> {
    vec![
        list("u1", None),
        list("l", Some("blue")),
        calendar(),
        task(
            "low",
            "l",
            json!({ "start": day("2026-12-15"), "priority": 1 }),
        ),
        task(
            "high",
            "l",
            json!({ "start": day("2026-12-15"), "priority": 3 }),
        ),
        task(
            "done",
            "l",
            json!({ "start": day("2026-12-15"), "completedAt": "2026-12-15T08:00:00.000Z" }),
        ),
        task(
            "late",
            "u1",
            json!({ "deadline": { "date": "2026-12-10", "time": null } }),
        ),
        task(
            "soon",
            "l",
            json!({ "deadline": { "date": "2026-12-15", "time": null }, "priority": 0 }),
        ),
        task(
            "nine",
            "l",
            json!({ "start": { "date": "2026-12-15", "time": "09:00" }, "duration": 30 }),
        ),
        task(
            "week",
            "u1",
            json!({ "start": day("2026-12-01"), "repeat": { "freq": "weekly", "interval": 1 } }),
        ),
        task(
            "trek",
            "l",
            json!({ "start": day("2026-12-21"), "duration": 3 * 24 * 60 }),
        ),
        task(
            "memo",
            "l",
            json!({ "kind": "note", "start": day("2026-12-15") }),
        ),
    ]
}

#[test]
fn the_month_is_its_whole_weeks() {
    let m = month(&loaded(base(), false), None);
    assert_eq!(
        (m.month.as_str(), m.prev.as_str(), m.next.as_str()),
        ("2026-12", "2026-11", "2027-01")
    );
    assert_eq!(
        (m.today.as_str(), m.this_month.as_str()),
        ("2026-12-15", "2026-12")
    );
    assert_eq!(m.weekdays, vec![1, 2, 3, 4, 5, 6, 0]);
    assert_eq!(m.weeks.len(), 5);
    let first = &m.weeks[0].days[0];
    assert_eq!(
        (first.date.as_str(), first.day, first.in_month),
        ("2026-11-30", 30, false)
    );
    assert!(on(&m, "2026-12-15").today && !on(&m, "2026-12-16").today);
    // Midnight in Berlin: the shell's tick then moves today on.
    assert_eq!(m.next_day_at, Some(NOON + 12 * 3_600_000));

    let m = month(&loaded(base(), true), None);
    assert_eq!(m.weekdays, vec![0, 1, 2, 3, 4, 5, 6]);
    assert_eq!(m.weeks[0].days[0].date, "2026-11-29");
}

#[test]
fn a_day_lists_deadlines_tasks_by_priority_done_repeats_then_timed() {
    let m = month(&loaded(base(), false), None);
    let d = on(&m, "2026-12-15");
    assert_eq!(
        items(d),
        vec![
            ("dl:soon", ItemKind::Deadline),
            ("high", ItemKind::Task),
            ("low", ItemKind::Task),
            ("done", ItemKind::Task),
            ("rep:week:2026-12-15", ItemKind::Ghost),
            ("home/early", ItemKind::Event),
            ("nine", ItemKind::Task),
            ("home/lunch", ItemKind::Event),
        ]
    );
    // Colours: the list's, none for the Inbox, the calendar's for events.
    assert_eq!(d.items[1].color.as_deref(), Some("blue"));
    assert_eq!(d.items[4].color, None);
    assert_eq!(d.items[7].color.as_deref(), Some("green"));
    // A task's list, where its card opens; an event has none.
    assert_eq!(d.items[1].list_id.as_deref(), Some("l"));
    assert_eq!(d.items[7].list_id, None);
    assert!(d.items[3].done && !d.items[1].done);
    // A deadline today is due, as is a missed one.
    assert!(d.items[0].due);
    assert_eq!(
        items(on(&m, "2026-12-10")),
        vec![("dl:late", ItemKind::Deadline)]
    );
    assert!(on(&m, "2026-12-10").items[0].due);
    // The weekly ghosts: every Tuesday after its start, within the grid.
    for date in ["2026-12-08", "2026-12-22", "2026-12-29"] {
        assert_eq!(items(on(&m, date))[0].1, ItemKind::Ghost, "{date}");
    }
    assert_eq!(items(on(&m, "2026-12-01")), vec![("week", ItemKind::Task)]);
    // A declined event (by the account's address, ME@example.com in the feed) is shown struck through.
    let no = &on(&m, "2026-12-16").items[0];
    assert!(no.key == "home/no" && no.done);
}

#[test]
fn whole_days_are_bars_across_the_week() {
    let m = month(&loaded(base(), false), None);
    // Dec 14–20: the trip, Monday to Wednesday.
    let w = &m.weeks[2];
    assert_eq!(w.days[0].date, "2026-12-14");
    let [trip] = &w.bars[..] else {
        panic!("{:?}", w.bars)
    };
    assert_eq!(
        (trip.key.as_str(), trip.start, trip.end, trip.line),
        ("home/trip", 0, 2, 0)
    );
    assert!(!trip.cut_start && !trip.cut_end);
    assert_eq!(w.days[1].bar_lines, vec![0]);
    assert!(w.days[3].bar_lines.is_empty());
    // Dec 21–27: the trek over three days, then the retreat that starts on Sunday and goes on.
    let w = &m.weeks[3];
    let keys: Vec<(&str, u8, u8, u32, bool)> = w
        .bars
        .iter()
        .map(|b| (b.key.as_str(), b.start, b.end, b.line, b.cut_end))
        .collect();
    assert_eq!(
        keys,
        vec![("span:trek", 0, 2, 0, false), ("home/long", 6, 6, 0, true)]
    );
    assert_eq!(w.bars[0].task_id.as_deref(), Some("trek"));
    assert!(w.bars[0].list_id.is_some() && trip.list_id.is_none());
    // A span's task isn't a chip too; the retreat isn't one of the day's timed events.
    assert!(on(&m, "2026-12-21").items.is_empty());
    assert!(on(&m, "2026-12-27").items.is_empty());
    let next = &m.weeks[4].bars[0];
    assert_eq!(
        (next.key.as_str(), next.start, next.end, next.cut_start),
        ("home/long", 0, 1, true)
    );
}

#[test]
fn the_layers_hide_lists_deadlines_completed_and_declined() {
    let mut records = base();
    records.push(settings(&["list:l", "deadlines", "completed", "declined"]));
    let m = month(&loaded(records, false), None);
    assert_eq!(
        items(on(&m, "2026-12-15")),
        vec![
            ("rep:week:2026-12-15", ItemKind::Ghost),
            ("home/early", ItemKind::Event),
            ("home/lunch", ItemKind::Event),
        ]
    );
    assert!(on(&m, "2026-12-16").items.is_empty());
    assert!(on(&m, "2026-12-10").items.is_empty());
}

#[test]
fn another_month_is_its_own_key() {
    let mut core = loaded(base(), false);
    core.update(Event::Screens(screens::Event::Show {
        key: key(Some("2027-01")),
    }));
    let m = month(&core, Some("2027-01"));
    assert_eq!((m.month.as_str(), m.prev.as_str()), ("2027-01", "2026-12"));
    assert_eq!(m.weeks[0].days[0].date, "2026-12-28");
    // The weekly task's ghosts go on into January.
    assert_eq!(
        items(on(&m, "2027-01-05")),
        vec![("rep:week:2027-01-05", ItemKind::Ghost)]
    );
}

#[test]
fn a_task_elsewhere_leaves_the_month_alone() {
    let mut core = loaded(base(), false);
    // Changed records are read again; the month is told only when one of them is on it.
    let read = |core: &mut Core, record: LocalRecord| {
        let out = core.update(Event::Screens(screens::Event::Changed {
            ids: vec![record.id.clone()],
        }));
        let [(id, StorageOp::GetMany { .. })] = storage(&out)[..] else {
            panic!("{out:?}")
        };
        let out = core
            .resolve(
                id,
                Answer::Many {
                    records: vec![Some(record)],
                },
            )
            .unwrap();
        told(&out)
    };
    let mut far = task("far", "l", json!({ "start": day("2027-03-02") }));
    far.rev = 2;
    assert!(!read(&mut core, far).contains(&key(None)));
    let mut near = task("near", "l", json!({ "start": day("2026-12-31") }));
    near.rev = 2;
    assert!(read(&mut core, near).contains(&key(None)));
    assert_eq!(
        items(on(&month(&core, None), "2026-12-31")),
        vec![("near", ItemKind::Task)]
    );
}

/// The month of the web-and-native comparison's sample, its 3 days, Schedule and Plan mode's To
/// schedule (the native
/// app's screenshot tests draw them: apps/android/native/app/src/test/resources/calendar-month.json, written anew with
/// `UPDATE_FIXTURES=1`): what the core sends the app, so the app is tested on the core's JSON.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_sample_is_the_cores_month() {
    let named = |id: &str, name: &str, color: Option<&str>| {
        record(
            id,
            id,
            "list",
            json!({ "name": name, "order": id, "deletedAt": null, "inbox": id == "u1", "color": color }),
        )
    };
    let team = record(
        "home",
        "u1",
        "calendar",
        json!({ "name": "Team", "color": "violet", "order": "a0",
                "source": { "kind": "ics", "url": URL }, "hidden": false, "inToday": false }),
    );
    let titled = |id: &str, list: &str, title: &str, extra: Value| {
        let mut r = task(id, list, extra);
        if let Some(fields) = r
            .payload
            .as_mut()
            .and_then(|p| p.get_mut("fields"))
            .and_then(Value::as_object_mut)
        {
            fields.insert("title".into(), title.into());
        }
        r
    };
    let records = vec![
        named("u1", "Inbox", None),
        named("work", "Work", Some("blue")),
        named("home2", "Home", Some("green")),
        team,
        titled(
            "q",
            "work",
            "Quarterly report",
            json!({ "deadline": day("2026-12-11") }),
        ),
        titled(
            "pr",
            "work",
            "Review PR",
            json!({ "start": day("2026-12-15"), "priority": 3 }),
        ),
        titled(
            "sprint",
            "work",
            "Plan the sprint",
            json!({ "start": day("2026-12-14") }),
        ),
        titled(
            "rel",
            "work",
            "Release",
            json!({ "start": { "date": "2026-12-16", "time": "09:00" }, "duration": 30 }),
        ),
        titled(
            "conf",
            "work",
            "Conference",
            json!({ "start": day("2026-12-02"), "duration": 2 * 24 * 60 }),
        ),
        titled(
            "water",
            "home2",
            "Water the plants",
            json!({ "start": day("2026-12-01"), "repeat": { "freq": "weekly", "interval": 1 } }),
        ),
        titled(
            "rent",
            "home2",
            "Pay rent",
            json!({ "start": day("2026-12-01"), "completedAt": "2026-12-01T09:00:00.000Z" }),
        ),
        titled(
            "gifts",
            "home2",
            "Buy gifts",
            json!({ "start": day("2026-12-19"), "priority": 2 }),
        ),
        titled(
            "mom",
            "u1",
            "Call mom",
            json!({ "start": day("2026-12-15") }),
        ),
        titled(
            "flights",
            "u1",
            "Book flights",
            json!({ "deadline": day("2026-12-20") }),
        ),
    ];
    let feed = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "X-WR-CALNAME:Team",
        "BEGIN:VEVENT\r\nUID:sync\r\nSUMMARY:Team sync\r\nDTSTART:20261201T100000\r\nDTEND:20261201T103000\r\nRRULE:FREQ=WEEKLY;COUNT=5\r\nEND:VEVENT",
        "BEGIN:VEVENT\r\nUID:lunch\r\nSUMMARY:Lunch with Sam\r\nSTATUS:TENTATIVE\r\nLOCATION:Café Luna\\, Main Street 4\r\nDESCRIPTION:Table for two. Menu: https://example.com/menu\r\nURL:https://example.com/lunch\r\nORGANIZER;CN=Sam:mailto:sam@example.com\r\nATTENDEE;CN=Sam;PARTSTAT=ACCEPTED:mailto:sam@example.com\r\nATTENDEE;CN=Kim;PARTSTAT=TENTATIVE:mailto:kim@example.com\r\nATTACH;FILENAME=menu.pdf:https://example.com/menu.pdf\r\nDTSTART:20261215T120000\r\nDTEND:20261215T130000\r\nEND:VEVENT",
        "BEGIN:VEVENT\r\nUID:ski\r\nSUMMARY:Ski trip\r\nDTSTART;VALUE=DATE:20261226\r\nDTEND;VALUE=DATE:20261230\r\nEND:VEVENT",
        "BEGIN:VEVENT\r\nUID:party\r\nSUMMARY:Holiday party\r\nDTSTART:20261218T190000\r\nDTEND:20261218T230000\r\nEND:VEVENT",
        "BEGIN:VEVENT\r\nUID:dentist\r\nSUMMARY:Dentist\r\nDTSTART:20261209T150000\r\nDTEND:20261209T160000\r\nEND:VEVENT",
        "END:VCALENDAR",
    ]
    .join("\r\n");
    let mut core = loaded_from(records, false, feed, None);
    // The month, and the same days as 3 days (from the 14th) and Schedule (from today).
    days(&mut core, Some("2026-12-14"), 3);
    days(&mut core, None, 14);
    event(&mut core, "home/lunch").unwrap();
    // Plan mode on: To schedule, and the runs' free stretches moving with the clock.
    core.update(Event::Screens(screens::Event::Show {
        key: ScreenKey::CalendarPlan,
    }));
    let samples = [
        (key(None), "calendar-month.json"),
        (
            ScreenKey::CalendarDays {
                from: Some("2026-12-14".into()),
                count: 3,
            },
            "calendar-days.json",
        ),
        (
            ScreenKey::CalendarDays {
                from: None,
                count: 14,
            },
            "calendar-schedule.json",
        ),
        (
            ScreenKey::CalendarEvent {
                key: "home/lunch".into(),
            },
            "calendar-event.json",
        ),
        (ScreenKey::CalendarPlan, "calendar-plan.json"),
    ];
    for (k, file) in samples {
        let screen = core.screen(&k).unwrap();
        let json = serde_json::to_string_pretty(screen).unwrap() + "\n";
        let path = format!(
            "{}/../../apps/android/native/app/src/test/resources/{file}",
            env!("CARGO_MANIFEST_DIR")
        );
        if std::env::var_os("UPDATE_FIXTURES").is_some() {
            std::fs::write(&path, &json).unwrap();
        }
        assert_eq!(
            std::fs::read_to_string(&path).unwrap_or_default(),
            json,
            "the native app's sample {file} is out of date: UPDATE_FIXTURES=1 cargo test"
        );
    }
}

#[test]
fn the_tick_at_midnight_moves_today_on() {
    let mut core = loaded(base(), false);
    core.update(Event::Screens(screens::Event::Tick {
        now: NOON + 12 * 3_600_000 + 1_000,
    }));
    let m = month(&core, None);
    assert_eq!(m.today, "2026-12-16");
    assert!(on(&m, "2026-12-16").today && !on(&m, "2026-12-15").today);
}

#[test]
fn declined_is_by_the_accounts_address_or_the_calendars_names() {
    let declined = |records: Vec<LocalRecord>, email: Option<&str>| {
        let m = month(&loaded_from(records, false, ics(), email), None);
        let no = &on(&m, "2026-12-16").items[0];
        assert_eq!(no.key, "home/no");
        no.done
    };
    let with = |cal: LocalRecord| {
        let mut r = base();
        r.retain(|x| x.id != "home");
        r.push(cal);
        r
    };
    // Signed out, a calendar named otherwise: not the user's address.
    assert!(!declined(with(named_calendar("Home")), None));
    // Signed out, a calendar named by the address (Google's are): it is.
    assert!(declined(with(named_calendar(" Me@Example.com")), None));
    // Another account's address: not declined by this user.
    assert!(!declined(base(), Some("other@example.com")));
}

#[test]
fn the_settings_week_start_goes_before_the_shells() {
    let weekdays = |week: Option<&str>, sunday: bool| {
        let mut r = base();
        r.push(record(
            "set",
            "u1",
            "settings",
            json!({ "weekStart": week }),
        ));
        month(&loaded(r, sunday), None).weekdays[0]
    };
    // "sun" and "mon" in the settings win; "auto" (or none) is the shell's region.
    assert_eq!(weekdays(Some("sun"), false), 0);
    assert_eq!(weekdays(Some("mon"), true), 1);
    assert_eq!(weekdays(Some("auto"), true), 0);
    assert_eq!(weekdays(None, false), 1);
}

fn days(core: &mut Core, from: Option<&str>, count: u8) -> CalendarDays {
    let key = ScreenKey::CalendarDays {
        from: from.map(str::to_owned),
        count,
    };
    core.update(Event::Screens(screens::Event::Show { key: key.clone() }));
    match core.screen(&key) {
        Some(Screen::CalendarDays(d)) => (**d).clone(),
        other => panic!("{other:?}"),
    }
}

// @feature:calendar.views
#[test]
fn a_run_of_days_has_spans_untimed_and_placed_blocks() {
    let mut core = loaded(base(), false);
    let d = days(&mut core, Some("2026-12-14"), 3);
    assert_eq!(
        (d.from.as_str(), d.prev.as_str(), d.next.as_str()),
        ("2026-12-14", "2026-12-11", "2026-12-17")
    );
    let dates: Vec<&str> = d.days.iter().map(|x| x.date.as_str()).collect();
    assert_eq!(dates, vec!["2026-12-14", "2026-12-15", "2026-12-16"]);
    let tue = &d.days[1];
    assert!(tue.today && (tue.day, tue.weekday) == (15, 2));
    // The trip covers it whole; the month's chips, untimed first, are the same.
    let keys = |v: &[MonthItem]| v.iter().map(|i| i.key.clone()).collect::<Vec<_>>();
    assert_eq!(keys(&tue.spans), vec!["home/trip"]);
    assert_eq!(
        keys(&tue.untimed),
        vec!["dl:soon", "high", "low", "done", "rep:week:2026-12-15"]
    );
    // Timed by start in Berlin: 07:00 for 30 min, the 09:00 task for its 30, lunch at noon.
    let blocks: Vec<(&str, u16, u16, u8, u8)> = tue
        .blocks
        .iter()
        .map(|b| (b.item.key.as_str(), b.start, b.end, b.column, b.columns))
        .collect();
    assert_eq!(
        blocks,
        vec![
            ("home/early", 420, 450, 0, 1),
            ("nine", 540, 570, 0, 1),
            ("home/lunch", 720, 780, 0, 1),
        ]
    );
    // One bar over the three days for the trip.
    assert_eq!(d.bars.len(), 1);
    assert_eq!(
        (d.bars[0].start, d.bars[0].end, d.bars[0].cut_end),
        (0, 2, false)
    );

    // Schedule: 14 days from today, a page is a week.
    let s = days(&mut core, None, 14);
    assert_eq!(s.days.len(), 14);
    assert_eq!(
        (s.from.as_str(), s.next.as_str(), s.prev.as_str()),
        ("2026-12-15", "2026-12-22", "2026-12-08")
    );
    let trek: Vec<&str> = s
        .days
        .iter()
        .filter(|x| x.spans.iter().any(|i| i.key == "span:trek"))
        .map(|x| x.date.as_str())
        .collect();
    assert_eq!(trek, vec!["2026-12-21", "2026-12-22", "2026-12-23"]);
}

// @feature:calendar.views
#[test]
fn a_run_of_seven_days_is_the_week_it_is_in() {
    // Monday first: Thursday the 17th's week starts on the 14th, a page is a week.
    let mut core = loaded(base(), false);
    let w = days(&mut core, Some("2026-12-17"), 7);
    assert_eq!(
        (w.from.as_str(), w.prev.as_str(), w.next.as_str()),
        ("2026-12-14", "2026-12-07", "2026-12-21")
    );
    assert_eq!(w.days.len(), 7);
    assert_eq!(w.days[6].date, "2026-12-20");
    // Today's week without a day; Sunday first when the region has it.
    let mut core = loaded(base(), true);
    let w = days(&mut core, None, 7);
    assert_eq!((w.from.as_str(), w.days[0].weekday), ("2026-12-13", 0));
    // Other runs start where they're asked to.
    assert_eq!(days(&mut core, Some("2026-12-17"), 3).from, "2026-12-17");
}

#[test]
fn a_task_elsewhere_leaves_the_run_alone() {
    let mut core = loaded(base(), false);
    days(&mut core, Some("2026-12-28"), 3);
    let run = ScreenKey::CalendarDays {
        from: Some("2026-12-28".into()),
        count: 3,
    };
    let mut read = |record: LocalRecord| {
        let out = core.update(Event::Screens(screens::Event::Changed {
            ids: vec![record.id.clone()],
        }));
        let [(id, StorageOp::GetMany { .. })] = storage(&out)[..] else {
            panic!("{out:?}")
        };
        let out = core
            .resolve(
                id,
                Answer::Many {
                    records: vec![Some(record)],
                },
            )
            .unwrap();
        told(&out)
    };
    let mut far = task("far", "l", json!({ "start": day("2027-01-05") }));
    far.rev = 2;
    assert!(!read(far).contains(&run));
    let mut near = task(
        "near",
        "l",
        json!({ "start": { "date": "2026-12-29", "time": "10:15" } }),
    );
    near.rev = 2;
    assert!(read(near).contains(&run));
    // A time without a duration: a point at 10:15, beside nothing.
    let d = days(&mut core, Some("2026-12-28"), 3);
    let b = &d.days[1].blocks[0];
    assert_eq!(
        (b.item.key.as_str(), b.start, b.end, b.point),
        ("near", 615, 615, true)
    );
    // The retreat covers the 28th whole and ends on the 29th: a span on both.
    assert!(d.days[0].spans.iter().any(|i| i.key == "home/long"));
}

/// Event `key`'s details, shown.
fn event(core: &mut Core, key: &str) -> Option<screens::calendar_event::CalendarEvent> {
    let k = ScreenKey::CalendarEvent { key: key.into() };
    core.update(Event::Screens(screens::Event::Show { key: k.clone() }));
    match core.screen(&k) {
        Some(Screen::CalendarEvent(e)) => Some((**e).clone()),
        Some(Screen::Missing) => None,
        other => panic!("{other:?}"),
    }
}

// @feature:calendar.events
#[test]
fn an_events_details_are_its_calendar_time_answer_and_text() {
    use screens::calendar_event::EventTime;
    let feed = ics().replace(
        "END:VCALENDAR",
        [
            "BEGIN:VEVENT\r\nUID:call\r\nSUMMARY:Call\r\nSTATUS:TENTATIVE\r\nLOCATION:Room 4\r\nDESCRIPTION:Bring notes\r\nURL:https://example.com/agenda\r\nDTSTART:20261215T080000Z\r\nDTEND:20261215T090000Z\r\nATTENDEE;PARTSTAT=ACCEPTED:mailto:Me@example.com\r\nEND:VEVENT",
            "BEGIN:VEVENT\r\nUID:meet\r\nSUMMARY:Plan\r\nLOCATION:Main St 1\r\nDESCRIPTION:<p>See <a href=\"https://docs.example.com/plan\">the plan</a></p>\r\nX-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij\r\nORGANIZER;CN=Ann:mailto:ann@example.com\r\nATTENDEE;CN=Ann;PARTSTAT=ACCEPTED:mailto:ann@example.com\r\nATTENDEE;CN=Bo;PARTSTAT=TENTATIVE:mailto:bo@example.com\r\nATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:cy@example.com\r\nATTACH;FILENAME=notes.pdf:https://files.example.com/notes.pdf\r\nATTACH:ftp://files.example.com/x\r\nDTSTART;VALUE=DATE:20261217\r\nDTEND;VALUE=DATE:20261218\r\nEND:VEVENT",
            "BEGIN:VEVENT\r\nUID:ping\r\nSUMMARY:Ping\r\nLOCATION:  \r\nURL:mailto:sam@example.com\r\nDTSTART:20261215T100000Z\r\nDTEND:20261215T100000Z\r\nEND:VEVENT",
            "END:VCALENDAR",
        ]
        .join("\r\n")
        .as_str(),
    );
    let mut core = loaded_from(base(), false, feed, Some("me@example.com"));
    // In Berlin: 9:00 to 10:00, from the Home calendar, tentative, the user said yes.
    let call = event(&mut core, "home/call").unwrap();
    assert_eq!(
        (
            call.title.as_str(),
            call.calendar.as_str(),
            call.color.as_deref(),
            call.date.as_str()
        ),
        ("Call", "Home", Some("green"), "2026-12-15")
    );
    assert_eq!(
        call.time,
        EventTime::Between {
            start: 9 * 60,
            end: 10 * 60
        }
    );
    assert!(call.tentative);
    // Noon on the 15th: today.
    assert!(call.days == 0 && call.this_year);
    assert_eq!(call.answer.as_deref(), Some("yes"));
    assert_eq!(call.location.as_deref(), Some("Room 4"));
    assert_eq!(call.description.len(), 1);
    assert_eq!(call.description[0].text, "Bring notes");
    assert_eq!(call.url.as_deref(), Some("https://example.com/agenda"));
    // A place opens a map search; Add to calendar gets its instants.
    assert_eq!(
        call.location_url.as_deref(),
        Some("https://www.openstreetmap.org/search?query=Room%204")
    );
    assert_eq!(
        (call.add.all_day, call.add.end - call.add.begin),
        (false, 3_600_000)
    );
    assert_eq!(call.add.description.as_deref(), Some("Bring notes"));

    // @feature:calendar.events
    // An invitation: the call's service, the organizer and guests with their answers, the
    // HTML description's links, the attachments that open, and its days for a calendar app.
    let plan = event(&mut core, "home/meet").unwrap();
    assert_eq!(plan.join_service.as_deref(), Some("Google Meet"));
    let org = plan.organizer.unwrap();
    assert_eq!(
        (
            org.name.as_str(),
            org.mail.as_deref(),
            org.status.as_deref()
        ),
        ("Ann", Some("mailto:ann@example.com"), Some("yes"))
    );
    let guests: Vec<(&str, Option<&str>)> = plan
        .guests
        .iter()
        .map(|g| (g.name.as_str(), g.status.as_deref()))
        .collect();
    assert_eq!(
        guests,
        vec![("Bo", Some("maybe")), ("cy@example.com", Some("pending"))]
    );
    assert_eq!(
        (plan.answers.yes, plan.answers.maybe, plan.answers.no),
        (1, 1, 0)
    );
    let parts: Vec<(&str, Option<&str>)> = plan
        .description
        .iter()
        .map(|p| (p.text.as_str(), p.href.as_deref()))
        .collect();
    assert_eq!(
        parts,
        vec![
            ("See ", None),
            ("the plan", Some("https://docs.example.com/plan"))
        ]
    );
    assert_eq!(
        plan.attachments
            .iter()
            .map(|a| a.name.as_str())
            .collect::<Vec<_>>(),
        vec!["notes.pdf"]
    );
    assert!(plan.add.all_day);
    // 2026-12-17 and the day after, at midnight UTC.
    assert_eq!(
        (plan.add.begin, plan.add.end),
        (1_797_465_600_000, 1_797_552_000_000)
    );
    assert_eq!(
        plan.add.description.as_deref(),
        Some("See [the plan](https://docs.example.com/plan)")
    );
    // A point in time; whole days up to the 16th; on into the next day.
    // A blank place and a link that isn't the web's: none.
    let ping = event(&mut core, "home/ping").unwrap();
    assert_eq!((ping.location, ping.url), (None, None));
    assert_eq!(
        event(&mut core, "home/ping").unwrap().time,
        EventTime::At { start: 11 * 60 }
    );
    let trip = event(&mut core, "home/trip").unwrap();
    assert_eq!(
        (trip.date.as_str(), trip.time, trip.answer),
        (
            "2026-12-14",
            EventTime::Until {
                day: "2026-12-16".into(),
                // From today (the 15th), not from its first day
                days: 1,
                this_year: true
            },
            None
        )
    );
    assert_eq!(
        event(&mut core, "home/long").unwrap().time,
        EventTime::From { start: 17 * 60 }
    );
    assert!(!event(&mut core, "home/lunch").unwrap().tentative);
    // Cancelled, unknown, or its calendar hidden: gone.
    assert_eq!(event(&mut core, "home/off"), None);
    assert_eq!(event(&mut core, "home/nope"), None);
    assert_eq!(event(&mut core, "work/call"), None);
    let mut records = base();
    records.retain(|r| r.id != "home");
    let mut off = calendar();
    off.payload.as_mut().unwrap()["fields"]["hidden"] = json!(true);
    records.push(off);
    let mut hidden = loaded(records, false);
    assert_eq!(event(&mut hidden, "home/lunch"), None);
}

fn layers(core: &mut Core) -> CalendarLayers {
    core.update(Event::Screens(screens::Event::Show {
        key: ScreenKey::CalendarLayers,
    }));
    match core.screen(&ScreenKey::CalendarLayers) {
        Some(Screen::CalendarLayers(l)) => (**l).clone(),
        other => panic!("{other:?}"),
    }
}

fn keys(c: &Changes) -> (Vec<&str>, Vec<&str>) {
    (
        c.show.iter().map(String::as_str).collect(),
        c.hide.iter().map(String::as_str).collect(),
    )
}

// @feature:calendar.layers
#[test]
fn the_layers_are_the_inbox_deadlines_lists_then_calendars_each_with_its_switches() {
    let mut records = base();
    records.push(settings(&["list:l", "completed"]));
    let l = layers(&mut loaded(records, false));
    let ids: Vec<&str> = l.groups.iter().map(|g| g.id.as_str()).collect();
    assert_eq!(ids, ["lists", "calendars"], "no routines: no group");
    let lists = &l.groups[0];
    let rows: Vec<(&str, bool)> = lists
        .rows
        .iter()
        .map(|r| (r.key.as_str(), r.shown))
        .collect();
    assert_eq!(
        rows,
        [("list:u1", true), ("deadlines", true), ("list:l", false)]
    );
    assert_eq!(lists.rows[0].name, None, "the Inbox: the shell words it");
    assert!(matches!(lists.rows[1].mark, Mark::Deadlines));
    assert_eq!(lists.rows[2].name.as_deref(), Some("l"));
    // A tap flips it; "only" shows it and hides the rest of its group.
    assert_eq!(keys(&lists.rows[2].toggle), (vec!["list:l"], vec![]));
    assert_eq!(keys(&lists.rows[0].toggle), (vec![], vec!["list:u1"]));
    assert_eq!(
        keys(lists.rows[1].only.as_ref().unwrap()),
        (vec!["deadlines"], vec!["list:u1", "list:l"])
    );
    // The lists have no heading and no eye; their keys are the lists in order, then deadlines.
    assert!(!lists.heading && lists.eye.is_none() && !lists.all_hidden);
    assert_eq!(keys(&lists.hide_all).1, ["list:u1", "list:l", "deadlines"]);
    let cal = &l.groups[1];
    assert_eq!(cal.rows[0].key, "calendar:home");
    assert!(cal.rows[0].shown && cal.heading && !cal.all_hidden);
    // Its eye is open: Hide all.
    assert_eq!(
        cal.eye.as_ref().map(keys),
        Some((vec![], vec!["calendar:home"]))
    );
    assert_eq!(
        cal.rows[0].mark,
        Mark::Calendar {
            color: Some("green".into())
        }
    );
    // `completed` is the View menu's: not counted, not shown again by Show all.
    assert_eq!(l.hidden, 1);
    assert_eq!(
        keys(&l.show_everything).0,
        ["list:u1", "list:l", "deadlines", "calendar:home"]
    );
    assert_eq!(
        keys(&l.hide_everything),
        (
            vec![],
            vec!["list:u1", "list:l", "deadlines", "calendar:home"]
        )
    );
}

// @feature:calendar.layers
#[test]
fn a_hidden_calendar_is_its_own_hidden() {
    let mut records = base();
    records.retain(|r| r.id != "home");
    let mut hidden = named_calendar("Home");
    hidden.payload.as_mut().unwrap()["fields"]["hidden"] = json!(true);
    records.push(hidden);
    let l = layers(&mut loaded(records, false));
    let cal = l.groups.iter().find(|g| g.id == "calendars").unwrap();
    assert!(!cal.rows[0].shown);
    assert_eq!(keys(&cal.rows[0].toggle), (vec!["calendar:home"], vec![]));
    assert_eq!(l.hidden, 1);
}

// @feature:calendar.layers
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_layers_sample_is_the_cores() {
    let listed = |id: &str, extra: Value| {
        let mut fields = json!({ "name": id, "order": id, "deletedAt": null, "inbox": id == "u1" });
        fields
            .as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        record(id, id, "list", fields)
    };
    let habit = |id: &str, name: &str, icon: Option<&str>, color: &str| {
        record(
            id,
            "u1",
            "habit",
            json!({ "name": name, "kind": "routine", "order": id, "icon": icon, "color": color,
                    "goal": { "per": "day", "count": 1 } }),
        )
    };
    let mut holidays = named_calendar("Holidays");
    holidays.id = "holidays".into();
    holidays.payload.as_mut().unwrap()["fields"]["hidden"] = json!(true);
    holidays.payload.as_mut().unwrap()["fields"]["order"] = json!("a1");
    let records = vec![
        listed("u1", json!({ "name": "Inbox" })),
        listed(
            "personal",
            json!({ "name": "Personal", "kind": "area", "order": "a" }),
        ),
        listed(
            "house",
            json!({ "name": "Home", "icon": "lucide:house", "color": "orange", "parent": "personal", "order": "b" }),
        ),
        listed(
            "garden",
            json!({ "name": "Garden", "icon": "lucide:leaf", "color": "green", "parent": "personal", "order": "c" }),
        ),
        listed(
            "workarea",
            json!({ "name": "Work", "kind": "area", "icon": "lucide:briefcase", "color": "blue", "order": "d" }),
        ),
        listed(
            "work",
            json!({ "name": "", "icon": "emoji:💼", "parent": "workarea", "order": "e" }),
        ),
        habit("run", "Run", None, "blue"),
        habit("read", "Read", Some("emoji:📚"), "violet"),
        named_calendar("Team"),
        holidays,
        settings(&["list:work", "declined"]),
    ];
    let mut mixed = records.clone();
    mixed.retain(|r| r.payload.as_ref().is_none_or(|p| p["type"] != "settings"));
    mixed.push(settings(&["list:house"]));
    let mut core = loaded(records, false);
    let l = layers(&mut core);
    let json = serde_json::to_string_pretty(core.screen(&ScreenKey::CalendarLayers).unwrap())
        .unwrap()
        + "\n";
    let path = format!(
        "{}/../../apps/android/native/app/src/test/resources/calendar-layers.json",
        env!("CARGO_MANIFEST_DIR")
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(&path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(&path).unwrap_or_default(),
        json,
        "the native app's sample calendar-layers.json is out of date: UPDATE_FIXTURES=1 cargo test"
    );
    assert_eq!(l.hidden, 2);
    // The view menu's switches: done tasks show, declined events are hidden.
    assert!(l.completed && !l.declined);
    let row = |l: &CalendarLayers, key: &str| {
        l.groups
            .iter()
            .flat_map(|g| &g.rows)
            .find(|r| r.key == key)
            .cloned()
            .unwrap()
    };
    // An area whose lists are all hidden is hidden; a tap shows them all.
    let work = row(&l, "area:workarea");
    assert!(!work.shown);
    assert_eq!(keys(&work.toggle), (vec!["list:work"], vec![]));
    // An area's heading carries its icon and colour, as Tasks heads it (Personal: the default).
    match &work.mark {
        Mark::Area {
            icon: Some(_),
            color,
            legacy: false,
            ..
        } => assert_eq!(color.as_deref(), Some("blue")),
        other => panic!("{other:?}"),
    }
    assert!(matches!(
        row(&l, "area:personal").mark,
        Mark::Area {
            icon: Some(_),
            color: None,
            ..
        }
    ));
    // The Inbox says so; a routine's icon comes as the Routines screen draws it.
    assert!(matches!(
        row(&l, "list:u1").mark,
        Mark::List { inbox: true, .. }
    ));
    assert!(matches!(
        row(&l, "list:house").mark,
        Mark::List { inbox: false, .. }
    ));
    let icon = |key: &str| match row(&l, key).mark {
        Mark::Habit { icon, .. } => icon,
        other => panic!("{other:?}"),
    };
    assert_eq!(icon("habit:run"), "lucide:target");
    assert_eq!(icon("habit:read"), "emoji:📚");
    // A routine group with none hidden: its eye hides them all.
    let habits = l.groups.iter().find(|g| g.id == "habits").unwrap();
    assert_eq!(
        habits.eye.as_ref().map(keys),
        Some((vec![], vec!["habit:read", "habit:run"]))
    );

    // Some of an area's lists hidden: it shows, and a tap hides them all (`areaHidden`).
    let m = layers(&mut loaded(mixed, false));
    let personal = row(&m, "area:personal");
    assert!(personal.shown);
    assert!(m.completed && m.declined);
    assert_eq!(
        keys(&personal.toggle),
        (vec![], vec!["list:house", "list:garden"])
    );
}

// @feature:calendar.layers
#[test]
fn hidden_after_keeps_each_key_once() {
    use ensydo_core::screens::calendar_layers::hidden_after;
    let v = |k: &[&str]| k.iter().map(|k| (*k).to_owned()).collect::<Vec<_>>();
    let ch = |show: &[&str], hide: &[&str]| Changes {
        show: v(show),
        hide: v(hide),
    };
    let current = v(&["list:a", "deadlines", "list:a", "completed"]);
    // Shown: every copy goes.
    assert_eq!(
        hidden_after(&current, &ch(&["list:a"], &[])),
        Some(v(&["deadlines", "completed"]))
    );
    // Nothing changes: nothing to write.
    assert_eq!(
        hidden_after(&current, &ch(&["list:b"], &["deadlines"])),
        None
    );
    // Hidden: last, once; calendars aren't the settings'.
    assert_eq!(
        hidden_after(&current, &ch(&[], &["habit:h", "habit:h", "calendar:c"])),
        Some(v(&["list:a", "deadlines", "completed", "habit:h"]))
    );
}

/// A crowded day carries its first `MOST_A_DAY` items and counts the rest (zQK6zDIE): the
/// month hands the shell as much at any account size.
#[test]
fn a_crowded_day_counts_what_it_leaves_out() {
    use ensydo_core::screens::calendar_page::MOST_A_DAY;
    let mut records = vec![list("u1", None)];
    records.extend((0..30).map(|n| {
        task(
            &format!("t{n:02}"),
            "u1",
            json!({ "start": day("2026-12-16") }),
        )
    }));
    let core = loaded(records, false);
    let m = month(&core, None);
    let crowded = on(&m, "2026-12-16");
    assert_eq!((crowded.items.len(), crowded.more), (MOST_A_DAY, 30 - 12));
    assert_eq!(crowded.items[0].key, "t00");
    let quiet = on(&m, "2026-12-17");
    assert_eq!((quiet.items.len(), quiet.more), (0, 0));
}

/// Plan mode's records: planning hours on Tuesdays 9:00–17:00, none on Wednesdays, Thursdays
/// 8:00–12:00 (the others the default 8:00–21:00), and a timed task at 9:00 on the 15th.
fn plan_records() -> Vec<LocalRecord> {
    let hours = json!([
        null,
        null,
        { "from": "09:00", "to": "17:00" },
        null,
        { "from": "08:00", "to": "12:00" },
        null,
        null
    ]);
    // `null` days are days off: the default only applies without `planHours` at all.
    vec![
        list("u1", None),
        record("set", "u1", "settings", json!({ "planHours": hours })),
        calendar(),
        task(
            "nine",
            "u1",
            json!({ "start": { "date": "2026-12-15", "time": "09:00" }, "duration": 30 }),
        ),
    ]
}

/// On the 15th (Berlin): 13:00–14:00 and 13:30–14:30 overlapping, 15:00–16:00 marked free, and
/// an all-day event; nothing on the other days.
fn plan_feed() -> String {
    [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "BEGIN:VEVENT\r\nUID:a\r\nSUMMARY:A\r\nDTSTART:20261215T120000Z\r\nDTEND:20261215T130000Z\r\nEND:VEVENT",
        "BEGIN:VEVENT\r\nUID:b\r\nSUMMARY:B\r\nDTSTART:20261215T123000Z\r\nDTEND:20261215T133000Z\r\nEND:VEVENT",
        "BEGIN:VEVENT\r\nUID:free\r\nSUMMARY:Free\r\nTRANSP:TRANSPARENT\r\nDTSTART:20261215T140000Z\r\nDTEND:20261215T150000Z\r\nEND:VEVENT",
        "BEGIN:VEVENT\r\nUID:all\r\nSUMMARY:All day\r\nDTSTART;VALUE=DATE:20261215\r\nDTEND;VALUE=DATE:20261216\r\nEND:VEVENT",
        "END:VCALENDAR",
    ]
    .join("\r\n")
}

/// A day's plan: minutes booked, free stretches, whether Schedule shows them.
type Plan = (u16, Vec<(u16, u16)>, bool);

fn plan_of(d: &CalendarDays, date: &str) -> Option<Plan> {
    let day = d.days.iter().find(|x| x.date == date)?;
    day.plan.as_ref().map(|p| {
        (
            p.booked,
            p.gaps.iter().map(|g| (g.start, g.end)).collect(),
            p.soon,
        )
    })
}

fn tick(core: &mut Core, now: i64) {
    core.update(Event::Screens(screens::Event::Tick { now }));
}

const MINUTE: i64 = 60_000;

// @feature:calendar.plan-mode
#[test]
fn plan_books_timed_items_and_finds_free_stretches_within_the_planning_hours() {
    let mut core = loaded_from(plan_records(), false, plan_feed(), None);
    // The week of the 15th: Monday the 14th to Sunday the 20th; now Tuesday 12:00.
    let d = days(&mut core, Some("2026-12-15"), 7);
    // A day before today has none.
    assert_eq!(plan_of(&d, "2026-12-14"), None);
    // Today: 9:00–9:30, then 13:00–14:30 (the overlap counted once); the free event and the
    // all-day one book nothing. The stretches start at now (12:00), within 9:00–17:00, and
    // 45 minutes or longer.
    assert_eq!(
        plan_of(&d, "2026-12-15"),
        Some((120, vec![(720, 780), (870, 1020)], true))
    );
    // No planning hours on Wednesdays: booked hours still, no stretches.
    assert_eq!(plan_of(&d, "2026-12-16"), Some((0, vec![], true)));
    assert_eq!(plan_of(&d, "2026-12-17"), Some((0, vec![(480, 720)], true)));
    // Schedule shows them on three days from today only.
    assert_eq!(plan_of(&d, "2026-12-18").map(|p| p.2), Some(false));
}

// @feature:calendar.plan-mode
#[test]
fn plan_starts_today_from_the_next_half_hour_and_moves_the_minute_after() {
    let mut core = loaded_from(plan_records(), false, plan_feed(), None);
    let key = ScreenKey::CalendarDays {
        from: Some("2026-12-15".into()),
        count: 3,
    };
    // Plan off: the clock wakes nothing for it.
    assert_eq!(days(&mut core, Some("2026-12-15"), 3).plan_moves_at, None);
    // Plan on (To schedule shown): the run is told, and moves at 12:01.
    let out = core.update(Event::Screens(screens::Event::Show {
        key: ScreenKey::CalendarPlan,
    }));
    assert!(told(&out).contains(&key));
    let at = |core: &Core| match core.screen(&key) {
        Some(Screen::CalendarDays(d)) => (**d).clone(),
        other => panic!("{other:?}"),
    };
    assert_eq!(at(&core).plan_moves_at, Some(NOON + MINUTE));
    // 12:01: today's stretches start at 12:30 (12:30–13:00 is too short), until 12:31.
    tick(&mut core, NOON + MINUTE);
    let d = at(&core);
    assert_eq!(plan_of(&d, "2026-12-15").unwrap().1, vec![(870, 1020)]);
    assert_eq!(d.plan_moves_at, Some(NOON + 31 * MINUTE));
    // At 16:29 it still moves at 16:31; from then nothing does, the planning hours (to 17:00)
    // being behind.
    tick(&mut core, NOON + (4 * 60 + 29) * MINUTE);
    assert_eq!(at(&core).plan_moves_at, Some(NOON + (4 * 60 + 31) * MINUTE));
    tick(&mut core, NOON + (4 * 60 + 31) * MINUTE);
    let d = at(&core);
    assert_eq!(plan_of(&d, "2026-12-15").unwrap().1, vec![]);
    assert_eq!(d.plan_moves_at, None);
}

// @feature:calendar.plan-mode
#[test]
fn plan_off_wakes_nothing() {
    let mut core = loaded_from(plan_records(), false, plan_feed(), None);
    core.update(Event::Screens(screens::Event::Show {
        key: ScreenKey::CalendarPlan,
    }));
    assert!(
        days(&mut core, Some("2026-12-15"), 3)
            .plan_moves_at
            .is_some()
    );
    let out = core.update(Event::Screens(screens::Event::Hide {
        key: ScreenKey::CalendarPlan,
    }));
    let key = ScreenKey::CalendarDays {
        from: Some("2026-12-15".into()),
        count: 3,
    };
    assert!(told(&out).contains(&key));
    let Some(Screen::CalendarDays(d)) = core.screen(&key) else {
        panic!()
    };
    assert_eq!(d.plan_moves_at, None);
    // A tick then refreshes nothing for it.
    let out = core.update(Event::Screens(screens::Event::Tick { now: NOON + MINUTE }));
    assert!(!told(&out).contains(&key));
}

// @feature:calendar.plan-mode
#[test]
fn plan_from_10_31_starts_at_11_00() {
    // The reviewer's case: at 10:31 the stretches start at 11:00 (not 10:30, in the past).
    let mut core = loaded_at(NOON - 89 * MINUTE, plan_records(), false, plan_feed(), None);
    core.update(Event::Screens(screens::Event::Show {
        key: ScreenKey::CalendarPlan,
    }));
    let d = days(&mut core, Some("2026-12-15"), 3);
    assert_eq!(
        plan_of(&d, "2026-12-15").unwrap().1,
        vec![(660, 780), (870, 1020)]
    );
    assert_eq!(d.plan_moves_at, Some(NOON - 59 * MINUTE));
}

// @feature:calendar.plan-mode
#[test]
fn plan_moving_works_out_only_the_runs_of_days() {
    let mut core = loaded_from(plan_records(), false, plan_feed(), None);
    core.update(Event::Screens(screens::Event::Show {
        key: ScreenKey::CalendarPlan,
    }));
    let run = ScreenKey::CalendarDays {
        from: Some("2026-12-15".into()),
        count: 3,
    };
    days(&mut core, Some("2026-12-15"), 3);
    // 12:01: the stretches move; the month shown beside them (and To schedule) are left alone.
    let out = core.update(Event::Screens(screens::Event::Tick { now: NOON + MINUTE }));
    let told = told(&out);
    assert!(told.contains(&run), "{told:?}");
    assert!(!told.contains(&key(None)), "{told:?}");
    assert!(!told.contains(&ScreenKey::CalendarPlan), "{told:?}");
}

fn to_schedule(core: &mut Core) -> screens::calendar_plan::CalendarPlan {
    core.update(Event::Screens(screens::Event::Show {
        key: ScreenKey::CalendarPlan,
    }));
    match core.screen(&ScreenKey::CalendarPlan) {
        Some(Screen::CalendarPlan(p)) => (**p).clone(),
        other => panic!("{other:?}"),
    }
}

// @feature:calendar.plan-mode
#[test]
fn to_schedule_is_overdue_then_undated_by_priority_then_title() {
    let records = vec![
        list("u1", None),
        list("l", None),
        list("hid", None),
        record(
            "set",
            "u1",
            "settings",
            json!({ "calendarHidden": ["list:hid"] }),
        ),
        task(
            "b-late",
            "u1",
            json!({ "start": day("2026-12-01"), "title": "B late" }),
        ),
        task(
            "a-late",
            "l",
            json!({ "start": day("2026-12-10"), "title": "A late", "duration": 90 }),
        ),
        task(
            "urgent-late",
            "l",
            json!({ "start": day("2026-12-12"), "title": "Z late", "priority": 3 }),
        ),
        task("undated", "u1", json!({ "title": "Undated" })),
        task("first", "u1", json!({ "title": "Another", "priority": 1 })),
        // Not offered: today's, a later one, Someday, a note, done, a hidden list's.
        task("today", "u1", json!({ "start": day("2026-12-15") })),
        task("later", "u1", json!({ "start": day("2026-12-20") })),
        task("someday", "u1", json!({ "someday": true })),
        task("memo", "u1", json!({ "kind": "note" })),
        task(
            "done",
            "u1",
            json!({ "completedAt": "2026-12-14T08:00:00.000Z" }),
        ),
        task("hidden", "hid", json!({})),
    ];
    let mut core = loaded(records, false);
    let p = to_schedule(&mut core);
    let ids: Vec<&str> = p.tasks.iter().map(|t| t.id.as_str()).collect();
    assert_eq!(
        ids,
        vec!["urgent-late", "a-late", "b-late", "first", "undated"]
    );
    assert_eq!(p.count, 5);
    assert_eq!(p.today, "2026-12-15");
    let a = &p.tasks[1];
    assert_eq!(
        (a.overdue.as_deref(), a.duration, a.list_id.as_str()),
        (Some("2026-12-10"), Some(90), "l")
    );
    assert_eq!(
        (p.tasks[3].overdue.as_deref(), p.tasks[3].duration),
        (None, None)
    );
}

// @feature:calendar.plan-mode
#[test]
fn to_schedule_offers_at_most_200_and_counts_them_all() {
    use screens::calendar_plan::MAX_TASKS;
    let mut records = vec![list("u1", None)];
    records.extend((0..MAX_TASKS + 5).map(|n| task(&format!("t{n:03}"), "u1", json!({}))));
    let mut core = loaded(records, false);
    let p = to_schedule(&mut core);
    assert_eq!(p.tasks.len(), MAX_TASKS);
    assert_eq!(p.count, u32::try_from(MAX_TASKS + 5).unwrap());
    assert_eq!(p.tasks[0].id, "t000");
}
