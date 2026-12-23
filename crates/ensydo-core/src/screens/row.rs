//! A task as a row shows it (`apps/web` `TaskRow.svelte`): the facts, not the words. Dates come
//! as the date, the time and how many days from today, so the shell words them ("Tomorrow",
//! "3 days left") in the user's language; which one the row shows, its tone and its icons are
//! [`RowDate`].

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::sync::Arc;

use ensydo_kernel::dates::days_from_civil;
use ensydo_kernel::js::truthy;
use ensydo_kernel::tags::tag_key;
use ensydo_kernel::tasks::{Obj, SearchText, missed_deadline, search_text, unread_comments};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use ensydo_kernel::areas::{
    AreaList, DEFAULT_AREA, LabelGroup, SHARED_WITH_YOU, area_groups, list_labels,
};
use ensydo_types::protocol::{SpaceInfo, SpaceRole};

use super::arrange::{CardPart, CardParts};
use super::browse::listed_lists;
use super::list::sections_of;
use super::members::auto_tag_color;
use super::routine_move::{role_in, shared_in};
use super::search::ListMark;

/// A date of a task (`start` or `deadline`: `{ date, time }`), with its distance from today.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DateFact {
    /// `YYYY-MM-DD`.
    pub date: String,
    /// `HH:MM`, `None` for all day.
    pub time: Option<String>,
    /// Days from today: negative in the past, 0 today, 1 tomorrow.
    pub days: i64,
    /// How its day is said (`dates.ts` `dayLabel`).
    pub word: DayWord,
}

/// How a date's day is said (`dates.ts` `dayLabel`): the shell has the words and the locale's
/// formats, the core picks which.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DayWord {
    /// "Today".
    Today,
    /// "Tomorrow".
    Tomorrow,
    /// "Yesterday".
    Yesterday,
    /// Its weekday ("Monday"): in the next six days.
    Weekday,
    /// Day and month ("26 Dec"): this year.
    Date,
    /// Day, month and year ("3 Jan 2027"): another year.
    DateWithYear,
}

impl DayWord {
    /// The word for `date`, `days` from `today` (both `YYYY-MM-DD`).
    fn of(today: &str, date: &str, days: i64) -> Self {
        match days {
            0 => Self::Today,
            1 => Self::Tomorrow,
            -1 => Self::Yesterday,
            2..=6 => Self::Weekday,
            _ if date.get(..4) != today.get(..4) => Self::DateWithYear,
            _ => Self::Date,
        }
    }
}

/// How a row's date stands out (`TaskRow.svelte`): a start on an earlier day or a deadline today
/// or before, open, is `late` (red); a start today, open, is `today` (blue); else `plain`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Tone {
    /// Grey.
    Plain,
    /// Started today.
    Today,
    /// Started earlier, or the deadline is today or past.
    Late,
}

/// What a row says of the shown date.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Said {
    /// The day (and the time): `dueLabel`; a deadline counts down in its last week (`deadlineLabel`).
    Date,
    /// Only the time: a start on the day the page is about.
    Time,
    /// Nothing but its icons: a start on that day with no time, that repeats or reminds.
    Nothing,
}

/// The one date a row shows (`TaskRow.svelte` `meta`): the deadline once it's 3 days away or
/// closer, else the start.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RowDate {
    /// It's the deadline (an hourglass before it), else the start.
    pub deadline: bool,
    /// The date.
    pub date: DateFact,
    /// What's said of it.
    pub said: Said,
    /// Its colour.
    pub tone: Tone,
    /// The start's icon: the repeat's (it repeats), else a calendar (when the day is said).
    pub repeat: bool,
    /// A calendar before it.
    pub calendar: bool,
    /// A bell: reminders (a deadline's only when the start isn't shown).
    pub bell: bool,
    /// A deadline in its last week counts down: the days left ("3 days left", `deadlineLabel`).
    pub left: Option<i64>,
}

/// Done out of total, of subtasks and checklist lines (`actions.svelte.ts` `subtaskInfo`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// Done.
    pub done: u32,
    /// All.
    pub total: u32,
}

/// A task as a row shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskRow {
    /// The task's id.
    pub id: String,
    /// Its list.
    pub list_id: String,
    /// Its list's name (the Inbox's in the app's language).
    pub list_name: String,
    /// `"task"` or `"note"`.
    pub kind: String,
    /// Its title.
    pub title: String,
    /// Completed (won't-do included).
    pub done: bool,
    /// Completed as won't do.
    pub cancelled: bool,
    /// Has notes.
    pub has_notes: bool,
    /// 0 to 3.
    pub priority: i64,
    /// Pinned.
    pub pinned: bool,
    /// Its start.
    pub start: Option<DateFact>,
    /// Its deadline.
    pub deadline: Option<DateFact>,
    /// Its deadline has passed (`missedDeadline`).
    pub missed: bool,
    /// Started on an earlier day or past its deadline (`overdueTask`).
    pub overdue: bool,
    /// Flagged for this evening.
    pub evening: bool,
    /// Put off to Someday.
    pub someday: bool,
    /// Repeats.
    pub repeats: bool,
    /// Has reminders (on its start or its deadline).
    pub reminds: bool,
    /// Subtasks and checklist lines done of all, when it has any.
    pub progress: Option<Progress>,
    /// Its tags.
    pub tags: Vec<String>,
    /// Who it's assigned to (a user id).
    pub assignee: Option<String>,
    /// Its section's id.
    pub section: Option<String>,
    /// Its parent's id, for a subtask.
    pub parent: Option<String>,
    /// Comments.
    pub comments: u32,
    /// Comments by others not read yet (`unreadComments`).
    pub unread: u32,
    /// Attachments.
    pub attachments: u32,
    /// The date the row shows, `None` for none.
    pub when: Option<RowDate>,
    /// The first tag's colour as stored (`autoTagColor` of it until tags' own colours reach the
    /// core), `None` without tags.
    pub tag_color: Option<String>,
    /// The links in its title (`titleParts`), without the ones it has none: the shell draws them
    /// as their text, a link to one of the server's tasks as a chip (the screen's `linkedTasks`,
    /// [`super::Screens::shell_json`]).
    #[cfg(feature = "markdown")]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub title_links: Vec<crate::markdown::TitleLink>,
    /// Its list's icon and colour, for the list after the task's facts (`TaskRow.svelte`'s
    /// `ListIcon` in views that mix lists); `None` where the screen doesn't give it, or the list
    /// isn't known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub list_mark: Option<ListMark>,
    /// Its list's colour on the row, where the list asks for it (its `tint`, Edit list's "Show the
    /// list colour on its tasks"): `TaskRow.svelte`'s `list-tint` bar, which the web draws in
    /// views that mix lists (`model.svelte.ts` `tintOf`); `None` for none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tint: Option<String>,
    /// The area its list is in, said before the list's name where it isn't obvious which one
    /// ("Personal › Groceries", `areas.svelte.ts` `areaLabel`): `None` while there's one place
    /// for lists, for the Inbox, or where the screen doesn't give it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub area: Option<RowArea>,
    /// Its section's name (empty: untitled, the shell says so), on screens not grouped by
    /// section (`TaskRows.svelte`'s `showSection`, `model.svelte.ts` `sectionNameOf`): `None` for
    /// a pinned task, one without a known section, and on a list's own sections or a board.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub section_name: Option<String>,
}

