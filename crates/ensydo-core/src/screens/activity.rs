//! Activity (the web's `ActivityView.svelte`, `history.ts` `FILTER_KINDS`, `filterKind`,
//! `withoutAreasMade`, `area-rows.ts` `usedAreaGroups`): what happened in the user's lists, by
//! them and the people they share with, newest first, as feed cards ([`feed`]), filtered by
//! person, list (an area takes in its lists), kind and the task's title. The filters are the
//! key's ([`Filters`]): choosing one is a new key, as the web's are the page's own state.
//!
//! Only the first [`STEP`] events (the key's `limit`: more with "Show more") become cards, so
//! what crosses to the shell stays the same size however long the history.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::areas::{AreaList, SHARED_WITH_YOU, area_groups, shows_areas};
use ensydo_kernel::history::HistoryEvent;
use ensydo_kernel::js::truthy;
use ensydo_kernel::view::ViewData;
use ensydo_types::protocol::{SpaceInfo, SpaceRole};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::arrange::plain_title;
use super::feed::{self, FeedCard, FeedPerson, Say};
use super::routine_move::{role_in, shared_in};
use super::row::Rows;
use super::search::ListMark;

/// How many events show at first, and how many more each "Show more" adds (ActivityCards'
/// `step`).
pub const STEP: u32 = 60;

/// What the timeline can be filtered by (`FILTER_KINDS`): "edited" takes in renaming, dates and
/// the rest. The shell words each (`history_kind_<kind>`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    /// Made.
    Created,
    /// Completed, won't do or reopened.
    Completed,
    /// Any field changed, a list archived or back.
    Edited,
    /// Assigned or unassigned.
    Assigned,
    /// Moved to another list.
    Moved,
    /// Deleted or restored.
    Deleted,
    /// Commented.
    Comment,
}

/// The kinds in the web's order.
pub const KINDS: [Kind; 7] = [
    Kind::Created,
    Kind::Completed,
    Kind::Edited,
    Kind::Assigned,
    Kind::Moved,
    Kind::Deleted,
    Kind::Comment,
];

impl Kind {
    /// `filterKind`: the filter an event's kind falls under; none for a kind it doesn't know.
    #[must_use]
    pub fn of(kind: &str) -> Option<Self> {
        Some(match kind {
            "created" => Self::Created,
            "completed" | "cancelled" | "reopened" => Self::Completed,
            "edited" | "archived" | "unarchived" => Self::Edited,
            "assigned" => Self::Assigned,
            "moved" => Self::Moved,
            "deleted" | "restored" => Self::Deleted,
            "comment" => Self::Comment,
            _ => return None,
        })
    }
}

/// The filters as chosen (the key's): none chosen of a kind lets all through.
#[derive(Debug, Clone, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Filters {
    /// The people (user ids).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub people: Vec<String>,
    /// The lists' ids, and `area:<key>` for an area (all its lists).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lists: Vec<String>,
    /// The kinds.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub kinds: Vec<Kind>,
    /// Words in the task's (or list's) title.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub query: String,
    /// One task's own history (its card's Activity): that task's events but its comments, which
    /// its card shows itself.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub task: String,
}

impl Filters {
    /// Whether any filter is on (`filtering`: Clear filters shows).
    #[must_use]
    pub fn on(&self) -> bool {
        !self.people.is_empty()
            || !self.lists.is_empty()
            || !self.kinds.is_empty()
            || !self.query.trim().is_empty()
    }
}

/// A person to filter by.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonChoice {
    /// Who (the shell's "You" for the user, "Someone" without a name).
    #[serde(flatten)]
    pub person: FeedPerson,
    /// Chosen.
    pub chosen: bool,
}

/// What a list choice is, for its words.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ListIs {
    /// The Inbox (`list_inbox`).
    Inbox,
    /// A list (its name as shown in its area; empty: `untitled`).
    List,
    /// An area of the user's (its name; empty: `untitled`).
    Area,
    /// The first area while the user has none (`area_default`).
    Personal,
    /// Lists shared with the user alone (`area_shared_with_you`).
    SharedWithYou,
}

/// A list (or an area: all its lists) to filter by, in the sidebar's order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListChoice {
    /// The list's id, or `area:<key>` for an area.
    pub id: String,
    /// What it is.
    pub is: ListIs,
    /// Its name as shown (a list's below its area: "Garden › Beds").
    pub name: String,
    /// 1 for a list under its area's heading.
    pub depth: u8,
    /// Its mark (a list's, an area's own); none for the built-in areas.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mark: Option<ListMark>,
    /// Chosen.
    pub chosen: bool,
}

