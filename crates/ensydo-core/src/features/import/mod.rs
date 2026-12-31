//! Settings › Import (fYlVvK8D): pasted text or Markdown into a list (`PastedImport.svelte` over
//! `pasted.ts` and `import.ts` `importPasted`), and a Todoist account read with an API token
//! (`TodoistImport.svelte` over `todoist.ts` and `todoist-import.ts` `importTodoist`), and a file
//! another app wrote ([`file`]: `FileImport.svelte` over `ticktick.ts`, `google-tasks.ts`, `vtodo.ts`
//! and `import.ts` `importTickTick`). The web does them in TS; the native apps through these events (DR-2), the
//! same steps through the kernel's writes: `create_area`, `create_list`, `update_list`,
//! `set_placement`, `create_section`, `create_item` and `create_comment`.
//!
//! The shell reads first ([`pasted_preview`], [`todoist_preview`], [`file::file_preview`]: what was found, the lists it
//! may go into, the names that clash), then sends an [`Event`]. The parse is the core's
//! ([`pasted`], [`todoist`]); fetching Todoist's account is the shell's (the core does no IO), and
//! the token never reaches the core. An import runs on the engine after the edits before it,
//! tells [`SyncOp::ImportProgress`] after each task a Todoist or file import makes (the web's
//! `importProgress`), and ends in one [`SyncOp::Done`] for [`Call::Import`] with what it made;
//! the screens then read every record again.
//!
//! Google Keep's notes (qBqE1nsP, `KeepImport.svelte`) are read and written by the kernel, which the
//! web calls too: [`ensydo_kernel::keep`] and [`ensydo_kernel::repo::keep`]. The shell unpacks the
//! Takeout, asks [`crate::Core::import_keep`] what's in it and sends [`Event::Keep`]; it ends in a
//! [`Call::Keep`], whose pictures the shell then attaches.

pub mod emoji;
pub mod file;
pub mod google;
pub mod ics;
pub mod pasted;
pub mod ticktick;
pub mod todoist;

use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;

use ensydo_kernel::dates::days_from_civil;
use ensydo_kernel::ids::new_id;
pub use ensydo_kernel::keep::KeepInput;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::order::{order_between, orders_between};
use ensydo_kernel::quickadd::{self, Due};
use ensydo_kernel::repo::comments::{CommentValues, create_comment};
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::repo::items::{create_item, new_checklist};
use ensydo_kernel::repo::keep::{KeepMade, import_keep};
use ensydo_kernel::repo::lists::{create_list, create_section, update_list};
use ensydo_kernel::repo::settings::{default_reminder, with_default_reminder};
use ensydo_kernel::sharing::set_placement;
use ensydo_kernel::sync::shell::{Shell as _, ShellRandom};
use ensydo_kernel::view::ViewData;
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use self::emoji::{key_of, split_emoji};
use self::pasted::{js_trim, parse_pasted};
use self::todoist::{TodoistList, parse_todoist};
use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::sync::host::Bridge;
use crate::features::sync::{self, Call, Engine};
use crate::screens::quick_add::targets;
use crate::screens::{Cx, Screens};

/// A task to import (`import.ts` `ImportTask`, over `ticktick.ts` `TickTickTask`): a file's
/// ([`file`]), pasted text's or Todoist's. Only the file importers make notes, cancelled, pinned
/// or checklist tasks; the others keep the defaults.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ImportTask {
    /// Its key in the source: its parent's names it.
    pub key: String,
    /// Its parent's key; none at the top.
    pub parent_key: Option<String>,
    /// The title.
    pub title: String,
    /// The notes.
    pub body: String,
    /// When it was completed (ISO); none while open.
    pub completed_at: Option<String>,
    /// The start date.
    pub start: Option<Due>,
    /// Reminders, minutes before the start.
    pub reminders: Vec<i64>,
    /// The repeat, as stored.
    pub repeat: Option<Value>,
    /// 0–3.
    pub priority: u8,
    /// Tags.
    pub tags: Vec<String>,
    /// Its section's name.
    pub section: Option<String>,
    /// Its place in the source.
    pub order: usize,
    /// The deadline.
    pub deadline: Option<Due>,
    /// Reminders, minutes before the deadline (an iCalendar file's).
    pub deadline_reminders: Vec<i64>,
    /// Today's "This Evening" part.
    pub evening: bool,
    /// A task or a note (TickTick's notes: no date, priority or completion).
    pub kind: TaskKind,
    /// Closed, not done (TickTick's Won't Do); it has a `completed_at` too.
    pub cancelled: bool,
    /// Its checklist's lines, if it's a checklist.
    pub checklist: Option<Vec<ChecklistLine>>,
    /// When it was pinned (ISO), if it is.
    pub pinned_at: Option<String>,
}