/// The area a row's list is in (`areas.svelte.ts` `areaLabel`): one of the user's, or one of
/// the two the app names itself, which the shell words (`area_shared_with_you`, `area_default`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AreaName {
    /// An area of theirs (or a list from before areas that lists live in), by its name.
    Named {
        /// Its name.
        name: String,
    },
    /// Lists shared with the user alone, not filed into an area of theirs (`SHARED_WITH_YOU`).
    SharedWithYou,
    /// The first area while the user has none ("Personal", `DEFAULT_AREA`).
    Default,
}

/// Where a row's list lives, for its label ("Personal › Groceries", `areaLabel`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RowArea {
    /// The area.
    #[serde(flatten)]
    pub area: AreaName,
    /// The list's name as the label says it after the area, when that isn't the row's
    /// `listName`: a list inside a list from before areas ("Garden › Beds", `ListLabel.name`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub list_name: Option<String>,
}

/// What rows say of their lists and sections, worked out once for every list of a view (the
/// area labels need all of them, `listLabels`), not row by row.
#[derive(Debug, Default)]
pub(super) struct Looks {
    /// Each list's mark, area and tint, by its id.
    lists: BTreeMap<String, (ListMark, Option<RowArea>, Option<String>)>,
    /// Each section's name by its id, over the shown lists (`model.svelte.ts` `sectionNames`:
    /// a repeated id keeps the last).
    sections: BTreeMap<String, String>,
}

/// The [`Looks`] of `view`'s lists: their areas as the sidebar groups them
/// (`areas.svelte.ts` `sidebarAreas`: not a routine's list, nor one the user only watches;
/// `spaces` say which they own and which others are in) and labelled (`listLabels`).
pub(super) fn looks_of(view: &ViewData, spaces: &[SpaceInfo]) -> Looks {
    let area_lists: Vec<AreaList> = listed_lists(view)
        .into_iter()
        .filter(|l| role_in(spaces, &l.id) != SpaceRole::Viewer)
        .collect();
    let groups = area_groups(
        &area_lists,
        &mut |id| role_in(spaces, id) == SpaceRole::Owner,
        &mut |id| shared_in(spaces, id),
    );
    let label_groups: Vec<LabelGroup> = groups
        .iter()
        .map(|g| LabelGroup {
            key: g.key.clone(),
            area_name: g
                .area
                .and_then(|i| area_lists.get(i))
                .map(|a| a.name.clone()),
            lists: g
                .lists
                .iter()
                .filter_map(|(i, name)| area_lists.get(*i).map(|l| (l.id.clone(), name.clone())))
                .collect(),
        })
        .collect();
    let labels = list_labels(&label_groups);
    let lists = view
        .all_lists
        .keys()
        .map(|id| {
            let area = labels.get(id.as_str()).and_then(|label| {
                // `areaLabel`: an area without a name is none.
                let area = match label.area.as_deref().filter(|a| !a.is_empty())? {
                    SHARED_WITH_YOU => AreaName::SharedWithYou,
                    DEFAULT_AREA => AreaName::Default,
                    name => AreaName::Named {
                        name: name.to_owned(),
                    },
                };
                let own = list_name(view, id);
                Some(RowArea {
                    area,
                    list_name: Some(label.name.clone()).filter(|n| !n.is_empty() && *n != own),
                })
            });
            let tint = view
                .all_lists
                .get(id)
                .and_then(|l| l.fields.get("tint"))
                .and_then(Value::as_str)
                .filter(|t| !t.is_empty())
                .map(str::to_owned);
            (id.clone(), (ListMark::of(view, id), area, tint))
        })
        .collect();
    let mut sections = BTreeMap::new();
    for l in view.lists.iter().filter_map(|id| view.all_lists.get(id)) {
        for s in sections_of(&l.fields) {
            sections.insert(s.id, s.name);
        }
    }
    Looks { lists, sections }
}

/// Gives `row` (of task `t`) its list's look and area from `looks`, and with `sections` its
/// section's name (`sectionNameOf`: none for a pinned task).
fn dress(row: &mut TaskRow, t: &Obj, looks: &Looks, sections: bool) {
    if let Some((mark, area, tint)) = looks.lists.get(&row.list_id) {
        row.list_mark = Some(mark.clone());
        row.area.clone_from(area);
        row.tint.clone_from(tint);
    }
    if sections && !truthy(t.get("pinnedAt")) {
        row.section_name = row
            .section
            .as_deref()
            .filter(|s| !s.is_empty())
            .and_then(|s| looks.sections.get(s))
            .cloned();
    }
}

