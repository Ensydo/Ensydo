//! External calendars in the screens (`screens/calendars.rs`): the kept files are read once the
//! records name a calendar and shown at once; due calendars are fetched through the shell; what
//! comes back is kept (or only touched when unchanged); failures wait their time, offline a
//! minute; Today shows the day's events; Settings' screen shows how fetching goes.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    clippy::needless_pass_by_value,
    reason = "the helpers outside #[test] fns; a panic fails the test"
)]

use ensydo_core::screens::calendar_event::EventTime;
use ensydo_core::screens::calendars::{CalendarOp, CalendarsScreen, TodayEvents};
use ensydo_core::screens::{self, Language, Screen, ScreenKey};
use ensydo_core::{Answer, CachedCalendar, Core, Effect, Event, Request, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::json;

/// 2026-12-15 12:00 in Berlin.
const NOON: i64 = 1_797_332_400_000;
const MINUTE: i64 = 60_000;
const HOUR: i64 = 3_600_000;

fn calendar(id: &str, url: &str, extra: serde_json::Value) -> LocalRecord {
    let mut fields = json!({ "name": id, "color": "green", "order": "a0",
                             "source": { "kind": "ics", "url": url },
                             "hidden": false, "inToday": true });
    let obj = fields.as_object_mut().unwrap();
    for (k, v) in extra.as_object().unwrap() {
        obj.insert(k.clone(), v.clone());
    }
    LocalRecord {
        id: id.into(),
        space_id: "p1".into(),
        key_id: "k1".into(),
        payload: json!({ "type": "calendar", "schema": 4, "t": "0000000070000dev1",
                         "fields": fields })
        .as_object()
        .cloned(),
        seq: 1,
        dirty: false,
        rev: 1,
        synced: None,
        pending: None,
    }
}

fn home() -> LocalRecord {
    calendar("home", "webcal://cal.example/home.ics", json!({}))
}

const HOME_URL: &str = "webcal://cal.example/home.ics";

fn ics(events: &[&str]) -> String {
    let mut lines = vec!["BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-CALNAME:Family"];
    lines.extend(events.iter().flat_map(|e| e.split('\n')));
    lines.push("END:VCALENDAR");
    lines.join("\r\n")
}

/// Lunch at 12:00–13:00 and a trip over three days around 2026-12-15, Berlin time.
fn body() -> String {
    ics(&[
        "BEGIN:VEVENT\nUID:a\nSUMMARY:Lunch\nDTSTART:20261215T110000Z\nDTEND:20261215T120000Z\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:b\nSUMMARY:Trip\nDTSTART;VALUE=DATE:20261214\nDTEND;VALUE=DATE:20261217\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:c\nSUMMARY:Called off\nSTATUS:CANCELLED\nDTSTART:20261215T080000Z\nDTEND:20261215T090000Z\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:d\nSUMMARY:Breakfast\nDTSTART:20261215T070000Z\nDTEND:20261215T073000Z\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:e\nSUMMARY:Later\nDTSTART:20261222T070000Z\nDTEND:20261222T080000Z\nEND:VEVENT",
    ])
}

/// `start` sent and the kept screens' read answered (nothing kept): the requests that follow, the
/// read of every record among them.
fn started(core: &mut Core, start: Event) -> Vec<Request> {
    let out = core.update(start);
    let id = out
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(StorageOp::GetMeta { .. }), Some(id)) => Some(id),
            _ => None,
        })
        .unwrap_or_else(|| panic!("{out:?}"));
    core.resolve(id, Answer::Meta { value: None }).unwrap()
}

fn start(now: i64) -> Event {
    Event::Screens(screens::Event::Start {
        now,
        zone: "Europe/Berlin".into(),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language {
            language: "en".into(),
            day_first: true,
        },
        week_starts_on: None,
        server: None,
        email: None,
    })
}

