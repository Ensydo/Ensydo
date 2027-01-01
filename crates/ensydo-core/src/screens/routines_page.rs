//! The Routines page and a routine's details (`apps/web` `HabitsPage.svelte`, `HabitCard.svelte`,
//! `HabitDetail.svelte`, `HabitHistory.svelte`; `routine-groups.ts`; `workspace/habits.svelte.ts`
//! `HabitUi`'s filters; `routine-view.ts`; the TS core's `routines.ts` `routineStats` and
//! `habits.ts` `habitStats`).
//!
//! Facts only, as Today's routines ([`super::routines`]): progress, streaks, due days, whose turn
//! it is and who did it last are numbers, dates and user ids; the shell words them ("Due in 3
//! days", "Sam's turn", "12 / 20 pages", "4 weeks").
//!
//! What this device or the account keeps about the page comes in the key ([`RoutinesLook`]): the
//! grouping, the view, the sidebar's switches and solos, Relevant today, and which lists the user
//! doesn't own (the core doesn't know the spaces' roles yet). Not here: what a drag holds open
//! (the shell keeps an empty group while its drag lasts), the people panel of the details (who
//! did which day, by name), and the width-dependent number of weeks of a year grid: the details
//! and a card in Year give a whole year ([`RoutineDetails::year`], [`RoutineCard::year`]).
//!
//! The page fills a card's history only for the view it's shown in ([`RoutinesView`]): the
//! table's recent days, the week, the month or the year; Compact none. A year is ~370 days a
//! routine, so the other views don't pay for it.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::habits::{first_day, habit_stats, shift_date, week_of, weekday_of};
use ensydo_kernel::js::{cmp_utf16, truthy};
use ensydo_kernel::routines::{
    Kind, Often, Period, Track, day_progress, days_between, due_in, is_due_on, last_by,
    period_progress, routine_day_state_from, routine_stats, turn_of,
};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::routines::{Progress, by_person_days, done_on, progress, unit_of};
use super::row::list_name;

/// Grouped by category: the routines without one (no heading).
pub const NO_CATEGORY: &str = "";
/// Grouped by category: routines others shared with the user, not filed in a category of theirs.
pub const SHARED_WITH_ME: &str = "shared";
/// Grouped by list: the user's own routines (Only me).
pub const ONLY_ME: &str = "mine";
/// Grouped by list: routines in lists made for a routine (Shared with people).
pub const WITH_PEOPLE: &str = "people";

/// How the page groups (`routine-groups.ts` `RoutinesGroupBy`).
#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize,
)]
#[serde(rename_all = "camelCase")]
pub enum GroupBy {
    /// By the user's own categories (the default).
    #[default]
    Category,
    /// By list: Only me, each real list, Shared with people.
    List,
}

impl GroupBy {
    fn is_default(&self) -> bool {
        *self == Self::Category
    }
}

/// How the page shows its routines (`habits.ts` `HabitsView`): a card each with its history (the
/// last 7 days, this month, a year), a table (a row each, the last days as columns) or a line
/// each (no history). The shell keeps it per device, as the web's `prefs.habitsViewPhone`.
#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize,
)]
#[serde(rename_all = "camelCase")]
pub enum RoutinesView {
    /// A row each, the last days as columns (`HabitTable.svelte`; the web's first view).
    #[default]
    Table,
    /// A card each with its last 7 days.
    Week,
    /// A card each with this month's calendar.
    Month,
    /// A card each with its year: a square a day, a column a week.
    Year,
    /// A line each, no history (`ListHabitRow.svelte`).
    Compact,
}

impl RoutinesView {
    fn is_default(&self) -> bool {
        *self == Self::Table
    }
}

/// The Routines table's days (`routines-days.ts` `RoutinesDays`, the View options' Days, kept per
/// device as `prefs.routinesDays`): Auto, as many as fit up to [`RECENT_DAYS`], or that many, the
/// ones that don't fit moved into view sideways.
#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize,
)]
pub enum RoutinesDays {
    /// As many as fit beside the names, at most [`RECENT_DAYS`] (the shell shows the newest that fit).
    #[default]
    #[serde(rename = "auto")]
    Auto,
    /// A week.
    #[serde(rename = "7")]
    Seven,
    /// Two weeks.
    #[serde(rename = "14")]
    Fourteen,
    /// About a month.
    #[serde(rename = "30")]
    Thirty,
}

impl RoutinesDays {
    fn is_default(&self) -> bool {
        *self == Self::Auto
    }

    /// The days the table carries, today the last.
    #[must_use]
    pub const fn count(self) -> i64 {
        match self {
            Self::Auto | Self::Fourteen => RECENT_DAYS,
            Self::Seven => 7,
            Self::Thirty => 30,
        }
    }
}

/// How the page is shown: kept by the shell (the web's `prefs` and the settings record's
/// `habitsHidden`). Changing it is a new [`super::ScreenKey::Routines`]: hide the old one.
#[derive(Debug, Clone, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RoutinesLook {
    /// The grouping (`prefs.routinesGroupBy`).
    #[serde(skip_serializing_if = "GroupBy::is_default")]
    pub by: GroupBy,
    /// The view (`prefs.habitsView`, `prefs.habitsViewPhone`): what history the cards carry.
    #[serde(skip_serializing_if = "RoutinesView::is_default")]
    pub view: RoutinesView,
    /// The table's days (`prefs.routinesDays`): how many days its cards carry in Table.
    #[serde(skip_serializing_if = "RoutinesDays::is_default")]
    pub days: RoutinesDays,
    /// Rows switched off: `mine`, `list:<id>`, `people`, `cat:<id>`, `cat:`, `cat:shared`
    /// (the settings record's `habitsHidden`).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub hidden: Vec<String>,
    /// Rows soloed: the same keys, and `kind:<kind>` (`prefs.habitsSolo`).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub solo: Vec<String>,
    /// Kinds switched off: `build`, `avoid`, `chore` (`prefs.habitKindsHidden`).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub kinds_hidden: Vec<String>,
    /// Relevant today (`prefs.habitsTodayOnly`).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub today_only: bool,
    /// The descriptions on the cards and table rows (`prefs.routinesDescriptions`, the View
    /// options' Description): each card carries its [`RoutineCard::description`].
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub descriptions: bool,
    /// Lists the user doesn't own besides those the stored spaces say (a test's; the core reads
    /// the spaces itself): their routines made by someone else are Shared with me.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub not_owned: Vec<String>,
}