/// Days from `today` to `date` (both `YYYY-MM-DD`); `None` when either isn't a date.
#[must_use]
pub fn days_between(today: &str, date: &str) -> Option<i64> {
    Some(day_number(date)? - day_number(today)?)
}

fn day_number(date: &str) -> Option<i64> {
    let mut parts = date.splitn(3, '-').map(str::parse::<i64>);
    let (y, m, d) = (
        parts.next()?.ok()?,
        parts.next()?.ok()?,
        parts.next()?.ok()?,
    );
    ((1..=12).contains(&m) && (1..=31).contains(&d)).then(|| days_from_civil(y, m, d))
}

/// `t[key]` as a date fact, when it's a `{ date, time }` with a readable date.
pub(crate) fn date_fact(t: &Obj, key: &str, today: &str) -> Option<DateFact> {
    let due = t.get(key)?.as_object()?;
    let time = due
        .get("time")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    fact_on(due.get("date")?.as_str()?, time, today)
}

/// `date` (and `time`) as a date fact from `today`, when the date is readable.
pub(crate) fn fact_on(date: &str, time: Option<String>, today: &str) -> Option<DateFact> {
    let days = days_between(today, date)?;
    Some(DateFact {
        date: date.to_owned(),
        time,
        days,
        word: DayWord::of(today, date, days),
    })
}

fn text(t: &Obj, key: &str) -> Option<String> {
    t.get(key).and_then(Value::as_str).map(str::to_owned)
}

fn count(v: Option<&Value>) -> u32 {
    u32::try_from(v.and_then(Value::as_array).map_or(0, Vec::len)).unwrap_or(u32::MAX)
}

fn non_empty(v: Option<&Value>) -> bool {
    v.and_then(Value::as_array).is_some_and(|a| !a.is_empty())
}

