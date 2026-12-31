//! Shopping lists (MwduwHc4, docs/decisions/shopping-lists.md): the records' side of
//! [`crate::shopping`]. What's added without a section goes under its group of the shop, a move is
//! remembered for the list, and what's often bought can be bought again.
//!
//! All of it is in the list's own records, encrypted like the rest, and unknown to older apps,
//! which keep it and show the groups as the sections they are:
//! - the list's `shopping` (`{ on, round }`), a `word:<key>` for each thing learned (a group's
//!   key, a section's ID, or `""` for none), and `group:<key>` = `"off"` for a group someone
//!   deleted, so nobody makes it again;
//! - a section's `group`: which group it is, whatever it's called now; and `kept` on one that was
//!   there before, which turning it off leaves alone.
//!
//! The groups are made when it's turned on (a screen shows those with something in them), and one
//! that's missing when something goes there, under an ID made from the list's key
//! ([`record_ids::shopping_section`]): two people adding offline make the same one. New here, with
//! no TS twin.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::{Value, json};

use super::lists::section_payload;
use super::subtask_sections::just_after;
use super::write::key_id_for;
use super::{Result, fail, fields_of, iso_string, parse_date, str_field, truthy, type_of};
use crate::keys::record_ids;
use crate::merge::{Obj, set_fields, time_of};
use crate::order::order_between;
use crate::rekey::ListKey;
use crate::shopping::{
    GROUPS, Group, Lookup, OTHER, WordList, group_named, group_of, read, same_word, singulars,
};
use crate::sorted::CollectSorted as _;
use crate::sync::engine::{EngineError, RecordRef, SyncEngine};
use crate::sync::shell::Shell;
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;

/// The list's field that says it's a shopping list.
pub const SHOPPING: &str = "shopping";
/// A section's field: it was there before it became a group.
pub const KEPT: &str = "kept";
/// Before a thing's key: the list's field with where it goes.
pub const WORD: &str = "word:";
/// Before a group's key: the list's field that says someone deleted it.
pub const GROUP: &str = "group:";
/// How many things a list learns: its record stays small however long it's used.
const MOST_WORDS: usize = 500;
/// How many things [`often_bought`] gives.
const MOST_OFTEN: usize = 6;

/// Whether a list's fields say it's a shopping list.
#[must_use]
pub fn is_shopping(list: &Obj) -> bool {
    list.get(SHOPPING)
        .and_then(Value::as_object)
        .is_some_and(|s| s.get("on") == Some(&Value::Bool(true)))
}

/// Whether a list's field is a shopping list's own note: nothing a screen shows.
#[must_use]
pub fn is_note(field: &str) -> bool {
    field.starts_with(WORD) || field.starts_with(GROUP)
}

/// How often it was turned on.
fn round_of(list: &Obj) -> u64 {
    list.get(SHOPPING)
        .and_then(|s| s.get("round"))
        .and_then(Value::as_u64)
        .unwrap_or(0)
}

/// A section of the list, not deleted: its ID and fields, as [`section_payload`] takes them.
type Section = (String, Obj);

/// Which group a section is.
fn group_in((_, f): &Section) -> Option<&str> {
    str_field(f, "group")
}

fn order_in((_, f): &Section) -> Option<&str> {
    str_field(f, "order")
}

/// Whether an item is something to buy by itself: a task, not a note, a subtask or trash.
fn to_buy(f: &Obj) -> bool {
    !truthy(f.get("deletedAt"))
        && !truthy(f.get("parent"))
        && str_field(f, "kind").unwrap_or("task") == "task"
}

/// Times before this one (2 ms of the clock) are [`just_after`] never.
const A_PERSONS: &str = "000000002";

/// Whether nobody ever gave an item a section: never set, or only taken back by an Undo, which
/// stamps it just after never too ([`just_after`]).
fn never_placed(p: &Obj) -> bool {
    !truthy(fields_of(p).get("section")) && time_of(p, "section").as_str() < A_PERSONS
}

/// These fields.
fn fields(of: &[(&str, Value)]) -> Obj {
    let mut fields = Obj::new();
    for (k, v) in of {
        put(&mut fields, k, v.clone());
    }
    fields
}

/// Sets one. (Its own function, never inlined: each `insert` is code of its own.)
#[inline(never)]
fn put(fields: &mut Obj, name: &str, value: Value) {
    fields.insert(name.to_owned(), value);
}

/// How a write does what it does to one of the list's records.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum How {
    /// Sets the fields.
    Set,
    /// Sets them just after what's there was set ([`just_after`]): a move made
    /// meanwhile on another device holds.
    After,
    /// [`How::After`] for an item nobody gave a section ([`never_placed`]); one someone did by
    /// now stays there.
    Sort,
    /// Makes a group's section of them ([`made_or_back`]).
    Make,
}

/// Records and what's done to them, with which fields. As data, so everything here is written by
/// one function ([`Shop::write`]): the core has little room.
type Changes = Vec<(String, How, Obj)>;

