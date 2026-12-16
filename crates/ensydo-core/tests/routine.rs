//! Checking a routine in (`features::routine`): each tap runs on a fresh core whose engine and
//! screens a [`World`] answers like a store; what's written is the user's habitLog day, as the
//! web's `setHabitDay` writes it, and what the shell is told is how it ended (its toast and Undo,
//! or what it asks first). The changes themselves are checked against the web in
//! `routine_taps.rs`.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::reminder::Event as ReminderEvent;
use ensydo_core::features::routine::{Ask, Event as RoutineEvent, Outcome, Set, Tap, ToastKind};
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::screens::routine_month::{Hint, MonthTap, Of};
use ensydo_core::screens::routine_taps::Change;
use ensydo_core::screens::{Event as ScreensEvent, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, StorageOp, SyncOp};
use ensydo_kernel::keys::{derive_id_key, record_ids};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};
use zeroize::Zeroizing;

const MASTER: [u8; 32] = [0x5c; 32];
const SEED: [u8; 32] = [0xa5; 32];
const ME: &str = "me";
/// 2026-10-29 12:00 UTC, a Thursday.
const NOW: i64 = 1_793_275_200_000;
const TODAY: &str = "2026-10-29";

/// The shell: a store answering every storage request at once, and the notifications.
struct World {
    core: Core,
    records: BTreeMap<String, LocalRecord>,
    meta: BTreeMap<String, String>,
    open: Vec<Request>,
    notes: Vec<SyncOp>,
}

