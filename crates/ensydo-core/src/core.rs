//! The core: the shared model, the routing enums and the four calls a shell makes
//! (`crates/docs/core-pattern.md`, "The boundary").

use std::collections::BTreeMap;

use ensydo_kernel::sync::storage::LocalRecord;
use serde::{Deserialize, Serialize};

use crate::boundary::{Answer, CoreError, Request, RequestId, View, ViewError};
use crate::feature::{Effects, WrongAnswer};
use crate::features::sync::{self, Secrets};
#[cfg(feature = "screens")]
use crate::features::{
    access, add, ask, batch, calendar, checklist, comments, feedback, groups, guide, history,
    import, lists, plan, reminder, report, routine, settings, sharing, tips, updates, usage,
    view_links, when,
};
use crate::features::{account, complete, files, list, records};
#[cfg(feature = "screens")]
use crate::screens::{self, Screen, ScreenKey, Screens};

/// What the shell tells the core: one variant per feature, holding that feature's events.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "feature", rename_all = "camelCase")]
pub enum Event {
    /// [`list`]: show a list.
    List(list::Event),
    /// [`complete`]: complete a task.
    Complete(complete::Event),
    /// [`lists`]: make, edit, archive or delete a list (`screens` feature: only its shells do).
    #[cfg(feature = "screens")]
    Lists(lists::Event),
    /// [`add`]: add a task from quick add (`screens` feature: the parse is the screens').
    #[cfg(feature = "screens")]
    Add(add::Event),
    /// [`batch`]: a bulk action on the tasks selected (`screens` feature: its zone is theirs).
    #[cfg(feature = "screens")]
    Batch(batch::Event),
    /// [`reminder`]: a reminder's Done, Snooze or Seen, from a notification (`screens` feature:
    /// its zone is theirs).
    #[cfg(feature = "screens")]
    Reminder(reminder::Event),
    /// [`routine`]: check a routine in (`screens` feature: the habit and its people are the
    /// screens').
    #[cfg(feature = "screens")]
    Routine(routine::Event),
    /// [`when`]: a task's dates and repeat from its card's When picker (`screens` feature: its
    /// today is theirs).
    #[cfg(feature = "screens")]
    When(when::Event),
    /// [`calendar`]: a task moved or resized on the calendar's hours (`screens` feature: like
    /// [`when`]).
    #[cfg(feature = "screens")]
    Calendar(calendar::Event),
    /// [`checklist`]: a task's checklist from its card (`screens` feature: only its shells do).
    #[cfg(feature = "screens")]
    Checklist(checklist::Event),
    /// [`settings`]: the user's synced settings from the Settings screen (`screens` feature:
    /// the screen is theirs).
    #[cfg(feature = "screens")]
    Settings(settings::Event),
    /// [`comments`]: comment on a task, edit, delete and mark read (`screens` feature: only its
    /// shells do).
    #[cfg(feature = "screens")]
    Comments(comments::Event),
    /// [`updates`]: For you looked at (`screens` feature: only its shells do).
    #[cfg(feature = "screens")]
    Updates(updates::Event),
    /// [`usage`]: the anonymous usage statistics (`screens` feature: only its shells do; the web
    /// keeps its own, `usage-stats.ts`).
    #[cfg(feature = "screens")]
    Usage(usage::Event),
    /// [`plan`]: paid sync's plan, its banners and the free trial (`screens` feature: only its
    /// shells do; the web keeps its own, `plan-notices.ts` and `PlanSettings.svelte`).
    #[cfg(feature = "screens")]
    Plan(plan::Event),
    /// [`guide`]: the guide for someone new (`screens` feature: only its shells do; the web keeps
    /// its own, `guide.svelte.ts`).
    #[cfg(feature = "screens")]
    Guide(guide::Event),
    /// [`tips`]: the one-time tips on the faster ways (`screens` feature: only its shells do; the
    /// web keeps its own, `tips.svelte.ts`).
    #[cfg(feature = "screens")]
    Tips(tips::Event),
    /// [`feedback`]: Send feedback (`screens` feature: the web sends its own,
    /// `send-feedback.svelte.ts`).
    #[cfg(feature = "screens")]
    Feedback(feedback::Event),
    /// [`ask`]: the person's own model, its consent and log, Suggest steps (`screens` feature:
    /// the web keeps its own, `lib/ai/`).
    #[cfg(feature = "screens")]
    Ask(ask::Event),
    /// [`report`]: a crash's report, asked for or always sent (`screens` feature: the web sends
    /// its own, `asked-report.svelte.ts`).
    #[cfg(feature = "screens")]
    Report(report::Event),
    /// [`history`]: delete for good from the Trash, restore or let go of a draft (`screens`
    /// feature: only its shells do).
    #[cfg(feature = "screens")]
    History(history::Event),
    /// [`import`]: pasted text, a Todoist account or a file brought in (`screens` feature: the web
    /// imports in TS).
    #[cfg(feature = "screens")]
    Import(import::Event),
    /// [`sync`]: the sync engine.
    Sync(sync::Event),
    /// [`screens`]: the screens' view models (`screens` feature).
    #[cfg(feature = "screens")]
    Screens(screens::Event),
    /// [`account`]: signing up, in and out, the password, the sessions.
    Account(account::Event),
    /// [`sharing`]: inviting, members and roles, answering invitations (`screens` feature: only
    /// its shells do; the web calls the kernel itself, `sharing.svelte.ts`).
    #[cfg(feature = "screens")]
    Sharing(sharing::Event),
    /// [`access`]: API keys, agents and their keys (`screens` feature: only its shells do).
    #[cfg(feature = "screens")]
    Access(access::Event),
    /// [`groups`]: groups of people to share with (`screens` feature: only its shells do).
    #[cfg(feature = "screens")]
    Groups(groups::Event),
    /// [`view_links`]: a list's read-only link (`screens` feature: only its shells do).
    #[cfg(feature = "screens")]
    ViewLinks(view_links::Event),
    /// [`files`]: attachments.
    Files(files::Event),
}

