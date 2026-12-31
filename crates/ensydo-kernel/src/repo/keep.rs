//! Brings notes from Google Keep in ([`crate::keep`] reads them; qBqE1nsP): into a list of their
//! own, the archived ones into an archived one. It only adds. Each note says which one of Keep's it
//! is (`importedFrom`), so a second import brings only what isn't here yet.
//! Tests: `tests/import.rs` of `ensydo-core`, and `packages/kernel/test/repo/keep.test.ts`.

use std::collections::{BTreeMap, BTreeSet};

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::items::{item_payload, new_checklist};
use super::lists::create_list;
use super::write::key_id_for;
use super::{Result, fail, fields_of, iso_string, str_field, truthy, type_of};
use crate::hlc::{HlcParts, format_hlc, parse_hlc};
use crate::ids::new_id;
use crate::keep::{FILE_DIGITS, KeepInput, KeepNote, KeepPicture, read};
use crate::merge::Obj;
use crate::order::orders_between;
use crate::sync::engine::{RecordRef, SyncEngine};
use crate::sync::shell::{Shell, ShellRandom};
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;
use ensydo_types::protocol::SpaceRole;

/// How many notes one write brings in.
const AT_ONCE: usize = 50;

/// A file the shell attaches after the import: the kernel has no zip.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeepAttach {
    /// The note it goes on.
    pub item: String,
    /// The list that note is in.
    pub list: String,
    /// Its place in the zip.
    pub entry: String,
    /// The name it gets.
    pub name: String,
    /// Its MIME type, empty when unknown.
    pub kind: String,
    /// When it counts as added ([`added_at`]): it says which file it is, so none comes twice.
    pub added_at: String,
}

/// What an import made.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeepMade {
    /// New lists.
    pub lists: u32,
    /// The list to open afterwards: where new notes went, that of the archived ones only when
    /// there were no others; the last import's when nothing was new.
    pub list: Option<String>,
    /// New notes and checklists.
    pub notes: u32,
    /// Notes that were here already, some maybe in the trash.
    pub already: u32,
    /// The files to attach.
    pub attach: Vec<KeepAttach>,
}

/// A note that was brought in before.
struct Here {
    id: String,
    list: String,
    /// In the trash (or its list is), or in a list where this user can't write: nothing is added
    /// to it.
    closed: bool,
    /// Which of Keep's files it has ([`file_of`]), removed ones too.
    files: BTreeSet<String>,
}

/// What is here before the import.
struct Before {
    /// By `importedFrom`.
    notes: BTreeMap<String, Here>,
    /// The lists, with their fields.
    lists: Vec<LocalRecord>,
    /// Each list's last order.
    last: BTreeMap<String, String>,
    /// Lists others are in too, and those where this user can't write.
    shared: BTreeSet<String>,
}

fn before(
    records: Vec<LocalRecord>,
    shared: BTreeSet<String>,
    closed: &BTreeSet<String>,
) -> Before {
    let mut out = Before {
        notes: BTreeMap::new(),
        lists: Vec::new(),
        last: BTreeMap::new(),
        shared,
    };
    let trashed: BTreeSet<String> = records
        .iter()
        .filter(|r| r.id == r.space_id)
        .filter(|r| {
            r.payload
                .as_ref()
                .is_some_and(|p| type_of(p) == "list" && truthy(fields_of(p).get("deletedAt")))
        })
        .map(|r| r.id.clone())
        .collect();
    for r in records {
        let Some(p) = &r.payload else { continue };
        let f = fields_of(p);
        match type_of(p) {
            "list" if r.id == r.space_id => out.lists.push(r),
            "item" => {
                if let Some(order) = str_field(f, "order") {
                    let last = out.last.entry(r.space_id.clone()).or_default();
                    if order > last.as_str() {
                        order.clone_into(last);
                    }
                }
                if let Some(from) = str_field(f, "importedFrom") {
                    let files = f
                        .get("attachments")
                        .and_then(Value::as_object)
                        .into_iter()
                        .flat_map(|a| a.values())
                        .filter_map(|a| a.get("fields")?.get("addedAt")?.as_str())
                        .filter_map(file_of)
                        .map(str::to_owned)
                        .collect();
                    let here = Here {
                        closed: truthy(f.get("deletedAt"))
                            || closed.contains(&r.space_id)
                            || trashed.contains(&r.space_id),
                        files,
                        id: r.id.clone(),
                        list: r.space_id.clone(),
                    };
                    // One that can still be opened before one in the trash.
                    let open = !here.closed;
                    if open || !out.notes.contains_key(from) {
                        out.notes.insert(from.to_owned(), here);
                    }
                }
            }
            _ => {}
        }
    }
    out
}

