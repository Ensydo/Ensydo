//! What a user can do to a task, its list or a routine, as the core's Events do it: each action
//! calls the kernel function its Event calls (`crates/ensydo-core/src/features/`).

use ensydo_kernel::repo::attachments::{record_attachment, set_attachment_deleted};
use ensydo_kernel::repo::checklist::{Change, change};
use ensydo_kernel::repo::comments::{CommentValues, create_comment, delete_comment, edit_comment};
use ensydo_kernel::repo::complete::{complete_item, skip_item, undo_complete};
use ensydo_kernel::repo::field_defaults;
use ensydo_kernel::repo::gone::id_here;
use ensydo_kernel::repo::habits::{create_habit, set_checkin, update_habit, update_habit_typed};
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::repo::items::{
    NoMoved, RandomIds, create_item, descendant_ids, duplicate_item, move_tree, restore_item,
    trash_tree, update_item, update_item_typed, update_items,
};
use ensydo_kernel::repo::lists::{
    create_section, delete_list, delete_section, update_list, update_list_typed, update_section,
};
use ensydo_kernel::repo::templates::duplicate_list;
use ensydo_kernel::repo::trash::{purge_items, purge_list, take_back_copy};
use ensydo_kernel::sync::storage::StorageAdapter;
use serde_json::{Value, json};

use super::world::{Engine, Obj, Utc, World, me, obj, run};

/// Where everything is in the world the cases start from.
#[derive(Clone, Default)]
pub struct Ids {
    pub inbox: String,
    pub l1: String,
    pub l2: String,
    pub s1: String,
    pub s2: String,
    /// The task the actions are about.
    pub t: String,
    /// Its subtask.
    pub u: String,
    /// Another task in its list.
    pub x: String,
    /// A task in the other list.
    pub y: String,
    pub routine: String,
}

/// What a device's last action can be undone with, as the core keeps it for its toast.
#[derive(Clone)]
enum Back {
    Fields(Vec<(String, Obj)>),
    Restored(String),
    Moved(String, String, String, Obj),
    Copied(Vec<String>),
    Repeated(String, Obj, String),
    Line(String),
    Comment(String),
    File(String),
    List(String),
    Section(String),
    ToRoutine(String, Vec<String>),
}

/// A word somebody typed, and the field it went into. In a field where only the newest text
/// counts, `slot` names the field; empty for text that merges.
#[derive(Clone, Debug)]
pub struct Typed {
    pub word: String,
    pub device: usize,
    pub slot: String,
}

/// A user at one device.
pub struct Hand<'a> {
    pub world: &'a World,
    pub engine: &'a Engine,
    pub ids: &'a Ids,
    pub device: usize,
    pub typed: Vec<Typed>,
    back: Option<Back>,
}

type Done = Result<bool, String>;

