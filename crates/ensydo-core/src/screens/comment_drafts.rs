//! Comments written but not sent, one per task, as typed (Markdown): kept on this device (the
//! web's `comment-drafts.ts`, which keeps them in its local database's `drafts`, a row per task),
//! so one survives closing the card and the app being killed, and the task's card opens with it
//! again ([`super::task::TaskCard::draft`]). Never synced; gone once sent or emptied.
//!
//! Each task's is a meta value of its own under [`key`] (sealed with the device's storage key, as
//! every meta value; empty: none), so keeping one never reads or rewrites another's. A task's is
//! read the first time its card is shown once every record is read (the card, worked out before
//! it's in, is worked out again with it). [`super::Event::CommentDraft`] keeps one and writes it;
//! the card isn't told (the shell has the words it typed), its next model has it. One kept before
//! its read came back is the one that counts: the read doesn't bring an older one back.
//!
//! A task moved to another list is a new one there, with its earlier IDs in `formerIds`: a draft
//! kept under one of those is still its own ([`super::Screens::draft_ids`]). What's stored under the
//! ID it has now counts, "emptied" too; else the newest earlier ID with words. (Emptied under an
//! earlier one says nothing: two devices' moves of a task are joined into one, whose earlier IDs
//! aren't in the order they were written to, and the words may be under the next.) Kept under the
//! ID it has now, it goes from under the earlier ones: at once when it's sent or emptied, else once
//! the new words are stored, so that a kill in between loses nothing.
//!
//! Kept cards ([`super::kept`]) carry no draft: a card shown before its read has none yet.

use crate::boundary::{Effect, StorageOp};
use crate::feature::Effects;

/// How many of a task's earlier IDs are looked under: `formerIds` has no limit of its own, and any
/// member of a shared list can write it.
const FORMER: usize = 20;

/// The meta key task `task`'s draft is written under.
pub(super) fn key(task: &str) -> String {
    format!("commentDraft:{task}")
}

/// What the screens know of the drafts.
#[derive(Debug, Default)]
pub(super) struct Drafts {
    /// The drafts known, by task: read, or kept since the start (empty: emptied; `None`: nothing
    /// was ever stored under this ID, so an earlier one of the task may have it).
    known: std::collections::BTreeMap<String, Option<String>>,
    /// The tasks whose draft was asked for since the start.
    asked: std::collections::BTreeSet<String>,
    /// Counts the starts and the stores cleared, so a read for an earlier one is dropped.
    epoch: u32,
    /// Each task's last write (a count), so only its answer says how the draft known stands.
    writes: std::collections::BTreeMap<String, u32>,
    /// The tasks whose last write failed: the draft known isn't stored, so the next keep writes
    /// it again even when the words are the same.
    unstored: std::collections::BTreeSet<String>,
}

impl Drafts {
    /// The draft of the task with these `ids` (the one it has now, then its earlier ones, newest
    /// first) as far as it's known, with the ID it's under.
    fn found<'a>(&'a self, ids: &'a [String]) -> Option<(&'a str, &'a str)> {
        ids.iter().enumerate().find_map(|(i, id)| {
            let body = self.known.get(id)?.as_deref()?;
            (i == 0 || !body.is_empty()).then_some((id.as_str(), body))
        })
    }

    /// [`Drafts::found`]'s words (empty: none, or not read yet).
    pub(super) fn of(&self, ids: &[String]) -> String {
        self.found(ids)
            .map(|(_, body)| body.to_owned())
            .unwrap_or_default()
    }

    /// Forgets them all: another start, or the store cleared (nothing it had is asked again or
    /// taken when its read comes back).
    pub(super) fn forget(&mut self) {
        self.known.clear();
        self.asked.clear();
        self.writes.clear();
        self.unstored.clear();
        self.epoch = self.epoch.wrapping_add(1);
    }

    /// Asks for the draft of the task with these `ids` ([`Drafts::found`]), unless it's known or
    /// asked already: under the first ID not read yet, the next one once no words were under that.
    pub(super) fn read(&mut self, ids: &[String], fx: &mut Effects<'_>) {
        for (i, task) in ids.iter().enumerate() {
            match self.known.get(task) {
                Some(Some(body)) if i == 0 || !body.is_empty() => return,
                Some(_) => {}
                None => {
                    if self.asked.insert(task.clone()) {
                        fx.ask(
                            Effect::Storage(StorageOp::GetMeta { key: key(task) }),
                            crate::Waiting::Screens(super::Waiting::CommentDraft {
                                epoch: self.epoch,
                                task: task.clone(),
                            }),
                        );
                    }
                    return;
                }
            }
        }
    }

    /// What's stored under `task` (`value`), read for `epoch`: taken unless one was kept since (or
    /// the store cleared). Whether it was.
    pub(super) fn read_back(&mut self, epoch: u32, task: String, value: Option<String>) -> bool {
        if epoch != self.epoch || self.known.contains_key(&task) {
            return false;
        }
        let body = value.map(|v| {
            if v.trim().is_empty() {
                String::new()
            } else {
                v
            }
        });
        self.known.insert(task, body);
        true
    }

    /// Keeps `body` as task `task`'s draft (blank: none), and writes it when that changed it.
    /// Before its read came back too: it's the newest, and the read isn't taken then.
    pub(super) fn keep(&mut self, task: String, body: String, fx: &mut Effects<'_>) {
        let body = if body.trim().is_empty() {
            String::new()
        } else {
            body
        };
        if self.known.get(&task).and_then(Option::as_ref) == Some(&body)
            && !self.unstored.contains(&task)
        {
            return;
        }
        let write = self.writes.get(&task).map_or(0, |n| n.wrapping_add(1));
        self.writes.insert(task.clone(), write);
        fx.ask(
            Effect::Storage(StorageOp::SetMeta {
                key: key(&task),
                value: body.clone(),
            }),
            crate::Waiting::Screens(super::Waiting::CommentDraftKept {
                epoch: self.epoch,
                task: task.clone(),
                write,
            }),
        );
        self.known.insert(task, Some(body));
    }

    /// Clears what's kept under a task's earlier IDs (`former`): what's kept under the one it has
    /// now is what counts.
    pub(super) fn clear(&mut self, former: &[String], fx: &mut Effects<'_>) {
        for id in former {
            // (Nothing was ever there: nothing to clear.)
            if self.known.get(id) != Some(&None) {
                self.keep(id.clone(), String::new(), fx);
            }
        }
    }

    /// How task `task`'s write `write` (for `epoch`) went: when it's the last one, a failed one
    /// leaves the draft to be written again at the next keep (else it would be lost with the app).
    /// Whether the draft known is stored now.
    pub(super) fn written(&mut self, epoch: u32, task: String, write: u32, stored: bool) -> bool {
        if epoch != self.epoch || self.writes.get(&task) != Some(&write) {
            return false;
        }
        if stored {
            self.unstored.remove(&task);
        } else {
            self.unstored.insert(task);
        }
        stored
    }
}