/// A record with `fields` set, from `cur`; `now`, the device and `next` are the clock.
fn changed(
    how: How,
    fields: &Obj,
    cur: Option<&Obj>,
    (now, device): (&str, &str),
    next: &mut dyn FnMut(&str) -> String,
) -> Result<Obj> {
    if how == How::Make {
        return made_or_back(cur, &section_payload(fields, now), next);
    }
    let cur = cur.ok_or_else(|| EngineError::Went("No record".to_owned()))?;
    if how == How::Sort && !never_placed(cur) {
        return Ok(cur.clone());
    }
    let mut to: Vec<(String, Option<Value>)> = Vec::new();
    for (k, v) in fields {
        let mut v = v.clone();
        if k == SHOPPING {
            // Never a lower round than it has by now: a sync may have brought a newer one since the
            // list was read, and its groups' IDs are used up.
            let round = round_of(fields).max(round_of(fields_of(cur)));
            v = json!({ "on": is_shopping(fields), "round": round });
        }
        to.push((k.clone(), Some(v)));
    }
    let mut stamp = |p: &str| {
        if how == How::Set {
            next(p)
        } else {
            just_after(p, device).unwrap_or_else(|_| now.to_owned())
        }
    };
    Ok(set_fields(cur, &to, &mut stamp)?)
}

/// A list as sorting needs it.
struct Shop {
    list_id: String,
    key_id: String,
    fields: Obj,
    /// Its sections, as the list shows them.
    sections: Vec<Section>,
    /// Groups whose section was deleted since it's a shopping list, to be noted in it: they're in
    /// `fields` already.
    off: Obj,
    /// What it learned, by each other singular of the key.
    ones: Obj,
    /// The last order in the sections something was put last in ([`Shop::at_end`]).
    last: Obj,
    /// Its records.
    records: Vec<LocalRecord>,
    /// Its ID key ([`Shop::with_key`]): groups are made with it.
    id_key: Option<ListKey>,
    /// Groups made meanwhile, to be written ([`How::Make`]).
    made: Changes,
    german: bool,
}

impl Shop {
    /// The list's records; without those done long ago unless `whole` (a list's history is long,
    /// and adding shouldn't read it). None for one that isn't here.
    async fn load<St: StorageAdapter, T: Transport, Sh: Shell>(
        engine: &SyncEngine<St, T, Sh>,
        list_id: &str,
        whole: bool,
    ) -> Result<Option<Self>> {
        let key_id = key_id_for(engine, list_id).await?;
        let records = if whole {
            engine.storage.by_space(list_id).await?
        } else {
            engine.storage.hot_of(list_id).await?
        };
        Ok(Self::read(
            list_id,
            key_id,
            records,
            engine.shopping_words().as_ref(),
        ))
    }

    /// [`Shop::load`]'s work, on the records.
    fn read(
        list_id: &str,
        key_id: String,
        records: Vec<LocalRecord>,
        words: Option<&WordList>,
    ) -> Option<Self> {
        let list = records.iter().find(|r| r.id == list_id)?.payload.as_ref()?;
        if type_of(list) != "list" {
            return None;
        }
        let since = time_of(list, SHOPPING);
        let mut shop = Self {
            list_id: list_id.to_owned(),
            key_id,
            fields: fields_of(list).clone(),
            sections: Vec::new(),
            off: Obj::new(),
            ones: Obj::new(),
            last: Obj::new(),
            records,
            id_key: None,
            made: Vec::new(),
            german: false,
        };
        let mut dead: Vec<Section> = Vec::new();
        for r in &shop.records {
            let Some(p) = r.payload.as_ref().filter(|p| type_of(p) == "section") else {
                continue;
            };
            let section = (r.id.clone(), fields_of(p).clone());
            if !truthy(section.1.get("deletedAt")) {
                Self::add_section(&mut shop.sections, section);
            } else if time_of(p, "deletedAt") <= since {
                dead.push(section);
            } else if let Some(group) = group_in(&section) {
                let name = [GROUP, group].concat();
                if str_field(&shop.fields, &name) != Some("off") {
                    put(&mut shop.fields, &name, json!("off"));
                    put(&mut shop.off, &name, json!("off"));
                }
            }
        }
        // What it has learned goes for what each word is one or several of, too.
        for (name, value) in &shop.fields {
            if let (Some(key), Some(words)) = (name.strip_prefix(WORD), words)
                && value.is_string()
            {
                for one in words.singulars(key) {
                    if !shop.ones.contains_key(&one) {
                        put(&mut shop.ones, &one, value.clone());
                    }
                }
            }
        }
        // A group that went as someone turned it off or took it back, while another turned it on:
        // it's on, so one with something in it is there again.
        for s in dead {
            if is_shopping(&shop.fields)
                && let Some(group) = group_in(&s)
                && shop.there(group).is_none()
                && !shop.is_gone(group)
                && shop.in_section(&s.0).next().is_some()
            {
                shop.made.push((s.0.clone(), How::Make, Obj::new()));
                Self::add_section(&mut shop.sections, s);
            }
        }
        Some(shop)
    }

    /// Its items: their IDs and payloads.
    fn items(&self) -> impl Iterator<Item = (&str, &Obj)> {
        self.records.iter().filter_map(|r| {
            let p = r.payload.as_ref()?;
            (type_of(p) == "item").then_some((r.id.as_str(), p))
        })
    }

