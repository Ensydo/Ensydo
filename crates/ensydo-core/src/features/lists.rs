//! Making and changing lists (YAFjltcK): the web's `workspace/list-actions.svelte.ts`
//! `ListActions.newList` (a plain list or a board, at the end, from a template or not, into an area or not), `saveList`
//! for one that exists (its name, icon and colour), `ListDescription.svelte`'s field under the
//! list's title (`data.updateList(id, { description })`) and under a saved filter's
//! (`describeFilter`, through the kernel's `update_fields` as `updateFilter`), `#archive` (a list, not an area) and
//! `#trash`, through the kernel's `create_list`, `update_list` and `delete_list`; `duplicateList`
//! through the kernel's `duplicate_list` (the copy is `made`); and a section's
//! ⋯ (`renamingSection`, `moveSection`, `removeSection`) through `update_section` and
//! `delete_section` (wACw0oRv), and a new one beside another or at the end (`addSection`,
//! ZqLVYZTM) through `create_section`; and the ⋯'s Export as JSON or CSV
//! (`ListMenuItems.svelte`'s `exportAs`) through the kernel's `export`, and Settings › Your data ›
//! Export (`ExportData.svelte`, fYlVvK8D): everything as one JSON file, through its `export_all`.
//!
//! Each runs as a task on the engine and ends in one [`SyncOp::Done`] for [`Call::Lists`] with the
//! records it wrote (the screens read those again) and, for [`Event::Create`], the new list's id
//! (the shell opens it), then a push soon when it wrote any. An [`Event::Export`]'s and an
//! [`Event::ExportAll`]'s `Done` carries the file ([`Exported`]) for the shell to save.
//!
//! Undo, as the web's toasts after `#archive` and `#trash` do it: an Archive (or taking one out)
//! a Delete and a Duplicate end with an [`Undoable`], the toast the shell shows and the number its
//! Undo sends back ([`Event::Undo`]). The core keeps the field as it was (`archivedAt`;
//! `deletedAt` cleared for a Delete; the copy to trash for a Duplicate), the last [`KEPT`].
//!
//! Areas (ZqLVYZTM, [`areas`]): New area (`newArea`), moving one among the user's areas
//! (`moveArea`) and a list into or out of one (`#moveToArea`); an area's name, icon and colour are
//! an [`Event::Edit`] like a list's. Archiving an area (`confirmArchive`, `#archive`) takes its
//! lists along or first out of it, and taking it out brings back those archived with it; deleting
//! one (`#trash`) takes its lists along or first out of it. Their Undo puts back each list's field
//! (a list that left the area stays out, as on the web), and passes over one that another device
//! deleted for good meanwhile; it fails only when none is left.

use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;

use ensydo_kernel::js::{cmp_text, truthy};
use ensydo_kernel::keys::record_ids;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::order::order_between;
use ensydo_kernel::repo::filters::{create_filter, update_filter};
use ensydo_kernel::repo::lists::{
    create_list, create_section, delete_list, delete_section, update_list, update_list_typed,
    update_section,
};
use ensydo_kernel::repo::marks::{move_list_layouts, set_list_layout, set_notify_level};
use ensydo_kernel::repo::shopping::{
    buy_again, is_shopping, turn_off_shopping, turn_on_shopping, undo_shopping_off,
    undo_shopping_on,
};
use ensydo_kernel::repo::templates::{create_list_from, duplicate_list, update_template};
use ensydo_kernel::repo::write::update_fields;
use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_kernel::view::{Record, inbox_id_of, inbox_unsure};
use ensydo_types::payload::{NotifyLevel, ViewType};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::sharing::{self, Flows};
use crate::features::sync::host::Bridge;
use crate::features::sync::{self, Call, Engine};
use crate::screens::filter_editor;