/// A task's kind (`TickTickTask` `kind`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TaskKind {
    /// A task.
    #[default]
    Task,
    /// A note.
    Note,
}

/// A checklist line to import (`TickTickTask` `checklist`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChecklistLine {
    /// Its text.
    pub text: String,
    /// Ticked.
    pub done: bool,
}

/// A list to import, with its sections and tasks (`import.ts` `ImportList`, `ticktick.ts`
/// `TickTickList`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ImportList {
    /// Its name.
    pub name: String,
    /// Its folder in the source: an area here (a file's; none for pasted text and Todoist).
    pub folder: Option<String>,
    /// Archived in the source: goes to the archive here.
    pub archived: bool,
    /// Its sections' names, in order.
    pub sections: Vec<String>,
    /// Its tasks.
    pub tasks: Vec<ImportTask>,
}

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// Pasted text's Import (`PastedImport.svelte` `run`): what `text` reads as at `now`
    /// ([`pasted::parse_pasted`]) goes into list `target`, or into a new list named `name` after
    /// the others. Tasks with a time get the automatic reminder, as quick add gives it.
    Pasted {
        /// The time (ms): the dates typed are read from it.
        now: i64,
        /// What was pasted.
        text: String,
        /// The list it goes into; none: a new one.
        #[serde(default)]
        target: Option<String>,
        /// The new list's name (as the shell has it: typed, the text's title, or its default).
        #[serde(default)]
        name: String,
    },
    /// Todoist's Import (`TodoistImport.svelte` `run`): the account the shell read
    /// ([`todoist::parse_todoist`]) becomes lists, the Inbox's tasks go into the Inbox here, and
    /// a top-level project whose name (lower case, without its emoji: [`Clash::key`]) is in
    /// `merge` fills the list here with that name.
    Todoist {
        /// The time (ms).
        now: i64,
        /// Todoist's sync answer, with the completed tasks as `completed`.
        data: Value,
        /// The clashing names to add to the list here (else a second list with that name).
        #[serde(default)]
        merge: Vec<String>,
    },
    /// A file's Import (`FileImport.svelte` `run`): `files`, of `source`, are read again
    /// ([`file::parse_files`]: a file that isn't one is left out); their lists as `choices` says
    /// (by index, as the preview listed them: [`file::chosen`]) become lists, their folders areas
    /// ([`file::import_file`]); a clash whose key ([`file::FileClash::key`]) is in `merge` adds to
    /// the area or list here with that name. When no file reads, it ends in the Done's error
    /// (the first file's [`file::FileError`] name; `noTasks` for no file), having written
    /// nothing.
    File {
        /// The time (ms).
        now: i64,
        /// Which app wrote them.
        source: file::Source,
        /// The files, as the preview had them.
        files: Vec<file::InputFile>,
        /// Per list of the files: Keep, Omit or Archive (missing: as the preview started it).
        #[serde(default)]
        choices: Vec<file::ListChoice>,
        /// The clashing names to add to the one here (else a second one with that name).
        #[serde(default)]
        merge: Vec<String>,
        /// "Personal" in the user's language (`m.area_personal()`): the area made first when a
        /// folder makes one and the user has no area of their own yet.
        personal_name: String,
    },
    /// Google Keep's Import (`KeepImport.svelte`): the notes in what the shell read go into a
    /// list of their own, those already here stay out
    /// ([`ensydo_kernel::repo::keep::import_keep`]). Ends in [`Call::Keep`].
    Keep {
        /// The time (ms).
        now: i64,
        /// What the shell read.
        input: KeepInput,
    },
}

