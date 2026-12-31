//! Search results: what the web's search dialog finds for what's typed.
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, clippy::indexing_slicing, reason = "tests")]

use ensydo_core::screens::Cx;
use ensydo_core::screens::browse::ListIcon;
use ensydo_core::screens::search::{
    Ago, AgoUnit, FilterKind, FilterOption, HitSource, ListMark, RelatedHit, SearchResults, ago,
    build_related,
};
use ensydo_core::screens::zone::Tz;
use ensydo_kernel::view::{ListOwners, Record, ViewOptions, project};
use indexmap::IndexMap;
use serde_json::{Value, json};

/// The screen's time.
const NOW: f64 = 1_765_796_400_000.0;

fn rec(id: &str, space: &str, kind: &str, fields: &Value) -> Record {
    Record {
        id: id.into(),
        space_id: space.into(),
        payload: json!({ "type": kind, "schema": 4, "t": "00000000100aa", "fields": fields })
            .as_object()
            .cloned(),
    }
}

fn list(id: &str, order: &str, inbox: bool) -> Record {
    let fields = json!({ "name": id, "inbox": inbox, "order": order, "deletedAt": null });
    rec(id, id, "list", &fields)
}

fn task(id: &str, list: &str, title: &str, extra: &Value) -> Record {
    let mut fields = json!({ "kind": "task", "title": title, "order": id });
    for (k, v) in extra.as_object().unwrap() {
        fields[k] = v.clone();
    }
    rec(id, list, "item", &fields)
}

fn comment(id: &str, list: &str, item: &str, body: &str) -> Record {
    let fields = json!({
        "item": item, "body": body, "author": "u2", "createdAt": "2026-12-01T10:00:00.000Z",
    });
    rec(id, list, "comment", &fields)
}

fn base() -> Vec<Record> {
    vec![list("inbox", "a0", true), list("work", "a1", false)]
}

fn search(records: Vec<Record>, query: &str) -> SearchResults {
    search_opened(records, query, &[])
}

fn search_opened(records: Vec<Record>, query: &str, opened: &[&str]) -> SearchResults {
    search_with(records, query, opened, &[])
}

fn search_with(
    records: Vec<Record>,
    query: &str,
    opened: &[&str],
    related: &[RelatedHit],
) -> SearchResults {
    let opened: Vec<String> = opened.iter().map(|&id| id.to_owned()).collect();
    let watched = IndexMap::new();
    let view = project(
        records,
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some("u1"),
            watched: &watched,
            owners: &ListOwners::default(),
            german: false,
        },
    );
    let cx = Cx {
        now: NOW,
        today: "2026-12-15".into(),
        tz: Tz::named("Europe/Berlin"),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: ensydo_core::screens::Language::default(),
        week_start: 1,
        email: None,
        people: std::sync::Arc::default(),
        emails: std::sync::Arc::default(),
    };
    build_related(&view, &cx, query, &opened, related)
}

fn titles(r: &SearchResults) -> Vec<&str> {
    r.tasks.iter().map(|t| t.row.title.as_str()).collect()
}

fn done() -> Value {
    json!({ "completedAt": "2026-12-10T10:00:00.000Z" })
}

#[test]
fn finds_a_title_and_marks_the_word() {
    let mut r = base();
    r.push(task("a", "inbox", "Buy milk today", &json!({})));
    r.push(task("b", "inbox", "Call mom", &json!({})));
    let found = search(r, "milk");
    assert_eq!(titles(&found), ["Buy milk today"]);
    assert!(!found.recent);
    let span = found.tasks[0].title[0];
    assert_eq!((span.start, span.end), (4, 8));
    assert!(found.tasks[0].context.is_none());
}

#[test]
fn every_word_must_match() {
    let mut r = base();
    r.push(task("a", "inbox", "Buy milk", &json!({})));
    r.push(task("b", "inbox", "Buy bread", &json!({})));
    assert_eq!(titles(&search(r.clone(), "buy milk")), ["Buy milk"]);
    assert!(titles(&search(r, "milk bread")).is_empty());
}