/// A list's name as shown, `""` when it isn't known.
#[must_use]
pub fn list_name(view: &ViewData, list_id: &str) -> String {
    view.all_lists
        .get(list_id)
        .and_then(|l| l.fields.get("name"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

/// The progress of task `id`'s subtasks (not in the trash) alone.
fn subtasks_progress(view: &ViewData, id: &str) -> (u32, u32) {
    let (mut done, mut total) = (0_u32, 0_u32);
    for sub in view.subtasks.get(id).into_iter().flatten() {
        if let Some(s) = view.tasks.get(sub) {
            total = total.saturating_add(1);
            done = done.saturating_add(u32::from(truthy(s.get("completedAt"))));
        }
    }
    (done, total)
}

/// `row` as a board's card shows it, with only the `parts` below its title (`TaskRow.svelte`'s
/// `has(part)`): what's off is as if the task had none. The subtasks' count always shows.
pub(super) fn on_card(view: &ViewData, row: Row, parts: Option<CardParts>) -> Row {
    let Some(parts) = parts.filter(|p| *p != CardParts::all()) else {
        return row;
    };
    let mut r = Arc::unwrap_or_clone(row);
    if !parts.has(CardPart::Date) {
        r.when = None;
    }
    if !parts.has(CardPart::Tags) {
        r.tags = Vec::new();
        r.tag_color = None;
    }
    if !parts.has(CardPart::People) {
        r.assignee = None;
    }
    if !parts.has(CardPart::Counts) {
        let (done, total) = subtasks_progress(view, &r.id);
        r.progress = (total > 0).then_some(Progress { done, total });
        r.comments = 0;
        r.unread = 0;
        r.attachments = 0;
        r.has_notes = false;
    }
    Arc::new(r)
}

/// The progress of `t`: its subtasks and checklist lines.
fn progress(view: &ViewData, t: &Obj, id: &str) -> Option<Progress> {
    let (mut done, mut total) = subtasks_progress(view, id);
    for line in t
        .get("checklist")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        total = total.saturating_add(1);
        done = done.saturating_add(u32::from(truthy(line.get("done"))));
    }
    (total > 0).then_some(Progress { done, total })
}

/// The date a row shows (`TaskRow.svelte` `meta`): `on` is the day the page or group is about
/// (Today's, an Upcoming day's), where a start isn't said again.
fn row_date(
    t: &Obj,
    start: Option<&DateFact>,
    deadline: Option<&DateFact>,
    done: bool,
    on: Option<&str>,
) -> Option<RowDate> {
    let near = deadline.is_some_and(|d| d.days <= 3);
    let show_start = start.is_some() && !(deadline.is_some() && near);
    let repeats = truthy(t.get("repeat"));
    let start_reminds = non_empty(t.get("reminders"));
    let deadline_reminds = non_empty(t.get("deadlineReminders"));
    if let (true, Some(s)) = (show_start, start) {
        let same_day = on == Some(s.date.as_str());
        if same_day && s.time.is_none() && !repeats && !start_reminds && !deadline_reminds {
            return None;
        }
        let said = match (same_day, s.time.is_some()) {
            (false, _) => Said::Date,
            (true, true) => Said::Time,
            (true, false) => Said::Nothing,
        };
        let tone = match (done, s.days) {
            (false, d) if d < 0 => Tone::Late,
            (false, 0) => Tone::Today,
            _ => Tone::Plain,
        };
        return Some(RowDate {
            deadline: false,
            date: s.clone(),
            said,
            tone,
            repeat: repeats,
            calendar: !repeats && said != Said::Nothing,
            bell: start_reminds || deadline_reminds,
            left: None,
        });
    }
    let d = deadline?;
    Some(RowDate {
        deadline: true,
        date: d.clone(),
        said: Said::Date,
        tone: if !done && d.days <= 0 {
            Tone::Late
        } else {
            Tone::Plain
        },
        repeat: false,
        calendar: false,
        bell: deadline_reminds,
        left: (1..=7).contains(&d.days).then_some(d.days),
    })
}

/// The row of task `t` (a task object of `view.tasks`) on `today`; `me` reads its unread comments.
#[must_use]
pub fn task_row(view: &ViewData, t: &Obj, today: &str, me: Option<&str>) -> TaskRow {
    task_row_on(view, t, today, me, None)
}

/// [`task_row`] on a page or group about day `on` (Today's, an Upcoming day's): a start on it
/// isn't said again (`TaskRow.svelte` `viewDate`).
#[must_use]
pub fn task_row_on(
    view: &ViewData,
    t: &Obj,
    today: &str,
    me: Option<&str>,
    on: Option<&str>,
) -> TaskRow {
    let id = text(t, "id").unwrap_or_default();
    let list_id = text(t, "listId").unwrap_or_default();
    let done = truthy(t.get("completedAt"));
    let start = date_fact(t, "start", today);
    let deadline = date_fact(t, "deadline", today);
    let when = row_date(t, start.as_ref(), deadline.as_ref(), done, on);
    let tags: Vec<String> = t
        .get("tags")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|v| v.as_str().map(str::to_owned))
        .collect();
    let overdue =
        !done && (start.as_ref().is_some_and(|s| s.days < 0) || missed_deadline(t, today));
    TaskRow {
        list_name: list_name(view, &list_id),
        kind: text(t, "kind").unwrap_or_else(|| "task".into()),
        title: text(t, "title").unwrap_or_default(),
        #[cfg(feature = "markdown")]
        title_links: crate::markdown::title_links(&text(t, "title").unwrap_or_default()),
        done,
        cancelled: truthy(t.get("cancelled")),
        has_notes: t
            .get("body")
            .and_then(Value::as_str)
            .is_some_and(|b| !b.trim().is_empty()),
        priority: t.get("priority").and_then(Value::as_i64).unwrap_or(0),
        pinned: truthy(t.get("pinnedAt")),
        start,
        deadline,
        missed: missed_deadline(t, today),
        overdue,
        evening: truthy(t.get("evening")),
        someday: truthy(t.get("someday")),
        repeats: truthy(t.get("repeat")),
        reminds: non_empty(t.get("reminders")) || non_empty(t.get("deadlineReminders")),
        progress: progress(view, t, &id),
        tag_color: tags
            .first()
            .map(|tag| auto_tag_color(&tag_key(tag)).to_owned()),
        tags,
        when,
        assignee: text(t, "assignee"),
        section: text(t, "section"),
        parent: text(t, "parent"),
        comments: count(t.get("comments")),
        unread: u32::try_from(unread_comments(t, me).len()).unwrap_or(u32::MAX),
        attachments: count(t.get("attachments")),
        id,
        list_id,
        list_mark: None,
        tint: None,
        area: None,
        section_name: None,
    }
}

/// A task's row as the long screens share it (a list, a view, a board): one value for the same
/// task across screens and computes, so a change to one task doesn't make every row again.
pub type Row = Arc<TaskRow>;

/// Each task's row, kept between computes until its task changes (iwSTm6K1): the screens forget
/// the tasks a change touched (their parents among them: a row counts its subtasks), and every
/// row when it touched more or the day or the user is another. With them, each task's text as
/// search reads it (folded), so a letter typed doesn't fold every task's text again, and what
/// rows say of their lists ([`Looks`]), until more than tasks changed.
#[derive(Debug, Default)]
pub(super) struct RowCache {
    /// The day and the user the rows are of.
    at: Option<(String, Option<String>)>,
    rows: BTreeMap<String, Row>,
    /// Rows in a group about a day (Upcoming's days: [`task_row_on`]), with the day.
    on_days: BTreeMap<String, (String, Row)>,
    /// Rows on a page grouped by section, which don't name theirs ([`Rows::row_bare`]).
    bare: BTreeMap<String, Row>,
    /// The tasks' texts for search (of neither the day nor the user).
    texts: BTreeMap<String, Arc<SearchText>>,
    /// The lists' looks, made when first asked (of neither the day nor the user).
    looks: Option<Arc<Looks>>,
}

impl RowCache {
    /// Forgets the rows of `ids`.
    pub(super) fn forget<'a>(&mut self, ids: impl IntoIterator<Item = &'a str>) {
        for id in ids {
            self.rows.remove(id);
            self.on_days.remove(id);
            self.bare.remove(id);
            self.texts.remove(id);
        }
    }

    /// Forgets every row, and the lists' looks.
    pub(super) fn clear(&mut self) {
        self.rows.clear();
        self.on_days.clear();
        self.bare.clear();
        self.texts.clear();
        self.looks = None;
    }
}

/// Which row of a task: as most screens show it, in a group about a day, or on a page grouped by
/// section.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind<'d> {
    Plain,
    On(&'d str),
    Bare,
}

/// Where a screen gets its tasks' rows: made each time, or kept in a [`RowCache`].
pub(super) struct Rows<'a> {
    view: &'a ViewData,
    today: &'a str,
    me: Option<&'a str>,
    /// The stored spaces: which lists the user owns and which others are in ([`looks_of`]).
    spaces: &'a [SpaceInfo],
    cache: Option<&'a RefCell<RowCache>>,
    /// The lists' looks without a cache, made when first asked.
    looks: std::cell::OnceCell<Arc<Looks>>,
}

impl<'a> Rows<'a> {
    /// Rows made each time (as if the user owned every list and shared none: no spaces).
    pub(super) const fn fresh(view: &'a ViewData, today: &'a str, me: Option<&'a str>) -> Self {
        Self {
            view,
            today,
            me,
            spaces: &[],
            cache: None,
            looks: std::cell::OnceCell::new(),
        }
    }