/// What an open request waits for: one variant per feature, holding that feature's waiting
/// state, the rest of its flow as data.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "feature", rename_all = "camelCase")]
pub enum Waiting {
    /// [`list`]'s.
    List(list::Waiting),
    /// [`complete`]'s.
    Complete(complete::Waiting),
    /// [`sync`]'s: which engine task waits for the answer.
    Sync(sync::Waiting),
    /// [`screens`]'.
    #[cfg(feature = "screens")]
    Screens(screens::Waiting),
}

/// What the features share. Each field says which feature writes it.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Model {
    /// The open list ([`list`]; [`complete`] writes its records back).
    pub open: Option<OpenList>,
    /// The last error, for the view (every feature).
    pub error: Option<ViewError>,
}

/// The list the shell shows.
#[derive(Debug, Clone, PartialEq)]
pub struct OpenList {
    /// Its space.
    pub space_id: String,
    /// Counts the openings, so a read for an earlier one is told apart.
    pub generation: u32,
    /// Its tasks, in `order`, as last read or written.
    pub records: Vec<LocalRecord>,
}

/// Ensydo's core: events in, effect requests out, answers back in, a view.
///
/// Mirrors no single TS module: it replaces the `await`s of the apps' flows (for the slice,
/// `repo/complete.ts` `completeItem` and opening a list).
#[derive(Debug)]
pub struct Core {
    model: Model,
    waiting: BTreeMap<RequestId, Waiting>,
    next_id: RequestId,
    /// The sync engine and its tasks ([`sync`]): futures, so not in the model.
    sync: sync::Host,
    /// The screens' data and models ([`screens`]): a view builder, so not in the model.
    #[cfg(feature = "screens")]
    screens: Screens,
    /// A sign-in waiting for its second step ([`account`]): keys, so not in the model.
    account: account::State,
    /// What the sharing flows share ([`sharing`]): the kernel's per-engine state.
    #[cfg(feature = "screens")]
    sharing: sharing::State,
    /// Where the last tasks added went ([`add`]): shared with its engine tasks.
    #[cfg(feature = "screens")]
    adds: add::Adds,
    /// The tasks a bulk Done is completing ([`batch`]).
    #[cfg(feature = "screens")]
    batches: batch::Batches,
    /// The lists' Undos ([`lists`]).
    #[cfg(feature = "screens")]
    lists: lists::Lists,
    #[cfg(feature = "screens")]
    checkins: routine::Checkins,
    /// What this start knows of the usage statistics ([`usage`]).
    #[cfg(feature = "screens")]
    usage: usage::Usage,
    /// What this start knows of the plan ([`plan`]).
    #[cfg(feature = "screens")]
    plan: plan::Plan,
    /// The order of the guide's events ([`guide`]).
    #[cfg(feature = "screens")]
    guide: guide::Guide,
    /// What this start knows of the tips ([`tips`]).
    #[cfg(feature = "screens")]
    tips: tips::Tips,
    /// The feedback on its way ([`feedback`]).
    #[cfg(feature = "screens")]
    feedback: feedback::Feedback,
    /// The requests to the model under way ([`ask`]).
    #[cfg(feature = "screens")]
    ask: ask::Ask,
    /// The running file transfers ([`files`]), for cancelling them.
    files: files::State,
}