#[test]
fn umlauts_and_accents_match_either_way() {
    let mut r = base();
    r.push(task("a", "inbox", "Gespräch mit Müller", &json!({})));
    r.push(task("b", "inbox", "Café", &json!({})));
    assert_eq!(
        titles(&search(r.clone(), "mueller")),
        ["Gespräch mit Müller"]
    );
    assert_eq!(
        titles(&search(r.clone(), "muller")),
        ["Gespräch mit Müller"]
    );
    let found = search(r.clone(), "muel");
    assert_eq!(found.tasks[0].title.len(), 1);
    assert_eq!(titles(&search(r, "cafe")), ["Café"]);
}

#[test]
fn a_typo_finds_only_when_nothing_matches_without() {
    let mut r = base();
    r.push(task("a", "inbox", "Meeting notes", &json!({})));
    assert_eq!(titles(&search(r.clone(), "meetng")), ["Meeting notes"]);
    r.push(task("b", "inbox", "Meetng", &json!({})));
    assert_eq!(titles(&search(r, "meetng")), ["Meetng"]);
}

#[test]
fn open_tasks_come_before_done_ones() {
    let mut r = base();
    r.push(task("a", "inbox", "plan done", &done()));
    r.push(task("b", "work", "plan open", &json!({})));
    let found = search(r, "plan");
    assert_eq!(titles(&found), ["plan open", "plan done"]);
    assert!(found.tasks[1].row.done);
}

#[test]
fn the_description_shows_as_context_with_the_word_marked() {
    let mut r = base();
    r.push(task(
        "a",
        "inbox",
        "Trip",
        &json!({ "body": "Remember the **passport** and [tickets](https://x.y) please" }),
    ));
    let found = search(r, "passport");
    let ctx = found.tasks[0].context.clone().unwrap();
    assert_eq!(ctx.source, HitSource::Body);
    assert_eq!(ctx.text, "Remember the passport and tickets please");
    let m = ctx.ranges[0];
    assert_eq!(ctx.text.get(m.start..m.end), Some("passport"));
    assert_eq!(found.tasks[0].more, 0);
}

#[test]
fn a_comment_is_the_context_before_the_description() {
    let mut r = base();
    r.push(task(
        "a",
        "inbox",
        "Trip",
        &json!({ "body": "see the invoice" }),
    ));
    r.push(comment("c1", "inbox", "a", "the invoice is paid"));
    // It says who wrote it (their profile's name) and how long ago.
    r.extend(bob());
    let found = search(r, "invoice");
    let ctx = found.tasks[0].context.clone().unwrap();
    assert_eq!(
        ctx.source,
        HitSource::Comment {
            author: "u2".into(),
            at: "2026-12-01T10:00:00.000Z".into(),
            name: "Bob Builder".into(),
            you: false,
            ago: ago("2026-12-01T10:00:00.000Z", NOW),
        }
    );
    // The body's match is one more.
    assert_eq!(found.tasks[0].more, 1);
}

#[test]
fn a_tag_is_found_by_its_text() {
    let mut r = base();
    r.push(task(
        "a",
        "inbox",
        "Water plants",
        &json!({ "tags": ["garden"] }),
    ));
    let found = search(r, "garden");
    assert_eq!(titles(&found), ["Water plants"]);
    assert_eq!(
        found.tasks[0].context.clone().unwrap().source,
        HitSource::Tag
    );
    assert_eq!(found.tags, ["garden"]);
}

#[test]
fn a_long_snippet_is_cut_with_dots() {
    let mut r = base();
    let body = format!(
        "{} needle {}",
        "lorem ipsum ".repeat(20),
        "dolor sit ".repeat(20)
    );
    r.push(task("a", "inbox", "Long", &json!({ "body": body })));
    let ctx = search(r, "needle").tasks[0].context.clone().unwrap();
    assert!(ctx.text.starts_with('…') && ctx.text.ends_with('…'));
    let m = ctx.ranges[0];
    let units: Vec<u16> = ctx.text.encode_utf16().collect();
    assert_eq!(String::from_utf16_lossy(&units[m.start..m.end]), "needle");
}

