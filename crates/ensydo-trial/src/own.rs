//! The slice in our own pattern: `update` returns requests, each awaited one gets an id, and what
//! happens when it's answered is a [`Waiting`] state kept under that id. No runtime, no async:
//! a continuation is data.

use std::collections::BTreeMap;

use crate::boundary::{
    Effect, Event, Output, PutRow, Record, Request, StorageOp, StorageOutput, SyncOp, ViewModel,
};
use crate::logic::{self, MAX_ATTEMPTS, Model};
use crate::{ResolveError, TrialCore};

/// What an open request is for: the rest of its feature, as data that a test or a replay can
/// compare and print ([`OwnCore::waiting`]).
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(tag = "for", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Waiting {
    /// The items of a list.
    List {
        /// The list.
        space_id: String,
    },
    /// The record to complete.
    Read {
        /// The completion.
        done: Done,
        /// Which read this is (1 to `MAX_ATTEMPTS`).
        attempt: u32,
    },
    /// The completed record's compare-and-set.
    Write {
        /// The completion.
        done: Done,
        /// Which try this is.
        attempt: u32,
        /// What was written.
        record: Box<Record>,
    },
}

/// A completion's inputs, kept across its round trips.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Done {
    /// The item.
    pub id: String,
    /// The completion time.
    pub now: String,
    /// The field's HLC stamp.
    pub stamp: String,
}

/// The slice's core in our own pattern.
///
/// Mirrors the web's flow of `repo/items.ts` `completeItem` (read, change, `writeMany`, then the
/// sync trigger), as a state machine.
#[derive(Debug, Default)]
pub struct OwnCore {
    model: Model,
    waiting: BTreeMap<u32, Waiting>,
    next_id: u32,
}

impl OwnCore {
    /// A core with nothing open.
    pub fn new() -> Self {
        Self::default()
    }

    /// The open requests and what each is for.
    pub fn waiting(&self) -> &BTreeMap<u32, Waiting> {
        &self.waiting
    }

    fn ask(&mut self, op: StorageOp, then: Waiting) -> Request {
        let id = self.next_id;
        self.next_id = self.next_id.wrapping_add(1);
        self.waiting.insert(id, then);
        Request {
            id: Some(id),
            effect: Effect::Storage(op),
        }
    }

    fn read(&mut self, done: Done, attempt: u32) -> Request {
        let ids = vec![done.id.clone()];
        self.ask(StorageOp::GetMany { ids }, Waiting::Read { done, attempt })
    }

    fn fail(&mut self, message: impl Into<String>) -> Vec<Request> {
        self.model.error = Some(message.into());
        vec![render()]
    }
}

fn render() -> Request {
    Request {
        id: None,
        effect: Effect::Render,
    }
}

impl TrialCore for OwnCore {
    fn update(&mut self, event: Event) -> Vec<Request> {
        match event {
            Event::Open { space_id } => {
                self.model.space_id = Some(space_id.clone());
                self.model.records.clear();
                self.model.error = None;
                self.model.loading = self.model.loading.saturating_add(1);
                let op = StorageOp::BySpace {
                    space_id: space_id.clone(),
                };
                let read = self.ask(op, Waiting::List { space_id });
                vec![render(), read]
            }
            Event::Complete { id, now, stamp } => vec![self.read(Done { id, now, stamp }, 1)],
        }
    }

    fn resolve(&mut self, id: u32, output: Output) -> Result<Vec<Request>, ResolveError> {
        let waiting = self.waiting.remove(&id).ok_or(ResolveError::Unknown(id))?;
        if matches!(waiting, Waiting::List { .. }) {
            self.model.loading = self.model.loading.saturating_sub(1);
        }
        if let StorageOutput::Failed { message } = output {
            // A list opened meanwhile wins, its errors too.
            if let Waiting::List { space_id } = &waiting
                && self.model.space_id.as_ref() != Some(space_id)
            {
                return Ok(vec![]);
            }
            return Ok(self.fail(message));
        }
        Ok(match (waiting, output) {
            (Waiting::List { space_id }, StorageOutput::Records { records }) => {
                // A list opened meanwhile wins.
                if self.model.space_id.as_deref() != Some(&space_id) {
                    return Ok(vec![]);
                }
                self.model.records = logic::items(records);
                vec![render()]
            }
            (Waiting::Read { done, attempt }, StorageOutput::Many { records }) => {
                let Some(Some(current)) = records.into_iter().next() else {
                    return Ok(self.fail(format!("{} isn't stored", done.id)));
                };
                let Some(record) = logic::complete(&current, &done.now, &done.stamp) else {
                    return Ok(vec![]);
                };
                let rows = vec![PutRow {
                    base_rev: current.rev,
                    record: record.clone(),
                }];
                vec![self.ask(
                    StorageOp::PutIfRev { rows },
                    Waiting::Write {
                        done,
                        attempt,
                        record: Box::new(record),
                    },
                )]
            }
            (
                Waiting::Write {
                    done,
                    attempt,
                    record,
                },
                StorageOutput::Put { conflicts },
            ) => {
                if conflicts.is_empty() {
                    self.model.replace(*record);
                    vec![
                        render(),
                        Request {
                            id: None,
                            effect: Effect::Sync(SyncOp::PushSoon),
                        },
                    ]
                } else if attempt < MAX_ATTEMPTS {
                    vec![self.read(done, attempt.saturating_add(1))]
                } else {
                    self.fail(format!("{} kept changing; not completed", done.id))
                }
            }
            _ => self.fail("storage answered with the wrong kind of output"),
        })
    }

    fn view(&self) -> ViewModel {
        ViewModel {
            space_id: self.model.space_id.clone(),
            items: logic::view_items(&self.model.records),
            loading: self.model.loading > 0,
            error: self.model.error.clone(),
        }
    }
}
