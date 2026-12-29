//! A view's grouping and sorting (`apps/web` `arrange.ts`: `sortTasks`, `arrange`, `dueBucket`):
//! what View options choose, worked out as the web works it out.
//!
//! Group headings aren't worded here: each group carries a [`GroupKey`] (a date, a priority, a
//! tag, a list), and the shell words it as the web's `groupingLabel` and `dayLabel` do.

use std::cmp::Ordering;

use ensydo_kernel::dates::{add_days, compare_due};
use ensydo_kernel::hlc::parse_hlc;
use ensydo_kernel::js::{cmp_num, cmp_utf16, truthy};
use ensydo_kernel::tags::tag_key;
use ensydo_kernel::tasks::{Obj, When, missed_deadline, pinned_tasks, when_of};
use ensydo_kernel::view::ViewData;
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use unicode_normalization::UnicodeNormalization as _;
use unicode_normalization::char::is_combining_mark;

use super::row::days_between;
use crate::ahead::Links;

/// How a view's tasks are grouped (`ListView['group']`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Grouping {
    /// One group of everything.
    None,
    /// A list's sections (a list only).
    Section,
    /// By date: overdue, the days of the week, later, no date.
    Due,
    /// By priority, highest first.
    Priority,
    /// By the first tag.
    Tag,
    /// By list (views across lists only).
    List,
    /// By when they changed: This week and Earlier (the Notes view only).
    Changed,
}

/// How a view's tasks are sorted (`ListView['sort']`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Sorting {
    /// The order they were dragged into.
    Manual,
    /// By the date that matters (`whenOf`).
    Due,
    /// Highest priority first.
    Priority,
    /// By title.
    Title,
    /// The last changed first.
    Changed,
}

/// Which way a [`Sorting`] runs: `Asc` is its natural order (earliest, highest, A to Z, newest).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Dir {
    /// The natural order.
    Asc,
    /// The other way round.
    Desc,
}

/// Where a board shows its completed tasks (`ListView['done']`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DoneColumn {
    /// In a Completed column at the board's end (the default).
    Column,
    /// Not, unless the Completed chip is on.
    Hidden,
}

/// Where Today shows its Overdue group (`ListView['overdue']`); unset: under the routines, above
/// the day's tasks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OverduePlace {
    /// Above everything, the routines too.
    Top,
    /// After the day's tasks and This Evening.
    Bottom,
}

/// One of the details a board's task shows below its title.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum CardPart {
    Date,
    Tags,
    People,
    Counts,
}

/// The details a board's tasks show below their title (`ViewConfig.card`): a list of their names
/// in the record, one this version doesn't know left out.
#[expect(
    clippy::struct_excessive_bools,
    reason = "a set of four parts, each shown or not"
)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(from = "Vec<Value>", into = "Vec<CardPart>")]
pub struct CardParts {
    /// Its start or deadline.
    pub date: bool,
    /// Its tags.
    pub tags: bool,
    /// Who it's assigned to.
    pub people: bool,
    /// Its marks: comments, files, notes.
    pub counts: bool,
}

impl CardParts {
    /// Everything: what an unset [`ViewConfig::card`] stands for.
    pub const ALL: Self = Self {
        date: true,
        tags: true,
        people: true,
        counts: true,
    };
}

impl From<Vec<Value>> for CardParts {
    fn from(v: Vec<Value>) -> Self {
        let parts: Vec<CardPart> = v
            .into_iter()
            .filter_map(|p| serde_json::from_value(p).ok())
            .collect();
        let has = |p| parts.contains(&p);
        Self {
            date: has(CardPart::Date),
            tags: has(CardPart::Tags),
            people: has(CardPart::People),
            counts: has(CardPart::Counts),
        }
    }
}

impl From<CardParts> for Vec<CardPart> {
    fn from(c: CardParts) -> Self {
        [
            (c.date, CardPart::Date),
            (c.tags, CardPart::Tags),
            (c.people, CardPart::People),
            (c.counts, CardPart::Counts),
        ]
        .into_iter()
        .filter_map(|(on, p)| on.then_some(p))
        .collect()
    }
}

