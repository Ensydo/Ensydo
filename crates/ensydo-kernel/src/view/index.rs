//! What each record files in the view (`ViewBuilder#add`'s switch, as keys) and the indexes the
//! builder keeps of them, so a task's comments, a list's tasks or a habit's logs are found without
//! a walk over every record (`view.ts` `ViewBuilder`'s maps: `#tasksOf`, `#commentsOf`, …).

use std::collections::{BTreeMap, BTreeSet};

use serde_json::Value;

use super::{EMPTY, Record, item_is_known, key};
use crate::js::truthy;
use crate::task_tree::TreeTask;

/// Records by the order their parts came in: stamp → record ID. The last one wins where the TS's
/// maps let a later record replace an earlier one.
pub(super) type Bag = BTreeMap<u64, String>;

/// Record IDs by the key they're filed under (a task, a list, a parent).
pub(super) type Sets = BTreeMap<String, BTreeSet<String>>;

/// The kinds of records the view keeps one value of per key (`follows`, `notifyLevels`, …).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Keyed {
    /// `follow`: item → on
    Follow,
    /// `notify`: list → level
    Notify,
    /// `listLayout`: list → layout
    ListLayout,
    /// `seen`: space → seq
    Seen,
    /// `looked`: space → seq
    Looked,
    /// `reminderSeen`: item → at
    ReminderSeen,
    /// `device`: device → ua
    Device,
}

impl Keyed {
    /// The fields with its key and its value.
    pub(super) const fn fields(self) -> (&'static str, &'static str) {
        match self {
            Self::Follow => ("item", "on"),
            Self::Notify => ("list", "level"),
            Self::ListLayout => ("list", "layout"),
            Self::Seen | Self::Looked => ("space", "seq"),
            Self::ReminderSeen => ("item", "at"),
            Self::Device => ("device", "ua"),
        }
    }
}

/// A task as the tree rules read it: what its record says.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Tree {
    pub id: String,
    pub list_id: String,
    pub parent: Option<String>,
    pub deleted: bool,
}

impl TreeTask for Tree {
    fn id(&self) -> &str {
        &self.id
    }
    fn list_id(&self) -> &str {
        &self.list_id
    }
    fn parent(&self) -> Option<&str> {
        self.parent.as_deref()
    }
    fn deleted(&self) -> bool {
        self.deleted
    }
}

/// A record's part in the view: what `ViewBuilder#add` files it as, with the keys it's under.
/// The objects are made from the record when they're needed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Part {
    /// Nothing the view reads (or a kind it doesn't know)
    Other,
    /// A template not in the trash
    Template,
    /// A saved filter not in the trash
    Filter,
    /// A calendar not in the trash
    Calendar,
    /// A habit category not in the trash
    Category,
    /// A habit not in the trash
    Habit,
    /// A profile (its space's own record)
    Profile,
    /// A list (its space's own record)
    List,
    /// A section not in the trash, of its record's space
    Section,
    /// This user's prefs for a habit
    HabitPrefs(String),
    /// A check-in of a habit
    HabitLog(String),
    /// A contact with a profile, of this user
    Contact(String),
    /// A comment not in the trash, on this task
    Comment(String),
    /// A record of a kind the view keeps one value of per key
    Keyed(Keyed, String),
    /// A read record of this item
    Read(String),
    /// A placement of this list
    Placement(String),
    /// A task or note
    Item(Tree),
}

