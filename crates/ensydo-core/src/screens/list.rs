//! A list's screen (`apps/web` `model.svelte.ts` `groups`, `listGroups`, `listDone` and
//! `doneMode`; `SectionListView.svelte` `rowsOf`; `tasks.ts` `listRows`; `list-looks.ts`).

use ensydo_kernel::js::cmp_utf16;
use ensydo_kernel::js::truthy;
use ensydo_kernel::tasks::{self, Obj, list_progress, list_rows};
use ensydo_kernel::view::ViewData;
use ensydo_types::payload::ViewType;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::arrange::{
    CardParts, Dir, DoneColumn, GroupKey, Grouping, LIST_GROUPINGS, SORTINGS, Sorting, ViewConfig,
    arrange, sort_tasks,
};
use super::browse::ListIcon;
use super::list_chips::Chips;
use super::list_filter::{ListFilter, ListFilters, filters_of, options_of};
use super::row::{Row, Rows};

/// A section of a list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    /// The section's id.
    pub id: String,
    /// Its name.
    pub name: String,
    /// Which group of a shopping list it is (`dairy`), whatever it's called: its icon goes by it.
    /// None for the user's own sections, and once the list isn't a shopping list anymore.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
}

/// A row of a list (`tasks.ts` `ListRow`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListRow {
    /// The section's id; `None` for the pinned tasks and those without a section.
    pub section: Option<String>,
    /// Pinned.
    pub pinned: bool,
    /// 0 for a top-level task, 1 for its subtasks, and so on.
    pub depth: u32,
    /// A subtask shown in its own section, away from its parent: the parent's id.
    pub apart: Option<String>,
    /// The task.
    pub task: Row,
    /// The + dragged into the list can add a task right above or below it (the add's
    /// [`crate::features::add::Place::beside`], which goes among a section's open top-level
    /// tasks): an open task of a list by section in its dragged order, top-level or shown apart,
    /// not pinned. Not on any other row: a task added there wouldn't show where it was dropped.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub plus: bool,
    /// Its description in one line ([`description_line`]), while View options show
    /// descriptions ([`ListOptions::notes`]) and it has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// An open task with subtasks: its count folds them (`subtaskInfo`'s `folded`), `true` while
    /// they're folded away ([`ListLook::folded_subtasks`]); `None`: nothing to fold.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fold: Option<bool>,
}

/// How this device shows a list (`list-looks.ts` `ListLook`, the parts a phone has): what the
/// shell keeps per list and sends in [`super::ScreenKey::List`]. Unset parts fall back as the
/// web's do.
#[derive(Debug, Clone, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListLook {
    /// View options chosen for this list on this device; else the list record's `view`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<ViewConfig>,
    /// This device's View options for lists that have none (`ensydo:list-defaults`); else by
    /// section, in the dragged order.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_view: Option<ViewConfig>,
    /// The Completed chip: completed tasks shown (off when unset).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show_done: Option<bool>,
    /// Shown completed tasks go in a Completed section at the end (else among the open ones).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub done_section: Option<bool>,
    /// This device's choice for lists that haven't chosen `done_section` (the web's
    /// `ensydo:done-section`); else among the open ones.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_done_section: Option<bool>,
    /// The filter chips' choices, for the session (not kept with the rest).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filter: Option<ListFilter>,
    /// The layout chosen for this list on this device (View options' List or Board, the web's
    /// `ListLook.layout`); else the list record's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout: Option<Layout>,
    /// A board's column width chosen for this list on this device, in px (View options' Column
    /// width, the web's `ListLook.columnWidth`); else `default_column_width`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub column_width: Option<u16>,
    /// This device's column width for boards that chose none (the web's `ensydo:board-column-w`,
    /// which Use for new lists sets); else [`COLUMN_WIDTH`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_column_width: Option<u16>,
    /// The list is a notebook on this device (View options' Notebook, the web's
    /// `ListLook.notebook`, 1Gbh2nbZ): its notes' rows show their first lines
    /// ([`ListScreen::notebook`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notebook: Option<bool>,
    /// The tasks whose subtasks are folded on this device, for every list (the web's
    /// `ensydo:folded-subtasks`): their subtasks aren't among the rows ([`fold_subtasks`]).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub folded_subtasks: Vec<String>,
}

/// A board column's width when nothing chose one (`board-column-width.ts` `COLUMN_WIDTH`), px.
pub const COLUMN_WIDTH: u16 = 320;
/// The narrowest a board's columns may be chosen (`MIN_COLUMN_WIDTH`), px.
pub const MIN_COLUMN_WIDTH: u16 = 200;
/// The widest (`MAX_COLUMN_WIDTH`), px.
pub const MAX_COLUMN_WIDTH: u16 = 640;

/// How a list is laid out (`presetOf` without the notebook): rows, or a board of columns
/// ([`super::board`]).
#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize,
)]
#[serde(rename_all = "camelCase")]
pub enum Layout {
    /// Rows.
    #[default]
    List,
    /// A column per section or group.
    Board,
}

impl Layout {
    /// The record's `layout` (`list` unless it's `board`).
    pub(super) fn of_record(v: Option<&Value>) -> Self {
        if v.and_then(Value::as_str) == Some("board") {
            Self::Board
        } else {
            Self::List
        }
    }
}

/// A notebook's View options (`notebooks.ts` `NOTEBOOK_VIEW`): no grouping, the last changed
/// first.
pub const NOTEBOOK_VIEW: ViewConfig = ViewConfig {
    group: Grouping::None,
    sort: Sorting::Changed,
    dir: Dir::Asc,
    done: None,
    lines: None,
    notes: None,
    cards: None,
    card: None,
    overdue: None,
    picked: None,
};

