//! Ask's model, the native apps' (the web's `lib/ai/`): the model the person picked, their yes
//! before anything goes to it, "What was sent", questions, the changes an answer proposes
//! ([`changes`]) and Suggest steps. The device sends straight to the model ([`Effect::Model`]),
//! never through an Ensydo server.
//!
//! What holds for every request with something of the person's in it ([`send`], the only way one
//! goes out):
//!
//! - **A yes per place** ([`place::Place`]: the provider at that origin), asked again when a list
//!   shared with others goes along that no earlier yes to this place named. Which lists are shared
//!   the core reads itself, right before the request.
//! - **A key goes only to the place it was typed for**, never to another address.
//! - **It's kept under "What was sent" first**: what can't be kept isn't sent.
//! - Nothing is sent, nor its answer told, once the store is closed or cleared (a log-out).
//!
//! The choice, the keys, the consents, the log and the last change's undo record are this device's: rows of the store's meta,
//! which the store seals with everything else and [`crate::StorageOp::Clear`] deletes. None of it
//! is synced.
//!
//! [`Event::Models`] sends no task, only the key to its own place: the person asks for it in the
//! settings, so it needs no yes and isn't in the log.
//!
//! A request with a `call` ends in exactly one [`Call::Ask`] with that number, unless the store
//! was cleared; the others end in [`Call::AskSetup`], [`Call::AskSent`] or [`Call::AskRequest`].

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;

use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_types::protocol::{SpaceInfo, SpaceRole};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::boundary::{Answer, Effect, SyncOp};
use crate::feature::Effects;
use crate::features::account::Sensitive;
use crate::features::add::{self, Adds};
use crate::features::batch::People;
use crate::features::sharing;
use crate::features::sync::host::{Bridge, Expects};
use crate::features::sync::turns::Turns;
use crate::features::sync::{self, Call, Engine};
use crate::screens::Screens;

pub mod changes;
pub mod place;
pub mod question;
pub mod request;
pub mod steps;

use changes::{Lists, TaskChange};
use place::{Choice, Consent, Named, Place, Provider, needs_consent};
use question::{AboutTask, MadeTask};
use request::{Exchange, Failure, FailureKind, ModelOp, Prompt};

/// The meta key of the model picked.
pub const MODEL: &str = "askModel";
/// The meta key of the keys, by place.
pub const KEYS: &str = "askKeys";
/// The meta key of the consents, by place.
pub const CONSENT: &str = "askConsent";
/// The meta key of "What was sent"'s list.
pub const LOG: &str = "askLog";
/// "What was sent" keeps a request this long, in ms (`KEEP_MS`).
pub const KEEP_MS: i64 = 30 * 24 * 60 * 60 * 1000;
/// So many slots without a row in a row end the search for texts to empty.
const GAP: u32 = 8;

/// The meta key of the text sent in `slot`.
#[must_use]
pub fn sent_key(slot: u32) -> String {
    format!("askSent:{slot}")
}

