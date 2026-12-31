//! Making and changing lists (`features::lists`, YAFjltcK) on a core whose engine a [`World`]
//! answers like a store: New list goes after the others with its looks, Edit sets the name, icon,
//! colour and description, Archive and Delete set and clear `archivedAt` and `deletedAt`, and
//! each tells [`Call::Lists`] what it wrote, which the list's screen shows; areas (ZqLVYZTM) are
//! made, moved, archived and deleted with or without their lists, and lists moved into them.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::lists::{
    Event as ListsEvent, ExportKind, Exported, Left, Toast, Undoable,
};
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::screens::list::ListLook;
use ensydo_core::screens::views::ViewKind;
use ensydo_core::screens::{Event as ScreensEvent, Language, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, ServerOp, StorageOp, SyncOp};
use ensydo_kernel::encoding::to_base64;
use ensydo_kernel::js::stringify;
use ensydo_kernel::keys::{derive_id_key, record_ids};
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_types::payload::{NotifyLevel, ViewType, parse_payload};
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
    /// The server requests asked, as `METHOD path`.
    asked: Vec<String>,
    /// The spaces the server answers for, with their people (`GET …/members`); every other
    /// request about them is answered 200. The rest is offline.
    online: BTreeMap<String, Value>,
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
            asked: Vec::new(),
            online: BTreeMap::new(),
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
                // Offline but for the spaces `online` names (a list into an area asks for its
                // people).
                Effect::Server(ServerOp::Fetch {
                    method, path, body, ..
                }) => {
                    let method = format!("{method:?}").to_uppercase();
                    self.asked.push(format!("{method} {path}"));
                    let space = path
                        .strip_prefix("/spaces/")
                        .and_then(|p| p.split('/').next());
                    match space.and_then(|id| self.online.get(id)) {
                        // A key's rotation syncs before and after.
                        None if !self.online.is_empty() && path.starts_with("/sync/") => {
                            self.sync(path, body)
                        }
                        // Taken before someone is removed: nothing waits.
                        None if !self.online.is_empty() && path == "/shares" => Answer::Response {
                            status: 200,
                            body: br#"{"shares":[],"requests":[]}"#.to_vec(),
                        },
                        Some(people) => Answer::Response {
                            status: 200,
                            body: if path.ends_with("/members") {
                                serde_json::to_vec(people).unwrap()
                            } else {
                                b"{}".to_vec()
                            },
                        },
                        None => Answer::Failed {
                            message: "offline".into(),
                        },
                    }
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

    /// The sync endpoints, online: every push accepted, a pull brings the spaces the last one saw.
    fn sync(&mut self, path: &str, body: &[u8]) -> Answer {
        use ensydo_types::protocol::{Accepted, PullResponse, PushRequest, PushResponse};
        use ensydo_types::wire::{decode_wire, encode_wire};
        let body = if path == "/sync/push" {
            let request: PushRequest = decode_wire(body).unwrap();
            let accepted = request
                .records
                .iter()
                .map(|r| Accepted {
                    space_id: r.space_id.clone(),
                    id: r.id.clone(),
                    seq: 2,
                })
                .collect();
            encode_wire(&PushResponse {
                accepted,
                conflicts: vec![],
                purged: vec![],
                deleted_spaces: vec![],
                refused: None,
                full: None,
                paused: None,
            })
        } else {
            let mut spaces: Vec<Value> = self
                .meta
                .get("spaces")
                .map(|s| serde_json::from_str(s).unwrap())
                .unwrap_or_default();
            spaces.push(json!({ "id": "u1", "kind": "personal", "role": "owner", "members": 1 }));
            encode_wire(&PullResponse {
                pushed: Vec::new(),
                spaces: serde_json::from_value(json!(spaces)).unwrap(),
                records: vec![],
                purged: vec![],
                cursors: ensydo_types::js::Record(vec![]),
                more: false,
                epoch: Some("e1".into()),
                restart: None,
                shares: None,
                identity: None,
                trash: None,
            })
        };
        Answer::Response {
            status: 200,
            body: body.unwrap(),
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
        sent: Vec::new(),
    }
}

fn item(id: &str, list: &str, fields: &Value) -> LocalRecord {
    let mut f = json!({ "kind": "task", "title": id, "order": id, "listId": list });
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

fn world(records: &[LocalRecord]) -> World {
    let start =
        json!({ "zone": "Europe/Berlin", "language": { "language": "en", "dayFirst": true } });
    World::new("u1", NOON, records, &json!("unset"), Some(&start))
}

/// The Done of a lists call: what it made and wrote, and its error.
fn done(notes: &[SyncOp]) -> (Option<String>, Vec<String>, Option<String>) {
    // (Online, a sync's status may come first.)
    notes
        .iter()
        .find_map(|n| match n {
            SyncOp::Done {
                call: Call::Lists { made, ids, .. },
                error,
            } => Some((made.clone(), ids.clone(), error.clone())),
            _ => None,
        })
        .unwrap_or_else(|| panic!("no lists Done: {notes:?}"))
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
        template: None,
        into: None,
        for_routine: false,
    });
    assert!(matches!(
        notes.first(),
        Some(SyncOp::Done {
            call: Call::Lists {
                made_area: false,
                made_inbox: false,
                made_filter: false,
                ..
            },
            ..
        })
    ));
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
        template: None,
        into: None,
        for_routine: false,
    }));
    assert_eq!(error, None);
    let f = w.fields(&made.unwrap());
    assert_eq!(f["name"], "");
    assert!(f.get("layout").is_none_or(Value::is_null), "{f}");
    assert!(f["color"].is_null() && f["icon"].is_null(), "{f}");
}

// A routine's Share makes a list of its own for it (tlVB9U2o): marked, so it's never a list
// in the sidebar, and without looks.
#[test]
fn a_list_made_for_a_routine_is_marked_and_has_no_looks() {
    let mut w = world(&[list("a5", &json!({}))]);
    let notes = w.lists(ListsEvent::Create {
        now: NOON,
        name: "Read".into(),
        icon: None,
        color: None,
        board: false,
        template: None,
        into: None,
        for_routine: true,
    });
    let (made, ids, error) = done(&notes);
    assert_eq!(error, None);
    let id = made.unwrap();
    assert_eq!(ids, vec![id.clone()]);
    let f = w.fields(&id);
    assert_eq!(f["name"], "Read");
    assert_eq!(f["forRoutine"], true);
    assert!(f.get("color").is_none_or(Value::is_null), "{f}");
    assert!(f["order"].as_str().unwrap() > "a5");
    // The shell sends it as JSON, the flag left out for a plain list.
    let e: ListsEvent = serde_json::from_value(json!({
        "event": "create", "now": 1, "name": "Read", "forRoutine": true,
    }))
    .unwrap();
    assert!(matches!(
        e,
        ListsEvent::Create {
            for_routine: true,
            ..
        }
    ));
    let plain = serde_json::to_value(ListsEvent::Create {
        now: 1,
        name: String::new(),
        icon: None,
        color: None,
        board: false,
        template: None,
        into: None,
        for_routine: false,
    })
    .unwrap();
    assert!(plain.get("forRoutine").is_none(), "{plain}");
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
        description: None,
        was: None,
        marked: None,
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
        description: None,
        was: None,
        marked: None,
    });
    assert_eq!(w.fields("l1")["name"], "l1");
    assert_eq!(w.fields("l1")["color"], "blue");
    assert_eq!(w.fields("l1")["icon"], "lucide:house");
}

/// List `id`'s place in Browse's model, wherever it shows.
fn place_in(browse: &Value, id: &str) -> Option<Value> {
    match browse {
        Value::Object(o) if o.get("id") == Some(&json!(id)) && o.contains_key("count") => {
            Some(browse.clone())
        }
        Value::Object(o) => o.values().find_map(|v| place_in(v, id)),
        Value::Array(a) => a.iter().find_map(|v| place_in(v, id)),
        _ => None,
    }
}

fn edit_marked(w: &mut World, color: Option<Option<String>>, marked: Option<bool>) {
    let (_, _, error) = done(&w.lists(ListsEvent::Edit {
        now: NOON,
        id: "l1".into(),
        name: None,
        icon: None,
        color,
        description: None,
        was: None,
        marked,
    }));
    assert_eq!(error, None);
}

// Edit list's "Show the list colour on its tasks" (the web's ListEditor `marked`): on, the tint
// is the list's colour, and follows a new colour, the switch given or not; an older list's own
// tint stays while its colour doesn't change; off, none. Browse says whether it's on.
// @feature:lists.color-on-tasks
#[test]
fn edit_marks_a_lists_tasks_with_its_colour_and_browse_says_so() {
    let mut w = world(&[list("l1", &json!({ "color": "red" }))]);
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Browse,
    }));
    w.settle();
    let marked =
        |w: &World| place_in(&w.screen(&ScreenKey::Browse), "l1").unwrap()["marked"] == json!(true);
    assert!(!marked(&w));

    edit_marked(&mut w, None, Some(true));
    assert_eq!(w.fields("l1")["tint"], "red");
    assert!(marked(&w));
    // A new colour: the tint follows it.
    edit_marked(&mut w, Some(Some("blue".into())), Some(true));
    assert_eq!(w.fields("l1")["tint"], "blue");
    // The switch not given: the tint follows a new colour all the same.
    edit_marked(&mut w, Some(Some("green".into())), None);
    assert_eq!(w.fields("l1")["tint"], "green");
    // No colour any more: the tint stays, one of its own now, also when that's saved again.
    for marked in [None, Some(true)] {
        edit_marked(&mut w, Some(None), marked);
        assert!(w.fields("l1")["color"].is_null());
        assert_eq!(w.fields("l1")["tint"], "green");
    }
    // The next colour takes it along.
    edit_marked(&mut w, Some(Some("pink".into())), None);
    assert_eq!(w.fields("l1")["tint"], "pink");
    // Off: none.
    edit_marked(&mut w, None, Some(false));
    assert!(w.fields("l1")["tint"].is_null());
    assert!(!marked(&w));
    // And a new colour doesn't mark them.
    edit_marked(&mut w, Some(Some("red".into())), None);
    assert!(w.fields("l1")["tint"].is_null());
}

#[test]
fn an_edit_reads_marked_and_leaves_it_out_when_not_given() {
    let e: ListsEvent = serde_json::from_value(
        json!({ "event": "edit", "now": 1, "id": "l1", "color": "red", "marked": true }),
    )
    .unwrap();
    let ListsEvent::Edit { marked, .. } = &e else {
        panic!("not an edit")
    };
    assert_eq!(*marked, Some(true));
    let plain = ListsEvent::Edit {
        now: 1,
        id: "l1".into(),
        name: None,
        icon: None,
        color: None,
        description: None,
        was: None,
        marked: None,
    };
    assert!(
        serde_json::to_value(&plain)
            .unwrap()
            .get("marked")
            .is_none()
    );
}

#[test]
fn edit_reads_null_as_clear_and_missing_as_keep() {
    let e: ListsEvent = serde_json::from_value(
        json!({ "event": "edit", "now": 1, "id": "l1", "name": "A", "color": null }),
    )
    .unwrap();
    let ListsEvent::Edit {
        icon,
        color,
        description,
        ..
    } = e
    else {
        panic!("not an edit")
    };
    assert_eq!((icon, color, description), (None, Some(None), None));
    let e: ListsEvent = serde_json::from_value(
        json!({ "event": "edit", "now": 1, "id": "l1", "description": null }),
    )
    .unwrap();
    let ListsEvent::Edit { description, .. } = e else {
        panic!("not an edit")
    };
    assert_eq!(description, Some(None));
}

// @feature:lists.edit
#[test]
fn edit_sets_the_description_and_the_screen_shows_it() {
    let mut w = world(&[list("l1", &json!({ "color": "red" }))]);
    let key = ScreenKey::List {
        id: "l1".into(),
        look: ListLook::default(),
    };
    w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    w.settle();
    // None yet: the model leaves it out.
    assert!(w.screen(&key).get("description").is_none());

    let (_, ids, error) = done(&w.lists(ListsEvent::Edit {
        now: NOON,
        id: "l1".into(),
        name: None,
        icon: None,
        color: None,
        description: Some(Some("**Weekly** chores".into())),
        was: None,
        marked: None,
    }));
    assert_eq!((ids, error), (vec!["l1".to_owned()], None));
    let f = w.fields("l1");
    assert_eq!(
        (&f["description"], &f["name"], &f["color"]),
        (&json!("**Weekly** chores"), &json!("l1"), &json!("red"))
    );
    assert_eq!(w.screen(&key)["description"], "**Weekly** chores");

    // Emptied, as the web's field saves it: `""`.
    w.lists(ListsEvent::Edit {
        now: NOON,
        id: "l1".into(),
        name: None,
        icon: None,
        color: None,
        description: Some(Some(String::new())),
        was: None,
        marked: None,
    });
    assert_eq!(w.fields("l1")["description"], "");
    assert!(w.screen(&key).get("description").is_none());

    // `null` clears it, to the same.
    w.lists(ListsEvent::Edit {
        now: NOON,
        id: "l1".into(),
        name: None,
        icon: None,
        color: None,
        description: Some(None),
        was: None,
        marked: None,
    });
    assert_eq!(w.fields("l1")["description"], "");
    let json = stringify(&Value::Object(w.records["l1"].payload.clone().unwrap()));
    assert!(parse_payload(&json, NOON).is_ok(), "{json}");
    assert!(w.screen(&key).get("description").is_none());
}

/// A description typed over a text that changed since (another device's line, not on the screen
/// yet) keeps that line (xPVCgqqw).
// @feature:notes.list-description
#[test]
fn a_description_typed_over_an_older_one_keeps_what_came_in_since() {
    let mut w = world(&[list("l1", &json!({ "description": "Milk\nEggs" }))]);
    for (was, text, is) in [
        ("Milk", "Oat milk", "Oat milk\nEggs"),
        ("Oat milk", "Oat milk\nTea", "Oat milk\nEggs\nTea"),
        // Its last line taken out here, the other's stays.
        ("Oat milk\nTea", "Oat milk", "Oat milk\nEggs"),
    ] {
        let (_, _, error) = done(&w.lists(ListsEvent::Edit {
            now: NOON,
            id: "l1".into(),
            name: None,
            icon: None,
            color: None,
            description: Some(Some(text.into())),
            was: Some(was.into()),
            marked: None,
        }));
        assert_eq!(error, None);
        assert_eq!(w.fields("l1")["description"], is, "{was:?} -> {text:?}");
    }
}

/// A saved filter of `u1`'s, in the personal space under the master key.
fn filter(id: &str, fields: &Value) -> LocalRecord {
    let mut f = json!({
        "name": id, "order": id,
        "rules": { "tags": [], "lists": [], "priorities": [], "status": "open" },
    });
    f.as_object_mut()
        .unwrap()
        .extend(fields.as_object().unwrap().clone());
    LocalRecord {
        id: id.into(),
        space_id: "u1".into(),
        key_id: "master".into(),
        payload: json!({ "type": "filter", "schema": 4, "t": "00000000100aadev1", "fields": f })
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

// @feature:notes.list-description
#[test]
fn describe_filter_sets_a_saved_filters_description_and_its_view_shows_it() {
    let mut w = world(&[
        list("l1", &json!({})),
        filter("f1", &json!({ "description": "" })),
    ]);
    let key = ScreenKey::View {
        view: ViewKind::Filter { id: "f1".into() },
        look: ListLook::default(),
    };
    w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    w.settle();
    assert_eq!(w.screen(&key)["name"], "f1");
    assert!(w.screen(&key).get("description").is_none());

    let e: ListsEvent = serde_json::from_value(json!({
        "event": "describeFilter", "now": NOON, "id": "f1", "description": "**Focus** first",
    }))
    .unwrap();
    let notes = w.lists(e);
    let (_, ids, error) = done(&notes);
    assert_eq!((ids, error), (vec!["f1".to_owned()], None));
    assert!(notes.contains(&SyncOp::PushSoon));
    let f = w.fields("f1");
    assert_eq!(
        (&f["description"], &f["name"]),
        (&json!("**Focus** first"), &json!("f1"))
    );
    assert!(w.records["f1"].dirty);
    assert_eq!(w.screen(&key)["description"], "**Focus** first");

    // Emptied, as the web's field saves it: `""`, and the view shows none.
    w.lists(ListsEvent::DescribeFilter {
        now: NOON,
        id: "f1".into(),
        description: String::new(),
        was: None,
    });
    assert_eq!(w.fields("f1")["description"], "");
    assert!(w.screen(&key).get("description").is_none());

    // One that isn't there fails and writes nothing.
    let (_, ids, error) = done(&w.lists(ListsEvent::DescribeFilter {
        now: NOON,
        id: "nope".into(),
        description: "x".into(),
        was: None,
    }));
    assert!(ids.is_empty());
    assert!(error.is_some());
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
        with_lists: false,
    });
    assert_eq!(w.fields("l1")["archivedAt"], "2026-12-16T11:00:00.000Z");
    assert_eq!(w.screen(&key)["archived"], true);
    w.lists(ListsEvent::Archive {
        now: NOON,
        id: "l1".into(),
        archived: false,
        with_lists: false,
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
        with_lists: false,
    }));
    assert_eq!((ids, error), (vec!["l1".to_owned()], None));
    assert_eq!(w.fields("l1")["deletedAt"], "2026-12-16T11:00:00.000Z");
    w.lists(ListsEvent::Restore {
        now: NOON,
        id: "l1".into(),
    });
    assert!(w.fields("l1")["deletedAt"].is_null());
}

