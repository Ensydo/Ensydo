//! The sync engine in the core (`crates/docs/core-pattern.md`, "Hosting the sync engine",
//! option (b)): R4's [`SyncEngine`] as it is, its storage, server and shell implemented as
//! requests ([`host`]), its futures polled by the core's [`Executor`] whenever an event or an
//! answer comes in.
//!
//! Unlike the other features, its waiting states are futures: [`Waiting`] says which task waits
//! for which answer, not what the task does next. The inputs still make the whole trace (the
//! time comes with each event and answer, the randomness from the core's [`Secrets`]), so a
//! trace replays exactly.
//!
//! Open, sync (pull, receive, push) and write, with file storage ([`host::HostFiles`]; the flows
//! that use it are [`crate::features::files`]). Not here yet: unlocking later than at open.

pub mod host;
pub mod random;
#[cfg(feature = "screens")]
pub(crate) mod turns;

use std::cell::RefCell;
use std::rc::{Rc, Weak};

use ensydo_kernel::js::stringify;
use ensydo_kernel::merge::{Obj, set_fields};
use ensydo_kernel::repo::gone::{changes_here, id_here};
#[cfg(feature = "screens")]
use ensydo_kernel::repo::marks::register_device;
use ensydo_kernel::repo::typed_edits;
use ensydo_kernel::sodium::Key;
use ensydo_kernel::sync::engine::{EngineError, Options, RecordRef, Save, SyncEngine};
use ensydo_kernel::sync::gate::Gate;
use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_types::payload::{PAYLOAD_SCHEMA, parse_payload};
use ensydo_types::protocol::SpaceRole;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use zeroize::Zeroizing;

use self::host::{Bridge, Expects, HostShell, HostStorage, HostTransport, Out, Ticket};
use self::random::Stream;
use crate::boundary::{Answer, Effect, SyncOp};
use crate::exec::{Executor, TaskId};
#[cfg(feature = "screens")]
use crate::feature::DEVICE_KIND;
use crate::feature::{Effects, WrongAnswer};

/// The engine as the core runs it.
pub type Engine = SyncEngine<HostStorage, HostTransport, HostShell>;

/// What the shell asks of the engine. Each carries the time (ms), the engine's `wall()` until
/// the next event or answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// `SyncEngine.create`, with the core's [`Secrets`]: once per core.
    Open {
        /// The time.
        now: i64,
        /// The user, and the id of their personal space.
        user_id: String,
        /// Whether the engine asks [`SyncOp::BeforeMerge`] before it merges what a pull
        /// brought (TS's `beforeMerge` option). Off: it merges at once.
        #[serde(default)]
        before_merge: bool,
    },
    /// `sync`: pull, then push until nothing is left.
    Sync {
        /// The time.
        now: i64,
    },
    /// `write`: sets fields of a record (a new task when it isn't stored). `null` sets a field to
    /// `null` (un-completing a task, restoring it from the trash), as TS does; nothing removes
    /// one (TS's `undefined`, only right for a field never set elsewhere).
    /// A write whose payload wouldn't parse (`parsePayload`: a new task needs its `title` and
    /// `order`) fails and changes nothing: other devices couldn't open it.
    /// A record without a `keyId` takes its list's current key, else the one it's stored under
    /// (the web's `keyIdFor` and `updateFieldsMany`), so a shell never picks keys.
    Write {
        /// The time.
        now: i64,
        /// The record.
        record: RecordRef,
        /// The fields to set.
        fields: Obj,
    },
    /// `write` of a description, typed over the text `was`: what came into it since stays
    /// ([`SyncEngine::typed_over`]). It ends as a [`Call::Write`].
    WriteText {
        /// The time.
        now: i64,
        /// The record.
        record: RecordRef,
        /// The field it's in.
        field: String,
        /// The whole text as typed.
        text: String,
        /// The whole text it was typed over, as the screen had it.
        was: String,
    },
}