/// A key as the settings hand it in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum KeyInput {
    /// The one kept for this very place, if any.
    Kept,
    /// None (saving forgets this place's).
    None,
    /// This one, for this place.
    Typed {
        /// It.
        value: Sensitive,
    },
}

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// The model picked, at the start and as the settings open; drops what the log kept too long.
    Open {
        /// The time (ms).
        now: i64,
    },
    /// Picks a model, with its key.
    Choose {
        /// The time (ms).
        now: i64,
        /// The model and where it runs.
        choice: Choice,
        /// Its key.
        key: KeyInput,
    },
    /// Remove: no model, and every place's key and consent forgotten.
    Remove {
        /// The time (ms).
        now: i64,
    },
    /// The models a place has, for the settings' list.
    Models {
        /// The time (ms).
        now: i64,
        /// Its number, for [`Event::Stop`] and the answer; one still running is ignored.
        call: u32,
        /// Who runs them.
        provider: Provider,
        /// Where.
        base: String,
        /// The key to ask with.
        key: KeyInput,
    },
    /// The person said yes to sending to this place ([`Outcome::NeedsConsent`] named it).
    Agree {
        /// The time (ms).
        now: i64,
        /// Its provider.
        provider: Provider,
        /// Its address.
        base: String,
        /// The shared lists it was told go along, by id: added to those of an earlier yes.
        shared: BTreeSet<String>,
    },
    /// "What was sent": the list.
    Sent {
        /// The time (ms).
        now: i64,
    },
    /// "What was sent": the text of one entry.
    SentRequest {
        /// The time (ms).
        now: i64,
        /// The entry's slot.
        slot: u32,
        /// Its time: the slot may hold another by now.
        at: i64,
    },
    /// "What was sent": clear it.
    ClearSent {
        /// The time (ms).
        now: i64,
    },
    /// Stops request `call`, which ends in [`Outcome::Stopped`] now; nothing when it's over.
    Stop {
        /// The time (ms).
        now: i64,
        /// Its number.
        call: u32,
    },
    /// Suggest steps for a task.
    Steps {
        /// The time (ms).
        now: i64,
        /// As [`Event::Models`]'s.
        call: u32,
        /// The task.
        task: String,
    },
    /// A question about the person's tasks; ends in [`Outcome::Answer`].
    Question {
        /// The time (ms).
        now: i64,
        /// As [`Event::Models`]'s.
        call: u32,
        /// It.
        question: Sensitive,
        /// The conversation so far, the first question first. The shell keeps it: none of it is
        /// stored here but as part of what was sent.
        #[serde(default)]
        earlier: Vec<Exchange>,
    },
    /// Makes the tasks picked of an answer's, in this order; ends in [`Outcome::Made`]. Nothing
    /// goes to a model, and [`Event::Stop`] doesn't stop it.
    Make {
        /// The time (ms).
        now: i64,
        /// Its number, for the answer.
        call: u32,
        /// They, as the answer had them.
        tasks: Vec<MadeTask>,
    },
    /// Writes the changes ticked of an answer's; ends in [`Outcome::Changed`], or in
    /// [`Outcome::Stale`] with nothing written. As [`Event::Make`], nothing goes to a model.
    Change {
        /// The time (ms).
        now: i64,
        /// Its number, for the answer.
        call: u32,
        /// They, as the answer had them, with only the ticked fields.
        tasks: Vec<TaskChange>,
    },
    /// The last change, to undo it; ends in [`Outcome::Last`].
    LastChange {
        /// The time (ms).
        now: i64,
        /// Its number, for the answer.
        call: u32,
    },
    /// Undoes the last change; ends in [`Outcome::Undone`], in [`Outcome::Stale`] with nothing
    /// written, or in [`Outcome::Gone`] when it isn't the last any more.
    UndoChange {
        /// The time (ms).
        now: i64,
        /// Its number, for the answer.
        call: u32,
        /// When it was made, as [`Outcome::Last`] had it.
        at: i64,
        /// What to put back, as [`Outcome::Last`] had it, with only the ticked fields.
        tasks: Vec<TaskChange>,
    },
}

/// Why a model wasn't saved, or its models not asked for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Problem {
    /// The address isn't one ([`Place::read`]).
    Address,
    /// No model's name.
    Model,
    /// The provider needs a key and there's none, or it holds what a key can't.
    Key,
}

/// How a request with a `call` ended.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "outcome",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Outcome {
    /// The models' ids.
    Models {
        /// They.
        models: Vec<String>,
    },
    /// The steps suggested, at least one: nothing is written until the person keeps some.
    Steps {
        /// They.
        steps: Vec<Sensitive>,
    },
    /// The answer to a question: at least one of them holds something.
    Answer {
        /// What the model says.
        text: Sensitive,
        /// The tasks it's about, the most relevant first.
        tasks: Vec<AboutTask>,
        /// The tasks it suggests making: none is written until the person picked it.
        make: Vec<MadeTask>,
        /// The changes it proposes: none is written until the person confirmed it.
        #[serde(default)]
        change: Vec<TaskChange>,
        /// So many tasks more it wanted to change, past [`changes::MAX_CHANGES`].
        #[serde(default)]
        more: usize,
    },
    /// [`Event::Change`]'s changes are written, and [`Event::LastChange`] has them.
    Changed {
        /// Every record written, by id.
        ids: Vec<String>,
        /// So many moves failed.
        left: usize,
    },
    /// Something isn't as the person saw it any more ([`Event::Change`], [`Event::UndoChange`]):
    /// nothing was written. The tasks as they are now, what's different not ticked.
    Stale {
        /// They.
        tasks: Vec<TaskChange>,
    },
    /// The last change as undoing it would put it back.
    Last {
        /// When it was made (ms).
        at: i64,
        /// Its tasks; none when there's nothing to undo.
        tasks: Vec<TaskChange>,
    },
    /// The last change is undone.
    Undone {
        /// Every record written, by id.
        ids: Vec<String>,
        /// So many moves couldn't be undone; the change can be undone again for them.
        left: usize,
    },
    /// The tasks made, by id: the first ones of [`Event::Make`]'s, fewer than it had when
    /// writing one failed.
    Made {
        /// They.
        ids: Vec<String>,
    },
    /// Lists of [`Event::Make`]'s tasks are shared by now, which the person wasn't told: nothing
    /// was written. The shell says so and lets them pick again.
    NowShared {
        /// The lists' ids.
        lists: Vec<String>,
    },
    /// No model is picked: nothing was sent.
    NoModel,
    /// The person is asked first; nothing was sent. After [`Event::Agree`] the shell asks again.
    NeedsConsent {
        /// The place.
        #[serde(flatten)]
        place: Named,
        /// The lists shared with others that go along.
        shared: Vec<SharedList>,
    },
    /// The settings have a problem ([`Event::Models`]): nothing was sent.
    Setup {
        /// It.
        problem: Problem,
    },
    /// It failed.
    Failed(Failure),
    /// [`Event::Stop`].
    Stopped,
    /// The task (or the change to undo) isn't there any more: nothing was sent or written.
    Gone,
}