    /// Rows kept in `cache`; `spaces` as stored.
    pub(super) const fn kept(
        view: &'a ViewData,
        today: &'a str,
        me: Option<&'a str>,
        spaces: &'a [SpaceInfo],
        cache: &'a RefCell<RowCache>,
    ) -> Self {
        Self {
            view,
            today,
            me,
            spaces,
            cache: Some(cache),
            looks: std::cell::OnceCell::new(),
        }
    }

    /// The lists' looks: the cache's, else made once for these rows.
    fn looks_in(&self, cache: Option<&mut RowCache>) -> Arc<Looks> {
        let make = || Arc::new(looks_of(self.view, self.spaces));
        match cache {
            Some(c) => Arc::clone(c.looks.get_or_insert_with(make)),
            None => Arc::clone(self.looks.get_or_init(make)),
        }
    }

    /// Task `t`'s row made now, not kept, with its list's look and (`sections`) its section's
    /// name: Today's rows, a search's.
    pub(super) fn make(&self, t: &Obj, on: Option<&str>, sections: bool) -> TaskRow {
        let looks = match self.cache.map(RefCell::try_borrow_mut) {
            Some(Ok(mut c)) => self.looks_in(Some(&mut c)),
            _ => self.looks_in(None),
        };
        let mut row = task_row_on(self.view, t, self.today, self.me, on);
        dress(&mut row, t, &looks, sections);
        row
    }

    /// Task `t`'s row.
    pub(super) fn row(&self, t: &Obj) -> Row {
        self.kind(t, Kind::Plain)
    }

    /// Task `t`'s row in a group about day `on` ([`task_row_on`]): kept apart from its plain row.
    pub(super) fn row_on(&self, t: &Obj, on: Option<&str>) -> Row {
        self.kind(t, on.map_or(Kind::Plain, Kind::On))
    }

    /// Task `t`'s row on a page grouped by section (a list's sections, a board), whose heading
    /// says the section: without its name.
    pub(super) fn row_bare(&self, t: &Obj) -> Row {
        self.kind(t, Kind::Bare)
    }

    fn kind(&self, t: &Obj, kind: Kind<'_>) -> Row {
        let on = match kind {
            Kind::On(day) => Some(day),
            Kind::Plain | Kind::Bare => None,
        };
        let make = |looks: &Looks| {
            let mut row = task_row_on(self.view, t, self.today, self.me, on);
            dress(&mut row, t, looks, kind != Kind::Bare);
            Arc::new(row)
        };
        let (Some(cache), Some(id)) = (self.cache, t.get("id").and_then(Value::as_str)) else {
            return make(&self.looks_in(None));
        };
        let Ok(mut cache) = cache.try_borrow_mut() else {
            return make(&self.looks_in(None));
        };
        let at = (self.today, self.me);
        if cache
            .at
            .as_ref()
            .is_none_or(|(day, me)| (day.as_str(), me.as_deref()) != at)
        {
            cache.rows.clear();
            cache.on_days.clear();
            cache.bare.clear();
            cache.at = Some((self.today.to_owned(), self.me.map(str::to_owned)));
        }
        let kept = match kind {
            Kind::Plain => cache.rows.get(id),
            Kind::Bare => cache.bare.get(id),
            Kind::On(day) => cache
                .on_days
                .get(id)
                .filter(|(d, _)| d == day)
                .map(|(_, r)| r),
        };
        if let Some(row) = kept {
            return Arc::clone(row);
        }
        let row = make(&self.looks_in(Some(&mut cache)));
        match kind {
            Kind::Plain => cache.rows.insert(id.to_owned(), Arc::clone(&row)),
            Kind::Bare => cache.bare.insert(id.to_owned(), Arc::clone(&row)),
            Kind::On(day) => cache
                .on_days
                .insert(id.to_owned(), (day.to_owned(), Arc::clone(&row)))
                .map(|(_, r)| r),
        };
        row
    }

    /// Task `t`'s text as search reads it (`searchText`).
    pub(super) fn text(&self, t: &Obj) -> Arc<SearchText> {
        let make = || Arc::new(search_text(t));
        let (Some(cache), Some(id)) = (self.cache, t.get("id").and_then(Value::as_str)) else {
            return make();
        };
        let Ok(mut cache) = cache.try_borrow_mut() else {
            return make();
        };
        if let Some(text) = cache.texts.get(id) {
            return Arc::clone(text);
        }
        let text = make();
        cache.texts.insert(id.to_owned(), Arc::clone(&text));
        text
    }
}

#[cfg(test)]
mod tests {
    use super::{DateFact, DayWord, RowDate, Said, Tone, days_between, row_date};
    use ensydo_kernel::tasks::Obj;
    use serde_json::json;

    fn task(v: &serde_json::Value) -> Obj {
        v.as_object().cloned().unwrap_or_default()
    }

    fn day(date: &str, time: Option<&str>, days: i64) -> DateFact {
        DateFact {
            date: date.into(),
            time: time.map(str::to_owned),
            days,
            word: DayWord::of("2026-12-16", date, days),
        }
    }

    #[test]
    fn days_are_said_as_day_label_says() {
        let t = "2026-12-16";
        assert_eq!(DayWord::of(t, "2026-12-16", 0), DayWord::Today);
        assert_eq!(DayWord::of(t, "2026-12-17", 1), DayWord::Tomorrow);
        assert_eq!(DayWord::of(t, "2026-12-15", -1), DayWord::Yesterday);
        assert_eq!(DayWord::of(t, "2026-12-22", 6), DayWord::Weekday);
        assert_eq!(DayWord::of(t, "2026-12-23", 7), DayWord::Date);
        assert_eq!(DayWord::of(t, "2026-12-10", -6), DayWord::Date);
        assert_eq!(DayWord::of(t, "2027-01-03", 18), DayWord::DateWithYear);
    }

    #[test]
    fn a_deadline_counts_down_in_its_last_week() {
        let t = task(&json!({}));
        let left = |d: i64| {
            row_date(&t, None, Some(&day("2026-12-20", None, d)), false, None)
                .unwrap()
                .left
        };
        assert_eq!(left(0), None);
        assert_eq!(left(1), Some(1));
        assert_eq!(left(7), Some(7));
        assert_eq!(left(8), None);
    }

