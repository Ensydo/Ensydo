//! The Reminders tool (`apps/web` `workspace/reminders.svelte.ts` `Reminders`, shown by
//! `RemindersPage.svelte`; its rows' subjects from `reminder-rows.ts` `reminderSubject`): the
//! reminders that fired in the last week (a routine's: today) and still wait (Missed, one row
//! per task or routine, newest first), whether each was seen on some device, and those of the coming week.
//!
//! Worked out from the records as they are (the TS core's `reminders.ts` `reminderTimeline`,
//! the kernel's [`reminder_timeline`]), so nothing is logged and every device shows the same: a
//! reminder dealt with (done, checked in, snoozed) leaves Missed by itself. Facts only: the
//! shell words the time, the source and the routine's line.
//!
//! The page as `RemindersPage.svelte` lays it out: the kinds to filter by (`kindOf`, this
//! device's choice in the key), each row's line (`reminder-rows.ts` `reminderNote`: the facts of
//! `reminder-text.ts` `taskLine` and `routineRowLine`), and the coming ones by day, today first.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::dates::add_days;
use ensydo_kernel::habits::HabitRecord;
use ensydo_kernel::js::truthy;
use ensydo_kernel::reminders::{Source, TimelineEntry, due_anchor, reminder_timeline};
use ensydo_kernel::routines::{Track, day_progress};
use ensydo_kernel::view::ViewData;
use ensydo_kernel::zone::Zone as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::arrange::plain_title;
use super::browse::ListIcon;
use super::row::{DateFact, days_between, fact_on, list_name};

/// How far back Missed looks, and how far ahead Coming up shows (`MISSED_DAYS`, `COMING_DAYS`).
pub const DAYS: f64 = 7.0;
const DAY_MS: f64 = 86_400_000.0;

/// What a reminder is of (`reminderSubject`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Subject {
    /// The task's title (its links as their text) or the routine's name; empty: "Untitled".
    pub title: String,
    /// The list's icon for a task, the routine's own for a routine.
    pub icon: Option<String>,
    /// The same for its colour.
    pub color: Option<String>,
    /// It's a routine.
    pub habit: bool,
    /// A task's list, `None` for a routine.
    pub list_id: Option<String>,
    /// That list's name (empty for the Inbox: the shell says "Inbox").
    pub list_name: Option<String>,
    /// The task's list is the Inbox.
    pub inbox: bool,
}

/// A reminder of the timeline.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reminder {
    /// The task's or the routine's id.
    pub id: String,
    /// When it fires or fired (ms).
    pub at: f64,
    /// What for: `start`, `deadline`, `snooze`, `habit`, `streak`.
    pub source: String,
    /// Which occurrence: a task's start date (empty without one), a routine's day.
    pub occ: String,
    /// What it's of; `None` when that isn't in the view.
    pub subject: Option<Subject>,
    /// What it is of, for the filter.
    pub kind: Kind,
    /// Its local day (`YYYY-MM-DD`).
    pub date: String,
    /// Its local time (`HH:MM`): the shell words it.
    pub time: String,
    /// A task's list's icon (`None` for a routine, which draws its own `subject.icon`).
    pub mark: Option<ListIcon>,
    /// What the row says it's for.
    pub note: Note,
    /// It has a box that deals with it (`ReminderRow.svelte` `task || habitBox`): a task's, or a
    /// routine's of today (only today's wait to be checked in).
    pub checkable: bool,
    /// It can be snoozed (`ReminderRow.svelte` `{#if task}`): a task's.
    pub snoozable: bool,
}

/// What a reminder is of, for the filter (`RemindersPage.svelte` `kindOf`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    /// A one-off task.
    Task,
    /// A repeating task.
    Repeat,
    /// A routine.
    Habit,
}

/// The kinds in the filter's order (`KINDS`).
pub const KINDS: [Kind; 3] = [Kind::Task, Kind::Repeat, Kind::Habit];

/// A kind of the filter: how many tasks or routines remind of it, and whether it's chosen.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KindChip {
    /// Which.
    pub kind: Kind,
    /// Tasks or routines of it, in Missed and coming up.
    pub count: usize,
    /// Chosen: only the chosen kinds show.
    pub on: bool,
}

/// When a line says something happens (`reminder-text.ts` `when`, `onDay`): a day (`None`: the
/// reminder's own day, said by its time alone) and a time (`None`: all day). The day is counted
/// from the reminder's own day; the shell says today, tomorrow and yesterday in the sentence's
/// words, any other as `word` says.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct When {
    /// The day, from the reminder's.
    pub day: Option<DateFact>,
    /// `HH:MM`.
    pub time: Option<String>,
}

