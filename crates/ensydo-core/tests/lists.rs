//! Making and changing lists (`features::lists`, YAFjltcK) on a core whose engine a [`World`]
//! answers like a store: New list goes after the others with its looks, Edit sets the name, icon
//! and colour, Archive and Delete set and clear `archivedAt` and `deletedAt`, and each tells
//! [`Call::Lists`] what it wrote, which the list's screen shows.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::lists::{Event as ListsEvent, Toast, Undoable};
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::screens::list::ListLook;
use ensydo_core::screens::{Event as ScreensEvent, Language, ScreenKey};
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
            other => panic!("not asked here: {other:?}"),
        }
    }

    /// Runs `e`; the core's notes, the Done first.
    fn lists(&mut self, e: ListsEvent) -> Vec<SyncOp> {
        self.notes.clear();
        self.event(Event::Lists(e));
        self.settle();
        std::mem::take(&mut self.notes)
    }

    /// Record `id`'s stored fields.
    fn fields(&self, id: &str) -> Value {
        self.records[id].payload.as_ref().unwrap()["fields"].clone()
    }

    /// The model of the screen `key`, as the shell reads it.
    fn screen(&self, key: &ScreenKey) -> Value {
        serde_json::to_value(self.core.screen(key).unwrap()).unwrap()
    }
}

fn list(id: &str, fields: &Value) -> LocalRecord {
    let mut f = json!({ "name": id, "order": id });
    f.as_object_mut()
        .unwrap()
        .extend(fields.as_object().unwrap().clone());
    LocalRecord {
        id: id.into(),
        space_id: id.into(),
        key_id: "k1".into(),
        payload: json!({ "type": "list", "schema": 4, "t": "00000000100aadev1", "fields": f })
            .as_object()
            .cloned(),
        seq: 1,
        dirty: false,
        rev: 1,
        synced: None,
        pending: None,
    }
}

fn world(records: &[LocalRecord]) -> World {
    let start =
        json!({ "zone": "Europe/Berlin", "language": { "language": "en", "dayFirst": true } });
    World::new("u1", NOON, records, &json!("unset"), Some(&start))
}

/// The Done of a lists call: what it made and wrote, and its error.
fn done(notes: &[SyncOp]) -> (Option<String>, Vec<String>, Option<String>) {
    match notes.first() {
        Some(SyncOp::Done {
            call: Call::Lists { made, ids, .. },
            error,
        }) => (made.clone(), ids.clone(), error.clone()),
        other => panic!("no lists Done first: {other:?}"),
    }
}

// @feature:lists.create
#[test]
fn a_new_list_goes_after_the_others_with_its_looks() {
    let mut w = world(&[
        list("inbox", &json!({ "inbox": true, "order": "z9" })),
        list("a1", &json!({})),
        list("a5", &json!({})),
        list("a9", &json!({ "archivedAt": "2026-12-01T00:00:00.000Z" })),
    ]);
    let notes = w.lists(ListsEvent::Create {
        now: NOON,
        name: "Groceries".into(),
        icon: Some("lucide:carrot".into()),
        color: Some("green".into()),
        board: true,
    });
    let (made, ids, error) = done(&notes);
    assert_eq!(error, None);
    let id = made.unwrap();
    assert_eq!(ids, vec![id.clone()]);
    assert!(notes.contains(&SyncOp::PushSoon));
    let f = w.fields(&id);
    assert_eq!(f["name"], "Groceries");
    assert_eq!(f["icon"], "lucide:carrot");
    assert_eq!(f["color"], "green");
    assert_eq!(f["layout"], "board");
    assert_eq!(f["forRoutine"], false);
    // After a5, the last live list that isn't the Inbox; an archived one doesn't count.
    let order = f["order"].as_str().unwrap();
    assert!(order > "a5" && order < "a9", "{order}");
    assert_eq!(w.records[&id].space_id, id);
}