/// A view's grouping and sorting (`arrange.ts` `ViewConfig`; what a list record's `view` keeps).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewConfig {
    /// The grouping.
    pub group: Grouping,
    /// The sorting.
    pub sort: Sorting,
    /// Its direction.
    pub dir: Dir,
    /// Where a board shows its completed tasks; a Completed column when unset (or one this
    /// version doesn't know).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "lenient"
    )]
    pub done: Option<DoneColumn>,
    /// A row's title is cut after this many lines, 0 for never; 2 when unset.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "lenient"
    )]
    pub lines: Option<u8>,
    /// Rows show their description's start (off when unset).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "lenient"
    )]
    pub notes: Option<bool>,
    /// A board's tasks as cards (off when unset).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "lenient"
    )]
    pub cards: Option<bool>,
    /// What a board's tasks show below their title; everything when unset.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "lenient"
    )]
    pub card: Option<CardParts>,
    /// Today only: where its Overdue group goes (under the routines when unset).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "lenient"
    )]
    pub overdue: Option<OverduePlace>,
    /// Which of [`Self::group`], [`Self::sort`] and [`Self::dir`] someone picked on this device
    /// (6zRmgfRH): stored with them from this version on, so the others follow the view's
    /// default and a default picked again sticks. Unset: stored before ([`Self::over`]).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "lenient"
    )]
    pub picked: Option<Picked>,
}

/// [`ViewConfig::picked`]: a bit for each of the grouping, the sorting and the direction.
#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize,
)]
#[serde(transparent)]
pub struct Picked(pub u8);

impl Picked {
    /// The grouping.
    pub const GROUP: u8 = 1;
    /// The sorting.
    pub const SORT: u8 = 2;
    /// The direction.
    pub const DIR: u8 = 4;
    /// All three.
    pub const ALL: Self = Self(Self::GROUP | Self::SORT | Self::DIR);

    fn has(self, bit: u8) -> bool {
        self.0 & bit != 0
    }
}

/// A value of a shape this version doesn't know reads as unset.
fn lenient<'de, D, T>(d: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: serde::de::DeserializeOwned,
{
    Ok(serde_json::from_value(Value::deserialize(d)?).ok())
}

impl ViewConfig {
    /// This device's stored View options for a view whose default is `default`: what was picked
    /// of the grouping, sorting and direction, the default's for the rest, with what was picked
    /// said in [`Self::picked`] (a change adds to it). Stored before there was `picked`: all
    /// three were picked, unless the grouping and sorting are the view's `old` default in its
    /// natural direction: a change of any other option stored those along, so none of the three
    /// counts as picked (6zRmgfRH). Turned the other way round, it was chosen, all of it.
    #[must_use]
    pub fn over(self, default: Self, old: Option<(Grouping, Sorting)>) -> Self {
        let picked = self.picked.unwrap_or(
            if old == Some((self.group, self.sort)) && self.dir == Dir::Asc {
                Picked(0)
            } else {
                Picked::ALL
            },
        );
        Self {
            group: if picked.has(Picked::GROUP) {
                self.group
            } else {
                default.group
            },
            sort: if picked.has(Picked::SORT) {
                self.sort
            } else {
                default.sort
            },
            dir: if picked.has(Picked::DIR) {
                self.dir
            } else {
                default.dir
            },
            picked: Some(picked),
            ..self
        }
    }

    /// `defaultConfig('list')`: by section, in the dragged order.
    pub const LIST: Self = Self {
        group: Grouping::Section,
        sort: Sorting::Manual,
        dir: Dir::Asc,
        done: None,
        lines: None,
        notes: None,
        cards: None,
        card: None,
        overdue: None,
        picked: None,
    };

