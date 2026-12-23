//! Settings › Import (`features::import`, fYlVvK8D) on a core whose engine a [`World`] answers
//! like a store: pasted text into a new list and into one here, and a Todoist account (the web's
//! `importTodoist` test: nested lists, the Inbox filled, a chosen clash merged, comments), each
//! ending in one `Import` call with what it made.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::import::Event as ImportEvent;
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::features::when::{Edit as WhenEdit, Event as WhenEvent};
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
            self.answer_one(last_first);
        }
    }

    /// Answers one request: the first asked; or, `last_first`, the last asked.
    fn answer_one(&mut self, last_first: bool) {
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
            StorageOp::All | StorageOp::Tagged { .. } => records(&|_| true),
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

    /// Runs `e`; the core's notes.
    fn import(&mut self, e: ImportEvent) -> Vec<SyncOp> {
        self.notes.clear();
        self.event(Event::Import(e));
        self.settle();
        std::mem::take(&mut self.notes)
    }

    /// Record `id`'s stored fields.
    fn fields(&self, id: &str) -> Value {
        self.records[id].payload.as_ref().unwrap()["fields"].clone()
    }

    /// The stored fields of every live record of `kind`.
    fn all(&self, kind: &str) -> Vec<(String, Value)> {
        self.records
            .values()
            .filter_map(|r| {
                let p = r.payload.as_ref()?;
                (p["type"] == kind && p["fields"]["deletedAt"].is_null())
                    .then(|| (r.id.clone(), p["fields"].clone()))
            })
            .collect()
    }

    /// The list named `name`'s id.
    fn list(&self, name: &str) -> String {
        self.all("list")
            .into_iter()
            .find(|(_, f)| f["name"] == name)
            .unwrap_or_else(|| panic!("no list {name}"))
            .0
    }

    /// The titles of list `id`'s tasks, by order: (title, done).
    fn tasks(&self, id: &str) -> Vec<(String, bool)> {
        let mut t: Vec<(String, String, bool)> = self
            .records
            .values()
            .filter(|r| r.space_id == id)
            .filter_map(|r| {
                r.payload
                    .as_ref()
                    .filter(|p| p["type"] == "item")
                    .map(|p| &p["fields"])
            })
            .map(|f| {
                (
                    f["order"].as_str().unwrap().to_owned(),
                    f["title"].as_str().unwrap().to_owned(),
                    !f["completedAt"].is_null(),
                )
            })
            .collect();
        t.sort();
        t.into_iter()
            .map(|(_, title, done)| (title, done))
            .collect()
    }

    /// Task `title`'s id and fields.
    fn task(&self, title: &str) -> (String, Value) {
        self.all("item")
            .into_iter()
            .find(|(_, f)| f["title"] == title)
            .unwrap_or_else(|| panic!("no task {title}"))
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

/// What an import made, from its Done; panics on an error.
fn made(notes: &[SyncOp]) -> (usize, usize) {
    let done = notes.iter().find_map(|n| match n {
        SyncOp::Done {
            call: Call::Import { lists, tasks },
            error,
        } => Some((*lists, *tasks, error.clone())),
        _ => None,
    });
    match done {
        Some((lists, tasks, None)) => (lists, tasks),
        other => panic!("not done: {other:?} in {notes:?}"),
    }
}

fn start() -> Value {
    json!({ "zone": "Europe/Berlin", "language": { "language": "en", "dayFirst": true } })
}

#[test]
fn pasted_text_becomes_a_new_list_with_sections_and_subtasks() {
    let records = [record(
        "l1",
        "l1",
        "list",
        &json!({ "name": "Home", "order": "a0" }),
    )];
    let mut w = World::new("u1", NOON, &records, &json!("unset"), Some(&start()));
    let text = "- [ ] Milk\n  - [ ] Oat milk\n- [x] Bread\n\n## Later\n- Eggs tomorrow #shop !2\n";
    let notes = w.import(ImportEvent::Pasted {
        now: NOON,
        text: text.into(),
        target: None,
        name: "Groceries".into(),
    });
    assert_eq!(made(&notes), (1, 4));
    let id = w.list("Groceries");
    assert_eq!(
        w.tasks(&id),
        [
            ("Milk".into(), false),
            ("Oat milk".into(), false),
            ("Bread".into(), true),
            ("Eggs".into(), false),
        ]
    );
    let (milk, _) = w.task("Milk");
    assert_eq!(w.task("Oat milk").1["parent"], json!(milk));
    let eggs = w.task("Eggs").1;
    assert_eq!(eggs["tags"], json!(["shop"]));
    assert_eq!(eggs["priority"], json!(2));
    assert_eq!(eggs["start"]["date"], json!("2026-12-17"));
    let later = w
        .records
        .values()
        .filter(|r| r.space_id == id)
        .filter_map(|r| r.payload.as_ref())
        .any(|p| p["type"] == "section" && p["fields"]["name"] == "Later");
    assert!(later, "no Later section");
}

#[test]
fn pasted_text_goes_after_the_tasks_of_a_list_here() {
    let records = [
        record(
            "l1",
            "l1",
            "list",
            &json!({ "name": "Home", "order": "a0" }),
        ),
        record(
            "t1",
            "l1",
            "item",
            &json!({ "title": "Shop", "list": "l1", "order": "a0", "body": "", "deletedAt": null }),
        ),
    ];
    let mut w = World::new("u1", NOON, &records, &json!("unset"), Some(&start()));
    let notes = w.import(ImportEvent::Pasted {
        now: NOON,
        text: "Water the plants\nCall Anna".into(),
        target: Some("l1".into()),
        name: String::new(),
    });
    assert_eq!(made(&notes), (0, 2));
    assert_eq!(
        w.tasks("l1"),
        [
            ("Shop".into(), false),
            ("Water the plants".into(), false),
            ("Call Anna".into(), false),
        ]
    );
}

/// A date set while a large import runs is stored at once, not when the import ends (the
/// edits' queue would hold it, only in memory, until then).
#[test]
fn a_date_set_during_an_import_is_stored_before_the_import_ends() {
    let records = [
        record(
            "l1",
            "l1",
            "list",
            &json!({ "name": "Home", "order": "a0" }),
        ),
        record(
            "t1",
            "l1",
            "item",
            &json!({ "title": "Shop", "list": "l1", "order": "a0", "body": "", "deletedAt": null }),
        ),
    ];
    let mut w = World::new("u1", NOON, &records, &json!("unset"), Some(&start()));
    let text: String = (0..40).map(|i| format!("Task {i}\n")).collect();
    w.notes.clear();
    w.event(Event::Import(ImportEvent::Pasted {
        now: NOON,
        text,
        target: None,
        name: "Big".into(),
    }));
    w.event(Event::When(WhenEvent::Edit {
        now: NOON,
        id: "t1".into(),
        edit: WhenEdit::Start {
            date: "2026-12-20".into(),
        },
    }));
    let imported = |notes: &[SyncOp]| {
        notes.iter().any(|n| {
            matches!(
                n,
                SyncOp::Done {
                    call: Call::Import { .. },
                    ..
                }
            )
        })
    };
    while w.fields("t1")["start"].is_null() {
        assert!(!w.open.is_empty(), "the date was never stored");
        w.answer_one(false);
    }
    assert_eq!(w.fields("t1")["start"]["date"], json!("2026-12-20"));
    assert!(!imported(&w.notes), "the date waited for the import");
    w.settle();
    assert_eq!(made(&w.notes), (1, 40));
}

/// The web's todoist.test.ts `now`: 2026-11-02 12:00 UTC.
const TODOIST_NOW: i64 = 1_793_620_800_000;

#[test]
fn todoist_makes_nested_lists_fills_the_inbox_merges_and_adds_comments() {
    let records = [
        record(
            "inbox",
            "inbox",
            "list",
            &json!({ "name": "Inbox", "order": "a0", "inbox": true }),
        ),
        record(
            "groc",
            "groc",
            "list",
            &json!({ "name": "groceries", "order": "a1" }),
        ),
    ];
    let mut w = World::new("u1", TODOIST_NOW, &records, &json!("unset"), Some(&start()));
    let data: Value =
        serde_json::from_str(include_str!("../src/features/import/todoist.fixture.json")).unwrap();
    let notes = w.import(ImportEvent::Todoist {
        now: TODOIST_NOW,
        data,
        merge: vec!["groceries".into()],
    });
    assert_eq!(made(&notes), (3, 8));
    let progress: Vec<(usize, usize)> = notes
        .iter()
        .filter_map(|n| match n {
            SyncOp::ImportProgress { count, total } => Some((*count, *total)),
            _ => None,
        })
        .collect();
    assert_eq!(progress.last(), Some(&(8, 8)));
    let mut names: Vec<String> = w
        .all("list")
        .into_iter()
        .map(|(_, f)| f["name"].as_str().unwrap().to_owned())
        .collect();
    names.sort();
    assert_eq!(names, ["Inbox", "Meetings", "Orphan", "Work", "groceries"]);
    let work = w.list("Work");
    assert_eq!(w.fields(&work)["layout"], json!("board"));
    assert_eq!(w.fields(&work)["description"], json!("Day job"));
    let meetings = w.list("Meetings");
    let placed = w
        .all("placement")
        .into_iter()
        .find(|(_, f)| f["list"] == meetings.as_str());
    assert_eq!(placed.unwrap().1["parent"], json!(work));
    assert_eq!(
        w.tasks("inbox"),
        [("Pay rent".into(), false), ("Call mom".into(), false)]
    );
    assert_eq!(
        w.tasks("groc"),
        [
            ("Bread".into(), true),
            ("Buy [milk](https://example.org)".into(), false)
        ]
    );
    let (report, fields) = w.task("Weekly report");
    assert_eq!(fields["reminders"], json!([-30, -480]));
    let mut comments: Vec<(String, String)> = w
        .all("comment")
        .into_iter()
        .map(|(_, f)| {
            (
                f["createdAt"].as_str().unwrap_or("").to_owned(),
                f["body"]
                    .as_str()
                    .unwrap()
                    .lines()
                    .next()
                    .unwrap_or("")
                    .to_owned(),
            )
        })
        .collect();
    comments.sort();
    let bodies: Vec<&str> = comments.iter().map(|(_, b)| b.as_str()).collect();
    assert_eq!(bodies, ["Use the new template", "Sent to Anna"]);
    assert!(w.all("comment").iter().all(|(_, f)| f["author"] == "u1"));
    assert_eq!(w.task("Draft").1["parent"], json!(report));
}