/// What a row says a reminder is for (`reminderNote`): the facts, the shell has the words.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "said",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Note {
    /// The task isn't in the view: its source's word (`sourceLabel`: "Date", "Deadline", …).
    Source {
        /// `start`, `deadline`, `snooze`, `habit`, `streak`.
        source: String,
    },
    /// Nothing (a task without dates).
    Nothing,
    /// "Overdue since {when}".
    Overdue {
        /// The deadline.
        when: When,
    },
    /// "Deadline {when}" (its day always).
    Deadline {
        /// The deadline.
        when: When,
    },
    /// "Snoozed".
    Snoozed,
    /// "Snoozed, was at {time}".
    SnoozedAt {
        /// `HH:MM`.
        time: String,
    },
    /// "Snoozed, was {when}".
    SnoozedWas {
        /// The start.
        when: When,
    },
    /// "Due {day}" (in the sentence's words).
    Due {
        /// The start's day.
        day: DateFact,
    },
    /// "At {time}".
    At {
        /// `HH:MM`.
        time: String,
    },
    /// "{day} at {time}" (the day as `word` says).
    AtDay {
        /// The start's day.
        day: DateFact,
        /// `HH:MM`.
        time: String,
    },
    /// "Routine".
    Routine,
    /// "Routine · last day of the streak".
    RoutineStreak,
    /// "Routine · {count} of {target} today".
    RoutineGoal {
        /// Checked in today.
        count: f64,
        /// Of.
        target: f64,
    },
    /// "Routine · still open".
    RoutineOpen,
}

/// A day of coming up: its reminders (today's may be none: the now line is on it).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Day {
    /// `YYYY-MM-DD`.
    pub date: String,
    /// It's today.
    pub today: bool,
    /// Its reminders, earliest first.
    pub reminders: Vec<Reminder>,
}

/// A task or routine whose reminders fired and still wait: one row, however many fired.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Missed {
    /// The newest of them.
    pub last: Reminder,
    /// The occurrences missed, oldest first (a repeating task's days; one for the rest).
    pub occs: Vec<String>,
    /// Seen on some device (its notification tapped or swiped away, or marked seen).
    pub seen: bool,
    /// The newest fired today: the row says its time, else its weekday.
    pub today: bool,
    /// Why it waits, as For you says it ("Planned Today", "Deadline Fri", "Routine, open today");
    /// none for a task not in the view, or reminded by a snooze.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub why: Option<Why>,
}

/// Why a missed one waits (`ReminderRow.svelte`'s `why` in For you): the facts, the shell words them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "why", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Why {
    /// "Planned {day}": the task's start.
    Starts {
        /// The start's day.
        day: DateFact,
    },
    /// "Deadline {day}".
    Deadline {
        /// The deadline's day.
        day: DateFact,
    },
    /// "Routine, open today".
    Routine,
}

/// [`Why`] for `e`: its source's date on the task, as it is (not moved to the occurrence).
fn why(view: &ViewData, e: &TimelineEntry, cx: &Cx) -> Option<Why> {
    if e.kind == "habit" {
        return Some(Why::Routine);
    }
    let t = view.tasks.get(&e.id)?;
    let field = match e.source {
        Source::Start => "start",
        Source::Deadline => "deadline",
        _ => return None,
    };
    let (date, _) = due_of(t.get(field))?;
    let day = fact_on(&date, None, &cx.today)?;
    Some(if e.source == Source::Start {
        Why::Starts { day }
    } else {
        Why::Deadline { day }
    })
}

/// The Reminders tool.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemindersScreen {
    /// Missed, newest first (of the chosen kinds).
    pub missed: Vec<Missed>,
    /// How many of them weren't seen, whatever the filter: the bell's number.
    pub unseen: usize,
    /// Coming up, earliest first (of the chosen kinds); the shell reads [`Self::days`].
    #[serde(skip_serializing, default)]
    pub coming: Vec<Reminder>,
    /// Coming up by day; today first once there's any (`days`).
    pub days: Vec<Day>,
    /// The filter's chips: the kinds there are and the chosen ones; empty when there's nothing
    /// to filter (one kind, none chosen).
    pub kinds: Vec<KindChip>,
    /// When a row moves (one comes due, or a missed one leaves the week): send `tick` then.
    pub next_change_at: Option<f64>,
}

fn text<'a>(o: &'a serde_json::Map<String, Value>, k: &str) -> Option<&'a str> {
    o.get(k).and_then(Value::as_str)
}