    /// The orders of what's in this section.
    fn in_section(&self, section: &str) -> impl Iterator<Item = &str> {
        self.items().filter_map(move |(_, p)| {
            let f = fields_of(p);
            let here = str_field(f, "section") == Some(section) && !truthy(f.get("deletedAt"));
            str_field(f, "order").filter(|_| here)
        })
    }

    /// A section, in its place among them as the list shows them. (Sorting them all takes 8 KB
    /// more code.)
    fn add_section(sections: &mut Vec<Section>, section: Section) {
        let key = (order_in(&section), &section.0);
        let after = sections.iter().position(|s| (order_in(s), &s.0) > key);
        sections.insert(after.unwrap_or(sections.len()), section);
    }

    /// The section a place means, if it's there: the one with this ID, else this group's.
    fn there(&self, place: &str) -> Option<&Section> {
        let mut sections = self.sections.iter();
        (sections.clone().find(|s| s.0 == place))
            .or_else(|| sections.find(|s| group_in(s) == Some(place)))
    }

    /// Whether someone deleted the group's section.
    fn is_gone(&self, group: &str) -> bool {
        str_field(&self.fields, &[GROUP, group].concat()) == Some("off")
    }

    /// Where a thing goes: a group's key, a section's ID, or `""`; none if nobody knows. A learned
    /// place that's gone counts as none.
    fn place(&self, title: &str, words: &dyn Lookup) -> Option<String> {
        words.place(title, &|key| {
            let place = str_field(&self.fields, &[WORD, key].concat())
                .or_else(|| str_field(&self.ones, key))?;
            let known =
                place.is_empty() || group_of(place).is_some() || self.there(place).is_some();
            known.then(|| place.to_owned())
        })
    }

    /// The section a thing goes to, Other if nobody knows ([`Shop::section_for`]).
    fn sort(&mut self, title: &str, words: &dyn Lookup) -> Option<String> {
        let place = self.place(title, words);
        self.section_for(place.as_deref().unwrap_or(OTHER))
    }

    /// Where a new group goes: after the nearest one that comes before it in most shops, else
    /// before the nearest after it; Other, and one with none of them there, last.
    fn order_for(&self, at: usize) -> String {
        // Of two sections of one group: after the last, before the first.
        let (mut nearest, mut to) = (usize::MAX, self.sections.len());
        for (i, s) in self.sections.iter().enumerate() {
            let Some((g, _)) = group_in(s).and_then(group_of) else {
                continue;
            };
            let (far, there) = if g < at {
                (at - g, i + 1)
            } else {
                (GROUPS.len() + g, i)
            };
            if at + 1 < GROUPS.len() && (far < nearest || (far == nearest && g < at)) {
                (nearest, to) = (far, there);
            }
        }
        let order = |i: usize| self.sections.get(i).and_then(order_in);
        let (from, to) = (to.checked_sub(1).and_then(order), order(to));
        order_between(from, to)
            .or_else(|_| order_between(from, None))
            .unwrap_or_else(|_| from.unwrap_or_default().to_owned())
    }

    /// Reads the list's ID key and the app's language, for [`Shop::section_for`].
    async fn with_key<St: StorageAdapter, T: Transport, Sh: Shell>(
        &mut self,
        engine: &SyncEngine<St, T, Sh>,
    ) -> Result<()> {
        self.id_key = engine.list_id_key(&self.list_id, true).await?;
        self.german = engine.german();
        Ok(())
    }

    /// The ID of the section a place means; a group's is made when it isn't there. None: no
    /// section, or no key yet: the next look finds it.
    fn section_for(&mut self, place: &str) -> Option<String> {
        if place.is_empty() {
            return None;
        }
        if let Some((id, _)) = self.there(place) {
            return Some(id.clone());
        }
        if self.is_gone(place) {
            return (place != OTHER).then(|| self.section_for(OTHER)).flatten();
        }
        let (at, group) = group_of(place)?;
        let key = self.id_key.as_ref()?;
        let id = record_ids::shopping_section(key, group.key, round_of(&self.fields)).ok()?;
        let made = fields(&[
            ("name", json!(if self.german { group.de } else { group.en })),
            ("order", json!(self.order_for(at))),
            ("group", json!(group.key)),
        ]);
        self.made.push((id.clone(), How::Make, made.clone()));
        Self::add_section(&mut self.sections, (id.clone(), made));
        Some(id)
    }

    /// The order that puts something last in a section.
    fn at_end(&mut self, section: &str) -> Result<String> {
        let last = str_field(&self.last, section).or_else(|| self.in_section(section).max());
        let order =
            order_between(last.filter(|l| !l.is_empty()), None).map_err(|e| fail(e.to_string()))?;
        self.last.insert(section.to_owned(), json!(order));
        Ok(order)
    }

    fn record_ref(&self, id: &str) -> RecordRef {
        RecordRef {
            space_id: self.list_id.clone(),
            id: id.to_owned(),
            key_id: self.key_id.clone(),
        }
    }