// @feature:lists.archive
#[test]
fn the_archive_lists_archived_lists_and_takes_one_out() {
    let mut w = world(&[
        list("l1", &json!({ "icon": "lucide:house", "color": "blue" })),
        list("l2", &json!({})),
        item("t1", "l1", &json!({})),
        item(
            "t2",
            "l1",
            &json!({ "completedAt": "2026-12-15T10:00:00.000Z" }),
        ),
    ]);
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Archive,
    }));
    w.settle();
    assert_eq!(w.screen(&ScreenKey::Archive)["lists"], json!([]));
    w.lists(ListsEvent::Archive {
        now: NOON,
        id: "l1".into(),
        archived: true,
        with_lists: false,
    });
    assert_eq!(
        w.screen(&ScreenKey::Archive),
        json!({ "screen": "archive", "lists": [{
            "id": "l1", "name": "l1", "icon": { "kind": "lucide", "name": "house" },
            "color": "blue", "tasks": 1
        }] })
    );
    w.lists(ListsEvent::Archive {
        now: NOON,
        id: "l1".into(),
        archived: false,
        with_lists: false,
    });
    assert_eq!(w.screen(&ScreenKey::Archive)["lists"], json!([]));
}

// @feature:lists.delete
#[test]
fn the_trash_lists_deleted_lists_with_days_left_and_restores_one() {
    let mut w = world(&[
        list("l1", &json!({})),
        list(
            "r1",
            &json!({ "forRoutine": true, "deletedAt": "2026-12-16T11:00:00.000Z" }),
        ),
        list("old", &json!({ "deletedAt": "2026-11-20T11:00:00.000Z" })),
        item("t1", "l1", &json!({})),
        item(
            "t2",
            "l1",
            &json!({ "completedAt": "2026-12-15T10:00:00.000Z" }),
        ),
    ]);
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Trash,
    }));
    w.settle();
    w.lists(ListsEvent::Trash {
        now: NOON,
        id: "l1".into(),
        with_lists: false,
    });
    let lists = w.screen(&ScreenKey::Trash)["lists"].clone();
    let shown: Vec<(String, u64, u64)> = lists
        .as_array()
        .unwrap()
        .iter()
        .map(|l| {
            (
                l["id"].as_str().unwrap().to_owned(),
                l["tasks"].as_u64().unwrap(),
                l["daysLeft"].as_u64().unwrap(),
            )
        })
        .collect();
    // Newest deletion first, as `trashedLists`; the routine's list isn't one to the user.
    assert_eq!(
        shown,
        vec![("l1".to_owned(), 2, 30), ("old".to_owned(), 0, 4)]
    );
    w.lists(ListsEvent::Restore {
        now: NOON,
        id: "l1".into(),
    });
    let lists = w.screen(&ScreenKey::Trash)["lists"].clone();
    assert_eq!(lists.as_array().unwrap().len(), 1);
    assert_eq!(lists[0]["id"], "old");
}

#[test]
fn a_list_that_isnt_there_fails_and_writes_nothing() {
    let mut w = world(&[]);
    let notes = w.lists(ListsEvent::Archive {
        now: NOON,
        id: "nope".into(),
        archived: true,
        with_lists: false,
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
    let notes = w.lists(ListsEvent::Undo {
        now: NOON,
        undo: u.undo,
    });
    // Its end names the Undo it answers, so the shell knows its own reply.
    assert!(
        notes.iter().any(|n| matches!(
            n,
            SyncOp::Done { call: Call::Lists { undid: Some(x), .. }, .. } if *x == u.undo
        )),
        "{notes:?}"
    );
    notes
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
        with_lists: false,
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
        with_lists: false,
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
        with_lists: false,
    }))
    .unwrap();
    assert_eq!(
        u.toast,
        Toast::ListTrashed {
            name: "Work".into(),
            inside: false,
        }
    );
    undo(&mut w, &u);
    assert!(w.fields("l1")["deletedAt"].is_null());
}

// @feature:lists.duplicate
#[test]
fn duplicate_puts_a_copy_with_the_open_tasks_below_the_list_and_undo_trashes_it() {
    let mut w = world(&[
        list("inbox", &json!({ "inbox": true, "order": "z9" })),
        list("a1", &json!({ "name": "Work", "icon": "lucide:house" })),
        list("a5", &json!({})),
        list("a9", &json!({ "archivedAt": "2026-12-01T00:00:00.000Z" })),
        item("t1", "a1", &json!({})),
        item("t2", "a1", &json!({ "assignee": "u2" })),
        item(
            "t3",
            "a1",
            &json!({ "completedAt": "2026-12-01T00:00:00.000Z" }),
        ),
    ]);
    let notes = w.lists(ListsEvent::Duplicate {
        now: NOON,
        id: "a1".into(),
        name: "Work (copy)".into(),
    });
    let (made, ids, error) = done(&notes);
    assert_eq!(error, None);
    let id = made.unwrap();
    // The copy and its two tasks, which the screens read again.
    assert!(ids.contains(&id) && ids.len() == 3, "{ids:?}");
    assert!(notes.contains(&SyncOp::PushSoon));
    let f = w.fields(&id);
    assert_eq!(f["name"], "Work (copy)");
    assert_eq!(f["icon"], "lucide:house");
    // Right below the list: between it and the next one.
    let order = f["order"].as_str().unwrap();
    assert!(order > "a1" && order < "a5", "{order}");
    // The open tasks came along; the done one stayed, and so did the assignee.
    let copied: Vec<_> = w
        .records
        .values()
        .filter(|r| r.space_id == id && r.payload.as_ref().unwrap()["type"] == "item")
        .collect();
    assert_eq!(copied.len(), 2);
    let u = undoable(&notes).unwrap();
    assert_eq!(
        u.toast,
        Toast::ListDuplicated {
            of: "a1".into(),
            count: 2,
            left: vec![Left::Done, Left::Assignees],
        }
    );
    assert_eq!(
        serde_json::to_value(&u.toast).unwrap(),
        json!({ "kind": "listDuplicated", "of": "a1", "count": 2, "left": ["done", "assignees"] })
    );
    // Undo moves the copy to the trash; the original stays.
    let (_, ids, error) = done(&undo(&mut w, &u));
    assert_eq!((ids, error), (vec![id.clone()], None));
    assert!(w.fields(&id)["deletedAt"].is_string());
    assert!(w.fields("a1")["deletedAt"].is_null());
}

// @feature:lists.duplicate
#[test]
fn the_inboxs_copy_goes_after_the_last_list_and_a_list_not_shown_fails() {
    let mut w = world(&[
        list("inbox", &json!({ "inbox": true, "order": "a3" })),
        list("a1", &json!({})),
        list("a5", &json!({})),
        item("t1", "inbox", &json!({})),
    ]);
    let notes = w.lists(ListsEvent::Duplicate {
        now: NOON,
        id: "inbox".into(),
        name: "Inbox (copy)".into(),
    });
    let (made, _, error) = done(&notes);
    assert_eq!(error, None);
    let f = w.fields(&made.unwrap());
    assert_eq!(f["inbox"], Value::Null);
    let order = f["order"].as_str().unwrap();
    assert!(order > "a5", "{order}");

    let notes = w.lists(ListsEvent::Duplicate {
        now: NOON,
        id: "nope".into(),
        name: "x".into(),
    });
    let (made, ids, error) = done(&notes);
    assert_eq!((made, ids.is_empty()), (None, true));
    assert!(error.is_some());
    assert!(undoable(&notes).is_none());
}

/// The export a lists call's Done names (its kind, on every end of an Export).
fn export_of(notes: &[SyncOp]) -> Option<ExportKind> {
    match notes.first() {
        Some(SyncOp::Done {
            call: Call::Lists { export, .. },
            ..
        }) => *export,
        other => panic!("no lists Done first: {other:?}"),
    }
}

/// The file a lists call's Done carries.
fn exported(notes: &[SyncOp]) -> Option<Exported> {
    match notes.first() {
        Some(SyncOp::Done {
            call: Call::Lists { exported, .. },
            ..
        }) => exported.clone(),
        other => panic!("no lists Done first: {other:?}"),
    }
}

// @feature:lists.export
#[test]
fn export_writes_the_whole_list_as_json_or_csv_with_its_name_and_writes_nothing() {
    let mut w = world(&[
        list("inbox", &json!({ "inbox": true, "order": "a0" })),
        list("area", &json!({ "kind": "area", "order": "a1" })),
        list(
            "a1",
            &json!({ "name": "Work: \"Q4\", plans", "parent": "area", "order": "a2" }),
        ),
        item(
            "t1",
            "a1",
            &json!({ "title": "Open, one", "body": "two\nlines" }),
        ),
        item(
            "t2",
            "a1",
            &json!({ "completedAt": "2026-08-01T00:00:00.000Z", "priority": 3 }),
        ),
        item(
            "t3",
            "a1",
            &json!({ "deletedAt": "2026-12-01T00:00:00.000Z" }),
        ),
    ]);
    let notes = w.lists(ListsEvent::Export {
        now: NOON,
        id: "a1".into(),
        kind: ExportKind::Json,
    });
    let (made, ids, error) = done(&notes);
    assert_eq!((made, ids.is_empty(), error), (None, true, None));
    assert!(!notes.contains(&SyncOp::PushSoon));
    assert_eq!(export_of(&notes), Some(ExportKind::Json));
    let file = exported(&notes).unwrap();
    assert_eq!(file.kind, ExportKind::Json);
    assert_eq!(file.name, "Work Q4 , plans-2026-12-16.json");
    assert!(file.text.ends_with("}\n"));
    let data: Value = serde_json::from_str(&file.text).unwrap();
    assert_eq!(data["exportedAt"], "2026-12-16T11:00:00.000Z");
    assert_eq!(data["scope"], "list");
    let l = &data["lists"][0];
    assert_eq!((&l["id"], &l["parent"]), (&json!("a1"), &json!("area")));
    // Open, done long ago and trashed: every task, in the list's order.
    let tasks: Vec<_> = l["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| {
            (
                t["id"].clone(),
                t["completed"].clone(),
                t["trashed"].clone(),
            )
        })
        .collect();
    assert_eq!(
        tasks,
        vec![
            (json!("t1"), json!(false), json!(false)),
            (json!("t2"), json!(true), json!(false)),
            (json!("t3"), json!(false), json!(true)),
        ]
    );

    let notes = w.lists(ListsEvent::Export {
        now: NOON,
        id: "a1".into(),
        kind: ExportKind::Csv,
    });
    assert_eq!(export_of(&notes), Some(ExportKind::Csv));
    let file = exported(&notes).unwrap();
    assert_eq!(file.kind, ExportKind::Csv);
    assert_eq!(file.name, "Work Q4 , plans-2026-12-16.csv");
    let csv = file.text.strip_prefix('\u{feff}').unwrap();
    let lines: Vec<_> = csv.split("\r\n").collect();
    assert_eq!(lines.len(), 5, "{csv}");
    assert!(lines[0].starts_with("ID,Parent ID,List,"));
    assert!(
        lines[1].starts_with(
            "t1,,\"Work: \"\"Q4\"\", plans\",,task,\"Open, one\",\"two\nlines\",open,"
        )
    );
    assert!(lines[2].contains(",completed,2026-08-01T00:00:00.000Z,"));
    assert!(lines[2].contains(",high,"));
    assert!(lines[3].contains(",trashed,"));
    assert_eq!(lines[4], "");
    assert_eq!(
        serde_json::to_value(
            &w.lists(ListsEvent::Export {
                now: NOON,
                id: "inbox".into(),
                kind: ExportKind::Csv,
            })[0]
        )
        .unwrap()["call"]["exported"]["name"],
        "Inbox-2026-12-16.csv"
    );
}

// @feature:lists.export
#[test]
fn exporting_a_list_not_shown_fails_with_no_file() {
    let mut w = world(&[list("a1", &json!({}))]);
    let notes = w.lists(ListsEvent::Export {
        now: NOON,
        id: "nope".into(),
        kind: ExportKind::Json,
    });
    let (_, ids, error) = done(&notes);
    assert!(ids.is_empty());
    assert!(error.unwrap().contains("nope"));
    assert_eq!(exported(&notes), None);
    // It still names the export: the shell knows the failure as the export's, and its kind.
    assert_eq!(export_of(&notes), Some(ExportKind::Json));
    assert_eq!(
        serde_json::to_value(&notes[0]).unwrap()["call"]["export"],
        "json"
    );
    // The shell's JSON for the event.
    let e: ListsEvent =
        serde_json::from_value(json!({ "event": "export", "now": 1, "id": "a1", "kind": "csv" }))
            .unwrap();
    assert_eq!(
        e,
        ListsEvent::Export {
            now: 1,
            id: "a1".into(),
            kind: ExportKind::Csv,
        }
    );
}

/// A record of the user's own space (`u1`), of `kind`.
fn own(id: &str, kind: &str, fields: &Value) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: "u1".into(),
        key_id: "master".into(),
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

// @feature:backup.export-json
#[test]
fn export_all_writes_every_list_and_habit_as_one_json_file_and_writes_nothing() {
    let mut w = world(&[
        list("inbox", &json!({ "inbox": true, "order": "a0" })),
        list("a1", &json!({ "name": "Work", "order": "a1" })),
        list(
            "old",
            &json!({ "order": "a2", "archivedAt": "2026-12-01T00:00:00.000Z" }),
        ),
        list(
            "bin",
            &json!({ "order": "a3", "deletedAt": "2026-12-02T00:00:00.000Z" }),
        ),
        list("routine", &json!({ "order": "a4", "forRoutine": true })),
        item("t1", "a1", &json!({ "title": "Open" })),
        item(
            "t2",
            "a1",
            &json!({ "completedAt": "2026-08-01T00:00:00.000Z" }),
        ),
        item("t3", "bin", &json!({})),
        item("t4", "routine", &json!({})),
        own(
            "c1",
            "habitCategory",
            &json!({ "name": "Health", "order": "a0" }),
        ),
        own(
            "h1",
            "habit",
            &json!({
                "name": "Walk", "goal": { "per": "day", "count": 1 }, "order": "a0",
                "startDate": "2026-12-01",
            }),
        ),
        own(
            "p1",
            "habitPrefs",
            &json!({ "habit": "h1", "category": "c1" }),
        ),
        own(
            "h2",
            "habit",
            &json!({
                "name": "Old", "goal": { "per": "day", "count": 1 }, "order": "a1",
                "startDate": "2026-01-01",
            }),
        ),
        own(
            "p2",
            "habitPrefs",
            &json!({ "habit": "h2", "archivedAt": "2026-06-01T00:00:00.000Z" }),
        ),
    ]);
    let notes = w.lists(ListsEvent::ExportAll { now: NOON });
    let (made, ids, error) = done(&notes);
    assert_eq!((made, ids.is_empty(), error), (None, true, None));
    assert!(!notes.contains(&SyncOp::PushSoon));
    assert_eq!(export_of(&notes), Some(ExportKind::Json));
    let file = exported(&notes).unwrap();
    assert_eq!(file.kind, ExportKind::Json);
    assert_eq!(file.name, "ensydo-2026-12-16.json");
    assert!(file.text.ends_with("}\n"));
    let data: Value = serde_json::from_str(&file.text).unwrap();
    assert_eq!(
        (&data["format"], &data["scope"], &data["exportedAt"]),
        (
            &json!("ensydo-export"),
            &json!("all"),
            &json!("2026-12-16T11:00:00.000Z")
        )
    );
    // Archived and trashed lists too, not the routine's.
    let lists: Vec<_> = data["lists"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l["id"].as_str().unwrap())
        .collect();
    assert_eq!(lists, ["inbox", "a1", "old", "bin"]);
    let tasks: Vec<_> = data["lists"][1]["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["id"].as_str().unwrap())
        .collect();
    assert_eq!(tasks, ["t1", "t2"]);
    assert_eq!(data["lists"][3]["tasks"][0]["id"], "t3");
    // Every habit, archived ones too, with its category's name.
    let habits: Vec<_> = data["habits"]
        .as_array()
        .unwrap()
        .iter()
        .map(|h| {
            (
                h["id"].clone(),
                h["category"].clone(),
                h["archivedAt"].is_null(),
            )
        })
        .collect();
    assert_eq!(
        habits,
        vec![
            (json!("h1"), json!("Health"), true),
            (json!("h2"), json!(null), false),
        ]
    );
    // The shell's JSON for the event.
    let e: ListsEvent = serde_json::from_value(json!({ "event": "exportAll", "now": 1 })).unwrap();
    assert_eq!(e, ListsEvent::ExportAll { now: 1 });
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
        description: None,
        was: None,
        marked: None,
    });
    assert_eq!(undoable(&notes), None);
    // Only an Export's end names one.
    assert_eq!(export_of(&notes), None);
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