impl RoutinesLook {
    /// Nothing set: the defaults.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

/// When a chore is done last (`routines.ts` `lastBy`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LastDone {
    /// The day.
    pub date: String,
    /// Who it counts for (a user id; empty: the user's own routine, before ids).
    pub member: String,
    /// It was the user (`lastText`'s "Last: you").
    pub you: bool,
    /// Their name; empty for the user, and for someone whose name isn't known (yet).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub name: String,
    /// How many days ago (0: today).
    #[serde(default)]
    pub days: i64,
}

/// A routine's numbers (`routines.ts` `RoutineStats`, and `habits.ts` `habitStats`' rate).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    /// Periods (or days kept, or times on time) in a row up to today; `None` for chores.
    pub streak: Option<f64>,
    /// The best run; `None` for chores.
    pub best: Option<f64>,
    /// What the streak counts: `day`, `week`, `month`, `interval`, `time`.
    pub unit: Option<String>,
    /// All check-ins, in the routine's unit.
    pub total: f64,
    /// Times done by their due date, of all times done (an every-N-after-done routine).
    pub on_time: Option<OnTime>,
    /// Do, times a day or a week: the share (0–1) of the last 30 days, or the last 12 weeks,
    /// done; `None` for the others or when nothing counted yet.
    pub rate: Option<f64>,
}

/// [`Stats::on_time`].
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnTime {
    /// On time.
    pub count: f64,
    /// Of.
    pub of: f64,
}

/// A day of a routine's history (`routineDayState`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryDay {
    /// The date.
    pub date: String,
    /// `done`, `partial`, `missed`, `open`, `overdue`, `off` (not due), `skipped`, `kept`,
    /// `slip`, `over`, `none` (before the start, or ahead).
    pub state: String,
    /// A part-done day: how much, as the degrees of its pie (`routine-view.ts` `dayPie`, 0–360).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pie: Option<u16>,
    /// It's after today (drawn as an outline).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub ahead: bool,
}

/// A card's small label (`routine-groups.ts` `cardLabel`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Label {
    /// Grouped by category: the real list it's in.
    List {
        /// The list.
        id: String,
        /// Its name.
        name: String,
    },
    /// Grouped by list: its category.
    Category {
        /// The category.
        id: String,
        /// Its name (empty: the shell says "Untitled").
        name: String,
    },
}

/// A routine on the page (`HabitCard.svelte`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutineCard {
    /// The habit's id.
    pub id: String,
    /// Its name (empty: "Untitled").
    pub name: String,
    /// Its icon, if one was picked.
    pub icon: Option<String>,
    /// Its colour, if one was picked.
    pub color: Option<String>,
    /// `build` (Do), `avoid` or `chore`.
    pub kind: String,
    /// The list it's in, `None` for the user's own.
    pub list_id: Option<String>,
    /// Someone else's routine the user only watches: shown, not checked.
    pub watching: bool,
    /// The user takes part (a check-in is theirs).
    pub takes_part: bool,
    /// Today's goal is reached.
    pub done: bool,
    /// Today: 0–1, for the ring.
    pub fraction: f64,
    /// Beside the name; `None`: nothing (once a day).
    pub progress: Option<Progress>,
    /// A check-in adds one more rather than finishing the day: more than once a day, or in a unit
    /// (the check says Add one, else Check; as [`super::routines::RoutineRow::more`]).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub more: bool,
    /// Its numbers.
    pub stats: Stats,
    /// A chore: days until it's due (0 today, negative overdue); `None` for the others or
    /// without a due date.
    pub due_in: Option<i64>,
    /// A chore: who did it last.
    pub last: Option<LastDone>,
    /// A chore in a list: whose turn it is (a user id); `None`: anyone, or not known yet.
    pub turn: Option<String>,
    /// It's the user's turn (`turnText`'s "Your turn").
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub your_turn: bool,
    /// The name of who [`RoutineCard::turn`] is; empty for the user, and for someone whose name
    /// isn't known (yet).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub turn_name: String,
    /// Together, in a list: the others who checked in today (user ids).
    pub checked_by: Vec<String>,
    /// The small label.
    pub label: Option<Label>,
    /// The 7 days ending today, oldest first: Week, and the details (empty in the other views).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub week: Vec<HistoryDay>,
    /// The Routines table's days: the [`RoutinesLook::days`] ending today, oldest first
    /// (`routines-days.ts` `tableDays`: Auto's [`RECENT_DAYS`], the shell shows the last as many as
    /// fit, 5 to 14; a number picked, all of them, those that don't fit moved into view sideways):
    /// Table, and the details (their [`RECENT_DAYS`]).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub recent: Vec<HistoryDay>,
    /// Month: this month's days, the 1st to its last (the days after today `none`, ahead);
    /// [`RoutinesPage::month`] says where the 1st goes.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub month: Vec<HistoryDay>,
    /// Year: whole weeks from the week a year back up to this one, oldest first, a week's days
    /// in its order (as [`RoutineDetails::year`]); the shell shows the last weeks that fit.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub year: Vec<HistoryDay>,
    /// How often, in words ("Every day", "On weekdays", "At most 3 a week").
    pub often: OftenSays,
    /// Grouped by category: the keys of the groups it can be dragged onto, which file it there
    /// ([`crate::features::routine::Event::File`]; `routine-groups.ts` `dropTarget`): every other
    /// category shown, and, filed in one, where it goes without one (none, or Shared with me for
    /// a routine shared with the user). Empty grouped by list, and in the details.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub drops: Vec<String>,
    /// Its description, one line of Markdown shown as it is (`RoutineDescription.svelte` on
    /// `HabitCard` and `HabitTable`): only when [`RoutinesLook::descriptions`] asks, on the cards
    /// and table rows (not Compact's lines), and it has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

/// The most days the Routines table shows (`routines-days.ts` `tableDays`' Auto).
pub const RECENT_DAYS: i64 = 14;