    /// A record's `view` field, `None` when it isn't one (absent, or from a newer app).
    #[must_use]
    pub fn of_record(v: Option<&Value>) -> Option<Self> {
        fn pick<T: serde::de::DeserializeOwned>(o: &Obj, k: &str) -> Option<T> {
            o.get(k)
                .cloned()
                .and_then(|x| serde_json::from_value(x).ok())
        }
        let o = v?.as_object()?;
        Some(Self {
            // The Notes view's own grouping isn't a list's (`ListViewSchema` doesn't know it).
            group: pick(o, "group").filter(|g| *g != Grouping::Changed)?,
            sort: pick(o, "sort")?,
            dir: pick(o, "dir")?,
            done: pick(o, "done"),
            lines: pick(o, "lines"),
            notes: pick(o, "notes"),
            cards: pick(o, "cards"),
            card: pick(o, "card"),
            overdue: pick(o, "overdue"),
            // A device's own: a record doesn't keep it.
            picked: None,
        })
    }
}

/// `groupings('list')`: what a list's View options offer, in the menu's order.
pub const LIST_GROUPINGS: [Grouping; 5] = [
    Grouping::Section,
    Grouping::None,
    Grouping::Due,
    Grouping::Priority,
    Grouping::Tag,
];

/// `BOARD_GROUPINGS`: what a list's board offers, in the menu's order (no `none`).
pub const BOARD_GROUPINGS: [Grouping; 4] = [
    Grouping::Section,
    Grouping::Due,
    Grouping::Priority,
    Grouping::Tag,
];

/// `SORTINGS`: what View options offer, in the menu's order.
pub const SORTINGS: [Sorting; 5] = [
    Sorting::Manual,
    Sorting::Due,
    Sorting::Priority,
    Sorting::Title,
    Sorting::Changed,
];

/// Which group: the shell words its heading.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum GroupKey {
    /// Pinned tasks, above the others whatever the grouping, in the order they were pinned.
    Pinned,
    /// Everything, without a heading (grouping `none`).
    All,
    /// A missed deadline (in red).
    Overdue,
    /// A day within the week: today and the six after it.
    Day {
        /// `YYYY-MM-DD`.
        date: String,
        /// Days from today (0 is today).
        days: i64,
    },
    /// Further than the week.
    Later,
    /// Without a date.
    NoDate,
    /// A priority (3 is the highest, 0 none).
    Priority {
        /// Which.
        priority: i64,
    },
    /// Tasks whose first tag is this one.
    Tag {
        /// The tag as the first task in the group has it.
        tag: String,
    },
    /// Tasks without tags.
    NoTag,
    /// A list's tasks.
    List {
        /// The list's id.
        id: String,
    },
    /// Changed in the last 7 days (the Notes view).
    Week,
    /// Changed before (the Notes view).
    Earlier,
}

fn text<'a>(t: &'a Obj, key: &str) -> &'a str {
    t.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn priority(t: &Obj) -> f64 {
    t.get("priority").and_then(Value::as_f64).unwrap_or(0.0)
}

/// `whenOf(t, today)`: the date that matters, as the task has it.
fn when<'a>(t: &'a Obj, today: &'a Obj) -> Option<&'a Obj> {
    let date = |k: &str| t.get(k).and_then(Value::as_object);
    let s = today
        .get("date")
        .and_then(Value::as_str)
        .unwrap_or_default();
    match when_of(t, s) {
        When::Start => date("start"),
        When::Deadline => date("deadline"),
        When::Today => Some(today),
    }
}

fn day(today: &str) -> Obj {
    let mut o = Map::new();
    o.insert("date".into(), Value::String(today.to_owned()));
    o.insert("time".into(), Value::Null);
    o
}

/// `lastActivity`: its newest change (the HLC it was `touched` at) or its newest comment (ms).
#[must_use]
pub fn last_activity(t: &Obj) -> f64 {
    #[expect(clippy::cast_precision_loss, reason = "ms since 1970 are below 2^53")]
    let mut at = parse_hlc(text(t, "touched")).map_or(0.0, |h| h.wall as f64);
    for c in t
        .get("comments")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
    {
        let when = c
            .get("editedAt")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .or_else(|| c.get("createdAt").and_then(Value::as_str))
            .unwrap_or_default();
        #[expect(clippy::cast_precision_loss, reason = "ms since 1970 are below 2^53")]
        let ms = when
            .parse::<jiff::Timestamp>()
            .map_or(0.0, |x| x.as_millisecond() as f64);
        at = at.max(ms);
    }
    at
}