/// The view type this user picked for list `id` on any of their devices (the view's
/// `list_layouts`, from `listLayout` records, 6zRmgfRH); `None` without one (or one this version
/// doesn't know).
#[must_use]
pub fn synced_view_type(view: &ViewData, id: &str) -> Option<ViewType> {
    view.list_layouts
        .get(id)
        .and_then(|v| serde_json::from_value(v.clone()).ok())
}

/// Whether list `id` is a notebook (`notebooks.ts` `isNotebook`), read as its screen is: the view
/// type picked on any of the user's devices, else this device's own (`notebooks`, the lists its
/// looks make notebooks).
#[must_use]
pub fn is_notebook(view: &ViewData, notebooks: &[String], id: &str) -> bool {
    synced_view_type(view, id).map_or_else(
        || notebooks.iter().any(|n| n == id),
        |t| t == ViewType::Notebook,
    )
}

/// The lists that are notebooks as their screens read them (6zRmgfRH): those the view type
/// picked on any of the user's devices makes notebooks, and of the rest the shell's own
/// (`notebooks`, its looks').
#[must_use]
pub fn notebooks_of(view: &ViewData, notebooks: &[String]) -> Vec<String> {
    let mut out: Vec<String> = notebooks
        .iter()
        .filter(|id| synced_view_type(view, id).is_none())
        .cloned()
        .collect();
    out.extend(
        view.list_layouts
            .iter()
            .filter(|(_, v)| v.as_str() == Some("notebook"))
            .map(|(id, _)| id.clone()),
    );
    out
}

impl ListLook {
    /// The view type this look shows a list with (`presetOf`): a notebook, else its layout, else
    /// the list record's (`record_layout`).
    #[must_use]
    pub fn view_type(&self, record_layout: Option<&Value>) -> ViewType {
        if self.notebook == Some(true) {
            return ViewType::Notebook;
        }
        match self
            .layout
            .unwrap_or_else(|| Layout::of_record(record_layout))
        {
            Layout::List => ViewType::List,
            Layout::Board => ViewType::Board,
        }
    }

    /// The look with view type `t` picked (`notebooks.ts` `presetLook`): a notebook is a list
    /// sorted by last change; leaving it gives the list its own View options back.
    #[must_use]
    pub fn with_view_type(&self, t: ViewType) -> Self {
        let mut look = self.clone();
        match t {
            ViewType::Notebook => {
                look.layout = Some(Layout::List);
                look.notebook = Some(true);
                look.view = Some(NOTEBOOK_VIEW);
            }
            ViewType::List | ViewType::Board => {
                if look.notebook == Some(true) {
                    look.view = None;
                }
                look.layout = Some(if t == ViewType::Board {
                    Layout::Board
                } else {
                    Layout::List
                });
                look.notebook = None;
            }
        }
        look
    }

    /// The look list `id` shows with (6zRmgfRH): the view type picked on any of the user's
    /// devices (`listLayout`) over this device's own, over the list record's. Only where they
    /// differ is it this look with that type picked ([`Self::with_view_type`]); the device's
    /// other View options stay its own.
    #[must_use]
    pub fn synced(&self, view: &ViewData, id: &str) -> std::borrow::Cow<'_, Self> {
        let Some(t) = synced_view_type(view, id) else {
            return std::borrow::Cow::Borrowed(self);
        };
        let record = view.all_lists.get(id).and_then(|l| l.fields.get("layout"));
        if self.view_type(record) == t {
            std::borrow::Cow::Borrowed(self)
        } else {
            std::borrow::Cow::Owned(self.with_view_type(t))
        }
    }

    /// Nothing chosen.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    /// The list's own column width, within its range (`board.svelte.ts` `#ownWidth`).
    #[must_use]
    pub fn own_column_width(&self) -> Option<u16> {
        self.column_width
            .map(|w| w.clamp(MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH))
    }

    /// This device's column width for boards (the web's `prefs.boardColumnWidth`).
    #[must_use]
    pub fn device_column_width(&self) -> u16 {
        self.default_column_width.map_or(COLUMN_WIDTH, |w| {
            w.clamp(MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH)
        })
    }
}

/// How a list shows its completed tasks (`model.svelte.ts` `doneMode`): the Completed chip goes
/// round off, inline, section.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DoneMode {
    /// Not shown (nor done subtasks under their open parents).
    Off,
    /// Among the open ones, where they'd be.
    Inline,
    /// In a Completed section at the end ([`ListScreen::done`]).
    Section,
}

/// A View option a list chose unlike this device's defaults for lists (`model.svelte.ts`
/// `changed`, the parts a phone has), in View options' order: the shell names each.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ViewChange {
    /// The sorting, or its direction when it isn't manual.
    Sort,
    /// The grouping.
    Group,
    /// How many lines of a title show.
    TitleLines,
    /// Whether rows show their description.
    Description,
    /// Where a board shows its completed tasks.
    BoardDone,
    /// Whether a board's tasks are cards.
    Cards,
    /// Which details a board's tasks show.
    CardShows,
    /// A board's column width (its own, unlike this device's).
    ColumnWidth,
}