/// `ViewBuilder#add`'s switch: what this record is in the view.
pub(super) fn part_of(r: &Record) -> Part {
    let Some(p) = r.payload.as_ref() else {
        return Part::Other;
    };
    let f = p.get("fields").and_then(Value::as_object).unwrap_or(&EMPTY);
    let deleted = truthy(f.get("deletedAt"));
    let own = r.id == r.space_id;
    let keyed =
        |k: Keyed| key(f, k.fields().0).map_or(Part::Other, |key| Part::Keyed(k, key.to_owned()));
    let by = |name: &str, part: fn(String) -> Part| {
        key(f, name).map_or(Part::Other, |k| part(k.to_owned()))
    };
    match r.kind() {
        Some("template") if !deleted => Part::Template,
        Some("filter") if !deleted => Part::Filter,
        Some("calendar") if !deleted => Part::Calendar,
        Some("habit") if !deleted => Part::Habit,
        Some("habitPrefs") => by("habit", Part::HabitPrefs),
        Some("habitLog") => by("habit", Part::HabitLog),
        Some("habitCategory") if !deleted => Part::Category,
        Some("profile") if own => Part::Profile,
        Some("contact") if truthy(f.get("profile")) => by("userId", Part::Contact),
        Some("comment") if !deleted => by("item", Part::Comment),
        Some("follow") => keyed(Keyed::Follow),
        Some("notify") => keyed(Keyed::Notify),
        Some("listLayout") => keyed(Keyed::ListLayout),
        Some("seen") => keyed(Keyed::Seen),
        Some("looked") => keyed(Keyed::Looked),
        Some("reminderSeen") => keyed(Keyed::ReminderSeen),
        Some("device") => keyed(Keyed::Device),
        Some("read") => by("item", Part::Read),
        Some("placement") => by("list", Part::Placement),
        Some("item") if item_is_known(f) => Part::Item(Tree {
            id: r.id.clone(),
            list_id: r.space_id.clone(),
            parent: key(f, "parent")
                .filter(|p| !p.is_empty())
                .map(str::to_owned),
            deleted,
        }),
        Some("section") if !deleted => Part::Section,
        Some("list") if own => Part::List,
        _ => Part::Other,
    }
}

/// The records filed by their parts.
#[derive(Debug, Clone, Default)]
pub(super) struct Index {
    pub templates: Bag,
    pub filters: Bag,
    pub calendars: Bag,
    pub categories: Bag,
    pub habits: Bag,
    pub profiles: Bag,
    pub lists: Bag,
    pub contacts: Bag,
    /// Tasks, in the order they came
    pub tasks: Bag,
    /// habitPrefs by habit
    pub habit_prefs: BTreeMap<String, Bag>,
    /// habitLogs by habit
    pub habit_logs: BTreeMap<String, Bag>,
    /// The keyed kinds, by kind and key
    pub keyed: BTreeMap<Keyed, BTreeMap<String, Bag>>,
    /// Tasks by the parent their record names (checked or not)
    pub children_of: Sets,
    /// Tasks by list
    pub tasks_of: Sets,
    /// Comments by task
    pub comments_of: Sets,
    /// Read records by item
    pub reads_of: Sets,
    /// Sections by list
    pub sections_of: Sets,
    /// Placements by list
    pub placements_of: Sets,
    /// Contacts by user
    pub contacts_of: Sets,
}

/// Files `id` under `key`.
fn put(sets: &mut Sets, key: &str, id: &str) {
    sets.entry(key.to_owned())
        .or_default()
        .insert(id.to_owned());
}

/// Takes `id` from under `key`.
fn take(sets: &mut Sets, key: &str, id: &str) {
    if let Some(set) = sets.get_mut(key) {
        set.remove(id);
        if set.is_empty() {
            sets.remove(key);
        }
    }
}

/// Takes `stamp` from the bag under `key`.
fn take_stamp(bags: &mut BTreeMap<String, Bag>, key: &str, stamp: u64) {
    if let Some(bag) = bags.get_mut(key) {
        bag.remove(&stamp);
        if bag.is_empty() {
            bags.remove(key);
        }
    }
}

impl Index {
    /// The bag a part without a key goes in.
    fn bag(&mut self, part: &Part) -> Option<&mut Bag> {
        Some(match part {
            Part::Template => &mut self.templates,
            Part::Filter => &mut self.filters,
            Part::Calendar => &mut self.calendars,
            Part::Category => &mut self.categories,
            Part::Habit => &mut self.habits,
            Part::Profile => &mut self.profiles,
            Part::List => &mut self.lists,
            Part::Contact(_) => &mut self.contacts,
            Part::Item(_) => &mut self.tasks,
            _ => return None,
        })
    }

