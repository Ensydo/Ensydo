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

use indexmap::IndexMap;
use serde_json::{Value, json};

use super::lists::section_payload;
use super::subtask_sections::just_after;
use super::write::key_id_for;
use super::{Result, fail, fields_of, iso_string, parse_date, str_field, truthy, type_of};
use crate::hlc::parse_hlc;
use crate::keys::record_ids;
use crate::merge::{Obj, set_fields, time_of};
use crate::order::order_between;
use crate::shopping::{
    GROUPS, Group, OTHER, Thing, WordList, Words, group_named, group_of, read, same_word, singulars,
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

/// A section of the list, not deleted.
#[derive(Debug, Clone)]
struct Section {
    id: String,
    name: String,
    order: Option<String>,
    group: Option<String>,
    kept: bool,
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

/// Just after `previous`, from the device whose time `now` is: a move made meanwhile on another
/// device holds.
fn after(previous: &str, now: &str) -> String {
    let device = parse_hlc(now).map(|n| n.device).unwrap_or_default();
    just_after(previous, &device).unwrap_or_else(|_| now.to_owned())
}

/// A list as sorting needs it.
struct Shop {
    list_id: String,
    key_id: String,
    fields: Obj,
    /// When it was turned on last.
    since: String,
    sections: Vec<Section>,
    /// Groups whose section was deleted since it's a shopping list.
    gone: BTreeSet<String>,
    /// What it learned, by each singular of the key; the key itself goes before.
    learned: BTreeMap<String, String>,
    /// The last order in each section.
    last: BTreeMap<String, String>,
    /// Its items.
    items: Vec<LocalRecord>,
    /// Its ID key, once a group has to be made.
    id_key: Option<Vec<u8>>,
    /// Sections to be written: groups made meanwhile.
    made: IndexMap<String, Obj>,
    /// Sections that become a group.
    adopted: Vec<(String, &'static str)>,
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
        let mut shop = Self {
            list_id: list_id.to_owned(),
            key_id: key_id_for(engine, list_id).await?,
            fields: Obj::new(),
            since: String::new(),
            sections: Vec::new(),
            gone: BTreeSet::new(),
            learned: BTreeMap::new(),
            last: BTreeMap::new(),
            items: Vec::new(),
            id_key: None,
            made: IndexMap::new(),
            adopted: Vec::new(),
            german: engine.german(),
        };
        let records = if whole {
            engine.storage.by_space(list_id).await?
        } else {
            engine.storage.hot_of(list_id).await?
        };
        let Some(list) = records
            .iter()
            .find(|r| r.id == list_id)
            .and_then(|r| r.payload.as_ref())
            .filter(|p| type_of(p) == "list")
        else {
            return Ok(None);
        };
        shop.fields = fields_of(list).clone();
        shop.since = time_of(list, SHOPPING);
        let mut dead: Vec<Section> = Vec::new();
        for r in records {
            let Some(p) = r.payload.as_ref() else {
                continue;
            };
            let f = fields_of(p);
            match type_of(p) {
                "section" => {
                    let group = str_field(f, "group").map(str::to_owned);
                    let section = Section {
                        id: r.id.clone(),
                        name: str_field(f, "name").unwrap_or("").to_owned(),
                        order: str_field(f, "order").map(str::to_owned),
                        group,
                        kept: truthy(f.get(KEPT)),
                    };
                    if !truthy(f.get("deletedAt")) {
                        shop.add_section(section);
                    } else if time_of(p, "deletedAt") <= shop.since {
                        dead.push(section);
                    } else if let Some(group) = section.group {
                        shop.gone.insert(group);
                    }
                }
                "item" => {
                    if !truthy(f.get("deletedAt"))
                        && let Some(section) = str_field(f, "section")
                        && let Some(order) = str_field(f, "order")
                    {
                        let last = shop.last.entry(section.to_owned()).or_default();
                        if last.as_str() < order {
                            order.clone_into(last);
                        }
                    }
                    shop.items.push(r);
                }
                _ => {}
            }
        }
        for (field, value) in &shop.fields {
            if let Some(group) = field.strip_prefix(GROUP)
                && value == "off"
            {
                shop.gone.insert(group.to_owned());
            }
        }
        // A group that went as someone turned it off or took it back, while another turned it on:
        // it's on, so one with something in it is there again.
        let on = is_shopping(&shop.fields);
        for s in dead {
            if on
                && let Some(group) = &s.group
                && shop.last.contains_key(&s.id)
                && shop.live(group).is_none()
                && !shop.gone.contains(group)
            {
                shop.made.insert(s.id.clone(), Obj::new());
                shop.add_section(s);
            }
        }
        if let Some(words) = engine.shopping_words() {
            shop.learn_index(&words);
        }
        Ok(Some(shop))
    }

    /// A section, in its place among them as the list shows them.
    fn add_section(&mut self, section: Section) {
        let before = |s: &Section| (&s.order, &s.id) < (&section.order, &section.id);
        let at = self.sections.partition_point(before);
        self.sections.insert(at, section);
    }

    /// Reads what the list has learned: each word first, then what it's one or several of.
    fn learn_index(&mut self, words: &Words) {
        let known: Vec<(&str, &str)> = self
            .fields
            .iter()
            .filter_map(|(k, v)| Some((k.strip_prefix(WORD)?, v.as_str()?)))
            .collect();
        for (key, place) in &known {
            self.learned.insert((*key).to_owned(), (*place).to_owned());
        }
        for (key, place) in known {
            for one in words.singulars(key) {
                self.learned.entry(one).or_insert_with(|| place.to_owned());
            }
        }
    }

    /// The group's section, if the list has one.
    fn live(&self, group: &str) -> Option<&Section> {
        self.sections
            .iter()
            .find(|s| s.group.as_deref() == Some(group))
    }

    /// Where a learned place is now: `Some("")` for no section. None when it's gone.
    fn learned(&self, key: &str) -> Option<String> {
        let place = self.learned.get(key)?;
        let there = place.is_empty()
            || group_of(place).is_some()
            || self.live(place).is_some()
            || self.sections.iter().any(|s| s.id == *place);
        there.then(|| place.clone())
    }

    /// Where a thing goes: a group's key, a section's ID, or `""`; none if nobody knows.
    fn place(&self, thing: &Thing, words: &Words) -> Option<String> {
        words.place(thing, &|key| self.learned(key))
    }

    /// Where a new group goes: after the nearest one that comes before it in most shops, else
    /// before the nearest after it; Other, and one with none of them there, last.
    fn order_for(&self, at: usize) -> String {
        // The nearest on each side: which group, and where its section is.
        let (mut before, mut after) = (None, None);
        for (i, s) in self.sections.iter().enumerate() {
            let Some((g, _)) = s.group.as_deref().and_then(group_of) else {
                continue;
            };
            if g < at {
                before = before.max(Some((g, i)));
            } else if g > at && after.is_none_or(|a| (g, i) < a) {
                after = Some((g, i));
            }
        }
        if at + 1 == GROUPS.len() {
            (before, after) = (None, None);
        }
        let order = |i: Option<usize>| self.sections.get(i?).and_then(|s| s.order.as_deref());
        let (from, to) = match (before, after) {
            (Some((_, i)), _) => (order(Some(i)), order(Some(i + 1))),
            (None, Some((_, i))) => (order(i.checked_sub(1)), order(Some(i))),
            (None, None) => (order(self.sections.len().checked_sub(1)), None),
        };
        order_between(from, to)
            .or_else(|_| order_between(from, None))
            .unwrap_or_else(|_| from.unwrap_or_default().to_owned())
    }

    /// The ID of the section a place means; a group's is made when it isn't there. None: no
    /// section.
    async fn section_for<St: StorageAdapter, T: Transport, Sh: Shell>(
        &mut self,
        engine: &SyncEngine<St, T, Sh>,
        place: &str,
    ) -> Result<Option<String>> {
        if place.is_empty() {
            return Ok(None);
        }
        if self.sections.iter().any(|s| s.id == place) {
            return Ok(Some(place.to_owned()));
        }
        let mut place = place;
        if self.live(place).is_none() && self.gone.contains(place) {
            place = OTHER;
        }
        if let Some(s) = self.live(place) {
            return Ok(Some(s.id.clone()));
        }
        let Some((at, group)) = group_of(place).filter(|_| !self.gone.contains(place)) else {
            return Ok(None);
        };
        if self.id_key.is_none() {
            self.id_key = engine
                .list_id_key(&self.list_id, true)
                .await?
                .map(|k| k.to_vec());
        }
        let Some(key) = &self.id_key else {
            return Ok(None); // No key yet: the next look finds it.
        };
        let id = record_ids::shopping_section(key, group.key, round_of(&self.fields))
            .map_err(|e| fail(e.to_string()))?;
        let name = if self.german { group.de } else { group.en };
        let order = self.order_for(at);
        let mut values = Obj::new();
        values.insert("name".into(), json!(name));
        values.insert("order".into(), json!(order));
        values.insert("group".into(), json!(group.key));
        self.made.insert(id.clone(), values);
        self.add_section(Section {
            id: id.clone(),
            name: name.to_owned(),
            order: Some(order),
            group: Some(group.key.to_owned()),
            kept: false,
        });
        Ok(Some(id))
    }

    /// The order that puts something last in a section.
    fn at_end(&mut self, section: &str) -> Result<String> {
        let last = self.last.get(section).filter(|l| !l.is_empty());
        let order =
            order_between(last.map(String::as_str), None).map_err(|e| fail(e.to_string()))?;
        self.last.insert(section.to_owned(), order.clone());
        Ok(order)
    }

    fn record_ref(&self, id: &str) -> RecordRef {
        RecordRef {
            space_id: self.list_id.clone(),
            id: id.to_owned(),
            key_id: self.key_id.clone(),
        }
    }

    /// The section record `id` as this makes it: a group's new one (the one that's there, if
    /// another device made it; deleted before the list was turned on, it's back), or one that
    /// becomes a group.
    fn section_written(
        &self,
        id: &str,
        cur: Option<&Obj>,
        now: &str,
        next: &mut dyn FnMut(&str) -> String,
    ) -> Option<Result<Obj>> {
        if let Some(values) = self.made.get(id) {
            return Some(made_or_back(cur, id, || section_payload(values, now), next));
        }
        let (_, group) = self.adopted.iter().find(|(s, _)| s == id)?;
        Some(set(
            cur,
            id,
            vec![("group", json!(group)), (KEPT, json!(true))],
            next,
        ))
    }
}

/// A group's section: `made` when there's none, else the one there, no longer deleted.
pub(super) fn made_or_back(
    cur: Option<&Obj>,
    id: &str,
    made: impl FnOnce() -> Obj,
    next: &mut dyn FnMut(&str) -> String,
) -> Result<Obj> {
    match cur {
        Some(c) if truthy(fields_of(c).get("deletedAt")) => {
            set(cur, id, vec![("deletedAt", Value::Null)], next)
        }
        Some(c) => Ok(c.clone()),
        None => Ok(made()),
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

/// `set_fields` on a record that has to be there.
fn set(
    cur: Option<&Obj>,
    id: &str,
    changes: Vec<(&str, Value)>,
    next: &mut dyn FnMut(&str) -> String,
) -> Result<Obj> {
    let changes: Vec<(String, Option<Value>)> = changes
        .into_iter()
        .map(|(k, v)| (k.to_owned(), Some(v)))
        .collect();
    set_all(cur, id, &changes, next)
}

/// [`set`] for changes that are ready.
fn set_all(
    cur: Option<&Obj>,
    id: &str,
    changes: &[(String, Option<Value>)],
    next: &mut dyn FnMut(&str) -> String,
) -> Result<Obj> {
    let cur = cur.ok_or_else(|| EngineError::Went(format!("No record {id}")))?;
    Ok(set_fields(cur, changes, next)?)
}

/// The list's fields, when it's a shopping list and the words are here.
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
    let thing = words.read(str_field(values, "title").unwrap_or(""));
    let known = shop.place(&thing, &words);
    if let Some(section) = str_field(values, "section").filter(|s| !s.is_empty()) {
        // The person's own place wins; for a thing nobody knew, it's where the next one goes.
        if known.is_none() {
            let things = [(thing, Some(section.to_owned()))];
            beside(engine, learn(engine, &shop, &words, &things).await);
        }
        return Ok(None);
    }
    let place = known.unwrap_or_else(|| OTHER.to_owned());
    let Some(section) = shop.section_for(engine, &place).await? else {
        return Ok(None);
    };
    let mut values = values.clone();
    values.insert("order".into(), json!(shop.at_end(&section)?));
    values.insert("section".into(), json!(section));
    let now = engine.now();
    let sections = shop
        .made
        .iter()
        .map(|(id, v)| (shop.record_ref(id), section_payload(v, &now)))
        .collect();
    Ok(Some(Placed { values, sections }))
}

/// Remembers where these things go (a section's ID, none for no section), for everyone in the
/// list: only what the list wouldn't know without.
async fn learn<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    shop: &Shop,
    words: &Words,
    things: &[(Thing, Option<String>)],
) -> Result<()> {
    if !engine.may_write().await?.can(&shop.list_id) {
        return Ok(());
    }
    let mut count = shop.fields.keys().filter(|k| k.starts_with(WORD)).count();
    let mut changes: Vec<(String, Option<Value>)> = Vec::new();
    for (thing, section) in things {
        let Some(key) = thing.key() else { continue };
        let to = match section.as_deref().filter(|s| !s.is_empty()) {
            None => String::new(),
            Some(id) => match shop.sections.iter().find(|s| s.id == id) {
                Some(s) => s.group.clone().unwrap_or_else(|| s.id.clone()),
                None => continue,
            },
        };
        let field = format!("{WORD}{key}");
        let to_value = Some(json!(to));
        if let Some((_, was)) = changes.iter_mut().find(|(k, _)| *k == field) {
            *was = to_value;
            continue;
        }
        if !shop.fields.contains_key(&field) {
            if shop.place(thing, words).as_deref() == Some(to.as_str()) || count >= MOST_WORDS {
                continue;
            }
            count += 1;
        }
        changes.push((field, to_value));
    }
    if changes.is_empty() {
        return Ok(());
    }
    let next = engine.edit_clock();
    engine
        .write_many(
            &[shop.record_ref(&shop.list_id)],
            |cur, r| set_all(cur, &r.id, &changes, &mut |p| next(p)),
            false,
        )
        .await?;
    engine.wrote_beside(std::iter::once(shop.list_id.clone()));
    Ok(())
}

/// What a change of these items teaches their shopping lists: those really put into another
/// section, by list. Read before the change is written, for [`learn_moves`] after it.
pub(super) async fn moves_in<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    updates: &[(String, Obj)],
) -> Result<Moves> {
    let mut moves = Moves::new();
    let Some(words) = engine.shopping_words() else {
        return Ok(moves);
    };
    let mut on: Vec<(String, bool)> = Vec::new();
    for (id, changes) in updates {
        let Some(to) = changes.get("section") else {
            continue;
        };
        let Some(r) = engine.storage.get(id).await? else {
            continue;
        };
        let Some(p) = r.payload.as_ref().filter(|p| type_of(p) == "item") else {
            continue;
        };
        let here = match on.iter().find(|(list, _)| *list == r.space_id) {
            Some((_, here)) => *here,
            None => {
                let here = shopping_list(engine, &r.space_id).await?.is_some();
                on.push((r.space_id.clone(), here));
                here
            }
        };
        let mut f = fields_of(p).clone();
        let to = to.as_str().map(str::to_owned);
        if !here {
            continue;
        }
        // In a section that's gone is in none: put in order there, it isn't moved.
        let mut was = str_field(&f, "section");
        if let Some(id) = was {
            let section = engine.storage.get(id).await?.and_then(|r| r.payload);
            was = was.filter(|_| section.is_some_and(|s| !truthy(fields_of(&s).get("deletedAt"))));
        }
        if was == to.as_deref() {
            continue;
        }
        f.extend(changes.clone());
        if to_buy(&f) {
            let thing = words.read(str_field(&f, "title").unwrap_or(""));
            match moves.iter_mut().find(|(list, _)| *list == r.space_id) {
                Some((_, things)) => things.push((thing, to)),
                None => moves.push((r.space_id, vec![(thing, to)])),
            }
        }
    }
    Ok(moves)
}

/// Things moved and the sections they're in now, by list.
pub(super) type Moves = Vec<(String, Vec<(Thing, Option<String>)>)>;

/// Remembers them ([`moves_in`]). The move is written: a failure here only leaves them unlearned.
pub(super) async fn learn_moves<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    moves: &Moves,
) {
    let Some(words) = engine.shopping_words() else {
        return;
    };
    for (list_id, things) in moves {
        let learned = async {
            match Shop::load(engine, list_id, false).await? {
                Some(shop) => learn(engine, &shop, &words, things).await,
                None => Ok(()),
            }
        };
        beside(engine, learned.await);
    }
}

