//! External calendars in the screens (`screens/calendars.rs`): the kept files are read once the
//! records name a calendar and shown at once; due calendars are fetched through the shell; what
//! comes back is kept (or only touched when unchanged); failures wait their time, offline a
//! minute; Today shows the day's events, Upcoming the week's by day; Settings' screen shows how
//! fetching goes.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    clippy::needless_pass_by_value,
    reason = "the helpers outside #[test] fns; a panic fails the test"
)]

use ensydo_core::screens::arrange::{GroupKey, Grouping, Sorting, ViewConfig};
use ensydo_core::screens::board::ColumnKey;
use ensydo_core::screens::calendar_event::EventTime;
use ensydo_core::screens::calendars::{
    CalendarOp, CalendarsScreen, Feeds, TodayEvents, UpcomingEvents,
};
use ensydo_core::screens::list::ListLook;
use ensydo_core::screens::search_events::EventHit;
use ensydo_core::screens::smart_board::{SmartBoard, SmartOf};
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
        sent: Vec::new(),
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
    match core.screen(&ScreenKey::today()) {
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
    let [(_, StorageOp::GetMeta { .. }), (id, StorageOp::All)] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    core.update(ev(screens::Event::Show {
        key: ScreenKey::today(),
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
    assert!(told(&out).contains(&ScreenKey::today()));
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
    assert!(told(&out).contains(&ScreenKey::today()));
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
    assert!(told(&out).contains(&ScreenKey::today()));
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
    let screen = core.screen(&ScreenKey::today()).unwrap();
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

fn upcoming_events(core: &Core) -> UpcomingEvents {
    match core.screen(&ScreenKey::upcoming()) {
        Some(Screen::Upcoming(u)) => u.events.clone(),
        other => panic!("{other:?}"),
    }
}

/// A day of [`week`]: its date, how far, and its chips' and rows' titles with their times.
type Day = (String, i64, Vec<(String, EventTime)>);

/// Each day's date, how far, and its chips' and rows' titles with their times.
fn week(e: &UpcomingEvents) -> Vec<Day> {
    e.days
        .iter()
        .map(|d| {
            let rows = d
                .chips
                .iter()
                .chain(&d.rows)
                .map(|r| (r.title.clone(), r.time.clone()))
                .collect();
            (d.date.clone(), d.days, rows)
        })
        .collect()
}

/// A week of events around 2026-12-15 (Berlin): one at lunch, a party into tomorrow, a fair over
/// two days, one on the week's last day and one after it.
fn week_file() -> String {
    ics(&[
        "BEGIN:VEVENT\nUID:l\nSUMMARY:Lunch\nDTSTART:20261215T110000Z\nDTEND:20261215T120000Z\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:p\nSUMMARY:Party\nDTSTART:20261215T200000Z\nDTEND:20261216T010000Z\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:f\nSUMMARY:Fair\nDTSTART;VALUE=DATE:20261217\nDTEND;VALUE=DATE:20261219\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:s\nSUMMARY:Last\nDTSTART:20261221T090000Z\nDTEND:20261221T100000Z\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:x\nSUMMARY:Far\nDTSTART:20261222T090000Z\nDTEND:20261222T100000Z\nEND:VEVENT",
    ])
}

/// Upcoming's week (`ScheduleBlock` with seven days): the days with events, each seen from its
/// day (the party from 21:00 today, until 02:00 tomorrow), none after the week.
// @feature:calendars.events-in-today
#[test]
fn upcoming_shows_the_week_by_day_seen_from_each_day() {
    let (mut core, _) = with_cache(NOON, vec![kept("home", HOME_URL, &week_file(), NOON)]);
    core.update(ev(screens::Event::Show {
        key: ScreenKey::upcoming(),
    }));
    let e = upcoming_events(&core);
    let day = |date: &str, days: i64, rows: &[(&str, EventTime)]| {
        let rows = rows
            .iter()
            .map(|(t, w)| ((*t).to_owned(), w.clone()))
            .collect();
        (date.to_owned(), days, rows)
    };
    assert_eq!(
        week(&e),
        vec![
            day(
                "2026-12-15",
                0,
                &[
                    (
                        "Lunch",
                        EventTime::Between {
                            start: 720,
                            end: 780
                        }
                    ),
                    ("Party", EventTime::From { start: 21 * 60 }),
                ],
            ),
            day(
                "2026-12-16",
                1,
                &[("Party", EventTime::UntilTime { end: 2 * 60 })]
            ),
            day(
                "2026-12-17",
                2,
                &[(
                    "Fair",
                    EventTime::Until {
                        day: "2026-12-18".into(),
                        // From today, not from the 17th: "until Friday", not "until tomorrow"
                        days: 3,
                        this_year: true,
                    },
                )],
            ),
            day("2026-12-18", 3, &[("Fair", EventTime::AllDay)]),
            day(
                "2026-12-21",
                6,
                &[(
                    "Last",
                    EventTime::Between {
                        start: 600,
                        end: 660
                    }
                )]
            ),
        ]
    );
    // Tomorrow's party began the day before: a chip there, a row today.
    assert_eq!(titles(&e.days[1].chips), vec!["Party"]);
    assert_eq!(titles(&e.days[0].rows), vec!["Lunch", "Party"]);
    // Lunch ends first.
    assert_eq!(e.next_change_at, Some(NOON + HOUR));
    // The party counts on both its days.
    assert_eq!(e.count, 6);
    // Today's Schedule is Upcoming's first day.
    let today = events(&core);
    assert_eq!(today.chips, e.days[0].chips);
    assert_eq!(today.rows, e.days[0].rows);
    assert_eq!(today.count, 2);
}

/// Upcoming ticks when an event ends (it shows as past) and at midnight (the week moves on).
// @feature:calendars.events-in-today
#[test]
fn upcoming_s_events_move_with_the_clock() {
    let (mut core, _) = with_cache(NOON, vec![kept("home", HOME_URL, &week_file(), NOON)]);
    core.update(ev(screens::Event::Show {
        key: ScreenKey::upcoming(),
    }));
    let out = core.update(ev(screens::Event::Tick { now: NOON + HOUR }));
    assert!(told(&out).contains(&ScreenKey::upcoming()), "{out:?}");
    let e = upcoming_events(&core);
    assert!(e.days[0].rows[0].past && !e.days[0].rows[1].past);
    // Then nothing ends before the party, after midnight: midnight comes first.
    let midnight = NOON + 12 * HOUR;
    assert_eq!(e.next_change_at, Some(midnight));
    core.update(ev(screens::Event::Tick { now: midnight }));
    let e = upcoming_events(&core);
    let dates: Vec<_> = e.days.iter().map(|d| (d.date.as_str(), d.days)).collect();
    assert_eq!(
        dates,
        vec![
            ("2026-12-16", 0),
            ("2026-12-17", 1),
            ("2026-12-18", 2),
            ("2026-12-21", 5),
            ("2026-12-22", 6),
        ]
    );
    // The party ends at 02:00.
    assert_eq!(e.next_change_at, Some(midnight + 2 * HOUR));
}

/// The board of smart view `of`, its columns by `group`.
fn board_by(of: SmartOf, group: Grouping) -> ScreenKey {
    ScreenKey::SmartBoard {
        of,
        look: ListLook {
            view: Some(ViewConfig {
                group,
                sort: Sorting::Manual,
                ..ViewConfig::LIST
            }),
            ..ListLook::default()
        },
    }
}

fn board_at<'a>(core: &'a Core, key: &ScreenKey) -> &'a SmartBoard {
    match core.screen(key) {
        Some(Screen::SmartBoard(b)) => b,
        other => panic!("{other:?}"),
    }
}

/// The board's columns as the shells show them: a day's date (else the key), its events and its
/// cards.
fn columns_of(b: &SmartBoard) -> Vec<(String, usize, Vec<&str>)> {
    b.columns
        .iter()
        .map(|c| {
            let key = match &c.key {
                ColumnKey::Group {
                    group: GroupKey::Day { date, .. },
                } => date.clone(),
                ColumnKey::Group { group } => format!("{group:?}"),
                other => format!("{other:?}"),
            };
            (
                key,
                c.events
                    .as_ref()
                    .map_or(0, |d| d.chips.len() + d.rows.len()),
                c.rows.iter().map(|r| r.task.id.as_str()).collect(),
            )
        })
        .collect()
}

/// A core with the week's calendar and the tasks of a list, each `(id, fields)`.
fn with_tasks(tasks: &[(&str, serde_json::Value)]) -> Core {
    let mut records = vec![
        home(),
        record("l", "l", "list", json!({ "name": "L", "order": "a" })),
    ];
    for (id, more) in tasks {
        let mut fields = json!({ "kind": "task", "title": id, "order": id });
        fields
            .as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        records.push(record(id, "l", "item", fields));
    }
    let (mut core, out) = loaded(NOON, records);
    let [(id, StorageOp::Calendars)] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    core.resolve(
        id,
        Answer::Calendars {
            calendars: vec![kept("home", HOME_URL, &week_file(), NOON)],
        },
    )
    .unwrap();
    core
}

fn on(date: &str) -> serde_json::Value {
    json!({ "start": { "date": date, "time": null } })
}

/// With nothing else shown, a board's events move with the clock by themselves: the list isn't
/// there to have them told (aANPPMy5).
// @feature:views.smart-board @feature:calendars.events-in-today
#[test]
fn a_boards_events_move_with_the_clock_without_the_list() {
    for of in [SmartOf::Today, SmartOf::Upcoming] {
        for group in [Grouping::Due, Grouping::List] {
            let key = board_by(of.clone(), group);
            let mut core = with_tasks(&[("a", on("2026-12-16"))]);
            core.update(ev(screens::Event::Show { key: key.clone() }));
            core.update(ev(screens::Event::Hide {
                key: ScreenKey::today(),
            }));
            // Lunch ends.
            let now = NOON + HOUR;
            assert_eq!(board_at(&core, &key).events_change_at, Some(now));
            let out = core.update(ev(screens::Event::Tick { now }));
            assert!(told(&out).contains(&key), "{key:?}: {out:?}");
            let b = board_at(&core, &key);
            let today = b
                .schedule
                .first()
                .or_else(|| b.columns.iter().find_map(|c| c.events.as_ref()))
                .unwrap();
            assert!(today.rows[0].past);
            // And the next moment is one to come (a shell's timer waits for it).
            assert!(b.events_change_at.is_some_and(|at| at > now));
        }
    }
}

/// By date each day's events are at the top of its column; a day with events and no tasks gets a
/// column for them, in order among the others, and a card can be let go in it (aANPPMy5).
// @feature:views.smart-board @feature:calendars.events-in-today
#[test]
fn a_board_by_date_has_each_days_events_in_its_column() {
    let mut core = with_tasks(&[
        ("a", on("2026-12-16")),
        ("b", on("2026-12-19")),
        ("c", on("2027-02-01")),
    ]);
    let key = board_by(SmartOf::Upcoming, Grouping::Due);
    core.update(ev(screens::Event::Show { key: key.clone() }));
    core.update(ev(screens::Event::Show {
        key: ScreenKey::upcoming(),
    }));
    let list = upcoming_events(&core);
    let b = board_at(&core, &key);
    assert!(b.schedule.is_empty());
    // The list's own events, day for day (one over several days is on each).
    let days: Vec<_> = b.columns.iter().filter_map(|c| c.events.clone()).collect();
    assert_eq!(days, list.days);
    assert_eq!(b.events_change_at, list.next_change_at);
    let got = columns_of(b);
    let n = |date: &str| {
        list.days
            .iter()
            .find(|d| d.date == date)
            .map_or(0, |d| d.chips.len() + d.rows.len())
    };
    let expect: Vec<(String, usize, Vec<&str>)> = vec![
        ("2026-12-15".into(), n("2026-12-15"), vec![]),
        ("2026-12-16".into(), n("2026-12-16"), vec!["a"]),
        ("2026-12-17".into(), n("2026-12-17"), vec![]),
        ("2026-12-18".into(), n("2026-12-18"), vec![]),
        ("2026-12-19".into(), 0, vec!["b"]),
        ("2026-12-21".into(), n("2026-12-21"), vec![]),
        ("Later".into(), 0, vec!["c"]),
    ];
    assert_eq!(got, expect);
    let empty = &b.columns[2];
    assert!(empty.count == 0 && empty.drops);
    // An event ends: only that board's events move.
    let out = core.update(ev(screens::Event::Tick { now: NOON + HOUR }));
    assert!(told(&out).contains(&key), "{out:?}");
    let b = board_at(&core, &key);
    assert!(b.columns[0].events.as_ref().unwrap().rows[0].past);
    assert_eq!(b.columns.len(), 7);
}

/// Today's board by date: today's events top the day's column, which is there without tasks too.
// @feature:views.smart-board @feature:calendars.events-in-today
#[test]
fn todays_board_by_date_has_the_events_in_todays_column() {
    let key = board_by(SmartOf::Today, Grouping::Due);
    let show = || ev(screens::Event::Show { key: key.clone() });
    let late = (
        "late",
        json!({ "deadline": { "date": "2026-12-10", "time": null } }),
    );
    let mut core = with_tasks(&[late.clone(), ("a", on("2026-12-15"))]);
    core.update(show());
    let n = events(&core).count;
    assert_eq!(
        columns_of(board_at(&core, &key)),
        [
            ("Overdue".to_owned(), 0, vec!["late"]),
            ("2026-12-15".to_owned(), n, vec!["a"]),
        ]
    );
    let mut core = with_tasks(&[late]);
    core.update(show());
    assert_eq!(
        columns_of(board_at(&core, &key)),
        [
            ("Overdue".to_owned(), 0, vec!["late"]),
            ("2026-12-15".to_owned(), n, vec![]),
        ]
    );
}

/// Grouped otherwise the events are a Schedule column of their own, the same as the lists', and
/// move with the clock; without events there's none (aANPPMy5).
// @feature:views.smart-board @feature:calendars.events-in-today
#[test]
fn a_board_not_by_date_has_a_schedule_column() {
    let mut core = with_tasks(&[("a", on("2026-12-15"))]);
    let keys = [SmartOf::Today, SmartOf::Upcoming].map(|of| board_by(of, Grouping::List));
    for key in &keys {
        core.update(ev(screens::Event::Show { key: key.clone() }));
    }
    core.update(ev(screens::Event::Show {
        key: ScreenKey::upcoming(),
    }));
    let check = |core: &Core| {
        let week = upcoming_events(core);
        let today = board_at(core, &keys[0]);
        assert_eq!(today.schedule, week.days[..1]);
        assert_eq!(today.events_change_at, events(core).next_change_at);
        let upcoming = board_at(core, &keys[1]);
        assert_eq!(upcoming.schedule, week.days);
        assert_eq!(upcoming.events_change_at, week.next_change_at);
        for key in &keys {
            assert!(
                board_at(core, key)
                    .columns
                    .iter()
                    .all(|c| c.events.is_none())
            );
        }
    };
    check(&core);
    // Lunch ends: both boards are told, their past row struck through.
    let out = core.update(ev(screens::Event::Tick { now: NOON + HOUR }));
    for key in &keys {
        assert!(told(&out).contains(key), "{out:?}");
        assert!(board_at(&core, key).schedule[0].rows[0].past);
    }
    check(&core);
    // No calendar: no Schedule column.
    let (mut core, _) = with_cache(NOON, vec![]);
    core.update(ev(screens::Event::Show {
        key: keys[0].clone(),
    }));
    assert!(board_at(&core, &keys[0]).schedule.is_empty());
}

/// The card's task, its date taken away, stays in its day's column by date, with the day's events
/// as they are now: none once the calendar is hidden (aANPPMy5).
// @feature:views.smart-board
#[test]
fn a_held_cards_day_has_the_events_of_now() {
    let mut core = with_tasks(&[("a", on("2026-12-16"))]);
    let key = board_by(SmartOf::Upcoming, Grouping::Due);
    core.update(ev(screens::Event::Show { key: key.clone() }));
    core.update(ev(screens::Event::CardTask {
        id: Some("a".into()),
    }));
    let change = |core: &mut Core, r: LocalRecord| {
        let out = core.update(ev(screens::Event::Changed {
            ids: vec![r.id.clone()],
        }));
        let id = storage(&out)[0].0;
        core.resolve(
            id,
            Answer::Many {
                records: vec![Some(LocalRecord { rev: 2, ..r })],
            },
        )
        .unwrap();
    };
    let day = |core: &Core| {
        columns_of(board_at(core, &key))
            .iter()
            .find(|c| c.0 == "2026-12-16")
            .map(|c| (c.1, c.2.len()))
    };
    assert_eq!(day(&core), Some((1, 1)));
    let undated = json!({ "kind": "task", "title": "a", "order": "a" });
    change(&mut core, record("a", "l", "item", undated));
    assert_eq!(day(&core), Some((1, 1)));
    change(
        &mut core,
        calendar("home", HOME_URL, json!({ "hidden": true })),
    );
    assert_eq!(day(&core), Some((0, 1)));
}

/// A record of `kind` in space `space`.
fn record(id: &str, space: &str, kind: &str, fields: serde_json::Value) -> LocalRecord {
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

/// An event ending moves only the events: Today and Upcoming are told, their tasks kept as they
/// were (not worked out again).
// @feature:calendars.events-in-today
#[test]
fn an_event_ending_moves_only_the_events() {
    let list = record("l", "l", "list", json!({ "name": "L", "order": "a" }));
    let task = record(
        "t1",
        "l",
        "item",
        json!({ "kind": "task", "title": "Tomorrow's", "order": "b",
                "start": { "date": "2026-12-16", "time": null } }),
    );
    let (mut core, out) = loaded(NOON, vec![home(), list, task]);
    let [(id, StorageOp::Calendars)] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    core.resolve(
        id,
        Answer::Calendars {
            calendars: vec![kept("home", HOME_URL, &week_file(), NOON)],
        },
    )
    .unwrap();
    core.update(ev(screens::Event::Show {
        key: ScreenKey::upcoming(),
    }));
    let groups = |core: &Core| match core.screen(&ScreenKey::upcoming()) {
        Some(Screen::Upcoming(u)) => u.groups.as_ptr(),
        other => panic!("{other:?}"),
    };
    let before = groups(&core);
    // Its task's day and the other days with events (6zRmgfRH).
    assert!(
        matches!(core.screen(&ScreenKey::upcoming()), Some(Screen::Upcoming(u)) if u.groups.len() == 5)
    );
    let out = core.update(ev(screens::Event::Tick { now: NOON + HOUR }));
    let mut changed = told(&out);
    changed.sort_by_key(|k| format!("{k:?}"));
    assert_eq!(changed, vec![ScreenKey::today(), ScreenKey::upcoming()]);
    assert!(upcoming_events(&core).days[0].rows[0].past);
    assert!(events(&core).rows[0].past);
    // The same groups, where they were: not built again.
    assert_eq!(groups(&core), before);
}

/// Task `id` of list `l` starting on `date`.
fn task_on(id: &str, date: &str) -> LocalRecord {
    let title = if id == "t1" {
        "Call the dentist"
    } else {
        "Water the plants"
    };
    record(
        id,
        "l",
        "item",
        json!({ "kind": "task", "title": title, "order": id,
                "start": { "date": date, "time": null } }),
    )
}

/// The core at noon with [`week_file`]'s events and two tasks, tomorrow's (t1) and the 19th's (t2).
fn week_with_tasks() -> Core {
    let list = record("l", "l", "list", json!({ "name": "L", "order": "a" }));
    let (mut core, out) = loaded(
        NOON,
        vec![
            home(),
            list,
            task_on("t1", "2026-12-16"),
            task_on("t2", "2026-12-19"),
        ],
    );
    let [(id, StorageOp::Calendars)] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    core.resolve(
        id,
        Answer::Calendars {
            calendars: vec![kept("home", HOME_URL, &week_file(), NOON)],
        },
    )
    .unwrap();
    core
}

/// Each Upcoming group's dates and how many tasks it has.
fn day_groups(core: &Core, key: &ScreenKey) -> Vec<(Option<String>, usize)> {
    match core.screen(key) {
        Some(Screen::Upcoming(u)) => u
            .groups
            .iter()
            .map(|g| (g.date.clone(), g.rows.len()))
            .collect(),
        other => panic!("{other:?}"),
    }
}

/// By date (Upcoming's default), each day's events are under that day, in date order with the
/// tasks: a day with events and no tasks gets a group of its own (6zRmgfRH). Grouped otherwise,
/// the week stays a Schedule of its own above the groups.
// @feature:calendars.events-under-day
#[test]
fn upcoming_by_date_puts_each_day_s_events_under_its_day() {
    let mut core = week_with_tasks();
    let key = ScreenKey::upcoming();
    core.update(ev(screens::Event::Show { key: key.clone() }));
    let day = |d: &str, n: usize| (Some(d.to_owned()), n);
    assert_eq!(
        day_groups(&core, &key),
        vec![
            day("2026-12-15", 0),
            day("2026-12-16", 1),
            day("2026-12-17", 0),
            day("2026-12-18", 0),
            day("2026-12-19", 1),
            day("2026-12-21", 0),
        ]
    );
    let e = upcoming_events(&core);
    assert!(e.by_day);
    assert_eq!(e.days.len(), 5);
    // A drag offers only the days without either.
    let Some(Screen::Upcoming(u)) = core.screen(&key) else {
        panic!()
    };
    let empty: Vec<_> = u.empty.iter().filter_map(|g| g.date.clone()).collect();
    assert_eq!(empty, vec!["2026-12-20".to_owned()]);

    // A task leaving a day with events leaves the day's group; one leaving a day without, its.
    changed(&mut core, task_on("t1", "2026-12-20"), 2);
    changed(&mut core, task_on("t2", "2026-12-17"), 2);
    assert_eq!(
        day_groups(&core, &key),
        vec![
            day("2026-12-15", 0),
            day("2026-12-16", 0),
            day("2026-12-17", 1),
            day("2026-12-18", 0),
            day("2026-12-20", 1),
            day("2026-12-21", 0),
        ]
    );

    // By list, the tasks are by list and the week above them.
    let by_list = ScreenKey::Upcoming {
        look: serde_json::from_value(
            json!({ "view": { "group": "list", "sort": "due", "dir": "asc" } }),
        )
        .unwrap(),
    };
    core.update(ev(screens::Event::Show {
        key: by_list.clone(),
    }));
    let Some(Screen::Upcoming(u)) = core.screen(&by_list) else {
        panic!()
    };
    assert!(u.groups.is_empty());
    assert_eq!(u.parts.len(), 1);
    assert!(!u.events.by_day);
    assert_eq!(u.events.days.len(), 5);
}

/// Read by windows, Upcoming's head carries the week's events.
// @feature:calendars.events-in-today
#[test]
fn upcoming_s_events_are_in_its_windowed_head() {
    let (mut core, _) = with_cache(NOON, vec![kept("home", HOME_URL, &week_file(), NOON)]);
    let key = ScreenKey::upcoming();
    core.update(ev(screens::Event::Window {
        key: key.clone(),
        from: 0,
        to: 10,
        all_tags: false,
        done: screens::window::DoneKind::All,
    }));
    core.update(ev(screens::Event::Show { key: key.clone() }));
    let v: serde_json::Value =
        serde_json::from_str(&core.screens().shell_json(&key).unwrap().unwrap()).unwrap();
    assert!(v.get("items").is_some(), "{v}");
    assert_eq!(v["events"]["days"].as_array().unwrap().len(), 5);
    assert_eq!(v["events"]["days"][1]["chips"][0]["title"], "Party");
    assert_eq!(v["events"]["nextChangeAt"], json!(NOON + HOUR));
}

/// What the native app's Upcoming tests draw (apps/android/native/app/src/test/resources/
/// upcoming-events.json and upcoming-events-by-list.json, written anew with `UPDATE_FIXTURES=1`):
/// the core's Upcoming at noon with [`week_file`]'s events and two tasks ([`week_with_tasks`]).
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_upcoming_sample_is_the_cores() {
    // With two tasks, by date (each day's events under it) and by list (the week above the groups).
    let by_list = ScreenKey::Upcoming {
        look: serde_json::from_value(
            json!({ "view": { "group": "list", "sort": "due", "dir": "asc" } }),
        )
        .unwrap(),
    };
    for (key, file) in [
        (ScreenKey::upcoming(), "upcoming-events.json"),
        (by_list, "upcoming-events-by-list.json"),
    ] {
        let mut core = week_with_tasks();
        core.update(ev(screens::Event::Show { key: key.clone() }));
        let screen = core.screen(&key).unwrap();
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
        key: ScreenKey::today(),
    }));
    let out = core
        .resolve(id, Answer::Meta { value: Some(value) })
        .unwrap();
    assert_eq!(titles(&events(&core).rows), vec!["Breakfast", "Lunch"]);
    let [
        (cache, StorageOp::Calendars),
        (_, StorageOp::GetMeta { .. }),
        (all, StorageOp::All),
    ] = storage(&out)[..]
    else {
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

fn alarms(core: &Core) -> screens::alarms::Alarms {
    match core.screen(&ScreenKey::Alarms) {
        Some(Screen::Alarms(a)) => (**a).clone(),
        other => panic!("{other:?}"),
    }
}

/// A trip over 2026-12-16, and a late show at 00:30 on the 17th, Berlin time.
fn trips_body() -> String {
    ics(&[
        "BEGIN:VEVENT\nUID:t\nSUMMARY:Trip\nDTSTART;VALUE=DATE:20261216\nDTEND;VALUE=DATE:20261217\nLOCATION:  \nEND:VEVENT",
        "BEGIN:VEVENT\nUID:s\nSUMMARY:Late show\nLOCATION: Hall 2 \nDTSTART:20261216T233000Z\nDTEND:20261217T010000Z\nEND:VEVENT",
    ])
}

const TRIPS_URL: &str = "https://cal.example/trips.ics";

/// `home` notifying 10 min before and `trips` an hour before, their files kept just now, the
/// alarms shown.
fn notifying() -> Core {
    let records = vec![
        calendar("home", HOME_URL, json!({ "notify": "10" })),
        calendar(
            "trips",
            TRIPS_URL,
            json!({ "name": "Trips", "order": "a1", "notify": "60" }),
        ),
    ];
    let (mut core, out) = loaded(NOON, records);
    core.update(ev(screens::Event::Show {
        key: ScreenKey::Alarms,
    }));
    let [(id, StorageOp::Calendars)] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    let calendars = vec![
        kept("home", HOME_URL, &body(), NOON),
        kept("trips", TRIPS_URL, &trips_body(), NOON),
    ];
    core.resolve(id, Answer::Calendars { calendars }).unwrap();
    core
}

// @feature:calendars.notifications
#[test]
fn the_alarms_wait_for_the_kept_calendar_files() {
    let records = || vec![calendar("home", HOME_URL, json!({ "notify": "10" }))];
    for files in [vec![kept("home", HOME_URL, &body(), NOON)], vec![]] {
        let (mut core, out) = loaded(NOON, records());
        core.update(ev(screens::Event::Show {
            key: ScreenKey::Alarms,
        }));
        // Cold: not published without the events, so the shell arms nothing past them
        assert!(
            matches!(core.screen(&ScreenKey::Alarms), Some(Screen::Loading)),
            "{:?}",
            core.screen(&ScreenKey::Alarms)
        );
        let [(id, StorageOp::Calendars)] = storage(&out)[..] else {
            panic!("{out:?}")
        };
        let some = !files.is_empty();
        core.resolve(id, Answer::Calendars { calendars: files })
            .unwrap();
        // Read: published, with the events the files hold (none when nothing was kept)
        assert_eq!(alarms(&core).events.is_empty(), !some);
    }
    // No calendar notifies: nothing to wait for
    let quiet = calendar("home", HOME_URL, json!({}));
    let (mut core, _) = loaded(NOON, vec![quiet]);
    core.update(ev(screens::Event::Show {
        key: ScreenKey::Alarms,
    }));
    assert!(alarms(&core).events.is_empty());
}

/// Calendar `record` changed (its next `rev`): the core reads it again.
fn changed(core: &mut Core, mut record: LocalRecord, rev: u64) {
    record.rev = rev;
    let id = record.id.clone();
    let out = core.update(ev(screens::Event::Changed { ids: vec![id] }));
    let [(id, StorageOp::GetMany { .. })] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    core.resolve(
        id,
        Answer::Many {
            records: vec![Some(record)],
        },
    )
    .unwrap();
}

// @feature:calendars.notifications
#[test]
fn the_alarms_carry_the_notifying_calendars_event_reminders() {
    let core = notifying();
    let a = alarms(&core);
    let ids: Vec<(&str, i64)> = a.events.iter().map(|e| (e.id.as_str(), e.at)).collect();
    // From 12 h back (Breakfast's, Lunch's: they fired and may still show) to the horizon; the
    // called-off one never, the trip on the 14th's 9:00 before the window.
    assert_eq!(
        ids,
        vec![
            ("event:home/d", NOON - 4 * HOUR - 10 * MINUTE),
            ("event:home/a", NOON - 10 * MINUTE),
            ("event:trips/t", NOON + 21 * HOUR),
            ("event:trips/s", NOON + 35 * HOUR + 30 * MINUTE),
            (
                "event:home/e",
                NOON + 7 * 24 * HOUR - 4 * HOUR - 10 * MINUTE
            ),
        ]
    );
    let trip = &a.events[2];
    // All day: at 9:00 that day wherever the phone is (floating), no time, its location blank
    assert_eq!(trip.local.as_deref(), Some("2026-12-16T09:00"));
    assert_eq!((trip.all_day, trip.occ.as_str()), (true, "2026-12-16"));
    assert_eq!(trip.start.time, None);
    assert_eq!(
        (trip.calendar.as_str(), trip.location.as_deref()),
        ("Trips", None)
    );
    let show = &a.events[3];
    // Timed: at an instant; it starts tomorrow, seen from the reminder's day
    assert_eq!(show.local, None);
    assert_eq!(show.occ, "2026-12-17");
    assert_eq!(
        (show.start.time.as_deref(), show.start.days),
        (Some("00:30"), 1)
    );
    assert_eq!(show.location.as_deref(), Some("Hall 2"));
    // The next alarm counts the events too
    assert_eq!(a.next_change_at, Some(1_797_408_000_000.0));
}

// @feature:calendars.notifications
#[test]
fn an_alarm_carries_the_start_of_a_long_title() {
    let records = vec![calendar("home", HOME_URL, json!({ "notify": "10" }))];
    let (mut core, out) = loaded(NOON, records);
    core.update(ev(screens::Event::Show {
        key: ScreenKey::Alarms,
    }));
    let [(id, StorageOp::Calendars)] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    let long = "ü".repeat(5_000);
    let file = ics(&[&format!(
        "BEGIN:VEVENT\nUID:a\nSUMMARY:{long}\nDTSTART:20261216T110000Z\nEND:VEVENT"
    )]);
    let calendars = vec![kept("home", HOME_URL, &file, NOON)];
    core.resolve(id, Answer::Calendars { calendars }).unwrap();
    assert_eq!(alarms(&core).events[0].title, "ü".repeat(1_000));
}

// @feature:calendars.notifications
#[test]
fn off_hidden_and_removed_calendars_lose_their_alarms() {
    let mut core = notifying();
    let all_day = |on: bool| {
        calendar(
            "trips",
            TRIPS_URL,
            json!({ "name": "Trips", "order": "a1", "notify": "60", "notifyAllDay": on }),
        )
    };
    let of = |core: &Core, cal: &str| {
        alarms(core)
            .events
            .iter()
            .filter(|e| e.id.starts_with(&format!("event:{cal}/")))
            .count()
    };
    // All-day events off: the trip's goes, the show's stays
    changed(&mut core, all_day(false), 2);
    assert_eq!(of(&core, "trips"), 1);
    // Off
    let off = calendar(
        "trips",
        TRIPS_URL,
        json!({ "order": "a1", "notify": "off" }),
    );
    changed(&mut core, off, 3);
    assert_eq!(of(&core, "trips"), 0);
    assert_eq!(of(&core, "home"), 3);
    // Hidden
    let hidden = calendar("home", HOME_URL, json!({ "notify": "10", "hidden": true }));
    changed(&mut core, hidden, 2);
    assert_eq!(of(&core, "home"), 0);
    // Shown again, then removed
    changed(
        &mut core,
        calendar("home", HOME_URL, json!({ "notify": "10" })),
        3,
    );
    assert_eq!(of(&core, "home"), 3);
    let removed = calendar(
        "home",
        HOME_URL,
        json!({ "notify": "10", "deletedAt": NOON }),
    );
    changed(&mut core, removed, 4);
    assert!(alarms(&core).events.is_empty());
}

/// The native app's alarms sample (`AlarmsModelTest`) is what the core gives.
// @feature:calendars.notifications
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_event_alarms_sample_is_the_cores() {
    let core = notifying();
    let a = alarms(&core);
    let json = serde_json::to_string_pretty(&json!({
        "screen": "alarms",
        "reminders": [],
        "nudges": [],
        "events": a.events,
        "nextChangeAt": a.next_change_at,
    }))
    .unwrap()
        + "\n";
    let path = format!(
        "{}/../../apps/android/native/app/src/test/resources/alarms-events.json",
        env!("CARGO_MANIFEST_DIR")
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(&path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(&path).unwrap_or_default(),
        json,
        "the native app's sample alarms-events.json is out of date: UPDATE_FIXTURES=1 cargo test"
    );
}

fn tiles(core: &Core) -> screens::tiles::Tiles {
    match core.screen(&ScreenKey::Tiles) {
        Some(Screen::Tiles(t)) => (**t).clone(),
        other => panic!("{other:?}"),
    }
}

/// Browse's Calendar tile names today's next timed event until it starts; its Routines tile
/// counts today's.
// @feature:calendar.views @feature:habits.page
#[test]
fn browses_tiles_say_whats_next_and_how_many_routines_are_done() {
    let now = NOON - 2 * HOUR;
    let record = |id: &str, kind: &str, fields: serde_json::Value| LocalRecord {
        id: id.into(),
        space_id: "u1".into(),
        payload: json!({ "type": kind, "schema": 4, "t": "0000000070000dev1", "fields": fields })
            .as_object()
            .cloned(),
        ..home()
    };
    let habit = |id: &str| {
        let fields = json!({ "name": id, "kind": "build", "order": id,
            "goal": { "per": "day", "count": 1 } });
        record(id, "habit", fields)
    };
    let done_today = json!({ "habit": "stretch", "days": { "2026-12-15":
        { "t": "0000000070000dev1", "fields": { "count": 1 } } } });
    let (mut core, _) = loaded(
        now,
        vec![
            habit("read"),
            habit("stretch"),
            record("log", "habitLog", done_today),
        ],
    );
    core.update(ev(screens::Event::Show {
        key: ScreenKey::Tiles,
    }));
    let t = tiles(&core);
    assert_eq!((t.routines, t.due, t.done), (2, 2, 1));
    assert!(!t.calendars && t.next.is_none());
    // Without an event it's midnight that changes them: nothing is done yet on the new day.
    let midnight = NOON + 12 * HOUR;
    assert_eq!(t.next_change_at, Some(midnight));
    core.update(ev(screens::Event::Tick { now: midnight }));
    let t = tiles(&core);
    assert_eq!((t.routines, t.due, t.done), (2, 2, 0));
    assert_eq!(t.next_change_at, Some(midnight + 24 * HOUR));

    let (mut core, _) = with_cache(now, vec![kept("home", HOME_URL, &body(), now)]);
    core.update(ev(screens::Event::Show {
        key: ScreenKey::Tiles,
    }));
    let t = tiles(&core);
    assert!(t.calendars);
    let next = t.next.unwrap();
    assert_eq!((next.title.as_str(), next.start), ("Lunch", 12 * 60));
    assert_eq!(t.next_change_at, Some(NOON));
    // It starts: nothing else is left today.
    let out = core.update(ev(screens::Event::Tick { now: NOON }));
    assert!(told(&out).contains(&ScreenKey::Tiles));
    let t = tiles(&core);
    assert!(t.calendars && t.next.is_none());
    assert_eq!(t.next_change_at, Some(NOON + 12 * HOUR));
}

/// Search's model for `query`, shown on `core`: the events it found.
fn found(core: &mut Core, query: &str) -> Vec<EventHit> {
    let key = ScreenKey::Search {
        query: query.into(),
        opened: vec![],
        related: Vec::new(),
    };
    core.update(ev(screens::Event::Show { key: key.clone() }));
    match core.screen(&key) {
        Some(Screen::Search(s)) => s.events.clone(),
        other => panic!("{other:?}"),
    }
}

// @feature:search.events
#[test]
fn search_finds_events_by_title_place_and_notes_once_per_series() {
    let body = ics(&[
        "BEGIN:VEVENT\nUID:a\nSUMMARY:Lunch\nLOCATION:Café Zürich\nDTSTART:20261215T110000Z\nDTEND:20261215T120000Z\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:b\nSUMMARY:Trip\nDESCRIPTION:Bring the lunch boxes\nDTSTART;VALUE=DATE:20261218\nDTEND;VALUE=DATE:20261220\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:c\nSUMMARY:Lunch called off\nSTATUS:CANCELLED\nDTSTART:20261216T110000Z\nDTEND:20261216T120000Z\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:d\nSUMMARY:Team lunch\nRRULE:FREQ=WEEKLY;COUNT=10\nDTSTART:20261201T130000Z\nDTEND:20261201T140000Z\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:e\nSUMMARY:Old lunch\nDTSTART:20261210T110000Z\nDTEND:20261210T120000Z\nEND:VEVENT",
        "BEGIN:VEVENT\nUID:f\nSUMMARY:Older lunch\nDTSTART:20261205T110000Z\nDTEND:20261205T120000Z\nEND:VEVENT",
    ]);
    let (mut core, _) = with_cache(NOON, vec![kept("home", HOME_URL, &body, NOON)]);
    let hits = found(&mut core, "lunch");
    // Still to come first, soonest first (Lunch is under way at noon); the weekly one once, at its
    // next time (today's, not the first); then past ones, the latest first; cancelled ones never.
    let titles: Vec<&str> = hits.iter().map(|h| h.title.as_str()).collect();
    assert_eq!(
        titles,
        vec!["Lunch", "Team lunch", "Trip", "Old lunch", "Older lunch"]
    );
    let lunch = &hits[0];
    assert_eq!(lunch.key, "home/a");
    assert_eq!(lunch.color, "green");
    assert_eq!(
        (
            lunch.date.as_str(),
            lunch.days,
            lunch.this_year,
            lunch.start
        ),
        ("2026-12-15", 0, true, Some(12 * 60))
    );
    let team = &hits[1];
    assert_eq!(
        (team.date.as_str(), team.days, team.start),
        ("2026-12-15", 0, Some(14 * 60))
    );
    assert!(team.key.starts_with("home/d/"), "{}", team.key);
    let trip = &hits[2];
    assert_eq!(
        (trip.date.as_str(), trip.days, trip.start),
        ("2026-12-18", 3, None)
    );
    assert_eq!(hits[3].days, -5);

    // Every word, in any of its texts, with accents and umlauts as tasks are found.
    let titles =
        |hits: Vec<EventHit>| -> Vec<String> { hits.into_iter().map(|h| h.title).collect() };
    assert_eq!(titles(found(&mut core, "cafe zurich")), vec!["Lunch"]);
    assert_eq!(titles(found(&mut core, "zuerich lunch")), vec!["Lunch"]);
    assert_eq!(titles(found(&mut core, "boxes")), vec!["Trip"]);
    assert!(found(&mut core, "lunch dinner").is_empty());
    // Nothing typed, or filters on: no events.
    assert!(found(&mut core, "").is_empty());
    assert!(found(&mut core, "lunch is:done").is_empty());
}

// @feature:search.events
#[test]
fn a_hidden_calendar_s_events_are_not_found() {
    let (mut core, out) = loaded(
        NOON,
        vec![calendar("home", HOME_URL, json!({ "hidden": true }))],
    );
    let [(id, StorageOp::Calendars)] = storage(&out)[..] else {
        panic!("{out:?}")
    };
    core.resolve(
        id,
        Answer::Calendars {
            calendars: vec![kept("home", HOME_URL, &body(), NOON)],
        },
    )
    .unwrap();
    assert!(found(&mut core, "lunch").is_empty());
}

fn feeds(core: &Core) -> Option<Feeds> {
    match core.screen(&ScreenKey::CalendarLayers) {
        Some(Screen::CalendarLayers(l)) => l.feeds.clone(),
        other => panic!("{other:?}"),
    }
}

/// The calendar's layers say how the fetching goes, as the web's do under the calendars.
#[test]
fn the_layers_say_when_the_calendars_were_updated_and_which_failed() {
    let (mut core, out) = with_cache(NOON, vec![kept("home", HOME_URL, &body(), NOON - 3 * HOUR)]);
    core.update(ev(screens::Event::Show {
        key: ScreenKey::CalendarLayers,
    }));
    assert_eq!(
        feeds(&core).map(|f| (f.refreshing, f.failed)),
        Some((true, vec![]))
    );
    let [(id, ..)] = &fetches(&out)[..] else {
        panic!("{out:?}")
    };
    let out = core
        .resolve(
            *id,
            Answer::FetchFailed {
                error: "upstream".into(),
                upstream_status: Some(429),
            },
        )
        .unwrap();
    assert!(told(&out).contains(&ScreenKey::CalendarLayers), "{out:?}");
    // From the last try, as Settings and the web have it
    assert_eq!(
        feeds(&core),
        Some(Feeds {
            refreshing: false,
            updated_ago: None,
            failed: vec!["home".into()]
        })
    );
    // While they're shown, the age moves with the clock, and is told only when its words change.
    let tick = |now| ev(screens::Event::Tick { now });
    let out = core.update(tick(NOON + 5 * 60_000));
    assert!(told(&out).contains(&ScreenKey::CalendarLayers), "{out:?}");
    let ago = feeds(&core).unwrap().updated_ago;
    assert_eq!(
        serde_json::to_value(ago).unwrap(),
        json!({ "count": 5, "unit": "minute" })
    );
    let out = core.update(tick(NOON + 5 * 60_000 + 20_000));
    assert!(!told(&out).contains(&ScreenKey::CalendarLayers), "{out:?}");
}

#[test]
fn the_layers_say_nothing_of_hidden_calendars() {
    let bad = calendar(
        "bad",
        "ftp://cal.example/bad.ics",
        json!({ "hidden": true }),
    );
    let (mut core, out) = loaded(NOON, vec![bad]);
    core.update(ev(screens::Event::Show {
        key: ScreenKey::CalendarLayers,
    }));
    if let [(id, StorageOp::Calendars)] = storage(&out)[..] {
        core.resolve(id, Answer::Calendars { calendars: vec![] })
            .unwrap();
    }
    assert_eq!(feeds(&core), None);
}