impl World {
    /// A core over these habits (fields), the engine open as the user and the screens started.
    fn new(habits: &[(&str, Value)]) -> Self {
        let records = habits
            .iter()
            .map(|(id, fields)| {
                let r = LocalRecord {
                    id: (*id).into(),
                    space_id: ME.into(),
                    key_id: "master".into(),
                    payload: json!({
                        "type": "habit", "schema": 4, "t": "00000000100aadev1", "fields": fields,
                    })
                    .as_object()
                    .cloned(),
                    seq: 1,
                    dirty: false,
                    rev: 1,
                    synced: None,
                    pending: None,
                };
                (r.id.clone(), r)
            })
            .collect();
        let mut w = Self {
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new(SEED),
                master_key: Some(Zeroizing::new(MASTER)),
            }),
            records,
            meta: BTreeMap::from([
                ("keyedIds".into(), "2".into()),
                ("payloadSchema".into(), "4".into()),
                ("localFormat".into(), "1".into()),
            ]),
            open: Vec::new(),
            notes: Vec::new(),
        };
        w.event(Event::Sync(SyncEvent::Open {
            now: NOW,
            user_id: ME.into(),
            before_merge: false,
        }));
        w.settle();
        w.event(Event::Screens(ScreensEvent::Start {
            now: NOW,
            zone: "UTC".into(),
            me: Some(ME.into()),
            email: None,
            inbox_name: "Inbox".into(),
            language: Language::default(),
            week_starts_on: None,
            server: None,
        }));
        w.settle();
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
        while !self.open.is_empty() {
            let r = self.open.remove(0);
            let answer = match &r.effect {
                Effect::Storage(op) => self.store(op),
                other => panic!("not a storage request: {other:?}"),
            };
            let requests = self.core.resolve_at(r.id.unwrap(), NOW, answer).unwrap();
            self.take(requests);
        }
    }

    fn store(&mut self, op: &StorageOp) -> Answer {
        let records = |f: &dyn Fn(&LocalRecord) -> bool| Answer::Records {
            records: self.records.values().filter(|r| f(r)).cloned().collect(),
        };
        match op {
            StorageOp::GetMany { ids } => Answer::Many {
                records: ids.iter().map(|id| self.records.get(id).cloned()).collect(),
            },
            StorageOp::BySpace { space_id } => records(&|r| r.space_id == *space_id),
            StorageOp::All => records(&|_| true),
            StorageOp::ListRecords => {
                records(&|r| r.payload.as_ref().is_some_and(|p| p["type"] == "list"))
            }
            StorageOp::ChildrenOf { .. } => Answer::Records { records: vec![] },
            StorageOp::Dirty => records(&|r| r.dirty && r.payload.is_some()),
            StorageOp::Pending => records(&|r| r.pending.is_some()),
            StorageOp::PutIfUnchanged { rows } => {
                for row in rows {
                    self.records
                        .insert(row.record.id.clone(), row.record.clone());
                }
                Answer::Put { conflicts: vec![] }
            }
            StorageOp::GetMeta { key } => Answer::Meta {
                value: self.meta.get(key).cloned(),
            },
            StorageOp::SetMeta { key, value } => {
                self.meta.insert(key.clone(), value.clone());
                Answer::Done
            }
            StorageOp::SetMetaIf { key, value, .. } => {
                self.meta.insert(key.clone(), value.clone());
                Answer::Put { conflicts: vec![] }
            }
            other => panic!("not asked here: {other:?}"),
        }
    }

    fn event_tap(&mut self, id: &str, date: &str, tap: Tap) {
        self.event(Event::Routine(RoutineEvent::Checkin {
            id: id.into(),
            date: date.into(),
            now: NOW,
            tap,
        }));
    }

    /// Taps `id` on `date`; how each check-in the core finished ended.
    fn tap(&mut self, id: &str, date: &str, tap: Tap) -> Vec<Outcome> {
        self.notes.clear();
        self.event_tap(id, date, tap);
        self.settle();
        self.outcomes()
    }

    fn outcomes(&mut self) -> Vec<Outcome> {
        std::mem::take(&mut self.notes)
            .into_iter()
            .filter_map(|n| match n {
                SyncOp::Done {
                    call: Call::Checkin { outcome, .. },
                    error,
                } => {
                    assert_eq!(error, None);
                    outcome
                }
                _ => None,
            })
            .collect()
    }

    /// The user's day of habit `id` as the log holds it (its fields), if written.
    fn logged(&self, id: &str, date: &str) -> Option<Value> {
        let key = derive_id_key(&MASTER).unwrap();
        let log = record_ids::habit_log(key.as_slice(), id, ME, 2026).unwrap();
        let fields = &self.records.get(&log)?.payload.as_ref()?["fields"];
        Some(fields["days"][date]["fields"].clone())
    }
}

fn plain() -> Value {
    json!({ "name": "Read", "goal": { "per": "day", "count": 1 }, "startDate": "2026-09-01" })
}

fn avoid() -> Value {
    json!({ "name": "Snacks", "goal": { "per": "day", "count": 1 }, "kind": "avoid",
            "often": { "type": "limit", "max": 2, "per": "day" }, "startDate": "2026-09-01" })
}

fn pages() -> Value {
    json!({ "name": "Pages", "goal": { "per": "day", "count": 1 },
            "amount": { "target": 20, "unit": "pages", "step": 5 }, "startDate": "2026-09-01" })
}

fn written() -> Outcome {
    Outcome::Written { toast: None }
}

#[test]
fn the_ring_checks_a_day_in_and_a_second_tap_out() {
    let mut w = World::new(&[("h", plain())]);
    assert_eq!(w.tap("h", TODAY, Tap::Ring), [written()]);
    assert_eq!(
        w.logged("h", TODAY).unwrap(),
        json!({ "count": 1, "skipped": false })
    );
    assert_eq!(w.tap("h", TODAY, Tap::Ring), [written()]);
    assert_eq!(w.logged("h", TODAY).unwrap()["count"], json!(0));
}

#[test]
fn taps_in_a_row_each_see_the_one_before() {
    let mut w = World::new(&[("p", pages())]);
    // Three taps before any is answered: 5, 10, 15 pages, in order.
    for _ in 0..3 {
        w.event_tap("p", TODAY, Tap::Ring);
    }
    w.settle();
    assert_eq!(w.outcomes(), [written(), written(), written()]);
    assert_eq!(w.logged("p", TODAY).unwrap()["count"], json!(15));
}