/// A list a pasted import can go into.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Target {
    /// Its id.
    pub id: String,
    /// Its name.
    pub name: String,
}

/// A task's date in the preview: the day, as many days from today, and its time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewDate {
    /// "2026-10-12".
    pub date: String,
    /// Days from today (negative: past).
    pub days: i64,
    /// In this year.
    pub this_year: bool,
    /// "15:00".
    pub time: Option<String>,
}

/// One task of the preview.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewRow {
    /// The title.
    pub title: String,
    /// How deep a subtask it is (0 at the top).
    pub depth: usize,
    /// Its section's name, on the first task of each section.
    pub section: Option<String>,
    /// Done.
    pub done: bool,
    /// The start.
    pub start: Option<PreviewDate>,
    /// Tags.
    pub tags: Vec<String>,
    /// 0–3.
    pub priority: u8,
}

/// What pasted text reads as (`PastedImport.svelte`'s `parsed`, `rows` and `options`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PastedPreview {
    /// The list name the text suggests (its title heading).
    pub title: Option<String>,
    /// The tasks found.
    pub count: usize,
    /// The sections found.
    pub sections: usize,
    /// The tasks.
    pub rows: Vec<PreviewRow>,
    /// The lists it can go into (not areas, not routines').
    pub lists: Vec<Target>,
}

/// What the shell sends to read pasted text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PastedInput {
    /// What was pasted.
    pub text: String,
    /// The time (ms).
    pub now: i64,
}

/// What the shell sends to read a Todoist account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TodoistInput {
    /// Todoist's sync answer, with the completed tasks as `completed`.
    pub data: Value,
    /// The time (ms).
    pub now: i64,
}

/// A top-level Todoist project whose name a list here has (`import.ts` `Conflict`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Clash {
    /// Lower case, without the emoji: what [`Event::Todoist`]'s `merge` names.
    pub key: String,
    /// The project's name.
    pub name: String,
}

/// What a Todoist account holds (`TodoistImport.svelte`'s `lists`, `taskCount` and `clashes`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TodoistPreview {
    /// Its projects.
    pub lists: usize,
    /// Its tasks.
    pub tasks: usize,
    /// The names that clash.
    pub clashes: Vec<Clash>,
}

#[expect(clippy::cast_precision_loss, reason = "ms since 1970 fit an f64")]
fn ms(now: i64) -> f64 {
    now as f64
}

/// Days from `today` to `date` (both "YYYY-MM-DD").
fn days_between(today: &str, date: &str) -> i64 {
    let days = |d: &str| {
        let p: Vec<i64> = d.split('-').filter_map(|x| x.parse().ok()).collect();
        match p.as_slice() {
            [y, m, d] => days_from_civil(*y, *m, *d),
            _ => 0,
        }
    };
    days(date) - days(today)
}

/// The preview of pasted text (`parsePasted` and the rows `PastedImport.svelte` shows).
#[must_use]
pub fn pasted_preview(view: &ViewData, cx: &Cx, input: &PastedInput) -> PastedPreview {
    let zone = quickadd::Zone::new(cx.tz.clone());
    let p = parse_pasted(&input.text, ms(input.now), &zone, &cx.reading());
    let mut depth: BTreeMap<&str, usize> = BTreeMap::new();
    let mut rows = Vec::new();
    let mut last_section: Option<&str> = None;
    for t in &p.list.tasks {
        let d = t
            .parent_key
            .as_deref()
            .map_or(0, |k| depth.get(k).copied().unwrap_or(0) + 1);
        depth.insert(&t.key, d);
        let section = t
            .section
            .as_deref()
            .filter(|s| last_section != Some(*s))
            .map(str::to_owned);
        last_section = t.section.as_deref();
        rows.push(PreviewRow {
            title: t.title.clone(),
            depth: d,
            section,
            done: t.completed_at.is_some(),
            start: t.start.as_ref().map(|s| PreviewDate {
                date: s.date.clone(),
                days: days_between(&cx.today, &s.date),
                this_year: s.date.get(..4) == cx.today.get(..4),
                time: s.time.clone(),
            }),
            tags: t.tags.clone(),
            priority: t.priority,
        });
    }
    PastedPreview {
        title: p.title,
        count: p.list.tasks.len(),
        sections: p.list.sections.len(),
        rows,
        lists: targets(view)
            .into_iter()
            .map(|l| Target {
                id: l.id,
                name: l.name,
            })
            .collect(),
    }
}

