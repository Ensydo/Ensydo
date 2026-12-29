//! The slice on the core: open a list, complete a task (compare-and-set, 3 reads), push. Each
//! test scripts inputs and checks requests, views and waiting states.
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "the helpers outside #[test] fns; a panic fails the test"
)]

use ensydo_core::features::{complete, list};
use ensydo_core::{
    Answer, Core, CoreError, Effect, Event, Input, PutRow, Request, StorageOp, SyncOp, View,
    ViewError, ViewItem, Waiting, replay, run,
};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::json;

fn item(id: &str, title: &str, order: &str, rev: u64) -> LocalRecord {
    let payload = json!({
        "type": "item", "schema": 4, "t": "0000000070000dev1",
        "fields": { "title": title, "order": order },
    });
    LocalRecord {
        id: id.into(),
        space_id: "s1".into(),
        key_id: "k1".into(),
        payload: payload.as_object().cloned(),
        seq: 3,
        dirty: false,
        rev,
        synced: None,
        pending: None,
        sent: Vec::new(),
    }
}

fn list() -> Vec<LocalRecord> {
    vec![
        item("b", "Second", "a1", 1),
        item("a", "First", "a0", 1),
        LocalRecord {
            payload: json!({ "type": "list", "fields": {} }).as_object().cloned(),
            ..item("s1", "", "", 1)
        },
    ]
}

fn open(space: &str) -> Event {
    Event::List(list::Event::Open {
        space_id: space.into(),
    })
}

fn complete(id: &str) -> Event {
    Event::Complete(complete::Event::Complete {
        id: id.into(),
        now: "2026-12-13T10:00:00.000Z".into(),
        stamp: "0000000080000dev1".into(),
    })
}

fn ask(id: u32, op: StorageOp) -> Request {
    Request {
        id: Some(id),
        effect: Effect::Storage(op),
    }
}

fn render() -> Request {
    Request {
        id: None,
        effect: Effect::Render,
    }
}

fn push() -> Request {
    Request {
        id: None,
        effect: Effect::Sync(SyncOp::PushSoon),
    }
}

fn records(records: Vec<LocalRecord>) -> Answer {
    Answer::Records { records }
}

fn many(records: Vec<Option<LocalRecord>>) -> Answer {
    Answer::Many { records }
}

fn put(conflicts: &[&str]) -> Answer {
    Answer::Put {
        conflicts: conflicts.iter().map(|&c| c.to_owned()).collect(),
    }
}

fn by_space(space: &str) -> StorageOp {
    StorageOp::BySpace {
        space_id: space.into(),
    }
}

fn get(id: &str) -> StorageOp {
    StorageOp::GetMany {
        ids: vec![id.into()],
    }
}

fn view_item(id: &str, title: &str, done: bool) -> ViewItem {
    ViewItem {
        id: id.into(),
        title: title.into(),
        done,
    }
}

/// `record` as `records::complete` writes it.
fn completed(record: &LocalRecord) -> LocalRecord {
    let mut r = record.clone();
    let p = r.payload.as_mut().unwrap();
    p["fields"]["completedAt"] = json!("2026-12-13T10:00:00.000Z");
    p.insert("ts".into(), json!({ "completedAt": "0000000080000dev1" }));
    r.dirty = true;
    r.rev = record.rev + 1;
    r
}

/// A core with list s1 open and read.
fn opened() -> Core {
    let mut core = Core::new();
    core.update(open("s1"));
    core.resolve(1, records(list())).unwrap();
    core
}

#[test]
fn open_reads_the_list_and_shows_its_tasks_in_order() {
    let mut core = Core::new();
    assert_eq!(
        core.update(open("s1")),
        vec![ask(1, by_space("s1")), render()]
    );
    assert_eq!(
        core.view(),
        View {
            space_id: Some("s1".into()),
            loading: true,
            ..View::default()
        }
    );
    assert_eq!(core.resolve(1, records(list())).unwrap(), vec![render()]);
    assert_eq!(
        core.view(),
        View {
            space_id: Some("s1".into()),
            items: vec![
                view_item("a", "First", false),
                view_item("b", "Second", false)
            ],
            loading: false,
            error: None,
        }
    );
}