/// `reminderSubject`.
pub(super) fn subject(view: &ViewData, e: &TimelineEntry) -> Option<Subject> {
    if e.kind == "habit" {
        let h = view.habits.iter().find(|h| text(h, "id") == Some(&e.id))?;
        return Some(Subject {
            title: text(h, "name").unwrap_or_default().to_owned(),
            icon: text(h, "icon").map(str::to_owned),
            color: text(h, "color").map(str::to_owned),
            habit: true,
            list_id: None,
            list_name: None,
            inbox: false,
        });
    }
    let t = view.tasks.get(&e.id)?;
    let list_id = text(t, "listId").filter(|l| view.lists.iter().any(|x| x == l));
    let fields = list_id
        .and_then(|l| view.all_lists.get(l))
        .map(|l| &l.fields);
    let inbox = fields.is_some_and(|f| truthy(f.get("inbox")));
    Some(Subject {
        title: plain_title(text(t, "title").unwrap_or_default()),
        icon: fields.and_then(|f| text(f, "icon")).map(str::to_owned),
        color: fields.and_then(|f| text(f, "color")).map(str::to_owned),
        habit: false,
        list_id: list_id.map(str::to_owned),
        list_name: list_id.map(|l| {
            if inbox {
                String::new()
            } else {
                list_name(view, l)
            }
        }),
        inbox,
    })
}

/// What `e` is of, for the filter (`kindOf`).
fn kind_of(view: &ViewData, e: &TimelineEntry) -> Kind {
    if e.kind == "habit" {
        Kind::Habit
    } else if view
        .tasks
        .get(&e.id)
        .is_some_and(|t| truthy(t.get("repeat")))
    {
        Kind::Repeat
    } else {
        Kind::Task
    }
}

/// A due date's `{ date, time }`, when it has a date.
fn due_of(v: Option<&Value>) -> Option<Due> {
    let o = v?.as_object()?;
    let date = text(o, "date").filter(|d| !d.is_empty())?.to_owned();
    let time = text(o, "time").filter(|t| !t.is_empty()).map(str::to_owned);
    Some((date, time))
}

/// `when`: its time alone on `today` (the reminder's day), else its day and time, its day alone
/// without a time.
fn when(due: &Due, today: &str) -> Option<When> {
    let (date, time) = due;
    let day = fact_on(date, time.clone(), today)?;
    Some(When {
        day: (time.is_none() || date != today).then_some(day),
        time: time.clone(),
    })
}

/// `onDay`: its day always, its time if it has one.
fn on_day(due: &Due, today: &str) -> Option<When> {
    let (date, time) = due;
    Some(When {
        day: Some(fact_on(date, time.clone(), today)?),
        time: time.clone(),
    })
}

/// A due date's day and time ([`due_of`]).
type Due = (String, Option<String>);

/// `forOccurrence`: the task's start and deadline as they are for `occ`: a repeat's start on it,
/// the deadline moved along.
fn dues_on(t: &serde_json::Map<String, Value>, occ: &str) -> Option<(Option<Due>, Option<Due>)> {
    let mut start = due_of(t.get("start"));
    let mut deadline = due_of(t.get("deadline"));
    if let Some((first, _)) = &start
        && !occ.is_empty()
        && first != occ
    {
        let shift = days_between(first, occ)?;
        if let Some((d, _)) = &mut deadline {
            #[expect(clippy::cast_precision_loss, reason = "a few days")]
            let moved = add_days(d, shift as f64);
            *d = moved;
        }
        if let Some((d, _)) = &mut start {
            occ.clone_into(d);
        }
    }
    Some((start, deadline))
}

/// A due date's instant here.
fn instant(due: &Due, cx: &Cx) -> f64 {
    due_anchor(&serde_json::json!({ "date": due.0, "time": due.1 }), &cx.tz)
}

/// `countdownTo`: the time a reminder before it counts down to, as its wall clock
/// (`YYYY-MM-DDTHH:mm`): its start's or its deadline's; `None` at or after it, for a snooze or a
/// day without a time.
pub(super) fn counts_to(view: &ViewData, e: &TimelineEntry, cx: &Cx) -> Option<String> {
    if e.kind == "habit" {
        return None;
    }
    let (start, deadline) = dues_on(view.tasks.get(&e.id)?, &e.occ)?;
    let due = match e.source {
        Source::Start => start,
        Source::Deadline => deadline,
        _ => None,
    }?;
    let time = due.1.as_deref()?;
    (instant(&due, cx) > e.at).then(|| format!("{}T{time}", due.0))
}