/// A live list's stored fields, by id.
fn fields<'a>(view: &'a ViewData, id: &str) -> Option<&'a Obj> {
    view.all_lists.get(id).map(|l| &l.fields)
}

fn str_of<'a>(f: &'a Obj, key: &str) -> &'a str {
    f.get(key).and_then(Value::as_str).unwrap_or("")
}

fn is_area(f: &Obj) -> bool {
    str_of(f, "kind") == "area"
}

fn for_routine(f: &Obj) -> bool {
    f.get("forRoutine").and_then(Value::as_bool) == Some(true)
}

/// `todoistConflicts`: top-level projects whose name a list here has (`namesHere`: not areas, not
/// routines'); Todoist's Inbox goes into the Inbox here, so it never clashes.
fn clashes(lists: &[TodoistList], view: &ViewData) -> Vec<Clash> {
    let here: BTreeSet<String> = view
        .lists
        .iter()
        .filter_map(|id| fields(view, id))
        .filter(|f| !is_area(f) && !for_routine(f))
        .map(|f| key_of(str_of(f, "name")))
        .collect();
    let mut out: Vec<Clash> = Vec::new();
    for l in lists.iter().filter(|l| l.parent_key.is_none() && !l.inbox) {
        let key = key_of(&l.list.name);
        if here.contains(&key) && !out.iter().any(|c| c.key == key) {
            out.push(Clash {
                key,
                name: l.list.name.clone(),
            });
        }
    }
    out
}

/// What a Todoist account holds, and its names that clash with lists here.
#[must_use]
pub fn todoist_preview(view: &ViewData, cx: &Cx, input: &TodoistInput) -> TodoistPreview {
    let lists = parse_todoist(&input.data, ms(input.now), &cx.tz);
    TodoistPreview {
        lists: lists.len(),
        tasks: lists.iter().map(|l| l.list.tasks.len()).sum(),
        clashes: clashes(&lists, view),
    }
}

/// A list here an import adds to, as it was when the import began: its sections (by name, lower
/// case) and where its sections and tasks end.
#[derive(Debug, Clone, Default)]
struct There {
    id: String,
    sections: BTreeMap<String, String>,
    last_section: Option<String>,
    last_task: Option<String>,
}

/// How section names are matched (sections have no icon: the emoji is part of the name).
fn section_key(name: &str) -> String {
    js_trim(name).to_lowercase()
}

fn there(view: &ViewData, id: &str) -> Option<There> {
    let list = view.all_lists.get(id)?;
    let mut out = There {
        id: id.to_owned(),
        ..There::default()
    };
    for s in list
        .fields
        .get("sections")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        if let (Some(sid), Some(name)) = (
            s.get("id").and_then(Value::as_str),
            s.get("name").and_then(Value::as_str),
        ) {
            out.sections
                .entry(section_key(name))
                .or_insert_with(|| sid.to_owned());
        }
        if let Some(order) = s.get("order").and_then(Value::as_str) {
            out.last_section = Some(order.to_owned());
        }
    }
    out.last_task = list
        .open
        .iter()
        .chain(&list.done)
        .filter_map(|t| view.tasks.get(t)?.get("order")?.as_str())
        .max()
        .map(str::to_owned);
    Some(out)
}

/// The last live list's order: new lists go after it.
fn last_order(view: &ViewData) -> Option<String> {
    view.lists
        .last()
        .and_then(|id| fields(view, id))
        .and_then(|f| f.get("order")?.as_str().map(str::to_owned))
}