#[test]
fn complete_writes_over_the_rev_it_read_then_asks_for_a_push() {
    let mut core = opened();
    let a = item("a", "First", "a0", 1);
    assert_eq!(core.update(complete("a")), vec![ask(2, get("a"))]);
    let write = core.resolve(2, many(vec![Some(a.clone())])).unwrap();
    let rows = vec![PutRow {
        base_rev: 1,
        base_seq: 3,
        base_pending_seq: None,
        base_sent: Vec::new(),
        record: completed(&a),
    }];
    assert_eq!(write, vec![ask(3, StorageOp::PutIfUnchanged { rows })]);
    assert!(!core.view().items[0].done, "not done before it's written");
    assert_eq!(core.resolve(3, put(&[])).unwrap(), vec![push(), render()]);
    assert_eq!(core.view().items[0], view_item("a", "First", true));
    assert!(core.waiting().is_empty());
}

#[test]
fn a_conflict_reads_again_and_writes_over_the_new_rev() {
    let mut core = opened();
    core.update(complete("a"));
    core.resolve(2, many(vec![Some(item("a", "First", "a0", 1))]))
        .unwrap();
    assert_eq!(
        core.resolve(3, put(&["a"])).unwrap(),
        vec![ask(4, get("a"))]
    );
    let moved = item("a", "First (edited)", "a0", 5);
    let rows = vec![PutRow {
        base_rev: 5,
        base_seq: 3,
        base_pending_seq: None,
        base_sent: Vec::new(),
        record: completed(&moved),
    }];
    assert_eq!(
        core.resolve(4, many(vec![Some(moved)])).unwrap(),
        vec![ask(5, StorageOp::PutIfUnchanged { rows })]
    );
    core.resolve(5, put(&[])).unwrap();
    assert_eq!(core.view().items[0], view_item("a", "First (edited)", true));
}

#[test]
fn a_task_that_keeps_changing_gives_up_after_three_reads() {
    let mut core = opened();
    core.update(complete("a"));
    let mut id = 2;
    for attempt in 1..=3 {
        let write = core.resolve(id, many(vec![Some(item("a", "First", "a0", attempt))]));
        assert_eq!(write.unwrap().len(), 1);
        let next = core.resolve(id + 1, put(&["a"])).unwrap();
        if attempt < 3 {
            assert_eq!(next, vec![ask(id + 2, get("a"))]);
        } else {
            assert_eq!(next, vec![render()]);
        }
        id += 2;
    }
    assert_eq!(
        core.view().error,
        Some(ViewError::KeptChanging { id: "a".into() })
    );
    assert!(!core.view().items[0].done);
    assert!(core.waiting().is_empty());
}

#[test]
fn completing_a_completed_task_does_nothing() {
    let mut core = opened();
    core.update(complete("a"));
    let done = completed(&item("a", "First", "a0", 1));
    assert_eq!(core.resolve(2, many(vec![Some(done)])).unwrap(), vec![]);
    assert!(core.waiting().is_empty());
}

#[test]
fn a_missing_task_or_a_failed_store_shows_an_error() {
    let mut core = opened();
    core.update(complete("x"));
    assert_eq!(core.resolve(2, many(vec![None])).unwrap(), vec![render()]);
    assert_eq!(
        core.view().error,
        Some(ViewError::NotStored { id: "x".into() })
    );

    core.update(complete("a"));
    let failed = Answer::Failed {
        message: "QuotaExceededError".into(),
    };
    assert_eq!(core.resolve(3, failed).unwrap(), vec![render()]);
    assert_eq!(
        core.view().error,
        Some(ViewError::Shell {
            message: "QuotaExceededError".into()
        })
    );
}