#[test]
fn a_tag_word_filters_with_its_subtags() {
    let mut r = base();
    r.push(task("a", "inbox", "one", &json!({ "tags": ["work"] })));
    r.push(task(
        "b",
        "inbox",
        "two",
        &json!({ "tags": ["work/meeting"] }),
    ));
    r.push(task(
        "c",
        "inbox",
        "three",
        &json!({ "tags": ["workshop"] }),
    ));
    let found = search(r, "#work");
    let mut got = titles(&found);
    got.sort_unstable();
    assert_eq!(got, ["one", "two"]);
    // With filters on, only tasks are found.
    assert!(found.tags.is_empty() && found.lists.is_empty());
}

#[test]
fn list_status_and_person_words_filter_together_with_text() {
    let mut r = base();
    r.push(task("a", "inbox", "report a", &json!({})));
    r.push(task("b", "work", "report b", &json!({})));
    r.push(task("c", "work", "report c", &done()));
    r.push(task("d", "work", "report d", &json!({ "assignee": "u1" })));
    assert_eq!(
        titles(&search(r.clone(), "report in:work is:done")),
        ["report c"]
    );
    assert_eq!(titles(&search(r.clone(), "in:inbox")), ["report a"]);
    assert_eq!(titles(&search(r.clone(), "report @me")), ["report d"]);
    // Two of one kind: either.
    let found = search(r.clone(), "in:inbox in:work is:open");
    let mut both = titles(&found);
    both.sort_unstable();
    assert_eq!(both, ["report a", "report b", "report d"]);
    // A word that names nothing is searched for.
    assert!(titles(&search(r, "report in:nowhere")).is_empty());
}

#[test]
fn lists_are_found_by_name_or_section() {
    let mut r = base();
    r.push(list("garden", "a2", false));
    r.push(rec(
        "s1",
        "work",
        "section",
        &json!({ "name": "Gardening", "order": "a" }),
    ));
    let found = search(r, "gard");
    let got: Vec<(&str, Option<&str>)> = found
        .lists
        .iter()
        .map(|l| (l.id.as_str(), l.section.as_deref()))
        .collect();
    assert_eq!(got, [("work", Some("Gardening")), ("garden", None)]);
}

#[test]
fn tags_are_found_by_typing_with_or_without_the_hash() {
    let mut r = base();
    r.push(task(
        "a",
        "inbox",
        "x",
        &json!({ "tags": ["travel", "Trash"] }),
    ));
    assert_eq!(search(r.clone(), "trav").tags, ["travel"]);
    assert_eq!(search(r, "tra").tags, ["Trash", "travel"]);
}

#[test]
fn nothing_typed_shows_six_recent_tasks_and_the_tags() {
    let mut r = base();
    for i in 0..9 {
        r.push(task(
            &format!("t{i}"),
            "inbox",
            &format!("task {i}"),
            &json!({}),
        ));
    }
    r.push(task(
        "w",
        "inbox",
        "tagged",
        &json!({ "tags": ["work/meeting", "alpha"] }),
    ));
    let found = search(r, "  ");
    assert!(found.recent);
    assert_eq!(found.tasks.len(), 6);
    assert_eq!(found.hidden_tasks, 4);
    assert!(found.lists.is_empty());
    // "work/meeting" right after its implied parent "work".
    assert_eq!(found.tags, ["alpha", "work", "work/meeting"]);
    assert_eq!(found.hidden_tags, 0);
}

