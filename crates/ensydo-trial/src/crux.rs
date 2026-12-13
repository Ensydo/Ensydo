//! The slice with `crux_core` 0.20: an [`App`] whose `update` returns a [`Command`]; the
//! continuations are async blocks that await the shell and send events back, since only
//! `update` may change the model. [`CruxCore`] puts crux's requests behind the same id-based,
//! serializable boundary as [`crate::own`], so the shells can't tell the two apart.
//!
//! Built without `crux_macros` (its `proc-macro-error` pulls a second `syn`, which `deny.toml`
//! refuses), so [`CruxEffect`] and its `From` impls are written by hand, and so is the id
//! registry crux's `Bridge` would keep.

use std::collections::BTreeMap;

use crux_core::capability::Operation;
use crux_core::render::{RenderOperation, render};
use crux_core::{App, Command, Core};

use crate::boundary::{
    Effect, Event, Output, PutRow, Record, Request, StorageOp, StorageOutput, SyncOp, ViewModel,
};
use crate::logic::{self, MAX_ATTEMPTS, Model};
use crate::{ResolveError, TrialCore};

impl Operation for StorageOp {
    type Output = StorageOutput;
}

impl Operation for SyncOp {
    type Output = ();
}

/// The app's effects, as crux holds them (each with its resolve handle).
#[derive(Debug)]
pub enum CruxEffect {
    /// See [`Effect::Storage`].
    Storage(crux_core::Request<StorageOp>),
    /// See [`Effect::Sync`].
    Sync(crux_core::Request<SyncOp>),
    /// See [`Effect::Render`].
    Render(crux_core::Request<RenderOperation>),
}

impl crux_core::Effect for CruxEffect {}

impl From<crux_core::Request<StorageOp>> for CruxEffect {
    fn from(r: crux_core::Request<StorageOp>) -> Self {
        Self::Storage(r)
    }
}

impl From<crux_core::Request<SyncOp>> for CruxEffect {
    fn from(r: crux_core::Request<SyncOp>) -> Self {
        Self::Sync(r)
    }
}

impl From<crux_core::Request<RenderOperation>> for CruxEffect {
    fn from(r: crux_core::Request<RenderOperation>) -> Self {
        Self::Render(r)
    }
}

/// The app's events: the shell's, and those its commands send back to change the model.
#[derive(Debug)]
pub enum CruxEvent {
    /// From the shell.
    Shell(Event),
    /// The items of `space_id` were read.
    Listed {
        /// The list they were read for.
        space_id: String,
        /// What storage returned.
        records: Vec<Record>,
    },
    /// Reading a list failed.
    ListFailed {
        /// The list it was read for.
        space_id: String,
        /// Why.
        message: String,
    },
    /// The record was written completed.
    Completed(Box<Record>),
    /// A completion failed.
    Failed(String),
}

/// The slice as a crux [`App`]. Same behaviour as [`crate::own::OwnCore`].
#[derive(Debug, Default)]
pub struct TrialApp;

type Cmd = Command<CruxEffect, CruxEvent>;

impl App for TrialApp {
    type Event = CruxEvent;
    type Model = Model;
    type ViewModel = ViewModel;
    type Effect = CruxEffect;

    fn update(&self, event: CruxEvent, model: &mut Model) -> Cmd {
        match event {
            CruxEvent::Shell(Event::Open { space_id }) => {
                model.space_id = Some(space_id.clone());
                model.records.clear();
                model.error = None;
                model.loading = model.loading.saturating_add(1);
                let read = Command::new(|ctx| async move {
                    let op = StorageOp::BySpace {
                        space_id: space_id.clone(),
                    };
                    ctx.send_event(match ctx.request_from_shell(op).await {
                        StorageOutput::Records { records } => {
                            CruxEvent::Listed { space_id, records }
                        }
                        StorageOutput::Failed { message } => {
                            CruxEvent::ListFailed { space_id, message }
                        }
                        _ => CruxEvent::ListFailed {
                            space_id,
                            message: WRONG.into(),
                        },
                    });
                });
                render().then(read)
            }
            CruxEvent::Shell(Event::Complete { id, now, stamp }) => {
                Command::new(|ctx| async move {
                    if let Some(event) = complete(&ctx, id, &now, &stamp).await {
                        ctx.send_event(event);
                    }
                })
            }
            CruxEvent::Listed { space_id, records } => {
                model.loading = model.loading.saturating_sub(1);
                if model.space_id.as_deref() != Some(&space_id) {
                    return Command::done();
                }
                model.records = logic::items(records);
                render()
            }
            CruxEvent::ListFailed { space_id, message } => {
                model.loading = model.loading.saturating_sub(1);
                // A list opened meanwhile wins, its errors too.
                if model.space_id.as_deref() != Some(&space_id) {
                    return Command::done();
                }
                model.error = Some(message);
                render()
            }
            CruxEvent::Completed(record) => {
                model.replace(*record);
                render().then(Command::notify_shell(SyncOp::PushSoon).into())
            }
            CruxEvent::Failed(message) => {
                model.error = Some(message);
                render()
            }
        }
    }

