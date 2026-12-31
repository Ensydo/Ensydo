//! Links to views and tasks (the web's `routes.ts`): where a link the app was opened with leads
//! (`parsePath`), and a list's or task's link to share (`shareUrl`). Codes, not names: the last 8
//! Base62 characters of the ID, found in this device's data ([`LinkIndex`]). Read through the
//! screens' readers ([`super::readers`]): `link` and `share_link`.
//!
//! Vectors: `fixtures/link-paths.fixture.json`, written by
//! `apps/web/src/lib/rust-link-path-fixtures.test.ts` from `parsePath`.

use ensydo_kernel::ids::short_id;
use ensydo_kernel::links::LinkIndex;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use url::Url;

use super::Screens;
use super::row::TaskRow;
use super::task;

/// Where a link is resolved against when it's a path alone, and the server a link to share
/// names when the account has none (local data only).
pub const DEFAULT_SERVER: &str = "https://app.ensydo.com";

/// `routes.ts` `VIEW_PATHS` with their path segments (`segmentOf`): the views that aren't a list,
/// by the name the web keeps in code (`habits` is at `/routines`).
const VIEW_PATHS: [(&str, &str); 17] = [
    ("today", "today"),
    ("upcoming", "upcoming"),
    ("anytime", "anytime"),
    ("someday", "someday"),
    ("habits", "routines"),
    ("calendar", "calendar"),
    ("updates", "updates"),
    ("reminders", "reminders"),
    ("assigned", "assigned"),
    ("activity", "activity"),
    ("drafts", "drafts"),
    ("week", "week"),
    ("completed", "completed"),
    ("wontdo", "wontdo"),
    ("archive", "archive"),
    ("trash", "trash"),
    ("notes", "notes"),
];

/// What the shell asks: where `url` leads.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkInput {
    /// The link as the app got it (`https://app.ensydo.com/t/AbCd1234`), or its path alone.
    pub url: String,
}

/// Where a link leads (`parsePath`'s answer, with the view named by kind): nothing set for a link
/// that isn't to a view or task.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkPlace {
    /// The view: `inbox` (`/`, or the Inbox's list), `list`, `filter`, `tag`, `settings`,
    /// `history` (Archive's tab shown last on this device: the shell's to pick), or a view of
    /// `VIEW_PATHS` by its name in code (`today`, `habits`, `notes`, …). None: not one of ours.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
    /// The list's (`inbox`, `list`) or saved filter's (`filter`) id, or the routine's whose
    /// reminder was tapped (`habits`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// The tag (`tag`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tag: Option<String>,
    /// Settings' section (`settings`): `""` for none (a phone's list of sections).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub section: Option<String>,
    /// The task open in the view.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task: Option<String>,
    /// The code of the task's comment the link points to (`#c-<code>`, `comment-links.svelte.ts`):
    /// the card's comments show that one, lit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
    /// The task's row, for its card while the card's own screen is read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub row: Option<TaskRow>,
    /// A task or list this device doesn't have (the web's `link_no_access`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub unknown: bool,
    /// The records aren't read yet: ask again once they are.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub loading: bool,
}

impl LinkPlace {
    fn view(view: &str) -> Self {
        Self {
            view: Some(view.to_owned()),
            ..Self::default()
        }
    }

    fn unknown() -> Self {
        Self {
            unknown: true,
            ..Self::default()
        }
    }

    fn with_task(self, task: Option<String>) -> Self {
        Self { task, ..self }
    }
}

/// What the shell asks: the link to share of list `list`, or of task `task` (in whatever list it
/// is then).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareInput {
    /// The list.
    pub list: String,
    /// The task, for its link.
    #[serde(default)]
    pub task: Option<String>,
    /// The account's server; none: local data only ([`DEFAULT_SERVER`]).
    #[serde(default)]
    pub server: Option<String>,
}

/// A link to share.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareLink {
    /// The address.
    pub url: String,
}