/// Which call a [`SyncOp::Done`] is for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "call",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Call {
    /// [`Event::Open`]
    Open,
    /// [`Event::Sync`]
    Sync,
    /// [`Event::Write`]
    Write {
        /// The record's id.
        id: String,
    },
    /// [`crate::features::add::Event::Add`] (`screens` feature).
    #[cfg(feature = "screens")]
    Add {
        /// The new task's id; none when nothing was added.
        id: Option<String>,
    },
    /// [`crate::features::batch::Event`] (`screens` feature).
    #[cfg(feature = "screens")]
    Batch {
        /// The records it wrote, also when it failed after some; a purge's (`history`) also what it named.
        ids: Vec<String>,
        /// The toast and its Undo, when it wrote (none for an Undo itself).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        undo: Option<crate::features::batch::Undoable>,
        /// An Undo's end: the number it was sent with, so the shell knows its own reply.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        undid: Option<u64>,
    },
    /// An edit, a delete or its Undo of a comment ([`crate::features::comments::Event`]) that
    /// failed: nothing was written. One that didn't fail ends as a [`Call::Batch`] (`screens`
    /// feature).
    #[cfg(feature = "screens")]
    Comment {
        /// The comment, as it was asked for.
        id: String,
        /// What was asked.
        change: crate::features::comments::Change,
    },
    /// [`crate::features::routine::Event::Checkin`] (`screens` feature).
    #[cfg(feature = "screens")]
    Checkin {
        /// The habit's id.
        id: String,
        /// The day.
        date: String,
        /// How it ended; none when it failed. `Nothing` with the [`SyncOp::Done`]'s error
        /// `not_known`: it can't be saved right now (whose list the routine is in isn't known
        /// yet), to try again shortly. Every routine write refused for that has that error.
        outcome: Option<crate::features::routine::Outcome>,
        /// The records it wrote (the user's habitLog): the screens read them again.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        written: Vec<String>,
    },
    /// [`crate::features::lists::Event`] (`screens` feature).
    #[cfg(feature = "screens")]
    Lists {
        /// The list [`crate::features::lists::Event::Create`] or `Duplicate` made, when it made one.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        made: Option<String>,
        /// The section [`crate::features::lists::Event::AddSection`] made, when it made one: the
        /// shell opens it for renaming.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        added: Option<String>,
        /// What it made is an area ([`crate::features::lists::Event::CreateArea`]): the shell
        /// shows it where areas show rather than opening it as a list.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        made_area: bool,
        /// What it names is the Inbox ([`crate::features::lists::Event::EnsureInbox`], made now
        /// or there already): the shell takes it as the Inbox rather than opening it.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        made_inbox: bool,
        /// `made` is a saved filter's id (the shell opens it).
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        made_filter: bool,
        /// The file [`crate::features::lists::Event::Export`] made, for the shell to save; none
        /// when it failed.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        exported: Option<crate::features::lists::Exported>,
        /// What [`crate::features::lists::Event::Export`] was asked for, on its every end (also
        /// when it failed: the shell says so); none for any other lists event.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        export: Option<crate::features::lists::ExportKind>,
        /// The list a [`crate::features::lists::Event::MoveToArea`] with `stop` was to stop
        /// sharing, on its every end: when it failed (its people couldn't be removed, offline),
        /// the shell says so and offers the list's Share sheet to remove them there.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        unshare: Option<String>,
        /// It was a [`crate::features::lists::Event::MoveListLayouts`], on its every end: the
        /// shell notes the move done only when it ended without an error.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        moved_view_types: bool,
        /// The records it wrote, also when it failed after some; a purge's (`history`) also what it named.
        ids: Vec<String>,
        /// An Archive's or Delete's toast and the number its Undo sends back.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        undo: Option<crate::features::lists::Undoable>,
        /// An Undo's end: the number it was sent with, so the shell knows its own reply.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        undid: Option<u64>,
    },
    /// [`crate::features::reminder::Event`] (`screens` feature).
    #[cfg(feature = "screens")]
    Reminder {
        /// The records it wrote, also when it failed after some; a purge's (`history`) also what it named.
        ids: Vec<String>,
    },
    /// [`crate::features::reminder::Event::Upload`] (`screens` feature): the server was told the
    /// reminders' schedule.
    #[cfg(feature = "screens")]
    RemindersUploaded {
        /// It was sent (no: the same as the last one sent, so not again).
        sent: bool,
    },
    /// [`crate::features::feedback::Event`] (`screens` feature): how sending feedback ended.
    #[cfg(feature = "screens")]
    Feedback {
        /// Sent, kept, later or refused.
        outcome: crate::features::feedback::Outcome,
    },
    /// [`crate::features::feedback::Event`] (`screens` feature): the feedback sent from this
    /// device, with the team's replies.
    #[cfg(feature = "screens")]
    FeedbackThreads {
        /// The threads, newest first.
        threads: Vec<crate::features::feedback::threads::Thread>,
        /// Those with a reply not seen yet.
        unread: Vec<String>,
    },
    /// [`crate::features::report::Event`] (`screens` feature): a crash's report, and whether it
    /// went (none: only built, or local mode).
    #[cfg(feature = "screens")]
    Report {
        /// The report, exactly as it's sent.
        report: Value,
        /// It went (sent or refused for good: done); false: not now (offline).
        sent: Option<bool>,
    },
    /// [`crate::features::usage::Event`] (`screens` feature): the anonymous usage statistics.
    #[cfg(feature = "screens")]
    Usage {
        /// Ask now whether to share them (once a start, when it's due).
        ask: bool,
        /// What this device chose; none: not asked yet.
        choice: Option<bool>,
    },
    /// [`crate::features::plan::Event`] (`screens` feature): paid sync's plan as the app shows it.
    #[cfg(feature = "screens")]
    Plan {
        /// The banners and Settings › Plan.
        view: Box<crate::features::plan::PlanView>,
    },
    /// [`crate::features::guide::Event`] (`screens` feature): the guide for someone new.
    #[cfg(feature = "screens")]
    Guide {
        /// Where it stands now; none: it isn't running here.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        state: Option<crate::features::guide::State>,
        /// It just ended, and how.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ended: Option<crate::features::guide::Ended>,
    },
    /// [`crate::features::tips::Event`] (`screens` feature): the one-time tips.
    #[cfg(feature = "screens")]
    Tips {
        /// The tips due now, in the order they're tried.
        due: Vec<String>,
        /// A bubble may show now.
        allowed: bool,
        /// The tip a [`crate::features::tips::Event::Explain`] may show now.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        explain: Option<String>,
    },
    /// [`crate::features::ask::Event`] (`screens` feature): Ask's model as it's set up now.
    #[cfg(feature = "screens")]
    AskSetup {
        /// The model picked; none: Ask is off.
        choice: Option<crate::features::ask::place::Choice>,
        /// A key is kept for its place (never the key itself).
        key: bool,
        /// Why a [`crate::features::ask::Event::Choose`] or `Agree` saved nothing.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        problem: Option<crate::features::ask::Problem>,
    },
    /// [`crate::features::ask::Event`] (`screens` feature): how a request to the model ended.
    #[cfg(feature = "screens")]
    Ask {
        /// The `call` it was asked with.
        asked: u32,
        /// How; none when the store failed (the [`SyncOp::Done`]'s error): nothing was sent.
        outcome: Option<crate::features::ask::Outcome>,
    },
    /// [`crate::features::ask::Event::Sent`] and `ClearSent` (`screens` feature).
    #[cfg(feature = "screens")]
    AskSent {
        /// "What was sent", newest first.
        entries: Vec<crate::features::ask::Entry>,
    },
    /// [`crate::features::ask::Event::SentRequest`] (`screens` feature).
    #[cfg(feature = "screens")]
    AskRequest {
        /// The entry's slot.
        slot: u32,
        /// Its time (ms).
        at: i64,
        /// What was sent; none when it's gone.
        prompt: Option<crate::features::ask::request::Prompt>,
    },
    /// [`crate::features::routine::Event::Set`] (`screens` feature).
    #[cfg(feature = "screens")]
    RoutineSet {
        /// The habit's id.
        id: String,
        /// What changed.
        set: crate::features::routine::Set,
        /// The habit's name, for the toast.
        name: String,
        /// The toast's Undo, sent back as [`crate::features::routine::Event::Set`]; none: no toast.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        undo: Option<crate::features::routine::Set>,
        /// The record it wrote: the screens read it again.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        written: Vec<String>,
    },
    /// [`crate::features::routine::Event::Category`] (`screens` feature).
    #[cfg(feature = "screens")]
    RoutineCategory {
        /// What it did.
        act: crate::features::routine::CategoryAct,
        /// The category's id (a new one's once it's written: the shell opens its name field);
        /// none when an Add failed.
        id: Option<String>,
        /// The toast's Undo ("Category deleted"), sent back as
        /// [`crate::features::routine::Event::Category`]; none: no toast.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        undo: Option<crate::features::routine::CategoryAct>,
        /// The record it wrote: the screens read it again.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        written: Vec<String>,
    },
    /// [`crate::features::routine::Event::Join`] (`screens` feature).
    #[cfg(feature = "screens")]
    RoutineJoined {
        /// The habit's id.
        id: String,
        /// Joined (else left).
        join: bool,
        /// The record it wrote: the screens read it again.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        written: Vec<String>,
    },
    /// [`crate::features::routine::Event::Move`] (`screens` feature).
    #[cfg(feature = "screens")]
    RoutineMoved {
        /// The habit's id before the move.
        id: String,
        /// Its id now (a move makes a new habit; a mode's change keeps it); none when it failed.
        moved: Option<String>,
        /// The habit's name, for the toast.
        name: String,
        /// The list it went to; none: Only me.
        list: Option<String>,
        /// That list's name, for the toast ("" when untitled; none for Only me).
        list_name: Option<String>,
        /// It moved: the toast "moved to {list}" (or, out of a list, "only yours again"). A
        /// change of only the mode shows none.
        toast: bool,
        /// The records it wrote or removed: the screens read them again.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        written: Vec<String>,
    },
    /// [`crate::features::routine::Event::Share`] (`screens` feature): what Share did, the local
    /// writes first (they stand when the server can't be reached), then each person's
    /// invitation or change.
    #[cfg(feature = "screens")]
    RoutineShared {
        /// The habit's id before the share.
        id: String,
        /// Its id now (a move makes a new habit; otherwise it keeps it); none when it was
        /// refused or its local writes failed.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        moved: Option<String>,
        /// The habit's name, for the toast.
        name: String,
        /// What was carried out ([`crate::screens::routine_share::SharePlan`]; `widen`: added to
        /// all of the list instead).
        plan: Box<crate::screens::routine_share::SharePlan>,
        /// The people were added to all of `list` (the sheet's "Add … to all of {list}").
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        widen: bool,
        /// The list it's in now (a new one Share made for it, too); none: Only me.
        list: Option<String>,
        /// That list's name ("" when untitled; none for Only me).
        list_name: Option<String>,
        /// Each person taken out or given another role in its own list, in order; the first that
        /// failed ended the share (then `error` says so and nobody was invited).
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        changes: Vec<crate::features::routine::PeopleChange>,
        /// Each person invited, in the order picked, and how it went: `invited`,
        /// `invitedByEmail` (an address without an account), `keyChanged` (the shell asks to
        /// trust the key and sends the sharing feature's `invite` with `trustedFingerprint`),
        /// `noAccount`, `noMail` or `failed` (offline: the routine stays where it went).
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        invites: Vec<crate::features::routine::Invitee>,
        /// What the shell shows of it: its toast and what it asks (`toast`, `asks`).
        #[serde(flatten)]
        end: Box<crate::features::routine::ShareEnd>,
        /// The records it wrote or removed: the screens read them again.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        written: Vec<String>,
    },
    /// [`crate::features::routine::Event::Answer`] (`screens` feature): one of Share's asks,
    /// answered yes and sent again.
    #[cfg(feature = "screens")]
    RoutineAnswered {
        /// The list they were invited to.
        list: String,
        /// Whom, and how it went (`invited`, `invitedByEmail`, `keyChanged` again, `noMail` or
        /// `failed`).
        invite: crate::features::routine::Invitee,
        /// What the shell shows of it: its toast and what it asks anew (`toast`, `asks`).
        #[serde(flatten)]
        end: Box<crate::features::routine::ShareEnd>,
    },
    /// [`crate::features::routine::Event::Save`] and [`crate::features::routine::Event::File`]
    /// (`screens` feature).
    #[cfg(feature = "screens")]
    RoutineSaved {
        /// The routine's id (a new one's once it's made).
        id: Option<String>,
        /// It was made, not changed.
        created: bool,
        /// The records it wrote: the screens read them again.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        written: Vec<String>,
    },
    /// [`crate::features::routine::Event::Leave`] (`screens` feature): with an error when the
    /// list wasn't left.
    #[cfg(feature = "screens")]
    RoutineLeft {
        /// The habit's id.
        id: String,
        /// Its name, for the toast ("You stopped watching …", "Left …").
        name: String,
        /// The user only watched it.
        watched: bool,
        /// The list was left (none to leave: `false`, with no error).
        left: bool,
    },
    /// [`crate::features::import::Event`] (`screens` feature): what an import made, also when it
    /// stopped after some (the screens read every record again).
    #[cfg(feature = "screens")]
    Import {
        /// The lists it made (not those it added to).
        lists: usize,
        /// The tasks it made.
        tasks: usize,
    },
    /// [`crate::features::import::Event::Keep`]: what it made, and the files the shell now
    /// attaches (the zip is the shell's).
    #[cfg(feature = "screens")]
    Keep(ensydo_kernel::repo::keep::KeepMade),
}