/// What a Todoist import starts from: each list's list here (the Inbox, or a clash to merge).
struct TodoistPlan {
    lists: Vec<(TodoistList, Option<There>)>,
    last_order: Option<String>,
}

fn todoist_plan(view: &ViewData, lists: Vec<TodoistList>, merge: &[String]) -> TodoistPlan {
    // Not areas: an area and a list may have the same name (conflicts); nor lists made for a
    // routine, which aren't lists to the user; nor the Inbox.
    let mut by_name: BTreeMap<String, String> = BTreeMap::new();
    for id in &view.lists {
        if let Some(f) = fields(view, id)
            && f.get("inbox").and_then(Value::as_bool) != Some(true)
            && !is_area(f)
            && !for_routine(f)
        {
            by_name.insert(key_of(str_of(f, "name")), id.clone());
        }
    }
    let lists = lists
        .into_iter()
        .map(|l| {
            let here = if l.inbox {
                view.inbox.as_deref()
            } else if l.parent_key.is_none() && merge.contains(&key_of(&l.list.name)) {
                by_name.get(&key_of(&l.list.name)).map(String::as_str)
            } else {
                None
            };
            let here = here.and_then(|id| there(view, id));
            (l, here)
        })
        .collect();
    TodoistPlan {
        lists,
        last_order: last_order(view),
    }
}

/// Handles an [`Event`]: reads what it needs from the screens' view, then imports on the engine.
pub fn update(screens: &Screens, host: &mut sync::Host, event: Event, fx: &mut Effects<'_>) {
    let bridge = host.bridge();
    match event {
        Event::Pasted {
            now,
            text,
            target,
            name,
        } => {
            let cx = screens.cx_at(now).into_owned();
            let view = screens.view();
            let zone = quickadd::Zone::new(cx.tz.clone());
            let mut list = parse_pasted(&text, ms(now), &zone, &cx.reading()).list;
            list.name = name;
            let here = target.as_deref().map(|t| there(view, t));
            let last = last_order(view);
            run_import(host, now, fx, move |engine| async move {
                let mut made = Made::default();
                let result = match (engine, here) {
                    (None, _) => Err("the engine isn't open".to_owned()),
                    (_, Some(None)) => Err("list not found".to_owned()),
                    (Some(engine), here) => {
                        import_pasted(&engine, &list, here.flatten(), last, &mut made).await
                    }
                };
                ended(made, result)
            });
        }
        Event::Todoist { now, data, merge } => {
            let cx = screens.cx_at(now).into_owned();
            let lists = parse_todoist(&data, ms(now), &cx.tz);
            let plan = todoist_plan(screens.view(), lists, &merge);
            let total: usize = plan.lists.iter().map(|(l, _)| l.list.tasks.len()).sum();
            run_import(host, now, fx, move |engine| async move {
                let mut made = Made::default();
                let result = match engine {
                    None => Err("the engine isn't open".to_owned()),
                    Some(engine) => {
                        import_todoist(&engine, plan, now, &bridge, total, &mut made).await
                    }
                };
                ended(made, result)
            });
        }
        Event::File {
            now,
            source,
            files,
            choices,
            merge,
            personal_name,
        } => {
            let cx = screens.cx_at(now).into_owned();
            let (lists, errors) = file::parse_files(source, &files, now, &cx.tz);
            let plan = if lists.is_empty() {
                Err(errors.first().map_or(file::FileError::NoTasks, |p| p.error))
            } else {
                let lists = file::chosen(lists, &choices);
                Ok(file::file_plan(
                    screens.view(),
                    lists,
                    &merge,
                    personal_name,
                ))
            };
            run_import(host, now, fx, move |engine| async move {
                let mut made = Made::default();
                let result = match (engine, plan) {
                    (_, Err(e)) => Err(e.to_string()),
                    (None, _) => Err("the engine isn't open".to_owned()),
                    (Some(engine), Ok(plan)) => {
                        file::import_file(&engine, plan, now, &bridge, &mut made).await
                    }
                };
                ended(made, result)
            });
        }
        Event::Keep { now, input } => run_import(host, now, fx, move |engine| async move {
            let result = match engine {
                None => Err("the engine isn't open".to_owned()),
                Some(engine) => import_keep(engine.as_ref(), &input, ms(now), |count, total| {
                    bridge.tell(Effect::Sync(SyncOp::ImportProgress { count, total }));
                })
                .await
                .map_err(|e| e.to_string()),
            };
            let (made, error) = match result {
                Ok(made) => (made, None),
                Err(e) => (KeepMade::default(), Some(e)),
            };
            vec![
                Effect::Sync(SyncOp::Done {
                    call: Call::Keep(made),
                    error,
                }),
                Effect::Sync(SyncOp::PushSoon),
            ]
        }),
    }
}

