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

use super::members::auto_tag_color;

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

/// The progress of `t`: its subtasks (not in the trash) and checklist lines.
fn progress(view: &ViewData, t: &Obj, id: &str) -> Option<Progress> {
    let (mut done, mut total) = (0_u32, 0_u32);
    for sub in view.subtasks.get(id).into_iter().flatten() {
        if let Some(s) = view.tasks.get(sub) {
            total = total.saturating_add(1);
            done = done.saturating_add(u32::from(truthy(s.get("completedAt"))));
        }
    }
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
    }
}

/// A task's row as the long screens share it (a list, a view, a board): one value for the same
/// task across screens and computes, so a change to one task doesn't make every row again.
pub type Row = Arc<TaskRow>;

/// Each task's row, kept between computes until its task changes (iwSTm6K1): the screens forget
/// the tasks a change touched (their parents among them: a row counts its subtasks), and every
/// row when it touched more or the day or the user is another. With them, each task's text as
/// search reads it (folded), so a letter typed doesn't fold every task's text again.
#[derive(Debug, Default)]
pub(super) struct RowCache {
    /// The day and the user the rows are of.
    at: Option<(String, Option<String>)>,
    rows: BTreeMap<String, Row>,
    /// Rows in a group about a day (Upcoming's days: [`task_row_on`]), with the day.
    on_days: BTreeMap<String, (String, Row)>,
    /// The tasks' texts for search (of neither the day nor the user).
    texts: BTreeMap<String, Arc<SearchText>>,
}

impl RowCache {
    /// Forgets the rows of `ids`.
    pub(super) fn forget<'a>(&mut self, ids: impl IntoIterator<Item = &'a str>) {
        for id in ids {
            self.rows.remove(id);
            self.on_days.remove(id);
            self.texts.remove(id);
        }
    }

    /// Forgets every row.
    pub(super) fn clear(&mut self) {
        self.rows.clear();
        self.on_days.clear();
        self.texts.clear();
    }
}

/// Where a screen gets its tasks' rows: made each time, or kept in a [`RowCache`].
pub(super) struct Rows<'a> {
    view: &'a ViewData,
    today: &'a str,
    me: Option<&'a str>,
    cache: Option<&'a RefCell<RowCache>>,
}

impl<'a> Rows<'a> {
    /// Rows made each time.
    pub(super) const fn fresh(view: &'a ViewData, today: &'a str, me: Option<&'a str>) -> Self {
        Self {
            view,
            today,
            me,
            cache: None,
        }
    }

    /// Rows kept in `cache`.
    pub(super) const fn kept(
        view: &'a ViewData,
        today: &'a str,
        me: Option<&'a str>,
        cache: &'a RefCell<RowCache>,
    ) -> Self {
        Self {
            view,
            today,
            me,
            cache: Some(cache),
        }
    }

    /// Task `t`'s row.
    pub(super) fn row(&self, t: &Obj) -> Row {
        self.row_on(t, None)
    }

    /// Task `t`'s row in a group about day `on` ([`task_row_on`]): kept apart from its plain row.
    pub(super) fn row_on(&self, t: &Obj, on: Option<&str>) -> Row {
        let make = || Arc::new(task_row_on(self.view, t, self.today, self.me, on));
        let (Some(cache), Some(id)) = (self.cache, t.get("id").and_then(Value::as_str)) else {
            return make();
        };
        let Ok(mut cache) = cache.try_borrow_mut() else {
            return make();
        };
        let at = (self.today, self.me);
        if cache
            .at
            .as_ref()
            .is_none_or(|(day, me)| (day.as_str(), me.as_deref()) != at)
        {
            cache.rows.clear();
            cache.on_days.clear();
            cache.at = Some((self.today.to_owned(), self.me.map(str::to_owned)));
        }
        let kept = match on {
            None => cache.rows.get(id),
            Some(day) => cache
                .on_days
                .get(id)
                .filter(|(d, _)| d == day)
                .map(|(_, r)| r),
        };
        if let Some(row) = kept {
            return Arc::clone(row);
        }
        let row = make();
        match on {
            None => cache.rows.insert(id.to_owned(), Arc::clone(&row)),
            Some(day) => cache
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