/// How often, as the words to say it (`routine-view.ts` `oftenLabel`, the editor's
/// `oftenLabel` with its presets): each is one message, so the shell only picks the string.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "say", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum OftenSays {
    /// "Every day" (`goal_label_daily`).
    Daily,
    /// "On weekdays" (`often_weekdays`).
    Weekdays,
    /// "Twice a day" (`often_twice_day`).
    TwiceADay,
    /// "Every few days" (`often_few_days`).
    FewDays,
    /// "Never" (`often_never`).
    Never,
    /// "Every week" (`often_every_week`).
    EveryWeek,
    /// "Every month" (`often_every_month`).
    EveryMonth,
    /// "3 times a week" (`goal_label_weekly`).
    TimesWeek {
        /// How many.
        count: f64,
    },
    /// "3 times a month" (`often_times_month`).
    TimesMonth {
        /// How many.
        count: f64,
    },
    /// "3 times a day" (`often_times_day`).
    TimesDay {
        /// How many.
        count: f64,
    },
    /// On some weekdays: their names joined by ", ", after "N times a day · " when `count`
    /// isn't 1.
    OnDays {
        /// How many a day.
        count: f64,
        /// The weekdays (0 = Sunday), in the week's order.
        days: Vec<i64>,
    },
    /// "At most 3 a week" (`often_at_most_day` / `_week` / `_month`).
    AtMost {
        /// How many.
        count: f64,
        /// `day`, `week` or `month`.
        per: String,
    },
    /// "At most 30 min a day" (`routine_card_at_most` of the amount in its unit, per
    /// `routine_card_per_day` / `_week` / `_month`).
    AtMostAmount {
        /// How much.
        amount: f64,
        /// Its unit.
        unit: String,
        /// `day`, `week` or `month`.
        per: String,
    },
    /// "Every 3 days" (`often_every_days` / `_weeks` / `_months`), then "after it's done"
    /// (`often_after_done_label`) or " · On schedule" (`repeat_on_schedule`).
    Every {
        /// How many units.
        n: f64,
        /// `day`, `week` or `month`.
        unit: String,
        /// Worded "Every 3 days, after it's done".
        after_done: bool,
        /// Followed by " · On schedule" (a chore that doesn't count from when it's done).
        on_schedule: bool,
    },
}

impl OftenSays {
    /// The words for a routine's how often; `ws` the week's first day (0 = Sunday).
    #[must_use]
    #[expect(clippy::float_cmp, reason = "the presets' JS `===`, exactly")]
    #[expect(clippy::cast_possible_truncation, reason = "weekdays are 0 to 6")]
    pub fn of(kind: Kind, often: &Often, unit: &str, target: f64, ws: i64) -> Self {
        // Some weekdays, sorted; all seven are every day.
        let some = |days: &Option<Vec<f64>>| -> Option<Vec<i64>> {
            let mut d: Vec<i64> = days.as_ref()?.iter().map(|&n| n as i64).collect();
            d.sort_unstable();
            d.dedup();
            (d.len() < 7).then_some(d)
        };
        match (kind, often) {
            (Kind::Avoid, Often::Times { per, count, .. }) => {
                let per = per.name().to_owned();
                if *count == 0.0 {
                    Self::Never
                } else if unit != "times" {
                    Self::AtMostAmount {
                        amount: count * target,
                        unit: unit.to_owned(),
                        per,
                    }
                } else {
                    Self::AtMost { count: *count, per }
                }
            }
            (_, Often::Times { per, count, days }) => match per {
                Period::Week => Self::TimesWeek { count: *count },
                Period::Month => Self::TimesMonth { count: *count },
                Period::Day => match some(days) {
                    None if *count == 1.0 => Self::Daily,
                    None if *count == 2.0 && kind == Kind::Build => Self::TwiceADay,
                    None => Self::TimesDay { count: *count },
                    Some(d) if *count == 1.0 && kind == Kind::Build && d == [1, 2, 3, 4, 5] => {
                        Self::Weekdays
                    }
                    Some(mut d) => {
                        d.sort_by_key(|&w| (w - ws).rem_euclid(7));
                        Self::OnDays {
                            count: *count,
                            days: d,
                        }
                    }
                },
            },
            (_, Often::Every { n, unit, from_done }) => match (kind, *n, unit, *from_done) {
                (Kind::Build, 3.0, Period::Day, true) => Self::FewDays,
                (Kind::Chore, 1.0, Period::Week, true) => Self::EveryWeek,
                (Kind::Chore, 1.0, Period::Month, true) => Self::EveryMonth,
                _ => Self::Every {
                    n: *n,
                    unit: unit.name().to_owned(),
                    after_done: kind != Kind::Chore && *from_done,
                    on_schedule: kind == Kind::Chore && !from_done,
                },
            },
        }
    }
}

/// What a group is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum GroupKind {
    /// By category: the routines without one (no heading).
    None,
    /// One of the user's categories (it shows even when empty, to drag routines onto).
    Category {
        /// Its id.
        id: String,
        /// Its name (empty: "Untitled").
        name: String,
        /// Its icon, if one was picked.
        icon: Option<String>,
        /// Its colour, if one was picked.
        color: Option<String>,
        /// It can move up: it isn't the first category (the ⋯ menu's Move up,
        /// [`crate::features::routine::CategoryAct::Move`]).
        up: bool,
        /// It can move down: it isn't the last.
        down: bool,
    },
    /// By category: Shared with me.
    Shared,
    /// By list: Only me.
    Mine,
    /// By list: a real list.
    List {
        /// Its id.
        id: String,
        /// Its name.
        name: String,
    },
    /// By list: Shared with people.
    People,
}

/// A group of the page, in order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    /// Its key (`''`, a category id, `shared`; `mine`, `list:<id>`, `people`): what a fold
    /// and a drag name.
    pub key: String,
    /// What it is.
    pub kind: GroupKind,
    /// Its routines.
    pub routines: Vec<RoutineCard>,
}

/// A switch in the sidebar's show tree (`HabitShowTree`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Switch {
    /// `mine`, `list:<id>`, `people`; `cat:<id>`, `cat:`, `cat:shared`; `kind:<kind>`.
    pub key: String,
    /// It's on.
    pub shown: bool,
    /// It's soloed.
    pub soloed: bool,
}

/// An archived routine on the page: only what its row shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchivedRow {
    /// The habit's id.
    pub id: String,
    /// Its name (empty: "Untitled").
    pub name: String,
    /// Its icon, if one was picked.
    pub icon: Option<String>,
    /// Its colour, if one was picked.
    pub color: Option<String>,
}

