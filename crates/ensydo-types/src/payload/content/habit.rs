//! Habits, their logs, prefs and categories.

use serde::de::{Error as _, Unexpected};
use serde::{Deserialize, Deserializer, Serialize};

use super::super::{Extra, Stamped};
use crate::js::Record;

/// `MAX_REMINDERS`: reminder times in a habit's old form.
pub const MAX_REMINDERS: usize = 10;
/// `MAX_HABIT_REMINDERS`: reminder times in a habitPrefs (one an hour).
pub const MAX_HABIT_REMINDERS: usize = 24;

/// `v.pipe(v.array(v.pipe(v.string(), v.isoTime())), v.maxLength(MAX))`: up to `MAX` times
/// "HH:MM" (a newer client's longer list is refused, as TS refuses it, and its record kept).
fn reminder_times<'de, const MAX: usize, D: Deserializer<'de>>(
    d: D,
) -> Result<Option<Vec<String>>, D::Error> {
    let times = Vec::<String>::deserialize(d)?;
    if let Some(bad) = times.iter().find(|t| !super::settings::is_hh_mm(t)) {
        return Err(D::Error::invalid_value(
            Unexpected::Str(bad),
            &"a time HH:mm",
        ));
    }
    if times.len() > MAX {
        return Err(D::Error::invalid_length(
            times.len(),
            &"fewer reminder times",
        ));
    }
    Ok(Some(times))
}

/// `HabitGoalSchema.per`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GoalPer {
    /// A day.
    Day,
    /// A week.
    Week,
}

/// `HabitGoalSchema`: `count` check-ins a day or a week.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HabitGoal {
    /// Per day or per week.
    pub per: GoalPer,
    /// How many (1-99).
    pub count: u8,
    /// Days only: the weekdays (0 = Sunday).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub days: Option<Vec<u8>>,
    /// Keys from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `HabitOftenSchema`: how often a routine is meant to happen.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HabitOften {
    /// `times` or `every`.
    #[serde(rename = "type")]
    pub kind: String,
    /// `day`, `week` or `month`.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub per: Option<String>,
    /// How many times (0-99).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub count: Option<u8>,
    /// The weekdays (0 = Sunday).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub days: Option<Vec<u8>>,
    /// Once every `n` units.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub n: Option<u16>,
    /// `day`, `week` or `month`.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub unit: Option<String>,
    /// `schedule` or `done`.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub from: Option<String>,
    /// Keys from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `HabitAmountSchema`: how much makes one time.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HabitAmount {
    /// The amount (1-99999).
    pub target: u32,
    /// `times`, `pages`, `min`, ... or the user's own word.
    pub unit: String,
    /// How much a tap adds (1-99999).
    pub step: u32,
    /// Keys from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `HabitWhoSchema`: who does a chore in a shared list.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HabitWho {
    /// `anyone`, `turns` or `one`.
    pub mode: String,
    /// User IDs, in the order they take turns.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub members: Option<Vec<String>>,
    /// The one person, for `one`.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub person: Option<Option<String>>,
    /// Keys from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// The fields of `HabitCheckinSchema`: one day's check-ins of a habit.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HabitCheckinFields {
    /// How much it was done that day.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub count: Option<u32>,
    /// Skipped (ill, on holiday).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub skipped: Option<bool>,
    /// The member (user ID) this check-in is credited to.
    #[serde(
        default,
        rename = "for",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub for_member: Option<Option<String>>,
    /// Keys from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `HabitCheckinSchema`.
pub type HabitCheckin = Stamped<HabitCheckinFields>;

/// The fields of `HabitJoinSchema`: one person's part in an Each-of-us habit.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HabitJoinFields {
    /// Joined (true) or left (false).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub on: Option<bool>,
    /// Keys from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `HabitJoinSchema`.
pub type HabitJoin = Stamped<HabitJoinFields>;

/// `HabitFieldsSchema.mode`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum HabitMode {
    /// Anyone's check-ins count (the default).
    Together,
    /// Everyone who joined has their own track.
    Each,
}

/// `HabitFieldsSchema`: what to do how often.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HabitFields {
    /// The habit's name.
    pub name: String,
    /// One line of Markdown under the name.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub description: Option<String>,
    /// `"lucide:<icon name>"` or `"emoji:<emoji>"`, or null.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub icon: Option<Option<String>>,
    /// A colour name, or null for the accent.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub color: Option<Option<String>>,
    /// Its goal.
    pub goal: HabitGoal,
    /// Old form: reminder times ("HH:MM"), up to `MAX_REMINDERS`.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "reminder_times::<MAX_REMINDERS, _>"
    )]
    pub reminders: Option<Vec<String>>,
    /// Fractional index.
    pub order: String,
    /// Old form: its category's record ID, or null.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub category: Option<Option<String>>,
    /// The local date it started.
    #[serde(rename = "startDate")]
    pub start_date: String,
    /// Old form: archived, an ISO timestamp or null.
    #[serde(
        default,
        rename = "archivedAt",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub archived_at: Option<Option<String>>,
    /// ISO timestamp: in the trash, or null.
    #[serde(
        default,
        rename = "deletedAt",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub deleted_at: Option<Option<String>>,
    /// Old form: check-ins by local date.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub checkins: Option<Record<HabitCheckin>>,
    /// In a list: whose check-ins count.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub mode: Option<HabitMode>,
    /// Each of us: who joined (or left), by user ID.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub joined: Option<Record<HabitJoin>>,
    /// `build`, `avoid` or `chore`.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub kind: Option<String>,
    /// How often.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub often: Option<HabitOften>,
    /// How much makes one time; null: once.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub amount: Option<Option<HabitAmount>>,
    /// Who does a chore in a shared list; null: anyone.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub who: Option<Option<HabitWho>>,
    /// Who made it (user ID).
    #[serde(
        default,
        rename = "createdBy",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub created_by: Option<Option<String>>,
    /// The IDs it had before it was moved to another space, oldest first.
    #[serde(
        default,
        rename = "formerIds",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub former_ids: Option<Vec<String>>,
    /// When values were written that were brought over to this moved routine, by field
    /// (`BroughtEntrySchema`).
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

/// `HabitLogFieldsSchema`: one person's check-ins of a habit in one year.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HabitLogFields {
    /// The habit's record ID.
    pub habit: String,
    /// Whose check-ins: a user ID.
    pub user: String,
    /// The year (1900-9999).
    pub year: u16,
    /// Check-ins by local date.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub days: Option<Record<HabitCheckin>>,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `HabitPrefsFieldsSchema`: this user's own parts of a habit.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HabitPrefsFields {
    /// The habit's record ID.
    pub habit: String,
    /// Reminder times ("HH:MM", local), up to `MAX_HABIT_REMINDERS`.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "reminder_times::<MAX_HABIT_REMINDERS, _>"
    )]
    pub reminders: Option<Vec<String>>,
    /// Fractional index, for the order on the Habits page.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub order: Option<String>,
    /// Its category's record ID, or null.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub category: Option<Option<String>>,
    /// ISO timestamp: archived, or null.
    #[serde(
        default,
        rename = "archivedAt",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub archived_at: Option<Option<String>>,
    /// The IDs the routine had before this user moved it.
    #[serde(
        default,
        rename = "formerIds",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub former_ids: Option<Vec<String>>,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `HabitCategoryFieldsSchema`: a heading on the Habits page that groups habits.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HabitCategoryFields {
    /// The category's name.
    pub name: String,
    /// Fractional index.
    pub order: String,
    /// ISO timestamp; set when deleted.
    #[serde(
        default,
        rename = "deletedAt",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub deleted_at: Option<Option<String>>,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}