/// A list shared with others that goes to the model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedList {
    /// Its id.
    pub id: String,
    /// Its name.
    pub name: Sensitive,
}

/// A request as "What was sent" lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// Which text is its ([`sent_key`]).
    pub slot: u32,
    /// When (ms).
    pub at: i64,
    /// To whom.
    pub provider: Provider,
    /// To which address.
    pub base: String,
    /// To which model.
    pub model: String,
}

/// A request under way.
#[derive(Debug, Clone, Copy)]
struct Flight {
    /// Its number on the boundary.
    request: u64,
    /// The shell has it.
    filed: bool,
}

#[derive(Debug, Default)]
struct Flights {
    last: u64,
    open: BTreeMap<u32, Flight>,
}

/// The requests under way, and the turns of what reads and writes this device's rows.
#[derive(Debug, Clone, Default)]
pub struct Ask {
    turns: Rc<Turns>,
    flights: Rc<RefCell<Flights>>,
}

impl Ask {
    /// Notes `call` as under way; none while one with its number still is.
    fn start(&self, call: u32) -> Option<Running> {
        let mut flights = self.flights.borrow_mut();
        if flights.open.contains_key(&call) {
            return None;
        }
        flights.last += 1;
        let request = flights.last;
        flights.open.insert(
            call,
            Flight {
                request,
                filed: false,
            },
        );
        Some(Running {
            flights: Rc::clone(&self.flights),
            call,
            request,
        })
    }

    /// Ends `call` if it's under way; the notification for the shell when it has the request.
    fn stop(&self, call: u32) -> Option<Option<Effect>> {
        let flight = self.flights.borrow_mut().open.remove(&call)?;
        Some(flight.filed.then(|| cancel(flight.request)))
    }

    /// The store is being cleared: every request ends without a word, and what the shell still
    /// has of them is broken off.
    pub(crate) fn forget(&self) -> Vec<Effect> {
        let open = std::mem::take(&mut self.flights.borrow_mut().open);
        open.values()
            .filter(|f| f.filed)
            .map(|f| cancel(f.request))
            .collect()
    }
}

fn cancel(request: u64) -> Effect {
    Effect::Model(ModelOp::Cancel { request })
}

/// One request under way, as its task sees it.
struct Running {
    flights: Rc<RefCell<Flights>>,
    call: u32,
    request: u64,
}

impl Running {
    /// It wasn't stopped, nor the store cleared.
    fn current(&self) -> bool {
        let flights = self.flights.borrow();
        flights
            .open
            .get(&self.call)
            .is_some_and(|f| f.request == self.request)
    }

    /// The shell gets it now.
    fn file(&self) {
        if let Some(f) = self.flights.borrow_mut().open.get_mut(&self.call) {
            f.filed = true;
        }
    }

    /// It's over: what to tell the shell, nothing when it was stopped or cleared before.
    fn end(self, ended: Result<Option<Outcome>, String>) -> Vec<Effect> {
        if !self.current() {
            return Vec::new();
        }
        self.flights.borrow_mut().open.remove(&self.call);
        match ended {
            Ok(None) => Vec::new(),
            Ok(Some(outcome)) => vec![told(self.call, outcome)],
            Err(e) => vec![done(
                Call::Ask {
                    asked: self.call,
                    outcome: None,
                },
                Some(e),
            )],
        }
    }
}

fn done(call: Call, error: Option<String>) -> Effect {
    Effect::Sync(SyncOp::Done { call, error })
}

fn told(call: u32, outcome: Outcome) -> Effect {
    let outcome = Some(outcome);
    done(
        Call::Ask {
            asked: call,
            outcome,
        },
        None,
    )
}

/// This device's rows, in a turn.
struct Rows<'a>(&'a Engine);