    #[test]
    fn a_tags_colour_is_the_webs_automatic_one_of_its_key() {
        use super::{auto_tag_color, tag_key};
        // apps/web/src/lib/colors.ts autoTagColor(tagKey(tag)) on the same tags.
        assert_eq!(auto_tag_color(&tag_key("Travel")), "orange");
        assert_eq!(auto_tag_color(&tag_key("family")), "purple");
        assert_eq!(auto_tag_color(&tag_key("🏕️ camp")), "pink");
        assert_eq!(
            auto_tag_color(&tag_key("a-very-long-tag-name-that-overflows")),
            "purple"
        );
    }

    #[test]
    fn the_deadline_shows_once_three_days_away_else_the_start() {
        let t = task(&json!({}));
        let start = day("2026-12-20", None, 4);
        let far = day("2026-12-24", None, 8);
        let near = day("2026-12-19", None, 3);
        let shown =
            |d: Option<&DateFact>| row_date(&t, Some(&start), d, false, None).map(|r| r.deadline);
        assert_eq!(shown(Some(&far)), Some(false));
        assert_eq!(shown(Some(&near)), Some(true));
        let only = row_date(&t, None, Some(&far), false, None).unwrap();
        assert_eq!((only.deadline, only.tone), (true, Tone::Plain));
    }

    #[test]
    fn tones_late_today_and_done() {
        let t = task(&json!({}));
        let tone = |d: DateFact, done: bool| row_date(&t, Some(&d), None, done, None).unwrap().tone;
        assert_eq!(tone(day("2026-12-15", None, -1), false), Tone::Late);
        assert_eq!(tone(day("2026-12-16", None, 0), false), Tone::Today);
        assert_eq!(tone(day("2026-12-17", None, 1), false), Tone::Plain);
        assert_eq!(tone(day("2026-12-15", None, -1), true), Tone::Plain);
        let due = |d: DateFact, done: bool| row_date(&t, None, Some(&d), done, None).unwrap().tone;
        assert_eq!(due(day("2026-12-16", None, 0), false), Tone::Late);
        assert_eq!(due(day("2026-12-16", None, 0), true), Tone::Plain);
    }

    #[test]
    fn a_start_on_the_pages_day_says_only_its_time_or_icons() {
        let plain = task(&json!({}));
        let repeats = task(&json!({ "repeat": { "every": 1 } }));
        let today = Some("2026-12-16");
        let at_nine = day("2026-12-16", Some("09:00"), 0);
        let all_day = day("2026-12-16", None, 0);
        assert_eq!(row_date(&plain, Some(&all_day), None, false, today), None);
        let r = row_date(&plain, Some(&at_nine), None, false, today).unwrap();
        assert_eq!((r.said, r.calendar), (Said::Time, true));
        let r = row_date(&repeats, Some(&all_day), None, false, today).unwrap();
        assert_eq!((r.said, r.repeat, r.calendar), (Said::Nothing, true, false));
    }

    #[test]
    fn bells_follow_their_own_reminders() {
        let start_bell = task(&json!({ "reminders": [{ "at": "x" }] }));
        let deadline_bell = task(&json!({ "deadlineReminders": [{ "at": "x" }] }));
        let start = day("2026-12-20", None, 4);
        let near = day("2026-12-18", None, 2);
        // A start's reminder doesn't ring on the deadline shown in its place.
        let r: RowDate = row_date(&start_bell, Some(&start), Some(&near), false, None).unwrap();
        assert_eq!((r.deadline, r.bell), (true, false));
        let r = row_date(&deadline_bell, Some(&start), Some(&near), false, None).unwrap();
        assert_eq!((r.deadline, r.bell), (true, true));
        // The start rings for both.
        let r = row_date(&deadline_bell, Some(&start), None, false, None).unwrap();
        assert!(r.bell);
    }

    #[test]
    fn days_count_across_months_and_years() {
        assert_eq!(days_between("2026-12-31", "2027-01-01"), Some(1));
        assert_eq!(days_between("2026-03-01", "2026-02-28"), Some(-1));
        assert_eq!(days_between("2026-03-01", "later"), None);
    }
}

/// What rows say of their lists and sections: the mark, the area (`areaLabel`) and the section's
/// name only where the screen isn't grouped by section.
#[cfg(test)]
mod looks_tests {
    use std::cell::RefCell;

    use ensydo_kernel::view::{Record, ViewData, ViewOptions, project};
    use ensydo_types::protocol::SpaceInfo;
    use indexmap::IndexMap;
    use serde_json::{Value, json};

    use super::{AreaName, RowArea, RowCache, Rows, TaskRow, looks_of};
    use crate::screens::arrange::{Grouping, ViewConfig};
    use crate::screens::browse::ListIcon;
    use crate::screens::list::ListLook;
    use crate::screens::search::ListMark;
    use crate::screens::zone::Tz;
    use crate::screens::{Cx, Language, board, list, search, today};

    const TODAY: &str = "2026-12-15";

    fn rec(id: &str, space: &str, kind: &str, fields: &Value) -> Record {
        let payload = json!({ "type": kind, "schema": 4, "t": "00000000100aa", "fields": fields });
        Record {
            id: id.into(),
            space_id: space.into(),
            payload: payload.as_object().cloned(),
        }
    }

    fn list_rec(id: &str, order: &str, extra: &Value) -> Record {
        let mut fields = json!({ "name": id, "order": order, "deletedAt": null });
        for (k, v) in extra.as_object().unwrap() {
            fields[k] = v.clone();
        }
        rec(id, id, "list", &fields)
    }

