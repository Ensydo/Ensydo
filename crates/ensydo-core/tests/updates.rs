//! Updates › For you (`screens::updates`, `features::updates`, mRBdsDZS) on a core whose engine
//! a [`World`] answers like a store: others' news in a shared list as cards, new until For you
//! is looked at, what a look writes, and the history kept up to date as records change.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::sync::Call;
use ensydo_core::features::sync::Event as SyncEvent;
use ensydo_core::features::updates::Event as UpdatesEvent;
use ensydo_core::screens::feed::Said;
use ensydo_core::screens::notices::Told;
use ensydo_core::screens::updates::UpdatesScreen;
use ensydo_core::screens::{Event as ScreensEvent, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, ServerOp, StorageOp, SyncOp};
use ensydo_kernel::encoding::to_base64;
use ensydo_kernel::hlc::{HlcParts, format_hlc};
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
            let r = if last_first {
                self.open.pop().unwrap()
            } else {
                self.open.remove(0)
            };
            let answer = match &r.effect {
                Effect::Storage(op) => self.store(op),
                // Who's in a list whose people the feed can't name (0mn7OSZk): nobody known.
                Effect::Server(ServerOp::Fetch { path, .. }) if path.ends_with("/members") => {
                    Answer::Response {
                        status: 200,
                        body: br#"{"members":[],"invited":[]}"#.to_vec(),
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

    /// Runs `e`; the core's notes.
    fn run(&mut self, e: Event) -> Vec<SyncOp> {
        self.notes.clear();
        self.event(e);
        self.settle();
        std::mem::take(&mut self.notes)
    }
}

fn record(id: &str, space: &str, kind: &str, fields: &Value, seq: u64) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: space.into(),
        key_id: "k1".into(),
        payload: json!({ "type": kind, "schema": 4, "t": "00000000100aadev1", "fields": fields })
            .as_object()
            .cloned(),
        seq,
        dirty: false,
        rev: 1,
        synced: None,
        pending: None,
        sent: Vec::new(),
    }
}

/// A comment by bob on `t1`, written at `at`.
fn comment(id: &str, at: &str, seq: u64) -> LocalRecord {
    record(
        id,
        "l1",
        "comment",
        &json!({ "item": "t1", "body": format!("note {id}"), "author": "bob", "createdAt": at }),
        seq,
    )
}

const AN_HOUR_AGO: &str = "2026-12-16T10:00:00.000Z";

/// List `l1`, shared with bob (synced up to 7), with task `t1` and bob's comment on it, opened
/// as `u1`.
fn world() -> World {
    let task =
        json!({ "title": "Shop", "list": "l1", "order": "a0", "body": "", "deletedAt": null });
    let records = vec![
        record(
            "l1",
            "l1",
            "list",
            &json!({ "name": "Home", "order": "a0" }),
            1,
        ),
        record("t1", "l1", "item", &task, 5),
        comment("c1", AN_HOUR_AGO, 6),
    ];
    let start =
        json!({ "zone": "Europe/Berlin", "language": { "language": "en", "dayFirst": true } });
    let mut w = World::new("u1", NOON, &records, &json!("unset"), Some(&start));
    let spaces = json!([
        { "id": "u1", "kind": "personal", "role": "owner", "members": 1 },
        { "id": "l1", "kind": "list", "role": "owner", "members": 2 },
    ]);
    w.meta.insert("spaces".into(), spaces.to_string());
    w.meta
        .insert("cursors".into(), json!({ "l1": 7 }).to_string());
    w
}

fn key(opened: i64) -> ScreenKey {
    ScreenKey::Updates { opened, limit: 0 }
}

fn show(w: &mut World, opened: i64) -> UpdatesScreen {
    w.run(Event::Screens(ScreensEvent::Show { key: key(opened) }));
    model(w, opened)
}

fn model(w: &World, opened: i64) -> UpdatesScreen {
    match w.core.screen(&key(opened)) {
        Some(Screen::Updates(s)) => (**s).clone(),
        other => panic!("no For you: {other:?}"),
    }
}