impl Rows<'_> {
    async fn read(&self, key: &str) -> Result<Option<String>, String> {
        let row = self.0.storage.get_meta(key).await;
        Ok(row.map_err(|e| e.to_string())?.filter(|v| !v.is_empty()))
    }

    /// The row as `T`; one that can't be read counts as none (no model, no key, no yes).
    async fn get<T: DeserializeOwned + Default>(&self, key: &str) -> Result<T, String> {
        let row = self.read(key).await?;
        Ok(row
            .and_then(|v| serde_json::from_str(&v).ok())
            .unwrap_or_default())
    }

    async fn write(&self, key: &str, value: &str) -> Result<(), String> {
        let written = self.0.storage.set_meta(key, value).await;
        written.map_err(|e| e.to_string())
    }

    async fn set<T: Serialize>(&self, key: &str, value: &T) -> Result<(), String> {
        let json = Sensitive::from(serde_json::to_string(value).map_err(|e| e.to_string())?);
        self.write(key, json.expose()).await
    }

    /// The log's list. One that can't be read is an error, unlike the others: taken for empty,
    /// its texts would stay behind with nothing listing them.
    async fn log(&self) -> Result<Vec<Entry>, String> {
        match self.read(LOG).await? {
            Some(v) => serde_json::from_str(&v).map_err(|_| "What was sent can't be read".into()),
            None => Ok(Vec::new()),
        }
    }

    /// The log's list without what's older than [`KEEP_MS`], whose texts are emptied first: a
    /// text is never without its entry.
    async fn pruned(&self, now: i64) -> Result<Vec<Entry>, String> {
        let log = self.log().await?;
        let (keep, old): (Vec<Entry>, Vec<Entry>) = log
            .into_iter()
            .partition(|e| now.saturating_sub(e.at) < KEEP_MS);
        if !old.is_empty() {
            for entry in &old {
                self.write(&sent_key(entry.slot), "").await?;
            }
            self.set(LOG, &keep).await?;
        }
        Ok(keep)
    }

    /// Empties every text, also those a list that can't be read any more named, then the list.
    /// Slots are taken lowest first and an emptied one stays as an empty row, so past the last
    /// ever used no row is found; [`GAP`] allows for lists written whose text then wasn't.
    async fn clear_sent(&self) -> Result<(), String> {
        let named = self.log().await.unwrap_or_default();
        let mut slots: BTreeSet<u32> = named.iter().map(|e| e.slot).collect();
        let mut missing = 0;
        for slot in 0..=u32::MAX {
            let row = self.0.storage.get_meta(&sent_key(slot)).await;
            if row.map_err(|e| e.to_string())?.is_some() {
                slots.insert(slot);
                missing = 0;
            } else {
                missing += 1;
            }
            if missing == GAP {
                break;
            }
        }
        for slot in slots {
            self.write(&sent_key(slot), "").await?;
        }
        self.write(LOG, "").await
    }

    /// Keeps what a request sends, the list first (see [`Self::pruned`]).
    async fn keep(&self, now: i64, to: &Choice, prompt: &Prompt) -> Result<(), String> {
        let mut log = self.pruned(now).await?;
        let taken: BTreeSet<u32> = log.iter().map(|e| e.slot).collect();
        let slot = (0..=u32::MAX)
            .find(|n| !taken.contains(n))
            .unwrap_or_default();
        log.insert(
            0,
            Entry {
                slot,
                at: now,
                provider: to.provider,
                base: to.base.clone(),
                model: to.model.clone(),
            },
        );
        self.set(LOG, &log).await?;
        self.set(&sent_key(slot), prompt).await
    }

    /// The setup as the settings show it.
    async fn setup(&self, problem: Option<Problem>) -> Result<Call, String> {
        let choice: Option<Choice> = self.get(MODEL).await?;
        let place = choice
            .as_ref()
            .and_then(|c| Place::read(c.provider, &c.base));
        let key = match place {
            Some(place) => self.key(&place).await?.is_some(),
            None => false,
        };
        Ok(Call::AskSetup {
            choice,
            key,
            problem,
        })
    }

    /// The key typed for exactly `place`.
    async fn key(&self, place: &Place) -> Result<Option<Sensitive>, String> {
        let mut keys: BTreeMap<String, Sensitive> = self.get(KEYS).await?;
        Ok(keys.remove(&place.key()))
    }
}

/// `input` as the key for `place`, whose kept one is `kept`.
fn key_for(
    place: &Place,
    input: KeyInput,
    kept: Option<Sensitive>,
) -> Result<Option<Sensitive>, Problem> {
    let key = match input {
        KeyInput::Kept => kept,
        KeyInput::None => None,
        // The field left empty isn't a key: the one kept stays, as on the web.
        KeyInput::Typed { value } if value.expose().trim().is_empty() => kept,
        KeyInput::Typed { value } => Some(Sensitive::from(value.expose().trim())),
    };
    match key {
        Some(key) if request::sendable(key.expose()) => Ok(Some(key)),
        None if !place.provider.needs_key() => Ok(None),
        _ => Err(Problem::Key),
    }
}

