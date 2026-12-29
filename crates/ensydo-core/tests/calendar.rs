//! A task moved or resized on the calendar's hours (`features::calendar`, 1GSQVFon) on a core
//! whose engine a [`World`] answers like a store: a move snaps the start and gives a newly timed
//! task the user's automatic reminder, a resize to the same length and a task that isn't there
//! write nothing.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::calendar::Event as CalendarEvent;
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::screens::calendar_layers::Changes;
use ensydo_core::screens::calendars::{CalendarCheck, CalendarOp, CalendarsScreen, Then};
use ensydo_core::screens::{Event as ScreensEvent, Language};
use ensydo_core::screens::{Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, StorageOp, SyncOp};
use ensydo_kernel::encoding::to_base64;
use ensydo_kernel::keys::{derive_id_key, record_ids};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};
use zeroize::Zeroizing;

const MASTER: [u8; 32] = [0x5c; 32];
const SEED: [u8; 32] = [0xa5; 32];
/// 2026-12-16 12:00 in Berlin.
const NOON: i64 = 1_797_418_800_000;

/// The shell: a store answering every storage request at once, and the notifications.
struct World {
    core: Core,
    records: BTreeMap<String, LocalRecord>,
    meta: BTreeMap<String, String>,
    open: Vec<Request>,
    notes: Vec<SyncOp>,
    now: i64,
    /// What a calendar link's fetch answers (none: offline), and the links fetched.
    feeds: BTreeMap<String, Answer>,
    fetched: Vec<String>,
}

