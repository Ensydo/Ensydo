//! A reminder's buttons (`features::reminder`, 9XB7nBy1) on a core whose engine a [`World`]
//! answers like a store: Done completes a task (a repeating one moves on, but not past the
//! occurrence it was for) or checks a routine in, Snooze sets `snoozedUntil` and marks the
//! reminder seen, Seen marks them seen.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    clippy::cast_precision_loss,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::reminder::{Event as ReminderEvent, Snooze};
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::screens::{Event as ScreensEvent, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, ServerOp, StorageOp, SyncOp};
use ensydo_kernel::encoding::to_base64;
use ensydo_kernel::keys::{derive_id_key, derive_reminder_key, record_ids, reminder_token};
use ensydo_kernel::nudge::NUDGE_ITEM;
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
    /// What was asked of the server: method, path and JSON body; each answered 204.
    fetched: Vec<(String, String, Value)>,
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
                inbox_name: "Inbox".into(),
                language: serde_json::from_value::<Language>(language["language"].clone()).unwrap(),
                week_starts_on: None,
                server: None,
                email: None,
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
                Effect::Server(ServerOp::Fetch {
                    method, path, body, ..
                }) => {
                    let method = serde_json::to_value(method).unwrap();
                    let body = serde_json::from_slice(body).unwrap_or(Value::Null);
                    self.fetched
                        .push((method.as_str().unwrap().to_owned(), path.clone(), body));
                    Answer::Response {
                        status: 204,
                        body: Vec::new(),
                    }
                }
                other => panic!("not a storage or server request: {other:?}"),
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
            other => panic!("not asked here: {other:?}"),
        }
    }

    /// Runs `e`; the core's notes, the reminder's Done first.
    fn reminder(&mut self, e: ReminderEvent) -> Vec<SyncOp> {
        self.notes.clear();
        self.event(Event::Reminder(e));
        self.settle();
        std::mem::take(&mut self.notes)
    }

    /// Task `id`'s stored fields.
    fn fields(&self, id: &str) -> Value {
        self.records[id].payload.as_ref().unwrap()["fields"].clone()
    }
}