    fn view(&self, model: &Model) -> ViewModel {
        ViewModel {
            space_id: model.space_id.clone(),
            items: logic::view_items(&model.records),
            loading: model.loading > 0,
            error: model.error.clone(),
        }
    }
}

const WRONG: &str = "storage answered with the wrong kind of output";

/// Read, change, compare-and-set, again on a conflict: the continuation [`crate::own`] keeps as
/// `Waiting` states, here as one async function. `None`: nothing to do (completed already).
async fn complete(
    ctx: &crux_core::command::CommandContext<CruxEffect, CruxEvent>,
    id: String,
    now: &str,
    stamp: &str,
) -> Option<CruxEvent> {
    for _ in 0..MAX_ATTEMPTS {
        let ids = vec![id.clone()];
        let current = match ctx.request_from_shell(StorageOp::GetMany { ids }).await {
            StorageOutput::Many { records } => match records.into_iter().next() {
                Some(Some(r)) => r,
                _ => return Some(CruxEvent::Failed(format!("{id} isn't stored"))),
            },
            StorageOutput::Failed { message } => return Some(CruxEvent::Failed(message)),
            _ => return Some(CruxEvent::Failed(WRONG.into())),
        };
        let record = logic::complete(&current, now, stamp)?;
        let rows = vec![PutRow {
            base_rev: current.rev,
            record: record.clone(),
        }];
        match ctx.request_from_shell(StorageOp::PutIfRev { rows }).await {
            StorageOutput::Put { conflicts } if conflicts.is_empty() => {
                return Some(CruxEvent::Completed(Box::new(record)));
            }
            StorageOutput::Put { .. } => {}
            StorageOutput::Failed { message } => return Some(CruxEvent::Failed(message)),
            _ => return Some(CruxEvent::Failed(WRONG.into())),
        }
    }
    Some(CruxEvent::Failed(format!(
        "{id} kept changing; not completed"
    )))
}

/// [`TrialApp`] in a crux [`Core`], behind the id-based boundary of [`TrialCore`]: what crux's
/// `Bridge` does, without its bincode serialization and generated types.
pub struct CruxCore {
    core: Core<TrialApp>,
    waiting: BTreeMap<u32, crux_core::Request<StorageOp>>,
    next_id: u32,
}

impl Default for CruxCore {
    fn default() -> Self {
        Self::new()
    }
}

impl CruxCore {
    /// A core with nothing open.
    pub fn new() -> Self {
        Self {
            core: Core::new(),
            waiting: BTreeMap::new(),
            next_id: 0,
        }
    }

    fn requests(&mut self, effects: Vec<CruxEffect>) -> Vec<Request> {
        effects
            .into_iter()
            .map(|e| match e {
                CruxEffect::Storage(req) => {
                    let id = self.next_id;
                    self.next_id = self.next_id.wrapping_add(1);
                    let effect = Effect::Storage(req.operation.clone());
                    self.waiting.insert(id, req);
                    Request {
                        id: Some(id),
                        effect,
                    }
                }
                CruxEffect::Sync(req) => Request {
                    id: None,
                    effect: Effect::Sync(req.operation),
                },
                CruxEffect::Render(_) => Request {
                    id: None,
                    effect: Effect::Render,
                },
            })
            .collect()
    }
}

impl TrialCore for CruxCore {
    fn update(&mut self, event: Event) -> Vec<Request> {
        let effects = self.core.process_event(CruxEvent::Shell(event));
        self.requests(effects)
    }

    fn resolve(&mut self, id: u32, output: Output) -> Result<Vec<Request>, ResolveError> {
        let mut req = self.waiting.remove(&id).ok_or(ResolveError::Unknown(id))?;
        let effects = self
            .core
            .resolve(&mut req, output)
            .map_err(|_| ResolveError::Unknown(id))?;
        Ok(self.requests(effects))
    }

    fn view(&self) -> ViewModel {
        self.core.view()
    }
}