impl Default for Core {
    fn default() -> Self {
        Self::new()
    }
}

impl Core {
    /// A core with nothing open.
    #[must_use]
    pub fn new() -> Self {
        Self {
            model: Model::default(),
            waiting: BTreeMap::new(),
            next_id: 1,
            sync: sync::Host::default(),
            #[cfg(feature = "screens")]
            screens: Screens::default(),
            account: account::State::default(),
            #[cfg(feature = "screens")]
            sharing: sharing::State::default(),
            #[cfg(feature = "screens")]
            adds: add::Adds::default(),
            #[cfg(feature = "screens")]
            batches: batch::Batches::default(),
            #[cfg(feature = "screens")]
            lists: lists::Lists::default(),
            #[cfg(feature = "screens")]
            checkins: routine::Checkins::default(),
            #[cfg(feature = "screens")]
            usage: usage::Usage::default(),
            #[cfg(feature = "screens")]
            plan: plan::Plan::default(),
            #[cfg(feature = "screens")]
            guide: guide::Guide::default(),
            #[cfg(feature = "screens")]
            tips: tips::Tips::default(),
            #[cfg(feature = "screens")]
            feedback: feedback::Feedback::default(),
            #[cfg(feature = "screens")]
            ask: ask::Ask::default(),
            files: files::State::default(),
        }
    }

    /// A core with what the sync engine needs besides its inputs, kept out of traces: a fresh
    /// random seed and the master key ([`Secrets`]).
    #[must_use]
    pub fn with_secrets(secrets: Secrets) -> Self {
        Self {
            sync: sync::Host::new(Some(secrets)),
            ..Self::new()
        }
    }

    /// The last members outcome the sharing flows kept for `list` (see [`sharing::State::members`]).
    #[cfg(feature = "screens")]
    #[must_use]
    pub fn members(&self, list: &str) -> Option<sharing::Outcome> {
        self.sharing.members(list)
    }

