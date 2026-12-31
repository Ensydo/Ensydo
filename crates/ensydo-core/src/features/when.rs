//! A task's dates and repeat, set from its card's When picker (YAFjltcK): the web's
//! `DueEditor.svelte` (its quick days, the calendar, the times, the deadline, Someday and Clear)
//! and `RepeatPanel.svelte` with `repeat-summary.ts`, as one change each. The shell sends what
//! was tapped; the change is worked out here from the task as stored, then written as the card's
//! `onchange` writes it (`actions.svelte.ts` `change`: `itemChanges`, `withDefaultReminder`, and a
//! new start ends a snooze).
//!
//! Each runs as a task on the engine and ends in one [`SyncOp::Done`] for [`Call::Batch`] with
//! the task's id when it wrote it, then a push soon. Vectors: `fixtures/when.fixture.json`,
//! written by `apps/web/src/lib/rust-when-fixtures.test.ts`.

use std::rc::Rc;

use ensydo_kernel::asking::CHOICES;
use ensydo_kernel::dates::{add_days, days_from_civil, utc_weekday};
use ensydo_kernel::js::truthy;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::repeat::{Rule, anchored, join_repeat, month_end, with_last};
use ensydo_kernel::repo::gone::id_here;
use ensydo_kernel::repo::items::{item_changes, update_item};
use ensydo_kernel::repo::settings::{default_reminder, with_default_reminder};
use ensydo_kernel::sync::storage::StorageAdapter as _;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::sync::{self, Call, Engine};
use crate::screens::Screens;
use crate::screens::length::parse_length;
use crate::screens::task::{MAX_REMINDERS, is_offset};
use crate::screens::when_text::{TypedWhen, read_when};

/// Which of a task's dates a time is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Which {
    /// Its start.
    Start,
    /// Its deadline.
    Deadline,
}

/// The repeat page's unit (`repeat-summary.ts` `RepeatUnit`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Unit {
    /// Never: no repeat.
    None,
    /// Every n days (or weekdays).
    Day,
    /// Every n weeks.
    Week,
    /// Every n months.
    Month,
    /// Every n years.
    Year,
}

/// How a repeat ends (`RepeatPanel.svelte`'s `end`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum End {
    /// Never.
    Never,
    /// On a date (`until`).
    Date,
    /// After a number of times (`left`).
    Count,
}

/// A change on the repeat page (`RepeatPanel.svelte`), to the task's rule as stored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "edit",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum RepeatEdit {
    /// A unit picked (`withUnit`): every 1 of it, keeping how it counts, ends and pauses. The
    /// shell sends it only for a unit other than the one it shows (`pickUnit`).
    Unit {
        /// The unit.
        unit: Unit,
    },
    /// One of the plain rules a phone's Repeat menu lists: every 1 of the unit (or every weekday),
    /// never ending; nothing of the rule before it is kept.
    Plain {
        /// The unit.
        unit: Unit,
        /// Every day: only Monday to Friday.
        #[serde(default)]
        workdays: bool,
    },
    /// Every day, or every weekday (`withDaily`).
    Daily {
        /// Monday to Friday.
        workdays: bool,
    },
    /// A weekday switched on or off (`toggleDay`): 0 Sunday … 6 Saturday.
    Day {
        /// The weekday.
        day: i64,
    },
    /// The month's day or its last day (`withLast`).
    Last {
        /// On the month's last day.
        on: bool,
    },
    /// Every one more or one fewer (`step`), from 1 to 999.
    Step {
        /// +1 or -1.
        by: i64,
    },
    /// Counted from the day it's completed (`setFromDone`).
    FromDone {
        /// On.
        on: bool,
    },
    /// How it ends (`setEnd`): a date 30 days after the start, or after 5 times.
    End {
        /// The end.
        end: End,
    },
    /// The end's date.
    Until {
        /// `YYYY-MM-DD`.
        date: String,
    },
    /// The end's count, from 1 to 9999.
    Left {
        /// How many times.
        count: i64,
    },
    /// Paused (`setPaused`).
    Paused {
        /// On.
        on: bool,
    },
}