/// Runs an import (every source's) on the engine beside the edits, not in their queue
/// ([`sync::Host::run_edit`]): a date or checklist changed while a large import runs is stored at
/// once, not held in memory until the import ends. An import only adds records, so no edit
/// starts from what it writes. `import` ends in [`ended`].
pub(crate) fn run_import<F, Fut>(host: &mut sync::Host, now: i64, fx: &mut Effects<'_>, import: F)
where
    F: FnOnce(Option<Rc<Engine>>) -> Fut + 'static,
    Fut: Future<Output = Vec<Effect>> + 'static,
{
    host.run_task(now, fx, import);
}

/// What an import made so far: lists and tasks.
#[derive(Debug, Default, Clone, Copy)]
pub(crate) struct Made {
    /// New lists.
    pub lists: usize,
    /// Tasks.
    pub tasks: usize,
}

/// An import's end: what it made (on an error too: what was made stays, so trying again would
/// make it twice) and why it stopped, then a push.
pub(crate) fn ended(made: Made, result: Result<(), String>) -> Vec<Effect> {
    let mut out = vec![Effect::Sync(SyncOp::Done {
        call: Call::Import {
            lists: made.lists,
            tasks: made.tasks,
        },
        error: result.err(),
    })];
    out.push(Effect::Sync(SyncOp::PushSoon));
    out
}

/// A new list after `last` (its name's leading emoji its icon); its id.
async fn new_list(
    engine: &Engine,
    full: &str,
    last: &mut Option<String>,
) -> Result<String, String> {
    let order = order_between(last.as_deref(), None).map_err(|e| e.to_string())?;
    let (name, icon) = split_emoji(full);
    let mut values = Obj::new();
    values.insert("name".into(), json!(name));
    values.insert("order".into(), json!(order));
    let id = create_list(engine, &values, None)
        .await
        .map_err(|e| e.to_string())?;
    *last = Some(order);
    if let Some(icon) = icon {
        let mut changes = Obj::new();
        changes.insert("icon".into(), json!(icon));
        update_list(engine, &id, changes)
            .await
            .map_err(|e| e.to_string())?;
    }
    Ok(id)
}

/// `importPasted`: into the list here, or a new one; what it made goes into `made`.
async fn import_pasted(
    engine: &Rc<Engine>,
    list: &ImportList,
    here: Option<There>,
    mut last: Option<String>,
    made: &mut Made,
) -> Result<(), String> {
    let reminder = default_reminder(engine.as_ref())
        .await
        .map_err(|e| e.to_string())?;
    let id = match &here {
        Some(t) => t.id.clone(),
        None => {
            let id = new_list(engine, &list.name, &mut last).await?;
            made.lists += 1;
            id
        }
    };
    fill(
        engine,
        &id,
        here.as_ref(),
        list,
        &reminder,
        &mut BTreeMap::new(),
        &mut || {},
        &mut made.tasks,
    )
    .await
}

/// `importTodoist`: a list per project (nested in its parent's), Todoist's Inbox into the Inbox
/// here, a chosen clash into its list here, with sections, tasks, subtasks and comments by the
/// user; what it made goes into `made`. Tells the shell each task made of `total`.
async fn import_todoist(
    engine: &Rc<Engine>,
    plan: TodoistPlan,
    now: i64,
    bridge: &Rc<Bridge>,
    total: usize,
    made: &mut Made,
) -> Result<(), String> {
    let me = engine.personal_space().to_owned();
    let now_iso = iso_string(ms(now)).map_err(|e| e.to_string())?;
    let mut last = plan.last_order;
    let mut list_ids: BTreeMap<String, String> = BTreeMap::new();
    let mut task_ids: BTreeMap<String, String> = BTreeMap::new();
    let mut count = 0;
    let mut told = || {
        count += 1;
        bridge.tell(Effect::Sync(SyncOp::ImportProgress { count, total }));
    };
    for (l, here) in plan.lists {
        let id = match &here {
            Some(t) => t.id.clone(),
            None => {
                let id = new_list(engine, &l.list.name, &mut last).await?;
                made.lists += 1;
                if let Some(parent) = l.parent_key.as_ref().and_then(|p| list_ids.get(p)) {
                    set_placement(engine.as_ref(), &id, Some(parent))
                        .await
                        .map_err(|e| e.to_string())?;
                }
                let description = js_trim(&l.description);
                let mut changes = Obj::new();
                if !description.is_empty() {
                    let clipped: Vec<u16> = description.encode_utf16().take(20_000).collect();
                    changes.insert(
                        "description".into(),
                        json!(String::from_utf16_lossy(&clipped)),
                    );
                }
                if l.board {
                    changes.insert("layout".into(), json!("board"));
                }
                if !changes.is_empty() {
                    update_list(engine, &id, changes)
                        .await
                        .map_err(|e| e.to_string())?;
                }
                id
            }
        };
        list_ids.insert(l.key.clone(), id.clone());
        fill(
            engine,
            &id,
            here.as_ref(),
            &l.list,
            &Value::Null,
            &mut task_ids,
            &mut told,
            &mut made.tasks,
        )
        .await?;
        for c in &l.comments {
            if let Some(item) = task_ids.get(&c.task_key) {
                let values = CommentValues {
                    body: Some(json!(c.body)),
                    author: Some(json!(me)),
                    created_at: Some(c.posted_at.clone()),
                    ..CommentValues::default()
                };
                create_comment(engine.as_ref(), item, values, &now_iso)
                    .await
                    .map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

/// `fill`: adds a list's sections and tasks to list `list_id` (`there`: as it was, if it was here
/// before): sections with a name it has are used, the others added after its own; tasks in the
/// source's order after its own, parents before their subtasks. `reminder`: the automatic
/// reminder for tasks with a time and none of their own (null: none). `ids` gets each task's new
/// id by its key; `made` hears each task made, and `tasks` counts it.
#[expect(
    clippy::too_many_arguments,
    reason = "the web's fill, with the counter an error must still report"
)]
async fn fill(
    engine: &Rc<Engine>,
    list_id: &str,
    there: Option<&There>,
    l: &ImportList,
    reminder: &Value,
    ids: &mut BTreeMap<String, String>,
    made: &mut dyn FnMut(),
    tasks: &mut usize,
) -> Result<(), String> {
    let engine = engine.as_ref();
    // Sections: the ones with the same name are used, the others added after them.
    let mut sections = there.map(|t| t.sections.clone()).unwrap_or_default();
    let mut last_section = there.and_then(|t| t.last_section.clone());
    for name in &l.sections {
        if sections.contains_key(&section_key(name)) {
            continue;
        }
        let order = order_between(last_section.as_deref(), None).map_err(|e| e.to_string())?;
        let mut values = Obj::new();
        values.insert("name".into(), json!(name));
        values.insert("order".into(), json!(order));
        let id = create_section(engine, list_id, &values, None)
            .await
            .map_err(|e| e.to_string())?;
        last_section = Some(order);
        sections.insert(section_key(name), id);
    }
    // Tasks in the source's order, after the list's own; parents before their subtasks.
    let mut sorted: Vec<&ImportTask> = l.tasks.iter().collect();
    sorted.sort_by_key(|t| t.order);
    let last_task = there.and_then(|t| t.last_task.as_deref());
    let orders = orders_between(last_task, None, sorted.len()).map_err(|e| e.to_string())?;
    let order_of: BTreeMap<&str, &String> = sorted
        .iter()
        .map(|t| t.key.as_str())
        .zip(orders.iter())
        .collect();
    let keys: BTreeSet<&str> = sorted.iter().map(|t| t.key.as_str()).collect();
    let mut pending = sorted;
    while !pending.is_empty() {
        let ready = |t: &&ImportTask| {
            t.parent_key
                .as_deref()
                .is_none_or(|p| !keys.contains(p) || ids.contains_key(p))
        };
        let (mut batch, rest): (Vec<&ImportTask>, Vec<&ImportTask>) =
            pending.into_iter().partition(ready);
        // A loop of parents: the rest goes in without them.
        let rest = if batch.is_empty() {
            batch = rest;
            Vec::new()
        } else {
            rest
        };
        for t in batch {
            let mut v = Obj::new();
            v.insert("kind".into(), json!(t.kind));
            v.insert("title".into(), json!(t.title));
            v.insert("body".into(), json!(t.body));
            v.insert("order".into(), json!(order_of.get(t.key.as_str())));
            v.insert("completedAt".into(), json!(t.completed_at));
            if t.cancelled {
                v.insert("cancelled".into(), json!(true));
            }
            v.insert("start".into(), json!(t.start));
            v.insert("reminders".into(), json!(t.reminders));
            v.insert("repeat".into(), t.repeat.clone().unwrap_or(Value::Null));
            v.insert("priority".into(), json!(t.priority));
            v.insert("tags".into(), json!(t.tags));
            let section = t
                .section
                .as_deref()
                .and_then(|s| sections.get(&section_key(s)));
            v.insert("section".into(), json!(section));
            let parent = t.parent_key.as_deref().and_then(|p| ids.get(p));
            v.insert("parent".into(), json!(parent));
            v.insert("checklistMode".into(), json!(t.checklist.is_some()));
            v.insert("pinnedAt".into(), json!(t.pinned_at));
            if let Some(d) = &t.deadline {
                v.insert("deadline".into(), json!(d));
                if !t.deadline_reminders.is_empty() {
                    v.insert("deadlineReminders".into(), json!(t.deadline_reminders));
                }
            }
            if t.evening && t.start.is_some() {
                v.insert("evening".into(), json!(true));
            }
            let mut values = with_default_reminder(None, &v, Some(reminder));
            // Its checklist's lines with it, in one write (`updateChecklist` after it on the web).
            if let Some(lines) = t.checklist.as_deref().filter(|l| !l.is_empty()) {
                values.insert("checklist".into(), checklist_of(engine, lines)?);
            }
            let id = create_item(engine, list_id, &values, None)
                .await
                .map_err(|e| e.to_string())?;
            ids.insert(t.key.clone(), id);
            *tasks += 1;
            made();
        }
        pending = rest;
    }
    Ok(())
}

/// A new task's checklist value: `lines` in their order, the ticked ones done now.
fn checklist_of(engine: &Engine, lines: &[ChecklistLine]) -> Result<Value, String> {
    let orders = orders_between(None, None, lines.len()).map_err(|e| e.to_string())?;
    let stamp = iso_string(ms(engine.shell.wall())).map_err(|e| e.to_string())?;
    let mut checklist = IndexMap::new();
    for (line, order) in lines.iter().zip(orders) {
        let mut c = Obj::new();
        c.insert("text".into(), json!(line.text));
        c.insert(
            "done".into(),
            if line.done { json!(stamp) } else { Value::Null },
        );
        c.insert("order".into(), json!(order));
        checklist.insert(new_id(&mut ShellRandom(&engine.shell)), c);
    }
    Ok(new_checklist(&checklist, &engine.now()))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An import that stopped says what it made before: those stay, and trying again makes them
    /// twice.
    #[test]
    fn an_error_still_reports_what_was_made() {
        let made = Made { lists: 1, tasks: 3 };
        let out = ended(made, Err("disk full".to_owned()));
        assert!(matches!(
            out.first(),
            Some(Effect::Sync(SyncOp::Done {
                call: Call::Import { lists: 1, tasks: 3 },
                error: Some(e),
            })) if e == "disk full"
        ));
    }
}