    fn task(id: &str, list: &str, extra: &Value) -> Record {
        let mut fields = json!({ "kind": "task", "title": id, "order": id });
        for (k, v) in extra.as_object().unwrap() {
            fields[k] = v.clone();
        }
        rec(id, list, "item", &fields)
    }

    fn view_of(records: Vec<Record>) -> ViewData {
        let watched = IndexMap::new();
        project(
            records,
            &ViewOptions {
                inbox_name: "Inbox",
                me: Some("u1"),
                watched: &watched,
            },
        )
    }

    fn cx() -> Cx {
        Cx {
            now: 1_765_796_400_000.0,
            today: TODAY.into(),
            tz: Tz::named("Europe/Berlin"),
            me: Some("u1".into()),
            inbox_name: "Inbox".into(),
            language: Language::default(),
            week_start: 1,
            email: None,
        }
    }

    fn spaces(v: &Value) -> Vec<SpaceInfo> {
        serde_json::from_value(v.clone()).unwrap()
    }

    /// The Inbox, the areas Home and Work, Groceries in Home (sections Errands and Dairy), Gym
    /// in Work, and Club, someone else's, in none.
    fn records() -> Vec<Record> {
        vec![
            list_rec("inbox", "a0", &json!({ "inbox": true })),
            list_rec("home", "b0", &json!({ "name": "Home", "kind": "area" })),
            list_rec("work", "b1", &json!({ "name": "Work", "kind": "area" })),
            list_rec(
                "groceries",
                "c0",
                &json!({
                    "name": "Groceries", "parent": "home", "icon": "lucide:carrot",
                    "color": "green"
                }),
            ),
            rec(
                "s1",
                "groceries",
                "section",
                &json!({ "name": "Errands", "order": "a0" }),
            ),
            rec(
                "s2",
                "groceries",
                "section",
                &json!({ "name": "", "order": "a1" }),
            ),
            list_rec("gym", "c1", &json!({ "name": "Gym", "parent": "work" })),
            list_rec("club", "c2", &json!({ "name": "Club" })),
            task(
                "t1",
                "groceries",
                &json!({ "section": "s1", "start": { "date": TODAY, "time": null } }),
            ),
            task(
                "t2",
                "groceries",
                &json!({ "section": "s1", "pinnedAt": 5, "start": { "date": TODAY, "time": null } }),
            ),
            task("t3", "groceries", &json!({ "section": "s2" })),
            task(
                "t4",
                "inbox",
                &json!({ "start": { "date": TODAY, "time": null } }),
            ),
            task("t5", "club", &json!({})),
            task("t6", "gym", &json!({ "section": "gone" })),
        ]
    }

