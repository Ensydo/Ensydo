//! Payloads of content: sections, settings, habits, calendars, filters, templates.

use serde::{Deserialize, Serialize};

use super::{Extra, ItemFields, ListLayout, ListView};

mod habit;
mod settings;

pub use habit::*;
pub use settings::*;

/// `SectionFieldsSchema`: a heading inside a list that groups its tasks.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SectionFields {
    /// The section's name.
    pub name: String,
    /// Fractional index, for the order within the list.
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

/// `CalendarSourceSchema`: where a calendar's events come from.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind")]
pub enum CalendarSource {
    /// An ICS link.
    #[serde(rename = "ics")]
    Ics {
        /// http(s) URL.
        url: String,
        /// Keys from newer clients.
        #[serde(flatten)]
        extra: Extra,
    },
}

/// `CalendarFieldsSchema`: an external calendar, in the personal space.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CalendarFields {
    /// The calendar's name.
    pub name: String,
    /// A colour name from the app's palette.
    pub color: String,
    /// Where its events come from.
    pub source: CalendarSource,
    /// Hidden everywhere.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub hidden: Option<bool>,
    /// Shown in Today, Tomorrow and Next 7 days.
    #[serde(rename = "inToday")]
    pub in_today: bool,
    /// Notifications for its events: `off`, `alarms` or minutes before the start.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub notify: Option<String>,
    /// All-day events notify at 9:00 that day.
    #[serde(
        default,
        rename = "notifyAllDay",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub notify_all_day: Option<bool>,
    /// The web app may load it through the server.
    #[serde(
        default,
        rename = "viaServer",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub via_server: Option<bool>,
    /// Fractional index, for the order in Settings.
    pub order: String,
    /// ISO timestamp when removed.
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

/// `FILTER_DATES`: the date presets of a filter's start date and deadline rules.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FilterDate {
    /// Before today.
    Overdue,
    /// Today.
    Today,
    /// Tomorrow.
    Tomorrow,
    /// The next seven days.
    Next7,
    /// After that.
    Later,
    /// Any date.
    Any,
    /// No date.
    None,
}

/// `FilterRulesSchema.priorities` entries: `v.picklist([0, 1, 2, 3])`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum FilterPriority {
    /// None.
    None,
    /// Low.
    Low,
    /// Medium.
    Medium,
    /// High.
    High,
}

impl Serialize for FilterPriority {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_u8(match self {
            FilterPriority::None => 0,
            FilterPriority::Low => 1,
            FilterPriority::Medium => 2,
            FilterPriority::High => 3,
        })
    }
}

impl<'de> Deserialize<'de> for FilterPriority {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        use serde::de::{Error as _, Unexpected};
        match u64::deserialize(d)? {
            0 => Ok(FilterPriority::None),
            1 => Ok(FilterPriority::Low),
            2 => Ok(FilterPriority::Medium),
            3 => Ok(FilterPriority::High),
            n => Err(D::Error::invalid_value(
                Unexpected::Unsigned(n),
                &"0, 1, 2 or 3",
            )),
        }
    }
}

/// `FilterRulesSchema.status`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FilterStatus {
    /// Open tasks (the default).
    Open,
    /// Done ones.
    Done,
    /// Won't-do ones.
    Wontdo,
    /// All of them.
    All,
}

/// `FilterRulesSchema`: what a saved filter matches. A loose object: newer clients' keys are kept.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FilterRules {
    /// Tag names.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub tags: Option<Vec<String>>,
    /// Every tag must match.
    #[serde(
        default,
        rename = "tagsAll",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub tags_all: Option<bool>,
    /// List IDs.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub lists: Option<Vec<String>>,
    /// 0 none, 1 low, 2 medium, 3 high.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub priorities: Option<Vec<FilterPriority>>,
    /// User IDs, or "me" or "none".
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub assignees: Option<Vec<String>>,
    /// Start date presets.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub start: Option<Vec<FilterDate>>,
    /// Deadline presets.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub deadline: Option<Vec<FilterDate>>,
    /// Open, done, won't-do or all.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub status: Option<FilterStatus>,
    /// Keys from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `FilterFieldsSchema`: a saved filter, in the personal space.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FilterFields {
    /// The filter's name.
    pub name: String,
    /// `"lucide:<name>"` or `"emoji:<emoji>"`, or null.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub icon: Option<Option<String>>,
    /// Fractional index, for the order in the sidebar.
    pub order: String,
    /// What it matches.
    pub rules: FilterRules,
    /// Its notes (Markdown).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub description: Option<String>,
    /// ISO timestamp when removed.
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

/// `TemplateContentSchema.sections` entries.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TemplateSection {
    /// The template's own ID for it.
    pub id: String,
    /// The section's name.
    pub name: String,
    /// Fractional index.
    pub order: String,
    /// Keys from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `TemplateContentSchema.tasks` entries.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TemplateTask {
    /// The template's own ID for it.
    pub id: String,
    /// The task's fields.
    pub fields: ItemFields,
    /// Keys from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `TemplateContentSchema`: what a template makes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TemplateContent {
    /// The date its tasks' dates are relative to.
    pub base: String,
    /// A colour name.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub color: Option<Option<String>>,
    /// The list's colour on its tasks.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub tint: Option<Option<String>>,
    /// Tasks as a list or a board.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub layout: Option<ListLayout>,
    /// How the list shows its tasks.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub view: Option<Option<ListView>>,
    /// The list's notes (Markdown).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub description: Option<String>,
    /// The sections.
    pub sections: Vec<TemplateSection>,
    /// The open tasks.
    pub tasks: Vec<TemplateTask>,
    /// Keys from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `TemplateFieldsSchema`: a list template, in the personal space.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TemplateFields {
    /// The template's name.
    pub name: String,
    /// `"lucide:<name>"` or `"emoji:<emoji>"`, or null.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub icon: Option<Option<String>>,
    /// Fractional index, for the order they're offered in.
    pub order: String,
    /// One last-write-wins value.
    pub content: TemplateContent,
    /// ISO timestamp when removed.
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