    /// Handles an event from the shell; returns the requests that follow.
    pub fn update(&mut self, event: Event) -> Vec<Request> {
        let mut fx = Effects::new(&self.waiting, self.next_id);
        match event {
            Event::List(e) => list::update(&mut self.model, e, &mut fx),
            Event::Complete(e) => complete::update(&mut self.model, e, &mut fx),
            #[cfg(feature = "screens")]
            Event::Lists(e) => {
                lists::update(
                    &self.lists,
                    &self.screens,
                    &self.sharing,
                    &mut self.sync,
                    e,
                    &mut fx,
                );
            }
            Event::Sync(e) => sync::update(&mut self.sync, e, &mut fx),
            #[cfg(feature = "screens")]
            Event::Add(e) => add::update(&self.adds, &self.screens, &mut self.sync, e, &mut fx),
            #[cfg(feature = "screens")]
            Event::Batch(e) => {
                batch::update(
                    &self.batches,
                    &self.screens,
                    &self.sharing,
                    &mut self.sync,
                    e,
                    &mut fx,
                );
            }
            #[cfg(feature = "screens")]
            Event::Reminder(e) => match e {
                // After a sync the records are read again: the schedule waits for them, else it
                // would still have what the sync changed (a task done elsewhere, a1jkqT0O).
                reminder::Event::Upload { now } if self.screens.reloading() => {
                    self.screens.upload_after_load(now);
                }
                e => reminder::update(&self.checkins, &self.screens, &mut self.sync, e, &mut fx),
            },
            #[cfg(feature = "screens")]
            Event::Routine(e) => {
                routine::update(
                    &self.checkins,
                    &self.screens,
                    &self.sharing,
                    &mut self.sync,
                    e,
                    &mut fx,
                );
            }
            #[cfg(feature = "screens")]
            Event::When(e) => when::update(&self.screens, &mut self.sync, e, &mut fx),
            #[cfg(feature = "screens")]
            Event::Calendar(e) => {
                calendar::update(&self.batches, &self.screens, &mut self.sync, e, &mut fx);
            }
            #[cfg(feature = "screens")]
            Event::Checklist(e) => checklist::update(&mut self.sync, e, &mut fx),
            #[cfg(feature = "screens")]
            Event::Settings(e) => settings::update(&mut self.sync, e, &mut fx),
            #[cfg(feature = "screens")]
            Event::Comments(e) => comments::update(&mut self.sync, e, &mut fx),
            #[cfg(feature = "screens")]
            Event::Updates(e) => updates::update(&mut self.sync, e, &mut fx),
            #[cfg(feature = "screens")]
            Event::Usage(e) => {
                usage::update(&self.usage, &self.screens, &mut self.sync, e, &mut fx);
            }
            #[cfg(feature = "screens")]
            Event::Plan(e) => plan::update(&self.plan, &mut self.sync, e, &mut fx),
            #[cfg(feature = "screens")]
            Event::Guide(e) => guide::update(&self.guide, &mut self.sync, e, &mut fx),
            #[cfg(feature = "screens")]
            Event::Tips(e) => tips::update(&self.tips, &self.screens, &mut self.sync, e, &mut fx),
            #[cfg(feature = "screens")]
            Event::Feedback(e) => feedback::update(&self.feedback, &mut self.sync, e, &mut fx),
            #[cfg(feature = "screens")]
            Event::Ask(e) => ask::update(
                &self.ask,
                &self.screens,
                &self.adds,
                &self.sharing,
                &mut self.sync,
                e,
                &mut fx,
            ),
            #[cfg(feature = "screens")]
            Event::Report(e) => report::update(&mut self.sync, e, &mut fx),
            #[cfg(feature = "screens")]
            Event::History(e) => history::update(&mut self.sync, e, &mut fx),
            #[cfg(feature = "screens")]
            Event::Import(e) => import::update(&self.screens, &mut self.sync, e, &mut fx),
            #[cfg(feature = "screens")]
            Event::Screens(e) => screens::update(&mut self.screens, e, &mut fx),
            Event::Account(e) => account::update(&self.account, &mut self.sync, e, &mut fx),
            #[cfg(feature = "screens")]
            Event::Sharing(e) => {
                // The people in the answer are named as the profiles have them now.
                if matches!(
                    e,
                    sharing::Event::Contacts { .. } | sharing::Event::Remove { .. }
                ) {
                    self.sharing
                        .set_names(screens::members::profile_names(self.screens.view()));
                }
                sharing::update(&self.sharing, &mut self.sync, e, &mut fx);
            }
            #[cfg(feature = "screens")]
            Event::Access(e) => access::update(&self.sharing, &mut self.sync, e, &mut fx),
            #[cfg(feature = "screens")]
            Event::Groups(e) => groups::update(&self.sharing, &mut self.sync, e, &mut fx),
            #[cfg(feature = "screens")]
            Event::ViewLinks(e) => {
                let server = self.screens.server();
                view_links::update(&self.sharing, server, &mut self.sync, e, &mut fx);
            }
            Event::Files(e) => files::update(&mut self.sync, &self.files, e, &mut fx),
        }
        #[cfg(feature = "screens")]
        {
            screens::follow(&mut self.screens, &mut fx, Vec::new());
            follow_people(&mut self.screens, &self.sharing, &mut self.sync, &mut fx);
            follow_housekeeping(&mut self.screens, &self.sharing, &mut self.sync, &mut fx);
            follow_profile(&self.screens, &self.sharing, &mut self.sync, &mut fx);
            follow_invitations(&mut self.screens, &self.sharing, &mut self.sync, &mut fx);
            follow_groups(&mut self.screens, &self.sharing, &mut self.sync, &mut fx);
            follow_share_links(&mut self.screens, &self.sharing, &mut self.sync, &mut fx);
            follow_calendars(&mut self.screens, &mut self.sync, &mut fx);
            follow_notices(&mut self.screens, &self.sync, &mut fx);
            follow_shopping(&self.screens, &mut self.sync, &mut fx);
        }
        let out = fx.finish();
        self.commit(out)
    }

