//! What links to a task or note (dWSuNya2, "Mentioned in"; the web's `MentionedIn.svelte`), opened
//! from its ⋯ menu: the tasks and notes on this device whose title, description, checklist or
//! comments hold its link ([`ensydo_kernel::mentions`]), so nobody learns of one they can't see.
//! Empty when nothing does: the menu has no entry for it then.

use ensydo_kernel::links::LinkIndex;
use ensydo_kernel::mentions::Mentions as Index;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};

use super::link::DEFAULT_SERVER;
use super::row::list_name;
use super::task::linked_task;

/// What links to a task.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mentions {
    /// The open ones first, each newest change first.
    pub tasks: Vec<Mention>,
}

/// A task or note that links to the one asked about.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mention {
    /// Its id.
    pub id: String,
    /// Its title as it reads (links in it as their text); empty for an untitled one.
    pub title: String,
    /// It's a note.
    pub note: bool,
    /// It's done.
    pub done: bool,
    /// Its list's id.
    pub list_id: String,
    /// Its list's name.
    pub list_name: String,
}

/// What links to task `id` on `server` (none: the default one).
pub(super) fn build(
    view: &ViewData,
    server: Option<&str>,
    id: &str,
    mentions: &mut Index,
    links: &mut LinkIndex,
) -> Mentions {
    // (All that's left at once: this isn't a thread that draws.)
    if !mentions.ready() {
        mentions.read(view, usize::MAX);
    }
    let tasks = mentions
        .to(id, &[server.unwrap_or(DEFAULT_SERVER)], view, links)
        .into_iter()
        .filter_map(|from| {
            let t = linked_task(view, "", &from)?;
            let kind = view.tasks.get(&from).and_then(|t| t.get("kind"));
            Some(Mention {
                note: kind.and_then(serde_json::Value::as_str) == Some("note"),
                list_name: list_name(view, &t.list_id),
                id: t.id,
                title: t.title,
                done: t.done,
                list_id: t.list_id,
            })
        })
        .collect();
    Mentions { tasks }
}