/// What an engine request waits for: the task that asked, the ticket its future picks the
/// answer up under, and the kind of answer it takes. The rest of the flow is the task's future.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Waiting {
    /// The task.
    pub task: TaskId,
    /// Its ticket.
    pub ticket: Ticket,
    /// The answer it takes.
    pub expects: Expects,
}

/// What a core gets from the shell besides its inputs, and keeps out of traces, requests and
/// `Debug`: the seed of its random stream (fresh for each core, never stored: a stored seed
/// re-derives every key made with it) and the master key.
#[derive(Clone)]
pub struct Secrets {
    /// The random stream's seed.
    pub seed: Zeroizing<[u8; 32]>,
    /// The master key; without it the engine opens locked.
    pub master_key: Option<Key>,
}

impl std::fmt::Debug for Secrets {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Secrets(..)")
    }
}

/// The engine, its tasks and the bridge between them: the feature's state. Not in
/// [`crate::Model`], since futures can't be compared or cloned.
#[derive(Default)]
pub struct Host {
    bridge: Rc<Bridge>,
    exec: Executor,
    engine: Rc<RefCell<Option<Rc<Engine>>>>,
    /// Shut while the engine is being opened.
    opened: Gate,
    /// Until [`Event::Open`] takes them.
    secrets: Option<Secrets>,
    opening: bool,
    /// The core's random stream, from the seed in [`Secrets`]: the engine's and the account
    /// flows' (`features::account`), which run before the engine is open.
    random: Option<Rc<RefCell<Stream>>>,
    /// The master key once an account flow unlocked it (signing in, unlocking from the device):
    /// [`Event::Open`] takes a copy when [`Secrets`] brought none. Never in a request or trace.
    master_key: Rc<RefCell<Option<Key>>>,
    /// The edits' queue ([`Host::run_edit`]).
    #[cfg(feature = "screens")]
    edits: turns::Turns,
}