impl World {
    /// A core over `records`, each list with its key, the settings as `reminder` says, the
    /// engine open as `me` and the screens started (when `start`).
    fn new(
        me: &str,
        now: i64,
        records: &[LocalRecord],
        reminder: &Value,
        start: Option<&Value>,
    ) -> Self {
        let id_key = derive_id_key(&MASTER).unwrap();
        let mut store: BTreeMap<String, LocalRecord> =
            records.iter().map(|r| (r.id.clone(), r.clone())).collect();
        let stored = |id: String, payload: Value| LocalRecord {
            id,
            space_id: me.into(),
            key_id: "master".into(),
            payload: payload.as_object().cloned(),
            seq: 1,
            dirty: false,
            rev: 1,
            synced: None,
            pending: None,
            sent: Vec::new(),
        };
        for r in records {
            let is_list = r.payload.as_ref().is_some_and(|p| p["type"] == "list");
            if is_list {
                let id = record_ids::key(id_key.as_slice(), &r.id, 1).unwrap();
                let key = json!({
                    "type": "key", "schema": 4, "spaceId": r.id, "version": 1,
                    "key": to_base64(&[7; 32]), "t": "00000000100aadev1",
                });
                store.insert(id.clone(), stored(id, key));
            }
        }
        if *reminder != json!("unset") {
            let id = record_ids::settings(id_key.as_slice()).unwrap();
            let settings = json!({
                "type": "settings", "schema": 4, "t": "00000000100aadev1",
                "fields": { "defaultReminder": reminder },
            });
            store.insert(id.clone(), stored(id, settings));
        }
        let mut w = Self {
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new(SEED),
                master_key: Some(Zeroizing::new(MASTER)),
            }),
            records: store,
            // This schema and keyed ids already: nothing to start over or move.
            meta: BTreeMap::from([
                ("keyedIds".into(), "2".into()),
                ("payloadSchema".into(), "4".into()),
                ("localFormat".into(), "1".into()),
            ]),
            open: Vec::new(),
            notes: Vec::new(),
            now,
            feeds: BTreeMap::new(),
            fetched: Vec::new(),
        };
        w.event(Event::Sync(SyncEvent::Open {
            now,
            user_id: me.into(),
            before_merge: false,
        }));
        w.settle();
        if let Some(language) = start {
            w.event(Event::Screens(ScreensEvent::Start {
                now,
                zone: language["zone"].as_str().unwrap().into(),
                me: Some(me.into()),
                email: None,
                inbox_name: "Inbox".into(),
                language: serde_json::from_value::<Language>(language["language"].clone()).unwrap(),
                week_starts_on: None,
                server: None,
            }));
            w.settle();
        }
        w.notes.clear();
        w
    }

    fn take(&mut self, requests: Vec<Request>) {
        for r in requests {
            match (&r.id, &r.effect) {
                (Some(_), _) => self.open.push(r),
                (None, Effect::Sync(op)) => self.notes.push(op.clone()),
                (None, _) => {}
            }
        }
    }

    fn event(&mut self, e: Event) {
        let requests = self.core.update(e);
        self.take(requests);
    }

    fn settle(&mut self) {
        self.settle_from(false);
    }

    /// Answers what's asked, the first asked first; or, `last_first`, the last asked first.
    fn settle_from(&mut self, last_first: bool) {
        while !self.open.is_empty() {
            let r = if last_first {
                self.open.pop().unwrap()
            } else {
                self.open.remove(0)
            };
            let answer = match &r.effect {
                Effect::Storage(op) => self.store(op),
                Effect::Calendar(CalendarOp::Fetch { url, .. }) => {
                    self.fetched.push(url.clone());
                    self.feeds.get(url).cloned().unwrap_or(Answer::Failed {
                        message: "offline".into(),
                    })
                }
                other => panic!("not a storage request: {other:?}"),
            };
            let requests = self
                .core
                .resolve_at(r.id.unwrap(), self.now, answer)
                .unwrap();
            self.take(requests);
        }
    }

    /// The store: each op in one transaction.
    fn store(&mut self, op: &StorageOp) -> Answer {
        let records = |f: &dyn Fn(&LocalRecord) -> bool| Answer::Records {
            records: self.records.values().filter(|r| f(r)).cloned().collect(),
        };
        match op {
            StorageOp::GetMany { ids } => Answer::Many {
                records: ids.iter().map(|id| self.records.get(id).cloned()).collect(),
            },
            StorageOp::BySpace { space_id } => records(&|r| r.space_id == *space_id),
            StorageOp::All | StorageOp::Tagged { .. } | StorageOp::HabitLogs { .. } => {
                records(&|_| true)
            }
            StorageOp::Versions => Answer::Versions {
                versions: self
                    .records
                    .values()
                    .map(|r| (r.id.clone(), r.rev, r.seq))
                    .collect(),
            },
            StorageOp::ListRecords => {
                records(&|r| r.payload.as_ref().is_some_and(|p| p["type"] == "list"))
            }
            StorageOp::ChildrenOf { parents } => records(&|r| {
                r.payload.as_ref().is_some_and(|p| {
                    p.get("fields")
                        .and_then(|f| f.get("parent"))
                        .and_then(Value::as_str)
                        .is_some_and(|parent| parents.iter().any(|x| x == parent))
                })
            }),
            StorageOp::Dirty => records(&|r| r.dirty && r.payload.is_some()),
            StorageOp::Pending => records(&|r| r.pending.is_some()),
            StorageOp::PutIfUnchanged { rows } => {
                let conflicts: Vec<String> = rows
                    .iter()
                    .filter(|row| {
                        self.records
                            .get(&row.record.id)
                            .map_or((0, 0), |s| (s.rev, s.seq))
                            != (row.base_rev, row.base_seq)
                    })
                    .map(|row| row.record.id.clone())
                    .collect();
                if conflicts.is_empty() {
                    for row in rows {
                        self.records
                            .insert(row.record.id.clone(), row.record.clone());
                    }
                }
                Answer::Put { conflicts }
            }
            StorageOp::RemoveUnchanged { revs } => {
                let mut ids = Vec::new();
                for r in revs {
                    match self.records.get(&r.id) {
                        Some(s) if s.rev != r.rev => ids.push(r.id.clone()),
                        _ => {
                            self.records.remove(&r.id);
                        }
                    }
                }
                Answer::Ids { ids }
            }
            StorageOp::Remove { ids } => {
                for id in ids {
                    self.records.remove(id);
                }
                Answer::Done
            }
            StorageOp::GetMeta { key } => Answer::Meta {
                value: self.meta.get(key).cloned(),
            },
            StorageOp::SetMeta { key, value } => {
                self.meta.insert(key.clone(), value.clone());
                Answer::Done
            }
            StorageOp::SetMetaIf {
                key,
                expected,
                value,
            } => {
                if self.meta.get(key) == expected.as_ref() {
                    self.meta.insert(key.clone(), value.clone());
                    Answer::Put { conflicts: vec![] }
                } else {
                    Answer::Put {
                        conflicts: vec![key.clone()],
                    }
                }
            }
            // No calendar files kept.
            StorageOp::Calendars => Answer::Calendars {
                calendars: Vec::new(),
            },
            StorageOp::PutCalendar { .. }
            | StorageOp::TouchCalendar { .. }
            | StorageOp::RemoveCalendars { .. } => Answer::Done,
            other => panic!("not asked here: {other:?}"),
        }
    }

    /// Runs `e`; the core's notes.
    fn calendar(&mut self, e: CalendarEvent) -> Vec<SyncOp> {
        self.notes.clear();
        self.event(Event::Calendar(e));
        self.settle();
        std::mem::take(&mut self.notes)
    }

    /// Record `id`'s stored fields.
    fn fields(&self, id: &str) -> Value {
        self.records[id].payload.as_ref().unwrap()["fields"].clone()
    }
}