/// What `config` chose unlike `defaults` (`model.svelte.ts` `changed`, without the width and
/// the alignment, which a phone doesn't have, and the column width, which
/// [`ListOptions::of_list`] adds from the look): sort counts
/// when it differs or, unless manual, its direction does; unset lines are 2, unset
/// descriptions and cards off, an unset Completed column shown, unset card details all of them.
#[must_use]
pub fn view_changes(config: &ViewConfig, defaults: &ViewConfig) -> Vec<ViewChange> {
    let (c, d) = (config, defaults);
    [
        (
            c.sort != d.sort || (c.sort != Sorting::Manual && c.dir != d.dir),
            ViewChange::Sort,
        ),
        (c.group != d.group, ViewChange::Group),
        (
            c.lines.unwrap_or(2) != d.lines.unwrap_or(2),
            ViewChange::TitleLines,
        ),
        (
            c.notes.unwrap_or(false) != d.notes.unwrap_or(false),
            ViewChange::Description,
        ),
        (
            c.done.unwrap_or(DoneColumn::Column) != d.done.unwrap_or(DoneColumn::Column),
            ViewChange::BoardDone,
        ),
        (
            c.cards.unwrap_or(false) != d.cards.unwrap_or(false),
            ViewChange::Cards,
        ),
        (
            c.card.unwrap_or(CardParts::ALL) != d.card.unwrap_or(CardParts::ALL),
            ViewChange::CardShows,
        ),
    ]
    .into_iter()
    .filter_map(|(on, change)| on.then_some(change))
    .collect()
}

/// View options as they apply, and what the menu offers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListOptions {
    /// The grouping. `section`: [`ListScreen::rows`]; any other: [`ListScreen::groups`].
    pub group: Grouping,
    /// The sorting (`manual`: tasks are dragged into place).
    pub sort: Sorting,
    /// Its direction.
    pub dir: Dir,
    /// The sorting has a direction to choose (not `manual`): View options show its order button.
    pub dir_applies: bool,
    /// How completed tasks show.
    pub done_mode: DoneMode,
    /// The groupings View options offer, in order.
    pub groupings: Vec<Grouping>,
    /// The sortings View options offer, in order.
    pub sortings: Vec<Sorting>,
    /// How many lines of a row's title show, 0 for all (2 unless chosen).
    pub lines: u8,
    /// The title lines View options offer, in order ([`LINE_CHOICES`]); `lines` among them
    /// even when a record chose another.
    pub line_choices: Vec<u8>,
    /// Rows show their description's start ([`ListRow::description`]).
    pub notes: bool,
    /// The options as they apply: what Use for new lists keeps as the look's `default_view`.
    pub view: ViewConfig,
    /// What Reset sets the look's `view` to (`model.svelte.ts` `resetLook`): this device's
    /// defaults when the list record has a `view` of its own (it would show again), else
    /// nothing (the look's `view` cleared).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reset: Option<ViewConfig>,
    /// What the list chose unlike this device's defaults for lists, in View options' order
    /// (their last line); empty: Same as your defaults. Empty outside a list.
    pub changed: Vec<ViewChange>,
    /// A board's columns' width in px, as it applies (`board.svelte.ts` `columnWidth`): the
    /// look's own, else this device's ([`ListLook::device_column_width`]).
    pub column_width: u16,
}

/// The title lines View options offer (the web's `TITLE_LINES`): 0 is all of it.
pub const LINE_CHOICES: [u8; 5] = [1, 2, 3, 4, 0];

/// [`LINE_CHOICES`], with `lines` before All when it isn't one of them (a record's own).
fn line_choices(lines: u8) -> Vec<u8> {
    let mut v = LINE_CHOICES.to_vec();
    if !v.contains(&lines) {
        v.insert(v.len() - 1, lines);
    }
    v
}

impl ListOptions {
    /// The options of a view that isn't a list: `config` with nothing to compare or reset.
    pub(super) fn of(
        config: ViewConfig,
        done_mode: DoneMode,
        groupings: Vec<Grouping>,
        sortings: Vec<Sorting>,
    ) -> Self {
        Self {
            group: config.group,
            sort: config.sort,
            dir: config.dir,
            dir_applies: config.sort != Sorting::Manual,
            done_mode,
            groupings,
            sortings,
            lines: config.lines.unwrap_or(2),
            line_choices: line_choices(config.lines.unwrap_or(2)),
            notes: config.notes.unwrap_or(false),
            view: config,
            reset: None,
            changed: Vec::new(),
            column_width: COLUMN_WIDTH,
        }
    }

    /// A list's options: `config` as it applies, measured against the look's defaults, with
    /// what Reset sets (the list record's own `view`: `record`). A `board`'s own column width
    /// counts as changed when it isn't this device's (`model.svelte.ts` `changed`).
    pub(super) fn of_list(
        config: ViewConfig,
        look: &ListLook,
        record: Option<ViewConfig>,
        done_mode: DoneMode,
        groupings: Vec<Grouping>,
        board: bool,
    ) -> Self {
        let defaults = look.default_view.unwrap_or(ViewConfig::LIST);
        let device = look.device_column_width();
        let own = look.own_column_width();
        let mut changed = view_changes(&config, &defaults);
        if board && own.is_some_and(|w| w != device) {
            changed.push(ViewChange::ColumnWidth);
        }
        Self {
            reset: record.map(|_| defaults),
            changed,
            column_width: own.unwrap_or(device),
            ..Self::of(config, done_mode, groupings, SORTINGS.to_vec())
        }
    }
}

/// JS's white space (`\s`, what `trim` takes off).
fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
                | '\u{FEFF}'
    )
}