#[test]
fn a_reminders_done_waits_its_turn_behind_the_taps() {
    let mut w = World::new(&[("p", pages())]);
    // A tap and the notification's Done before either is answered: both count, 5 pages each.
    w.event_tap("p", TODAY, Tap::Ring);
    w.event(Event::Reminder(ReminderEvent::Done {
        now: NOW,
        id: "p".into(),
        occ: TODAY.into(),
    }));
    w.settle();
    assert_eq!(w.logged("p", TODAY).unwrap()["count"].as_f64(), Some(10.0));
}

#[test]
fn the_screens_show_the_day_as_written() {
    let mut w = World::new(&[("p", pages())]);
    let key = ScreenKey::RoutineDay {
        id: "p".into(),
        date: TODAY.into(),
    };
    w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    w.settle();
    w.tap("p", TODAY, Tap::By { by: 10.0 });
    let Some(Screen::RoutineDay(day)) = w.core.screen(&key) else {
        panic!("no day");
    };
    assert_eq!((day.amount, day.need, day.step), (10.0, 20.0, 5.0));
    assert_eq!(day.steps, [5.0, 10.0, 20.0]);
    assert_eq!(day.unit, "pages");
}

#[test]
fn the_add_sheet_sets_moves_and_skips_the_day() {
    let mut w = World::new(&[("p", pages())]);
    w.tap("p", TODAY, Tap::Set { count: 12.4 });
    assert_eq!(w.logged("p", TODAY).unwrap()["count"], json!(12));
    w.tap("p", TODAY, Tap::By { by: -15.0 });
    assert_eq!(w.logged("p", TODAY).unwrap()["count"], json!(0));
    w.tap("p", TODAY, Tap::All);
    assert_eq!(w.logged("p", TODAY).unwrap()["count"], json!(20));
    w.tap("p", TODAY, Tap::Less);
    assert_eq!(w.logged("p", TODAY).unwrap()["count"], json!(15));
    w.tap("p", TODAY, Tap::Skip);
    assert_eq!(
        w.logged("p", TODAY).unwrap(),
        json!({ "count": 15, "skipped": true })
    );
    w.tap("p", TODAY, Tap::SkipDay);
    assert_eq!(
        w.logged("p", TODAY).unwrap(),
        json!({ "count": 0, "skipped": false })
    );
}

#[test]
fn avoid_asks_before_a_slip_and_its_toast_undoes_it() {
    let mut w = World::new(&[("a", avoid())]);
    assert_eq!(
        w.tap("a", TODAY, Tap::Ring),
        [Outcome::Asked { ask: Ask::Slip }]
    );
    assert_eq!(w.logged("a", TODAY), None);
    assert_eq!(
        w.tap("a", TODAY, Tap::TableDay),
        [Outcome::Asked { ask: Ask::Add }]
    );
    let [Outcome::Written { toast: Some(toast) }] = &w.tap("a", TODAY, Tap::Slip)[..] else {
        panic!("no toast");
    };
    assert_eq!(toast.kind, ToastKind::SlipLogged);
    assert_eq!(w.logged("a", TODAY).unwrap()["count"], json!(1));
    let undo = toast.undo.clone();
    assert_eq!(
        undo,
        Change {
            count: 0.0,
            skipped: false,
            for_user: None
        }
    );
    w.tap("a", TODAY, Tap::Undo { change: undo });
    assert_eq!(w.logged("a", TODAY).unwrap()["count"], json!(0));
}