#[test]
fn the_tasks_opened_last_here_come_first_and_the_changed_ones_fill_up() {
    let mut r = base();
    for i in 0..9 {
        r.push(task(
            &format!("t{i}"),
            "work",
            &format!("task {i}"),
            &json!({}),
        ));
    }
    r.push(task(
        "bin",
        "work",
        "deleted",
        &json!({ "deletedAt": "2026-12-01T10:00:00.000Z" }),
    ));
    let plain = search(r.clone(), "");
    // Gone ones (never there, deleted) are left out.
    let found = search_opened(r.clone(), "", &["t7", "gone", "bin", "t3"]);
    assert_eq!(titles(&found)[..2], ["task 7", "task 3"]);
    assert_eq!(found.tasks.len(), 6);
    assert_eq!(found.hidden_tasks, plain.hidden_tasks);
    let rest: Vec<&str> = titles(&plain)
        .into_iter()
        .filter(|t| !["task 7", "task 3"].contains(t))
        .collect();
    assert_eq!(titles(&found)[2..], rest[..4]);
    // Typed: what's found is the words' alone.
    assert_eq!(
        titles(&search_opened(r.clone(), "task 1", &["t7"])),
        titles(&search(r, "task 1"))
    );
}

#[test]
fn at_most_fifty_tasks_are_shown() {
    let mut r = base();
    for i in 0..60 {
        r.push(task(
            &format!("t{i}"),
            "inbox",
            &format!("common {i}"),
            &json!({}),
        ));
    }
    assert_eq!(search(r, "common").tasks.len(), 50);
}

#[test]
fn a_list_made_for_a_routine_is_not_offered() {
    let mut r = base();
    let fields = json!({ "name": "Workout", "order": "a2", "forRoutine": true, "deletedAt": null });
    r.push(rec("gym", "gym", "list", &fields));
    r.push(task("a", "work", "workout plan", &json!({})));
    let found = search(r.clone(), "workout");
    assert!(found.lists.is_empty());
    // `in:workout` names no list it offers, so it stays a search word.
    let found = search(r, "in:workout");
    assert!(found.tasks.is_empty());
}

fn tokens(r: &[FilterOption]) -> Vec<&str> {
    r.iter().map(|o| o.token.as_str()).collect()
}

/// Bob, whose profile the user has through his contact record.
fn bob() -> Vec<Record> {
    vec![
        rec(
            "c-bob",
            "inbox",
            "contact",
            &json!({ "userId": "u2", "profile": "p-bob" }),
        ),
        rec(
            "p-bob",
            "p-bob",
            "profile",
            &json!({ "name": "Bob Builder" }),
        ),
    ]
}

// @feature:search.filters
#[test]
fn the_filters_in_the_query_are_named_for_chips() {
    let mut r = base();
    r.extend(bob());
    r.push(task("a", "work", "report", &json!({ "tags": ["travel"] })));
    let found = search(r.clone(), "#travel in:work @u2 is:done report");
    let chips: Vec<(&str, &str)> = found
        .filters
        .iter()
        .map(|f| (f.token.as_str(), f.name.as_str()))
        .collect();
    assert_eq!(
        chips,
        [
            ("#travel", "travel"),
            ("in:work", "work"),
            ("@u2", "Bob Builder"),
            ("is:done", "done"),
        ]
    );
    // A chip's token reads back as the same filter: a list by its id, as its name can have spaces.
    let mut r = base();
    let fields = json!({ "name": "Trip to Lisbon", "order": "a3", "deletedAt": null });
    r.push(rec("trip", "trip", "list", &fields));
    r.push(task("b", "trip", "passport", &json!({})));
    let found = search(r.clone(), "in:trip ");
    assert_eq!(titles(&found), ["passport"]);
    assert_eq!(found.filters[0].name, "Trip to Lisbon");
    assert_eq!(found.typing, None, "a space ends the word");
}