/// Handles an [`Event`] on the engine's store.
pub fn update(
    ask: &Ask,
    screens: &Screens,
    adds: &Adds,
    sharing: &sharing::State,
    host: &mut sync::Host,
    event: Event,
    fx: &mut Effects<'_>,
) {
    match event {
        Event::Stop { call, .. } => {
            if let Some(cancel) = ask.stop(call) {
                if let Some(cancel) = cancel {
                    fx.tell(cancel);
                }
                fx.tell(told(call, Outcome::Stopped));
            }
        }
        Event::Steps { now, call, task } => {
            let Some(running) = ask.start(call) else {
                return;
            };
            let asked = screens
                .cx()
                .and_then(|cx| steps::ask(screens.view(), cx, &task));
            let (ask, bridge) = (ask.clone(), host.bridge());
            host.run_task(now, fx, move |engine| async move {
                let ended = match asked {
                    Some(asked) => suggest(&ask, engine, &bridge, &running, now, asked).await,
                    None => Ok(Some(Outcome::Gone)),
                };
                running.end(ended)
            });
        }
        Event::Question {
            now,
            call,
            question,
            earlier,
        } => {
            let Some(running) = ask.start(call) else {
                return;
            };
            let cx = screens.cx_at(now);
            let asked = question::ask(screens.view(), &cx, question.expose().trim(), earlier);
            let (ask, bridge) = (ask.clone(), host.bridge());
            host.run_task(now, fx, move |engine| async move {
                let ended = answer(&ask, engine, &bridge, &running, now, asked).await;
                running.end(ended)
            });
        }
        Event::Make { now, call, tasks } => {
            let batch = add::batch(adds, screens, now, &tasks);
            host.run_task(now, fx, move |engine| async move {
                match now_shared(engine.as_deref(), &tasks).await {
                    Ok(lists) if lists.is_empty() => {}
                    Ok(lists) => return vec![told(call, Outcome::NowShared { lists })],
                    Err(e) => {
                        let outcome = None;
                        return vec![done(
                            Call::Ask {
                                asked: call,
                                outcome,
                            },
                            Some(e),
                        )];
                    }
                }
                let (ids, error) = batch.write(engine).await;
                match error {
                    Some(e) if ids.is_empty() => vec![done(
                        Call::Ask {
                            asked: call,
                            outcome: None,
                        },
                        Some(e),
                    )],
                    _ => vec![
                        told(call, Outcome::Made { ids }),
                        Effect::Sync(SyncOp::PushSoon),
                    ],
                }
            });
        }
        Event::Models {
            now,
            call,
            provider,
            base,
            key,
        } => {
            let Some(running) = ask.start(call) else {
                return;
            };
            let (ask, bridge) = (ask.clone(), host.bridge());
            host.run_task(now, fx, move |engine| async move {
                let place = Place::read(provider, &base);
                let ended = models(&ask, engine, &bridge, &running, place, key).await;
                running.end(ended)
            });
        }
        Event::Change { now, call, .. }
        | Event::LastChange { now, call }
        | Event::UndoChange { now, call, .. } => {
            let lists = Lists::of(screens.view(), &screens.cx_at(now));
            let (kept, bridge) = (sharing.kept_members(), host.bridge());
            let ask = ask.clone();
            host.run_task(now, fx, move |engine| async move {
                let mut wrote = Vec::new();
                let people = People(&kept, &bridge);
                let ended = changing(&ask, engine, event, lists, &people, &mut wrote).await;
                let written = matches!(ended, Ok(Outcome::Changed { .. } | Outcome::Undone { .. }));
                let mut told = vec![match ended {
                    Ok(outcome) => told(call, outcome),
                    Err(e) => done(
                        Call::Ask {
                            asked: call,
                            outcome: None,
                        },
                        Some(e),
                    ),
                }];
                if written {
                    told.push(Effect::Sync(SyncOp::PushSoon));
                }
                told
            });
        }
        event => {
            let now = event.now();
            let ask = ask.clone();
            host.run_task(now, fx, move |engine| async move {
                let failed = event.failed();
                let ran = match engine {
                    Some(engine) => {
                        let turn = ask.turns.turn();
                        turn.wait().await;
                        rows(&Rows(&engine), event).await
                    }
                    None => Err(not_open()),
                };
                vec![match ran {
                    Ok(call) => done(call, None),
                    Err(e) => done(failed, Some(e)),
                }]
            });
        }
    }
}

fn not_open() -> String {
    "the engine isn't open".to_owned()
}

impl Event {
    fn now(&self) -> i64 {
        match self {
            Self::Open { now }
            | Self::Choose { now, .. }
            | Self::Remove { now }
            | Self::Models { now, .. }
            | Self::Agree { now, .. }
            | Self::Sent { now }
            | Self::SentRequest { now, .. }
            | Self::ClearSent { now }
            | Self::Stop { now, .. }
            | Self::Steps { now, .. }
            | Self::Question { now, .. }
            | Self::Make { now, .. }
            | Self::Change { now, .. }
            | Self::LastChange { now, .. }
            | Self::UndoChange { now, .. } => *now,
        }
    }