#[test]
fn a_tables_plain_day_cycles_done_skipped_nothing() {
    let mut w = World::new(&[("h", plain())]);
    let day = "2026-10-27";
    w.tap("h", day, Tap::TableDay);
    assert_eq!(
        w.logged("h", day).unwrap(),
        json!({ "count": 1, "skipped": false })
    );
    w.tap("h", day, Tap::TableDay);
    assert_eq!(
        w.logged("h", day).unwrap(),
        json!({ "count": 0, "skipped": true })
    );
    w.tap("h", day, Tap::TableDay);
    assert_eq!(
        w.logged("h", day).unwrap(),
        json!({ "count": 0, "skipped": false })
    );
}

#[test]
fn a_month_day_cycles_a_plain_day_and_opens_a_counts_add_sheet() {
    let mut w = World::new(&[("h", plain()), ("p", pages())]);
    let day = "2026-10-27";
    assert_eq!(w.tap("h", day, Tap::Day), [written()]);
    assert_eq!(
        w.logged("h", day).unwrap(),
        json!({ "count": 1, "skipped": false })
    );
    w.tap("h", day, Tap::Day);
    assert_eq!(
        w.logged("h", day).unwrap(),
        json!({ "count": 0, "skipped": true })
    );
    assert_eq!(
        w.tap("p", day, Tap::Day),
        [Outcome::Asked { ask: Ask::Add }]
    );
    assert_eq!(w.logged("p", day), None);
}

#[test]
fn the_month_shows_each_day_and_what_its_tap_does() {
    let mut w = World::new(&[("h", plain()), ("p", pages())]);
    w.tap("h", "2026-10-27", Tap::Day);
    w.tap("p", "2026-10-28", Tap::By { by: 10.0 });
    let key = |id: &str, month: Option<&str>| ScreenKey::RoutineMonth {
        id: id.into(),
        month: month.map(Into::into),
    };
    for k in [key("h", None), key("p", None), key("h", Some("2026-09"))] {
        w.event(Event::Screens(ScreensEvent::Show { key: k }));
    }
    w.settle();
    let Some(Screen::RoutineMonth(m)) = w.core.screen(&key("h", None)) else {
        panic!("no month");
    };
    assert_eq!(m.month, "2026-10");
    assert!(m.this_year && m.nav);
    assert_eq!((m.prev.as_str(), m.next.as_deref()), ("2026-09", None));
    // Weeks start on Monday; October 2026 starts on a Thursday.
    assert_eq!(m.weekdays, [1, 2, 3, 4, 5, 6, 0]);
    assert_eq!(m.pad, 3);
    assert_eq!(m.days.len(), 31);
    let d = |n: usize| &m.days[n - 1];
    assert_eq!((d(27).state.as_str(), d(27).on_fill), ("done", true));
    assert_eq!(d(27).tap, Some(MonthTap::Cycle));
    assert!(d(29).today && !d(29).ahead);
    assert_eq!((d(29).days, d(28).days, d(30).days), (0, -1, 1));
    assert!(d(30).ahead && d(30).tap.is_none());
    assert_eq!(m.hint, Some(Hint::Plain));
    let Some(Screen::RoutineMonth(p)) = w.core.screen(&key("p", None)) else {
        panic!("no month");
    };
    assert_eq!(p.days[0].tap, Some(MonthTap::Edit));
    assert_eq!(p.days[0].of, None);
    let half = &p.days[27];
    assert_eq!((half.state.as_str(), half.pie), ("partial", Some(180)));
    assert_eq!(
        half.of,
        Some(Of {
            amount: 10.0,
            need: 20.0
        })
    );
    assert_eq!(p.hint, Some(Hint::Count));
    let Some(Screen::RoutineMonth(sep)) = w.core.screen(&key("h", Some("2026-09"))) else {
        panic!("no month");
    };
    assert_eq!(sep.next.as_deref(), Some("2026-10"));
    assert_eq!((sep.days.len(), sep.pad), (30, 1));
}