fn record(id: &str, space: &str, kind: &str, fields: &Value) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: space.into(),
        key_id: "k1".into(),
        payload: json!({ "type": kind, "schema": 4, "t": "00000000100aadev1", "fields": fields })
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

/// A world with list `l1`, task `t1` with `fields` (over a plain task's) and the automatic
/// reminder 10 minutes before.
fn world(fields: &Value) -> World {
    let mut task = json!({
        "title": "Dentist", "list": "l1", "order": "a0", "body": "", "deletedAt": null,
    });
    task.as_object_mut()
        .unwrap()
        .extend(fields.as_object().unwrap().clone());
    let records = [
        record(
            "l1",
            "l1",
            "list",
            &json!({ "name": "Home", "order": "a0" }),
        ),
        record("t1", "l1", "item", &task),
    ];
    let start =
        json!({ "zone": "Europe/Berlin", "language": { "language": "en", "dayFirst": true } });
    World::new("u1", NOON, &records, &json!(10), Some(&start))
}

/// A move of `t1` to 2026-12-18 at `minute`.
fn moved(id: &str, minute: Option<i64>) -> CalendarEvent {
    CalendarEvent::Move {
        now: NOON,
        id: id.into(),
        date: "2026-12-18".into(),
        minute,
        keep: false,
        exact: false,
    }
}

/// What the call wrote: its Done (without an error) first, then a push soon when it wrote.
fn wrote(notes: &[SyncOp]) -> Vec<String> {
    let ids = match notes.first() {
        Some(SyncOp::Done {
            call: Call::Batch { ids, .. },
            error: None,
        }) => ids.clone(),
        other => panic!("no clean Done first: {other:?}"),
    };
    if ids.is_empty() {
        assert_eq!(notes.len(), 1, "a push without a write: {notes:?}");
    } else {
        assert!(
            matches!(notes.get(1), Some(SyncOp::PushSoon)),
            "no push after the write: {notes:?}"
        );
    }
    ids
}

#[test]
fn a_move_snaps_the_start_to_the_quarter_hour() {
    let mut w = world(&json!({
        "start": { "date": "2026-12-17", "time": "10:00" }, "someday": true,
    }));
    assert_eq!(
        wrote(&w.calendar(moved("t1", Some(548)))),
        vec!["t1".to_owned()]
    );
    let f = w.fields("t1");
    assert_eq!(f["start"]["date"], "2026-12-18");
    assert_eq!(f["start"]["time"], "09:15");
    assert_eq!(f["someday"], false);
    // It had a time already: no automatic reminder (`withDefaultReminder`).
    assert!(
        f.get("reminders")
            .is_none_or(|r| r.as_array().is_none_or(Vec::is_empty)),
        "{f}"
    );
}

#[test]
fn a_task_moved_onto_the_hours_gets_the_automatic_reminder() {
    let mut w = world(&json!({ "start": { "date": "2026-12-17", "time": null } }));
    assert_eq!(
        wrote(&w.calendar(moved("t1", Some(548)))),
        vec!["t1".to_owned()]
    );
    let f = w.fields("t1");
    assert_eq!(f["start"]["time"], "09:15");
    assert_eq!(f["reminders"], json!([10]));
}

