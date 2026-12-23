//! Who the rows' tasks are assigned to, as the shell draws them (`TaskRow.svelte`'s
//! `task-assignee`, a `MemberAvatar`): a row says only who ([`super::row::TaskRow::assignee`]);
//! the JSON the shell reads has each of those people once (`rowPeople`: [`Assignee`] by id), as a
//! picture is many times a row's size. A screen keeps what it said of them ([`Said`]): a profile
//! that changed tells the screen again, though its rows didn't change.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::view::ViewData;

use super::task::Assignee;
use super::{Cx, Screen, invitations, members, window};

/// The people a screen's rows name, as the shell last read them.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(super) struct Said {
    ids: BTreeSet<String>,
    json: String,
}

/// Whether `screen` is one of rows that show who a task is assigned to.
pub(super) const fn has(screen: &Screen) -> bool {
    window::is_long(screen)
        || matches!(
            screen,
            Screen::Board(_) | Screen::AreaBoard(_) | Screen::SmartBoard(_)
        )
}

/// How a row names its person. (Never inside a text: its quotes would be escaped.)
const KEY: &str = "\"assignee\":\"";

/// Who a screen's JSON names, by the rows it holds (a long screen's window).
fn named(json: &str) -> BTreeSet<String> {
    json.split(KEY)
        .skip(1)
        .filter_map(|rest| rest.split('"').next())
        .filter(|id| !id.is_empty())
        .map(str::to_owned)
        .collect()
}

/// What a screen says of the people `ids`.
fn said(
    ids: BTreeSet<String>,
    view: &ViewData,
    cx: &Cx,
    own: Option<&invitations::OwnProfile>,
) -> serde_json::Result<Said> {
    let people: BTreeMap<&str, Assignee> = ids
        .iter()
        .map(|id| {
            let you = cx.me.as_deref() == Some(id.as_str());
            let (mut name, mut avatar) = members::person_of(view, id);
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
    let json = serde_json::to_string(&people)?;
    Ok(Said { ids, json })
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
    view: &ViewData,
    cx: &Cx,
    loaded: bool,
    own: impl FnOnce() -> Option<invitations::OwnProfile>,
) -> serde_json::Result<(String, Option<Said>)> {
    let ids = named(&json);
    let Some(fields) = json.strip_prefix('{').filter(|_| !ids.is_empty()) else {
        return Ok((json, None));
    };
    if !loaded {
        let nobody = Said {
            ids,
            json: String::new(),
        };
        return Ok((json, Some(nobody)));
    }
    let said = said(ids, view, cx, own().as_ref())?;
    let json = format!("{{\"rowPeople\":{},{fields}", said.json);
    Ok((json, Some(said)))
}

impl Said {
    /// Whether what was said is no longer how it is (a profile came or changed).
    pub(super) fn is_old(
        &self,
        view: &ViewData,
        cx: &Cx,
        own: Option<&invitations::OwnProfile>,
    ) -> bool {
        said(self.ids.clone(), view, cx, own).is_ok_and(|now| now.json != self.json)
    }
}