mod areas;
mod templates;
pub mod tour;

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// New list: a list after the user's others (not the Inbox), with this name, icon and
    /// colour; a board's layout in its record (`newList`'s `preset === 'board'`).
    Create {
        /// The time (ms).
        now: i64,
        /// Its name; empty for none (the app shows "Untitled").
        name: String,
        /// Its icon as stored (`lucide:house`, `emoji:🏡`); none for the default.
        #[serde(default)]
        icon: Option<String>,
        /// Its colour's name (`red`); none for none.
        #[serde(default)]
        color: Option<String>,
        /// It shows as a board.
        #[serde(default)]
        board: bool,
        /// The template it's made from (`newList`'s `template`, `createListFrom`): its sections
        /// and tasks, the dates moved by as many days as lie between the template's day and
        /// today; an empty name takes the template's. None: an empty list.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        template: Option<String>,
        /// The area it goes in (`newList`'s `into`: the New list sheet's Area, the area shown
        /// by default): nested there as `nestInto` does (`nestList`: into a shared area it's
        /// shared with the area's people, as the web's New list does without asking). None: no
        /// area (the sidebar's first area takes it, as any list with none).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        into: Option<String>,
        /// Made for one routine (`ListFields.forRoutine`): a routine's Share made it, so it's
        /// never shown as a list (`createList(…, { forRoutine: true })`); no looks are written.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        for_routine: bool,
    },
    /// Makes the Inbox when this device has none (`launch.svelte.ts` `inboxId`); one it has
    /// already writes nothing. Its id comes back as `made`. With an account, send it after a
    /// sync, so a new device doesn't make a second one.
    EnsureInbox {
        /// The time (ms).
        now: i64,
    },
    /// Edit list's Save (`saveList` for a list that exists): what's given of its name, icon and
    /// colour (the web's dialog saves all three); and the description field under the list's
    /// title (`ListDescription.svelte`), which saves its description alone.
    Edit {
        /// The time (ms).
        now: i64,
        /// The list.
        id: String,
        /// Its new name; none keeps it.
        #[serde(default)]
        name: Option<String>,
        /// Its icon as stored, `null` for the default; missing keeps it.
        #[serde(
            default,
            deserialize_with = "given",
            skip_serializing_if = "Option::is_none"
        )]
        icon: Option<Option<String>>,
        /// Its colour, `null` for none; missing keeps it.
        #[serde(
            default,
            deserialize_with = "given",
            skip_serializing_if = "Option::is_none"
        )]
        color: Option<Option<String>>,
        /// Its description as markdown, `null` for none (stored as `""`, as the web's field saves
        /// an emptied one); missing keeps it.
        #[serde(
            default,
            deserialize_with = "given",
            skip_serializing_if = "Option::is_none"
        )]
        description: Option<Option<String>>,
        /// The description it was typed over, as the screen had it: what came into it since stays
        /// ([`update_list_typed`]). Missing, the new one replaces what's stored.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        was: Option<String>,
        /// Edit list's "Show the list colour on its tasks in Today and other mixed views" (the
        /// web's ListEditor `marked`, YAFjltcK): on, the list's `tint` is its colour (the new one
        /// when it changes; one of its own an older list has is kept while its colour doesn't
        /// change); off, none. Missing: as the list has it, so its tint follows a new colour too.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        marked: Option<bool>,
    },
    /// A saved filter's description, from the field under its title (`ListActions.describeFilter`:
    /// `updateFilter(engine, id, { description })`), as markdown; the web's field saves an
    /// emptied one as `""`.
    DescribeFilter {
        /// The time (ms).
        now: i64,
        /// The saved filter.
        id: String,
        /// Its description.
        description: String,
        /// The description it was typed over, as the screen had it: what came into it since stays.
        /// Missing, the new one replaces what's stored.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        was: Option<String>,
    },
    /// The filter editor's Save (`ListActions.saveFilter`): a new filter after the others (its id
    /// comes back as `made`), or changes to one: its name (trimmed), icon and rules, those a
    /// newer client wrote kept. Nothing without a name.
    SaveFilter {
        /// The time (ms).
        now: i64,
        /// What the editor holds.
        draft: filter_editor::Draft,
    },
    /// A saved filter deleted (`deleteFilter`: `deletedAt`, purged after 30 days); ends with an
    /// [`Undoable`].
    TrashFilter {
        /// The time (ms).
        now: i64,
        /// The saved filter.
        id: String,
    },
    /// Archive (`archived`) or take it out of the archive (`archiveList`, `#archive`). An area
    /// to the archive takes the lists right inside it along (`with_lists`, `confirmArchive(true)`),
    /// else they leave it first (no area); an area taken out brings back the lists archived with
    /// it (inside it, with its `archivedAt`).
    Archive {
        /// The time (ms).
        now: i64,
        /// The list or area.
        id: String,
        /// To the archive, or out of it.
        archived: bool,
        /// An area's lists go to the archive with it (the shell asked, AreaArchiveDialog).
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        with_lists: bool,
    },
    /// Delete: the list with its tasks to the trash (`deleteList`, `#trash`); with `with_lists`
    /// the lists inside it, theirs and so on too (`confirmTrash(true)`). An area's lists that
    /// stay leave it first (no area; its Undo doesn't bring them back).
    Trash {
        /// The time (ms).
        now: i64,
        /// The list or area.
        id: String,
        /// The lists inside go too (the shell asked).
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        with_lists: bool,
    },
    /// New area (`newArea`): the user's "Personal" area first when they have no area of their
    /// own yet (`ensurePersonalArea`, so it doesn't take their lists), then an area after the
    /// others with this name, icon and colour (`createArea`). Its id comes back as `made`.
    CreateArea {
        /// The time (ms).
        now: i64,
        /// Its name; empty for none.
        name: String,
        /// Its icon as stored; none for the default.
        #[serde(default)]
        icon: Option<String>,
        /// Its colour's name; none for none.
        #[serde(default)]
        color: Option<String>,
        /// "Personal" in the user's language (`m.area_personal()`), the name of the area made
        /// first when they have none.
        personal_name: String,
    },
    /// An area moved among the user's own areas (`moveArea`, the Arrange sheet's drag): to `to`
    /// among them in the sidebar's order (a list from before areas with lists in it counts).
    MoveArea {
        /// The time (ms).
        now: i64,
        /// The area.
        id: String,
        /// Its new index among them.
        to: u32,
    },
    /// A list into an area or out of one (`#moveToArea`, after the web's question when it changes
    /// who sees the list, which the shell asks: a target's or a place's `ask`): nested there
    /// (`nestList`: a shared area shares a list the user owns with its people), then at `to`
    /// among the lists the sidebar shows there, where the user may change the list. With `stop`
    /// (the answer "Stop sharing" to a move out of the shared area that shared it), everyone else
    /// is removed from it afterwards (`confirmAreaMove('stop')`).
    MoveToArea {
        /// The time (ms).
        now: i64,
        /// The list.
        id: String,
        /// The area; none for no area (the user's lists with no area, or Shared with you).
        #[serde(default)]
        area: Option<String>,
        /// Its index among the lists shown there now; none for after them (the ⋯'s Move to).
        #[serde(default)]
        to: Option<u32>,
        /// Stop sharing it once it's out (the answer "Stop sharing").
        #[serde(default)]
        stop: bool,
    },
    /// Duplicate (`duplicateList`): a copy of the list right below it among its area's lists (the
    /// Inbox's at the end), with its look, sections and open tasks; its `Done` names the copy as
    /// `made` (the shell opens it) and ends with an [`Undoable`] whose Undo trashes the copy.
    Duplicate {
        /// The time (ms).
        now: i64,
        /// The list.
        id: String,
        /// The copy's name, worded by the shell (`list_copy_name` over the list's name, the
        /// Inbox's or "Untitled").
        name: String,
    },
    /// Export as JSON or CSV (`ListMenuItems.svelte`'s `exportAs`): the list with every task,
    /// open, done (also long ago) and trashed, read from its own space (`wholeList`), as the
    /// kernel's `export` writes it; its `Done` carries the file as `exported` ([`Exported`]).
    /// Writes nothing.
    Export {
        /// The time (ms): the export's `exportedAt` and the date in its file name (UTC).
        now: i64,
        /// The list.
        id: String,
        /// JSON or CSV.
        kind: ExportKind,
    },
    /// Settings › Your data › Export (`ExportData.svelte`'s `run`): everything as one JSON file,
    /// every list (also archived and in the trash, not those made for a routine) with every task
    /// and every habit, from all the records (`exportAll(project(storage.all()))`), as the
    /// kernel's `export_all` writes it; its `Done` carries the file as `exported` ([`Exported`],
    /// `ensydo-<date>.json`), and names `export` `json` on every end. Writes nothing.
    ExportAll {
        /// The time (ms): the export's `exportedAt` and the date in its file name (UTC).
        now: i64,
    },
    /// Save as template (`saveTemplate`, the list's ⋯): its look, sections and open tasks as a
    /// new template after the others, with the list's icon and this device's look (its layout,
    /// its View options when chosen); ends with an [`Undoable`] whose Undo removes the template.
    SaveTemplate {
        /// The time (ms).
        now: i64,
        /// The list.
        id: String,
        /// The template's name, worded by the shell (the list's name, the Inbox's or
        /// "Untitled").
        name: String,
        /// The layout this device shows the list as; none: its record's.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        layout: Option<crate::screens::list::Layout>,
        /// The View options this device shows it with; none: its record's.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        view: Option<crate::screens::arrange::ViewConfig>,
    },
    /// A template's Rename (Settings › Templates, `renameTemplate`), trimmed; an empty one, or
    /// the name it has, writes nothing.
    RenameTemplate {
        /// The time (ms).
        now: i64,
        /// The template.
        id: String,
        /// Its new name.
        name: String,
    },
    /// A template's Delete (`deleteTemplate`): removed (purged after 30 days); ends with an
    /// [`Undoable`] whose Undo brings it back.
    DeleteTemplate {
        /// The time (ms).
        now: i64,
        /// The template.
        id: String,
    },
    /// Restore from the trash (`updateList(…, { deletedAt: null })`, the Delete's Undo and the
    /// trash's Restore).
    Restore {
        /// The time (ms).
        now: i64,
        /// The list.
        id: String,
    },
    /// Undo: puts back what the Archive or Delete numbered `undo` ([`Undoable::undo`]) changed.
    /// One undone already, or dropped (more than [`KEPT`] since), does nothing.
    Undo {
        /// The time (ms).
        now: i64,
        /// The action's number.
        undo: u64,
    },
    /// A section's Rename (`updateSection(…, { name })` from its heading's ⋯), trimmed; an
    /// empty one, or the name it has, changes nothing.
    RenameSection {
        /// The time (ms).
        now: i64,
        /// The section.
        id: String,
        /// Its new name.
        name: String,
    },
    /// A section's Move up (`up`) or down (`moveSection`): it goes between the next two
    /// sections that way among its list's; the first can't go up, the last down.
    MoveSection {
        /// The time (ms).
        now: i64,
        /// The section.
        id: String,
        /// Up (left on a board), else down.
        up: bool,
    },
    /// A new section, its name to type (`addSection`): beside section `beside`, before it
    /// (`dir` -1: a board column's ⋯ Add column left) or after it (right), else at the list's
    /// end; any list but the Inbox and an area (`canAddSection`), which write nothing. Its
    /// `Done` names it as `added`, which the shell opens for renaming.
    AddSection {
        /// The time (ms).
        now: i64,
        /// The list.
        list: String,
        /// Its name, the shell's default (the web's `add_section`).
        name: String,
        /// The section it goes beside; none (or one not among the list's live sections): at the
        /// end.
        #[serde(default)]
        beside: Option<String>,
        /// Before `beside` (left on a board), else after it.
        #[serde(default)]
        before: bool,
    },
    /// A shared list's Notifications (`ListMenuItems.svelte`'s `list-notify`, the kernel's
    /// `setNotifyLevel`): how much of what others do in it this user is told; this user's own
    /// choice, kept in their personal records.
    Notify {
        /// The time (ms).
        now: i64,
        /// The list.
        id: String,
        /// The level.
        level: NotifyLevel,
    },
    /// A list's view type picked (the View options' List, Board or Notebook; the kernel's
    /// `setListLayout`, 6zRmgfRH): this user's own choice, kept in their personal records and so
    /// on all their devices; a member of a shared list keeps their own. Only the view type: the
    /// grouping, sorting and other options stay on the device.
    SetListLayout {
        /// The time (ms).
        now: i64,
        /// The list.
        id: String,
        /// The view type.
        layout: ViewType,
    },
    /// The view types this device picked before they synced (its own saved choice, list →
    /// type), carried over once after its first pull (the kernel's `moveListLayouts`): each only
    /// where no pick of that list is there, and older than any pick, so one made anywhere wins.
    /// A device that never picked sends none.
    MoveListLayouts {
        /// The time (ms).
        now: i64,
        /// The lists and their view types.
        layouts: BTreeMap<String, ViewType>,
    },
    /// A section's Delete (`removeSection`): to the trash; its tasks stay in the list.
    DeleteSection {
        /// The time (ms).
        now: i64,
        /// The section.
        id: String,
    },
    /// Shopping list on or off (the list's ⋯, MwduwHc4): on, what's added goes under its group of
    /// the shop, and what's open without a section goes there now
    /// ([`turn_on_shopping`](ensydo_kernel::repo::shopping::turn_on_shopping)); off, the groups stay as
    /// sections. Ends with an [`Undoable`]; nothing when it's so already.
    SetShopping {
        /// The time (ms).
        now: i64,
        /// The list.
        id: String,
        /// On, or off.
        on: bool,
    },
    /// Something often bought put on a shopping list again
    /// ([`ListScreen::often`](crate::screens::list::ListScreen::often)), under its group.
    BuyAgain {
        /// The time (ms).
        now: i64,
        /// The list.
        list: String,
        /// Its title, as offered.
        title: String,
    },
    /// Take the tour (`addShowcase`, [`tour`]): "Personal" first when the user has no area yet,
    /// then the tour's area, lists and filter, remembered in the synced `showcases` (Get
    /// started's tour step). The project's id comes back as `made` (the shell opens it).
    TakeTour {
        /// The time (ms).
        now: i64,
        /// The language of its copy (`de`; anything else is English).
        locale: String,
        /// "Personal" in the user's language (`m.area_personal()`).
        personal_name: String,
    },
    /// End the tour (`removeShowcase`): the tour project `id`'s area, every list of it and its
    /// saved filter to the trash, with Undo.
    EndTour {
        /// The time (ms).
        now: i64,
        /// The tour's project (the list `showcases` names).
        id: String,
    },
}