/// What was tapped in the When picker (`DueEditor.svelte`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "edit",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Edit {
    /// A day picked in the calendar (`setStart`): keeps the time, out of Someday and This
    /// Evening.
    Start {
        /// `YYYY-MM-DD`.
        date: String,
    },
    /// A quick start, Today, This Evening, Tomorrow or Next week (`quick`).
    Quick {
        /// `YYYY-MM-DD`.
        date: String,
        /// This Evening.
        #[serde(default)]
        evening: bool,
    },
    /// A time for the start or the deadline, or all day (`setTime`): "one reminder" stays one
    /// across all day and timed.
    Time {
        /// Which date.
        which: Which,
        /// `HH:MM`; none: all day.
        time: Option<String>,
    },
    /// How long it takes (`phoneDuration`), or no length: a start set nowhere yet is today's.
    Length {
        /// In minutes; none: None.
        minutes: Option<u64>,
    },
    /// A length typed in words (the Custom tile, `parseDuration`): nothing while it reads as none.
    LengthTyped {
        /// The text as typed.
        text: String,
    },
    /// The Start time tile's ×: all day, and no length.
    ClearTime,
    /// A deadline picked (`setDeadline`, keeping its time), or taken away (`removeDeadline`).
    Deadline {
        /// `YYYY-MM-DD`; none: no deadline.
        date: Option<String>,
    },
    /// Someday: no start, nor what needs one (`setSomeday`).
    Someday,
    /// "No date" (a phone's When menu): no start, nor what needs one; the deadline stays.
    NoStart,
    /// Clear: every date taken away (`clear`).
    Clear,
    /// A change on the repeat page.
    Repeat {
        /// The change.
        change: RepeatEdit,
    },
    /// A reminder before the start or the deadline set or taken away (`ReminderPanel.svelte`
    /// `toggle`, its ×): at most `MAX_REMINDERS`.
    Reminder {
        /// Before which date.
        which: Which,
        /// Minutes from the date's time, or from midnight of its day without one.
        minutes: i64,
        /// Set (true) or taken away.
        on: bool,
    },
    /// Every reminder before the start or the deadline taken away (the Reminder tile's ×).
    ClearReminders {
        /// Before which date.
        which: Which,
    },
    /// "Ask until it's done" (BgjFBfdv): its reminders come back until it's done or put off.
    AskEvery {
        /// How often, in minutes; none: they come once.
        minutes: Option<i64>,
    },
    /// A date typed in words (`applyTyped`): sets what it reads as (`screens::when_text`) and
    /// nothing else; nothing while it isn't all date.
    Typed {
        /// The text as typed.
        text: String,
    },
}

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "camelCase")]
pub enum Event {
    /// An edit of task `id`'s dates.
    Edit {
        /// The time (ms).
        now: i64,
        /// The task.
        id: String,
        /// What was tapped.
        #[serde(flatten)]
        edit: Edit,
    },
}

/// Handles an [`Event`]: starts the write on the engine.
pub fn update(screens: &Screens, host: &mut sync::Host, event: Event, fx: &mut Effects<'_>) {
    let Event::Edit { now, id, edit } = event;
    let cx = screens.cx_at(now);
    let today = cx.today.clone();
    // Typed text is read here, in the user's zone and language; the write applies the reading.
    let edit = match edit {
        Edit::Typed { text } => match read_when(&text, now, &cx) {
            Some(typed) => Applied::Typed(typed),
            None => return,
        },
        edit => Applied::Edit(edit),
    };
    drop(cx);
    host.run_edit(now, fx, move |engine| async move {
        let mut id = id;
        let done = match engine {
            Some(engine) => match id_here(&engine, &id).await {
                Ok(here) => {
                    id = here;
                    run(&engine, &id, &edit, &today).await
                }
                Err(e) => Err(e.to_string()),
            },
            None => Err("the engine isn't open".to_owned()),
        };
        let (wrote, error) = match done {
            Ok(true) => (vec![id], None),
            Ok(false) => (Vec::new(), None),
            Err(e) => (Vec::new(), Some(e)),
        };
        let pushes = !wrote.is_empty();
        let mut out = vec![Effect::Sync(SyncOp::Done {
            call: Call::Batch {
                ids: wrote,
                undo: None,
                undid: None,
            },
            error,
        })];
        if pushes {
            out.push(Effect::Sync(SyncOp::PushSoon));
        }
        out
    });
}

/// The engine task: true when it wrote the task.
async fn run(engine: &Rc<Engine>, id: &str, edit: &Applied, today: &str) -> Result<bool, String> {
    let engine = engine.as_ref();
    let record = engine.storage.get(id).await.map_err(|e| e.to_string())?;
    let Some(stored) = record
        .and_then(|r| r.payload)
        .filter(|p| p.get("type").and_then(Value::as_str) == Some("item"))
        .and_then(|p| p.get("fields").and_then(Value::as_object).cloned())
        .filter(|f| !truthy(f.get("deletedAt")))
    else {
        return Ok(false);
    };
    let task = as_viewed(&stored);
    let changed = match edit {
        Applied::Edit(edit) => changes(&task, edit, today),
        Applied::Typed(typed) => typed_changes(&task, typed, today),
    };
    let Some(changes) = changed else {
        return Ok(false);
    };
    let reminder = default_reminder(engine).await.map_err(|e| e.to_string())?;
    update_item(engine, id, written(&task, changes, &reminder))
        .await
        .map_err(|e| e.to_string())?;
    Ok(true)
}

/// An edit as the write applies it: typed text already read.
enum Applied {
    /// A tap's edit.
    Edit(Edit),
    /// What typed text reads as.
    Typed(TypedWhen),
}