/// `line` without its first Markdown mark: a heading's `#`s, a quote's `>`, a list's bullet or
/// number with its checkbox (the web's `/^(?:#{1,6}\s+|>\s*|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)/`).
fn unmarked(line: &str) -> &str {
    /// At least one space at the start of `s`: what's after them.
    fn spaced(s: &str) -> Option<&str> {
        let rest = s.trim_start_matches(is_js_space);
        (rest.len() < s.len()).then_some(rest)
    }
    let hashes = line.len() - line.trim_start_matches('#').len();
    if (1..=6).contains(&hashes)
        && let Some(rest) = line.get(hashes..).and_then(spaced)
    {
        return rest;
    }
    if let Some(rest) = line.strip_prefix('>') {
        return rest.trim_start_matches(is_js_space);
    }
    let digits = line.len() - line.trim_start_matches(|c: char| c.is_ascii_digit()).len();
    let bullet = if digits > 0 {
        line.get(digits..)
            .and_then(|s| s.strip_prefix('.').or_else(|| s.strip_prefix(')')))
    } else {
        line.strip_prefix(['-', '*', '+'])
    };
    let Some(rest) = bullet.and_then(spaced) else {
        return line;
    };
    ["[ ]", "[x]", "[X]"]
        .iter()
        .find_map(|b| rest.strip_prefix(b).and_then(spaced))
        .unwrap_or(rest)
}

/// A task's description in one line, for its row (`description-line.ts` `descriptionLine`):
/// its lines without Markdown's leading marks (headings, quotes, list bullets, checkboxes),
/// empty ones dropped, joined with " · ". The row cuts it off where its line ends.
#[must_use]
pub fn description_line(body: &str) -> String {
    body.split('\n')
        .map(|l| unmarked(l.trim_matches(is_js_space)).trim_matches(is_js_space))
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(" · ")
}

/// Each of `rows` with its task's description in one line, where it has one.
pub(super) fn describe<'a>(rows: impl IntoIterator<Item = &'a mut ListRow>, view: &ViewData) {
    for r in rows {
        r.description = view
            .tasks
            .get(&r.task.id)
            .and_then(|t| t.get("body"))
            .and_then(Value::as_str)
            .map(description_line)
            .filter(|d| !d.is_empty());
    }
}

/// Each of `rows` that is a note with its first lines as a notebook shows them (`TaskRow.svelte`'s
/// `noteLines` in a notebook: [`super::notes::PREVIEW_LINES`], one per line), where it has any.
fn preview_notes<'a>(rows: impl IntoIterator<Item = &'a mut ListRow>, view: &ViewData) {
    for r in rows {
        let Some(t) = view.tasks.get(&r.task.id).filter(|t| tasks::is_note(t)) else {
            continue;
        };
        let body = t.get("body").and_then(Value::as_str).unwrap_or_default();
        let lines = super::notes::note_preview(body, super::notes::PREVIEW_LINES);
        r.description = (!lines.is_empty()).then(|| lines.join("\n"));
    }
}

/// A group of a list that isn't grouped by section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RowGroup {
    /// Which (the shell words its heading; [`GroupKey::All`] has none).
    pub key: GroupKey,
    /// Its tasks, each followed by its subtasks.
    pub rows: Vec<ListRow>,
}

/// What a part's heading says (the shell words it).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum PartHead {
    /// The pinned tasks.
    Pinned,
    /// A section of the list.
    Section {
        /// The section's id.
        id: String,
        /// Its name.
        name: String,
        /// It's the list's first section: its ⋯ has no Move up.
        first: bool,
        /// It's the list's last: no Move down.
        last: bool,
        /// Its heading takes the + dragged into the list (`drop-room.svelte.ts` `measureSpots`):
        /// the section shows no rows, so a task added to it shows right under the heading. A
        /// section with rows takes it beside them ([`ListRow::plus`]): its heading doesn't, as a
        /// task added there lands at the section's end, maybe far below. Folded (the shell's
        /// fold), any section's heading takes it.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        plus: bool,
        /// Its group of a shopping list ([`Section::group`]).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        group: Option<String>,
    },
    /// A group of a grouping other than by section.
    Group {
        /// Which.
        key: GroupKey,
    },
    /// The completed tasks, as a section ([`DoneMode::Section`]).
    Completed,
    /// A list of the area shown (`SublistSections.svelte`): its heading opens it
    /// ([`super::area::add_lists`]).
    Sublist {
        /// The list's id.
        id: String,
        /// Its name.
        name: String,
        /// Its icon.
        icon: ListIcon,
        /// Its colour as stored, `None` for none.
        color: Option<String>,
    },
}

/// A run of rows under one heading, as the page draws it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListPart {
    /// A key for it that stays while the list changes (`pinned`, `none`, `sec:<id>`, `grp:<n>`,
    /// `done`).
    pub key: String,
    /// Its heading; `None` for the tasks without a section, or grouping `none`.
    pub head: Option<PartHead>,
    /// Its rows, each task followed by its subtasks.
    pub rows: Vec<ListRow>,
    /// The heading's count: how many of its top-level tasks are open; for Completed, how many
    /// tasks it has.
    pub open: u32,
}

