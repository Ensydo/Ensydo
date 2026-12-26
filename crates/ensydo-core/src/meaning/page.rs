//! The tasks' texts for search by meaning's indexing, a page at a time (the web's index rounds in
//! `meaning.svelte.ts`, which read `view.tasks`): the binding walks every task in pages between
//! the screens' calls, so the core's thread is never held for long, and embeds what changed. A
//! walk is complete when it reached the end with every record read: only then may the index drop
//! the tasks it didn't see.

use ensydo_kernel::js::truthy;
use serde::{Deserialize, Serialize};

use super::pieces::{task_texts, texts_key};
use crate::screens::Screens;

/// `meaning_page`'s input.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageInput {
    /// The page starts after this task id (ids in byte order); none: from the first.
    #[serde(default)]
    pub after: Option<String>,
    /// Tasks per page at most (at least 1).
    pub limit: u32,
}

/// A task as search by meaning reads it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageItem {
    /// Its id.
    pub id: String,
    /// [`texts_key`] of `texts`.
    pub key: String,
    /// [`task_texts`]: what gets a vector each, the title first.
    pub texts: Vec<String>,
}

/// A page of tasks.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    /// The tasks, by id, those without text left out (nothing to find them by).
    pub items: Vec<PageItem>,
    /// The id to ask the next page after; none at the end.
    pub next: Option<String>,
    /// Every record was read (the start is done): a walk to the end saw every task.
    pub loaded: bool,
    /// The tasks from this page to the end (not deleted, with text or not): at a walk's start,
    /// all of them (Settings' "… of {total}").
    pub left: u64,
}

impl Screens {
    /// The tasks after `input.after` (not deleted), `input.limit` at most, by id.
    #[must_use]
    pub fn meaning_page(&self, input: &PageInput) -> Page {
        let limit = usize::try_from(input.limit.max(1)).unwrap_or(usize::MAX);
        let view = self.view();
        let mut ids: Vec<&String> = view
            .tasks
            .iter()
            .filter(|(id, t)| {
                input.after.as_ref().is_none_or(|a| *id > a) && !truthy(t.get("deletedAt"))
            })
            .map(|(id, _)| id)
            .collect();
        // The first `limit` by id without sorting all the rest: a page costs one pass over the
        // tasks, not a sort of them (a walk of 20,000 tasks is some 300 pages).
        let left = u64::try_from(ids.len()).unwrap_or(u64::MAX);
        let more = ids.len() > limit;
        if more {
            ids.select_nth_unstable(limit);
            ids.truncate(limit);
        }
        ids.sort_unstable();
        let items = ids
            .iter()
            .filter_map(|id| {
                let texts = task_texts(view.tasks.get(*id)?);
                (!texts.is_empty()).then(|| PageItem {
                    id: (*id).clone(),
                    key: texts_key(&texts),
                    texts,
                })
            })
            .collect();
        Page {
            items,
            next: if more {
                ids.last().map(|id| (*id).clone())
            } else {
                None
            },
            loaded: self.is_loaded(),
            left,
        }
    }
}