/// `links.ts` `plainTitle`: Markdown links (`[text](https://…)`) as their text.
#[must_use]
pub fn plain_title(title: &str) -> String {
    let mut links = Links::default();
    let mut out = String::with_capacity(title.len());
    let mut done = 0;
    let mut at = 0;
    while let Some(i) = title.get(at..).and_then(|rest| rest.find('[')) {
        let open = at + i;
        at = open + 1;
        if let Some(link) = links.at(title, open).filter(|l| opens(l.address)) {
            out.push_str(title.get(done..open).unwrap_or_default());
            out.push_str(link.label);
            done = link.end;
            at = done;
        }
    }
    out.push_str(title.get(done..).unwrap_or_default());
    out
}

/// Where `hide_escapes` keeps the signs: characters nothing looks for.
const HIDDEN: u32 = 0xe000;

/// `hideEscapes`: the signs with a backslash as characters nothing looks for: `24\. Dec` and
/// `a\_b` have no marks in them. `as_read` makes them signs again.
pub(super) fn hide_escapes(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        let hidden = chars
            .next_if(|next| c == '\\' && next.is_ascii_punctuation())
            .and_then(|sign| char::from_u32(HIDDEN + u32::from(sign)));
        out.push(hidden.unwrap_or(c));
    }
    out
}

/// `asRead`: what's left of a line of Markdown without its marks as it reads: the signs
/// `hide_escapes` hid, and the ones the editor writes in words (`Milk &amp; eggs`, 6oMzaW6t).
pub(super) fn as_read(text: &str) -> String {
    const WORDS: [(&str, &str); 9] = [
        ("<strong>", ""),
        ("</strong>", ""),
        ("<em>", ""),
        ("</em>", ""),
        ("&amp;", "&"),
        ("&lt;", "<"),
        ("&gt;", ">"),
        ("&nbsp;", "\u{a0}"),
        ("&#32;", " "),
    ];
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(c) = rest.chars().next() {
        let word = WORDS
            .iter()
            .filter(|_| matches!(c, '<' | '&'))
            .find_map(|(word, read)| rest.strip_prefix(word).map(|after| (after, *read)));
        if let Some((after, read)) = word {
            out.push_str(read);
            rest = after;
            continue;
        }
        let sign = u32::from(c)
            .checked_sub(HIDDEN)
            .and_then(char::from_u32)
            .filter(char::is_ascii_punctuation);
        out.push(sign.unwrap_or(c));
        rest = rest.get(c.len_utf8()..).unwrap_or_default();
    }
    out
}

/// Whether an address starts as one the app opens (`safeHref`).
fn opens(address: &str) -> bool {
    ["http://", "https://", "mailto:", "www."].iter().any(|p| {
        address
            .get(..p.len())
            .is_some_and(|head| head.eq_ignore_ascii_case(p))
    })
}

/// A title as `localeCompare(…, { sensitivity: 'base' })` compares it, as near as this gets
/// without a locale's collation: letters without case and accents (`É` as `e`); everything else
/// by code unit, so emoji, `ß`, `ø` and punctuation can sort apart from the web
/// (`docs/decisions/native-title-sort-collation.md`). Equal is a tie, broken by the manual order.
pub(super) fn fold(s: &str) -> String {
    s.nfd()
        .filter(|c| !is_combining_mark(*c))
        .flat_map(char::to_lowercase)
        .collect()
}

/// A task's keys for [`Sorter`]: its list's place, folded title, last activity, worked out once
/// per task, not per comparison.
pub(super) struct Keys<'a> {
    list: usize,
    order: &'a str,
    id: &'a str,
    when: Option<&'a Obj>,
    priority: f64,
    title: String,
    activity: f64,
}