fn item(id: &str, list: &str, fields: &Value) -> LocalRecord {
    let mut f = json!({ "kind": "task", "title": id, "order": id });
    f.as_object_mut()
        .unwrap()
        .extend(fields.as_object().unwrap().clone());
    LocalRecord {
        id: id.into(),
        space_id: list.into(),
        key_id: "k1".into(),
        payload: json!({ "type": "item", "schema": 4, "t": "00000000100aadev1", "fields": f })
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

fn list(id: &str) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: id.into(),
        key_id: "k1".into(),
        payload: json!({ "type": "list", "schema": 4, "t": "00000000100aadev1",
                         "fields": { "name": id, "order": "a0" } })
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
fn habit(id: &str, space: &str) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: space.into(),
        key_id: "k1".into(),
        payload: json!({ "type": "habit", "schema": 4, "t": "00000000100aadev1",
                         "fields": { "name": id, "kind": "routine", "order": "a",
                                     "goal": { "per": "day", "count": 2 } } })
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

fn world(records: &[LocalRecord]) -> World {
    let start =
        json!({ "zone": "Europe/Berlin", "language": { "language": "en", "dayFirst": true } });
    World::new("u1", NOON, records, &json!("unset"), Some(&start))
}

/// The records the reminder's Done reports, after it ended without an error.
fn wrote(notes: &[SyncOp]) -> Vec<String> {
    let ids = notes
        .iter()
        .find_map(|n| match n {
            SyncOp::Done {
                call: Call::Reminder { ids },
                error: None,
            } => Some(ids.clone()),
            _ => None,
        })
        .unwrap_or_else(|| panic!("no Done without an error: {notes:?}"));
    assert_eq!(
        notes.contains(&SyncOp::PushSoon),
        !ids.is_empty(),
        "{notes:?}"
    );
    ids
}

fn seen_id(item: &str) -> String {
    record_ids::reminder_seen(derive_id_key(&MASTER).unwrap().as_slice(), item).unwrap()
}

const HOUR: i64 = 3_600_000;

#[test]
fn done_completes_a_task() {
    let mut w = world(&[list("l1"), item("a", "l1", &json!({}))]);
    let ids = wrote(&w.reminder(ReminderEvent::Done {
        now: NOON,
        id: "a".into(),
        occ: String::new(),
    }));
    assert_eq!(ids, vec!["a".to_owned()]);
    assert!(w.fields("a")["completedAt"].is_string());
    // Done again (from a second notice): nothing more.
    assert!(
        wrote(&w.reminder(ReminderEvent::Done {
            now: NOON,
            id: "a".into(),
            occ: String::new(),
        }))
        .is_empty()
    );
}

#[test]
fn done_moves_a_repeating_task_on_but_not_past_the_occurrence_it_was_for() {
    let repeating = json!({ "start": { "date": "2026-12-16", "time": "09:00" },
                            "repeat": { "freq": "daily", "interval": 1 } });
    let mut w = world(&[list("l1"), item("r", "l1", &repeating)]);
    let ids = wrote(&w.reminder(ReminderEvent::Done {
        now: NOON,
        id: "r".into(),
        occ: "2026-12-16".into(),
    }));
    assert!(ids.contains(&"r".to_owned()), "{ids:?}");
    // The completed copy of this occurrence.
    assert_eq!(ids.len(), 2, "{ids:?}");
    assert_eq!(w.fields("r")["start"]["date"], json!("2026-12-17"));
    // The same notice's Done once more (another device was quicker): stays on the 17th.
    assert!(
        wrote(&w.reminder(ReminderEvent::Done {
            now: NOON,
            id: "r".into(),
            occ: "2026-12-16".into(),
        }))
        .is_empty()
    );
    assert_eq!(w.fields("r")["start"]["date"], json!("2026-12-17"));
}

#[test]
fn done_checks_a_routine_in_once_up_to_its_goal() {
    let mut w = world(&[habit("h", "u1")]);
    let done = |w: &mut World| {
        wrote(&w.reminder(ReminderEvent::Done {
            now: NOON,
            id: "h".into(),
            occ: String::new(),
        }))
    };
    let first = done(&mut w);
    assert_eq!(first.len(), 1, "{first:?}");
    // The day's log: written, in the store.
    let log = &w.records[&first[0]];
    assert_eq!(log.payload.as_ref().unwrap()["type"], json!("habitLog"));
    assert_eq!(done(&mut w), first);
    // The goal is two: a third does nothing.
    assert!(done(&mut w).is_empty());
}

// @feature:habits.move
#[test]
fn done_on_a_reminder_of_a_routine_moved_since_checks_in_the_moved_one() {
    let mut prefs = habit("prefs", "u1");
    prefs.payload = json!({ "type": "habitPrefs", "schema": 4, "t": "00000000100aadev1",
                            "fields": { "habit": "moved", "formerIds": ["h"] } })
    .as_object()
    .cloned();
    let mut w = world(&[habit("moved", "u1"), prefs]);
    let ids = wrote(&w.reminder(ReminderEvent::Done {
        now: NOON,
        id: "h".into(),
        occ: String::new(),
    }));
    assert_eq!(ids.len(), 1, "{ids:?}");
    assert_eq!(w.fields(&ids[0])["habit"], json!("moved"));
}

#[test]
fn snooze_sets_snoozed_until_and_marks_the_reminder_seen() {
    let mut w = world(&[list("l1"), item("a", "l1", &json!({}))]);
    let ids = wrote(&w.reminder(ReminderEvent::Snooze {
        now: NOON,
        id: "a".into(),
        until: Snooze::Short,
        at: 0,
    }));
    assert_eq!(ids, vec!["a".to_owned(), seen_id("a")]);
    assert_eq!(
        w.fields("a")["snoozedUntil"],
        json!("2026-12-16T11:15:00.000Z")
    );
    let seen = &w.records[&seen_id("a")];
    assert_eq!(
        seen.payload.as_ref().unwrap()["fields"]["at"].as_f64(),
        Some(NOON as f64)
    );
    // Until the morning: tomorrow at 9:00 in Berlin.
    wrote(&w.reminder(ReminderEvent::Snooze {
        now: NOON,
        id: "a".into(),
        until: Snooze::Morning,
        at: 0,
    }));
    assert_eq!(
        w.fields("a")["snoozedUntil"],
        json!("2026-12-17T08:00:00.000Z")
    );
}

/// BgjFBfdv: "In an hour" on a reminder that keeps asking.
#[test]
fn an_hour_later_is_an_hour_from_now() {
    let mut w = world(&[list("l1"), item("a", "l1", &json!({ "askEvery": 10 }))]);
    wrote(&w.reminder(ReminderEvent::Snooze {
        now: NOON,
        id: "a".into(),
        until: Snooze::Hour,
        at: 0,
    }));
    assert_eq!(
        w.fields("a")["snoozedUntil"],
        json!("2026-12-16T12:00:00.000Z")
    );
    // The setting stays: it asks on from there.
    assert_eq!(w.fields("a")["askEvery"], json!(10));
}

// A phone whose clock runs an hour ahead snoozes the 11:30 reminder: the one at 12:15 still rings
// on the other devices (8O5Exzuz).
#[test]
fn snooze_marks_seen_up_to_the_reminder_not_up_to_this_devices_clock() {
    let mut w = world(&[list("l1"), item("a", "l1", &json!({}))]);
    let due = NOON - HOUR / 2;
    let mut snooze = |now, at| {
        wrote(&w.reminder(ReminderEvent::Snooze {
            now,
            id: "a".into(),
            until: Snooze::Short,
            at,
        }));
        w.records[&seen_id("a")].payload.as_ref().unwrap()["fields"]["at"].as_f64()
    };
    assert_eq!(snooze(NOON + HOUR, due), Some(due as f64));
    // One still to come (snoozed ahead of time) isn't seen before its time.
    assert_eq!(snooze(NOON, NOON + 5 * HOUR), Some(NOON as f64));
}

#[test]
fn snooze_on_a_done_or_missing_task_writes_nothing() {
    let done = json!({ "completedAt": "2026-12-16T10:00:00.000Z" });
    let mut w = world(&[list("l1"), item("a", "l1", &done)]);
    for id in ["a", "nope"] {
        assert!(
            wrote(&w.reminder(ReminderEvent::Snooze {
                now: NOON,
                id: id.into(),
                until: Snooze::Short,
                at: 0,
            }))
            .is_empty()
        );
    }
}

#[test]
fn seen_marks_each_one_seen() {
    let mut w = world(&[list("l1"), item("a", "l1", &json!({})), habit("h", "u1")]);
    let at = NOON - HOUR;
    let ids = wrote(&w.reminder(ReminderEvent::Seen {
        now: NOON,
        ids: vec!["a".into(), "h".into()],
        at,
    }));
    assert_eq!(ids, vec![seen_id("a"), seen_id("h")]);
    for id in &ids {
        assert_eq!(
            w.records[id].payload.as_ref().unwrap()["fields"]["at"].as_f64(),
            Some(at as f64)
        );
    }
}

#[test]
fn the_event_as_json() {
    let e: Event = serde_json::from_value(json!({
        "feature": "reminder", "event": "snooze", "now": NOON, "id": "a", "until": "morning",
    }))
    .unwrap();
    assert_eq!(
        e,
        Event::Reminder(ReminderEvent::Snooze {
            now: NOON,
            id: "a".into(),
            until: Snooze::Morning,
            at: 0,
        })
    );
    let e: Event = serde_json::from_value(json!({
        "feature": "reminder", "event": "done", "now": NOON, "id": "a",
    }))
    .unwrap();
    assert_eq!(
        e,
        Event::Reminder(ReminderEvent::Done {
            now: NOON,
            id: "a".into(),
            occ: String::new(),
        })
    );
}

#[test]
fn the_screens_follow_what_it_wrote() {
    let reminded = json!({ "start": { "date": "2026-12-16", "time": "15:00" },
                           "reminders": [0] });
    let mut w = world(&[list("l1"), item("a", "l1", &reminded)]);
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Reminders { kinds: Vec::new() },
    }));
    w.settle();
    let alarms = |w: &World| match w.core.screen(&ScreenKey::Reminders { kinds: Vec::new() }) {
        Some(Screen::Reminders(r)) => r.coming.iter().map(|r| r.id.clone()).collect::<Vec<_>>(),
        other => panic!("not Reminders: {other:?}"),
    };
    assert_eq!(alarms(&w), vec!["a".to_owned()]);
    wrote(&w.reminder(ReminderEvent::Done {
        now: NOON,
        id: "a".into(),
        occ: "2026-12-16".into(),
    }));
    assert!(alarms(&w).is_empty());
}