/// Actions on a task: its name here and the core's Event it is.
pub const TASK: &[(&str, &str)] = &[
    ("title", "sync: title typed"),
    ("body+", "sync: notes, a line added at the end"),
    ("body-top", "sync: notes, a line added at the start"),
    ("body~", "sync: notes, a line changed"),
    ("body-", "sync: notes, a line deleted"),
    ("body0", "sync: notes emptied"),
    ("complete", "batch: Complete, complete: Complete"),
    ("reopen", "batch: Reopen"),
    ("wontdo", "batch: WontDo"),
    ("skip", "batch: Skip"),
    ("trash", "batch: Trash"),
    ("restore", "batch: Restore"),
    ("purge", "history: PurgeItems"),
    ("move", "batch: Move to another list"),
    ("move-inbox", "batch: Move to the Inbox"),
    ("move-under", "batch: Move under a task of another list"),
    ("section", "batch: Move to another section, DropColumn"),
    ("nest", "batch: Drop under a task of its list"),
    ("unnest", "batch: Unnest"),
    ("order", "batch: Drop"),
    ("duplicate", "batch: Duplicate"),
    ("note", "batch: Kind note"),
    ("task", "batch: Kind task"),
    (
        "date",
        "batch: Date, When, Reschedule, DropDay, DropToday; when: Edit; reminder: Snooze",
    ),
    ("repeat", "when: Edit, a repeat"),
    ("pin", "batch: Pin"),
    ("priority", "batch: Priority"),
    ("tag", "batch: Tag, RenameTag, RemoveTag"),
    ("assign", "batch: Assign"),
    ("routine", "batch: ToRoutine"),
    ("line+", "checklist: Add"),
    ("line~", "checklist: Edit"),
    ("line-tick", "checklist: Tick"),
    ("line-move", "checklist: Move"),
    ("line-", "checklist: Delete"),
    ("comment+", "comments: Add"),
    ("comment~", "comments: Edit"),
    ("comment-", "comments: Delete"),
    ("file+", "files: Attach"),
    ("file-", "files: Remove"),
    ("subtask+", "add: Subtask"),
    ("sub-title", "sync: a subtask's title"),
    ("sub-body", "sync: a subtask's notes"),
    ("sub-trash", "batch: Trash, a subtask"),
    ("sub-move", "batch: Move, a subtask to another list"),
    ("sub-unnest", "batch: Unnest, a subtask"),
    ("sub-complete", "batch: Complete, a subtask"),
    (
        "undo",
        "batch: Undo; checklist, comments, files, lists: Restore, Undo",
    ),
];

/// Actions on the task's list.
pub const LIST: &[(&str, &str)] = &[
    ("l-name", "lists: Edit, the name"),
    ("l-desc", "lists: Edit, the description"),
    ("l-look", "lists: Edit, icon and colour"),
    ("l-archive", "lists: Archive"),
    ("l-trash", "lists: Trash"),
    ("l-restore", "lists: Restore"),
    ("l-purge", "history: PurgeList"),
    ("l-duplicate", "lists: Duplicate"),
    ("l-area", "lists: MoveToArea, MoveArea"),
    ("s-add", "lists: AddSection"),
    ("s-name", "lists: RenameSection"),
    ("s-order", "lists: MoveSection"),
    ("s-delete", "lists: DeleteSection"),
];

/// Actions on a routine.
pub const ROUTINE: &[(&str, &str)] = &[
    ("r-name", "routine: Save, the name"),
    ("r-desc", "routine: Describe"),
    ("r-often", "routine: Save, how often"),
    ("r-check", "routine: Checkin, Set, Answer"),
    ("r-archive", "routine: File"),
    ("r-trash", "routine: Save, to the trash"),
    ("r-restore", "routine: Save, out of the trash"),
    ("r-purge", "history: PurgeItems, a routine"),
    ("l-trash", "lists: Trash"),
    ("l-restore", "lists: Restore"),
    ("l-purge", "history: PurgeList"),
];

fn text(f: &Obj, name: &str) -> String {
    f.get(name).and_then(Value::as_str).unwrap_or("").to_owned()
}

fn truthy(f: &Obj, name: &str) -> bool {
    !matches!(f.get(name), None | Some(Value::Null | Value::Bool(false)))
}

fn say(e: impl std::fmt::Display) -> String {
    e.to_string()
}

impl<'a> Hand<'a> {
    pub fn new(world: &'a World, engine: &'a Engine, ids: &'a Ids, device: usize) -> Self {
        Self {
            world,
            engine,
            ids,
            device,
            typed: Vec::new(),
            back: None,
        }
    }

    /// A new word, typed into this slot.
    fn word(&mut self, slot: &str) -> String {
        let device = ["A", "B", "C", "D"][self.device];
        let word = format!("w{device}{}w", self.typed.len());
        self.typed.push(Typed {
            word: word.clone(),
            device: self.device,
            slot: slot.to_owned(),
        });
        word
    }

    /// The fields of a record here.
    fn fields(&self, id: &str) -> Option<Obj> {
        let p = run(self.engine.storage.get(id)).unwrap()?.payload?;
        p.get("fields")?.as_object().cloned()
    }