/// A list's `tint` after Edit list's Save (the web's ListEditor `save`'s `newTint`): none unless
/// `marked`; else its colour (`color`) when that's new or it has no tint yet, else the tint it has.
fn tint_of(
    marked: bool,
    color: Option<String>,
    was: Option<&str>,
    tint: Option<String>,
) -> Option<String> {
    if !marked {
        return None;
    }
    match color {
        Some(c) if Some(c.as_str()) != was || tint.is_none() => Some(c),
        _ => tint,
    }
}

/// The words shopping lists are sorted by, read when one first needs them.
pub(crate) fn shopping_words() -> ensydo_kernel::shopping::WordList {
    ensydo_kernel::shopping::word_list(|| {
        let text = include_str!("../../../ensydo-kernel/data/shopping-words.txt");
        ensydo_kernel::shopping::Words::parse(text)
    })
}

/// How many Undos are kept.
const KEPT: usize = 20;

/// What an [`Event::Export`] writes (`saveExport`'s `kind`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExportKind {
    /// `toJson(exportOneList(…))`, `application/json`.
    Json,
    /// `toCsv(…)`, `text/csv;charset=utf-8`.
    Csv,
}

/// The file an [`Event::Export`] made ([`Call::Lists`]'s `exported`): the shell saves `text` as
/// it is (UTF-8) under `name`, as `saveExport` downloads it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Exported {
    /// JSON or CSV, as asked (the file's type: `application/json`, `text/csv`).
    pub kind: ExportKind,
    /// The file's name with its extension (`exportName(list.name)` and `.json` or `.csv`): the
    /// list's name made file safe and today's date (UTC), `Work-2026-12-17.csv`.
    pub name: String,
    /// What the file holds: the JSON with its line end, or the CSV after its byte order mark
    /// (U+FEFF, which `saveExport` puts first so Excel reads UTF-8) with CRLF line ends.
    pub text: String,
}

/// What an Archive, Delete or Duplicate ends with ([`Call::Lists`]): the toast, and the number its Undo
/// sends back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Undoable {
    /// Sent back as [`Event::Undo`].
    pub undo: u64,
    /// What the toast says.
    pub toast: Toast,
}

/// What a toast says; the shell has the words (the web's messages named on each).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Toast {
    /// `toast_list_archived`, taken out: `toast_list_unarchived`.
    ListArchived {
        /// The list's name; empty: the shell's "Untitled".
        name: String,
        /// To the archive, or out of it.
        archived: bool,
    },
    /// `toast_list_trashed`; with `inside`: `toast_list_trashed_inside`.
    ListTrashed {
        /// The list's name; empty: the shell's "Untitled".
        name: String,
        /// Lists inside it went too.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        inside: bool,
    },
    /// `toast_section_deleted`.
    SectionDeleted,
    /// `toast_shopping_on`, turned off: `toast_shopping_off`.
    Shopping {
        /// The list's name; empty: the shell's "Untitled".
        name: String,
        /// Turned on, or off.
        on: bool,
    },
    /// `toast_showcase_removed`: the tour ended.
    TourEnded {
        /// The tour's project, whose page the Undo shows again.
        of: String,
    },
    /// `toast_template_saved` {name}.
    TemplateSaved {
        /// The template's name; empty: the shell's "Untitled".
        name: String,
    },
    /// `toast_template_deleted` {name}.
    TemplateDeleted {
        /// The template's name; empty: the shell's "Untitled".
        name: String,
    },
    /// `toast_filter_deleted`.
    FilterDeleted {
        /// The filter's name; empty: the shell's "Untitled".
        name: String,
        /// The filter, whose page the Undo shows again.
        filter: String,
    },
    /// `toast_list_duplicated` {count}, with what stayed in the original
    /// (`list_duplicated_left`): its done tasks, comments, files, assignees.
    ListDuplicated {
        /// The original: its Undo shows it again (`nav.show(l.id)`).
        of: String,
        /// Open tasks copied.
        count: u64,
        /// What the original has that stayed there, in the web's order.
        left: Vec<Left>,
    },
}

/// What a Duplicate leaves in the original (`duplicateList`'s `left`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Left {
    /// Done tasks (`list_left_done`).
    Done,
    /// Comments (`list_left_comments`).
    Comments,
    /// Files (`list_left_files`).
    Files,
    /// Assignees (`list_left_assignees`).
    Assignees,
}

/// What an Undo writes back to.
#[derive(Debug, Clone)]
enum Target {
    /// A list (`updateList`).
    List(String),
    /// A section (`updateSection`).
    Section(String),
    /// A saved filter (`updateFilter`).
    Filter(String),
    /// A list a Duplicate made: its Undo trashes it (`deleteList`).
    Copy(String),
    /// A template (`updateTemplate`).
    Template(String),
    /// A shopping list turned on (`undoShoppingOn` with what that did).
    ShoppingOn(String),
    /// One turned off (`undoShoppingOff`).
    ShoppingOff(String),
}

/// What one Undo writes back: each list or section with its field as it was.
type Back = Vec<(Target, Obj)>;

/// The Undos: each with what to write back, the newest last.
#[derive(Debug, Default)]
pub struct Lists {
    undos: Rc<RefCell<Vec<(u64, Back)>>>,
    /// The last Undo's number.
    last: Rc<Cell<u64>>,
}

impl Event {
    fn now(&self) -> i64 {
        match self {
            Self::Create { now, .. }
            | Self::EnsureInbox { now }
            | Self::Edit { now, .. }
            | Self::DescribeFilter { now, .. }
            | Self::SaveFilter { now, .. }
            | Self::TrashFilter { now, .. }
            | Self::Archive { now, .. }
            | Self::Trash { now, .. }
            | Self::Duplicate { now, .. }
            | Self::SaveTemplate { now, .. }
            | Self::RenameTemplate { now, .. }
            | Self::DeleteTemplate { now, .. }
            | Self::Export { now, .. }
            | Self::ExportAll { now }
            | Self::Restore { now, .. }
            | Self::RenameSection { now, .. }
            | Self::MoveSection { now, .. }
            | Self::AddSection { now, .. }
            | Self::DeleteSection { now, .. }
            | Self::SetShopping { now, .. }
            | Self::BuyAgain { now, .. }
            | Self::TakeTour { now, .. }
            | Self::EndTour { now, .. }
            | Self::CreateArea { now, .. }
            | Self::MoveArea { now, .. }
            | Self::MoveToArea { now, .. }
            | Self::Notify { now, .. }
            | Self::SetListLayout { now, .. }
            | Self::MoveListLayouts { now, .. }
            | Self::Undo { now, .. } => *now,
        }
    }
}