// @feature:lists.create
#[test]
fn a_plain_new_list_has_no_layout_and_no_looks() {
    let mut w = world(&[]);
    let (made, _, error) = done(&w.lists(ListsEvent::Create {
        now: NOON,
        name: String::new(),
        icon: None,
        color: None,
        board: false,
    }));
    assert_eq!(error, None);
    let f = w.fields(&made.unwrap());
    assert_eq!(f["name"], "");
    assert!(f.get("layout").is_none_or(Value::is_null), "{f}");
    assert!(f["color"].is_null() && f["icon"].is_null(), "{f}");
}

// @feature:lists.edit
#[test]
fn edit_sets_the_name_icon_and_colour_and_the_screen_shows_them() {
    let mut w = world(&[list(
        "l1",
        &json!({ "color": "red", "icon": "lucide:house" }),
    )]);
    let key = ScreenKey::List {
        id: "l1".into(),
        look: ListLook::default(),
    };
    w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    w.settle();
    let shown = w.screen(&key);
    assert_eq!(shown["icon"], json!({ "kind": "lucide", "name": "house" }));
    assert_eq!(shown["color"], "red");

    let (_, ids, error) = done(&w.lists(ListsEvent::Edit {
        now: NOON,
        id: "l1".into(),
        name: Some("Home".into()),
        icon: Some(Some("emoji:🏡".into())),
        color: Some(None),
    }));
    assert_eq!((ids, error), (vec!["l1".to_owned()], None));
    let f = w.fields("l1");
    assert_eq!(
        (&f["name"], &f["icon"]),
        (&json!("Home"), &json!("emoji:🏡"))
    );
    assert!(f["color"].is_null());
    let shown = w.screen(&key);
    assert_eq!(shown["name"], "Home");
    assert_eq!(shown["icon"], json!({ "kind": "emoji", "emoji": "🏡" }));
    assert!(shown["color"].is_null());
}

// @feature:lists.edit
#[test]
fn edit_keeps_what_it_isnt_given() {
    let mut w = world(&[list("l1", &json!({ "icon": "lucide:house" }))]);
    w.lists(ListsEvent::Edit {
        now: NOON,
        id: "l1".into(),
        name: None,
        icon: None,
        color: Some(Some("blue".into())),
    });
    assert_eq!(w.fields("l1")["name"], "l1");
    assert_eq!(w.fields("l1")["color"], "blue");
    assert_eq!(w.fields("l1")["icon"], "lucide:house");
}

#[test]
fn edit_reads_null_as_clear_and_missing_as_keep() {
    let e: ListsEvent = serde_json::from_value(
        json!({ "event": "edit", "now": 1, "id": "l1", "name": "A", "color": null }),
    )
    .unwrap();
    let ListsEvent::Edit { icon, color, .. } = e else {
        panic!("not an edit")
    };
    assert_eq!((icon, color), (None, Some(None)));
}

// @feature:lists.archive
#[test]
fn archive_and_back() {
    let mut w = world(&[list("l1", &json!({}))]);
    let key = ScreenKey::List {
        id: "l1".into(),
        look: ListLook::default(),
    };
    w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    w.settle();
    w.lists(ListsEvent::Archive {
        now: NOON,
        id: "l1".into(),
        archived: true,
    });
    assert_eq!(w.fields("l1")["archivedAt"], "2026-12-16T11:00:00.000Z");
    assert_eq!(w.screen(&key)["archived"], true);
    w.lists(ListsEvent::Archive {
        now: NOON,
        id: "l1".into(),
        archived: false,
    });
    assert!(w.fields("l1")["archivedAt"].is_null());
    assert_eq!(w.screen(&key)["archived"], false);
}

// @feature:lists.delete
#[test]
fn delete_to_the_trash_and_restore() {
    let mut w = world(&[list("l1", &json!({}))]);
    let (_, ids, error) = done(&w.lists(ListsEvent::Trash {
        now: NOON,
        id: "l1".into(),
    }));
    assert_eq!((ids, error), (vec!["l1".to_owned()], None));
    assert_eq!(w.fields("l1")["deletedAt"], "2026-12-16T11:00:00.000Z");
    w.lists(ListsEvent::Restore {
        now: NOON,
        id: "l1".into(),
    });
    assert!(w.fields("l1")["deletedAt"].is_null());
}

