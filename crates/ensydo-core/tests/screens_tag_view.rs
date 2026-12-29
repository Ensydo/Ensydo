//! A tag's view (mRBdsDZS, `tags.view`): its heading's icon in the tag's colour, the one picked
//! in the settings record or its automatic one, as a list and as a board, kept up to date when
//! the colour is picked (the web's PageHeader `tag-colour`).
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    clippy::needless_pass_by_value,
    reason = "the helpers outside #[test] fns; a panic fails the test"
)]

use ensydo_core::screens::list::ListLook;
use ensydo_core::screens::members::auto_tag_color;
use ensydo_core::screens::settings::{TagColor, tag_color};
use ensydo_core::screens::smart_board::SmartOf;
use ensydo_core::screens::views::ViewKind;
use ensydo_core::screens::{self, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::json;

/// 2026-12-15 12:00 in Berlin.
const NOON: i64 = 1_797_332_400_000;

fn record(id: &str, space: &str, payload: serde_json::Value, rev: u64) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: space.into(),
        key_id: "k1".into(),
        payload: payload.as_object().cloned(),
        seq: 1,
        dirty: false,
        rev,
        synced: None,
        pending: None,
        sent: Vec::new(),
    }
}

fn list() -> LocalRecord {
    record(
        "l1",
        "l1",
        json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                "fields": { "name": "Work", "order": "a0" } }),
        1,
    )
}

fn task() -> LocalRecord {
    record(
        "a",
        "l1",
        json!({ "type": "item", "schema": 4, "t": "0000000070000dev1",
                "fields": { "title": "Call", "order": "a0", "tags": ["Work"] } }),
        1,
    )
}

fn settings(colors: serde_json::Value, rev: u64) -> LocalRecord {
    record(
        "set",
        "set",
        json!({ "type": "settings", "schema": 4, "t": "0000000070000dev1",
                "fields": { "tagColors": colors } }),
        rev,
    )
}

fn asked(requests: &[Request]) -> Vec<(u32, StorageOp)> {
    requests
        .iter()
        .filter_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(op), Some(id)) => Some((id, op.clone())),
            _ => None,
        })
        .collect()
}

fn told(requests: &[Request]) -> Vec<ScreenKey> {
    requests
        .iter()
        .filter_map(|r| match &r.effect {
            Effect::Screens { changed } => Some(changed.clone()),
            _ => None,
        })
        .flatten()
        .collect()
}

fn tag_view() -> ScreenKey {
    ScreenKey::View {
        view: ViewKind::Tag { tag: "work".into() },
        look: ListLook::default(),
    }
}

fn tag_board() -> ScreenKey {
    ScreenKey::SmartBoard {
        of: SmartOf::View {
            view: ViewKind::Tag { tag: "work".into() },
        },
        look: ListLook::default(),
    }
}

/// A core loaded with a list, a task tagged Work and a settings record, showing `keys`.
fn loaded(keys: &[ScreenKey]) -> Core {
    let mut core = Core::new();
    let out = core.update(Event::Screens(screens::Event::Start {
        now: NOON,
        zone: "Europe/Berlin".into(),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language {
            language: "en".into(),
            day_first: true,
        },
        week_starts_on: None,
        server: None,
        email: None,
    }));
    let meta = out
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(StorageOp::GetMeta { .. }), Some(id)) => Some(id),
            _ => None,
        })
        .unwrap_or_else(|| panic!("{out:?}"));
    let out = core.resolve(meta, Answer::Meta { value: None }).unwrap();
    let [(_, StorageOp::GetMeta { .. }), (id, StorageOp::All)] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    for key in keys {
        core.update(Event::Screens(screens::Event::Show { key: key.clone() }));
    }
    core.resolve(
        id,
        Answer::Records {
            records: vec![list(), task(), settings(json!({ "home": "green" }), 1)],
        },
    )
    .unwrap();
    core
}

fn colour_of(core: &Core, key: &ScreenKey) -> Option<TagColor> {
    match core.screen(key) {
        Some(Screen::View(v)) => v.tag_color.clone(),
        Some(Screen::SmartBoard(b)) => b.tag_color.clone(),
        other => panic!("{other:?}"),
    }
}

