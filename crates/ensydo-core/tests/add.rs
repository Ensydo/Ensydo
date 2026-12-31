//! Quick add's commit (`features::add`) against what the web makes of the same typing
//! (`fixtures/add.fixture.json`, written by `apps/web/src/lib/workspace/rust-add-fixtures.test.ts`:
//! the real parse and `TaskActions.addTask`, `createItem`'s values through `itemPayload`). Each
//! case runs on a fresh core whose engine and screens a [`World`] answers like a store: the new
//! record's list, order and fields must be the web's. The id and the HLC stamp are the engine's
//! own (random stream, clock), so they're left out.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    clippy::panic_in_result_fn,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::add::{
    AddedFrom, AssigneePick, Beside, Draft, DraftLine, Event as AddEvent, Filter, Place,
    WrittenLine,
};
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::screens::quick_add::QuickAddInput;
use ensydo_core::screens::{Event as ScreensEvent, Language};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, StorageOp, SyncOp};
use ensydo_kernel::encoding::to_base64;
use ensydo_kernel::keys::{derive_id_key, record_ids};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};
use zeroize::Zeroizing;

const MASTER: [u8; 32] = [0x5c; 32];
const SEED: [u8; 32] = [0xa5; 32];

fn fixture() -> Value {
    serde_json::from_str(include_str!("../fixtures/add.fixture.json")).unwrap()
}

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
            self.answer(&r);
        }
    }

    /// Answers only the first of what's asked.
    fn answer_next(&mut self) {
        let r = self.open.remove(0);
        self.answer(&r);
    }

    fn answer(&mut self, r: &Request) {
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

    /// Adds `text` from `from`, under `filter`; what the core said when it was done.
    fn add(
        &mut self,
        input: QuickAddInput,
        from: AddedFrom,
        notebooks: Vec<String>,
        filter: Option<Filter>,
    ) -> Vec<SyncOp> {
        self.notes.clear();
        self.event(Event::Add(AddEvent::Add {
            input,
            from,
            notebooks,
            filter,
            draft: None,
        }));
        self.settle();
        std::mem::take(&mut self.notes)
    }
}

fn added(notes: &[SyncOp]) -> Result<String, String> {
    let done: Vec<_> = notes
        .iter()
        .filter_map(|n| match n {
            SyncOp::Done {
                call: Call::Add { id },
                error,
            } => Some((id.clone(), error.clone())),
            _ => None,
        })
        .collect();
    assert_eq!(done.len(), 1, "one add done: {notes:?}");
    match done[0].clone() {
        (Some(id), None) => {
            assert!(notes.contains(&SyncOp::PushSoon), "a push soon: {notes:?}");
            Ok(id)
        }
        (None, Some(error)) => Err(error),
        other => panic!("{other:?}"),
    }
}

fn input(a: &Value, now: i64) -> QuickAddInput {
    QuickAddInput {
        text: a["text"].as_str().unwrap().into(),
        ignored: serde_json::from_value(a["ignored"].clone()).unwrap(),
        now,
        note: a["note"].as_bool().unwrap(),
        picked: false,
    }
}

#[test]
fn every_case_makes_the_task_the_web_makes() {
    let f = fixture();
    let me = f["me"].as_str().unwrap();
    let cases = f["cases"].as_array().unwrap();
    assert!(cases.len() > 20);
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let now = c["now"].as_i64().unwrap();
        let records: Vec<LocalRecord> =
            serde_json::from_value(f["records"][now.to_string()].clone()).unwrap();
        let mut w = World::new(me, now, &records, &c["defaultReminder"], Some(c));
        let from: AddedFrom = serde_json::from_value(c["from"].clone()).unwrap();
        let notebooks: Vec<String> = serde_json::from_value(c["notebooks"].clone()).unwrap();
        let filter: Option<Filter> = serde_json::from_value(c["filter"].clone()).unwrap();
        for (a, made) in c["adds"]
            .as_array()
            .unwrap()
            .iter()
            .zip(c["made"].as_array().unwrap())
        {
            let notes = w.add(
                input(a, now),
                from.clone(),
                notebooks.clone(),
                filter.clone(),
            );
            let got = added(&notes);
            if made.is_null() {
                assert!(got.is_err(), "{name}: nothing added, got {got:?}");
                continue;
            }
            let id = got.unwrap_or_else(|e| panic!("{name}: {e}"));
            let r = &w.records[&id];
            let p = r.payload.as_ref().unwrap();
            assert_eq!(r.space_id, made["listId"], "{name}: the list");
            assert!(r.dirty, "{name}: dirty, to push");
            assert_eq!(
                r.key_id,
                format!("{}:1", r.space_id),
                "{name}: the list's key"
            );
            assert_eq!(p["type"], "item", "{name}");
            assert_eq!(p["schema"], 4, "{name}");
            assert_eq!(p["fields"]["order"], made["order"], "{name}: the order");
            assert_eq!(
                Value::Object(p["fields"].as_object().unwrap().clone()),
                made["fields"],
                "{name}: the fields"
            );
            // The fields' key order too, as JSON.stringify writes them.
            assert_eq!(
                p["fields"].to_string(),
                made["fields"].to_string(),
                "{name}: the key order"
            );
        }
    }
}

#[test]
fn without_the_screens_view_a_lists_end_is_read_from_storage() {
    let f = fixture();
    let me = f["me"].as_str().unwrap();
    // Added to Work's first section, with no screens started: its records are read (BySpace).
    let c = f["cases"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["name"] == "list-section")
        .unwrap();
    let now = c["now"].as_i64().unwrap();
    let records: Vec<LocalRecord> =
        serde_json::from_value(f["records"][now.to_string()].clone()).unwrap();
    let mut w = World::new(me, now, &records, &c["defaultReminder"], None);
    let from: AddedFrom = serde_json::from_value(c["from"].clone()).unwrap();
    let notes = w.add(input(&c["adds"][0], now), from, vec![], None);
    let id = added(&notes).unwrap();
    assert_eq!(
        w.records[&id].payload.as_ref().unwrap()["fields"],
        c["made"][0]["fields"]
    );
}

#[test]
fn nothing_typed_is_not_added_and_says_why() {
    let f = fixture();
    let me = f["me"].as_str().unwrap();
    let now = f["cases"][0]["now"].as_i64().unwrap();
    let records: Vec<LocalRecord> =
        serde_json::from_value(f["records"][now.to_string()].clone()).unwrap();
    let mut w = World::new(me, now, &records, &json!("unset"), Some(&f["cases"][0]));
    let before = w.records.len();
    let notes = w.add(
        QuickAddInput {
            text: "  ".into(),
            ignored: vec![],
            now,
            note: false,
            picked: false,
        },
        AddedFrom::Today,
        vec![],
        None,
    );
    assert_eq!(added(&notes), Err("nothing to add: no title".into()));
    assert_eq!(w.records.len(), before);
}

#[test]
fn a_list_this_device_has_no_key_for_fails_with_the_engines_error() {
    let f = fixture();
    let me = f["me"].as_str().unwrap();
    let now = f["cases"][0]["now"].as_i64().unwrap();
    let mut w = World::new(me, now, &[], &json!("unset"), None);
    let notes = w.add(
        QuickAddInput {
            text: "Into nowhere".into(),
            ignored: vec![],
            now,
            note: false,
            picked: false,
        },
        AddedFrom::List {
            id: "nowhere".into(),
            place: None,
        },
        vec![],
        None,
    );
    assert_eq!(added(&notes), Err("No key for list nowhere".into()));
}

