//! Settings › Import (`features::import`, fYlVvK8D) on a core whose engine a [`World`] answers
//! like a store: pasted text into a new list and into one here, and a Todoist account (the web's
//! `importTodoist` test: nested lists, the Inbox filled, a chosen clash merged, comments), and a
//! TickTick backup with a choice per list (the web's `importTickTick` and `chosen` tests: areas
//! for folders, archived lists, clashes added to the one here or kept apart), each ending in one
//! `Import` call with what it made.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::{BTreeMap, BTreeSet};

use ensydo_core::features::import::Event as ImportEvent;
use ensydo_core::features::import::file::{
    ClashKind, FileClash, FileError, FileInput, FileProblem, InputFile, ListChoice, Source,
};
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::features::when::{Edit as WhenEdit, Event as WhenEvent};
use ensydo_core::screens::{Event as ScreensEvent, Language};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, StorageOp, SyncOp};
use ensydo_kernel::encoding::to_base64;
use ensydo_kernel::keep::KeepInput;
use ensydo_kernel::keys::{derive_id_key, record_ids};
use ensydo_kernel::repo::keep::KeepMade;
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
        sent: Vec::new(),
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

/// A TickTick backup (the web's `ticktick.test.ts` columns, with the archive column a newer
/// export may have): a folder Home with Groceries (a section, a subtask, a done task), Work
/// without a folder (a checklist, a Won't Do), Rome 2019 archived in its folder Travel, and Ideas
/// (a note).
fn ticktick() -> String {
    [
        r#""Date: 2026-10-14+0000""#,
        r#""Version: 7.1""#,
        r#""Folder Name","List Name","Title","Kind","Content","Is Check list","Due Date","Priority","Status","Completed Time","Order","Timezone","Is All Day","Column Name","List Archived","taskId","parentId""#,
        r#""🏠 Home","🛒 Groceries","Milk","TEXT","Oat, please","N","2026-10-20T07:30:00+0000","5","0","","1","Europe/Berlin","false","To buy","","t1","""#,
        r#""🏠 Home","🛒 Groceries","Oat milk","TEXT","","N","","0","0","","2","Europe/Berlin","false","To buy","","t2","t1""#,
        r#""🏠 Home","🛒 Groceries","Bread","TEXT","","N","","1","2","2026-10-02T08:00:00+0000","0","Europe/Berlin","false","","","t3","""#,
        "\"\",\"Work\",\"Party\",\"CHECKLIST\",\"Bring:\n▫cake\n▪plates\",\"Y\",\"\",\"0\",\"0\",\"\",\"5\",\"UTC\",\"false\",\"\",\"\",\"t4\",\"\"",
        r#""","Work","Skip it","TEXT","","N","","0","-1","2026-10-03T08:00:00+0000","6","UTC","false","","","t5","""#,
        r#""Travel","Rome 2019","Book hotel","TEXT","","N","","0","0","","1","UTC","false","","Y","t6","""#,
        r#""","Ideas","Trip","NOTE","Rome or Lisbon?","N","2026-10-20T07:30:00+0000","5","2","","1","UTC","false","","","t7","""#,
    ]
    .join("\n")
}

/// A picked file.
fn file(name: &str, text: &str) -> InputFile {
    InputFile {
        name: name.into(),
        text: text.into(),
    }
}

/// Here: the list "work" with a task and the area "Home" (the user's own: no Personal made).
fn here() -> Vec<LocalRecord> {
    vec![
        record(
            "l1",
            "l1",
            "list",
            &json!({ "name": "work", "order": "a0" }),
        ),
        record(
            "t1",
            "l1",
            "item",
            &json!({ "title": "Mine", "list": "l1", "order": "a0", "body": "", "deletedAt": null }),
        ),
        record(
            "a1",
            "a1",
            "list",
            &json!({ "name": "Home", "order": "a1", "kind": "area" }),
        ),
    ]
}

impl World {
    fn file(&mut self, choices: Vec<ListChoice>, merge: &[&str]) -> Vec<SyncOp> {
        self.import(ImportEvent::File {
            now: NOON,
            source: Source::Ticktick,
            files: vec![file("backup.csv", &ticktick())],
            choices,
            merge: merge.iter().map(|m| (*m).to_owned()).collect(),
            personal_name: "Personal".into(),
        })
    }

    /// The live and archived lists and areas: (id, name, kind, archived), by name.
    fn lists(&self) -> Vec<(String, String, String, bool)> {
        let mut out: Vec<_> = self
            .all("list")
            .into_iter()
            .map(|(id, f)| {
                (
                    id,
                    f["name"].as_str().unwrap().to_owned(),
                    f["kind"].as_str().unwrap_or("list").to_owned(),
                    !f["archivedAt"].is_null(),
                )
            })
            .collect();
        out.sort_by(|a, b| (&a.1, &a.0).cmp(&(&b.1, &b.0)));
        out
    }

    /// The lists named `name` other than the ones here before.
    fn made(&self, name: &str) -> Vec<String> {
        self.lists()
            .into_iter()
            .filter(|(id, n, ..)| n == name && !["l1", "a1"].contains(&id.as_str()))
            .map(|(id, ..)| id)
            .collect()
    }