    /// What sorts the list: items nobody gave a section, each with its group, and a note of the
    /// groups someone deleted.
    fn sorted(&mut self, words: &dyn Lookup) -> Changes {
        let mut never: Changes = Vec::new();
        for r in std::mem::take(&mut self.records) {
            let Some(p) = r.payload.filter(|p| type_of(p) == "item") else {
                continue;
            };
            let f = fields_of(&p);
            if to_buy(f)
                && !truthy(f.get("completedAt"))
                && never_placed(&p)
                && let Some(section) = self.sort(str_field(f, "title").unwrap_or(""), words)
            {
                never.push((r.id, How::Sort, fields(&[("section", json!(section))])));
            }
        }
        let mut changes = std::mem::take(&mut self.made);
        changes.append(&mut never);
        changes.push((
            self.list_id.clone(),
            How::Set,
            std::mem::take(&mut self.off),
        ));
        changes
    }

    /// What the list learns from where these items were put: only what it wouldn't know without.
    fn lesson(&self, words: &dyn Lookup, moves: &[Moved]) -> Changes {
        let mut count = self.fields.keys().filter(|k| k.starts_with(WORD)).count();
        let mut lesson = Obj::new();
        for (list, was, f) in moves {
            let to = str_field(f, "section").unwrap_or("");
            // In a section that's gone is in none: put in order there, it isn't moved.
            let was_there = self.sections.iter().any(|s| s.0 == *was)
                && self.made.iter().all(|(made, ..)| made != was);
            if *list != self.list_id || to == if was_there { was } else { "" } {
                continue;
            }
            let title = str_field(f, "title").unwrap_or("");
            let Some(key) = words.key(title) else {
                continue;
            };
            let to = match self.sections.iter().find(|s| s.0 == to) {
                Some(s) => group_in(s).unwrap_or(to),
                None if to.is_empty() => "",
                None => continue,
            };
            let name = [WORD, &key].concat();
            if !lesson.contains_key(&name) && !self.fields.contains_key(&name) {
                if self.place(title, words).as_deref() == Some(to) || count >= MOST_WORDS {
                    continue;
                }
                count += 1;
            }
            put(&mut lesson, &name, json!(to));
        }
        vec![(self.list_id.clone(), How::Set, lesson)]
    }

    /// Writes these at once.
    async fn write<St: StorageAdapter, T: Transport, Sh: Shell>(
        &self,
        engine: &SyncEngine<St, T, Sh>,
        mut changes: Changes,
    ) -> Result<()> {
        changes.retain(|(_, how, fields)| *how == How::Make || !fields.is_empty());
        if changes.is_empty() {
            return Ok(());
        }
        let refs: Vec<RecordRef> = changes.iter().map(|c| self.record_ref(&c.0)).collect();
        let (now, device) = (engine.now(), engine.device());
        let next = engine.edit_clock();
        // They're asked for in this order: the next one is looked at first.
        let mut at = 0;
        let write = |cur: Option<&Obj>, r: &RecordRef| {
            let next_one = changes.get(at).filter(|c| c.0 == r.id);
            at += 1;
            let change = next_one.or_else(|| changes.iter().find(|c| c.0 == r.id));
            let (_, how, fields) = change.ok_or_else(|| fail(format!("No record {}", r.id)))?;
            changed(*how, fields, cur, (&now, &device), &mut |p| next(p))
        };
        engine.write_many(&refs, write, false).await?;
        engine.wrote_beside(refs.into_iter().map(|r| r.id));
        Ok(())
    }
}

/// A group's section: `made` when there's none, else the one there, no longer deleted.
pub(super) fn made_or_back(
    cur: Option<&Obj>,
    made: &Obj,
    next: &mut dyn FnMut(&str) -> String,
) -> Result<Obj> {
    match cur {
        Some(c) if truthy(fields_of(c).get("deletedAt")) => {
            let back = [("deletedAt".to_owned(), Some(Value::Null))];
            Ok(set_fields(c, &back, next)?)
        }
        Some(c) => Ok(c.clone()),
        None => Ok(made.clone()),
    }
}

/// What comes with a change that's written or will be: a failure is only told of, and what it
/// leaves undone waits for the next look.
fn beside<St: StorageAdapter, T: Transport, Sh: Shell, V>(
    engine: &SyncEngine<St, T, Sh>,
    done: Result<V>,
) -> Option<V> {
    done.map_err(|e| engine.shell.warn(&format!("a shopping list waits: {e}")))
        .ok()
}

/// The words, when they're here and it's a shopping list.
async fn shopping_list<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) -> Result<Option<WordList>> {
    let Some(words) = engine.shopping_words() else {
        return Ok(None);
    };
    let list = engine.storage.get(list_id).await?;
    let on = list
        .and_then(|r| r.payload)
        .is_some_and(|p| type_of(&p) == "list" && is_shopping(fields_of(&p)));
    Ok(on.then_some(words))
}

/// A new item for a list, with the sections to be made with it: what's added to a shopping list
/// without a section goes under its group, at its end. None: as it is.
pub(super) struct Placed {
    /// The item's values.
    pub values: Obj,
    /// The groups made for it.
    pub sections: Vec<(RecordRef, Obj)>,
}

/// [`Placed`] for a new item. It's added whatever fails here: the next look sorts it.
pub(super) async fn placed<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    values: &Obj,
) -> Option<Placed> {
    beside(engine, place_new(engine, list_id, values).await).flatten()
}