impl Before {
    /// The list an earlier import made: of that name, archived or not, this user's alone.
    fn list(&self, name: &str, archived: bool) -> Option<&str> {
        self.lists
            .iter()
            .find(|r| {
                r.payload.as_ref().is_some_and(|p| {
                    let f = fields_of(p);
                    str_field(f, "name") == Some(name)
                        && truthy(f.get("archivedAt")) == archived
                        && !truthy(f.get("deletedAt"))
                        && !truthy(f.get("inbox"))
                        && !truthy(f.get("forRoutine"))
                }) && !self.shared.contains(&r.id)
            })
            .map(|r| r.id.as_str())
    }

    /// The order after every list's.
    fn last_list(&self) -> Option<&str> {
        self.lists
            .iter()
            .filter_map(|r| str_field(fields_of(r.payload.as_ref()?), "order"))
            .max()
    }
}

/// `n` orders after `last`; from the start when it isn't one (another app can have written it).
fn orders_after(last: Option<&str>, n: usize) -> Result<Vec<String>> {
    orders_between(last.filter(|l| !l.is_empty()), None, n)
        .or_else(|_| orders_between(None, None, n))
        .map_err(|e| fail(e.to_string()))
}

/// How much of an ISO time is before the digits after its milliseconds.
const TO_THE_MS: usize = "2020-09-13T12:26:40.123".len();

/// When a file of the note's counts as added: when the note was made, a millisecond later for each
/// file before it, which keeps their order. The digits after the milliseconds say which file it is
/// ([`file_of`]), also once others were added to the note in Keep or taken off it.
fn added_at(note: &KeepNote, file: &KeepPicture) -> Result<String> {
    let ms = note.created.saturating_add(file.place as u64);
    #[expect(clippy::cast_precision_loss, reason = "ms since 1970 fit an f64")]
    let at = iso_string(ms as f64)?;
    let ms = at.get(..TO_THE_MS).unwrap_or_default();
    Ok(format!("{ms}{}Z", file.file))
}

/// Which file of Keep's an attachment is, by its `addedAt`; none for one that isn't of an import.
fn file_of(added_at: &str) -> Option<&str> {
    added_at
        .get(TO_THE_MS..)?
        .strip_suffix('Z')
        .filter(|digits| digits.len() == FILE_DIGITS)
}

/// A note as a new item's payload, stamped `t`. The stamp of `importedFrom` alone is from the day
/// the note was made in Keep: the history of an item without entries starts at its oldest stamp,
/// so it says the note is from then.
fn payload(
    me: &str,
    note: &KeepNote,
    order: &str,
    now: u64,
    t: &str,
    ids: &mut dyn FnMut() -> String,
) -> Result<Obj> {
    #[expect(clippy::cast_precision_loss, reason = "ms since 1970 fit an f64")]
    let edited = iso_string(if note.edited == 0 {
        now
    } else {
        note.edited.min(now)
    } as f64)?;
    let mut values = Obj::new();
    values.insert("title".into(), json!(note.title));
    values.insert("body".into(), json!(note.body));
    values.insert("order".into(), json!(order));
    values.insert("tags".into(), json!(note.tags));
    values.insert("importedFrom".into(), json!(note.key));
    if note.pinned {
        values.insert("pinnedAt".into(), json!(edited));
    }
    if note.lines.is_empty() {
        values.insert("kind".into(), json!("note"));
    } else {
        let orders = orders_after(None, note.lines.len())?;
        let mut lines = IndexMap::new();
        for (line, order) in note.lines.iter().zip(orders) {
            let mut l = Obj::new();
            l.insert("text".into(), json!(line.text));
            l.insert(
                "done".into(),
                if line.done {
                    json!(edited)
                } else {
                    Value::Null
                },
            );
            l.insert("order".into(), json!(order));
            lines.insert(ids(), l);
        }
        values.insert("checklistMode".into(), json!(true));
        values.insert("checklist".into(), new_checklist(&lines, t));
    }
    let mut p = item_payload(me, &values, t);
    if note.created > 0 {
        let device = parse_hlc(t).map_err(|e| fail(e.to_string()))?.device;
        let made = format_hlc(&HlcParts {
            wall: note.created.min(now),
            counter: 0,
            device,
        });
        p.insert("ts".into(), json!({ "importedFrom": made }));
    }
    Ok(p)
}