/// A list's screen, laid out as its View options say.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListScreen {
    /// The list's id.
    pub id: String,
    /// Its name (the Inbox's in the app's language).
    pub name: String,
    /// Its description as stored (markdown; `ListDescription.svelte`'s `list.description ?? ''`),
    /// none when it has none or it's empty (the view fills a missing one in as `""`, and the
    /// web's field saves an emptied one as `""`: both show the field empty).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// It's the Inbox.
    pub inbox: bool,
    /// It can get a new section (`ListActions.canAddSection`): any list but the Inbox (a place to
    /// sort from, not into) and an area (it holds lists). A board's column ⋯ Add section left
    /// and right and its + Add section follow it ([`crate::features::lists::Event::AddSection`]).
    pub can_add_section: bool,
    /// Its icon (Edit list's, and the header's).
    pub icon: ListIcon,
    /// Its colour's name (`red`), none for none.
    pub color: Option<String>,
    /// It's archived.
    pub archived: bool,
    /// It's in the trash.
    pub trashed: bool,
    /// View options as they apply.
    pub options: ListOptions,
    /// Its sections, in order.
    pub sections: Vec<Section>,
    /// Grouped by section: pinned tasks, then those without a section, then each section's;
    /// sorted within each as the options say; subtasks under their parent (completed ones too
    /// while completed tasks show); completed tasks among them when [`DoneMode::Inline`]. Empty
    /// for any other grouping.
    pub rows: Vec<ListRow>,
    /// Any other grouping: the groups in order, pinned first (`arrange`). Empty by section.
    pub groups: Vec<RowGroup>,
    /// The completed tasks, newest first, without done subtasks of open tasks (`listDone`),
    /// whatever the Completed chip: shown as the Completed section when [`DoneMode::Section`].
    pub done: Vec<Row>,
    /// Completed subtasks of open tasks: shown under their parents while completed tasks show,
    /// counted by the Completed chip.
    pub done_subtasks: u32,
    /// The share of its top-level tasks done, as thousandths (0 to 1000).
    pub progress: u32,
    /// What the page draws, in order: by section, Pinned, the tasks without a section and every
    /// section (empty ones too); any other grouping, its groups; then Completed when
    /// [`DoneMode::Section`] and there are completed tasks.
    pub parts: Vec<ListPart>,
    /// The filter chips: what each offers and says.
    pub filters: ListFilters,
    /// Its layout on this device: the look's, else the record's. A board's tasks are the
    /// [`super::board`] screen's.
    pub layout: Layout,
    /// Its routines, above its tasks (`ListHabits.svelte`); none while the filter's Types hides
    /// them.
    pub routines: Vec<super::routines::RoutineRow>,
    /// The day it was built for (`YYYY-MM-DD`): the day its routines' checks check in.
    pub today: String,
    /// When that day ends (ms): the shell sends a [`super::Event::Tick`] then, so an open list
    /// checks its routines in on the new day and shows them as they are on it.
    pub next_day_at: Option<i64>,
    /// What its Move to area offers ([`super::browse::move_targets`], with the stored spaces);
    /// empty: no Move to area.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub move_targets: Vec<super::browse::MoveTarget>,
    /// It's an area: after its own tasks come its lists' ([`super::area::add_lists`]); it has no
    /// list ⋮ of its own, and a routine can't be made in it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub area: bool,
    /// Shared with others (more than one in it, the stored spaces): how much of what they do in
    /// it this user is told (`view.notifyLevels`, `default` without a choice), for the list ⋯'s
    /// Notifications (`ListMenuItems.svelte`'s `list-notify`); `None`: not shared, no Notifications.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notify: Option<String>,
    /// Someone else's, shared with the user (its role isn't owner): its ⋯ has no Archive or
    /// Delete (`ListMenuItems.svelte`'s `owner`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub member: bool,
    /// It's a tour's project (the synced `showcases` has it): its banner ends the tour
    /// (`ShowcaseBanner.svelte`, [`crate::features::lists::Event::EndTour`]).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub tour: bool,
    /// It has a live read-only link, as the last pull said (the stored spaces' `link`): the mark
    /// by its title (`PageHeader.svelte`'s `list-link-mark`, `view-link.ts`'s `hasLink`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub link: bool,
    /// It's a notebook on this device ([`ListLook::notebook`]): only notes are made in it, a new
    /// one at once (`notebooks.ts`), and its notes' rows carry their first lines.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub notebook: bool,
    /// It's a shopping list (MwduwHc4): what's added goes under its group of the shop, and groups
    /// with nothing in them aren't among [`ListScreen::parts`].
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub shopping: bool,
    /// What its people often buy and isn't on it now, the most often bought first, for "You often
    /// buy" at its end: a tap sends
    /// [`BuyAgain`](crate::features::lists::Event::BuyAgain). Only for a shopping list that can be changed.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub often: Vec<String>,
}

/// How a shared list's activity is told ([`ListScreen::notify`]): `None` unless others are in
/// list `id` (`spaces`), else its level (`default` without a choice).
pub(super) fn notify_of(
    view: &ViewData,
    spaces: &[ensydo_types::protocol::SpaceInfo],
    id: &str,
) -> Option<String> {
    super::routine_move::shared_in(spaces, id).then(|| {
        view.notify_levels
            .get(id)
            .and_then(Value::as_str)
            .unwrap_or("default")
            .to_owned()
    })
}

/// How many routines list `id` has.
pub(super) fn routines_in(view: &ViewData, id: &str) -> usize {
    view.habits
        .iter()
        .filter(|h| h.get("listId").and_then(Value::as_str) == Some(id))
        .count()
}

pub(super) fn text(o: &Obj, key: &str) -> Option<String> {
    o.get(key).and_then(Value::as_str).map(str::to_owned)
}

/// Marks each open row with subtasks with its fold ([`ListRow::fold`]) and leaves out the rows
/// under one whose subtasks are `folded` (`SubtaskRows.svelte`: none while `foldedSubtasks` has
/// the parent). A subtask shown apart, in its own section, stays: it isn't under its parent.
pub(super) fn fold_subtasks(rows: &mut Vec<ListRow>, view: &ViewData, folded: &[String]) {
    // The depth of the folded row whose subtasks are being left out.
    let mut under: Option<u32> = None;
    rows.retain_mut(|r| {
        if under.is_some_and(|d| r.depth > d && r.apart.is_none()) {
            return false;
        }
        let kids = view
            .subtasks
            .get(&r.task.id)
            .is_some_and(|k| k.iter().any(|k| view.tasks.contains_key(k)));
        let shut = folded.contains(&r.task.id);
        r.fold = (kids && !r.task.done).then_some(shut);
        under = shut.then_some(r.depth);
        true
    });
}