impl std::fmt::Debug for Host {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Host")
            .field("exec", &self.exec)
            .field("open", &self.engine.borrow().is_some())
            .finish_non_exhaustive()
    }
}

impl Host {
    /// A host that opens the engine with `secrets`.
    #[must_use]
    pub fn new(secrets: Option<Secrets>) -> Self {
        let random = secrets
            .as_ref()
            .map(|s| Rc::new(RefCell::new(Stream::new(&s.seed))));
        Self {
            secrets,
            random,
            ..Self::default()
        }
    }

    /// The bridge the host's tasks ask through.
    pub(crate) fn bridge(&self) -> Rc<Bridge> {
        Rc::clone(&self.bridge)
    }

    /// The tasks and comments syncs brought in since the last call ([`Bridge::arrived`]), and
    /// this device's id (the engine's clock's), when the engine is open.
    #[cfg(feature = "screens")]
    pub(crate) fn take_arrived(
        &self,
    ) -> (Vec<ensydo_kernel::sync::shell::Received>, Option<String>) {
        let arrived = std::mem::take(&mut *self.bridge.arrived.borrow_mut());
        if arrived.is_empty() {
            return (arrived, None);
        }
        let here = self.engine.borrow().as_ref().map(|e| e.device());
        (arrived, here)
    }

    /// The core's random stream; `None` for a core made without [`Secrets`].
    pub(crate) fn random(&self) -> Option<Rc<RefCell<Stream>>> {
        self.random.clone()
    }

    /// Where an account flow keeps the master key it unlocked.
    pub(crate) fn master_key(&self) -> Rc<RefCell<Option<Key>>> {
        Rc::clone(&self.master_key)
    }

