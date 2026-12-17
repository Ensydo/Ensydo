//! `routine-share.ts`'s tests (`apps/web/src/lib/routine-share.test.ts`) on the port
//! (`screens::routine_share`): what Share does with the people picked, the people offered, and
//! when a list is a routine's own.
#![cfg(feature = "screens")]

use ensydo_core::features::sharing::Role;
use ensydo_core::screens::routine_share::{
    OwnListCheck, RoleChange, ShareInput, SharePlan, ShareResult, Widen, email_id, email_of_id,
    own_list, plan_share, share_people,
};

fn people_of(id: &str) -> Vec<String> {
    let of: &[&str] = match id {
        "garden" => &["alex"],
        "own" => &["sam"],
        "family" => &["sam", "kim"],
        _ => &[],
    };
    of.iter().map(|s| (*s).to_owned()).collect()
}

fn yes(_: &str) -> bool {
    true
}

fn no(_: &str) -> bool {
    false
}

fn ids(of: &[&str]) -> Vec<String> {
    of.iter().map(|s| (*s).to_owned()).collect()
}

/// The TS test's `input`, with what it changes.
#[derive(Default)]
struct In {
    current: Option<&'static str>,
    own_list: bool,
    base: Option<&'static str>,
    picked: Vec<String>,
    mode_changed: bool,
    watchers: Vec<String>,
    family_watched: bool,
}

/// (6p0xZrPZ) `watchersOf`: kim only watches in the family list.
fn watchers_of(id: &str) -> Vec<String> {
    if id == "family" {
        ids(&["kim"])
    } else {
        vec![]
    }
}

impl In {
    fn plan(&self, can_invite: &dyn Fn(&str) -> bool) -> ShareResult {
        plan_share(
            &ShareInput {
                current: self.current,
                own_list: self.own_list,
                base: self.base,
                people_of: &people_of,
                picked: &self.picked,
                mode_changed: self.mode_changed,
                watchers: &self.watchers,
                watchers_of: self
                    .family_watched
                    .then_some(&watchers_of as &dyn Fn(&str) -> Vec<String>),
            },
            can_invite,
        )
    }
}

fn moved(list: Option<&str>) -> SharePlan {
    SharePlan::Move {
        list_id: list.map(str::to_owned),
    }
}

fn new(people: &[&str]) -> SharePlan {
    SharePlan::New {
        people: ids(people),
    }
}

#[test]
fn does_nothing_while_the_picks_match_where_it_is() {
    assert_eq!(In::default().plan(&yes).plan, SharePlan::None);
    let in_list = In {
        current: Some("garden"),
        base: Some("garden"),
        picked: ids(&["alex"]),
        ..In::default()
    };
    assert_eq!(in_list.plan(&yes).plan, SharePlan::None);
}

#[test]
fn changes_only_the_mode_where_it_is() {
    let s = In {
        current: Some("garden"),
        base: Some("garden"),
        picked: ids(&["alex"]),
        mode_changed: true,
        ..In::default()
    };
    assert_eq!(s.plan(&yes).plan, moved(Some("garden")));
    // Only me has no mode.
    let me = In {
        mode_changed: true,
        ..In::default()
    };
    assert_eq!(me.plan(&yes).plan, SharePlan::None);
}

#[test]
fn moves_into_a_list_picked_with_its_people() {
    let s = In {
        base: Some("family"),
        picked: ids(&["sam", "kim"]),
        ..In::default()
    };
    assert_eq!(s.plan(&yes).plan, moved(Some("family")));
    let personal = In {
        base: Some("personal"),
        ..In::default()
    };
    assert_eq!(personal.plan(&yes).plan, moved(Some("personal")));
}

#[test]
fn gives_a_routine_of_the_user_alone_its_own_list_with_whoever_is_picked_a() {
    let r = In {
        picked: ids(&["sam"]),
        ..In::default()
    }
    .plan(&yes);
    assert_eq!(r.plan, new(&["sam"]));
    assert_eq!(r.added, ids(&["sam"]));
    // Only me isn't a list to add anyone to.
    assert_eq!(r.widen, None);
}

#[test]
fn moves_it_out_of_a_list_into_its_own_when_someone_is_added_or_offers_all_of_the_list_a1() {
    let s = In {
        current: Some("garden"),
        base: Some("garden"),
        picked: ids(&["alex", "sam"]),
        ..In::default()
    };
    let r = s.plan(&yes);
    assert_eq!(r.plan, new(&["alex", "sam"]));
    assert_eq!(r.added, ids(&["sam"]));
    assert!(r.removed.is_empty());
    assert_eq!(
        r.widen,
        Some(Widen {
            list_id: "garden".into(),
            add: ids(&["sam"]),
        })
    );
    // Not offered to someone who can't invite to that list.
    assert_eq!(s.plan(&no).widen, None);
}

#[test]
fn moves_it_out_into_its_own_list_when_someone_is_taken_off_never_offering_all_of_it_a2() {
    let r = In {
        current: Some("family"),
        base: Some("family"),
        picked: ids(&["sam"]),
        ..In::default()
    }
    .plan(&yes);
    assert_eq!(r.plan, new(&["sam"]));
    assert_eq!(r.removed, ids(&["kim"]));
    assert_eq!(r.widen, None);
}

#[test]
fn goes_back_to_only_me_when_nobody_is_left() {
    let s = In {
        current: Some("garden"),
        base: Some("garden"),
        ..In::default()
    };
    assert_eq!(s.plan(&yes).plan, moved(None));
    let own = In {
        current: Some("own"),
        own_list: true,
        base: Some("own"),
        ..In::default()
    };
    assert_eq!(own.plan(&yes).plan, moved(None));
}