/// The changes typed text makes to `task` (`DueEditor.svelte` `applyTyped`): Someday, or the start
/// it names (out of Someday, This Evening or not, its repeat) and/or the deadline, nothing else.
#[must_use]
pub fn typed_changes(task: &Obj, typed: &TypedWhen, today: &str) -> Option<Obj> {
    let TypedWhen::Dates {
        start,
        evening,
        repeat,
        deadline,
    } = typed
    else {
        return changes(task, &Edit::Someday, today);
    };
    let mut c = Obj::new();
    if let Some(s) = start {
        c.insert("start".into(), json!({ "date": s.date, "time": s.time }));
        c.insert("someday".into(), Value::Bool(false));
        c.insert("evening".into(), Value::Bool(*evening));
        if let Some(r) = repeat {
            c.insert("repeat".into(), r.clone());
        }
    }
    if let Some(d) = deadline {
        c.insert("deadline".into(), json!({ "date": d.date, "time": d.time }));
    }
    (!c.is_empty()).then_some(c)
}

/// A task's stored fields as the view has them: `repeat` and `repeatEnd` as one rule.
#[must_use]
pub fn as_viewed(stored: &Obj) -> Obj {
    let mut task = stored.clone();
    let rule = |k: &str| stored.get(k).and_then(Value::as_object);
    let repeat = join_repeat(rule("repeat"), rule("repeatEnd"));
    task.shift_remove("repeatEnd");
    task.insert("repeat".into(), repeat.map_or(Value::Null, Value::Object));
    task
}

/// What the card's `onchange` writes for `changes` to `task` (as the view has it): a new start
/// ends a snooze (`TaskDetailFooter.svelte`), then `actions.svelte.ts` `change`: `itemChanges`
/// and `withDefaultReminder` with the user's automatic reminder `reminder`.
#[must_use]
pub fn written(task: &Obj, mut changes: Obj, reminder: &Value) -> Obj {
    if changes.contains_key("start") {
        changes.insert("snoozedUntil".into(), Value::Null);
    }
    with_default_reminder(Some(task), &item_changes(task, &changes), Some(reminder))
}

/// A date of the task (`start` or `deadline`) when it has one.
fn due<'t>(task: &'t Obj, key: &str) -> Option<&'t Obj> {
    task.get(key).and_then(Value::as_object)
}

/// A due's time, `null` when all day.
fn time_of(due: Option<&Obj>) -> Value {
    due.and_then(|d| d.get("time"))
        .filter(|t| !t.is_null())
        .cloned()
        .unwrap_or(Value::Null)
}

/// The start the picker works from (`DueEditor.svelte` `start`): the task's, or Today as a
/// draft when it has none and isn't put off to Someday.
#[must_use]
pub fn picker_start(task: &Obj, today: &str) -> Option<Obj> {
    if let Some(s) = due(task, "start") {
        return Some(s.clone());
    }
    (!truthy(task.get("someday"))).then(|| obj(json!({ "date": today, "time": null })))
}

fn obj(v: Value) -> Obj {
    match v {
        Value::Object(o) => o,
        _ => Obj::new(),
    }
}