    /// Answers request `id`; returns the requests that follow.
    ///
    /// # Errors
    /// [`CoreError::UnknownRequest`] when no open request has `id` (nothing changes), and
    /// [`CoreError::WrongAnswer`] when `answer` doesn't fit it (the flow ends with an error in
    /// the view, and nothing it asked for in this call is sent).
    pub fn resolve(&mut self, id: RequestId, answer: Answer) -> Result<Vec<Request>, CoreError> {
        let waiting = self
            .waiting
            .remove(&id)
            .ok_or(CoreError::UnknownRequest { id })?;
        let mut fx = Effects::new(&self.waiting, self.next_id);
        // A completion written: the screens read the task again.
        #[cfg(feature = "screens")]
        let wrote: Vec<String> = match (&waiting, &answer) {
            (
                Waiting::Complete(complete::Waiting::Write { record, .. }),
                Answer::Put { conflicts },
            ) if conflicts.is_empty() => vec![record.id.clone()],
            _ => Vec::new(),
        };
        let m = &mut self.model;
        let done = match waiting {
            Waiting::List(w) => list::resolve(m, w, answer, &mut fx),
            Waiting::Complete(w) => complete::resolve(m, w, answer, &mut fx),
            Waiting::Sync(w) => sync::resolve(&mut self.sync, w, answer, &mut fx),
            #[cfg(feature = "screens")]
            Waiting::Screens(w) => screens::resolve(&mut self.screens, m, w, answer, &mut fx),
        };
        match done {
            Ok(()) => {
                #[cfg(feature = "screens")]
                {
                    screens::follow(&mut self.screens, &mut fx, wrote);
                    follow_people(&mut self.screens, &self.sharing, &mut self.sync, &mut fx);
                    follow_housekeeping(&mut self.screens, &self.sharing, &mut self.sync, &mut fx);
                    follow_profile(&self.screens, &self.sharing, &mut self.sync, &mut fx);
                    follow_invitations(&mut self.screens, &self.sharing, &mut self.sync, &mut fx);
                    follow_groups(&mut self.screens, &self.sharing, &mut self.sync, &mut fx);
                    follow_share_links(&mut self.screens, &self.sharing, &mut self.sync, &mut fx);
                    follow_calendars(&mut self.screens, &mut self.sync, &mut fx);
                    follow_notices(&mut self.screens, &self.sync, &mut fx);
                    follow_shopping(&self.screens, &mut self.sync, &mut fx);
                    if let Some(now) = self.screens.upload_due() {
                        let upload = reminder::Event::Upload { now };
                        reminder::update(
                            &self.checkins,
                            &self.screens,
                            &mut self.sync,
                            upload,
                            &mut fx,
                        );
                    }
                }
                let out = fx.finish();
                Ok(self.commit(out))
            }
            Err(WrongAnswer) => Err(CoreError::WrongAnswer { id }),
        }
    }

    /// [`Core::resolve`] with the time the answer came at (ms): the sync engine's clock until
    /// the next answer or event. Every answer to the engine's requests should carry it.
    ///
    /// # Errors
    /// As [`Core::resolve`].
    pub fn resolve_at(
        &mut self,
        id: RequestId,
        now: i64,
        answer: Answer,
    ) -> Result<Vec<Request>, CoreError> {
        if !self.waiting.contains_key(&id) {
            return Err(CoreError::UnknownRequest { id });
        }
        self.sync.set_now(now);
        self.resolve(id, answer)
    }

    /// What the shell draws.
    #[must_use]
    pub fn view(&self) -> View {
        let open = self.model.open.as_ref();
        View {
            space_id: open.map(|o| o.space_id.clone()),
            items: open
                .map(|o| records::view_items(&o.records))
                .unwrap_or_default(),
            loading: open.is_some_and(|o| list::is_loading(&self.waiting, o)),
            error: self.model.error.clone(),
        }
    }

    #[cfg(feature = "screens")]
    /// The model of a shown screen ([`screens::Event::Show`]); `None` for one not shown.
    #[must_use]
    pub fn screen(&self, key: &ScreenKey) -> Option<&Screen> {
        self.screens.screen(key)
    }

    #[cfg(feature = "screens")]
    /// Quick add's preview of what's typed (`screens::quick_add`), in the context of the last
    /// `screens` start (UTC and English before one).
    #[must_use]
    pub fn quick_add(
        &self,
        input: &screens::quick_add::QuickAddInput,
    ) -> screens::quick_add::QuickAddPreview {
        self.screens.quick_add(input)
    }