    fn rows_of<'a>(
        view: &'a ViewData,
        spaces: &'a [SpaceInfo],
        cache: &'a RefCell<RowCache>,
    ) -> Rows<'a> {
        Rows::kept(view, TODAY, Some("u1"), spaces, cache)
    }

    fn row(view: &ViewData, spaces: &[SpaceInfo], id: &str) -> TaskRow {
        let cache = RefCell::default();
        let rows = rows_of(view, spaces, &cache);
        (*rows.row(view.tasks.get(id).unwrap())).clone()
    }

    fn named(name: &str) -> Option<RowArea> {
        Some(RowArea {
            area: AreaName::Named { name: name.into() },
            list_name: None,
        })
    }

    #[test]
    fn a_row_names_its_lists_look_and_its_area_where_there_are_several() {
        let v = view_of(records());
        let r = row(&v, &[], "t1");
        assert_eq!(
            r.list_mark,
            Some(ListMark {
                icon: ListIcon::Lucide {
                    name: "carrot".into()
                },
                color: Some("green".into()),
                inbox: false,
            })
        );
        assert_eq!(r.area, named("Home"));
        assert_eq!(row(&v, &[], "t6").area, named("Work"));
        // Club has no area: it shows in the user's first one.
        assert_eq!(row(&v, &[], "t5").area, named("Home"));
        // The Inbox is in no area: its mark, no area.
        let inbox = row(&v, &[], "t4");
        assert_eq!(inbox.area, None);
        assert_eq!(
            inbox.list_mark,
            Some(ListMark {
                icon: ListIcon::of(None, true),
                color: None,
                inbox: true,
            })
        );
        let json = serde_json::to_value(&r).unwrap();
        assert_eq!(
            json["listMark"],
            json!({ "icon": { "kind": "lucide", "name": "carrot" }, "color": "green", "inbox": false })
        );
        assert_eq!(json["area"], json!({ "kind": "named", "name": "Home" }));
        assert_eq!(json["sectionName"], json!("Errands"));
        // And back.
        assert_eq!(serde_json::from_value::<TaskRow>(json).unwrap(), r);
    }

    #[test]
    fn a_row_carries_its_lists_tint_only_where_the_list_asks_for_it() {
        // Groceries shows its colour on its tasks (Edit list's switch, YAFjltcK); Gym doesn't.
        let mut r = records();
        r[3] = list_rec(
            "groceries",
            "c0",
            &json!({
                "name": "Groceries", "parent": "home", "icon": "lucide:carrot",
                "color": "green", "tint": "green"
            }),
        );
        let v = view_of(r);
        let tinted = row(&v, &[], "t1");
        assert_eq!(tinted.tint.as_deref(), Some("green"));
        assert_eq!(
            serde_json::to_value(&tinted).unwrap()["tint"],
            json!("green")
        );
        let plain = row(&v, &[], "t6");
        assert_eq!(plain.tint, None);
        assert!(serde_json::to_value(&plain).unwrap().get("tint").is_none());
    }

    #[test]
    fn with_one_place_for_lists_no_area_is_said() {
        let mut r = records();
        r.retain(|x| !["work", "gym", "t6"].contains(&x.id.as_str()));
        let v = view_of(r);
        assert_eq!(row(&v, &[], "t1").area, None);
        assert_eq!(row(&v, &[], "t5").area, None);
        assert!(row(&v, &[], "t1").list_mark.is_some());
        // No areas at all: lists are in Personal, the one place.
        let v = view_of(vec![
            list_rec("a", "a1", &json!({})),
            list_rec("b", "a2", &json!({})),
            task("t", "a", &json!({})),
        ]);
        assert_eq!(row(&v, &[], "t").area, None);
    }

    #[test]
    fn a_list_shared_with_you_alone_is_in_shared_with_you() {
        let v = view_of(records());
        let s = spaces(&json!([{ "id": "club", "kind": "list", "role": "editor", "members": 2 }]));
        let r = row(&v, &s, "t5");
        assert_eq!(
            r.area,
            Some(RowArea {
                area: AreaName::SharedWithYou,
                list_name: None
            })
        );
        assert_eq!(
            serde_json::to_value(&r).unwrap()["area"],
            json!({ "kind": "sharedWithYou" })
        );
        // Without areas, the user's own lists are in Personal, said as the default area.
        let v = view_of(vec![
            list_rec("mine", "a1", &json!({})),
            list_rec("club", "a2", &json!({})),
            task("t", "mine", &json!({})),
        ]);
        let r = row(&v, &s, "t");
        assert_eq!(r.area.as_ref().map(|a| &a.area), Some(&AreaName::Default));
        assert_eq!(
            serde_json::to_value(&r).unwrap()["area"],
            json!({ "kind": "default" })
        );
    }

    #[test]
    fn a_list_inside_a_list_from_before_areas_says_its_way() {
        let v = view_of(vec![
            list_rec("garden", "a1", &json!({ "name": "Garden" })),
            list_rec("beds", "a2", &json!({ "name": "Beds", "parent": "garden" })),
            list_rec("roses", "a3", &json!({ "name": "Roses", "parent": "beds" })),
            list_rec("home", "a4", &json!({ "name": "Home", "kind": "area" })),
            task("t1", "beds", &json!({})),
            task("t2", "roses", &json!({})),
        ]);
        assert_eq!(row(&v, &[], "t1").area, named("Garden"));
        let r = row(&v, &[], "t2");
        assert_eq!(r.list_name, "Roses");
        assert_eq!(
            r.area,
            Some(RowArea {
                area: AreaName::Named {
                    name: "Garden".into()
                },
                list_name: Some("Beds › Roses".into()),
            })
        );
        assert_eq!(
            serde_json::to_value(&r).unwrap()["area"],
            json!({ "kind": "named", "name": "Garden", "listName": "Beds › Roses" })
        );
        assert_eq!(looks_of(&v, &[]).lists.len(), 4);
    }

    #[test]
    fn section_names_show_only_where_the_screen_isnt_grouped_by_section() {
        let v = view_of(records());
        let c = cx();
        // Today: the section's name, not a pinned task's.
        let t = today::build(&v, &c, &|_| None, &ListLook::default());
        let all: Vec<&TaskRow> = t
            .pinned
            .iter()
            .chain(t.groups.iter().flat_map(|g| &g.rows))
            .collect();
        let by = |id: &str| all.iter().find(|r| r.id == id).copied().unwrap();
        assert_eq!(by("t1").section_name.as_deref(), Some("Errands"));
        assert_eq!(by("t1").area, named("Home"));
        assert_eq!(by("t2").section_name, None);
        assert_eq!(by("t4").section_name, None);
        // A plain row: an untitled section is said as empty, an unknown one not at all.
        assert_eq!(row(&v, &[], "t3").section_name.as_deref(), Some(""));
        assert_eq!(row(&v, &[], "t6").section_name, None);
        // The list by section: its sections' headings say it.
        let l = list::build(&v, &c, "groceries", &ListLook::default()).unwrap();
        assert!(!l.rows.is_empty());
        assert!(l.rows.iter().all(|r| r.task.section_name.is_none()));
        assert!(l.rows.iter().all(|r| r.task.list_mark.is_some()));
        // Grouped otherwise, its rows say their section.
        let by_priority = ListLook {
            view: Some(ViewConfig {
                group: Grouping::Priority,
                ..ViewConfig::LIST
            }),
            ..ListLook::default()
        };
        let l = list::build(&v, &c, "groceries", &by_priority).unwrap();
        let rows: Vec<_> = l.groups.iter().flat_map(|g| &g.rows).collect();
        let r1 = rows.iter().find(|r| r.task.id == "t1").unwrap();
        assert_eq!(r1.task.section_name.as_deref(), Some("Errands"));
        // A board's cards don't.
        let b = board::build(&v, &c, "groceries", &ListLook::default()).unwrap();
        assert!(
            b.columns
                .iter()
                .flat_map(|c| &c.rows)
                .all(|r| r.task.section_name.is_none())
        );
        // Search names the list, not the section.
        let s = search::build(&v, &c, "t1", &[]);
        let hit = s.tasks.iter().find(|h| h.row.id == "t1").unwrap();
        assert_eq!(
            (hit.row.area.clone(), hit.row.section_name.clone()),
            (named("Home"), None)
        );
    }

    #[test]
    fn looks_are_kept_until_the_cache_is_cleared() {
        let v = view_of(records());
        let cache = RefCell::<RowCache>::default();
        let rows = rows_of(&v, &[], &cache);
        let _ = rows.row(v.tasks.get("t1").unwrap());
        assert!(cache.borrow().looks.is_some());
        cache.borrow_mut().forget(["t1"]);
        assert!(cache.borrow().looks.is_some());
        cache.borrow_mut().clear();
        assert!(cache.borrow().looks.is_none());
    }

    #[test]
    fn rows_without_looks_keep_their_json() {
        let v = view_of(records());
        let plain = super::task_row(&v, v.tasks.get("t1").unwrap(), TODAY, Some("u1"));
        let json = serde_json::to_value(&plain).unwrap();
        for key in ["listMark", "area", "sectionName"] {
            assert!(json.get(key).is_none(), "{key}");
        }
    }
}