#[test]
fn the_wrong_kind_of_answer_is_refused_and_ends_the_flow_visibly() {
    let mut core = opened();
    core.update(complete("a"));
    assert_eq!(
        core.resolve(2, put(&[])),
        Err(CoreError::WrongAnswer { id: 2 })
    );
    assert!(core.waiting().is_empty());
    assert!(matches!(core.view().error, Some(ViewError::Shell { .. })));

    let mut core = Core::new();
    core.update(open("s1"));
    assert_eq!(
        core.resolve(1, many(vec![])),
        Err(CoreError::WrongAnswer { id: 1 })
    );
    assert!(
        !core.view().loading,
        "the dropped read isn't loading any more"
    );
}

#[test]
fn an_unknown_or_repeated_answer_is_refused_and_changes_nothing() {
    let mut core = opened();
    let before = core.view();
    assert_eq!(
        core.resolve(1, records(vec![])),
        Err(CoreError::UnknownRequest { id: 1 })
    );
    assert_eq!(
        core.resolve(100, records(vec![])),
        Err(CoreError::UnknownRequest { id: 100 })
    );
    assert_eq!(core.view(), before);
}

#[test]
fn a_list_opened_meanwhile_wins_its_predecessors_answers_and_failures_are_dropped() {
    let mut core = Core::new();
    core.update(open("s1"));
    core.update(open("s2"));
    assert_eq!(core.resolve(1, records(list())).unwrap(), vec![]);
    let failed = Answer::Failed {
        message: "late".into(),
    };
    assert_eq!(
        core.resolve(1, failed.clone()),
        Err(CoreError::UnknownRequest { id: 1 })
    );
    assert_eq!(core.view().items, vec![]);
    assert!(core.view().loading, "s2 is still being read");

    let mut core = Core::new();
    core.update(open("s1"));
    core.update(open("s2"));
    assert_eq!(core.resolve(1, failed).unwrap(), vec![]);
    assert_eq!(core.view().error, None);
}

#[test]
fn a_read_answered_after_a_completion_does_not_undo_it() {
    // The list's read started before the write and is answered after it, with the old record.
    let mut core = Core::new();
    core.update(open("s1"));
    core.update(complete("a"));
    let a = item("a", "First", "a0", 1);
    core.resolve(2, many(vec![Some(a)])).unwrap();
    core.resolve(3, put(&[])).unwrap();
    assert!(core.view().loading);
    core.resolve(1, records(list())).unwrap();
    assert_eq!(
        core.view().items,
        vec![
            view_item("a", "First", true),
            view_item("b", "Second", false)
        ]
    );
}

#[test]
fn waiting_states_are_values() {
    let mut core = Core::new();
    core.update(open("s1"));
    core.update(complete("a"));
    let task = complete::Task {
        id: "a".into(),
        now: "2026-12-13T10:00:00.000Z".into(),
        stamp: "0000000080000dev1".into(),
    };
    let waiting: Vec<_> = core
        .waiting()
        .iter()
        .map(|(&id, w)| (id, w.clone()))
        .collect();
    assert_eq!(
        waiting,
        vec![
            (
                1,
                Waiting::List(list::Waiting::Read {
                    space_id: "s1".into(),
                    generation: 0,
                })
            ),
            (
                2,
                Waiting::Complete(complete::Waiting::Read {
                    task: task.clone(),
                    attempt: 1
                })
            ),
        ]
    );
    assert_eq!(
        serde_json::to_value(&waiting[1].1).unwrap(),
        json!({
            "feature": "complete", "for": "read", "attempt": 1,
            "task": { "id": "a", "now": "2026-12-13T10:00:00.000Z", "stamp": "0000000080000dev1" },
        })
    );
}