/// `decodeURIComponent`; None where it throws (a broken escape or invalid UTF-8).
fn decode_uri_component(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while let Some(&c) = b.get(i) {
        if c == b'%' {
            let hex = s.get(i + 1..i + 3)?;
            if !hex.bytes().all(|h| h.is_ascii_hexdigit()) {
                return None;
            }
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(c);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// A link's path as `location.pathname` has it: a whole link's, or a path resolved against
/// [`DEFAULT_SERVER`].
fn pathname(url: &str) -> Option<String> {
    let u = Url::parse(url)
        .or_else(|_| Url::parse(DEFAULT_SERVER).and_then(|base| base.join(url)))
        .ok()?;
    Some(u.path().to_owned())
}

/// `commentCodeIn`: the comment code in a link's fragment (`#c-<code>`, letters and digits), as
/// written: nothing taken out of it first (a URL parser drops tabs and line breaks).
fn comment_code(url: &str) -> Option<String> {
    let (_, fragment) = url.split_once('#')?;
    let code = fragment.strip_prefix("c-")?;
    (!code.is_empty() && code.bytes().all(|b| b.is_ascii_alphanumeric())).then(|| code.to_owned())
}

/// `viewAtSegment`: the view at a path segment.
fn view_at_segment(segment: &str) -> Option<&'static str> {
    VIEW_PATHS
        .iter()
        .find(|(_, s)| *s == segment)
        .map(|(view, _)| *view)
}

/// A list as a place: the Inbox's is the Inbox.
fn list_place(list: String, v: &ViewData) -> LinkPlace {
    let view = if v.inbox.as_deref() == Some(list.as_str()) {
        "inbox"
    } else {
        "list"
    };
    LinkPlace {
        id: Some(list),
        ..LinkPlace::view(view)
    }
}

/// `parsePath`: where path `pathname` leads, its codes found through `links` in `v`.
#[must_use]
pub fn place(pathname: &str, links: &mut LinkIndex, v: &ViewData) -> LinkPlace {
    let Some(mut parts) = pathname
        .split('/')
        .filter(|p| !p.is_empty())
        .map(decode_uri_component)
        .collect::<Option<Vec<String>>>()
    else {
        return LinkPlace::default();
    };
    if parts.first().map(String::as_str) == Some("settings") && parts.len() <= 2 {
        return LinkPlace {
            section: Some(parts.get(1).cloned().unwrap_or_default()),
            ..LinkPlace::view("settings")
        };
    }
    let mut task = None;
    let n = parts.len();
    if n >= 2 && parts.get(n - 2).map(String::as_str) == Some("t") {
        // (Its whole ID too: what an Android notification or widget opens the app with.)
        let code = parts.get(n - 1);
        // A routine's whole ID: its reminder was tapped (the web's `focusTask`).
        if n == 2
            && let Some(id) = code
            && v.habits
                .iter()
                .chain(&v.archived_habits)
                .any(|h| h.get("id").and_then(Value::as_str) == Some(id.as_str()))
        {
            return LinkPlace {
                id: Some(id.clone()),
                ..LinkPlace::view("habits")
            };
        }
        let Some(found) = code.and_then(|code| links.task(&short_id(code), v)) else {
            return LinkPlace::unknown();
        };
        parts.truncate(n - 2);
        // The task's own link: in its list; over the Inbox when that's in the trash, as it can't
        // be shown (wSQVjkhz).
        if parts.is_empty() {
            return match links.list_of(&found, v) {
                Some(list) if v.trashed_lists.contains(&list) => LinkPlace {
                    id: v.inbox.clone(),
                    ..LinkPlace::view("inbox")
                }
                .with_task(Some(found)),
                Some(list) => list_place(list, v).with_task(Some(found)),
                None => LinkPlace::unknown(),
            };
        }
        task = Some(found);
    }
    let inbox = || LinkPlace {
        id: v.inbox.clone(),
        ..LinkPlace::view("inbox")
    };
    match parts.as_slice() {
        [] => inbox().with_task(task),
        [one] => match view_at_segment(one) {
            Some(view) => LinkPlace::view(view).with_task(task),
            None if one == "history" => LinkPlace::view("history").with_task(task),
            None => LinkPlace::default(),
        },
        [first, code] if first == "l" => links
            .list(code, v)
            .map_or_else(LinkPlace::unknown, |l| list_place(l, v).with_task(task)),
        [first, code] if first == "f" => {
            links.filter(code, v).map_or_else(LinkPlace::unknown, |f| {
                LinkPlace {
                    id: Some(f),
                    ..LinkPlace::view("filter")
                }
                .with_task(task)
            })
        }
        [first, tag] if first == "tag" => LinkPlace {
            tag: Some(tag.clone()),
            ..LinkPlace::view("tag")
        }
        .with_task(task),
        _ => LinkPlace::default(),
    }
}

/// The origin of a server's address; none for one that isn't a web address.
fn origin(server: &str) -> Option<String> {
    let u = Url::parse(server.trim()).ok()?;
    matches!(u.scheme(), "https" | "http").then(|| u.origin().ascii_serialization())
}

/// `shareUrl`: a link to list `list`, or task `task` (in whatever list it is then), on `server`
/// ([`DEFAULT_SERVER`] without one).
#[must_use]
pub fn share(
    links: &mut LinkIndex,
    v: &ViewData,
    server: Option<&str>,
    list: &str,
    task: Option<&str>,
) -> ShareLink {
    let server = server
        .and_then(origin)
        .unwrap_or_else(|| DEFAULT_SERVER.to_owned());
    let path = match task {
        Some(t) => format!("/t/{}", links.task_code(t, v)),
        None => format!("/l/{}", links.list_code(list, v)),
    };
    ShareLink {
        url: format!("{server}{path}"),
    }
}

impl Screens {
    /// Runs `f` with the link index: the kept one where there is one, else one read now.
    fn with_links<T>(&self, f: impl FnOnce(&mut LinkIndex, &ViewData) -> T) -> T {
        #[cfg(feature = "markdown")]
        {
            f(&mut self.link_index.borrow_mut(), self.builder.view())
        }
        #[cfg(not(feature = "markdown"))]
        {
            f(&mut LinkIndex::new(), self.builder.view())
        }
    }

    /// Where a link leads ([`place`]); `loading` until every record is read.
    #[must_use]
    pub fn link(&self, input: LinkInput) -> LinkPlace {
        let LinkInput { url } = input;
        if !self.loaded {
            return LinkPlace {
                loading: true,
                ..LinkPlace::default()
            };
        }
        let Some(path) = pathname(&url) else {
            return LinkPlace::default();
        };
        let mut place = self.with_links(|links, v| place(&path, links, v));
        if place.task.is_some() {
            place.comment = comment_code(&url);
        }
        if let (Some(id), Some(cx)) = (place.task.as_deref(), self.cx.as_ref()) {
            place.row = task::build(self.builder.view(), cx, id).map(|card| card.row);
        }
        place
    }

    /// The link to share of a list or task ([`share`]), on the input's server, or the one the
    /// screens started with.
    #[must_use]
    pub fn share_link(&self, input: ShareInput) -> ShareLink {
        let ShareInput { list, task, server } = input;
        let server = server.as_deref().or(self.server.as_deref());
        self.with_links(|links, v| share(links, v, server, &list, task.as_deref()))
    }
}
