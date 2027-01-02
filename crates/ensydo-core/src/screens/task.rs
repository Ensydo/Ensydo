//! A task's card (`apps/web` `TaskDetail*.svelte`).

use ensydo_kernel::dates::{add_days, days_from_civil};
use ensydo_kernel::js::truthy;
use ensydo_kernel::links::LinkIndex;
use ensydo_kernel::reminders::reminder_at;
use ensydo_kernel::repeat::{Rule, anchored, dates_only, next_due, next_occurrence};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use ensydo_kernel::zone::Zone;
use serde::{Deserialize, Serialize};
use serde_json::{Number, Value};
use std::collections::BTreeMap;

use super::Cx;
use super::attachment;
use super::length::{self, Length};
use super::members;
use super::row::{DateFact, Progress, TaskRow, date_fact, fact_on, task_row};

/// A line of a task's checklist.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckItem {
    /// Its id.
    pub id: String,
    /// What it says.
    pub text: String,
    /// Ticked.
    pub done: bool,
    /// The links in it, as a title's are found ([`super::row::TaskRow::title_links`]), without the
    /// ones it has none. Only to show them: what it says stays as it's stored.
    #[cfg(feature = "markdown")]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub title_links: Vec<crate::markdown::TitleLink>,
}

/// Task `t`'s checklist lines that are `done` (or open), in the view's order.
fn check_items(t: &Obj, done: bool) -> Vec<CheckItem> {
    objects(t, "checklist")
        .filter(|c| truthy(c.get("done")) == done)
        .filter_map(|c| {
            let says = text(c, "text").unwrap_or_default();
            Some(CheckItem {
                id: text(c, "id")?,
                #[cfg(feature = "markdown")]
                title_links: crate::markdown::title_links(&says),
                text: says,
                done,
            })
        })
        .collect()
}

/// Done out of all of task `t`'s checklist lines; none without any.
fn checklist_progress(t: &Obj) -> Option<Progress> {
    let done = objects(t, "checklist")
        .filter(|c| truthy(c.get("done")))
        .count();
    let total = objects(t, "checklist").count();
    let n = |x: usize| u32::try_from(x).unwrap_or(u32::MAX);
    (total > 0).then(|| Progress {
        done: n(done),
        total: n(total),
    })
}

/// A comment on a task.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Comment {
    /// Its id.
    pub id: String,
    /// The author's user id.
    pub author: Option<String>,
    /// What it says.
    pub body: String,
    /// When it was written (ISO time).
    pub created_at: Option<String>,
    /// When it was last edited (ISO time).
    pub edited_at: Option<String>,
    /// How long ago it was written, as the web's `timeAgo(createdAt)` says it (none: just now).
    pub ago: Option<super::search::Ago>,
    /// How many files it has.
    pub attachments: u32,
    /// Its files, oldest first, as a task's ([`Attachment`]; `TaskComments.svelte` shows them
    /// under its text).
    pub files: Vec<Attachment>,
    /// The code in a link to it: the task's link with `#c-<code>` after it (`comment-links.svelte.ts`
    /// `commentHash`, the last 8 characters of its id as for tasks).
    pub code: String,
    /// The user wrote it: theirs to edit and delete (its menu), and it's said "You".
    pub own: bool,
    /// The author's name from the profile they share (empty without one).
    pub name: String,
    /// The author's avatar.
    pub avatar: members::Avatar,
    /// By someone else, after the user last read the task's comments (`unreadComments`): its dot.
    pub unread: bool,
}

impl TaskCard {
    /// Gives its tags their colours, from the settings record's `fields`.
    pub(super) fn color_tags(&mut self, fields: Option<&Obj>) {
        self.tag_colors =
            super::settings::tag_colors(fields, self.row.tags.iter().map(String::as_str));
    }

    /// Names the user as their `own` profile has them, where the card shows them: assigned to it,
    /// or with a comment of theirs (`MemberAvatar.svelte`, `app.profileOf(me)`).
    pub(super) fn name_me(&mut self, own: Option<&super::invitations::OwnProfile>, cx: &Cx) {
        let Some(me) = cx.me.as_deref() else {
            return;
        };
        let (name, avatar) = super::invitations::own_person(own, me, cx.email.as_deref());
        if let Some(a) = self.assignee.as_mut().filter(|a| a.you) {
            a.name.clone_from(&name);
            a.avatar = avatar.clone();
        }
        for c in self.comments.iter_mut().filter(|c| c.own) {
            c.name.clone_from(&name);
            c.avatar = avatar.clone();
        }
    }

    /// Leaves no file to read for search ([`Attachment::unread`]): the user may not write here.
    pub(super) fn nothing_unread(&mut self) {
        let comments = self.comments.iter_mut().flat_map(|c| &mut c.files);
        for a in self.attachments.iter_mut().chain(comments) {
            a.unread = None;
        }
    }

    /// Whether its comments show ([`Self::comments_shown`]); `others`: someone else is in its list.
    pub(super) fn shows_comments(&self, others: bool) -> bool {
        let to_write = others && !self.view_only && self.row.kind != "note";
        to_write || !self.comments.is_empty() || !self.draft.is_empty()
    }
}

/// A file attached to a task.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    /// Its id.
    pub id: String,
    /// The file's name.
    pub name: String,
    /// Its media type (typed by its name's ending when stored without).
    #[serde(rename = "type")]
    pub media_type: String,
    /// Its size in bytes.
    pub size: Option<u64>,
    /// What it is (`attachment-kind.ts` `kindOf`).
    pub kind: attachment::Kind,
    /// How the card lays it out (`groupOf`).
    pub group: attachment::Group,
    /// Its type badge (`typeLabel`).
    pub label: String,
    /// Its size as said (`formatSize`); none without a size.
    pub size_word: Option<attachment::SizeWord>,
    /// When it was attached (ISO, the entry's `addedAt`): the card's order (`view.ts`
    /// `attachmentsOf`, oldest first), and what an edited picture takes over from the one it
    /// replaces (`edit-attached.ts`); none for an entry stored without one.
    pub added_at: Option<String>,
    /// What of it this user's device may still read for search ([`attachment::Unread`]): none on
    /// someone else's comment, in a list the user only views, and until the user's lists are read.
    pub unread: Option<attachment::Unread>,
}