/// A kind to filter by.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KindChoice {
    /// Which.
    pub kind: Kind,
    /// Chosen.
    pub chosen: bool,
}

/// Why nothing shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Empty {
    /// Nothing has happened yet (`history_empty`).
    Nothing,
    /// Nothing matches the filters (`history_empty_filtered`).
    Filtered,
}

/// Activity's model.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityScreen {
    /// Something happened: the search field and the filter chips show.
    pub any: bool,
    /// The people who did something, the user first; empty with fewer than two (no chip).
    pub people: Vec<PersonChoice>,
    /// The Inbox and the areas with their lists that something happened in; empty with fewer
    /// than two (no chip).
    pub lists: Vec<ListChoice>,
    /// The kinds, all of them while something happened.
    pub kinds: Vec<KindChoice>,
    /// A filter is on: Clear filters.
    pub filtering: bool,
    /// What matches, as cards, newest first, up to the key's `limit`.
    pub cards: Vec<FeedCard>,
    /// More match than shown: "Show more" (a key with a larger `limit`).
    pub more: bool,
    /// For one task's own history (the key's `task`): how many events it has, the shown ones
    /// and the rest, for its card's "Activity (n)". None for every other key.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub total: Option<u32>,
    /// Nothing shows, and why.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub empty: Option<Empty>,
}

/// What Activity is worked out from besides the view.
pub struct Inputs<'a> {
    /// Every event, newest first.
    pub events: &'a [HistoryEvent],
    /// The spaces the user is in: whose lists are theirs, which are shared (for the areas).
    pub spaces: &'a [SpaceInfo],
    /// The filters.
    pub filters: &'a Filters,
    /// How many events to show.
    pub limit: u32,
    /// The addresses known of people ([`Say::emails`]).
    pub emails: &'a super::members::Emails,
}

fn s<'a>(e: &'a HistoryEvent, k: &str) -> Option<&'a str> {
    e.get(k).and_then(Value::as_str)
}

/// The view's lists (archived and trashed ones too, each where it would be back), as the areas
/// read them.
fn all_lists(view: &ViewData) -> Vec<AreaList> {
    let text = |f: &serde_json::Map<String, Value>, k: &str| {
        f.get(k)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned()
    };
    view.lists
        .iter()
        .chain(&view.archived_lists)
        .chain(&view.trashed_lists)
        .filter_map(|id| view.all_lists.get(id).map(|l| (id, &l.fields)))
        .map(|(id, f)| AreaList {
            id: id.clone(),
            name: text(f, "name"),
            inbox: truthy(f.get("inbox")),
            order: text(f, "order"),
            parent: Some(text(f, "parent")).filter(|p| !p.is_empty()),
            is_area: f.get("kind").and_then(Value::as_str) == Some("area"),
            archived: false,
            deleted: false,
        })
        .collect()
}

/// The list choices (`listsIn`) and each list's area key (`areaOf`), for the lists in `used`.
fn list_choices(
    view: &ViewData,
    spaces: &[SpaceInfo],
    used: &BTreeSet<&str>,
) -> (Vec<ListChoice>, BTreeMap<String, String>) {
    let lists = all_lists(view);
    let mut out = Vec::new();
    if let Some(inbox) = lists
        .iter()
        .find(|l| l.inbox && used.contains(l.id.as_str()))
    {
        out.push(ListChoice {
            id: inbox.id.clone(),
            is: ListIs::Inbox,
            name: String::new(),
            depth: 0,
            mark: Some(ListMark::of(view, &inbox.id)),
            chosen: false,
        });
    }
    // `usedAreaGroups`: the areas with only the lists something happened in (an area kept for
    // its own events too).
    let groups: Vec<_> = area_groups(
        &lists,
        &mut |l| role_in(spaces, l) == SpaceRole::Owner,
        &mut |l| shared_in(spaces, l),
    )
    .into_iter()
    .filter_map(|mut g| {
        g.lists
            .retain(|(i, _)| lists.get(*i).is_some_and(|l| used.contains(l.id.as_str())));
        let area = g.area.and_then(|i| lists.get(i));
        (!g.lists.is_empty() || area.is_some_and(|a| used.contains(a.id.as_str()))).then_some(g)
    })
    .collect();
    let headings = shows_areas(&groups);
    let mut area_of = BTreeMap::new();
    for g in &groups {
        let area = g.area.and_then(|i| lists.get(i));
        if let Some(a) = area {
            area_of.insert(a.id.clone(), g.key.clone());
        }
        if headings {
            let (is, name, mark) = match area {
                Some(a) => (
                    ListIs::Area,
                    a.name.clone(),
                    Some(ListMark::of(view, &a.id)),
                ),
                None if g.key == SHARED_WITH_YOU => (ListIs::SharedWithYou, String::new(), None),
                None => (ListIs::Personal, String::new(), None),
            };
            out.push(ListChoice {
                id: format!("area:{}", g.key),
                is,
                name,
                depth: 0,
                mark,
                chosen: false,
            });
        }
        for (i, name) in &g.lists {
            let Some(l) = lists.get(*i) else { continue };
            area_of.insert(l.id.clone(), g.key.clone());
            out.push(ListChoice {
                id: l.id.clone(),
                is: ListIs::List,
                name: name.clone(),
                depth: u8::from(headings),
                mark: Some(ListMark::of(view, &l.id)),
                chosen: false,
            });
        }
    }
    (out, area_of)
}