fn section(id: &str, list: &str, name: &str, order: &str) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: list.into(),
        key_id: "k1".into(),
        payload: json!({ "type": "section", "schema": 4, "t": "00000000100aadev1",
                         "fields": { "name": name, "order": order } })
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

/// A list with sections A, B and C, its screen shown.
fn sectioned() -> (World, ScreenKey) {
    let mut w = world(&[
        list("l1", &json!({})),
        section("a", "l1", "A", "a0"),
        section("b", "l1", "B", "a1"),
        section("c", "l1", "C", "a2"),
    ]);
    let key = ScreenKey::List {
        id: "l1".into(),
        look: ListLook::default(),
    };
    w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    w.settle();
    (w, key)
}

fn names(w: &World, key: &ScreenKey) -> Vec<String> {
    w.screen(key)["sections"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["name"].as_str().unwrap().to_owned())
        .collect()
}

// @feature:sections.manage
#[test]
fn a_sections_rename_shows_on_the_list() {
    let (mut w, key) = sectioned();
    let (_, ids, error) = done(&w.lists(ListsEvent::RenameSection {
        now: NOON,
        id: "b".into(),
        name: " Later ".into(),
    }));
    assert_eq!((ids, error), (vec!["b".to_owned()], None));
    assert_eq!(names(&w, &key), ["A", "Later", "C"]);
    let (_, ids, _) = done(&w.lists(ListsEvent::RenameSection {
        now: NOON,
        id: "b".into(),
        name: "  ".into(),
    }));
    assert!(ids.is_empty());
    let (_, ids, _) = done(&w.lists(ListsEvent::RenameSection {
        now: NOON,
        id: "b".into(),
        name: "Later ".into(),
    }));
    assert!(ids.is_empty(), "the same name: no write");
    assert_eq!(names(&w, &key), ["A", "Later", "C"]);
}

// @feature:sections.manage
#[test]
fn a_section_moves_up_and_down_between_its_neighbours() {
    let (mut w, key) = sectioned();
    w.lists(ListsEvent::MoveSection {
        now: NOON,
        id: "c".into(),
        up: true,
    });
    assert_eq!(names(&w, &key), ["A", "C", "B"]);
    w.lists(ListsEvent::MoveSection {
        now: NOON,
        id: "c".into(),
        up: true,
    });
    assert_eq!(names(&w, &key), ["C", "A", "B"]);
    w.lists(ListsEvent::MoveSection {
        now: NOON,
        id: "a".into(),
        up: false,
    });
    assert_eq!(names(&w, &key), ["C", "B", "A"]);
}

#[test]
fn the_first_section_doesnt_go_up_nor_the_last_down() {
    let (mut w, key) = sectioned();
    for (id, up) in [("a", true), ("c", false)] {
        let notes = w.lists(ListsEvent::MoveSection {
            now: NOON,
            id: id.into(),
            up,
        });
        let (_, ids, error) = done(&notes);
        assert!(ids.is_empty() && error.is_none(), "{id} {ids:?} {error:?}");
        assert!(!notes.contains(&SyncOp::PushSoon));
    }
    assert_eq!(names(&w, &key), ["A", "B", "C"]);
}

#[test]
fn a_deleted_section_is_left_out_of_a_move() {
    let (mut w, key) = sectioned();
    w.lists(ListsEvent::DeleteSection {
        now: NOON,
        id: "b".into(),
    });
    w.lists(ListsEvent::MoveSection {
        now: NOON,
        id: "c".into(),
        up: true,
    });
    assert_eq!(names(&w, &key), ["C", "A"]);
}

// @feature:sections.manage
#[test]
fn a_section_deleted_and_back() {
    let (mut w, key) = sectioned();
    let notes = w.lists(ListsEvent::DeleteSection {
        now: NOON,
        id: "b".into(),
    });
    let (_, ids, error) = done(&notes);
    assert_eq!((ids, error), (vec!["b".to_owned()], None));
    assert_eq!(w.fields("b")["deletedAt"], "2026-12-16T11:00:00.000Z");
    assert_eq!(names(&w, &key), ["A", "C"]);
    // Its toast's Undo brings it back, once.
    let u = undoable(&notes).unwrap();
    assert_eq!(u.toast, Toast::SectionDeleted);
    let (_, ids, error) = done(&undo(&mut w, &u));
    assert_eq!((ids, error), (vec!["b".to_owned()], None));
    assert_eq!(names(&w, &key), ["A", "B", "C"]);
    let (_, ids, _) = done(&undo(&mut w, &u));
    assert!(ids.is_empty());
}

#[test]
fn a_section_that_isnt_there_fails() {
    let (mut w, _) = sectioned();
    let (_, ids, error) = done(&w.lists(ListsEvent::MoveSection {
        now: NOON,
        id: "nope".into(),
        up: true,
    }));
    assert!(ids.is_empty());
    assert!(error.is_some());
}

#[test]
fn a_section_without_an_order_comes_last_and_moves_up() {
    let mut no_order = section("d", "l1", "D", "");
    no_order.payload.as_mut().unwrap()["fields"]
        .as_object_mut()
        .unwrap()
        .remove("order");
    let mut w = world(&[
        list("l1", &json!({})),
        section("a", "l1", "A", "a0"),
        section("b", "l1", "B", "a1"),
        no_order,
    ]);
    let key = ScreenKey::List {
        id: "l1".into(),
        look: ListLook::default(),
    };
    w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    w.settle();
    assert_eq!(names(&w, &key), ["A", "B", "D"]);
    let (_, _, error) = done(&w.lists(ListsEvent::MoveSection {
        now: NOON,
        id: "d".into(),
        up: true,
    }));
    assert_eq!(error, None);
    assert_eq!(names(&w, &key), ["A", "D", "B"]);
}

#[test]
fn the_heads_say_which_section_is_first_and_last() {
    let (w, key) = sectioned();
    let heads: Vec<(bool, bool)> = w.screen(&key)["parts"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|p| p["head"]["kind"] == "section")
        .map(|p| (p["head"]["first"] == true, p["head"]["last"] == true))
        .collect();
    assert_eq!(heads, [(true, false), (false, false), (false, true)]);
}

/// Adds a section named `name` beside `beside` (`before` it, else after), else at the end; its
/// Done's new section, the records written and the error.
fn add_section(
    w: &mut World,
    list: &str,
    name: &str,
    beside: Option<&str>,
    before: bool,
) -> (Option<String>, Vec<String>, Option<String>) {
    let notes = w.lists(ListsEvent::AddSection {
        now: NOON,
        list: list.into(),
        name: name.into(),
        beside: beside.map(str::to_owned),
        before,
    });
    let section = match notes.first() {
        Some(SyncOp::Done {
            call: Call::Lists { added, .. },
            ..
        }) => added.clone(),
        other => panic!("no lists Done first: {other:?}"),
    };
    let (made, ids, error) = done(&notes);
    assert_eq!(made, None, "no list made");
    if !ids.is_empty() {
        assert!(notes.contains(&SyncOp::PushSoon));
    }
    (section, ids, error)
}

// @feature:board.columns
#[test]
fn a_new_section_goes_left_of_the_first() {
    let (mut w, key) = sectioned();
    let (section, ids, error) = add_section(&mut w, "l1", "New", Some("a"), true);
    let id = section.unwrap();
    assert_eq!((ids, error), (vec![id.clone()], None));
    assert_eq!(w.fields(&id)["name"], "New");
    assert!(w.fields(&id)["order"].as_str().unwrap() < "a0");
    assert_eq!(names(&w, &key), ["New", "A", "B", "C"]);
}

// @feature:board.columns
#[test]
fn a_new_section_goes_between_two() {
    let (mut w, key) = sectioned();
    add_section(&mut w, "l1", "Right of A", Some("a"), false);
    assert_eq!(names(&w, &key), ["A", "Right of A", "B", "C"]);
    add_section(&mut w, "l1", "Left of C", Some("c"), true);
    assert_eq!(names(&w, &key), ["A", "Right of A", "B", "Left of C", "C"]);
}

// @feature:board.columns
#[test]
fn a_new_section_goes_right_of_the_last_or_at_the_end() {
    let (mut w, key) = sectioned();
    add_section(&mut w, "l1", "Right of C", Some("c"), false);
    assert_eq!(names(&w, &key), ["A", "B", "C", "Right of C"]);
    add_section(&mut w, "l1", "End", None, false);
    assert_eq!(names(&w, &key), ["A", "B", "C", "Right of C", "End"]);
    // (one beside a section that isn't there goes at the end too, as the web's)
    add_section(&mut w, "l1", "Gone", Some("nope"), true);
    assert_eq!(names(&w, &key).last().unwrap(), "Gone");
}

#[test]
fn a_new_section_in_an_empty_list_is_its_first() {
    let mut w = world(&[list("l1", &json!({}))]);
    let (section, ids, error) = add_section(&mut w, "l1", "New", None, false);
    assert_eq!((ids, error), (vec![section.clone().unwrap()], None));
    assert_eq!(w.records[&section.unwrap()].space_id, "l1");
}

// The list screen says which lists take a new section, so the shell offers Add section only there.
// @feature:board.columns
#[test]
fn the_list_screen_says_whether_it_can_get_a_section() {
    let mut w = world(&[
        list("l1", &json!({})),
        list("inbox", &json!({ "inbox": true })),
        list("area", &json!({ "kind": "area" })),
    ]);
    for (id, can) in [("l1", true), ("inbox", false), ("area", false)] {
        let key = ScreenKey::List {
            id: id.into(),
            look: ListLook::default(),
        };
        w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
        w.settle();
        assert_eq!(w.screen(&key)["canAddSection"], can, "{id}");
    }
}

#[test]
fn the_inbox_and_an_area_get_no_new_section() {
    let mut w = world(&[
        list("inbox", &json!({ "inbox": true })),
        list("area", &json!({ "kind": "area" })),
    ]);
    for id in ["inbox", "area"] {
        let (section, ids, error) = add_section(&mut w, id, "New", None, false);
        assert_eq!((section, ids, error), (None, vec![], None), "{id}");
    }
    let (section, ids, error) = add_section(&mut w, "nope", "New", None, false);
    assert!(section.is_none() && ids.is_empty() && error.is_some());
}

#[test]
fn an_add_section_reads_as_json() {
    let e: ListsEvent = serde_json::from_value(
        json!({ "event": "addSection", "now": 1, "list": "l1", "name": "New", "beside": "a", "before": true }),
    )
    .unwrap();
    assert_eq!(
        e,
        ListsEvent::AddSection {
            now: 1,
            list: "l1".into(),
            name: "New".into(),
            beside: Some("a".into()),
            before: true,
        }
    );
    let e: ListsEvent = serde_json::from_value(
        json!({ "event": "addSection", "now": 1, "list": "l1", "name": "" }),
    )
    .unwrap();
    assert!(matches!(
        e,
        ListsEvent::AddSection {
            beside: None,
            before: false,
            ..
        }
    ));
}

// Areas (ZqLVYZTM): an area is a list record with `kind: 'area'`; a list is inside one through
// its own `parent` (a shared area) or this user's placement record (their own).

/// An area record.
fn area(id: &str) -> LocalRecord {
    list(id, &json!({ "kind": "area" }))
}

/// The last pull saw these spaces: `(id, role, members)`.
fn spaces(w: &mut World, spaces: &[(&str, &str, u32)]) {
    let spaces: Vec<Value> = spaces
        .iter()
        .map(|(id, role, members)| {
            json!({ "id": id, "kind": "list", "role": role, "members": members })
        })
        .collect();
    w.meta
        .insert("spaces".into(), serde_json::to_string(&spaces).unwrap());
}

/// This user's placement of list `id`: `Some(parent)` (null for none), `None` when there's none.
fn placed(w: &World, id: &str) -> Option<Value> {
    w.records.values().find_map(|r| {
        let p = r.payload.as_ref()?;
        (p["type"] == "placement" && p["fields"]["list"] == id)
            .then(|| p["fields"].get("parent").cloned().unwrap_or(Value::Null))
    })
}

fn order(w: &World, id: &str) -> String {
    w.fields(id)["order"].as_str().unwrap().to_owned()
}

/// The ids of the stored areas.
fn areas_of(w: &World) -> Vec<String> {
    w.records
        .values()
        .filter(|r| {
            r.payload
                .as_ref()
                .is_some_and(|p| p["type"] == "list" && p["fields"]["kind"] == "area")
        })
        .map(|r| r.id.clone())
        .collect()
}

fn create_area(w: &mut World, name: &str) -> String {
    let notes = w.lists(ListsEvent::CreateArea {
        now: NOON,
        name: name.into(),
        icon: Some("lucide:briefcase".into()),
        color: Some("blue".into()),
        personal_name: "Personal".into(),
    });
    let (made, _, error) = done(&notes);
    assert_eq!(error, None);
    // Said to be an area, so the shell doesn't open it as a list.
    assert!(matches!(
        notes.first(),
        Some(SyncOp::Done {
            call: Call::Lists {
                made_area: true,
                ..
            },
            ..
        })
    ));
    made.unwrap()
}

// @feature:areas.manage
#[test]
fn a_new_area_comes_after_a_personal_one_made_first_then_after_the_areas() {
    let mut w = world(&[
        list("inbox", &json!({ "inbox": true, "order": "z9" })),
        list("l1", &json!({ "order": "a5" })),
    ]);
    let work = create_area(&mut w, "Work");
    let made = areas_of(&w);
    assert_eq!(made.len(), 2, "{made:?}");
    let personal = made.iter().find(|a| **a != work).unwrap().clone();
    let p = w.fields(&personal);
    assert_eq!(
        (&p["name"], &p["icon"], &p["color"]),
        (&json!("Personal"), &json!("lucide:house"), &json!("teal"))
    );
    // "Personal" first among the lists; the new area after it.
    assert!(order(&w, &personal) < order(&w, "l1"));
    let f = w.fields(&work);
    assert_eq!(
        (&f["name"], &f["kind"], &f["icon"], &f["color"]),
        (
            &json!("Work"),
            &json!("area"),
            &json!("lucide:briefcase"),
            &json!("blue")
        )
    );
    assert!(order(&w, &work) > order(&w, &personal));
    // A second: no other "Personal", after the last area.
    let home = create_area(&mut w, "Home");
    assert_eq!(areas_of(&w).len(), 3);
    assert!(order(&w, &home) > order(&w, &work));
}

// @feature:areas.manage
#[test]
fn an_area_is_renamed_and_recoloured_like_a_list() {
    let mut w = world(&[area("a1")]);
    let (_, ids, error) = done(&w.lists(ListsEvent::Edit {
        now: NOON,
        id: "a1".into(),
        name: Some("Garden".into()),
        icon: Some(Some("emoji:🌱".into())),
        color: Some(None),
        description: None,
        was: None,
        marked: None,
    }));
    assert_eq!((ids, error), (vec!["a1".to_owned()], None));
    let f = w.fields("a1");
    assert_eq!(
        (&f["name"], &f["icon"], &f["color"], &f["kind"]),
        (
            &json!("Garden"),
            &json!("emoji:🌱"),
            &Value::Null,
            &json!("area")
        )
    );
}

// @feature:areas.manage
#[test]
fn an_area_moves_among_the_users_own_areas() {
    let mut w = world(&[area("a1"), area("a2"), area("a3"), area("b0")]);
    // b0 is someone else's: it stays where it is and isn't counted.
    spaces(&mut w, &[("b0", "editor", 2)]);
    let (_, _, error) = done(&w.lists(ListsEvent::MoveArea {
        now: NOON,
        id: "a3".into(),
        to: 0,
    }));
    assert_eq!(error, None);
    assert!(order(&w, "a3") < order(&w, "a1"));
    assert_eq!(order(&w, "b0"), "b0");
    let (_, _, error) = done(&w.lists(ListsEvent::MoveArea {
        now: NOON,
        id: "b0".into(),
        to: 0,
    }));
    assert_eq!(error.as_deref(), Some("No area b0"));
}

