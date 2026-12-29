//! A big pull doesn't leave the screens stale (`crates/docs/core-pattern.md`, "A big pull
//! without stale screens"): the sync engine merges a page of 1,000 records in parts of
//! `MODIFY_PART`, tells `Received` once per part, and between the parts the shell's other events
//! and the screens' reads come in, so Today grows part by part before the sync is done. And what a
//! sync brings in that the user hears about ([`screens::notices`], mRBdsDZS).
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "the helpers outside #[test] fns; a panic fails the test"
)]

use std::collections::BTreeMap;
use std::sync::LazyLock;

use ensydo_core::features::reminder::Event as ReminderEvent;
use ensydo_core::features::sync::host::MODIFY_PART;
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::screens::{self, Language, Screen, ScreenKey};
use ensydo_core::{
    Answer, Core, Effect, Event, Request, RequestId, Secrets, ServerOp, StorageOp, SyncOp, Waiting,
};
use ensydo_kernel::hlc::Hlc;
use ensydo_kernel::merge::{Obj, set_fields};
use ensydo_kernel::random::Random;
use ensydo_kernel::record_crypto::{RecordAddress, encrypt_json};
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_types::js::Record;
use ensydo_types::protocol::{PullResponse, ServerRecord};
use ensydo_types::wire::encode_wire;
use serde_json::{Value, json};
use zeroize::Zeroizing;

const USER: &str = "u";
/// The master key: drawn for each run, as a real one is.
static MASTER: LazyLock<[u8; 32]> = LazyLock::new(|| {
    let mut key = [0; 32];
    #[expect(
        clippy::disallowed_methods,
        reason = "the test is the shell, where randomness comes from"
    )]
    getrandom::fill(&mut key).unwrap();
    key
});
/// 2026-12-15 12:00 in Berlin.
const T0: i64 = 1_797_332_400_000;
/// Records in the pulled page.
const PAGE: usize = 1_000;

fn obj(v: Value) -> Obj {
    match v {
        Value::Object(o) => o,
        _ => Obj::new(),
    }
}

/// A task for today another device wrote, as the server hands it over: encrypted with the master
/// key, in the personal space.
fn incoming(n: usize, stamp: &str) -> ServerRecord {
    incoming_with(n, stamp, &[])
}

/// [`incoming`] with `more` fields.
fn incoming_with(n: usize, stamp: &str, more: &[(&str, Value)]) -> ServerRecord {
    let mut fields = vec![
        ("title".into(), Some(json!(format!("Task {n}")))),
        ("order".into(), Some(json!(format!("a{n:04}")))),
        (
            "start".into(),
            Some(json!({ "date": "2026-12-15", "time": null })),
        ),
    ];
    for (k, v) in more {
        fields.retain(|(f, _): &(String, Option<Value>)| f != k);
        fields.push(((*k).to_owned(), Some(v.clone())));
    }
    let id = format!("r{n:04}");
    incoming_record(&id, "item", stamp, &fields, u64::try_from(n).unwrap() + 1)
}

/// A record of type `kind` with `fields`, as the server hands it over at `seq`.
fn incoming_record(
    id: &str,
    kind: &str,
    stamp: &str,
    fields: &[(String, Option<Value>)],
    seq: u64,
) -> ServerRecord {
    let at = Sealed {
        space: USER,
        key_id: "master",
        key: &MASTER,
    };
    incoming_in(&at, id, kind, stamp, fields, seq)
}

/// Where a record comes from and the key it's sealed with.
struct Sealed<'a> {
    space: &'a str,
    key_id: &'a str,
    key: &'a [u8; 32],
}

/// [`incoming_record`] in space `at`.
fn incoming_in(
    at: &Sealed<'_>,
    id: &str,
    kind: &str,
    stamp: &str,
    fields: &[(String, Option<Value>)],
    seq: u64,
) -> ServerRecord {
    struct Counter(u8);
    impl Random for Counter {
        fn fill(&mut self, dest: &mut [u8]) {
            for b in dest {
                self.0 = self.0.wrapping_add(1);
                *b = self.0;
            }
        }
    }
    let base = obj(json!({"type": kind, "schema": 4, "t": stamp, "fields": {}}));
    let payload = set_fields(&base, fields, &mut |_| stamp.to_owned()).unwrap();
    let address = RecordAddress {
        space_id: at.space,
        id,
        key_id: at.key_id,
    };
    ServerRecord {
        space_id: at.space.into(),
        id: id.to_owned(),
        key_id: at.key_id.into(),
        seq,
        ciphertext: encrypt_json(&mut Counter(0), &address, at.key, &Value::Object(payload))
            .unwrap(),
        trashed: None,
    }
}