    /// The engine's slot and the gate shut while it opens: a flow that waits for the gate then
    /// finds the engine there, or `None` (never opened, or closed by signing out).
    pub(crate) fn engine_handle(&self) -> (Gate, Rc<RefCell<Option<Rc<Engine>>>>) {
        (self.opened.clone(), Rc::clone(&self.engine))
    }

    /// Runs a task of another feature on the host's executor (its requests go out as the
    /// engine's do). It doesn't wait for the engine: see [`Self::engine_handle`].
    pub(crate) fn spawn_task(&mut self, task: impl Future<Output = ()> + 'static) {
        self.exec.spawn(Box::pin(task));
    }

    /// Runs a task of another feature that needs the open engine: it waits for the `opened`
    /// gate (an `Open` in progress), then gets the engine, `None` when none is open (never
    /// opened, or the open failed). Unlike [`Self::spawn`] it tells nothing of its own.
    #[cfg(feature = "screens")]
    pub(crate) fn spawn_with_engine<F, Fut>(&mut self, task: F)
    where
        F: FnOnce(Option<Rc<Engine>>) -> Fut + 'static,
        Fut: Future<Output = ()> + 'static,
    {
        let (opened, slot) = (self.opened.clone(), Rc::clone(&self.engine));
        self.exec.spawn(Box::pin(async move {
            opened.wait().await;
            let engine = slot.borrow().clone();
            let history = History::of(engine.as_ref());
            task(engine).await;
            history.store().await;
        }));
    }

    /// Puts this device on the user's list of their devices, so their other devices can tell its
    /// edits from someone else's (`screens::notices`; the web's 'device record' step). Asked for
    /// after every sync that worked; written only when it isn't there yet, and once it is this
    /// engine doesn't look again. A failure is tried again after the next sync.
    #[cfg(feature = "screens")]
    pub(crate) fn list_device(&mut self) {
        let bridge = self.bridge();
        if bridge.device_listed.replace(true) {
            return;
        }
        self.spawn_with_engine(|engine| async move {
            let written = match &engine {
                Some(e) => register_device(e, DEVICE_KIND).await.ok(),
                None => None,
            };
            match written {
                Some(true) => bridge.tell(Effect::Sync(SyncOp::PushSoon)),
                Some(false) => {}
                None => bridge.device_listed.set(false),
            }
        });
    }

    /// Runs the tasks as far as they go and hands their requests to the shell.
    pub(crate) fn run_tasks(&mut self, fx: &mut Effects<'_>) {
        self.run(fx);
    }

    /// The time the next answer brings (`Core::resolve_at`).
    pub fn set_now(&self, now: i64) {
        self.bridge.set_now(now);
    }

    /// The language of the groups a shopping list gets on this device.
    #[cfg(feature = "screens")]
    pub(crate) fn set_german(&self, german: bool) {
        if let Some(engine) = self.engine.borrow().as_ref() {
            engine.set_german(german);
        }
    }

    /// Puts what came into these shopping lists without a section under its group
    /// ([`sort_shopping`](ensydo_kernel::repo::shopping::sort_shopping)): from an app that doesn't know
    /// them, from a list moved here. A failure is left to the next sync.
    #[cfg(feature = "screens")]
    pub(crate) fn sort_shopping(&mut self, lists: Vec<String>, fx: &mut Effects<'_>) {
        self.spawn_with_engine(|engine| async move {
            let Some(engine) = engine else { return };
            for list in lists {
                let _ = ensydo_kernel::repo::shopping::sort_shopping(&engine, Some(&list)).await;
            }
        });
        self.run(fx);
    }

    /// The engine's clock: the time of the last event or answer that carried one.
    #[cfg(feature = "screens")]
    pub(crate) fn now(&self) -> i64 {
        self.bridge.now.get()
    }

    /// A task that waits for the engine to be open, runs `call` on it and tells the shell when
    /// it's done.
    fn spawn<F, Fut>(&mut self, which: Call, call: F)
    where
        F: FnOnce(Rc<Engine>) -> Fut + 'static,
        Fut: Future<Output = Result<(), EngineError>> + 'static,
    {
        self.spawn_as(which, |engine| async move { (None, call(engine).await) });
    }

    /// [`Self::spawn`] for a call that may turn out to be another one than it was asked as (a
    /// write of a task that has moved): the shell is told of that one.
    fn spawn_as<F, Fut>(&mut self, which: Call, call: F)
    where
        F: FnOnce(Rc<Engine>) -> Fut + 'static,
        Fut: Future<Output = (Option<Call>, Result<(), EngineError>)> + 'static,
    {
        let (opened, slot, bridge) = (
            self.opened.clone(),
            Rc::clone(&self.engine),
            Rc::clone(&self.bridge),
        );
        self.exec.spawn(Box::pin(async move {
            opened.wait().await;
            let engine = slot.borrow().clone();
            let history = History::of(engine.as_ref());
            let (which, error) = match engine {
                Some(engine) => {
                    let (was, done) = call(engine).await;
                    (was.unwrap_or(which), done.err().map(|e| e.to_string()))
                }
                None => (which, Some("the engine isn't open".to_owned())),
            };
            // A change made here goes out soon, as `add` and `complete` ask (the web's sync
            // trigger after a write).
            if error.is_none() && matches!(which, Call::Write { .. }) {
                bridge.tell(Effect::Sync(SyncOp::PushSoon));
            }
            bridge.tell(Effect::Sync(SyncOp::Done { call: which, error }));
            history.store().await;
        }));
    }