/// The Routines page.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutinesPage {
    /// The grouping.
    pub by: GroupBy,
    /// The groups in order, every one (the empty ones too): a category always shows, the
    /// others once they have routines.
    pub groups: Vec<Group>,
    /// Headings for the groups other than categories (once any besides none or Only me shows).
    pub headed: bool,
    /// Every routine there is: the filters leave none (the page says so, not "No routines
    /// yet"), or there are none at all (`false`, with no groups' routines).
    pub all_hidden: bool,
    /// Archived routines, newest first (folded at the bottom, not grouped; their facts are in
    /// their details).
    pub archived: Vec<ArchivedRow>,
    /// The places with a routine: Only me first, Shared with people last.
    pub places: Vec<Switch>,
    /// The categories with a routine: in their order, then none, then Shared with me.
    pub categories: Vec<Switch>,
    /// The kinds there are (a switch each when there's more than one).
    pub kinds: Vec<Switch>,
    /// How many of those are off.
    pub hidden_count: usize,
    /// There are routines at all (archived ones aside).
    pub any: bool,
    /// How many of them the switches leave on the page ("5 of 7 routines").
    pub shown_count: usize,
    /// How many there are.
    pub total_count: usize,
    /// What the switches show and what a tap on one changes (the sidebar, the phone's Layers).
    pub layers: super::routine_layers::RoutineLayers,
    /// The view the cards' history was filled for.
    pub view: RoutinesView,
    /// Today (`YYYY-MM-DD`): the day ringed in a card's history.
    pub today: String,
    /// The days over the cards' days, oldest first: in Table the [`RoutinesLook::days`] ending today
    /// (each card's `recent`; the shell shows the newest that fit, the others sideways), in Week the 7 ending today
    /// (each card's `week`); empty in the others. The shell words the weekday.
    pub days: Vec<TableDay>,
    /// The table's Days choice [`Self::days`] was filled for: Auto, the shell shows the newest
    /// that fit; a number, all of them, those that don't fit moved into view sideways.
    #[serde(default, skip_serializing_if = "RoutinesDays::is_default")]
    pub days_choice: RoutinesDays,
    /// Month: the calendar's head, the same for every card.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub month: Option<MonthHead>,
}

/// The head of Month's calendars (`HabitHistory.svelte` `monthDays`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthHead {
    /// The month (`YYYY-MM`).
    pub month: String,
    /// The weekdays in the week's order (0 = Sunday), from the week's first day.
    pub weekdays: Vec<i64>,
    /// Blanks before the 1st.
    pub pad: usize,
}

fn month_head(today: &str, ws: i64) -> Option<MonthHead> {
    let month = today.get(..7)?.to_owned();
    let first = format!("{month}-01");
    let start = week_of(&first, ws).ok()?;
    Some(MonthHead {
        weekdays: (0..7).map(|i| (ws + i) % 7).collect(),
        pad: usize::try_from(days_between(&start, &first).ok()?).ok()?,
        month,
    })
}

/// A day in the Routines table's header.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableDay {
    /// `YYYY-MM-DD`.
    pub date: String,
    /// 0 Sunday … 6 Saturday.
    pub weekday: i64,
    /// The day of the month.
    pub day: i64,
    /// It is today.
    pub today: bool,
}

fn table_days(today: &str, count: i64) -> Vec<TableDay> {
    (1 - count..=0)
        .filter_map(|n| shift_date(today, n).ok())
        .filter_map(|date| {
            let weekday = weekday_of(&date).ok()?;
            let day = date.get(8..10)?.parse().ok()?;
            Some(TableDay {
                today: date == today,
                weekday,
                day,
                date,
            })
        })
        .collect()
}

/// This month so far (`HabitDetail.svelte` `month`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Month {
    /// Days done.
    pub done: u32,
    /// Days due so far (today once done).
    pub due: u32,
    /// Avoid: the slips.
    pub slips: f64,
}

/// [`RoutineDetails::description_max`] (also for a kept model from before it).
const fn description_max() -> usize {
    super::routine_editor::DESCRIPTION_MAX
}

/// A routine's details (`HabitDetail.svelte`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutineDetails {
    /// What its card shows.
    pub card: RoutineCard,
    /// Its description (Markdown).
    pub description: String,
    /// The longest description its field lets one type ([`super::routine_editor::DESCRIPTION_MAX`]).
    #[serde(default = "description_max")]
    pub description_max: usize,
    /// Its category, if any.
    pub category: Option<String>,
    /// It's archived.
    pub archived: bool,
    /// Do, times a week or a month: this period's times (`Progress::Times`).
    pub period: Option<Progress>,
    /// This month so far.
    pub month: Month,
    /// Today's amount and goal (`dayProgress`).
    pub today_amount: f64,
    /// Of.
    pub today_need: f64,
    /// Today was skipped.
    pub skipped: bool,
    /// Skip today is offered (Do, not done yet).
    pub can_skip: bool,
    /// "One less" beside today's ring (`HabitDetail.svelte`: not Avoid, not a plain
    /// once-a-day, not watched).
    pub less: bool,
    /// That minus is on: there's something today to take back.
    pub less_on: bool,
    /// "+ Add" opens the day's amount sheet (an amount, a count or Avoid; the user takes part).
    pub add: bool,
    /// The year: whole weeks from the week a year back up to this one (days after today
    /// `none`), oldest first; the shell shows the weeks that fit.
    pub year: Vec<HistoryDay>,
    /// How many days it was done (a chore's Total when nothing can be late:
    /// `HabitDetail.svelte`'s check-ins done).
    pub days_done: usize,
    /// A routine of times a period: `day`, `week` or `month` (the rate is "of days" or "of
    /// weeks", the period "This week" or "This month"); `None` for one every N.
    pub per: Option<String>,
    /// The others in its list (agents left out): the header's faces; empty until known.
    pub shared_with: Vec<super::routine_day::Person>,
    /// Only watched: the name of whose it is (the list's owner), when known.
    pub owner: Option<String>,
    /// Someone else's routine in a list made for it, which the user does too: Leave routine
    /// (`habits.svelte.ts` `canLeave`; one only watched has Stop watching instead).
    #[serde(default)]
    pub can_leave: bool,
    /// The user's categories to file it in, in their order (Move to category…, or the ⋯'s
    /// Category of one only watched: as a drag onto a heading on the web's page).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub file_in: Vec<CategoryChoice>,
    /// Without a category it's under Shared with me (a routine shared with the user), not
    /// among the user's own: how the file sheet names "none".
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub shared: bool,
    /// Its people (`HabitPeople.svelte`); `None` outside a list.
    pub people: Option<super::routine_people::RoutinePeople>,
    /// Its rows among the Routines page's switches (its place's and its category's: `keyOf`,
    /// `catKeyOf`): the ⋯'s All routines shows them again (`habits.svelte.ts` `showAll`).
    #[serde(default)]
    pub rows: Vec<String>,
}

fn text<'a>(h: &'a Obj, k: &str) -> Option<&'a str> {
    h.get(k).and_then(Value::as_str)
}

fn opt(h: &Obj, k: &str) -> Option<String> {
    text(h, k).map(str::to_owned)
}

/// What grouping knows of the lists (`routine-groups.ts` `ListFacts`).
struct Facts<'a> {
    not_owned: BTreeSet<&'a str>,
    marked: BTreeSet<&'a str>,
    me: Option<&'a str>,
}