// @feature:areas.move-list
#[test]
fn a_list_into_an_area_of_the_users_own_is_placed_there_for_them_alone() {
    let mut w = world(&[
        area("a1"),
        area("a2"),
        list("l1", &json!({})),
        list("l2", &json!({ "parent": "a2", "order": "a5" })),
    ]);
    // To the end of a2's lists (the ⋯'s Move to).
    let (_, _, error) = done(&w.lists(ListsEvent::MoveToArea {
        now: NOON,
        id: "l1".into(),
        area: Some("a2".into()),
        to: None,
        stop: false,
    }));
    assert_eq!(error, None);
    assert_eq!(placed(&w, "l1"), Some(json!("a2")));
    assert!(w.fields("l1").get("parent").is_none_or(Value::is_null));
    assert!(order(&w, "l1") > order(&w, "l2"));
    // Dragged to the top of a2.
    w.lists(ListsEvent::MoveToArea {
        now: NOON,
        id: "l1".into(),
        area: Some("a2".into()),
        to: Some(0),
        stop: false,
    });
    assert!(order(&w, "l1") < order(&w, "l2"));
    // Out of it: no area.
    w.lists(ListsEvent::MoveToArea {
        now: NOON,
        id: "l1".into(),
        area: None,
        to: None,
        stop: false,
    });
    assert_eq!(placed(&w, "l1"), Some(Value::Null));
}

/// Browse's areas, each with the lists it shows.
fn browsed(w: &World) -> Vec<(String, Vec<String>)> {
    let ids = |v: &Value| v["id"].as_str().map(str::to_owned);
    w.screen(&ScreenKey::Browse)["areas"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|a| {
            let lists = a["lists"].as_array().unwrap();
            Some((ids(a)?, lists.iter().filter_map(ids).collect()))
        })
        .collect()
}

// The user's own area is kept in their placement of the list, a record of its own: without it
// among what was written, the screens went on showing the list where it was (K5EMCfye).
// @feature:areas.move-list
#[test]
fn the_screens_show_a_list_in_its_new_area_at_once() {
    let at = |a1: &[&str], a2: &[&str]| {
        let of = |l: &[&str]| l.iter().map(|&x| x.to_owned()).collect::<Vec<_>>();
        vec![("a1".to_owned(), of(a1)), ("a2".to_owned(), of(a2))]
    };
    let mut w = world(&[area("a1"), area("a2"), list("l1", &json!({}))]);
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Browse,
    }));
    w.settle();
    assert_eq!(browsed(&w), at(&["l1"], &[]));
    w.lists(ListsEvent::MoveToArea {
        now: NOON,
        id: "l1".into(),
        area: Some("a2".into()),
        to: None,
        stop: false,
    });
    assert_eq!(browsed(&w), at(&[], &["l1"]));
    // A new one made there.
    let (made, ..) = done(&w.lists(ListsEvent::Create {
        now: NOON,
        name: "Garden".into(),
        icon: None,
        color: None,
        board: false,
        template: None,
        into: Some("a2".into()),
        for_routine: false,
    }));
    let made = made.unwrap();
    assert_eq!(browsed(&w), at(&[], &["l1", &made]));
    // Its area deleted without them, they go to the one that's left.
    w.lists(ListsEvent::Trash {
        now: NOON,
        id: "a2".into(),
        with_lists: false,
    });
    assert_eq!(browsed(&w), at(&["l1", &made], &[])[..1]);
}

// @feature:areas.move-list
#[test]
fn a_list_into_a_shared_area_gets_its_parent_for_everyone_and_out_of_it_loses_it() {
    let mut w = world(&[area("s1"), list("l1", &json!({}))]);
    spaces(&mut w, &[("s1", "owner", 2)]);
    let (_, ids, error) = done(&w.lists(ListsEvent::MoveToArea {
        now: NOON,
        id: "l1".into(),
        area: Some("s1".into()),
        to: None,
        stop: false,
    }));
    assert_eq!(error, None);
    assert!(ids.contains(&"l1".to_owned()));
    // The area's people were asked for (offline here: shared the next time it's moved).
    assert!(
        w.asked.iter().any(|p| p.ends_with("/spaces/s1/members")),
        "{:?}",
        w.asked
    );
    assert_eq!(w.fields("l1")["parent"], "s1");
    assert_eq!(placed(&w, "l1"), Some(Value::Null));
    w.lists(ListsEvent::MoveToArea {
        now: NOON,
        id: "l1".into(),
        area: None,
        to: None,
        stop: false,
    });
    assert!(w.fields("l1")["parent"].is_null());
    assert_eq!(placed(&w, "l1"), Some(Value::Null));
}

// "Stop sharing" to a move out of the shared area that shares it: the list leaves the area,
// then its people are asked for to remove them (offline here: the move stays, the error says why
// and the Done names the list, so the shell can point to its Share sheet).
// @feature:areas.share-confirm
#[test]
fn a_list_moved_out_of_its_shared_area_with_stop_asks_for_its_people_to_remove_them() {
    let mut w = world(&[
        area("s1"),
        list("l1", &json!({ "parent": "s1", "sharedParent": "s1" })),
    ]);
    spaces(&mut w, &[("s1", "owner", 2), ("l1", "owner", 2)]);
    let notes = w.lists(ListsEvent::MoveToArea {
        now: NOON,
        id: "l1".into(),
        area: None,
        to: None,
        stop: true,
    });
    let (_, ids, error) = done(&notes);
    assert!(w.fields("l1")["parent"].is_null());
    assert!(ids.contains(&"l1".to_owned()), "{ids:?}");
    assert_eq!(w.asked, ["GET /spaces/l1/members"]);
    assert_eq!(error.as_deref(), Some("unreachable"));
    assert!(notes.iter().any(|n| matches!(
        n,
        SyncOp::Done { call: Call::Lists { unshare: Some(l), .. }, .. } if l == "l1"
    )));
}

/// `l1`, the user's, shared through area `s1` with Bob (`u2`) and Carol invited (`u3`); the
/// server answers for `l1`.
fn shared_through_its_area(more: &[LocalRecord]) -> World {
    let mut records = vec![
        area("s1"),
        list("l1", &json!({ "parent": "s1", "sharedParent": "s1" })),
    ];
    records.extend_from_slice(more);
    let mut w = world(&records);
    spaces(&mut w, &[("s1", "owner", 2), ("l1", "owner", 2)]);
    let person =
        |id: &str, role: &str| json!({ "id": id, "email": null, "publicKey": "", "role": role });
    w.online.insert(
        "l1".into(),
        json!({
            "members": [person("u1", "owner"), person("u2", "editor")],
            "invited": [{ "id": "u3", "email": "carol@example.com", "publicKey": "",
                          "role": "viewer", "invitedBy": "u1" }],
        }),
    );
    w
}

// Online, Stop sharing removes everyone in the list and withdraws the invitations, the user
// aside (`confirmAreaMove('stop')`).
// @feature:areas.share-confirm
#[test]
fn stop_sharing_removes_its_members_and_invited_but_not_the_user() {
    let mut w = shared_through_its_area(&[]);
    let (_, ids, error) = done(&w.lists(ListsEvent::MoveToArea {
        now: NOON,
        id: "l1".into(),
        area: None,
        to: None,
        stop: true,
    }));
    assert_eq!(error, None, "{:?}", w.asked);
    assert!(w.fields("l1")["parent"].is_null());
    assert!(ids.contains(&"l1".to_owned()), "{ids:?}");
    let removed: Vec<&str> = w
        .asked
        .iter()
        .filter_map(|a| a.strip_prefix("DELETE /spaces/l1/members/"))
        .collect();
    assert_eq!(removed, ["u2", "u3"], "{:?}", w.asked);
}

// A list shared inside it whose people can't be removed (offline for it): the Remove flow's
// code, for the shell to word.
// @feature:areas.share-confirm
#[test]
fn stop_sharing_that_leaves_them_in_a_list_inside_says_still_in_lists() {
    let mut w =
        shared_through_its_area(&[list("l2", &json!({ "parent": "l1", "sharedParent": "l1" }))]);
    let (_, _, error) = done(&w.lists(ListsEvent::MoveToArea {
        now: NOON,
        id: "l1".into(),
        area: None,
        to: None,
        stop: true,
    }));
    assert_eq!(error.as_deref(), Some("still_in_lists"), "{:?}", w.asked);
}

// Stop sharing only answers the question a move asks: the user's own list out of the shared area
// that shares it. Any other `stop` fails before anything moves or anyone is asked for.
// @feature:areas.share-confirm
#[test]
fn stop_is_refused_for_a_move_that_doesnt_leave_a_shared_area_of_the_users() {
    // Not shared through an area; someone else's; into the area that shares it.
    type Case<'a> = (&'a str, &'a [(&'a str, &'a str, u32)], Option<&'a str>);
    let cases: [Case<'_>; 4] = [
        ("l3", &[("s1", "owner", 2)], None),
        ("l4", &[("a1", "owner", 1), ("l4", "owner", 1)], Some("s1")),
        ("l1", &[("s1", "owner", 2), ("l1", "editor", 2)], None),
        ("l1", &[("s1", "owner", 2), ("l1", "owner", 2)], Some("s1")),
    ];
    for (id, roles, to) in cases {
        let mut w = world(&[
            area("s1"),
            area("a1"),
            list("l1", &json!({ "parent": "s1", "sharedParent": "s1" })),
            list("l3", &json!({})),
            list("l4", &json!({ "parent": "a1", "sharedParent": "a1" })),
        ]);
        spaces(&mut w, roles);
        let parent = w.fields(id)["parent"].clone();
        let (_, ids, error) = done(&w.lists(ListsEvent::MoveToArea {
            now: NOON,
            id: id.into(),
            area: to.map(Into::into),
            to: None,
            stop: true,
        }));
        assert!(
            error
                .as_deref()
                .is_some_and(|e| e.starts_with("Can't stop sharing")),
            "{id} {to:?}: {error:?}"
        );
        assert_eq!(w.fields(id)["parent"], parent, "{id} {to:?}");
        assert!(ids.is_empty(), "{id} {to:?}: {ids:?}");
        assert!(w.asked.is_empty(), "{id} {to:?}: {:?}", w.asked);
    }
}

// @feature:areas.move-list
#[test]
fn a_list_the_user_only_views_moves_for_them_but_keeps_its_order() {
    let mut w = world(&[
        area("a1"),
        list("l1", &json!({})),
        list("l2", &json!({ "parent": "a1" })),
    ]);
    spaces(&mut w, &[("l1", "viewer", 2)]);
    let (_, _, error) = done(&w.lists(ListsEvent::MoveToArea {
        now: NOON,
        id: "l1".into(),
        area: Some("a1".into()),
        to: Some(0),
        stop: false,
    }));
    assert_eq!(error, None);
    assert_eq!(placed(&w, "l1"), Some(json!("a1")));
    assert_eq!(order(&w, "l1"), "l1");
}

/// An area a1 with l1 and l2 in it (theirs: a1's own `parent`), and l3 elsewhere.
fn area_with_lists() -> World {
    world(&[
        area("a1"),
        list("l1", &json!({ "parent": "a1" })),
        list("l2", &json!({ "parent": "a1" })),
        list("l3", &json!({})),
    ])
}

// @feature:areas.archive-delete
#[test]
fn an_area_archived_with_its_lists_takes_them_along_and_brings_them_back() {
    let mut w = area_with_lists();
    let at = "2026-12-16T11:00:00.000Z";
    let u = undoable(&w.lists(ListsEvent::Archive {
        now: NOON,
        id: "a1".into(),
        archived: true,
        with_lists: true,
    }))
    .unwrap();
    for id in ["a1", "l1", "l2"] {
        assert_eq!(w.fields(id)["archivedAt"], at, "{id}");
    }
    assert!(w.fields("l3").get("archivedAt").is_none_or(Value::is_null));
    // Undo takes them all out again.
    undo(&mut w, &u);
    for id in ["a1", "l1", "l2"] {
        assert!(w.fields(id)["archivedAt"].is_null(), "{id}");
    }
    // Archived again, and l2 archived on its own before: taking the area out brings back only
    // the lists archived with it.
    w.lists(ListsEvent::Archive {
        now: NOON - 1000,
        id: "l2".into(),
        archived: true,
        with_lists: false,
    });
    w.lists(ListsEvent::Archive {
        now: NOON,
        id: "a1".into(),
        archived: true,
        with_lists: true,
    });
    assert_eq!(w.fields("l2")["archivedAt"], "2026-12-16T10:59:59.000Z");
    let u = undoable(&w.lists(ListsEvent::Archive {
        now: NOON,
        id: "a1".into(),
        archived: false,
        with_lists: false,
    }))
    .unwrap();
    assert!(w.fields("a1")["archivedAt"].is_null());
    assert!(w.fields("l1")["archivedAt"].is_null());
    assert_eq!(w.fields("l2")["archivedAt"], "2026-12-16T10:59:59.000Z");
    // Its Undo puts both back in the archive.
    undo(&mut w, &u);
    assert_eq!(w.fields("a1")["archivedAt"], at);
    assert_eq!(w.fields("l1")["archivedAt"], at);
}

// @feature:areas.archive-delete
#[test]
fn undo_for_an_area_brings_back_what_is_left_of_it() {
    // The area itself, its first list and its last: deleted for good on another device since.
    for gone in ["a1", "l1", "l2"] {
        for trash in [true, false] {
            let mut w = area_with_lists();
            let (field, event) = if trash {
                let id = "a1".into();
                let event = ListsEvent::Trash {
                    now: NOON,
                    id,
                    with_lists: true,
                };
                ("deletedAt", event)
            } else {
                let id = "a1".into();
                let event = ListsEvent::Archive {
                    now: NOON,
                    id,
                    archived: true,
                    with_lists: true,
                };
                ("archivedAt", event)
            };
            let u = undoable(&w.lists(event)).unwrap();
            w.records.remove(gone);
            let (_, ids, error) = done(&undo(&mut w, &u));
            assert_eq!(error, None, "{gone}");
            let left: Vec<&str> = ["a1", "l1", "l2"]
                .into_iter()
                .filter(|id| *id != gone)
                .collect();
            assert_eq!(ids, left);
            for id in left {
                assert!(w.fields(id)[field].is_null(), "{id} without {gone}");
            }
            assert!(!w.records.contains_key(gone));
            // Once only.
            let (_, ids, error) = done(&undo(&mut w, &u));
            assert_eq!((ids, error), (Vec::new(), None));
        }
    }
}

// @feature:areas.archive-delete
#[test]
fn undo_for_an_area_says_so_when_nothing_is_left_of_it() {
    let mut w = area_with_lists();
    let u = undoable(&w.lists(ListsEvent::Trash {
        now: NOON,
        id: "a1".into(),
        with_lists: true,
    }))
    .unwrap();
    for id in ["a1", "l1", "l2"] {
        w.records.remove(id);
    }
    // And again at a second tap.
    for _ in 0..2 {
        let (_, ids, error) = done(&undo(&mut w, &u));
        assert_eq!((ids, error), (Vec::new(), Some("No list a1".to_owned())));
    }
}

// @feature:areas.archive-delete
#[test]
fn an_area_archived_without_its_lists_lets_them_out_first() {
    let mut w = area_with_lists();
    let u = undoable(&w.lists(ListsEvent::Archive {
        now: NOON,
        id: "a1".into(),
        archived: true,
        with_lists: false,
    }))
    .unwrap();
    assert_eq!(w.fields("a1")["archivedAt"], "2026-12-16T11:00:00.000Z");
    for id in ["l1", "l2"] {
        assert!(
            w.fields(id).get("archivedAt").is_none_or(Value::is_null),
            "{id}"
        );
        assert!(w.fields(id)["parent"].is_null(), "{id}");
    }
    // Undo brings the area back; its lists stay out (as on the web).
    undo(&mut w, &u);
    assert!(w.fields("a1")["archivedAt"].is_null());
    assert!(w.fields("l1")["parent"].is_null());
}