    fn open(&mut self, user_id: String, before_merge: bool) -> Result<(), String> {
        if self.opening {
            return Err("the engine is open already".to_owned());
        }
        let (Some(secrets), Some(random)) = (self.secrets.take(), self.random.clone()) else {
            return Err("no secrets: Core::with_secrets".to_owned());
        };
        // A key the shell brought is the flows' too (changing the password rewraps it).
        if let Some(key) = &secrets.master_key {
            *self.master_key.borrow_mut() = Some(key.clone());
        }
        let master_key = self.master_key.borrow().clone();
        self.opening = true;
        self.opened.shut();
        let (opened, slot, bridge) = (
            self.opened.clone(),
            Rc::clone(&self.engine),
            Rc::clone(&self.bridge),
        );
        let shell = HostShell {
            bridge: Rc::clone(&bridge),
            random,
            before_merge,
        };
        let opts = Options {
            user_id,
            master_key,
            history_hold_ms: None,
            via: None,
        };
        let storage = HostStorage::new(Rc::clone(&bridge));
        let transport = HostTransport::new(Rc::clone(&bridge));
        self.exec.spawn(Box::pin(async move {
            let created = SyncEngine::create(storage, transport, shell, opts).await;
            let error = match created {
                Ok(engine) => {
                    // What the old Android app hadn't stored, before anything reads the tasks. It
                    // stays kept when it fails, and never keeps the app from opening.
                    if typed_edits::restore(&engine).await.is_err() {
                        let message = "text typed before the update couldn't all be stored".into();
                        bridge.tell(Effect::Sync(SyncOp::Warn { message }));
                    }
                    // Of what was finished as it opened, too: closed again right away, it was gone.
                    let _ = engine.history_written().await;
                    #[cfg(feature = "screens")]
                    engine.set_shopping_words(crate::features::lists::shopping_words());
                    *slot.borrow_mut() = Some(Rc::new(engine));
                    None
                }
                Err(e) => Some(e.to_string()),
            };
            opened.open();
            bridge.tell(Effect::Sync(SyncOp::Done {
                call: Call::Open,
                error,
            }));
        }));
        Ok(())
    }