/// What a title filter reads of an event: its task's title as it is now (else as it was), a
/// list's name.
fn title_of(view: &ViewData, e: &HistoryEvent) -> String {
    let item = s(e, "item").unwrap_or_default();
    if s(e, "on").is_some() {
        if let Some(l) = view.all_lists.get(item) {
            return l
                .fields
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned();
        }
    } else if let Some(t) = view.tasks.get(item) {
        return plain_title(t.get("title").and_then(Value::as_str).unwrap_or_default());
    }
    s(e, "title").unwrap_or_default().to_owned()
}

/// Activity's model.
#[must_use]
pub(super) fn build(view: &ViewData, cx: &Cx, rows: &Rows<'_>, i: &Inputs<'_>) -> ActivityScreen {
    let me = cx.me.as_deref().unwrap_or("");
    let f = i.filters;
    let events: Vec<&HistoryEvent> = if me.is_empty() {
        Vec::new()
    } else {
        i.events
            .iter()
            .filter(|e| !feed::area_made(view, e))
            .collect()
    };
    let say = Say::new(view, cx, i.emails);

    // Who and where, from every event.
    let mut people: Vec<&str> = Vec::new();
    let mut seen: BTreeSet<&str> = BTreeSet::new();
    let mut used: BTreeSet<&str> = BTreeSet::new();
    for e in &events {
        if let Some(by) = s(e, "by").filter(|b| !b.is_empty())
            && seen.insert(by)
        {
            people.push(by);
        }
        if let Some(l) = s(e, "list") {
            used.insert(l);
        }
    }
    // (The user first, the others as they came.)
    people.sort_by_key(|p| *p != me);
    let people: Vec<PersonChoice> = if people.len() > 1 {
        people
            .into_iter()
            .map(|p| PersonChoice {
                person: say.person(p),
                chosen: f.people.iter().any(|x| x == p),
            })
            .collect()
    } else {
        Vec::new()
    };
    let (mut lists, area_of) = list_choices(view, i.spaces, &used);
    if lists.len() > 1 {
        for l in &mut lists {
            l.chosen = f.lists.contains(&l.id);
        }
    } else {
        lists.clear();
    }

    let query = f.query.trim().to_lowercase();
    let chosen_list = |list: &str| {
        f.lists.iter().any(|x| x == list)
            || area_of
                .get(list)
                .is_some_and(|key| f.lists.iter().any(|x| x.strip_prefix("area:") == Some(key)))
    };
    let matches = |e: &HistoryEvent| {
        if !f.task.is_empty()
            && (s(e, "item") != Some(f.task.as_str()) || s(e, "kind") == Some("comment"))
        {
            return false;
        }
        if !f.people.is_empty() && !s(e, "by").is_some_and(|b| f.people.iter().any(|p| p == b)) {
            return false;
        }
        if !f.lists.is_empty() && !chosen_list(s(e, "list").unwrap_or_default()) {
            return false;
        }
        if !f.kinds.is_empty()
            && !s(e, "kind")
                .and_then(Kind::of)
                .is_some_and(|k| f.kinds.contains(&k))
        {
            return false;
        }
        query.is_empty() || title_of(view, e).to_lowercase().contains(&query)
    };
    let limit = usize::try_from(i.limit.max(STEP)).unwrap_or(usize::MAX);
    // (Only as many as show, and one more to know there are more.)
    let shown: Vec<&HistoryEvent> = events
        .iter()
        .copied()
        .filter(|e| matches(e))
        .take(limit + 1)
        .collect();
    let more = shown.len() > limit;
    let shown = shown.get(..shown.len().min(limit)).unwrap_or_default();
    // (Counted only for a task's own history: its card's ⋯ and its Activity sheet watch that.)
    let total = (!f.task.is_empty()).then(|| {
        let n = events.iter().filter(|e| matches(e)).count();
        u32::try_from(n).unwrap_or(u32::MAX)
    });
    let cards = feed::cards(&say, rows, shown, &|_| false);
    let any = !events.is_empty();
    let empty = cards
        .is_empty()
        .then_some(if any { Empty::Filtered } else { Empty::Nothing });
    ActivityScreen {
        any,
        people,
        lists,
        kinds: if any {
            KINDS
                .iter()
                .map(|&kind| KindChoice {
                    kind,
                    chosen: f.kinds.contains(&kind),
                })
                .collect()
        } else {
            Vec::new()
        },
        filtering: f.on(),
        cards,
        more,
        total,
        empty,
    }
}