/// [`placed`], or why not.
async fn place_new<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    values: &Obj,
) -> Result<Option<Placed>> {
    if !to_buy(values) || truthy(values.get("completedAt")) {
        return Ok(None);
    }
    let Some(words) = shopping_list(engine, list_id).await? else {
        return Ok(None);
    };
    let Some(mut shop) = Shop::load(engine, list_id, false).await? else {
        return Ok(None);
    };
    let title = str_field(values, "title").unwrap_or("");
    if str_field(values, "section").is_some_and(|s| !s.is_empty()) {
        // The person's own place wins; for a thing nobody knew, it's where the next one goes.
        if shop.place(title, &*words).is_none() {
            let put = [(list_id.to_owned(), String::new(), values.clone())];
            look_beside(engine, list_id, Some(&put)).await;
        }
        return Ok(None);
    }
    shop.with_key(engine).await?;
    let Some(section) = shop.sort(title, &*words) else {
        return Ok(None);
    };
    let mut values = values.clone();
    values.insert("order".into(), json!(shop.at_end(&section)?));
    values.insert("section".into(), json!(section));
    let now = engine.now();
    let sections = (shop.made.iter())
        .map(|(id, _, v)| (shop.record_ref(id), section_payload(v, &now)))
        .collect();
    Ok(Some(Placed { values, sections }))
}

/// An item given a section: its list, the section it was in, and its fields with the change.
pub(super) type Moved = (String, String, Obj);

/// The items these changes give a section, read before they're written: [`learn_moves`] learns from
/// them after.
pub(super) async fn moves_in<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    updates: &[(String, Obj)],
) -> Result<Vec<Moved>> {
    let mut moves = Vec::new();
    if engine.shopping_words().is_some() {
        for (id, changes) in updates {
            if changes.contains_key("section") {
                moves.extend(moved(engine.storage.get(id).await?, changes));
            }
        }
    }
    Ok(moves)
}

/// [`moves_in`] for one item.
fn moved(r: Option<LocalRecord>, changes: &Obj) -> Option<Moved> {
    let r = r?;
    let p = r.payload.as_ref().filter(|p| type_of(p) == "item")?;
    let mut f = fields_of(p).clone();
    let was = str_field(&f, "section").unwrap_or("").to_owned();
    f.extend(changes.clone());
    // Put in order where it is, it teaches nothing: the list isn't read for it.
    let moved = str_field(&f, "section").unwrap_or("") != was;
    (moved && to_buy(&f)).then_some((r.space_id, was, f))
}

/// Remembers in their shopping lists what was really put into another section. The move is written:
/// a failure here only leaves it unlearned.
pub(super) async fn learn_moves<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    moves: &[Moved],
) {
    for (i, (list_id, ..)) in moves.iter().enumerate() {
        if moves.iter().take(i).all(|(before, ..)| before != list_id) {
            look_beside(engine, list_id, Some(moves)).await;
        }
    }
}

/// [`look`] beside something that's written: a failure is only told of.
async fn look_beside<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    moves: Option<&[Moved]>,
) {
    beside(engine, look(engine, list_id, moves).await);
}

/// Puts what was moved into a shopping list under its group. The move is through: a failure
/// leaves it to the next look.
pub(super) async fn moved_into<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) {
    look_beside(engine, list_id, None).await;
}

/// [`sort_list`] for every list.
///
/// # Errors
/// The engine's.
pub async fn sort_shopping<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
) -> Result<usize> {
    let mut sorted = 0;
    for list in engine.storage.list_records().await? {
        if (list.payload.as_ref()).is_some_and(|p| is_shopping(fields_of(p))) {
            sorted += sort_list(engine, &list.id).await?;
        }
    }
    Ok(sorted)
}

/// Sorts what came into a shopping list without a section ever set: from an app that doesn't know
/// them, an import, a move from another list. What's written says "just after never", so where a
/// person put it holds on every device. Also notes groups an older app deleted. Returns how many
/// it sorted.
///
/// # Errors
/// The engine's.
pub async fn sort_list<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) -> Result<usize> {
    look(engine, list_id, None).await
}

/// A look at one list, if it's a shopping list and may be written: learns from `moves`, for
/// everyone in it, or without them sorts it ([`sort_list`]). One function: the core has little
/// room.
async fn look<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    moves: Option<&[Moved]>,
) -> Result<usize> {
    let Some(words) = shopping_list(engine, list_id).await? else {
        return Ok(0);
    };
    if !engine.may_write().await?.can(list_id) {
        return Ok(0);
    }
    let Some(mut shop) = Shop::load(engine, list_id, false).await? else {
        return Ok(0);
    };
    let changes = match moves {
        Some(moves) => shop.lesson(&*words, moves),
        None if truthy(shop.fields.get("deletedAt")) => return Ok(0),
        None => {
            shop.with_key(engine).await?;
            shop.sorted(&*words)
        }
    };
    let count = changes.iter().filter(|c| c.1 == How::Sort).count();
    match shop.write(engine, changes).await {
        Ok(()) => Ok(count),
        // One of them went meanwhile: the next look sorts the rest.
        Err(EngineError::Went(_)) => Ok(0),
        Err(e) => Err(e),
    }
}

/// A group's section was deleted: noted with the list, so it isn't made again. (Not noted, the
/// next look does it.)
pub(super) async fn group_deleted<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    section_id: &str,
) {
    beside(engine, note_deleted(engine, section_id).await);
}

