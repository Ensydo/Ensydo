//! Both cores, driven through the same scenarios by an in-memory shell: each must give the same
//! requests and views, and the storage boundary must behave as `boundary::StorageOp` promises.

use std::collections::BTreeMap;

use ensydo_trial::crux::CruxCore;
use ensydo_trial::own::OwnCore;
use ensydo_trial::{
    Effect, Event, JsonCore, Output, Record, Request, ResolveError, StorageOp, StorageOutput,
    SyncOp, TrialCore, ViewItem,
};
use serde_json::json;

fn item(id: &str, space: &str, title: &str, order: &str, rev: u64) -> Record {
    Record {
        id: id.into(),
        space_id: space.into(),
        key_id: "k1".into(),
        payload: Some(json!({
            "type": "item", "schema": 4, "t": "0000000070000dev1",
            "fields": { "title": title, "order": order }
        })),
        seq: 7,
        dirty: false,
        rev,
        synced: None,
        pending: None,
    }
}

/// A shell with a store: answers storage requests the way the TS and Kotlin shells do.
#[derive(Default)]
struct Shell {
    store: BTreeMap<String, Record>,
    /// Bump these records' rev before the next N writes (another tab editing meanwhile).
    meddle: u32,
    log: Vec<Effect>,
    refused: Vec<ResolveError>,
}

impl Shell {
    fn with(records: Vec<Record>) -> Self {
        Self {
            store: records.into_iter().map(|r| (r.id.clone(), r)).collect(),
            ..Self::default()
        }
    }

    fn answer(&mut self, op: &StorageOp) -> Output {
        match op {
            StorageOp::BySpace { space_id } => StorageOutput::Records {
                records: self
                    .store
                    .values()
                    .filter(|r| &r.space_id == space_id)
                    .cloned()
                    .collect(),
            },
            StorageOp::GetMany { ids } => StorageOutput::Many {
                records: ids.iter().map(|id| self.store.get(id).cloned()).collect(),
            },
            StorageOp::PutIfRev { rows } => {
                if self.meddle > 0 {
                    self.meddle -= 1;
                    for row in rows {
                        if let Some(r) = self.store.get_mut(&row.record.id) {
                            r.rev += 1;
                        }
                    }
                }
                let conflicts: Vec<String> = rows
                    .iter()
                    .filter(|row| {
                        self.store.get(&row.record.id).map_or(0, |r| r.rev) != row.base_rev
                    })
                    .map(|row| row.record.id.clone())
                    .collect();
                if conflicts.is_empty() {
                    for row in rows {
                        self.store.insert(row.record.id.clone(), row.record.clone());
                    }
                }
                StorageOutput::Put { conflicts }
            }
        }
    }

    /// Sends `event`, answers every storage request until none is left.
    fn run(&mut self, core: &mut dyn TrialCore, event: Event) {
        let mut queue = core.update(event);
        while !queue.is_empty() {
            let mut next = vec![];
            for Request { id, effect } in queue {
                if let (Some(id), Effect::Storage(op)) = (id, &effect) {
                    let out = self.answer(op);
                    // Every request the cores make is answerable: a refusal is a bug.
                    match core.resolve(id, out) {
                        Ok(more) => next.extend(more),
                        Err(e) => self.refused.push(e),
                    }
                }
                self.log.push(effect);
            }
            queue = next;
        }
        assert_eq!(self.refused, vec![]);
    }
}

fn cores() -> Vec<(&'static str, Box<dyn TrialCore>)> {
    vec![
        ("own", Box::new(OwnCore::new())),
        ("crux", Box::new(CruxCore::new())),
    ]
}

fn list() -> Vec<Record> {
    let mut deleted = item("d", "s1", "Deleted", "a1", 1);
    deleted.payload = Some(json!({
        "type": "item", "fields": { "title": "Deleted", "order": "a1", "deletedAt": "2026-12-01T00:00:00.000Z" }
    }));
    let mut key = item("key", "s1", "", "", 1);
    key.payload = Some(json!({ "type": "key" }));
    vec![
        item("b", "s1", "Second", "a2", 1),
        item("a", "s1", "First", "a0", 1),
        deleted,
        key,
        item("other", "s2", "Elsewhere", "a0", 1),
    ]
}

fn storage(op: StorageOp) -> Effect {
    Effect::Storage(op)
}

#[test]
fn open_lists_the_items_in_order() {
    for (name, mut core) in cores() {
        let mut shell = Shell::with(list());
        shell.run(
            core.as_mut(),
            Event::Open {
                space_id: "s1".into(),
            },
        );
        assert_eq!(
            shell.log,
            vec![
                Effect::Render,
                storage(StorageOp::BySpace {
                    space_id: "s1".into()
                }),
                Effect::Render
            ],
            "{name}"
        );
        let view = core.view();
        assert!(!view.loading, "{name}");
        assert_eq!(view.error, None, "{name}");
        let titles: Vec<&str> = view.items.iter().map(|i| i.title.as_str()).collect();
        assert_eq!(titles, ["First", "Second"], "{name}");
    }
}