    /// Runs another feature's flow as a task on the engine (a flow that writes through it, as
    /// adding a task does): it waits for the engine to be open, gets it (`None` when opening
    /// failed or nothing opened it), and the shell is told what it returns. `now` is the
    /// engine's clock until the next event or answer.
    #[cfg_attr(
        not(feature = "screens"),
        expect(
            dead_code,
            reason = "only the screens' features run flows on the engine"
        )
    )]
    pub(crate) fn run_task<F, Fut>(&mut self, now: i64, fx: &mut Effects<'_>, task: F)
    where
        F: FnOnce(Option<Rc<Engine>>) -> Fut + 'static,
        Fut: Future<Output = Vec<Effect>> + 'static,
    {
        self.set_now(now);
        let (opened, slot, bridge) = (
            self.opened.clone(),
            Rc::clone(&self.engine),
            Rc::clone(&self.bridge),
        );
        self.exec.spawn(Box::pin(async move {
            opened.wait().await;
            let engine = slot.borrow().clone();
            let history = History::of(engine.as_ref());
            for effect in task(engine).await {
                bridge.tell(effect);
            }
            history.store().await;
        }));
        self.run(fx);
    }

    /// [`Host::run_task`] for a change worked out from what's stored (a date's time kept, a
    /// checklist's next place, a Delete forever of what's still in the trash): after the one before
    /// it, so each starts from what the last one wrote. Only for changes that never wait for a
    /// server: the next edit would wait too.
    #[cfg(feature = "screens")]
    pub(crate) fn run_edit<F, Fut>(&mut self, now: i64, fx: &mut Effects<'_>, edit: F)
    where
        F: FnOnce(Option<Rc<Engine>>) -> Fut + 'static,
        Fut: Future<Output = Vec<Effect>> + 'static,
    {
        let turn = self.edits.turn();
        self.run_task(now, fx, move |engine| async move {
            turn.wait().await;
            edit(engine).await
        });
    }

    /// Polls what's woken, then hands what the tasks asked for to the shell.
    fn run(&mut self, fx: &mut Effects<'_>) {
        let bridge = Rc::clone(&self.bridge);
        self.exec.run(|task| bridge.task.set(task));
        let out = std::mem::take(&mut *bridge.outbox.borrow_mut());
        for o in out {
            match o {
                Out::Ask {
                    ticket,
                    task,
                    effect,
                    expects,
                } => fx.ask(
                    effect,
                    crate::Waiting::Sync(Waiting {
                        task,
                        ticket,
                        expects,
                    }),
                ),
                Out::Tell(effect) => fx.tell(effect),
            }
        }
        // What a shopping list wrote beside what was asked for: a group made for something new, what
        // a move taught it. After the call's own end, which the shell waits for.
        let beside = self.engine.borrow().as_ref().map(|e| e.take_beside());
        if let Some(ids) = beside.filter(|ids| !ids.is_empty()) {
            fx.tell(Effect::Sync(SyncOp::Received { ids }));
            fx.tell(Effect::Sync(SyncOp::PushSoon));
        }
    }
}

/// Stores the activity history of the edits a call made, after its answer. Until then it's in memory
/// alone, and gone with the app; waiting for the next sync lost all of what was done offline
/// (HAGBfzv4). It doesn't hold the engine while the call runs: one can wait minutes for a model's
/// answer, and leaving the profile goes by who holds it.
pub(crate) struct History(Option<Weak<Engine>>);

impl History {
    /// Of a call on `engine`.
    pub(crate) fn of(engine: Option<&Rc<Engine>>) -> Self {
        Self(engine.map(Rc::downgrade))
    }

    /// The call is done.
    pub(crate) async fn store(self) {
        let engine = self.0.and_then(|e| e.upgrade());
        if let Some(engine) = engine.filter(|e| e.history_waits()) {
            let _ = engine.history_written().await;
        }
    }
}

/// A payload every device can open: what the receiving side's `open_records` parses
/// (`parsePayload`). Its error names no content: field values never reach a message.
fn readable(payload: &Obj, now: i64) -> Result<(), EngineError> {
    let json = Zeroizing::new(stringify(&Value::Object(payload.clone())));
    match parse_payload(&json, now) {
        Ok(_) => Ok(()),
        Err(_) => Err(EngineError::Other(
            "the write's payload isn't valid (parsePayload): other devices couldn't open it"
                .to_owned(),
        )),
    }
}

/// A new task: what `write` starts from for a record that isn't stored.
fn new_task() -> Obj {
    let mut p = Obj::new();
    p.insert("type".into(), "item".into());
    p.insert("schema".into(), PAYLOAD_SCHEMA.into());
    p.insert("fields".into(), Value::Object(Obj::new()));
    p
}

/// Handles an event: starts its call on the engine and runs it as far as it goes.
pub fn update(host: &mut Host, event: Event, fx: &mut Effects<'_>) {
    match event {
        Event::Open {
            now,
            user_id,
            before_merge,
        } => {
            host.set_now(now);
            if let Err(error) = host.open(user_id, before_merge) {
                fx.tell(Effect::Sync(SyncOp::Done {
                    call: Call::Open,
                    error: Some(error),
                }));
            }
        }
        Event::Sync { now } => {
            host.set_now(now);
            let bridge = host.bridge();
            host.spawn(Call::Sync, |e| async move {
                // Nothing pulled yet at this engine's first sync: a new device's first sync (the
                // web's `cursors()` check). Asked at the first sync, not at open: a local profile
                // opens and never syncs (the web's `!local`).
                if !bridge.first_sync_checked.replace(true)
                    && e.cursors().await.is_ok_and(|c| c.is_empty())
                {
                    bridge.first_sync.set(Some(0));
                    bridge.tell(Effect::Sync(SyncOp::FirstSync {
                        on: true,
                        pulled: 0,
                    }));
                }
                let synced = e.sync().await;
                // The first sync is through once one worked, or its pull did and only the push
                // after it failed: all of the account is here (the web's `pulledAll`, fyo3RSDk).
                if let Some(pulled) = bridge.first_sync.get()
                    && (synced.is_ok() || e.pulled_all().await.unwrap_or(false))
                {
                    bridge.first_sync.set(None);
                    bridge.tell(Effect::Sync(SyncOp::FirstSync { on: false, pulled }));
                }
                let full = std::mem::take(&mut *bridge.full.borrow_mut());
                let refused = bridge.refused.take();
                if synced.is_ok() {
                    let code = if !full.is_empty() {
                        Some(left_out(&e, &full).await)
                    } else if refused > 0 {
                        Some("changes_refused")
                    } else {
                        None
                    };
                    if let Some(code) = code {
                        bridge.tell(Effect::Sync(SyncOp::LeftOut {
                            code: code.to_owned(),
                        }));
                    }
                }
                synced
            });
        }
        Event::Write {
            now,
            record,
            fields,
        } => write(host, now, record, fields, None),
        Event::WriteText {
            now,
            record,
            field,
            text,
            was,
        } => {
            write(
                host,
                now,
                record,
                Obj::new(),
                Some(Over { field, text, was }),
            );
        }
    }
    host.run(fx);
}

/// A text typed over another ([`Event::WriteText`]).
struct Over {
    field: String,
    text: String,
    was: String,
}

/// [`Event::Write`] with `fields`, or [`Event::WriteText`] with `over`.
fn write(host: &mut Host, now: i64, record: RecordRef, fields: Obj, over: Option<Over>) {
    host.set_now(now);
    let call = Call::Write {
        id: record.id.clone(),
    };
    // `null` is a value (TS's `completedAt: null`), never a removal: a removed field
    // keeps no time, so an older edit made elsewhere would win over it (merge.ts
    // `setFields`).
    host.spawn_as(call, move |e| async move {
        let save = over.map(|o| (e.typing(&record.id, &o.field, &o.was, &o.text), o.field));
        let mut known = false;
        let mut looks = 0;
        loop {
            looks += 1;
            let mut went = false;
            let done = write_once(
                &e,
                now,
                &record,
                &fields,
                save.as_ref(),
                &mut known,
                &mut went,
            );
            let done = done.await;
            if !went || looks == LOOKS {
                return done;
            }
        }
    });
}

/// How often a write looks for its record when that went just before it was stored.
const LOOKS: usize = 5;

/// [`write`], once: what it wrote to (`None` when it didn't get that far) and how it ended. A
/// record that was there at a look (`known`, kept for the next one) and isn't when the write is
/// stored `went`: a sync dropped it (another device moved it, or deleted it for good), and nothing
/// was written.
async fn write_once(
    e: &Engine,
    now: i64,
    record: &RecordRef,
    fields: &Obj,
    save: Option<&(Save, String)>,
    known: &mut bool,
    went: &mut bool,
) -> (Option<Call>, Result<(), EngineError>) {
    let (record, fields) = match here(e, record.clone(), fields.clone(), known).await {
        Ok(here) => here,
        Err(err) => return (None, Err(err)),
    };
    // Where it went is what the screens read again.
    let wrote = Call::Write {
        id: record.id.clone(),
    };
    let done = async {
        let mut changes: Vec<(String, Option<Value>)> =
            fields.into_iter().map(|(k, v)| (k, Some(v))).collect();
        let space_id = record.space_id.clone();
        let record = with_key(e, record).await?;
        let Some(record) = record else {
            // Its key was the stored one's.
            *went = *known;
            return Err(EngineError::Other(format!("No key for list {space_id}")));
        };
        e.write(&record, |cur| {
            *went = cur.is_none() && *known;
            if *went {
                return Err(EngineError::Other(format!("No record {}", record.id)));
            }
            let clock = e.edit_clock();
            let base = cur.cloned().unwrap_or_else(new_task);
            if let Some((save, field)) = save {
                let stored = base.get("fields").and_then(|f| f.get(field));
                let text = e.typed_over(save, &record.id, stored);
                changes = vec![(field.clone(), Some(Value::String(text)))];
            }
            let next = set_fields(&base, &changes, &mut |previous| clock(previous))?;
            readable(&next, now)?;
            Ok(next)
        })
        .await?;
        if let Some((save, _)) = save {
            e.typed_stored(save);
        }
        Ok(())
    };
    let done = done.await;
    (Some(wrote), done)
}

/// Which limit left `full` out (the web's `storageFullNotice`): the user's own account when one
/// of them is theirs (a list the server hasn't listed yet was made here: theirs), else a shared
/// list's owner's.
async fn left_out(e: &Engine, full: &[String]) -> &'static str {
    let spaces = e.spaces().await.unwrap_or_default();
    let own = full.iter().any(|id| {
        spaces
            .iter()
            .find(|s| &s.id == id)
            .is_none_or(|s| s.role == SpaceRole::Owner)
    });
    if own {
        "storage_full"
    } else {
        "shared_storage_full"
    }
}