#[test]
fn a_credit_changes_only_whom_its_for() {
    let mut w = World::new(&[("h", plain())]);
    w.tap("h", TODAY, Tap::Ring);
    w.tap(
        "h",
        TODAY,
        Tap::Credit {
            member: Some("sam".into()),
        },
    );
    assert_eq!(
        w.logged("h", TODAY).unwrap(),
        json!({ "count": 1, "skipped": false, "for": "sam" })
    );
    // The user's own id is their own: `null`.
    w.tap(
        "h",
        TODAY,
        Tap::Credit {
            member: Some(ME.into()),
        },
    );
    assert_eq!(w.logged("h", TODAY).unwrap()["for"], Value::Null);
}

#[test]
fn a_routine_that_isnt_there_fails_with_the_reason() {
    let mut w = World::new(&[]);
    w.event_tap("gone", TODAY, Tap::Ring);
    w.settle();
    let errors: Vec<_> = std::mem::take(&mut w.notes)
        .into_iter()
        .filter_map(|n| match n {
            SyncOp::Done {
                call: Call::Checkin { outcome: None, .. },
                error,
            } => error,
            _ => None,
        })
        .collect();
    assert_eq!(errors, ["No habit gone"]);
}

#[test]
fn the_event_as_json() {
    let e: Event = serde_json::from_value(json!({
        "feature": "routine", "event": "checkin", "id": "h", "date": TODAY, "now": NOW,
        "tap": { "tap": "who", "member": null },
    }))
    .unwrap();
    assert_eq!(
        e,
        Event::Routine(RoutineEvent::Checkin {
            id: "h".into(),
            date: TODAY.into(),
            now: NOW,
            tap: Tap::Who { member: None },
        })
    );
    let undo: Tap = serde_json::from_value(
        json!({ "tap": "undo", "change": { "count": 1, "skipped": false, "for": null } }),
    )
    .unwrap();
    assert_eq!(
        undo,
        Tap::Undo {
            change: Change {
                count: 1.0,
                skipped: false,
                for_user: Some(None)
            }
        }
    );
    let done = serde_json::to_value(Call::Checkin {
        id: "h".into(),
        date: TODAY.into(),
        outcome: Some(Outcome::Asked {
            ask: Ask::Who { turn: "sam".into() },
        }),
        written: Vec::new(),
    })
    .unwrap();
    assert_eq!(
        done,
        json!({ "call": "checkin", "id": "h", "date": TODAY,
                "outcome": { "outcome": "asked", "ask": { "ask": "who", "turn": "sam" } } })
    );
}

/// What the native app's tests parse (apps/android/native/app/src/test/resources/routine-day.json,
/// written anew with `UPDATE_FIXTURES=1`): a day of an amount after 10 pages, a slip's day, and how
/// check-ins end as the shell is told, so the app is tested on the core's JSON.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_sample_is_the_cores_day() {
    let mut w = World::new(&[("p", pages()), ("s", avoid())]);
    let day = |id: &str| ScreenKey::RoutineDay {
        id: id.into(),
        date: TODAY.into(),
    };
    for id in ["p", "s"] {
        w.event(Event::Screens(ScreensEvent::Show { key: day(id) }));
    }
    w.settle();
    let ended = |w: &mut World, id: &str, tap: Tap| -> Vec<Value> {
        w.tap(id, TODAY, tap)
            .into_iter()
            .map(|o| {
                serde_json::to_value(Call::Checkin {
                    id: id.into(),
                    date: TODAY.into(),
                    outcome: Some(o),
                    written: Vec::new(),
                })
                .unwrap()
            })
            .collect()
    };
    let mut calls = ended(&mut w, "p", Tap::By { by: 10.0 });
    calls.extend(ended(&mut w, "s", Tap::TableDay));
    calls.extend(ended(&mut w, "s", Tap::Ring));
    calls.extend(ended(&mut w, "s", Tap::Slip));
    let sample = json!({
        "pages": w.core.screen(&day("p")).unwrap(),
        "slip": w.core.screen(&day("s")).unwrap(),
        "calls": calls,
    });
    let json = serde_json::to_string_pretty(&sample).unwrap() + "\n";
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../apps/android/native/app/src/test/resources/routine-day.json"
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(path).unwrap_or_default(),
        json,
        "the native app's sample is out of date: run with UPDATE_FIXTURES=1"
    );
}