#[cfg(test)]
mod tests {
    use ensydo_kernel::history::HistoryEvent;
    use ensydo_kernel::view::{ListOwners, Record, ViewData, ViewOptions, project};
    use ensydo_types::protocol::SpaceInfo;
    use indexmap::IndexMap;
    use serde_json::{Value, json};

    use super::{ActivityScreen, Empty, Filters, Inputs, Kind, ListIs, STEP, build};
    use crate::screens::row::Rows;
    use crate::screens::zone::Tz;
    use crate::screens::{Cx, Language};

    /// 2026-12-15 12:00 in Berlin.
    const NOW: f64 = 1_765_796_400_000.0;
    const HOUR: f64 = 3_600_000.0;

    fn rec(id: &str, space: &str, kind: &str, fields: &Value) -> Record {
        let payload = json!({ "type": kind, "schema": 4, "t": "00000000100aa", "fields": fields });
        Record {
            id: id.into(),
            space_id: space.into(),
            payload: payload.as_object().cloned(),
        }
    }

    fn view() -> ViewData {
        let watched = IndexMap::new();
        project(
            vec![
                rec(
                    "inbox",
                    "inbox",
                    "list",
                    &json!({ "name": "", "order": "a0", "inbox": true }),
                ),
                rec(
                    "A1",
                    "A1",
                    "list",
                    &json!({ "name": "Family", "order": "a1", "kind": "area" }),
                ),
                rec(
                    "L1",
                    "L1",
                    "list",
                    &json!({ "name": "Home", "order": "a2", "parent": "A1" }),
                ),
                rec(
                    "L2",
                    "L2",
                    "list",
                    &json!({ "name": "Trip", "order": "a3", "parent": "A1" }),
                ),
                rec(
                    "L3",
                    "L3",
                    "list",
                    &json!({ "name": "Work", "order": "a4" }),
                ),
                rec(
                    "t1",
                    "L1",
                    "item",
                    &json!({ "kind": "task", "title": "Buy milk", "order": "a" }),
                ),
                rec(
                    "t2",
                    "L2",
                    "item",
                    &json!({ "kind": "task", "title": "Book [the flight](https://x.org)", "order": "b" }),
                ),
            ],
            &ViewOptions {
                inbox_name: "Inbox",
                me: Some("me"),
                watched: &watched,
                owners: &ListOwners::default(),
                german: false,
            },
        )
    }

    fn cx() -> Cx {
        Cx {
            now: NOW,
            today: "2026-12-15".into(),
            tz: Tz::named("Europe/Berlin"),
            me: Some("me".into()),
            inbox_name: "Inbox".into(),
            language: Language::default(),
            week_start: 1,
            email: None,
            people: std::sync::Arc::default(),
            emails: std::sync::Arc::default(),
        }
    }

    fn ev(key: &str, at: f64, by: &str, list: &str, item: &str, kind: &str) -> HistoryEvent {
        json!({ "key": key, "at": at, "by": by, "list": list, "item": item, "kind": kind })
            .as_object()
            .cloned()
            .unwrap()
    }