/// [`group_deleted`], or why not.
async fn note_deleted<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    section_id: &str,
) -> Result<()> {
    let Some(section) = engine.storage.get(section_id).await? else {
        return Ok(());
    };
    let group = section.payload.as_ref().and_then(|p| {
        let g = str_field(fields_of(p), "group")?;
        Some(g.to_owned())
    });
    let Some(group) = group else { return Ok(()) };
    let list = engine.storage.get(&section.space_id).await?;
    let on = list
        .and_then(|r| r.payload)
        .is_some_and(|p| is_shopping(fields_of(&p)));
    if !on {
        return Ok(());
    }
    let mut changes = Obj::new();
    changes.insert(format!("{GROUP}{group}"), json!("off"));
    super::write::update_fields(engine, "list", &section.space_id, changes).await?;
    engine.wrote_beside(std::iter::once(section.space_id));
    Ok(())
}

/// Turns a list into a shopping list: a section named like a group becomes it, and what's open
/// without a section goes under its group. What's in a section stays there. Returns what it did,
/// for [`undo_shopping_on`].
///
/// # Errors
/// `No list …`, `No words`; the engine's.
pub async fn turn_on_shopping<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) -> Result<Value> {
    let words = engine
        .shopping_words()
        .ok_or_else(|| fail("No words for a shopping list".to_owned()))?;
    let mut shop = Shop::load(engine, list_id, false)
        .await?
        .ok_or_else(|| fail(format!("No list {list_id}")))?;
    let before = shop.fields.get(SHOPPING).cloned().unwrap_or(Value::Null);
    if is_shopping(&shop.fields) {
        return Ok(Value::Null);
    }
    // Every group is there again, under new IDs: a deleted one's was used up.
    let on = json!({ "on": true, "round": round_of(&shop.fields) + 1 });
    let off: Vec<String> = (shop.fields.iter())
        .filter(|(k, v)| k.starts_with(GROUP) && *v == "off" && !shop.off.contains_key(*k))
        .map(|(k, _)| k.clone())
        .collect();
    shop.fields.retain(|k, _| !k.starts_with(GROUP));
    shop.fields.insert(SHOPPING.into(), on.clone());
    // Sections that become a group.
    let mut adopted: Vec<(String, &str)> = Vec::new();
    for i in 0..shop.sections.len() {
        if let Some((_, f)) = shop.sections.get(i).filter(|s| group_in(s).is_none())
            && let Some(Group { key, .. }) = group_named(str_field(f, "name").unwrap_or(""))
            && shop.there(key).is_none()
            && let Some((id, f)) = shop.sections.get_mut(i)
        {
            f.insert("group".into(), json!(key));
            adopted.push((id.clone(), key));
        }
    }
    let live: BTreeSet<String> = shop.sections.iter().map(|s| s.0.clone()).collect_set();
    // All of them, so there's one to move a thing to and to put in order: a screen shows a group
    // once something is in it.
    shop.with_key(engine).await?;
    for group in &GROUPS {
        shop.section_for(group.key);
    }
    let mut loose: Vec<(String, Obj)> = shop
        .items()
        .filter_map(|(id, p)| {
            let f = fields_of(p);
            // One whose record isn't here yet counts: another device put it there, and only a part
            // of what it sent has come.
            let in_one = str_field(f, "section")
                .is_some_and(|s| live.contains(s) || !shop.records.iter().any(|r| r.id == s));
            (to_buy(f) && !truthy(f.get("completedAt")) && !in_one)
                .then(|| (id.to_owned(), f.clone()))
        })
        .collect();
    loose.sort_by(|a, b| (str_field(&a.1, "order"), &a.0).cmp(&(str_field(&b.1, "order"), &b.0)));
    // Where each goes, and where it was.
    let mut to: Changes = Vec::new();
    let mut sorted: Vec<Value> = Vec::new();
    for (id, f) in loose {
        if let Some(section) = shop.sort(str_field(&f, "title").unwrap_or(""), &*words) {
            let order = shop.at_end(&section)?;
            sorted.push(json!({
                "id": id, "to": section,
                "section": f.get("section").cloned().unwrap_or(Value::Null),
                "order": f.get("order").cloned().unwrap_or(Value::Null),
            }));
            let there = fields(&[("section", json!(section)), ("order", json!(order))]);
            to.push((id, How::After, there));
        }
    }
    let made: Vec<String> = shop.made.iter().map(|(id, ..)| id.clone()).collect();
    let mut list = fields(&[(SHOPPING, on)]);
    list.extend(off.iter().map(|f| (f.clone(), Value::Null)));
    let mut changes = vec![(list_id.to_owned(), How::Set, list)];
    changes.extend(adopted.iter().map(|(id, group)| {
        let is = fields(&[("group", json!(group)), (KEPT, json!(true))]);
        (id.clone(), How::Set, is)
    }));
    changes.append(&mut shop.made);
    changes.extend(to);
    shop.write(engine, changes).await?;
    Ok(json!({
        "before": before,
        "off": off,
        "adopted": adopted.iter().map(|(id, _)| id.as_str()).collect::<Vec<_>>(),
        "made": made,
        "sorted": sorted,
    }))
}