/// The native app's sample of the month (`src/test/resources/routine-month.json`): a plain
/// routine's (cycled, skipped) and a count's (part done), as the core sends them.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_month_is_the_cores() {
    let mut w = World::new(&[("h", plain()), ("p", pages())]);
    w.tap("h", "2026-10-27", Tap::Day);
    w.tap("h", "2026-10-26", Tap::Day);
    w.tap("h", "2026-10-26", Tap::Day);
    w.tap("p", "2026-10-28", Tap::By { by: 5.0 });
    let month = |id: &str| ScreenKey::RoutineMonth {
        id: id.into(),
        month: None,
    };
    for id in ["h", "p"] {
        w.event(Event::Screens(ScreensEvent::Show { key: month(id) }));
    }
    w.settle();
    let sample = json!({
        "plain": w.core.screen(&month("h")).unwrap(),
        "pages": w.core.screen(&month("p")).unwrap(),
    });
    let json = serde_json::to_string_pretty(&sample).unwrap() + "\n";
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../apps/android/native/app/src/test/resources/routine-month.json"
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(path).unwrap_or_default(),
        json,
        "the native app's sample is out of date: run with UPDATE_FIXTURES=1"
    );
}

impl World {
    /// Sets routine `id` as the ⋯ menu does; the call the shell is told.
    fn set(&mut self, id: &str, set: Set) -> Call {
        self.notes.clear();
        self.event(Event::Routine(RoutineEvent::Set {
            id: id.into(),
            now: NOW,
            set,
        }));
        self.settle();
        let mut calls = std::mem::take(&mut self.notes)
            .into_iter()
            .filter_map(|n| match n {
                SyncOp::Done { call, error } => {
                    assert_eq!(error, None);
                    Some(call)
                }
                _ => None,
            });
        let call = calls.next().unwrap();
        assert_eq!(calls.next(), None);
        call
    }

    /// The Routines page's routines: (shown, archived) ids.
    fn page(&mut self) -> (Vec<String>, Vec<String>) {
        let key = ScreenKey::Routines {
            look: Default::default(),
        };
        self.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
        self.settle();
        let Some(Screen::Routines(p)) = self.core.screen(&key) else {
            panic!("no page");
        };
        (
            p.groups
                .iter()
                .flat_map(|g| g.routines.iter().map(|r| r.id.clone()))
                .collect(),
            p.archived.iter().map(|a| a.id.clone()).collect(),
        )
    }

    /// Routine `id`'s details: none when it's gone; else whether it's archived.
    fn archived(&mut self, id: &str) -> Option<bool> {
        let key = ScreenKey::Routine { id: id.into() };
        self.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
        self.settle();
        match self.core.screen(&key) {
            Some(Screen::Routine(d)) => Some(d.archived),
            _ => None,
        }
    }
}

// @feature:habits.archive-delete
#[test]
fn archiving_a_routine_sets_the_users_archived_at_and_its_toast_restores_it() {
    let mut w = World::new(&[("h", plain())]);
    assert_eq!(w.archived("h"), Some(false));
    assert_eq!(w.page(), (vec!["h".to_owned()], vec![]));
    let call = w.set("h", Set::Archived { archived: true });
    let key = derive_id_key(&MASTER).unwrap();
    let prefs = record_ids::habit_prefs(key.as_slice(), "h").unwrap();
    assert_eq!(
        call,
        Call::RoutineSet {
            id: "h".into(),
            set: Set::Archived { archived: true },
            name: "Read".into(),
            undo: Some(Set::Archived { archived: false }),
            written: vec![prefs.clone()],
        }
    );
    assert_eq!(
        w.records[&prefs].payload.as_ref().unwrap()["fields"]["archivedAt"],
        json!("2026-10-29T12:00:00.000Z")
    );
    assert_eq!(w.archived("h"), Some(true));
    assert_eq!(w.page(), (vec![], vec!["h".to_owned()]));
    // The toast's Undo (and Restore): no toast of its own.
    let call = w.set("h", Set::Archived { archived: false });
    assert!(matches!(call, Call::RoutineSet { undo: None, .. }));
    assert_eq!(w.archived("h"), Some(false));
}