/// `taskLine(forOccurrence(fields, occ), source, at)`.
fn task_note(t: &serde_json::Map<String, Value>, e: &TimelineEntry, cx: &Cx) -> Option<Note> {
    let (start, deadline) = dues_on(t, &e.occ)?;
    let today = cx.tz.local_date(e.at);
    if let Some(dl) = &deadline {
        // `passedAt`: its time, or the end of its day.
        let passed = if dl.1.is_some() {
            instant(dl, cx)
        } else {
            cx.tz.local_ms(&add_days(&dl.0, 1.0), "00:00")
        };
        if e.at > passed {
            return Some(Note::Overdue {
                when: when(dl, &today)?,
            });
        }
        if e.source == Source::Deadline {
            return Some(Note::Deadline {
                when: on_day(dl, &today)?,
            });
        }
    }
    let Some(st) = &start else {
        return Some(match &deadline {
            Some(dl) if e.source != Source::Snooze => Note::Deadline {
                when: on_day(dl, &today)?,
            },
            _ if e.source == Source::Snooze => Note::Snoozed,
            _ => Note::Nothing,
        });
    };
    if e.source == Source::Snooze {
        return Some(match &st.1 {
            Some(time) if st.0 == today => Note::SnoozedAt { time: time.clone() },
            _ => Note::SnoozedWas {
                when: when(st, &today)?,
            },
        });
    }
    let day = fact_on(&st.0, st.1.clone(), &today)?;
    Some(match &st.1 {
        None => Note::Due { day },
        Some(time) if st.0 == today => Note::At { time: time.clone() },
        Some(time) => Note::AtDay {
            day,
            time: time.clone(),
        },
    })
}

/// A routine's (`routineRowLine`): its day's check-ins and goal, and whether it reminded earlier
/// that day. Another day's (a coming one) says only that it's a routine.
fn routine_note(view: &ViewData, e: &TimelineEntry, cx: &Cx) -> Note {
    let streak = e.source == Source::Streak;
    let plain = if streak {
        Note::RoutineStreak
    } else {
        Note::Routine
    };
    let Some(h) = view.habits.iter().find(|h| text(h, "id") == Some(&e.id)) else {
        return plain;
    };
    if !e.occ.is_empty() && e.occ != cx.today {
        return plain;
    }
    if streak {
        return Note::RoutineStreak;
    }
    let track = Track::from_json(h.get("data").unwrap_or(&Value::Null));
    // `checkins[e.occ]`: none without a day; the goal is today's then.
    let count = track.data.checkins.get(&e.occ).map_or(0.0, |d| d.count);
    let day = if e.occ.is_empty() { &cx.today } else { &e.occ };
    let target = day_progress(&track, day).need;
    if target > 1.0 && count > 0.0 {
        return Note::RoutineGoal { count, target };
    }
    if reminded_earlier(h, e, cx) {
        Note::RoutineOpen
    } else {
        Note::Routine
    }
}

/// `laterReminder`: one of routine `h`'s times is earlier on the day than `e`.
pub(super) fn reminded_earlier(
    h: &serde_json::Map<String, Value>,
    e: &TimelineEntry,
    cx: &Cx,
) -> bool {
    let hhmm = cx.tz.local_time(e.at);
    h.get("reminders")
        .and_then(Value::as_array)
        .is_some_and(|ts| {
            ts.iter()
                .filter_map(Value::as_str)
                .any(|t| t < hhmm.as_str())
        })
}

/// `reminderNote`.
pub(super) fn note(view: &ViewData, e: &TimelineEntry, cx: &Cx) -> Note {
    if e.kind == "habit" {
        return routine_note(view, e, cx);
    }
    let source = || Note::Source {
        source: e.source.name().to_owned(),
    };
    view.tasks
        .get(&e.id)
        .map_or_else(source, |t| task_note(t, e, cx).unwrap_or_else(source))
}