/// Rows split into blocks: a top-level row and the rows of its subtasks under it.
pub(super) fn blocks(rows: Vec<ListRow>) -> Vec<Vec<ListRow>> {
    let mut out: Vec<Vec<ListRow>> = Vec::new();
    for r in rows {
        match out.last_mut() {
            Some(b) if r.depth > 0 => b.push(r),
            _ => out.push(vec![r]),
        }
    }
    out
}

/// Whether a list of the view is a shopping list.
pub(crate) fn is_shopping(f: &Obj) -> bool {
    f.get("shopping") == Some(&Value::Bool(true))
}

/// The shopping lists with something open that has no section, or whose section is gone: what a
/// sync may have brought from an app that doesn't sort, or that turned the list off.
pub(crate) fn unsorted_shopping(view: &ViewData) -> Vec<String> {
    let loose = |t: &String, sections: &[Section]| {
        view.tasks.get(t).is_some_and(|t| {
            let section = t.get("section").and_then(Value::as_str);
            !section.is_some_and(|id| sections.iter().any(|s| s.id == id))
                && !truthy(t.get("parent"))
                && t.get("kind").and_then(Value::as_str) == Some("task")
        })
    };
    view.all_lists
        .iter()
        .filter(|(_, l)| {
            is_shopping(&l.fields) && {
                let sections = sections_of(&l.fields);
                l.open.iter().any(|t| loose(t, &sections))
            }
        })
        .map(|(id, _)| id.clone())
        .collect()
}

/// A list record's sections, in order.
pub(crate) fn sections_of(f: &Obj) -> Vec<Section> {
    let shopping = is_shopping(f);
    f.get("sections")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
        .filter_map(|s| {
            Some(Section {
                id: text(s, "id")?,
                name: text(s, "name").unwrap_or_default(),
                group: text(s, "group").filter(|_| shopping),
            })
        })
        .collect()
}

/// The screen of list `id` as `look` shows it, `None` when there's no such list.
///
/// The open tasks, with the completed subtasks of open parents while completed tasks show, are
/// laid out by `listRows`. By section, each part is then sorted as the options say (in manual
/// order the completed tasks shown inline go in by their place, `rowsOf`); otherwise the
/// top-level tasks are arranged into groups (`listGroups`), each with its subtasks under it.
/// `progress` is `listProgress` over all open and completed tasks, in thousandths.
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, id: &str, look: &ListLook) -> Option<ListScreen> {
    build_with(
        &Rows::fresh(view, &cx.today, cx.me.as_deref()),
        view,
        cx,
        id,
        look,
    )
}

/// The filter chips of list `id` laid out plainly (nothing filtered, completed tasks hidden): what
/// a patched model ([`super::list_patch`]) takes.
pub(super) fn filters_unfiltered(view: &ViewData, cx: &Cx, id: &str, chips: &Chips) -> ListFilters {
    options_of(
        view,
        cx,
        &ListFilter::default(),
        chips,
        routines_in(view, id),
    )
}