#[test]
fn open_shows_loading_until_storage_answers() {
    for (name, mut core) in cores() {
        let requests = core.update(Event::Open {
            space_id: "s1".into(),
        });
        assert!(core.view().loading, "{name}");
        let id = requests.iter().find_map(|r| r.id).unwrap();
        core.resolve(id, StorageOutput::Records { records: vec![] })
            .unwrap();
        assert!(!core.view().loading, "{name}");
    }
}

fn complete(id: &str) -> Event {
    Event::Complete {
        id: id.into(),
        now: "2026-12-13T10:00:00.000Z".into(),
        stamp: "00000000c0000dev1".into(),
    }
}

#[test]
fn complete_writes_over_the_read_rev_then_asks_for_a_push() {
    for (name, mut core) in cores() {
        let mut shell = Shell::with(list());
        shell.run(
            core.as_mut(),
            Event::Open {
                space_id: "s1".into(),
            },
        );
        shell.log.clear();
        shell.run(core.as_mut(), complete("a"));

        let mut expected = item("a", "s1", "First", "a0", 2);
        expected.dirty = true;
        let p = expected.payload.as_mut().unwrap();
        p["fields"]["completedAt"] = json!("2026-12-13T10:00:00.000Z");
        p["ts"] = json!({ "completedAt": "00000000c0000dev1" });
        assert_eq!(
            shell.log,
            vec![
                storage(StorageOp::GetMany {
                    ids: vec!["a".into()]
                }),
                storage(StorageOp::PutIfRev {
                    rows: vec![ensydo_trial::PutRow {
                        base_rev: 1,
                        record: expected.clone()
                    }]
                }),
                Effect::Render,
                Effect::Sync(SyncOp::PushSoon),
            ],
            "{name}"
        );
        assert_eq!(shell.store["a"], expected, "{name}");
        assert_eq!(
            core.view().items[0],
            ViewItem {
                id: "a".into(),
                title: "First".into(),
                done: true
            },
            "{name}"
        );
    }
}

#[test]
fn a_conflict_reads_again_and_writes_over_the_new_rev() {
    for (name, mut core) in cores() {
        let mut shell = Shell::with(list());
        shell.meddle = 2;
        shell.run(core.as_mut(), complete("a"));
        let reads = shell
            .log
            .iter()
            .filter(|e| matches!(e, Effect::Storage(StorageOp::GetMany { .. })))
            .count();
        assert_eq!(reads, 3, "{name}");
        assert_eq!(shell.store["a"].rev, 4, "{name}: written over rev 3");
        assert!(
            shell.log.contains(&Effect::Sync(SyncOp::PushSoon)),
            "{name}"
        );
        assert_eq!(core.view().error, None, "{name}");
    }
}

#[test]
fn a_record_that_keeps_changing_gives_up_after_three_reads() {
    for (name, mut core) in cores() {
        let mut shell = Shell::with(list());
        shell.meddle = 3;
        shell.run(core.as_mut(), complete("a"));
        let reads = shell
            .log
            .iter()
            .filter(|e| matches!(e, Effect::Storage(StorageOp::GetMany { .. })))
            .count();
        assert_eq!(reads, 3, "{name}");
        assert!(
            !shell.log.contains(&Effect::Sync(SyncOp::PushSoon)),
            "{name}"
        );
        assert_eq!(
            core.view().error.as_deref(),
            Some("a kept changing; not completed"),
            "{name}"
        );
        assert!(
            shell.store["a"].payload.as_ref().unwrap()["fields"]
                .get("completedAt")
                .is_none(),
            "{name}"
        );
    }
}

#[test]
fn completing_a_completed_task_does_nothing() {
    for (name, mut core) in cores() {
        let mut shell = Shell::with(list());
        shell.run(core.as_mut(), complete("a"));
        shell.log.clear();
        shell.run(core.as_mut(), complete("a"));
        assert_eq!(
            shell.log,
            vec![storage(StorageOp::GetMany {
                ids: vec!["a".into()]
            })],
            "{name}"
        );
        assert_eq!(shell.store["a"].rev, 2, "{name}");
    }
}