/// The Inbox: the personal space's list, which Today groups the tasks under.
fn inbox() -> LocalRecord {
    LocalRecord {
        id: USER.into(),
        space_id: USER.into(),
        key_id: "master".into(),
        payload: Some(obj(json!({
            "type": "list", "schema": 4, "t": "0000000070000dev1",
            "fields": { "name": "Inbox", "inbox": true, "order": "a0" },
        }))),
        seq: 1,
        dirty: false,
        rev: 1,
        synced: None,
        pending: None,
    }
}

fn today() -> ScreenKey {
    ScreenKey::today()
}

/// The tasks Today shows.
fn today_rows(core: &Core) -> Option<usize> {
    match core.screen(&today())? {
        Screen::Today(t) => Some(t.groups.iter().map(|g| g.rows.len()).sum()),
        _ => None,
    }
}

/// The shell: a store (each op one transaction), a server with one page to hand over, the open
/// requests, and what it was told.
struct Shell {
    core: Core,
    records: BTreeMap<String, LocalRecord>,
    meta: BTreeMap<String, String>,
    incoming: Vec<ServerRecord>,
    /// The reminder schedules sent (`PUT /reminders`), their bodies.
    schedules: Vec<Value>,
    open: Vec<Request>,
    notes: Vec<SyncOp>,
    /// Each `Screens` notification that named Today: its tasks then, and whether the sync was
    /// done.
    today_told: Vec<(usize, bool)>,
    /// The spaces a pull lists besides the personal one.
    lists: Vec<Value>,
    /// What `GET /spaces/<list>/members` answers.
    members: Value,
    /// The lists whose people were asked for, in order.
    asked: Vec<String>,
}

impl Shell {
    fn new() -> Self {
        Self::with(Vec::new())
    }