    /// The task as this device has it now, wherever it was moved.
    fn task(&self, id: &str) -> Option<(String, Obj)> {
        let id = run(id_here(self.engine, id)).unwrap();
        let f = self.fields(&id)?;
        Some((id, f))
    }

    fn list_of(&self, id: &str) -> String {
        run(self.engine.storage.get(id))
            .unwrap()
            .map(|r| r.space_id)
            .unwrap_or_default()
    }

    /// Writes these fields of an item, which Undo puts back.
    fn set(&mut self, id: &str, f: &Obj, changes: Value) -> Done {
        let changes = obj(changes);
        if changes
            .iter()
            .all(|(k, v)| f.get(k).unwrap_or(&Value::Null) == v)
        {
            return Ok(false);
        }
        // (A missing value reads as its default.)
        let fallback = field_defaults("item").unwrap_or_default();
        let was = |k: &String| {
            let v = f.get(k).or(fallback.get(k)).cloned();
            (k.clone(), v.unwrap_or(Value::Null))
        };
        let was = changes.keys().map(was).collect();
        run(update_items(
            self.engine,
            vec![(id.to_owned(), changes)],
            true,
        ))
        .map_err(say)?;
        self.back = Some(Back::Fields(vec![(id.to_owned(), was)]));
        Ok(true)
    }

    /// Types the notes as they'd be after `edit`.
    fn notes(&self, id: &str, was: &str, body: &str) -> Done {
        if was == body {
            return Ok(false);
        }
        let changes = obj(json!({ "body": body }));
        run(update_item_typed(self.engine, id, changes, was)).map_err(say)?;
        Ok(true)
    }

    fn change_line(&mut self, id: &str, c: &Change, now: f64) -> Done {
        Ok(run(change(self.engine, id, c, now)).map_err(say)?.is_some())
    }

    /// The lines of the checklist that show, in their order.
    fn lines(f: &Obj) -> Vec<(String, String)> {
        let mut lines = Vec::new();
        let all = f.get("checklist").and_then(Value::as_object);
        for (id, line) in all.into_iter().flatten() {
            let f = &line["fields"];
            if f["deletedAt"].is_null() && f["text"].is_string() {
                let order = f["order"].as_str().unwrap_or("").to_owned();
                let text = f["text"].as_str().unwrap_or("").to_owned();
                lines.push((order, id.clone(), text));
            }
        }
        lines.sort();
        lines.into_iter().map(|(_, id, text)| (id, text)).collect()
    }

    fn move_to(&mut self, id: &str, f: &Obj, list: &str, under: Option<&str>) -> Done {
        let from = self.list_of(id);
        if from == list {
            return Ok(false);
        }
        let mut ids = RandomIds(&self.engine.shell);
        let copy = run(move_tree(
            self.engine,
            id,
            list,
            under,
            &mut NoMoved,
            None,
            &mut ids,
        ))
        .map_err(say)?;
        let was = ["section", "kind", "assignee"];
        let was = was.map(|k| (k.to_owned(), f.get(k).cloned().unwrap_or(Value::Null)));
        let under = text(f, "parent");
        self.back = Some(Back::Moved(copy, from, under, was.into_iter().collect()));
        Ok(true)
    }