#[test]
fn a_resize_to_the_same_length_writes_nothing() {
    let mut w = world(&json!({
        "start": { "date": "2026-12-17", "time": "10:00" }, "duration": 30,
    }));
    let before = w.fields("t1");
    let resize = CalendarEvent::Resize {
        now: NOON,
        id: "t1".into(),
        end: 10 * 60 + 28,
    };
    assert!(wrote(&w.calendar(resize)).is_empty());
    assert_eq!(w.fields("t1"), before);
}

#[test]
fn a_task_that_isnt_there_writes_nothing() {
    let mut w = world(&json!({ "deletedAt": "00000000200aadev1" }));
    let before = w.fields("t1");
    assert!(wrote(&w.calendar(moved("t1", Some(600)))).is_empty());
    assert_eq!(w.fields("t1"), before);
    assert!(wrote(&w.calendar(moved("nope", Some(600)))).is_empty());
}

fn changes(show: &[&str], hide: &[&str]) -> CalendarEvent {
    let v = |k: &[&str]| k.iter().map(|k| (*k).to_owned()).collect();
    CalendarEvent::Layers {
        now: NOON,
        changes: Changes {
            show: v(show),
            hide: v(hide),
        },
    }
}

// @feature:calendar.layers
#[test]
fn layers_go_to_the_settings_and_a_calendar_to_its_own_hidden() {
    let mut records = vec![record(
        "cal",
        "u1",
        "calendar",
        &json!({ "name": "Home", "color": "green", "order": "a0", "hidden": false }),
    )];
    records.extend([record(
        "l1",
        "l1",
        "list",
        &json!({ "name": "Home", "order": "a0" }),
    )]);
    let start =
        json!({ "zone": "Europe/Berlin", "language": { "language": "en", "dayFirst": true } });
    let mut w = World::new("u1", NOON, &records, &json!(10), Some(&start));
    let settings = w
        .records
        .values()
        .find(|r| r.payload.as_ref().is_some_and(|p| p["type"] == "settings"))
        .unwrap()
        .id
        .clone();

    let ids = wrote(&w.calendar(changes(
        &["deadlines"],
        &["list:l1", "habit:h", "calendar:cal"],
    )));
    assert_eq!(ids, [settings.clone(), "cal".to_owned()]);
    assert_eq!(
        w.fields(&settings)["calendarHidden"],
        json!(["list:l1", "habit:h"])
    );
    assert_eq!(w.fields("cal")["hidden"], json!(true));
    // The automatic reminder stays.
    assert_eq!(w.fields(&settings)["defaultReminder"], json!(10));

    // Shown again: out of the list, in its place; the rest keep theirs.
    let ids = wrote(&w.calendar(changes(&["list:l1", "calendar:cal"], &["habit:h"])));
    assert_eq!(w.fields(&settings)["calendarHidden"], json!(["habit:h"]));
    assert_eq!(w.fields("cal")["hidden"], json!(false));
    assert!(ids.contains(&settings));

    // Nothing to change: the settings aren't written.
    let ids = wrote(&w.calendar(changes(&["deadlines"], &["habit:h"])));
    assert!(!ids.contains(&settings), "{ids:?}");

    // Show all leaves a shown calendar as it is, and one that isn't there unwritten.
    let before = w.fields("cal");
    let ids = wrote(&w.calendar(changes(&["calendar:cal", "calendar:gone"], &[])));
    assert!(ids.is_empty(), "{ids:?}");
    assert_eq!(w.fields("cal"), before);
    assert!(!w.records.contains_key("gone"));
}

/// A world with calendar `cal` ("Home", green, at order `a0`) and Settings › Calendars shown.
fn calendars_world() -> World {
    let records = [record(
        "cal",
        "u1",
        "calendar",
        &json!({ "name": "Home", "color": "green", "order": "a0", "hidden": false, "inToday": true,
                 "source": { "kind": "ics", "url": "https://cal.example/home.ics" },
                 "notify": "off", "viaServer": true, "deletedAt": null }),
    )];
    let start =
        json!({ "zone": "Europe/Berlin", "language": { "language": "en", "dayFirst": true } });
    let mut w = World::new("u1", NOON, &records, &json!(10), Some(&start));
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Calendars,
    }));
    w.settle();
    w.notes.clear();
    // (`cal` itself was fetched: offline here.)
    w.fetched.clear();
    w
}