/// A reminder before a date: the stored offset and when it fires.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reminder {
    /// The stored value: minutes relative to the date's time (midnight of its day without one).
    pub minutes: Number,
    /// When it fires (ms); `None` without that date or when it can't be worked out.
    pub at: Option<i64>,
    /// The day and time it fires, as a date is said (`dates.ts` `reminderWhen`).
    pub fires: Option<DateFact>,
    /// How long before the date it is (`dates.ts` `reminderLabel`).
    pub word: ReminderWord,
}

/// How a reminder is said (`dates.ts` `reminderLabel`, `reminderChipLabel`, tonight's hours): the
/// shell has the words and the locale's formats, the core picks which.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderWord {
    /// What it says.
    pub kind: ReminderKind,
    /// How many [`Self::unit`]s before or after (0 for `onTime`, `sameDay` and `at`).
    pub amount: i64,
    /// The unit of [`Self::amount`]: the largest that divides it.
    pub unit: AmountUnit,
    /// `HH:MM`: the time on the day (`sameDay`, `daysBefore`, `daysAfter`) or the hour (`at`).
    pub time: Option<String>,
}

/// What a [`ReminderWord`] says.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ReminderKind {
    /// At the date's time ("At due time"; its chip: "On time").
    OnTime,
    /// An amount before the date's time ("30 minutes before").
    Before,
    /// An amount after it.
    After,
    /// On the day, at a time ("On the day, 9:00").
    SameDay,
    /// Days before, at a time ("1 day before, 9:00").
    DaysBefore,
    /// Days after, at a time.
    DaysAfter,
    /// Tonight's chips: just the hour ("18:00").
    At,
}

/// The unit of a [`ReminderWord`]'s amount.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AmountUnit {
    /// Minutes.
    Minute,
    /// Hours.
    Hour,
    /// Days.
    Day,
    /// Weeks.
    Week,
}

/// How the reminder `offset` minutes from a date is said: from its time when `timed`, else from
/// midnight of its day (`dates.ts` `reminderLabel`, and `reminderChipLabel` for the chips).
#[must_use]
pub fn reminder_word(offset: i64, timed: bool) -> ReminderWord {
    let hhmm = |m: i64| format!("{:02}:{:02}", m / HOUR, m % HOUR);
    let sized = |minutes: i64| {
        [
            (7 * DAY, AmountUnit::Week),
            (DAY, AmountUnit::Day),
            (HOUR, AmountUnit::Hour),
        ]
        .into_iter()
        .find(|(size, _)| minutes != 0 && minutes % size == 0)
        .map_or((minutes, AmountUnit::Minute), |(size, unit)| {
            (minutes / size, unit)
        })
    };
    if timed {
        let kind = match offset.signum() {
            0 => ReminderKind::OnTime,
            -1 => ReminderKind::Before,
            _ => ReminderKind::After,
        };
        let (amount, unit) = sized(offset.abs());
        return ReminderWord {
            kind,
            amount,
            unit,
            time: None,
        };
    }
    let days = offset.div_euclid(DAY);
    let kind = match days.signum() {
        0 => ReminderKind::SameDay,
        -1 => ReminderKind::DaysBefore,
        _ => ReminderKind::DaysAfter,
    };
    let (amount, unit) = if days == 0 {
        (0, AmountUnit::Day)
    } else {
        sized(days.abs() * DAY)
    };
    ReminderWord {
        kind,
        amount,
        unit,
        time: Some(hhmm(offset.rem_euclid(DAY))),
    }
}

/// A task the notes link to (`task-links.svelte.ts` `taskChip`), what a chip shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkedTask {
    /// The code in the link (`/t/<code>`).
    pub code: String,
    /// The task's id.
    pub id: String,
    /// Its title as it reads (links in it as their text); empty for an untitled task.
    pub title: String,
    /// It is done, or in the trash (the chip is struck through).
    pub done: bool,
    /// Its list: opening it in the card writes to that list.
    pub list_id: String,
}

/// Who a task is assigned to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Assignee {
    /// Their user id.
    pub id: String,
    /// Their name from the profile they share, as the chip shows it (empty without one: the card has no members' addresses).
    pub name: String,
    /// The user.
    pub you: bool,
    /// Their avatar.
    pub avatar: members::Avatar,
}