    fn undo(&mut self, now: f64) -> Done {
        let e = self.engine;
        let none = |k: &str| obj(json!({ k: null }));
        match self.back.take() {
            None => return Ok(false),
            Some(Back::Fields(was)) => {
                let mut left = Vec::new();
                for (id, was) in was {
                    // (Deleted for good since: the others' Undo goes on.)
                    let Some((here, f)) = self.task(&id) else {
                        continue;
                    };
                    if f != was {
                        left.push((here, was));
                    }
                }
                if left.is_empty() {
                    return Ok(false);
                }
                run(update_items(e, left, false)).map_err(say)?;
            }
            Some(Back::Restored(id)) => {
                let id = run(id_here(e, &id)).map_err(say)?;
                run(trash_tree(e, &id, now)).map_err(say)?;
            }
            Some(Back::Moved(copy, list, under, was)) => {
                let Some((id, _)) = self.task(&copy) else {
                    return Ok(false);
                };
                if self.list_of(&id) == list {
                    return Ok(false);
                }
                let mut ids = RandomIds(&e.shell);
                // Under its parent again, if that's still there.
                let under = self.fields(&under).map(|_| under.as_str());
                let back = run(move_tree(
                    e,
                    &id,
                    &list,
                    under,
                    &mut NoMoved,
                    None,
                    &mut ids,
                ));
                let back = back.map_err(say)?;
                // (Only what differs, as the core's Undo does it.)
                let now = self.fields(&back).unwrap_or_default();
                let was = was.into_iter();
                let was: Obj = was
                    .filter(|(k, v)| now.get(k).unwrap_or(&Value::Null) != v)
                    .collect();
                if !was.is_empty() {
                    run(update_items(e, vec![(back, was)], false)).map_err(say)?;
                }
            }
            Some(Back::Copied(ids)) => run(take_back_copy(e, &ids)).map_err(say)?,
            Some(Back::Repeated(id, before, copy)) => {
                run(undo_complete(e, &id, &before, &copy)).map_err(say)?;
            }
            Some(Back::Line(line)) => {
                let Some((id, _)) = self.task(&self.ids.t) else {
                    return Ok(false);
                };
                return self.change_line(&id, &Change::Restore { line }, now);
            }
            Some(Back::Comment(id)) => {
                if self.fields(&id).is_none() {
                    return Ok(false);
                }
                run(delete_comment(e, &id, Value::Null)).map_err(say)?;
            }
            Some(Back::File(file)) => {
                let Some((id, _)) = self.task(&self.ids.t) else {
                    return Ok(false);
                };
                run(set_attachment_deleted(e, &id, &file, None, now)).map_err(say)?;
            }
            Some(Back::List(id)) => {
                if self.fields(&id).is_none() {
                    return Ok(false);
                }
                run(update_list(e, &id, none("deletedAt"))).map_err(say)?;
            }
            Some(Back::Section(id)) => {
                if self.fields(&id).is_none() {
                    return Ok(false);
                }
                run(update_section(e, &id, none("deletedAt"))).map_err(say)?;
            }
            Some(Back::ToRoutine(routine, ids)) => {
                let mut left = Vec::new();
                for id in ids {
                    if let Some((id, _)) = self.task(&id) {
                        left.push((id, none("deletedAt")));
                    }
                }
                run(update_items(e, left, false)).map_err(say)?;
                let at = iso_string(now).map_err(say)?;
                let gone = obj(json!({ "deletedAt": at }));
                run(update_habit(e, &routine, &gone)).map_err(say)?;
            }
        }
        Ok(true)
    }

    /// Does the action named `name`. False when there's nothing to do it to, or it would change
    /// nothing: the app doesn't offer it then.
    pub fn act(&mut self, name: &str) -> Done {
        let now = self.world.tick();
        if name == "undo" {
            return self.undo(now);
        }
        match name.get(..2) {
            Some("l-" | "s-") => return self.act_on_list(name, now),
            Some("r-") => return self.act_on_routine(name, now),
            _ => {}
        }
        let sub = name.starts_with("sub-");
        let target = if sub { &self.ids.u } else { &self.ids.t };
        let Some((id, f)) = self.task(target) else {
            return Ok(false);
        };
        if sub {
            self.act_on_subtask(name, &id, &f, now)
        } else {
            self.act_on_task(name, &id, &f, now)
        }
    }

    fn act_on_subtask(&mut self, name: &str, id: &str, f: &Obj, now: f64) -> Done {
        match name {
            "sub-title" => self.act_on_task("title", id, f, now),
            "sub-body" => self.act_on_task("body+", id, f, now),
            "sub-trash" => self.act_on_task("trash", id, f, now),
            "sub-move" => self.act_on_task("move", id, f, now),
            "sub-unnest" => self.act_on_task("unnest", id, f, now),
            "sub-complete" => self.act_on_task("complete", id, f, now),
            _ => Err(format!("unknown action {name}")),
        }
    }

