//! Comments written but not sent (the web's `comment-drafts.ts`, mRBdsDZS): kept per task on the
//! device, each in a meta value of its own, read when its card is first shown once every record
//! is, the task's card opening with its own; blank throws one away.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "the helpers outside #[test] fns; a panic fails the test"
)]

use ensydo_core::screens::{self, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use zeroize::Zeroizing;

const NOON: i64 = 1_797_332_400_000;

fn record(id: &str, space: &str, kind: &str, fields: &Value) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: space.into(),
        key_id: "k1".into(),
        payload: json!({ "type": kind, "schema": 4, "t": "0000000070000dev1", "fields": fields })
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

fn records() -> Vec<LocalRecord> {
    vec![
        record(
            "listInb0xAAA",
            "listInb0xAAA",
            "list",
            &json!({ "name": "", "inbox": true, "order": "a0" }),
        ),
        record(
            "taskOneOne11",
            "listInb0xAAA",
            "item",
            &json!({ "kind": "task", "title": "Drafted", "order": "b0" }),
        ),
        record(
            "taskTwoTwo22",
            "listInb0xAAA",
            "item",
            &json!({ "kind": "task", "title": "Other one", "order": "b1" }),
        ),
    ]
}

/// The storage ops asked for, with their request ids.
fn asks(requests: &[Request]) -> Vec<(u32, StorageOp)> {
    requests
        .iter()
        .filter_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(op), Some(id)) => Some((id, op.clone())),
            _ => None,
        })
        .collect()
}

fn meta_ask(requests: &[Request], key: &str) -> Option<(u32, Option<String>)> {
    asks(requests).into_iter().find_map(|(id, op)| match op {
        StorageOp::GetMeta { key: k } if k == key => Some((id, None)),
        StorageOp::SetMeta { key: k, value } if k == key => Some((id, Some(value))),
        _ => None,
    })
}

fn card() -> ScreenKey {
    ScreenKey::Task {
        id: "taskOneOne11".into(),
    }
}

fn other() -> ScreenKey {
    ScreenKey::Task {
        id: "taskTwoTwo22".into(),
    }
}

const ONE: &str = "commentDraft:taskOneOne11";
const TWO: &str = "commentDraft:taskTwoTwo22";

/// Whether `out` tells the shell `key`'s model changed.
fn told(out: &[Request], key: &ScreenKey) -> bool {
    out.iter()
        .any(|r| matches!(&r.effect, Effect::Screens { changed } if changed.contains(key)))
}

fn start(core: &mut Core) -> Vec<Request> {
    core.update(Event::Screens(screens::Event::Start {
        now: NOON,
        zone: "Europe/Berlin".into(),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language {
            language: "en".into(),
            day_first: true,
        },
        week_starts_on: None,
        server: None,
        email: None,
    }))
}

/// A core started with every record read, no card shown.
fn loaded() -> Core {
    loaded_in(Core::new())
}

/// `core` started with every record read, no card shown.
fn loaded_in(mut core: Core) -> Core {
    let out = start(&mut core);
    // The kept screens: none.
    let (kept_screens, _) = meta_ask(&out, "keptScreens").unwrap();
    let out = core
        .resolve(kept_screens, Answer::Meta { value: None })
        .unwrap();
    let (all, _) = asks(&out)
        .into_iter()
        .find(|(_, op)| matches!(op, StorageOp::All))
        .unwrap();
    assert!(meta_ask(&out, ONE).is_none(), "asked once a card shows");
    core.resolve(all, Answer::Records { records: records() })
        .unwrap();
    core
}

/// Shows `key`'s card: the id of the read of its draft it asked for, if it did.
fn show(core: &mut Core, key: &ScreenKey) -> Option<u32> {
    let out = core.update(Event::Screens(screens::Event::Show { key: key.clone() }));
    let ScreenKey::Task { id } = key else {
        panic!()
    };
    meta_ask(&out, &format!("commentDraft:{id}")).map(|(id, _)| id)
}