// @feature:search.filters
#[test]
fn a_filter_being_typed_offers_what_can_follow() {
    let mut r = base();
    r.extend(bob());
    r.push(list("travelogue", "a3", false));
    r.push(task(
        "a",
        "inbox",
        "x",
        &json!({ "tags": ["travel", "home", "work/trip"] }),
    ));
    // `#` alone: every tag; a few letters: the tags with them, a start of a word first.
    let found = search(r.clone(), "#");
    assert_eq!(found.typing, Some(FilterKind::Tag));
    assert_eq!(
        tokens(&found.options),
        ["#home", "#travel", "#work", "#work/trip"]
    );
    let found = search(r.clone(), "#tr");
    assert_eq!(tokens(&found.options), ["#travel", "#work/trip"]);
    // A tag being typed still finds the tags and the tasks with it, as before.
    assert_eq!(found.tags, ["travel", "work/trip"]);
    assert_eq!(titles(&found), ["x"]);
    // Lists by name, people by profile name (the user also as "me"), and the statuses.
    let found = search(r.clone(), "in:trav");
    assert_eq!(found.typing, Some(FilterKind::List));
    assert_eq!(tokens(&found.options), ["in:travelogue"]);
    assert_eq!(tokens(&search(r.clone(), "@").options), ["@u1", "@u2"]);
    let people = search(r.clone(), "@bu").options;
    assert_eq!(tokens(&people), ["@u2"]);
    assert!(!people[0].you);
    let me = search(r.clone(), "@me").options;
    assert_eq!(tokens(&me), ["@u1"]);
    assert!(me[0].you);
    assert_eq!(
        tokens(&search(r.clone(), "is:").options),
        ["is:open", "is:done"]
    );
    assert_eq!(tokens(&search(r.clone(), "IS:d").options), ["is:done"]);
    // In German too, as the German help shows it.
    assert_eq!(tokens(&search(r.clone(), "is:erl").options), ["is:done"]);
    assert_eq!(tokens(&search(r.clone(), "is:off").options), ["is:open"]);
    assert_eq!(
        titles(&search(r.clone(), "report in:work is:erledigt ")),
        titles(&search(r.clone(), "report in:work is:done "))
    );
    // What's on already isn't offered again; a finished word offers nothing.
    assert_eq!(
        tokens(&search(r.clone(), "is:done is:").options),
        ["is:open"]
    );
    let done = search(r, "x ");
    assert_eq!((done.typing, done.options.len()), (None, 0));
}

/// The filters suggested for a query, with how many words each stands for.
fn suggested(records: &[Record], query: &str) -> Vec<(String, usize)> {
    search(records.to_vec(), query)
        .suggested
        .into_iter()
        .map(|s| (s.option.token, s.replaces))
        .collect()
}

fn pairs(of: &[(&str, usize)]) -> Vec<(String, usize)> {
    of.iter().map(|(t, n)| ((*t).to_owned(), *n)).collect()
}

// @feature:search.filters
#[test]
fn the_words_typed_suggest_the_filters_they_could_mean() {
    let mut r = base();
    r.extend(bob());
    for (id, name, order) in [
        ("trip", "Trip to Lisbon", "a3"),
        ("next", "Next trip", "a4"),
        ("zurich", "Zürich", "a5"),
    ] {
        let fields = json!({ "name": name, "order": order, "deletedAt": null });
        r.push(rec(id, id, "list", &fields));
    }
    r.push(task(
        "a",
        "inbox",
        "x",
        &json!({ "tags": ["travel", "work/trip", "extra"] }),
    ));
    // The start of any word of a name, each kind in turn, a name's first word before a later one.
    assert_eq!(
        suggested(&r, "tr"),
        pairs(&[
            ("#travel", 1),
            ("in:trip", 1),
            ("#work/trip", 1),
            ("in:next", 1)
        ])
    );
    // More words of one name stand together, and it comes first.
    assert_eq!(suggested(&r, "pack trip to li"), pairs(&[("in:trip", 3)]));
    assert_eq!(
        suggested(&r, "next trip"),
        pairs(&[("in:next", 2), ("#work/trip", 1), ("in:trip", 1)])
    );
    // A keyboard's space after the word changes nothing; people, and statuses in both languages.
    assert_eq!(suggested(&r, "milk Buil "), pairs(&[("@u2", 1)]));
    assert_eq!(suggested(&r, "erl"), pairs(&[("is:done", 1)]));
    assert_eq!(suggested(&r, "me"), pairs(&[("@u1", 1)]));
    assert_eq!(suggested(&r, "m"), pairs(&[]));
    for typed in ["zur", "zür", "zuer"] {
        assert_eq!(suggested(&r, typed), pairs(&[("in:zurich", 1)]), "{typed}");
    }
    // Not what's on, not across a filter, nothing while one is typed or nothing is.
    assert_eq!(
        suggested(&r, "in:trip #travel tr"),
        pairs(&[("#work/trip", 1), ("in:next", 1)])
    );
    assert_eq!(suggested(&r, "trip #travel to"), pairs(&[("in:trip", 1)]));
    assert_eq!(suggested(&r, "#tr"), pairs(&[]));
    assert_eq!(suggested(&r, "is:open "), pairs(&[]));
    assert_eq!(suggested(&r, " - "), pairs(&[]));
    assert_eq!(suggested(&r, ""), pairs(&[]));
}