impl World {
    fn settings(&self) -> CalendarsScreen {
        match self.core.screen(&ScreenKey::Calendars) {
            Some(Screen::Calendars(c)) => (**c).clone(),
            other => panic!("{other:?}"),
        }
    }

    /// Sends a screens event and answers what follows; the core's notes.
    fn screens(&mut self, e: ScreensEvent) -> Vec<SyncOp> {
        self.notes.clear();
        self.event(Event::Screens(e));
        self.settle();
        std::mem::take(&mut self.notes)
    }

    /// The calendar records there are, not removed: (id, fields).
    fn calendars(&self) -> Vec<(String, Value)> {
        self.records
            .values()
            .filter_map(|r| {
                let p = r.payload.as_ref()?;
                (p["type"] == "calendar" && p["fields"]["deletedAt"].is_null())
                    .then(|| (r.id.clone(), p["fields"].clone()))
            })
            .collect()
    }
}

const FEED: &str = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME: Work \r\nBEGIN:VEVENT\r\nUID:a\r\nSUMMARY:Standup\r\nDTSTART:20261216T090000Z\r\nDTEND:20261216T091500Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

fn fetched(body: &str) -> Answer {
    Answer::Fetched {
        status: 200,
        etag: None,
        last_modified: None,
        body: body.as_bytes().to_vec(),
    }
}

fn add(url: &str, name: &str) -> ScreensEvent {
    ScreensEvent::TryCalendar {
        url: url.into(),
        then: Then::Add {
            name: name.into(),
            color: "teal".into(),
        },
    }
}

// @feature:calendars.add-ics
#[test]
fn a_link_that_works_is_added_after_the_check() {
    let mut w = calendars_world();
    assert_eq!(w.settings().fresh_color, "red");
    let url = "https://cal.example/work.ics";
    w.feeds.insert(url.into(), fetched(FEED));
    // webcal:// is https://, and the feed's name (trimmed) when none is typed.
    let notes = w.screens(add("  webcal://cal.example/work.ics ", ""));
    assert_eq!(
        w.fetched.first().map(String::as_str),
        Some(url),
        "{:?}",
        w.fetched
    );
    let ids = wrote(&notes);
    let [(id, f)] = &w
        .calendars()
        .into_iter()
        .filter(|(id, _)| id != "cal")
        .collect::<Vec<_>>()[..]
    else {
        panic!("{:?}", w.calendars())
    };
    assert_eq!(ids, std::slice::from_ref(id));
    assert_eq!(f["name"], "Work");
    assert_eq!(f["color"], "teal");
    assert_eq!(f["source"], json!({ "kind": "ics", "url": url }));
    // This app fetches it itself; after the last one; createCalendar's defaults (those of
    // FIELD_DEFAULTS left out, as `fresh` leaves them).
    assert_eq!(f["viaServer"], false);
    assert!(f["order"].as_str().unwrap() > "a0", "{f}");
    assert_eq!(
        (
            &f["hidden"],
            &f["inToday"],
            &f["notify"],
            &f["notifyAllDay"]
        ),
        (&Value::Null, &json!(true), &Value::Null, &json!(true))
    );
    let s = w.settings();
    assert_eq!(
        s.check,
        Some(CalendarCheck {
            id: None,
            checking: false,
            error: None,
            done: true
        })
    );
    assert_eq!(s.calendars.len(), 2);
    assert_eq!(s.calendars[1].short_url, "cal.example/work.ics");
    // The form closes: the check is forgotten.
    w.screens(ScreensEvent::ForgetCalendarCheck);
    assert_eq!(w.settings().check, None);

    // A name typed wins; without the feed's, the link's host.
    let url = "https://user:pw@other.example/a/b/c.ics";
    w.feeds
        .insert(url.into(), fetched("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n"));
    w.screens(add(url, "  "));
    assert!(
        w.calendars()
            .iter()
            .any(|(_, f)| f["name"] == "other.example")
    );
    let s = w.settings();
    let other = s
        .calendars
        .iter()
        .find(|c| c.name == "other.example")
        .unwrap();
    // The link short, without the password.
    assert_eq!(other.short_url, "other.example/\u{2026}/c.ics");
}