impl<'a> Facts<'a> {
    /// What the page knows of the lists: `not_owned` besides the spaces the user doesn't own.
    fn of(
        view: &'a ViewData,
        cx: &'a Cx,
        not_owned: &'a [String],
        spaces: &'a [ensydo_types::protocol::SpaceInfo],
    ) -> Self {
        Facts {
            not_owned: not_owned
                .iter()
                .map(String::as_str)
                .chain(
                    spaces
                        .iter()
                        .filter(|s| s.role != ensydo_types::protocol::SpaceRole::Owner)
                        .map(|s| s.id.as_str()),
                )
                .collect(),
            marked: view
                .lists
                .iter()
                .filter(|id| {
                    view.all_lists
                        .get(*id)
                        .is_some_and(|l| truthy(l.fields.get("forRoutine")))
                })
                .map(String::as_str)
                .collect(),
            me: cx.me.as_deref(),
        }
    }

    /// `sharedWithMe`.
    fn shared_with_me(&self, h: &Obj) -> bool {
        let Some(list) = list_of(h) else { return false };
        truthy(h.get("watching"))
            || (self.not_owned.contains(list)
                && (self.marked.contains(list)
                    || text(h, "createdBy")
                        .filter(|c| !c.is_empty())
                        .is_none_or(|c| Some(c) != self.me)))
    }

    /// `categoryKey`.
    fn category_key(&self, h: &Obj) -> String {
        match text(h, "category") {
            Some(c) => c.to_owned(),
            None if self.shared_with_me(h) => SHARED_WITH_ME.to_owned(),
            None => NO_CATEGORY.to_owned(),
        }
    }

    /// `listKey`.
    fn list_key(&self, h: &Obj) -> String {
        match list_of(h) {
            None => ONLY_ME.to_owned(),
            Some(l) if truthy(h.get("watching")) || self.marked.contains(l) => {
                WITH_PEOPLE.to_owned()
            }
            Some(l) => format!("list:{l}"),
        }
    }
}

fn list_of(h: &Obj) -> Option<&str> {
    text(h, "listId").filter(|l| !l.is_empty())
}

fn kind_of(h: &Obj) -> &str {
    h.get("routine")
        .and_then(|r| r.get("kind"))
        .and_then(Value::as_str)
        .unwrap_or("build")
}

fn is_place(key: &str) -> bool {
    !key.starts_with("cat:") && !key.starts_with("kind:")
}

/// `HabitUi`'s switches over the routines there are.
struct Switches<'a> {
    look: &'a RoutinesLook,
    hidden: BTreeSet<&'a str>,
    solo: BTreeSet<&'a str>,
    place_solo: bool,
    cat_solo: bool,
    kind_solo: bool,
    kinds: Vec<&'static str>,
}

impl<'a> Switches<'a> {
    fn new(
        look: &'a RoutinesLook,
        synced: &[&'a str],
        places: &[String],
        cats: &[String],
        habits: &[&Obj],
    ) -> Self {
        let solo: BTreeSet<&str> = look.solo.iter().map(String::as_str).collect();
        let kinds: Vec<&'static str> = ["build", "avoid", "chore"]
            .into_iter()
            .filter(|k| habits.iter().any(|h| kind_of(h) == *k))
            .collect();
        Self {
            look,
            hidden: look
                .hidden
                .iter()
                .map(String::as_str)
                .chain(synced.iter().copied())
                .collect(),
            place_solo: places.iter().any(|k| solo.contains(k.as_str())),
            cat_solo: cats.iter().any(|k| solo.contains(k.as_str())),
            kind_solo: kinds
                .iter()
                .any(|k| solo.contains(format!("kind:{k}").as_str())),
            solo,
            kinds,
        }
    }

    /// `shown`.
    fn shown(&self, key: &str) -> bool {
        let soloing = if is_place(key) {
            self.place_solo
        } else {
            self.cat_solo
        };
        if soloing {
            self.solo.contains(key)
        } else {
            !self.hidden.contains(key)
        }
    }

    /// `kindShown`.
    fn kind_shown(&self, kind: &str) -> bool {
        if self.kinds.len() <= 1 {
            true
        } else if self.kind_solo {
            self.solo.contains(format!("kind:{kind}").as_str())
        } else {
            !self.look.kinds_hidden.iter().any(|k| k == kind)
        }
    }
}

/// Which history a card carries.
#[derive(Clone, Copy, PartialEq, Eq)]
enum History {
    /// The page's view, Table's days this many.
    View(RoutinesView, i64),
    /// The details: the week and the recent days.
    Details,
}

impl History {
    fn has(self, view: RoutinesView) -> bool {
        match self {
            Self::View(v, _) => v == view,
            Self::Details => matches!(view, RoutinesView::Week | RoutinesView::Table),
        }
    }