    /// What it ends in when the store failed.
    fn failed(&self) -> Call {
        match self {
            Self::Sent { .. } | Self::ClearSent { .. } => Call::AskSent {
                entries: Vec::new(),
            },
            Self::SentRequest { slot, at, .. } => Call::AskRequest {
                slot: *slot,
                at: *at,
                prompt: None,
            },
            Self::Models { call, .. }
            | Self::Stop { call, .. }
            | Self::Steps { call, .. }
            | Self::Question { call, .. }
            | Self::Make { call, .. }
            | Self::Change { call, .. }
            | Self::LastChange { call, .. }
            | Self::UndoChange { call, .. } => Call::Ask {
                asked: *call,
                outcome: None,
            },
            Self::Open { .. } | Self::Choose { .. } | Self::Remove { .. } | Self::Agree { .. } => {
                Call::AskSetup {
                    choice: None,
                    key: false,
                    problem: None,
                }
            }
        }
    }
}

/// The events that only read and write this device's rows, in their turn.
async fn rows(rows: &Rows<'_>, event: Event) -> Result<Call, String> {
    match event {
        Event::Choose { choice, key, .. } => {
            let problem = choose(rows, choice, key).await?;
            rows.setup(problem).await
        }
        Event::Remove { .. } => {
            // The keys first: a failure halfway leaves a model without one, not the other way round.
            rows.write(KEYS, "").await?;
            rows.write(CONSENT, "").await?;
            rows.write(MODEL, "").await?;
            rows.setup(None).await
        }
        Event::Agree {
            now,
            provider,
            base,
            shared,
        } => {
            let Some(place) = Place::read(provider, &base) else {
                return rows.setup(Some(Problem::Address)).await;
            };
            let mut given: BTreeMap<String, Consent> = rows.get(CONSENT).await?;
            let consent = given.entry(place.key()).or_default();
            consent.at = now;
            consent.shared.extend(shared);
            rows.set(CONSENT, &given).await?;
            rows.setup(None).await
        }
        Event::Sent { now } => {
            let mut entries = Vec::new();
            for entry in rows.pruned(now).await? {
                // Without its text it was never sent ([`send`] stops when that can't be kept).
                if rows.read(&sent_key(entry.slot)).await?.is_some() {
                    entries.push(entry);
                }
            }
            Ok(Call::AskSent { entries })
        }
        Event::SentRequest { now, slot, at } => {
            let log = rows.pruned(now).await?;
            let prompt = if log.iter().any(|e| e.slot == slot && e.at == at) {
                rows.get(&sent_key(slot)).await?
            } else {
                None
            };
            Ok(Call::AskRequest { slot, at, prompt })
        }
        Event::ClearSent { .. } => {
            rows.clear_sent().await?;
            Ok(Call::AskSent {
                entries: Vec::new(),
            })
        }
        Event::Open { now } => {
            // A log that can't be read stops every request; the settings show the model all the same.
            let _ = rows.pruned(now).await;
            let _ = changes::prune(rows, now).await;
            rows.setup(None).await
        }
        // They have a task of their own ([`update`]).
        Event::Models { .. }
        | Event::Stop { .. }
        | Event::Steps { .. }
        | Event::Question { .. }
        | Event::Make { .. }
        | Event::Change { .. }
        | Event::LastChange { .. }
        | Event::UndoChange { .. } => Ok(event.failed()),
    }
}

/// [`Event::Change`], [`Event::LastChange`] and [`Event::UndoChange`], in their turn: the undo
/// record is one row, read and written with the tasks it's about.
async fn changing(
    ask: &Ask,
    engine: Option<Rc<Engine>>,
    event: Event,
    mut lists: Lists,
    people: &People<'_>,
    wrote: &mut Vec<String>,
) -> Result<Outcome, String> {
    let engine = engine.ok_or_else(not_open)?;
    // (An unticked field is never written, were it handed in.)
    let event = match event {
        Event::Change { now, call, tasks } => Event::Change {
            now,
            call,
            tasks: changes::ticked(tasks),
        },
        Event::UndoChange {
            now,
            call,
            at,
            tasks,
        } => Event::UndoChange {
            now,
            call,
            at,
            tasks: changes::ticked(tasks),
        },
        event => event,
    };
    // (Before the turn: it can ask the server, and nothing waits for that.)
    let members = match &event {
        Event::Change { tasks, .. } => changes::members(&engine, people, tasks).await?,
        _ => BTreeMap::new(),
    };
    let turn = ask.turns.turn();
    turn.wait().await;
    let rows = Rows(&engine);
    lists.mark(&engine.spaces().await.map_err(|e| e.to_string())?);
    match event {
        Event::Change { now, tasks, .. } => {
            changes::change(&rows, now, tasks, &lists, &members, wrote).await
        }
        Event::UndoChange { now, at, tasks, .. } => {
            changes::undo(&rows, now, at, tasks, &lists, people, wrote).await
        }
        event => changes::last(&rows, event.now(), &lists).await,
    }
}

