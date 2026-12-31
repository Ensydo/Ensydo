//! Comments on a task from its card (`features::comments`, mRBdsDZS) on a core whose engine a
//! [`World`] answers like a store: sending one, editing and deleting the user's own (and the
//! delete's Undo), marking the task's comments read, and what the card shows of them.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::batch::Event as BatchEvent;
use ensydo_core::features::comments::{Change, Event as CommentsEvent, GONE, Written};
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::screens::search::AgoUnit;
use ensydo_core::screens::{Event as ScreensEvent, Language, Screen, ScreenKey};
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
            self.answer(last_first);
        }
    }

    /// Answers one request that's open, the first asked or the last.
    fn answer(&mut self, last: bool) {
        let r = if last {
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
                    // A subtask's task, a comment's task.
                    ["parent", "item"].iter().any(|of| {
                        p.get("fields")
                            .and_then(|f| f.get(of))
                            .and_then(Value::as_str)
                            .is_some_and(|of| parents.iter().any(|x| x == of))
                    })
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
    fn comments(&mut self, e: CommentsEvent) -> Vec<SyncOp> {
        self.notes.clear();
        self.event(Event::Comments(e));
        self.settle();
        std::mem::take(&mut self.notes)
    }

    /// The IDs of the records of `kind`.
    fn ids(&self, kind: &str) -> Vec<String> {
        let is = |r: &&LocalRecord| r.payload.as_ref().is_some_and(|p| p["type"] == kind);
        self.records
            .values()
            .filter(is)
            .map(|r| r.id.clone())
            .collect()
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

/// A comment by `author` on `t1`, written at `at`.
fn comment(id: &str, author: &str, at: &str) -> LocalRecord {
    record(
        id,
        "l1",
        "comment",
        &json!({ "item": "t1", "body": format!("from {author}"), "author": author, "createdAt": at }),
    )
}

/// A world with list `l1`, task `t1` and `more` records, opened as `u1` with the task's card
/// shown.
fn world(more: &[LocalRecord]) -> World {
    let task = json!({
        "title": "Shop", "list": "l1", "order": "a0", "body": "", "deletedAt": null,
    });
    let mut records = vec![
        record(
            "l1",
            "l1",
            "list",
            &json!({ "name": "Home", "order": "a0" }),
        ),
        record("t1", "l1", "item", &task),
    ];
    records.extend(more.iter().cloned());
    let start =
        json!({ "zone": "Europe/Berlin", "language": { "language": "en", "dayFirst": true } });
    let mut w = World::new("u1", NOON, &records, &json!("unset"), Some(&start));
    w.event(Event::Screens(ScreensEvent::Show { key: key() }));
    w.settle();
    w
}

fn key() -> ScreenKey {
    ScreenKey::Task { id: "t1".into() }
}

/// The task's card as shown.
fn card(w: &World) -> ensydo_core::screens::task::TaskCard {
    match w.core.screen(&key()) {
        Some(Screen::Task(card)) => (**card).clone(),
        other => panic!("no card: {other:?}"),
    }
}

/// What a comments call wrote, from its Done; panics on an error.
fn wrote(notes: &[SyncOp]) -> Vec<String> {
    match notes.first() {
        Some(SyncOp::Done {
            call: Call::Batch { ids, .. },
            error: None,
        }) => ids.clone(),
        other => panic!("no clean Done first: {other:?}"),
    }
}

/// The comment and the change that ended with [`GONE`], nothing written.
fn gone(notes: &[SyncOp]) -> Option<(&str, Change)> {
    match notes.first() {
        Some(SyncOp::Done {
            call: Call::Comment { id, change },
            error: Some(e),
        }) if e == GONE && !pushes(notes) => Some((id, *change)),
        _ => None,
    }
}

/// Whether the call asked for a push.
fn pushes(notes: &[SyncOp]) -> bool {
    notes.iter().any(|n| matches!(n, SyncOp::PushSoon))
}

// @feature:comments.add
#[test]
fn a_comment_is_sent_and_shows_on_the_card() {
    let mut w = world(&[]);
    let notes = w.comments(CommentsEvent::Add {
        now: NOON,
        task_id: "t1".into(),
        body: "  **Milk** too?\n".into(),
    });
    let ids = wrote(&notes);
    assert_eq!(ids.len(), 1);
    assert!(pushes(&notes));
    let f = w.fields(&ids[0]);
    assert_eq!(f["item"], "t1");
    assert_eq!(f["body"], "**Milk** too?");
    assert_eq!(f["author"], "u1");
    assert_eq!(f["createdAt"], "2026-12-16T11:00:00.000Z");
    let c = &card(&w).comments;
    assert_eq!(c.len(), 1);
    assert_eq!(c[0].id, ids[0]);
    assert_eq!(c[0].body, "**Milk** too?");
    assert!(c[0].own);
    assert!(!c[0].unread);

    // A reply is the next comment, after it.
    let reply = wrote(&w.comments(CommentsEvent::Add {
        now: NOON + 1000,
        task_id: "t1".into(),
        body: "Yes".into(),
    }));
    let c = &card(&w).comments;
    assert_eq!(
        c.iter().map(|c| c.id.clone()).collect::<Vec<_>>(),
        vec![ids[0].clone(), reply[0].clone()]
    );
}

// @feature:comments.add
#[test]
fn an_empty_comment_or_one_on_no_task_is_not_sent() {
    let mut w = world(&[]);
    let notes = w.comments(CommentsEvent::Add {
        now: NOON,
        task_id: "t1".into(),
        body: " \n ".into(),
    });
    assert!(wrote(&notes).is_empty());
    assert!(!pushes(&notes));
    assert!(
        wrote(&w.comments(CommentsEvent::Add {
            now: NOON,
            task_id: "nope".into(),
            body: "Hi".into(),
        }))
        .is_empty()
    );
    assert!(card(&w).comments.is_empty());
}

// @feature:comments.reply-edit-delete
#[test]
fn the_users_own_comment_is_edited() {
    let mut w = world(&[
        comment("c1", "u1", "2026-12-16T10:00:00.000Z"),
        comment("c2", "u2", "2026-12-16T10:30:00.000Z"),
    ]);
    let edit = |id: &str, body: &str| CommentsEvent::Edit {
        now: NOON,
        id: id.into(),
        body: body.into(),
        was: None,
        on: None,
    };
    assert_eq!(wrote(&w.comments(edit("c1", " Oat milk "))), vec!["c1"]);
    assert_eq!(w.fields("c1")["body"], "Oat milk");
    assert_eq!(w.fields("c1")["editedAt"], "2026-12-16T11:00:00.000Z");
    let c = &card(&w).comments[0];
    assert_eq!(c.body, "Oat milk");
    assert_eq!(c.edited_at.as_deref(), Some("2026-12-16T11:00:00.000Z"));
    // Unchanged, empty, or someone else's: nothing.
    assert!(wrote(&w.comments(edit("c1", "Oat milk"))).is_empty());
    assert!(wrote(&w.comments(edit("c1", "  "))).is_empty());
    assert!(wrote(&w.comments(edit("c2", "Mine now"))).is_empty());
    assert_eq!(w.fields("c2")["body"], "from u2");
}

// @feature:comments.reply-edit-delete
#[test]
fn a_deleted_comment_comes_back_on_undo() {
    let mut w = world(&[
        comment("c1", "u1", "2026-12-16T10:00:00.000Z"),
        comment("c2", "u2", "2026-12-16T10:30:00.000Z"),
    ]);
    let delete = |id: &str| CommentsEvent::Delete {
        now: NOON,
        id: id.into(),
        was: None,
        on: None,
    };
    assert_eq!(wrote(&w.comments(delete("c1"))), vec!["c1"]);
    assert_eq!(w.fields("c1")["deletedAt"], "2026-12-16T11:00:00.000Z");
    let ids = |w: &World| {
        card(w)
            .comments
            .iter()
            .map(|c| c.id.clone())
            .collect::<Vec<_>>()
    };
    assert_eq!(ids(&w), vec!["c2"]);
    // Deleted already, or someone else's: nothing.
    assert!(wrote(&w.comments(delete("c1"))).is_empty());
    assert!(wrote(&w.comments(delete("c2"))).is_empty());

    let restore = CommentsEvent::Restore {
        now: NOON + 1000,
        id: "c1".into(),
        was: None,
        on: None,
    };
    assert_eq!(wrote(&w.comments(restore.clone())), vec!["c1"]);
    assert!(w.fields("c1")["deletedAt"].is_null());
    assert_eq!(ids(&w), vec!["c1", "c2"]);
    assert!(wrote(&w.comments(restore)).is_empty());
}

// @feature:comments.add
#[test]
fn a_comment_says_how_long_ago_it_was_written() {
    let w = world(&[
        comment("c1", "u2", "2026-12-16T09:30:00.000Z"),
        comment("c2", "u2", "2026-12-16T10:59:30.000Z"),
    ]);
    let c = &card(&w).comments;
    let ago = c[0].ago.expect("an hour and a half ago");
    assert_eq!((ago.count, ago.unit), (1, AgoUnit::Hour));
    // Under a minute: just now.
    assert_eq!(c[1].ago, None);
}

// @feature:comments.unread
#[test]
fn others_comments_are_unread_until_marked_read() {
    let mut w = world(&[
        comment("c1", "u2", "2026-12-16T10:00:00.000Z"),
        comment("c2", "u1", "2026-12-16T10:30:00.000Z"),
        // From a clock ahead of ours.
        comment("c3", "u2", "2026-12-16T11:05:00.000Z"),
    ]);
    let c = card(&w);
    assert_eq!(
        c.comments.iter().map(|c| c.unread).collect::<Vec<_>>(),
        vec![true, false, true]
    );
    assert_eq!(c.row.unread, 2);
    assert_eq!(c.read_up_to.as_deref(), Some("2026-12-16T11:05:00.000Z"));

    let notes = w.comments(CommentsEvent::MarkRead {
        now: NOON,
        task_id: "t1".into(),
        at: c.read_up_to,
    });
    let ids = wrote(&notes);
    assert_eq!(ids.len(), 1);
    // Up to the newest comment, later than now.
    assert_eq!(w.fields(&ids[0])["at"], "2026-12-16T11:05:00.000Z");
    let c = card(&w);
    assert!(c.comments.iter().all(|c| !c.unread));
    assert_eq!(c.row.unread, 0);
    assert_eq!(c.read_up_to, None);

    // Read up to now when that's later.
    w.comments(CommentsEvent::MarkRead {
        now: NOON + 3_600_000,
        task_id: "t1".into(),
        at: Some("2026-12-16T11:05:00.000Z".into()),
    });
    assert_eq!(w.fields(&ids[0])["at"], "2026-12-16T12:00:00.000Z");

    // Already read that far: nothing written, read again or pushed.
    let notes = w.comments(CommentsEvent::MarkRead {
        now: NOON,
        task_id: "t1".into(),
        at: None,
    });
    assert!(wrote(&notes).is_empty());
    assert!(!notes.iter().any(|n| matches!(n, SyncOp::PushSoon)));
}

// @feature:comments.links
#[test]
fn a_comment_and_its_task_have_link_codes() {
    let w = world(&[comment("comment0001", "u2", "2026-12-16T10:00:00.000Z")]);
    let c = card(&w);
    assert_eq!(c.code, ensydo_kernel::links::link_code("t1"));
    assert_eq!(
        c.comments[0].code,
        ensydo_kernel::links::link_code("comment0001")
    );
    assert!(!c.comments[0].own);
}

#[test]
fn the_events_read_as_the_shell_writes_them() {
    let e: Event = serde_json::from_value(json!({
        "feature": "comments", "event": "markRead", "now": NOON, "taskId": "t1",
    }))
    .unwrap();
    assert_eq!(
        e,
        Event::Comments(CommentsEvent::MarkRead {
            now: NOON,
            task_id: "t1".into(),
            at: None,
        })
    );
    let e: Event = serde_json::from_value(json!({
        "feature": "comments", "event": "add", "now": NOON, "taskId": "t1", "body": "Hi",
    }))
    .unwrap();
    assert!(matches!(e, Event::Comments(CommentsEvent::Add { .. })));
    // With where the comment was, and from a shell that doesn't say.
    let at = "2026-12-16T10:00:00.000Z";
    for on in [json!({ "taskId": "t1", "createdAt": at }), Value::Null] {
        let e: Event = serde_json::from_value(json!({
            "feature": "comments", "event": "delete", "now": NOON, "id": "c1", "on": on,
        }))
        .unwrap();
        let on = on.is_object().then(|| Written {
            task_id: "t1".into(),
            created_at: at.into(),
        });
        let id = "c1".to_owned();
        assert_eq!(
            e,
            Event::Comments(CommentsEvent::Delete {
                now: NOON,
                id,
                was: None,
                on
            })
        );
    }
}

// @feature:tasks.follow
#[test]
fn a_task_is_followed_and_unfollowed_on_purpose() {
    let mut w = world(&[]);
    // Nobody's: not followed by default.
    assert!(!card(&w).following);
    let notes = w.comments(CommentsEvent::Follow {
        now: NOON,
        task_id: "t1".into(),
        on: true,
    });
    let ids = wrote(&notes);
    assert_eq!(ids.len(), 1);
    assert!(pushes(&notes));
    assert_eq!(w.fields(&ids[0])["item"], "t1");
    assert_eq!(w.fields(&ids[0])["on"], true);
    assert!(card(&w).following);

    let notes = w.comments(CommentsEvent::Follow {
        now: NOON,
        task_id: "t1".into(),
        on: false,
    });
    assert_eq!(wrote(&notes), ids);
    assert_eq!(w.fields(&ids[0])["on"], false);
    assert!(!card(&w).following);

    let e: Event = serde_json::from_value(json!({
        "feature": "comments", "event": "follow", "now": NOON, "taskId": "t1", "on": true,
    }))
    .unwrap();
    assert!(matches!(
        e,
        Event::Comments(CommentsEvent::Follow { on: true, .. })
    ));
}

// @feature:comments.edit
#[test]
fn an_edit_keeps_what_came_into_the_comment_since_it_began() {
    let mut w = world(&[comment("c1", "u1", "2026-12-16T10:00:00.000Z")]);
    let set = |w: &mut World, body: &str| {
        let f = w.records.get_mut("c1").unwrap().payload.as_mut().unwrap();
        f["fields"]["body"] = json!(body);
    };
    set(&mut w, "Oat milk\nBread");
    let edit = |body: &str| CommentsEvent::Edit {
        now: NOON,
        id: "c1".into(),
        body: body.into(),
        was: Some("Oat milk".into()),
        on: None,
    };
    // Saved as it was: nothing written.
    assert!(wrote(&w.comments(edit("Oat milk"))).is_empty());
    assert_eq!(w.fields("c1")["body"], "Oat milk\nBread");
    w.comments(edit("Soy milk"));
    assert_eq!(w.fields("c1")["body"], "Soy milk\nBread");
}

/// Another device has just moved the task (once, or once more since), so the comment is a new one
/// there: what's saved, deleted or put back under its old ID still reaches it (8nq2R9Xq).
// @feature:comments.reply-edit-delete
#[test]
fn an_edit_of_a_comment_whose_task_has_just_moved_reaches_it() {
    let at = "2026-12-16T10:00:00.000Z";
    let list = |id: &str| record(id, id, "list", &json!({ "name": id, "order": "a1" }));
    for lists in [&["l2"][..], &["l2", "l3"]] {
        // c3: the user's too, written at another time; c4 and c5 at the same one, as an import's.
        let twice = "2026-12-16T09:00:00.000Z";
        let mut c5 = comment("c5", "u1", twice);
        c5.payload.as_mut().unwrap()["fields"]["body"] = json!("another");
        let mut w = world(&[
            comment("c1", "u1", at),
            comment("c2", "u2", at),
            comment("c3", "u1", "2026-12-16T11:00:00.000Z"),
            comment("c4", "u1", twice),
            c5,
            list("l2"),
            list("l3"),
        ]);
        // As a user moves it: the task and its comments get random IDs.
        for to in lists {
            let task = w.ids("item").remove(0);
            w.event(Event::Batch(BatchEvent::Move {
                now: NOON,
                ids: vec![task],
                list_id: (*to).into(),
                section: None,
                notebook: false,
                members: None,
            }));
            w.settle();
        }
        let after = w.ids("comment");
        assert_eq!(after.len(), 5);
        assert!(
            ["c1", "c2", "c3", "c4", "c5"]
                .iter()
                .all(|c| !w.records.contains_key(*c))
        );
        let find = |w: &World, author: &str, at: &str, body: &str| {
            let is = |id: &&String| {
                let f = w.fields(id);
                f["author"] == author && f["createdAt"] == at && f["body"] == body
            };
            after.iter().find(is).unwrap().clone()
        };
        let mine = find(&w, "u1", at, "from u1");
        let on = |at: &str| {
            Some(Written {
                task_id: "t1".into(),
                created_at: at.into(),
            })
        };
        let edit = |id: &str, on: Option<Written>| CommentsEvent::Edit {
            now: NOON,
            id: id.into(),
            body: "Oat milk".into(),
            was: Some("from u1".into()),
            on,
        };
        assert_eq!(wrote(&w.comments(edit("c1", on(at)))), vec![mine.clone()]);
        assert_eq!(w.fields(&mine)["body"], "Oat milk");
        w.comments(CommentsEvent::Delete {
            now: NOON,
            id: "c1".into(),
            was: None,
            on: on(at),
        });
        assert!(w.fields(&mine)["deletedAt"].is_string());
        w.comments(CommentsEvent::Restore {
            now: NOON,
            id: "c1".into(),
            was: None,
            on: on(at),
        });
        assert!(w.fields(&mine)["deletedAt"].is_null());
        // Of two written at the same moment, the one that says what was shown. Without that it
        // can't be told, and that's said.
        let fourth = find(&w, "u1", twice, "from u1");
        let fifth = find(&w, "u1", twice, "another");
        let delete = |id: &str, was: Option<&str>| CommentsEvent::Delete {
            now: NOON,
            id: id.into(),
            was: was.map(str::to_owned),
            on: on(twice),
        };
        assert_eq!(
            gone(&w.comments(delete("c4", None))),
            Some(("c4", Change::Delete))
        );
        let notes = w.comments(delete("c5", Some("another")));
        assert_eq!(wrote(&notes), vec![fifth.clone()]);
        assert!(w.fields(&fifth)["deletedAt"].is_string());
        assert!(w.fields(&fourth)["deletedAt"].is_null());
        let notes = w.comments(CommentsEvent::Restore {
            now: NOON,
            id: "c5".into(),
            was: Some("another".into()),
            on: on(twice),
        });
        assert_eq!(wrote(&notes), vec![fifth.clone()]);
        assert!(w.fields(&fifth)["deletedAt"].is_null());
        assert_eq!(wrote(&w.comments(edit("c4", on(twice)))), vec![fourth]);
        // One that's nowhere is said to be: someone else's of that moment stays as it was.
        for on in [on("2026-12-16T08:00:00.000Z"), None] {
            let notes = w.comments(edit("c9", on));
            assert_eq!(gone(&notes), Some(("c9", Change::Edit)));
        }
        let notes = w.comments(CommentsEvent::Restore {
            now: NOON,
            id: "c9".into(),
            was: None,
            on: None,
        });
        assert_eq!(gone(&notes), Some(("c9", Change::Restore)));
        find(&w, "u2", at, "from u2");
        assert!(!w.records.contains_key("c1"));
    }
}

/// A sync brings the task's move while the change runs: whenever that is, the change is on the
/// comment where it is now.
// @feature:comments.reply-edit-delete
#[test]
fn a_comment_that_moves_while_it_is_changed_is_changed_where_it_went() {
    let at = "2026-12-16T10:00:00.000Z";
    let before = || {
        world(&[
            comment("c1", "u1", at),
            record("l2", "l2", "list", &json!({ "name": "l2", "order": "a1" })),
        ])
    };
    let mut w = before();
    w.event(Event::Batch(BatchEvent::Move {
        now: NOON,
        ids: vec!["t1".into()],
        list_id: "l2".into(),
        section: None,
        notebook: false,
        members: None,
    }));
    w.settle();
    let after = w.records.clone();
    let there = w.ids("comment").remove(0);
    let on = || {
        Some(Written {
            task_id: "t1".into(),
            created_at: at.into(),
        })
    };
    let edit = CommentsEvent::Edit {
        now: NOON,
        id: "c1".into(),
        body: "Oat milk".into(),
        was: Some("from u1".into()),
        on: on(),
    };
    let delete = CommentsEvent::Delete {
        now: NOON,
        id: "c1".into(),
        was: Some("from u1".into()),
        on: on(),
    };
    for (event, field) in [(edit, "body"), (delete, "deletedAt")] {
        // After each of its requests to the store, up to its write.
        let mut answered = 0;
        loop {
            let mut w = before();
            let was = w.fields("c1");
            w.notes.clear();
            w.event(Event::Comments(event.clone()));
            for _ in 0..answered {
                w.answer(false);
            }
            if w.fields("c1") != was {
                break;
            }
            w.records.clone_from(&after);
            w.settle();
            assert_eq!(wrote(&w.notes), vec![there.clone()], "after {answered}");
            assert!(w.fields(&there)[field].is_string(), "after {answered}");
            assert_ne!(w.fields(&there)[field], was[field], "after {answered}");
            assert!(!w.records.contains_key("c1"));
            answered += 1;
        }
        assert!(answered > 1);
    }
}

/// A task moved to another list shows its comments there at once, its subtask's too, and in its
/// own list again after the Undo: they looked lost until the app was opened again (8nq2R9Xq).
// @feature:tasks.move
#[test]
fn a_moved_task_shows_its_comments_at_once() {
    let at = "2026-12-16T10:00:00.000Z";
    let mut under = comment("c2", "u2", at);
    under.payload.as_mut().unwrap()["fields"]["item"] = json!("t2");
    let mut w = world(&[
        comment("c1", "u1", at),
        under,
        record(
            "t2",
            "l1",
            "item",
            &json!({ "title": "Milk", "list": "l1", "order": "a0", "parent": "t1" }),
        ),
        record(
            "l2",
            "l2",
            "list",
            &json!({ "name": "Work", "order": "a1" }),
        ),
    ]);
    // Each task's comments, on the cards of the tasks there are.
    let shown = |w: &mut World| {
        let mut said: Vec<(String, Vec<String>)> = Vec::new();
        for id in w.ids("item") {
            let title = w.fields(&id)["title"].as_str().unwrap().to_owned();
            let key = ScreenKey::Task { id };
            w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
            w.settle();
            let Some(Screen::Task(card)) = w.core.screen(&key) else {
                panic!("no card")
            };
            said.push((
                title,
                card.comments.iter().map(|c| c.body.clone()).collect(),
            ));
        }
        said.sort();
        said
    };
    let right = [
        ("Milk".to_owned(), vec!["from u2".to_owned()]),
        ("Shop".to_owned(), vec!["from u1".to_owned()]),
    ];
    assert_eq!(shown(&mut w), right);
    w.notes.clear();
    w.event(Event::Batch(BatchEvent::Move {
        now: NOON,
        ids: vec!["t1".into()],
        list_id: "l2".into(),
        section: None,
        notebook: false,
        members: None,
    }));
    w.settle();
    assert!(!w.records.contains_key("t1"));
    assert_eq!(shown(&mut w), right);
    let undo = w.notes.iter().find_map(|n| match n {
        SyncOp::Done {
            call: Call::Batch { undo: Some(u), .. },
            ..
        } => Some(u.undo),
        _ => None,
    });
    w.event(Event::Batch(BatchEvent::Undo {
        now: NOON,
        undo: undo.unwrap(),
    }));
    w.settle();
    assert_eq!(shown(&mut w), right);
}