/// Handles an [`Event`]: starts it on the engine.
pub fn update(
    lists: &Lists,
    screens: &crate::screens::Screens,
    sharing: &sharing::State,
    host: &mut sync::Host,
    event: Event,
    fx: &mut Effects<'_>,
) {
    let now = event.now();
    // A copy's place and the day its dates are seen from (`list_content`), as the screens see
    // them.
    let copy = match &event {
        Event::Duplicate { id, .. } => {
            Some(copy_order(screens.view(), id).map(|o| (o, screens.cx_at(now).today.clone())))
        }
        Event::SaveTemplate { .. } => Some(
            templates::next_order(screens.view()).map(|o| (o, screens.cx_at(now).today.clone())),
        ),
        _ => None,
    };
    // Where the list shows (its `parent` among the view's lists, which its own space can't say)
    // and how the screens name the Inbox and the user.
    let export = match &event {
        Event::Export { id, .. } => Some(screens.view().all_lists.get(id).map_or_else(
            || Err(format!("No list {id}")),
            |l| {
                let cx = screens.cx_at(now);
                Ok(Whole {
                    parent: l.fields.get("parent").cloned().unwrap_or(Value::Null),
                    inbox_name: cx.inbox_name.clone(),
                    me: cx.me.clone(),
                })
            },
        )),
        // `project(storage.all())`, as the web's runs it: with the Inbox's name, without a user.
        Event::ExportAll { .. } => Some(Ok(Whole {
            parent: Value::Null,
            inbox_name: screens.cx_at(now).inbox_name.clone(),
            me: None,
        })),
        _ => None,
    };
    // An Export's every end names its kind, so the shell knows a failure as the export's.
    let export_kind = match &event {
        Event::Export { kind, .. } => Some(*kind),
        Event::ExportAll { .. } => Some(ExportKind::Json),
        _ => None,
    };
    // A Stop sharing's every end names its list, so the shell knows a failure as its own.
    let unshare = match &event {
        Event::MoveToArea { id, stop: true, .. } => Some(id.clone()),
        _ => None,
    };
    let undid = match &event {
        Event::Undo { undo, .. } => Some(*undo),
        _ => None,
    };
    // An Undo takes its entry off the stack: it runs once.
    let back = match &event {
        Event::Undo { undo, .. } => {
            let mut undos = lists.undos.borrow_mut();
            let at = undos.iter().position(|(n, ..)| n == undo);
            Some(at.map(|i| undos.remove(i)))
        }
        _ => None,
    };
    let (undos, last) = (Rc::clone(&lists.undos), Rc::clone(&lists.last));
    // A template's name and content, and the day its dates move to, as the screens see them.
    let from = match &event {
        Event::Create {
            template: Some(t), ..
        } => Some(
            template_content(screens.view(), t)
                .map(|(name, content)| (name, content, screens.cx_at(now).today.clone())),
        ),
        _ => None,
    };
    let tour = match &event {
        Event::TakeTour { .. } => {
            let cx = screens.cx_at(now);
            Some(Tour::Take(tour::Ahead::of(
                screens.view(),
                cx.today.clone(),
                cx.me.clone(),
            )))
        }
        Event::EndTour { id, .. } => {
            let v = screens.view();
            let live = (v.filters.iter())
                .filter_map(|f| f.get("id").and_then(Value::as_str).map(str::to_owned))
                .collect();
            Some(Tour::End(tour::tour_lists(v, id), live))
        }
        _ => None,
    };
    let (flows, bridge) = (sharing.flows(), host.bridge());
    let made_area = matches!(event, Event::CreateArea { .. });
    let made_inbox = matches!(event, Event::EnsureInbox { .. });
    let made_filter = matches!(event, Event::SaveFilter { .. });
    let moved_view_types = matches!(event, Event::MoveListLayouts { .. });
    // A new filter goes after the others.
    let last_filter = (screens.view().filters.last())
        .and_then(|f| f.get("order"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    // A Delete forever asked for after it reads what's still in the trash (history.rs).
    let restores = matches!(event, Event::Restore { .. });
    let write = move |engine: Option<Rc<Engine>>| async move {
        let mut made = None;
        let mut added = None;
        let mut exported = None;
        let mut wrote = Vec::new();
        // An Undo that fails goes back on the stack under its number: a second tap tries again.
        let again = |entry: (u64, Back)| {
            let mut undos = undos.borrow_mut();
            let at = undos.partition_point(|(n, ..)| *n < entry.0);
            undos.insert(at, entry);
        };
        let done = match (engine, back) {
            (None, Some(Some(entry))) => {
                again(entry);
                Err("the engine isn't open".to_owned())
            }
            (None, _) => Err("the engine isn't open".to_owned()),
            (Some(_), Some(None)) => Ok(None),
            (Some(engine), Some(Some((n, back)))) => {
                let mut undone = Ok(());
                // One deleted for good since: the others' Undo goes on.
                let mut gone = None;
                for (to, was) in &back {
                    let (Target::List(id)
                    | Target::Section(id)
                    | Target::Filter(id)
                    | Target::Copy(id)
                    | Target::ShoppingOn(id)
                    | Target::ShoppingOff(id)
                    | Target::Template(id)) = to;
                    let one = match to {
                        Target::List(_) => update_list(&engine, id, was.clone()).await,
                        Target::Section(_) => update_section(&engine, id, was.clone()).await,
                        Target::Template(_) => update_template(&engine, id, was.clone()).await,
                        Target::Filter(_) => {
                            update_fields(&engine, "filter", id, was.clone()).await
                        }
                        #[expect(
                            clippy::cast_precision_loss,
                            reason = "ms of a date, far below 2^53"
                        )]
                        Target::Copy(_) => delete_list(&engine, id, now as f64).await,
                        #[expect(
                            clippy::cast_precision_loss,
                            reason = "ms of a date, far below 2^53"
                        )]
                        Target::ShoppingOn(_) => {
                            let done = Value::Object(was.clone());
                            undo_shopping_on(&engine, id, &done, now as f64).await
                        }
                        Target::ShoppingOff(_) => {
                            let done = Value::Object(was.clone());
                            undo_shopping_off(&engine, id, &done).await
                        }
                    };
                    match one {
                        Ok(()) => wrote.push(id.clone()),
                        Err(e) if matches!(engine.storage.get(id).await, Ok(None)) => {
                            gone.get_or_insert(e.to_string());
                        }
                        Err(e) => {
                            undone = Err(e.to_string());
                            break;
                        }
                    }
                }
                if let (Ok(()), true, Some(e)) = (&undone, wrote.is_empty(), gone) {
                    undone = Err(e);
                }
                if undone.is_err() {
                    again((n, back));
                }
                undone.map(|()| None)
            }
            (Some(engine), None) => {
                let on = On {
                    engine: &engine,
                    flows: &flows,
                    bridge: &bridge,
                };
                let made = Made {
                    list: &mut made,
                    section: &mut added,
                    exported: &mut exported,
                    last_filter,
                };
                run(&on, event, (copy, from, tour), export, made, &mut wrote).await
            }
        };
        let (undo, error) = match done {
            Ok(Some((back, toast))) => {
                let n = last.get() + 1;
                last.set(n);
                let mut undos = undos.borrow_mut();
                undos.push((n, back));
                let over = undos.len().saturating_sub(KEPT);
                undos.drain(..over);
                (Some(Undoable { undo: n, toast }), None)
            }
            Ok(None) => (None, None),
            Err(e) => (None, Some(e)),
        };
        let pushes = !wrote.is_empty();
        let mut out = vec![Effect::Sync(SyncOp::Done {
            call: Call::Lists {
                made_area: made_area && made.is_some(),
                made_inbox: made_inbox && made.is_some(),
                made_filter: made_filter && made.is_some(),
                made,
                added,
                exported,
                export: export_kind,
                unshare,
                moved_view_types,
                ids: wrote,
                undo,
                undid,
            },
            error,
        })];
        if pushes {
            out.push(Effect::Sync(SyncOp::PushSoon));
        }
        out
    };
    if restores {
        host.run_edit(now, fx, write);
    } else {
        host.run_task(now, fx, write);
    }
}