// @feature:areas.archive-delete
#[test]
fn an_area_deleted_with_its_lists_takes_them_and_theirs_to_the_trash_and_back() {
    let mut w = world(&[
        area("a1"),
        list("l1", &json!({ "parent": "a1" })),
        list("l1a", &json!({ "parent": "l1" })),
        list("l3", &json!({})),
    ]);
    let notes = w.lists(ListsEvent::Trash {
        now: NOON,
        id: "a1".into(),
        with_lists: true,
    });
    let u = undoable(&notes).unwrap();
    assert_eq!(
        u.toast,
        Toast::ListTrashed {
            name: "a1".into(),
            inside: true,
        }
    );
    for id in ["a1", "l1", "l1a"] {
        assert_eq!(
            w.fields(id)["deletedAt"],
            "2026-12-16T11:00:00.000Z",
            "{id}"
        );
    }
    assert!(w.fields("l3").get("deletedAt").is_none_or(Value::is_null));
    undo(&mut w, &u);
    for id in ["a1", "l1", "l1a"] {
        assert!(w.fields(id)["deletedAt"].is_null(), "{id}");
    }
}

// @feature:areas.archive-delete
#[test]
fn an_area_deleted_without_its_lists_lets_them_out_first() {
    let mut w = area_with_lists();
    let u = undoable(&w.lists(ListsEvent::Trash {
        now: NOON,
        id: "a1".into(),
        with_lists: false,
    }))
    .unwrap();
    assert_eq!(
        u.toast,
        Toast::ListTrashed {
            name: "a1".into(),
            inside: false,
        }
    );
    assert_eq!(w.fields("a1")["deletedAt"], "2026-12-16T11:00:00.000Z");
    for id in ["l1", "l2"] {
        assert!(
            w.fields(id).get("deletedAt").is_none_or(Value::is_null),
            "{id}"
        );
        assert!(w.fields(id)["parent"].is_null(), "{id}");
    }
    // Undo brings the area back, not its lists into it.
    undo(&mut w, &u);
    assert!(w.fields("a1")["deletedAt"].is_null());
    assert!(w.fields("l1")["parent"].is_null());
}

#[test]
fn the_area_events_read_as_json_with_their_defaults() {
    let e: ListsEvent = serde_json::from_value(json!({
        "event": "moveToArea", "now": NOON, "id": "l1", "area": "a1",
    }))
    .unwrap();
    assert_eq!(
        e,
        ListsEvent::MoveToArea {
            now: NOON,
            id: "l1".into(),
            area: Some("a1".into()),
            to: None,
            stop: false,
        }
    );
    let e: ListsEvent =
        serde_json::from_value(json!({ "event": "trash", "now": NOON, "id": "l1" })).unwrap();
    assert_eq!(
        e,
        ListsEvent::Trash {
            now: NOON,
            id: "l1".into(),
            with_lists: false,
        }
    );
    let toast = Toast::ListTrashed {
        name: "A".into(),
        inside: true,
    };
    assert_eq!(
        serde_json::to_value(&toast).unwrap(),
        json!({ "kind": "listTrashed", "name": "A", "inside": true })
    );
}

// @feature:lists.delete
#[test]
fn a_list_deleted_with_its_lists_takes_those_inside_and_theirs() {
    let mut w = world(&[
        list("l1", &json!({})),
        list("l1a", &json!({ "parent": "l1" })),
        list("l1b", &json!({ "parent": "l1a" })),
        list("l2", &json!({})),
    ]);
    let u = undoable(&w.lists(ListsEvent::Trash {
        now: NOON,
        id: "l1".into(),
        with_lists: true,
    }))
    .unwrap();
    assert_eq!(
        u.toast,
        Toast::ListTrashed {
            name: "l1".into(),
            inside: true,
        }
    );
    for id in ["l1", "l1a", "l1b"] {
        assert_eq!(
            w.fields(id)["deletedAt"],
            "2026-12-16T11:00:00.000Z",
            "{id}"
        );
    }
    assert!(w.fields("l2").get("deletedAt").is_none_or(Value::is_null));
}

// @feature:areas.move-list
#[test]
fn someone_elses_list_out_of_an_area_goes_to_shared_with_you() {
    let mut w = world(&[
        area("a1"),
        list("l1", &json!({ "parent": "a1", "order": "a7" })),
        list("l5", &json!({ "order": "a3" })),
    ]);
    spaces(&mut w, &[("l1", "editor", 2), ("l5", "editor", 2)]);
    let (_, _, error) = done(&w.lists(ListsEvent::MoveToArea {
        now: NOON,
        id: "l1".into(),
        area: None,
        to: None,
        stop: false,
    }));
    assert_eq!(error, None);
    assert!(w.fields("l1")["parent"].is_null());
    assert_eq!(placed(&w, "l1"), Some(Value::Null));
    // Dragged to the top of Shared with you.
    w.lists(ListsEvent::MoveToArea {
        now: NOON,
        id: "l1".into(),
        area: None,
        to: Some(0),
        stop: false,
    });
    assert!(order(&w, "l1") < order(&w, "l5"));
}

// @feature:areas.move-list
#[test]
fn moved_to_an_area_a_list_goes_after_the_lists_right_inside_it_not_the_loose_ones() {
    let mut w = world(&[
        area("a1"),
        area("a2"),
        list("l2", &json!({ "parent": "a1", "order": "a5" })),
        // Loose: shown in a1, the user's first area, but not in it.
        list("l9", &json!({ "order": "a9" })),
        list("l1", &json!({ "parent": "a2" })),
    ]);
    w.lists(ListsEvent::MoveToArea {
        now: NOON,
        id: "l1".into(),
        area: Some("a1".into()),
        to: None,
        stop: false,
    });
    assert_eq!(placed(&w, "l1"), Some(json!("a1")));
    let o = order(&w, "l1");
    assert!(o.as_str() > "a5" && o.as_str() < "a9", "{o}");
}

// @feature:areas.archive-delete
#[test]
fn an_undo_that_fails_partway_stays_to_try_again() {
    let mut w = world(&[area("a1"), list("l1", &json!({ "parent": "a1" }))]);
    let u = undoable(&w.lists(ListsEvent::Trash {
        now: NOON,
        id: "a1".into(),
        with_lists: true,
    }))
    .unwrap();
    // l1 is there but can't be read: the Undo writes a1 back, then fails.
    let kept = w.records["l1"].clone();
    w.records.get_mut("l1").unwrap().payload = None;
    let (_, _, error) = done(&undo(&mut w, &u));
    assert!(error.is_some());
    assert!(w.fields("a1")["deletedAt"].is_null());
    // Back on the stack under its number: once l1 can be read again, a second tap finishes it.
    w.records.insert("l1".into(), kept);
    let (_, ids, error) = done(&undo(&mut w, &u));
    assert_eq!(error, None);
    assert!(ids.contains(&"l1".to_owned()), "{ids:?}");
    assert!(w.fields("l1")["deletedAt"].is_null());
}

#[test]
fn a_device_without_an_inbox_gets_one() {
    let mut w = world(&[]);
    let notes = w.lists(ListsEvent::EnsureInbox { now: NOON });
    // Said to be the Inbox, so the shell takes it as the Inbox rather than opening it as a list.
    assert!(matches!(
        notes.first(),
        Some(SyncOp::Done {
            call: Call::Lists {
                made_inbox: true,
                made_filter: false,
                made_area: false,
                ..
            },
            ..
        })
    ));
    let (made, ids, error) = done(&notes);
    assert_eq!(error, None);
    let id = made.unwrap();
    assert_eq!(ids, std::slice::from_ref(&id));
    assert_eq!(w.fields(&id)["name"], "Inbox");
    assert_eq!(w.fields(&id)["inbox"], true);
    // Asked again (every start does): the same one, nothing written.
    let before = w.records.clone();
    let (again, ids, error) = done(&w.lists(ListsEvent::EnsureInbox { now: NOON }));
    assert_eq!((again, ids, error), (Some(id), vec![], None));
    assert_eq!(w.records, before);
}

#[test]
fn no_inbox_is_made_before_the_first_sync_settled_which_it_is() {
    let mut w = world(&[]);
    let ensure = |w: &mut World| done(&w.lists(ListsEvent::EnsureInbox { now: NOON }));
    let me = |inbox: &str| json!([{ "id": "me", "kind": "personal", "role": "owner", "members": 1, "inbox": inbox }]);
    w.meta.insert("spaces".into(), me("?").to_string());
    let (made, ids, error) = ensure(&mut w);
    assert_eq!((made, ids), (None, vec![]));
    assert!(error.is_some(), "asked again after the next sync");
    // It found none.
    w.meta.insert("spaces".into(), me("").to_string());
    let (made, _, error) = ensure(&mut w);
    assert!(made.is_some() && error.is_none());
}

#[test]
fn an_inbox_from_another_device_stays_the_inbox() {
    let mut w = world(&[
        list("a1", &json!({})),
        list("in", &json!({ "inbox": true })),
    ]);
    let (made, ids, error) = done(&w.lists(ListsEvent::EnsureInbox { now: NOON }));
    assert_eq!((made.as_deref(), ids, error), (Some("in"), vec![], None));
}

// Beside the user's own, a shared list marked as an Inbox too is a list like any other: also for a
// section added there. Without one of the own, a new one is made; one the user shares stays theirs.
#[test]
fn the_inbox_is_the_one_only_the_user_is_in() {
    let space = |id: &str, role: &str, members: u32| json!({ "id": id, "kind": "list", "role": role, "members": members });
    let marked = |id: &str, order: &str| list(id, &json!({ "inbox": true, "order": order }));
    let ensure = |w: &mut World| done(&w.lists(ListsEvent::EnsureInbox { now: NOON }));
    for role in ["editor", "owner"] {
        let mut w = world(&[marked("shared", "a0"), marked("own", "a5")]);
        let spaces = json!([space("shared", role, 2), space("own", "owner", 1)]);
        w.meta.insert("spaces".into(), spaces.to_string());
        assert_eq!(ensure(&mut w), (Some("own".into()), vec![], None));
        for (id, added) in [("shared", true), ("own", false)] {
            let (_, ids, error) = done(&w.lists(ListsEvent::AddSection {
                now: NOON,
                list: id.into(),
                name: "Later".into(),
                beside: None,
                before: false,
            }));
            assert_eq!((!ids.is_empty(), error), (added, None), "{id}");
        }
    }
    let mut w = world(&[marked("shared", "a0")]);
    let spaces = json!([space("shared", "owner", 2)]);
    w.meta.insert("spaces".into(), spaces.to_string());
    assert_eq!(ensure(&mut w), (Some("shared".into()), vec![], None));
    let spaces = json!([space("shared", "editor", 2)]);
    w.meta.insert("spaces".into(), spaces.to_string());
    let (made, ids, error) = ensure(&mut w);
    assert_eq!((ids, error), (vec![made.clone().unwrap()], None));
    assert_ne!(made.as_deref(), Some("shared"));
}

fn template(id: &str, fields: &Value) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: "u1".into(),
        key_id: "k1".into(),
        payload:
            json!({ "type": "template", "schema": 4, "t": "00000000100aadev1", "fields": fields })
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

fn packing() -> LocalRecord {
    template(
        "tp",
        &json!({
            "name": "Packing", "order": "a", "icon": "emoji:🧳",
            "content": {
                "base": "2026-12-01", "color": "teal", "layout": "list",
                "sections": [{ "id": "s1", "name": "Clothes", "order": "a" }],
                "tasks": [
                    { "id": "t1", "fields": { "kind": "task", "title": "Socks", "order": "a", "section": "s1", "deadline": { "date": "2026-12-03" } } },
                    { "id": "t2", "fields": { "kind": "task", "title": "Pairs", "order": "b", "parent": "t1" } }
                ]
            }
        }),
    )
}

// New list from a template (`newList` with `template`, `createListFrom`): its sections and tasks,
// subtasks under their parents, dates moved to the day it's used; an empty name takes the
// template's; the template's colour unless the sheet chose another. Browse offers the templates.
// @feature:tasks.templates
#[test]
fn a_new_list_from_a_template_has_its_sections_and_tasks_with_dates_moved() {
    let mut w = world(&[list("a1", &json!({})), packing()]);
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Browse,
    }));
    w.settle();
    let browse = w.screen(&ScreenKey::Browse);
    assert_eq!(
        browse["templates"],
        json!([{ "id": "tp", "name": "Packing", "icon": "emoji:🧳", "color": "teal" }])
    );
    // The tests' day (`NOON`).
    let today = "2026-12-16";
    let (made, _, error) = done(&w.lists(ListsEvent::Create {
        now: NOON,
        name: String::new(),
        icon: Some("emoji:🧳".into()),
        color: Some("teal".into()),
        board: false,
        template: Some("tp".into()),
        into: None,
        for_routine: false,
    }));
    assert_eq!(error, None);
    let id = made.unwrap();
    let f = w.fields(&id);
    assert_eq!(f["name"], "Packing");
    assert_eq!(f["color"], "teal");
    assert_eq!(f["icon"], "emoji:🧳");
    assert!(f["order"].as_str().unwrap() > "a1");
    let of_type = |w: &World, kind: &str| -> Vec<Value> {
        w.records
            .values()
            .filter(|r| r.space_id == id && r.payload.as_ref().unwrap()["type"] == kind)
            .map(|r| r.payload.as_ref().unwrap()["fields"].clone())
            .collect()
    };
    let sections = of_type(&w, "section");
    assert_eq!(sections.len(), 1);
    assert_eq!(sections[0]["name"], "Clothes");
    let tasks = of_type(&w, "item");
    let socks = tasks.iter().find(|t| t["title"] == "Socks").unwrap();
    let pairs = tasks.iter().find(|t| t["title"] == "Pairs").unwrap();
    // Two days after the template's day, as it was two days after its base.
    let shifted = days_after(today, 2);
    assert_eq!(socks["deadline"]["date"], shifted);
    assert_ne!(socks["section"], "s1");
    assert!(socks["section"].is_string());
    assert_ne!(pairs["parent"], "t1");
    assert!(pairs["parent"].is_string());
}

// One that isn't there fails and makes nothing.
// @feature:tasks.templates
#[test]
fn a_template_that_isnt_there_fails() {
    let mut w = world(&[list("a1", &json!({}))]);
    let before = w.records.len();
    let (made, _, error) = done(&w.lists(ListsEvent::Create {
        now: NOON,
        name: "X".into(),
        icon: None,
        color: None,
        board: false,
        template: Some("gone".into()),
        into: None,
        for_routine: false,
    }));
    assert_eq!(made, None);
    assert!(error.unwrap().contains("No template"));
    assert_eq!(w.records.len(), before);
}

/// `day` (`YYYY-MM-DD`) plus `n` days.
fn days_after(day: &str, n: i64) -> String {
    let d: jiff::civil::Date = day.parse().unwrap();
    d.checked_add(jiff::Span::new().days(n))
        .unwrap()
        .to_string()
}

// New list into an area (`newList`'s `into`, `nestInto`): one of the user's own places it there
// for them; from a template as a board, it has the template's content and the board's layout.
// @feature:tasks.templates
#[test]
fn a_new_board_from_a_template_goes_into_the_area_picked() {
    let mut w = world(&[
        area("a1"),
        list("a2", &json!({ "parent": "a1" })),
        packing(),
    ]);
    let (made, _, error) = done(&w.lists(ListsEvent::Create {
        now: NOON,
        name: "Trip".into(),
        icon: None,
        color: None,
        board: true,
        template: Some("tp".into()),
        into: Some("a1".into()),
        for_routine: false,
    }));
    assert_eq!(error, None);
    let id = made.unwrap();
    let f = w.fields(&id);
    assert_eq!(f["name"], "Trip");
    assert_eq!(f["layout"], "board");
    assert_eq!(placed(&w, &id), Some(json!("a1")));
    assert!(f.get("parent").is_none_or(Value::is_null));
    let sections = w
        .records
        .values()
        .filter(|r| r.space_id == id && r.payload.as_ref().unwrap()["type"] == "section")
        .count();
    assert_eq!(sections, 1, "the template's section");
}

// Into a shared area: its `parent` for everyone, shared with the area's people (the web's New
// list doesn't ask first). The shell sends `into` as JSON, left out for none.
// @feature:lists.create
#[test]
fn a_new_list_into_a_shared_area_is_shared_there() {
    let mut w = world(&[area("a7")]);
    spaces(&mut w, &[("a7", "owner", 2)]);
    let e: ListsEvent = serde_json::from_value(json!({
        "event": "create", "now": NOON, "name": "Plans", "into": "a7",
    }))
    .unwrap();
    let (made, _, error) = done(&w.lists(e));
    assert_eq!(error, None);
    let id = made.unwrap();
    assert_eq!(w.fields(&id)["parent"], "a7");
    assert!(
        w.asked.iter().any(|p| p.ends_with("/spaces/a7/members")),
        "{:?}",
        w.asked
    );
    let plain = serde_json::to_value(ListsEvent::Create {
        now: 1,
        name: String::new(),
        icon: None,
        color: None,
        board: false,
        template: None,
        into: None,
        for_routine: false,
    })
    .unwrap();
    assert!(plain.get("into").is_none(), "{plain}");
}