/// [`build`], with the rows from `rows`.
pub(super) fn build_with(
    rows: &Rows<'_>,
    view: &ViewData,
    cx: &Cx,
    id: &str,
    look: &ListLook,
) -> Option<ListScreen> {
    let list = view.all_lists.get(id)?;
    let f = &list.fields;
    let record = ViewConfig::of_record(f.get("view"));
    let config = look
        .view
        .or(record)
        .or(look.default_view)
        .unwrap_or(ViewConfig::LIST);
    let done_mode = match (
        look.show_done.unwrap_or(false),
        look.done_section
            .or(look.default_done_section)
            .unwrap_or(false),
    ) {
        (false, _) => DoneMode::Off,
        (true, true) => DoneMode::Section,
        (true, false) => DoneMode::Inline,
    };
    let sections = sections_of(f);
    let mut open: Vec<&Obj> = list.open.iter().filter_map(|t| view.tasks.get(t)).collect();
    let mut done: Vec<&Obj> = list.done.iter().filter_map(|t| view.tasks.get(t)).collect();
    let filter = look.filter.clone().unwrap_or_default();
    let filterable: Vec<&Obj> = if done_mode == DoneMode::Off {
        open.clone()
    } else {
        open.iter().chain(done.iter()).copied().collect()
    };
    let filters = filters_of(view, cx, &filter, &filterable, routines_in(view, id));
    // `ListHabits.svelte`: none while the filter's Types hides routines.
    let routines = if filter.hidden_kinds.contains("habit") {
        Vec::new()
    } else {
        super::routines::list_routines(view, cx, id)
    };
    // Progress and the Completed chip's count are the list's, whatever the filter (the web's
    // `listProgress` and `model.listDone`).
    let share = list_progress(&open, &done);
    if !filter.is_empty() {
        let shown = filter.shown(view, cx, &filterable);
        let keep = |t: &&Obj| text(t, "id").is_some_and(|i| shown.contains(i.as_str()));
        open.retain(keep);
        // Hidden completed tasks aren't filtered: the chip counts them all.
        if done_mode != DoneMode::Off {
            done.retain(keep);
        }
    }
    let parent_done = |t: &Obj| {
        text(t, "parent")
            .and_then(|p| view.tasks.get(&p))
            .is_some_and(|p| truthy(p.get("completedAt")))
    };
    let list_done: Vec<&Obj> = done
        .iter()
        .copied()
        .filter(|t| text(t, "parent").is_none() || parent_done(t))
        .collect();
    let done_sub: Vec<&Obj> = done
        .iter()
        .copied()
        .filter(|t| text(t, "parent").is_some() && !parent_done(t))
        .collect();
    let mut laid: Vec<&Obj> = open.clone();
    if done_mode != DoneMode::Off {
        laid.extend(done_sub.iter().copied());
    }
    let inline: &[&Obj] = if done_mode == DoneMode::Inline {
        &list_done
    } else {
        &[]
    };
    let row = |t: &Obj| rows.row(t);
    // By section, a row under its section's heading doesn't name it (`SectionListView.svelte`);
    // pinned ones and the completed ones in their own part do (`showSection`).
    let by_section = config.group == Grouping::Section;
    let placed = |t: &Obj, pinned: bool| {
        if by_section && !pinned {
            rows.row_bare(t)
        } else {
            rows.row(t)
        }
    };
    // + dropped beside a row shows the task there only by section in the dragged order.
    let plus_order = by_section && config.sort == Sorting::Manual;
    let to_row = |r: tasks::ListRow| -> Option<ListRow> {
        let task = placed(laid.get(r.task)?, r.pinned);
        Some(ListRow {
            plus: plus_order && !r.pinned && (r.depth == 0 || r.apart.is_some()) && !task.done,
            section: r.section,
            pinned: r.pinned,
            depth: r.depth,
            apart: r.apart,
            task,
            description: None,
            fold: None,
        })
    };
    let lone = |t: &Obj, section: Option<String>, pinned: bool| ListRow {
        section,
        pinned,
        depth: 0,
        apart: None,
        task: placed(t, pinned),
        plus: false,
        description: None,
        fold: None,
    };
    let by_id = |id: &str| -> Option<&Obj> { view.tasks.get(id) };

    let (rows, groups) = if by_section {
        let section_ids: Vec<&str> = sections.iter().map(|s| s.id.as_str()).collect();
        let laid_rows: Vec<ListRow> = list_rows(&section_ids, &laid)
            .into_iter()
            .filter_map(to_row)
            .collect();
        let mut rows: Vec<ListRow> = Vec::new();
        let mut parts: Vec<(Option<String>, Vec<Vec<ListRow>>)> = std::iter::once(None)
            .chain(sections.iter().map(|s| Some(s.id.clone())))
            .map(|s| (s, Vec::new()))
            .collect();
        for b in blocks(laid_rows) {
            let Some(top) = b.first() else { continue };
            if top.pinned {
                rows.extend(b);
            } else if let Some(p) = parts.iter_mut().find(|p| p.0 == top.section) {
                p.1.push(b);
            }
        }
        for t in inline {
            let section = text(t, "section").filter(|s| section_ids.contains(&s.as_str()));
            if let Some(p) = parts.iter_mut().find(|p| p.0 == section) {
                p.1.push(vec![lone(t, section, false)]);
            }
        }
        for (_, mut part) in parts {
            if config.sort == Sorting::Manual {
                if !inline.is_empty() {
                    // `[...open, ...done].sort(by order)`: a stable sort by the order alone.
                    let order = |b: &Vec<ListRow>| {
                        b.first()
                            .and_then(|r| by_id(&r.task.id))
                            .and_then(|t| text(t, "order"))
                            .unwrap_or_default()
                    };
                    part.sort_by(|a, b| cmp_utf16(&order(a), &order(b)));
                }
            } else {
                let mut tops: Vec<&Obj> = part
                    .iter()
                    .filter_map(|b| b.first().and_then(|r| by_id(&r.task.id)))
                    .collect();
                sort_tasks(view, &mut tops, config.sort, config.dir, &cx.today);
                let at: std::collections::BTreeMap<&str, usize> = tops
                    .iter()
                    .enumerate()
                    .filter_map(|(i, t)| Some((t.get("id")?.as_str()?, i)))
                    .collect();
                part.sort_by_cached_key(|b| {
                    b.first()
                        .and_then(|r| at.get(r.task.id.as_str()).copied())
                        .unwrap_or(usize::MAX)
                });
            }
            rows.extend(part.into_iter().flatten());
        }
        (rows, Vec::new())
    } else {
        // Laid out without sections: a subtask stays under its parent whatever its section.
        let mut under: Vec<Vec<ListRow>> = blocks(
            list_rows(&[], &laid)
                .into_iter()
                .filter_map(to_row)
                .collect(),
        );
        let mut tops: Vec<&Obj> = open
            .iter()
            .copied()
            .filter(|t| text(t, "parent").is_none())
            .collect();
        tops.extend(inline.iter().copied());
        let groups = arrange(view, &tops, config, &cx.today)
            .into_iter()
            .map(|(key, tasks)| {
                let pinned = key == GroupKey::Pinned;
                let rows = tasks
                    .into_iter()
                    .flat_map(|t| {
                        let id = text(t, "id").unwrap_or_default();
                        let done = truthy(t.get("completedAt"));
                        let found = if done {
                            None
                        } else {
                            under
                                .iter_mut()
                                .find(|b| b.first().is_some_and(|r| r.task.id == id))
                        };
                        let mut b = match found {
                            Some(b) => std::mem::take(b),
                            None => vec![lone(t, None, false)],
                        };
                        for r in &mut b {
                            r.pinned = pinned;
                            r.apart = None;
                        }
                        b
                    })
                    .collect();
                RowGroup { key, rows }
            })
            .collect();
        (Vec::new(), groups)
    };
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "0..=1000"
    )]
    let progress = (share * 1000.0).round().clamp(0.0, 1000.0) as u32;
    let done: Vec<Row> = list_done.into_iter().map(row).collect();
    let (mut rows, mut groups) = (rows, groups);
    fold_subtasks(&mut rows, view, &look.folded_subtasks);
    for g in &mut groups {
        fold_subtasks(&mut g.rows, view, &look.folded_subtasks);
    }
    let mut parts = parts_of(config.group, done_mode, &sections, &rows, &groups, &done);
    if config.notes.unwrap_or(false) {
        describe(&mut rows, view);
        describe(groups.iter_mut().flat_map(|g| &mut g.rows), view);
        describe(parts.iter_mut().flat_map(|p| &mut p.rows), view);
    }
    // (1Gbh2nbZ) A notebook's notes show their first lines, whatever the option.
    let notebook = look.notebook == Some(true);
    if notebook {
        preview_notes(&mut rows, view);
        preview_notes(groups.iter_mut().flat_map(|g| &mut g.rows), view);
        preview_notes(parts.iter_mut().flat_map(|p| &mut p.rows), view);
    }
    let layout = look
        .layout
        .unwrap_or_else(|| Layout::of_record(f.get("layout")));
    let shopping = is_shopping(f);
    let often = if shopping && !truthy(f.get("archivedAt")) && !truthy(f.get("deletedAt")) {
        let all = list.open.iter().chain(&list.done);
        ensydo_kernel::repo::shopping::often_in(all.filter_map(|t| view.tasks.get(t)))
    } else {
        Vec::new()
    };
    Some(ListScreen {
        id: id.to_owned(),
        name: text(f, "name").unwrap_or_default(),
        description: text(f, "description").filter(|d| !d.is_empty()),
        inbox: truthy(f.get("inbox")),
        can_add_section: !truthy(f.get("inbox"))
            && f.get("kind").and_then(Value::as_str) != Some("area"),
        icon: ListIcon::of(text(f, "icon").as_deref(), truthy(f.get("inbox"))),
        color: text(f, "color").filter(|c| !c.is_empty()),
        archived: truthy(f.get("archivedAt")),
        trashed: truthy(f.get("deletedAt")),
        options: ListOptions::of_list(
            config,
            look,
            record,
            done_mode,
            LIST_GROUPINGS.to_vec(),
            layout == Layout::Board,
        ),
        sections,
        rows,
        groups,
        done,
        done_subtasks: u32::try_from(done_sub.len()).unwrap_or(u32::MAX),
        progress,
        parts,
        filters,
        layout,
        routines,
        today: cx.today.clone(),
        next_day_at: cx.tz.next_midnight(cx.now),
        move_targets: Vec::new(),
        area: false,
        notify: None,
        member: false,
        tour: false,
        link: false,
        notebook,
        shopping,
        often,
    })
}