/// Turns it off again: the groups stay as sections with what's in them, and what was learned stays
/// for the next time. Groups made for it with nothing in them, which nobody renamed, go. Returns
/// what it did, for [`undo_shopping_off`]; null when it's none.
///
/// # Errors
/// `No list …`; the engine's.
pub async fn turn_off_shopping<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    now: f64,
) -> Result<Value> {
    let shop = Shop::load(engine, list_id, true)
        .await?
        .ok_or_else(|| fail(format!("No list {list_id}")))?;
    if !is_shopping(&shop.fields) {
        return Ok(Value::Null);
    }
    let ours = |s: &Section| {
        let name = str_field(&s.1, "name").unwrap_or("");
        let group = group_in(s).and_then(group_of);
        !truthy(s.1.get(KEPT)) && group.is_some_and(|(_, g)| name == g.de || name == g.en)
    };
    let mut empty: Vec<String> = (shop.sections.iter())
        .filter(|s| ours(s))
        .map(|s| s.0.clone())
        .collect();
    for (_, p) in shop.items() {
        let f = Some(fields_of(p)).filter(|f| !truthy(f.get("deletedAt")));
        if let Some(section) = f.and_then(|f| str_field(f, "section")) {
            empty.retain(|id| id != section);
        }
    }
    let gone = json!(iso_string(now)?);
    set_on(engine, &shop, false, &empty, &gone).await?;
    Ok(json!({ "emptied": empty }))
}

/// Takes [`turn_off_shopping`] back (`done`: what it returned).
///
/// # Errors
/// `No list …`; the engine's.
pub async fn undo_shopping_off<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    done: &Value,
) -> Result<()> {
    let Some(emptied) = done.get("emptied").and_then(Value::as_array) else {
        return Ok(()); // It was off already.
    };
    let shop = Shop::load(engine, list_id, false)
        .await?
        .ok_or_else(|| fail(format!("No list {list_id}")))?;
    let mut back = Vec::new();
    for id in emptied.iter().filter_map(Value::as_str) {
        if engine.storage.get(id).await?.is_some() {
            back.push(id.to_owned());
        }
    }
    set_on(engine, &shop, true, &back, &Value::Null).await
}

/// Turns it on or off, and sets these sections' `deletedAt`.
async fn set_on<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    shop: &Shop,
    on: bool,
    sections: &[String],
    deleted_at: &Value,
) -> Result<()> {
    let ids = std::iter::once(&shop.list_id).chain(sections);
    let refs: Vec<RecordRef> = ids.map(|id| shop.record_ref(id)).collect();
    let next = engine.edit_clock();
    let write = |cur: Option<&Obj>, r: &RecordRef| {
        let change = if r.id == shop.list_id {
            (SHOPPING, json!({ "on": on }))
        } else {
            ("deletedAt", deleted_at.clone())
        };
        let clock = ("", "");
        changed(How::Set, &fields(&[change]), cur, clock, &mut |p| next(p))
    };
    engine.write_many(&refs, write, false).await?;
    engine.wrote_beside(refs.into_iter().map(|r| r.id));
    Ok(())
}

/// Takes [`turn_on_shopping`] back (`done`: what it returned): the list as it was. An item moved
/// since stays where it was put, and a group someone put something into stays too.
///
/// # Errors
/// `No list …`; the engine's.
pub async fn undo_shopping_on<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    done: &Value,
    now: f64,
) -> Result<()> {
    let Some(done) = done.as_object() else {
        return Ok(()); // It was one already.
    };
    let shop = Shop::load(engine, list_id, true)
        .await?
        .ok_or_else(|| fail(format!("No list {list_id}")))?;
    let list = |name: &str| {
        done.get(name)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
    };
    let texts = |name: &str| -> Vec<&str> { list(name).filter_map(Value::as_str).collect() };
    let back: BTreeMap<&str, &Obj> = list("sorted")
        .filter_map(Value::as_object)
        .filter_map(|s| Some((str_field(s, "id")?, s)))
        .collect_map();
    // What stays in the groups made for it, whatever its state: then they stay.
    let mut items: Changes = Vec::new();
    let mut used: BTreeSet<&str> = BTreeSet::new();
    for (id, p) in shop.items() {
        let f = fields_of(p);
        let Some(section) = str_field(f, "section") else {
            continue;
        };
        match back.get(id) {
            Some(was) if str_field(was, "to") == Some(section) => {
                let value = |k| (k, was.get(k).cloned().unwrap_or(Value::Null));
                let there = fields(&[value("section"), value("order")]);
                items.push((id.to_owned(), How::After, there));
            }
            _ => {
                if !truthy(f.get("deletedAt")) {
                    used.insert(section);
                }
            }
        }
    }
    let live = |id: &&str| shop.sections.iter().any(|s| s.0 == *id);
    let was_on = done.get("before").cloned().unwrap_or(Value::Null);
    // The round stays used up ([`changed`]).
    let before = json!({ "on": was_on.get("on") == Some(&Value::Bool(true)) });
    let deleted_at = json!(iso_string(now)?);
    let mut list = fields(&[(SHOPPING, before)]);
    list.extend(texts("off").iter().map(|f| ((*f).to_owned(), json!("off"))));
    let mut changes = vec![(list_id.to_owned(), How::Set, list)];
    changes.append(&mut items);
    for id in texts("made").into_iter().filter(live) {
        if !used.contains(id) {
            let gone = fields(&[("deletedAt", deleted_at.clone())]);
            changes.push((id.to_owned(), How::Set, gone));
        }
    }
    for id in texts("adopted").into_iter().filter(live) {
        let plain = fields(&[("group", Value::Null), (KEPT, Value::Null)]);
        changes.push((id.to_owned(), How::Set, plain));
    }
    shop.write(engine, changes).await
}