#[test]
fn changes_the_people_of_the_routines_own_list_instead_of_making_another() {
    let s = In {
        current: Some("own"),
        own_list: true,
        base: Some("own"),
        picked: ids(&["kim"]),
        ..In::default()
    };
    assert_eq!(
        s.plan(&yes).plan,
        SharePlan::Members {
            list_id: "own".into(),
            add: ids(&["kim"]),
            remove: ids(&["sam"]),
            roles: vec![],
        }
    );
}

#[test]
fn makes_a_new_list_when_a_list_it_is_not_in_yet_is_picked_and_then_changed() {
    let r = In {
        current: Some("own"),
        own_list: true,
        base: Some("family"),
        picked: ids(&["sam"]),
        ..In::default()
    }
    .plan(&yes);
    assert_eq!(r.plan, new(&["sam"]));
    assert_eq!(r.widen, None);
}

// planShare with watchers (6p0xZrPZ)

#[test]
fn gives_someone_who_only_watches_a_list_of_its_own_never_all_of_another_list() {
    let r = In {
        current: Some("garden"),
        base: Some("garden"),
        picked: ids(&["alex", "sam"]),
        watchers: ids(&["sam"]),
        ..In::default()
    }
    .plan(&yes);
    assert_eq!(r.plan, new(&["alex", "sam"]));
    assert_eq!(r.widen, None);
    // As a doer, adding them to all of the list stays the other way.
    let doer = In {
        current: Some("garden"),
        base: Some("garden"),
        picked: ids(&["alex", "sam"]),
        ..In::default()
    }
    .plan(&yes);
    assert_eq!(
        doer.widen,
        Some(Widen {
            list_id: "garden".into(),
            add: ids(&["sam"]),
        })
    );
}

#[test]
fn switches_roles_in_the_routines_own_list() {
    let r = In {
        current: Some("family"),
        base: Some("family"),
        own_list: true,
        picked: ids(&["sam", "kim"]),
        watchers: ids(&["sam"]),
        family_watched: true,
        ..In::default()
    }
    .plan(&yes);
    assert_eq!(
        r.plan,
        SharePlan::Members {
            list_id: "family".into(),
            add: vec![],
            remove: vec![],
            roles: vec![
                RoleChange {
                    id: "sam".into(),
                    role: Role::Viewer,
                },
                RoleChange {
                    id: "kim".into(),
                    role: Role::Editor,
                },
            ],
        }
    );
}

#[test]
fn moves_out_of_a_list_for_a_role_that_would_change_all_of_it() {
    let r = In {
        current: Some("family"),
        base: Some("family"),
        picked: ids(&["sam", "kim"]),
        watchers: ids(&["sam", "kim"]),
        family_watched: true,
        ..In::default()
    }
    .plan(&yes);
    assert_eq!(r.plan, new(&["sam", "kim"]));
    assert_eq!(r.widen, None);
}

#[test]
fn keeps_the_roles_the_list_has_nothing_to_do() {
    let s = In {
        current: Some("family"),
        base: Some("family"),
        picked: ids(&["sam", "kim"]),
        watchers: ids(&["kim"]),
        family_watched: true,
        ..In::default()
    };
    assert_eq!(s.plan(&yes).plan, SharePlan::None);
}

// sharePeople

#[test]
fn puts_the_base_lists_people_first_then_everyone_else_once() {
    let lists = ids(&["garden", "own", "family"]);
    assert_eq!(
        share_people(Some("family"), &lists, &people_of),
        ids(&["sam", "kim", "alex"])
    );
    assert_eq!(
        share_people(None, &ids(&["garden", "family"]), &people_of),
        ids(&["alex", "sam", "kim"])
    );
}

// ownList

fn made() -> OwnListCheck {
    OwnListCheck {
        for_routine: true,
        owner: true,
        others: 0,
    }
}

#[test]
fn is_a_list_of_the_user_made_for_the_routine() {
    assert!(own_list(made()));
}

#[test]
fn is_not_an_ordinary_list_someone_elses_or_one_with_another_routine_or_a_list_inside() {
    // An ordinary list, even named after it.
    assert!(!own_list(OwnListCheck {
        for_routine: false,
        ..made()
    }));
    // Someone else's.
    assert!(!own_list(OwnListCheck {
        owner: false,
        ..made()
    }));
    // With another routine or a list inside.
    assert!(!own_list(OwnListCheck {
        others: 1,
        ..made()
    }));
}

// emailId

#[test]
fn an_address_is_ticked_as_its_email_id() {
    assert_eq!(email_id("Sam@Example.com"), "email:sam@example.com");
    assert_eq!(
        email_of_id("email:sam@example.com"),
        Some("sam@example.com")
    );
    assert_eq!(email_of_id("u1"), None);
}

#[test]
fn the_plans_json_is_what_the_shell_switches_on() {
    let members = SharePlan::Members {
        list_id: "own".into(),
        add: ids(&["kim"]),
        remove: vec![],
        roles: vec![RoleChange {
            id: "sam".into(),
            role: Role::Viewer,
        }],
    };
    assert_eq!(
        serde_json::to_value(&members).ok(),
        Some(serde_json::json!({
            "kind": "members", "listId": "own", "add": ["kim"], "remove": [],
            "roles": [{ "id": "sam", "role": "viewer" }],
        }))
    );
    assert_eq!(
        serde_json::to_value(moved(None)).ok(),
        Some(serde_json::json!({ "kind": "move", "listId": null }))
    );
}