#[test]
fn a_list_that_isnt_there_fails_and_writes_nothing() {
    let mut w = world(&[]);
    let notes = w.lists(ListsEvent::Archive {
        now: NOON,
        id: "nope".into(),
        archived: true,
    });
    let (_, ids, error) = done(&notes);
    assert!(ids.is_empty());
    assert!(error.is_some());
    assert!(!notes.contains(&SyncOp::PushSoon));
}

// Undo (YAFjltcK): an Archive's and a Delete's toast offer it, as the web's `#archive` and
// `#trash` do.

/// The toast and Undo the lists call ended with; none for none.
fn undoable(notes: &[SyncOp]) -> Option<Undoable> {
    match notes.first() {
        Some(SyncOp::Done {
            call: Call::Lists { undo, .. },
            ..
        }) => undo.clone(),
        other => panic!("no lists Done first: {other:?}"),
    }
}

fn undo(w: &mut World, u: &Undoable) -> Vec<SyncOp> {
    w.lists(ListsEvent::Undo {
        now: NOON,
        undo: u.undo,
    })
}

// @feature:lists.archive
#[test]
fn undo_of_an_archive_takes_it_out_and_of_taking_out_puts_it_back_as_it_was() {
    let at = "2026-12-01T00:00:00.000Z";
    let mut w = world(&[
        list("l1", &json!({ "name": "Work" })),
        list("l2", &json!({ "name": "", "archivedAt": at })),
    ]);
    let u = undoable(&w.lists(ListsEvent::Archive {
        now: NOON,
        id: "l1".into(),
        archived: true,
    }))
    .unwrap();
    assert_eq!(
        u.toast,
        Toast::ListArchived {
            name: "Work".into(),
            archived: true
        }
    );
    let (_, ids, error) = done(&undo(&mut w, &u));
    assert_eq!((ids, error), (vec!["l1".to_owned()], None));
    assert!(w.fields("l1")["archivedAt"].is_null());
    // Once only.
    let (_, ids, _) = done(&undo(&mut w, &u));
    assert!(ids.is_empty());

    let u = undoable(&w.lists(ListsEvent::Archive {
        now: NOON,
        id: "l2".into(),
        archived: false,
    }))
    .unwrap();
    assert_eq!(
        u.toast,
        Toast::ListArchived {
            name: String::new(),
            archived: false
        }
    );
    undo(&mut w, &u);
    assert_eq!(w.fields("l2")["archivedAt"], at);
}

// @feature:lists.delete
#[test]
fn undo_of_a_delete_brings_it_back() {
    let mut w = world(&[list("l1", &json!({ "name": "Work" }))]);
    let u = undoable(&w.lists(ListsEvent::Trash {
        now: NOON,
        id: "l1".into(),
    }))
    .unwrap();
    assert_eq!(
        u.toast,
        Toast::ListTrashed {
            name: "Work".into()
        }
    );
    undo(&mut w, &u);
    assert!(w.fields("l1")["deletedAt"].is_null());
}

#[test]
fn a_create_or_an_edit_offers_no_undo_and_the_toast_reads_as_json() {
    let mut w = world(&[list("l1", &json!({}))]);
    let notes = w.lists(ListsEvent::Edit {
        now: NOON,
        id: "l1".into(),
        name: Some("Home".into()),
        icon: None,
        color: None,
    });
    assert_eq!(undoable(&notes), None);
    let toast = Toast::ListArchived {
        name: "Work".into(),
        archived: true,
    };
    assert_eq!(
        serde_json::to_value(Undoable { undo: 3, toast }).unwrap(),
        json!({ "undo": 3, "toast": { "kind": "listArchived", "name": "Work", "archived": true } })
    );
    let undo: ListsEvent =
        serde_json::from_value(json!({ "event": "undo", "now": 1, "undo": 3 })).unwrap();
    assert_eq!(undo, ListsEvent::Undo { now: 1, undo: 3 });
}
