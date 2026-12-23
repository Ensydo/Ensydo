//! Settings › Import from a file (`FileImport.svelte` over `import.ts` `importTickTick`,
//! `conflicts` and `chosen`): a file another app wrote becomes areas, lists, sections and tasks.
//! A source only reads a file into [`ImportList`]s ([`parse_file`]: TickTick's backup,
//! [`super::ticktick`]; a Google Takeout, [`super::google`]; iCalendar files, [`super::ics`]);
//! everything after that is the same for every source.
//!
//! The shell sends the files picked, each with its name and text ([`InputFile`]; the core does no
//! IO), as `FileImport.svelte`'s `picked` reads them: each file on its own, their lists together
//! in the files' order, an error for each file that isn't one ([`parse_files`]). It reads them
//! first ([`file_preview`]: the lists found, each with Keep · Omit · Archive, the folders and
//! lists whose names are here, and the files that can't be imported), then sends
//! [`super::Event::File`] with the same files, a choice per list and the clashes to add to the
//! one here. The event reads the files again (it never trusts what a preview saw) and imports
//! the lists of those that read.

use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;

use ensydo_kernel::merge::Obj;
use ensydo_kernel::nesting::{AreaValues, create_area, ensure_personal_area};
use ensydo_kernel::order::order_between;
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::repo::lists::update_list;
use ensydo_kernel::sharing::set_placement;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::emoji::{key_of, split_emoji};
use super::google::parse_google_tasks;
use super::ics::parse_vtodo;
use super::ticktick::parse_ticktick;
use super::{
    ImportList, Made, There, fields, fill, is_area, last_order, ms, new_list, str_of, there,
};
use crate::boundary::{Effect, SyncOp};
use crate::features::sync::Engine;
use crate::features::sync::host::Bridge;
use crate::screens::Cx;
use crate::screens::zone::Tz;

/// Where a file comes from: which reader reads it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    /// A TickTick backup (CSV): [`super::ticktick`].
    Ticktick,
    /// A Google Takeout of Google Tasks: [`super::google`]. The shell sends the zip's JSON
    /// entries (or the `Tasks.json` picked) as files; the first that is an export is read.
    Google,
    /// iCalendar files with tasks (VTODOs), one list per file: [`super::ics`].
    Ics,
}

/// Why a file can't be imported (the web's `import_not_ticktick`, `NoTasksError`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, thiserror::Error)]
#[serde(rename_all = "camelCase")]
pub enum FileError {
    /// It isn't a file of that source (`Not a TickTick backup`).
    #[error("notIt")]
    NotIt,
    /// It is one, without a task in it.
    #[error("noTasks")]
    NoTasks,
}

/// `parseTickTick` and the other sources' readers (what `FileImport.svelte`'s `read` does for
/// one file): the lists in file `name`'s `text`, a file of `source`, read at `now` (ms) in the
/// device's zone `tz`.
///
/// # Errors
/// [`FileError::NotIt`] for a file that isn't one; [`FileError::NoTasks`] for one with no list.
pub fn parse_file(
    source: Source,
    name: &str,
    text: &str,
    now: i64,
    tz: &Tz,
) -> Result<Vec<ImportList>, FileError> {
    let lists = match source {
        Source::Ticktick => parse_ticktick(text, ms(now), tz)?,
        Source::Google => parse_google_tasks(text, ms(now), tz)?,
        Source::Ics => vec![parse_vtodo(text, name, ms(now), tz)?],
    };
    if lists.is_empty() {
        return Err(FileError::NoTasks);
    }
    Ok(lists)
}

/// A file the shell read: its name and its text (`File`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InputFile {
    /// Its name as picked (`backup.csv`): the errors name it, and an iCalendar file without a
    /// calendar name is named by it.
    pub name: String,
    /// Its text (UTF-8).
    pub text: String,
}

/// A file that can't be imported, and why (an entry of `FileImport.svelte`'s `problems`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileProblem {
    /// Its name ([`InputFile::name`]).
    pub file: String,
    /// Why.
    pub error: FileError,
}