/// The Reminders tool at `cx.now`, from the records that have a part in reminders (any others
/// are passed over), of the `chosen` kinds (none: all), without tasks in `watched` lists.
#[must_use]
pub fn build(
    records: &[HabitRecord<'_>],
    watched: &BTreeSet<String>,
    view: &ViewData,
    cx: &Cx,
    chosen: &[Kind],
) -> RemindersScreen {
    let now = cx.now;
    let to = now + DAYS * DAY_MS;
    // A day further than Coming up shows, to know when the next one comes into the week.
    let timeline = reminder_timeline(
        records,
        now - DAYS * DAY_MS,
        to + DAY_MS,
        now,
        cx.week_start,
        watched,
        &cx.tz,
    )
    .unwrap_or_default();
    let row = |e: &TimelineEntry| {
        let subject = subject(view, e);
        let mark = subject
            .as_ref()
            .filter(|s| !s.habit && s.list_id.is_some())
            .map(|s| ListIcon::of(s.icon.as_deref(), s.inbox));
        let task = e.kind != "habit" && view.tasks.contains_key(&e.id);
        let today = e.kind == "habit" && (e.occ.is_empty() || e.occ == cx.today);
        Reminder {
            id: e.id.clone(),
            at: e.at,
            source: e.source.name().to_owned(),
            occ: e.occ.clone(),
            kind: kind_of(view, e),
            date: cx.tz.local_date(e.at),
            time: cx.tz.local_time(e.at),
            mark,
            note: note(view, e, cx),
            checkable: task || today,
            snoozable: task,
            subject,
        }
    };
    // One row per task or routine, in the order they first fired: its newest entry and the
    // occurrences missed.
    let mut index: BTreeMap<&str, usize> = BTreeMap::new();
    let mut rows: Vec<(&TimelineEntry, Vec<String>)> = Vec::new();
    for e in timeline.iter().take_while(|e| e.at <= now) {
        if let Some(&i) = index.get(e.id.as_str()) {
            if let Some((last, occs)) = rows.get_mut(i) {
                *last = e;
                if !occs.contains(&e.occ) {
                    occs.push(e.occ.clone());
                }
            }
        } else {
            index.insert(&e.id, rows.len());
            rows.push((e, vec![e.occ.clone()]));
        }
    }
    let mut missed: Vec<Missed> = rows
        .into_iter()
        .map(|(e, occs)| Missed {
            seen: view
                .reminders_seen
                .get(&e.id)
                .and_then(Value::as_f64)
                .unwrap_or(-1.0)
                >= e.at,
            today: cx.tz.local_date(e.at) == cx.today,
            why: why(view, e, cx),
            last: row(e),
            occs,
        })
        .collect();
    // Newest first; JS's sort is stable, so equal ones keep the timeline's order.
    missed.sort_by(|a, b| b.last.at.total_cmp(&a.last.at));
    let mut coming: Vec<Reminder> = timeline
        .iter()
        .filter(|e| e.at > now && e.at <= to)
        .map(row)
        .collect();
    // The ms after the oldest one is a week old it leaves Missed (the timeline keeps `from`).
    let leaves = timeline
        .iter()
        .find(|e| e.at <= now)
        .map(|e| e.at + DAYS * DAY_MS + 1.0);
    // The next one past the week comes into Coming up.
    let enters = timeline
        .iter()
        .find(|e| e.at > to)
        .map(|e| e.at - DAYS * DAY_MS);
    // A routine's reminders are today's only: they leave at midnight.
    #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
    let midnight = cx.tz.next_midnight(now).map(|m| m as f64);
    let next_change_at = [coming.first().map(|c| c.at), leaves, enters, midnight]
        .into_iter()
        .flatten()
        .reduce(f64::min);
    let unseen = missed.iter().filter(|m| !m.seen).count();
    // The filter (`kinds`): the kinds there are, by how many tasks or routines, and the chosen
    // ones even without any.
    let mut ids: [Vec<&str>; 3] = Default::default();
    for r in missed.iter().map(|m| &m.last).chain(&coming) {
        if let Some(set) = KINDS
            .iter()
            .position(|k| *k == r.kind)
            .and_then(|i| ids.get_mut(i))
            && !set.contains(&r.id.as_str())
        {
            set.push(&r.id);
        }
    }
    let chips: Vec<KindChip> = KINDS
        .iter()
        .zip(&ids)
        .map(|(&kind, set)| KindChip {
            kind,
            count: set.len(),
            on: chosen.contains(&kind),
        })
        .filter(|k| k.count > 0 || k.on)
        .collect();
    let kinds = if chips.len() > 1 || !chosen.is_empty() {
        chips
    } else {
        Vec::new()
    };
    let shows = |k: Kind| chosen.is_empty() || chosen.contains(&k);
    missed.retain(|m| shows(m.last.kind));
    coming.retain(|r| shows(r.kind));
    // By day; today's always once there's any, for the now line.
    let mut days: Vec<Day> = Vec::new();
    for r in &coming {
        match days.last_mut() {
            Some(d) if d.date == r.date => d.reminders.push(r.clone()),
            _ => days.push(Day {
                today: r.date == cx.today,
                date: r.date.clone(),
                reminders: vec![r.clone()],
            }),
        }
    }
    if days.first().is_some_and(|d| !d.today) {
        days.insert(
            0,
            Day {
                date: cx.today.clone(),
                today: true,
                reminders: Vec::new(),
            },
        );
    }
    RemindersScreen {
        unseen,
        missed,
        coming,
        days,
        kinds,
        next_change_at,
    }
}
