//! Settings that follow the user to every device.

use serde::de::{Error as _, Unexpected};
use serde::{Deserialize, Deserializer, Serialize};

use super::super::Extra;
use crate::js::Record;

/// `SwipeActionSchema`: what a swipe on a task does.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SwipeAction {
    /// Selects it.
    Select,
    /// Completes it.
    Complete,
    /// Deletes it.
    Delete,
    /// Moves it to today.
    Today,
    /// Moves it to tomorrow.
    Tomorrow,
    /// Opens its date picker.
    Date,
    /// Opens its menu.
    Menu,
    /// Nothing.
    None,
}

/// `SettingsFieldsSchema.timeFormat`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum TimeFormat {
    /// From the language and region.
    #[serde(rename = "auto")]
    Auto,
    /// 24 hours.
    #[serde(rename = "24")]
    H24,
    /// 12 hours.
    #[serde(rename = "12")]
    H12,
}

/// `SettingsFieldsSchema.dateFormat`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DateFormat {
    /// From the language and region.
    Auto,
    /// Day.month.year.
    Dmy,
    /// Month/day/year.
    Mdy,
    /// Year-month-day.
    Ymd,
}

/// `SettingsFieldsSchema.weekStart`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WeekStart {
    /// From the language and region.
    Auto,
    /// Monday.
    Mon,
    /// Sunday.
    Sun,
}

/// `SettingsFieldsSchema.showcases` entries.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Showcase {
    /// The saved filter made along with the project, or null.
    pub filter: Option<String>,
    /// Keys from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `SettingsFieldsSchema.planHours` entries: a day's planning hours.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlanHours {
    /// Start ("HH:mm").
    #[serde(deserialize_with = "hh_mm")]
    pub from: String,
    /// End ("HH:mm"; "24:00" is the day's end).
    #[serde(deserialize_with = "hh_mm_or_end")]
    pub to: String,
    /// Keys from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `SettingsFieldsSchema.started`: the Get started checklist.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Started {
    /// Steps done, by name, with when (ISO).
    pub done: Record<String>,
    /// Steps skipped, by name, with when (ISO).
    pub skipped: Record<String>,
    /// When it was hidden (null: shown).
    pub hidden: Option<String>,
    /// Keys from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `SettingsFieldsSchema`: settings that follow the user to every device.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SettingsFields {
    /// An accent colour name, or null for the default.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub accent: Option<Option<String>>,
    /// The ID of the list that is the user's Inbox (set by the engine after a pull).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inbox: Option<String>,
    /// Tag colours: palette names by tag key.
    #[serde(
        default,
        rename = "tagColors",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub tag_colors: Option<Record<String>>,
    /// Times in 24 or 12 hours.
    #[serde(
        default,
        rename = "timeFormat",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub time_format: Option<TimeFormat>,
    /// Full dates format.
    #[serde(
        default,
        rename = "dateFormat",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub date_format: Option<DateFormat>,
    /// The first day of the week.
    #[serde(
        default,
        rename = "weekStart",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub week_start: Option<WeekStart>,
    /// Due counts next to lists and views in the sidebar.
    #[serde(
        default,
        rename = "showCounts",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub show_counts: Option<bool>,
    /// Progress pies next to lists in the sidebar and list switcher.
    #[serde(
        default,
        rename = "showProgress",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub show_progress: Option<bool>,
    /// What swiping a task to the right does (touch).
    #[serde(
        default,
        rename = "swipeRight",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub swipe_right: Option<SwipeAction>,
    /// What swiping a task to the left does (touch).
    #[serde(
        default,
        rename = "swipeLeft",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub swipe_left: Option<SwipeAction>,
    /// Completed sections and columns stay open once opened.
    #[serde(
        default,
        rename = "showDone",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub show_done: Option<bool>,
    /// Shown completed tasks go in a Completed section at the list's end.
    #[serde(
        default,
        rename = "doneSection",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub done_section: Option<bool>,
    /// Notify: a task assigned to me by someone else.
    #[serde(
        default,
        rename = "notifyAssigned",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub notify_assigned: Option<bool>,
    /// Notify: comments on tasks I follow.
    #[serde(
        default,
        rename = "notifyComments",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub notify_comments: Option<bool>,
    /// Notify: a task I assigned is done.
    #[serde(
        default,
        rename = "notifyCompleted",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub notify_completed: Option<bool>,
    /// Notify: all activity.
    #[serde(
        default,
        rename = "notifyAll",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub notify_all: Option<bool>,
    /// A card when a task was just changed on another of the user's devices.
    #[serde(
        default,
        rename = "notifyOwnDevices",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub notify_own_devices: Option<bool>,
    /// Links typed on the web get their page's title through the server.
    #[serde(
        default,
        rename = "linkTitles",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub link_titles: Option<bool>,
    /// The reminder a task gets when it's given a time; null: none.
    #[serde(
        default,
        rename = "defaultReminder",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub default_reminder: Option<Option<i32>>,
    /// The daily overdue nudge: `off`, `daily` or `weekdays`.
    #[serde(
        default,
        rename = "overdueNudge",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub overdue_nudge: Option<String>,
    /// The overdue nudge's time ("HH:mm").
    #[serde(
        default,
        rename = "overdueNudgeTime",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub overdue_nudge_time: Option<String>,
    /// The streak reminder: `off` or `on`.
    #[serde(
        default,
        rename = "streakReminder",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub streak_reminder: Option<String>,
    /// The streak reminder's time ("HH:mm").
    #[serde(
        default,
        rename = "streakReminderTime",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub streak_reminder_time: Option<String>,
    /// The profile picture the user uploaded (a data: URL), or null.
    #[serde(
        default,
        rename = "ownAvatar",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub own_avatar: Option<Option<String>>,
    /// The sign-in provider's picture (a data: URL), or null.
    #[serde(
        default,
        rename = "providerAvatar",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub provider_avatar: Option<Option<String>>,
    /// Which of a task's actions also show as icons in its details.
    #[serde(
        default,
        rename = "detailActions",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub detail_actions: Option<Vec<String>>,
    /// One-time tips on gestures show.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub tips: Option<bool>,
    /// The tips already shown, by name, with when (ISO).
    #[serde(
        default,
        rename = "tipsSeen",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub tips_seen: Option<Record<String>>,
    /// The showcase projects this user added, by the project list's ID.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub showcases: Option<Record<Showcase>>,
    /// What the calendar view hides, by key.
    #[serde(
        default,
        rename = "calendarHidden",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub calendar_hidden: Option<Vec<String>>,
    /// The calendar's planning hours per weekday, Sunday first.
    #[serde(
        default,
        rename = "planHours",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "week"
    )]
    pub plan_hours: Option<Vec<Option<PlanHours>>>,
    /// What the Habits page hides, by key.
    #[serde(
        default,
        rename = "habitsHidden",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub habits_hidden: Option<Vec<String>>,
    /// The donate prompt shows.
    #[serde(
        default,
        rename = "supportPrompts",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub support_prompts: Option<bool>,
    /// Something that goes wrong asks once whether to send a report.
    #[serde(
        default,
        rename = "askReports",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub ask_reports: Option<bool>,
    /// Always send crash reports, without asking.
    #[serde(
        default,
        rename = "alwaysReports",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub always_reports: Option<bool>,
    /// The page colour in light, by name.
    #[serde(
        default,
        rename = "lightBackground",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub light_background: Option<String>,
    /// The page colour in dark, by name.
    #[serde(
        default,
        rename = "darkBackground",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub dark_background: Option<String>,
    /// The Get started checklist.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub started: Option<Started>,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `/^([01]\d|2[0-3]):[0-5]\d$/`: a time of day, "00:00" to "23:59" (valibot's `isoTime` too).