/// A task's card.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskCard {
    /// The row's facts.
    pub row: TaskRow,
    /// Its notes.
    pub body: String,
    /// The tasks its notes link to that this device has, for the chips (a link to another task
    /// is a chip with its title; one not listed here shows its code).
    pub linked: Vec<LinkedTask>,
    /// Its checklist's open lines, in the view's order.
    pub checklist: Vec<CheckItem>,
    /// Its checklist's done lines, in the view's order (the web's "Done (n)" fold).
    pub checklist_done: Vec<CheckItem>,
    /// The checklist shows as the task's body (`checklistMode`).
    pub checklist_mode: bool,
    /// How many checklist lines are done, of all (the web's "Checklist 1/2" and "Done (1)");
    /// none without any.
    pub checklist_progress: Option<Progress>,
    /// It can have a checklist: a note can't (the band shows no toggle).
    pub checklist_allowed: bool,
    /// Its subtasks, open ones first; none on a note (the web's detail shows none there).
    pub subtasks: Vec<TaskRow>,
    /// How many of [`subtasks`](Self::subtasks) are done, of all (the web's "Subtasks 1/2"); none without any.
    pub subtask_progress: Option<Progress>,
    /// Its comments, oldest first.
    pub comments: Vec<Comment>,
    /// The comment written on it and not sent, kept on this device (`comment-drafts.ts`): the
    /// field opens with it. Empty: none.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub draft: String,
    /// Its comments show, with the field to write one (`TaskComments.svelte`'s rule): it has some,
    /// one begun and not sent, or others in its list to write to, where the user may write.
    /// Else the field waits for the menu's Comment (and the shell's own: files picked for one).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub comments_shown: bool,
    /// The IDs it had before it was moved to another list, newest first (the ones its comment
    /// draft is looked for under): what the shell itself keeps for its next comment, the files
    /// picked for it, is still its own under those.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub former: Vec<String>,
    /// The newest unread comment's `createdAt`; none when nothing is unread. While there is one,
    /// the shell marks the comments read (`comments` `markRead` with it as `at`) once the card
    /// has opened.
    pub read_up_to: Option<String>,
    /// The code in the task's link (`/t/<code>`, `links.ts` `taskCode`: 8 characters, or the
    /// whole short id when another task shares them; the screens' link index tells): with a comment's
    /// [`code`](Comment::code), Copy link's `<server>/t/<code>#c-<comment code>`.
    pub code: String,
    /// Its attachments, oldest first.
    pub attachments: Vec<Attachment>,
    /// Its repeat rule, as stored (`freq`, `interval`, `days`, `from`, `until`, `left`, ...).
    pub repeat: Option<Value>,
    /// The next dates the rule falls on (`nextDates`); none for a paused or counted-from-done one.
    pub next: Vec<String>,
    /// Reminders before its start, earliest first.
    pub reminders: Vec<Reminder>,
    /// Reminders before its deadline, earliest first.
    pub deadline_reminders: Vec<Reminder>,
    /// How long it takes, in minutes.
    pub duration: Option<u64>,
    /// Who created it.
    pub created_by: Option<String>,
    /// Who assigned it.
    pub assigned_by: Option<String>,
    /// Who completed it.
    pub completed_by: Option<String>,
    /// When it was completed (ISO time).
    pub completed_at: Option<String>,
    /// Its parent's id, for a subtask.
    pub parent: Option<String>,
    /// Its parent's title.
    pub parent_title: Option<String>,
    /// Its parent is done: the parent's card, opened from here, starts ticked.
    #[serde(default)]
    pub parent_done: bool,
    /// Its parent's list: opening the parent in the card writes to that list.
    #[serde(default)]
    pub parent_list: Option<String>,
    /// The When chip (`task-detail/menu-model.ts`).
    pub when: When,
    /// Won't do is on its menu (`TaskMenu.svelte`): a task not given up already.
    pub wont_do: bool,
    /// Its Won't do asks first, just this one or the series (`wontDo`'s `wontDoAsking`): an open
    /// repeating one.
    pub wont_do_asks: bool,
    /// Skip this one is on its menu (`task-detail/state.svelte.ts`'s `canSkip`): an open repeating
    /// task with a next occurrence to skip to.
    pub skip: bool,
    /// Its section, `None` when it has none or is pinned (it's in Pinned then).
    pub section: Option<SectionOption>,
    /// Its list's sections, in order (Move to section).
    pub sections: Vec<SectionOption>,
    /// The user follows it: others' activity on it is told (`activity.ts` `follows`).
    pub following: bool,
    /// Its list is shared with the user to look at only (a viewer): a drawing on it opens without
    /// its tools (`TaskAttachments.svelte`'s `viewer()`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub view_only: bool,
    /// It's in the trash (opened again from Activity, a reminder or its link), and the card says so
    /// (`TaskDetail.svelte`'s `trash-banner`, wfgdxuBA).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub trashed: bool,
    /// Who it's assigned to (`TaskDetailFooter.svelte`'s assignee chip): their name and avatar
    /// from the profile they share; `None` when nobody is, it's a note, or they're
    /// known not to be in the list any more ([`super::Screens::gone_from`]).
    pub assignee: Option<Assignee>,
    /// The reminders to offer before its start (`ReminderPanel.svelte`).
    pub reminder_choices: ReminderChoices,
    /// The reminders to offer before its deadline.
    pub deadline_reminder_choices: ReminderChoices,
    /// When the card changes by the clock alone (tonight's chips lose an hour): send `tick`
    /// then.
    pub next_change_at: Option<i64>,
    /// The When picker's facts (`DueEditor.svelte`, `RepeatPanel.svelte`).
    pub picker: Picker,
    /// Its tags' colours, by tag ([`super::settings::tag_colors`]): the card's dots.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub tag_colors: BTreeMap<String, String>,
}

/// A day the When picker offers as a tile.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickDay {
    /// For a start: `today`, `evening`, `tomorrow` or `nextWeek` (next Monday). For a deadline:
    /// `today`, `tomorrow`, `friday` (the end of the week, never tomorrow) or `nextWeek`.
    pub kind: String,
    /// `YYYY-MM-DD`.
    pub date: String,
    /// It's what the task has (a start's tile: its date and This Evening alike).
    pub on: bool,
    /// What a deadline's tile says under it: `weekday` (today and tomorrow) or `dayMonth`.
    pub note: Option<String>,
}

/// The When picker's facts: the dates for its tiles and the repeat page's, worked out; the shell
/// words them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Picker {
    /// The start it works from (`{ date, time }`): the task's, or today's as a draft when it has
    /// none and isn't put off to Someday (what's set first stores it).
    pub start: Option<Value>,
    /// The start is today's draft.
    pub draft: bool,
    /// The quick starts: Today, This Evening, Tomorrow, Next week.
    pub quick: Vec<QuickDay>,
    /// The quick deadlines: Today, Tomorrow, Friday, Next week.
    pub deadline_quick: Vec<QuickDay>,
    /// Days left to the deadline in its last week ("3 days left"), else none.
    pub countdown: Option<i64>,
    /// The weekdays in the order the user's week runs (0 Sunday … 6 Saturday).
    pub week: Vec<i64>,
    /// The repeat page's facts, none without a repeat.
    pub repeat: Option<RepeatFacts>,
    /// How long it takes: the Time page's Duration, from the start it works from.
    pub length: Length,
}