    #[cfg(feature = "screens")]
    /// What a date typed into the When picker reads as (`screens::when_text`), in the context of
    /// the last `screens` start; `None` while it isn't all date.
    #[must_use]
    pub fn when_text(
        &self,
        input: &screens::when_text::WhenTextInput,
    ) -> Option<screens::when_text::WhenReading> {
        self.screens.when_text(input)
    }

    #[cfg(feature = "screens")]
    /// The When picker's "Other…" reminder (`screens::reminder_other`), in the context of the
    /// last `screens` start.
    #[must_use]
    pub fn reminder_other(
        &self,
        input: &screens::reminder_other::OtherInput,
    ) -> screens::reminder_other::OtherReminder {
        self.screens.reminder_other(input)
    }

    #[cfg(feature = "screens")]
    /// A new task's card before it's added (`screens::draft_card`): its picks after a tap, and
    /// the card that shows them.
    #[must_use]
    pub fn draft_card(
        &self,
        input: screens::draft_card::DraftInput,
    ) -> screens::draft_card::DraftCard {
        self.screens.draft_card(input)
    }

    #[cfg(feature = "screens")]
    /// A new task's notes and checklist after its checklist button
    /// (`screens::draft_card::draft_checklist`).
    #[must_use]
    pub fn draft_checklist(
        &self,
        input: screens::draft_card::DraftChecklist,
    ) -> screens::draft_card::DraftChecklist {
        screens::draft_card::draft_checklist(input)
    }

    #[cfg(feature = "screens")]
    /// A task as a calendar app takes it (`screens::task_calendar`): the event and its .ics
    /// file; none for a task that isn't there or has no date.
    #[must_use]
    #[expect(
        clippy::needless_pass_by_value,
        reason = "the readers' bindings hand their input over"
    )]
    pub fn task_calendar(
        &self,
        input: screens::task_calendar::CalendarInput,
    ) -> Option<screens::task_calendar::TaskCalendar> {
        self.screens.task_calendar(&input)
    }

    #[cfg(feature = "screens")]
    /// Pasted text read for Settings › Import (`features::import`): its tasks and the lists they
    /// can go into.
    #[must_use]
    #[expect(
        clippy::needless_pass_by_value,
        reason = "the readers' bindings hand their input over"
    )]
    pub fn import_pasted(&self, input: import::PastedInput) -> import::PastedPreview {
        let cx = self.screens.cx_at(input.now);
        import::pasted_preview(self.screens.view(), &cx, &input)
    }

    #[cfg(feature = "screens")]
    /// A Todoist account read for Settings › Import (`features::import`): its lists, tasks and the
    /// names that clash with lists here.
    #[must_use]
    #[expect(
        clippy::needless_pass_by_value,
        reason = "the readers' bindings hand their input over"
    )]
    pub fn import_todoist(&self, input: import::TodoistInput) -> import::TodoistPreview {
        let cx = self.screens.cx_at(input.now);
        import::todoist_preview(self.screens.view(), &cx, &input)
    }

    #[cfg(feature = "screens")]
    /// Files read for Settings › Import (`features::import::file`): their lists, tasks and the
    /// folders and lists whose names are here, and why each file that can't be imported can't.
    #[must_use]
    #[expect(
        clippy::needless_pass_by_value,
        reason = "the readers' bindings hand their input over"
    )]
    pub fn import_file(&self, input: import::file::FileInput) -> import::file::FilePreview {
        let cx = self.screens.cx_at(input.now);
        import::file::file_preview(self.screens.view(), &cx, &input)
    }

    #[cfg(feature = "screens")]
    /// What a Google Takeout file holds of Google Keep (`ensydo_kernel::keep`), and what of it
    /// can't come in; none when it holds no notes.
    #[must_use]
    #[expect(
        clippy::needless_pass_by_value,
        reason = "the readers' bindings hand their input over"
    )]
    pub fn import_keep(
        &self,
        input: ensydo_kernel::keep::KeepInput,
    ) -> Option<ensydo_kernel::keep::KeepPreview> {
        ensydo_kernel::keep::preview(&input)
    }

    #[cfg(feature = "screens")]
    /// Where a link leads (`screens::link`), in this device's data.
    #[must_use]
    pub fn link(&self, input: screens::link::LinkInput) -> screens::link::LinkPlace {
        self.screens.link(input)
    }

    #[cfg(feature = "screens")]
    /// Search by meaning's indexing: the tasks' texts after `input.after`, a page at a time
    /// (`meaning::page`).
    #[must_use]
    pub fn meaning_page(
        &self,
        input: &crate::meaning::page::PageInput,
    ) -> crate::meaning::page::Page {
        self.screens.meaning_page(input)
    }

    #[cfg(feature = "screens")]
    /// The link to share of a list or task (`screens::link`).
    #[must_use]
    pub fn share_link(&self, input: screens::link::ShareInput) -> screens::link::ShareLink {
        self.screens.share_link(input)
    }

    #[cfg(feature = "screens")]
    /// The routine editor for `input` (`screens::routine_editor`): a routine's draft, or a draft
    /// changed, and what its rows show.
    #[must_use]
    pub fn routine_editor(
        &self,
        input: screens::routine_editor::EditorInput,
    ) -> Option<screens::routine_editor::Editor> {
        self.screens.routine_editor(input)
    }

    #[cfg(feature = "screens")]
    /// The saved filter editor for `input` (`screens::filter_editor`): a filter's draft, or a
    /// draft changed, and what its chips show.
    #[must_use]
    pub fn filter_editor(
        &self,
        input: screens::filter_editor::FilterInput,
    ) -> Option<screens::filter_editor::Editor> {
        self.screens.filter_editor(input)
    }

    #[cfg(feature = "screens")]
    /// The screens' state: the context and the view their models are worked out of.
    #[must_use]
    pub fn screens(&self) -> &Screens {
        &self.screens
    }

    /// The open requests and what each waits for.
    #[must_use]
    pub fn waiting(&self) -> &BTreeMap<RequestId, Waiting> {
        &self.waiting
    }

    fn commit(
        &mut self,
        (next_id, mut asked, requests): (RequestId, BTreeMap<RequestId, Waiting>, Vec<Request>),
    ) -> Vec<Request> {
        self.next_id = next_id;
        self.waiting.append(&mut asked);
        // The store cleared (a log-out, a local profile deleted): the comments not sent it held go
        // from the screens too, and a read of one on its way isn't taken. What's on its way to
        // Ask's model is broken off, and its answer dropped.
        #[cfg(feature = "screens")]
        let mut requests = requests;
        #[cfg(feature = "screens")]
        if requests.iter().any(|r| {
            matches!(
                r.effect,
                crate::boundary::Effect::Storage(crate::boundary::StorageOp::Clear)
            )
        }) {
            self.screens.forget_comment_drafts();
            let cancelled = self.ask.forget().into_iter();
            requests.extend(cancelled.map(|effect| Request { id: None, effect }));
        }
        requests
    }
}