fn list_key(id: &str) -> ScreenKey {
    ScreenKey::List {
        id: id.into(),
        look: ListLook::default(),
    }
}

// A shared list's Notifications (`ListMenuItems.svelte`'s `list-notify`): its screen says the
// level (`default` without a choice) only while others are in it; Notify sets it, kept in the
// user's own records; someone else's list says so (its ⋯ has no Archive or Delete).
// @feature:lists.notifications @feature:lists.menu
#[test]
fn a_shared_lists_notifications_are_chosen_and_its_screen_says_them() {
    let mut w = world(&[
        list("l1", &json!({})),
        list("l2", &json!({})),
        list("l3", &json!({})),
    ]);
    spaces(&mut w, &[("l1", "owner", 2), ("l2", "editor", 3)]);
    for id in ["l1", "l2", "l3"] {
        w.event(Event::Screens(ScreensEvent::Show { key: list_key(id) }));
    }
    w.settle();
    let shown = w.screen(&list_key("l1"));
    assert_eq!(
        (&shown["notify"], shown.get("member")),
        (&json!("default"), None)
    );
    let theirs = w.screen(&list_key("l2"));
    assert_eq!(
        (&theirs["notify"], &theirs["member"]),
        (&json!("default"), &json!(true))
    );
    // Only the user's: no Notifications.
    assert!(w.screen(&list_key("l3")).get("notify").is_none());

    let (_, ids, error) = done(&w.lists(ListsEvent::Notify {
        now: NOON,
        id: "l1".into(),
        level: NotifyLevel::Mine,
    }));
    assert_eq!((ids.len(), error), (1, None));
    let mark = w.records[&ids[0]].payload.as_ref().unwrap();
    assert_eq!(
        (
            &mark["type"],
            &mark["fields"]["list"],
            &mark["fields"]["level"]
        ),
        (&json!("notify"), &json!("l1"), &json!("mine"))
    );
    assert_eq!(w.screen(&list_key("l1"))["notify"], "mine");
    assert_eq!(w.screen(&list_key("l2"))["notify"], "default");
}

#[test]
fn a_notify_reads_as_json() {
    let e: ListsEvent =
        serde_json::from_value(json!({ "event": "notify", "now": 1, "id": "l1", "level": "off" }))
            .unwrap();
    assert_eq!(
        e,
        ListsEvent::Notify {
            now: 1,
            id: "l1".into(),
            level: NotifyLevel::Off
        }
    );
}

// Templates (FBi7xRUQ): Save as template, rename, delete with Undo, as the web's
// `saveTemplate`, `renameTemplate` and `deleteTemplate`; and a new list from one (`newList` with a
// template) as Settings › Templates' Use makes it.

/// A template in the personal space of `u1`.
fn saved_template(id: &str, fields: &Value) -> LocalRecord {
    let mut f = json!({ "name": id, "order": id, "icon": null, "deletedAt": null });
    f.as_object_mut()
        .unwrap()
        .extend(fields.as_object().unwrap().clone());
    LocalRecord {
        id: id.into(),
        space_id: "u1".into(),
        key_id: "master".into(),
        payload: json!({ "type": "template", "schema": 4, "t": "00000000100aadev1", "fields": f })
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

/// The ids of the stored templates, live or not.
fn templates_of(w: &World) -> Vec<String> {
    w.records
        .values()
        .filter(|r| r.payload.as_ref().is_some_and(|p| p["type"] == "template"))
        .map(|r| r.id.clone())
        .collect()
}

// @feature:settings.templates
#[test]
fn save_as_template_keeps_the_look_sections_and_open_tasks_and_undo_removes_it() {
    let mut w = world(&[
        list(
            "a1",
            &json!({ "name": "Trip", "icon": "lucide:plane", "color": "blue" }),
        ),
        section("s1", "a1", "Pack", "a"),
        item("t1", "a1", &json!({ "section": "s1" })),
        item(
            "t2",
            "a1",
            &json!({ "completedAt": "2026-12-01T00:00:00.000Z" }),
        ),
        saved_template("old", &json!({ "order": "a5" })),
    ]);
    let notes = w.lists(ListsEvent::SaveTemplate {
        now: NOON,
        id: "a1".into(),
        name: "Trip".into(),
        layout: Some(ensydo_core::screens::list::Layout::Board),
        view: None,
    });
    let (made, ids, error) = done(&notes);
    assert_eq!((made, error), (None, None));
    assert_eq!(ids.len(), 1);
    let id = ids[0].clone();
    assert_eq!(w.records[&id].space_id, "u1");
    let f = w.fields(&id);
    assert_eq!(f["name"], "Trip");
    assert_eq!(f["icon"], "lucide:plane");
    assert!(f["order"].as_str().unwrap() > "a5");
    let c = &f["content"];
    assert_eq!(c["base"], "2026-12-16");
    assert_eq!(c["color"], "blue");
    // This device's layout over the record's.
    assert_eq!(c["layout"], "board");
    assert_eq!(c["sections"].as_array().unwrap().len(), 1);
    // The open task only.
    assert_eq!(c["tasks"].as_array().unwrap().len(), 1);
    let u = undoable(&notes).unwrap();
    assert_eq!(
        serde_json::to_value(&u.toast).unwrap(),
        json!({ "kind": "templateSaved", "name": "Trip" })
    );
    let (_, ids, error) = done(&undo(&mut w, &u));
    assert_eq!((ids, error), (vec![id.clone()], None));
    assert!(w.fields(&id)["deletedAt"].is_string());
}

// @feature:settings.templates
#[test]
fn a_saved_template_takes_the_records_layout_when_this_device_chose_none() {
    let mut w = world(&[
        list("a1", &json!({ "layout": "board" })),
        list("a2", &json!({})),
    ]);
    for (list, layout) in [("a1", "board"), ("a2", "list")] {
        let (_, ids, _) = done(&w.lists(ListsEvent::SaveTemplate {
            now: NOON,
            id: list.into(),
            name: list.into(),
            layout: None,
            view: None,
        }));
        assert_eq!(w.fields(&ids[0])["content"]["layout"], layout);
    }
    // A list that isn't there fails and writes no template.
    let notes = w.lists(ListsEvent::SaveTemplate {
        now: NOON,
        id: "nope".into(),
        name: "x".into(),
        layout: None,
        view: None,
    });
    assert!(done(&notes).2.is_some());
    assert!(undoable(&notes).is_none());
    assert_eq!(templates_of(&w).len(), 2);
}

// @feature:settings.templates
#[test]
fn a_templates_rename_is_trimmed_and_an_empty_or_same_name_writes_nothing() {
    let mut w = world(&[saved_template("x1", &json!({ "name": "Trip" }))]);
    let (_, ids, error) = done(&w.lists(ListsEvent::RenameTemplate {
        now: NOON,
        id: "x1".into(),
        name: "  Holiday ".into(),
    }));
    assert_eq!((ids, error), (vec!["x1".to_owned()], None));
    assert_eq!(w.fields("x1")["name"], "Holiday");
    for name in ["   ", "Holiday"] {
        let (_, ids, error) = done(&w.lists(ListsEvent::RenameTemplate {
            now: NOON,
            id: "x1".into(),
            name: name.into(),
        }));
        assert_eq!((ids.is_empty(), error), (true, None));
    }
}

// @feature:settings.templates
#[test]
fn a_deleted_template_comes_back_with_undo() {
    let mut w = world(&[saved_template("x1", &json!({ "name": "Trip" }))]);
    let notes = w.lists(ListsEvent::DeleteTemplate {
        now: NOON,
        id: "x1".into(),
    });
    assert_eq!(done(&notes).1, vec!["x1".to_owned()]);
    assert!(w.fields("x1")["deletedAt"].is_string());
    let u = undoable(&notes).unwrap();
    assert_eq!(
        u.toast,
        Toast::TemplateDeleted {
            name: "Trip".into()
        }
    );
    undo(&mut w, &u);
    assert!(w.fields("x1")["deletedAt"].is_null());
}

// @feature:settings.templates
#[test]
fn a_new_list_from_a_template_has_its_tasks_with_the_dates_moved_to_today() {
    let content = json!({
        "base": "2026-12-10", "color": "green", "tint": "green",
        "sections": [{ "id": "s1", "name": "Pack", "order": "a" }],
        "tasks": [
            { "id": "t1", "fields": { "kind": "task", "title": "Passport", "order": "a",
              "section": "s1", "start": { "date": "2026-12-12" } } },
            { "id": "t2", "fields": { "kind": "task", "title": "Photo", "order": "b",
              "parent": "t1" } },
        ],
    });
    let mut w = world(&[
        list("a1", &json!({})),
        saved_template(
            "x1",
            &json!({ "name": "Trip", "icon": "lucide:plane", "content": content }),
        ),
    ]);
    let notes = w.lists(ListsEvent::Create {
        now: NOON,
        name: String::new(),
        icon: Some("lucide:plane".into()),
        color: Some("green".into()),
        board: false,
        template: Some("x1".into()),
        into: None,
        for_routine: false,
    });
    let (made, ids, error) = done(&notes);
    assert_eq!(error, None);
    assert!(undoable(&notes).is_none());
    let id = made.unwrap();
    // The list, its section and its two tasks, which the screens read again.
    assert!(ids.contains(&id) && ids.len() == 4, "{ids:?}");
    let f = w.fields(&id);
    assert_eq!(f["name"], "Trip");
    assert_eq!(f["icon"], "lucide:plane");
    assert_eq!(f["color"], "green");
    assert_eq!(f["tint"], "green");
    assert!(f["order"].as_str().unwrap() > "a1");
    let items: Vec<Value> = w
        .records
        .values()
        .filter(|r| r.space_id == id && r.payload.as_ref().unwrap()["type"] == "item")
        .map(|r| r.payload.as_ref().unwrap()["fields"].clone())
        .collect();
    assert_eq!(items.len(), 2);
    let passport = items.iter().find(|t| t["title"] == "Passport").unwrap();
    // Saved on the 10th, used on the 16th: six days on.
    assert_eq!(passport["start"]["date"], "2026-12-18");
    assert!(passport["section"].is_string());
    // The list's screen shows them.
    let key = ScreenKey::List {
        id: id.clone(),
        look: ListLook::default(),
    };
    w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    w.settle();
    let shown = w.screen(&key).to_string();
    assert!(
        shown.contains("Passport") && shown.contains("Photo"),
        "{shown}"
    );

    // A name given wins; a deleted template makes nothing.
    let (made, _, _) = done(&w.lists(ListsEvent::Create {
        now: NOON,
        name: "Paris".into(),
        icon: None,
        color: None,
        board: true,
        template: Some("x1".into()),
        into: None,
        for_routine: false,
    }));
    let f = w.fields(&made.unwrap());
    assert_eq!(
        (f["name"].clone(), f["layout"].clone()),
        (json!("Paris"), json!("board"))
    );
    w.lists(ListsEvent::DeleteTemplate {
        now: NOON,
        id: "x1".into(),
    });
    let (made, ids, error) = done(&w.lists(ListsEvent::Create {
        now: NOON,
        name: String::new(),
        icon: None,
        color: None,
        board: false,
        template: Some("x1".into()),
        into: None,
        for_routine: false,
    }));
    assert_eq!((made, ids.is_empty()), (None, true));
    assert!(error.is_some());
}

// @feature:settings.templates
#[test]
fn settings_templates_lists_the_live_ones_in_order_with_their_top_level_tasks() {
    let tasks = json!([
        { "id": "t1", "fields": { "title": "a" } },
        { "id": "t2", "fields": { "title": "b", "parent": "t1" } },
        { "id": "t3", "fields": { "title": "c" } },
    ]);
    let mut w = world(&[
        saved_template(
            "x2",
            &json!({ "name": "", "order": "b", "content": { "tasks": [] } }),
        ),
        saved_template(
            "x1",
            &json!({ "name": "Trip", "order": "a", "icon": "lucide:plane",
                     "content": { "color": "blue", "tasks": tasks } }),
        ),
        saved_template(
            "x3",
            &json!({ "order": "c", "deletedAt": "2026-12-01T00:00:00.000Z" }),
        ),
    ]);
    let key = ScreenKey::Templates;
    w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    w.settle();
    assert_eq!(
        w.screen(&key),
        json!({ "screen": "templates", "templates": [
            { "id": "x1", "name": "Trip", "icon": { "kind": "lucide", "name": "plane" },
              "storedIcon": "lucide:plane", "color": "blue", "tasks": 2 },
            { "id": "x2", "name": "", "icon": { "kind": "lucide", "name": "list" }, "tasks": 0 },
        ] })
    );
    // A rename shows.
    w.lists(ListsEvent::RenameTemplate {
        now: NOON,
        id: "x2".into(),
        name: "Week".into(),
    });
    assert_eq!(w.screen(&key)["templates"][1]["name"], "Week");
}

/// The filter editor for `input` (as the shell sends it), as JSON.
fn filter_editor(w: &World, input: &Value) -> Option<Value> {
    let input = serde_json::from_value(input.clone()).unwrap();
    let editor = w.core.filter_editor(input)?;
    Some(serde_json::to_value(editor).unwrap())
}

/// `draft` after `change`.
fn tap(w: &World, draft: &Value, change: &Value) -> Value {
    filter_editor(
        w,
        &json!({ "op": "change", "draft": draft, "change": change }),
    )
    .unwrap()
}

fn save_filter(w: &mut World, draft: &Value) -> Vec<SyncOp> {
    let e = json!({ "event": "saveFilter", "now": NOON, "draft": draft });
    w.lists(serde_json::from_value(e).unwrap())
}

// @feature:views.saved-filters
#[test]
fn a_new_filter_is_built_from_taps_and_saved_after_the_others() {
    let mut w = world(&[
        list("inbox", &json!({ "inbox": true })),
        list("l1", &json!({ "icon": "emoji:🏡", "color": "green" })),
        list("made", &json!({ "forRoutine": true })),
        filter("f1", &json!({ "order": "a5" })),
    ]);
    let e = filter_editor(&w, &json!({ "op": "start" })).unwrap();
    assert_eq!(
        e["icon"],
        json!({ "kind": "lucide", "name": "list-filter" })
    );
    assert_eq!(e["draft"]["status"], "open");
    let lists: Vec<&Value> = e["lists"].as_array().unwrap().iter().collect();
    assert_eq!(lists.len(), 2, "not a routine's: {lists:?}");
    let home = lists.iter().find(|l| l["id"] == "l1").unwrap();
    assert_eq!(
        **home,
        json!({ "id": "l1", "name": "l1", "inbox": false, "color": "green", "on": false,
                "icon": { "kind": "emoji", "emoji": "🏡" } })
    );
    let mut d = e["draft"].clone();
    for change in [
        json!({ "change": "list", "id": "l1" }),
        json!({ "change": "priority", "priority": 3 }),
        json!({ "change": "priority", "priority": 2 }),
        json!({ "change": "priority", "priority": 3 }),
        json!({ "change": "date", "rule": "start", "date": "overdue" }),
        json!({ "change": "date", "rule": "deadline", "date": "next7" }),
        json!({ "change": "status", "status": "all" }),
        json!({ "change": "icon", "icon": "lucide:star" }),
        // Me, then Not me.
        json!({ "change": "assignee", "who": "me" }),
        json!({ "change": "assignee", "who": "me" }),
        // Unassigned, Assigned, off.
        json!({ "change": "assignee", "who": "none" }),
        json!({ "change": "assignee", "who": "none" }),
        json!({ "change": "assignee", "who": "none" }),
    ] {
        d = tap(&w, &d, &change)["draft"].clone();
    }
    let e = tap(&w, &d, &json!({ "change": "status", "status": "open" }));
    assert_eq!(e["assignees"][0], json!({ "who": "me", "pick": "out" }));
    assert_eq!(e["assignees"][1], json!({ "who": "none", "pick": null }));
    assert_eq!(e["start"][0], json!({ "date": "overdue", "on": true }));
    assert_eq!(e["deadline"][0], json!({ "date": "overdue", "on": false }));

    // Without a name nothing is written.
    let (made, ids, error) = done(&save_filter(&mut w, &e["draft"]));
    assert_eq!((made, ids, error), (None, vec![], None));

    let mut draft = e["draft"].clone();
    draft["name"] = json!("  Mine  ");
    let notes = save_filter(&mut w, &draft);
    assert!(matches!(
        notes.first(),
        Some(SyncOp::Done {
            call: Call::Lists {
                made_filter: true,
                ..
            },
            ..
        })
    ));
    let id = done(&notes).0.unwrap();
    let f = w.fields(&id);
    assert_eq!(
        (&f["name"], &f["icon"]),
        (&json!("Mine"), &json!("lucide:star"))
    );
    assert_eq!(
        f["rules"],
        json!({ "lists": ["l1"], "priorities": [2], "assignees": ["!me"],
                "start": ["overdue"], "deadline": ["next7"] })
    );
    assert!(f["order"].as_str().unwrap() > "a5");
    assert_eq!(w.records[&id].space_id, "u1", "the personal space");
}

// @feature:views.saved-filters
#[test]
fn editing_a_filter_keeps_rules_this_version_doesnt_know() {
    let mut w = world(&[
        list("inbox", &json!({ "inbox": true })),
        filter(
            "f1",
            &json!({ "icon": "emoji:🎯", "rules": {
                "tags": ["Home", "gone"], "tagsAll": true, "status": "done",
                "assignees": ["someone"], "start": ["nextMonth"], "weather": ["rain"],
            } }),
        ),
    ]);
    assert!(filter_editor(&w, &json!({ "op": "start", "id": "nope" })).is_none());
    let e = filter_editor(&w, &json!({ "op": "start", "id": "f1" })).unwrap();
    assert_eq!(e["icon"], json!({ "kind": "emoji", "emoji": "🎯" }));
    // Tags nothing has any more are offered to let go.
    assert_eq!(
        e["tags"],
        json!([{ "tag": "Home", "on": true }, { "tag": "gone", "on": true }])
    );
    assert_eq!(e["asksAll"], true);
    // By the tag's key, whatever its case.
    let e = tap(&w, &e["draft"], &json!({ "change": "tag", "tag": "home" }));
    assert_eq!(e["asksAll"], false);
    let (made, ids, error) = done(&save_filter(&mut w, &e["draft"]));
    assert_eq!((made, ids, error), (None, vec!["f1".to_owned()], None));
    let f = w.fields("f1");
    assert_eq!(f["name"], "f1");
    assert_eq!(
        f["rules"],
        json!({ "tags": ["gone"], "status": "done", "assignees": ["someone"],
                "start": ["nextMonth"], "weather": ["rain"] })
    );
}

// @feature:views.saved-filters
#[test]
fn a_deleted_filter_comes_back_with_undo() {
    let mut w = world(&[
        list("inbox", &json!({ "inbox": true })),
        filter("f1", &json!({ "name": "Mine" })),
    ]);
    let u = undoable(&w.lists(ListsEvent::TrashFilter {
        now: NOON,
        id: "f1".into(),
    }))
    .unwrap();
    assert_eq!(
        u.toast,
        Toast::FilterDeleted {
            name: "Mine".into(),
            filter: "f1".into(),
        }
    );
    assert!(w.fields("f1")["deletedAt"].is_string());
    assert!(filter_editor(&w, &json!({ "op": "start", "id": "f1" })).is_none());
    undo(&mut w, &u);
    assert!(w.fields("f1")["deletedAt"].is_null());
}

/// The native app's sample of the editor (`src/test/resources/filter-editor.json`, written anew
/// with `UPDATE_FIXTURES=1`): a new filter's, and one with rules in every row.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_filter_editor_sample_is_the_cores() {
    let w = world(&[
        list("inbox", &json!({ "inbox": true })),
        list(
            "l1",
            &json!({ "name": "Home", "color": "teal", "icon": "lucide:house" }),
        ),
        list("l2", &json!({ "name": "Groceries", "icon": "emoji:🥕" })),
        list("l3", &json!({ "name": "" })),
        filter(
            "f1",
            &json!({ "name": "This week", "icon": "lucide:star", "rules": {
                "tags": ["errand", "phone"], "tagsAll": true, "lists": ["l1"],
                "priorities": [3, 2], "assignees": ["!me"], "start": ["overdue", "next7"],
                "deadline": ["none"], "status": "all",
            } }),
        ),
    ]);
    let json = serde_json::to_string_pretty(&json!({
        "new": filter_editor(&w, &json!({ "op": "start" })),
        "edit": filter_editor(&w, &json!({ "op": "start", "id": "f1" })),
    }))
    .unwrap()
        + "\n";
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../apps/android/native/app/src/test/resources/filter-editor.json"
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(path).unwrap_or_default(),
        json,
        "run with UPDATE_FIXTURES=1 to write the sample anew"
    );
}