// @feature:calendars.add-ics
#[test]
fn a_link_that_fails_says_why_and_adds_nothing() {
    let mut w = calendars_world();
    let check = |error: &str| {
        Some(CalendarCheck {
            id: None,
            checking: false,
            error: Some(error.into()),
            done: false,
        })
    };
    // Not a link: not fetched.
    assert!(wrote_nothing(
        &w.screens(add("ftp://cal.example/x.ics", ""))
    ));
    assert!(w.fetched.is_empty());
    assert_eq!(w.settings().check, check("invalid_url"));
    // Offline.
    w.screens(add("https://cal.example/a.ics", "A"));
    assert_eq!(w.settings().check, check("offline"));
    // The host refused.
    w.feeds.insert(
        "https://cal.example/b.ics".into(),
        Answer::FetchFailed {
            error: "upstream".into(),
            upstream_status: Some(404),
        },
    );
    w.screens(add("https://cal.example/b.ics", "B"));
    assert_eq!(w.settings().check, check("upstream:404"));
    // Not a calendar.
    w.feeds
        .insert("https://cal.example/c.ics".into(), fetched("<html></html>"));
    w.screens(add("https://cal.example/c.ics", "C"));
    assert_eq!(w.settings().check, check("not_calendar"));
    // The shell failed some other way (the web rethrows): the generic code.
    w.feeds.insert(
        "https://cal.example/d.ics".into(),
        Answer::Failed {
            message: "calendar: IOException".into(),
        },
    );
    w.screens(add("https://cal.example/d.ics", "D"));
    assert_eq!(w.settings().check, check("other"));
    assert_eq!(w.calendars().len(), 1);
}

// @feature:calendars.add-ics
#[test]
fn of_two_tries_in_flight_only_the_newer_one_writes() {
    for last_first in [false, true] {
        let mut w = calendars_world();
        for url in ["https://cal.example/a.ics", "https://cal.example/b.ics"] {
            w.feeds.insert(url.into(), fetched(FEED));
        }
        w.event(Event::Screens(add("https://cal.example/a.ics", "A")));
        w.event(Event::Screens(add("https://cal.example/b.ics", "B")));
        w.settle_from(last_first);
        let mut names: Vec<_> = w
            .calendars()
            .into_iter()
            .map(|(_, f)| f["name"].clone())
            .collect();
        names.sort_by_key(ToString::to_string);
        assert_eq!(
            names,
            [json!("B"), json!("Home")],
            "last first: {last_first}"
        );
        assert!(w.settings().check.unwrap().done);
    }
}

// @feature:calendars.add-ics
#[test]
fn a_check_while_it_fetches_and_an_answer_after_the_form_closed() {
    let mut w = calendars_world();
    let url = "https://cal.example/work.ics";
    w.feeds.insert(url.into(), fetched(FEED));
    w.event(Event::Screens(add(url, "Work")));
    assert_eq!(
        w.settings().check,
        Some(CalendarCheck {
            id: None,
            checking: true,
            error: None,
            done: false
        })
    );
    // Closed before the answer: nothing is added.
    w.event(Event::Screens(ScreensEvent::ForgetCalendarCheck));
    w.settle();
    assert_eq!(w.calendars().len(), 1);
    assert_eq!(w.settings().check, None);
}

// @feature:calendars.manage
#[test]
fn a_new_link_is_checked_then_saved_and_the_same_one_is_done() {
    let mut w = calendars_world();
    let link = |url: &str| ScreensEvent::TryCalendar {
        url: url.into(),
        then: Then::Link { id: "cal".into() },
    };
    // The same link: nothing fetched or written.
    let notes = w.screens(link("https://cal.example/home.ics"));
    assert!(notes.is_empty() && w.fetched.is_empty(), "{notes:?}");
    assert!(w.settings().check.unwrap().done);
    let url = "https://cal.example/new.ics";
    w.feeds.insert(url.into(), fetched(FEED));
    assert_eq!(wrote(&w.screens(link(url))), ["cal"]);
    let f = w.fields("cal");
    assert_eq!(f["source"]["url"], url);
    assert_eq!(f["viaServer"], false);
    // Its own name stays.
    assert_eq!(f["name"], "Home");
    assert_eq!(w.settings().check.unwrap().id.as_deref(), Some("cal"));
}