/// The changes `edit` makes to `task` (as the view has it), as `DueEditor.svelte`'s `onchange`
/// gets them (the draft's start brought along); `None` when it changes nothing.
#[must_use]
pub fn changes(task: &Obj, edit: &Edit, today: &str) -> Option<Obj> {
    let start = picker_start(task, today);
    let start_date = start
        .as_ref()
        .and_then(|s| s.get("date"))
        .and_then(Value::as_str);
    let reminders = |k: &str| task.get(k).and_then(Value::as_array).map_or(0, Vec::len);
    let c = match edit {
        Edit::Start { date } => json!({
            "start": { "date": date, "time": time_of(start.as_ref()) },
            "someday": false,
            "evening": false,
        }),
        Edit::Quick { date, evening } => json!({
            "start": { "date": date, "time": time_of(start.as_ref()) },
            "someday": false,
            "evening": evening,
        }),
        Edit::Time { which, time } => {
            let (before, kept, key, rkey) = match which {
                Which::Start => (start.as_ref(), reminders("reminders"), "start", "reminders"),
                Which::Deadline => (
                    due(task, "deadline"),
                    reminders("deadlineReminders"),
                    "deadline",
                    "deadlineReminders",
                ),
            };
            let date = before
                .and_then(|b| b.get("date"))
                .cloned()
                .unwrap_or_else(|| Value::from(today));
            let timed = time.as_deref().is_some_and(|t| !t.is_empty());
            let mut c = Obj::new();
            c.insert(key.into(), json!({ "date": date, "time": time }));
            // Reminders mean something else with and without a time; keep "one reminder".
            if timed != truthy(before.and_then(|b| b.get("time"))) && kept > 0 {
                c.insert(rkey.into(), json!([if timed { 0 } else { 9 * 60 }]));
            }
            Value::Object(c)
        }
        Edit::Length { minutes } => json!({ "duration": minutes }),
        Edit::LengthTyped { text } => json!({ "duration": parse_length(text)? }),
        Edit::ClearTime => {
            let timed = truthy(start.as_ref().and_then(|s| s.get("time")));
            let all_day = Edit::Time {
                which: Which::Start,
                time: None,
            };
            let mut c = timed
                .then(|| changes(task, &all_day, today))
                .flatten()
                .unwrap_or_default();
            c.insert("duration".into(), Value::Null);
            Value::Object(c)
        }
        Edit::Deadline { date: Some(date) } => json!({
            "deadline": { "date": date, "time": time_of(due(task, "deadline")) },
        }),
        Edit::Deadline { date: None } => json!({ "deadline": null, "deadlineReminders": [] }),
        Edit::Someday => json!({ "start": null, "reminders": [], "repeat": null, "someday": true }),
        Edit::NoStart => {
            json!({ "start": null, "reminders": [], "repeat": null, "someday": false })
        }
        Edit::Clear => json!({
            "start": null,
            "reminders": [],
            "repeat": null,
            "someday": false,
            "deadline": null,
            "deadlineReminders": [],
        }),
        Edit::Repeat { change } => {
            let rule = task.get("repeat").and_then(Value::as_object);
            let next = repeat_edit(rule, change, start_date, today)?;
            let mut c = Obj::new();
            // A rule on the month's last day moves the start there, so this occurrence is on it.
            let last = next.as_ref().is_some_and(|r| truthy(r.get("last")));
            if let (true, Some(s), Some(date)) = (last, start.as_ref(), start_date)
                && let Ok(end) = month_end(date)
                && end != date
            {
                let mut moved = s.clone();
                moved.insert("date".into(), Value::from(end));
                c.insert("start".into(), Value::Object(moved));
            }
            c.insert("repeat".into(), next.map_or(Value::Null, Value::Object));
            Value::Object(c)
        }
        Edit::Reminder { which, minutes, on } => {
            let key = match which {
                Which::Start => "reminders",
                // A deadline's reminders need the deadline.
                Which::Deadline if due(task, "deadline").is_none() => return None,
                Which::Deadline => "deadlineReminders",
            };
            let mut set: Vec<Value> = task
                .get(key)
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let has = |v: &Value| is_offset(v, *minutes);
            let had = set.iter().any(has);
            match (on, had) {
                (true, false) if set.len() < MAX_REMINDERS => set.push(Value::from(*minutes)),
                (false, true) => set.retain(|v| !has(v)),
                _ => return None,
            }
            let mut c = Obj::new();
            c.insert(key.into(), Value::Array(set));
            Value::Object(c)
        }
        Edit::AskEvery { minutes } => {
            // Only what the apps offer: a stray number isn't written into the task.
            let minutes = minutes.filter(|m| CHOICES.contains(m));
            json!({ "askEvery": minutes })
        }
        // Read with the user's context in `update` ([`typed_changes`]).
        Edit::Typed { .. } => return None,
        Edit::ClearReminders { which } => {
            let key = match which {
                Which::Start => "reminders",
                Which::Deadline => "deadlineReminders",
            };
            if task
                .get(key)
                .and_then(Value::as_array)
                .is_none_or(Vec::is_empty)
            {
                return None;
            }
            let mut c = Obj::new();
            c.insert(key.into(), json!([]));
            Value::Object(c)
        }
    };
    let mut c = obj(c);
    // What needs a start brings the draft's along (`onchange`'s NEEDS_START).
    let needs = ["reminders", "repeat", "duration", "evening"]
        .iter()
        .any(|k| c.contains_key(*k));
    if due(task, "start").is_none()
        && let Some(draft) = start.filter(|_| needs)
        && !c.contains_key("start")
        && !c.contains_key("someday")
    {
        let mut with = Obj::new();
        with.insert("start".into(), Value::Object(draft));
        with.insert("someday".into(), Value::Bool(false));
        with.extend(c);
        c = with;
    }
    Some(c)
}

const WORKDAYS: [i64; 5] = [1, 2, 3, 4, 5];

/// The weekday of a `YYYY-MM-DD` date, 0 Sunday … 6 Saturday.
#[must_use]
pub fn weekday_of(date: &str) -> i64 {
    let mut it = date.split('-').map(|p| p.parse::<i64>().unwrap_or(0));
    let (y, m, d) = (
        it.next().unwrap_or(0),
        it.next().unwrap_or(0),
        it.next().unwrap_or(0),
    );
    utc_weekday(days_from_civil(y, m, d))
}

/// `dates.ts` `nextWeekday`: the next `weekday` (0 Sunday … 6 Saturday) after `today`, a week
/// on when `today` is one.
#[must_use]
pub fn next_weekday(weekday: i64, today: &str) -> String {
    let ahead = i32::try_from((weekday - weekday_of(today)).rem_euclid(7)).unwrap_or(0);
    add_days(today, f64::from(if ahead == 0 { 7 } else { ahead }))
}