    #[expect(clippy::too_many_lines, reason = "one arm per action")]
    fn act_on_task(&mut self, name: &str, id: &str, f: &Obj, now: f64) -> Done {
        let e = self.engine;
        let at = iso_string(now).map_err(say)?;
        let body = text(f, "body");
        let open = !truthy(f, "completedAt");
        let is_note = text(f, "kind") == "note";
        let trashed = truthy(f, "deletedAt");
        let listed = truthy(f, "checklistMode") && !is_note;
        // In the trash a task offers Restore and Delete forever; its card can still be open on a
        // device where it was live a moment ago, but not in the trash.
        if trashed && !matches!(name, "restore" | "purge") {
            return Ok(false);
        }
        match name {
            "title" => {
                // The same task, moved or not.
                let first = f.get("formerIds").and_then(|ids| ids.get(0)?.as_str());
                let word = self.word(&format!("title {}", first.unwrap_or(id)));
                let title = format!("{} {word}", text(f, "title"));
                run(update_item(e, id, obj(json!({ "title": title })))).map_err(say)?;
                Ok(true)
            }
            "body+" => {
                let word = self.word("");
                let sep = if body.is_empty() { "" } else { "\n" };
                self.notes(id, &body, &format!("{body}{sep}{word}"))
            }
            "body-top" => {
                let word = self.word("");
                self.notes(id, &body, &format!("{word}\n{body}"))
            }
            "body~" => {
                if !body.contains("nbb") {
                    return Ok(false);
                }
                let word = self.word("");
                self.notes(id, &body, &body.replacen("nbb", &format!("nbb {word}"), 1))
            }
            "body-" => {
                let lines: Vec<&str> = body.split('\n').filter(|l| !l.contains("nbb")).collect();
                self.notes(id, &body, &lines.join("\n"))
            }
            "body0" => self.notes(id, &body, ""),
            "complete" | "wontdo" => {
                if !open || is_note {
                    return Ok(false);
                }
                let copy = run(complete_item(e, id, now, name == "wontdo", &Utc)).map_err(say)?;
                self.back = Some(match copy {
                    Some(copy) => {
                        let back = [
                            "start",
                            "deadline",
                            "repeat",
                            "repeatEnd",
                            "snoozedUntil",
                            "checklist",
                        ];
                        let was = |k: &str| (k.into(), f.get(k).cloned().unwrap_or(Value::Null));
                        Back::Repeated(id.into(), back.map(was).into_iter().collect(), copy)
                    }
                    None => Back::Fields(vec![(id.into(), obj(json!({ "completedAt": null })))]),
                });
                Ok(true)
            }
            "reopen" => {
                if open {
                    return Ok(false);
                }
                self.set(id, f, json!({ "completedAt": null }))
            }
            "skip" => Ok(open && !is_note && run(skip_item(e, id, now, &Utc)).map_err(say)?),
            "trash" => {
                let ids = run(trash_tree(e, id, now)).map_err(say)?;
                let back = |id| (id, obj(json!({ "deletedAt": null })));
                self.back = Some(Back::Fields(ids.into_iter().map(back).collect()));
                Ok(true)
            }
            "restore" => {
                if !trashed {
                    return Ok(false);
                }
                let done = run(restore_item(e, id, &mut NoMoved)).map_err(say)?;
                let moved = done.as_ref().filter(|d| d.inbox.is_some());
                self.back = moved.map(|d| Back::Restored(d.id.clone()));
                Ok(done.is_some())
            }
            "purge" => {
                if !trashed {
                    return Ok(false);
                }
                let mut ids = vec![id.to_owned()];
                ids.extend(run(descendant_ids(e, id)).map_err(say)?);
                ids.dedup();
                run(purge_items(e, &ids)).map_err(say)?;
                Ok(true)
            }
            "move" => self.move_to(id, f, &self.ids.l2.clone(), None),
            "move-inbox" => self.move_to(id, f, &self.ids.inbox.clone(), None),
            "move-under" => {
                let y = self.ids.y.clone();
                let under = self.fields(&y).is_some();
                self.move_to(id, f, &self.ids.l2.clone(), under.then_some(y.as_str()))
            }
            "section" => {
                if self.list_of(id) != self.ids.l1 {
                    return Ok(false);
                }
                self.set(id, f, json!({ "section": self.ids.s2, "parent": null }))
            }
            "nest" => {
                let Some((x, of)) = self.task(&self.ids.x) else {
                    return Ok(false);
                };
                if self.list_of(id) != self.list_of(&x) || truthy(&of, "deletedAt") {
                    return Ok(false);
                }
                let section = of.get("section").cloned().unwrap_or(Value::Null);
                self.set(id, f, json!({ "parent": x, "section": section }))
            }
            "unnest" => {
                if !truthy(f, "parent") {
                    return Ok(false);
                }
                let above = self.fields(&text(f, "parent")).unwrap_or_default();
                let section = above.get("section").cloned().unwrap_or(Value::Null);
                let top =
                    json!({ "parent": null, "section": section, "order": "a5", "pinnedAt": null });
                self.set(id, f, top)
            }
            "order" => self.set(id, f, json!({ "order": format!("a{}", 6 + self.device) })),
            "duplicate" => {
                let copy = run(duplicate_item(e, id, None)).map_err(say)?.0;
                let mut ids = run(descendant_ids(e, &copy)).map_err(say)?;
                if !ids.contains(&copy) {
                    ids.insert(0, copy);
                }
                self.back = Some(Back::Copied(ids));
                Ok(true)
            }
            "note" | "task" => {
                if !open || is_note == (name == "note") {
                    return Ok(false);
                }
                self.set(id, f, json!({ "kind": name }))
            }
            "date" => {
                let start =
                    json!({ "date": format!("2026-01-0{}", 1 + self.device), "time": null });
                self.set(id, f, json!({ "start": start, "snoozedUntil": null }))
            }
            "repeat" => {
                if truthy(f, "repeat") {
                    return Ok(false);
                }
                let start = json!({ "date": "2025-12-23", "time": null });
                let repeat = json!({ "freq": "daily", "interval": 1 });
                self.set(id, f, json!({ "start": start, "repeat": repeat }))
            }
            "pin" => self.set(id, f, json!({ "pinnedAt": at })),
            "priority" => self.set(id, f, json!({ "priority": 1 + self.device })),
            "tag" => self.set(id, f, json!({ "tags": [format!("t{}", self.device)] })),
            "assign" => self.set(id, f, json!({ "assignee": me() })),
            "routine" => {
                if !truthy(f, "repeat") || !open {
                    return Ok(false);
                }
                let often = json!({ "type": "every", "n": 1, "unit": "day", "from": "schedule" });
                let values = json!({
                    "name": text(f, "title"), "kind": "build", "often": often, "amount": null,
                    "reminders": [], "order": "a1", "startDate": "2025-12-23",
                });
                let routine = run(create_habit(e, &obj(values), None)).map_err(say)?;
                let gone = run(trash_tree(e, id, now)).map_err(say)?;
                self.back = Some(Back::ToRoutine(routine, gone));
                Ok(true)
            }
            "line+" => {
                if !listed {
                    return Ok(false);
                }
                let text = self.word("");
                let add = Change::Add {
                    text,
                    after: None,
                    line: None,
                };
                self.change_line(id, &add, now)
            }
            "line~" | "line-tick" | "line-move" | "line-" => {
                let lines = Self::lines(f);
                let Some((line, was)) = lines.first().filter(|_| listed).cloned() else {
                    return Ok(false);
                };
                let c = match name {
                    "line~" => {
                        let word = self.word(&format!("line {line}"));
                        let text = format!("{was} {word}");
                        Change::Edit { line, text }
                    }
                    "line-tick" => Change::Tick { line, done: true },
                    "line-move" => Change::Move { line, to: 1 },
                    _ => {
                        self.back = Some(Back::Line(line.clone()));
                        Change::Delete { line }
                    }
                };
                self.change_line(id, &c, now)
            }
            "comment+" => {
                let word = self.word("");
                let values = CommentValues {
                    body: Some(json!(word)),
                    author: Some(json!(me())),
                    ..CommentValues::default()
                };
                run(create_comment(e, id, values, &at)).map_err(say)?;
                Ok(true)
            }
            "comment~" | "comment-" => {
                // The comment as it is now: a move gave it another ID.
                let Some((c, was, made)) = self.first_comment(id) else {
                    return Ok(false);
                };
                if name == "comment-" {
                    run(delete_comment(e, &c, json!(at))).map_err(say)?;
                    self.back = Some(Back::Comment(c));
                    return Ok(true);
                }
                let word = self.word(&format!("comment {made}"));
                let body = json!(format!("{was} {word}"));
                run(edit_comment(e, &c, body, json!(at), Some(&was))).map_err(say)?;
                Ok(true)
            }
            "file+" => {
                let word = self.word("");
                let list = self.list_of(id);
                let file = format!("0000000{}-0000-4000-9000-00000000f11e", self.typed.len())
                    .replacen('0', &self.device.to_string(), 1);
                let name = format!("{word}.txt");
                let key = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
                let added = record_attachment(
                    e,
                    &list,
                    id,
                    &file,
                    &name,
                    "text/plain",
                    5,
                    key,
                    None,
                    &[],
                    now,
                );
                run(added).map_err(say)?;
                Ok(true)
            }
            "file-" => {
                let files = f.get("attachments").and_then(Value::as_object);
                let mut files = files.into_iter().flatten();
                let live = files.find(|(_, a)| a["fields"]["deletedAt"].is_null());
                let Some(file) = live.map(|(id, _)| id.clone()) else {
                    return Ok(false);
                };
                run(set_attachment_deleted(e, id, &file, Some(&at), now)).map_err(say)?;
                self.back = Some(Back::File(file));
                Ok(true)
            }
            "subtask+" => {
                let word = self.word("");
                let values = json!({
                    "title": word, "parent": id, "order": "a3", "kind": "task",
                    "section": f.get("section").cloned().unwrap_or(Value::Null),
                });
                let list = self.list_of(id);
                run(create_item(e, &list, &obj(values), None)).map_err(say)?;
                Ok(true)
            }
            _ => Err(format!("unknown action {name}")),
        }
    }