    fn events() -> Vec<HistoryEvent> {
        vec![
            ev("k1", NOW - HOUR, "bob", "L1", "t1", "completed"),
            ev("k2", NOW - 2.0 * HOUR, "me", "L2", "t2", "created"),
            ev("k3", NOW - 3.0 * HOUR, "bob", "L1", "t1", "reopened"),
            ev("k4", NOW - 4.0 * HOUR, "me", "inbox", "t9", "deleted"),
        ]
    }

    fn spaces() -> Vec<SpaceInfo> {
        serde_json::from_value(json!([
            { "id": "me", "kind": "personal", "role": "owner", "members": 1 },
            { "id": "L1", "kind": "list", "role": "owner", "members": 2 },
            { "id": "A1", "kind": "list", "role": "owner", "members": 2 },
        ]))
        .unwrap()
    }

    fn run_with(events: &[HistoryEvent], filters: &Filters, limit: u32) -> ActivityScreen {
        let v = view();
        let cx = cx();
        let rows = Rows::fresh(&v, &cx.today, cx.me.as_deref());
        build(
            &v,
            &cx,
            &rows,
            &Inputs {
                events,
                spaces: &spaces(),
                filters,
                limit,
                emails: &super::super::members::Emails::new(),
            },
        )
    }

    fn run(filters: &Filters) -> ActivityScreen {
        run_with(&events(), filters, 0)
    }

    fn items(s: &ActivityScreen) -> Vec<String> {
        s.cards
            .iter()
            .flat_map(|c| c.lines.iter().map(|l| l.key.clone()))
            .collect()
    }

    #[test]
    fn everything_shows_newest_first_with_its_people_lists_and_kinds() {
        let s = run(&Filters::default());
        assert!(s.any && !s.filtering && !s.more && s.empty.is_none());
        assert_eq!(items(&s), ["k1", "k3", "k2", "k4"]);
        let people: Vec<_> = s.people.iter().map(|p| p.person.id.as_str()).collect();
        assert_eq!(people, ["me", "bob"]);
        assert!(s.people[0].person.you);
        let lists: Vec<_> = s
            .lists
            .iter()
            .map(|l| (l.id.as_str(), l.is, l.name.as_str(), l.depth))
            .collect();
        assert_eq!(
            lists,
            [
                ("inbox", ListIs::Inbox, "", 0),
                ("L1", ListIs::List, "Home", 0),
                ("L2", ListIs::List, "Trip", 0),
            ]
        );
        assert_eq!(s.kinds.len(), 7);
        assert!(s.kinds.iter().all(|k| !k.chosen));
    }

    #[test]
    fn a_person_a_list_and_a_kind_narrow_it_down() {
        let bob = run(&Filters {
            people: vec!["bob".into()],
            ..Filters::default()
        });
        assert_eq!(items(&bob), ["k1", "k3"]);
        assert!(bob.filtering && bob.people[1].chosen && !bob.people[0].chosen);

        let trip = run(&Filters {
            lists: vec!["L2".into()],
            ..Filters::default()
        });
        assert_eq!(items(&trip), ["k2"]);
        assert!(trip.lists[2].chosen);

        // Reopened is under Completed; deleted under Deleted.
        let done = run(&Filters {
            kinds: vec![Kind::Completed, Kind::Deleted],
            ..Filters::default()
        });
        assert_eq!(items(&done), ["k1", "k3", "k4"]);

        let none = run(&Filters {
            people: vec!["bob".into()],
            kinds: vec![Kind::Created],
            ..Filters::default()
        });
        assert!(none.cards.is_empty());
        assert_eq!(none.empty, Some(Empty::Filtered));
        // (The chips stay, to take a filter off.)
        assert!(none.any && !none.people.is_empty());
    }

    #[test]
    fn the_title_filter_reads_the_title_as_shown_or_as_it_was() {
        let mut gone = events();
        gone[3].insert("title".into(), json!("Old flight notes"));
        let flight = run_with(
            &gone,
            &Filters {
                query: " FLIGHT ".into(),
                ..Filters::default()
            },
            0,
        );
        // t2's link text is its title; t9 is gone, its title then counts.
        assert_eq!(items(&flight), ["k2", "k4"]);
        let link = run(&Filters {
            query: "x.org".into(),
            ..Filters::default()
        });
        assert!(link.cards.is_empty());
    }