// @feature:tags.view
#[test]
fn a_tags_view_has_its_colour_and_follows_a_pick() {
    let mut core = loaded(&[tag_view(), tag_board()]);
    let auto = TagColor {
        color: auto_tag_color("work").into(),
        picked: false,
        auto: auto_tag_color("work").into(),
    };
    assert_eq!(colour_of(&core, &tag_view()), Some(auto.clone()));
    assert_eq!(colour_of(&core, &tag_board()), Some(auto));
    // Picked in Settings or on the tag's page: both say so at once.
    let out = core.update(Event::Screens(screens::Event::Changed {
        ids: vec!["set".into()],
    }));
    let [(id, _)] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    let out = core
        .resolve(
            id,
            Answer::Many {
                records: vec![Some(settings(json!({ "work": "pink" }), 2))],
            },
        )
        .unwrap();
    let changed = told(&out);
    assert!(changed.contains(&tag_view()), "{changed:?}");
    assert!(changed.contains(&tag_board()), "{changed:?}");
    let pink = TagColor {
        color: "pink".into(),
        picked: true,
        auto: auto_tag_color("work").into(),
    };
    assert_eq!(colour_of(&core, &tag_view()), Some(pink.clone()));
    assert_eq!(colour_of(&core, &tag_board()), Some(pink));
}

// @feature:tags.view
#[test]
fn other_views_have_no_tag_colour() {
    let anytime = ScreenKey::View {
        view: ViewKind::Anytime,
        look: ListLook::default(),
    };
    let core = loaded(std::slice::from_ref(&anytime));
    assert_eq!(colour_of(&core, &anytime), None);
}

// @feature:tags.view
#[test]
fn a_tags_colour_is_found_in_any_spelling() {
    let fields = json!({ "tagColors": { "work/meeting": "teal" } });
    let got = tag_color(fields.as_object(), "Work/Meeting");
    assert_eq!(got.color, "teal");
    assert!(got.picked);
    let none = tag_color(None, "Work");
    assert_eq!(none.color, auto_tag_color("work"));
    assert!(!none.picked);
}

/// The colours a screen draws its tags' dots with: the task card's and the search's (8bD84R6A).
fn colours_of(core: &Core, key: &ScreenKey) -> Vec<(String, String)> {
    let colours = match core.screen(key) {
        Some(Screen::Task(t)) => &t.tag_colors,
        Some(Screen::Search(s)) => &s.tag_colors,
        other => panic!("{other:?}"),
    };
    colours
        .iter()
        .map(|(tag, c)| (tag.clone(), c.clone()))
        .collect()
}

// @feature:tags.add
#[test]
fn the_card_and_the_search_colour_their_tags_and_follow_a_pick() {
    let card = ScreenKey::Task { id: "a".into() };
    let search = |query: &str| ScreenKey::Search {
        query: query.into(),
        opened: Vec::new(),
        related: Vec::new(),
    };
    // Nothing typed (the tags in use), a word in a tag, a filter offered, one on.
    let mut keys = vec![card];
    keys.extend(["", "wor", "#wo", "#Work "].map(search));
    let mut core = loaded(&keys);
    let auto = vec![("Work".to_owned(), auto_tag_color("work").to_owned())];
    for key in &keys {
        assert_eq!(colours_of(&core, key), auto, "{key:?}");
    }
    let out = core.update(Event::Screens(screens::Event::Changed {
        ids: vec!["set".into()],
    }));
    let [(id, _)] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    let out = core
        .resolve(
            id,
            Answer::Many {
                records: vec![Some(settings(json!({ "work": "pink" }), 2))],
            },
        )
        .unwrap();
    let changed = told(&out);
    let pink = vec![("Work".to_owned(), "pink".to_owned())];
    for key in &keys {
        assert!(changed.contains(key), "{key:?} in {changed:?}");
        assert_eq!(colours_of(&core, key), pink, "{key:?}");
    }
}

// @feature:tasks.add-card-picks
#[test]
fn a_new_tasks_card_colours_its_tags() {
    let core = loaded(&[]);
    let input = serde_json::from_value(json!({
        "picks": { "tags": ["Home", "trip"] }, "title": null, "list": "l1", "now": NOON,
        "edit": null, "files": [],
    }))
    .unwrap();
    let card = core.draft_card(input).card;
    assert_eq!(&card.tag_colors["Home"], "green");
    assert_eq!(&card.tag_colors["trip"], auto_tag_color("trip"));
}