#[test]
fn the_event_as_json() {
    let e: Event = serde_json::from_value(json!({
        "feature": "add",
        "event": "add",
        "input": { "text": "Milk tomorrow", "ignored": [], "now": 1, "note": false },
        "from": { "from": "list", "id": "l", "place": { "section": null } },
        "filter": { "tags": ["home"], "assignees": { "ann": "in", "none": "out" } },
    }))
    .unwrap();
    assert_eq!(
        e,
        Event::Add(AddEvent::Add {
            input: QuickAddInput {
                text: "Milk tomorrow".into(),
                ignored: vec![],
                now: 1,
                note: false,
                picked: false,
            },
            from: AddedFrom::List {
                id: "l".into(),
                place: Some(Place {
                    section: None,
                    beside: None,
                    pinned: false,
                }),
            },
            notebooks: vec![],
            filter: Some(Filter {
                tags: vec!["home".into()],
                assignees: BTreeMap::from([
                    ("ann".into(), AssigneePick::In),
                    ("none".into(), AssigneePick::Out),
                ]),
            }),
            draft: None,
        })
    );
    let done = serde_json::to_value(SyncOp::Done {
        call: Call::Add {
            id: Some("t".into()),
        },
        error: None,
    })
    .unwrap();
    assert_eq!(
        done,
        json!({ "op": "done", "call": { "call": "add", "id": "t" }, "error": null })
    );
}

/// The fixture case `name`, and a world started as it is.
fn world_of(name: &str) -> (World, Value) {
    let f = fixture();
    let me = f["me"].as_str().unwrap();
    let c = f["cases"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["name"] == name)
        .unwrap()
        .clone();
    let now = c["now"].as_i64().unwrap();
    let records: Vec<LocalRecord> =
        serde_json::from_value(f["records"][now.to_string()].clone()).unwrap();
    (
        World::new(me, now, &records, &c["defaultReminder"], Some(&c)),
        c,
    )
}

/// The new tasks the core told of, in the order it told them.
fn added_ids(notes: &[SyncOp]) -> Vec<String> {
    notes
        .iter()
        .filter_map(|n| match n {
            SyncOp::Done {
                call: Call::Add { id },
                error,
            } => {
                assert_eq!(error, &None, "{notes:?}");
                id.clone()
            }
            _ => None,
        })
        .collect()
}

/// Two adds sent before anything is answered, then answered the last asked first: they still
/// go to the list's end in the order they were sent, as `data.edit` keeps the web's.
fn two_adds_in_a_row(second: &str, second_is_note: bool) {
    // Today's adds one after another: the first at the Inbox's end, the second after it.
    let (mut w, c) = world_of("one-after-another");
    let now = c["now"].as_i64().unwrap();
    let typed = |text: &str| QuickAddInput {
        text: text.into(),
        ignored: vec![],
        now,
        note: false,
        picked: false,
    };
    for text in ["Buy milk", second] {
        w.event(Event::Add(AddEvent::Add {
            input: typed(text),
            from: AddedFrom::Today,
            notebooks: vec![],
            filter: None,
            draft: None,
        }));
    }
    w.settle_from(true);
    let ids = added_ids(&std::mem::take(&mut w.notes));
    assert_eq!(ids.len(), 2, "both added");
    let fields = |id: &String| w.records[id].payload.as_ref().unwrap()["fields"].clone();
    let (first, then) = (fields(&ids[0]), fields(&ids[1]));
    assert_eq!(first["title"], "Buy milk", "told first: the first sent");
    assert_eq!(then["kind"] == "note", second_is_note);
    let (a, b) = (
        first["order"].as_str().unwrap(),
        then["order"].as_str().unwrap(),
    );
    assert!(a < b, "the first sent goes first: {a} < {b}");
    // At the list's end: where the web put two adds in a row there.
    assert_eq!(first["order"], c["made"][0]["order"]);
    assert_eq!(then["order"], c["made"][1]["order"]);
}

#[test]
fn a_task_then_a_note_keep_their_order() {
    // The note reads no settings, so it would pick its order while the task waits for its read.
    two_adds_in_a_row("note: idea", true);
}

#[test]
fn two_tasks_keep_their_order_whatever_is_answered_first() {
    two_adds_in_a_row("Buy bread", false);
}

/// A new task's card's notes and checklist are written with it (`submit`'s `body`,
/// `checklistMode` and `checklist`): the checklist's lines in order, the blank ones left out
/// (Xy5okTUc).
#[test]
fn a_cards_notes_and_checklist_come_along() {
    let (mut w, c) = world_of("one-after-another");
    let now = c["now"].as_i64().unwrap();
    w.event(Event::Add(AddEvent::Add {
        input: QuickAddInput {
            text: "Shop".into(),
            ignored: vec![],
            now,
            note: false,
            picked: false,
        },
        from: AddedFrom::Today,
        notebooks: vec![],
        filter: None,
        draft: Some(Box::new(Draft {
            body: "For the weekend".into(),
            checklist_mode: true,
            checklist: ["Oat milk", "  ", "Bread"]
                .into_iter()
                .map(|t| DraftLine {
                    text: t.into(),
                    done: t == "Bread",
                })
                .collect(),
            ..Draft::default()
        })),
    }));
    w.settle_from(true);
    let ids = added_ids(&std::mem::take(&mut w.notes));
    assert_eq!(ids.len(), 1);
    // The task and its lines are one write: a cut never leaves it without them.
    assert_eq!(w.records[&ids[0]].rev, 1);
    let payload = w.records[&ids[0]].payload.clone().unwrap();
    let fields = &payload["fields"];
    assert_eq!(fields["title"], "Shop");
    assert_eq!(fields["body"], "For the weekend");
    assert_eq!(fields["checklistMode"], true);
    let mut lines: Vec<(String, String)> = fields["checklist"]
        .as_object()
        .unwrap_or_else(|| panic!("no checklist: {payload:?}"))
        .values()
        .map(|e| {
            (
                e["fields"]["order"].as_str().unwrap().to_owned(),
                e["fields"]["text"].as_str().unwrap().to_owned(),
            )
        })
        .collect();
    lines.sort();
    let texts: Vec<&str> = lines.iter().map(|(_, t)| t.as_str()).collect();
    assert_eq!(texts, ["Oat milk", "Bread"]);
    let done = |text: &str| {
        fields["checklist"]
            .as_object()
            .unwrap()
            .values()
            .find(|e| e["fields"]["text"] == text)
            .is_some_and(|e| e["fields"]["done"].is_string())
    };
    assert!(!done("Oat milk") && done("Bread"), "a ticked line is done");
    // As a line added later: its defaults left out, its time its own.
    for e in fields["checklist"].as_object().unwrap().values() {
        assert!(e["t"].is_string() && e["fields"]["deletedAt"].is_null());
    }
}