/// How many of `rows`' top-level tasks are open.
fn open_of(rows: &[ListRow]) -> u32 {
    u32::try_from(rows.iter().filter(|r| r.depth == 0 && !r.task.done).count()).unwrap_or(u32::MAX)
}

/// The screen's [`ListPart`]s from its rows, groups and completed tasks.
fn parts_of(
    group: Grouping,
    done_mode: DoneMode,
    sections: &[Section],
    rows: &[ListRow],
    groups: &[RowGroup],
    done: &[Row],
) -> Vec<ListPart> {
    let part = |key: String, head: Option<PartHead>, rows: Vec<ListRow>| ListPart {
        key,
        head,
        open: open_of(&rows),
        rows,
    };
    let mut out = Vec::new();
    if group == Grouping::Section {
        // Pinned, the tasks without a section, each section: a subtask under its parent goes
        // where its parent is, one apart from it where its own section is.
        let mut pinned = Vec::new();
        let mut loose = Vec::new();
        let mut by_section: Vec<Vec<ListRow>> = vec![Vec::new(); sections.len()];
        #[derive(Clone, Copy)]
        enum At {
            Pinned,
            Loose,
            Section(usize),
        }
        let mut at = At::Loose;
        for r in rows {
            if r.depth == 0 || r.apart.is_some() {
                at = if r.pinned {
                    At::Pinned
                } else {
                    r.section
                        .as_deref()
                        .and_then(|id| sections.iter().position(|s| s.id == id))
                        .map_or(At::Loose, At::Section)
                };
            }
            let to = match at {
                At::Pinned => &mut pinned,
                At::Section(i) => by_section.get_mut(i).unwrap_or(&mut loose),
                At::Loose => &mut loose,
            };
            to.push(r.clone());
        }
        if !pinned.is_empty() {
            out.push(part("pinned".into(), Some(PartHead::Pinned), pinned));
        }
        if !loose.is_empty() {
            out.push(part("none".into(), None, loose));
        }
        // A shopping list's groups show once something is in them.
        let shown: Vec<_> = (sections.iter().zip(by_section))
            .filter(|(s, rows)| s.group.is_none() || !rows.is_empty())
            .collect();
        let n = shown.len();
        for (i, (s, rows)) in shown.into_iter().enumerate() {
            let head = PartHead::Section {
                id: s.id.clone(),
                name: s.name.clone(),
                first: i == 0,
                last: i + 1 == n,
                plus: rows.is_empty(),
                group: s.group.clone(),
            };
            out.push(part(format!("sec:{}", s.id), Some(head), rows));
        }
    } else {
        for (i, g) in groups.iter().enumerate() {
            let head = match &g.key {
                GroupKey::Pinned => Some(PartHead::Pinned),
                GroupKey::All => None,
                key => Some(PartHead::Group { key: key.clone() }),
            };
            out.push(part(format!("grp:{i}"), head, g.rows.clone()));
        }
    }
    if done_mode == DoneMode::Section && !done.is_empty() {
        let rows = done
            .iter()
            .map(|t| ListRow {
                section: None,
                pinned: false,
                depth: 0,
                apart: None,
                task: t.clone(),
                plus: false,
                description: None,
                fold: None,
            })
            .collect::<Vec<_>>();
        out.push(ListPart {
            key: "done".into(),
            head: Some(PartHead::Completed),
            open: u32::try_from(rows.len()).unwrap_or(u32::MAX),
            rows,
        });
    }
    out
}