    /// The keyed bags a part goes in, and its key.
    fn bags<'p>(&mut self, part: &'p Part) -> Option<(&mut BTreeMap<String, Bag>, &'p str)> {
        Some(match part {
            Part::HabitPrefs(h) => (&mut self.habit_prefs, h.as_str()),
            Part::HabitLog(h) => (&mut self.habit_logs, h.as_str()),
            Part::Keyed(k, key) => (self.keyed.entry(*k).or_default(), key.as_str()),
            _ => return None,
        })
    }

    /// Files a record's part.
    pub(super) fn file(&mut self, r: &Record, stamp: u64, part: &Part) {
        let id = r.id.as_str();
        if let Some(bag) = self.bag(part) {
            bag.insert(stamp, id.to_owned());
        }
        if let Some((bags, key)) = self.bags(part) {
            bags.entry(key.to_owned())
                .or_default()
                .insert(stamp, id.to_owned());
        }
        match part {
            Part::Item(t) => {
                if let Some(p) = &t.parent {
                    put(&mut self.children_of, p, id);
                }
                put(&mut self.tasks_of, &t.list_id, id);
            }
            Part::Comment(task) => put(&mut self.comments_of, task, id),
            Part::Read(item) => put(&mut self.reads_of, item, id),
            Part::Section => put(&mut self.sections_of, &r.space_id, id),
            Part::Placement(list) => put(&mut self.placements_of, list, id),
            Part::Contact(user) => put(&mut self.contacts_of, user, id),
            _ => {}
        }
    }

    /// Takes a record's part out again.
    pub(super) fn unfile(&mut self, r: &Record, stamp: u64, part: &Part) {
        let id = r.id.as_str();
        if let Some(bag) = self.bag(part) {
            bag.remove(&stamp);
        }
        if let Some((bags, key)) = self.bags(part) {
            take_stamp(bags, key, stamp);
        }
        if let Part::Keyed(k, _) = part
            && self.keyed.get(k).is_some_and(BTreeMap::is_empty)
        {
            self.keyed.remove(k);
        }
        match part {
            Part::Item(t) => {
                if let Some(p) = &t.parent {
                    take(&mut self.children_of, p, id);
                }
                take(&mut self.tasks_of, &t.list_id, id);
            }
            Part::Comment(task) => take(&mut self.comments_of, task, id),
            Part::Read(item) => take(&mut self.reads_of, item, id),
            Part::Section => take(&mut self.sections_of, &r.space_id, id),
            Part::Placement(list) => take(&mut self.placements_of, list, id),
            Part::Contact(user) => take(&mut self.contacts_of, user, id),
            _ => {}
        }
    }
}

/// The IDs in a set under `key`, or none.
pub(super) fn under<'a>(sets: &'a Sets, key: &str) -> impl Iterator<Item = &'a String> {
    sets.get(key).into_iter().flatten()
}

/// A bag's records in the order they came.
pub(super) fn in_order(bag: Option<&Bag>) -> impl Iterator<Item = &String> {
    bag.into_iter().flat_map(BTreeMap::values)
}

/// Whether nothing is left under any key (for the tests' check that taking every record out
/// leaves an empty index).
#[cfg(test)]
pub(super) fn is_empty(i: &Index) -> bool {
    [
        &i.templates,
        &i.filters,
        &i.calendars,
        &i.categories,
        &i.habits,
        &i.profiles,
        &i.lists,
        &i.contacts,
        &i.tasks,
    ]
    .iter()
    .all(|b| b.is_empty())
        && i.habit_prefs.is_empty()
        && i.habit_logs.is_empty()
        && i.keyed.is_empty()
        && [
            &i.children_of,
            &i.tasks_of,
            &i.comments_of,
            &i.reads_of,
            &i.sections_of,
            &i.placements_of,
            &i.contacts_of,
        ]
        .iter()
        .all(|s| s.is_empty())
}