/// Saves the model picked, unless it has a problem.
async fn choose(rows: &Rows<'_>, choice: Choice, key: KeyInput) -> Result<Option<Problem>, String> {
    let Some(place) = Place::read(choice.provider, &choice.base) else {
        return Ok(Some(Problem::Address));
    };
    let model = choice.model.trim();
    if model.is_empty() {
        return Ok(Some(Problem::Model));
    }
    let mut keys: BTreeMap<String, Sensitive> = rows.get(KEYS).await?;
    let kept = keys.remove(&place.key());
    match key_for(&place, key, kept) {
        Ok(Some(key)) => {
            keys.insert(place.key(), key);
        }
        Ok(None) => {}
        Err(problem) => return Ok(Some(problem)),
    }
    rows.set(KEYS, &keys).await?;
    let choice = Choice {
        provider: place.provider,
        base: place.base,
        model: model.to_owned(),
    };
    rows.set(MODEL, &choice).await?;
    Ok(None)
}

/// Suggest steps, from the check to the steps read.
async fn suggest(
    ask: &Ask,
    engine: Option<Rc<Engine>>,
    bridge: &Rc<Bridge>,
    running: &Running,
    now: i64,
    asked: steps::Asked,
) -> Result<Option<Outcome>, String> {
    let engine = engine.ok_or_else(not_open)?;
    let sent = send(
        ask,
        engine,
        bridge,
        running,
        now,
        &asked.prompt,
        &asked.lists,
        &steps::schema(),
    )
    .await?;
    Ok(match sent {
        Sent::Answer(answer) => {
            let steps = steps::read(&answer, &asked.has);
            Some(if steps.is_empty() {
                Outcome::Failed(Failure::new(FailureKind::Answer))
            } else {
                Outcome::Steps { steps }
            })
        }
        Sent::Ended(outcome) => Some(outcome),
        Sent::Over => None,
    })
}

/// A question, from the check to the answer read.
async fn answer(
    ask: &Ask,
    engine: Option<Rc<Engine>>,
    bridge: &Rc<Bridge>,
    running: &Running,
    now: i64,
    mut asked: question::Asked,
) -> Result<Option<Outcome>, String> {
    let engine = engine.ok_or_else(not_open)?;
    // (As `reply`: not held while the model answers.)
    let open = Rc::downgrade(&engine);
    let sent = send(
        ask,
        engine,
        bridge,
        running,
        now,
        &asked.prompt,
        &asked.lists,
        &question::schema(),
    )
    .await?;
    Ok(match sent {
        Sent::Answer(answer) => {
            let engine = open.upgrade().ok_or_else(not_open)?;
            let spaces = engine.spaces().await.map_err(|e| e.to_string())?;
            asked.refs.mark(|list| is_shared(&spaces, list));
            asked.known.mark(&spaces);
            let proposed = question::proposed(&answer, &asked.refs);
            let change = changes::proposed(&engine, proposed, &asked.known).await?;
            Some(
                question::read(&answer, &asked.refs, change)
                    .unwrap_or_else(|| Outcome::Failed(Failure::new(FailureKind::Answer))),
            )
        }
        Sent::Ended(outcome) => Some(outcome),
        Sent::Over => None,
    })
}

/// The lists of `tasks` that others see by now, though it wasn't said with the task.
async fn now_shared(engine: Option<&Engine>, tasks: &[MadeTask]) -> Result<Vec<String>, String> {
    let spaces = engine.ok_or_else(not_open)?.spaces().await;
    let spaces = spaces.map_err(|e| e.to_string())?;
    let lists: BTreeSet<&str> = tasks
        .iter()
        .filter_map(|t| t.list.as_ref())
        .filter(|l| !l.shared && is_shared(&spaces, &l.id))
        .map(|l| l.id.as_str())
        .collect();
    Ok(lists.into_iter().map(str::to_owned).collect())
}

/// How [`send`] ended.
enum Sent {
    /// The model's answer, in the schema asked for or not.
    Answer(Value),
    /// Without one.
    Ended(Outcome),
    /// Stopped, or the store closed: nobody waits for it.
    Over,
}

/// Whether others see what's in `list`, as the stored spaces say. The person's own agent counts as
/// one (the count doesn't tell): asked once more than on the web, never once less.
fn is_shared(spaces: &[SpaceInfo], list: &str) -> bool {
    spaces
        .iter()
        .any(|s| s.id == list && (s.members >= 2 || s.role != SpaceRole::Owner))
}