    /// The table's days.
    fn recent(self) -> i64 {
        match self {
            Self::View(_, n) => n,
            Self::Details => RECENT_DAYS,
        }
    }
}

/// The days from `today` moved by `from` up to `today`, each as [`day_state`].
fn days_to_today(t: &Track, from: i64, today: &str, ws: i64) -> Vec<HistoryDay> {
    let first = first_day(&t.data);
    (from..=0)
        .filter_map(|n| shift_date(today, n).ok())
        .map(|d| day_state_from(t, d, today, ws, &first))
        .collect()
}

/// This month's days, the 1st to its last.
fn month_days(t: &Track, today: &str, ws: i64) -> Vec<HistoryDay> {
    let Some(month) = today.get(..8) else {
        return Vec::new();
    };
    let first = first_day(&t.data);
    let mut out = Vec::new();
    let mut d = format!("{month}01");
    while d.starts_with(month) {
        let Ok(next) = shift_date(&d, 1) else { break };
        out.push(day_state_from(t, d, today, ws, &first));
        d = next;
    }
    out
}

/// Whole weeks from the week a year back up to this one (53 weeks). The routine's first day
/// is found once (it reads every check-in); the days before it are `none` without asking.
fn year_days(t: &Track, today: &str, ws: i64) -> Vec<HistoryDay> {
    let Some(first) = week_of(today, ws)
        .ok()
        .and_then(|w| shift_date(&w, -7 * 52).ok())
    else {
        return Vec::new();
    };
    let start = first_day(&t.data);
    let mut out = Vec::with_capacity(53 * 7);
    let mut d = first;
    for _ in 0..53 * 7 {
        let Ok(next) = shift_date(&d, 1) else { break };
        out.push(if cmp_utf16(&d, &start).is_lt() {
            HistoryDay {
                ahead: d.as_str() > today,
                date: d,
                state: "none".to_owned(),
                pie: None,
            }
        } else {
            day_state_from(t, d, today, ws, &start)
        });
        d = next;
    }
    out
}

/// A routine's card. `people`: its list's people for turns ([`super::routines::list_people`]).
fn card(
    view: &ViewData,
    cx: &Cx,
    h: &Obj,
    label: Option<Label>,
    people: Option<&[String]>,
    history: History,
) -> RoutineCard {
    let today = cx.today.as_str();
    let ws = cx.week_start;
    let t = Track::from_json(h.get("data").unwrap_or(&Value::Null));
    let kind = kind_of(h).to_owned();
    let list_id = list_of(h);
    let stats = routine_stats(&t, today, ws).ok();
    let rate = match &t.routine.often {
        Often::Times { per, .. } if t.routine.kind == Kind::Build && *per != Period::Month => {
            habit_stats(&t.data, today, ws)
                .ok()
                .and_then(|s| s.get("rate").and_then(Value::as_f64))
        }
        _ => None,
    };
    let chore = t.routine.kind == Kind::Chore;
    let by_person = by_person_days(h);
    let name_of = |user: &str| super::members::person_known(view, &cx.emails, user).0;
    let last = if chore {
        last_by(&by_person, &t.routine).map(|c| {
            let you = Some(c.member.as_str()) == cx.me.as_deref()
                || (list_id.is_none() && c.member.is_empty());
            LastDone {
                you,
                name: if you {
                    String::new()
                } else {
                    name_of(&c.member)
                },
                days: days_between(&c.date, today).unwrap_or(0),
                date: c.date,
                member: c.member,
            }
        })
    } else {
        None
    };
    let turn = if chore && list_id.is_some() {
        turn_of(&by_person, &t.routine, people)
    } else {
        None
    };
    let your_turn = turn.is_some() && turn == cx.me;
    let turn_name = turn
        .as_deref()
        .filter(|_| !your_turn)
        .map(name_of)
        .unwrap_or_default();
    let together = list_id.is_some() && text(h, "mode") == Some("together");
    let unit = unit_of(h);
    let day = day_progress(&t, today);
    let checked_by = if together {
        h.get("byPerson")
            .and_then(Value::as_object)
            .into_iter()
            .flatten()
            .filter(|(by, days)| {
                Some(by.as_str()) != cx.me.as_deref()
                    && days
                        .get(today)
                        .and_then(|d| d.get("count"))
                        .and_then(Value::as_f64)
                        .is_some_and(|c| c > 0.0)
            })
            .map(|(by, _)| by.clone())
            .collect()
    } else {
        Vec::new()
    };
    RoutineCard {
        id: opt(h, "id").unwrap_or_default(),
        name: opt(h, "name").unwrap_or_default(),
        icon: opt(h, "icon"),
        color: opt(h, "color"),
        kind,
        list_id: list_id.map(str::to_owned),
        watching: truthy(h.get("watching")),
        takes_part: truthy(h.get("takesPart")),
        done: done_on(&t, today),
        fraction: day.fraction,
        progress: progress(&t, &unit, today, ws),
        more: day.need > 1.0 || unit != "times",
        stats: Stats {
            streak: stats.as_ref().and_then(|s| s.streak),
            best: stats.as_ref().and_then(|s| s.best),
            unit: stats.as_ref().and_then(|s| s.unit).map(str::to_owned),
            total: stats.as_ref().map_or(0.0, |s| s.total),
            on_time: stats
                .as_ref()
                .and_then(|s| s.on_time)
                .map(|(count, of)| OnTime { count, of }),
            rate,
        },
        due_in: if chore {
            due_in(&t, today).ok().flatten()
        } else {
            None
        },
        last,
        turn,
        your_turn,
        turn_name,
        checked_by,
        label,
        week: if history.has(RoutinesView::Week) {
            days_to_today(&t, -6, today, ws)
        } else {
            Vec::new()
        },
        recent: if history.has(RoutinesView::Table) {
            days_to_today(&t, 1 - history.recent(), today, ws)
        } else {
            Vec::new()
        },
        month: if history.has(RoutinesView::Month) {
            month_days(&t, today, ws)
        } else {
            Vec::new()
        },
        year: if history.has(RoutinesView::Year) {
            year_days(&t, today, ws)
        } else {
            Vec::new()
        },
        often: OftenSays::of(
            t.routine.kind,
            &t.routine.often,
            &unit_of(h),
            t.routine.target,
            ws,
        ),
        drops: Vec::new(),
        description: None,
    }
}

/// A day of a routine's history: its state, pie and whether it's ahead. `first`: the routine's
/// first day ([`first_day`]), worked out once for a run of days since it reads every check-in.
pub(super) fn day_state_from(
    t: &Track,
    date: String,
    today: &str,
    ws: i64,
    first: &str,
) -> HistoryDay {
    let state = routine_day_state_from(t, &date, today, ws, first).unwrap_or("none");
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "0 to 360"
    )]
    let pie = (state == "partial")
        .then(|| (day_progress(t, &date).fraction.clamp(0.0, 1.0) * 360.0).round() as u16);
    HistoryDay {
        ahead: date.as_str() > today,
        date,
        state: state.to_owned(),
        pie,
    }
}

fn category_name(view: &ViewData, id: &str) -> String {
    view.habit_categories
        .iter()
        .find(|c| text(c, "id") == Some(id))
        .and_then(|c| opt(c, "name"))
        .unwrap_or_default()
}