/// What a duplicate of a shopping list takes over: that it is one, and what it learned.
pub(super) fn copied(list: &Obj) -> Obj {
    list.iter()
        .filter(|(k, _)| is_shopping(list) && (*k == SHOPPING || is_note(k)))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect()
}

/// [`copied`] for the new list, whose sections have the IDs `sections` gives them.
pub(super) fn pasted(copied: &Obj, sections: &BTreeMap<String, String>) -> Obj {
    copied
        .iter()
        .map(|(k, v)| {
            let to = v.as_str().filter(|_| k.starts_with(WORD));
            let to = to.and_then(|id| sections.get(id));
            (k.clone(), to.map_or_else(|| v.clone(), |id| json!(id)))
        })
        .collect()
}

/// What this list's people buy often: ticked off here on two days or more, and not on the list
/// now; the most often bought first. Titles without amounts, as last typed.
///
/// # Errors
/// Storage failures.
pub async fn often_bought<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) -> Result<Vec<String>> {
    let records = engine.storage.by_space_slowly(list_id).await?;
    Ok(often_in(
        records
            .iter()
            .filter_map(|r| r.payload.as_ref())
            .filter(|p| type_of(p) == "item")
            .map(fields_of),
    ))
}

/// Puts something often bought on the list again: a new item with this title, under its group. One
/// that's on the list already (two taps, another person meanwhile) stays the only one. Returns the
/// item's ID.
///
/// # Errors
/// `No key for list …`; the engine's.
pub async fn buy_again<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    title: &str,
) -> Result<String> {
    let key = read(title).key();
    let mut last: Option<String> = None;
    for r in engine.storage.hot_of(list_id).await? {
        let Some(f) = r.payload.as_ref().filter(|p| type_of(p) == "item") else {
            continue;
        };
        let f = fields_of(f);
        if !to_buy(f) || truthy(f.get("completedAt")) {
            continue;
        }
        let same = key.as_deref().is_some_and(|key| {
            let other = read(str_field(f, "title").unwrap_or("")).key();
            other.is_some_and(|other| same_word(&other, key))
        });
        if same {
            return Ok(r.id);
        }
        let order = str_field(f, "order").map(str::to_owned);
        last = last.max(order);
    }
    let order = order_between(last.as_deref(), None).map_err(|e| fail(e.to_string()))?;
    let mut values = Obj::new();
    values.insert("title".into(), json!(title));
    values.insert("order".into(), json!(order));
    super::items::create_item(engine, list_id, &values, None).await
}

/// A thing bought: when last, as what, and on which days.
struct Bought {
    last: f64,
    title: String,
    days: BTreeSet<i64>,
}

/// [`often_bought`] of a list's items.
pub fn often_in<'f>(items: impl Iterator<Item = &'f Obj>) -> Vec<String> {
    let mut bought: Vec<(String, Bought)> = Vec::new();
    // Each singular of the keys seen, and whose it is.
    let mut at: BTreeMap<String, usize> = BTreeMap::new();
    let mut open: Vec<String> = Vec::new();
    for f in items.filter(|f| to_buy(f)) {
        let thing = read(str_field(f, "title").unwrap_or(""));
        let Some(key) = thing.key() else { continue };
        let Some(done) = str_field(f, "completedAt").filter(|d| !d.is_empty()) else {
            open.push(key);
            continue;
        };
        let when = parse_date(done);
        if truthy(f.get("cancelled")) || !when.is_finite() {
            continue;
        }
        let ones = singulars(&key);
        let i = ones
            .iter()
            .find_map(|w| at.get(w))
            .copied()
            .unwrap_or(bought.len());
        for one in ones {
            at.entry(one).or_insert(i);
        }
        #[expect(clippy::cast_possible_truncation, reason = "days since 1970")]
        let day = (when / super::DAY_MS).floor() as i64;
        match bought.get_mut(i) {
            Some((_, b)) => {
                b.days.insert(day);
                if when > b.last {
                    (b.last, b.title) = (when, thing.title);
                }
            }
            None => bought.push((
                key,
                Bought {
                    last: when,
                    title: thing.title,
                    days: BTreeSet::from([day]),
                },
            )),
        }
    }
    bought.retain(|(key, b)| b.days.len() > 1 && !open.iter().any(|o| same_word(o, key)));
    bought.sort_by(|(ka, a), (kb, b)| {
        b.days
            .len()
            .cmp(&a.days.len())
            .then(b.last.total_cmp(&a.last))
            .then_with(|| ka.cmp(kb))
    });
    bought
        .into_iter()
        .take(MOST_OFTEN)
        .map(|(_, b)| b.title)
        .collect()
}