/// `sortTasks`' comparison, as View options say; ties in the manual order (so two tasks are
/// equal only when they are the same task).
pub(super) struct Sorter<'v> {
    lists: IndexMap<&'v str, usize>,
    today: Obj,
    sort: Sorting,
    dir: Dir,
}

impl<'v> Sorter<'v> {
    /// For `view`'s lists on day `today`.
    pub(super) fn new(view: &'v ViewData, sort: Sorting, dir: Dir, today: &str) -> Self {
        Self {
            lists: view
                .lists
                .iter()
                .enumerate()
                .rev()
                .map(|(i, l)| (l.as_str(), i))
                .collect(),
            today: day(today),
            sort,
            dir,
        }
    }

    /// Task `t`'s keys.
    pub(super) fn keys<'a>(&'a self, t: &'a Obj) -> Keys<'a> {
        let sort = self.sort;
        Keys {
            list: self.lists.get(text(t, "listId")).copied().unwrap_or(0),
            order: text(t, "order"),
            id: text(t, "id"),
            when: if sort == Sorting::Due {
                when(t, &self.today)
            } else {
                None
            },
            priority: priority(t),
            title: if sort == Sorting::Title {
                fold(&plain_title(text(t, "title")))
            } else {
                String::new()
            },
            activity: if sort == Sorting::Changed {
                last_activity(t)
            } else {
                0.0
            },
        }
    }

    /// Where `a` goes against `b`.
    pub(super) fn cmp(&self, a: &Keys<'_>, b: &Keys<'_>) -> Ordering {
        self.cmp_tie(a, b, || Ordering::Equal)
    }

    /// [`Self::cmp`] with ties broken by `tie` before the manual order (`sortTasks`' `tie`).
    pub(super) fn cmp_tie(
        &self,
        a: &Keys<'_>,
        b: &Keys<'_>,
        tie: impl FnOnce() -> Ordering,
    ) -> Ordering {
        let manual = |a: &Keys<'_>, b: &Keys<'_>| {
            a.list
                .cmp(&b.list)
                .then_with(|| cmp_utf16(a.order, b.order))
                .then_with(|| cmp_utf16(a.id, b.id))
        };
        let higher = || cmp_num(b.priority, a.priority);
        if self.sort == Sorting::Due {
            let (da, db) = (a.when.is_some(), b.when.is_some());
            if da != db {
                return if da {
                    Ordering::Less
                } else {
                    Ordering::Greater
                };
            }
        }
        let o = match self.sort {
            Sorting::Manual => manual(a, b),
            // Tasks without a date go last either way; the same date puts higher priorities first.
            Sorting::Due => compare_due(a.when, b.when).then_with(higher),
            Sorting::Priority => higher(),
            Sorting::Title => cmp_utf16(&a.title, &b.title),
            Sorting::Changed => cmp_num(b.activity, a.activity),
        };
        let o = if self.dir == Dir::Desc {
            o.reverse()
        } else {
            o
        };
        o.then_with(tie).then_with(|| manual(a, b))
    }
}