/// The shown members screens take the people a `Members` brought, and ask for them where
/// they're stale ([`screens::people`]).
#[cfg(feature = "screens")]
fn follow_people(
    screens: &mut Screens,
    sharing: &sharing::State,
    sync: &mut sync::Host,
    fx: &mut Effects<'_>,
) {
    screens::people(screens, fx, |list, fx| {
        let now = sync.now();
        sharing::update(sharing, sync, sharing::Event::Members { now, list }, fx);
    });
}

/// After a sync, the sharing housekeeping (`Refresh`), one at a time
/// ([`screens::housekeeping`]). Asked for before the invitations, so it likely runs first, as the
/// web's `#sync` runs it before `receiveChangedShares`; the sharing gate isn't FIFO, so only that
/// they never run at once is sure (either order is safe).
#[cfg(feature = "screens")]
fn follow_housekeeping(
    screens: &mut Screens,
    sharing: &sharing::State,
    sync: &mut sync::Host,
    fx: &mut Effects<'_>,
) {
    screens::housekeeping(screens, fx, |fx| {
        let now = sync.now();
        sharing::update(sharing, sync, sharing::Event::Refresh { now }, fx);
    });
}

/// The shown invitations take what a `ReceiveShares` brought, and ask for them where they're
/// stale ([`screens::invitations`]).
#[cfg(feature = "screens")]
fn follow_invitations(
    screens: &mut Screens,
    sharing: &sharing::State,
    sync: &mut sync::Host,
    fx: &mut Effects<'_>,
) {
    screens::invitations(screens, fx, |ask, fx| {
        let now = sync.now();
        let ask = Some(ask);
        sharing::update(
            sharing,
            sync,
            sharing::Event::ReceiveShares { now, ask },
            fx,
        );
    });
}