fn freq(rule: &Rule) -> &str {
    rule.get("freq").and_then(Value::as_str).unwrap_or_default()
}

fn interval(rule: &Rule) -> i64 {
    rule.get("interval").and_then(Value::as_i64).unwrap_or(1)
}

fn days(rule: &Rule) -> Vec<i64> {
    rule.get("days")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_i64)
        .collect()
}

/// `repeat-summary.ts` `isWorkdays`: Monday to Friday, every week.
#[must_use]
pub fn is_workdays(rule: Option<&Rule>) -> bool {
    rule.is_some_and(|r| {
        let d = days(r);
        freq(r) == "weekly"
            && interval(r) == 1
            && d.len() == 5
            && WORKDAYS.iter().all(|w| d.contains(w))
    })
}

/// `repeat-summary.ts` `repeatUnit`: the unit a rule is in; weekly Mon–Fri shows as a day rule.
#[must_use]
pub fn repeat_unit(rule: Option<&Rule>) -> Unit {
    let Some(r) = rule else {
        return Unit::None;
    };
    if is_workdays(rule) {
        return Unit::Day;
    }
    match freq(r) {
        "daily" => Unit::Day,
        "weekly" => Unit::Week,
        "monthly" => Unit::Month,
        "yearly" => Unit::Year,
        _ => Unit::None,
    }
}

/// `kept`: what a rule keeps when another unit is picked: how it counts, when it ends, the pause.
fn kept(rule: Option<&Rule>, into: &mut Rule) {
    for k in ["from", "until", "left", "paused"] {
        if let Some(v) = rule.and_then(|r| r.get(k)) {
            into.insert(k.into(), v.clone());
        }
    }
}

/// `repeat-summary.ts` `withUnit`.
#[must_use]
pub fn with_unit(rule: Option<&Rule>, unit: Unit) -> Option<Rule> {
    let f = match unit {
        Unit::None => return None,
        Unit::Day => "daily",
        Unit::Week => "weekly",
        Unit::Month => "monthly",
        Unit::Year => "yearly",
    };
    let mut out = obj(json!({ "freq": f, "interval": 1 }));
    kept(rule, &mut out);
    Some(out)
}

/// `repeat-summary.ts` `withDaily`.
#[must_use]
pub fn with_daily(rule: Option<&Rule>, workdays: bool) -> Rule {
    let mut out = if workdays {
        obj(json!({ "freq": "weekly", "interval": 1, "days": WORKDAYS }))
    } else {
        obj(json!({ "freq": "daily", "interval": 1 }))
    };
    kept(rule, &mut out);
    out
}

/// `repeat-summary.ts` `ruleDays`: the weekdays a weekly rule falls on, its own or the start's.
#[must_use]
pub fn rule_days(rule: &Rule, start: &str) -> Vec<i64> {
    let d = days(rule);
    if d.is_empty() {
        vec![weekday_of(start)]
    } else {
        d
    }
}

/// `repeat-summary.ts` `toggleDay`: one day always stays on, and the start's own day alone is
/// stored as no days.
#[must_use]
pub fn toggle_day(rule: &Rule, day: i64, start: &str) -> Rule {
    let d = rule_days(rule, start);
    let on = d.contains(&day);
    if on && d.len() == 1 {
        return rule.clone();
    }
    let next: Vec<i64> = if on {
        d.into_iter().filter(|x| *x != day).collect()
    } else {
        let mut n = d;
        n.push(day);
        n.sort_unstable();
        n
    };
    let mut rest = rule.clone();
    rest.shift_remove("days");
    if !(next.len() == 1 && next.first() == Some(&weekday_of(start))) {
        rest.insert("days".into(), json!(next));
    }
    rest
}

/// `repeat-summary.ts` `monthDay`: the day of the month a monthly rule keeps to.
#[must_use]
pub fn month_day(rule: &Rule, start: &str) -> i64 {
    anchored(start, rule)
        .ok()
        .and_then(|r| r.get("day").and_then(Value::as_i64))
        .unwrap_or_else(|| {
            start
                .split('-')
                .nth(2)
                .and_then(|d| d.parse().ok())
                .unwrap_or(1)
        })
}