/// What was picked on a new task's card goes over what the title's marks say (`shown`): the
/// picked date for "tomorrow", the picked priority, the assignee; the picked tags with the
/// title's (Xy5okTUc).
#[test]
fn a_cards_picks_come_along_over_the_titles_marks() {
    let (mut w, c) = world_of("one-after-another");
    let now = c["now"].as_i64().unwrap();
    let picks = serde_json::json!({
        "start": { "date": "2031-03-04", "time": null },
        "someday": false,
        "evening": true,
        "repeat": { "freq": "weekly", "interval": 1 },
        "deadline": { "date": "2031-03-09", "time": null },
        "tags": ["work"],
        "priority": 3,
        "assignee": "someone",
        "duration": 45,
    });
    w.event(Event::Add(AddEvent::Add {
        input: QuickAddInput {
            text: "Shop tomorrow #home".into(),
            ignored: vec![],
            now,
            note: false,
            picked: false,
        },
        from: AddedFrom::Today,
        notebooks: vec![],
        filter: None,
        draft: Some(Box::new(Draft {
            picks: picks.as_object().unwrap().clone(),
            ..Draft::default()
        })),
    }));
    w.settle_from(true);
    let ids = added_ids(&std::mem::take(&mut w.notes));
    assert_eq!(ids.len(), 1);
    let fields = w.records[&ids[0]].payload.clone().unwrap()["fields"].clone();
    assert_eq!(
        fields["title"], "Shop tomorrow",
        "with a date picked, the title's date words stay (`marks.rest`); its tag goes"
    );
    assert_eq!(
        fields["start"]["date"], "2031-03-04",
        "the picked date, not tomorrow"
    );
    assert_eq!(fields["evening"], true);
    assert_ne!(fields["someday"], true);
    assert_eq!(fields["repeat"]["freq"], "weekly");
    assert_eq!(fields["deadline"]["date"], "2031-03-09");
    assert_eq!(fields["tags"], serde_json::json!(["work", "home"]));
    assert_eq!(fields["priority"], 3);
    assert_eq!(fields["assignee"], "someone");
    assert_eq!(fields["duration"], 45);
}

/// Picks that are null leave the new task without those fields, or with their empty values.
#[test]
fn a_cards_null_picks_write_no_null_for_an_empty_value() {
    let (mut w, c) = world_of("one-after-another");
    let now = c["now"].as_i64().unwrap();
    let picks = serde_json::json!({
        "start": { "date": "2031-03-04", "time": null }, "someday": null, "evening": null,
        "repeat": null, "reminders": null, "deadline": null, "deadlineReminders": null,
        "tags": null, "priority": null, "assignee": null, "duration": null,
    });
    w.event(Event::Add(AddEvent::Add {
        input: QuickAddInput {
            text: "Shop".into(),
            ignored: vec![],
            now,
            note: false,
            picked: false,
        },
        from: AddedFrom::Today,
        notebooks: vec![],
        filter: None,
        draft: Some(Box::new(Draft {
            picks: picks.as_object().unwrap().clone(),
            ..Draft::default()
        })),
    }));
    w.settle_from(true);
    let ids = added_ids(&std::mem::take(&mut w.notes));
    let payload = w.records[&ids[0]].payload.clone().unwrap();
    assert_eq!(payload["fields"]["start"]["date"], "2031-03-04");
    assert!(
        !ensydo_types::payload::has_null_for_empty(&payload),
        "{payload:?}"
    );
}

/// Reminders picked for a deadline typed in the title come along; the deadline and the day stay
/// the title's, and its words go (only a day picked keeps them).
#[test]
fn reminders_picked_for_the_titles_deadline_come_along() {
    let (mut w, c) = world_of("one-after-another");
    let now = c["now"].as_i64().unwrap();
    let picks = serde_json::json!({ "deadlineReminders": [1440] });
    w.event(Event::Add(AddEvent::Add {
        input: QuickAddInput {
            text: "Report tomorrow {in 5 days}".into(),
            ignored: vec![],
            now,
            note: false,
            picked: false,
        },
        from: AddedFrom::Today,
        notebooks: vec![],
        filter: None,
        draft: Some(Box::new(Draft {
            picks: picks.as_object().unwrap().clone(),
            ..Draft::default()
        })),
    }));
    w.settle_from(true);
    let ids = added_ids(&std::mem::take(&mut w.notes));
    let fields = w.records[&ids[0]].payload.clone().unwrap()["fields"].clone();
    assert_eq!(fields["title"], "Report");
    assert!(fields["start"]["date"].is_string());
    assert!(fields["deadline"]["date"].is_string());
    assert_eq!(fields["deadlineReminders"], serde_json::json!([1440]));
}

/// Without picks the title's marks are what the task gets, as quick add's.
#[test]
fn a_card_without_picks_takes_the_titles_marks() {
    let (mut w, c) = world_of("one-after-another");
    let now = c["now"].as_i64().unwrap();
    w.event(Event::Add(AddEvent::Add {
        input: QuickAddInput {
            text: "Shop #home".into(),
            ignored: vec![],
            now,
            note: false,
            picked: false,
        },
        from: AddedFrom::Today,
        notebooks: vec![],
        filter: None,
        draft: Some(Box::default()),
    }));
    w.settle_from(true);
    let ids = added_ids(&std::mem::take(&mut w.notes));
    let fields = w.records[&ids[0]].payload.clone().unwrap()["fields"].clone();
    assert_eq!(fields["tags"], serde_json::json!(["home"]));
    assert!(
        fields["priority"].as_i64().unwrap_or(0) == 0,
        "no priority picked"
    );
}