pub(super) fn is_hh_mm(s: &str) -> bool {
    match s.as_bytes() {
        [h1, h2, b':', m1, m2] => {
            let hour = matches!(h1, b'0' | b'1') && h2.is_ascii_digit()
                || *h1 == b'2' && matches!(h2, b'0'..=b'3');
            hour && matches!(m1, b'0'..=b'5') && m2.is_ascii_digit()
        }
        _ => false,
    }
}

fn hh_mm<'de, D: Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    let s = String::deserialize(d)?;
    if is_hh_mm(&s) {
        Ok(s)
    } else {
        Err(D::Error::invalid_value(
            Unexpected::Str(&s),
            &"a time HH:mm",
        ))
    }
}

/// `/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/`
fn hh_mm_or_end<'de, D: Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    let s = String::deserialize(d)?;
    if is_hh_mm(&s) || s == "24:00" {
        Ok(s)
    } else {
        Err(D::Error::invalid_value(
            Unexpected::Str(&s),
            &"a time HH:mm or 24:00",
        ))
    }
}

/// `v.length(7)`: a day each, Sunday first.
fn week<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Vec<Option<PlanHours>>>, D::Error> {
    let days = Vec::<Option<PlanHours>>::deserialize(d)?;
    if days.len() == 7 {
        Ok(Some(days))
    } else {
        Err(D::Error::invalid_length(days.len(), &"7 days"))
    }
}

#[cfg(test)]
mod tests {
    use super::is_hh_mm;

    #[test]
    fn times_of_day_as_the_ts_regex() {
        for ok in ["00:00", "08:30", "19:59", "20:00", "23:59"] {
            assert!(is_hh_mm(ok), "{ok}");
        }
        for bad in [
            "24:00", "8:00", "25:00", "12:60", "12:5", "1200", " 12:00", "２3:00",
        ] {
            assert!(!is_hh_mm(bad), "{bad}");
        }
    }
}