/// A core started with task one's draft `kept` in its store, its card shown.
fn started(kept: Option<&str>) -> Core {
    let mut core = loaded();
    // A card shown: its draft is asked for, once; another's asks for its own.
    let read = show(&mut core, &card()).unwrap();
    let two = show(&mut core, &other()).unwrap();
    assert_ne!(read, two);
    core.update(Event::Screens(screens::Event::Hide { key: card() }));
    assert_eq!(show(&mut core, &card()), None, "asked once");
    core.resolve(two, Answer::Meta { value: None }).unwrap();
    let out = core
        .resolve(
            read,
            Answer::Meta {
                value: kept.map(str::to_owned),
            },
        )
        .unwrap();
    // The card shown before its draft was read is told again when it has one.
    assert_eq!(
        told(&out, &card()),
        kept.is_some_and(|k| !k.trim().is_empty())
    );
    core
}

fn draft_of(core: &Core, key: &ScreenKey) -> String {
    match core.screen(key) {
        Some(Screen::Task(t)) => t.draft.clone(),
        other => panic!("no card: {other:?}"),
    }
}

/// Keeps `body` as `task`'s draft: what it wrote under its key, if it wrote.
fn keep(core: &mut Core, task: &str, body: &str) -> Option<String> {
    let out = core.update(Event::Screens(screens::Event::CommentDraft {
        task: task.into(),
        body: body.into(),
    }));
    let written: Vec<(String, String)> = asks(&out)
        .into_iter()
        .filter_map(|(_, op)| match op {
            StorageOp::SetMeta { key, value } => Some((key, value)),
            _ => None,
        })
        .collect();
    assert!(written.len() <= 1, "{written:?}");
    written.into_iter().next().map(|(key, value)| {
        assert_eq!(key, format!("commentDraft:{task}"), "only its own");
        value
    })
}

// @feature:comments.draft
#[test]
fn a_tasks_card_opens_with_the_comment_kept_for_it() {
    let core = started(Some("Half a thought"));
    assert_eq!(draft_of(&core, &card()), "Half a thought");
    // Its JSON says it; a card without one says nothing.
    let Some(Screen::Task(t)) = core.screen(&card()) else {
        panic!()
    };
    assert_eq!(
        serde_json::to_value(t).unwrap()["draft"],
        json!("Half a thought")
    );
    // (In a list of the user's own, with no comment yet: what's unsent is never out of sight.)
    assert!(t.comments_shown);
    let core = started(None);
    assert_eq!(draft_of(&core, &card()), "");
    let Some(Screen::Task(t)) = core.screen(&card()) else {
        panic!()
    };
    assert!(serde_json::to_value(t).unwrap().get("draft").is_none());
    // A blank one is none.
    assert_eq!(draft_of(&started(Some(" \n")), &card()), "");
}

// @feature:comments.draft
#[test]
fn typing_keeps_a_draft_per_task_and_blank_throws_it_away() {
    let mut core = started(None);
    assert_eq!(
        keep(&mut core, "taskOneOne11", "Half").as_deref(),
        Some("Half")
    );
    assert_eq!(
        keep(&mut core, "taskTwoTwo22", "Other").as_deref(),
        Some("Other")
    );
    // The same words again: nothing written.
    assert_eq!(keep(&mut core, "taskTwoTwo22", "Other"), None);
    // Sent or emptied: gone.
    assert_eq!(keep(&mut core, "taskTwoTwo22", " \n").as_deref(), Some(""));
    assert_eq!(keep(&mut core, "taskTwoTwo22", ""), None);
    // The card isn't told while it's typed in; worked out again, it has the draft.
    core.update(Event::Screens(screens::Event::Hide { key: card() }));
    assert_eq!(show(&mut core, &card()), None);
    assert_eq!(draft_of(&core, &card()), "Half");
}