/// `FileImport.svelte` `picked`: each file of `files` read on its own ([`parse_file`]), their
/// lists together in the files' order, and an error for each file that isn't one. A Google
/// Takeout's files are the entries of one zip (`readGoogleTasks`): the first that is a Tasks
/// export is read, the other entries skipped silently; only when none is, one
/// [`FileError::NotIt`] for the whole pick, naming the first file (the shell names each entry
/// `<zip>/<entry>`). Other sources get an error per file.
#[must_use]
pub fn parse_files(
    source: Source,
    files: &[InputFile],
    now: i64,
    tz: &Tz,
) -> (Vec<ImportList>, Vec<FileProblem>) {
    if source == Source::Google {
        let read = files
            .iter()
            .find_map(|f| Some((f, parse_google_tasks(&f.text, ms(now), tz).ok()?)));
        return match (read, files.first()) {
            (Some((_, lists)), _) if !lists.is_empty() => (lists, Vec::new()),
            (Some((f, _)), _) => (Vec::new(), vec![problem(f, FileError::NoTasks)]),
            (None, Some(f)) => (Vec::new(), vec![problem(f, FileError::NotIt)]),
            (None, None) => (Vec::new(), Vec::new()),
        };
    }
    let mut lists = Vec::new();
    let mut problems = Vec::new();
    for f in files {
        match parse_file(source, &f.name, &f.text, now, tz) {
            Ok(found) => lists.extend(found),
            Err(error) => problems.push(problem(f, error)),
        }
    }
    (lists, problems)
}

fn problem(f: &InputFile, error: FileError) -> FileProblem {
    FileProblem {
        file: f.name.clone(),
        error,
    }
}

/// What the shell sends to read files.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileInput {
    /// Which app wrote them.
    pub source: Source,
    /// The files picked, in the order picked.
    pub files: Vec<InputFile>,
    /// The time (ms).
    pub now: i64,
}

/// A list found in the file (a row of `FileImport.svelte`'s lists).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundList {
    /// Its name without its leading emoji (`splitEmoji`).
    pub name: String,
    /// That emoji as its icon (`emoji:🛒`).
    pub icon: Option<String>,
    /// Its folder as the file names it (the lists are shown by folder; none: "Lists").
    pub folder: Option<String>,
    /// The file says it's archived: its choice starts at Archive (else Keep).
    pub archived: bool,
    /// Its tasks.
    pub tasks: usize,
}

/// Whether a clash is a folder's or a list's (`Conflict` `kind`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ClashKind {
    /// A folder whose name an area here has.
    Folder,
    /// A list whose name a list here has.
    List,
}

/// A folder or list of the file whose name an area or list here has (`import.ts` `Conflict`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileClash {
    /// What [`super::Event::File`]'s `merge` names: the name in lower case without its emoji,
    /// `folder:` before a folder's (`keyOf`, `folderKey`).
    pub key: String,
    /// The name, as the file's last list with it spells it.
    pub name: String,
    /// A folder's or a list's.
    pub kind: ClashKind,
    /// The lists of the file it's about (their indexes): it's shown while one of them is kept
    /// (`shownClashes`): a list's while one is Keep (an archived list is always one of its own),
    /// a folder's while one isn't Omit.
    pub lists: Vec<usize>,
}

/// What the files hold (`FileImport.svelte`'s `lists`, `taskCount` and `clashes`), and the files
/// that can't be imported (its `error`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FilePreview {
    /// The files that can't be imported, in the order picked (none: all read).
    pub errors: Vec<FileProblem>,
    /// Their lists, in the files' order (the choices and [`FileClash::lists`] count them).
    pub lists: Vec<FoundList>,
    /// Its tasks.
    pub tasks: usize,
    /// The names that clash.
    pub clashes: Vec<FileClash>,
}

/// `folderKey`: a folder's key in `merge`.
#[must_use]
pub fn folder_key(name: &str) -> String {
    format!("folder:{}", key_of(name))
}

/// `namesHere`: what the file's folders and lists can be added to here, by name (`keyOf`): live
/// lists (not areas, not a routine's) and areas. A list never matches an area, nor one an area.
struct NamesHere {
    lists: BTreeMap<String, String>,
    folders: BTreeMap<String, String>,
}