// @feature:search.filters
#[test]
fn a_tag_only_its_subtags_name_filters_like_any_other() {
    let mut r = base();
    r.push(task(
        "a",
        "inbox",
        "x",
        &json!({ "tags": ["work/trip/2027"] }),
    ));
    r.push(task(
        "b",
        "inbox",
        "y #workshop",
        &json!({ "tags": ["home"] }),
    ));
    assert_eq!(search(r.clone(), "").tags[..2], ["home", "work"]);
    let found = search(r.clone(), "#work ");
    assert_eq!(found.filters.len(), 1);
    assert_eq!(
        found.tasks.iter().map(|t| &t.row.id).collect::<Vec<_>>(),
        ["a"]
    );
    let offered: Vec<String> = search(r.clone(), "#")
        .options
        .into_iter()
        .map(|o| o.token)
        .collect();
    let mut all = offered.clone();
    all.sort();
    assert_eq!(all, ["#home", "#work", "#work/trip", "#work/trip/2027"]);
    assert_eq!(suggested(&r, "wor").first(), Some(&("#work".to_owned(), 1)));
}

// @feature:search.filters
#[test]
fn a_tag_is_suggested_for_letters_inside_it_after_the_others() {
    let mut r = base();
    r.push(task(
        "a",
        "inbox",
        "x",
        &json!({ "tags": ["wocheneinkauf", "einkaufen"] }),
    ));
    assert_eq!(
        suggested(&r, "milk einkauf"),
        pairs(&[("#einkaufen", 1), ("#wocheneinkauf", 1)])
    );
    assert_eq!(suggested(&r, "ka"), pairs(&[]));
}

// @feature:search.filters
#[test]
fn a_prefix_alone_offers_every_filter_of_its_kind() {
    let mut r = base();
    let tags: Vec<String> = (10..40).map(|i| format!("t{i}")).collect();
    r.push(task("a", "inbox", "x", &json!({ "tags": tags })));
    assert_eq!(search(r.clone(), "x #").options.len(), 30);
    // With letters typed, the first ones.
    assert_eq!(search(r, "x #t").options.len(), 12);
}

// @feature:search.search
#[test]
fn how_long_ago_is_the_largest_whole_unit() {
    // 2026-12-15 10:00 UTC
    let at = |s: &str| ago(s, 1_797_328_800_000.0);
    let of = |count, unit| Some(Ago { count, unit });
    assert_eq!(
        at("2026-12-15T09:59:30.000Z"),
        None,
        "under a minute: just now"
    );
    assert_eq!(at("2026-12-15T09:58:00.000Z"), of(2, AgoUnit::Minute));
    assert_eq!(at("2026-12-15T07:30:00.000Z"), of(2, AgoUnit::Hour));
    assert_eq!(at("2026-12-01T10:00:00.000Z"), of(14, AgoUnit::Day));
    // Later than now (another device's clock), or not a time: just now.
    assert_eq!(at("2026-12-16T10:00:00.000Z"), None);
    assert_eq!(at("soon"), None);
}