// @feature:comments.draft
#[test]
fn a_draft_typed_or_sent_before_its_read_is_the_one_that_counts() {
    let mut core = loaded();
    let one = show(&mut core, &card()).unwrap();
    let two = show(&mut core, &other()).unwrap();
    // Typed in one card, sent from the other, before either read came back.
    assert_eq!(
        keep(&mut core, "taskOneOne11", "New").as_deref(),
        Some("New")
    );
    assert_eq!(keep(&mut core, "taskTwoTwo22", "").as_deref(), Some(""));
    let out = core
        .resolve(
            one,
            Answer::Meta {
                value: Some("Old".into()),
            },
        )
        .unwrap();
    // Nothing else written: another task's draft is never read and written back.
    assert!(
        asks(&out)
            .iter()
            .all(|(_, op)| !matches!(op, StorageOp::SetMeta { .. }))
    );
    core.resolve(
        two,
        Answer::Meta {
            value: Some("Sent already".into()),
        },
    )
    .unwrap();
    for key in [card(), other()] {
        core.update(Event::Screens(screens::Event::Hide { key: key.clone() }));
        show(&mut core, &key);
    }
    assert_eq!(draft_of(&core, &card()), "New");
    assert_eq!(
        draft_of(&core, &other()),
        "",
        "the one sent doesn't come back"
    );
}

// @feature:comments.draft
#[test]
fn a_card_shown_before_every_record_is_read_gets_its_draft_after() {
    let mut core = Core::new();
    let out = start(&mut core);
    let shown = core.update(Event::Screens(screens::Event::Show { key: card() }));
    assert!(meta_ask(&shown, ONE).is_none());
    let (kept_screens, _) = meta_ask(&out, "keptScreens").unwrap();
    let out = core
        .resolve(kept_screens, Answer::Meta { value: None })
        .unwrap();
    let (all, _) = asks(&out)
        .into_iter()
        .find(|(_, op)| matches!(op, StorageOp::All))
        .unwrap();
    let out = core
        .resolve(all, Answer::Records { records: records() })
        .unwrap();
    let (read, _) = meta_ask(&out, ONE).unwrap();
    assert!(meta_ask(&out, TWO).is_none(), "only the cards shown");
    assert_eq!(draft_of(&core, &card()), "");
    let value = Some("Kept".to_owned());
    let out = core.resolve(read, Answer::Meta { value }).unwrap();
    assert!(told(&out, &card()));
    assert_eq!(draft_of(&core, &card()), "Kept");
}

/// Runs the core's requests until none is open, answering storage as an empty store would.
fn settle(core: &mut Core, mut open: Vec<Request>) -> bool {
    let mut cleared = false;
    while !open.is_empty() {
        let mut next = Vec::new();
        for request in open {
            let Some(id) = request.id else { continue };
            let answer = match &request.effect {
                Effect::Storage(StorageOp::GetMeta { .. }) => Answer::Meta { value: None },
                Effect::Storage(StorageOp::Clear) => {
                    cleared = true;
                    Answer::Done
                }
                Effect::Storage(_) => Answer::Done,
                other => panic!("not asked here: {other:?}"),
            };
            next.extend(core.resolve(id, answer).unwrap());
        }
        open = next;
    }
    cleared
}

// @feature:comments.draft
#[test]
fn the_store_cleared_takes_the_drafts_along() {
    // A local profile, which Delete everything clears.
    let mut core = Core::with_secrets(Secrets {
        seed: Zeroizing::new([1; 32]),
        master_key: None,
    });
    let out = core.update(
        serde_json::from_value(
            json!({"feature":"account","event":"startLocal","now":1,"userId":"u1"}),
        )
        .unwrap(),
    );
    assert!(!settle(&mut core, out));
    let mut core = loaded_in(core);
    let read = show(&mut core, &card()).unwrap();
    core.resolve(
        read,
        Answer::Meta {
            value: Some("Half".into()),
        },
    )
    .unwrap();
    assert_eq!(draft_of(&core, &card()), "Half");
    // Another card's read is still on its way when the store is cleared.
    let late = show(&mut core, &other()).unwrap();
    core.update(Event::Screens(screens::Event::Hide { key: card() }));
    core.update(Event::Screens(screens::Event::Hide { key: other() }));
    let out = core.update(
        serde_json::from_value(json!({"feature":"account","event":"deleteLocal","now":2})).unwrap(),
    );
    assert!(settle(&mut core, out), "the store was cleared");
    core.resolve(
        late,
        Answer::Meta {
            value: Some("From before".into()),
        },
    )
    .unwrap();
    // Nothing of them is shown again: each is read again, from the store as it is now.
    for key in [card(), other()] {
        let read = show(&mut core, &key).expect("read again");
        core.resolve(read, Answer::Meta { value: None }).unwrap();
        assert_eq!(draft_of(&core, &key), "");
    }
}