// The tour (VGdZPQAR): `addShowcase` and `removeShowcase` as core events.

/// Every live record of `kind` (its id and fields).
fn of_kind(w: &World, kind: &str) -> Vec<(String, Value)> {
    w.records
        .iter()
        .filter_map(|(id, r)| {
            let p = r.payload.as_ref()?;
            (p.get("type")? == kind).then(|| (id.clone(), p["fields"].clone()))
        })
        .collect()
}

fn take_tour(w: &mut World, locale: &str) -> String {
    let notes = w.lists(ListsEvent::TakeTour {
        now: NOON,
        locale: locale.into(),
        personal_name: "Personal".into(),
    });
    let (made, _, error) = done(&notes);
    assert_eq!(error, None);
    made.unwrap()
}

// @feature:onboarding.tour
#[test]
fn the_tour_makes_an_area_of_sample_lists_with_a_filter_and_is_remembered() {
    let mut w = world(&[
        list("inbox", &json!({ "inbox": true, "order": "a0" })),
        list("l1", &json!({ "order": "a5" })),
    ]);
    let project = take_tour(&mut w, "en");
    let lists = of_kind(&w, "list");
    let named = |n: &str| lists.iter().find(|(_, f)| f["name"] == n).unwrap();
    // "Personal" first (the user had no area), then the tour's area after it.
    let (personal, pf) = named("Personal");
    let (area, af) = lists
        .iter()
        .find(|(_, f)| f["name"] == "Tour" && f["kind"] == "area")
        .unwrap();
    assert!(af["order"].as_str().unwrap() > pf["order"].as_str().unwrap());
    assert_ne!(area, &project);
    assert_ne!(personal, area);
    let pr = w.fields(&project);
    assert_eq!(pr["name"], "Tour");
    assert_eq!(pr["icon"], "lucide:sparkles");
    // Its lists, touch's Quick add among them (no keyboard list), the board a board.
    for name in [
        "Dates & reminders",
        "Calendar",
        "Organising",
        "Notes & comments",
        "Board",
        "Quick add",
    ] {
        named(name);
    }
    assert_eq!(named("Board").1["layout"], "board");
    let tasks = of_kind(&w, "item");
    let titled = |t: &str| tasks.iter().find(|(_, f)| f["title"] == t);
    let welcome = titled("Open this task to read its description").unwrap();
    assert_eq!(w.records[&welcome.0].space_id, project);
    assert_eq!(welcome.1["checklistMode"], true);
    assert_eq!(welcome.1["checklist"].as_object().unwrap().len(), 3);
    // Dates from the day it was taken (2026-12-16).
    assert!(
        tasks
            .iter()
            .any(|(_, f)| f["start"]["date"] == "2026-12-17")
    );
    assert_eq!(of_kind(&w, "comment").len(), 2);
    let filters = of_kind(&w, "filter");
    assert_eq!(filters.len(), 1);
    assert_eq!(filters[0].1["rules"]["tags"], json!(["tour"]));
    // Remembered with its filter: Get started's step and the list's banner read it.
    let settings = of_kind(&w, "settings");
    assert_eq!(
        settings[0].1["showcases"][&project]["filter"],
        filters[0].0.as_str()
    );
    let key = ScreenKey::List {
        id: project.clone(),
        look: ListLook::default(),
    };
    let other = ScreenKey::List {
        id: "l1".into(),
        look: ListLook::default(),
    };
    for k in [&key, &other] {
        w.event(Event::Screens(ScreensEvent::Show { key: k.clone() }));
    }
    w.settle();
    assert_eq!(w.screen(&key)["tour"], true);
    assert_eq!(w.screen(&other).get("tour"), None);
}

// @feature:onboarding.tour
#[test]
fn the_tour_speaks_german_and_a_second_one_is_remembered_too() {
    let mut w = world(&[list("inbox", &json!({ "inbox": true, "order": "a0" }))]);
    let first = take_tour(&mut w, "de");
    assert_eq!(w.fields(&first)["name"], "Rundgang");
    let second = take_tour(&mut w, "de");
    let settings = of_kind(&w, "settings");
    let records = settings[0].1["showcases"].as_object().unwrap();
    assert!(records.contains_key(&first) && records.contains_key(&second));
    // "Personal" only once.
    let personal = of_kind(&w, "list")
        .into_iter()
        .filter(|(_, f)| f["name"] == "Personal")
        .count();
    assert_eq!(personal, 1);
}

// @feature:onboarding.tour
#[test]
fn ending_the_tour_trashes_its_area_lists_and_filter_and_undo_brings_them_back() {
    let mut w = world(&[
        list("inbox", &json!({ "inbox": true, "order": "a0" })),
        list("l1", &json!({ "order": "a5" })),
    ]);
    let project = take_tour(&mut w, "en");
    let notes = w.lists(ListsEvent::EndTour {
        now: NOON,
        id: project.clone(),
    });
    assert_eq!(done(&notes).2, None);
    let u = undoable(&notes).unwrap();
    assert_eq!(
        u.toast,
        Toast::TourEnded {
            of: project.clone()
        }
    );
    let tour: Vec<(String, Value)> = of_kind(&w, "list")
        .into_iter()
        .filter(|(id, f)| id != "inbox" && id != "l1" && f["name"] != "Personal")
        .collect();
    assert_eq!(tour.len(), 8, "the area, the project and six lists");
    assert!(
        tour.iter().all(|(_, f)| f["deletedAt"].is_string()),
        "{tour:?}"
    );
    assert!(w.fields("l1")["deletedAt"].is_null());
    assert!(of_kind(&w, "filter")[0].1["deletedAt"].is_string());
    undo(&mut w, &u);
    let back = of_kind(&w, "list");
    assert!(back.iter().all(|(_, f)| f["deletedAt"].is_null()));
    assert!(of_kind(&w, "filter")[0].1["deletedAt"].is_null());
}

// @feature:onboarding.tour
#[test]
fn a_tour_list_trashed_or_archived_before_stays_so_when_the_tour_ends_and_on_its_undo() {
    let mut w = world(&[list("inbox", &json!({ "inbox": true, "order": "a0" }))]);
    let project = take_tour(&mut w, "en");
    let inside: Vec<String> = of_kind(&w, "list")
        .into_iter()
        .filter(|(_, f)| f["name"] == "Board" || f["name"] == "Calendar")
        .map(|(id, _)| id)
        .collect();
    let (trashed, archived) = (inside[0].clone(), inside[1].clone());
    w.lists(ListsEvent::Trash {
        now: NOON,
        id: trashed.clone(),
        with_lists: false,
    });
    w.lists(ListsEvent::Archive {
        now: NOON,
        id: archived.clone(),
        archived: true,
        with_lists: false,
    });
    let before = [w.fields(&trashed), w.fields(&archived)];
    assert!(before[0]["deletedAt"].is_string() && before[1]["archivedAt"].is_string());
    let notes = w.lists(ListsEvent::EndTour {
        now: NOON,
        id: project.clone(),
    });
    assert!(w.fields(&project)["deletedAt"].is_string());
    assert_eq!([w.fields(&trashed), w.fields(&archived)], before);
    undo(&mut w, &undoable(&notes).unwrap());
    assert!(w.fields(&project)["deletedAt"].is_null());
    assert_eq!([w.fields(&trashed), w.fields(&archived)], before);
}

// @feature:onboarding.tour
#[test]
fn ending_a_list_that_isnt_a_tour_fails_and_trashes_nothing() {
    let mut w = world(&[
        list("inbox", &json!({ "inbox": true, "order": "a0" })),
        list("l1", &json!({ "order": "a5" })),
    ]);
    let notes = w.lists(ListsEvent::EndTour {
        now: NOON,
        id: "l1".into(),
    });
    assert!(done(&notes).2.is_some());
    assert!(w.fields("l1")["deletedAt"].is_null());
}

/// List `id`'s screen key with this device's `look`.
fn looked(id: &str, look: Value) -> ScreenKey {
    ScreenKey::List {
        id: id.into(),
        look: serde_json::from_value(look).unwrap(),
    }
}