/// Found lists and list chips carry the list's icon and colour, as Browse draws it (the web's
/// `ListIcon` in SearchDialog).
#[test]
fn found_lists_and_list_chips_carry_their_icon_and_colour() {
    let mut r = base();
    r.push(rec(
        "garden",
        "garden",
        "list",
        &json!({ "name": "garden", "order": "a2", "icon": "lucide:flower", "color": "green", "deletedAt": null }),
    ));
    r.push(task("t", "inbox", "x", &json!({ "tags": ["x"] })));
    let found = search(r.clone(), "gard");
    let garden = found.lists.iter().find(|l| l.id == "garden").unwrap();
    assert_eq!(
        garden.mark,
        ListMark {
            icon: ListIcon::Lucide {
                name: "flower".into()
            },
            color: Some("green".into()),
            inbox: false,
        }
    );
    // Flat in the JSON, as the shells read a hit.
    let json = serde_json::to_value(garden).unwrap();
    assert_eq!(json["color"], "green");
    assert_eq!(json["icon"]["name"], "flower");
    assert_eq!(json["inbox"], false);
    // A list chip: the Inbox's tray; a tag's chip has none.
    let chips = search(r, "in:inbox #x").filters;
    let inbox = chips.iter().find(|f| f.token == "in:inbox").unwrap();
    let mark = inbox.mark.as_ref().unwrap();
    assert!(mark.inbox);
    assert_eq!(mark.icon, ListIcon::of(None, true));
    assert!(
        chips
            .iter()
            .find(|f| f.token == "#x")
            .unwrap()
            .mark
            .is_none()
    );
}

fn hit(id: &str, row: usize, key: &str) -> RelatedHit {
    RelatedHit {
        id: id.into(),
        row,
        key: key.into(),
    }
}

/// The key of a task's texts as the index has it.
fn key_of(texts: &[&str]) -> String {
    ensydo_core::meaning::pieces::texts_key(texts)
}

// The related tasks come after the found ones, none of them twice, with what they matched by
// (n232y15P, FloatSearch.svelte's `near`).
// @feature:search.by-meaning
#[test]
fn related_tasks_follow_the_found_ones_with_what_they_matched_by() {
    let mut r = base();
    r.push(task("a", "inbox", "Buy milk", &json!({})));
    r.push(task(
        "b",
        "inbox",
        "Groceries",
        &json!({ "body": "Eggs and *cheese*" }),
    ));
    r.push(task("c", "work", "Dairy order", &json!({})));
    r.push(task(
        "d",
        "inbox",
        "Old",
        &json!({ "deletedAt": "2026-12-01T10:00:00.000Z" }),
    ));
    r.push(task("e", "inbox", "Cows", &json!({})));
    let related = [
        hit("a", 0, &key_of(&["Buy milk"])),
        hit("b", 1, &key_of(&["Groceries", "Eggs and cheese"])),
        hit("d", 0, &key_of(&["Old"])),
        // Changed since it was indexed: shown, its piece not named.
        hit("c", 0, "stale"),
        hit("e", 0, &key_of(&["Cows"])),
    ];
    let found = search_with(r.clone(), "milk", &[], &related);
    assert_eq!(titles(&found), ["Buy milk"]);
    let near: Vec<&str> = found.related.iter().map(|t| t.row.title.as_str()).collect();
    // Three at most after found tasks (rules.ts `withWords`).
    assert_eq!(near, ["Groceries", "Dairy order", "Cows"]);
    let why = found.related[0].why.as_ref().unwrap();
    assert_eq!(why.text, "Eggs and cheese");
    assert_eq!(
        serde_json::to_value(why.kind).unwrap(),
        json!("body"),
        "the shell words it"
    );
    assert!(found.related[1].why.is_none());

    // The filters hold for them too.
    let only_work = search_with(r.clone(), "in:work zebra", &[], &related);
    assert!(only_work.tasks.is_empty());
    let near: Vec<&str> = only_work
        .related
        .iter()
        .map(|t| t.row.title.as_str())
        .collect();
    assert_eq!(near, ["Dairy order"]);
    // Nothing typed: no related tasks.
    assert!(search_with(r, "", &[], &related).related.is_empty());
}