/// Puts what was moved into a shopping list under its group. The move is through: a failure
/// leaves it to the next look.
pub(super) async fn moved_into<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) {
    beside(engine, sort_shopping(engine, Some(list_id)).await);
}

/// Sorts what came into shopping lists without a section ever set: from an app that doesn't know
/// them, an import, a move from another list. What's written says "just after never", so where a
/// person put it holds on every device. Also notes groups an older app deleted. `list_id`: only
/// that list. Returns how many it sorted.
///
/// # Errors
/// The engine's.
pub async fn sort_shopping<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: Option<&str>,
) -> Result<usize> {
    let Some(words) = engine.shopping_words() else {
        return Ok(0);
    };
    let lists = match list_id {
        Some(id) => engine.storage.get(id).await?.into_iter().collect(),
        None => engine.storage.list_records().await?,
    };
    let mut sorted = 0;
    for list in lists {
        let on = list.payload.as_ref().is_some_and(|p| {
            type_of(p) == "list"
                && is_shopping(fields_of(p))
                && !truthy(fields_of(p).get("deletedAt"))
        });
        if on && engine.may_write().await?.can(&list.id) {
            sorted += sort_list(engine, &list.id, &words).await?;
        }
    }
    Ok(sorted)
}

/// [`sort_shopping`] for one list.
async fn sort_list<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    words: &Words,
) -> Result<usize> {
    let Some(mut shop) = Shop::load(engine, list_id, false).await? else {
        return Ok(0);
    };
    let never: Vec<(String, Thing)> = shop
        .items
        .iter()
        .filter_map(|r| {
            let p = r.payload.as_ref()?;
            let f = fields_of(p);
            (to_buy(f) && !truthy(f.get("completedAt")) && never_placed(p)).then(|| {
                (
                    r.id.clone(),
                    words.read(str_field(f, "title").unwrap_or("")),
                )
            })
        })
        .collect();
    let mut to: BTreeMap<String, String> = BTreeMap::new();
    for (id, thing) in never {
        let place = shop.place(&thing, words);
        let place = place.unwrap_or_else(|| OTHER.to_owned());
        if let Some(section) = shop.section_for(engine, &place).await? {
            to.insert(id, section);
        }
    }
    let mut off: Vec<(String, Option<Value>)> = Vec::new();
    for group in &shop.gone {
        let field = format!("{GROUP}{group}");
        if shop.fields.get(&field).and_then(Value::as_str) != Some("off") {
            off.push((field, Some(json!("off"))));
        }
    }
    let mut refs: Vec<RecordRef> = shop.made.keys().map(|id| shop.record_ref(id)).collect();
    refs.extend(to.keys().map(|id| shop.record_ref(id)));
    if !off.is_empty() {
        refs.push(shop.record_ref(list_id));
    }
    if refs.is_empty() {
        return Ok(0);
    }
    let now = engine.now();
    let next = engine.edit_clock();
    let written = engine
        .write_many(
            &refs,
            |cur, r| {
                if let Some(written) = shop.section_written(&r.id, cur, &now, &mut |p| next(p)) {
                    return written;
                }
                if r.id == list_id {
                    return set_all(cur, &r.id, &off, &mut |p| next(p));
                }
                match (cur, to.get(&r.id)) {
                    (Some(cur), Some(section)) if never_placed(cur) => {
                        let changes = vec![("section", json!(section))];
                        set(Some(cur), &r.id, changes, &mut |p| after(p, &now))
                    }
                    _ => cur
                        .cloned()
                        .ok_or_else(|| EngineError::Went(format!("No item {}", r.id))),
                }
            },
            false,
        )
        .await;
    match written {
        Ok(()) => {
            engine.wrote_beside(refs.into_iter().map(|r| r.id));
            Ok(to.len())
        }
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
    let off: Vec<String> = shop
        .fields
        .iter()
        .filter(|(k, v)| k.starts_with(GROUP) && *v == "off")
        .map(|(k, _)| k.clone())
        .collect();
    shop.gone.clear();
    shop.fields.insert(SHOPPING.into(), on.clone());
    let mut has: BTreeSet<String> = shop
        .sections
        .iter()
        .filter_map(|s| s.group.clone())
        .collect_set();
    for s in &mut shop.sections {
        if s.group.is_none()
            && let Some(Group { key, .. }) = group_named(&s.name)
            && has.insert((*key).to_owned())
        {
            s.group = Some((*key).to_owned());
            shop.adopted.push((s.id.clone(), key));
        }
    }
    let live: BTreeSet<String> = shop.sections.iter().map(|s| s.id.clone()).collect_set();
    // All of them, so there's one to move a thing to and to put in order: a screen shows a group
    // once something is in it.
    for group in &GROUPS {
        shop.section_for(engine, group.key).await?;
    }
    let mut loose: Vec<(String, Obj)> = shop
        .items
        .iter()
        .filter_map(|r| {
            let f = fields_of(r.payload.as_ref()?);
            let in_one = str_field(f, "section").is_some_and(|s| live.contains(s));
            (to_buy(f) && !truthy(f.get("completedAt")) && !in_one)
                .then(|| (r.id.clone(), f.clone()))
        })
        .collect();
    loose.sort_by(|a, b| (str_field(&a.1, "order"), &a.0).cmp(&(str_field(&b.1, "order"), &b.0)));
    // Where each goes, and where it was.
    let mut to: IndexMap<String, (String, String)> = IndexMap::new();
    let mut sorted: Vec<Value> = Vec::new();
    for (id, f) in loose {
        let place = shop.place(&words.read(str_field(&f, "title").unwrap_or("")), &words);
        let place = place.unwrap_or_else(|| OTHER.to_owned());
        if let Some(section) = shop.section_for(engine, &place).await? {
            let order = shop.at_end(&section)?;
            sorted.push(json!({
                "id": id, "to": section,
                "section": f.get("section").cloned().unwrap_or(Value::Null),
                "order": f.get("order").cloned().unwrap_or(Value::Null),
            }));
            to.insert(id, (section, order));
        }
    }
    let mut refs = vec![shop.record_ref(list_id)];
    refs.extend(shop.adopted.iter().map(|(id, _)| shop.record_ref(id)));
    refs.extend(shop.made.keys().map(|id| shop.record_ref(id)));
    refs.extend(to.keys().map(|id| shop.record_ref(id)));
    let now = engine.now();
    let next = engine.edit_clock();
    engine
        .write_many(
            &refs,
            |cur, r| {
                if let Some(written) = shop.section_written(&r.id, cur, &now, &mut |p| next(p)) {
                    return written;
                }
                let changes = match to.get(&r.id) {
                    Some((section, order)) => {
                        let changes = vec![("section", json!(section)), ("order", json!(order))];
                        return set(cur, &r.id, changes, &mut |p| after(p, &now));
                    }
                    None => {
                        let back = off.iter().map(|f| (f.as_str(), Value::Null));
                        std::iter::once((SHOPPING, on.clone()))
                            .chain(back)
                            .collect()
                    }
                };
                set(cur, &r.id, changes, &mut |p| next(p))
            },
            false,
        )
        .await?;
    engine.wrote_beside(refs.into_iter().map(|r| r.id));
    let ids = |of: Vec<&String>| of.into_iter().cloned().collect::<Vec<_>>();
    Ok(json!({
        "before": before,
        "off": off,
        "adopted": ids(shop.adopted.iter().map(|(id, _)| id).collect()),
        "made": ids(shop.made.keys().collect()),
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
        let group = s.group.as_deref().and_then(group_of);
        !s.kept && group.is_some_and(|(_, g)| s.name == g.de || s.name == g.en)
    };
    let mut empty: Vec<String> = (shop.sections.iter())
        .filter(|s| ours(s) && !shop.last.contains_key(&s.id))
        .map(|s| s.id.clone())
        .collect();
    // (An item without an order isn't in `last`.)
    for r in &shop.items {
        let f = r.payload.as_ref().map(fields_of);
        let f = f.filter(|f| !truthy(f.get("deletedAt")));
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
    let list_id = shop.list_id.as_str();
    let ids = std::iter::once(list_id).chain(sections.iter().map(String::as_str));
    let refs: Vec<RecordRef> = ids.map(|id| shop.record_ref(id)).collect();
    let next = engine.edit_clock();
    engine
        .write_many(
            &refs,
            |cur, r| {
                let change = if r.id == list_id {
                    let round = cur.map_or(0, |c| round_of(fields_of(c)));
                    (SHOPPING, json!({ "on": on, "round": round }))
                } else {
                    ("deletedAt", deleted_at.clone())
                };
                set(cur, &r.id, vec![change], &mut |p| next(p))
            },
            false,
        )
        .await?;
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
    let mut items: Vec<&str> = Vec::new();
    let mut used: BTreeSet<&str> = BTreeSet::new();
    for r in &shop.items {
        let Some(p) = r.payload.as_ref() else {
            continue;
        };
        let f = fields_of(p);
        let Some(section) = str_field(f, "section") else {
            continue;
        };
        match back.get(r.id.as_str()) {
            Some(was) if str_field(was, "to") == Some(section) => items.push(&r.id),
            _ => {
                if !truthy(f.get("deletedAt")) {
                    used.insert(section);
                }
            }
        }
    }
    let live = |id: &&str| shop.sections.iter().any(|s| s.id == *id);
    let made: Vec<&str> = texts("made")
        .into_iter()
        .filter(|id| live(id) && !used.contains(id))
        .collect();
    let adopted: Vec<&str> = texts("adopted").into_iter().filter(live).collect();
    let off = texts("off");
    let was_on = done.get("before").cloned().unwrap_or(Value::Null);
    // The round stays used up.
    let before = json!({
        "on": was_on.get("on") == Some(&Value::Bool(true)),
        "round": round_of(&shop.fields),
    });
    let deleted_at = iso_string(now)?;
    let at = engine.now();
    let ids = std::iter::once(list_id)
        .chain(items)
        .chain(made.clone())
        .chain(adopted.clone());
    let refs: Vec<RecordRef> = ids.map(|id| shop.record_ref(id)).collect();
    let next = engine.edit_clock();
    engine
        .write_many(
            &refs,
            |cur, r| {
                let id = r.id.as_str();
                let changes = if let Some(was) = back.get(id) {
                    let value = |k: &str| was.get(k).cloned().unwrap_or(Value::Null);
                    let changes = vec![("section", value("section")), ("order", value("order"))];
                    return set(cur, id, changes, &mut |p| after(p, &at));
                } else if made.contains(&id) {
                    vec![("deletedAt", json!(deleted_at))]
                } else if adopted.contains(&id) {
                    vec![("group", Value::Null), (KEPT, Value::Null)]
                } else {
                    let off = off.iter().map(|f| (*f, json!("off")));
                    std::iter::once((SHOPPING, before.clone()))
                        .chain(off)
                        .collect()
                };
                set(cur, id, changes, &mut |p| next(p))
            },
            false,
        )
        .await?;
    engine.wrote_beside(refs.into_iter().map(|r| r.id));
    Ok(())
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