/// The shown Groups screen takes what a `Load` brought, and asks for the groups where they're
/// stale ([`screens::groups::follow`]).
#[cfg(feature = "screens")]
fn follow_groups(
    screens: &mut Screens,
    sharing: &sharing::State,
    sync: &mut sync::Host,
    fx: &mut Effects<'_>,
) {
    screens::groups::follow(screens, fx, |ask, fx| {
        let now = sync.now();
        let ask = Some(ask);
        groups::update(sharing, sync, groups::Event::Load { now, ask }, fx);
    });
}

/// The shown links of lists take what the view link flows brought, and are asked for where they're
/// stale ([`screens::share_link::follow`]).
#[cfg(feature = "screens")]
fn follow_share_links(
    screens: &mut Screens,
    sharing: &sharing::State,
    sync: &mut sync::Host,
    fx: &mut Effects<'_>,
) {
    let server = screens.server().map(str::to_owned);
    screens::share_link::follow(screens, fx, |list, ask, fx| {
        let load = view_links::Event::Load {
            now: sync.now(),
            list: list.to_owned(),
            ask: Some(ask),
        };
        view_links::update(sharing, server.as_deref(), sync, load, fx);
    });
}

/// After a sync that reached the server, on a signed-in user's screens: this device put on the
/// list of their devices ([`sync::Host::list_device`]), and their profile space made and shared,
/// as the web's `#sync` runs `profiles.sync` (sharing's [`sharing::Event::SyncProfile`]).
#[cfg(feature = "screens")]
fn follow_profile(
    screens: &Screens,
    sharing: &sharing::State,
    sync: &mut sync::Host,
    fx: &mut Effects<'_>,
) {
    use crate::boundary::{Effect, SyncOp};
    // Only the app in front, signed in, as the web runs `profiles.sync` in its own sync loop:
    // syncing alone (the engine's tests) and background or reminder cores ask nothing more.
    if !screens.in_front_for_account() {
        return;
    }
    let mut synced = false;
    let mut made = false;
    for r in fx.requests() {
        match &r.effect {
            Effect::Sync(SyncOp::Done {
                call: sync::Call::Sync,
                error: None,
            }) => synced = true,
            Effect::Sharing(sharing::SharingOp::Done {
                result: sharing::Outcome::ProfileSynced { made: true, .. },
                ..
            }) => made = true,
            _ => {}
        }
    }
    // A key minted now goes out at once (the web's `host.changed()`): held back, another device
    // opening meanwhile would see no key and could mint its own version 1.
    if made {
        fx.tell(Effect::Sync(SyncOp::PushSoon));
    }
    if synced {
        sync.list_device();
        let now = sync.now();
        sharing::update(sharing, sync, sharing::Event::SyncProfile { now }, fx);
    }
}

/// A calendar link the screens tried and found good ([`screens::Event::TryCalendar`]): written
/// by the calendar feature.
#[cfg(feature = "screens")]
fn follow_calendars(screens: &mut Screens, sync: &mut sync::Host, fx: &mut Effects<'_>) {
    if let Some(w) = screens::calendar_write(screens) {
        let now = sync.now();
        calendar::write(sync, now, w, fx);
    }
}

/// Shopping lists get their groups in the app's language, and what a sync brought into them without
/// a section (from an app that doesn't know them) goes under its group.
#[cfg(feature = "screens")]
fn follow_shopping(screens: &Screens, sync: &mut sync::Host, fx: &mut Effects<'_>) {
    use crate::boundary::{Effect, SyncOp};
    sync.set_german(screens.cx_at(sync.now()).language.is_german());
    let synced = fx.requests().iter().any(|r| {
        matches!(
            &r.effect,
            Effect::Sync(SyncOp::Done {
                call: sync::Call::Sync,
                error: None,
            })
        )
    });
    if synced {
        let lists = screens::list::unsorted_shopping(screens.view());
        if !lists.is_empty() {
            sync.sort_shopping(lists, fx);
        }
    }
}

/// What syncs brought in goes to the screens' notices ([`screens::notices`]).
#[cfg(feature = "screens")]
fn follow_notices(screens: &mut Screens, sync: &sync::Host, fx: &mut Effects<'_>) {
    let (arrived, here) = sync.take_arrived();
    #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
    let now = sync.now() as f64;
    screens::notices(screens, arrived, here, now, fx);
}