fn names_here(view: &ViewData) -> NamesHere {
    let mut out = NamesHere {
        lists: BTreeMap::new(),
        folders: BTreeMap::new(),
    };
    for id in &view.lists {
        let Some(f) = fields(view, id) else { continue };
        let key = key_of(str_of(f, "name"));
        if is_area(f) {
            out.folders.insert(key, id.clone());
        } else if f.get("forRoutine").and_then(Value::as_bool) != Some(true) {
            out.lists.insert(key, id.clone());
        }
    }
    out
}

/// `conflicts`: the file's folders an area here has and lists a list here has.
fn conflicts(lists: &[ImportList], view: &ViewData) -> Vec<FileClash> {
    let here = names_here(view);
    let mut out: Vec<FileClash> = Vec::new();
    // Each clash's place in `out`, by key: a file with many names stays linear.
    let mut at: BTreeMap<String, usize> = BTreeMap::new();
    let mut add = |key: String, name: &str, kind: ClashKind, i: usize| {
        match at.get(&key).and_then(|&n| out.get_mut(n)) {
            // The last spelling found names it (a Map's set).
            Some(c) => {
                name.clone_into(&mut c.name);
                c.lists.push(i);
            }
            None => {
                at.insert(key.clone(), out.len());
                out.push(FileClash {
                    key,
                    name: name.to_owned(),
                    kind,
                    lists: vec![i],
                });
            }
        }
    };
    for (i, l) in lists.iter().enumerate() {
        if let Some(folder) = &l.folder
            && here.folders.contains_key(&key_of(folder))
        {
            add(folder_key(folder), folder, ClashKind::Folder, i);
        }
        if here.lists.contains_key(&key_of(&l.name)) {
            add(key_of(&l.name), &l.name, ClashKind::List, i);
        }
    }
    out
}

/// What the files hold, their names that clash with areas and lists here, and the files that
/// can't be imported.
#[must_use]
pub fn file_preview(view: &ViewData, cx: &Cx, input: &FileInput) -> FilePreview {
    let (lists, errors) = parse_files(input.source, &input.files, input.now, &cx.tz);
    FilePreview {
        errors,
        tasks: lists.iter().map(|l| l.tasks.len()).sum(),
        clashes: conflicts(&lists, view),
        lists: lists
            .iter()
            .map(|l| {
                let (name, icon) = split_emoji(&l.name);
                FoundList {
                    name,
                    icon,
                    folder: l.folder.clone(),
                    archived: l.archived,
                    tasks: l.tasks.len(),
                }
            })
            .collect(),
    }
}

/// What to do with a list of the file (`ListChoice`, 2Jv7PR9c).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ListChoice {
    /// Bring it in.
    Keep,
    /// Leave it out.
    Omit,
    /// Bring it in, archived.
    Archive,
}

/// `chosen`: the lists after the user's choices (by index): omitted ones gone, the others
/// archived as chosen. A list without a choice keeps what the preview started it at (Archive
/// when the file says it's archived, else Keep).
#[must_use]
pub fn chosen(lists: Vec<ImportList>, choices: &[ListChoice]) -> Vec<ImportList> {
    lists
        .into_iter()
        .enumerate()
        .filter_map(|(i, mut l)| {
            match choices.get(i) {
                Some(ListChoice::Omit) => return None,
                Some(c) => l.archived = *c == ListChoice::Archive,
                None => {}
            }
            Some(l)
        })
        .collect()
}

/// What a file's import starts from: each list with its list here (a clash to add to), each
/// folder with its area here, and where new lists and areas go.
pub(super) struct FilePlan {
    lists: Vec<(ImportList, Option<There>)>,
    /// The folders in the order the lists name them, each with its area here when merged.
    folders: Vec<(String, Option<String>)>,
    last_order: Option<String>,
    personal_name: String,
}

impl FilePlan {
    /// The tasks it brings in.
    pub(super) fn total(&self) -> usize {
        self.lists.iter().map(|(l, _)| l.tasks.len()).sum()
    }
}