/// A `listLayout` record of the user's (`u1`) for list `list`, stamped `t`.
fn list_layout(list: &str, layout: &str, t: &str) -> LocalRecord {
    let id_key = derive_id_key(&MASTER).unwrap();
    LocalRecord {
        id: record_ids::list_layout(id_key.as_slice(), list).unwrap(),
        space_id: "u1".into(),
        key_id: "master".into(),
        payload: json!({
            "type": "listLayout", "schema": 4, "t": t,
            "fields": { "list": list, "layout": layout },
        })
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

/// What a screen shows a list as: its layout, whether it's a notebook, its grouping.
fn shown_as(w: &World, key: &ScreenKey) -> (Value, bool, Value) {
    let s = w.screen(key);
    (
        s["layout"].clone(),
        s.get("notebook") == Some(&json!(true)),
        s["options"]["group"].clone(),
    )
}

// A list's view type syncs between the user's own devices (6zRmgfRH): SetListLayout writes it in
// their personal records (under the master key, never in the list's space), and the list shows
// with it; other lists stay as they were.
// @feature:views.layout-sync
#[test]
fn a_view_type_picked_is_kept_in_the_users_own_records_and_the_list_shows_with_it() {
    let mut w = world(&[list("l1", &json!({})), list("l2", &json!({}))]);
    for id in ["l1", "l2"] {
        w.event(Event::Screens(ScreensEvent::Show { key: list_key(id) }));
    }
    w.settle();
    assert_eq!(w.screen(&list_key("l1"))["layout"], "list");

    let (_, ids, error) = done(&w.lists(ListsEvent::SetListLayout {
        now: NOON,
        id: "l1".into(),
        layout: ViewType::Board,
    }));
    assert_eq!((ids.len(), error), (1, None));
    let id_key = derive_id_key(&MASTER).unwrap();
    assert_eq!(
        ids[0],
        record_ids::list_layout(id_key.as_slice(), "l1").unwrap()
    );
    let r = &w.records[&ids[0]];
    assert_eq!((&*r.space_id, &*r.key_id), ("u1", "master"));
    let p = r.payload.as_ref().unwrap();
    assert_eq!(
        (&p["type"], &p["fields"]),
        (
            &json!("listLayout"),
            &json!({ "list": "l1", "layout": "board" })
        )
    );
    // A pick's own stamp: now, not the carried-over one's.
    assert!(!p["t"].as_str().unwrap().starts_with("000000000"));
    assert_eq!(w.screen(&list_key("l1"))["layout"], "board");
    assert_eq!(w.screen(&list_key("l2"))["layout"], "list");

    // A notebook: only the view type is the record's; it shows as a notebook does.
    let (_, ids, _) = done(&w.lists(ListsEvent::SetListLayout {
        now: NOON + 1,
        id: "l1".into(),
        layout: ViewType::Notebook,
    }));
    assert_eq!(
        w.fields(&ids[0]),
        json!({ "list": "l1", "layout": "notebook" })
    );
    assert_eq!(
        shown_as(&w, &list_key("l1")),
        (json!("list"), true, json!("none"))
    );
}

// The read order (6zRmgfRH): the view type picked on any of the user's devices, else this
// device's own choice from before, else the list record's layout. Only the view type: this
// device's other View options stay its own.
// @feature:views.layout-sync
#[test]
fn the_picked_view_type_comes_before_the_devices_own_and_the_lists() {
    let mut w = world(&[
        list("l1", &json!({ "layout": "board" })),
        list("l2", &json!({ "layout": "board" })),
        list("l3", &json!({})),
        list_layout("l1", "list", "00mf0a8b4000dev2"),
        list_layout("l3", "board", "00mf0a8b4000dev2"),
    ]);
    let notebook = looked("l1", json!({ "notebook": true, "layout": "list" }));
    let own = looked("l2", json!({ "layout": "list" }));
    let by_priority = looked(
        "l3",
        json!({ "view": { "group": "priority", "sort": "manual", "dir": "asc" } }),
    );
    for key in [&notebook, &own, &by_priority, &list_key("l2")] {
        w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    }
    w.settle();
    // The record says list: not the device's notebook, nor the list's board.
    assert_eq!(
        shown_as(&w, &notebook),
        (json!("list"), false, json!("section"))
    );
    // No record: the device's own, else the list's.
    assert_eq!(shown_as(&w, &own).0, json!("list"));
    assert_eq!(shown_as(&w, &list_key("l2")).0, json!("board"));
    // A board by the record, grouped as this device chose.
    assert_eq!(
        shown_as(&w, &by_priority),
        (json!("board"), false, json!("priority"))
    );
}

// A device that chose view types before they synced carries them over once, after its first
// pull (6zRmgfRH): only lists without a pick, stamped older than any pick (wall time 0, this
// device's own suffix), so a pick made anywhere, even earlier but synced later, wins over it.
// @feature:views.layout-sync
#[test]
fn view_types_from_before_are_carried_over_once_and_never_over_a_pick() {
    let picked = list_layout("l1", "board", "00mf0a8b4000dev2");
    let mut w = world(&[
        list("l1", &json!({})),
        list("l2", &json!({})),
        picked.clone(),
    ]);
    let notes = w.lists(ListsEvent::MoveListLayouts {
        now: NOON,
        layouts: BTreeMap::from([
            ("l1".to_owned(), ViewType::Notebook),
            ("l2".to_owned(), ViewType::Board),
            // A list this account doesn't have: kept on the device for another one.
            ("gone".to_owned(), ViewType::Board),
        ]),
    });
    // Its end says it's the move's, so the app notes it done only then.
    let end = notes.first().unwrap();
    assert!(matches!(
        end,
        SyncOp::Done {
            call: Call::Lists {
                moved_view_types: true,
                ..
            },
            error: None,
        }
    ));
    assert_eq!(
        serde_json::to_value(end).unwrap()["call"]["movedViewTypes"],
        true
    );
    let (_, ids, error) = done(&notes);
    let id_key = derive_id_key(&MASTER).unwrap();
    let l2 = record_ids::list_layout(id_key.as_slice(), "l2").unwrap();
    assert_eq!((ids, error), (vec![l2.clone()], None));
    let gone = record_ids::list_layout(id_key.as_slice(), "gone").unwrap();
    assert!(!w.records.contains_key(&gone));
    // The pick stays as it was.
    assert_eq!(w.records[&picked.id].payload, picked.payload);
    let p = w.records[&l2].payload.as_ref().unwrap();
    assert_eq!(p["fields"], json!({ "list": "l2", "layout": "board" }));
    let t = p["t"].as_str().unwrap();
    assert!(t.starts_with("000000000000"), "{t}");
    assert!(t.len() > 12);
    assert!(*t < *"00mf0a8b4000dev2");
    // Once there, again writes nothing.
    let (_, ids, _) = done(&w.lists(ListsEvent::MoveListLayouts {
        now: NOON + 1,
        layouts: BTreeMap::from([("l2".to_owned(), ViewType::List)]),
    }));
    assert!(ids.is_empty());
    assert_eq!(w.fields(&l2)["layout"], "board");
}

// A duplicate shows on every device with the view type the user picked for the original
// (6zRmgfRH): the pick goes to the copy, under its own ID; without one, nothing is picked.
// @feature:views.layout-sync
#[test]
fn a_duplicate_takes_the_view_type_picked_for_the_original() {
    let mut w = world(&[
        list("l1", &json!({ "order": "a1" })),
        list("l2", &json!({ "order": "a2" })),
        list_layout("l1", "notebook", "00mf0a8b4000dev2"),
    ]);
    let id_key = derive_id_key(&MASTER).unwrap();
    let (made, ids, error) = done(&w.lists(ListsEvent::Duplicate {
        now: NOON,
        id: "l1".into(),
        name: "Notes (copy)".into(),
    }));
    assert_eq!(error, None);
    let copy = made.unwrap();
    let picked = record_ids::list_layout(id_key.as_slice(), &copy).unwrap();
    assert!(ids.contains(&picked), "{ids:?}");
    assert_eq!(
        w.fields(&picked),
        json!({ "list": copy, "layout": "notebook" })
    );
    let (made, _, _) = done(&w.lists(ListsEvent::Duplicate {
        now: NOON,
        id: "l2".into(),
        name: "Plain (copy)".into(),
    }));
    let plain = record_ids::list_layout(id_key.as_slice(), &made.unwrap()).unwrap();
    assert!(!w.records.contains_key(&plain));
}

#[test]
fn the_view_type_events_read_as_json() {
    let e: ListsEvent = serde_json::from_value(
        json!({ "event": "setListLayout", "now": 1, "id": "l1", "layout": "notebook" }),
    )
    .unwrap();
    assert_eq!(
        e,
        ListsEvent::SetListLayout {
            now: 1,
            id: "l1".into(),
            layout: ViewType::Notebook
        }
    );
    let e: ListsEvent = serde_json::from_value(
        json!({ "event": "moveListLayouts", "now": 1, "layouts": { "l1": "board" } }),
    )
    .unwrap();
    assert_eq!(
        e,
        ListsEvent::MoveListLayouts {
            now: 1,
            layouts: BTreeMap::from([("l1".to_owned(), ViewType::Board)]),
        }
    );
    assert!(
        serde_json::from_value::<ListsEvent>(
            json!({ "event": "setListLayout", "now": 1, "id": "l1", "layout": "grid" })
        )
        .is_err()
    );
    for layout in [json!(null), json!("Board")] {
        assert!(
            serde_json::from_value::<ListsEvent>(
                json!({ "event": "setListLayout", "now": 1, "id": "l1", "layout": layout })
            )
            .is_err()
        );
    }
    assert!(
        serde_json::from_value::<ListsEvent>(
            json!({ "event": "setListLayout", "now": 1, "id": "l1" })
        )
        .is_err()
    );
}

// @feature:views.saved-filters @feature:views.filter-description
#[test]
fn a_filters_save_writes_only_what_was_changed_in_it() {
    let mut w = world(&[
        list("inbox", &json!({ "inbox": true })),
        list("l1", &json!({})),
        filter(
            "f1",
            &json!({ "icon": "lucide:star", "description": "First",
                     "rules": { "tags": ["home"], "priorities": [3] } }),
        ),
    ]);
    let came = |w: &mut World, fields: Value| {
        let f = w.records.get_mut("f1").unwrap().payload.as_mut().unwrap();
        for (k, v) in fields.as_object().unwrap() {
            f["fields"][k] = v.clone();
        }
    };
    let e = filter_editor(&w, &json!({ "op": "start", "id": "f1" })).unwrap();
    let e = tap(&w, &e["draft"], &json!({ "change": "list", "id": "l1" }));
    // Renamed, and another tag asked for, on another device while the editor is open.
    came(
        &mut w,
        json!({ "name": "Weekend", "rules": { "tags": ["home", "garden"], "priorities": [3] } }),
    );
    save_filter(&mut w, &e["draft"]);
    let f = w.fields("f1");
    assert_eq!(f["name"], "Weekend");
    assert_eq!(
        f["rules"],
        json!({ "tags": ["home", "garden"], "priorities": [3], "lists": ["l1"] })
    );

    // The description, typed over what the screen had.
    came(&mut w, json!({ "description": "First\nfrom the phone" }));
    w.lists(ListsEvent::DescribeFilter {
        now: NOON,
        id: "f1".into(),
        description: "At first".into(),
        was: Some("First".into()),
    });
    let text = w.fields("f1")["description"].as_str().unwrap().to_owned();
    assert!(
        text.contains("At first") && text.contains("from the phone"),
        "{text}"
    );
}

/// A shopping list "l1" (when `on`) with a section of the user's own and what `records` adds, its
/// screen shown in `language`; online, so that a sync works.
fn shop(language: &str, on: bool, records: &[LocalRecord]) -> (World, ScreenKey) {
    let mut all = vec![
        list("l1", &json!({ "name": "Shop" })),
        section("own", "l1", "Garden", "a5"),
    ];
    all.extend_from_slice(records);
    let start =
        json!({ "zone": "Europe/Berlin", "language": { "language": language, "dayFirst": true } });
    let mut w = World::new("u1", NOON, &all, &json!("unset"), Some(&start));
    w.online.insert("none".into(), json!({}));
    let known =
        json!([{ "id": "l1", "kind": "list", "role": "owner", "members": 1, "keyVersion": 1 }]);
    w.meta.insert("spaces".into(), known.to_string());
    let key = ScreenKey::List {
        id: "l1".into(),
        look: ListLook::default(),
    };
    w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    w.settle();
    if on {
        let (_, _, error) = done(&set_shopping(&mut w, true));
        assert_eq!(error, None);
    }
    (w, key)
}

fn set_shopping(w: &mut World, on: bool) -> Vec<SyncOp> {
    w.lists(ListsEvent::SetShopping {
        now: NOON,
        id: "l1".into(),
        on,
    })
}

/// What the list's screen shows: each heading (empty: none) with its group and its tasks.
fn aisles(w: &World, key: &ScreenKey) -> Vec<(String, String, Vec<String>)> {
    let screen = w.screen(key);
    let text = |v: &Value| v.as_str().unwrap_or("").to_owned();
    screen["parts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| {
            let rows = p["rows"].as_array().unwrap().iter();
            let titles = rows.map(|r| text(&r["task"]["title"]));
            (
                text(&p["head"]["name"]),
                text(&p["head"]["group"]),
                titles.collect(),
            )
        })
        .collect()
}

fn aisle(name: &str, group: &str, titles: &[&str]) -> (String, String, Vec<String>) {
    let titles = titles.iter().map(|&t| t.to_owned()).collect();
    (name.to_owned(), group.to_owned(), titles)
}

/// Quick add of `text` on the list, no place picked.
fn buy(w: &mut World, text: &str) {
    use ensydo_core::features::add::{AddedFrom, Event as AddEvent};
    use ensydo_core::screens::quick_add::QuickAddInput;
    w.notes.clear();
    w.event(Event::Add(AddEvent::Add {
        input: QuickAddInput {
            text: text.into(),
            ignored: vec![],
            now: NOON,
            note: false,
            picked: false,
        },
        from: AddedFrom::List {
            id: "l1".into(),
            place: None,
        },
        notebooks: vec![],
        filter: None,
        draft: None,
    }));
    w.settle();
}

// @feature:lists.shopping
#[test]
fn a_shopping_list_sorts_what_is_there_and_its_undo_takes_that_back() {
    let items = [
        item("Butter", "l1", &json!({ "order": "a0" })),
        item("Rake", "l1", &json!({ "order": "a1", "section": "own" })),
        item("Blorp", "l1", &json!({ "order": "a2" })),
    ];
    let (mut w, key) = shop("en", false, &items);
    let before = aisles(&w, &key);
    let notes = set_shopping(&mut w, true);
    let u = undoable(&notes).unwrap();
    assert_eq!(
        u.toast,
        Toast::Shopping {
            name: "Shop".into(),
            on: true
        }
    );
    assert_eq!(w.screen(&key)["shopping"], true);
    let mut shown = aisles(&w, &key);
    shown.sort();
    assert_eq!(
        shown,
        [
            aisle("Dairy", "dairy", &["Butter"]),
            aisle("Garden", "", &["Rake"]),
            aisle("Other", "other", &["Blorp"]),
        ]
    );
    // Again: nothing to do, nothing to undo.
    assert!(undoable(&set_shopping(&mut w, true)).is_none());

    let (_, _, error) = done(&undo(&mut w, &u));
    assert_eq!(error, None);
    assert_eq!(aisles(&w, &key), before);
    assert_eq!(w.screen(&key)["shopping"], Value::Null);
}

// @feature:lists.shopping
#[test]
fn turned_off_the_groups_stay_as_sections_and_undo_turns_it_on_again() {
    let (mut w, key) = shop("en", true, &[item("Butter", "l1", &json!({}))]);
    let u = undoable(&set_shopping(&mut w, false)).unwrap();
    assert_eq!(
        u.toast,
        Toast::Shopping {
            name: "Shop".into(),
            on: false
        }
    );
    assert!(aisles(&w, &key).contains(&aisle("Dairy", "", &["Butter"])));
    undo(&mut w, &u);
    assert!(aisles(&w, &key).contains(&aisle("Dairy", "dairy", &["Butter"])));
}

// @feature:lists.shopping
#[test]
fn what_quick_add_puts_on_it_goes_under_its_group_in_the_apps_language() {
    let (mut w, key) = shop("de", true, &[]);
    buy(&mut w, "2 l Milch");
    buy(&mut w, "Hafermilch");
    buy(&mut w, "Butter");
    let shown = aisles(&w, &key);
    let dairy = shown.iter().find(|a| a.1 == "dairy").unwrap();
    assert_eq!(dairy.2, ["2 l Milch", "Butter"]);
    assert!(
        shown
            .iter()
            .any(|a| a.1 != "dairy" && a.2 == ["Hafermilch"])
    );
    assert_ne!(dairy.0, "Dairy", "its German name");
    // The section made on the way is shown at once, and told to the shell to push.
    assert!(w.notes.iter().any(|n| matches!(n, SyncOp::PushSoon)));
}

/// Fields written to a task of "l1" as they are, no shopping list's sorting.
fn write(w: &mut World, id: &str, fields: &Value) {
    w.event(Event::Sync(SyncEvent::Write {
        now: NOON,
        record: serde_json::from_value(json!({ "type": "item", "id": id, "spaceId": "l1" }))
            .unwrap(),
        fields: fields.as_object().unwrap().clone(),
    }));
    w.settle();
}

// @feature:lists.shopping
#[test]
fn a_section_moves_past_the_groups_that_dont_show() {
    let done_at = "2026-12-01T00:00:00.000Z";
    let items = [
        item("Apples", "l1", &json!({ "order": "a0" })),
        item("Butter", "l1", &json!({ "order": "a1" })),
        item("Shampoo", "l1", &json!({ "order": "a2" })),
    ];
    let (mut w, key) = shop("en", true, &items);
    let heads = |w: &World| -> Vec<String> {
        let all = aisles(w, &key).into_iter();
        all.filter(|a| !a.1.is_empty()).map(|a| a.1).collect()
    };
    let three = heads(&w);
    assert_eq!(three.len(), 3);
    // The middle one is bought: its group goes.
    let middle = ["Apples", "Butter", "Shampoo"]
        .into_iter()
        .find(|t| {
            aisles(&w, &key)
                .iter()
                .any(|a| a.1 == three[1] && a.2 == [*t])
        })
        .unwrap();
    write(&mut w, middle, &json!({ "completedAt": done_at }));
    assert_eq!(heads(&w).len(), 2);
    let last = w.screen(&key)["sections"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["group"] == three[2].as_str())
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    done(&w.lists(ListsEvent::MoveSection {
        now: NOON,
        id: last,
        up: true,
    }));
    let after: Vec<String> = heads(&w).into_iter().filter(|h| *h != three[1]).collect();
    assert_eq!(
        after,
        [three[2].clone(), three[0].clone()],
        "one tap is enough"
    );
}

// @feature:lists.shopping
#[test]
fn after_a_sync_what_has_no_section_goes_under_its_group() {
    let (mut w, key) = shop("en", true, &[]);
    // As an older app's add comes in.
    write(
        &mut w,
        "Butter",
        &json!({ "kind": "task", "title": "Butter", "order": "a0" }),
    );
    assert_eq!(aisles(&w, &key)[0], aisle("", "", &["Butter"]));
    w.event(Event::Sync(SyncEvent::Sync { now: NOON }));
    w.settle();
    assert!(aisles(&w, &key).contains(&aisle("Dairy", "dairy", &["Butter"])));
}

// @feature:lists.shopping
#[test]
fn whats_often_bought_goes_on_it_again_with_one_tap() {
    let bought = |id: &str, day: &str| {
        let at = format!("2026-12-{day}T10:00:00.000Z");
        let mut r = item(id, "l1", &json!({ "completedAt": at }));
        r.payload.as_mut().unwrap()["fields"]["title"] = json!("Milk");
        r
    };
    let (mut w, key) = shop(
        "en",
        true,
        &[bought("m1", "01"), bought("m2", "08"), bought("m3", "14")],
    );
    assert_eq!(w.screen(&key)["often"], json!(["Milk"]));
    let again = || ListsEvent::BuyAgain {
        now: NOON,
        list: "l1".into(),
        title: "Milk".into(),
    };
    let (_, ids, error) = done(&w.lists(again()));
    assert_eq!((ids.len(), error), (1, None));
    assert!(aisles(&w, &key).contains(&aisle("Dairy", "dairy", &["Milk"])));
    assert_eq!(w.screen(&key)["often"], Value::Null, "it's on the list");
    // Two taps: once.
    let (_, twice, _) = done(&w.lists(again()));
    assert_eq!(twice, ids);
}

#[test]
fn a_shopping_event_reads_as_json() {
    let e: Event = serde_json::from_value(json!({
        "feature": "lists", "event": "setShopping", "now": 1, "id": "l1", "on": true,
    }))
    .unwrap();
    assert_eq!(
        e,
        Event::Lists(ListsEvent::SetShopping {
            now: 1,
            id: "l1".into(),
            on: true
        })
    );
}