#[test]
fn a_missing_record_or_a_failed_store_shows_an_error() {
    for (name, mut core) in cores() {
        let mut shell = Shell::with(list());
        shell.run(core.as_mut(), complete("nope"));
        assert_eq!(
            core.view().error.as_deref(),
            Some("nope isn't stored"),
            "{name}"
        );

        let id = core.update(complete("a"))[0].id.unwrap();
        let out = core
            .resolve(
                id,
                StorageOutput::Failed {
                    message: "quota".into(),
                },
            )
            .unwrap();
        assert_eq!(
            out,
            vec![Request {
                id: None,
                effect: Effect::Render
            }],
            "{name}"
        );
        assert_eq!(core.view().error.as_deref(), Some("quota"), "{name}");

        let open = core.update(Event::Open {
            space_id: "s1".into(),
        });
        let id = open.iter().find_map(|r| r.id).unwrap();
        core.resolve(
            id,
            StorageOutput::Failed {
                message: "closed".into(),
            },
        )
        .unwrap();
        let view = core.view();
        assert!(!view.loading, "{name}");
        assert_eq!(view.error.as_deref(), Some("closed"), "{name}");
    }
}

#[test]
fn the_wrong_kind_of_answer_is_an_error_not_a_panic() {
    let render = vec![Request {
        id: None,
        effect: Effect::Render,
    }];
    for (name, mut core) in cores() {
        // To a read of the record.
        let id = core.update(complete("a"))[0].id.unwrap();
        let out = core
            .resolve(id, StorageOutput::Put { conflicts: vec![] })
            .unwrap();
        assert_eq!(out, render, "{name}");
        assert_eq!(core.view().error.as_deref(), Some(WRONG), "{name}");

        // To its write.
        let id = core.update(complete("a"))[0].id.unwrap();
        let many = StorageOutput::Many {
            records: vec![Some(item("a", "s1", "x", "a0", 1))],
        };
        let write = core.resolve(id, many).unwrap()[0].id.unwrap();
        let out = core
            .resolve(write, StorageOutput::Records { records: vec![] })
            .unwrap();
        assert_eq!(out, render, "{name}");

        // To a list read: the view stops loading.
        let open = core.update(Event::Open {
            space_id: "s1".into(),
        });
        let id = open.iter().find_map(|r| r.id).unwrap();
        let out = core
            .resolve(id, StorageOutput::Put { conflicts: vec![] })
            .unwrap();
        assert_eq!(out, render, "{name}");
        let view = core.view();
        assert!(!view.loading, "{name}");
        assert_eq!(view.error.as_deref(), Some(WRONG), "{name}");
    }
}

const WRONG: &str = "storage answered with the wrong kind of output";

#[test]
fn a_late_failure_of_an_older_list_is_dropped() {
    for (name, mut core) in cores() {
        let first = core.update(Event::Open {
            space_id: "s1".into(),
        });
        let second = core.update(Event::Open {
            space_id: "s2".into(),
        });
        let (a, b) = (
            first.iter().find_map(|r| r.id).unwrap(),
            second.iter().find_map(|r| r.id).unwrap(),
        );
        core.resolve(b, StorageOutput::Records { records: vec![] })
            .unwrap();
        let out = core
            .resolve(
                a,
                StorageOutput::Failed {
                    message: "closed".into(),
                },
            )
            .unwrap();
        assert_eq!(out, vec![], "{name}");
        let view = core.view();
        assert_eq!(view.error, None, "{name}");
        assert!(!view.loading, "{name}");
    }
}

/// The same script through both cores: every request, id included, and every view must match.
#[test]
fn both_cores_answer_a_script_identically() {
    let run = |core: &mut dyn TrialCore| {
        let mut log = vec![];
        let mut shell = Shell::with(list());
        shell.meddle = 1;
        for event in [
            Event::Open {
                space_id: "s1".into(),
            },
            complete("a"),
            complete("b"),
            complete("a"),
            complete("gone"),
            Event::Open {
                space_id: "s2".into(),
            },
        ] {
            let mut ids = vec![];
            let requests = core.update(event);
            ids.extend(requests.iter().map(|r| r.id));
            shell.log.clear();
            let mut queue = requests;
            while !queue.is_empty() {
                let mut next = vec![];
                for Request { id, effect } in queue {
                    if let (Some(id), Effect::Storage(op)) = (id, &effect) {
                        let out = shell.answer(op);
                        let more = core.resolve(id, out).unwrap();
                        ids.extend(more.iter().map(|r| r.id));
                        next.extend(more);
                    }
                    shell.log.push(effect);
                }
                queue = next;
            }
            log.push(format!("{ids:?}"));
            log.push(serde_json::to_string(&shell.log).unwrap());
            log.push(serde_json::to_string(&core.view()).unwrap());
        }
        log.push(serde_json::to_string(&shell.store).unwrap());
        log
    };
    let own = run(&mut OwnCore::new());
    let crux = run(&mut CruxCore::new());
    assert_eq!(own, crux);
}

