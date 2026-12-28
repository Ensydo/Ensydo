//! A description as it's being typed, save after save, over a text that somebody else may have
//! changed since the screen got it.

use serde_json::Value;

use super::SyncEngine;
use crate::merge::merge_typed;
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;

/// What the next save of a text needs to know besides what's stored: every save is typed over the
/// one before it, and what's stored has that one in it. Except for these two.
#[derive(Default)]
pub(crate) struct Typing {
    /// The saves not stored yet, or failed; one a text at most.
    saves: Vec<Save>,
    /// The number of the last one.
    last: u64,
    /// Saves that one typed over them was stored before: what they'd write is in it.
    passed: Vec<u64>,
    /// What this device made of a save on its own.
    rewritten: Option<Rewritten>,
}

/// How many saves before it one remembers while none is stored, and how many passed ones are
/// remembered: a write is made again or has failed long before.
const MOST_TRIED: usize = 16;

/// A text being saved ([`SyncEngine::typing`]).
#[derive(Clone)]
pub struct Save {
    number: u64,
    id: String,
    field: String,
    /// What it's typed over, as far as that's stored.
    was: String,
    /// The saves typed over that before it and not stored the last this knew, oldest first.
    tried: Vec<(u64, String)>,
    text: String,
}

impl Save {
    fn is_of(&self, id: &str, field: &str) -> bool {
        self.id == id && self.field == field
    }
}

struct Rewritten {
    id: String,
    field: String,
    old: String,
    new: String,
}

impl Rewritten {
    /// `text`, typed over `was`, on what's `stored` with those lines as they were before the
    /// rewriting that the two then have in common; `None` when that's none of them.
    fn typed_on(&self, stored: &str, was: &str, text: &str, mut clashes: usize) -> Option<String> {
        let new: Vec<&str> = self.new.split('\n').collect();
        let old: Vec<&str> = self.old.split('\n').collect();
        if old.len() != new.len() {
            return None;
        }
        let (mut stored, mut best) = (stored.to_owned(), None);
        let changed = (0..new.len()).filter(|&i| new.get(i) != old.get(i));
        for i in changed {
            let lines = new.iter().zip(&old).enumerate();
            let back: Vec<&str> = lines
                .map(|(at, (n, o))| if at == i { *o } else { *n })
                .collect();
            let (back, unclear) = merge_typed(&stored, &self.new, &back.join("\n"));
            let (merged, left) = merge_typed(&back, was, text);
            if unclear == 0 && left < clashes {
                (stored, best, clashes) = (back, Some(merged), left);
            }
        }
        best
    }
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// `text` was typed over `was` in this field of the record `id`, and is now to be written with
    /// [`SyncEngine::typed_over`], then [`SyncEngine::typed_stored`]. Said before anything that can
    /// fail: the next save is typed over this one, also when this one never got there.
    pub fn typing(&self, id: &str, field: &str, was: &str, text: &str) -> Save {
        let mut state = self.st();
        let Typing { saves, last, .. } = &mut state.typing;
        *last += 1;
        let before = saves.iter().position(|s| s.is_of(id, field));
        let before = before.map(|i| saves.swap_remove(i));
        let (was, tried) = match before {
            Some(mut s) if s.text == was => {
                s.tried.push((s.number, s.text));
                let old = s.tried.len().saturating_sub(MOST_TRIED);
                s.tried.drain(..old);
                (s.was, s.tried)
            }
            _ => (was.to_owned(), Vec::new()),
        };
        let save = Save {
            number: *last,
            id: id.to_owned(),
            field: field.to_owned(),
            was,
            tried,
            text: text.to_owned(),
        };
        saves.push(save.clone());
        save
    }

    /// What `save` makes of the text that is `stored` now, in the record `id` (where the task is
    /// now): what was typed is changed in it, and the lines that came in since what it was typed
    /// over was shown stay. Written as typed they would be deleted everywhere, by somebody who
    /// never saw them.
    ///
    /// Asked again for the same save (the record changed before it was put), it answers for what's
    /// stored then.
    pub fn typed_over(&self, save: &Save, id: &str, stored: Option<&Value>) -> String {
        let stored = stored.and_then(Value::as_str).unwrap_or("");
        let mut state = self.st();
        let Typing {
            saves,
            passed,
            rewritten,
            ..
        } = &mut state.typing;
        // Its change made again changes nothing.
        let has = |was: &str, text: &str| merge_typed(stored, was, text).0 == stored;
        // One typed on after it may be stored and not have said so yet.
        let later = saves.iter().any(|s| {
            let mut tried = s.tried.iter();
            tried.any(|(n, _)| *n == save.number)
                && (has(&s.was, &s.text) || tried.any(|(_, text)| has(&s.was, text)))
        });
        if passed.contains(&save.number) || later {
            return stored.to_owned();
        }
        let save = saves
            .iter()
            .find(|s| s.number == save.number)
            .unwrap_or(save);
        // Over the newest save before it that's stored after all.
        let mut tried = save.tried.iter().rev().map(|(_, text)| text);
        let was = tried.find(|text| has(&save.was, text)).unwrap_or(&save.was);
        let (merged, clashes) = merge_typed(stored, was, &save.text);
        let Some(r) = rewritten.take_if(|r| r.id == id && r.field == save.field) else {
            return merged;
        };
        // Typed over the text this device has rewritten since: until the screen has that.
        if merge_typed(was, &r.old, &r.new).0 == *was {
            return merged;
        }
        // Typed on in the very line it rewrote: that's not a change of somebody else's.
        let best = if clashes > 0 {
            r.typed_on(stored, was, &save.text, clashes)
        } else {
            None
        };
        *rewritten = Some(r);
        best.unwrap_or(merged)
    }

    /// `save` is stored.
    pub fn typed_stored(&self, save: &Save) {
        let mut state = self.st();
        let Typing { saves, passed, .. } = &mut state.typing;
        saves.retain(|s| s.number != save.number);
        passed.extend(save.tried.iter().map(|(number, _)| number));
        let old = passed.len().saturating_sub(MOST_TRIED);
        passed.drain(..old);
        // One typed on meanwhile is over this one now.
        for s in saves.iter_mut() {
            if let Some(i) = s.tried.iter().position(|(n, _)| *n == save.number) {
                s.tried.drain(..=i);
                s.was.clone_from(&save.text);
            }
        }
    }

    /// This device rewrote what it had just saved (a link got its page's title), from `old` to
    /// `new`.
    pub fn rewrote(&self, id: &str, field: &str, old: String, new: String) {
        self.st().typing.rewritten = Some(Rewritten {
            id: id.to_owned(),
            field: field.to_owned(),
            old,
            new,
        });
    }
}