/// A repeat rule as the repeat page shows it (`repeat-summary.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepeatFacts {
    /// `day`, `week`, `month` or `year` (`repeatUnit`; Mon–Fri weekly is `day`).
    pub unit: String,
    /// `daily`, `weekly`, `monthly` or `yearly`.
    pub freq: String,
    /// Every how many.
    pub interval: i64,
    /// Every weekday, Monday to Friday (`isWorkdays`).
    pub workdays: bool,
    /// The weekdays a weekly rule falls on (`ruleDays`), Monday first; none for other rules.
    pub days: Vec<i64>,
    /// The day of the month a monthly rule keeps to (`monthDay`).
    pub month_day: i64,
    /// On the month's last day.
    pub last: bool,
    /// Counted from the day it's completed.
    pub from_done: bool,
    /// How it ends: `never`, `date` or `count`.
    pub end: String,
    /// Its end date.
    pub until: Option<String>,
    /// Its end date as the tile says it (`repeatLabel`'s `dayLabel`).
    pub until_day: Option<DateFact>,
    /// A weekly rule's own weekdays as stored, in their stored order (`repeatLabel`'s "on …");
    /// none when it falls on the start's day.
    pub own_days: Vec<i64>,
    /// How many times are left.
    pub left: Option<i64>,
    /// Paused.
    pub paused: bool,
    /// The summary's second line (`nextLine`): `dates` (the card's `next`), `none`,
    /// `workdayAfterDone`, `daysAfterDone` (`days`) or `afterDone` (`freq`, `interval`).
    pub next_line: String,
    /// A routine can have this rhythm (`routine_editor::can_have`): the page offers to make it one.
    #[serde(default)]
    pub routine: bool,
}

/// The When chip's facts (`menu-model.ts` `day` and `tone`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct When {
    /// `today`, `evening` (This Evening) or `tomorrow` (not in the evening); `None` otherwise.
    pub day: Option<String>,
    /// `late` (open, started before today or its deadline today or past), `now` (open, starts
    /// today), or `None`.
    pub tone: Option<String>,
    /// What the chip says (`DueEditor.svelte`'s trigger), `None` without a start, Someday or a
    /// deadline, and for a note.
    pub chip: Option<WhenChip>,
}

/// What the When chip says: the facts, which the shell words (`dates.ts` `dueLabel`,
/// `deadlineLabel`, `dueByLabel`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhenChip {
    /// The start, with a calendar; `None`: Someday or the deadline alone.
    pub start: Option<DateFact>,
    /// A timed start with a length: when it ends (`HH:MM`, "4:30 PM–5:30 PM").
    pub ends: Option<String>,
    /// An all-day start over several days: its last day ("10 Nov – 12 Nov").
    pub last_day: Option<DateFact>,
    /// Someday with no start: a sofa and "Someday".
    pub someday: bool,
    /// The deadline, with an hourglass: after a "→" when there's a start or Someday.
    pub deadline: Option<DateFact>,
    /// The deadline in its last week counts down: the days left ("3 days left").
    pub left: Option<i64>,
    /// The deadline alone, more than a week off: "Due by …".
    pub due_by: bool,
    /// The repeat's icon after it.
    pub repeat: bool,
    /// A bell after it: reminders on the start or the deadline.
    pub bell: bool,
}

/// [`WhenChip`] of `t` on `today`.
fn when_chip(t: &Obj, today: &str) -> Option<WhenChip> {
    if t.get("kind").and_then(Value::as_str) == Some("note") {
        return None;
    }
    let start = date_fact(t, "start", today);
    let deadline = date_fact(t, "deadline", today);
    let someday = start.is_none() && truthy(t.get("someday"));
    if start.is_none() && deadline.is_none() && !someday {
        return None;
    }
    let duration = whole(t.get("duration")).filter(|d| *d > 0);
    let time = start.as_ref().and_then(|s| s.time.as_deref());
    let ends = time
        .zip(duration)
        .and_then(|(time, d)| length::ends_at(time, d));
    let last_day = start
        .as_ref()
        .filter(|s| s.time.is_none())
        .zip(duration)
        .and_then(|(s, d)| length::last_day(&s.date, d, today));
    let left = deadline
        .as_ref()
        .map(|d| d.days)
        .filter(|d| (1..=7).contains(d));
    let due_by = start.is_none() && !someday && deadline.as_ref().is_some_and(|d| d.days > 7);
    let reminds = |k: &str| {
        t.get(k)
            .and_then(Value::as_array)
            .is_some_and(|a| !a.is_empty())
    };
    Some(WhenChip {
        ends,
        last_day,
        someday,
        left,
        due_by,
        repeat: truthy(t.get("repeat")),
        // A start's reminders need the start, a deadline's the deadline (`anyReminder`).
        bell: (start.is_some() && reminds("reminders"))
            || (deadline.is_some() && reminds("deadlineReminders")),
        start,
        deadline,
    })
}

/// A section of a list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SectionOption {
    /// Its id.
    pub id: String,
    /// Its name.
    pub name: String,
}

/// The common reminders to add (`ReminderPanel.svelte` `chips`, `full`, `tonight`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderChoices {
    /// Minutes from the date's time, or from midnight of its day without one
    /// (`TIMED_REMINDERS`, `ALL_DAY_REMINDERS`, or `eveningReminders` for tonight).
    pub chips: Vec<i64>,
    /// A This Evening task due today with no time: the chips are the evening's next hours.
    pub tonight: bool,
    /// As many as there may be (`MAX_REMINDERS`): no more to add.
    pub full: bool,
    /// How each chip is said, in the order of [`Self::chips`] (`reminderChipLabel`).
    pub words: Vec<ReminderWord>,
    /// Whether each chip is set (pressed: a tap takes it away), in the order of [`Self::chips`].
    pub on: Vec<bool>,
    /// The date they're before (the start's: the picker's, today's draft without one).
    pub due: Option<DateFact>,
}

/// Whether the stored offset `v` is `minutes` (stored as an integer or as a float, as the
/// automatic reminder is).
#[must_use]
pub fn is_offset(v: &Value, minutes: i64) -> bool {
    #[expect(clippy::cast_precision_loss, reason = "minutes, far below 2^53")]
    let m = minutes as f64;
    v.as_f64() == Some(m)
}

/// `schema.ts` `MAX_REMINDERS`.
pub const MAX_REMINDERS: usize = 10;
const HOUR: i64 = 60;
const DAY: i64 = 24 * HOUR;
/// `dates.ts` `TIMED_REMINDERS`.
pub const TIMED_REMINDERS: [i64; 7] = [0, -5, -15, -30, -HOUR, -2 * HOUR, -DAY];
/// `dates.ts` `ALL_DAY_REMINDERS`.
pub const ALL_DAY_REMINDERS: [i64; 4] = [
    9 * HOUR,
    -DAY + 9 * HOUR,
    -2 * DAY + 9 * HOUR,
    -7 * DAY + 9 * HOUR,
];

