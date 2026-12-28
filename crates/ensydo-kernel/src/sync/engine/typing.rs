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
    /// What the last saves asked for made of what was stored: stored if it's what is.
    made: Vec<(u64, String)>,
    /// What this device made of a save on its own.
    rewritten: Option<Rewritten>,
}

/// How many saves before it one remembers while none is stored, and how many passed and made ones
/// are remembered: a write is made again or has failed long before.
const MOST_TRIED: usize = 16;

/// A text being saved ([`SyncEngine::typing`]).
#[derive(Clone)]
pub struct Save {
    number: u64,
    id: String,
    field: String,
    /// What it's typed over, as far as that's stored.
    was: String,
    /// The save that stored that, if one did.
    stored: Option<u64>,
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
        let (was, stored, tried) = match before {
            Some(mut s) if s.text == was => {
                s.tried.push((s.number, s.text));
                let old = s.tried.len().saturating_sub(MOST_TRIED);
                s.tried.drain(..old);
                (s.was, s.stored, s.tried)
            }
            _ => (was.to_owned(), None, Vec::new()),
        };
        let save = Save {
            number: *last,
            id: id.to_owned(),
            field: field.to_owned(),
            was,
            stored,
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
            made,
            rewritten,
            ..
        } = &mut state.typing;
        if passed.contains(&save.number) {
            return stored.to_owned();
        }
        // The saves typed on from the same text, oldest first: this one, before and after it.
        let line = saves
            .iter()
            .find(|s| s.number == save.number || s.tried.iter().any(|(n, _)| *n == save.number))
            .unwrap_or(save);
        let tried = line.tried.iter().map(|(n, text)| (*n, text));
        let typed: Vec<_> = tried.chain([(line.number, &line.text)]).collect();
        let made_of = |n: u64| made.iter().find(|(m, _)| *m == n).map(|(_, text)| text);
        // Which of them is stored, though it hasn't said so yet: what it made is there. Somebody
        // else's change may be in it already: then the one whose change made again changes nothing.
        // Never this one: asked again, it wasn't put.
        let is = |n: u64| made_of(n).is_some_and(|text| text == stored);
        let has = |text: &str| merge_typed(stored, &line.was, text).0 == stored;
        let others = || typed.iter().rev().filter(|(n, _)| *n != save.number);
        let landed = others().find(|(n, _)| is(*n)).or_else(|| {
            let before = line.stored.is_some_and(is);
            let mut newest = others().filter(|_| !before);
            newest.find(|(n, text)| made_of(*n).is_some() && has(text))
        });
        let was = match landed {
            Some((n, _)) if *n > save.number => return stored.to_owned(),
            Some((n, text)) if *n < save.number => text,
            _ => &line.was,
        };
        let (merged, clashes) = merge_typed(stored, was, &save.text);
        let mut text = merged;
        if let Some(r) = rewritten.take_if(|r| r.id == id && r.field == save.field)
            // Typed over the text this device has rewritten since: until the screen has that.
            && merge_typed(was, &r.old, &r.new).0 != *was
        {
            // Typed on in the very line it rewrote: that's not a change of somebody else's.
            if clashes > 0
                && let Some(best) = r.typed_on(stored, was, &save.text, clashes)
            {
                text = best;
            }
            *rewritten = Some(r);
        }
        made.retain(|(n, _)| *n != save.number);
        made.push((save.number, text.clone()));
        let old = made.len().saturating_sub(MOST_TRIED);
        made.drain(..old);
        text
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
                s.stored = Some(save.number);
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