    /// [`Shell::new`] with `extra` records stored before the screens start.
    fn with(extra: Vec<LocalRecord>) -> Self {
        let mut s = Self {
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new([0xa5; 32]),
                master_key: Some(Zeroizing::new(*MASTER)),
            }),
            records: BTreeMap::new(),
            // Moved to keyed ids already: no rekey of the personal space.
            meta: BTreeMap::from([("keyedIds".into(), "2".into())]),
            incoming: Vec::new(),
            schedules: Vec::new(),
            open: Vec::new(),
            notes: Vec::new(),
            today_told: Vec::new(),
            lists: Vec::new(),
            members: json!({ "members": [], "invited": [] }),
            asked: Vec::new(),
        };
        s.update(Event::Sync(SyncEvent::Open {
            now: T0,
            user_id: USER.into(),
            before_merge: false,
        }));
        s.settle();
        // Stored before (an engine opening on a store without its schema starts it over).
        s.records.insert(USER.into(), inbox());
        for r in extra {
            s.records.insert(r.id.clone(), r);
        }
        s.update(Event::Screens(screens::Event::Start {
            now: T0,
            zone: "Europe/Berlin".into(),
            me: Some(USER.into()),
            inbox_name: "Inbox".into(),
            language: Language {
                language: "en".into(),
                day_first: true,
            },
            week_starts_on: None,
            server: None,
            email: None,
        }));
        s.update(Event::Screens(screens::Event::Show { key: today() }));
        s.settle();
        assert!(s.synced(&Call::Open));
        assert_eq!(s.rows(), 0);
        s.notes.clear();
        s.today_told.clear();
        s
    }

    fn take(&mut self, requests: Vec<Request>) {
        for r in requests {
            match (&r.id, &r.effect) {
                (Some(_), _) => self.open.push(r),
                (None, Effect::Sync(op)) => self.notes.push(op.clone()),
                (None, Effect::Screens { changed }) if changed.contains(&today()) => {
                    let done = self.synced(&Call::Sync);
                    let rows = today_rows(&self.core).unwrap_or(0);
                    self.today_told.push((rows, done));
                }
                (None, _) => {}
            }
        }
    }

    fn update(&mut self, event: Event) {
        let out = self.core.update(event);
        self.take(out);
    }

    /// Answers open request `id` the way the store and server would now.
    fn answer(&mut self, id: RequestId) {
        let at = self.open.iter().position(|r| r.id == Some(id)).unwrap();
        let request = self.open.remove(at);
        let answer = match &request.effect {
            Effect::Storage(op) => self.store(op),
            Effect::Server(op) => self.serve(op),
            other => panic!("not a request: {other:?}"),
        };
        let out = self.core.resolve(id, answer).unwrap();
        self.take(out);
    }

    /// Whether request `id` is the screens' (not the sync engine's).
    fn is_screens(&self, id: RequestId) -> bool {
        matches!(self.core.waiting().get(&id), Some(Waiting::Screens(_)))
    }

    /// The screens' open requests.
    fn screens_open(&self) -> Vec<RequestId> {
        self.open
            .iter()
            .filter_map(|r| r.id)
            .filter(|id| self.is_screens(*id))
            .collect()
    }

    /// Answers everything but who's in a list (on its way still), oldest first.
    fn settle_but_members(&mut self) {
        let members = |r: &Request| matches!(&r.effect, Effect::Server(ServerOp::Fetch { path, .. }) if path.ends_with("/members"));
        while let Some(id) = self.open.iter().find(|r| !members(r)).and_then(|r| r.id) {
            self.answer(id);
        }
    }

    /// Answers everything, oldest first, until nothing is open.
    fn settle(&mut self) {
        while let Some(id) = self.open.first().and_then(|r| r.id) {
            self.answer(id);
        }
    }

    fn synced(&self, call: &Call) -> bool {
        self.notes
            .iter()
            .any(|n| matches!(n, SyncOp::Done { call: c, error: None } if c == call))
    }

    fn rows(&self) -> usize {
        today_rows(&self.core).unwrap()
    }

    fn received(&self) -> Vec<&Vec<String>> {
        self.notes
            .iter()
            .filter_map(|n| match n {
                SyncOp::Received { ids } => Some(ids),
                _ => None,
            })
            .collect()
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
            StorageOp::ChildrenOf { .. } => Answer::Records { records: vec![] },
            StorageOp::Dirty => records(&|r| r.dirty && r.payload.is_some()),
            StorageOp::Pending => records(&|r| r.pending.is_some()),
            StorageOp::PutIfUnchanged { rows } => {
                let conflicts: Vec<String> = rows
                    .iter()
                    .filter(|row| {
                        self.records.get(&row.record.id).map_or((0, 0, None), |s| {
                            (s.rev, s.seq, s.pending.as_ref().map(|p| p.seq))
                        }) != (row.base_rev, row.base_seq, row.base_pending_seq)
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

    /// The server: one pull brings `incoming`; nothing is dirty, so nothing is pushed.
    fn serve(&mut self, op: &ServerOp) -> Answer {
        let ServerOp::Fetch { path, body, .. } = op else {
            panic!("not a fetch: {op:?}")
        };
        if path == "/reminders" {
            self.schedules.push(serde_json::from_slice(body).unwrap());
            return Answer::Response {
                status: 204,
                body: Vec::new(),
            };
        }
        // The profile the core makes after a sync (sharing's `SyncProfile`): not this server's.
        if path == "/profile/space" {
            return Answer::Response {
                status: 503,
                body: b"{}".to_vec(),
            };
        }
        if let Some(list) = path
            .strip_suffix("/members")
            .and_then(|p| p.rsplit('/').next())
        {
            self.asked.push(list.to_owned());
            return Answer::Response {
                status: 200,
                body: serde_json::to_vec(&self.members).unwrap(),
            };
        }
        assert_eq!(path, "/sync/pull");
        let records = std::mem::take(&mut self.incoming);
        let seq = u64::try_from(records.len()).unwrap();
        let personal = json!({"id": USER, "kind": "personal", "role": "owner", "members": 1});
        let page = PullResponse {
            spaces: std::iter::once(&personal)
                .chain(&self.lists)
                .map(|s| serde_json::from_value(s.clone()).unwrap())
                .collect(),
            records,
            purged: vec![],
            cursors: Record(
                std::iter::once(USER)
                    .chain(self.lists.iter().filter_map(|s| s["id"].as_str()))
                    .map(|s| (s.to_owned(), seq))
                    .collect(),
            ),
            more: false,
            epoch: Some("e1".into()),
            restart: None,
            shares: None,
            identity: None,
            trash: None,
        };
        Answer::Response {
            status: 200,
            body: encode_wire(&page).unwrap(),
        }
    }
}

/// The engine's open read of a merge's part: a `GetMany` of more than one record that the sync
/// engine waits for.
fn part_read(s: &Shell) -> Option<RequestId> {
    s.open.iter().find_map(|r| match (&r.id, &r.effect) {
        (Some(id), Effect::Storage(StorageOp::GetMany { ids }))
            if ids.len() > 1 && !s.is_screens(*id) =>
        {
            Some(*id)
        }
        _ => None,
    })
}

#[test]
fn a_big_pull_updates_the_screens_part_by_part_while_it_is_applied() {
    let mut s = Shell::new();
    let stamp = Hlc::new("remote0001")
        .unwrap()
        .now(u64::try_from(T0).unwrap());
    s.incoming = (0..PAGE).map(|n| incoming(n, &stamp)).collect();
    s.update(Event::Sync(SyncEvent::Sync { now: T0 }));

    // Up to the first part's read: the pull, its records opened in the core, the queues read.
    while part_read(&s).is_none() {
        let id = s.open.first().and_then(|r| r.id).unwrap();
        s.answer(id);
    }
    let parts = PAGE / MODIFY_PART;
    let mut between = 0;
    for part in 1..=parts {
        // The engine waits for this part's read: the core's step ended, and the shell's own
        // events and the screens' reads go first.
        let read = part_read(&s).unwrap();
        assert_eq!(s.records.len(), 1 + (part - 1) * MODIFY_PART, "part {part}");
        if part > 1 {
            assert!(!s.synced(&Call::Sync), "the sync goes on");
            // The screens read again what the part before wrote, and show it already.
            let rereads = s.screens_open();
            assert_eq!(rereads.len(), 1, "one reread per part: {:?}", s.open);
            for id in rereads {
                s.answer(id);
            }
            assert_eq!(s.rows(), (part - 1) * MODIFY_PART, "part {part}");
            // Another event of the shell's, in between: it's handled at once.
            let task = ScreenKey::Task {
                id: format!("r{:04}", (part - 1) * MODIFY_PART - 1),
            };
            s.update(Event::Screens(screens::Event::Show { key: task.clone() }));
            assert!(
                matches!(s.core.screen(&task), Some(Screen::Task(_))),
                "the task the last part wrote is there"
            );
            // A card shown asks for its comment not sent (once): answered at once.
            let draft = format!("commentDraft:r{:04}", (part - 1) * MODIFY_PART - 1);
            let drafts: Vec<RequestId> = s
                .open
                .iter()
                .filter(|r| matches!(&r.effect, Effect::Storage(StorageOp::GetMeta { key }) if *key == draft))
                .filter_map(|r| r.id)
                .collect();
            assert_eq!(drafts.len(), 1, "part {part}");
            for id in drafts {
                s.answer(id);
            }
            s.update(Event::Screens(screens::Event::Hide { key: task }));
            between += 1;
        }
        // The part: its read, its compare-and-set.
        s.answer(read);
        let put = s
            .open
            .iter()
            .find(|r| matches!(r.effect, Effect::Storage(StorageOp::PutIfUnchanged { .. })))
            .and_then(|r| r.id)
            .unwrap();
        s.answer(put);
    }
    s.settle();
    assert!(s.synced(&Call::Sync), "{:?}", s.notes);
    assert_eq!(between, parts - 1);
    assert_eq!(s.records.len(), 1 + PAGE);
    assert_eq!(s.rows(), PAGE);

    // One `Received` per part, with that part's records, and nothing told twice.
    let received = s.received();
    assert_eq!(received.len(), parts, "{received:?}");
    for (n, ids) in received.iter().enumerate() {
        assert_eq!(ids.len(), MODIFY_PART);
        assert_eq!(ids[0], format!("r{:04}", n * MODIFY_PART));
    }
    // One `Screens` per part for Today, each with that part's tasks more, every one before the
    // sync was done (the sync's end reads everything again, which changes nothing more).
    let expected: Vec<(usize, bool)> = (1..=parts).map(|p| (p * MODIFY_PART, false)).collect();
    assert_eq!(s.today_told, expected);
}

/// A small pull (not in steps) is told once, by the engine's `onReceived`, as before, and read
/// again once.
#[test]
fn a_small_pull_is_told_once() {
    let mut s = Shell::new();
    let stamp = Hlc::new("remote0001")
        .unwrap()
        .now(u64::try_from(T0).unwrap());
    s.incoming = (0..3).map(|n| incoming(n, &stamp)).collect();
    s.update(Event::Sync(SyncEvent::Sync { now: T0 }));
    s.settle();
    assert!(s.synced(&Call::Sync));
    assert_eq!(
        s.received(),
        [&vec!["r0000".to_owned(), "r0001".into(), "r0002".into()]]
    );
    assert_eq!(s.today_told, [(3, false)]);
}

/// a1jkqT0O: a task done on another device comes in with a sync; the reminder upload the shell
/// asks for at the sync's end (`Synced`) waits for the screens to read the records again, so
/// the server isn't told the done task's reminder.
#[test]
fn the_reminder_upload_after_a_sync_has_what_the_sync_brought() {
    let mut s = Shell::new();
    let clock = |ms: i64| {
        Hlc::new("remote0001")
            .unwrap()
            .now(u64::try_from(ms).unwrap())
    };
    let reminded = [
        ("start", json!({ "date": "2026-12-15", "time": "15:00" })),
        ("reminders", json!([0])),
    ];
    s.incoming = vec![incoming_with(0, &clock(T0), &reminded)];
    s.update(Event::Sync(SyncEvent::Sync { now: T0 }));
    s.settle();
    s.update(Event::Reminder(ReminderEvent::Upload { now: T0 }));
    s.settle();
    let fires = |body: &Value| -> Vec<String> {
        body["reminders"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["fire_at"].as_str().unwrap().to_owned())
            .collect()
    };
    assert_eq!(s.schedules.len(), 1);
    assert!(
        fires(&s.schedules[0]).contains(&"2026-12-15T14:00:00.000Z".to_owned()),
        "{}",
        s.schedules[0]
    );

    // Done elsewhere, pulled: the shell asks for the upload once the sync ended, while the
    // screens' read of every record is still on its way.
    let mut done = reminded.to_vec();
    done.push(("completedAt", json!("2026-12-15T11:30:00.000Z")));
    let mut record = incoming_with(0, &clock(T0 + 60_000), &done);
    record.seq = 2;
    s.incoming = vec![record];
    s.notes.clear();
    s.update(Event::Sync(SyncEvent::Sync { now: T0 + 60_000 }));
    while !s.synced(&Call::Sync) {
        let id = s
            .open
            .iter()
            .filter_map(|r| r.id)
            .find(|id| !s.is_screens(*id))
            .unwrap_or_else(|| panic!("the sync waits on nothing: {:?}", s.open));
        s.answer(id);
    }
    assert!(!s.screens_open().is_empty(), "the screens read again");
    s.update(Event::Reminder(ReminderEvent::Upload { now: T0 + 60_000 }));
    s.settle();
    assert_eq!(s.schedules.len(), 2, "{:?}", s.notes);
    assert!(fires(&s.schedules[1]).is_empty(), "{}", s.schedules[1]);
}

/// A record of this user's, stored already (`payload` in the personal space).
fn stored(id: &str, payload: Value) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: USER.into(),
        key_id: "master".into(),
        payload: Some(obj(payload)),
        seq: 1,
        dirty: false,
        rev: 1,
        synced: None,
        pending: None,
    }
}

/// Another of the user's devices, as its record says: `remote0001`, a browser on Windows.
fn other_device() -> LocalRecord {
    stored(
        "dev1",
        json!({
            "type": "device", "schema": 4, "t": "0000000070000dev1",
            "fields": { "device": "remote0001", "ua": "Chrome · Windows" },
        }),
    )
}

/// What [`ScreenKey::Notices`] shows now.
fn notices(core: &Core) -> screens::notices::Notices {
    match core.screen(&ScreenKey::Notices) {
        Some(Screen::Notices(n)) => (**n).clone(),
        other => panic!("not the notices: {other:?}"),
    }
}

impl Shell {
    /// A first sync (catch-up: nothing told) bringing an unrelated task, then the notices shown.
    fn past_first_sync(&mut self) {
        let stamp = Hlc::new("remote0001")
            .unwrap()
            .now(u64::try_from(T0 - 3_600_000).unwrap());
        self.incoming = vec![incoming(900, &stamp)];
        self.update(Event::Sync(SyncEvent::Sync { now: T0 }));
        self.settle();
        self.update(Event::Screens(screens::Event::Show {
            key: ScreenKey::Notices,
        }));
        self.settle();
    }

    /// Pulls `records` at `now`.
    fn pull(&mut self, now: i64, records: Vec<ServerRecord>) {
        self.incoming = records;
        self.update(Event::Sync(SyncEvent::Sync { now }));
        self.settle();
    }
}

/// A clock of device `device` at `ms`.
fn stamp_at(device: &str, ms: i64) -> String {
    Hlc::new(device).unwrap().now(u64::try_from(ms).unwrap())
}

/// mRBdsDZS (updates.shared-notices): a task Ana assigned to the user comes in; the notices say
/// who, what and which task; told, it goes.
#[test]
fn others_news_is_told_once() {
    let mut s = Shell::new();
    s.past_first_sync();
    assert_eq!(notices(&s.core).events, []);
    let at = T0 + 60_000;
    let assigned = [
        ("assignee", json!(USER)),
        ("assignedBy", json!("ana")),
        ("title", json!("Call the plumber")),
    ];
    let mut r = incoming_with(1, &stamp_at("anadevice1", at), &assigned);
    r.seq = 10;
    s.pull(at, vec![r]);
    let n = notices(&s.core);
    assert_eq!(n.events.len(), 1, "{n:?}");
    let e = &n.events[0];
    assert_eq!(
        (e.kind.as_str(), e.subject.as_str(), e.task_id.as_str()),
        ("assigned", "Call the plumber", "r0001")
    );
    assert_eq!(e.by.as_ref().map(|b| b.id.as_str()), Some("ana"));
    assert!(e.live);
    assert!(e.link.contains("/t/"), "{}", e.link);
    let list = e.list.as_ref().unwrap();
    assert_eq!((list.id.as_str(), list.mark.inbox), (USER, true));
    assert_eq!(n.summary, None);

    s.update(Event::Screens(screens::Event::NoticesTold {
        keys: vec![e.key.clone()],
    }));
    assert_eq!(notices(&s.core).events, []);
    // Ana writes again, assigning it anew: told again.
    let later = T0 + 120_000;
    let mut r = incoming_with(1, &stamp_at("anadevice1", later), &assigned);
    r.seq = 11;
    s.pull(later, vec![r]);
    assert_eq!(notices(&s.core).events.len(), 1);
}

/// Several at once are one card: the same person doing the same thing is counted.
#[test]
fn several_at_once_are_summed_up() {
    let mut s = Shell::new();
    s.past_first_sync();
    let at = T0 + 60_000;
    let assigned = [("assignee", json!(USER)), ("assignedBy", json!("ana"))];
    let records = (1..=2)
        .map(|n| {
            let mut r = incoming_with(n, &stamp_at("anadevice1", at), &assigned);
            r.seq = 10 + u64::try_from(n).unwrap();
            r
        })
        .collect();
    s.pull(at, records);
    let n = notices(&s.core);
    assert_eq!(n.events.len(), 2);
    let summary = n.summary.unwrap();
    assert!(summary.same);
    assert_eq!(summary.count, 2);
    assert_eq!(summary.task_ids, ["r0001", "r0002"]);
    assert_eq!(summary.list_id.as_deref(), Some(USER));
    assert_eq!(summary.list.map(|l| l.id).as_deref(), Some(USER));
}

/// mRBdsDZS (updates.shared-notices, the web's `retractSeen`): a notice told here is taken back
/// once the user has seen it on another device, that is once a seen mark past it syncs in.
#[test]
fn a_notice_seen_elsewhere_is_taken_back() {
    let mut s = Shell::new();
    s.past_first_sync();
    let at = T0 + 60_000;
    let assigned = [("assignee", json!(USER)), ("assignedBy", json!("ana"))];
    let mut r = incoming_with(1, &stamp_at("anadevice1", at), &assigned);
    r.seq = 10;
    s.pull(at, vec![r]);
    let key = notices(&s.core).events[0].key.clone();
    s.update(Event::Screens(screens::Event::NoticesTold {
        keys: vec![key],
    }));
    assert_eq!(notices(&s.core).retract, Vec::<String>::new());

    let later = T0 + 90_000;
    let seen = [
        ("space".to_owned(), Some(json!(USER))),
        ("seq".to_owned(), Some(json!(10))),
    ];
    let mark = incoming_record("m0001", "seen", &stamp_at("remote0001", later), &seen, 11);
    s.pull(later, vec![mark]);
    assert_eq!(notices(&s.core).retract, ["r0001"]);
    // Taken back once: the next pull doesn't say it again.
    let mut r = incoming(2, &stamp_at("remote0001", later + 1));
    r.seq = 12;
    s.pull(later + 1, vec![r]);
    assert_eq!(notices(&s.core).retract, Vec::<String>::new());
}

/// A new device's first sync is catch-up: nothing in it is told.
#[test]
fn a_first_sync_tells_nothing() {
    let mut s = Shell::new();
    s.update(Event::Screens(screens::Event::Show {
        key: ScreenKey::Notices,
    }));
    let at = T0 + 60_000;
    let assigned = [("assignee", json!(USER)), ("assignedBy", json!("ana"))];
    s.pull(
        at,
        vec![incoming_with(1, &stamp_at("anadevice1", at), &assigned)],
    );
    assert_eq!(notices(&s.core).events, []);
}

/// mRBdsDZS (updates.own-devices): a task done on the user's other device makes the own card:
/// which device, the task, what changed. A second change while it shows folds in; once it's
/// gone, it's forgotten.
#[test]
fn own_edits_on_another_device_make_a_card() {
    let mut s = Shell::with(vec![other_device()]);
    s.past_first_sync();
    let at = T0 + 60_000;
    let mut r = incoming_with(
        900,
        &stamp_at("remote0001", at),
        &[("completedAt", json!("2026-12-15T11:01:00.000Z"))],
    );
    // (Past the seq it came in at first.)
    r.seq = 2_000;
    s.pull(at, vec![r]);
    let card = notices(&s.core).own.unwrap();
    assert_eq!(
        serde_json::to_value(&card.device).unwrap(),
        json!({"kind": "browser", "browser": "Chrome", "os": "Windows"})
    );
    assert_eq!(card.count, 1);
    assert_eq!(card.lines.len(), 1);
    assert_eq!(card.lines[0].subject, "Task 900");
    assert_eq!(card.lines[0].changes.len(), 1);
    assert_eq!(
        card.lines[0].changes[0].said,
        screens::feed::Said::Completed
    );
    let round = card.round;

    let later = T0 + 90_000;
    let mut r = incoming_with(1, &stamp_at("remote0001", later), &[]);
    r.seq = 2_001;
    s.pull(later, vec![r]);
    let card = notices(&s.core).own.unwrap();
    assert_eq!(card.count, 2);
    assert_ne!(card.round, round);
    assert_eq!(card.others, ["r0001"]);

    s.update(Event::Screens(screens::Event::OwnGone));
    assert_eq!(notices(&s.core).own, None);
}

/// Another device of the user's putting itself on the list of their devices (its first sync) is
/// nothing they changed: no card, no notice.
#[test]
fn another_device_on_the_list_makes_no_card() {
    let mut s = Shell::with(vec![other_device()]);
    s.past_first_sync();
    let at = T0 + 60_000;
    let fields = [
        ("device".to_owned(), Some(json!("remote0002"))),
        ("ua".to_owned(), Some(json!("Android app"))),
    ];
    let new = incoming_record(
        "dev2",
        "device",
        &stamp_at("remote0002", at),
        &fields,
        2_000,
    );
    s.pull(at, vec![new]);
    assert_eq!(notices(&s.core).own, None);
    assert_eq!(notices(&s.core).events, []);
}

/// "Changes from my other devices" off: no card.
#[test]
fn no_own_card_when_turned_off() {
    let id_key = ensydo_kernel::keys::derive_id_key(&*MASTER).unwrap();
    let settings = stored(
        &ensydo_kernel::keys::record_ids::settings(id_key.as_slice()).unwrap(),
        json!({
            "type": "settings", "schema": 4, "t": "0000000070000dev1",
            "fields": { "notifyOwnDevices": false },
        }),
    );
    let mut s = Shell::with(vec![other_device(), settings]);
    s.past_first_sync();
    let at = T0 + 60_000;
    let mut r = incoming_with(1, &stamp_at("remote0001", at), &[]);
    r.seq = 20;
    s.pull(at, vec![r]);
    assert_eq!(notices(&s.core).own, None);
}

/// The key of list `l1`, which the user shares.
const L1_KEY: [u8; 32] = [7; 32];

/// List `l1` and its key, stored already.
fn shared_list() -> Vec<LocalRecord> {
    let id_key = ensydo_kernel::keys::derive_id_key(&*MASTER).unwrap();
    let key_id = ensydo_kernel::keys::record_ids::key(id_key.as_slice(), "l1", 1).unwrap();
    let key = stored(
        &key_id,
        json!({
            "type": "key", "schema": 4, "spaceId": "l1", "version": 1,
            "key": ensydo_kernel::encoding::to_base64(&L1_KEY), "t": "0000000070000dev1",
        }),
    );
    let list = LocalRecord {
        space_id: "l1".into(),
        key_id: "l1:1".into(),
        ..stored(
            "l1",
            json!({
                "type": "list", "schema": 4, "t": "0000000070000dev1",
                "fields": { "name": "Home", "order": "a1" },
            }),
        )
    };
    vec![key, list]
}

/// 0mn7OSZk: Dana, who shares no profile name, assigns the user a task in `l1`, which they
/// share. As Android's background sync does, a core syncs, then shows Notices and tells the
/// first model it has: the notice is in it at once ("Someone" while her address isn't known, not
/// held back for it). `l1`'s people are asked for (once), and the next notice names Dana by her
/// address, as the web does.
// @feature:updates.shared-notices
#[test]
fn a_notice_names_someone_without_a_profile_name_by_their_address() {
    let mut s = Shell::with(shared_list());
    let l1 = json!({"id": "l1", "kind": "list", "role": "owner", "members": 2});
    s.lists = vec![l1];
    s.members = json!({
        "members": [
            { "id": USER, "email": "me@example.com", "publicKey": "", "role": "owner" },
            { "id": "dana", "email": "dana.lee@example.com", "publicKey": "", "role": "editor" },
        ],
        "invited": [],
    });
    s.past_first_sync();
    assert_eq!(notices(&s.core).events, []);
    s.update(Event::Screens(screens::Event::Hide {
        key: ScreenKey::Notices,
    }));
    let sealed = Sealed {
        space: "l1",
        key_id: "l1:1",
        key: &L1_KEY,
    };
    let assigned = |n: u32, at: i64| {
        let fields = [
            (
                "title".to_owned(),
                Some(json!(format!("Call the plumber {n}"))),
            ),
            ("order".to_owned(), Some(json!("a1"))),
            ("listId".to_owned(), Some(json!("l1"))),
            ("assignee".to_owned(), Some(json!(USER))),
            ("assignedBy".to_owned(), Some(json!("dana"))),
        ];
        let stamp = stamp_at("danadevice", at);
        incoming_in(
            &sealed,
            &format!("t{n}"),
            "item",
            &stamp,
            &fields,
            9 + u64::from(n),
        )
    };
    let at = T0 + 60_000;
    s.incoming = vec![assigned(1, at)];
    s.update(Event::Sync(SyncEvent::Sync { now: at }));
    s.settle_but_members();
    assert!(s.synced(&Call::Sync));
    s.update(Event::Screens(screens::Event::Show {
        key: ScreenKey::Notices,
    }));
    s.settle_but_members();
    // The first model has it, though who's in `l1` is on its way still.
    let n = notices(&s.core);
    assert_eq!(n.events.len(), 1, "{n:?}");
    assert_eq!(n.events[0].by.as_ref().unwrap().id, "dana");
    s.update(Event::Screens(screens::Event::NoticesTold {
        keys: vec![n.events[0].key.clone()],
    }));
    s.settle();
    assert_eq!(s.asked, ["l1"]);

    let later = T0 + 120_000;
    s.pull(later, vec![assigned(2, later)]);
    let n = notices(&s.core);
    assert_eq!(n.events.len(), 1, "{n:?}");
    let by = n.events[0].by.as_ref().unwrap();
    assert_eq!((by.id.as_str(), by.name.as_str()), ("dana", "dana.lee"));
    assert_eq!(s.asked, ["l1"]);
}