/// The Routines page. `people`: a list's people for turns, `None` while not known; `settings`:
/// the settings record's fields (its `habitsHidden`); `spaces`: the spaces the user is in (the
/// lists they don't own, besides the look's).
#[must_use]
pub fn page(
    view: &ViewData,
    cx: &Cx,
    look: &RoutinesLook,
    people: &dyn Fn(&str) -> Option<Vec<String>>,
    settings: Option<&serde_json::Map<String, Value>>,
    spaces: &[ensydo_types::protocol::SpaceInfo],
) -> RoutinesPage {
    let today = cx.today.as_str();
    let synced: Vec<&str> = settings
        .and_then(|f| f.get("habitsHidden"))
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let facts = Facts::of(view, cx, &look.not_owned, spaces);
    let habits: Vec<&Obj> = view.habits.iter().collect();
    // `HabitUi.keys`: Only me first, Shared with people last, the rest as met.
    let mut places: Vec<String> = Vec::new();
    for h in &habits {
        let k = facts.list_key(h);
        if !places.contains(&k) {
            places.push(k);
        }
    }
    let rank = |k: &str| match k {
        ONLY_ME => 0,
        WITH_PEOPLE => 2,
        _ => 1,
    };
    places.sort_by_key(|k| rank(k));
    // `HabitUi.catKeys`.
    let cat_there: BTreeSet<String> = habits
        .iter()
        .map(|h| format!("cat:{}", facts.category_key(h)))
        .collect();
    let cats: Vec<String> = view
        .habit_categories
        .iter()
        .filter_map(|c| text(c, "id").map(|id| format!("cat:{id}")))
        .chain(["cat:".to_owned(), "cat:shared".to_owned()])
        .filter(|k| cat_there.contains(k))
        .collect();
    let sw = Switches::new(look, &synced, &places, &cats, &habits);
    // The real lists in the sidebar's order, with their names there ("Garden › Beds").
    let area_lists = super::browse::sidebar_lists(view, &|id| !facts.not_owned.contains(id));
    let shown_name = |id: &str| {
        area_lists
            .iter()
            .find(|(l, _)| l == id)
            .map(|(_, n)| n.clone())
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| list_name(view, id))
    };

    let passes = |h: &Obj| {
        let kind = kind_of(h);
        sw.kind_shown(kind)
            && (!look.today_only
                || kind == "avoid"
                || is_due_on(
                    &Track::from_json(h.get("data").unwrap_or(&Value::Null)),
                    today,
                    cx.week_start,
                )
                .unwrap_or(false))
    };
    let placed: Vec<&Obj> = habits
        .iter()
        .copied()
        .filter(|h| passes(h))
        .filter(|h| {
            sw.shown(&facts.list_key(h)) && sw.shown(&format!("cat:{}", facts.category_key(h)))
        })
        .collect();

    let label_of = |h: &Obj| -> Option<Label> {
        match look.by {
            GroupBy::Category => {
                let l = list_of(h)?;
                (!truthy(h.get("watching")) && !facts.marked.contains(l)).then(|| Label::List {
                    id: l.to_owned(),
                    name: shown_name(l),
                })
            }
            GroupBy::List => {
                let id = text(h, "category")?;
                Some(Label::Category {
                    id: id.to_owned(),
                    name: category_name(view, id),
                })
            }
        }
    };
    let card_of = |h: &Obj| {
        let ppl = list_of(h).and_then(people);
        let mut c = card(
            view,
            cx,
            h,
            label_of(h),
            ppl.as_deref(),
            History::View(look.view, look.days.count()),
        );
        if look.descriptions && look.view != RoutinesView::Compact {
            c.description = opt(h, "description").filter(|d| !d.trim().is_empty());
        }
        c
    };

    let mut groups: Vec<Group> = match look.by {
        GroupBy::Category => {
            let mut g = vec![Group {
                key: NO_CATEGORY.into(),
                kind: GroupKind::None,
                routines: Vec::new(),
            }];
            // (moved past the next one shown: `moveCategory`'s `shownCats`)
            let shown: Vec<(&Obj, &str)> = view
                .habit_categories
                .iter()
                .filter_map(|c| Some((c, text(c, "id")?)))
                .filter(|(_, id)| sw.shown(&format!("cat:{id}")))
                .collect();
            let last = shown.len().saturating_sub(1);
            g.extend(shown.into_iter().enumerate().map(|(i, (c, id))| Group {
                key: id.to_owned(),
                kind: GroupKind::Category {
                    id: id.to_owned(),
                    name: opt(c, "name").unwrap_or_default(),
                    icon: opt(c, "icon"),
                    color: opt(c, "color"),
                    up: i > 0,
                    down: i < last,
                },
                routines: Vec::new(),
            }));
            g.push(Group {
                key: SHARED_WITH_ME.into(),
                kind: GroupKind::Shared,
                routines: Vec::new(),
            });
            g
        }
        GroupBy::List => {
            let mut g = vec![Group {
                key: ONLY_ME.into(),
                kind: GroupKind::Mine,
                routines: Vec::new(),
            }];
            g.extend(
                area_lists
                    .iter()
                    .filter(|(id, _)| sw.shown(&format!("list:{id}")))
                    .map(|(id, _)| Group {
                        key: format!("list:{id}"),
                        kind: GroupKind::List {
                            name: shown_name(id),
                            id: id.clone(),
                        },
                        routines: Vec::new(),
                    }),
            );
            g.push(Group {
                key: WITH_PEOPLE.into(),
                kind: GroupKind::People,
                routines: Vec::new(),
            });
            g
        }
    };
    for h in &placed {
        let key = match look.by {
            GroupBy::Category => facts.category_key(h),
            GroupBy::List => facts.list_key(h),
        };
        if let Some(g) = groups.iter_mut().find(|g| g.key == key) {
            g.routines.push(card_of(h));
        }
    }
    if look.by == GroupBy::Category {
        // Where each can be dragged (`routine-groups.ts` `dropTarget`): another category shown,
        // or out of its own to where it goes without one (`categoryKey` with none).
        let shown_cats: Vec<String> = groups
            .iter()
            .filter(|g| matches!(g.kind, GroupKind::Category { .. }))
            .map(|g| g.key.clone())
            .collect();
        let outs: BTreeMap<&str, &str> = placed
            .iter()
            .filter_map(|h| {
                let out = if facts.shared_with_me(h) {
                    SHARED_WITH_ME
                } else {
                    NO_CATEGORY
                };
                Some((text(h, "id")?, out))
            })
            .collect();
        for g in &mut groups {
            let from = g.key.clone();
            for r in &mut g.routines {
                let out = outs.get(r.id.as_str()).copied().unwrap_or(NO_CATEGORY);
                r.drops = shown_cats
                    .iter()
                    .filter(|k| **k != from)
                    .cloned()
                    .chain((from != out).then(|| out.to_owned()))
                    .collect();
            }
        }
    }
    let headed = groups.iter().any(|g| {
        !matches!(g.kind, GroupKind::None | GroupKind::Mine)
            && (matches!(g.kind, GroupKind::Category { .. }) || !g.routines.is_empty())
    });
    // A heading with nothing under it isn't sent ("Shared with me 0", XpzqG1dE), but a category's,
    // to drag routines onto. (Those without a category stay too: no heading, and where drags go.)
    groups.retain(|g| {
        !g.routines.is_empty() || matches!(g.kind, GroupKind::None | GroupKind::Category { .. })
    });
    let all_hidden = !places.is_empty()
        && (places.iter().all(|k| !sw.shown(k)) || (!habits.is_empty() && placed.is_empty()));
    let switch = |key: String, shown: bool| Switch {
        soloed: sw.solo.contains(key.as_str()),
        key,
        shown,
    };
    let places_sw: Vec<Switch> = places
        .iter()
        .map(|k| switch(k.clone(), sw.shown(k)))
        .collect();
    let cats_sw: Vec<Switch> = cats
        .iter()
        .map(|k| switch(k.clone(), sw.shown(k)))
        .collect();
    let kinds_sw: Vec<Switch> = sw
        .kinds
        .iter()
        .map(|k| switch(format!("kind:{k}"), sw.kind_shown(k)))
        .collect();
    let hidden_count = places_sw
        .iter()
        .chain(&cats_sw)
        .chain(&kinds_sw)
        .filter(|s| !s.shown)
        .count();
    let shown = |k: &str| sw.shown(k);
    let kind_shown = |k: &str| sw.kind_shown(k);
    let layers = super::routine_layers::build(
        view,
        &super::routine_layers::State {
            places: &places,
            cats: &cats,
            kinds: &sw.kinds,
            hidden: &sw.hidden,
            solo: &look.solo,
            place_solo: sw.place_solo,
            cat_solo: sw.cat_solo,
            kind_solo: sw.kind_solo,
            today_only: look.today_only,
            shown: &shown,
            kind_shown: &kind_shown,
        },
        &|id| !facts.not_owned.contains(id),
    );
    RoutinesPage {
        layers,
        by: look.by,
        headed,
        all_hidden,
        archived: view
            .archived_habits
            .iter()
            .map(|h| ArchivedRow {
                id: opt(h, "id").unwrap_or_default(),
                name: opt(h, "name").unwrap_or_default(),
                icon: opt(h, "icon"),
                color: opt(h, "color"),
            })
            .collect(),
        groups,
        places: places_sw,
        categories: cats_sw,
        kinds: kinds_sw,
        hidden_count,
        any: !habits.is_empty(),
        shown_count: placed.len(),
        total_count: habits.len(),
        view: look.view,
        today: today.to_owned(),
        days: match look.view {
            RoutinesView::Table => table_days(today, look.days.count()),
            RoutinesView::Week => table_days(today, 7),
            _ => Vec::new(),
        },
        days_choice: look.days,
        month: if look.view == RoutinesView::Month {
            month_head(today, cx.week_start)
        } else {
            None
        },
    }
}