/// Shift+Enter's next task and + dragged into a list (`Place.beside`): right below (or above) a
/// task of its section, between it and the next one, as `besideOrder` puts it (hkuvXXNi).
#[test]
fn a_task_beside_another_goes_right_next_to_it() {
    let (mut w, c) = world_of("one-after-another");
    let now = c["now"].as_i64().unwrap();
    let add = |w: &mut World, text: &str, from: AddedFrom| {
        w.event(Event::Add(AddEvent::Add {
            input: QuickAddInput {
                text: text.into(),
                ignored: vec![],
                now,
                note: false,
                picked: false,
            },
            from,
            notebooks: vec![],
            filter: None,
            draft: None,
        }));
        w.settle();
        let ids = added_ids(&std::mem::take(&mut w.notes));
        assert_eq!(ids.len(), 1, "{text} added");
        ids[0].clone()
    };
    let a = add(&mut w, "Book flights", AddedFrom::Today);
    let list = w.records[&a].space_id.clone();
    let b = add(&mut w, "Pack", AddedFrom::Today);
    let beside = |id: &str, before: bool| AddedFrom::List {
        id: list.clone(),
        place: Some(Place {
            section: None,
            beside: Some(Box::new(Beside {
                id: id.into(),
                before,
            })),
            pinned: false,
        }),
    };
    let order = |w: &World, id: &str| {
        w.records[id].payload.as_ref().unwrap()["fields"]["order"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let car = add(&mut w, "Rent a car", beside(&a, false));
    let hotel = add(&mut w, "Book the hotel", beside(&car, false));
    let first = add(&mut w, "Renew passport", beside(&a, true));
    let mut by_order = [&a, &b, &car, &hotel, &first].map(|id| (order(&w, id), id.clone()));
    by_order.sort();
    let ids: Vec<String> = by_order.into_iter().map(|(_, id)| id).collect();
    let last = order(&w, &b);
    assert_eq!(ids, [first, a, car, hotel, b]);
    // A task that's gone: at the end, as any other add.
    let end = add(&mut w, "Water the plants", beside("gone", false));
    assert!(order(&w, &end) > last);
}

/// `Place.beside` in the fixture's lists (Work: Doing a1 a5, Later Zz, and a task of a section
/// that's gone; Inbox: a0 with a subtask at a9, then a3), with a pinned task in Doing at a3:
/// the new task's order and section, the screens started (the view's list) or not (the list
/// read from storage).
fn beside_in(start: bool, beside: &str, before: bool) -> (Option<String>, String) {
    let f = fixture();
    let me = f["me"].as_str().unwrap();
    let c = f["cases"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["name"] == "list-section")
        .unwrap();
    let now = c["now"].as_i64().unwrap();
    let mut records: Vec<LocalRecord> =
        serde_json::from_value(f["records"][now.to_string()].clone()).unwrap();
    let work = "00000000-0000-4000-8000-00000000000b";
    records.push(
        serde_json::from_value(json!({
            "id": "00000000-0000-4000-8000-0000000000f0", "spaceId": work, "keyId": format!("{work}:1"),
            "payload": { "schema": 4, "t": "00000000100aadev1", "type": "item", "fields": {
                "title": "Pinned", "order": "a3", "section": "00000000-0000-4000-8000-000000000014",
                "pinnedAt": "2026-10-01T08:00:00.000Z",
            } },
            "seq": 1, "dirty": false, "rev": 1, "synced": null, "pending": null,
        }))
        .unwrap(),
    );
    let mut w = World::new(me, now, &records, &c["defaultReminder"], start.then_some(c));
    let list = w.records[beside].space_id.clone();
    let from = AddedFrom::List {
        id: list,
        place: Some(Place {
            section: None,
            beside: Some(Box::new(Beside {
                id: beside.into(),
                before,
            })),
            pinned: false,
        }),
    };
    let notes = w.add(
        QuickAddInput {
            text: "New one".into(),
            ignored: vec![],
            now,
            note: false,
            picked: false,
        },
        from,
        vec![],
        None,
    );
    let id = added(&notes).unwrap();
    let fields = &w.records[&id].payload.as_ref().unwrap()["fields"];
    assert!(fields.get("parent").is_none(), "not a subtask");
    assert!(fields.get("pinnedAt").is_none(), "not pinned");
    (
        fields["section"].as_str().map(str::to_owned),
        fields["order"].as_str().unwrap().to_owned(),
    )
}

/// Beside a task of a section: in that section, between it and its neighbour there (a pinned
/// task among them counts as one, so the new one still shows right by the task: hkuvXXNi).
#[test]
fn a_task_beside_another_goes_into_its_section() {
    let doing = Some("00000000-0000-4000-8000-000000000014".to_owned());
    let later = Some("00000000-0000-4000-8000-000000000015".to_owned());
    for start in [true, false] {
        // Below t111 (a1): before the pinned one (a3), so above t112 (a5) among the unpinned.
        let (s, o) = beside_in(start, "00000000-0000-4000-8000-00000000006f", false);
        assert_eq!(s, doing, "start {start}");
        assert!(
            "a1" < o.as_str() && o.as_str() < "a3",
            "{o} (start {start})"
        );
        // Above t112 (a5): after the pinned one.
        let (s, o) = beside_in(start, "00000000-0000-4000-8000-000000000070", true);
        assert_eq!(s, doing);
        assert!("a3" < o.as_str() && o.as_str() < "a5", "{o}");
        // Below t112, the section's last: after it, still in Doing.
        let (s, o) = beside_in(start, "00000000-0000-4000-8000-000000000070", false);
        assert_eq!(s, doing);
        assert!("a5" < o.as_str(), "{o}");
        // Above Later's only task (Zz).
        let (s, o) = beside_in(start, "00000000-0000-4000-8000-000000000071", true);
        assert_eq!(s, later);
        assert!(o.as_str() < "Zz", "{o}");
        // Beside a task whose section is gone: with those without one.
        let (s, _) = beside_in(start, "00000000-0000-4000-8000-000000000072", false);
        assert_eq!(s, None);
    }
}

/// Beside a task with subtasks: among the top-level tasks, its subtasks not in between, and not
/// a subtask itself. Beside a subtask (not a place + offers): with the other top-level tasks, at
/// the end.
#[test]
fn a_task_beside_one_with_subtasks_skips_them() {
    for start in [true, false] {
        // Below t100 (a0, its subtask at a9): before t101 (a3).
        let (s, o) = beside_in(start, "00000000-0000-4000-8000-000000000064", false);
        assert_eq!(s, None);
        assert!(
            "a0" < o.as_str() && o.as_str() < "a3",
            "{o} (start {start})"
        );
        let (_, o) = beside_in(start, "00000000-0000-4000-8000-000000000068", false);
        assert!(o.as_str() > "a3", "{o}");
    }
}

/// Written in a list's Pinned (+ dragged into it): added pinned; sent to another list by a
/// `~list`, not (`place.pinned` is the list's own).
#[test]
fn a_task_written_in_pinned_is_pinned() {
    let (mut w, c) = world_of("list-section");
    let now = c["now"].as_i64().unwrap();
    let work = "00000000-0000-4000-8000-00000000000b";
    let mut add = |text: &str| {
        let notes = w.add(
            QuickAddInput {
                text: text.into(),
                ignored: vec![],
                now,
                note: false,
                picked: false,
            },
            AddedFrom::List {
                id: work.into(),
                place: Some(Place {
                    section: None,
                    beside: None,
                    pinned: true,
                }),
            },
            vec![],
            None,
        );
        let id = added(&notes).unwrap();
        w.records[&id].payload.as_ref().unwrap()["fields"].clone()
    };
    assert!(add("Pin me")["pinnedAt"].is_string());
    assert!(add("Elsewhere ~shopping").get("pinnedAt").is_none());
}

/// Something shared from another app is a new Inbox task: its title links to the page, the rest
/// is its description, and nothing in it is read as a date or a tag (capture.share-target).
// @feature:capture.share-target
#[test]
fn a_shared_page_is_an_inbox_task_with_its_title_as_shared() {
    let (mut w, c) = world_of("one-after-another");
    let now = c["now"].as_i64().unwrap();
    w.event(Event::Add(AddEvent::Shared {
        now,
        title: "Dentist tomorrow 3pm #health".into(),
        text: "Read this https://example.com/page".into(),
        url: String::new(),
        files: vec![],
        id: None,
    }));
    w.settle_from(true);
    let ids = added_ids(&std::mem::take(&mut w.notes));
    assert_eq!(ids.len(), 1);
    let record = &w.records[&ids[0]];
    let fields = &record.payload.as_ref().unwrap()["fields"];
    assert_eq!(
        fields["title"],
        "[Dentist tomorrow 3pm #health](https://example.com/page)"
    );
    assert_eq!(fields["body"], "Read this");
    assert!(fields["start"].is_null(), "no date read: {fields}");
    assert!(fields["tags"].is_null(), "no tag read: {fields}");
    // In the Inbox, where the web's `saveShared` puts it.
    assert_eq!(record.space_id, c["made"][0]["listId"]);
}

// @feature:capture.share-target
#[test]
fn shared_files_alone_are_named_by_them_and_nothing_shared_adds_nothing() {
    let (mut w, c) = world_of("one-after-another");
    let now = c["now"].as_i64().unwrap();
    w.event(Event::Add(AddEvent::Shared {
        now,
        title: String::new(),
        text: String::new(),
        url: String::new(),
        files: vec!["Receipt.jpg".into()],
        id: None,
    }));
    w.settle_from(true);
    let ids = added_ids(&std::mem::take(&mut w.notes));
    assert_eq!(ids.len(), 1);
    assert_eq!(
        w.records[&ids[0]].payload.as_ref().unwrap()["fields"]["title"],
        "Receipt.jpg"
    );
    w.event(Event::Add(AddEvent::Shared {
        now,
        title: " ".into(),
        text: String::new(),
        url: String::new(),
        files: vec![],
        id: None,
    }));
    w.settle_from(true);
    assert_eq!(
        added(&std::mem::take(&mut w.notes)),
        Err("nothing to add: no title".to_owned())
    );
}

/// The shell sends one it isn't sure was written again: still one task, with the id it gave.
// @feature:capture.share-target
#[test]
fn a_share_sent_again_with_its_id_is_one_task() {
    let (mut w, c) = world_of("one-after-another");
    let share: AddEvent = serde_json::from_value(json!({
        "event": "shared", "now": c["now"], "files": ["Receipt.jpg"],
        "id": "0b8e8d3c-55a3-4b52-9d0e-2b1c1f6f7a10"
    }))
    .unwrap();
    for _ in 0..2 {
        w.event(Event::Add(share.clone()));
        w.settle_from(true);
        assert_eq!(
            added_ids(&std::mem::take(&mut w.notes)),
            ["0b8e8d3c-55a3-4b52-9d0e-2b1c1f6f7a10"]
        );
    }
    let named = w.records.values().filter(|r| {
        r.payload
            .as_ref()
            .and_then(|p| p.get("fields"))
            .is_some_and(|f| f["title"] == "Receipt.jpg")
    });
    assert_eq!(named.count(), 1);
}

#[test]
fn the_shared_event_as_json() {
    let e: AddEvent = serde_json::from_value(json!({
        "event": "shared", "now": 5, "text": "hi", "files": ["a.jpg"]
    }))
    .unwrap();
    assert_eq!(
        e,
        AddEvent::Shared {
            now: 5,
            title: String::new(),
            text: "hi".into(),
            url: String::new(),
            files: vec!["a.jpg".into()],
            id: None,
        }
    );
}

/// The subtasks a task card's "Add a subtask" made, in the order the core told of them; each
/// told with a push soon.
fn subtask_ids(notes: &[SyncOp]) -> Vec<String> {
    let ids: Vec<String> = notes
        .iter()
        .filter_map(|n| match n {
            SyncOp::Done {
                call: Call::Batch { ids, .. },
                error,
            } => {
                assert_eq!(error, &None, "{notes:?}");
                Some(ids.clone())
            }
            _ => None,
        })
        .flatten()
        .collect();
    if !ids.is_empty() {
        assert!(notes.contains(&SyncOp::PushSoon), "a push soon: {notes:?}");
    }
    ids
}

/// A parent task in Work's section (the `list-section` case's place), added and read by the
/// screens: its world, its id and the time.
fn with_parent() -> (World, String, i64) {
    let (mut w, c) = world_of("list-section");
    let now = c["now"].as_i64().unwrap();
    let from = serde_json::from_value(c["from"].clone()).unwrap();
    let notes = w.add(
        QuickAddInput {
            text: "Plan the trip".into(),
            ignored: vec![],
            now,
            note: false,
            picked: false,
        },
        from,
        vec![],
        None,
    );
    let id = added(&notes).unwrap();
    (w, id, now)
}

fn subtask(w: &mut World, parent: &str, text: &str, now: i64) {
    w.event(Event::Add(AddEvent::Subtask {
        now,
        parent: parent.into(),
        text: text.into(),
        as_written: false,
    }));
}

fn fields_of(w: &World, id: &str) -> Value {
    w.records[id].payload.as_ref().unwrap()["fields"].clone()
}

/// Several subtasks typed in a row (Enter, the next, Enter…) before anything is answered, then
/// answered the last asked first: each goes under the task, in its list and section, after the
/// one before, in the order they were typed (`TaskActions.addSubtask`, nYfbIAnv).
#[test]
fn subtasks_typed_in_a_row_go_under_the_task_in_order() {
    let (mut w, parent, now) = with_parent();
    for text in ["Book the train", "Pack", "Water the plants"] {
        subtask(&mut w, &parent, text, now);
    }
    w.settle_from(true);
    let ids = subtask_ids(&std::mem::take(&mut w.notes));
    assert_eq!(ids.len(), 3, "all three added");
    let p = fields_of(&w, &parent);
    let made: Vec<Value> = ids.iter().map(|id| fields_of(&w, id)).collect();
    let titles: Vec<&str> = made.iter().map(|f| f["title"].as_str().unwrap()).collect();
    assert_eq!(titles, ["Book the train", "Pack", "Water the plants"]);
    let orders: Vec<&str> = made.iter().map(|f| f["order"].as_str().unwrap()).collect();
    assert!(
        orders.windows(2).all(|o| o[0] < o[1]),
        "in order: {orders:?}"
    );
    for (id, f) in ids.iter().zip(&made) {
        assert_eq!(f["parent"], json!(parent));
        assert_eq!(f["section"], p["section"], "the parent's section");
        assert_eq!(
            w.records[id].space_id, w.records[&parent].space_id,
            "its list"
        );
        // Written here, sent with the next push: offline it waits for one.
        assert!(w.records[id].dirty, "kept to be pushed");
    }
    assert!(p["section"].is_string(), "the parent is in a section");
}

/// A subtask added later goes after the ones the task has (read from the view), and the next
/// one after it.
#[test]
fn a_later_subtask_goes_after_the_ones_there() {
    let (mut w, parent, now) = with_parent();
    subtask(&mut w, &parent, "First", now);
    w.settle();
    let first = subtask_ids(&std::mem::take(&mut w.notes));
    subtask(&mut w, &parent, "Second", now + 60_000);
    w.settle();
    let second = subtask_ids(&std::mem::take(&mut w.notes));
    let (a, b) = (fields_of(&w, &first[0]), fields_of(&w, &second[0]));
    assert!(
        a["order"].as_str().unwrap() < b["order"].as_str().unwrap(),
        "{a} then {b}"
    );
}

/// What's typed is read as quick add reads it, silently: its date, tags and priority are the
/// subtask's, not its title's.
#[test]
fn a_subtasks_marks_are_read() {
    let (mut w, parent, now) = with_parent();
    subtask(&mut w, &parent, "Call Anna tomorrow #trip !2", now);
    w.settle();
    let ids = subtask_ids(&std::mem::take(&mut w.notes));
    let f = fields_of(&w, &ids[0]);
    assert_eq!(f["title"], "Call Anna");
    assert!(f["start"]["date"].is_string(), "{f}");
    assert_eq!(f["tags"], json!(["trip"]));
    assert_eq!(f["priority"], 2);
}

/// Another device's move came with a sync the screens haven't read yet: the subtask goes to where
/// the task is, not to the list it's gone from (8nq2R9Xq).
#[test]
fn a_subtask_goes_along_with_a_move_the_screens_have_not_read() {
    let (mut w, parent, now) = with_parent();
    let mut there = w.records.remove(&parent).unwrap();
    there.id = "moved-there".into();
    let list = there.space_id.clone();
    there.space_id = "00000000-0000-4000-8000-00000000000a".into();
    let fields = &mut there.payload.as_mut().unwrap()["fields"];
    fields["formerIds"] = json!([parent]);
    fields["section"] = Value::Null;
    w.records.insert(there.id.clone(), there);
    subtask(&mut w, &parent, "Pack", now);
    w.settle();
    let ids = subtask_ids(&std::mem::take(&mut w.notes));
    assert_eq!(ids.len(), 1);
    let made = &w.records[&ids[0]];
    assert_eq!(
        made.space_id, "00000000-0000-4000-8000-00000000000a",
        "not {list}"
    );
    let f = fields_of(&w, &ids[0]);
    assert_eq!(f["parent"], "moved-there");
    assert_eq!(f["section"], Value::Null);
}

/// Nothing typed, or no such task: nothing is added (and nothing waits for a push).
#[test]
fn a_blank_subtask_or_a_gone_parent_adds_nothing() {
    let (mut w, parent, now) = with_parent();
    let before = w.records.len();
    subtask(&mut w, &parent, "   ", now);
    subtask(&mut w, "no-such-task", "Pack", now);
    w.settle();
    let notes = std::mem::take(&mut w.notes);
    assert!(subtask_ids(&notes).is_empty(), "{notes:?}");
    assert!(!notes.contains(&SyncOp::PushSoon), "{notes:?}");
    assert_eq!(w.records.len(), before);
}

/// The subtask's event as the shell sends it.
#[test]
fn the_subtask_event_as_json() {
    let e: Event = serde_json::from_value(json!({
        "feature": "add", "event": "subtask", "now": 1, "parent": "t", "text": "Pack",
    }))
    .unwrap();
    assert_eq!(
        e,
        Event::Add(AddEvent::Subtask {
            now: 1,
            parent: "t".into(),
            text: "Pack".into(),
            as_written: false,
        })
    );
}

/// A suggested step kept: its words are the title as they were shown, dates, tags and priority
/// among them too (d2t8UDG3).
#[test]
fn a_subtask_as_written_keeps_every_word() {
    let (mut w, parent, now) = with_parent();
    let mut add = |text: &str| {
        let e = json!({
            "feature": "add", "event": "subtask", "now": now, "parent": parent, "text": text,
            "asWritten": true,
        });
        w.event(serde_json::from_value(e).unwrap());
        w.settle();
        let ids = subtask_ids(&std::mem::take(&mut w.notes));
        ids.first().map(|id| fields_of(&w, id))
    };
    let step = "Call Anna tomorrow at 9:00 #trip !2 every week";
    let f = add(&format!(" {step} ")).unwrap();
    assert_eq!(f["title"], step);
    assert_eq!(f["parent"], json!(parent));
    for none in ["start", "deadline", "repeat", "tags", "priority"] {
        assert!(f[none].is_null(), "{none}: {f}");
    }
    assert!(add("  ").is_none(), "nothing written, nothing added");
}

fn subtask_fixture() -> Value {
    serde_json::from_str(include_str!("../fixtures/subtask.fixture.json")).unwrap()
}

/// A core over the subtask fixture's records (and `more`), its screens started.
fn subtask_world(f: &Value, reminder: &Value, more: &[LocalRecord]) -> World {
    let mut records: Vec<LocalRecord> = serde_json::from_value(f["records"].clone()).unwrap();
    records.extend_from_slice(more);
    World::new(
        f["me"].as_str().unwrap(),
        f["now"].as_i64().unwrap(),
        &records,
        reminder,
        Some(f),
    )
}

/// Each case's subtasks are the ones the web's `TaskActions.addSubtask` makes of the same typing
/// (`fixtures/subtask.fixture.json`, written by
/// `apps/web/src/lib/workspace/rust-subtask-fixtures.test.ts`): list, order and fields, their key
/// order too. Between Enters the screens read what was made, as the web's view shows it.
#[test]
fn every_subtask_case_makes_what_the_web_makes() {
    let f = subtask_fixture();
    let now = f["now"].as_i64().unwrap();
    let cases = f["cases"].as_array().unwrap();
    assert!(cases.len() >= 7);
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let parent = c["parent"].as_str().unwrap();
        let mut w = subtask_world(&f, &c["defaultReminder"], &[]);
        for (text, made) in c["adds"]
            .as_array()
            .unwrap()
            .iter()
            .zip(c["made"].as_array().unwrap())
        {
            w.event(Event::Add(AddEvent::Subtask {
                now,
                parent: parent.into(),
                text: text.as_str().unwrap().into(),
                as_written: c["asWritten"] == true,
            }));
            w.settle();
            let ids = subtask_ids(&std::mem::take(&mut w.notes));
            if made.is_null() {
                assert!(ids.is_empty(), "{name}: nothing added, got {ids:?}");
                continue;
            }
            assert_eq!(ids.len(), 1, "{name}");
            let r = &w.records[&ids[0]];
            let p = r.payload.as_ref().unwrap();
            assert_eq!(r.space_id, made["listId"], "{name}: the list");
            assert!(r.dirty, "{name}: dirty, to push");
            assert_eq!(p["fields"]["order"], made["order"], "{name}: the order");
            assert_eq!(
                Value::Object(p["fields"].as_object().unwrap().clone()),
                made["fields"],
                "{name}: the fields"
            );
            assert_eq!(
                p["fields"].to_string(),
                made["fields"].to_string(),
                "{name}: the key order"
            );
        }
    }
}

/// A task record of the fixture's lists, with `fields`.
fn task_record(id: &str, list: &str, fields: &Value) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: list.into(),
        key_id: format!("{list}:1"),
        payload: json!({ "type": "item", "schema": 4, "t": "00000000100aadev1", "fields": fields })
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

/// A note, or a task in the trash, gets no subtask: nothing is written or pushed.
#[test]
fn a_note_or_a_deleted_task_gets_no_subtask() {
    let f = subtask_fixture();
    let now = f["now"].as_i64().unwrap();
    let inbox = "00000000-0000-4000-8000-00000000000a";
    let note = task_record(
        "note-1",
        inbox,
        &json!({ "title": "Ideas", "order": "b0", "kind": "note" }),
    );
    let gone = task_record(
        "gone-1",
        inbox,
        &json!({ "title": "Old", "order": "b1", "deletedAt": "2026-10-10T08:00:00.000Z" }),
    );
    let mut w = subtask_world(&f, &json!("unset"), &[note, gone]);
    let before = w.records.len();
    subtask(&mut w, "note-1", "Pack", now);
    subtask(&mut w, "gone-1", "Pack", now);
    w.settle();
    let notes = std::mem::take(&mut w.notes);
    assert!(subtask_ids(&notes).is_empty(), "{notes:?}");
    assert!(!notes.contains(&SyncOp::PushSoon), "{notes:?}");
    assert_eq!(w.records.len(), before);
}

/// Without a title it's added as "Unnamed task" when something else is written: a description,
/// checklist lines or files (`filled`, qTu0DKlU); else nothing is.
#[test]
fn a_card_without_a_title_is_added_when_something_is_written() {
    let titles = |draft: Draft| -> Vec<String> {
        let (mut w, c) = world_of("one-after-another");
        w.event(Event::Add(AddEvent::Add {
            input: QuickAddInput {
                text: "  ".into(),
                ignored: vec![],
                now: c["now"].as_i64().unwrap(),
                note: false,
                picked: false,
            },
            from: AddedFrom::Today,
            notebooks: vec![],
            filter: None,
            draft: Some(Box::new(draft)),
        }));
        w.settle_from(true);
        let notes = std::mem::take(&mut w.notes);
        // Refused as an empty title is: nothing added.
        if notes.iter().any(
            |n| matches!(n, SyncOp::Done { error: Some(e), .. } if e == "nothing to add: no title"),
        ) {
            return vec![];
        }
        added_ids(&notes)
            .iter()
            .map(|id| {
                let p = w.records[id].payload.clone().unwrap();
                p["fields"]["title"].as_str().unwrap().to_owned()
            })
            .collect()
    };
    let unnamed = || Draft {
        // (Its words aren't read: no date, no tag.)
        unnamed: "Unnamed #task today".into(),
        ..Draft::default()
    };
    let line = |text: &str| Draft {
        checklist_mode: true,
        checklist: vec![DraftLine {
            text: text.into(),
            done: false,
        }],
        ..unnamed()
    };
    let named = ["Unnamed #task today"];
    assert_eq!(
        titles(Draft {
            files: 1,
            ..unnamed()
        }),
        named
    );
    assert_eq!(
        titles(Draft {
            body: "Bring it".into(),
            ..unnamed()
        }),
        named
    );
    assert_eq!(titles(line("Milk")), named);
    assert!(titles(line(" ")).is_empty());
    assert!(titles(unnamed()).is_empty());
}

/// A new task's links get their pages' titles once the shell has read them (link-titles.ts,
/// u16iJLeB): the links still written as their address, in its title and notes, as they are now.
// @feature:tasks.link-titles
#[test]
fn a_new_tasks_links_take_their_pages_titles() {
    let (mut w, c) = world_of("one-after-another");
    let now = c["now"].as_i64().unwrap();
    w.event(Event::Add(AddEvent::Add {
        input: QuickAddInput {
            text: "Read https://example.com/on and [mine](https://m.org)".into(),
            ignored: vec![],
            now,
            note: false,
            picked: false,
        },
        from: AddedFrom::Today,
        notebooks: vec![],
        filter: None,
        draft: Some(Box::new(Draft {
            body: "See https://example.com/body".into(),
            ..Draft::default()
        })),
    }));
    w.settle_from(true);
    let id = added_ids(&std::mem::take(&mut w.notes)).remove(0);
    let titles = |pairs: &[(&str, &str)]| {
        pairs
            .iter()
            .map(|(u, t)| ((*u).to_owned(), (*t).to_owned()))
            .collect()
    };
    w.event(Event::Add(AddEvent::LinkTitles {
        now: now + 1000,
        id: id.clone(),
        titles: titles(&[
            ("https://example.com/on", "Page on"),
            ("https://example.com/body", "Body page"),
            ("https://m.org", "Not used"),
        ]),
        lines: vec![],
        line: None,
    }));
    w.settle();
    let notes = std::mem::take(&mut w.notes);
    assert!(notes.contains(&SyncOp::PushSoon), "{notes:?}");
    let fields = w.records[&id].payload.clone().unwrap()["fields"].clone();
    assert_eq!(
        fields["title"],
        "Read [Page on](https://example.com/on) and [mine](https://m.org)"
    );
    assert_eq!(fields["body"], "See [Body page](https://example.com/body)");

    // Nothing left to title: nothing written.
    w.event(Event::Add(AddEvent::LinkTitles {
        now: now + 2000,
        id,
        titles: titles(&[("https://example.com/on", "Again")]),
        lines: vec![],
        line: None,
    }));
    w.settle();
    let notes = std::mem::take(&mut w.notes);
    assert!(!notes.contains(&SyncOp::PushSoon), "{notes:?}");
}

/// A checklist line just written takes its links' titles: that line alone, if it still says so. The
/// notes, the other lines and a trashed task's stay (RVjr348K).
// @feature:tasks.link-titles
#[test]
fn a_checklists_new_line_takes_its_links_titles() {
    let (mut w, c) = world_of("one-after-another");
    let now = c["now"].as_i64().unwrap();
    let id = quick(&mut w, now, "Pack", &json!({})).unwrap().id;
    let url = "https://example.com/on";
    let line = |text: &str, done: bool, order: &str| json!({ "fields": { "text": text, "done": done, "order": order }, "clocks": {} });
    let r = w.records.get_mut(&id).unwrap();
    let fields = &mut r.payload.as_mut().unwrap()["fields"];
    fields["body"] = json!(url);
    fields["checklist"] = json!({
        "c1": line(url, false, "a0"),
        "c2": line(&format!("Read {url}"), false, "a1"),
        "c3": line(url, false, "a2"),
        "c4": line(url, true, "a3"),
    });
    r.rev += 1;
    // What changed: the lines that have a title now, and whether it's synced.
    let send = |w: &mut World, lines: &[&str], line: Option<(Option<&str>, &str)>| {
        w.notes.clear();
        w.event(Event::Add(AddEvent::LinkTitles {
            now: now + 1000,
            id: id.clone(),
            titles: BTreeMap::from([(url.to_owned(), "Page on".to_owned())]),
            lines: lines.iter().map(|&l| l.to_owned()).collect(),
            line: line.map(|(id, text)| WrittenLine {
                id: id.map(str::to_owned),
                text: text.to_owned(),
            }),
        }));
        w.settle();
        let fields = &w.records[&id].payload.as_ref().unwrap()["fields"];
        let has = |v: &Value| {
            v.as_str()
                .unwrap()
                .contains("[Page on](https://example.com/on)")
        };
        let mut titled: Vec<&str> = ["c1", "c2", "c3", "c4"]
            .into_iter()
            .filter(|l| has(&fields["checklist"][l]["fields"]["text"]))
            .collect();
        if has(&fields["body"]) {
            titled.push("body");
        }
        (titled.join(" "), w.notes.contains(&SyncOp::PushSoon))
    };
    let read = format!("Read {url}");
    // Written on since, or gone: nothing to title, in the notes neither.
    let said = |s: &str, pushed: bool| (s.to_owned(), pushed);
    assert_eq!(send(&mut w, &[], Some((Some("c2"), url))), said("", false));
    assert_eq!(send(&mut w, &[], Some((Some("c9"), url))), said("", false));
    // The line that was written in, then one just added (the last that says so).
    assert_eq!(
        send(&mut w, &[], Some((Some("c2"), &read))),
        said("c2", true)
    );
    assert_eq!(send(&mut w, &[], Some((None, url))), said("c2 c3", true));

    let trash = |w: &mut World, at: Value| {
        let r = w.records.get_mut(&id).unwrap();
        r.payload.as_mut().unwrap()["fields"]["deletedAt"] = at;
        r.rev += 1;
    };
    trash(&mut w, json!("2026-12-14T10:00:00.000Z"));
    assert_eq!(
        send(&mut w, &[], Some((Some("c1"), url))),
        said("c2 c3", false)
    );
    trash(&mut w, Value::Null);
    // A new task: its lines, with its title and notes.
    assert_eq!(send(&mut w, &[url], None), said("c1 c2 c3 c4 body", true));
}

/// What's typed while the titles are put in stays, whichever step of it the typing comes before.
// @feature:tasks.link-titles
#[test]
fn words_typed_while_a_link_gets_its_title_stay() {
    let mut raced = 0;
    for before in 0.. {
        let (mut w, c) = world_of("one-after-another");
        let now = c["now"].as_i64().unwrap();
        let id = quick(&mut w, now, "Read https://example.com/on", &json!({}))
            .unwrap()
            .id;
        w.notes.clear();
        w.event(Event::Add(AddEvent::LinkTitles {
            now: now + 1000,
            id: id.clone(),
            titles: BTreeMap::from([("https://example.com/on".to_owned(), "Page on".to_owned())]),
            lines: vec![],
            line: None,
        }));
        for _ in 0..before {
            if w.open.is_empty() {
                break;
            }
            w.answer_next();
        }
        if w.open.is_empty() {
            break;
        }
        // Another write of the same device, or a pull: the text now has more in it.
        let r = w.records.get_mut(&id).unwrap();
        let title = r.payload.as_ref().unwrap()["fields"]["title"].clone();
        r.payload.as_mut().unwrap()["fields"]["title"] =
            json!(format!("{} and tell Anna", title.as_str().unwrap()));
        r.rev += 1;
        w.settle();
        assert_eq!(
            w.records[&id].payload.as_ref().unwrap()["fields"]["title"],
            "Read [Page on](https://example.com/on) and tell Anna",
            "typed before step {before}"
        );
        raced += 1;
    }
    assert!(raced > 3, "the read, the key and the write: {raced}");
}

const QUICK: &str = "99999999-0000-4000-8000-000000000001";
/// Work, of the fixture.
const LIST: &str = "00000000-0000-4000-8000-00000000000b";

/// `quick` as the shell sends it, with `more` on it; the task's record, by its id.
fn quick(w: &mut World, now: i64, title: &str, more: &Value) -> Option<LocalRecord> {
    let mut e =
        json!({ "feature": "add", "event": "quick", "now": now, "id": QUICK, "title": title });
    for (k, v) in more.as_object().into_iter().flatten() {
        e[k] = v.clone();
    }
    w.notes.clear();
    w.event(serde_json::from_value(e).unwrap());
    w.settle();
    added(&std::mem::take(&mut w.notes)).ok().map(|id| {
        assert_eq!(id, QUICK, "the id the shell gave it");
        w.records[&id].clone()
    })
}

fn fields(r: &LocalRecord) -> Value {
    r.payload.clone().unwrap()["fields"].clone()
}

/// Quick add over other apps (v6FsxR3e): the marks are read, the page shared with it is what the
/// title links to, the rest its description.
#[test]
fn a_quick_add_links_the_page_and_keeps_the_description() {
    let (mut w, c) = world_of("one-after-another");
    let now = c["now"].as_i64().unwrap();
    let r = quick(
        &mut w,
        now,
        "Read this tomorrow #home",
        &json!({ "body": " two\nlines ", "link": "https://example.com/a" }),
    )
    .unwrap();
    let f = fields(&r);
    assert_eq!(f["title"], "[Read this](https://example.com/a)");
    assert_eq!(f["body"], "two\nlines");
    assert_eq!(f["start"], json!({ "date": "2026-10-12", "time": null }));
    assert_eq!(f["tags"], json!(["home"]));
}

/// Sent again after a cut (the shell keeps it until it's told): one task, as it is by now.
#[test]
fn a_quick_add_sent_again_is_one_task() {
    let (mut w, c) = world_of("one-after-another");
    let now = c["now"].as_i64().unwrap();
    let first = quick(&mut w, now, "Milk", &json!({})).unwrap();
    let count = w.records.len();
    let again = quick(&mut w, now + 1000, "Milk", &json!({})).unwrap();
    assert_eq!(w.records.len(), count);
    assert_eq!(again.payload, first.payload, "not written again");
    // Deleted for good meanwhile: it doesn't come back.
    w.records.get_mut(QUICK).unwrap().payload = None;
    let gone = quick(&mut w, now + 2000, "Milk", &json!({})).unwrap();
    assert_eq!(gone.payload, None);
}

/// Written days after it was typed (the phone was off): its dates are of the day it was typed.
#[test]
fn a_quick_add_written_later_is_read_as_typed() {
    let (mut w, c) = world_of("one-after-another");
    let typed = c["now"].as_i64().unwrap();
    let day = 86_400_000;
    let r = quick(
        &mut w,
        typed + 3 * day,
        "Milk tomorrow",
        &json!({ "typed": typed }),
    )
    .unwrap();
    let f = fields(&r);
    assert_eq!(f["title"], "Milk");
    assert_eq!(f["start"], json!({ "date": "2026-10-12", "time": null }));
}

/// Nobody saw what was read: numbers that are often not a date stay the title's.
#[test]
fn a_quick_add_is_read_silently() {
    let (mut w, c) = world_of("one-after-another");
    let now = c["now"].as_i64().unwrap();
    let r = quick(&mut w, now, "Dentist 12/24", &json!({})).unwrap();
    assert_eq!(fields(&r)["title"], "Dentist 12/24");
}

/// The watch's list and day: a list that's there wins, one that's gone is the Inbox; the day
/// only without a date or deadline typed.
#[test]
fn a_quick_adds_list_and_day() {
    let start = |more: Value, title: &str| {
        let (mut w, c) = world_of("one-after-another");
        let now = c["now"].as_i64().unwrap();
        let inbox = c["made"][0]["listId"].as_str().unwrap().to_owned();
        let r = quick(&mut w, now, title, &more).unwrap();
        (r.space_id.clone(), inbox, fields(&r))
    };
    let (at, inbox, f) = start(json!({ "list": "gone", "orStart": "2026-10-11" }), "Milk");
    assert_eq!(at, inbox);
    assert_eq!(f["start"], json!({ "date": "2026-10-11", "time": null }));
    let (at, _, f) = start(
        json!({ "list": LIST, "orStart": "2026-10-11" }),
        "Milk tomorrow",
    );
    assert_eq!(at, LIST);
    assert_eq!(f["start"]["date"], "2026-10-12", "the typed date");
    let (_, _, f) = start(json!({ "orStart": "2026-10-11" }), "Report {in 5 days}");
    assert_eq!(f["start"], Value::Null, "a deadline is date enough");
    let (_, _, f) = start(json!({ "orStart": "soon" }), "Milk");
    assert_eq!(f["start"], Value::Null, "not a day");
}

/// Nothing to add: told so, so the shell lets it go.
#[test]
fn a_blank_quick_add_is_refused() {
    let (mut w, c) = world_of("one-after-another");
    let now = c["now"].as_i64().unwrap();
    assert!(quick(&mut w, now, "  ", &json!({})).is_none());
    assert!(!w.records.contains_key(QUICK));
}

/// Only marks typed, with nobody there to ask for a title: they are the title, nothing is lost.
#[test]
fn a_quick_add_of_marks_only_keeps_them_as_the_title() {
    let (mut w, c) = world_of("one-after-another");
    let now = c["now"].as_i64().unwrap();
    let f = fields(&quick(&mut w, now, " #home ", &json!({})).unwrap());
    assert_eq!(f["title"], "#home");
}