/// Where [`Event::Write`] goes: the task as named, or where another device has just moved it, with
/// what the move doesn't set. (Written as named it would be a second task with nothing else in it.)
/// `known` is set when it's there under either ID.
async fn here(
    e: &Engine,
    record: RecordRef,
    fields: Obj,
    known: &mut bool,
) -> Result<(RecordRef, Obj), EngineError> {
    let stored = e.storage.get(&record.id).await?;
    // Another list's record under this ID is the engine's to judge.
    *known |= stored.is_some_and(|r| r.space_id == record.space_id && r.payload.is_some());
    let id = id_here(e, &record.id).await?;
    if id == record.id {
        return Ok((record, fields));
    }
    *known = true;
    let fields = changes_here(&record.id, &id, &fields);
    let space_id = match e.storage.get(&id).await? {
        Some(r) => r.space_id,
        None => record.space_id,
    };
    let key_id = String::new();
    Ok((
        RecordRef {
            space_id,
            id,
            key_id,
        },
        fields,
    ))
}

/// The record with its key: the one given, else its list's current key (a rotated key takes over
/// on the next edit), else the key it's stored under (the personal space has no list key), as the
/// web's `keyIdFor` and `updateFieldsMany` pick it. `None` without any of them: the write fails, as
/// on the web.
async fn with_key(e: &Engine, mut record: RecordRef) -> Result<Option<RecordRef>, EngineError> {
    if !record.key_id.is_empty() {
        return Ok(Some(record));
    }
    let key_id = match e.current_key_id(&record.space_id).await? {
        Some(key_id) => Some(key_id),
        None => {
            let stored = e.storage.get(&record.id).await?;
            stored
                .filter(|r| r.space_id == record.space_id)
                .map(|r| r.key_id)
        }
    };
    Ok(key_id.map(|key_id| {
        record.key_id = key_id;
        record
    }))
}

/// Hands an answer to the task that asked and runs the tasks as far as they go.
///
/// # Errors
/// [`WrongAnswer`] when the answer isn't of the kind the request takes. The engine call gets a
/// failure in its place, at the core's next call into this feature: the requests a task would
/// make now can't be sent, since the core drops what a refused answer asked for.
pub fn resolve(
    host: &mut Host,
    waiting: Waiting,
    answer: Answer,
    fx: &mut Effects<'_>,
) -> Result<(), WrongAnswer> {
    if !waiting.expects.fits(&answer) {
        host.bridge.answer(
            waiting.ticket,
            Answer::Failed {
                message: "the wrong kind of answer".to_owned(),
            },
        );
        host.exec.wake(waiting.task);
        return Err(WrongAnswer);
    }
    host.bridge.answer(waiting.ticket, answer);
    host.exec.wake(waiting.task);
    host.run(fx);
    Ok(())
}
