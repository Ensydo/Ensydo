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
use ensydo_core::screens::{Event as ScreensEvent, Language};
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
            StorageOp::All => records(&|_| true),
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
            StorageOp::PutCalendar { .. } => Answer::Done,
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