/// The plan of `importTickTick` for `lists` (chosen) and the clashes in `merge`.
pub(super) fn file_plan(
    view: &ViewData,
    lists: Vec<ImportList>,
    merge: &[String],
    personal_name: String,
) -> FilePlan {
    let here = names_here(view);
    let merge: BTreeSet<&String> = merge.iter().collect();
    let mut folders: Vec<(String, Option<String>)> = Vec::new();
    let mut seen: BTreeSet<&String> = BTreeSet::new();
    for folder in lists.iter().filter_map(|l| l.folder.as_ref()) {
        if !seen.insert(folder) {
            continue;
        }
        let there = merge
            .contains(&folder_key(folder))
            .then(|| here.folders.get(&key_of(folder)).cloned())
            .flatten();
        folders.push((folder.clone(), there));
    }
    let lists = lists
        .into_iter()
        .map(|l| {
            // Archived: always a list of its own in the archive, never added to a live one here.
            let key = key_of(&l.name);
            let there = (!l.archived && merge.contains(&key))
                .then(|| here.lists.get(&key))
                .flatten()
                .and_then(|id| there(view, id));
            (l, there)
        })
        .collect();
    FilePlan {
        lists,
        folders,
        last_order: last_order(view),
        personal_name,
    }
}

/// `importTickTick`: an area for each folder (or the area here when merged; a new one whose
/// lists are all archived archived with them) with its lists, lists without a folder outside
/// any (they show in the first area); lists after the others, a leading emoji their icon;
/// archived ones archived (Unarchive puts them back in their folder's area); then their sections
/// and tasks, with subtasks and checklists (a merged list gets them after its own). The user's
/// "Personal" area first when a folder makes an area and they have none of their own, as a new
/// area does. `made` counts the lists and tasks made, on an error too; tells the shell each task
/// made of `total`.
pub(super) async fn import_file(
    engine: &Rc<Engine>,
    plan: FilePlan,
    now: i64,
    bridge: &Rc<Bridge>,
    made: &mut Made,
) -> Result<(), String> {
    let err = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
    let total = plan.total();
    let archived_at = iso_string(ms(now)).map_err(|e| e.to_string())?;
    let mut last = plan.last_order;
    if !plan.folders.is_empty() {
        ensure_personal_area(engine.as_ref(), &plan.personal_name, None)
            .await
            .map_err(err)?;
    }
    let mut areas: BTreeMap<String, String> = BTreeMap::new();
    // The folders with a live list: the others hold only archived ones.
    let live_folders: BTreeSet<&String> = plan
        .lists
        .iter()
        .filter(|(l, _)| !l.archived)
        .filter_map(|(l, _)| l.folder.as_ref())
        .collect();
    for (folder, there) in &plan.folders {
        let id = match there {
            Some(id) => id.clone(),
            None => {
                let order = order_between(last.as_deref(), None).map_err(|e| e.to_string())?;
                let (name, icon) = split_emoji(folder);
                let values = AreaValues {
                    name,
                    order: order.clone(),
                    icon,
                    color: None,
                };
                let id = create_area(engine.as_ref(), &values, None)
                    .await
                    .map_err(err)?;
                last = Some(order);
                // A new folder whose lists are all archived goes to the archive with them.
                if !live_folders.contains(folder) {
                    archive(engine, &id, &archived_at).await?;
                }
                id
            }
        };
        areas.insert(folder.clone(), id);
    }
    let mut count = 0;
    let mut told = || {
        count += 1;
        bridge.tell(Effect::Sync(SyncOp::ImportProgress { count, total }));
    };
    for (l, there) in &plan.lists {
        let id = match there {
            Some(t) => t.id.clone(),
            None => {
                let id = new_list(engine, &l.name, &mut last).await?;
                made.lists += 1;
                if let Some(area) = l.folder.as_ref().and_then(|f| areas.get(f)) {
                    set_placement(engine.as_ref(), &id, Some(area))
                        .await
                        .map_err(|e| e.to_string())?;
                }
                if l.archived {
                    archive(engine, &id, &archived_at).await?;
                }
                id
            }
        };
        fill(
            engine,
            &id,
            there.as_ref(),
            l,
            &Value::Null,
            &mut BTreeMap::new(),
            &mut told,
            &mut made.tasks,
        )
        .await?;
    }
    Ok(())
}

/// Archives list or area `id` at `at` (ISO).
async fn archive(engine: &Engine, id: &str, at: &str) -> Result<(), String> {
    let mut changes = Obj::new();
    changes.insert("archivedAt".into(), json!(at));
    update_list(engine, id, changes)
        .await
        .map_err(|e| e.to_string())
}