/// A field that's there, `null` too: `Some(None)` for `null`, apart from a missing one (`None`).
fn given<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Option<String>>, D::Error> {
    Option::<String>::deserialize(d).map(Some)
}

/// `value` as a JSON string, `null` for none.
fn or_null(value: Option<String>) -> Value {
    value.map_or(Value::Null, Value::String)
}

/// What a task made: a new list's id, a new section's, an export's file.
struct Made<'a> {
    list: &'a mut Option<String>,
    section: &'a mut Option<String>,
    exported: &'a mut Option<Exported>,
    /// The last saved filter's order.
    last_filter: Option<String>,
}

/// What an Export takes from the screens: the list's `parent` in the view, the Inbox's name and
/// the user (`project`'s options).
struct Whole {
    parent: Value,
    inbox_name: String,
    me: Option<String>,
}

/// An Export (`exportAs`): the list with every task from its own space's records (`wholeList`:
/// `project(storage.bySpace(id))`, with its `parent` as the view has it), as JSON or CSV, and the
/// file's name.
///
/// # Errors
/// `No list …`; the engine's.
async fn export(
    engine: &Engine,
    id: &str,
    kind: ExportKind,
    whole: Whole,
    now: i64,
) -> Result<Exported, String> {
    use ensydo_kernel::export::{BOM, export_name, export_one_list, list_tasks, to_csv, to_json};
    use ensydo_kernel::view::{Record, ViewOptions, project};
    let records = engine
        .storage
        .by_space(id)
        .await
        .map_err(|e| e.to_string())?;
    let watched = indexmap::IndexMap::new();
    let owners = engine.list_owners().await.map_err(|e| e.to_string())?;
    let view = project(
        records.into_iter().map(|r| Record {
            id: r.id,
            space_id: r.space_id,
            payload: r.payload,
        }),
        &ViewOptions {
            inbox_name: &whole.inbox_name,
            me: whole.me.as_deref(),
            watched: &watched,
            owners: &owners,
            german: false,
        },
    );
    let Some(list) = view.all_lists.get(id) else {
        return Err(format!("No list {id}"));
    };
    let mut fields = list.fields.clone();
    fields.insert("parent".into(), whole.parent);
    let tasks = list_tasks(&view, list);
    let tasks: Vec<_> = tasks.iter().collect();
    #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
    let now = now as f64;
    let err = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
    let (text, ext) = match kind {
        ExportKind::Json => (
            to_json(&export_one_list(&fields, &tasks, now).map_err(err)?),
            "json",
        ),
        ExportKind::Csv => (format!("{BOM}{}", to_csv(&fields, &tasks)), "csv"),
    };
    let name = fields.get("name").and_then(Value::as_str).unwrap_or("");
    Ok(Exported {
        kind,
        name: format!("{}.{ext}", export_name(name, now).map_err(err)?),
        text,
    })
}

/// Everything (`ExportData.svelte`'s `run`): `exportAll(project(storage.all()))` as JSON, named
/// `exportName('ensydo')` and `.json`.
///
/// # Errors
/// The engine's.
async fn export_all(engine: &Engine, inbox_name: &str, now: i64) -> Result<Exported, String> {
    use ensydo_kernel::export::{export_all, export_name, to_json};
    use ensydo_kernel::view::{Record, ViewOptions, project};
    let records = engine.storage.all().await.map_err(|e| e.to_string())?;
    let watched = indexmap::IndexMap::new();
    let owners = engine.list_owners().await.map_err(|e| e.to_string())?;
    let view = project(
        records.into_iter().map(|r| Record {
            id: r.id,
            space_id: r.space_id,
            payload: r.payload,
        }),
        &ViewOptions {
            inbox_name,
            me: None,
            watched: &watched,
            owners: &owners,
            german: false,
        },
    );
    #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
    let now = now as f64;
    let err = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
    Ok(Exported {
        kind: ExportKind::Json,
        name: format!("{}.json", export_name("ensydo", now).map_err(err)?),
        text: to_json(&export_all(&view, now).map_err(err)?),
    })
}

/// What a task runs on: the open engine, and sharing's flows for nesting a list.
struct On<'a> {
    engine: &'a Rc<Engine>,
    flows: &'a Flows,
    bridge: &'a Rc<Bridge>,
}

impl On<'_> {
    /// `nestInto(view, list, null)`: list `id` out of its area.
    async fn out_of_area(&self, id: &str, wrote: &mut Vec<String>) -> Result<(), String> {
        areas::nest(self.engine, self.flows, self.bridge, (id, None), wrote).await
    }
}