#[test]
fn a_trace_replays_and_a_changed_one_diverges() {
    let inputs = vec![
        Input::Event(open("s1")),
        Input::Answer {
            id: 1,
            answer: records(list()),
        },
        Input::Event(complete("a")),
        Input::Answer {
            id: 2,
            answer: many(vec![Some(item("a", "First", "a0", 1))]),
        },
        Input::Answer {
            id: 3,
            answer: put(&[]),
        },
        Input::Answer {
            id: 3,
            answer: put(&[]),
        },
    ];
    let trace = run(inputs);
    assert_eq!(trace[5].output, Err(CoreError::UnknownRequest { id: 3 }));
    assert_eq!(replay(&trace), Ok(()));

    let text = serde_json::to_string(&trace).unwrap();
    let read: Vec<ensydo_core::Step> = serde_json::from_str(&text).unwrap();
    assert_eq!(replay(&read), Ok(()));

    let mut changed = trace.clone();
    changed[4].input = Input::Answer {
        id: 3,
        answer: put(&["a"]),
    };
    assert_eq!(replay(&changed).unwrap_err().index, 4);
}

#[test]
fn the_json_shapes_shells_switch_on() {
    let event = serde_json::to_value(open("s1")).unwrap();
    assert_eq!(
        event,
        json!({ "feature": "list", "event": "open", "spaceId": "s1" })
    );
    assert_eq!(
        serde_json::to_value(complete("a")).unwrap(),
        json!({
            "feature": "complete", "event": "complete", "id": "a",
            "now": "2026-12-13T10:00:00.000Z", "stamp": "0000000080000dev1",
        })
    );
    assert_eq!(
        serde_json::to_value(ask(4, get("a"))).unwrap(),
        json!({ "id": 4, "effect": { "effect": "storage", "op": "getMany", "ids": ["a"] } })
    );
    assert_eq!(
        serde_json::to_value(push()).unwrap(),
        json!({ "id": null, "effect": { "effect": "sync", "op": "pushSoon" } })
    );
    assert_eq!(
        serde_json::to_value(render()).unwrap(),
        json!({ "id": null, "effect": { "effect": "render" } })
    );
    assert_eq!(
        serde_json::to_value(put(&["a"])).unwrap(),
        json!({ "answer": "put", "conflicts": ["a"] })
    );
    assert_eq!(
        serde_json::to_value(Answer::Failed {
            message: "x".into()
        })
        .unwrap(),
        json!({ "answer": "failed", "message": "x" })
    );
    let view = View {
        space_id: Some("s1".into()),
        items: vec![view_item("a", "A", true)],
        loading: false,
        error: Some(ViewError::KeptChanging { id: "a".into() }),
    };
    assert_eq!(
        serde_json::to_value(view).unwrap(),
        json!({
            "spaceId": "s1", "items": [{ "id": "a", "title": "A", "done": true }],
            "loading": false, "error": { "code": "keptChanging", "id": "a" },
        })
    );
    // And back, as a shell sends them.
    let back: Event = serde_json::from_value(event).unwrap();
    assert_eq!(back, open("s1"));
    let answer: Answer =
        serde_json::from_value(json!({ "answer": "many", "records": [null] })).unwrap();
    assert_eq!(answer, many(vec![None]));
}

#[test]
fn reopening_a_list_drops_the_reads_of_its_earlier_opening() {
    let mut core = Core::new();
    core.update(open("s1"));
    core.update(open("s2"));
    core.update(open("s1"));
    // The first read of s1 lands last-but-one with an old snapshot: dropped.
    let old = vec![item("a", "Old", "a0", 1)];
    assert_eq!(core.resolve(1, records(old)).unwrap(), vec![]);
    assert!(
        core.view().loading,
        "the current opening is still being read"
    );
    core.resolve(3, records(list())).unwrap();
    assert_eq!(core.view().items[0], view_item("a", "First", false));
    assert!(!core.view().loading);
}

#[test]
fn a_record_that_is_not_a_task_shows_not_stored() {
    let mut core = opened();
    core.update(complete("s1"));
    let list_record = list().pop();
    assert_eq!(
        core.resolve(2, many(vec![list_record])).unwrap(),
        vec![render()]
    );
    assert_eq!(
        core.view().error,
        Some(ViewError::NotStored { id: "s1".into() })
    );
}

