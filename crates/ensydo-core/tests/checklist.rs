//! A task's checklist from its card (`features::checklist`, 6y2Ot1Oc) on a core whose engine a
//! [`World`] answers like a store: turning the notes into a checklist takes their checkbox lines
//! out as lines, turning it back puts the lines at the end of the notes and deletes them, a
//! line's box ticks it, and a line is edited, moved, deleted and restored (gohxtBNy).
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::checklist::Event as ChecklistEvent;
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::screens::{Event as ScreensEvent, Language};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, StorageOp, SyncOp};
use ensydo_kernel::encoding::to_base64;
use ensydo_kernel::keys::{derive_id_key, record_ids};
use ensydo_kernel::sync::engine::RecordRef;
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
    /// The device is full: no write gets there.
    full: bool,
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
            full: false,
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
            StorageOp::PutIfUnchanged { .. } if self.full => Answer::Failed {
                message: "full".into(),
            },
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
            other => panic!("not asked here: {other:?}"),
        }
    }

    /// Runs `e`; the core's notes.
    fn checklist(&mut self, e: ChecklistEvent) -> Vec<SyncOp> {
        self.notes.clear();
        self.event(Event::Checklist(e));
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

/// A world with list `l1` and task `t1` with `fields` (over a plain task's).
fn world(fields: &Value) -> World {
    let mut task = json!({
        "title": "Shop", "list": "l1", "order": "a0", "body": "",
        "checklistMode": false, "checklist": {}, "deletedAt": null,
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
    World::new("u1", NOON, &records, &json!("unset"), Some(&start))
}

/// The task's lines that aren't deleted: (text, ticked), by order.
fn lines(w: &World) -> Vec<(String, bool)> {
    let f = w.fields("t1");
    let mut l: Vec<(String, String, bool)> = f["checklist"]
        .as_object()
        .unwrap()
        .values()
        .map(|e| &e["fields"])
        .filter(|l| l["deletedAt"].is_null())
        .map(|l| {
            (
                l["order"].as_str().unwrap().to_owned(),
                l["text"].as_str().unwrap().to_owned(),
                !l["done"].is_null(),
            )
        })
        .collect();
    l.sort();
    l.into_iter().map(|(_, t, d)| (t, d)).collect()
}

/// What a checklist call wrote, from its Done; panics on an error.
fn wrote(notes: &[SyncOp]) -> Vec<String> {
    match notes.first() {
        Some(SyncOp::Done {
            call: Call::Batch { ids, .. },
            error: None,
        }) => ids.clone(),
        other => panic!("no clean Done first: {other:?}"),
    }
}

// @feature:tasks.checklist-mode
#[test]
fn the_notes_become_a_checklist_and_back() {
    let mut w = world(&json!({ "body": "On the way home\n- [ ] milk\n- [x] eggs" }));
    let on = ChecklistEvent::Mode {
        now: NOON,
        id: "t1".into(),
        on: true,
        body: None,
        was: None,
    };
    assert_eq!(wrote(&w.checklist(on.clone())), vec!["t1".to_owned()]);
    let f = w.fields("t1");
    assert_eq!(f["body"], "On the way home");
    assert_eq!(f["checklistMode"], true);
    assert_eq!(
        lines(&w),
        vec![("milk".into(), false), ("eggs".into(), true)]
    );

    // On again writes nothing.
    assert!(wrote(&w.checklist(on)).is_empty());

    let off = ChecklistEvent::Mode {
        now: NOON + 1000,
        id: "t1".into(),
        on: false,
        body: None,
        was: None,
    };
    assert_eq!(wrote(&w.checklist(off)), vec!["t1".to_owned()]);
    let f = w.fields("t1");
    assert_eq!(f["body"], "On the way home\n\n- [ ] milk\n- [x] eggs");
    assert_eq!(f["checklistMode"], false);
    assert!(lines(&w).is_empty());
}

/// Another device deleted the task while its card is open here: it stays with it, as a line does.
#[test]
fn the_notes_of_a_task_in_the_trash_become_a_checklist_too() {
    let mut w = world(&json!({ "body": "- [ ] milk", "deletedAt": "2026-12-16T10:00:00.000Z" }));
    let on = ChecklistEvent::Mode {
        now: NOON,
        id: "t1".into(),
        on: true,
        body: None,
        was: None,
    };
    assert_eq!(wrote(&w.checklist(on)), vec!["t1".to_owned()]);
    assert_eq!(w.fields("t1")["checklistMode"], true);
    assert_eq!(lines(&w), vec![("milk".into(), false)]);
}

/// Cut between two writes, the lines would be in the notes and the checklist, or in neither.
#[test]
fn turning_a_checklist_on_or_off_is_one_write() {
    for body in ["On the way home\n- [ ] milk\n- [x] eggs", "No lines"] {
        let mut w = world(&json!({ "body": body }));
        for (n, on) in [true, false].into_iter().enumerate() {
            let before = w.records["t1"].rev;
            w.checklist(ChecklistEvent::Mode {
                now: NOON + 1000 * i64::try_from(n).unwrap(),
                id: "t1".into(),
                on,
                body: None,
                was: None,
            });
            assert_eq!(w.records["t1"].rev, before + 1, "{body}, on: {on}");
            assert_eq!(w.fields("t1")["checklistMode"], on);
        }
    }
}

// @feature:tasks.checklist
#[test]
fn a_box_ticks_its_line_and_unticks_it() {
    let mut w = world(&json!({ "body": "- [ ] milk" }));
    w.checklist(ChecklistEvent::Mode {
        now: NOON,
        id: "t1".into(),
        on: true,
        body: None,
        was: None,
    });
    let id = w.fields("t1")["checklist"]
        .as_object()
        .unwrap()
        .keys()
        .next()
        .unwrap()
        .clone();
    let tick = |done| ChecklistEvent::Tick {
        now: NOON,
        id: "t1".into(),
        line: id.clone(),
        done,
    };
    assert_eq!(wrote(&w.checklist(tick(true))), vec!["t1".to_owned()]);
    assert_eq!(lines(&w), vec![("milk".into(), true)]);
    w.checklist(tick(false));
    assert_eq!(lines(&w), vec![("milk".into(), false)]);
    // A line that isn't there writes nothing.
    let gone = ChecklistEvent::Tick {
        now: NOON,
        id: "t1".into(),
        line: "nope".into(),
        done: true,
    };
    assert!(wrote(&w.checklist(gone)).is_empty());
}

#[test]
fn a_note_has_no_checklist() {
    let mut w = world(&json!({ "kind": "note", "body": "- [ ] milk" }));
    let on = ChecklistEvent::Mode {
        now: NOON,
        id: "t1".into(),
        on: true,
        body: None,
        was: None,
    };
    assert!(wrote(&w.checklist(on)).is_empty());
    assert_eq!(w.fields("t1")["body"], "- [ ] milk");
}

// @feature:tasks.checklist
#[test]
fn add_puts_a_line_after_the_others() {
    let mut w = world(&json!({ "body": "- [ ] milk" }));
    let add = |text: &str| ChecklistEvent::Add {
        now: NOON,
        id: "t1".into(),
        text: text.into(),
        after: None,
        first: false,
        line: None,
    };
    // Text by now (turned so on another device just then): a box in the notes, not nowhere
    // (wfgdxuBA).
    assert_eq!(wrote(&w.checklist(add("tea"))), vec!["t1".to_owned()]);
    assert_eq!(w.fields("t1")["body"], "- [ ] milk\n- [ ] tea");
    w.checklist(ChecklistEvent::Mode {
        now: NOON,
        id: "t1".into(),
        on: true,
        body: None,
        was: None,
    });
    assert_eq!(wrote(&w.checklist(add("  eggs "))), vec!["t1".to_owned()]);
    assert!(wrote(&w.checklist(add("   "))).is_empty());
    assert_eq!(
        lines(&w),
        vec![
            ("milk".into(), false),
            ("tea".into(), false),
            ("eggs".into(), false)
        ]
    );
}

// @feature:tasks.checklist-mode
#[test]
fn the_notes_as_typed_are_what_is_split() {
    let mut w = world(&json!({ "body": "Shop" }));
    let on = ChecklistEvent::Mode {
        now: NOON,
        id: "t1".into(),
        on: true,
        body: Some("Shop\n- [ ] milk".into()),
        was: None,
    };
    assert_eq!(wrote(&w.checklist(on)), vec!["t1".to_owned()]);
    assert_eq!(w.fields("t1")["body"], "Shop");
    assert_eq!(lines(&w), vec![("milk".into(), false)]);
}

// Both ways, a line another device wrote since the card's notes were written from is still there,
// and a box among them becomes a line too (xPVCgqqw).
// @feature:tasks.checklist-mode
#[test]
fn a_line_that_came_in_since_the_card_had_its_notes_stays() {
    let mut w = world(&json!({ "body": "Shop\nand the bank\n- [ ] eggs" }));
    let mode = |on, body: &str, was: &str| ChecklistEvent::Mode {
        now: NOON,
        id: "t1".into(),
        on,
        body: Some(body.into()),
        was: Some(was.into()),
    };
    w.checklist(mode(true, "Shop", "Shop"));
    assert_eq!(w.fields("t1")["body"], "Shop\nand the bank");
    assert_eq!(lines(&w), vec![("eggs".into(), false)]);
    w.checklist(mode(false, "Shop, soon", "Shop"));
    assert_eq!(
        w.fields("t1")["body"],
        "Shop, soon\nand the bank\n\n- [ ] eggs"
    );
}

// The save before the button, or the button's own write, didn't get there (the device is full):
// tapped again, the notes are as the card has them, with what came in since (xPVCgqqw).
// @feature:tasks.checklist-mode
#[test]
fn what_was_typed_and_not_stored_is_there_after_the_button() {
    let on = |body: &str, was: &str| ChecklistEvent::Mode {
        now: NOON,
        id: "t1".into(),
        on: true,
        body: Some(body.into()),
        was: Some(was.into()),
    };
    let typed = |text: &str, was: &str| {
        Event::Sync(SyncEvent::WriteText {
            now: NOON,
            record: RecordRef {
                space_id: "l1".into(),
                id: "t1".into(),
                key_id: String::new(),
            },
            field: "body".into(),
            text: text.into(),
            was: was.into(),
        })
    };
    for (saved, more) in [(true, ""), (true, ", tea"), (false, ""), (false, ", tea")] {
        let mut w = world(&json!({ "body": "Shop\nand the bank" }));
        w.full = true;
        if saved {
            w.event(typed("Shop, soon", "Shop"));
            w.settle();
        } else {
            w.checklist(on("Shop, soon", "Shop"));
        }
        assert_eq!(w.fields("t1")["body"], "Shop\nand the bank");
        w.full = false;
        w.checklist(on(&format!("Shop, soon{more}"), "Shop, soon"));
        assert_eq!(
            w.fields("t1")["body"],
            format!("Shop, soon{more}\nand the bank"),
            "a save before it: {saved}"
        );
        assert_eq!(w.fields("t1")["checklistMode"], true);
    }
}

// The save before the button is still on its way when the button's write is through: its checkbox
// line doesn't come back into the notes (xPVCgqqw).
// @feature:tasks.checklist-mode
#[test]
fn a_save_that_comes_after_the_button_changes_nothing() {
    for last_first in [false, true] {
        let mut w = world(&json!({ "body": "Shop" }));
        w.event(Event::Sync(SyncEvent::WriteText {
            now: NOON,
            record: RecordRef {
                space_id: "l1".into(),
                id: "t1".into(),
                key_id: String::new(),
            },
            field: "body".into(),
            text: "Shop\n- [ ] eggs".into(),
            was: "Shop".into(),
        }));
        w.event(Event::Checklist(ChecklistEvent::Mode {
            now: NOON,
            id: "t1".into(),
            on: true,
            body: Some("Shop\n- [ ] eggs".into()),
            was: Some("Shop\n- [ ] eggs".into()),
        }));
        w.settle_from(last_first);
        assert_eq!(w.fields("t1")["body"], "Shop", "last first: {last_first}");
        assert_eq!(lines(&w), vec![("eggs".into(), false)]);
    }
}

/// A checklist of `texts` (open lines) on task t1, and their IDs in order.
fn three(texts: &str) -> (World, Vec<String>) {
    let mut w = world(&json!({ "body": texts }));
    w.checklist(ChecklistEvent::Mode {
        now: NOON,
        id: "t1".into(),
        on: true,
        body: None,
        was: None,
    });
    let ids = line_ids(&w);
    (w, ids)
}

/// The IDs of the task's lines that aren't deleted, open ones first, each by order (as shown).
fn line_ids(w: &World) -> Vec<String> {
    let f = w.fields("t1");
    let mut l: Vec<(bool, String, String)> = f["checklist"]
        .as_object()
        .unwrap()
        .iter()
        .filter(|(_, e)| e["fields"]["deletedAt"].is_null())
        .map(|(id, e)| {
            let l = &e["fields"];
            (
                !l["done"].is_null(),
                l["order"].as_str().unwrap().to_owned(),
                id.clone(),
            )
        })
        .collect();
    l.sort();
    l.into_iter().map(|(_, _, id)| id).collect()
}

fn texts(w: &World) -> Vec<String> {
    lines(w).into_iter().map(|(t, _)| t).collect()
}

// @feature:tasks.checklist
#[test]
fn a_tap_on_a_line_edits_its_text() {
    let (mut w, ids) = three("- [ ] milk\n- [ ] eggs");
    let edit = |line: &str, text: &str| ChecklistEvent::Edit {
        now: NOON,
        id: "t1".into(),
        line: line.into(),
        text: text.into(),
    };
    assert_eq!(
        wrote(&w.checklist(edit(&ids[0], "oat milk"))),
        vec!["t1".to_owned()]
    );
    assert_eq!(texts(&w), vec!["oat milk", "eggs"]);
    // A pasted line break is a space: a line stays one line.
    w.checklist(edit(&ids[1], "brown\neggs"));
    assert_eq!(texts(&w), vec!["oat milk", "brown eggs"]);
    // The same text, or a line that isn't there: nothing.
    assert!(wrote(&w.checklist(edit(&ids[0], "oat milk"))).is_empty());
    assert!(wrote(&w.checklist(edit("nope", "x"))).is_empty());
}

// @feature:tasks.checklist
#[test]
fn a_drag_moves_a_line_and_the_core_works_out_its_order() {
    let (mut w, ids) = three("- [ ] a\n- [ ] b\n- [ ] c\n- [x] done");
    let mv = |line: &str, to: usize| ChecklistEvent::Move {
        now: NOON,
        id: "t1".into(),
        line: line.into(),
        to,
    };
    assert_eq!(wrote(&w.checklist(mv(&ids[2], 0))), vec!["t1".to_owned()]);
    assert_eq!(texts(&w)[..3], ["c", "a", "b"]);
    w.checklist(mv(&ids[0], 2));
    assert_eq!(texts(&w)[..3], ["c", "b", "a"]);
    // Past the end: the last open line, still above the done ones.
    w.checklist(mv(&ids[2], 9));
    assert_eq!(texts(&w), vec!["b", "a", "c", "done"]);
    // Where it is already, a done line, or one that isn't there: nothing.
    assert!(wrote(&w.checklist(mv(&ids[1], 0))).is_empty());
    assert!(wrote(&w.checklist(mv(&ids[3], 0))).is_empty());
    assert!(wrote(&w.checklist(mv("nope", 0))).is_empty());
    // Back and forth many times between the same two lines: the orders stay apart.
    for i in 0..40 {
        w.checklist(mv(&ids[usize::from(i % 2 == 0)], 1));
    }
    assert_eq!(texts(&w).len(), 4);
}

// @feature:tasks.checklist
#[test]
fn delete_takes_a_line_away_and_restore_puts_it_back_in_its_place() {
    let (mut w, ids) = three("- [ ] a\n- [ ] b\n- [ ] c");
    let delete = ChecklistEvent::Delete {
        now: NOON,
        id: "t1".into(),
        line: ids[1].clone(),
    };
    let restore = ChecklistEvent::Restore {
        now: NOON + 1000,
        id: "t1".into(),
        line: ids[1].clone(),
    };
    assert_eq!(wrote(&w.checklist(delete.clone())), vec!["t1".to_owned()]);
    assert_eq!(texts(&w), vec!["a", "c"]);
    // Twice: nothing more.
    assert!(wrote(&w.checklist(delete)).is_empty());
    assert_eq!(wrote(&w.checklist(restore.clone())), vec!["t1".to_owned()]);
    assert_eq!(texts(&w), vec!["a", "b", "c"]);
    // A line that isn't deleted isn't restored.
    assert!(wrote(&w.checklist(restore)).is_empty());
}

// @feature:tasks.checklist
#[test]
fn add_after_a_line_puts_the_new_one_right_below_it() {
    let (mut w, ids) = three("- [ ] a\n- [ ] c");
    let add = ChecklistEvent::Add {
        now: NOON,
        id: "t1".into(),
        text: "b".into(),
        after: Some(ids[0].clone()),
        first: false,
        line: None,
    };
    assert_eq!(wrote(&w.checklist(add)), vec!["t1".to_owned()]);
    assert_eq!(texts(&w), vec!["a", "b", "c"]);
}

/// Enter in a line: the shell shows the new one before it's written, and goes on typing in it and
/// below it, all sent back to back (5o1XdPt2).
// @feature:tasks.checklist-enter
#[test]
fn a_line_added_with_the_shells_id_is_edited_and_added_below_by_it() {
    let (mut w, ids) = three("- [ ] a\n- [ ] d");
    let add = |after: &str, line: &str, text: &str| ChecklistEvent::Add {
        now: NOON,
        id: "t1".into(),
        text: text.into(),
        after: Some(after.into()),
        first: false,
        line: Some(line.into()),
    };
    let edit = ChecklistEvent::Edit {
        now: NOON,
        id: "t1".into(),
        line: "new-1".into(),
        text: "b!".into(),
    };
    for e in [add(&ids[0], "new-1", "b"), edit, add("new-1", "new-2", "c")] {
        w.event(Event::Checklist(e));
    }
    w.settle_from(false);
    assert_eq!(texts(&w), vec!["a", "b!", "c", "d"]);
    // Sent once more, it isn't there twice.
    assert!(wrote(&w.checklist(add(&ids[0], "new-1", "b"))).is_empty());
    assert_eq!(texts(&w), vec!["a", "b!", "c", "d"]);
}

/// The line above a new one ticked before that says anything: it's the first, in one write.
// @feature:tasks.checklist-enter
#[test]
fn a_line_added_as_the_first_is_above_the_others() {
    let (mut w, _) = three("- [ ] b\n- [ ] c");
    let add = |text: &str| ChecklistEvent::Add {
        now: NOON,
        id: "t1".into(),
        text: text.into(),
        after: None,
        first: true,
        line: None,
    };
    assert_eq!(wrote(&w.checklist(add("a"))), vec!["t1".to_owned()]);
    assert_eq!(texts(&w), vec!["a", "b", "c"]);
    assert_eq!(wrote(&w.checklist(add("0"))), vec!["t1".to_owned()]);
    assert_eq!(texts(&w), vec!["0", "a", "b", "c"]);
}

/// Lines typed faster than each is stored stay in the order typed: each add starts from what the
/// one before it wrote, whichever of their storage requests is answered first.
#[test]
fn lines_added_back_to_back_keep_their_order() {
    for last_first in [false, true] {
        let mut w = world(&json!({ "checklistMode": true }));
        for text in ["milk", "eggs", "bread"] {
            w.event(Event::Checklist(ChecklistEvent::Add {
                now: NOON,
                id: "t1".into(),
                text: text.into(),
                after: None,
                first: false,
                line: None,
            }));
        }
        w.settle_from(last_first);
        let texts: Vec<String> = lines(&w).into_iter().map(|(t, _)| t).collect();
        assert_eq!(texts, ["milk", "eggs", "bread"], "last first: {last_first}");
    }
}

/// A date and then a time, tapped before the date is stored: the time goes on the new date.
#[test]
fn dates_edited_back_to_back_are_all_kept() {
    for last_first in [false, true] {
        let mut w = world(&json!({ "start": { "date": "2026-12-20", "time": null } }));
        for edit in [
            json!({ "edit": "start", "date": "2026-12-24" }),
            json!({ "edit": "time", "which": "start", "time": "09:00" }),
        ] {
            let mut e = json!({ "event": "edit", "now": NOON, "id": "t1" });
            e.as_object_mut()
                .unwrap()
                .extend(edit.as_object().unwrap().clone());
            w.event(Event::When(serde_json::from_value(e).unwrap()));
        }
        w.settle_from(last_first);
        assert_eq!(
            w.fields("t1")["start"],
            json!({ "date": "2026-12-24", "time": "09:00" }),
            "last first: {last_first}"
        );
    }
}

/// What the activity history on the device says was changed.
fn history(w: &World) -> Vec<String> {
    w.records
        .values()
        .filter_map(|r| r.payload.as_ref())
        .filter(|p| p["type"] == "log")
        .flat_map(|p| p["entries"].as_array().unwrap().clone())
        .filter_map(|e| e["f"].as_str().map(str::to_owned))
        .collect()
}

/// Waiting for the next sync, the history of what was done offline was in memory alone: gone
/// with the app (HAGBfzv4).
// @feature:tasks.activity
#[test]
fn an_edits_history_is_stored_without_a_sync() {
    // A flow of another feature, and a record written as it is.
    let mut w = world(&json!({ "body": "- [ ] milk" }));
    w.checklist(ChecklistEvent::Mode {
        now: NOON,
        id: "t1".into(),
        on: true,
        body: None,
        was: None,
    });
    assert!(!history(&w).is_empty());

    let mut w = world(&json!({}));
    w.event(Event::Sync(SyncEvent::Write {
        now: NOON,
        record: RecordRef {
            space_id: "l1".into(),
            id: "t1".into(),
            key_id: String::new(),
        },
        fields: json!({ "title": "Groceries" }).as_object().unwrap().clone(),
    }));
    w.settle();
    assert_eq!(history(&w), ["title"]);
}