/// `sortTasks(tasks, sort, dir, lists)`: sorted as View options say; ties in the manual order.
/// Each task's keys are worked out once, not per comparison: a list can hold thousands.
pub fn sort_tasks(view: &ViewData, tasks: &mut [&Obj], sort: Sorting, dir: Dir, today: &str) {
    let sorter = Sorter::new(view, sort, dir, today);
    let keys: Vec<Keys<'_>> = tasks.iter().map(|t| sorter.keys(t)).collect();
    let mut order: Vec<(&Obj, &Keys<'_>)> = tasks.iter().copied().zip(keys.iter()).collect();
    order.sort_by(|&(_, a), &(_, b)| sorter.cmp(a, b));
    let sorted: Vec<&Obj> = order.into_iter().map(|(t, _)| t).collect();
    tasks.copy_from_slice(&sorted);
}

/// `sortTasks(tasks, sort, dir, lists, null, tie)`: [`sort_tasks`] with ties broken by `tie`
/// before the manual order.
pub fn sort_tasks_tie(
    view: &ViewData,
    tasks: &mut [&Obj],
    sort: Sorting,
    dir: Dir,
    today: &str,
    tie: &dyn Fn(&Obj, &Obj) -> Ordering,
) {
    let sorter = Sorter::new(view, sort, dir, today);
    let keys: Vec<Keys<'_>> = tasks.iter().map(|t| sorter.keys(t)).collect();
    let mut order: Vec<(&Obj, &Keys<'_>)> = tasks.iter().copied().zip(keys.iter()).collect();
    order.sort_by(|&(ta, a), &(tb, b)| sorter.cmp_tie(a, b, || tie(ta, tb)));
    let sorted: Vec<&Obj> = order.into_iter().map(|(t, _)| t).collect();
    tasks.copy_from_slice(&sorted);
}

/// `dueBucket`: the task's date group and where it goes among them.
fn due_bucket(t: &Obj, today: &str) -> (GroupKey, String) {
    if missed_deadline(t, today) {
        return (GroupKey::Overdue, "0".into());
    }
    let d = day(today);
    let date = when(t, &d)
        .and_then(|w| w.get("date"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty());
    let Some(date) = date else {
        return (GroupKey::NoDate, "9".into());
    };
    if cmp_utf16(date, &add_days(today, 6.0)).is_le() {
        let days = days_between(today, date).unwrap_or_default();
        return (
            GroupKey::Day {
                date: date.to_owned(),
                days,
            },
            format!("1{date}"),
        );
    }
    (GroupKey::Later, "8".into())
}

/// The group of `t` under `group` and its place (`arrangeUnpinned`'s `put`).
pub(super) fn group_of(
    view: &ViewData,
    t: &Obj,
    group: Grouping,
    today: &str,
) -> (GroupKey, String) {
    if group == Grouping::Due {
        return due_bucket(t, today);
    }
    let key = group_key(t, group, today);
    let at = match &key {
        GroupKey::Priority { priority } => (3 - priority).to_string(),
        GroupKey::Tag { tag } => format!("0{}", tag_key(tag)),
        GroupKey::NoTag => "1".into(),
        GroupKey::List { id } => {
            let at = view.lists.iter().position(|l| l == id).unwrap_or(0);
            format!("{at:05}")
        }
        // (`changed` is the Notes view's own: `arrangeNotes`.)
        _ => String::new(),
    };
    (key, at)
}

/// The group of `t` under `group` (its key alone, [`group_of`]'s), compared with [`same_group`]
/// by a drop that takes a neighbour's value only while it stays in its group (`adoptChanges`).
pub(crate) fn group_key(t: &Obj, group: Grouping, today: &str) -> GroupKey {
    match group {
        Grouping::Due => due_bucket(t, today).0,
        Grouping::Priority => {
            #[expect(clippy::cast_possible_truncation, reason = "a priority, 0 to 3")]
            let p = priority(t) as i64;
            GroupKey::Priority { priority: p }
        }
        Grouping::List => GroupKey::List {
            id: text(t, "listId").to_owned(),
        },
        Grouping::Tag => match t
            .get("tags")
            .and_then(Value::as_array)
            .and_then(|a| a.first())
            .and_then(Value::as_str)
            .filter(|t| !t.is_empty())
        {
            Some(tag) => GroupKey::Tag {
                tag: tag.to_owned(),
            },
            None => GroupKey::NoTag,
        },
        Grouping::None | Grouping::Section | Grouping::Changed => GroupKey::All,
    }
}

/// The grouping key of a [`GroupKey::Tag`] is the tag's `tagKey`: "#Work" and "#work" together.
pub(crate) fn same_group(a: &GroupKey, b: &GroupKey) -> bool {
    match (a, b) {
        (GroupKey::Tag { tag: x }, GroupKey::Tag { tag: y }) => tag_key(x) == tag_key(y),
        _ => a == b,
    }
}

/// `arrange(tasks, config, { lists, today })`: pinned tasks first in a group of their own (in the
/// order they were pinned), then the others sorted and grouped (grouping `none` and `section`:
/// one [`GroupKey::All`] group, even when empty). Groups with tasks only, in the web's order.
#[must_use]
pub fn arrange<'a>(
    view: &ViewData,
    tasks: &[&'a Obj],
    config: ViewConfig,
    today: &str,
) -> Vec<(GroupKey, Vec<&'a Obj>)> {
    let pinned: Vec<&Obj> = pinned_tasks(tasks)
        .into_iter()
        .filter_map(|i| tasks.get(i).copied())
        .collect();
    let rest: Vec<&Obj> = tasks
        .iter()
        .copied()
        .filter(|t| !truthy(t.get("pinnedAt")))
        .collect();
    let mut out = Vec::new();
    if !pinned.is_empty() {
        out.push((GroupKey::Pinned, pinned));
    }
    out.extend(arrange_unpinned(view, rest, config, today));
    out
}

/// `arrangeUnpinned` (`arrange(…, { unpinned: true })`, a board's): sorted and grouped, pinned
/// tasks among the others.
pub(super) fn arrange_unpinned<'a>(
    view: &ViewData,
    mut tasks: Vec<&'a Obj>,
    config: ViewConfig,
    today: &str,
) -> Vec<(GroupKey, Vec<&'a Obj>)> {
    sort_tasks(view, &mut tasks, config.sort, config.dir, today);
    if matches!(
        config.group,
        Grouping::None | Grouping::Section | Grouping::Changed
    ) {
        return vec![(GroupKey::All, tasks)];
    }
    let mut groups: Vec<(GroupKey, String, Vec<&Obj>)> = Vec::new();
    for t in tasks {
        let (key, order) = group_of(view, t, config.group, today);
        match groups.iter_mut().find(|(k, _, _)| same_group(k, &key)) {
            Some((_, _, ts)) => ts.push(t),
            None => groups.push((key, order, vec![t])),
        }
    }
    groups.sort_by(|a, b| cmp_utf16(&a.1, &b.1));
    groups.into_iter().map(|(k, _, ts)| (k, ts)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_title_keeps_markdown_link_text_only_for_safe_links() {
        assert_eq!(
            plain_title("Read [the doc](https://x.org/a) now"),
            "Read the doc now"
        );
        assert_eq!(
            plain_title("[a](javascript:alert(1))"),
            "[a](javascript:alert(1))"
        );
        assert_eq!(plain_title("[a](https://x.org/(b)) c"), "a c");
        assert_eq!(plain_title("no [link] here"), "no [link] here");
        assert_eq!(plain_title("[x]"), "[x]");
    }

    #[test]
    fn base_compare_ignores_case_and_accents() {
        assert_eq!(fold("Émile"), fold("emile"));
        assert!(fold("apple") < fold("Banana"));
    }

    #[test]
    fn a_record_view_from_a_newer_app_is_none_and_its_lines_description_and_cards_are_read() {
        let v = serde_json::json!({ "group": "weekday", "sort": "due", "dir": "asc" });
        assert_eq!(ViewConfig::of_record(Some(&v)), None);
        let v = serde_json::json!({
            "group": "tag", "sort": "title", "dir": "desc", "lines": 3, "notes": true,
            "cards": "maybe", "card": ["tags", "cover"]
        });
        assert_eq!(
            ViewConfig::of_record(Some(&v)),
            Some(ViewConfig {
                group: Grouping::Tag,
                sort: Sorting::Title,
                dir: Dir::Desc,
                done: None,
                lines: Some(3),
                notes: Some(true),
                cards: None,
                card: Some(CardParts {
                    date: false,
                    tags: true,
                    people: false,
                    counts: false,
                }),
                overdue: None,
                picked: None,
            })
        );
    }

    fn stored(group: Grouping, sort: Sorting, picked: Option<Picked>) -> ViewConfig {
        ViewConfig {
            group,
            sort,
            dir: Dir::Desc,
            lines: Some(2),
            picked,
            ..ViewConfig::LIST
        }
    }

    const NEW: ViewConfig = ViewConfig {
        group: Grouping::Due,
        sort: Sorting::Priority,
        ..ViewConfig::LIST
    };
    const OLD: Option<(Grouping, Sorting)> = Some((Grouping::List, Sorting::Due));

    /// 6zRmgfRH: options stored before `picked` whose grouping and sorting are the view's old
    /// default were stored along with another change: the view's new default shows, the rest stays.
    #[test]
    fn a_stored_old_default_counts_as_not_picked() {
        let old = ViewConfig {
            dir: Dir::Asc,
            ..stored(Grouping::List, Sorting::Due, None)
        };
        let v = old.over(NEW, OLD);
        assert_eq!(
            (v.group, v.sort, v.dir, v.lines, v.picked),
            (
                Grouping::Due,
                Sorting::Priority,
                Dir::Asc,
                Some(2),
                Some(Picked(0))
            )
        );
    }

    /// Any other value stored before `picked` was someone's choice and stays.
    #[test]
    fn other_values_stored_before_stay() {
        for (g, s) in [
            (Grouping::List, Sorting::Title),
            (Grouping::Priority, Sorting::Due),
        ] {
            let v = stored(g, s, None).over(NEW, OLD);
            assert_eq!(
                (v.group, v.sort, v.dir, v.picked),
                (g, s, Dir::Desc, Some(Picked::ALL))
            );
        }
        // The old default turned the other way round was chosen, all of it.
        let v = stored(Grouping::List, Sorting::Due, None).over(NEW, OLD);
        assert_eq!(
            (v.group, v.sort, v.dir, v.picked),
            (Grouping::List, Sorting::Due, Dir::Desc, Some(Picked::ALL))
        );
        // A view without an old default keeps whatever was stored.
        let v = stored(Grouping::List, Sorting::Due, None).over(NEW, None);
        assert_eq!((v.group, v.sort), (Grouping::List, Sorting::Due));
    }

    /// From now on only what was picked counts: the old default picked again sticks, and what
    /// wasn't picked follows the view's default.
    #[test]
    fn what_was_picked_wins_and_the_rest_follows_the_default() {
        let again = stored(Grouping::List, Sorting::Due, Some(Picked::ALL)).over(NEW, OLD);
        assert_eq!((again.group, again.sort), (Grouping::List, Sorting::Due));
        let group =
            stored(Grouping::List, Sorting::Due, Some(Picked(Picked::GROUP))).over(NEW, OLD);
        assert_eq!(
            (group.group, group.sort, group.dir, group.picked),
            (
                Grouping::List,
                Sorting::Priority,
                Dir::Asc,
                Some(Picked(Picked::GROUP))
            )
        );
    }

    /// `picked` reads and writes as a plain number, an unknown shape reads as unset.
    #[test]
    fn picked_is_stored_as_a_number() {
        let v = stored(Grouping::List, Sorting::Due, Some(Picked(3)));
        let json = serde_json::to_value(v).ok();
        assert_eq!(
            json.as_ref().and_then(|j| j.get("picked")),
            Some(&serde_json::json!(3))
        );
        let back: Option<ViewConfig> = json.and_then(|j| serde_json::from_value(j).ok());
        assert_eq!(back.and_then(|b| b.picked), Some(Picked(3)));
        let odd: Option<ViewConfig> = serde_json::from_value(serde_json::json!({
            "group": "list", "sort": "due", "dir": "asc", "picked": "yes"
        }))
        .ok();
        assert_eq!(odd.map(|o| o.picked), Some(None));
    }

    #[test]
    fn long_titles_are_read_in_linear_time() {
        let read = |t: &str| {
            let _ = plain_title(t);
        };
        crate::ahead::assert_linear(|part| "[".repeat(400_000 / part), read);
        crate::ahead::assert_linear(
            |part| {
                let n = 50_000 / part;
                format!("{}](x:{})", "[".repeat(n), "a".repeat(n))
            },
            read,
        );
    }
}