#[test]
fn a_put_answered_with_records_ends_the_flow_without_a_push() {
    let mut core = opened();
    core.update(complete("a"));
    core.resolve(2, many(vec![Some(item("a", "First", "a0", 1))]))
        .unwrap();
    assert_eq!(
        core.resolve(3, records(vec![])),
        Err(CoreError::WrongAnswer { id: 3 })
    );
    assert!(core.waiting().is_empty());
    assert!(!core.view().items[0].done);
}

#[test]
fn completing_a_task_of_another_list_leaves_the_open_list_alone() {
    let mut core = opened();
    let before = core.view().items;
    core.update(complete("x"));
    let other = LocalRecord {
        space_id: "s2".into(),
        ..item("x", "Elsewhere", "a5", 1)
    };
    core.resolve(2, many(vec![Some(other)])).unwrap();
    assert_eq!(core.resolve(3, put(&[])).unwrap(), vec![push(), render()]);
    assert_eq!(core.view().items, before);
}

#[test]
fn a_read_answered_with_another_record_or_another_count_is_refused() {
    let wrong = ViewError::Shell {
        message: "storage answered with the wrong kind of answer".into(),
    };
    for rows in [
        vec![Some(item("b", "Second", "a1", 1))],
        vec![Some(item("a", "First", "a0", 1)), None],
        vec![],
    ] {
        let mut core = opened();
        core.update(complete("a"));
        assert_eq!(
            core.resolve(2, many(rows)),
            Err(CoreError::WrongAnswer { id: 2 })
        );
        assert_eq!(core.view().error, Some(wrong.clone()));
        assert!(core.waiting().is_empty(), "the flow ended");
    }
}

#[test]
fn a_task_deleted_before_its_read_shows_not_stored() {
    let mut core = opened();
    core.update(complete("a"));
    let mut a = item("a", "First", "a0", 2);
    a.payload.as_mut().unwrap()["fields"]["deletedAt"] = json!("2026-12-13T09:00:00.000Z");
    assert_eq!(
        core.resolve(2, many(vec![Some(a)])).unwrap(),
        vec![render()]
    );
    assert_eq!(
        core.view().error,
        Some(ViewError::NotStored { id: "a".into() })
    );
}

#[test]
fn a_stale_read_answered_with_the_wrong_kind_is_still_refused() {
    let mut core = Core::new();
    core.update(open("s1"));
    core.update(open("s2"));
    assert_eq!(
        core.resolve(1, put(&[])),
        Err(CoreError::WrongAnswer { id: 1 })
    );
    // The current opening is untouched.
    assert_eq!(core.view().error, None);
    assert!(core.view().loading);
}

#[test]
fn the_write_row_shape_shells_read() {
    let row = PutRow {
        base_rev: 1,
        base_seq: 3,
        base_pending_seq: None,
        base_sent: Vec::new(),
        record: item("a", "First", "a0", 2),
    };
    let json = serde_json::to_value(ask(3, StorageOp::PutIfUnchanged { rows: vec![row] })).unwrap();
    assert_eq!(json["effect"]["op"], "putIfUnchanged");
    let row = &json["effect"]["rows"][0];
    assert_eq!((&row["baseRev"], &row["baseSeq"]), (&json!(1), &json!(3)));
    assert_eq!(row["record"]["id"], "a");
    assert_eq!(row["record"]["rev"], 2);
    assert_eq!(row.as_object().unwrap().len(), 3);
}

/// Sharing is the native apps' (`screens` feature): the web's build doesn't know its events, and
/// refuses one instead of dropping it.
#[test]
fn only_the_native_build_knows_the_sharing_events() {
    let refresh = json!({ "feature": "sharing", "event": "refresh", "now": 5 });
    let known = serde_json::from_value::<Event>(refresh).is_ok();
    assert_eq!(known, cfg!(feature = "screens"));
}