    #[test]
    fn an_area_takes_in_its_lists_when_areas_show() {
        let mut more = events();
        more.push(ev("k5", NOW - 5.0 * HOUR, "me", "L3", "t3", "created"));
        let s = run_with(&more, &Filters::default(), 0);
        let lists: Vec<_> = s
            .lists
            .iter()
            .map(|l| (l.id.as_str(), l.is, l.depth))
            .collect();
        assert_eq!(
            lists,
            [
                ("inbox", ListIs::Inbox, 0),
                ("area:default-area", ListIs::Personal, 0),
                ("L3", ListIs::List, 1),
                ("area:A1", ListIs::Area, 0),
                ("L1", ListIs::List, 1),
                ("L2", ListIs::List, 1),
            ]
        );
        assert_eq!(s.lists[3].name, "Family");
        let family = run_with(
            &more,
            &Filters {
                lists: vec!["area:A1".into()],
                ..Filters::default()
            },
            0,
        );
        assert_eq!(items(&family), ["k1", "k3", "k2"]);
    }

    #[test]
    fn one_person_or_one_list_has_no_chip_and_nothing_says_so() {
        let mine = [ev("k1", NOW - HOUR, "me", "L1", "t1", "created")];
        let s = run_with(&mine, &Filters::default(), 0);
        assert!(s.people.is_empty() && s.lists.is_empty());
        assert_eq!(s.kinds.len(), 7);
        let s = run_with(&[], &Filters::default(), 0);
        assert!(!s.any && s.kinds.is_empty());
        assert_eq!(s.empty, Some(Empty::Nothing));
    }

    #[test]
    fn a_long_history_shows_a_step_at_a_time() {
        let many: Vec<HistoryEvent> = (0..130)
            .map(|n| {
                ev(
                    &format!("k{n}"),
                    NOW - f64::from(n) * 1000.0,
                    if n % 2 == 0 { "me" } else { "bob" },
                    "L1",
                    &format!("t{n}"),
                    "created",
                )
            })
            .collect();
        let first = run_with(&many, &Filters::default(), 0);
        assert_eq!(first.cards.len(), STEP as usize);
        assert!(first.more);
        let next = run_with(&many, &Filters::default(), 2 * STEP);
        assert_eq!(next.cards.len(), 120);
        assert!(next.more);
        let all = run_with(&many, &Filters::default(), 3 * STEP);
        assert_eq!(all.cards.len(), 130);
        assert!(!all.more);
    }

    #[test]
    fn a_tasks_own_history_counts_all_its_events_not_only_the_shown_ones() {
        // t1 has 90 events, 10 of them comments; the others' are left out.
        let many: Vec<HistoryEvent> = (0..130)
            .map(|n| {
                let item = if n < 90 { "t1" } else { "t2" };
                let kind = if n % 9 == 0 { "comment" } else { "edited" };
                ev(
                    &format!("k{n}"),
                    NOW - f64::from(n) * 1000.0,
                    "me",
                    "L1",
                    item,
                    kind,
                )
            })
            .collect();
        let t1 = Filters {
            task: "t1".into(),
            ..Filters::default()
        };
        let first = run_with(&many, &t1, 0);
        assert!(first.more);
        assert_eq!(first.total, Some(80));
        assert_eq!(run_with(&many, &t1, 3 * STEP).total, Some(80));
        let none = Filters {
            task: "t9".into(),
            ..Filters::default()
        };
        assert_eq!(run_with(&many, &none, 0).total, Some(0));
        // Every other Activity counts nothing.
        assert_eq!(run_with(&many, &Filters::default(), 0).total, None);
    }

    #[test]
    fn areas_being_made_are_left_out() {
        let mut e = ev("k0", NOW - 0.5 * HOUR, "me", "A1", "A1", "created");
        e.insert("on".into(), json!("list"));
        let mut with = events();
        with.insert(0, e);
        assert_eq!(
            items(&run_with(&with, &Filters::default(), 0)),
            ["k1", "k3", "k2", "k4"]
        );
    }

    #[test]
    fn the_filters_read_as_the_shell_writes_them() {
        let f: Filters = serde_json::from_value(json!({
            "people": ["bob"], "lists": ["area:A1"], "kinds": ["comment", "edited"], "query": "milk"
        }))
        .unwrap();
        assert_eq!(f.kinds, [Kind::Comment, Kind::Edited]);
        assert_eq!(
            serde_json::to_value(&f).unwrap()["lists"],
            json!(["area:A1"])
        );
        assert_eq!(serde_json::to_value(Filters::default()).unwrap(), json!({}));
    }
}