// @feature:habits.archive-delete
#[test]
fn deleting_a_routine_hides_it_and_its_toast_brings_it_back() {
    let mut w = World::new(&[("h", plain())]);
    let call = w.set("h", Set::Deleted { deleted: true });
    assert_eq!(
        call,
        Call::RoutineSet {
            id: "h".into(),
            set: Set::Deleted { deleted: true },
            name: "Read".into(),
            undo: Some(Set::Deleted { deleted: false }),
            written: vec!["h".into()],
        }
    );
    assert_eq!(
        w.records["h"].payload.as_ref().unwrap()["fields"]["deletedAt"],
        json!("2026-10-29T12:00:00.000Z")
    );
    assert_eq!(w.archived("h"), None);
    assert_eq!(w.page(), (vec![], vec![]));
    w.set("h", Set::Deleted { deleted: false });
    assert_eq!(w.archived("h"), Some(false));
    assert_eq!(w.page(), (vec!["h".to_owned()], vec![]));
}

#[test]
fn a_set_on_a_routine_that_isnt_there_writes_nothing() {
    let mut w = World::new(&[("h", plain())]);
    let before = w.records.clone();
    w.notes.clear();
    w.event(Event::Routine(RoutineEvent::Set {
        id: "nope".into(),
        now: NOW,
        set: Set::Archived { archived: true },
    }));
    w.settle();
    let notes = std::mem::take(&mut w.notes);
    assert!(matches!(
        notes.as_slice(),
        [SyncOp::Done { call: Call::RoutineSet { undo: None, written, .. }, error: Some(_) }]
            if written.is_empty()
    ));
    assert_eq!(w.records.len(), before.len());
}

#[test]
fn the_shell_sends_a_set_as_json() {
    let e: RoutineEvent = serde_json::from_value(json!({
        "event": "set", "id": "h", "now": NOW, "set": { "set": "deleted", "deleted": true },
    }))
    .unwrap();
    assert_eq!(
        e,
        RoutineEvent::Set {
            id: "h".into(),
            now: NOW,
            set: Set::Deleted { deleted: true }
        }
    );
}

/// The native app's sample of the ⋯ menu's writes (`src/test/resources/routine-set.json`,
/// written anew with `UPDATE_FIXTURES=1`): the events it sends, and how they end as the shell is
/// told (Archive, Restore, Delete).
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_menu_sample_is_the_cores() {
    let mut w = World::new(&[("h", plain())]);
    let sets = [
        Set::Archived { archived: true },
        Set::Archived { archived: false },
        Set::Deleted { deleted: true },
    ];
    let events: Vec<Value> = sets
        .iter()
        .map(|&set| {
            serde_json::to_value(Event::Routine(RoutineEvent::Set {
                id: "h".into(),
                now: NOW,
                set,
            }))
            .unwrap()
        })
        .collect();
    let calls: Vec<Value> = sets
        .iter()
        .map(|&set| serde_json::to_value(w.set("h", set)).unwrap())
        .collect();
    let json =
        serde_json::to_string_pretty(&json!({ "events": events, "calls": calls })).unwrap() + "\n";
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../apps/android/native/app/src/test/resources/routine-set.json"
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(path).unwrap_or_default(),
        json,
        "the native app's sample is out of date: run with UPDATE_FIXTURES=1"
    );
}