fn uploaded(notes: &[SyncOp]) -> bool {
    notes
        .iter()
        .find_map(|n| match n {
            SyncOp::Done {
                call: Call::RemindersUploaded { sent },
                error: None,
            } => Some(*sent),
            _ => None,
        })
        .unwrap_or_else(|| panic!("no upload without an error: {notes:?}"))
}

/// a1jkqT0O: what the server is told is what the web's `uploadReminders` sends (each reminder's
/// time and a token made with the reminder key, no task), and only when it changed.
#[test]
fn upload_tells_the_server_times_and_tokens_only_when_they_changed() {
    let reminded = json!({ "start": { "date": "2026-12-16", "time": "15:00" },
                           "reminders": [0] });
    let mut w = world(&[list("l1"), item("a", "l1", &reminded)]);
    assert!(uploaded(&w.reminder(ReminderEvent::Upload { now: NOON })));
    let [(method, path, body)] = w.fetched.as_slice() else {
        panic!("one fetch: {:?}", w.fetched)
    };
    assert_eq!((method.as_str(), path.as_str()), ("PUT", "/reminders"));
    let key = derive_reminder_key(&MASTER).unwrap();
    // 15:00 in Berlin.
    let at = NOON + 3 * HOUR;
    let token = reminder_token(key.as_slice(), "a", at).unwrap();
    let reminders = body["reminders"].as_array().unwrap();
    assert_eq!(
        reminders[0],
        json!({ "token": token, "fire_at": "2026-12-16T14:00:00.000Z" })
    );
    // Then the overdue nudge's mornings (9:00 in Berlin) while it stays open.
    let nudge = reminder_token(key.as_slice(), NUDGE_ITEM, NOON + 21 * HOUR).unwrap();
    assert_eq!(
        reminders[1],
        json!({ "token": nudge, "fire_at": "2026-12-17T08:00:00.000Z" })
    );
    assert_eq!(
        body["protocol"],
        json!(ensydo_types::protocol::SYNC_PROTOCOL)
    );
    // No calendar notifies: none, as the web sends then.
    assert_eq!(body["events"], json!([]));
    assert_eq!(body.as_object().unwrap().len(), 3, "{body}");
    assert!(!body.to_string().contains("\"a\""), "no task id: {body}");
    // The same again: not sent.
    w.fetched.clear();
    assert!(!uploaded(&w.reminder(ReminderEvent::Upload { now: NOON })));
    assert!(w.fetched.is_empty());
    // Done: the next upload has none.
    wrote(&w.reminder(ReminderEvent::Done {
        now: NOON,
        id: "a".into(),
        occ: "2026-12-16".into(),
    }));
    assert!(uploaded(&w.reminder(ReminderEvent::Upload { now: NOON })));
    assert_eq!(w.fetched[0].2["reminders"], json!([]));
}

