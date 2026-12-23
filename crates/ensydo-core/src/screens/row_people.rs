//! Who the rows' tasks are assigned to, as the shell draws them (`TaskRow.svelte`'s
//! `task-assignee`, a `MemberAvatar`): a row says only who ([`super::row::TaskRow::assignee`]);
//! the JSON the shell reads has each of those people once (`rowPeople`: [`Assignee`] by id), as a
//! picture is many times a row's size. A screen keeps what it said of them ([`Said`]): a profile
//! that changed tells the screen again, though its rows didn't change.
//!
//! Someone known not to be in a task's list any more isn't shown on it (`rowGone`: such lists by
//! person, of those on the screen), as the web's `assigneeOf` leaves them out.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::view::ViewData;

use super::task::Assignee;
use super::{Cx, Screen, invitations, members, window};

/// The people a screen's rows name, as the shell last read them.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(super) struct Said {
    named: Named,
    json: String,
}

/// Each person the rows name, with the lists of those rows.
type Named = BTreeMap<String, BTreeSet<String>>;

/// Who is known not to be in a list: the list, then the person.
pub(super) type Gone<'a> = &'a dyn Fn(&str, &str) -> bool;

/// How `screen` names the people it shows: whom its rows' tasks are assigned to, in Search who
/// wrote a found comment and the people to filter by (its rows show no assignee, as the web's).
/// Nothing for a screen that shows nobody so.
pub(super) const fn keys(screen: &Screen) -> &'static [&'static str] {
    match screen {
        Screen::Search(_) => &["\"author\":\"", "\"kind\":\"person\",\"token\":\"@"],
        Screen::Board(_) | Screen::AreaBoard(_) | Screen::SmartBoard(_) | Screen::Completed(_) => {
            &[KEY]
        }
        _ if window::is_long(screen) => &[KEY],
        _ => &[],
    }
}

/// How a row names its person. (Never inside a text: its quotes would be escaped.)
const KEY: &str = "\"assignee\":\"";

/// How a row names its list, which it does before its person.
const LIST: &str = "\"listId\":\"";

/// Who a screen's JSON names by `keys`, by the rows it holds (a long screen's window).
fn named(json: &str, keys: &[&str]) -> Named {
    let mut out = Named::new();
    for key in keys {
        name(json, key, &mut out);
    }
    out
}

/// Adds those named by `key` to `out`, with their rows' lists for [`KEY`].
fn name(json: &str, key: &str, out: &mut Named) {
    let mut parts = json.split(key);
    let mut before = parts.next().unwrap_or_default();
    let mut list = "";
    for rest in parts {
        if let Some((_, at)) = before.rsplit_once(LIST).filter(|_| key == KEY) {
            list = at.split('"').next().unwrap_or_default();
        }
        let id = rest.split('"').next().unwrap_or_default();
        if !id.is_empty() {
            let lists = out.entry(id.to_owned()).or_default();
            if !list.is_empty() && !lists.contains(list) {
                lists.insert(list.to_owned());
            }
        }
        before = rest;
    }
}

/// What a screen says of the people `named`: the fields to put first in its JSON.
fn said(
    named: Named,
    view: &ViewData,
    cx: &Cx,
    own: Option<&invitations::OwnProfile>,
    gone: Gone<'_>,
) -> serde_json::Result<Said> {
    let people: BTreeMap<&str, Assignee> = named
        .keys()
        .map(|id| {
            let you = cx.me.as_deref() == Some(id.as_str());
            // Someone else by their address when they have no profile name (0mn7OSZk).
            let (mut name, mut avatar) = if you {
                members::person_of(view, id)
            } else {
                members::person_known(view, &cx.emails, id)
            };
            // (The user's own profile isn't among those shared with them.)
            if you {
                if let Some(p) = own {
                    name.clone_from(&p.name);
                    avatar = p.avatar.clone();
                } else {
                    avatar = members::avatar_of(None, id, cx.email.as_deref());
                }
            }
            let person = Assignee {
                id: id.clone(),
                name,
                you,
                avatar,
            };
            (id.as_str(), person)
        })
        .collect();
    let left: BTreeMap<&str, Vec<&String>> = named
        .iter()
        .map(|(id, lists)| (id.as_str(), lists.iter().filter(|l| gone(l, id)).collect()))
        .filter(|(_, lists): &(_, Vec<_>)| !lists.is_empty())
        .collect();
    let mut json = format!("\"rowPeople\":{}", serde_json::to_string(&people)?);
    if !left.is_empty() {
        json.push_str(",\"rowGone\":");
        json.push_str(&serde_json::to_string(&left)?);
    }
    Ok(Said { named, json })
}

/// A screen's JSON with the people its rows name (`rowPeople`), and what it says of them; as it
/// is, and nothing, when they name nobody. Until every record is read (`loaded`; a model kept from
/// the last run shows, [`super::kept`]) nobody is known: nobody is said, and the screen is told
/// once they are.
///
/// # Errors
/// When it can't be written (it always can: plain values).
pub(super) fn with_people(
    json: String,
    keys: &[&str],
    view: &ViewData,
    cx: &Cx,
    loaded: bool,
    own: impl FnOnce() -> Option<invitations::OwnProfile>,
    gone: Gone<'_>,
) -> serde_json::Result<(String, Option<Said>)> {
    let named = named(&json, keys);
    let Some(fields) = json.strip_prefix('{').filter(|_| !named.is_empty()) else {
        return Ok((json, None));
    };
    if !loaded {
        let nobody = Said {
            named,
            json: String::new(),
        };
        return Ok((json, Some(nobody)));
    }
    let said = said(named, view, cx, own().as_ref(), gone)?;
    let json = format!("{{{},{fields}", said.json);
    Ok((json, Some(said)))
}

impl Said {
    /// Whether what was said is no longer how it is (a profile came or changed, someone left).
    pub(super) fn is_old(
        &self,
        view: &ViewData,
        cx: &Cx,
        own: Option<&invitations::OwnProfile>,
        gone: Gone<'_>,
    ) -> bool {
        said(self.named.clone(), view, cx, own, gone).is_ok_and(|now| now.json != self.json)
    }
}