#[test]
fn the_own_cores_waiting_states_are_values() {
    use ensydo_trial::own::{Done, Waiting};
    let mut core = OwnCore::new();
    let mut shell = Shell::with(list());
    let done = Done {
        id: "a".into(),
        now: "2026-12-13T10:00:00.000Z".into(),
        stamp: "00000000c0000dev1".into(),
    };
    let id = core.update(complete("a"))[0].id.unwrap();
    assert_eq!(
        core.waiting().get(&id),
        Some(&Waiting::Read {
            done: done.clone(),
            attempt: 1
        })
    );

    // A conflict: the next read is the second attempt.
    let read = shell.answer(&StorageOp::GetMany {
        ids: vec!["a".into()],
    });
    let write = core.resolve(id, read).unwrap()[0].clone();
    assert!(matches!(
        core.waiting().get(&write.id.unwrap()),
        Some(Waiting::Write { attempt: 1, .. })
    ));
    let again = core
        .resolve(
            write.id.unwrap(),
            StorageOutput::Put {
                conflicts: vec!["a".into()],
            },
        )
        .unwrap();
    assert_eq!(
        core.waiting().get(&again[0].id.unwrap()),
        Some(&Waiting::Read { done, attempt: 2 })
    );
    assert_eq!(core.waiting().len(), 1);
    assert_eq!(
        serde_json::to_value(core.waiting()).unwrap()["2"],
        json!({ "for": "read", "done": { "id": "a", "now": "2026-12-13T10:00:00.000Z", "stamp": "00000000c0000dev1" }, "attempt": 2 })
    );
}

#[test]
fn a_list_opened_meanwhile_wins() {
    for (name, mut core) in cores() {
        let first = core.update(Event::Open {
            space_id: "s1".into(),
        });
        let second = core.update(Event::Open {
            space_id: "s2".into(),
        });
        let (a, b) = (
            first.iter().find_map(|r| r.id).unwrap(),
            second.iter().find_map(|r| r.id).unwrap(),
        );
        core.resolve(
            b,
            StorageOutput::Records {
                records: vec![item("other", "s2", "Elsewhere", "a0", 1)],
            },
        )
        .unwrap();
        core.resolve(a, StorageOutput::Records { records: list() })
            .unwrap();
        let view = core.view();
        assert_eq!(view.space_id.as_deref(), Some("s2"), "{name}");
        assert_eq!(view.items.len(), 1, "{name}");
        assert!(!view.loading, "{name}");
    }
}

#[test]
fn an_unknown_or_repeated_answer_is_refused() {
    for (name, mut core) in cores() {
        assert_eq!(
            core.resolve(99, StorageOutput::Records { records: vec![] }),
            Err(ResolveError::Unknown(99)),
            "{name}"
        );
        let id = core.update(complete("a"))[0].id.unwrap();
        core.resolve(
            id,
            StorageOutput::Many {
                records: vec![None],
            },
        )
        .unwrap();
        assert_eq!(
            core.resolve(
                id,
                StorageOutput::Many {
                    records: vec![None]
                }
            ),
            Err(ResolveError::Unknown(id)),
            "{name}"
        );
    }
}

/// The JSON the shells read and write: pinned, since TS and Kotlin code switches on these tags.
#[test]
fn the_json_boundary() {
    let mut core = JsonCore::new(OwnCore::new());
    let out = core.update(r#"{"event":"open","spaceId":"s1"}"#).unwrap();
    assert_eq!(
        out,
        r#"[{"id":null,"effect":{"effect":"render"}},{"id":0,"effect":{"effect":"storage","op":"bySpace","spaceId":"s1"}}]"#
    );
    let out = core
        .resolve(0, r#"{"output":"records","records":[]}"#)
        .unwrap();
    assert_eq!(out, r#"[{"id":null,"effect":{"effect":"render"}}]"#);
    assert_eq!(
        core.view().unwrap(),
        r#"{"spaceId":"s1","items":[],"loading":false,"error":null}"#
    );

    let mut core = JsonCore::new(CruxCore::new());
    let out = core
        .update(r#"{"event":"complete","id":"a","now":"n","stamp":"s"}"#)
        .unwrap();
    assert_eq!(
        out,
        r#"[{"id":0,"effect":{"effect":"storage","op":"getMany","ids":["a"]}}]"#
    );
    let put = serde_json::to_string(&item("a", "s1", "x", "a0", 1)).unwrap();
    let out = core
        .resolve(0, &format!(r#"{{"output":"many","records":[{put}]}}"#))
        .unwrap();
    assert!(out.starts_with(r#"[{"id":1,"effect":{"effect":"storage","op":"putIfRev","rows":[{"baseRev":1,"record":{"id":"a","spaceId":"s1","keyId":"k1","payload":{"type":"item","schema":4,"t":"0000000070000dev1","fields":{"title":"x","order":"a0","completedAt":"n"},"ts":{"completedAt":"s"}},"seq":7,"dirty":true,"rev":2"#), "{out}");
    assert!(core.update("{}").is_err());
    assert!(core.resolve(1, "[]").is_err());
}