    /// The first live comment on a task here, what it says, and when it was written.
    fn first_comment(&self, id: &str) -> Option<(String, String, String)> {
        let below = run(self.engine.storage.children_of(&[id.to_owned()]));
        below.unwrap().into_iter().find_map(|r| {
            let p = r.payload.as_ref()?;
            let f = p.get("fields")?.as_object()?;
            (p["type"] == "comment" && !truthy(f, "deletedAt"))
                .then(|| (r.id.clone(), text(f, "body"), text(f, "createdAt")))
        })
    }

    fn act_on_list(&mut self, name: &str, now: f64) -> Done {
        let e = self.engine;
        let l = self.ids.l1.clone();
        let at = iso_string(now).map_err(say)?;
        let Some(f) = self.fields(&l) else {
            return Ok(false);
        };
        let trashed = truthy(&f, "deletedAt");
        if trashed != matches!(name, "l-restore" | "l-purge") {
            return Ok(false);
        }
        let section = self.fields(&self.ids.s1);
        let list = |changes: Value| -> Done {
            run(update_list(e, &l, obj(changes))).map_err(say)?;
            Ok(true)
        };
        match name {
            "l-name" => {
                let word = self.word(&format!("name {l}"));
                list(json!({ "name": format!("{} {word}", text(&f, "name")) }))
            }
            "l-desc" => {
                let was = text(&f, "description");
                let word = self.word("");
                let changes = obj(json!({ "description": format!("{was}\n{word}") }));
                run(update_list_typed(e, &l, changes, &was)).map_err(say)?;
                Ok(true)
            }
            "l-look" => list(json!({ "color": "red", "icon": format!("i{}", self.device) })),
            "l-archive" => list(json!({ "archivedAt": at })),
            "l-trash" => {
                run(delete_list(e, &l, now)).map_err(say)?;
                self.back = Some(Back::List(l.clone()));
                Ok(true)
            }
            "l-restore" => list(json!({ "deletedAt": null })),
            "l-purge" => {
                run(purge_list(e, &l)).map_err(say)?;
                Ok(true)
            }
            "l-duplicate" => {
                let values = obj(json!({ "name": "copy", "order": "a8" }));
                run(duplicate_list(e, &l, &values, "2025-12-23")).map_err(say)?;
                Ok(true)
            }
            "l-area" => list(json!({ "parent": self.ids.l2 })),
            "s-add" => {
                let word = self.word("");
                let values = obj(json!({ "name": word, "order": "a7" }));
                run(create_section(e, &l, &values, None)).map_err(say)?;
                Ok(true)
            }
            "s-name" | "s-order" | "s-delete" => {
                let Some(s) = section.filter(|s| !truthy(s, "deletedAt")) else {
                    return Ok(false);
                };
                let id = self.ids.s1.clone();
                if name == "s-delete" {
                    run(delete_section(e, &id, now)).map_err(say)?;
                    self.back = Some(Back::Section(id));
                    return Ok(true);
                }
                let changes = if name == "s-name" {
                    let word = self.word(&format!("name {id}"));
                    json!({ "name": format!("{} {word}", text(&s, "name")) })
                } else {
                    json!({ "order": format!("a{}", 6 + self.device) })
                };
                run(update_section(e, &id, obj(changes))).map_err(say)?;
                Ok(true)
            }
            _ => Err(format!("unknown action {name}")),
        }
    }