/// The rule `change` makes of `rule` (`RepeatPanel.svelte`); `None` (the outer) when it changes
/// nothing. `start` is the picker's start date, today's without one.
fn repeat_edit(
    rule: Option<&Rule>,
    change: &RepeatEdit,
    start: Option<&str>,
    today: &str,
) -> Option<Option<Rule>> {
    let start = start.unwrap_or(today);
    let with = |k: &str, v: Value| {
        let mut r = rule?.clone();
        r.insert(k.into(), v);
        Some(Some(r))
    };
    match change {
        RepeatEdit::Unit { unit } => Some(with_unit(rule, *unit)),
        RepeatEdit::Plain {
            unit: Unit::Day,
            workdays,
        } => Some(Some(with_daily(None, *workdays))),
        RepeatEdit::Plain { unit, .. } => Some(with_unit(None, *unit)),
        RepeatEdit::Daily { workdays } => Some(Some(with_daily(rule, *workdays))),
        RepeatEdit::Day { day } => Some(Some(toggle_day(rule?, *day, start))),
        RepeatEdit::Last { on } => Some(Some(with_last(rule?, *on))),
        RepeatEdit::Step { by } => {
            let now = interval(rule?);
            let next = now.saturating_add(*by).clamp(1, 999);
            (next != now).then_some(())?;
            with("interval", Value::from(next))
        }
        RepeatEdit::FromDone { on } => {
            let mut r = rule?.clone();
            if *on {
                r.insert("from".into(), Value::from("done"));
            } else {
                r.shift_remove("from");
            }
            Some(Some(r))
        }
        RepeatEdit::End { end } => {
            let r = rule?;
            let now = if r.contains_key("left") {
                End::Count
            } else if r.contains_key("until") {
                End::Date
            } else {
                End::Never
            };
            (now != *end).then_some(())?;
            let mut r = r.clone();
            r.shift_remove("until");
            r.shift_remove("left");
            match end {
                End::Date => {
                    r.insert("until".into(), Value::from(add_days(start, 30.0)));
                }
                End::Count => {
                    r.insert("left".into(), Value::from(5));
                }
                End::Never => {}
            }
            Some(Some(r))
        }
        RepeatEdit::Until { date } => with("until", Value::from(date.as_str())),
        RepeatEdit::Left { count } => {
            (1..=9999).contains(count).then_some(())?;
            with("left", Value::from(*count))
        }
        RepeatEdit::Paused { on } => {
            let mut r = rule?.clone();
            if *on {
                r.insert("paused".into(), Value::Bool(true));
            } else {
                r.shift_remove("paused");
            }
            Some(Some(r))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(v: Value) -> Obj {
        obj(v)
    }

    #[test]
    fn no_date_takes_the_start_and_what_needs_it_and_leaves_the_deadline() {
        let e: Edit = serde_json::from_value(json!({ "edit": "noStart" })).unwrap();
        let t = task(json!({
            "start": { "date": "2026-10-30", "time": "15:00" },
            "deadline": { "date": "2026-11-20", "time": null },
            "reminders": [0],
            "deadlineReminders": [540],
            "repeat": { "freq": "daily", "interval": 1 },
        }));
        assert_eq!(
            changes(&t, &e, "2026-10-29"),
            Some(obj(
                json!({ "start": null, "reminders": [], "repeat": null, "someday": false })
            ))
        );
    }

    #[test]
    fn a_plain_repeat_keeps_nothing_of_the_one_before() {
        let t = task(json!({
            "start": { "date": "2026-10-30", "time": null },
            "repeat": { "freq": "monthly", "interval": 3, "until": "2027-01-01", "from": "done", "paused": true },
        }));
        let picked = |change: Value| {
            let e: Edit =
                serde_json::from_value(json!({ "edit": "repeat", "change": change })).unwrap();
            changes(&t, &e, "2026-10-29").unwrap()["repeat"].clone()
        };
        assert_eq!(
            picked(json!({ "edit": "plain", "unit": "week" })),
            json!({ "freq": "weekly", "interval": 1 })
        );
        assert_eq!(
            picked(json!({ "edit": "plain", "unit": "day", "workdays": true })),
            json!({ "freq": "weekly", "interval": 1, "days": WORKDAYS })
        );
        assert_eq!(
            picked(json!({ "edit": "plain", "unit": "none" })),
            Value::Null
        );
    }

    #[test]
    fn typed_text_sets_what_it_names_and_nothing_else() {
        use ensydo_kernel::quickadd::Due;
        let due = |date: &str, time: Option<&str>| {
            Some(Due {
                date: date.into(),
                time: time.map(Into::into),
            })
        };
        let e: Event = serde_json::from_value(json!({
            "event": "edit", "now": 1, "id": "a", "edit": "typed", "text": "fri 3pm"
        }))
        .unwrap();
        assert_eq!(
            e,
            Event::Edit {
                now: 1,
                id: "a".into(),
                edit: Edit::Typed {
                    text: "fri 3pm".into()
                }
            }
        );
        let t = task(json!({
            "someday": true,
            "deadline": { "date": "2026-11-20", "time": null },
            "reminders": [0]
        }));
        let start = TypedWhen::Dates {
            start: due("2026-10-30", Some("15:00")),
            evening: false,
            repeat: Some(json!({ "freq": "weekly", "interval": 1, "days": [5] })),
            deadline: None,
        };
        assert_eq!(
            typed_changes(&t, &start, "2026-10-29"),
            Some(obj(json!({
                "start": { "date": "2026-10-30", "time": "15:00" },
                "someday": false,
                "evening": false,
                "repeat": { "freq": "weekly", "interval": 1, "days": [5] },
            })))
        );
        // A deadline alone leaves the start as it is.
        let deadline = TypedWhen::Dates {
            start: None,
            evening: false,
            repeat: None,
            deadline: due("2026-10-30", None),
        };
        assert_eq!(
            typed_changes(&t, &deadline, "2026-10-29"),
            Some(obj(
                json!({ "deadline": { "date": "2026-10-30", "time": null } })
            ))
        );
        assert_eq!(
            typed_changes(&t, &TypedWhen::Someday, "2026-10-29"),
            changes(&t, &Edit::Someday, "2026-10-29")
        );
        // A batch never sends typed text: it changes nothing there.
        assert_eq!(
            changes(&t, &Edit::Typed { text: "fri".into() }, "2026-10-29"),
            None
        );
    }

    #[test]
    fn the_events_as_json() {
        let e: Event = serde_json::from_value(json!({
            "event": "edit", "now": 1, "id": "a", "edit": "repeat",
            "change": { "edit": "step", "by": 1 }
        }))
        .unwrap();
        assert_eq!(
            e,
            Event::Edit {
                now: 1,
                id: "a".into(),
                edit: Edit::Repeat {
                    change: RepeatEdit::Step { by: 1 }
                }
            }
        );
        let e: Event = serde_json::from_value(json!({
            "event": "edit", "now": 1, "id": "a", "edit": "time", "which": "deadline", "time": null
        }))
        .unwrap();
        assert_eq!(
            e,
            Event::Edit {
                now: 1,
                id: "a".into(),
                edit: Edit::Time {
                    which: Which::Deadline,
                    time: None
                }
            }
        );
    }

    #[test]
    fn a_repeat_on_a_task_without_a_start_brings_todays_along() {
        let t = task(json!({ "start": null, "reminders": [] }));
        let c = changes(
            &t,
            &Edit::Repeat {
                change: RepeatEdit::Unit { unit: Unit::Week },
            },
            "2026-12-17",
        )
        .unwrap();
        assert_eq!(
            Value::Object(c),
            json!({
                "start": { "date": "2026-12-17", "time": null },
                "someday": false,
                "repeat": { "freq": "weekly", "interval": 1 },
            })
        );
    }

    #[test]
    fn the_last_day_moves_the_start_to_the_months_end() {
        let t = task(json!({
            "start": { "date": "2026-12-17", "time": "09:00" },
            "repeat": { "freq": "monthly", "interval": 1 }
        }));
        let c = changes(
            &t,
            &Edit::Repeat {
                change: RepeatEdit::Last { on: true },
            },
            "2026-12-17",
        )
        .unwrap();
        assert_eq!(
            c.get("start"),
            Some(&json!({ "date": "2026-12-31", "time": "09:00" }))
        );
    }

    #[test]
    fn a_time_keeps_one_reminder_and_a_new_start_ends_a_snooze() {
        let t = task(json!({
            "start": { "date": "2026-12-17", "time": null },
            "reminders": [540],
            "snoozedUntil": "2026-12-17T10:00:00.000Z"
        }));
        let c = changes(
            &t,
            &Edit::Time {
                which: Which::Start,
                time: Some("14:30".into()),
            },
            "2026-12-17",
        )
        .unwrap();
        let w = written(&t, c, &json!(15));
        assert_eq!(
            Value::Object(w),
            json!({
                "start": { "date": "2026-12-17", "time": "14:30" },
                "reminders": [0],
                "snoozedUntil": null,
            })
        );
    }

    #[test]
    fn as_viewed_joins_the_repeat() {
        let t = as_viewed(&task(json!({
            "repeat": { "freq": "daily", "interval": 2 },
            "repeatEnd": { "left": 3 }
        })));
        assert_eq!(
            t.get("repeat"),
            Some(&json!({ "freq": "daily", "interval": 2, "left": 3 }))
        );
        assert!(!t.contains_key("repeatEnd"));
    }

    fn reminder(which: Which, minutes: i64, on: bool) -> Edit {
        Edit::Reminder { which, minutes, on }
    }

    #[test]
    fn a_reminder_is_set_and_taken_away() {
        let t =
            task(json!({ "start": { "date": "2026-12-20", "time": "10:00" }, "reminders": [0] }));
        let on = changes(&t, &reminder(Which::Start, -15, true), "2026-12-17").unwrap();
        assert_eq!(Value::Object(on), json!({ "reminders": [0, -15] }));
        let off = changes(&t, &reminder(Which::Start, 0, false), "2026-12-17").unwrap();
        assert_eq!(Value::Object(off), json!({ "reminders": [] }));
        // Setting one that's set, or taking away one that isn't, changes nothing.
        assert!(changes(&t, &reminder(Which::Start, 0, true), "2026-12-17").is_none());
        assert!(changes(&t, &reminder(Which::Start, -5, false), "2026-12-17").is_none());
        let e: Event = serde_json::from_value(json!({
            "event": "edit", "now": 1, "id": "a", "edit": "reminder",
            "which": "deadline", "minutes": -60, "on": true
        }))
        .unwrap();
        assert_eq!(
            e,
            Event::Edit {
                now: 1,
                id: "a".into(),
                edit: reminder(Which::Deadline, -60, true)
            }
        );
    }

    #[test]
    fn the_tiles_x_takes_every_reminder_away() {
        let t = task(json!({ "start": null, "reminders": [540], "deadlineReminders": [] }));
        let c = changes(
            &t,
            &Edit::ClearReminders {
                which: Which::Start,
            },
            "2026-12-17",
        )
        .unwrap();
        // As on the web (`onchange`), the draft start comes along with what needs one.
        assert_eq!(
            Value::Object(c),
            json!({ "start": { "date": "2026-12-17", "time": null }, "someday": false, "reminders": [] })
        );
        let none = Edit::ClearReminders {
            which: Which::Deadline,
        };
        assert!(changes(&t, &none, "2026-12-17").is_none());
    }

    #[test]
    fn the_automatic_reminder_stored_as_a_float_is_taken_away() {
        let t =
            task(json!({ "start": { "date": "2026-12-20", "time": "10:00" }, "reminders": [0.0] }));
        assert!(changes(&t, &reminder(Which::Start, 0, true), "2026-12-17").is_none());
        let off = changes(&t, &reminder(Which::Start, 0, false), "2026-12-17").unwrap();
        assert_eq!(Value::Object(off), json!({ "reminders": [] }));
    }

    #[test]
    fn no_more_than_max_reminders() {
        let full: Vec<i64> = (0..10).map(|i| -i).collect();
        let t =
            task(json!({ "start": { "date": "2026-12-20", "time": "10:00" }, "reminders": full }));
        assert!(changes(&t, &reminder(Which::Start, -60, true), "2026-12-17").is_none());
        assert!(changes(&t, &reminder(Which::Start, -1, false), "2026-12-17").is_some());
    }

    #[test]
    fn a_reminder_without_a_start_brings_todays_along() {
        let t = task(json!({ "start": null, "reminders": [] }));
        let c = changes(&t, &reminder(Which::Start, 540, true), "2026-12-17").unwrap();
        assert_eq!(
            Value::Object(c),
            json!({
                "start": { "date": "2026-12-17", "time": null },
                "someday": false,
                "reminders": [540],
            })
        );
    }

    #[test]
    fn a_deadlines_reminder_needs_the_deadline() {
        let t = task(json!({ "deadline": null, "deadlineReminders": [] }));
        assert!(changes(&t, &reminder(Which::Deadline, 540, true), "2026-12-17").is_none());
        let t = task(
            json!({ "deadline": { "date": "2026-12-24", "time": null }, "deadlineReminders": [540] }),
        );
        let c = changes(
            &t,
            &reminder(Which::Deadline, -DAY + 540, true),
            "2026-12-17",
        )
        .unwrap();
        assert_eq!(
            Value::Object(c),
            json!({ "deadlineReminders": [540, -DAY + 540] })
        );
    }

    const DAY: i64 = 24 * 60;

    #[test]
    fn reminders_are_said_as_the_web_says_them() {
        use crate::screens::task::{AmountUnit as U, ReminderKind as K, reminder_word};
        let w = |o: i64, timed: bool| {
            let r = reminder_word(o, timed);
            (r.kind, r.amount, r.unit, r.time)
        };
        // `reminderLabel`: "At due time", "15 minutes before", "2 hours before", "1 day before".
        assert_eq!(w(0, true), (K::OnTime, 0, U::Minute, None));
        assert_eq!(w(-15, true), (K::Before, 15, U::Minute, None));
        assert_eq!(w(-120, true), (K::Before, 2, U::Hour, None));
        assert_eq!(w(-DAY, true), (K::Before, 1, U::Day, None));
        assert_eq!(w(-14 * DAY, true), (K::Before, 2, U::Week, None));
        assert_eq!(w(90, true), (K::After, 90, U::Minute, None));
        // All day: "On the day, 9:00", "1 day before, 9:00", "1 week before, 9:00".
        let nine = Some("09:00".to_owned());
        assert_eq!(w(540, false), (K::SameDay, 0, U::Day, nine.clone()));
        assert_eq!(
            w(-DAY + 540, false),
            (K::DaysBefore, 1, U::Day, nine.clone())
        );
        assert_eq!(
            w(-7 * DAY + 540, false),
            (K::DaysBefore, 1, U::Week, nine.clone())
        );
        assert_eq!(
            w(-DAY, false),
            (K::DaysBefore, 1, U::Day, Some("00:00".into()))
        );
        assert_eq!(
            w(DAY + 570, false),
            (K::DaysAfter, 1, U::Day, Some("09:30".into()))
        );
    }
}