// @feature:calendars.manage
#[test]
fn a_calendar_s_settings_change_and_it_is_removed_and_put_back() {
    let mut w = calendars_world();
    let update = |changes: Value| CalendarEvent::Update {
        now: NOON,
        id: "cal".into(),
        changes: serde_json::from_value(changes).unwrap(),
    };
    let ids = wrote(&w.calendar(update(json!({
        "name": "  Family ", "color": "hue:200", "inToday": false, "notify": "30", "notifyAllDay": false,
    }))));
    assert_eq!(ids, ["cal"]);
    let f = w.fields("cal");
    assert_eq!(
        (
            &f["name"],
            &f["color"],
            &f["inToday"],
            &f["notify"],
            &f["notifyAllDay"]
        ),
        (
            &json!("Family"),
            &json!("hue:200"),
            &json!(false),
            &json!("30"),
            &json!(false)
        )
    );
    let s = w.settings();
    assert_eq!(
        (s.calendars[0].notify.as_str(), s.calendars[0].in_today),
        ("30", false)
    );
    // An empty name, or a notify the app doesn't know, writes nothing.
    assert!(wrote(&w.calendar(update(json!({ "name": " ", "notify": "7" })))).is_empty());
    assert_eq!(w.fields("cal")["name"], "Family");
    // The name it already has: not written (the web's `next !== c.name`).
    assert!(wrote(&w.calendar(update(json!({ "name": "Family " })))).is_empty());

    assert_eq!(
        wrote(&w.calendar(CalendarEvent::Remove {
            now: NOON,
            id: "cal".into()
        })),
        ["cal"]
    );
    assert_eq!(w.fields("cal")["deletedAt"], "2026-12-16T11:00:00.000Z");
    assert!(w.settings().calendars.is_empty());
    assert_eq!(
        wrote(&w.calendar(CalendarEvent::Restore {
            now: NOON,
            id: "cal".into()
        })),
        ["cal"]
    );
    assert!(w.fields("cal")["deletedAt"].is_null());
    assert_eq!(w.settings().calendars[0].name, "Family");
    // A clock out of `Date`'s range still removes it (its Undo toast is already up).
    assert_eq!(
        wrote(&w.calendar(CalendarEvent::Remove {
            now: i64::MAX,
            id: "cal".into()
        })),
        ["cal"]
    );
    assert_eq!(w.fields("cal")["deletedAt"], "+275760-09-13T00:00:00.000Z");
    w.calendar(CalendarEvent::Restore {
        now: NOON,
        id: "cal".into(),
    });
    // One that isn't there: nothing.
    assert!(
        wrote(&w.calendar(CalendarEvent::Remove {
            now: NOON,
            id: "gone".into()
        }))
        .is_empty()
    );
}

#[test]
fn the_json_shapes_settings_sends() {
    let e: Event = serde_json::from_value(json!({
        "feature": "screens", "event": "tryCalendar", "url": "webcal://x",
        "then": "add", "name": "", "color": "red",
    }))
    .unwrap();
    let then = Then::Add {
        name: String::new(),
        color: "red".into(),
    };
    let url = "webcal://x".into();
    assert_eq!(e, Event::Screens(ScreensEvent::TryCalendar { url, then }));
    let e: Event = serde_json::from_value(json!({
        "feature": "screens", "event": "tryCalendar", "url": "https://x", "then": "link", "id": "c",
    }))
    .unwrap();
    assert!(matches!(
        e,
        Event::Screens(ScreensEvent::TryCalendar {
            then: Then::Link { .. },
            ..
        })
    ));
    let e: Event = serde_json::from_value(json!({
        "feature": "calendar", "event": "update", "now": 1, "id": "c", "changes": { "inToday": true },
    }))
    .unwrap();
    assert!(matches!(e, Event::Calendar(CalendarEvent::Update { .. })));
    for event in ["remove", "restore"] {
        let e: Event = serde_json::from_value(
            json!({ "feature": "calendar", "event": event, "now": 1, "id": "c" }),
        )
        .unwrap();
        assert!(matches!(e, Event::Calendar(_)));
    }
    let e: Event =
        serde_json::from_value(json!({ "feature": "screens", "event": "forgetCalendarCheck" }))
            .unwrap();
    assert_eq!(e, Event::Screens(ScreensEvent::ForgetCalendarCheck));
}