    /// The routine here: the one the case starts with, or what this device's user moved it to.
    fn routine(&self) -> Option<(String, Obj)> {
        let first = &self.ids.routine;
        if let Some(f) = self.fields(first) {
            return Some((first.clone(), f));
        }
        let all = run(self.engine.storage.all());
        all.unwrap().into_iter().find_map(|r| {
            let p = r.payload.as_ref()?;
            (p["type"] == "habit").then_some(())?;
            Some((r.id.clone(), p.get("fields")?.as_object()?.clone()))
        })
    }

    fn act_on_routine(&mut self, name: &str, now: f64) -> Done {
        let e = self.engine;
        let at = iso_string(now).map_err(say)?;
        let Some((id, f)) = self.routine() else {
            return Ok(false);
        };
        if truthy(&f, "deletedAt") != matches!(name, "r-restore" | "r-purge") {
            return Ok(false);
        }
        let save = |changes: Value| -> Done {
            run(update_habit(e, &id, &obj(changes))).map_err(say)?;
            Ok(true)
        };
        match name {
            "r-name" => {
                let word = self.word("name routine");
                save(json!({ "name": format!("{} {word}", text(&f, "name")) }))
            }
            "r-desc" => {
                let was = text(&f, "description");
                let word = self.word("");
                let changes = obj(json!({ "description": format!("{was}\n{word}") }));
                run(update_habit_typed(e, &id, &changes, &was)).map_err(say)?;
                Ok(true)
            }
            "r-often" => save(json!({ "often":
                { "type": "every", "n": 2 + self.device, "unit": "day", "from": "schedule" } })),
            "r-check" => {
                let day = format!("2025-12-2{}", 1 + self.device);
                self.typed.push(Typed {
                    word: day.clone(),
                    device: self.device,
                    slot: String::new(),
                });
                let change = obj(json!({ "count": 1 }));
                run(set_checkin(e, &id, &day, &change)).map_err(say)?;
                Ok(true)
            }
            "r-archive" => save(json!({ "archivedAt": at })),
            "r-trash" => save(json!({ "deletedAt": at })),
            "r-restore" => save(json!({ "deletedAt": null })),
            "r-purge" => {
                run(purge_items(e, std::slice::from_ref(&id))).map_err(say)?;
                Ok(true)
            }
            _ => Err(format!("unknown action {name}")),
        }
    }
}