/// The engine task; `made` gets a new list's or section's id, `wrote` the ids of the records
/// written. An Archive or a Delete ends with what its Undo writes back and its toast.
async fn run(
    on: &On<'_>,
    event: Event,
    (copy, from, tour): Prepared,
    whole: Option<Result<Whole, String>>,
    made: Made<'_>,
    wrote: &mut Vec<String>,
) -> Result<Option<(Back, Toast)>, String> {
    let engine: &Engine = on.engine;
    let err = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
    let mut back = None;
    match event {
        Event::Create {
            name,
            icon,
            color,
            board,
            into,
            for_routine,
            ..
        } => {
            let order = order_between(last_order(engine).await?.as_deref(), None)
                .map_err(|e| e.to_string())?;
            let mut values = Obj::new();
            values.insert("order".into(), Value::String(order));
            if for_routine {
                values.insert("forRoutine".into(), Value::Bool(true));
            }
            let id = match from {
                Some(from) => {
                    let (fallback, content, today) = from?;
                    // `name || from.name`.
                    let name = if name.is_empty() { fallback } else { name };
                    values.insert("name".into(), Value::String(name));
                    create_list_from(engine, &values, &content, &today)
                        .await
                        .map_err(err)?
                }
                None => {
                    values.insert("name".into(), Value::String(name));
                    create_list(engine, &values, None).await.map_err(err)?
                }
            };
            *made.list = Some(id.clone());
            // (and a template's sections and tasks: the screens read them again)
            wrote.extend(space_ids(engine, &id).await?);
            if for_routine {
                return Ok(None);
            }
            // Its looks, as `newList` writes them after the list (`updateList(…, record)`).
            let mut looks = Obj::new();
            looks.insert("color".into(), or_null(color));
            looks.insert("icon".into(), or_null(icon));
            if board {
                looks.insert("layout".into(), Value::String("board".into()));
            }
            update_list(engine, &id, looks).await.map_err(err)?;
            // `if (area) await nestInto(view, { id, name, parent: null, sharedParent: null }, area)`.
            if let Some(area) = into.filter(|a| !a.is_empty()) {
                areas::nest(on.engine, on.flows, on.bridge, (&id, Some(&area)), wrote).await?;
            }
        }
        Event::EnsureInbox { .. } => {
            if let Some(id) = own_inbox(engine).await? {
                *made.list = Some(id);
                return Ok(None);
            }
            // The account's may be on its way still: the shell asks again after the next sync.
            let spaces = engine.spaces().await.map_err(|e| e.to_string())?;
            if inbox_unsure(&spaces) {
                return Err("no first sync yet".to_owned());
            }
            let order = order_between(None, None).map_err(|e| e.to_string())?;
            let mut values = Obj::new();
            values.insert("name".into(), Value::String("Inbox".into()));
            values.insert("order".into(), Value::String(order));
            values.insert("inbox".into(), Value::Bool(true));
            let id = create_list(engine, &values, None).await.map_err(err)?;
            *made.list = Some(id.clone());
            wrote.push(id);
        }
        Event::Edit {
            id,
            name,
            icon,
            color,
            description,
            was,
            marked,
            ..
        } => {
            let mut changes = Obj::new();
            if marked.is_some() || color.is_some() {
                let stored = list_fields(engine, &id).await?.unwrap_or_default();
                let text = |key: &str| {
                    stored
                        .get(key)
                        .and_then(Value::as_str)
                        .filter(|v| !v.is_empty())
                        .map(str::to_owned)
                };
                let tint = tint_of(
                    marked.unwrap_or_else(|| text("tint").is_some()),
                    color.clone().unwrap_or_else(|| text("color")),
                    text("color").as_deref(),
                    text("tint"),
                );
                if marked.is_some() || tint != text("tint") {
                    changes.insert("tint".into(), or_null(tint));
                }
            }
            if let Some(name) = name {
                changes.insert("name".into(), Value::String(name));
            }
            if let Some(color) = color {
                changes.insert("color".into(), or_null(color));
            }
            if let Some(icon) = icon {
                changes.insert("icon".into(), or_null(icon));
            }
            if let Some(description) = description {
                let description = description.unwrap_or_default();
                changes.insert("description".into(), description.into());
            }
            match was {
                Some(was) => update_list_typed(engine, &id, changes, &was).await,
                None => update_list(engine, &id, changes).await,
            }
            .map_err(err)?;
            wrote.push(id);
        }
        Event::DescribeFilter {
            id,
            description,
            was,
            ..
        } => {
            let was = was.map(|was| one("description", Value::String(was)));
            update_filter(
                engine,
                &id,
                one("description", Value::String(description)),
                was.as_ref(),
            )
            .await
            .map_err(err)?;
            wrote.push(id);
        }
        Event::SaveFilter { draft, .. } => {
            let name = draft.name.trim();
            if name.is_empty() {
                return Ok(None);
            }
            // As the editor opened: what wasn't changed in it since isn't written.
            let was = draft
                .opened
                .as_deref()
                .map(|o| filter_editor::values(o, None));
            // (Without it, as an older shell's: the rules a newer client wrote are kept.)
            let stored = match &draft.id {
                Some(id) if was.is_none() => fields_of(engine, id, "filter").await?,
                _ => None,
            };
            let had = stored.as_ref().and_then(|f| f.get("rules"));
            let mut values = filter_editor::values(&draft, had.and_then(Value::as_object));
            if let Some(id) = draft.id {
                update_filter(engine, &id, values, was.as_ref())
                    .await
                    .map_err(err)?;
                wrote.push(id);
            } else {
                let order =
                    order_between(made.last_filter.as_deref(), None).map_err(|e| e.to_string())?;
                values.insert("order".into(), Value::String(order));
                let id = create_filter(engine, &values).await.map_err(err)?;
                *made.list = Some(id.clone());
                wrote.push(id);
            }
        }
        Event::TrashFilter { now, id } => {
            let before = fields_of(engine, &id, "filter").await?;
            update_fields(
                engine,
                "filter",
                &id,
                one("deletedAt", Value::String(iso(now)?)),
            )
            .await
            .map_err(err)?;
            wrote.push(id.clone());
            if let Some(f) = before {
                let name = name_of(&f);
                let undo = vec![(Target::Filter(id.clone()), one("deletedAt", Value::Null))];
                back = Some((undo, Toast::FilterDeleted { name, filter: id }));
            }
        }
        Event::Archive {
            now,
            id,
            archived,
            with_lists,
        } => {
            let before = list_fields(engine, &id).await?;
            let area = before.as_ref().is_some_and(is_area);
            // The lists that go (or come back) with an area.
            let mut along = Vec::new();
            if area {
                let lists = areas::Lists::read(engine).await?;
                if archived {
                    let inside = lists.inside(&id);
                    if with_lists {
                        along = inside;
                    } else {
                        for x in &inside {
                            on.out_of_area(x, wrote).await?;
                        }
                    }
                } else if let Some(at) = before
                    .as_ref()
                    .and_then(|f| f.get("archivedAt"))
                    .and_then(Value::as_str)
                {
                    along = lists.archived_with(&id, at);
                }
            }
            let at = if archived {
                Value::String(iso(now)?)
            } else {
                Value::Null
            };
            let mut undo = Back::new();
            for x in std::iter::once(id.clone()).chain(along) {
                let was = if x == id {
                    before.clone()
                } else {
                    list_fields(engine, &x).await?
                };
                update_list(engine, &x, one("archivedAt", at.clone()))
                    .await
                    .map_err(err)?;
                wrote.push(x.clone());
                if let Some(f) = was {
                    let was = f.get("archivedAt").cloned().unwrap_or(Value::Null);
                    undo.push((Target::List(x), one("archivedAt", was)));
                }
            }
            if let Some(f) = before {
                let name = name_of(&f);
                back = Some((undo, Toast::ListArchived { name, archived }));
            }
        }
        Event::Trash {
            now,
            id,
            with_lists,
        } => {
            let before = list_fields(engine, &id).await?;
            let area = before.as_ref().is_some_and(is_area);
            let mut ids = vec![id.clone()];
            if area || with_lists {
                let lists = areas::Lists::read(engine).await?;
                if with_lists {
                    ids.extend(lists.sublists(&id));
                } else {
                    // An area's lists that stay go out of it; Undo doesn't bring them back.
                    for x in lists.inside(&id) {
                        on.out_of_area(&x, wrote).await?;
                    }
                }
            }
            let inside = ids.len() > 1;
            let mut undo = Back::new();
            for x in ids {
                #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
                delete_list(engine, &x, now as f64).await.map_err(err)?;
                wrote.push(x.clone());
                undo.push((Target::List(x), one("deletedAt", Value::Null)));
            }
            if let Some(f) = before {
                let name = name_of(&f);
                back = Some((undo, Toast::ListTrashed { name, inside }));
            }
        }
        Event::Duplicate { id, name, .. } => {
            let (order, today) = copy.unwrap_or_else(|| Err("no place for the copy".into()))?;
            let mut values = Obj::new();
            values.insert("name".into(), Value::String(name));
            values.insert("order".into(), Value::String(order));
            let (copy, summary) = duplicate_list(engine, &id, &values, &today)
                .await
                .map_err(err)?;
            *made.list = Some(copy.clone());
            // (its sections and tasks too: the screens read them again)
            wrote.extend(space_ids(engine, &copy).await?);
            // (and the view type the original's pick gave it, 6zRmgfRH)
            let key = engine.id_key().await.map_err(err)?;
            let layout =
                record_ids::list_layout(key.as_slice(), &copy).map_err(|e| e.to_string())?;
            if engine
                .personal_record(&layout)
                .await
                .map_err(err)?
                .is_some()
            {
                wrote.push(layout);
            }
            let n = |k: &str| summary.get(k).and_then(Value::as_u64).unwrap_or(0);
            let left = [
                ("done", Left::Done),
                ("comments", Left::Comments),
                ("files", Left::Files),
                ("assigned", Left::Assignees),
            ]
            .into_iter()
            .filter(|(k, _)| n(k) > 0)
            .map(|(_, l)| l)
            .collect();
            back = Some((
                vec![(Target::Copy(copy), Obj::new())],
                Toast::ListDuplicated {
                    of: id,
                    count: n("copied"),
                    left,
                },
            ));
        }
        Event::SaveTemplate {
            now,
            id,
            name,
            layout,
            view,
        } => {
            let (order, today) = copy.unwrap_or_else(|| Err("no place for the template".into()))?;
            let saved = templates::Saved {
                name: name.clone(),
                order,
                today,
                layout,
                view,
            };
            let made = templates::save(engine, &id, saved).await?;
            wrote.push(made.clone());
            back = Some((
                vec![(
                    Target::Template(made),
                    one("deletedAt", Value::String(iso(now)?)),
                )],
                Toast::TemplateSaved { name },
            ));
        }
        Event::RenameTemplate { id, name, .. } => {
            if templates::rename(engine, &id, &name).await? {
                wrote.push(id);
            }
        }
        Event::DeleteTemplate { now, id } => {
            let name = templates::delete(engine, &id, now).await?;
            wrote.push(id.clone());
            back = Some((
                vec![(Target::Template(id), one("deletedAt", Value::Null))],
                Toast::TemplateDeleted { name },
            ));
        }
        Event::CreateArea {
            name,
            icon,
            color,
            personal_name,
            ..
        } => {
            let id = areas::create(engine, (name, icon, color), &personal_name, wrote).await?;
            *made.list = Some(id);
        }
        Event::MoveArea { id, to, .. } => areas::move_area(engine, &id, to, wrote).await?,
        Event::MoveToArea {
            id, area, to, stop, ..
        } => {
            areas::move_to_area(
                Rc::clone(on.engine),
                on.flows,
                on.bridge,
                (&id, area.as_deref(), to, stop),
                wrote,
            )
            .await?;
            if stop {
                // On a failure (offline) it has moved but stays shared: the Done's `unshare`
                // tells the shell, which points to its Share sheet to remove them there.
                on.flows
                    .stop_sharing(Rc::clone(on.engine), on.bridge, &id)
                    .await?;
                wrote.push(id);
            }
        }
        Event::Export { now, id, kind } => {
            let whole = whole.unwrap_or_else(|| Err(format!("No list {id}")))?;
            *made.exported = Some(export(engine, &id, kind, whole, now).await?);
        }
        Event::ExportAll { now } => {
            let whole = whole.unwrap_or_else(|| Err("No export".to_owned()))?;
            *made.exported = Some(export_all(engine, &whole.inbox_name, now).await?);
        }
        Event::Restore { id, .. } => {
            let mut changes = Obj::new();
            changes.insert("deletedAt".into(), Value::Null);
            update_list(engine, &id, changes).await.map_err(err)?;
            wrote.push(id);
        }
        Event::RenameSection { id, name, .. } => {
            // (an emptied name keeps the old one, as the heading's field does)
            let name = name.trim();
            if name.is_empty() || section_name(engine, &id).await?.as_deref() == Some(name) {
                return Ok(None);
            }
            let mut changes = Obj::new();
            changes.insert("name".into(), Value::String(name.to_owned()));
            update_section(engine, &id, changes).await.map_err(err)?;
            wrote.push(id);
        }
        Event::MoveSection { id, up, .. } => {
            let Some(order) = moved_order(engine, &id, up).await? else {
                return Ok(None);
            };
            let mut changes = Obj::new();
            changes.insert("order".into(), Value::String(order));
            update_section(engine, &id, changes).await.map_err(err)?;
            wrote.push(id);
        }
        Event::AddSection {
            list,
            name,
            beside,
            before,
            ..
        } => {
            // (`canAddSection`: not the Inbox, not an area)
            let fields = list_fields(engine, &list)
                .await?
                .ok_or_else(|| format!("No list {list}"))?;
            if own_inbox(engine).await?.is_some_and(|id| id == list)
                || fields.get("kind").and_then(Value::as_str) == Some("area")
            {
                return Ok(None);
            }
            let order = added_order(engine, &list, beside.as_deref(), before).await?;
            let mut values = Obj::new();
            values.insert("name".into(), Value::String(name));
            values.insert("order".into(), Value::String(order));
            let id = create_section(engine, &list, &values, None)
                .await
                .map_err(err)?;
            *made.section = Some(id.clone());
            wrote.push(id);
        }
        Event::DeleteSection { now, id } => {
            #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
            delete_section(engine, &id, now as f64).await.map_err(err)?;
            wrote.push(id.clone());
            back = Some((
                vec![(Target::Section(id), one("deletedAt", Value::Null))],
                Toast::SectionDeleted,
            ));
        }
        Event::SetShopping { now, id, on } => {
            let fields = list_fields(engine, &id)
                .await?
                .ok_or_else(|| format!("No list {id}"))?;
            if is_shopping(&fields) == on {
                return Ok(None);
            }
            #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
            let done = if on {
                turn_on_shopping(engine, &id).await
            } else {
                turn_off_shopping(engine, &id, now as f64).await
            };
            let done = done.map_err(err)?.as_object().cloned();
            let to = if on {
                Target::ShoppingOn(id.clone())
            } else {
                Target::ShoppingOff(id.clone())
            };
            let target = (to, done.unwrap_or_default());
            wrote.push(id);
            let name = fields.get("name").and_then(Value::as_str).unwrap_or("");
            let name = name.to_owned();
            back = Some((vec![target], Toast::Shopping { name, on }));
        }
        Event::BuyAgain { list, title, .. } => {
            wrote.push(buy_again(engine, &list, &title).await.map_err(err)?);
        }
        Event::TakeTour {
            now,
            locale,
            personal_name,
            ..
        } => {
            let Some(Tour::Take(ahead)) = tour else {
                return Err("no tour ahead".into());
            };
            let id = tour::take(
                engine,
                ahead,
                (now, locale, personal_name),
                made.last_filter,
                wrote,
            )
            .await?;
            *made.list = Some(id);
        }
        Event::EndTour { now, id } => {
            let Some(Tour::End(ids, live)) = tour else {
                return Err("no tour ahead".into());
            };
            let undo = tour::end(engine, &id, (ids, live), now, wrote).await?;
            back = Some((undo, Toast::TourEnded { of: id }));
        }
        Event::Notify { id, level, .. } => {
            let level = serde_json::to_value(level).map_err(|e| e.to_string())?;
            set_notify_level(engine, &id, &level).await.map_err(err)?;
            let key = engine.id_key().await.map_err(err)?;
            wrote.push(record_ids::notify(key.as_slice(), &id).map_err(|e| e.to_string())?);
        }
        Event::SetListLayout { id, layout, .. } => {
            set_list_layout(engine, &id, layout).await.map_err(err)?;
            let key = engine.id_key().await.map_err(err)?;
            wrote.push(record_ids::list_layout(key.as_slice(), &id).map_err(|e| e.to_string())?);
        }
        Event::MoveListLayouts { layouts, .. } => {
            let layouts = layouts.into_iter().collect::<Vec<_>>();
            let moved = move_list_layouts(engine, &layouts).await.map_err(err)?;
            let key = engine.id_key().await.map_err(err)?;
            for id in moved {
                wrote
                    .push(record_ids::list_layout(key.as_slice(), &id).map_err(|e| e.to_string())?);
            }
        }
        // Handled by `update`.
        Event::Undo { .. } => {}
    }
    Ok(back)
}

