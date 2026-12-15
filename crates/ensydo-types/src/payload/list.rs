use serde::{Deserialize, Serialize};

use super::Extra;

/// `ListViewSchema.group`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ViewGroup {
    /// No groups.
    None,
    /// By section.
    Section,
    /// By start date.
    Due,
    /// By priority.
    Priority,
    /// By tag.
    Tag,
    /// By list.
    List,
}

/// `ListViewSchema.sort`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ViewSort {
    /// The order the tasks were dragged into.
    Manual,
    /// By start date.
    Due,
    /// By priority.
    Priority,
    /// By title.
    Title,
    /// By the last change.
    Changed,
}

/// `ListViewSchema.dir`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SortDir {
    /// Ascending.
    Asc,
    /// Descending.
    Desc,
}

/// `ListViewSchema.inner`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ViewInner {
    /// Lists inside show as rows at the top (the default).
    Lists,
    /// Their tasks show as sections.
    Sections,
}

/// `ListViewSchema.done`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ViewDone {
    /// A last column (the default).
    Column,
    /// Not shown.
    Hidden,
}

/// `ListViewSchema.card` entries.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CardPart {
    /// The date.
    Date,
    /// The tags.
    Tags,
    /// The people.
    People,
    /// The counts.
    Counts,
}

/// `ListViewSchema.overdue`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OverduePlace {
    /// Above everything.
    Top,
    /// After the day's tasks.
    Bottom,
}

/// `ListViewSchema`: how a list (or a view) groups and sorts its tasks.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ListView {
    /// Grouping.
    pub group: ViewGroup,
    /// Sort order.
    pub sort: ViewSort,
    /// Sort direction.
    pub dir: SortDir,
    /// A list with lists inside: rows or sections.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub inner: Option<ViewInner>,
    /// A board's completed tasks.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub done: Option<ViewDone>,
    /// What a board's cards show below their title.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub card: Option<Vec<CardPart>>,
    /// A board's tasks as cards.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub cards: Option<bool>,
    /// A row's title is cut after this many lines; 0 = never.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub lines: Option<u8>,
    /// Rows show their description's start.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub notes: Option<bool>,
    /// Today only: where its Overdue group goes.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub overdue: Option<OverduePlace>,
    /// Keys from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `ListFieldsSchema.layout`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ListLayout {
    /// Tasks as a list.
    List,
    /// A board with a column per section.
    Board,
}

/// `ListFieldsSchema.kind`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ListKind {
    /// A list.
    List,
    /// An area, which holds lists and no tasks of its own.
    Area,
}

/// `ListFieldsSchema`: a list's own record (its ID is the list's space ID).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ListFields {
    /// The list's name.
    pub name: String,
    /// The default list.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub inbox: Option<bool>,
    /// Fractional index, for the order in the sidebar.
    pub order: String,
    /// ISO timestamp; set when moved to the trash, null when restored.
    #[serde(
        default,
        rename = "deletedAt",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub deleted_at: Option<Option<String>>,
    /// A colour name from the app's palette.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub color: Option<Option<String>>,
    /// The list's colour on its tasks where several lists show together.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub tint: Option<Option<String>>,
    /// `"lucide:<icon name>"` or `"emoji:<emoji>"`.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub icon: Option<Option<String>>,
    /// Tasks as a list or a board.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub layout: Option<ListLayout>,
    /// ISO timestamp; set when archived, null when not.
    #[serde(
        default,
        rename = "archivedAt",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub archived_at: Option<Option<String>>,
    /// The area it's in, or null.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub parent: Option<Option<String>>,
    /// `"area"` for an area.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub kind: Option<ListKind>,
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
    /// The key its member and habit log record IDs are keyed with (base64), or null.
    #[serde(
        default,
        rename = "idKey",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub id_key: Option<Option<String>>,
    /// Made for one routine's sharing.
    #[serde(
        default,
        rename = "forRoutine",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub for_routine: Option<bool>,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}