/// `dates.ts` `eveningReminders`: the evening's next full hours from 17:00, those still ahead
/// of `hour` (the local hour now); none after 22:00.
#[must_use]
pub fn evening_reminders(hour: i64) -> Vec<i64> {
    ((hour + 1).max(17)..=22)
        .take(4)
        .map(|h| h * HOUR)
        .collect()
}

/// `ReminderPanel.svelte`'s chips for the reminders `key` before `due`.
fn reminder_choices(t: &Obj, key: &str, due: Option<&Value>, cx: &Cx) -> ReminderChoices {
    let timed = due
        .and_then(|d| d.get("time"))
        .is_some_and(|v| truthy(Some(v)));
    let tonight = key == "reminders"
        && truthy(t.get("evening"))
        && !timed
        && due.and_then(|d| d.get("date")).and_then(Value::as_str) == Some(cx.today.as_str());
    let chips = if tonight {
        evening_reminders(cx.tz.local_hour(cx.now))
    } else if timed {
        TIMED_REMINDERS.to_vec()
    } else {
        ALL_DAY_REMINDERS.to_vec()
    };
    let words = chips
        .iter()
        .map(|&m| {
            if tonight {
                ReminderWord {
                    kind: ReminderKind::At,
                    amount: 0,
                    unit: AmountUnit::Minute,
                    time: Some(format!("{:02}:{:02}", m / HOUR, m % HOUR)),
                }
            } else {
                reminder_word(m, timed)
            }
        })
        .collect();
    let set = t.get(key).and_then(Value::as_array);
    let on = chips
        .iter()
        .map(|&m| set.is_some_and(|s| s.iter().any(|v| is_offset(v, m))))
        .collect();
    let due = if key == "reminders" {
        crate::features::when::picker_start(t, &cx.today).and_then(|s| {
            let time = s
                .get("time")
                .and_then(Value::as_str)
                .filter(|x| !x.is_empty());
            fact_on(s.get("date")?.as_str()?, time.map(str::to_owned), &cx.today)
        })
    } else {
        date_fact(t, "deadline", &cx.today)
    };
    ReminderChoices {
        chips,
        tonight,
        words,
        on,
        due,
        full: t
            .get(key)
            .and_then(Value::as_array)
            .is_some_and(|r| r.len() >= MAX_REMINDERS),
    }
}

/// The tasks the links in the `titles` (the task's, its checklist lines), the `body` and the comments point to, which the view has
/// (`task-links.svelte.ts` `find`), found in `index`: a new one reads every task.
#[cfg(feature = "markdown")]
fn linked_tasks(
    view: &ViewData,
    index: &mut LinkIndex,
    titles: &[&str],
    texts: &[&str],
) -> Vec<LinkedTask> {
    let mut codes: Vec<String> = Vec::new();
    let found = (titles
        .iter()
        .flat_map(|t| crate::markdown::title_task_codes(t)))
    .chain(texts.iter().flat_map(|t| crate::markdown::task_codes(t)));
    for code in found {
        if !codes.contains(&code) {
            codes.push(code);
        }
    }
    if codes.is_empty() {
        return Vec::new();
    }
    codes
        .into_iter()
        .filter_map(|code| {
            let id = index.task(&code, view)?;
            linked_task(view, &code, &id)
        })
        .collect()
}

/// Task `id`, linked to by `code`, as a chip shows it (`taskChip`).
#[cfg(feature = "markdown")]
pub(super) fn linked_task(view: &ViewData, code: &str, id: &str) -> Option<LinkedTask> {
    let t = view.tasks.get(id)?;
    Some(LinkedTask {
        title: super::arrange::plain_title(&text(t, "title").unwrap_or_default())
            .trim()
            .to_owned(),
        done: truthy(t.get("completedAt")) || truthy(t.get("deletedAt")),
        list_id: text(t, "listId")?,
        code: code.to_owned(),
        id: id.to_owned(),
    })
}

/// (Only the native notes editor draws chips: the Markdown is read with its feature.)
#[cfg(not(feature = "markdown"))]
fn linked_tasks(
    _view: &ViewData,
    _index: &mut LinkIndex,
    _titles: &[&str],
    _texts: &[&str],
) -> Vec<LinkedTask> {
    Vec::new()
}

/// `menu-model.ts` `day` and `tone`.
fn when(t: &Obj, today: &str) -> When {
    let date = |k: &str| {
        t.get(k)
            .and_then(|d| d.get("date"))
            .and_then(Value::as_str)
            .map(str::to_owned)
    };
    let (start, deadline) = (date("start"), date("deadline"));
    let open = !truthy(t.get("completedAt"));
    let evening = truthy(t.get("evening"));
    let tomorrow = ensydo_kernel::habits::shift_date(today, 1).ok();
    let day = match start.as_deref() {
        Some(d) if d == today => Some(if evening { "evening" } else { "today" }),
        Some(d) if Some(d) == tomorrow.as_deref() && !evening => Some("tomorrow"),
        _ => None,
    };
    let late = open
        && (start.as_deref().is_some_and(|d| d < today)
            || deadline.as_deref().is_some_and(|d| d <= today));
    let tone = if late {
        Some("late")
    } else if open && start.as_deref() == Some(today) {
        Some("now")
    } else {
        None
    };
    When {
        day: day.map(str::to_owned),
        tone: tone.map(str::to_owned),
        chip: when_chip(t, today),
    }
}

/// [`ensydo_kernel::activity::ActivityView`] over the view.
struct Activity<'a>(&'a ViewData);

impl ensydo_kernel::activity::ActivityView for Activity<'_> {
    fn task(&self, id: &str) -> Option<Obj> {
        self.0.tasks.get(id).cloned()
    }
    fn follows(&self, task_id: &str) -> Option<bool> {
        self.0.follows.get(task_id).and_then(Value::as_bool)
    }
    fn notify_level(&self, list_id: &str) -> Option<String> {
        self.0
            .notify_levels
            .get(list_id)
            .and_then(Value::as_str)
            .map(str::to_owned)
    }
}