// @feature:updates.for-you
#[test]
fn others_news_is_new_until_for_you_is_looked_at() {
    let mut w = world();
    let s = show(&mut w, NOON);
    assert_eq!(s.cards.len(), 1);
    let line = &s.cards[0].lines[0];
    assert_eq!(line.says[0].said, Said::Commented);
    assert_eq!(line.by.as_ref().unwrap().id, "bob");
    assert!(line.fresh);
    assert_eq!(line.quote.as_deref(), Some("note c1"));
    assert_eq!(s.cards[0].task.as_ref().unwrap().title, "Shop");
    assert_eq!((s.fresh, s.look.clone()), (1, vec!["l1".to_owned()]));

    // The look: the looked and seen marks of l1 move to where this device synced it.
    let notes = w.run(Event::Updates(UpdatesEvent::Look {
        now: NOON + 3000,
        spaces: s.look,
    }));
    let id_key = derive_id_key(&MASTER).unwrap();
    let looked = record_ids::looked(id_key.as_slice(), "l1", None).unwrap();
    let seen = record_ids::seen(id_key.as_slice(), "l1", None).unwrap();
    match notes.first() {
        Some(SyncOp::Done {
            call: Call::Batch { ids, .. },
            error: None,
        }) => {
            assert_eq!(ids, &vec![looked.clone(), seen.clone()]);
        }
        other => panic!("no clean Done: {other:?}"),
    }
    assert!(notes.iter().any(|n| matches!(n, SyncOp::PushSoon)));
    assert_eq!(
        w.records[&looked].payload.as_ref().unwrap()["fields"]["seq"],
        json!(7)
    );
    assert_eq!(
        w.records[&seen].payload.as_ref().unwrap()["fields"]["seq"],
        json!(7)
    );

    // Still open: the dots stay while it's read. Opened again: seen.
    assert!(model(&w, NOON).cards[0].lines[0].fresh);
    w.run(Event::Screens(ScreensEvent::Hide { key: key(NOON) }));
    let s = show(&mut w, NOON + 5000);
    assert!(!s.cards[0].lines[0].fresh);
    assert!(s.nothing_new);
    assert_eq!((s.fresh, s.look.len()), (0, 0));

    // A look again writes nothing new.
    let notes = w.run(Event::Updates(UpdatesEvent::Look {
        now: NOON + 6000,
        spaces: vec!["l1".into()],
    }));
    assert!(!notes.iter().any(|n| matches!(n, SyncOp::PushSoon)));
}

/// A notification of others' news swiped away: its events seen up to their seq, on every device
/// (the seen mark alone; For you's dots stay), and a mark already that far writes nothing.
// @feature:updates.shared-notices
#[test]
fn a_notice_swiped_away_is_seen() {
    let mut w = world();
    let e: Event =
        serde_json::from_value(json!({ "feature": "updates", "event": "seen", "now": NOON,
               "told": [{ "space": "l1", "seq": 5 }, { "space": "l1", "seq": 3 }] }))
        .unwrap();
    let notes = w.run(e);
    let id_key = derive_id_key(&MASTER).unwrap();
    let seen = record_ids::seen(id_key.as_slice(), "l1", None).unwrap();
    let looked = record_ids::looked(id_key.as_slice(), "l1", None).unwrap();
    match notes.first() {
        Some(SyncOp::Done {
            call: Call::Batch { ids, .. },
            error: None,
        }) => assert_eq!(ids, &vec![seen.clone()]),
        other => panic!("no clean Done: {other:?}"),
    }
    assert!(notes.iter().any(|n| matches!(n, SyncOp::PushSoon)));
    assert_eq!(
        w.records[&seen].payload.as_ref().unwrap()["fields"]["seq"],
        json!(5)
    );
    assert!(!w.records.contains_key(&looked));
    let notes = w.run(Event::Updates(UpdatesEvent::Seen {
        now: NOON + 1,
        told: vec![Told {
            space: "l1".into(),
            seq: 4,
        }],
    }));
    assert!(!notes.iter().any(|n| matches!(n, SyncOp::PushSoon)));
}