impl super::Screens {
    /// The store was cleared (`StorageOp::Clear`): the drafts it held are gone, and a read of
    /// one on its way isn't taken.
    pub(crate) fn forget_comment_drafts(&mut self) {
        self.comment_drafts.forget();
    }

    /// The IDs task `task`'s draft may be kept under: its own, then the ones it had before it was
    /// moved, newest first ([`FORMER`] at most). Not one that's here as something of its own: anyone in a shared list can
    /// write any ID into `formerIds`.
    pub(super) fn draft_ids(&self, task: &str) -> Vec<String> {
        let former = self.builder.view().tasks.get(task);
        let former = former.and_then(|t| t.get("formerIds")?.as_array());
        let mut ids = vec![task.to_owned()];
        ids.extend(
            former
                .into_iter()
                .flatten()
                .rev()
                .filter_map(serde_json::Value::as_str)
                .filter(|id| *id != task && self.builder.get(id).is_none())
                .take(FORMER)
                .map(str::to_owned),
        );
        ids
    }

    /// Reads the drafts of the task cards shown, as far as they aren't known; a card whose task got
    /// one from an earlier ID, or lost that one, is worked out again (its own is there already).
    pub(super) fn read_card_drafts(&mut self, fx: &mut Effects<'_>) {
        let mut found = Vec::new();
        for (key, screen) in &self.shown {
            let super::ScreenKey::Task { id } = key else {
                continue;
            };
            let ids = self.draft_ids(id);
            self.comment_drafts.read(&ids, fx);
            let super::Screen::Task(card) = screen else {
                continue;
            };
            let stale = match self.comment_drafts.found(&ids) {
                Some((from, body)) => from != id && card.draft != body,
                // Shown from an earlier ID, and sent or emptied under that since.
                None => !card.draft.is_empty(),
            };
            if stale {
                found.push(key.clone());
            }
        }
        if !found.is_empty() {
            self.refresh_only(fx, std::collections::BTreeSet::new(), found);
        }
    }

    /// Keeps `body` as task `task`'s draft ([`Drafts::keep`]). Sent or emptied, nothing stays under
    /// its earlier IDs either, and those go first: a kill in between must not leave only them.
    pub(super) fn keep_draft(&mut self, task: String, body: String, fx: &mut Effects<'_>) {
        if !body.trim().is_empty() {
            self.comment_drafts.keep(task, body, fx);
            return;
        }
        let mut former = self.draft_ids(&task).split_off(1);
        let moved = self.moved_from(&task);
        for id in &moved {
            // Only those before it: words under an ID the task had since are newer.
            let ids = self.draft_ids(id).into_iter().skip(1);
            former.extend(ids.skip_while(|id| *id != task).skip(1));
        }
        self.comment_drafts.clear(&former, fx);
        self.comment_drafts.keep(task, body, fx);
        if !moved.is_empty() {
            self.read_card_drafts(fx);
        }
    }

    /// The tasks that had the ID `gone` before they were moved, when nothing here has it any more:
    /// a comment with a file is sent only once that's uploaded, and its task may have been moved
    /// by then. (Walks every task, but only for an ID that's gone.)
    fn moved_from(&self, gone: &str) -> Vec<String> {
        if self.builder.get(gone).is_some() {
            return Vec::new();
        }
        let tasks = &self.builder.view().tasks;
        tasks
            .iter()
            .filter(|(_, t)| {
                t.get("formerIds")
                    .and_then(serde_json::Value::as_array)
                    .is_some_and(|ids| ids.iter().any(|id| id == gone))
            })
            .map(|(id, _)| id.clone())
            .collect()
    }
}