/// One of the user's categories, to file a routine in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryChoice {
    /// Its id.
    pub id: String,
    /// Its name (empty: untitled).
    pub name: String,
}

/// A routine's details; `None` when it isn't there. `people`: its list's people for turns.
#[must_use]
pub fn details<'a>(
    view: &ViewData,
    cx: &Cx,
    id: &str,
    people: &dyn Fn(&str) -> Option<Vec<String>>,
    spaces: &[ensydo_types::protocol::SpaceInfo],
    members: &dyn Fn(&str) -> Option<&'a super::members::People>,
) -> Option<RoutineDetails> {
    let today = cx.today.as_str();
    let ws = cx.week_start;
    let (h, archived) = view
        .habits
        .iter()
        .map(|h| (h, false))
        .chain(view.archived_habits.iter().map(|h| (h, true)))
        .find(|(h, _)| text(h, "id") == Some(id))?;
    let t = Track::from_json(h.get("data").unwrap_or(&Value::Null));
    let ppl = list_of(h).and_then(people);
    // The details have no chip (`HabitDetail.svelte`).
    let card = card(view, cx, h, None, ppl.as_deref(), History::Details);
    let period = match &t.routine.often {
        Often::Times { per, .. } if t.routine.kind == Kind::Build && *per != Period::Day => {
            period_progress(&t, today, ws, None)
                .ok()
                .flatten()
                .map(|p| Progress::Times {
                    done: p.times,
                    need: p.need,
                })
        }
        _ => None,
    };
    let mut month = Month::default();
    let first = first_day(&t.data);
    let mut d = format!("{}01", today.get(..8).unwrap_or(today));
    while d.as_str() <= today {
        let s = routine_day_state_from(&t, &d, today, ws, &first).unwrap_or("none");
        if s == "done" {
            month.done += 1;
        }
        if matches!(s, "done" | "missed" | "overdue") || (s == "partial" && d != today) {
            month.due += 1;
        }
        if t.routine.kind == Kind::Avoid {
            month.slips += t.data.checkins.get(&d).map_or(0.0, |c| c.count);
        }
        let Ok(next) = shift_date(&d, 1) else { break };
        d = next;
    }
    let dp = day_progress(&t, today);
    let plain = super::routine_taps::day_tap(h, today) != super::routine_taps::DayTap::Edit;
    let watching = truthy(h.get("watching"));
    let takes_part = truthy(h.get("takesPart"));
    let year = year_days(&t, today, ws);
    let facts = super::routine_people::facts(view, cx, h, &t, spaces, members);
    let can_leave = !watching
        && list_of(h).is_some_and(|l| {
            view.all_lists
                .get(l)
                .is_some_and(|x| truthy(x.fields.get("forRoutine")))
                && super::routine_move::role_in(spaces, l)
                    != ensydo_types::protocol::SpaceRole::Owner
        });
    let file_in = view
        .habit_categories
        .iter()
        .filter_map(|c| {
            Some(CategoryChoice {
                id: opt(c, "id")?,
                name: opt(c, "name").unwrap_or_default(),
            })
        })
        .collect();
    // Not owned from `spaces` alone: `look.not_owned` (in `page`) is a test-only stand-in for them.
    let page = Facts::of(view, cx, &[], spaces);
    let shared = page.shared_with_me(h);
    let rows = vec![page.list_key(h), format!("cat:{}", page.category_key(h))];
    Some(RoutineDetails {
        rows,
        can_leave,
        file_in,
        shared,
        shared_with: facts.shared_with,
        owner: facts.owner,
        people: facts.people,
        description: opt(h, "description").unwrap_or_default(),
        description_max: description_max(),
        category: opt(h, "category"),
        archived,
        period,
        month,
        today_amount: dp.amount,
        today_need: dp.need,
        skipped: t.data.checkins.get(today).is_some_and(|c| c.skipped),
        can_skip: takes_part && t.routine.kind == Kind::Build && dp.amount < dp.need,
        less: t.routine.kind != Kind::Avoid && !plain && !watching,
        less_on: dp.amount > 0.0,
        add: takes_part && !watching && (!plain || t.routine.kind == Kind::Avoid),
        year,
        days_done: t.data.checkins.keys().filter(|d| done_on(&t, d)).count(),
        per: match &t.routine.often {
            Often::Times { per, .. } => Some(per.name().to_owned()),
            Often::Every { .. } => None,
        },
        card,
    })
}