/// BgjFBfdv: a reminder that keeps asking goes up with each time it asks, those after the first
/// marked (the server doesn't mail them); put off or done, they're gone.
#[test]
fn upload_carries_every_time_a_reminder_asks_until_its_put_off_or_done() {
    let asking = json!({ "start": { "date": "2026-12-16", "time": "15:00" },
                         "reminders": [0], "askEvery": 30 });
    let mut w = world(&[list("l1"), item("a", "l1", &asking)]);
    let times = |body: &Value| -> Vec<(String, bool)> {
        [("reminders", false), ("repeats", true)]
            .into_iter()
            .flat_map(|(key, again)| {
                let of = body[key].as_array().cloned().unwrap_or_default();
                of.into_iter()
                    .map(move |r| (r["fire_at"].as_str().unwrap().to_owned(), again))
            })
            .filter(|(at, _)| at.starts_with("2026-12-16"))
            .collect()
    };
    assert!(uploaded(&w.reminder(ReminderEvent::Upload { now: NOON })));
    let sent = times(&w.fetched[0].2);
    assert_eq!(sent[0], ("2026-12-16T14:00:00.000Z".to_owned(), false));
    assert_eq!(sent[1], ("2026-12-16T14:30:00.000Z".to_owned(), true));
    // The reminder and 12 more, over 6 hours.
    assert_eq!(sent.len(), 13, "{sent:?}");
    assert_eq!(sent[12], ("2026-12-16T20:00:00.000Z".to_owned(), true));

    // Put off at 15:05 (Berlin): only from 16:05 on.
    let later = NOON + 3 * HOUR + 5 * 60_000;
    wrote(&w.reminder(ReminderEvent::Snooze {
        now: later,
        id: "a".into(),
        until: Snooze::Hour,
        at: NOON + 3 * HOUR,
    }));
    w.fetched.clear();
    assert!(uploaded(&w.reminder(ReminderEvent::Upload { now: later })));
    let sent = times(&w.fetched[0].2);
    assert_eq!(sent[0], ("2026-12-16T15:05:00.000Z".to_owned(), false));
    assert_eq!(sent[1], ("2026-12-16T15:35:00.000Z".to_owned(), true));

    wrote(&w.reminder(ReminderEvent::Done {
        now: later,
        id: "a".into(),
        occ: "2026-12-16".into(),
    }));
    w.fetched.clear();
    assert!(uploaded(&w.reminder(ReminderEvent::Upload { now: later })));
    assert_eq!(w.fetched[0].2["reminders"], json!([]));
    assert_eq!(w.fetched[0].2.get("repeats"), None);
}

#[test]
fn upload_as_json() {
    let e: Event =
        serde_json::from_value(json!({"feature":"reminder","event":"upload","now":NOON})).unwrap();
    assert_eq!(e, Event::Reminder(ReminderEvent::Upload { now: NOON }));
}