// @feature:comments.draft
#[test]
fn a_kept_card_carries_no_draft() {
    let core = &mut started(Some("Half a thought"));
    // Sent since the read: the screens kept at the next pause don't bring it back at a start.
    let out = core.update(Event::Screens(screens::Event::Keep));
    let (_, kept) = meta_ask(&out, "keptScreens").unwrap();
    let kept = kept.unwrap();
    assert!(kept.contains("taskOneOne11"), "the card is kept");
    assert!(!kept.contains("Half a thought"), "{kept}");
}

/// Keeps `body` as `task`'s draft and answers its write with `answer`: whether it wrote.
fn keep_answered(core: &mut Core, task: &str, body: &str, answer: Answer) -> bool {
    let out = core.update(Event::Screens(screens::Event::CommentDraft {
        task: task.into(),
        body: body.into(),
    }));
    let Some((id, Some(value))) = meta_ask(&out, &format!("commentDraft:{task}")) else {
        return false;
    };
    assert_eq!(value, body);
    core.resolve(id, answer).unwrap();
    true
}

// @feature:comments.draft
#[test]
fn a_draft_whose_write_failed_is_written_again_at_the_next_keep() {
    let mut core = started(None);
    let failed = || Answer::Failed {
        message: "disk full".into(),
    };
    assert!(keep_answered(&mut core, "taskOneOne11", "Half", failed()));
    // The same words: the store doesn't have them, so they're written again.
    assert!(keep_answered(&mut core, "taskOneOne11", "Half", failed()));
    assert!(keep_answered(
        &mut core,
        "taskOneOne11",
        "Half",
        Answer::Done
    ));
    // Stored now: the same words write nothing.
    assert!(!keep_answered(
        &mut core,
        "taskOneOne11",
        "Half",
        Answer::Done
    ));
    // Another task's failure is its own.
    assert!(keep_answered(&mut core, "taskTwoTwo22", "Other", failed()));
    assert!(!keep_answered(
        &mut core,
        "taskOneOne11",
        "Half",
        Answer::Done
    ));
    // Only the last write's answer counts: an earlier one failing late doesn't undo a stored one.
    let first = core.update(Event::Screens(screens::Event::CommentDraft {
        task: "taskTwoTwo22".into(),
        body: "Other words".into(),
    }));
    let (early, _) = meta_ask(&first, "commentDraft:taskTwoTwo22").unwrap();
    assert!(keep_answered(
        &mut core,
        "taskTwoTwo22",
        "Other",
        Answer::Done
    ));
    core.resolve(early, failed()).unwrap();
    assert!(!keep_answered(
        &mut core,
        "taskTwoTwo22",
        "Other",
        Answer::Done
    ));
}

/// Task one under a new ID in the list it was moved to, `former` the IDs it had before.
fn moved_task(id: &str, former: &Value) -> LocalRecord {
    record(
        id,
        "listOtherAAA",
        "item",
        &json!({ "kind": "task", "title": "Drafted", "order": "b0", "formerIds": former }),
    )
}

/// What the device keeps: the store's metas and records, answering the core as it does.
struct Device {
    core: Core,
    metas: BTreeMap<String, String>,
    records: Vec<LocalRecord>,
}

impl Device {
    /// A start with `metas` and `moved` kept (task one itself is gone: a move leaves none).
    fn started(metas: BTreeMap<String, String>, moved: Vec<LocalRecord>) -> Self {
        let mut records = records();
        records.retain(|r| r.id != "taskOneOne11");
        records.push(record(
            "listOtherAAA",
            "listOtherAAA",
            "list",
            &json!({ "name": "Errands", "order": "a1" }),
        ));
        records.extend(moved);
        let mut core = Core::new();
        let open = start(&mut core);
        let mut device = Self {
            core,
            metas,
            records,
        };
        device.run(open);
        device
    }