/// Changes of one field.
fn one(key: &str, value: Value) -> Obj {
    let mut c = Obj::new();
    c.insert(key.into(), value);
    c
}

/// Whether a list's fields are an area's (`kind: 'area'`).
fn is_area(fields: &Obj) -> bool {
    fields.get("kind").and_then(Value::as_str) == Some("area")
}

/// A list's name as the toast says it.
fn name_of(fields: &Obj) -> String {
    fields
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

/// A list's fields as stored, none for one that isn't there (or isn't a list).
async fn list_fields(engine: &Engine, id: &str) -> Result<Option<Obj>, String> {
    fields_of(engine, id, "list").await
}

/// The stored fields of the record `id` of type `kind`; `None` when it isn't there.
async fn fields_of(engine: &Engine, id: &str, kind: &str) -> Result<Option<Obj>, String> {
    let record = engine.storage.get(id).await.map_err(|e| e.to_string())?;
    Ok(record.and_then(|r| {
        r.payload
            .filter(|p| p.get("type").and_then(Value::as_str) == Some(kind))
            .and_then(|p| p.get("fields").and_then(Value::as_object).cloned())
    }))
}

/// Section `id`'s stored name; `None` when it has none or isn't there (the write says why).
async fn section_name(engine: &Engine, id: &str) -> Result<Option<String>, String> {
    let r = engine.storage.get(id).await.map_err(|e| e.to_string())?;
    Ok(r.and_then(|r| {
        let f = r.payload.as_ref()?.get("fields")?.as_object()?;
        f.get("name")?.as_str().map(str::to_owned)
    }))
}

/// Section `id`'s order one place `up` or down among its list's live sections (`moveSection`:
/// between the two past its neighbour that way); `None` when it's first (up) or last (down).
///
/// # Errors
/// `No section …` when there's none; storage's.
async fn moved_order(engine: &Engine, id: &str, up: bool) -> Result<Option<String>, String> {
    let storage = |e: ensydo_kernel::sync::storage::StorageError| e.to_string();
    let fields = |r: &ensydo_kernel::sync::storage::LocalRecord| {
        let p = r.payload.as_ref()?;
        (p.get("type")?.as_str()? == "section").then_some(())?;
        p.get("fields")?.as_object().cloned()
    };
    let list = engine
        .storage
        .get(id)
        .await
        .map_err(storage)?
        .filter(|r| fields(r).is_some())
        .map(|r| r.space_id)
        .ok_or_else(|| format!("No section {id}"))?;
    let mut all = live_sections(engine, &list).await?;
    // A shopping list shows no empty groups: it goes past the next one that shows.
    let hidden = empty_groups(engine, &list).await?;
    all.retain(|(_, s)| s == id || !hidden.contains(s));
    let Some(i) = all.iter().position(|(_, s)| s == id) else {
        return Ok(None);
    };
    // (`before?.order ?? null`)
    let at = |j: Option<usize>| j.and_then(|j| all.get(j)).and_then(|(o, _)| o.as_deref());
    let (before, after) = if up {
        if i == 0 {
            return Ok(None);
        }
        (at(i.checked_sub(2)), at(Some(i - 1)))
    } else {
        if i + 1 == all.len() {
            return Ok(None);
        }
        (at(Some(i + 1)), at(Some(i + 2)))
    };
    order_between(before, after)
        .map(Some)
        .map_err(|e| e.to_string())
}

/// The groups of a shopping list with nothing open in them, which its screen leaves out; none for
/// another list.
///
/// # Errors
/// Storage's.
async fn empty_groups(engine: &Engine, list: &str) -> Result<BTreeSet<String>, String> {
    let shopping = list_fields(engine, list).await?;
    if !shopping.is_some_and(|f| is_shopping(&f)) {
        return Ok(BTreeSet::new());
    }
    let records = engine.storage.by_space(list).await;
    let records = records.map_err(|e| e.to_string())?;
    let mut groups = BTreeSet::new();
    let mut used = BTreeSet::new();
    for r in &records {
        let Some(p) = r.payload.as_ref() else {
            continue;
        };
        let Some(f) = p.get("fields").and_then(Value::as_object) else {
            continue;
        };
        match p.get("type").and_then(Value::as_str) {
            Some("section") if truthy(f.get("group")) => {
                groups.insert(r.id.clone());
            }
            Some("item") if !truthy(f.get("completedAt")) && !truthy(f.get("deletedAt")) => {
                used.extend(f.get("section").and_then(Value::as_str).map(str::to_owned));
            }
            _ => {}
        }
    }
    Ok(groups.difference(&used).cloned().collect())
}

/// A new section's order in `list` (`addSection`): between `beside` and its neighbour that way
/// (`before`: the one before it), or after the last when there's no `beside` among its live
/// sections.
///
/// # Errors
/// Storage's.
async fn added_order(
    engine: &Engine,
    list: &str,
    beside: Option<&str>,
    before: bool,
) -> Result<String, String> {
    let all = live_sections(engine, list).await?;
    let at = |j: Option<usize>| j.and_then(|j| all.get(j)).and_then(|(o, _)| o.as_deref());
    let i = beside.and_then(|b| all.iter().position(|(_, s)| s == b));
    // (`[all.at(-1), undefined]`, `[all[i - 1], all[i]]` or `[all[i], all[i + 1]]`)
    let (a, b) = match i {
        None => (at(all.len().checked_sub(1)), None),
        Some(i) if before => (at(i.checked_sub(1)), at(Some(i))),
        Some(i) => (at(Some(i)), at(Some(i + 1))),
    };
    order_between(a, b).map_err(|e| e.to_string())
}

/// `list`'s live sections as the view sorts them (`by_order`: by order, a missing one last, then
/// id): their orders and ids.
///
/// # Errors
/// Storage's.
async fn live_sections(
    engine: &Engine,
    list: &str,
) -> Result<Vec<(Option<String>, String)>, String> {
    let records = engine
        .storage
        .by_space(list)
        .await
        .map_err(|e| e.to_string())?;
    let mut all: Vec<(Option<String>, String)> = records
        .iter()
        .filter_map(|r| {
            let p = r.payload.as_ref()?;
            (p.get("type")?.as_str()? == "section").then_some(())?;
            let f = p.get("fields")?.as_object()?;
            (!truthy(f.get("deletedAt"))).then_some(())?;
            let order = f.get("order").and_then(Value::as_str).map(str::to_owned);
            Some((order, r.id.clone()))
        })
        .collect();
    all.sort_by(|a, b| cmp_text(a.0.as_deref(), b.0.as_deref()).then_with(|| a.1.cmp(&b.1)));
    Ok(all)
}

/// The ids of the records in list `id`'s space (a new list's: itself, its sections and tasks).
///
/// # Errors
/// Storage's.
async fn space_ids(engine: &Engine, id: &str) -> Result<Vec<String>, String> {
    let records = engine
        .storage
        .by_space(id)
        .await
        .map_err(|e| e.to_string())?;
    Ok(records.into_iter().map(|r| r.id).collect())
}

/// `new Date(now).toISOString()`.
fn iso(now: i64) -> Result<String, String> {
    #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
    ensydo_kernel::repo::iso_string(now as f64).map_err(|e| e.to_string())
}

/// What a New list from a template is made of: the template's name, its content, and the day
/// its dates move to; or why it can't be.
type FromTemplate = Result<(String, Obj, String), String>;

/// What `update` looked up before the engine task: the list to copy and the template to start from.
type Prepared = (
    Option<Result<(String, String), String>>,
    Option<FromTemplate>,
    Option<Tour>,
);

/// What the tour's events take from the screens.
enum Tour {
    /// [`Event::TakeTour`]: the day, the user, where it goes.
    Take(tour::Ahead),
    /// [`Event::EndTour`]: the lists it trashes and the saved filters there are.
    End(Vec<String>, BTreeSet<String>),
}

/// Template `id`'s name and content (`view.templates.find((t) => t.id === template)`).
///
/// # Errors
/// `No template …` when the view has none (or it has no content).
fn template_content(
    view: &ensydo_kernel::view::ViewData,
    id: &str,
) -> Result<(String, Obj), String> {
    view.templates
        .iter()
        .find(|t| t.get("id").and_then(Value::as_str) == Some(id))
        .and_then(|t| {
            let content = t.get("content")?.as_object()?.clone();
            let name = t.get("name").and_then(Value::as_str).unwrap_or_default();
            Some((name.to_owned(), content))
        })
        .ok_or_else(|| format!("No template {id}"))
}

/// A copy of list `id`'s order (`duplicateList`): between it and the next of the view's lists
/// with its parent (none: at their end); the Inbox's copy goes after the last of them.
///
/// # Errors
/// `No list …` when the view has none.
fn copy_order(view: &ensydo_kernel::view::ViewData, id: &str) -> Result<String, String> {
    let fields = |id: &str| view.all_lists.get(id).map(|l| &l.fields);
    let Some(own) = fields(id) else {
        return Err(format!("No list {id}"));
    };
    let parent = |f: &Obj| f.get("parent").and_then(Value::as_str).map(str::to_owned);
    let order = |f: &Obj| f.get("order").and_then(Value::as_str).map(str::to_owned);
    let siblings: Vec<String> = view
        .lists
        .iter()
        .filter_map(|id| fields(id))
        .filter(|f| !truthy(f.get("inbox")) && parent(f) == parent(own))
        .filter_map(order)
        .collect();
    let (before, after) = if truthy(own.get("inbox")) {
        (siblings.last().cloned(), None)
    } else {
        let at = order(own);
        // (`x.order > l.order`: none past a list without an order)
        let next = at
            .as_ref()
            .and_then(|a| siblings.iter().find(|o| o.as_str() > a.as_str()).cloned());
        (at, next)
    };
    order_between(before.as_deref(), after.as_deref()).map_err(|e| e.to_string())
}

/// The user's Inbox, as the view picks it.
pub(crate) async fn own_inbox(engine: &Engine) -> Result<Option<String>, String> {
    let records = engine
        .storage
        .list_records()
        .await
        .map_err(|e| e.to_string())?;
    let lists: Vec<Record> = records
        .into_iter()
        .map(|r| Record {
            id: r.id,
            space_id: r.space_id,
            payload: r.payload,
        })
        .collect();
    let owners = engine.list_owners().await.map_err(|e| e.to_string())?;
    Ok(inbox_id_of(&lists, &owners))
}

/// The order of the last of the user's lists that aren't the Inbox (`view.lists.filter((l) =>
/// !l.inbox).at(-1)?.order`): the view's lists are the live ones, archived ones apart.
pub(crate) async fn last_order(engine: &Engine) -> Result<Option<String>, String> {
    let records = engine
        .storage
        .list_records()
        .await
        .map_err(|e| e.to_string())?;
    Ok(records
        .iter()
        .filter_map(|r| {
            let p = r.payload.as_ref()?;
            if p.get("type")?.as_str()? != "list" {
                return None;
            }
            let f = p.get("fields")?.as_object()?;
            let live = !truthy(f.get("inbox"))
                && !truthy(f.get("deletedAt"))
                && !truthy(f.get("archivedAt"));
            live.then(|| f.get("order")?.as_str().map(str::to_owned))?
        })
        .max())
}