fn ev(e: screens::Event) -> Event {
    Event::Screens(e)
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

/// The fetches asked: (id, calendar id, url, etag).
fn fetches(requests: &[Request]) -> Vec<(u32, String, String, Option<String>)> {
    requests
        .iter()
        .filter_map(|r| match (&r.effect, r.id) {
            (Effect::Calendar(CalendarOp::Fetch { id, url, etag, .. }), Some(rid)) => {
                Some((rid, id.clone(), url.clone(), etag.clone()))
            }
            _ => None,
        })
        .collect()
}

fn wake(requests: &[Request]) -> Option<Option<i64>> {
    requests.iter().rev().find_map(|r| match &r.effect {
        Effect::Calendar(CalendarOp::WakeAt { at }) => Some(*at),
        _ => None,
    })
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

fn events(core: &Core) -> TodayEvents {
    match core.screen(&ScreenKey::Today) {
        Some(Screen::Today(t)) => t.events.clone(),
        other => panic!("{other:?}"),
    }
}

fn settings(core: &Core) -> CalendarsScreen {
    match core.screen(&ScreenKey::Calendars) {
        Some(Screen::Calendars(c)) => (**c).clone(),
        other => panic!("{other:?}"),
    }
}

fn titles(rows: &[screens::calendars::EventRow]) -> Vec<&str> {
    rows.iter().map(|r| r.title.as_str()).collect()
}

fn kept(id: &str, url: &str, body: &str, fetched_at: i64) -> CachedCalendar {
    CachedCalendar {
        id: id.into(),
        url: url.into(),
        body: body.as_bytes().to_vec(),
        hash: Some(ensydo_kernel::calendar::content_hash(body)),
        etag: Some("\"v1\"".into()),
        last_modified: None,
        fetched_at,
        checked_at: 0,
        error: None,
    }
}

/// Started at `now` with Today and Settings shown, the records loaded; returns the core and the
/// requests that followed the load (the read of the kept files).
fn loaded(now: i64, records: Vec<LocalRecord>) -> (Core, Vec<Request>) {
    let mut core = Core::new();
    let out = started(&mut core, start(now));
    let [(id, StorageOp::All)] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    core.update(ev(screens::Event::Show {
        key: ScreenKey::Today,
    }));
    core.update(ev(screens::Event::Show {
        key: ScreenKey::Calendars,
    }));
    let out = core.resolve(id, Answer::Records { records }).unwrap();
    (core, out)
}

/// Loaded with `home`, its kept files answered with `cache`; the requests after that.
fn with_cache(now: i64, cache: Vec<CachedCalendar>) -> (Core, Vec<Request>) {
    let (mut core, out) = loaded(now, vec![home()]);
    let [(id, StorageOp::Calendars)] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    let out = core
        .resolve(id, Answer::Calendars { calendars: cache })
        .unwrap();
    (core, out)
}

fn ok(body: &str, etag: &str) -> Answer {
    Answer::Fetched {
        status: 200,
        etag: Some(etag.into()),
        last_modified: None,
        body: body.as_bytes().to_vec(),
    }
}

#[test]
fn no_calendar_reads_nothing_more() {
    let (core, out) = loaded(NOON, vec![]);
    assert_eq!(storage(&out), vec![]);
    assert_eq!(events(&core), TodayEvents::default());
    assert_eq!(settings(&core).calendars, vec![]);
}

#[test]
fn a_new_calendar_is_fetched_kept_and_shown_on_today() {
    let (mut core, out) = with_cache(NOON, vec![]);
    let [(id, cal, url, etag)] = &fetches(&out)[..] else {
        panic!("{out:?}")
    };
    // webcal:// is https://; nothing kept: no validators
    assert_eq!(
        (cal.as_str(), url.as_str(), etag),
        ("home", "https://cal.example/home.ics", &None)
    );
    // Nothing else is due
    assert_eq!(wake(&out), None);
    let s = settings(&core);
    assert!(s.refreshing && s.calendars[0].loading && s.updated_at.is_none());

    let out = core.resolve(*id, ok(&body(), "\"v1\"")).unwrap();
    let [(_, StorageOp::PutCalendar { calendar })] = &storage(&out)[..] else {
        panic!("{out:?}")
    };
    assert_eq!(**calendar, kept("home", HOME_URL, &body(), NOON));
    assert!(told(&out).contains(&ScreenKey::Today));
    // Due again in 1–2 hours
    let at = wake(&out).flatten().unwrap();
    assert!((NOON + HOUR..=NOON + 2 * HOUR + 1).contains(&at), "{at}");

    let e = events(&core);
    assert_eq!(titles(&e.chips), vec!["Trip"]);
    assert_eq!(titles(&e.rows), vec!["Breakfast", "Lunch"]);
    let trip = &e.chips[0];
    assert_eq!(trip.key, "home/b");
    assert_eq!(trip.color, "green");
    assert!(trip.all_day && trip.began_before && trip.ends_after);
    assert_eq!(trip.last_date.as_deref(), Some("2026-12-16"));
    let (breakfast, lunch) = (&e.rows[0], &e.rows[1]);
    // Breakfast ended at 8:30, lunch is at noon
    assert!(breakfast.past && !lunch.past);
    // "until Wednesday" (tomorrow, here), "08:00–08:30"
    assert_eq!(
        trip.time,
        EventTime::Until {
            day: "2026-12-16".into(),
            days: 1,
            this_year: true
        }
    );
    assert_eq!(
        breakfast.time,
        EventTime::Between {
            start: 8 * 60,
            end: 8 * 60 + 30
        }
    );
    assert_eq!(lunch.start_ms, NOON);
    assert_eq!(e.next_change_at, Some(NOON + HOUR));
    let s = settings(&core);
    assert_eq!(s.calendars[0].feed_name.as_deref(), Some("Family"));
    assert_eq!(s.calendars[0].fetched_at, Some(NOON));
    assert!(!s.refreshing && s.updated_at == Some(NOON));

    // The clock passes lunch's end: it's past now.
    let out = core.update(ev(screens::Event::Tick {
        now: NOON + HOUR + MINUTE,
    }));
    assert!(told(&out).contains(&ScreenKey::Today));
    assert!(events(&core).rows[1].past);
}

#[test]
fn what_is_kept_shows_at_once_and_is_fetched_only_when_due() {
    let fetched = NOON - 10 * MINUTE;
    let (mut core, out) = with_cache(NOON, vec![kept("home", HOME_URL, &body(), fetched)]);
    assert_eq!(fetches(&out), vec![]);
    assert_eq!(titles(&events(&core).rows), vec!["Breakfast", "Lunch"]);
    let at = wake(&out).flatten().unwrap();
    assert!(at > fetched + HOUR && at <= fetched + 2 * HOUR + 1, "{at}");

    // Not yet due (the shell's timer fired a little early): nothing, and the time told again
    let out = core.update(ev(screens::Event::Tick { now: at - 1 }));
    assert_eq!(fetches(&out), vec![]);
    assert_eq!(wake(&out), Some(Some(at)));
    // Due: fetched with the kept copy's validators
    let out = core.update(ev(screens::Event::Tick { now: at }));
    let [(id, _, _, etag)] = &fetches(&out)[..] else {
        panic!("{out:?}")
    };
    assert_eq!(etag.as_deref(), Some("\"v1\""));
    // 304: only the time is written (with the validators kept, as the web does)
    let out = core
        .resolve(
            *id,
            Answer::Fetched {
                status: 304,
                etag: Some("\"v2\"".into()),
                last_modified: None,
                body: vec![],
            },
        )
        .unwrap();
    assert_eq!(
        storage(&out)
            .into_iter()
            .map(|(_, op)| op)
            .collect::<Vec<_>>(),
        vec![StorageOp::TouchCalendar {
            id: "home".into(),
            checked_at: at,
            etag: Some("\"v1\"".into()),
            last_modified: None,
        }]
    );
    assert_eq!(settings(&core).calendars[0].fetched_at, Some(at));
    assert_eq!(titles(&events(&core).rows), vec!["Breakfast", "Lunch"]);
}

#[test]
fn the_same_content_is_only_touched_and_a_changed_one_kept() {
    let fetched = NOON - 3 * HOUR;
    let (mut core, out) = with_cache(NOON, vec![kept("home", HOME_URL, &body(), fetched)]);
    let [(id, ..)] = &fetches(&out)[..] else {
        panic!("{out:?}")
    };
    // The same events with a new DTSTAMP (Google): unchanged
    let stamped = body().replace("UID:a\r\n", "UID:a\r\nDTSTAMP:20261215T110000Z\r\n");
    assert_ne!(stamped, body());
    let out = core.resolve(*id, ok(&stamped, "\"v1\"")).unwrap();
    assert!(matches!(
        &storage(&out)[..],
        [(_, StorageOp::TouchCalendar { .. })]
    ));
    // Forced (Refresh): the whole file again, no validators, stored even when the same
    let out = core.update(ev(screens::Event::RefreshCalendars { id: None }));
    let [(id, _, _, etag)] = &fetches(&out)[..] else {
        panic!("{out:?}")
    };
    assert_eq!(etag, &None);
    let out = core.resolve(*id, ok(&body(), "\"v1\"")).unwrap();
    assert!(matches!(
        &storage(&out)[..],
        [(_, StorageOp::PutCalendar { .. })]
    ));
    // A new event: kept and shown
    let out = core.update(ev(screens::Event::RefreshCalendars {
        id: Some("home".into()),
    }));
    let [(id, ..)] = &fetches(&out)[..] else {
        panic!("{out:?}")
    };
    let more = body().replace(
        "END:VCALENDAR",
        "BEGIN:VEVENT\r\nUID:f\r\nSUMMARY:Dinner\r\nDTSTART:20261215T180000Z\r\nDTEND:20261215T190000Z\r\nEND:VEVENT\r\nEND:VCALENDAR",
    );
    let out = core.resolve(*id, ok(&more, "\"v3\"")).unwrap();
    assert!(matches!(
        &storage(&out)[..],
        [(_, StorageOp::PutCalendar { .. })]
    ));
    assert_eq!(
        titles(&events(&core).rows),
        vec!["Breakfast", "Lunch", "Dinner"]
    );
}

#[test]
fn failures_wait_their_time_and_offline_is_tried_again_soon() {
    let (mut core, out) = with_cache(NOON, vec![kept("home", HOME_URL, &body(), NOON - 3 * HOUR)]);
    let [(id, ..)] = &fetches(&out)[..] else {
        panic!("{out:?}")
    };
    // Offline: nothing kept, the old events stay, tried again in a minute
    let out = core
        .resolve(
            *id,
            Answer::Failed {
                message: "offline".into(),
            },
        )
        .unwrap();
    assert_eq!(storage(&out), vec![]);
    assert_eq!(wake(&out), Some(Some(NOON + MINUTE)));
    assert_eq!(settings(&core).calendars[0].error, None);
    assert_eq!(titles(&events(&core).rows), vec!["Breakfast", "Lunch"]);
    let out = core.update(ev(screens::Event::Tick {
        now: NOON + MINUTE - 1,
    }));
    assert_eq!(fetches(&out), vec![]);
    let out = core.update(ev(screens::Event::Tick { now: NOON + MINUTE }));
    let [(id, ..)] = &fetches(&out)[..] else {
        panic!("{out:?}")
    };
    // The host refused: kept as upstream:429 with the old file, tried again in 6 hours
    let now = NOON + MINUTE;
    let out = core
        .resolve(
            *id,
            Answer::FetchFailed {
                error: "upstream".into(),
                upstream_status: Some(429),
            },
        )
        .unwrap();
    let [(_, StorageOp::PutCalendar { calendar })] = &storage(&out)[..] else {
        panic!("{out:?}")
    };
    assert_eq!(calendar.error.as_deref(), Some("upstream:429"));
    assert_eq!(calendar.body, body().into_bytes());
    assert_eq!(wake(&out), Some(Some(now + 6 * HOUR + 1)));
    assert_eq!(
        settings(&core).calendars[0].error.as_deref(),
        Some("upstream:429")
    );
    assert_eq!(titles(&events(&core).rows), vec!["Breakfast", "Lunch"]);
}

#[test]
fn a_file_that_is_not_a_calendar_keeps_the_old_one() {
    let (mut core, out) = with_cache(NOON, vec![kept("home", HOME_URL, &body(), NOON - 3 * HOUR)]);
    let [(id, ..)] = &fetches(&out)[..] else {
        panic!("{out:?}")
    };
    let out = core
        .resolve(*id, ok("<html>sign in</html>", "\"x\""))
        .unwrap();
    let [(_, StorageOp::PutCalendar { calendar })] = &storage(&out)[..] else {
        panic!("{out:?}")
    };
    assert_eq!(calendar.error.as_deref(), Some("not_calendar"));
    assert_eq!(calendar.body, body().into_bytes());
    assert_eq!(titles(&events(&core).rows), vec!["Breakfast", "Lunch"]);
    // Tried again in 15 minutes
    assert_eq!(wake(&out), Some(Some(NOON + 15 * MINUTE + 1)));
}

#[test]
fn hidden_removed_and_relinked_calendars() {
    let other = calendar(
        "other",
        "https://cal.example/other.ics",
        json!({ "hidden": true }),
    );
    let bad = calendar("bad", "ftp://cal.example/bad.ics", json!({}));
    let (mut core, out) = loaded(NOON, vec![home(), other, bad]);
    let [(id, StorageOp::Calendars)] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    let stale = kept("gone", "https://cal.example/gone.ics", &body(), NOON);
    let out = core
        .resolve(
            id,
            Answer::Calendars {
                calendars: vec![kept("home", HOME_URL, &body(), NOON), stale],
            },
        )
        .unwrap();
    // The hidden one isn't fetched; a link that isn't one fails at once; a gone one is forgotten
    assert_eq!(fetches(&out), vec![]);
    let ops: Vec<StorageOp> = storage(&out).into_iter().map(|(_, op)| op).collect();
    assert_eq!(ops.len(), 2, "{ops:?}");
    assert!(ops.contains(&StorageOp::RemoveCalendars {
        ids: vec!["gone".into()]
    }));
    assert!(ops.iter().any(|op| matches!(op,
        StorageOp::PutCalendar { calendar } if calendar.id == "bad"
            && calendar.error.as_deref() == Some("invalid_url"))));
    let s = settings(&core);
    assert_eq!(
        s.calendars
            .iter()
            .map(|c| c.id.as_str())
            .collect::<Vec<_>>(),
        vec!["bad", "home", "other"]
    );

    // A new link: fetched again, whole
    let mut moved = calendar("home", "https://cal.example/new.ics", json!({}));
    moved.rev = 2;
    let out = core.update(ev(screens::Event::Changed {
        ids: vec!["home".into()],
    }));
    let [(id, StorageOp::GetMany { .. })] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    let out = core
        .resolve(
            id,
            Answer::Many {
                records: vec![Some(moved)],
            },
        )
        .unwrap();
    let [(_, _, url, etag)] = &fetches(&out)[..] else {
        panic!("{out:?}")
    };
    assert_eq!((url.as_str(), etag), ("https://cal.example/new.ics", &None));
    // Not shown from the old link meanwhile
    assert_eq!(events(&core), TodayEvents::default());
}

#[test]
fn an_answer_for_a_calendar_that_went_is_dropped() {
    let (mut core, out) = with_cache(NOON, vec![]);
    let [(id, ..)] = &fetches(&out)[..] else {
        panic!("{out:?}")
    };
    let out = core.update(ev(screens::Event::Changed {
        ids: vec!["home".into()],
    }));
    let [(read, StorageOp::GetMany { .. })] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    core.resolve(
        read,
        Answer::Many {
            records: vec![None],
        },
    )
    .unwrap();
    let out = core.resolve(*id, ok(&body(), "\"v1\"")).unwrap();
    assert_eq!(storage(&out), vec![]);
    assert_eq!(settings(&core).calendars, vec![]);
    assert_eq!(wake(&out), None);
}

#[test]
fn the_day_turning_over_moves_today_s_events() {
    let (mut core, _) = with_cache(NOON, vec![kept("home", HOME_URL, &body(), NOON)]);
    assert_eq!(titles(&events(&core).chips), vec!["Trip"]);
    // 2026-12-16: the trip's last day, no timed events
    let out = core.update(ev(screens::Event::Tick {
        now: NOON + 24 * HOUR,
    }));
    assert!(told(&out).contains(&ScreenKey::Today));
    let e = events(&core);
    assert_eq!(titles(&e.chips), vec!["Trip"]);
    assert!(e.chips[0].began_before && !e.chips[0].ends_after);
    // Its last day: "all day"
    assert_eq!(e.chips[0].time, EventTime::AllDay);
    assert_eq!(e.rows, vec![]);
    // A week on: the later event
    core.update(ev(screens::Event::Tick {
        now: NOON + 7 * 24 * HOUR,
    }));
    assert_eq!(titles(&events(&core).rows), vec!["Later"]);
}

/// Timed events seen from today (`eventTime(e, today)`): across the whole day "all day", from an
/// earlier day "until 06:00", into tomorrow "21:00–", no length "15:00".
#[test]
fn today_s_rows_say_when_from_today() {
    let file = ics(&[
        "BEGIN:VEVENT\nUID:n\nSUMMARY:Night shift\nDTSTART:20261214T210000Z\nDTEND:20261215T050000Z\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:l\nSUMMARY:Conference\nDTSTART:20261214T100000Z\nDTEND:20261216T100000Z\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:p\nSUMMARY:Party\nDTSTART:20261215T200000Z\nDTEND:20261216T010000Z\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:m\nSUMMARY:Call\nDTSTART:20261215T140000Z\nDTEND:20261215T140000Z\nEND:VEVENT",
    ]);
    let (core, _) = with_cache(NOON, vec![kept("home", HOME_URL, &file, NOON)]);
    let e = events(&core);
    assert_eq!(titles(&e.chips), vec!["Conference", "Night shift"]);
    assert_eq!(titles(&e.rows), vec!["Call", "Party"]);
    let times: Vec<_> = e
        .chips
        .iter()
        .chain(&e.rows)
        .map(|r| r.time.clone())
        .collect();
    assert_eq!(
        times,
        vec![
            EventTime::AllDay,
            EventTime::UntilTime { end: 6 * 60 },
            EventTime::At { start: 15 * 60 },
            EventTime::From { start: 21 * 60 },
        ]
    );
    assert_eq!(
        serde_json::to_value(&e.chips[1].time).unwrap(),
        json!({ "kind": "untilTime", "end": 360 })
    );
}

/// What the native app's Today tests draw (apps/android/native/app/src/test/resources/
/// today-events.json, written anew with `UPDATE_FIXTURES=1`): the core's Today at noon with a
/// calendar's chips and rows, past, now, free, with a call and into tomorrow.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_today_sample_is_the_cores() {
    let file = ics(&[
        "BEGIN:VEVENT\nUID:b\nSUMMARY:Trip\nDTSTART;VALUE=DATE:20261214\nDTEND;VALUE=DATE:20261217\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:n\nSUMMARY:Night shift\nDTSTART:20261214T210000Z\nDTEND:20261215T050000Z\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:d\nSUMMARY:Breakfast\nDTSTART:20261215T070000Z\nDTEND:20261215T073000Z\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:a\nSUMMARY:Lunch with Sam\nLOCATION:https://meet.google.com/abc-defg-hij\nDTSTART:20261215T110000Z\nDTEND:20261215T120000Z\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:m\nSUMMARY:Call the bank\nDTSTART:20261215T140000Z\nDTEND:20261215T140000Z\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:f\nSUMMARY:Focus time\nTRANSP:TRANSPARENT\nDTSTART:20261215T150000Z\nDTEND:20261215T160000Z\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:p\nSUMMARY:Party\nDTSTART:20261215T200000Z\nDTEND:20261216T010000Z\nEND:VEVENT",
    ]);
    let (core, _) = with_cache(NOON, vec![kept("home", HOME_URL, &file, NOON)]);
    let screen = core.screen(&ScreenKey::Today).unwrap();
    let json = serde_json::to_string_pretty(screen).unwrap() + "\n";
    let path = format!(
        "{}/../../apps/android/native/app/src/test/resources/today-events.json",
        env!("CARGO_MANIFEST_DIR")
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(&path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(&path).unwrap_or_default(),
        json,
        "the native app's sample today-events.json is out of date: UPDATE_FIXTURES=1 cargo test"
    );
}

/// What the native app's Settings › Calendars tests draw (apps/android/native/app/src/test/
/// resources/calendars-settings.json, written anew with `UPDATE_FIXTURES=1`): the core's screen
/// at noon with a calendar fetched 5 minutes ago that notifies, one whose host refused, one
/// being fetched and one hidden, and a link tried in the add form that isn't one.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_calendars_sample_is_the_cores() {
    let work = "https://user:pw@calendar.example/feeds/u/private-abc/basic.ics";
    let records = vec![
        calendar(
            "home",
            HOME_URL,
            json!({ "name": "Family", "notify": "30" }),
        ),
        calendar(
            "work",
            work,
            json!({ "name": "Work", "color": "blue", "order": "a1" }),
        ),
        calendar(
            "school",
            "https://school.example/term.ics",
            json!({ "name": "School", "color": "amber", "order": "a2" }),
        ),
        calendar(
            "trips",
            "https://trips.example/all.ics",
            json!({ "name": "Trips", "color": "hue:200:soft", "order": "a3", "hidden": true }),
        ),
    ];
    let (mut core, out) = loaded(NOON, records);
    let [(id, StorageOp::Calendars)] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    let refused = CachedCalendar {
        error: Some("upstream:404".into()),
        ..kept("work", work, "", NOON - 3 * MINUTE)
    };
    let calendars = vec![kept("home", HOME_URL, &body(), NOON - 5 * MINUTE), refused];
    core.resolve(id, Answer::Calendars { calendars }).unwrap();
    core.update(ev(screens::Event::TryCalendar {
        url: "not a link".into(),
        then: screens::calendars::Then::Add {
            name: String::new(),
            color: "red".into(),
        },
    }));
    let screen = core.screen(&ScreenKey::Calendars).unwrap();
    let json = serde_json::to_string_pretty(screen).unwrap() + "\n";
    let path = format!(
        "{}/../../apps/android/native/app/src/test/resources/calendars-settings.json",
        env!("CARGO_MANIFEST_DIR")
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(&path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(&path).unwrap_or_default(),
        json,
        "the native app's sample calendars-settings.json is out of date: UPDATE_FIXTURES=1 cargo test"
    );
}

#[test]
fn a_wrong_answer_to_a_fetch_is_refused() {
    let (mut core, out) = with_cache(NOON, vec![]);
    let [(id, ..)] = &fetches(&out)[..] else {
        panic!("{out:?}")
    };
    assert!(core.resolve(*id, Answer::Done).is_err());
    // Not left on its way for good: Refresh fetches it again
    let out = core.update(ev(screens::Event::RefreshCalendars { id: None }));
    assert_eq!(fetches(&out).len(), 1, "{out:?}");
}

#[test]
fn a_wrong_answer_to_the_kept_files_is_refused_and_they_are_asked_again() {
    let (mut core, out) = loaded(NOON, vec![home()]);
    let [(id, StorageOp::Calendars)] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    assert!(core.resolve(id, Answer::Done).is_err());
    let out = core.update(ev(screens::Event::Tick { now: NOON + MINUTE }));
    let [(id, StorageOp::Calendars)] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    let out = core
        .resolve(id, Answer::Calendars { calendars: vec![] })
        .unwrap();
    assert_eq!(fetches(&out).len(), 1, "{out:?}");
}

#[test]
fn the_json_shapes_a_shell_switches_on() {
    let fetch = Effect::Calendar(CalendarOp::Fetch {
        id: "home".into(),
        url: "https://cal.example/home.ics".into(),
        etag: Some("\"v1\"".into()),
        last_modified: None,
    });
    assert_eq!(
        serde_json::to_value(&fetch).unwrap(),
        json!({ "effect": "calendar", "op": "fetch", "id": "home",
                "url": "https://cal.example/home.ics", "etag": "\"v1\"", "lastModified": null })
    );
    assert_eq!(
        serde_json::to_value(Effect::Calendar(CalendarOp::WakeAt { at: Some(5) })).unwrap(),
        json!({ "effect": "calendar", "op": "wakeAt", "at": 5 })
    );
    let failed: Answer = serde_json::from_value(
        json!({ "answer": "fetchFailed", "error": "upstream", "upstreamStatus": 404 }),
    )
    .unwrap();
    assert_eq!(
        failed,
        Answer::FetchFailed {
            error: "upstream".into(),
            upstream_status: Some(404)
        }
    );
    let fetched: Answer = serde_json::from_value(json!({ "answer": "fetched", "status": 304,
        "etag": null, "lastModified": "Tue, 15 Dec 2026 10:00:00 GMT", "body": [] }))
    .unwrap();
    assert!(matches!(fetched, Answer::Fetched { status: 304, .. }));
    assert_eq!(
        serde_json::to_value(Effect::Storage(StorageOp::TouchCalendar {
            id: "home".into(),
            checked_at: 7,
            etag: None,
            last_modified: None,
        }))
        .unwrap(),
        json!({ "effect": "storage", "op": "touchCalendar", "id": "home", "checkedAt": 7,
                "etag": null, "lastModified": null })
    );
    assert_eq!(
        serde_json::to_value(Effect::Storage(StorageOp::Calendars)).unwrap(),
        json!({ "effect": "storage", "op": "calendars" })
    );
    let refresh: Event =
        serde_json::from_value(json!({ "feature": "screens", "event": "refreshCalendars" }))
            .unwrap();
    assert_eq!(refresh, ev(screens::Event::RefreshCalendars { id: None }));
    assert_eq!(
        serde_json::to_value(ScreenKey::Calendars).unwrap(),
        json!({ "screen": "calendars" })
    );
}

/// A start that shows kept screens reads the calendar files before every record, so its first
/// Today has their events: the kept Today isn't replaced by one without them (iwSTm6K1).
#[test]
fn a_kept_today_keeps_its_events_through_the_start() {
    let (mut core, _) = with_cache(
        NOON,
        vec![kept("home", HOME_URL, &body(), NOON - 10 * MINUTE)],
    );
    let out = core.update(ev(screens::Event::Keep));
    let [(id, StorageOp::SetMeta { ref value, .. })] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    let value = value.clone();
    core.resolve(id, Answer::Done).unwrap();

    let mut core = Core::new();
    let out = core.update(start(NOON));
    let [(id, StorageOp::GetMeta { .. })] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    core.update(ev(screens::Event::Show {
        key: ScreenKey::Today,
    }));
    let out = core
        .resolve(id, Answer::Meta { value: Some(value) })
        .unwrap();
    assert_eq!(titles(&events(&core).rows), vec!["Breakfast", "Lunch"]);
    let [(cache, StorageOp::Calendars), (all, StorageOp::All)] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    let calendars = vec![kept("home", HOME_URL, &body(), NOON - 10 * MINUTE)];
    let out = core
        .resolve(cache, Answer::Calendars { calendars })
        .unwrap();
    assert_eq!(told(&out), vec![]);
    let out = core
        .resolve(
            all,
            Answer::Records {
                records: vec![home()],
            },
        )
        .unwrap();
    assert_eq!(titles(&events(&core).rows), vec!["Breakfast", "Lunch"]);
    assert_eq!(told(&out), vec![], "the kept Today was today's");
}
