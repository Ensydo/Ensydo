//! The screens' readers: what a shell asks the core for directly, as it's typed or tapped, with
//! its input as JSON, outside the screens it shows (quick add's preview, the When picker's
//! reading, a new task's card, the routine editor, links). No storage, no requests.
//!
//! [`screen_readers!`](crate::screen_readers) declares them once, and the bindings are made from
//! it: `ensydo-core-uniffi`'s `Core` methods, and the Android app's `CoreReaders.kt` (its
//! `Driver`'s calls and its screens' `ScreenSource`), which that crate's `readers` test writes
//! and checks. A new reader is a method on [`crate::Core`] (and on [`super::QuickSource`] when
//! it's worked out on the caller's thread) and an entry here.

/// The screens' readers, handed to the macro `$then` (see [`crate::screens::readers`]).
///
/// - `published`: worked out on the caller's thread from the published context
///   ([`super::QuickSource`]'s method after `via`), without waiting for a call that is running;
///   by the core while nothing is published yet. Keystroke rate.
/// - `core`: worked out on the core's thread; a screen asks through its `ScreenSource`.
/// - `core_maybe`: as `core`, with no answer (`None`) when there's nothing to show.
///
/// Each has its doc, its name (the `Core` method's), its input's type, and the words the
/// Android shell logs when it can't be read.
#[macro_export]
macro_rules! screen_readers {
    ($then:ident) => {
        $then! {
            published {
                /// Quick add's reading of a new task's title as it's typed (`{"text":…,"ignored":[],
                /// "now":…,"note":false}`): its date words' spans and what it sets.
                fn quick_add($crate::screens::quick_add::QuickAddInput) via preview,
                    "a new task's title couldn't be read";
                /// What a date typed into the When picker reads as (`{"text":…,"now":…}`); `null`
                /// while it isn't all date.
                fn when_text($crate::screens::when_text::WhenTextInput) via when_text,
                    "a typed date couldn't be read";
                /// The When picker's "Other…" reminder (`{"date":…,"time":…,"wheel":{…},"set":[…],
                /// "now":…}`): the wheel's columns, the offset it stands for, when that fires and
                /// whether it may be added.
                fn reminder_other($crate::screens::reminder_other::OtherInput) via reminder_other,
                    "the other reminder couldn't be worked out";
            }
            core {
                /// A new task's card before it's added (`{"fields":…,"list":…,"now":…,"edit":…}`):
                /// its picks after a tap, and the card that shows them.
                fn draft_card($crate::screens::draft_card::DraftInput),
                    "the draft card couldn't be read";
                /// A new task's notes and checklist after its checklist button (`{"on":…,"body":…,
                /// "checklist":[{"text":…,"done":…}]}`), the same shape back.
                fn draft_checklist($crate::screens::draft_card::DraftChecklist),
                    "the draft's checklist couldn't be changed";
                /// Where a link the app was opened with leads (`{"url":…}`): a view, a task in
                /// it, Settings' section, or a task or list this device doesn't have.
                fn link($crate::screens::link::LinkInput),
                    "a link couldn't be read";
                /// The link to share of a list or task (`{"list":…,"task":…,"server":…}`).
                fn share_link($crate::screens::link::ShareInput),
                    "a link to share couldn't be made";
                /// Pasted text read as tasks for Settings › Import (`{"text":…,"now":…}`): what it
                /// finds and the lists it can go into.
                fn import_pasted($crate::features::import::PastedInput),
                    "pasted text couldn't be read";
                /// A Todoist account read for Settings › Import (`{"data":…,"now":…}`): its lists,
                /// tasks and the names that clash with lists here.
                fn import_todoist($crate::features::import::TodoistInput),
                    "the Todoist account couldn't be read";
                /// Files read for Settings › Import (`{"source":"ticktick","files":[{"name":…,
                /// "text":…}],"now":…}`): their lists, tasks, the folders and lists whose names
                /// are here, and an error for each file that isn't one.
                fn import_file($crate::features::import::file::FileInput),
                    "the file couldn't be read";
            }
            core_maybe {
                /// A Google Takeout file read for Settings › Import (`{"files":[{"name":…,
                /// "text":…}],"entries":[{"name":…,"size":…}],"words":{…},"maxFileBytes":…}`):
                /// what it holds of Google Keep and what can't come in; none without notes.
                fn import_keep($crate::features::import::KeepInput),
                    "the notes couldn't be read";
                /// The routine editor (`{"op":"start","id":…,"now":…}` or `{"op":"change",
                /// "draft":…,"change":…}`); none for a routine that isn't there or that the user
                /// only watches.
                fn routine_editor($crate::screens::routine_editor::EditorInput),
                    "the routine editor couldn't be read";
                /// The saved filter editor (`{"op":"start","id":…}` or `{"op":"change","draft":…,
                /// "change":…}`); none for a filter that isn't there.
                fn filter_editor($crate::screens::filter_editor::FilterInput),
                    "the filter editor couldn't be read";
                /// A task as a calendar app takes it (`{"id":…,"now":…}`, Add to calendar):
                /// the event's title, notes, start and end, and its .ics file and name; none
                /// for a task without a date.
                fn task_calendar($crate::screens::task_calendar::CalendarInput),
                    "the task couldn't be added to a calendar";
            }
        }
    };
}