    /// The area list `id` is placed in.
    fn area_of(&self, id: &str) -> Option<String> {
        self.all("placement")
            .into_iter()
            .find(|(_, f)| f["list"] == id)
            .and_then(|(_, f)| f["parent"].as_str().map(str::to_owned))
    }
}

fn progress(notes: &[SyncOp]) -> Vec<(usize, usize)> {
    notes
        .iter()
        .filter_map(|n| match n {
            SyncOp::ImportProgress { count, total } => Some((*count, *total)),
            _ => None,
        })
        .collect()
}

#[test]
fn a_ticktick_backup_reads_as_its_lists_with_the_folders_and_lists_named_here() {
    let w = World::new("u1", NOON, &here(), &json!("unset"), Some(&start()));
    let p = w.core.import_file(FileInput {
        source: Source::Ticktick,
        files: vec![file("backup.csv", &ticktick())],
        now: NOON,
    });
    assert_eq!(p.errors, []);
    assert_eq!(p.tasks, 7);
    let lists: Vec<_> = p
        .lists
        .iter()
        .map(|l| {
            (
                l.name.as_str(),
                l.icon.as_deref(),
                l.folder.as_deref(),
                l.archived,
                l.tasks,
            )
        })
        .collect();
    assert_eq!(
        lists,
        [
            ("Groceries", Some("emoji:🛒"), Some("🏠 Home"), false, 3),
            ("Work", None, None, false, 2),
            ("Rome 2019", None, Some("Travel"), true, 1),
            ("Ideas", None, None, false, 1),
        ]
    );
    // The folder matches the area (without its emoji), the list the list; Travel and Ideas
    // nothing.
    assert_eq!(
        p.clashes,
        [
            FileClash {
                key: "folder:home".into(),
                name: "🏠 Home".into(),
                kind: ClashKind::Folder,
                lists: vec![0],
            },
            FileClash {
                key: "work".into(),
                name: "Work".into(),
                kind: ClashKind::List,
                lists: vec![1],
            },
        ]
    );
    // What isn't a backup, and one without a task.
    let bad = |text: &str| {
        let p = w.core.import_file(FileInput {
            source: Source::Ticktick,
            files: vec![file("x.csv", text)],
            now: NOON,
        });
        assert!(p.lists.is_empty());
        p.errors.into_iter().map(|e| e.error).collect::<Vec<_>>()
    };
    assert_eq!(bad("a,b\n1,2"), [FileError::NotIt]);
    assert_eq!(
        bad(r#""Folder Name","List Name","Title""#),
        [FileError::NoTasks]
    );
}

#[test]
fn several_files_are_each_read_on_their_own_and_their_lists_go_together() {
    let w = World::new("u1", NOON, &here(), &json!("unset"), Some(&start()));
    let p = w.core.import_file(FileInput {
        source: Source::Ticktick,
        files: vec![
            file("notes.txt", "Title,Due\nMilk,today"),
            file("backup.csv", &ticktick()),
            file("empty.csv", r#""Folder Name","List Name","Title""#),
            file("again.csv", &ticktick()),
        ],
        now: NOON,
    });
    assert_eq!(
        p.errors,
        [
            FileProblem {
                file: "notes.txt".into(),
                error: FileError::NotIt
            },
            FileProblem {
                file: "empty.csv".into(),
                error: FileError::NoTasks
            },
        ]
    );
    assert_eq!(p.lists.len(), 8);
    assert_eq!(p.tasks, 14);
    // A clash names every list of the files it's about.
    assert_eq!(p.clashes[1].key, "work");
    assert_eq!(p.clashes[1].lists, [1, 5]);
}

#[test]
fn keeping_both_makes_areas_for_folders_and_lists_with_their_tasks_archived_ones_archived() {
    let mut w = World::new("u1", NOON, &here(), &json!("unset"), Some(&start()));
    // The choices the preview starts at: Archive for the list the file archived.
    let archived = vec![
        ListChoice::Keep,
        ListChoice::Keep,
        ListChoice::Archive,
        ListChoice::Keep,
    ];
    let notes = w.file(archived, &[]);
    // Areas aren't lists to count.
    assert_eq!(made(&notes), (4, 7));
    let p = progress(&notes);
    assert_eq!(p, (1..=7).map(|n| (n, 7)).collect::<Vec<_>>());
    let lists: Vec<_> = w
        .lists()
        .into_iter()
        .map(|(_, n, k, a)| (n, k, a))
        .collect();
    let row = |n: &str, k: &str, a: bool| (n.to_owned(), k.to_owned(), a);
    // A second Home area and a second Work list; Travel holds only an archived list: archived.
    assert_eq!(
        lists,
        [
            row("Groceries", "list", false),
            row("Home", "area", false),
            row("Home", "area", false),
            row("Ideas", "list", false),
            row("Rome 2019", "list", true),
            row("Travel", "area", true),
            row("Work", "list", false),
            row("work", "list", false),
        ]
    );
    let home = w.made("Home");
    assert_eq!(home.len(), 1);
    assert_eq!(w.fields(&home[0])["icon"], json!("emoji:🏠"));
    let groceries = w.list("Groceries");
    assert_eq!(w.fields(&groceries)["icon"], json!("emoji:🛒"));
    assert_eq!(w.area_of(&groceries), Some(home[0].clone()));
    let rome = w.list("Rome 2019");
    assert_eq!(w.area_of(&rome), Some(w.list("Travel")));
    // Without a folder: in no area (they show in the first).
    assert_eq!(w.area_of(&w.list("Ideas")), None);
    let work = w.made("Work");
    assert_eq!(w.area_of(&work[0]), None);
    // The list here is as it was.
    assert_eq!(w.tasks("l1"), [("Mine".into(), false)]);

    // Tasks in TickTick's order, the subtask under its parent, the section, done and dates.
    assert_eq!(
        w.tasks(&groceries),
        [
            ("Bread".into(), true),
            ("Milk".into(), false),
            ("Oat milk".into(), false),
        ]
    );
    let (milk_id, milk) = w.task("Milk");
    assert_eq!(w.task("Oat milk").1["parent"], json!(milk_id));
    assert_eq!(milk["body"], json!("Oat, please"));
    assert_eq!(milk["priority"], json!(3));
    assert_eq!(
        milk["start"],
        json!({ "date": "2026-10-20", "time": "09:30" })
    );
    let to_buy = w.fields(milk["section"].as_str().unwrap());
    assert_eq!(to_buy["name"], json!("To buy"));
    assert_eq!(
        w.records[milk["section"].as_str().unwrap()].space_id,
        groceries
    );
    assert_eq!(
        w.task("Bread").1["completedAt"],
        json!("2026-10-02T08:00:00.000Z")
    );
    // A checklist with its lines, the ticked one done.
    let party = w.task("Party").1;
    assert_eq!(party["checklistMode"], json!(true));
    assert_eq!(party["body"], json!("Bring:"));
    let mut lines: Vec<(String, bool)> = party["checklist"]
        .as_object()
        .unwrap()
        .values()
        .map(|l| {
            let f = l.get("fields").unwrap_or(l);
            (f["text"].as_str().unwrap().to_owned(), !f["done"].is_null())
        })
        .collect();
    lines.sort();
    assert_eq!(lines, [("cake".into(), false), ("plates".into(), true)]);
    // Won't Do: closed, cancelled.
    let skip = w.task("Skip it").1;
    assert_eq!(skip["cancelled"], json!(true));
    assert_eq!(skip["completedAt"], json!("2026-10-03T08:00:00.000Z"));
    // A note: no date, priority or completion.
    let trip = w.task("Trip").1;
    assert_eq!(trip["kind"], json!("note"));
    assert!(trip["start"].is_null());
    assert_eq!(trip["priority"].as_i64().unwrap_or(0), 0);
    assert!(trip["completedAt"].is_null());
}

#[test]
fn adding_to_mine_fills_the_area_and_the_list_here() {
    let mut w = World::new("u1", NOON, &here(), &json!("unset"), Some(&start()));
    let notes = w.file(vec![ListChoice::Keep; 4], &["folder:home", "work"]);
    assert_eq!(made(&notes), (3, 7));
    // No second Home, no second Work.
    assert!(w.made("Home").is_empty());
    assert!(w.made("Work").is_empty());
    assert_eq!(w.area_of(&w.list("Groceries")), Some("a1".into()));
    // Work's tasks after the one here.
    assert_eq!(
        w.tasks("l1"),
        [
            ("Mine".into(), false),
            ("Party".into(), false),
            ("Skip it".into(), true),
        ]
    );
    assert_eq!(w.fields("l1")["name"], json!("work"));
}

#[test]
fn each_list_is_kept_omitted_or_archived_as_chosen() {
    let mut w = World::new("u1", NOON, &here(), &json!("unset"), Some(&start()));
    // Groceries kept, Work archived (merged by name, but archived wins: a list of its own),
    // Rome 2019 kept though the file archived it, Ideas left out.
    let notes = w.file(
        vec![
            ListChoice::Keep,
            ListChoice::Archive,
            ListChoice::Keep,
            ListChoice::Omit,
        ],
        &["work"],
    );
    assert_eq!(made(&notes), (3, 6));
    assert_eq!(progress(&notes).last(), Some(&(6, 6)));
    let state = |name: &str| {
        w.lists()
            .into_iter()
            .filter(|(id, n, ..)| n == name && id != "l1" && id != "a1")
            .map(|(_, _, k, a)| (k, a))
            .collect::<Vec<_>>()
    };
    assert!(state("Ideas").is_empty());
    assert!(w.all("item").iter().all(|(_, f)| f["title"] != "Trip"));
    assert_eq!(state("Work"), [("list".to_owned(), true)]);
    assert_eq!(w.tasks("l1"), [("Mine".into(), false)]);
    assert_eq!(
        w.tasks(&w.made("Work")[0]),
        [("Party".into(), false), ("Skip it".into(), true)]
    );
    // Kept: live, in its folder's area, which is live too.
    assert_eq!(state("Rome 2019"), [("list".to_owned(), false)]);
    assert_eq!(state("Travel"), [("area".to_owned(), false)]);
    assert_eq!(w.area_of(&w.list("Rome 2019")), Some(w.list("Travel")));
    assert_eq!(state("Groceries"), [("list".to_owned(), false)]);
}

#[test]
fn a_folder_makes_the_personal_area_first_when_the_user_has_none() {
    let records = [record(
        "l1",
        "l1",
        "list",
        &json!({ "name": "Errands", "order": "a0" }),
    )];
    let mut w = World::new("u1", NOON, &records, &json!("unset"), Some(&start()));
    // No choices: each as the preview starts it (Rome 2019 archived, with Travel).
    let notes = w.file(Vec::new(), &[]);
    assert_eq!(made(&notes), (4, 7));
    let areas: Vec<String> = w
        .lists()
        .into_iter()
        .filter(|(_, _, k, _)| k == "area")
        .map(|(_, n, ..)| n)
        .collect();
    assert_eq!(areas, ["Home", "Personal", "Travel"]);
    let archived: Vec<String> = w
        .lists()
        .into_iter()
        .filter(|(.., a)| *a)
        .map(|(_, n, ..)| n)
        .collect();
    assert_eq!(archived, ["Rome 2019", "Travel"]);
}

#[test]
fn a_file_that_isnt_a_backup_ends_in_its_error_and_writes_nothing() {
    let mut w = World::new("u1", NOON, &here(), &json!("unset"), Some(&start()));
    let before: Vec<String> = w.records.keys().cloned().collect();
    let notes = w.import(ImportEvent::File {
        now: NOON,
        source: Source::Ticktick,
        files: vec![file("notes.csv", "Title,Due\nMilk,today")],
        choices: Vec::new(),
        merge: Vec::new(),
        personal_name: "Personal".into(),
    });
    let error = notes.iter().find_map(|n| match n {
        SyncOp::Done {
            call: Call::Import { lists, tasks },
            error,
        } => Some((*lists, *tasks, error.clone())),
        _ => None,
    });
    assert_eq!(error, Some((0, 0, Some("notIt".into()))));
    assert!(progress(&notes).is_empty());
    let after: Vec<String> = w.records.keys().cloned().collect();
    assert_eq!(before, after);
}

#[test]
fn a_file_that_isnt_one_among_others_is_left_out_and_the_others_come_in() {
    let mut w = World::new("u1", NOON, &here(), &json!("unset"), Some(&start()));
    let notes = w.import(ImportEvent::File {
        now: NOON,
        source: Source::Ticktick,
        files: vec![
            file("notes.csv", "Title,Due\nMilk,today"),
            file("backup.csv", &ticktick()),
        ],
        choices: Vec::new(),
        merge: Vec::new(),
        personal_name: "Personal".into(),
    });
    assert_eq!(made(&notes), (4, 7));
    assert_eq!(w.tasks(&w.made("Groceries")[0]).len(), 3);
}

/// A Takeout's Tasks.json (the web's `google-tasks.test.ts`, shortened): My Tasks with a task,
/// its subtasks (one done) and a dated task with a Gmail link, and an empty Shopping.
fn google_tasks() -> String {
    json!({
      "kind": "tasks#taskLists",
      "items": [
        { "title": "My Tasks", "items": [
          { "id": "b2", "title": "Book flights", "position": "00000000000000000001",
            "status": "needsAction", "due": "2026-11-14T00:00:00.000Z",
            "links": [{ "type": "email", "description": "Your trip",
                        "link": "https://mail.google.com/mail/#all/18f0c" }] },
          { "id": "a1", "title": "Renew passport", "notes": "Photos first",
            "position": "00000000000000000000", "status": "needsAction" },
          { "id": "a1-2", "title": "Fill in the form", "parent": "a1",
            "position": "00000000000000000001", "status": "completed",
            "completed": "2026-10-29T18:30:00.000Z" },
          { "id": "a1-1", "title": "Get photos", "parent": "a1",
            "position": "00000000000000000000", "status": "needsAction" },
          { "id": "gone", "title": "Deleted one", "position": "2", "deleted": true }
        ] },
        { "title": "Shopping" }
      ]
    })
    .to_string()
}

#[test]
fn a_google_takeout_reads_its_first_tasks_export_and_imports_lists_subtasks_and_dates() {
    let mut w = World::new("u1", NOON, &here(), &json!("unset"), Some(&start()));
    // The zip's JSON entries, each named `<zip>/<entry>`: an archive index first. The ones
    // that aren't Tasks are skipped without an error.
    let files = vec![
        file(
            "takeout.zip/Takeout/archive_browser.json",
            r#"{"title":"not tasks"}"#,
        ),
        file("takeout.zip/Takeout/Fit/broken.json", "{broken"),
        file("takeout.zip/Takeout/Tasks/Tasks.json", &google_tasks()),
    ];
    let p = w.core.import_file(FileInput {
        source: Source::Google,
        files: files.clone(),
        now: NOON,
    });
    assert_eq!(p.errors, []);
    let names: Vec<_> = p.lists.iter().map(|l| (l.name.as_str(), l.tasks)).collect();
    assert_eq!(names, [("My Tasks", 4), ("Shopping", 0)]);
    // Nothing in it that's a Tasks export: one error for the whole pick, naming its first file.
    let none = w.core.import_file(FileInput {
        source: Source::Google,
        files: vec![
            file("takeout.zip/Takeout/a.json", "{}"),
            file("takeout.zip/Takeout/b.json", "[]"),
        ],
        now: NOON,
    });
    assert_eq!(
        none.errors,
        [FileProblem {
            file: "takeout.zip/Takeout/a.json".into(),
            error: FileError::NotIt
        }]
    );

    let notes = w.import(ImportEvent::File {
        now: NOON,
        source: Source::Google,
        files,
        choices: Vec::new(),
        merge: Vec::new(),
        personal_name: "Personal".into(),
    });
    assert_eq!(made(&notes), (2, 4));
    let mine = w.list("My Tasks");
    assert_eq!(
        w.tasks(&mine),
        [
            ("Renew passport".to_owned(), false),
            ("Get photos".to_owned(), false),
            ("Book flights".to_owned(), false),
            ("Fill in the form".to_owned(), true),
        ]
    );
    assert!(w.tasks(&w.list("Shopping")).is_empty());
    let (passport, f) = w.task("Renew passport");
    assert_eq!(f["body"], "Photos first");
    assert_eq!(w.task("Get photos").1["parent"], json!(passport));
    let done = w.task("Fill in the form").1;
    assert_eq!(done["parent"], json!(passport));
    assert_eq!(done["completedAt"], "2026-10-29T18:30:00.000Z");
    let flights = w.task("Book flights").1;
    assert_eq!(
        flights["start"],
        json!({ "date": "2026-11-14", "time": null })
    );
    assert_eq!(
        flights["body"],
        "[Your trip](https://mail.google.com/mail/#all/18f0c)"
    );
}

/// vtodo.test.ts's fixtures: Nextcloud Tasks (named by X-WR-CALNAME) and Thunderbird (by the file).
const NEXTCLOUD: &str = include_str!("../../../apps/web/src/lib/test-fixtures/nextcloud-tasks.ics");
const THUNDERBIRD: &str = include_str!("../../../apps/web/src/lib/test-fixtures/thunderbird.ics");

#[test]
fn icalendar_files_are_a_list_each_with_dates_reminders_repeats_and_subtasks() {
    let mut w = World::new("u1", NOON, &here(), &json!("unset"), Some(&start()));
    let files = vec![
        file("personal.ics", NEXTCLOUD),
        file("notes.txt", "Title,List Name\nfoo,bar"),
        file(
            "events.ics",
            "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:e\r\nEND:VEVENT\r\nEND:VCALENDAR",
        ),
        file("Aufgaben.ics", THUNDERBIRD),
    ];
    let p = w.core.import_file(FileInput {
        source: Source::Ics,
        files: files.clone(),
        now: NOON,
    });
    assert_eq!(
        p.errors,
        [
            FileProblem {
                file: "notes.txt".into(),
                error: FileError::NotIt
            },
            FileProblem {
                file: "events.ics".into(),
                error: FileError::NoTasks
            },
        ]
    );
    let names: Vec<_> = p.lists.iter().map(|l| (l.name.as_str(), l.tasks)).collect();
    assert_eq!(names, [("Haushalt", 5), ("Aufgaben", 2)]);

    let notes = w.import(ImportEvent::File {
        now: NOON,
        source: Source::Ics,
        files,
        choices: Vec::new(),
        merge: Vec::new(),
        personal_name: "Personal".into(),
    });
    assert_eq!(made(&notes), (2, 7));
    let haushalt = w.list("Haushalt");
    assert_eq!(
        w.tasks(&haushalt),
        [
            ("Müll rausbringen".to_owned(), false),
            ("Steuererklärung abgeben".to_owned(), false),
            ("Belege sortieren".to_owned(), true),
            ("Elternabend".to_owned(), false),
            ("Alte Fahrradreifen entsorgen".to_owned(), true),
        ]
    );
    assert_eq!(w.tasks(&w.list("Aufgaben")).len(), 2);
    let (tax, f) = w.task("Steuererklärung abgeben");
    assert_eq!(f["start"], json!({ "date": "2026-11-10", "time": "09:00" }));
    assert_eq!(
        f["deadline"],
        json!({ "date": "2026-11-15", "time": "18:00" })
    );
    assert_eq!(f["reminders"], json!([-30]));
    assert_eq!(f["deadlineReminders"], json!([-1440]));
    assert_eq!(f["priority"], 3);
    assert_eq!(f["tags"], json!(["Finanzen", "Papierkram"]));
    let sub = w.task("Belege sortieren").1;
    assert_eq!(sub["parent"], json!(tax));
    assert_eq!(sub["completedAt"], "2026-10-27T16:30:00.000Z");
    let trash = w.task("Müll rausbringen").1;
    assert_eq!(
        trash["start"],
        json!({ "date": "2026-11-04", "time": null })
    );
    assert_eq!(trash["repeat"]["freq"], "weekly");
    assert_eq!(trash["repeat"]["days"], json!([3]));
    let meeting = w.task("Elternabend").1;
    // COUNT and UNTIL are stored as the repeat's end.
    assert_eq!(meeting["repeat"]["freq"], "monthly");
    assert_eq!(meeting["repeatEnd"], json!({ "left": 6 }));
    assert_eq!(
        meeting["body"],
        "Repeats: RRULE:FREQ=MONTHLY;COUNT=6;BYDAY=2TH"
    );
    let oil = w.task("Ölwechsel").1;
    assert_eq!(oil["repeat"]["freq"], "yearly");
    assert_eq!(oil["repeatEnd"], json!({ "until": "2030-01-15" }));
}

// ---- Google Keep (qBqE1nsP) ----

/// 2020-09-13, when the notes below were made in Keep.
const KEPT: u64 = 1_600_000_000_000;

/// A Takeout with a note, a pinned checklist, an archived note with a picture, and one in the
/// trash; `more` notes beside them.
fn takeout(more: &[(&str, Value)]) -> KeepInput {
    let note = |at: u64, v: Value| {
        let mut v = v;
        v["createdTimestampUsec"] = json!((KEPT + at) * 1000);
        v["userEditedTimestampUsec"] = json!((KEPT + at) * 1000);
        v.to_string()
    };
    let mut files = vec![
        (
            "plan",
            note(
                3,
                json!({ "title": "Plan", "textContent": "Sea", "labels": [{ "name": "Trip" }] }),
            ),
        ),
        (
            "shop",
            note(
                2,
                json!({ "title": "Shop", "isPinned": true, "listContent": [
            { "text": "Milk", "isChecked": true }, { "text": "Tea", "isChecked": false },
        ] }),
            ),
        ),
        (
            "old",
            note(
                1,
                json!({ "title": "Old", "textContent": "x", "isArchived": true,
            "attachments": [{ "filePath": "1.jpg", "mimetype": "image/jpeg" }] }),
            ),
        ),
        (
            "gone",
            note(0, json!({ "title": "Gone", "isTrashed": true })),
        ),
    ];
    for (i, (name, v)) in more.iter().enumerate() {
        files.push((name, note(10 + i as u64, v.clone())));
    }
    serde_json::from_value(json!({
        "files": files.iter().map(|(name, text)| json!({
            "name": format!("Takeout/Keep/{name}.json"), "text": text,
        })).collect::<Vec<_>>(),
        "entries": [{ "name": "Takeout/Keep/1.jpg", "size": 5 }],
        "words": { "list": "Google Keep", "archive": "Google Keep archive", "picture": "Picture" },
        "maxFileBytes": 1000,
    }))
    .unwrap()
}

fn keep(w: &mut World, input: KeepInput) -> KeepMade {
    let notes = w.import(ImportEvent::Keep { now: NOON, input });
    notes
        .into_iter()
        .find_map(|n| match n {
            SyncOp::Done {
                call: Call::Keep(made),
                error,
            } => {
                assert_eq!(error, None);
                Some(made)
            }
            _ => None,
        })
        .unwrap()
}

/// The stored records but for the import's own.
fn others(w: &World) -> Vec<LocalRecord> {
    let mine = [w.list("Google Keep"), w.list("Google Keep archive")];
    w.records
        .values()
        .filter(|r| !mine.contains(&r.space_id) && r.payload.as_ref().unwrap()["type"] != "key")
        .cloned()
        .collect()
}

#[test]
fn keeps_notes_come_into_lists_of_their_own() {
    let here = [
        record(
            "l1",
            "l1",
            "list",
            &json!({ "name": "Mine", "order": "a5" }),
        ),
        record(
            "t1",
            "l1",
            "item",
            &json!({ "title": "Plan", "order": "a0" }),
        ),
    ];
    let mut w = World::new("me", NOON, &here, &json!(null), None);
    let made = keep(&mut w, takeout(&[]));
    assert_eq!((made.lists, made.notes, made.already), (2, 3, 0));
    assert_eq!(made.list, Some(w.list("Google Keep")));

    let list = w.list("Google Keep");
    let archive = w.list("Google Keep archive");
    assert!(w.fields(&list)["order"].as_str().unwrap() > "a5");
    assert!(w.fields(&list)["archivedAt"].is_null());
    assert!(!w.fields(&archive)["archivedAt"].is_null());
    assert_eq!(w.tasks("l1"), [("Plan".to_owned(), false)]);
    assert_eq!(
        w.tasks(&list),
        [("Plan".to_owned(), false), ("Shop".to_owned(), false)]
    );

    let plan = w
        .records
        .values()
        .find(|r| {
            let fields = r.payload.as_ref().unwrap().get("fields");
            r.space_id == list && fields.is_some_and(|f| f["title"] == "Plan")
        })
        .unwrap();
    let f = &plan.payload.as_ref().unwrap()["fields"];
    assert_eq!((&f["kind"], &f["body"]), (&json!("note"), &json!("Sea")));
    assert_eq!(f["tags"], json!(["Trip"]));
    // Its history starts when it was made in Keep.
    let made_at = &plan.payload.as_ref().unwrap()["ts"]["importedFrom"];
    let made_at = ensydo_kernel::hlc::parse_hlc(made_at.as_str().unwrap()).unwrap();
    assert_eq!(made_at.wall, KEPT + 3);

    let (_, shop) = w.task("Shop");
    assert!(shop.get("kind").is_none());
    assert_eq!(shop["checklistMode"], json!(true));
    assert_eq!(shop["pinnedAt"], json!("2020-09-13T12:26:40.002Z"));
    let mut lines: Vec<(String, bool)> = shop["checklist"]
        .as_object()
        .unwrap()
        .values()
        .map(|l| {
            let f = &l["fields"];
            (f["text"].as_str().unwrap().to_owned(), !f["done"].is_null())
        })
        .collect();
    lines.sort();
    assert_eq!(
        lines,
        [("Milk".to_owned(), true), ("Tea".to_owned(), false)]
    );

    // The picture is the shell's to attach.
    let (old, _) = w.task("Old");
    let [a] = made.attach.as_slice() else {
        panic!("{:?}", made.attach)
    };
    assert_eq!((&a.item, &a.list), (&old, &archive));
    assert_eq!(a.entry, "Takeout/Keep/1.jpg");
    // The note's own moment, and which file it is.
    let digits = a.added_at.strip_prefix("2020-09-13T12:26:40.001").unwrap();
    assert!(digits.len() == 13 && digits.ends_with('Z'), "{digits}");
}

#[test]
fn importing_keep_again_brings_only_whats_new() {
    let mut w = World::new("me", NOON, &[], &json!(null), None);
    let first = keep(&mut w, takeout(&[]));
    let (old, _) = w.task("Old");
    // The picture came in; the note was changed and one put into the trash since.
    w.records.get_mut(&old).unwrap().payload.as_mut().unwrap()["fields"]["attachments"] = json!({
        "f1": { "t": "00000000100aadev1", "fields": { "name": "1.jpg",
            "addedAt": first.attach[0].added_at, "deletedAt": "2026-12-01T00:00:00.000Z" } },
    });
    let (plan, _) = w.task("Plan");
    let fields = &mut w.records.get_mut(&plan).unwrap().payload.as_mut().unwrap()["fields"];
    fields["title"] = json!("My plan");
    let (shop, _) = w.task("Shop");
    let fields = &mut w.records.get_mut(&shop).unwrap().payload.as_mut().unwrap()["fields"];
    fields["deletedAt"] = json!("2026-12-01T00:00:00.000Z");

    let before = w.records.clone();
    let made = keep(&mut w, takeout(&[]));
    assert_eq!((made.lists, made.notes, made.already), (0, 0, 3));
    assert_eq!(made.list, Some(w.list("Google Keep")), "where they are");
    assert!(made.attach.is_empty());
    assert_eq!(w.records, before);

    // A new note goes after the others, into the list there.
    let made = keep(&mut w, takeout(&[("new", json!({ "title": "New" }))]));
    assert_eq!((made.lists, made.notes, made.already), (0, 1, 3));
    assert_eq!(made.list, Some(w.list("Google Keep")));
    let list = w.list("Google Keep");
    assert_eq!(w.tasks(&list).last().unwrap().0, "New");
    for (id, r) in &before {
        assert_eq!(&w.records[id], r);
    }
    assert!(others(&w).iter().all(|r| before.contains_key(&r.id)));
}

/// The app was closed in the middle: only the first notes are here, and none of their pictures.
/// Importing again brings the rest, and each note and picture is there once.
#[test]
fn an_import_that_was_cut_off_is_completed_by_the_next() {
    let input = || {
        let titles: Vec<String> = (0..120).map(|i| format!("N{i:03}")).collect();
        let notes: Vec<(&str, Value)> = titles
            .iter()
            .map(|t| {
                let picture = json!([{ "filePath": format!("{t}.jpg") }]);
                (t.as_str(), json!({ "title": t, "attachments": picture }))
            })
            .collect();
        let mut input = takeout(&notes);
        input
            .entries
            .extend(titles.iter().map(|t| ensydo_kernel::keep::KeepEntry {
                name: format!("Takeout/Keep/{t}.jpg"),
                size: Some(5),
            }));
        input
    };
    // What's written goes in order, 50 at a time: a cut leaves the first of them.
    for stays in [0, 50, 100] {
        let mut w = World::new("me", NOON, &[], &json!(null), None);
        let all = keep(&mut w, input());
        assert_eq!((all.notes, all.attach.len()), (123, 121));
        let list = w.list("Google Keep");
        let titles = w.tasks(&list);
        let gone: BTreeSet<&str> = titles[stays..].iter().map(|(t, _)| t.as_str()).collect();
        w.records.retain(|_, r| {
            let p = r.payload.as_ref().unwrap();
            p["type"] != "item"
                || r.space_id == list && !gone.contains(p["fields"]["title"].as_str().unwrap())
        });
        assert_eq!(w.tasks(&list), titles[..stays]);

        let made = keep(&mut w, input());
        let stays = u32::try_from(stays).unwrap();
        assert_eq!((made.notes, made.already), (123 - stays, stays));
        assert_eq!(w.tasks(&list), titles);
        assert_eq!(w.tasks(&w.list("Google Keep archive")).len(), 1);
        let pictures: BTreeSet<&String> = made.attach.iter().map(|a| &a.item).collect();
        assert_eq!((made.attach.len(), pictures.len()), (121, 121));
    }
}

/// Pictures added to a note in Keep, or taken off it, since the last import: the new ones come,
/// the ones here don't come twice, and they stay in their order.
#[test]
fn a_picture_is_the_same_wherever_it_is_on_its_note() {
    let with = |pictures: &[&str]| {
        let paths: Vec<Value> = pictures.iter().map(|p| json!({ "filePath": p })).collect();
        let mut input = takeout(&[("album", json!({ "title": "Album", "attachments": paths }))]);
        for name in ["1.jpg", "2.jpg", "3.jpg"] {
            input.entries.push(ensydo_kernel::keep::KeepEntry {
                name: format!("Takeout/Keep/{name}"),
                size: Some(5),
            });
        }
        input
    };
    // Brings `pictures` in and attaches what comes; which ones came.
    let bring = |w: &mut World, pictures: &[&str]| -> Vec<String> {
        let made = keep(w, with(pictures));
        let (album, _) = w.task("Album");
        let mine = made.attach.iter().filter(|a| a.item == album);
        let mine: Vec<_> = mine.collect();
        let times: Vec<&str> = mine.iter().map(|a| a.added_at.as_str()).collect();
        assert!(times.is_sorted(), "{times:?}");
        let fields = &mut w.records.get_mut(&album).unwrap().payload.as_mut().unwrap()["fields"];
        if fields["attachments"].is_null() {
            fields["attachments"] = json!({});
        }
        for a in &mine {
            fields["attachments"][&a.name] = json!({ "t": "00000000100aadev1", "fields": {
                "name": a.name, "addedAt": a.added_at, "deletedAt": null } });
        }
        mine.iter().map(|a| a.name.clone()).collect()
    };
    let mut w = World::new("me", NOON, &[], &json!(null), None);
    assert_eq!(bring(&mut w, &["1.jpg", "2.jpg"]), ["1.jpg", "2.jpg"]);
    assert!(bring(&mut w, &["2.jpg", "1.jpg"]).is_empty());
    // The first one taken off, another in the place of the second.
    assert_eq!(bring(&mut w, &["2.jpg", "3.jpg"]), ["3.jpg"]);
    assert!(bring(&mut w, &["3.jpg"]).is_empty());
}

/// Deleting the lists undoes an import; importing again leaves what's in the trash there.
#[test]
fn notes_whose_list_is_in_the_trash_stay_there() {
    let mut w = World::new("me", NOON, &[], &json!(null), None);
    keep(&mut w, takeout(&[]));
    for list in [w.list("Google Keep"), w.list("Google Keep archive")] {
        let list = w.records.get_mut(&list).unwrap().payload.as_mut().unwrap();
        list["fields"]["deletedAt"] = json!("2026-12-01T00:00:00.000Z");
    }
    let before = w.records.clone();
    let made = keep(&mut w, takeout(&[]));
    assert_eq!((made.lists, made.notes, made.already), (0, 0, 3));
    assert!(made.attach.is_empty());
    assert_eq!(w.records, before);
}

/// An import cut off before the pictures were taken: they come with the next one, notes don't
/// come twice.
#[test]
fn a_picture_that_never_came_is_brought_again() {
    let mut w = World::new("me", NOON, &[], &json!(null), None);
    let first = keep(&mut w, takeout(&[]));
    let again = keep(&mut w, takeout(&[]));
    assert_eq!(again.notes, 0);
    assert_eq!(again.attach, first.attach);
}

#[test]
fn many_notes_come_in_order_over_several_writes() {
    let mut w = World::new("me", NOON, &[], &json!(null), None);
    let more: Vec<(&str, Value)> = (0..120)
        .map(|i| ("n", json!({ "title": format!("n{i:03}") })))
        .collect();
    let input = takeout(&more);
    let told = w.import(ImportEvent::Keep { now: NOON, input });
    let progress: Vec<(usize, usize)> = told
        .iter()
        .filter_map(|n| match n {
            SyncOp::ImportProgress { count, total } => Some((*count, *total)),
            _ => None,
        })
        .collect();
    assert_eq!(progress, [(50, 123), (100, 123), (122, 123), (123, 123)]);
    let titles = w.tasks(&w.list("Google Keep"));
    assert_eq!(titles.len(), 122);
    // The last changed first.
    assert_eq!(titles.first().unwrap().0, "n119");
    assert_eq!(titles.last().unwrap().0, "Shop");
}

/// A copy of an imported note isn't the imported one.
#[test]
fn a_copy_doesnt_say_it_was_imported() {
    let mut w = World::new("me", NOON, &[], &json!(null), None);
    keep(&mut w, takeout(&[]));
    let (_, plan) = w.task("Plan");
    assert_eq!(
        plan["importedFrom"],
        json!(format!("keep:{}", (KEPT + 3) * 1000))
    );
    let copied = ensydo_kernel::repo::items::copied_fields(&serde_json::from_value(plan).unwrap());
    assert!(copied.contains_key("title") && !copied.contains_key("importedFrom"));
}

#[test]
fn a_file_without_notes_says_so() {
    let mut w = World::new("me", NOON, &[], &json!(null), None);
    let mut input = takeout(&[]);
    input.files.clear();
    let before = w.records.clone();
    let notes = w.import(ImportEvent::Keep { now: NOON, input });
    assert!(notes.iter().any(|n| matches!(
        n,
        SyncOp::Done { call: Call::Keep(_), error: Some(e) } if e == "No notes from Google Keep"
    )));
    assert_eq!(w.records, before);
}