/// Sends `prompt`, which has something of `lists` in it, to the model picked: the only way a
/// request with content goes out (the module's rules).
#[expect(
    clippy::too_many_arguments,
    reason = "the one guarded way out: everything it checks is handed in"
)]
async fn send(
    ask: &Ask,
    engine: Rc<Engine>,
    bridge: &Rc<Bridge>,
    running: &Running,
    now: i64,
    prompt: &Prompt,
    lists: &[(String, String)],
    schema: &Value,
) -> Result<Sent, String> {
    let turn = ask.turns.turn();
    turn.wait().await;
    let rows = Rows(&engine);
    let Some(choice) = rows.get::<Option<Choice>>(MODEL).await? else {
        return Ok(Sent::Ended(Outcome::NoModel));
    };
    let Some(place) = Place::read(choice.provider, &choice.base) else {
        return Ok(Sent::Ended(Outcome::NoModel));
    };
    let kept = rows.key(&place).await?;
    let Ok(key) = key_for(&place, KeyInput::Kept, kept) else {
        return Ok(Sent::Ended(Outcome::Failed(Failure::new(FailureKind::Key))));
    };
    let spaces = engine.spaces().await.map_err(|e| e.to_string())?;
    let shared: Vec<&(String, String)> = lists
        .iter()
        .filter(|(id, _)| is_shared(&spaces, id))
        .collect();
    let given: BTreeMap<String, Consent> = rows.get(CONSENT).await?;
    if needs_consent(
        given.get(&place.key()),
        shared.iter().map(|(id, _)| id.as_str()),
    ) {
        return Ok(Sent::Ended(Outcome::NeedsConsent {
            place: place.named(),
            shared: shared
                .into_iter()
                .map(|(id, name)| SharedList {
                    id: id.clone(),
                    name: name.as_str().into(),
                })
                .collect(),
        }));
    }
    if !running.current() {
        return Ok(Sent::Over);
    }
    rows.keep(now, &choice, prompt).await?;
    let body = request::body(place.provider, &choice.model, prompt, schema);
    let op = request::chat(running.request, &place, key.as_ref(), &body);
    drop(turn);
    Ok(match reply(engine, bridge, running, op).await {
        None => Sent::Over,
        Some(Err(failure)) => Sent::Ended(Outcome::Failed(failure)),
        Some(Ok((status, body))) => match request::read_answer(place.provider, status, &body) {
            Ok(answer) => Sent::Answer(answer),
            Err(failure) => Sent::Ended(Outcome::Failed(failure)),
        },
    })
}

/// Asks a place for its models.
async fn models(
    ask: &Ask,
    engine: Option<Rc<Engine>>,
    bridge: &Rc<Bridge>,
    running: &Running,
    place: Option<Place>,
    key: KeyInput,
) -> Result<Option<Outcome>, String> {
    let engine = engine.ok_or_else(not_open)?;
    let setup = |problem| Ok(Some(Outcome::Setup { problem }));
    let Some(place) = place else {
        return setup(Problem::Address);
    };
    let turn = ask.turns.turn();
    turn.wait().await;
    let kept = Rows(&engine).key(&place).await?;
    drop(turn);
    let key = match key_for(&place, key, kept) {
        Ok(key) => key,
        Err(problem) => return setup(problem),
    };
    let op = request::models(running.request, &place, key.as_ref());
    Ok(reply(engine, bridge, running, op).await.map(|reply| {
        match reply.and_then(|(status, body)| request::read_models(status, &body)) {
            Ok(models) => Outcome::Models { models },
            Err(failure) => Outcome::Failed(failure),
        }
    }))
}

/// Hands `op` to the shell and waits: the status and the body, or that no answer came. None when
/// it was stopped or the store closed, before (then it's not sent) or after. The engine isn't held
/// meanwhile: a model can take minutes, and Start syncing waits until nobody holds it.
async fn reply(
    engine: Rc<Engine>,
    bridge: &Rc<Bridge>,
    running: &Running,
    op: ModelOp,
) -> Option<Result<(u16, Vec<u8>), Failure>> {
    let engine = {
        let held = engine;
        Rc::downgrade(&held)
    };
    let over = || engine.upgrade().is_none_or(|e| e.storage.is_closed()) || !running.current();
    if over() {
        return None;
    }
    // Nothing runs between the check and the request: it's filed as this is polled first.
    running.file();
    let answer = bridge.ask(Effect::Model(op), Expects::Response).await;
    if over() {
        return None;
    }
    Some(match answer {
        Answer::Response { status, body } => Ok((status, body)),
        _ => Err(Failure::new(FailureKind::Unreachable)),
    })
}