/// A Done that wrote nothing, or no notes at all.
fn wrote_nothing(notes: &[SyncOp]) -> bool {
    notes.is_empty() || wrote(notes).is_empty()
}

// @feature:calendar.events
#[test]
fn an_event_becomes_a_task_at_the_end_of_the_inbox() {
    let feed = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:a\r\nSUMMARY:Standup\r\nLOCATION:Room 4\r\nDESCRIPTION:<p>See <a href=\"https://docs.example/plan\">the plan</a></p>\r\nDTSTART:20261216T090000Z\r\nDTEND:20261216T091500Z\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:b\r\nDTSTART;VALUE=DATE:20261218\r\nDTEND;VALUE=DATE:20261219\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
    let records = [
        record(
            "cal",
            "u1",
            "calendar",
            &json!({ "name": "Home", "color": "green", "order": "a0", "hidden": false, "inToday": true,
                     "source": { "kind": "ics", "url": "https://cal.example/home.ics" },
                     "notify": "off", "viaServer": true, "deletedAt": null }),
        ),
        record(
            "u1",
            "u1",
            "list",
            &json!({ "name": "Inbox", "inbox": true, "order": "a0" }),
        ),
        record(
            "old",
            "u1",
            "item",
            &json!({ "title": "Old", "list": "u1", "order": "a5", "body": "", "deletedAt": null }),
        ),
    ];
    let start =
        json!({ "zone": "Europe/Berlin", "language": { "language": "en", "dayFirst": true } });
    let mut w = World::new("u1", NOON, &records, &json!(10), Some(&start));
    w.feeds
        .insert("https://cal.example/home.ics".into(), fetched(feed));
    w.screens(ScreensEvent::RefreshCalendars {
        id: Some("cal".into()),
    });
    let make = |key: &str| CalendarEvent::MakeTask {
        now: NOON,
        key: key.into(),
        untitled: "Untitled".into(),
    };
    // At its time in Berlin, its 15 minutes, its place and what it says with its link.
    let notes = w.calendar(make("cal/a"));
    let ids = wrote(&notes);
    let [id] = &ids[..] else { panic!("{ids:?}") };
    // Its toast says so, with an Undo, and its Show opens the new task.
    let Some(SyncOp::Done {
        call: Call::Batch {
            undo: Some(undo), ..
        },
        ..
    }) = notes.first()
    else {
        panic!("no Undo: {notes:?}")
    };
    assert_eq!(
        serde_json::to_value(&undo.toast).unwrap(),
        json!({ "kind": "taskMade", "task": id })
    );
    let undo = undo.undo;
    let f = w.fields(id);
    assert_eq!(f["title"], "Standup");
    assert_eq!(w.records[id].space_id, "u1");
    assert_eq!(f["start"], json!({ "date": "2026-12-16", "time": "10:00" }));
    assert_eq!(f["duration"], 15);
    assert_eq!(
        f["body"],
        "Room 4\n\nSee [the plan](https://docs.example/plan)"
    );
    assert!(f["order"].as_str().unwrap() > "a5", "{f}");
    // All day: its day, no time or length; untitled in the shell's word.
    let ids = wrote(&w.calendar(make("cal/b")));
    let f = w.fields(&ids[0]);
    assert_eq!(
        (&f["title"], &f["start"], &f["duration"]),
        (
            &json!("Untitled"),
            &json!({ "date": "2026-12-18", "time": null }),
            &Value::Null
        )
    );
    // An event that isn't there writes nothing.
    assert!(w.calendar(make("cal/zzz")).is_empty());
    // The Undo takes the first one out again.
    w.notes.clear();
    w.event(Event::Batch(
        serde_json::from_value(
            json!({ "feature": "batch", "event": "undo", "now": NOON, "undo": undo }),
        )
        .unwrap(),
    ));
    w.settle();
    assert!(!w.records.contains_key(id.as_str()), "still there");
}