    /// Answers what the core asks its store, until nothing is open.
    fn run(&mut self, mut open: Vec<Request>) {
        while !open.is_empty() {
            let mut next = Vec::new();
            for (id, op) in asks(&open) {
                let answer = match op {
                    StorageOp::GetMeta { key } => Answer::Meta {
                        value: self.metas.get(&key).cloned(),
                    },
                    StorageOp::SetMeta { key, value } => {
                        self.metas.insert(key, value);
                        Answer::Done
                    }
                    StorageOp::All => Answer::Records {
                        records: self.records.clone(),
                    },
                    StorageOp::GetMany { ids } => Answer::Many {
                        records: ids
                            .iter()
                            .map(|id| self.records.iter().find(|r| r.id == *id).cloned())
                            .collect(),
                    },
                    other => panic!("not asked here: {other:?}"),
                };
                next.extend(self.core.resolve(id, answer).unwrap());
            }
            open = next;
        }
    }

    fn send(&mut self, event: screens::Event) {
        let out = self.core.update(Event::Screens(event));
        self.run(out);
    }

    fn typed(&mut self, task: &str, body: &str) {
        self.send(screens::Event::CommentDraft {
            task: task.into(),
            body: body.into(),
        });
    }

    /// The draft task `id`'s card opens with.
    fn opens_with(&mut self, id: &str) -> String {
        let key = ScreenKey::Task { id: id.into() };
        self.send(screens::Event::Show { key: key.clone() });
        let draft = draft_of(&self.core, &key);
        self.send(screens::Event::Hide { key });
        draft
    }

    /// The drafts stored, by task, but the blank ones.
    fn stored(&self) -> Vec<(&str, &str)> {
        self.metas
            .iter()
            .filter(|(_, v)| !v.is_empty())
            .filter_map(|(k, v)| Some((k.strip_prefix("commentDraft:")?, v.as_str())))
            .collect()
    }
}

fn metas(kept: &[(&str, &str)]) -> BTreeMap<String, String> {
    kept.iter()
        .map(|(id, body)| (format!("commentDraft:{id}"), (*body).to_owned()))
        .collect()
}

// @feature:comments.draft
#[test]
fn a_draft_goes_with_its_task_to_another_list_and_back() {
    // Moved to another list, and that undone: a new ID each time.
    for (id, former) in [
        ("taskMoved111", json!(["taskOneOne11"])),
        ("taskBackBack", json!(["taskOneOne11", "taskMoved111"])),
    ] {
        let kept = metas(&[("taskOneOne11", "Half a thought")]);
        let mut device = Device::started(kept, vec![moved_task(id, &former)]);
        assert_eq!(device.opens_with(id), "Half a thought", "{id}");
        // Written on: kept under the ID it has now only.
        device.typed(id, "Half a thought more");
        assert_eq!(device.stored(), [(id, "Half a thought more")]);
        // Sent: gone, and not back at the next start.
        device.typed(id, "");
        assert!(device.stored().is_empty());
        let mut again = Device::started(device.metas, vec![moved_task(id, &former)]);
        assert_eq!(again.opens_with(id), "", "{id}");
    }
}

// @feature:comments.add
#[test]
fn a_moved_tasks_card_names_the_ids_it_had() {
    // The files picked for its next comment are the shell's, kept under the ID it had then.
    let former = json!(["taskOneOne11", "taskMoved111"]);
    let mut device = Device::started(metas(&[]), vec![moved_task("taskBackBack", &former)]);
    let key = ScreenKey::Task {
        id: "taskBackBack".into(),
    };
    device.send(screens::Event::Show { key: key.clone() });
    let Some(Screen::Task(card)) = device.core.screen(&key) else {
        panic!("no card")
    };
    assert_eq!(card.former, ["taskMoved111", "taskOneOne11"]);
}

// @feature:comments.draft
#[test]
fn a_draft_of_a_moved_task_sent_as_it_was_goes_from_under_its_old_id() {
    let former = json!(["taskOneOne11"]);
    let kept = metas(&[("taskOneOne11", "Half a thought")]);
    let mut device = Device::started(kept, vec![moved_task("taskMoved111", &former)]);
    assert_eq!(device.opens_with("taskMoved111"), "Half a thought");
    device.typed("taskMoved111", "");
    assert!(device.stored().is_empty());
    assert_eq!(device.opens_with("taskMoved111"), "");
}