/// An attachment of the view's (a task's or a comment's `attachments`).
fn attachment(a: &Obj) -> Option<Attachment> {
    let name = text(a, "name").unwrap_or_default();
    // One picked for a task that isn't added yet may come without.
    let media_type = text(a, "type")
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| ensydo_kernel::file_types::type_by_name(&name).to_owned());
    let size = whole(a.get("size"));
    let kind = attachment::kind_of(&name, &media_type);
    Some(Attachment {
        id: text(a, "id")?,
        kind,
        group: attachment::group_of(kind),
        label: attachment::type_label(&name, &media_type),
        size_word: size.map(attachment::size_word),
        added_at: text(a, "addedAt"),
        unread: text(a, "id").and_then(|id| {
            let read = a.get("textV").and_then(Value::as_f64);
            attachment::unread(&id, kind, &media_type, size, read)
        }),
        name,
        media_type,
        size,
    })
}

fn text(o: &Obj, key: &str) -> Option<String> {
    o.get(key).and_then(Value::as_str).map(str::to_owned)
}

fn objects<'a>(t: &'a Obj, key: &str) -> impl Iterator<Item = &'a Obj> {
    t.get(key)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
}

/// A non-negative whole number of a JSON number.
fn whole(v: Option<&Value>) -> Option<u64> {
    let v = v?;
    v.as_u64().or_else(|| {
        let f = v.as_f64().filter(|f| f.is_finite() && *f >= 0.0)?;
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "checked non-negative"
        )]
        Some(f as u64)
    })
}

/// `repeat-summary.ts` `nextDates`: the next `count` dates the rule falls on after the current
/// one (`start`, or today without one), as completing it would move it. Fewer when it ends first.
fn next_dates(rule: &Rule, start: &str, today: &str, count: i64) -> Vec<String> {
    let int = |key: &str| rule.get(key).and_then(Value::as_i64);
    let max = int("left").map_or(count, |left| count.min(left.saturating_sub(1)));
    let mut out = Vec::new();
    let Ok(stepped) = anchored(start, &dates_only(rule)) else {
        return out;
    };
    let Ok(mut date) = next_due(start, rule, today) else {
        return out;
    };
    let until = rule.get("until").and_then(Value::as_str);
    while i64::try_from(out.len()).unwrap_or(i64::MAX) < max {
        if until.is_some_and(|u| date.as_str() > u) {
            break;
        }
        out.push(date.clone());
        match next_occurrence(&date, &stepped) {
            Ok(d) => date = d,
            Err(_) => break,
        }
    }
    out
}

/// `ReminderPanel.svelte`'s list: the stored offsets before `due`, earliest first, each with the
/// moment it fires (`reminders.ts` `reminderAt`).
fn reminders(t: &Obj, key: &str, due: Option<&Value>, cx: &Cx) -> Vec<Reminder> {
    let due = due.filter(|d| d.is_object());
    let timed = due
        .and_then(|d| d.get("time"))
        .is_some_and(|v| truthy(Some(v)));
    let mut set: Vec<(f64, Number)> = t
        .get(key)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|v| match v {
            Value::Number(n) => Some((n.as_f64()?, n.clone())),
            _ => None,
        })
        .collect();
    set.sort_by(|a, b| a.0.total_cmp(&b.0));
    set.into_iter()
        .map(|(minutes, n)| {
            let at = due
                .map(|d| reminder_at(d, minutes, &cx.tz))
                .filter(|ms| ms.is_finite());
            #[expect(clippy::cast_possible_truncation, reason = "a finite time in ms")]
            let at = at.map(|ms| ms as i64);
            #[expect(clippy::cast_possible_truncation, reason = "a whole number of minutes")]
            let word = reminder_word(minutes.round() as i64, timed);
            #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
            let fires = at.and_then(|ms| {
                let ms = ms as f64;
                fact_on(&cx.tz.local_date(ms), Some(cx.tz.local_time(ms)), &cx.today)
            });
            Reminder {
                minutes: n,
                at,
                fires,
                word,
            }
        })
        .collect()
}

/// A Monday-first order of weekdays (`inWeekOrder`).
fn in_week_order(mut days: Vec<i64>) -> Vec<i64> {
    days.sort_by_key(|d| (d + 6) % 7);
    days
}

/// `RepeatPanel.svelte`'s and `repeat-summary.ts`'s facts of `rule` from `start`.
pub(crate) fn repeat_facts(rule: &Rule, start: &str, today: &str) -> RepeatFacts {
    use crate::features::when::{is_workdays, month_day, repeat_unit, rule_days};
    let freq = rule
        .get("freq")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let interval = rule.get("interval").and_then(Value::as_i64).unwrap_or(1);
    let workdays = is_workdays(Some(rule));
    let unit = serde_json::to_value(repeat_unit(Some(rule)))
        .ok()
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_default();
    let weekly = freq == "weekly";
    let own_days = rule
        .get("days")
        .and_then(Value::as_array)
        .is_some_and(|d| !d.is_empty());
    let from_done = rule.get("from").and_then(Value::as_str) == Some("done");
    let paused = truthy(rule.get("paused"));
    let next_line = if paused {
        "none"
    } else if from_done {
        if workdays {
            "workdayAfterDone"
        } else if weekly && own_days && interval == 1 {
            "daysAfterDone"
        } else {
            "afterDone"
        }
    } else {
        "dates"
    };
    let mut facts = RepeatFacts {
        unit,
        interval,
        workdays,
        days: if weekly {
            in_week_order(rule_days(rule, start))
        } else {
            Vec::new()
        },
        month_day: month_day(rule, start),
        last: truthy(rule.get("last")),
        from_done,
        end: if rule.contains_key("left") {
            "count"
        } else if rule.contains_key("until") {
            "date"
        } else {
            "never"
        }
        .to_owned(),
        until: rule.get("until").and_then(Value::as_str).map(str::to_owned),
        until_day: rule
            .get("until")
            .and_then(Value::as_str)
            .and_then(|d| fact_on(d, None, today)),
        own_days: if weekly {
            rule.get("days")
                .and_then(Value::as_array)
                .map(|d| d.iter().filter_map(Value::as_i64).collect())
                .unwrap_or_default()
        } else {
            Vec::new()
        },
        left: rule.get("left").and_then(Value::as_i64),
        paused,
        next_line: next_line.to_owned(),
        routine: false,
        freq,
    };
    facts.routine = super::routine_editor::can_have(&facts);
    facts
}

