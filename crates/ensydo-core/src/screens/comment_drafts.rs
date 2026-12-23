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
//! Kept cards ([`super::kept`]) carry no draft: a card shown before its read has none yet.

use crate::boundary::{Effect, StorageOp};
use crate::feature::Effects;

/// The meta key task `task`'s draft is written under.
pub(super) fn key(task: &str) -> String {
    format!("commentDraft:{task}")
}

/// What the screens know of the drafts.
#[derive(Debug, Default)]
pub(super) struct Drafts {
    /// The drafts known, by task: read, or kept since the start (empty: none).
    known: std::collections::BTreeMap<String, String>,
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
    /// Task `task`'s draft as far as it's known (empty: none, or not read yet).
    pub(super) fn of(&self, task: &str) -> String {
        self.known.get(task).cloned().unwrap_or_default()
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

    /// Asks for task `task`'s draft, unless it's known or asked already.
    pub(super) fn read(&mut self, task: &str, fx: &mut Effects<'_>) {
        if self.known.contains_key(task) || !self.asked.insert(task.to_owned()) {
            return;
        }
        fx.ask(
            Effect::Storage(StorageOp::GetMeta { key: key(task) }),
            crate::Waiting::Screens(super::Waiting::CommentDraft {
                epoch: self.epoch,
                task: task.to_owned(),
            }),
        );
    }

    /// Task `task`'s draft as stored (`value`), read for `epoch`: taken unless one was kept since
    /// (or the store cleared). Whether the card has one to show now.
    pub(super) fn read_back(&mut self, epoch: u32, task: String, value: Option<String>) -> bool {
        if epoch != self.epoch || self.known.contains_key(&task) {
            return false;
        }
        let body = value.filter(|v| !v.trim().is_empty()).unwrap_or_default();
        let shows = !body.is_empty();
        self.known.insert(task, body);
        shows
    }

    /// Keeps `body` as task `task`'s draft (blank: none), and writes it when that changed it.
    /// Before its read came back too: it's the newest, and the read isn't taken then.
    pub(super) fn keep(&mut self, task: String, body: String, fx: &mut Effects<'_>) {
        let body = if body.trim().is_empty() {
            String::new()
        } else {
            body
        };
        if self.known.get(&task) == Some(&body) && !self.unstored.contains(&task) {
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
        self.known.insert(task, body);
    }

    /// How task `task`'s write `write` (for `epoch`) went: when it's the last one, a failed one
    /// leaves the draft to be written again at the next keep (else it would be lost with the app).
    pub(super) fn written(&mut self, epoch: u32, task: String, write: u32, stored: bool) {
        if epoch != self.epoch || self.writes.get(&task) != Some(&write) {
            return;
        }
        if stored {
            self.unstored.remove(&task);
        } else {
            self.unstored.insert(task);
        }
    }
}

impl super::Screens {
    /// The store was cleared (`StorageOp::Clear`): the drafts it held are gone, and a read of
    /// one on its way isn't taken.
    pub(crate) fn forget_comment_drafts(&mut self) {
        self.comment_drafts.forget();
    }
}