// @feature:comments.draft
#[test]
fn of_a_moved_tasks_drafts_the_last_written_counts() {
    let former = json!(["taskOneOne11", "taskMoved111"]);
    for (kept, shown) in [
        (
            vec![("taskOneOne11", "Old"), ("taskMoved111", "Newer")],
            "Newer",
        ),
        (
            vec![("taskMoved111", "Old"), ("taskBackBack", "Newest")],
            "Newest",
        ),
        // Emptied under the one it has now: an older one doesn't come back.
        (vec![("taskOneOne11", "Old"), ("taskBackBack", "")], ""),
    ] {
        let mut device = Device::started(metas(&kept), vec![moved_task("taskBackBack", &former)]);
        assert_eq!(device.opens_with("taskBackBack"), shown, "{kept:?}");
    }
}

// @feature:comments.draft
#[test]
fn a_draft_survives_two_devices_moving_its_task() {
    // Moved here (its draft with it, none left under the first ID) and on another device: joined
    // into that one's copy, which names the copy made here before the first ID (`moved/join.rs`).
    let former = json!(["taskMoved111", "taskOneOne11"]);
    let kept = metas(&[("taskOneOne11", ""), ("taskMoved111", "Half")]);
    let mut device = Device::started(kept, vec![moved_task("taskTheirs11", &former)]);
    assert_eq!(device.opens_with("taskTheirs11"), "Half");
    device.typed("taskTheirs11", "");
    assert!(device.stored().is_empty());
    assert_eq!(device.opens_with("taskTheirs11"), "");
}

// @feature:comments.draft
#[test]
fn a_comment_sent_while_its_task_was_moved_again_stays_gone() {
    // Shown from under the first ID and sent with a file, unchanged; moved on during the upload, so
    // the shell empties it under an ID the task no longer has.
    let kept = metas(&[("taskOneOne11", "Half")]);
    let former = json!(["taskOneOne11", "taskMoved111"]);
    let mut device = Device::started(kept, vec![moved_task("taskMoved222", &former)]);
    assert_eq!(device.opens_with("taskMoved222"), "Half");
    let card = ScreenKey::Task {
        id: "taskMoved222".into(),
    };
    device.send(screens::Event::Show { key: card.clone() });
    device.typed("taskMoved111", "");
    assert_eq!(draft_of(&device.core, &card), "", "the open card too");
    assert!(device.stored().is_empty());

    // Words typed under the ID it has now are newer: they stay.
    let kept = metas(&[("taskOneOne11", "Half")]);
    let mut device = Device::started(kept, vec![moved_task("taskMoved222", &former)]);
    device.typed("taskMoved222", "Newer");
    device.typed("taskMoved111", "");
    assert_eq!(device.stored(), [("taskMoved222", "Newer")]);

    // And those typed under one it had after the emptied one, before it moved once more.
    let kept = metas(&[("taskOneOne11", "Half"), ("taskMoved222", "Newer")]);
    let former = json!(["taskOneOne11", "taskMoved111", "taskMoved222"]);
    let mut device = Device::started(kept, vec![moved_task("taskMoved333", &former)]);
    device.typed("taskMoved111", "");
    assert_eq!(device.stored(), [("taskMoved222", "Newer")]);
    assert_eq!(device.opens_with("taskMoved333"), "Newer");
}

// @feature:comments.draft
#[test]
fn of_a_task_with_no_end_of_former_ids_only_the_newest_are_looked_under() {
    // Any member of a shared list can write them, as many as they like.
    let former: Vec<String> = (0..500).map(|n| format!("taskGone{n:04}")).collect();
    let kept = metas(&[("taskGone0490", "Half"), ("taskGone0001", "Long gone")]);
    let mut device = Device::started(kept, vec![moved_task("taskMoved111", &json!(former))]);
    assert_eq!(device.opens_with("taskMoved111"), "Half");
    device.typed("taskMoved111", "");
    assert_eq!(device.opens_with("taskMoved111"), "");
    let rows = device.metas.keys();
    let rows = rows.filter(|k| k.starts_with("commentDraft:")).count();
    assert!(rows <= 22, "{rows} rows written");
}