#[test]
fn a_comment_coming_in_while_it_shows_joins_the_feed() {
    let mut w = world();
    show(&mut w, NOON);
    let c2 = comment("c2", "2026-12-16T10:30:00.000Z", 8);
    w.records.insert("c2".into(), c2);
    w.run(Event::Screens(ScreensEvent::Changed {
        ids: vec!["c2".into()],
    }));
    let s = model(&w, NOON);
    let quotes: Vec<_> = s.cards[0]
        .lines
        .iter()
        .map(|l| l.quote.clone().unwrap())
        .collect();
    assert_eq!(quotes, ["note c2", "note c1"]);
    assert_eq!(s.fresh, 2);
}

#[test]
fn nothing_shared_is_all_caught_up() {
    let mut w = world();
    w.meta.insert(
        "spaces".into(),
        json!([{ "id": "l1", "kind": "list", "role": "owner", "members": 1 }]).to_string(),
    );
    let s = show(&mut w, NOON);
    assert!(s.empty && s.cards.is_empty());
}

#[test]
fn the_look_reads_as_the_shell_writes_it() {
    let e: Event = serde_json::from_value(
        json!({ "feature": "updates", "event": "look", "now": 5, "spaces": ["l1"] }),
    )
    .unwrap();
    assert_eq!(
        e,
        Event::Updates(UpdatesEvent::Look {
            now: 5,
            spaces: vec!["l1".into()]
        })
    );
    let k: ScreenKey = serde_json::from_value(json!({ "screen": "updates", "opened": 9 })).unwrap();
    assert_eq!(k, key(9));
}

/// The history and when a task was made come from the records as they're stored (a log's entries,
/// a task's field times), also once every record was read anew.
#[test]
fn history_and_when_a_task_was_made_show_after_every_record_is_read_again() {
    const DAY: u64 = 86_400_000;
    let mut w = world();
    let noon = u64::try_from(NOON).unwrap();
    let hlc = |ago: u64| {
        format_hlc(&HlcParts {
            wall: noon - ago,
            counter: 0,
            device: "dev1".into(),
        })
    };
    let mut log = record("h1", "l1", "log", &json!({}), 6);
    log.payload = json!({
        "type": "log", "schema": 4, "by": "bob", "t": hlc(DAY),
        "entries": [{ "at": noon - DAY, "item": "t1", "k": "completed", "title": "Shop" }],
    })
    .as_object()
    .cloned();
    // Made by bob two days ago, its notes written just now.
    let mut made = record("t2", "l1", "item", &json!({}), 6);
    made.payload = json!({
        "type": "item", "schema": 4, "t": hlc(2 * DAY),
        "fields": { "title": "Paint", "list": "l1", "order": "a1", "createdBy": "bob",
            "body": "Blue", "deletedAt": null },
        "ts": { "body": hlc(1000) },
    })
    .as_object()
    .cloned();
    for r in [log, made] {
        w.records.insert(r.id.clone(), r);
    }
    let start = |w: &mut World| {
        w.run(Event::Screens(ScreensEvent::Start {
            now: NOON,
            zone: "Europe/Berlin".into(),
            me: Some("u1".into()),
            email: None,
            inbox_name: "Inbox".into(),
            language: serde_json::from_value(json!({ "language": "en", "dayFirst": true }))
                .unwrap(),
            week_starts_on: None,
            server: None,
        }));
    };
    let days = |s: &UpdatesScreen, said: &Said| -> Vec<String> {
        s.cards
            .iter()
            .filter(|c| {
                c.lines
                    .iter()
                    .any(|l| l.says.iter().any(|x| x.said == *said))
            })
            .map(|c| c.key.clone())
            .collect()
    };
    for opened in [NOON, NOON + 1] {
        start(&mut w);
        let s = show(&mut w, opened);
        assert_eq!(days(&s, &Said::Completed), ["2026-12-15|task|t1"]);
        assert_eq!(days(&s, &Said::Created), ["2026-12-14|task|t2"]);
        w.run(Event::Screens(ScreensEvent::Hide { key: key(opened) }));
    }
}