/// Brings the notes in what the shell read in, and says which files go onto which. `now` in ms;
/// `progress` hears how many of how many notes are in after each write. Not in the activity
/// history: hundreds of notes at once aren't something that happened to each.
///
/// Stopped halfway (an error, a closed app), importing again brings the rest.
///
/// # Errors
/// `No notes from Google Keep`; the engine's.
pub async fn import_keep<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    input: &KeepInput,
    now: f64,
    mut progress: impl FnMut(usize, usize),
) -> Result<KeepMade> {
    let notes = read(input)
        .ok_or_else(|| fail("No notes from Google Keep"))?
        .notes;
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "the time in ms; `as` saturates"
    )]
    let at = now as u64;
    let spaces = engine.spaces().await?;
    let closed: BTreeSet<String> = spaces
        .iter()
        .filter(|s| s.role == SpaceRole::Viewer)
        .map(|s| s.id.clone())
        .collect();
    let shared = spaces
        .iter()
        .filter(|s| s.members > 1 || s.role != SpaceRole::Owner)
        .map(|s| s.id.clone())
        .collect();
    let here = before(engine.storage.all().await?, shared, &closed);

    let mut made = KeepMade::default();
    let mut attach = |note: &KeepNote, item: &str, list: &str, had: &BTreeSet<String>| {
        for p in &note.pictures {
            if !had.contains(&p.file) {
                made.attach.push(KeepAttach {
                    item: item.to_owned(),
                    list: list.to_owned(),
                    entry: p.entry.clone(),
                    name: p.name.clone(),
                    kind: p.kind.clone(),
                    added_at: added_at(note, p)?,
                });
            }
        }
        Ok::<(), crate::sync::engine::EngineError>(())
    };
    let mut new: Vec<&KeepNote> = Vec::new();
    for note in &notes {
        match here.notes.get(&note.key) {
            Some(h) => {
                made.already += 1;
                if !h.closed {
                    attach(note, &h.id, &h.list, &h.files)?;
                }
            }
            None => new.push(note),
        }
    }

    let total = new.len();
    let mut last_list = here.last_list().map(str::to_owned);
    let mut done = 0;
    for archived in [false, true] {
        let these: Vec<&KeepNote> = new
            .iter()
            .copied()
            .filter(|n| n.archived == archived)
            .collect();
        if these.is_empty() {
            continue;
        }
        let name = if archived {
            &input.words.archive
        } else {
            &input.words.list
        };
        let list = if let Some(id) = here.list(name, archived) {
            id.to_owned()
        } else {
            let order = orders_after(last_list.as_deref(), 1)?
                .pop()
                .unwrap_or_default();
            let mut values = Obj::new();
            values.insert("name".into(), json!(name));
            values.insert("order".into(), json!(order));
            if archived {
                values.insert("archivedAt".into(), json!(iso_string(now)?));
            }
            last_list = Some(order);
            made.lists += 1;
            create_list(engine, &values, None).await?
        };
        made.list.get_or_insert_with(|| list.clone());
        let key_id = key_id_for(engine, &list).await?;
        let last = here.last.get(&list).map(String::as_str);
        let orders = orders_after(last, these.len())?;
        let with_order: Vec<_> = these.into_iter().zip(orders).collect();
        for some in with_order.chunks(AT_ONCE) {
            let mut refs = Vec::new();
            let mut payloads: BTreeMap<String, Obj> = BTreeMap::new();
            for (note, order) in some {
                let mut ids = || new_id(&mut ShellRandom(&engine.shell));
                let id = ids();
                let p = payload(
                    engine.personal_space(),
                    note,
                    order,
                    at,
                    &engine.now(),
                    &mut ids,
                )?;
                attach(note, &id, &list, &BTreeSet::new())?;
                payloads.insert(id.clone(), p);
                refs.push(RecordRef {
                    space_id: list.clone(),
                    id,
                    key_id: key_id.clone(),
                });
            }
            engine
                .write_many(
                    &refs,
                    |_, r| {
                        payloads
                            .get(&r.id)
                            .cloned()
                            .ok_or_else(|| fail("No such note"))
                    },
                    false,
                )
                .await?;
            done += some.len();
            made.notes = u32::try_from(done).unwrap_or(u32::MAX);
            progress(done, total);
        }
    }
    if made.list.is_none() {
        made.list = here
            .list(&input.words.list, false)
            .or_else(|| here.list(&input.words.archive, true))
            .map(str::to_owned);
    }
    Ok(made)
}
