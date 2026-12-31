use serde::{Deserialize, Serialize};

use super::{Extra, Stamped};
use crate::js::{JsNumber, Record, True};

/// `DueSchema`: a floating local date, optionally with a time.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Due {
    /// ISO date.
    pub date: String,
    /// ISO time, or null for all day.
    pub time: Option<String>,
    /// Keys from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `RepeatSchema.freq`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Freq {
    /// Every `interval` days.
    Daily,
    /// Every `interval` weeks.
    Weekly,
    /// Every `interval` months.
    Monthly,
    /// Every `interval` years.
    Yearly,
}

/// `RepeatSchema.from`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RepeatFrom {
    /// From the due date (the default).
    Due,
    /// From the completion day.
    Done,
}

/// `RepeatSchema`: how a task repeats.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Repeat {
    /// Days, weeks, months or years.
    pub freq: Freq,
    /// Every this many (1–999).
    pub interval: u16,
    /// Weekly: the weekdays (0 = Sunday).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub days: Option<Vec<u8>>,
    /// Counts from the due date or the completion day.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub from: Option<RepeatFrom>,
    /// The day of month to go back to (1–31).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub day: Option<u8>,
    /// Monthly: on the month's last day.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub last: Option<True>,
    /// Keys from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `RepeatEndSchema`: how a repeat ends or pauses.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RepeatEnd {
    /// The last day an occurrence may fall on (ISO date).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub until: Option<String>,
    /// How many occurrences remain, the current one included.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub left: Option<u16>,
    /// Keeps the rule but ignores it.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub paused: Option<bool>,
    /// Keys from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// The fields of `ChecklistEntrySchema`: one line of a task's checklist.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChecklistFields {
    /// The line's text.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub text: Option<String>,
    /// ISO timestamp when checked, or null.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub done: Option<Option<String>>,
    /// Fractional index.
    pub order: String,
    /// ISO timestamp; set when deleted, null when restored.
    #[serde(
        default,
        rename = "deletedAt",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub deleted_at: Option<Option<String>>,
    /// Keys from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `ChecklistEntrySchema`.
pub type ChecklistEntry = Stamped<ChecklistFields>;

/// The fields of `AttachmentEntrySchema`: a file attached to an item.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AttachmentFields {
    /// The file's name.
    pub name: String,
    /// MIME type as the browser saw it, or `""`.
    #[serde(rename = "type")]
    pub mime: String,
    /// Bytes, before encryption.
    pub size: u64,
    /// The file's key (base64), for `crypto_secretstream`.
    pub key: String,
    /// ISO timestamp.
    #[serde(rename = "addedAt")]
    pub added_at: String,
    /// ISO timestamp; set when removed, null when restored.
    #[serde(
        default,
        rename = "deletedAt",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub deleted_at: Option<Option<String>>,
    /// The file's text, for search.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub text: Option<String>,
    /// What was tried to get `text` (1 own text, 2 OCR too).
    #[serde(
        default,
        rename = "textV",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub text_v: Option<JsNumber>,
    /// Keys from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `AttachmentEntrySchema`.
pub type AttachmentEntry = Stamped<AttachmentFields>;

/// `ItemFieldsSchema.kind`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemKind {
    /// A task (the default).
    Task,
    /// A note.
    Note,
}

/// `ItemFieldsSchema`: a task or note, in its list's space.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ItemFields {
    /// Task or note.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub kind: Option<ItemKind>,
    /// The title.
    pub title: String,
    /// Markdown.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub body: Option<String>,
    /// ISO timestamp; tasks only.
    #[serde(
        default,
        rename = "completedAt",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub completed_at: Option<Option<String>>,
    /// Fractional index.
    pub order: String,
    /// ISO timestamp; set when moved to the trash, null when restored.
    #[serde(
        default,
        rename = "deletedAt",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub deleted_at: Option<Option<String>>,
    /// When it starts, in the user's local time; tasks only.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub start: Option<Option<Due>>,
    /// The start date's old name, from older records and clients.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub due: Option<Option<Due>>,
    /// Reminders, as minutes relative to the start date.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub reminders: Option<Vec<i32>>,
    /// ISO timestamp of a snoozed reminder.
    #[serde(
        default,
        rename = "snoozedUntil",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub snoozed_until: Option<Option<String>>,
    /// How it repeats.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub repeat: Option<Option<Repeat>>,
    /// When the repeat ends, or that it's paused.
    #[serde(
        default,
        rename = "repeatEnd",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub repeat_end: Option<Option<RepeatEnd>>,
    /// 0 none, 1 low, 2 medium, 3 high.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub priority: Option<u8>,
    /// The section's record ID within the same list, or null.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub section: Option<Option<String>>,
    /// The parent task's ID in the same list, or null.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub parent: Option<Option<String>>,
    /// Tag names without "#", in the order they were added.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub tags: Option<Vec<String>>,
    /// Shows the checklist below the description.
    #[serde(
        default,
        rename = "checklistMode",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub checklist_mode: Option<bool>,
    /// Checklist lines by ID.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub checklist: Option<Record<ChecklistEntry>>,
    /// When it was pinned, or null.
    #[serde(
        default,
        rename = "pinnedAt",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub pinned_at: Option<Option<String>>,
    /// The user it's assigned to, or null.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub assignee: Option<Option<String>>,
    /// The date it must be done by; tasks only.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub deadline: Option<Option<Due>>,
    /// Reminders before the deadline.
    #[serde(
        default,
        rename = "deadlineReminders",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub deadline_reminders: Option<Vec<i32>>,
    /// Put off to "Someday".
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub someday: Option<bool>,
    /// How long it takes, in minutes; null shows the default length.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub duration: Option<Option<u32>>,
    /// "This Evening" in Today.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub evening: Option<bool>,
    /// Attached files by ID.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub attachments: Option<Record<AttachmentEntry>>,
    /// Who made it.
    #[serde(
        default,
        rename = "createdBy",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub created_by: Option<Option<String>>,
    /// Who last set `assignee`.
    #[serde(
        default,
        rename = "assignedBy",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub assigned_by: Option<Option<String>>,
    /// Who completed it.
    #[serde(
        default,
        rename = "completedBy",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub completed_by: Option<Option<String>>,
    /// Closed as "Won't do" rather than done.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub cancelled: Option<bool>,
    /// How often a repeating task moved on to its next occurrence.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub occurrence: Option<u32>,
    /// Which note or task of another app it was imported from (`keep:` and the note's time in
    /// Google Keep): a second import of the same file leaves it out.
    #[serde(
        default,
        rename = "importedFrom",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub imported_from: Option<Option<String>>,
    /// The IDs it had before it was moved to another list, oldest first.
    #[serde(
        default,
        rename = "formerIds",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub former_ids: Option<Vec<String>>,
    /// When values were written that were brought over to this moved task, by field
    /// (`BroughtEntrySchema`). Its times are checked: they count for the record's newest one.
    #[serde(
        default,
        rename = "broughtAt",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub brought_at: Option<Record<Stamped<Extra>>>,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}