/// Only the first of the quick days that is the task's: on a Sunday tomorrow is next Monday too,
/// and two chosen days side by side read as two dates.
fn one_on(mut days: Vec<QuickDay>) -> Vec<QuickDay> {
    let first = days.iter().position(|d| d.on);
    for (i, day) in days.iter_mut().enumerate() {
        day.on = Some(i) == first;
    }
    days
}

/// The When picker's facts (`DueEditor.svelte`'s `tiles`, `deadlineTiles`, `countdown`, and
/// the repeat page's).
pub(crate) fn picker(t: &Obj, cx: &Cx) -> Picker {
    use crate::features::when::{next_weekday, picker_start};
    let today = cx.today.as_str();
    let start = picker_start(t, today);
    let draft = start.is_some() && !t.get("start").is_some_and(Value::is_object);
    let start_date = start
        .as_ref()
        .and_then(|s| s.get("date"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    let evening = truthy(t.get("evening"));
    let tomorrow = add_days(today, 1.0);
    let monday = next_weekday(1, today);
    let quick = [
        ("today", today.to_owned(), false),
        ("evening", today.to_owned(), true),
        ("tomorrow", tomorrow.clone(), false),
        ("nextWeek", monday.clone(), false),
    ]
    .into_iter()
    .map(|(kind, date, ev)| QuickDay {
        kind: kind.to_owned(),
        on: start_date.as_deref() == Some(date.as_str()) && ev == evening,
        date,
        note: None,
    })
    .collect();
    let quick = one_on(quick);
    let friday = next_weekday(5, &tomorrow);
    let deadline = t
        .get("deadline")
        .and_then(|d| d.get("date"))
        .and_then(Value::as_str);
    let deadline_quick = [
        ("today", today.to_owned()),
        ("tomorrow", tomorrow.clone()),
        ("friday", friday),
        ("nextWeek", monday),
    ]
    .into_iter()
    .map(|(kind, date)| QuickDay {
        kind: kind.to_owned(),
        on: deadline == Some(date.as_str()),
        note: Some(
            if date <= tomorrow {
                "weekday"
            } else {
                "dayMonth"
            }
            .to_owned(),
        ),
        date,
    })
    .collect();
    let deadline_quick = one_on(deadline_quick);
    let week_end = add_days(today, 7.0);
    let countdown = deadline
        .filter(|d| *d > today && *d <= week_end.as_str())
        .map(|d| days_between(today, d));
    let week = if cx.week_start == 0 {
        vec![0, 1, 2, 3, 4, 5, 6]
    } else {
        vec![1, 2, 3, 4, 5, 6, 0]
    };
    let repeat = t
        .get("repeat")
        .and_then(Value::as_object)
        .map(|r| repeat_facts(r, start_date.as_deref().unwrap_or(today), today));
    Picker {
        length: length::length(start.as_ref(), whole(t.get("duration")), today),
        start: start.map(Value::Object),
        draft,
        quick,
        deadline_quick,
        countdown,
        week,
        repeat,
    }
}

/// Days from `a` to `b` (`YYYY-MM-DD`).
fn days_between(a: &str, b: &str) -> i64 {
    let days = |d: &str| {
        let mut it = d.split('-').map(|p| p.parse::<i64>().unwrap_or(0));
        days_from_civil(
            it.next().unwrap_or(0),
            it.next().unwrap_or(0),
            it.next().unwrap_or(0),
        )
    };
    days(b) - days(a)
}

/// The card of task `id`, `None` when there's no such task.
///
/// Without a start the repeat's next dates count from today (`nextLine`'s default).
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, id: &str) -> Option<TaskCard> {
    build_with(view, cx, id, &mut LinkIndex::new())
}

/// [`build`], the tasks it links to found in `index` (the screens' own, kept up to date: a new one
/// reads every task for each change to an open task with a link in it, zQK6zDIE).
pub(super) fn build_with(
    view: &ViewData,
    cx: &Cx,
    id: &str,
    index: &mut LinkIndex,
) -> Option<TaskCard> {
    let t = view.tasks.get(id)?;
    Some(card_with(view, cx, id, t, index))
}

/// The card of task `t` (as the view has it), under id `id`: [`build`]'s, and a new task's card
/// before it's added ([`super::draft_card`]), whose `id` is in no view.
#[must_use]
pub fn card_of(view: &ViewData, cx: &Cx, id: &str, t: &Obj) -> TaskCard {
    card_with(view, cx, id, t, &mut LinkIndex::new())
}

fn card_with(view: &ViewData, cx: &Cx, id: &str, t: &Obj, index: &mut LinkIndex) -> TaskCard {
    let row = |t: &Obj| task_row(view, t, &cx.today, cx.me.as_deref());
    let repeat = t.get("repeat").filter(|v| truthy(Some(v))).cloned();
    let start_date = t
        .get("start")
        .and_then(Value::as_object)
        .and_then(|s| s.get("date"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    let next = match repeat.as_ref().and_then(Value::as_object) {
        Some(rule)
            if !truthy(rule.get("paused"))
                && rule.get("from").and_then(Value::as_str) != Some("done") =>
        {
            next_dates(
                rule,
                start_date.as_deref().unwrap_or(&cx.today),
                &cx.today,
                3,
            )
        }
        _ => Vec::new(),
    };
    let parent = text(t, "parent");
    let body = text(t, "body").unwrap_or_default();
    // The lists the app shows (`view.lists`): an archived or trashed list offers no sections.
    let sections: Vec<SectionOption> = text(t, "listId")
        .filter(|l| view.lists.iter().any(|x| x == l))
        .and_then(|l| view.all_lists.get(&l))
        .and_then(|l| l.fields.get("sections"))
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|s| {
            Some(SectionOption {
                id: s.get("id")?.as_str()?.to_owned(),
                name: s
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
            })
        })
        .collect();
    let section = text(t, "section")
        .filter(|_| !truthy(t.get("pinnedAt")))
        .and_then(|id| sections.iter().find(|s| s.id == id).cloned());
    let choices = reminder_choices(t, "reminders", t.get("start"), cx);
    // (A note has no assignee chip, as on the web.)
    let note = text(t, "kind").as_deref() == Some("note");
    // Someone else by their address when they have no profile name (TaskComments.svelte's
    // `nameOf(author, email)`, 0mn7OSZk); the user as before.
    let person = |user: &str| {
        if cx.me.as_deref() == Some(user) {
            members::person_of(view, user)
        } else {
            members::person_known(view, &cx.emails, user)
        }
    };
    let assignee = text(t, "assignee")
        .filter(|a| !a.is_empty() && !note)
        .map(|user| {
            let (name, avatar) = person(&user);
            Assignee {
                you: cx.me.as_deref() == Some(user.as_str()),
                id: user,
                name,
                avatar,
            }
        });
    let subtasks: Vec<TaskRow> = view
        .subtasks
        .get(id)
        .into_iter()
        .flatten()
        .filter(|_| !note)
        .filter_map(|s| view.tasks.get(s))
        .map(row)
        .collect();
    let wont_do = !note && !truthy(t.get("cancelled"));
    // The comments' indexes in `comments`.
    // (Nobody signed in: nothing is anyone's to read, as for the web's guest.)
    let unread = match cx.me.as_deref() {
        Some(me) => ensydo_kernel::tasks::unread_comments(t, Some(me)),
        None => Vec::new(),
    };
    let comment_at = |i: usize| {
        t.get("comments")
            .and_then(Value::as_array)
            .and_then(|a| a.get(i))
            .and_then(Value::as_object)
    };
    // (The description, then the comments.)
    let texts: Vec<&str> = std::iter::once(body.as_str())
        .chain(
            t.get("comments")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|c| c.get("body").and_then(Value::as_str)),
        )
        .collect();
    let titles: Vec<&str> = (t.get("title").and_then(Value::as_str).into_iter())
        .chain(objects(t, "checklist").filter_map(|c| c.get("text").and_then(Value::as_str)))
        .collect();
    TaskCard {
        wont_do,
        wont_do_asks: wont_do
            && !truthy(t.get("completedAt"))
            && truthy(t.get("repeat"))
            && truthy(t.get("start")),
        skip: !note
            && !truthy(t.get("completedAt"))
            && ensydo_kernel::repo::complete::skip_changes(t, cx.now, &cx.tz)
                .ok()
                .flatten()
                .is_some(),
        assignee,
        picker: picker(t, cx),
        // (The screens' to add: the settings record isn't in the view.)
        tag_colors: BTreeMap::new(),
        when: when(t, &cx.today),
        following: cx
            .me
            .as_deref()
            .is_some_and(|me| ensydo_kernel::activity::follows(&Activity(view), t, me)),
        view_only: false,
        trashed: truthy(t.get("deletedAt")),
        next_change_at: (choices.tonight && !choices.chips.is_empty()).then(|| {
            #[expect(clippy::cast_possible_truncation, reason = "ms, < 2^53")]
            let at = cx.tz.next_hour(cx.now) as i64;
            at
        }),
        reminder_choices: choices,
        deadline_reminder_choices: reminder_choices(t, "deadlineReminders", t.get("deadline"), cx),
        section,
        sections,
        row: row(t),
        linked: linked_tasks(view, index, &titles, &texts),
        body,
        checklist: check_items(t, false),
        checklist_done: check_items(t, true),
        checklist_mode: truthy(t.get("checklistMode")),
        checklist_progress: checklist_progress(t),
        checklist_allowed: !note,
        subtask_progress: (!subtasks.is_empty()).then(|| Progress {
            done: u32::try_from(subtasks.iter().filter(|s| s.done).count()).unwrap_or(u32::MAX),
            total: u32::try_from(subtasks.len()).unwrap_or(u32::MAX),
        }),
        subtasks,
        read_up_to: unread
            .last()
            .and_then(|&i| comment_at(i))
            .and_then(|c| text(c, "createdAt")),
        code: ensydo_kernel::links::link_code(id),
        comments: (0..t
            .get("comments")
            .and_then(Value::as_array)
            .map_or(0, Vec::len))
            .filter_map(|i| {
                let c = comment_at(i)?;
                let id = text(c, "id")?;
                let author = text(c, "author");
                let own = author.is_some() && author == cx.me;
                let (name, avatar) = person(author.as_deref().unwrap_or(""));
                Some(Comment {
                    code: ensydo_kernel::links::link_code(&id),
                    own,
                    unread: unread.contains(&i),
                    name,
                    avatar,
                    id,
                    author,
                    body: text(c, "body").unwrap_or_default(),
                    ago: text(c, "createdAt").and_then(|at| super::search::ago(&at, cx.now)),
                    created_at: text(c, "createdAt"),
                    edited_at: text(c, "editedAt"),
                    attachments: u32::try_from(objects(c, "attachments").count())
                        .unwrap_or(u32::MAX),
                    files: objects(c, "attachments")
                        .filter_map(attachment)
                        .map(|a| Attachment {
                            unread: a.unread.filter(|_| own),
                            ..a
                        })
                        .collect(),
                })
            })
            .collect(),
        draft: String::new(),
        comments_shown: false,
        former: Vec::new(),
        attachments: objects(t, "attachments").filter_map(attachment).collect(),
        repeat,
        next,
        reminders: reminders(t, "reminders", t.get("start"), cx),
        deadline_reminders: reminders(t, "deadlineReminders", t.get("deadline"), cx),
        duration: whole(t.get("duration")),
        created_by: text(t, "createdBy"),
        assigned_by: text(t, "assignedBy"),
        completed_by: text(t, "completedBy"),
        completed_at: text(t, "completedAt"),
        parent_done: parent
            .as_ref()
            .and_then(|p| view.tasks.get(p))
            .is_some_and(|p| truthy(p.get("completedAt"))),
        parent_list: parent
            .as_ref()
            .and_then(|p| view.tasks.get(p))
            .and_then(|p| text(p, "listId")),
        parent_title: parent
            .as_ref()
            .and_then(|p| view.tasks.get(p))
            .and_then(|p| text(p, "title")),
        parent,
    }
}