// @feature:comments.draft
#[test]
fn a_former_id_that_is_a_task_here_keeps_its_draft_to_itself() {
    // Anyone in a shared list can write any ID there: another task's draft is neither shown nor
    // cleared, that of one in the trash neither.
    let mut trashed = record(
        "taskTrashed1",
        "listInb0xAAA",
        "item",
        &json!({ "kind": "task", "title": "Gone", "order": "b2", "deletedAt": "2026-12-01T00:00:00Z" }),
    );
    trashed.rev = 2;
    let kept = [("taskTrashed1", "Private too"), ("taskTwoTwo22", "Private")];
    let theirs = moved_task("taskMoved111", &json!(["taskTwoTwo22", "taskTrashed1"]));
    let mut device = Device::started(metas(&kept), vec![trashed, theirs]);
    assert_eq!(device.opens_with("taskMoved111"), "");
    device.typed("taskMoved111", "Mine");
    device.typed("taskMoved111", "");
    assert_eq!(device.stored(), kept);
    assert_eq!(device.opens_with("taskTwoTwo22"), "Private");
}

// @feature:comments.draft
#[test]
fn a_task_moved_while_its_card_is_shown_keeps_its_draft() {
    let mut device = Device::started(BTreeMap::new(), Vec::new());
    let change = |device: &mut Device, gone: &str, come: LocalRecord| {
        let ids = vec![gone.to_owned(), come.id.clone()];
        device.records.retain(|r| r.id != gone);
        device.records.push(come);
        device.send(screens::Event::Changed { ids });
    };
    let first = record(
        "taskOneOne11",
        "listInb0xAAA",
        "item",
        &json!({ "kind": "task", "title": "Drafted", "order": "b0" }),
    );
    change(&mut device, "", first);
    assert_eq!(device.opens_with("taskOneOne11"), "");
    device.typed("taskOneOne11", "Half");
    // Its new card may be shown before the task is read: it has the draft once it is.
    let moved = ScreenKey::Task {
        id: "taskMoved111".into(),
    };
    device.send(screens::Event::Show { key: moved.clone() });
    let task = moved_task("taskMoved111", &json!(["taskOneOne11"]));
    change(&mut device, "taskOneOne11", task);
    assert_eq!(draft_of(&device.core, &moved), "Half");
    // Moved again, with a card shown that was never typed in.
    let back = ScreenKey::Task {
        id: "taskBackBack".into(),
    };
    device.send(screens::Event::Show { key: back.clone() });
    let task = moved_task("taskBackBack", &json!(["taskOneOne11", "taskMoved111"]));
    change(&mut device, "taskMoved111", task);
    assert_eq!(draft_of(&device.core, &back), "Half");
}

// @feature:comments.draft
#[test]
fn a_moved_tasks_old_draft_goes_only_once_the_new_words_are_stored() {
    let former = json!(["taskOneOne11"]);
    let kept = metas(&[("taskOneOne11", "Half")]);
    let mut core = Device::started(kept, vec![moved_task("taskMoved111", &former)]).core;
    let typed = |core: &mut Core, body: &str| {
        core.update(Event::Screens(screens::Event::CommentDraft {
            task: "taskMoved111".into(),
            body: body.into(),
        }))
    };
    let out = typed(&mut core, "Half more");
    assert_eq!(meta_ask(&out, ONE), None, "the app may be killed here");
    let (write, _) = meta_ask(&out, "commentDraft:taskMoved111").unwrap();
    let failed = Answer::Failed {
        message: "disk full".into(),
    };
    let out = core.resolve(write, failed).unwrap();
    assert_eq!(meta_ask(&out, ONE), None, "not stored: the old one stays");
    let out = typed(&mut core, "Half more");
    let (write, _) = meta_ask(&out, "commentDraft:taskMoved111").unwrap();
    let out = core.resolve(write, Answer::Done).unwrap();
    assert_eq!(meta_ask(&out, ONE).unwrap().1.as_deref(), Some(""));
}
